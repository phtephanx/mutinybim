/** @jest-environment node */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { canonicalJson, HOST_VOID_POINT, sliceModel as sliceArea, type BimElement } from "@permitzip/bim-kernel";
import { contribute, definePack, PACK_CONTRACT_VERSION, PackSet } from "@permitzip/bim-kernel/packs";
import type { ScriptReads } from "@permitzip/bim-library";
import { ARCHITECTURE_PACK } from "@permitzip/bim-pack-architecture";
import { twoLevels, type Log } from "../../bim-kernel/__tests__/a13a-fixtures";
import { checks, defineScript, runScript, sliceModel, units, type ScriptContext } from "../src";

installFirstPartyAddOns();

const { mm } = units;
const rectangle = (x = 0, end = x + 600) => [{ x, y: 0 }, { x: end, y: 0 }, { x: end, y: 2000 }, { x, y: 2000 }];
const patch = (from = 0, to = 600) => rectangle(from, to).map(({ x, y }) => ({ x: mm(x), y: mm(y) }));
const pair = { insulationId: "layer", counterpartId: "lining" };
const fit = { insulationId: "layer", liningId: "lining", interface: { face: "underside", outline: patch() }, tolerance: mm(1) } as const;

function roof(m: Log, elementId: string, base: number, rise = 0, direction = 0, outline = rectangle()) {
  m.ok({
    type: "create_element", kind: "architecture.roof", elementId, levelId: "L2",
    placement: { kind: "area", outline }, size: { thicknessMm: 100 },
    values: {
      "architecture.roof_form": rise ? "shed" : "flat", "architecture.base_offset_mm": base,
      "architecture.slope_rise": rise, "architecture.slope_direction_deg": direction,
    },
  });
}

function layers(gap: number, shift = 0, liningLevel = "L2") {
  const m = twoLevels();
  roof(m, "layer", 0);
  m.ok({
    type: "create_element", kind: "slab", elementId: "lining", levelId: liningLevel, baseOffsetMm: -gap,
    placement: { kind: "area", outline: rectangle(shift) }, size: { thicknessMm: 15 },
  });
  return m;
}

async function inspect(
  m: Log, read: (ctx: ScriptContext) => unknown, reads: ScriptReads = { all: true },
  { packs, scoped }: { packs?: PackSet; scoped?: boolean } = {},
) {
  const before = canonicalJson(m.head);
  const script = defineScript({
    kind: "layout", reads, parameters: {},
    run(ctx) { ctx.report("Inspection", read(ctx)); },
  });
  const declared = sliceModel(m.head, script.manifest.reads);
  // As in MCP, reading everything inside an area cannot certify the whole model.
  const slice = scoped ? { ...declared, complete: undefined } : declared;
  const out = await runScript(script, { slice, values: {}, scriptHash: "sha256:insulation", packs });
  expect(out).toMatchObject({ kind: "edits", steps: 0, batches: [] });
  expect(canonicalJson(m.head)).toBe(before);
  return out.report?.[0]?.value;
}

function member(material: string) {
  const m = twoLevels();
  roof(m, "layer", -12);
  m.ok({
    type: "create_element", kind: "beam", elementId: "member", levelId: "L2",
    placement: { kind: "line", start: { x: 300, y: 100 }, end: { x: 300, y: 1900 } },
    size: { widthMm: 50, depthMm: 80 }, values: { "material.id": `architecture.${material}` },
  });
  return m;
}

const beamIds = { insulationId: "layer", counterpartId: "member" };
const beamCheck = (ctx: ScriptContext) => checks.insulationPenetration(ctx, beamIds);
const plateChecks = (ctx: ScriptContext) => [
  checks.insulationPenetration(ctx, pair),
  checks.insulationFit(ctx, { ...fit, expectedGap: mm(0) }),
];
const unverified = { status: "not_verified", reason: expect.any(String) };
const collision = { status: "collision", penetrationMm: 12 };
const contact = [{ status: "clear" }, { status: "fit" }];

function atPartition(m: Log, id: "member" | "lining", level: string, keepPlacement = false) {
  const el = m.head.elements[id];
  if ((el?.kind !== "beam" && el?.kind !== "slab") || !el.partition) throw new Error("Missing partition");
  const placed = { ...el, placement: keepPlacement ? el.placement : undefined, partition: { ...el.partition, level } };
  m.head = { ...m.head, elements: { ...m.head.elements, [id]: placed } };
}

