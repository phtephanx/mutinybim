/** @jest-environment node */
import { DEFAULT_SETTINGS, VIEW_SCHEMATIC_DETAIL_FEATURE, asRevision, type Actor, type Command } from "@permitzip/bim-kernel";
import { InMemoryCommitStore, Sequencer, SyncHub, clientProtocol, serverProtocol, type Protocol } from "../src";

const actor: Actor = { id: "avery", name: "Avery", kind: "human" };
const overrides = { pipe: { detailLevel: "fine", singleLineBelowMm: 0 }, duct: { detailLevel: "coarse" } } as const;
const edit: Command = {
  type: "batch_edits",
  commands: [{ type: "set_view_properties", viewId: "plan", props: { categoryOverrides: overrides } }],
};

function older(protocol: Protocol): Protocol {
  return { ...protocol, features: protocol.features.filter(f => f !== VIEW_SCHEMATIC_DETAIL_FEATURE) };
}

async function setup(protocol = serverProtocol()) {
  const seq = await Sequencer.start(new InMemoryCommitStore({
    modelId: "detail", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS,
  }));
  const hub = new SyncHub(seq, { protocol });
  async function join(id: string, peer: Protocol) {
    const conn = { id, send: () => {} };
    hub.join(conn, { actorId: actor.id, canWrite: true });
    await hub.handle(conn, JSON.stringify({ type: "hello", actor, lastRevision: -1, protocol: peer }));
    return () => hub.leave(conn);
  }
  let key = 0;
  const submit = async (command: Command) => seq.submit({
    actor, command, idempotencyKey: "detail-edit-" + ++key, baseRevision: (await seq.head()).revision,
  });
  await join("editor", clientProtocol());
  expect(await submit({ type: "create_level", levelId: "l1", name: "Level 1", elevationMm: 0 })).toMatchObject({ status: "committed" });
  const made = await submit({
    type: "create_view", viewId: "plan", name: "Plan", viewType: "floor_plan",
    props: { level: "Level 1" }, crop: { min: { x: 0, y: 0 }, max: { x: 6000, y: 4000 } },
  });
  if (made.status !== "committed") throw new Error(made.error.message);
  return { join, submit, seq };
}

const refused = { status: "rejected", error: { message: expect.stringContaining("Per-category detail levels") } };

it("saves schematic detail once every connected editor can read it", async () => {
  const { join, submit, seq } = await setup();
  const leave = await join("older", older(clientProtocol()));
  expect(await submit(edit)).toMatchObject(refused);
  expect(await submit({ type: "set_view_properties", viewId: "plan", props: { categoryOverrides: { pipe: { visible: true } } } }))
    .toMatchObject({ status: "committed" });
  leave();
  const saved = await submit(edit);
  if (saved.status !== "committed") throw new Error(saved.error.message);
  expect((await seq.head()).elements.plan).toMatchObject({ props: { categoryOverrides: overrides } });
});

it("still refuses schematic detail on an older server without changing the view", async () => {
  const { submit, seq } = await setup(older(serverProtocol()));
  const before = await seq.head();
  expect(await submit(edit)).toMatchObject(refused);
  expect(await seq.head()).toEqual(before);
});
