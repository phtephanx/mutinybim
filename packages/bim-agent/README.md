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

Routing, fallbacks and budgets are `bim-ai`'s router: give it a route for
`plan`, `script` and `review`, or a `default`. A spent token or money budget
stops the run cleanly (`status: "stopped"`, `reason: "budget"`) with every
receipt so far. A step limit does the same (`reason: "steps"`). A full context
shortens older tool answers once and retries.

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
