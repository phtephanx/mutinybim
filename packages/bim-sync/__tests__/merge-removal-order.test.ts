/**
 * @jest-environment node
 *
 * A merge lands a removal no sooner than the records on Main that still stand
 * on what it removes. Replacing a circuit's conduit removes run segments
 * (electrical) that the circuit (filed under architecture) names on Main:
 * landing the electrical part first and alone was refused by the kernel, and
 * then everything else waited on it, so nothing could land. Every case goes
 * through `applyMerge` with Main's own sequencer.
 */
import { asElementId, validateModel, type BimElement, type Command, type MergeApprovalRecord, type PartTypeDefinition } from "@permitzip/bim-kernel";
import { loadType, referenceDistribution } from "../../bim-kernel/__tests__/fixtures/electrical-building";
import { applyMerge, InMemoryBranchHost, previewMerge, sequencerLander, type ApplyOutcome, type ApprovalSnapshot, type MergeApprovalSource, type MergeSides } from "../src";
import { attach, avery, expectAnswer, settle } from "./support/b8-branch-host";

const PROPOSAL = "33333333-3333-4333-8333-333333333333";
const LEAD = { ref: avery.id, label: "Avery" };
const who = { userId: avery.id, token: "t", canEdit: true };

const conduit = (prefix: string, y: number): Command => ({
  type: "route_run", idPrefix: prefix, levelId: "lvl-1", domain: "conduit", system: { id: "power", kind: "power", name: "Power" },
  size: { shape: "conduit", tradeSizeMm: 50.8, conduitType: "emt" }, elevationMm: 2500, points: [{ x: 0, y }, { x: 5000, y }],
});
const assign = (linkId: string, ...realizedBy: string[]): Command => ({ type: "edit_service_link", linkId, realizedBy });
const remove = (...ids: string[]): Command => ({ type: "delete_elements", ids, policy: "disconnect" });
const replaceConduit = [conduit("new", 300), assign("f-h1", "new-s1"), remove("old-s1")];
const circuit: Command = { type: "create_service_link", linkId: "c-rtu", sourceId: "h1", members: [{ elementId: "rtu" }] };
const coldWater: Command = {
  type: "route_run", idPrefix: "cw", levelId: "lvl-1", domain: "pipe", system: { id: "dcw", kind: "domestic_cold_water", name: "Cold water" },
  size: { shape: "pipe", nominalMm: 25.4, material: "copper" }, from: { kind: "part", partId: "unit", connectorId: "cw" }, points: [{ x: 5000, y: 9000 }],
};
const UNIT: PartTypeDefinition = {
  familyName: "Unit", typeName: "Water cooled", category: "mechanical_equipment", typeParams: [], typeValues: {}, instanceParams: [],
  connectors: [{ id: "cw", label: "Cold water", domain: "pipe", systemKind: "domestic_cold_water", position: [300, 0, 300], direction: [1, 0, 0], shape: "round", diameter: 25.4 }],
  geometry: [{ kind: "box", center: [0, 0, 300], size: [600, 300, 600] }], symbol: [{ kind: "rect", center: [0, 0], size: [600, 300] }],
  tagFields: ["mark"], source: { kind: "builtin", libraryVersion: "test" },
};

interface Run {
  /** On Main before the branch starts, after the shared building. */
  readonly before?: readonly Command[];
  readonly edits: readonly Command[];
  /** Disciplines nobody approves. */
  readonly unapproved?: readonly string[];
  /** The branch's removals are kept as records marked `deleted`, not dropped. */
  readonly soft?: boolean;
}

