/** @jest-environment node */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { canonicalJson, HOST_VOID_POINT, type ModelState } from "@permitzip/bim-kernel";
import { contribute, definePack, PACK_CONTRACT_VERSION, PackSet } from "@permitzip/bim-kernel/packs";
import { ARCHITECTURE_PACK } from "@permitzip/bim-pack-architecture";
import { SERVER_FEATURES } from "@permitzip/bim-sync";
import { twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";
import { checks, defineScript, parts, runScript, sliceModel, units, type GutterCoverage, type GutterCoverageSpec, type ModelSlice } from "../src";

const { mm } = units;
const point = (x: number, y: number) => ({ x: mm(x), y: mm(y) });
const interval = (from: number, to: number) => ({ from: mm(from), to: mm(to) });
const gap = (from: number, to: number) => ({ ...interval(from, to), length: mm(to - from) });
const eave = { start: point(0, 0), end: point(4000, 0) };
const reversed = { start: eave.end, end: eave.start };
const full = { roofId: "roof", facetIndex: 0, eave, gutterIds: ["full"] };
const broken = { ...full, gutterIds: ["right", "left"] };
const unknown = { status: "not_verified", reason: expect.stringMatching(/\S/) };

let saved: ModelState;
beforeAll(() => {
  installFirstPartyAddOns();
  const m = twoLevels("gutter-coverage");
  // Level 2 is 4000 mm above project zero. Both eaves are at 4100 mm.
  m.ok({ type: "create_element", kind: "architecture.roof", elementId: "roof", levelId: "L2",
    placement: { kind: "area", outline: [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 3000 }, { x: 0, y: 3000 }] },
    values: { "architecture.roof_form": "gable", "architecture.slope_direction_deg": 90, "architecture.base_offset_mm": 100 },
  });
  const section = [[-60, 0], [-60, -80], [60, -80], [60, 0], [55, 0], [55, -75], [-55, -75], [-55, 0]] as const;
  const place = (partId: string, x: number, length: number, y = 0, offsetMm = 100, rotationDeg = 0) => {
    const typeId = `channel.${partId}`;
    const channel = parts.pieceAlong({ x: 0, y: 0, z: 0 }, { x: length, y: 0, z: 0 }, section);
    m.ok({ type: "save_part_types", types: [{ typeId, definition: {
      familyName: "Synthetic channel", typeName: partId, category: "generic",
      typeParams: [], typeValues: {}, instanceParams: [], connectors: [], tagFields: ["mark"],
      geometry: partId === "box" ? [{ kind: "box", center: [2000, 0, -40], size: [4000, 120, 80] }] : [channel],
      symbol: [{ kind: "line", from: [0, 0], to: [length, 0] }], source: { kind: "script" },
    } }] });
    m.ok({ type: "place_part", partId, typeId, levelId: "L2", position: { x, y }, offsetMm, rotationDeg });
  };
  place("full", 0, 4000);
  place("left", -100, 1600);
  place("right", 1800, 2300);
  place("bridge", 1900, 400, 0, 100, 180);
  place("inset", 1, 3998);
  place("offset", 0, 4000, 2);
  place("low", 0, 4000, 0, 98);
  place("skew", 0, 4000, 0, 100, 0.1); // The far end is nearly 7 mm off the edge.
  place("other", 4000, 4000, 3000, 100, 180);
  place("box", 0, 4000);
  saved = JSON.parse(canonicalJson(m.head));
});

async function check(spec: GutterCoverageSpec, reads: ModelSlice["reads"] = { all: true }, model = saved, packs?: PackSet): Promise<GutterCoverage> {
  const script = defineScript({
    kind: "layout", reads, parameters: {},
    run(ctx) { ctx.report("Coverage", checks.gutterCoverage(ctx, spec)); },
  });
  const slice = sliceModel(model, script.manifest.reads, [], SERVER_FEATURES);
  const out = await runScript(script, { slice, values: {}, scriptHash: "sample", packs });
  expect(out).toMatchObject({ kind: "edits", steps: 0, batches: [] });
  return out.report?.[0]?.value as GutterCoverage;
}

it("reads only selected pieces and leaves the saved model unchanged", async () => {
  const before = canonicalJson(saved);
  expect(await check(full, { levels: true, ids: ["roof", "full"] })).toMatchObject({
    status: "pass", roofId: "roof", facetIndex: 0, gutterIds: ["full"], eaveLength: mm(4000),
    coveredLength: mm(4000), excludedLength: mm(0), uncoveredLength: mm(0), uncovered: [],
  });
  expect(await check(broken)).toMatchObject({
    status: "warning", gutterIds: ["left", "right"], coveredLength: mm(3700), uncoveredLength: mm(300), uncovered: [gap(1500, 1800)],
  });
  expect(await check({ ...broken, eave: reversed })).toMatchObject({ status: "warning", uncovered: [gap(2200, 2500)] });
  expect(canonicalJson(saved)).toBe(before);
});

it("clips overhangs and unions touching and overlapping pieces in either direction", async () => {
  for (const edge of [eave, reversed]) {
    for (const gutterIds of [["right", "left", "bridge"], ["bridge", "left", "right", "left"]]) {
      expect(await check({ ...full, eave: edge, gutterIds })).toMatchObject({
        status: "pass", coveredLength: mm(4000), uncoveredLength: mm(0), uncovered: [],
      });
    }
  }
});