it.each(["wood_oak", "steel", "gypsum_partition"])("measures penetration independently of the selected %s material", async material => {
  expect(await inspect(member(material), beamCheck)).toMatchObject({ ...beamIds, ...collision, toleranceMm: 1 });
});

it("prefers a legacy beam's exact level name and accepts an ID or unique normalized name", async () => {
  const m = member("steel");
  atPartition(m, "member", "unknown");
  expect(await inspect(m, beamCheck)).toMatchObject(unverified);
  atPartition(m, "member", "level-2");
  expect(await inspect(m, beamCheck)).toMatchObject(collision);
  m.ok({ type: "create_level", levelId: "L3", name: "Level 02", elevationMm: 7000 });
  for (const level of ["L2", "Level 2"]) {
    atPartition(m, "member", level);
    expect(await inspect(m, beamCheck)).toMatchObject(collision);
  }
  atPartition(m, "member", "Level 02");
  expect(await inspect(m, beamCheck)).toMatchObject({ status: "clear", penetrationMm: 0 });
});

it.each([["level-2", "Level 02"], ["L2", "L2"], ["L2", "L 02"]])("requires explicit placement for partition %s with competing level %s", async (level, other) => {
  const m = member("steel");
  m.ok({ type: "create_level", levelId: "L3", name: other, elevationMm: 7000 });
  const partial = { ids: ["layer", "member", "L2"] };
  atPartition(m, "member", level, true);
  expect(await inspect(m, beamCheck)).toMatchObject(collision);
  expect(await inspect(m, beamCheck, partial)).toMatchObject(collision);
  atPartition(m, "member", level);
  expect(await inspect(m, beamCheck)).toMatchObject(unverified);
  expect(await inspect(m, beamCheck, partial)).toMatchObject(unverified);
});

it("does not redirect a legacy partition to another level by trimming its ID", async () => {
  const m = member("steel");
  m.ok({ type: "create_level", levelId: "L2 ", name: "Upper", elevationMm: 7000 });
  atPartition(m, "member", "L2");
  expect(await inspect(m, beamCheck)).toMatchObject(collision);
  atPartition(m, "member", "L2 ");
  expect(await inspect(m, beamCheck)).toMatchObject(unverified);
});

it("requires a unique level for a legacy slab too", async () => {
  const m = layers(0);
  m.ok({ type: "create_level", levelId: "L3", name: "Level 02", elevationMm: 7000 });
  atPartition(m, "lining", "Level 2");
  expect(await inspect(m, plateChecks)).toMatchObject(contact);
  atPartition(m, "lining", "level-2");
  expect(await inspect(m, plateChecks)).toMatchObject([unverified, unverified]);
});

it.each([["L2", "roof"], ["L1", "slab"]])("distinguishes a null elevation on %s from a %s at zero", async levelId => {
  const m = layers(0, 0, "L1");
  m.ok({ type: "update_level", levelId: "L2", elevationMm: 0 });
  expect(await inspect(m, plateChecks)).toMatchObject(contact);
  const invalid = { ...m.head.elements[levelId], elevationMm: null } as unknown as BimElement;
  m.head = { ...m.head, elements: { ...m.head.elements, [levelId]: invalid } };
  expect(await inspect(m, plateChecks)).toMatchObject([unverified, unverified]);
});

it("accepts shared faces and treats the penetration tolerance as inclusive", async () => {
  expect(await inspect(layers(0), ctx => [
    checks.insulationPenetration(ctx, { ...pair, tolerance: mm(0) }),
    checks.insulationFit(ctx, { ...fit, expectedGap: mm(0) }),
  ])).toMatchObject([{ status: "clear", penetrationMm: 0 }, { status: "fit", minGapMm: 0, maxGapMm: 0 }]);
  expect(await inspect(layers(-2), ctx => [
    checks.insulationPenetration(ctx, { ...pair, tolerance: mm(2) }),
    checks.insulationPenetration(ctx, pair),
    checks.insulationFit(ctx, { ...fit, expectedGap: mm(0) }),
  ])).toMatchObject([
    { status: "clear", penetrationMm: 2 }, { status: "collision", penetrationMm: 2 },
    { status: "mismatch", minGapMm: -2, maxGapMm: -2 },
  ]);
});