/** A sample building, a branch with `edits`, and its approved parts landed on Main. */
async function merge({ before = [], edits, unapproved = [], soft }: Run) {
  const b = referenceDistribution();
  b.place("rtu", "mech3", { voltage: 480, load_va: 9000 }, "RTU-1");
  b.ok({ type: "place_part", partId: "unit", typeId: "type-unit", partType: UNIT, levelId: "lvl-1", position: { x: 0, y: 9000 }, mark: "U-1", values: {} });
  for (const command of [conduit("old", 0), assign("f-h1", "old-s1"), ...before]) b.ok(command);
  b.valid();
  let sidesNow: (() => Promise<MergeSides>) | undefined;
  const host = await InMemoryBranchHost.start({ ...b.head, modelId: "site-1" }, {}, (session) => {
    sidesNow = session.sides;
    return async (msg) => ({ type: "merge_refused", requestId: msg.requestId, message: "unused" });
  });
  const main = attach(host.main.hub, avery, "main", { modelId: "site-1" });
  await settle();
  const { branch } = expectAnswer(await main.client.request({ type: "branch_create", name: "Conduit" }), "branch_saved");
  const served = await host.open(branch.modelId);
  if (!served) throw new Error("branch not served");
  const edit = attach(served.hub, avery, "edit", { modelId: branch.modelId });
  await settle();
  for (const command of edits) {
    edit.client.submit(command);
    await settle();
  }
  expect(edit.outcomes.map((o) => o.status)).toEqual(edits.map(() => "committed"));
  if (!sidesNow) throw new Error("no merge session");
  const read = await sidesNow();
  const sides = soft ? softDeleted(read) : read;

  const approvals: MergeApprovalRecord[] = [];
  const snapshot = (): ApprovalSnapshot => ({ responsibilities: [], approvals, leads: [LEAD], rules: {} });
  const source: MergeApprovalSource = {
    responsibilitiesFor: async () => snapshot(),
    proposalFor: async () => ({ ...snapshot(), proposal: { id: PROPOSAL, baseModelId: "site-1", branchId: branch.branchId, status: "open", proposedBy: avery.id } }),
  };
  const preview = await previewMerge(sides, source, who);
  if (!preview.ok) throw new Error(preview.message);
  expect(preview.preview.conflicts).toEqual([]);
  for (const part of preview.preview.parts) {
    if (unapproved.includes(part.discipline)) continue;
    approvals.push({ responsibilityId: null, approverRef: LEAD.ref, approverLabel: LEAD.label, decision: "approved", seenBranchHead: preview.preview.branchHead, decidedAt: "2026-11-01T06:00:00Z", deltaDigest: part.deltaDigest });
  }
  const start = (await host.main.store.head()).revision;
  const out = await applyMerge(sides, source, sequencerLander({ sequencer: host.main.sequencer, actor: avery, branchModelId: branch.modelId }), who, PROPOSAL);
  const head = await host.main.store.head();
  expect(validateModel(head)).toEqual([]);
  return { ...landed(out), parts: preview.preview.parts, revisions: head.revision - start, head };
}

function landed(out: ApplyOutcome) {
  if (!out.ok) throw new Error(out.message);
  return { allLanded: out.allLanded, landed: out.landed.map((p) => p.discipline).sort(), waiting: out.waiting };
}

/** The same branch, its removed records kept and marked `deleted`. */
function softDeleted(sides: MergeSides): MergeSides {
  const history = sides.branchHistory;
  return { ...sides, branchHistory: {
    headRevision: () => history.headRevision(),
    changesBetween: (from, to) => history.changesBetween(from, to),
    ...(history.settingsAt ? { settingsAt: (revision: number) => history.settingsAt!(revision) } : {}),
    async elementsAt(revision, ids) {
      const records = { ...await history.elementsAt(revision, ids) };
      const gone = new Set(ids.filter((id) => !records[id]));
      for (const cs of await history.changesBetween(0, revision)) {
        for (const el of cs.elements) if (gone.has(el.id)) records[el.id] = { ...el, deleted: true } as BimElement;
        for (const [id, el] of Object.entries(cs.before ?? {})) if (el && gone.has(asElementId(id))) records[id] = { ...el, deleted: true } as BimElement;
      }
      return records;
    },
  } };
}

test.each([false, true])("replacing a circuit's conduit lands with the circuit in one revision (soft-deleted records: %s)", async (soft) => {
  const out = await merge({ edits: replaceConduit, soft });
  expect(out.parts.map((p) => [p.discipline, [...p.elementIds].sort()])).toEqual([["electrical", ["new-s1", "old-s1"]], ["architecture", ["f-h1"]]]);
  expect(out).toMatchObject({ allLanded: true, landed: ["architecture", "electrical"], waiting: [], revisions: 1 });
  expect(out.head.elements["f-h1"]).toMatchObject({ realizedBy: ["new-s1"] });
  const old = out.head.elements["old-s1"];
  if (soft) expect(old).toMatchObject({ deleted: true });
  else expect(old).toBeUndefined();
});

