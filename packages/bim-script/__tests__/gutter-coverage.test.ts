/** @jest-environment node */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { canonicalJson, HOST_VOID_POINT, type BimElement, type ModelState, type PartTypeDefinition } from "@permitzip/bim-kernel";
import { contribute, definePack, PACK_CONTRACT_VERSION, PackSet } from "@permitzip/bim-kernel/packs";
import { ARCHITECTURE_PACK, asRoof } from "@permitzip/bim-pack-architecture";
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

/** A shed roof on L2 turned about the origin, its eave underside at 4100 mm. The stored corners are rounded to 0.001 mm. */
function turned(deg: number, width = 4000) {
  const m = twoLevels(`turned-${deg}`), t = deg * Math.PI / 180;
  const turn = (x: number, y: number) => ({ x: x * Math.cos(t) - y * Math.sin(t), y: x * Math.sin(t) + y * Math.cos(t) });
  m.ok({ type: "create_element", kind: "architecture.roof", elementId: "roof", levelId: "L2",
    placement: { kind: "area", outline: [turn(0, 0), turn(width, 0), turn(width, 3000), turn(0, 3000)] }, size: { thicknessMm: 150 },
    values: { "architecture.roof_form": "shed", "architecture.slope_rise": 0.2, "architecture.slope_direction_deg": 90 + deg, "architecture.base_offset_mm": 100 },
  });
  const at = (x: number, y: number) => { const p = turn(x, y); return point(p.x, p.y); };
  return { m, turn, spec: { roofId: "roof", facetIndex: 0, eave: { start: at(0, 0), end: at(width, 0) } } };
}

type Geometry = PartTypeDefinition["geometry"];
/** Two sides, two end plates and a floor split through a round outlet at x = 0, as plumbing fixtures are drawn. */
function trough(left: number, right: number): Geometry {
  const r = 38.1;
  return ([-1, 1] as const).flatMap((sign): Geometry => [
    { kind: "extrusion", z: 0, height: 2, profile: [[-left, 0], [-left, sign * 90], [right, sign * 90], [right, 0],
      ...Array.from({ length: 17 }, (_, i): [number, number] => [r * Math.cos(i * Math.PI / 16), sign * r * Math.sin(i * Math.PI / 16)])] },
    { kind: "box", center: [(right - left) / 2, sign * 89, 61], size: [left + right, 2, 118] },
    { kind: "box", center: [(right - left) / 2 + sign * (left + right - 2) / 2, 0, 61], size: [2, 176, 118] },
  ]);
}

function hang({ m, turn }: ReturnType<typeof turned>, deg: number, geometry: Geometry, y = -90, partId = "hung") {
  m.ok({ type: "save_part_types", types: [{ typeId: `trough.${partId}`, definition: {
    familyName: "Synthetic trough", typeName: partId, category: "plumbing_fixture",
    typeParams: [], typeValues: {}, instanceParams: [], tagFields: ["mark"], geometry,
    symbol: [{ kind: "line", from: [0, 0], to: [100, 0] }], source: { kind: "script" },
    connectors: [{ id: "out", label: "Outlet", domain: "pipe", systemKind: "storm", shape: "round", diameter: 76.2,
      flowDirection: "out", position: [0, 0, 0], direction: [0, 0, -1] }],
  } }] });
  // The rim is flush with the top of the 150 mm roof at its edge.
  m.ok({ type: "place_part", partId, typeId: `trough.${partId}`, levelId: "L2", position: turn(1000, y), offsetMm: 130, rotationDeg: deg });
}
const rim = { outward: mm(90), above: mm(150) };

it.each([0, 7, 17, 30, 45, 61, 88])("finds the eave of a building turned %s degrees and measures only real gaps", async deg => {
  const roof = turned(deg);
  hang(roof, deg, trough(1000, 3000));
  hang(roof, deg, trough(1000, 2000), -90, "short");
  const { spec, m } = roof;
  expect(await check({ ...spec, gutterIds: ["hung"], rim }, { all: true }, m.head)).toMatchObject({ status: "pass", uncovered: [] });
  const swapped = { start: spec.eave.end, end: spec.eave.start };
  const short = await check({ ...spec, eave: swapped, gutterIds: ["short"], rim }, { all: true }, m.head);
  expect(short).toMatchObject({ status: "warning", uncovered: [{ from: mm(0) }] });
  if (short.status !== "not_verified") expect(short.uncoveredLength.value).toBeCloseTo(1, 5);
  // The high edge and the rakes are still no eave.
  const outline = asRoof(m.head.elements.roof as BimElement)?.outline ?? [];
  for (const [i, j] of [[1, 2], [2, 3], [3, 0]] as const) {
    const a = outline[i], b = outline[j];
    if (!a || !b) throw new Error("Missing roof corner");
    expect(await check({ ...spec, eave: { start: point(a.x, a.y), end: point(b.x, b.y) }, gutterIds: ["hung"], rim }, { all: true }, m.head)).toMatchObject(unknown);
  }
});

it("accepts an eave typed with more decimals than the model keeps", async () => {
  const roof = turned(0, 19000 / 3);
  hang(roof, 0, trough(1000, 16000 / 3));
  expect(await check({ ...roof.spec, gutterIds: ["hung"], rim }, { all: true }, roof.m.head)).toMatchObject({ status: "pass", uncovered: [] });
});

it("places a hung gutter by its designed rim, never on the roof side of the edge", async () => {
  const roof = turned(0);
  hang(roof, 0, trough(1000, 3000));
  hang(roof, 0, trough(1000, 3000), 90, "inside");
  const spec = { ...roof.spec, gutterIds: ["hung"] };
  const read = (change: Partial<GutterCoverageSpec>) => check({ ...spec, ...change }, { all: true }, roof.m.head);
  expect(await read({ rim })).toMatchObject({ status: "pass", rim });
  // Without the designed position the piece is off the edge, and says so.
  expect(await read({})).toMatchObject({ status: "warning", ignoredGutterIds: ["hung"], uncoveredLength: mm(4000) });
  expect(await read({ rim, gutterIds: ["inside"] })).toMatchObject({ status: "warning", ignoredGutterIds: ["inside"] });
  expect(await read({ rim: { outward: mm(90) } as unknown as typeof rim })).toMatchObject(unknown);
});

it.each([
  ["half its floor", (g: Geometry) => g.filter((_, i) => i !== 0)],
  ["one side", (g: Geometry) => g.filter((_, i) => i !== 1)],
  ["a floor set below its sides", (g: Geometry) => g.map((s): Geometry[number] => s.kind === "extrusion" ? { ...s, z: -20 } : s)],
  ["a second hole in its floor", (g: Geometry) => g.map((s, i): Geometry[number] => s.kind === "extrusion" && i === 0
    ? { ...s, profile: [[-1000, 0], [-1000, -90], [1500, -90], [1500, -20], [1700, -20], [1700, -90], [3000, -90], [3000, 0], [38.1, 0], [0, -38.1], [-38.1, 0]] } : s)],
  ["a lid", (g: Geometry): Geometry => [...g, { kind: "box", center: [2000, 0, 119], size: [2000, 176, 2] }]],
] as const)("withholds a verdict for a trough with %s missing or altered", async (_, change) => {
  const roof = turned(0);
  hang(roof, 0, change(trough(1000, 3000)));
  expect(await check({ ...roof.spec, gutterIds: ["hung"], rim }, { all: true }, roof.m.head)).toMatchObject(unknown);
});
