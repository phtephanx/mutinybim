import { DEFAULT_SETTINGS, asElementId, asRevision, commandSchema, executeCommand, withUpgradePolicy, type Command, type ModelState } from "@permitzip/bim-kernel";
import { building, checkScriptOutput, defineScript, runScript, sliceModel, type ZoneCeilingAssemblyReport, type ZoneCeilingAssemblySpec } from "@permitzip/bim-script";
import { serverProtocol } from "@permitzip/bim-sync";
import setup from "../examples/zone-ceiling-evidence";

const features = serverProtocol().features;
const zoneId = "sample-ceiling-zone";
function apply(model: ModelState, cmd: Command): ModelState {
  const result = withUpgradePolicy(() => true, () => executeCommand(model, commandSchema.parse(cmd)));
  if (!result.ok) throw new Error(result.error.message);
  return { ...result.model, revision: asRevision(Number(model.revision) + 1) };
}

async function seeded(): Promise<ModelState> {
  const empty: ModelState = { modelId: "zone-ceiling-test", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const result = await runScript(setup, { slice: sliceModel(empty, setup.manifest.reads, [], features), values: {}, scriptHash: "zone-fixture" });
  let built: ModelState | undefined;
  const checked = checkScriptOutput(empty, result, { features, pictures: false, onAfterEdits(model) { built = model; } });
  if (!checked.ok || !built) throw new Error("Expected a native zone fixture.");
  return { ...built, revision: asRevision(12) };
}

async function review(m: ModelState, spec: ZoneCeilingAssemblySpec = { zoneId }, options?: { readonly partial?: boolean; readonly edited?: boolean }) {
  const script = defineScript({ kind: "layout", reads: options?.partial ? { levels: true, kinds: ["wall", "space", "zone"] } : { all: true },
    parameters: {}, run(ctx) {
      if (options?.edited) building.editSpace(ctx, "zone-alpha", { name: "Working update" });
      ctx.report("Ceiling provenance", building.zoneCeilingAssembly(ctx, spec));
    } });
  const result = await runScript(script, { slice: sliceModel(m, script.manifest.reads, [], features), values: {}, scriptHash: "assembly-review" });
  if (result.kind !== "edits" || !result.report?.length) throw new Error("Expected an assembly report.");
  return { result, report: result.report[0]!.value as unknown as ZoneCeilingAssemblyReport };
}

it("uses native zone members and authored hosts, retaining the exact type and value owner versions", async () => {
  const m = await seeded(), same = JSON.stringify(m);
  const actual = await review(m, { zoneId, expected: { modelId: m.modelId, revision: m.revision } });
  expect(actual.result.steps).toBe(0);
  expect(JSON.stringify(m)).toBe(same);
  const type = { id: "example-ceiling-type", kind: "element_type", version: m.elements["example-ceiling-type"]!.version };
  expect(actual.report).toMatchObject({ status: "reviewed", snapshot: { modelId: m.modelId, revision: m.revision },
    zone: { id: zoneId, kind: "zone", version: m.elements[zoneId]!.version, purpose: "thermal" },
    rooms: [
      { status: "read_at_seed", roomId: "zone-alpha", room: { id: "zone-alpha", version: m.elements["zone-alpha"]!.version },
        ceiling: { id: "alpha-ceiling", version: m.elements["alpha-ceiling"]!.version }, heightAboveLevel: { value: 2.7 },
        statedHeight: { status: "read", value: { value: 2.6 }, source: { id: "zone-alpha" } }, statementComparison: "differs_at_seed",
        ceilingType: { status: "read", value: type.id, source: type }, material: { value: "architecture.act_ceiling", source: type },
        layerSet: { value: "firm:example-tile-layers", source: type } },
      { status: "read_at_seed", roomId: "zone-beta", ceiling: { id: "beta-ceiling" }, statementComparison: "not_read" },
      { status: "missing", roomId: "zone-gamma", reason: expect.stringMatching(/No native ceiling names/) },
    ],
    heightAboveLevel: { status: "partial", groups: [{ value: { value: 2.7 }, roomIds: ["zone-alpha", "zone-beta"] }], notReadRoomIds: ["zone-gamma"] },
    materialReference: { status: "partial", groups: [{ value: "architecture.act_ceiling", roomIds: ["zone-alpha", "zone-beta"] }], notReadRoomIds: ["zone-gamma"] },
  });
});

it("keeps known disagreement visible while another member is missing, and reads actual saved membership changes", async () => {
  const initial = await seeded();
  let m = apply(initial, { type: "create_element_type", typeId: "other-type", name: "Other native definition", forKinds: ["ceiling"],
    values: { "material.id": "architecture.gypsum_board", "material.layer_set": "firm:other-layers" } });
  m = apply(m, { type: "edit_ceiling", ceilingId: "beta-ceiling", typeId: "other-type", heightMm: 2900 });
  const changed = await review(m);
  expect(changed.report).toMatchObject({ status: "reviewed", snapshot: { revision: m.revision },
    heightAboveLevel: { status: "disagrees", groups: [{ value: { value: 2.7 }, roomIds: ["zone-alpha"] }, { value: { value: 2.9 }, roomIds: ["zone-beta"] }], notReadRoomIds: ["zone-gamma"] },
    ceilingType: { status: "disagrees", notReadRoomIds: ["zone-gamma"] },
    materialReference: { status: "disagrees", groups: [{ value: "architecture.act_ceiling" }, { value: "architecture.gypsum_board" }] },
    layerSetReference: { status: "disagrees" },
  });
  m = apply(m, { type: "edit_zone", zoneId, removeSpaceIds: ["zone-beta", "zone-gamma"] });
  expect((await review(m)).report).toMatchObject({ status: "reviewed", rooms: [{ roomId: "zone-alpha", status: "read_at_seed" }],
    heightAboveLevel: { status: "agrees", notReadRoomIds: [] }, materialReference: { status: "agrees" } });
  expect((await review(m, { zoneId, expected: { modelId: initial.modelId, revision: initial.revision } })).report).toMatchObject({ status: "not_checked", message: expect.stringMatching(/changed/) });
});

it("refuses to pick overlapping hosts or substitute a ceiling whose opening excludes the stored seed", async () => {
  const m = await seeded(), alpha = m.elements["alpha-ceiling"];
  if (alpha?.kind !== "ceiling") throw new Error("Expected one native ceiling fixture.");
  const overlapping = apply(m, { type: "create_ceiling", ceilings: [{ ceilingId: "alpha-other", levelId: alpha.levelId,
    spaceId: "zone-alpha", outline: [...alpha.outline], heightMm: 2500 }] });
  expect((await review(overlapping)).report).toMatchObject({ status: "reviewed", rooms: [
    { roomId: "zone-alpha", status: "ambiguous", ceilingCandidates: { total: 2, shown: [{ id: "alpha-ceiling" }, { id: "alpha-other" }] } },
    { roomId: "zone-beta", status: "read_at_seed" }, { roomId: "zone-gamma", status: "missing" },
  ] });
  const x = Math.min(...alpha.outline.map(p => p.x)) + 500;
  const y = Math.min(...alpha.outline.map(p => p.y)) + 500;
  const withHole = apply(m, { type: "edit_ceiling", ceilingId: alpha.id, holes: [[
    { x, y }, { x, y: y + 2000 }, { x: x + 2000, y: y + 2000 }, { x: x + 2000, y },
  ]] });
  expect((await review(withHole)).report).toMatchObject({ status: "reviewed", rooms: [{ roomId: "zone-alpha", status: "not_checked", reason: expect.stringMatching(/covers/) },
    { roomId: "zone-beta" }, { roomId: "zone-gamma" }], heightAboveLevel: { status: "partial", notReadRoomIds: ["zone-alpha", "zone-gamma"] } });
});

it("distinguishes partial/staged reads and missing native member records from actual agreement", async () => {
  const m = await seeded();
  expect((await review(m, { zoneId }, { partial: true })).report).toMatchObject({ status: "not_checked", message: expect.stringMatching(/complete/) });
  expect((await review(m, { zoneId }, { edited: true })).report).toMatchObject({ status: "not_checked", message: expect.stringMatching(/other edits/) });
  const z = m.elements[zoneId];
  if (z?.kind !== "zone") throw new Error("Expected a native zone.");
  const bad = { ...m, elements: { ...m.elements, [z.id]: { ...z, bounds: { kind: "spaces" as const, spaceIds: [asElementId("former")], }, spaceIds: [asElementId("former")] } } };
  expect((await review(bad)).report).toMatchObject({ status: "reviewed", rooms: [{ roomId: "former", status: "missing", reason: expect.stringMatching(/missing/) }],
    heightAboveLevel: { status: "not_read", groups: [], notReadRoomIds: ["former"] } });
});


it("does not count inherited references from a stored type for another native class", async () => {
  const model = await seeded(), type = model.elements["example-ceiling-type"];
  if (type?.kind !== "element_type") throw new Error("Expected a native ceiling type fixture.");
  const bad = { ...model, elements: { ...model.elements, [type.id]: { ...type, forKinds: ["slab"] } } };
  const { report } = await review(bad);
  expect(report).toMatchObject({ status: "reviewed", heightAboveLevel: { status: "partial" },
    ceilingType: { status: "not_read" }, materialReference: { status: "not_read" }, layerSetReference: { status: "not_read" } });
  if (report.status !== "reviewed") throw new Error("Expected the room rows.");
  expect(report.rooms[0]).toMatchObject({ status: "read_at_seed", material: { status: "not_checked", sourceId: type.id } });
});
