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
- **Private for now** (`"private": true`).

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
| check | when an edit was saved: one read of the model back, no LLM call | |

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

After a save, the agent makes at most one independent `bim_query_elements`
call for IDs reported by the save. The call stays on the original project,
model and branch. A conflicting destination or a save with no changed IDs
skips verification. The agent never repeats the edit to get evidence.

The check compares the revision and the presence of each named element.
It cannot confirm geometry or property values. If every preview used one
level and zone, the query keeps that scope. A missing element may have moved
out of view, so that absence cannot confirm deletion. Unknown removal IDs,
other branches, connection and settings writes, and IDs beyond the limit
stay unverified. The limit is 200 IDs per read. Individual saved answers
may list only 50.

The result carries `outcome: { applied, verified, unverified, readBack }`.
A refusal, timeout (`readBackMs`, default 15 seconds), cancellation or
disagreement is reported without changing the saved model. Verification
requires no additional AI call.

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

When two steps in a row fail the same way and nothing new succeeds (no clean
check, preview or landed apply), the next request also asks the LLM for a
revised plan in at most eight lines (done, remaining, what changes), listing
what the run knows is left: failing checks first, then edits not applied, then
polish. No extra call is made; each plan is kept in the result's `replans`,
and a run replans at most `maxReplans` times (default 2).
A problem the LLM cannot fix by writing a better script (a core tool returning the same error
on three consecutive calls, an AI endpoint it cannot reach, a kit
reference that is not there) stops the run (`reason: "problem"`, or `"error"`
for the AI or `"refused"` for a declined request) instead of retrying until the step limit: the result lists it in
`problems: [{ kind, what }]` (deduplicated, at most five, keys and tokens cut
out) and the summary ends with one plain line, "The agent hit a problem: …".
A script runner failure counts even when the server returns ordinary JSON.
A refused script step can still be corrected.
The third failure stops the rest of that batch. Any successful tool call,
different tool or changed error interrupts the count. Common credentials
are redacted in diagnostics before they enter the transcript.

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
