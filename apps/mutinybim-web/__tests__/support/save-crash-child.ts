/**
 * A process that edits one model as fast as it can and prints what it has been
 * told is saved, until it is killed (model-save-crash.test.ts). Main and two
 * branches are edited at once, so writes overlap edits all the time.
 */
import { writeSync } from "node:fs";
import type { Command } from "@permitzip/bim-kernel";
import { ModelStore } from "../../src/models";

const [dir, modelId, run] = process.argv.slice(2) as [string, string, string];
const say = (...words: (string | number)[]) => writeSync(1, `${words.join(" ")}\n`);

async function main(): Promise<void> {
  // Every encoded changeset is followed by a pause, so a kill lands inside a sliced save as often as possible.
  let now = 0;
  performance.now = () => (now += 50);
  const store = new ModelStore(dir);
  const host = await store.host(modelId);
  let seq = 0;
  const edit = async (on: string, command: (n: number) => Command) => {
    const { sequencer } = (await host.open(on)) ?? host.main;
    const n = (seq += 1);
    say("sent", on, n);
    const outcome = await sequencer.submit({ idempotencyKey: `crash-${run}-${n}-key`, baseRevision: (await sequencer.head()).revision,
      actor: { id: "sam", name: "Sam", kind: "human" }, command: command(n) });
    if (outcome.status !== "committed") throw new Error(JSON.stringify(outcome));
    say("saved", on, outcome.revision, `crash-${run}-${n}-key`);
    return outcome.revision;
  };
  const raise = (n: number): Command => ({ type: "update_level", levelId: "roof", elevationMm: 9000 + Number(run) * 10_000 + n });
  const forever = async (on: string, confirm: boolean) => {
    for (;;) {
      // Two edits close together: the second is decided while the first one's save is out.
      const [, revision] = await Promise.all([edit(on, raise), edit(on, raise)]);
      if (confirm && await store.confirmSavedRevision(modelId, revision)) say("confirmed", on, revision);
    }
  };
  const branches = await host.registry.list(modelId);
  say("ready");
  await Promise.all([forever(modelId, true), ...branches.map(branch => forever(branch.modelId, false))]);
}
void main().catch((error: unknown) => { console.error(error); process.exit(1); });
