# Save and approval protocol verification

An opt-in check of two small TLA+ models and a replay against MutinyBIM's
sequencer. No server, MCP tool, repository CI gate, or production command is
added. Use a clean checkout when saving evidence about a commit.

## Run

Use Node 22 or newer and the usual `npm ci` setup for the replay. The model
checks use Java and the official [TLA+ tools v1.7.4 JAR](https://github.com/tlaplus/tlaplus/releases/tag/v1.7.4)
as an external command. Keep it outside the repository. The tested JAR's
SHA-256 is `936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88`.

From the repository root:

```sh
node tools/formal-verification/protocol/verify.mjs --tlc /path/to/tla2tools.jar --out /path/to/new-protocol-evidence
```

Omit `--out` to use a new temporary directory. Set `TLA_TOOLS_JAR` instead of
passing `--tlc` if you prefer. `--only save`, `--only replay`, or
`--only approval` selects a lane. The command exits nonzero for a failed
check or incomplete run. `evidence.json` identifies the claims, source commit,
scope, tool version, and hashes of the model, configuration, and result files.
Each lane keeps the TLC log. Replay also keeps the extracted event tuples and
the sequencer result. Clean up the generated directory when no longer needed.

## What was checked

| Lane | What it says | What it does not say |
| --- | --- | --- |
| `SaveRetry.tla` | Every reachable state in this finite model has one durable commit per key, no stale-lease commit, and no saved response before a matching durable commit. | The store append is atomic by assumption. Only fresh digest-bearing keys are modeled. No claim about Postgres, old answers, pruning, access policy, or how soon a save completes. |
| `replay.mts` | Four legal schedules from TLC also work in the real `Sequencer` and `GroupCommitMemoryStore`. They cover a write lost over failover, a completed save retried after failover, an in-flight key reused with changed content, and two independent edits. | A controlled pause before the store write supplies the schedule. The database, process kill, and network are not part of this test. |
| `ApprovalApply.tla` | A checked *contract* for one human-approved preview. The exact branch, person, output and revision must match. The durable boundary rechecks the revision and the edit lands at most once. | This is not a proof of hosted approval storage, output binding, or atomic approval consumption. Direct edits and library saves are out of scope. |

The save model uses two clients, two keys, two command payloads and one
lease takeover. It separates the published decision from the durable log
and allows a late write from the old lease to return. The approval model
uses two branches, two people, two output identities and two competing
apply attempts. An unrelated edit can advance either branch before or after
approval. A declined or abandoned request has no happy-path transition.

These are finite safety checks, not a proof across arbitrary system sizes.
A stopped client or an approval that is never answered is allowed. The runs
do not assert progress or treat a terminal scenario as a deadlock failure.

## Controls that must fail

The save check removes one rule at a time: duplicate suppression, the lease
fence, durable-before-ack ordering, or payload matching. The approval check
removes the human gate, branch binding, output binding, or final revision
check. A missing final check is tested both against an unrelated edit and
against two competing applies. Passing means TLC found the named invariant
violation for every weakened model. Syntax errors and unrelated violations
don't count.

The replay schedules come from deliberately negated reachability checks in
the **unmodified** save model. TLC reports the shortest schedule that reaches
each goal. Those are coverage witnesses, not counterexamples to the safety
rules. Before reporting a pass, the replay must also reject the first witness
with a deliberately wrong expected committed revision.

## Connection to the implementation

`packages/bim-sync/src/sequencer.ts` separates decisions shown to peers from
the outcome returned to the author after durability. The replay subclasses
only the timing of `GroupCommitMemoryStore.flush`. Its normal lease fence,
append, key conflict handling and outcome logic still execute.

`packages/bim-mcp/src/scripts/tools.ts` compares the output hash and revision
before asking the host to approve. The apply path checks the revision again
before landing. The formal contract also requires exact approval identity
across an asynchronous resume. `apps/mutinybim-web/src/assistant-approvals.ts`
implements the hosted approval bookkeeping. The bounded check deliberately
does not treat a review of those paths as evidence that the production
deferred workflow meets every part of the modeled contract.

Related implementation tests can be rerun independently:

```sh
npx jest --runInBand --runTestsByPath packages/bim-sync/__tests__/r8-key-reuse.test.ts packages/bim-mcp/__tests__/apply-names-differing-field.test.ts packages/bim-mcp/__tests__/script-sent-once.test.ts packages/bim-mcp/__tests__/oss-local-end-to-end.test.ts
npx tsc -p tools/formal-verification/protocol/tsconfig.json
```
