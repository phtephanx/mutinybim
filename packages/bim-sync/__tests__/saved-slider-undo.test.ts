/** @jest-environment node */
import { builtinPartType, canonicalJson, PARTS_DATUM_FRAMES_FEATURE, PARTS_SAVED_SLIDER_FEATURE, savedSliderStatus, type Command } from "@permitzip/bim-kernel";
import { showcaseSavedSliderSheet } from "../../bim-first-party/src/seed/showcase-saved-slider";
import { twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";
import { clientProtocol, InMemoryBranchHost, type CommitOutcome } from "../src";
import { avery, settle } from "./support/b8-branch-host";

const childId = "showcase-slider-shuttle";

async function send(host: InMemoryBranchHost, command: Command, idempotencyKey: string) {
  const { revision } = await host.main.store.head();
  return host.main.sequencer.submit({ actor: avery, command, idempotencyKey, baseRevision: revision });
}

// Reopen a new host from serialized history so undo has to find the original
// attachment revision. Neither authoring nor parking uses the travel checker.
async function reopenSlider() {
  const initial = twoLevels("saved-slider-undo").head;
  const host = await InMemoryBranchHost.start(initial);
  for (const [i, command] of showcaseSavedSliderSheet().entries()) {
    if (command.type !== "place_part" && command.type !== "set_straight_slider") continue;
    expect(await send(host, command, "slider-fixture-" + i)).toMatchObject({ status: "committed" });
  }
  const snapshot = JSON.parse(JSON.stringify(await host.snapshot()));
  const reopened = await InMemoryBranchHost.start(initial, {}, null, {}, snapshot);
  expect(canonicalJson(await reopened.main.store.head())).toBe(canonicalJson(await host.main.store.head()));
  return reopened;
}

test("a restarted host can park a saved slider without checking travel", async () => {
  const host = await reopenSlider();
  expect(savedSliderStatus(await host.main.store.head(), childId)).toMatchObject({ state: "aligned", attachment: { parked: "Home" } });
  expect(await send(host, { type: "park_straight_slider", childId, at: "Transfer" }, "park-after-restart")).toMatchObject({ status: "committed" });
  expect(savedSliderStatus(await host.main.store.head(), childId)).toMatchObject({ state: "aligned", attachment: { parked: "Transfer" } });
});

test.each(["detach", "undo"])("a peer missing only saved sliders cannot erase the relation via %s", async mode => {
  const host = await reopenSlider();
  const { hub, store } = host.main;
  const before = await store.head();
  const messages: { type: string; idempotencyKey?: string; outcome?: CommitOutcome }[] = [];
  const conn = { id: "older", send: (s: string) => messages.push(JSON.parse(s)) };
  hub.join(conn, { actorId: avery.id, canWrite: true });
  const protocol = clientProtocol();
  const features = protocol.features.filter(f => f !== PARTS_SAVED_SLIDER_FEATURE);
  const command: Command = mode === "detach"
    ? { type: "set_straight_slider", childId, attachment: null }
    : { type: "undo", revision: before.revision };
  try {
    await hub.handle(conn, JSON.stringify({ type: "hello", actor: avery, lastRevision: -1, protocol: { ...protocol, features } }));
    await settle();
    expect(messages.map(m => m.type)).toContain("welcome");
    expect(hub.everyoneReads(PARTS_SAVED_SLIDER_FEATURE)).toBe(false);
    const idempotencyKey = "older-peer-" + mode;
    const request = { actor: avery, baseRevision: before.revision, command, idempotencyKey };
    await hub.handle(conn, JSON.stringify({ type: "command", request }));
    await settle();
    const outcome = messages.find(m => m.type === "outcome" && m.idempotencyKey === idempotencyKey)?.outcome;
    expect(outcome).toMatchObject({ status: "rejected", error: { code: mode === "undo" ? "undo_refused" : "invalid_value", elementIds: [childId] } });
    expect(canonicalJson(await store.head())).toBe(canonicalJson(before));

    const other = await send(host, { type: "create_level", levelId: "other", name: "Other", elevationMm: 6000 }, "add-unrelated");
    if (other.status !== "committed") throw Error(other.error.message);
    expect(await send(host, { type: "undo", revision: other.revision }, "undo-unrelated")).toMatchObject({ status: "committed" });
    expect(savedSliderStatus(await store.head(), childId).state).toBe("aligned");
  } finally {
    hub.leave(conn);
  }
  expect(hub.everyoneReads(PARTS_SAVED_SLIDER_FEATURE)).toBe(true);
  expect(await send(host, command, "current-" + mode)).toMatchObject({ status: "committed" });
  expect(savedSliderStatus(await store.head(), childId).state).toBe("absent");
});

test.each([
  { action: "restore", from: 0, to: null },
  { action: "remove", from: null, to: 0 },
  { action: "move", from: 0, to: 75 },
])("a peer missing only datum frames cannot $action a frame through Undo", async ({ from, to }) => {
  const host = await InMemoryBranchHost.start(twoLevels("datum-undo").head);
  const { hub, store } = host.main;
  const typeId = "datum-type";
  const template = builtinPartType("builtin:plumbing-lavatory@1");
  if (!template) throw Error("Missing fixture type");
  const save = (x: number | null): Command => ({
    type: "save_part_types",
    types: [{ typeId, definition: x === null ? template.definition : {
      ...template.definition, datumFrames: [{ name: "Axis", originMm: [x, 0, 0], yawDeg: 0 }],
    } }],
  });
  expect(await send(host, save(from), "initial")).toMatchObject({ status: "committed" });
  const original = (await store.head()).elements[typeId];
  expect(await send(host, save(to), "edit")).toMatchObject({ status: "committed" });
  const before = await store.head();
  const undo: Command = { type: "undo", revision: before.revision };
  const messages: { type: string; idempotencyKey?: string; outcome?: CommitOutcome }[] = [];
  const conn = { id: "no-datums", send: (s: string) => messages.push(JSON.parse(s)) };
  const protocol = clientProtocol();
  const features = protocol.features.filter(f => f !== PARTS_DATUM_FRAMES_FEATURE);
  hub.join(conn, { actorId: avery.id, canWrite: true });
  try {
    await hub.handle(conn, JSON.stringify({ type: "hello", actor: avery, lastRevision: -1, protocol: { ...protocol, features } }));
    await settle();
    expect(messages.map(m => m.type)).toContain("welcome");
    expect(hub.everyoneReads(PARTS_DATUM_FRAMES_FEATURE)).toBe(false);
    expect(hub.everyoneReads(PARTS_SAVED_SLIDER_FEATURE)).toBe(true);
    for (const command of [save(from), undo]) {
      const idempotencyKey = "older-" + command.type;
      const request = { actor: avery, baseRevision: before.revision, command, idempotencyKey };
      await hub.handle(conn, JSON.stringify({ type: "command", request }));
      await settle();
      const outcome = messages.find(m => m.type === "outcome" && m.idempotencyKey === idempotencyKey)?.outcome;
      expect(outcome).toMatchObject({ status: "rejected", error: {
        code: command.type === "undo" ? "undo_refused" : "invalid_value", elementIds: [typeId],
      } });
      expect(canonicalJson(await store.head())).toBe(canonicalJson(before));
    }
    const other = await send(host, { type: "create_level", levelId: "other", name: "Other", elevationMm: 6000 }, "other");
    if (other.status !== "committed") throw Error(other.error.message);
    expect(await send(host, { type: "undo", revision: other.revision }, "undo-other")).toMatchObject({ status: "committed" });
  } finally {
    hub.leave(conn);
  }
  expect(hub.everyoneReads(PARTS_DATUM_FRAMES_FEATURE)).toBe(true);
  expect(await send(host, undo, "compatible-undo")).toMatchObject({ status: "committed" });
  const restored = (await store.head()).elements[typeId];
  if (original?.kind !== "part_type" || restored?.kind !== "part_type") throw Error("Missing part type");
  expect(restored.definition.datumFrames).toEqual(original.definition.datumFrames);
});