test("a conduit a circuit still uses on Main waits for the circuit's approval, and says so", async () => {
  const out = await merge({ edits: [assign("f-h1"), remove("old-s1")], unapproved: ["architecture"] });
  expect(out).toMatchObject({ landed: [], revisions: 0 });
  expect(out.waiting.find((w) => w.discipline === "electrical")?.words)
    .toBe("Electrical can't land alone: run segment old-s1 depends on service link f-h1 in Architecture, which is still waiting.");
});

test.each([false, true])("records made and removed on the branch, never on Main, hold nothing back (soft-deleted: %s)", async (soft) => {
  const edits = [conduit("try", 600), assign("f-h1", "old-s1", "try-s1"), assign("f-h1", "old-s1"), remove("try-s1"), conduit("new", 300),
    { type: "edit_service_link", linkId: "f-t1", description: "Transformer" } as const];
  const out = await merge({ edits, soft, unapproved: ["architecture"] });
  expect(out).toMatchObject({ landed: ["electrical"], revisions: 1 });
  expect(out.waiting.map((w) => w.discipline)).toEqual(["architecture"]);
  expect(out.head.elements["new-s1"]).toBeDefined();
});

test("an unused conduit's removal still lands alone while an unrelated circuit edit waits", async () => {
  const out = await merge({ before: [conduit("spare", 900)], edits: [remove("spare-s1"), { type: "edit_service_link", linkId: "f-h1", description: "Distribution" }], unapproved: ["architecture"] });
  expect(out).toMatchObject({ landed: ["electrical"], revisions: 1 });
  expect(out.waiting.map((w) => w.discipline)).toEqual(["architecture"]);
  expect(out.head.elements["spare-s1"]).toBeUndefined();
});

test("a part joined to an edited circuit still lands alone when the joint itself didn't change", async () => {
  const out = await merge({
    before: [circuit], unapproved: ["architecture"],
    edits: [{ type: "edit_service_link", linkId: "c-rtu", description: "Rooftop unit" }, { type: "set_parameters", id: "rtu", scope: "instance", values: { load_va: 8000 } }],
  });
  expect(out).toMatchObject({ landed: ["mechanical"], revisions: 1 });
  expect(out.waiting.map((w) => w.discipline)).toEqual(["architecture"]);
});

// The kernel refuses one end of these without the other, whichever part goes first.
test.each<[string, Run]>([
  ["a circuit removed from its panel and unit", { before: [circuit], edits: [remove("c-rtu")] }],
  ["a circuit added to a panel and unit", { edits: [circuit] }],
  ["a unit removed from its circuit", { before: [circuit], edits: [remove("rtu")] }],
  ["a pipe removed from a unit", { before: [coldWater], edits: [remove("cw-s1")] }],
  ["a unit removed from its pipe", { before: [coldWater], edits: [remove("unit")] }],
])("both ends of a joint land together: %s", async (_name, run) => {
  const out = await merge(run);
  expect(out.parts.length).toBeGreaterThan(1);
  expect(out).toMatchObject({ allLanded: true, waiting: [], revisions: 1 });
});

test("a circuit moved to another connector on the same unit lands with the connector change", async () => {
  const load = loadType("Dual supply unit", "mechanical_equipment", 3);
  const connector = load.connectors[0]!;
  const dual: PartTypeDefinition = { ...load, connectors: [connector, { ...connector, id: "second", label: "Second", position: [100, 0, 300] }] };
  const before: Command[] = [
    { type: "place_part", partId: "dual", typeId: "type-dual", partType: dual, levelId: "lvl-1", position: { x: 5000, y: 8000 },
      mark: "DUAL", values: { voltage: 480, load_va: 9000 } },
    { type: "create_service_link", linkId: "feed-dual", sourceId: "h1", members: [{ elementId: "dual", connector: "power" }] },
  ];
  const edits: Command[] = [
    { type: "remove_link_members", linkId: "feed-dual", elementIds: ["dual"] },
    { type: "add_link_members", linkId: "feed-dual", members: [{ elementId: "dual", connector: "second" }] },
  ];
  const out = await merge({ before, edits });
  expect(out).toMatchObject({ allLanded: true, waiting: [], revisions: 1 });
  expect(out.head.elements.dual).toMatchObject({ served: { second: "feed-dual" } });
  const held = await merge({ before, edits, unapproved: ["architecture"] });
  expect(held).toMatchObject({ landed: [], revisions: 0 });
  expect(held.head.elements.dual).toMatchObject({ served: { power: "feed-dual" } });
});