it.each([false, true])("resolves nearly parallel roof edges at zero tolerance in either order (diagonal %s)", async diagonal => {
  const m = twoLevels();
  const a = 100000, b = 99995;
  const strip = (run: number, y: number) => [
    { x: -run, y: y - 1 }, { x: run, y: y + 1 },
    { x: run, y: y + 1001 }, { x: -run, y: y + 999 },
  ].map(p => diagonal ? { x: p.x, y: p.y + p.x } : p);
  const pitch = diagonal ? 0.25 : 0;
  roof(m, "layer", -100 - a * pitch, pitch, 0, strip(a, -1000));
  // Relative to the level, y - k*x + z <= 0 on the lower plate
  // and >= delta on the upper plate, even after shearing both strips.
  const k = 1 / a + (diagonal ? 1 : 0) + pitch;
  const x = k - (diagonal ? 0.5 : 0) - 0.5 / b, y = -0.5;
  const low = Math.min(...strip(b, 0).map(p => p.x * x + p.y * y));
  for (const [id, delta] of [["air", 1e-5], ["touch", 0], ["overlap", -1e-5]] as const) {
    roof(m, id, low + delta, Math.hypot(x, y), Math.atan2(y, x) * 180 / Math.PI, strip(b, 0));
  }
  for (const reverse of [false, true]) {
    const result = await inspect(m, ctx => ["air", "touch", "overlap"].map(id =>
      checks.insulationPenetration(ctx, {
        insulationId: reverse ? id : "layer", counterpartId: reverse ? "layer" : id, tolerance: mm(0),
      })));
    expect(result).toMatchObject([
      { status: "clear", penetrationMm: 0 }, { status: "clear", penetrationMm: 0 },
      { status: "collision", penetrationMm: expect.closeTo(1e-5 / Math.hypot(1, k, 1), 9) },
    ]);
  }
});

it("separates overlapping bounds and measures a pitched air gap along the insulation normal", async () => {
  const m = twoLevels();
  roof(m, "layer", 0, 0.5);
  // 20 mm normal to a 1:2 pitch is 22.36 mm vertically. Allow for the horizontal shift.
  roof(m, "lining", -100 - 20 * Math.hypot(1, 0.5), 0.5);
  expect(await inspect(m, ctx => [
    checks.insulationPenetration(ctx, pair),
    checks.insulationFit(ctx, { ...fit, interface: { face: "underside", outline: patch(10, 590) }, expectedGap: mm(20) }),
  ])).toMatchObject([
    { status: "clear", penetrationMm: 0 },
    { status: "fit", minGapMm: expect.closeTo(20), maxGapMm: expect.closeTo(20) },
  ]);
});

it("compares the same gap against explicit contact, a specified gap and a missing expectation", async () => {
  expect(await inspect(layers(20), ctx => [
    checks.insulationFit(ctx, { ...fit, expectedGap: mm(0) }),
    checks.insulationFit(ctx, { ...fit, expectedGap: mm(19) }),
    checks.insulationFit(ctx, {
      ...fit, insulationId: "lining", liningId: "layer", interface: { face: "top", outline: patch() }, expectedGap: mm(20),
    }),
    checks.insulationFit(ctx, fit),
  ])).toMatchObject([
    { insulationId: "layer", liningId: "lining", status: "mismatch", minGapMm: 20, maxGapMm: 20, expectedGapMm: 0 },
    { status: "fit", expectedGapMm: 19, toleranceMm: 1 },
    { insulationId: "lining", liningId: "layer", status: "fit", minGapMm: 20, maxGapMm: 20 },
    { status: "not_verified", minGapMm: 20, maxGapMm: 20, reason: expect.any(String) },
  ]);
});

it("rejects a single touching corner despite complete coverage", async () => {
  const m = twoLevels();
  roof(m, "layer", 0);
  // Top rises by 0.1 mm per mm in both x and y. Only (600, 2000) reaches the underside.
  roof(m, "lining", -360, Math.SQRT2 / 10, 45);
  expect(await inspect(m, ctx => checks.insulationFit(ctx, { ...fit, expectedGap: mm(0) })))
    .toMatchObject({ status: "mismatch", coverage: 1, minGapMm: expect.closeTo(0), maxGapMm: expect.closeTo(260) });
});

it("rejects full contact when a 550 mm shift leaves only a 50 mm strip in contact", async () => {
  expect(await inspect(layers(0, 550), ctx => [
    checks.insulationFit(ctx, { ...fit, interface: { face: "underside", outline: patch().reverse() }, expectedGap: mm(0) }),
    checks.insulationFit(ctx, { ...fit, interface: { face: "underside", outline: patch(550, 600) }, expectedGap: mm(0) }),
  ])).toMatchObject([
    { status: "mismatch", fullCoverage: false, coverage: expect.closeTo(1 / 12, 6), interfaceAreaM2: 1.2, coveredAreaM2: expect.closeTo(0.1) },
    { status: "fit", fullCoverage: true, coverage: 1 },
  ]);
});