it("unions exclusions and locates the remaining breaks from the selected start", async () => {
  expect(await check({ ...broken, exclusions: [interval(1600, 1800), interval(1500, 1700)] })).toMatchObject({
    status: "pass", coveredLength: mm(3700), excludedLength: mm(300), uncoveredLength: mm(0), uncovered: [],
  });
  expect(await check({ ...broken, eave: reversed, exclusions: [interval(2300, 2400)] })).toMatchObject({
    status: "warning", excludedLength: mm(100), uncoveredLength: mm(200), uncovered: [gap(2200, 2300), gap(2400, 2500)],
  });
});

it("checks both alignment and elevation, including a rotated piece on the opposite eave", async () => {
  expect(await check({ ...broken, gutterIds: [...broken.gutterIds, "other", "offset", "low", "skew"] })).toMatchObject({
    status: "warning", ignoredGutterIds: ["low", "offset", "other", "skew"], uncovered: [gap(1500, 1800)],
  });
  expect(await check({ ...full, gutterIds: ["other"], facetIndex: 1, eave: { start: point(0, 3000), end: point(4000, 3000) } }))
    .toMatchObject({ status: "pass" });
  expect(await check({ ...full, gutterIds: ["offset"], alignmentTolerance: mm(2) })).toMatchObject({ status: "pass" });
  expect(await check({ ...full, gutterIds: ["low"], elevationTolerance: mm(2) })).toMatchObject({ status: "pass" });
});

it("compares each gap inclusively and preserves the measured shortfalls", async () => {
  const inset = { ...full, gutterIds: ["inset"] };
  expect(await check(inset)).toMatchObject({ status: "pass", uncoveredLength: mm(2), uncovered: [gap(0, 1), gap(3999, 4000)] });
  expect(await check({ ...inset, gapTolerance: mm(0.99) })).toMatchObject({ status: "warning" });
});

it("rejects ridges, rakes, interior lines, the wrong facet and incomplete geometry", async () => {
  for (const edge of [
    { start: point(0, 1500), end: point(4000, 1500) },
    { start: point(0, 0), end: point(0, 1500) },
    { start: point(0, 100), end: point(4000, 100) },
    { start: eave.start, end: eave.start },
  ]) expect(await check({ ...full, eave: edge })).toMatchObject(unknown);
  for (const facetIndex of [1, 2, 0.5]) expect(await check({ ...full, facetIndex })).toMatchObject(unknown);
  for (const gutterIds of [[], ["full", "box"], ["full", "missing"], ["roof"]]) {
    expect(await check({ ...full, gutterIds })).toMatchObject(unknown);
  }
  expect(await check(full, { ids: ["roof"], levels: true })).toMatchObject(unknown);
  expect(await check(full, { ids: ["full"], levels: true })).toMatchObject(unknown);
  const elements = { ...saved.elements };
  delete elements["channel.full"];
  expect(await check(full, { all: true }, { ...saved, elements })).toMatchObject(unknown);
});

it("requires complete reads when an add-on can cut a roof", async () => {
  const hatch = definePack({ id: "zz", name: "Hatch", version: "1.0.0", kernel: "^" + PACK_CONTRACT_VERSION }, [
    contribute(HOST_VOID_POINT, [{ kind: "zz.hatch", label: "Hatch", hostKinds: ["architecture.roof"], voidOf: () => null }]),
  ]);
  const packs = PackSet.create([ARCHITECTURE_PACK, hatch]);
  expect(await check(full, { levels: true, ids: ["roof", "full"] }, saved, packs)).toMatchObject(unknown);
  expect(await check(full, { all: true }, saved, packs)).toMatchObject({ status: "pass" });
});

it("uses the world rim position, including the level and the local section offsets", async () => {
  const moved = JSON.parse(canonicalJson(saved));
  const part = moved.elements.full;
  part.levelId = "L1";
  part.position = { x: -250, y: 120 };
  part.offsetMm = 4000;
  const solid = moved.elements["channel.full"].definition.geometry[0];
  solid.z = 250;
  for (const p of solid.profile) { p[0] -= 120; p[1] += 100; }
  expect(await check(full, { all: true }, moved)).toMatchObject({ status: "pass" });
  delete moved.elements.L1;
  expect(await check(full, { all: true }, moved)).toMatchObject(unknown);
});

it("withholds a verdict when the saved extrusion is missing its axis", async () => {
  const damaged = JSON.parse(canonicalJson(saved));
  delete damaged.elements["channel.full"].definition.geometry[0].axis;
  expect(await check(full, { all: true }, damaged)).toMatchObject(unknown);
});

it("refuses invalid exclusions and tolerances even when a piece spans the edge", async () => {
  for (const exclusion of [interval(100, 0), interval(-1, 100), interval(0, 4001)]) {
    expect(await check({ ...full, exclusions: [exclusion] })).toMatchObject(unknown);
  }
  for (const tolerance of [mm(-1), units.acFt(1)]) {
    expect(await check({ ...full, gapTolerance: tolerance })).toMatchObject(unknown);
    expect(await check({ ...full, alignmentTolerance: tolerance })).toMatchObject(unknown);
    expect(await check({ ...full, elevationTolerance: tolerance })).toMatchObject(unknown);
  }
});

it("withholds a verdict after the script stages an edit", async () => {
  const script = defineScript({
    kind: "layout", reads: { all: true }, parameters: {},
    run(ctx) {
      ctx.edit({ type: "move_elements", ids: ["full"], delta: { x: 100, y: 0 } });
      ctx.report("Coverage", checks.gutterCoverage(ctx, full));
    },
  });
  const slice = sliceModel(saved, script.manifest.reads, [], SERVER_FEATURES);
  const out = await runScript(script, { slice, values: {}, scriptHash: "sample" });
  expect(out.report?.[0]?.value).toMatchObject(unknown);
});
