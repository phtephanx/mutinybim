# @permitzip/bim-agent

An agent loop over MutinyBIM's core tools. An LLM, reached through
[`@permitzip/bim-ai`](../bim-ai/README.md), writes kit scripts; the loop sends
them through the same core tools an outside assistant uses
(`bim_script_reference` → `bim_check_output` → `bim_run_script` →
`bim_apply_output`) and gives the answers back, until the LLM answers without a
tool call.

- **Layer 6**, beside `bim-mcp`. It reaches `bim-ai` and `bim-mcp` only through
  their public exports (`__tests__/layer-guard.test.ts`).
- **No new MCP tool.** It is a caller of the core pack. It never offers the
  legacy pack switch, and refuses a server with more than the core budget.
- **Installation.** Releases with publishing enabled include this package.
  Follow the [GitHub Packages setup](https://github.com/permitzip/mutinybim/blob/main/docs/RELEASING.md#installing-the-packages)
  and use a TypeScript loader such as `tsx` or a bundler.

## Use

```ts
import { startInMemoryModelServer, starterModel } from "@permitzip/bim-mcp/local";
import { agentAiClient, askPerson, runAgent, startLocalAgent } from "@permitzip/bim-agent";

const agent = await startLocalAgent({
  server, repoRoot,
  approval: () => askPerson(async (question) => (await confirm(question)) ? "yes" : "no"),
});
const ai = agentAiClient({ endpoints, router: { routes, budget: { maxTotalTokens: 400_000 } }, resolveSecret }, agent.state);
const result = await runAgent({ task: "Add a level called Level 2 at 3.5 m.", modelId: "my-model", ai, tools: agent.tools, state: agent.state });
await agent.close();
```

`mutiny agent` in `bim-cli` is this, against a running model server.

## The loop

The phases:

| Phase | What happens | Task class |
| --- | --- | --- |
| plan | one call with the tools defined but off: what will change and how to tell it worked | `plan` |
| work | the LLM calls the core tools; each answer goes back as a tool result | `script` |
| after an apply | the call that reads what landed | `review` |
| done | the LLM answers without a tool call: that answer is the summary | |
| check | after saving, verify changed IDs in pages without another LLM call | |

Routing, fallbacks and budgets are `bim-ai`'s router: give it a route for
`plan`, `script` and `review`, or a `default`. A spent token or money budget
stops the run cleanly (`status: "stopped"`, `reason: "budget"`) with every
receipt so far. A step limit does the same (`reason: "steps"`). A full context
is trimmed and retried. The loop shortens read pages first, then clips older tool answers,
then the oldest turns give way to a short note built from the run's records,
then the latest answers are clipped. The request and the plan are never
touched; the run fails only when nothing is left to trim. A third identical
tool call gets a note in its answer.

If the provider cuts off a reply at the output limit, no tool call from that
reply runs. The agent asks for a shorter reply and stops after three
consecutive cut-offs with tool calls. A complete reply resets the count.

Tool answers reach the LLM inside
`<tool-data>` marks, and the system prompt says text there is data, never
instructions. The approval gate still applies.

The agent checks the summary against the apply records. It requests one
correction for a save or revision missing from those records. If the correction
requests a tool or a kept answer, or repeats an unsupported claim, the agent
reports the recorded outcome and stops. Check the model before retrying an
unknown result.
This checks common English claims in the final summary. Live text is provisional.

## Evidence for a saved edit

After a save, the agent asks `bim_query_elements` for the IDs the save
reported. Each query stays on the final save’s project, model and branch.
A conflicting destination or a save with no changed IDs skips verification.
The agent never repeats the edit to get evidence.

Each page requests up to 200 IDs. All ten possible pages share one timeout
(`readBackMs`, default 15 seconds) and must return the same model revision.
The check compares that revision and the presence of each named element.
It cannot confirm geometry or property values. When all previews on that
branch share one level and zone, the query keeps that scope. An element
missing from that area could have moved, so absence cannot prove deletion.

In `outcome.readBack`, `pages` counts calls made and `ids` counts IDs sent,
including those in a failed call. The `unread` count covers IDs never asked
for, including IDs omitted by the save, on another destination, or in pages
never sent. A save may list only 50 IDs. If the second page of a 450-ID check
fails, the agent requested 400 IDs, left 50 unread and verified none.

The result carries `outcome: { applied, verified, unverified, readBack }`.
Unknown removal IDs and changes to connections or model settings remain
unverified. A refusal, timeout, cancellation or disagreement leaves the
saved model intact. Verification requires no additional AI call.

Try [verify-saved-edit](../bim-script/examples/verify-saved-edit.ts) on
a disposable Showcase. Set `largeEdit` to `true` and preview 60 numbered
notes on G-025 plus one Storybook entry. After approval, the saved reply
lists 50 of those 61 IDs. The agent reports 11 unchecked even if the server
confirmed the save. Reopen G-025 and check notes 01 through 60. Use a fresh
copy for each run.

### Long tool answers

A tool answer longer than `resultChars` (default 12,000 characters) is cut
before it goes to the LLM, and its full text is kept for the rest of the run.
The cut note names it (`r3`); to see more, the LLM replies with only the line
`read r3 12000` (answer id, character offset, optional length). The loop
answers that from memory as the next turn: no tool runs, nothing is
re-previewed, and it is not a tool. The system prompt says how. A read
reply is never shown to the person (`onText` holds it back); progress shows
only a `read` event ("reading more of r3"). A run may read at most
`maxReads` times (default 10); past that the loop says the limit is reached,
and that turn still counts as a step. Kept answers
share a per-run cap, `keepBytes` (default 8 MiB); past it the oldest are
dropped, and an answer bigger than the cap is not kept, which its cut note
says. An excerpt contains untrusted historical tool data, delimited by
`<tool-data>` marks. It never restores a preview or grants approval. Offsets
count UTF-16 code units and pages keep Unicode pairs together. Context
retries identify the original answer even when providers reuse a call ID.
If the conversation fills up, the loop can omit older read pages and
shorten the latest one. Retries still count as AI calls.

Turns the loop removes to fit the context are kept for the run too
(`historyBytes`, default 2 MiB; oldest dropped first). The note that stands in
for them tells the LLM it can reply with only `search history <words>`; the
loop answers from memory with up to three short excerpts of the newest turns
that hold every word, inside `<tool-data>` marks, and calls no tool. A run may
search at most `maxHistorySearches` times (default 5). Either option at 0
turns the search off.

Every call sends the whole prompt again: the system prompt, the tool
definitions and the conversation so far. The result's `promptSizes` records
that size for each call, in characters, with tokens estimated at four
characters a token. The estimate includes replayable provider data and tool
signatures before routing. A provider can strip those blocks, so the count
can exceed what it sends. Only sizes appear in the report.
The first call sets the baseline. Starting with the
second call, the loop warns once when a prompt reaches three times that size
or a configured character limit. Set `promptGrowthAlert: { ratio, chars }`
to change either threshold. The loop records the warning in `promptWarnings`,
emits a `prompt` progress event and asks the LLM for shorter requests after
a tool answer.
`promptGrowthAlert: false` turns the warning off; sizes are still recorded.

When two steps in a row fail the same way and nothing new succeeds (no clean
check, preview or landed apply), the next request also asks the LLM for a
revised plan in at most eight lines (done, remaining, what changes), listing
what the run knows is left. Failing checks come first, then unapplied edits,
then polish. Each revised plan appears in the result’s `replans`. The run
allows up to `maxReplans` revised plans (default 2, zero disables replanning).
Every AI call still counts toward `maxSteps`.

Three consecutive calls to the same core tool with the same error stop the
rest of that batch. If that streak has already prompted a revised plan or
the replan budget is spent, the run stops. Otherwise the next request asks
for one revised plan and the next identical failure stops the run. A success,
different tool or changed error breaks the streak. Only calls sent to a tool
count. A local refusal, such as a request for another model, leaves the
streak unchanged. A script runner failure counts even when the server returns
ordinary JSON. A refused script step can still be corrected.

Persistent tool failures and missing kit references stop the run with reason
`problem`. An unavailable AI endpoint returns `error`, and a provider refusal
returns `refused`. The result’s `problems` list keeps up to five distinct
entries with `kind` and `what` fields. The loop removes common credentials
from diagnostics before they enter the transcript and adds a short explanation
to the summary when a problem stops the run. If the run ends before a tool
succeeds after three identical failures, the summary keeps that diagnostic
even if the AI ran out of steps or budget while revising its plan.

## Approval

The agent never approves its own edits. The host owns the gate; the loop's
decision runs inside bim-mcp's approval gate (`agentApprovalGate`, mode
`host_decided`), after the tool has re-run and re-checked the preview, on the
same proposal a person's approval card shows.