it("withholds full insulation coverage over a native roof cut", async () => {
  const m = layers(0);
  const hole = rectangle(100, 500).map(({ x, y }) => ({ x, y: 500 + y / 2 }));
  m.ok({ type: "set_element_placement", elementId: "layer", placement: {
    kind: "area", levelId: "L2", offsetMm: 0, vertical: "bottom", outline: rectangle(), holes: [hole],
  } });
  expect(await inspect(m, ctx => checks.insulationFit(ctx, { ...fit, expectedGap: mm(0) }))).toMatchObject({
    status: "mismatch", fullCoverage: false, coverage: expect.closeTo(2 / 3), coveredAreaM2: expect.closeTo(0.8),
  });
});

it("measures a deck with an opening and rejects a malformed cut", async () => {
  const m = layers(0);
  const hole = rectangle(100, 500).map(({ x, y }) => ({ x, y: 500 + y / 2 }));
  m.ok({
    type: "create_element", kind: "slab", elementId: "cut", levelId: "L2", size: { thicknessMm: 15 },
    placement: { kind: "area", outline: rectangle(), holes: [hole] },
  });
  const compare = (ctx: ScriptContext) => [
    checks.insulationPenetration(ctx, { ...pair, counterpartId: "cut" }),
    checks.insulationFit(ctx, { ...fit, liningId: "cut", expectedGap: mm(0) }),
    checks.insulationFit(ctx, { ...fit, liningId: "cut", interface: { face: "underside", outline: patch(0, 90) }, expectedGap: mm(0) }),
  ];
  expect(await inspect(m, compare)).toMatchObject([
    { status: "clear", penetrationMm: 0 },
    { status: "mismatch", fullCoverage: false, coverage: expect.closeTo(2 / 3), coveredAreaM2: expect.closeTo(0.8) },
    { status: "fit", coverage: 1, minGapMm: 0, maxGapMm: 0 },
  ]);
  const el = m.head.elements.cut;
  if (el?.kind !== "slab" || el.placement?.kind !== "area") throw new Error("Missing deck");
  const cut = { ...el, placement: { ...el.placement, holes: [hole, hole] } };
  m.head = { ...m.head, elements: { ...m.head.elements, cut } };
  expect(await inspect(m, compare)).toMatchObject([unverified, unverified, unverified]);
});

it("keeps missing, unsupported and degenerate inputs unverified", async () => {
  const m = layers(0);
  m.ok({
    type: "create_element", kind: "slab", elementId: "cut", levelId: "L2", size: { thicknessMm: 15 },
    placement: { kind: "area", outline: rectangle(), slope: { rise: 0.1, directionDeg: 90 } },
  });
  const results = await inspect(m, ctx => [
    checks.insulationPenetration(ctx, { ...pair, insulationId: "absent" }),
    checks.insulationPenetration(ctx, { ...pair, counterpartId: "cut" }),
    checks.insulationPenetration(ctx, { ...pair, tolerance: mm(-1) }),
    checks.insulationFit(ctx, { ...fit, liningId: "absent", expectedGap: mm(0) }),
    checks.insulationFit(ctx, { ...fit, liningId: "cut", expectedGap: mm(0) }),
    checks.insulationFit(ctx, { ...fit, expectedGap: units.acFt(1) }),
    checks.insulationFit(ctx, { ...fit, expectedGap: mm(0), interface: { face: "underside", outline: patch().slice(0, 2) } }),
    checks.insulationFit(ctx, { ...fit, expectedGap: mm(-1) }),
  ]);
  expect(results).toMatchObject(Array(8).fill({ status: "not_verified", reason: expect.any(String) }));
});

it.each(["lining", "member"])("does not guess a stored vertical justification for %s", async id => {
  const m = id === "member" ? member("steel") : layers(0);
  const el = m.head.elements[id];
  if ((el?.kind !== "beam" && el?.kind !== "slab") || !el.placement) throw new Error("Missing placement");
  const unknown = { ...el, placement: { ...el.placement, vertical: "future" } } as unknown as BimElement;
  m.head = { ...m.head, elements: { ...m.head.elements, [id]: unknown } };
  if (id === "member") expect(await inspect(m, beamCheck)).toMatchObject(unverified);
  else expect(await inspect(m, plateChecks)).toMatchObject([unverified, unverified]);
});

it("requires a referenced slab type even when the instance has a thickness", async () => {
  const m = layers(0);
  const typeId = "test.lining";
  m.ok({ type: "create_element_type", typeId, name: "Lining", forKinds: ["slab"], size: { thicknessMm: 15 } });
  m.ok({ type: "set_element_type", elementIds: ["lining"], typeId });
  const ids = ["layer", "lining", "L2"];
  expect(await inspect(m, plateChecks, { ids: [...ids, typeId] })).toMatchObject(contact);
  expect(await inspect(m, plateChecks, { ids })).toMatchObject([unverified, unverified]);
});

it.each(["mount", "hatch", "missing-type", "unreadable"])("requires a complete read and a known non-cutting attachment (%s)", async id => {
  const m = layers(0);
  const profile = rectangle(100, 300).map(({ x, y }) => ({ x, y: 500 + y / 2 }));
  const pack = definePack({ id: "zz", name: "Hatch", version: "1.0.0", kernel: "^" + PACK_CONTRACT_VERSION }, [
    contribute(HOST_VOID_POINT, [{
      kind: "zz.hatch", label: "Hatch", hostKinds: ["architecture.roof"],
      voidOf(el, host) {
        if (el.id === "unreadable") throw new Error("Unknown attachment geometry");
        return el.id === "hatch" ? { elementId: el.id, hostId: host.id, role: "open", profile } : null;
      },
    }]),
  ]);
  const packs = PackSet.create([ARCHITECTURE_PACK, pack]);
  const all = { all: true };
  expect(await inspect(m, plateChecks, all, { packs })).toMatchObject(contact);
  const attachment = {
    id, kind: "zz.hatch", version: 1, authoredRev: {}, hostId: "layer",
    ...(id === "missing-type" ? { typeId: "zz.absent" } : {}),
    partition: { level: "Level 1", discipline: "architecture", zone: "Z1" },
  } as unknown as BimElement;
  m.head = { ...m.head, elements: { ...m.head.elements, [id]: attachment } };
  expect(await inspect(m, plateChecks, all, { packs })).toMatchObject(id === "mount" ? contact : [unverified, unverified]);
  expect(await inspect(m, plateChecks, all, { packs, scoped: true })).toMatchObject([unverified, unverified]);
  m.head = sliceArea(m.head, { areas: [{ level: "Level 2" }] });
  expect(m.head.elements[id]).toBeUndefined();
  expect(await inspect(m, plateChecks, all, { scoped: true })).toMatchObject(contact);
  const named = { ids: ["layer", "lining"], levels: true, kinds: ["zz.hatch"] };
  for (const reads of [all, named]) {
    expect(await inspect(m, plateChecks, reads, { packs, scoped: true })).toMatchObject([unverified, unverified]);
  }
});

it("does not certify a fallback section or malformed roof", async () => {
  const m = member("steel");
  const beam = m.head.elements.member;
  const layer = m.head.elements.layer;
  if (beam?.kind !== "beam" || !layer) throw new Error("Missing synthetic beam or roof");
  const unconfirmed = { ...beam, classId: "struct.beam_steel", sectionName: "unknown", widthMm: undefined, depthMm: undefined };
  m.head = { ...m.head, elements: { ...m.head.elements, member: unconfirmed } };
  expect(await inspect(m, beamCheck)).toMatchObject(unverified);
  // Simulate an incomplete stored record, missing the slope direction.
  const malformed = { ...layer };
  Object.assign(malformed, { slope: { rise: 0.4 } });
  m.head = { ...m.head, elements: { ...m.head.elements, member: beam, layer: malformed } };
  expect(await inspect(m, beamCheck)).toMatchObject(unverified);
});

it.each([["nonslab"], [{}]])("refuses malformed type applicability %j", async forKinds => {
  const m = layers(0);
  const typeId = "test.lining";
  m.ok({ type: "create_element_type", typeId, name: "Lining", forKinds: ["slab"], size: { thicknessMm: 15 } });
  m.ok({ type: "set_element_type", elementIds: ["lining"], typeId });
  const invalid = { ...m.head.elements[typeId], forKinds } as unknown as BimElement;
  m.head = { ...m.head, elements: { ...m.head.elements, [typeId]: invalid } };
  expect(await inspect(m, plateChecks)).toMatchObject([unverified, unverified]);
});