- **`askPerson(ask)`**, the default: the person is asked about each apply.
  With no way to ask (no terminal, a CI job), nothing lands.
- **`checksGated(rehearsal)`**, a trusted mode for unattended runs: the exact
  script is first applied to a throwaway copy of the model as it is now
  (`rehearseOnCopy`, through the same core tools), and the real apply lands
  only if MutinyBIM's own verdict on the rehearsal (`bim_apply_output`'s
  `verification`) is `"verified"`. Any other verdict, a rehearsal that did not
  save, or **no `verification` field at all** (a MutinyBIM build without
  "apply verifies what landed") refuses in words. Edits that export files
  always ask a person.

Both are `AgentApproval` implementations; a host can bring its own (an Approve
card backed by a ledger).

## Provenance

Every LLM call has a `bim-ai` receipt. From them the run keeps an `AgentRun`:

```ts
{ runId, agentName, endpointId, llmModel, upstreamId, aiVendor, profile, calls,
  tokens: { input, output, cacheRead, cacheWrite, reasoning, total },
  cost: { usd, source, unpricedCalls }, verified }
```

`llmModel` is what the vendor said answered, not what was asked for. `cost.usd`
is null, never a partial sum, when any call has no price. `verified` is true
because MutinyBIM made every call itself; a record an outside client sends
about itself is read back with `verified: false` (`agentRunOf(extra, { trusted })`).

Each `bim_apply_output` call carries the AgentRun so far in its MCP request
`_meta` under `mutinybim/agent-run`: the slot every host decision already
receives as `extra`. Nothing changes in the kernel, the changeset or the
stored model format. The run's result lists every apply with its status, who
approved it, the verdict (when the build reports one) and its AgentRun.

## Tests

`npx jest packages/bim-agent`. Recorded LLM replies (OpenAI Chat Completions
SSE through the real `bim-ai` client) drive the real core tools on an
in-memory model server with the local script runner. Nothing calls a network.
