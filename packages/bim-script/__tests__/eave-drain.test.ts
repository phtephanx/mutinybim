/** @jest-environment node */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { asElementId, canonicalJson, portInfoIn, type PartConnector } from "@permitzip/bim-kernel";
import { SERVER_FEATURES } from "@permitzip/bim-sync";
import { twoLevels, type Log } from "../../bim-kernel/__tests__/a13a-fixtures";
import { defineScript, plumbing, runScript, sliceModel, units, type EaveDrainSpec, type ScriptContext } from "../src";

installFirstPartyAddOns();
const { mm } = units;
const point = (x: number, y: number) => ({ x: mm(x), y: mm(y) });
const spec: EaveDrainSpec = {
  id: "south", roof: "shed", facetIndex: 0, edgeIndex: 0, outlet: point(2000, 0),
  gutter: { width: mm(180), depth: mm(120), thickness: mm(2) },
  pipe: { nominal: units.in(3), material: "pvc" }, systemId: "rain",
  termination: { kind: "connect", elementId: "inlet", port: "in" },
};

function fixture(connector: Partial<PartConnector> = {}, x = 2000, form = "shed") {
  const m = twoLevels();
  m.ok({
    type: "create_element", kind: "architecture.roof", elementId: "shed", levelId: "L2",
    placement: { kind: "area", outline: [{ x: 0, y: 0 }, { x: 6000, y: 0 }, { x: 6000, y: 3000 }, { x: 0, y: 3000 }] },
    size: { thicknessMm: 150 },
    values: { "architecture.roof_form": form, "architecture.slope_rise": 0.2,
      "architecture.slope_direction_deg": 90, "architecture.base_offset_mm": 800 },
  });
  m.ok({
    type: "place_part", partId: "inlet", typeId: "inlet-type", levelId: "L1", position: { x, y: -90 },
    partType: {
      familyName: "Synthetic inlet", typeName: "Receiving port", category: "plumbing_fixture",
      typeParams: [], typeValues: {}, instanceParams: [], source: { kind: "script" }, tagFields: [],
      geometry: [{ kind: "box", size: [200, 200, 100], center: [0, 0, 50] }], symbol: [{ kind: "rect", size: [200, 200], center: [0, 0] }],
      connectors: [{ id: "in", label: "Inlet", domain: "pipe", systemKind: "storm", shape: "round", diameter: 76.2,
        position: [0, 0, 100], direction: [0, 0, 1], flowDirection: "in", ...connector }],
    },
  });
  return m;
}

async function preview(m: Log, run: (ctx: ScriptContext) => void) {
  const script = defineScript({ kind: "layout", reads: { all: true }, parameters: {}, run });
  const slice = sliceModel(m.head, script.manifest.reads, [], SERVER_FEATURES);
  return runScript(script, { slice, values: {}, scriptHash: "sha256:eave-drain" });
}

it("previews one edit, returns every storey piece, and lands reciprocal gravity joins on the selected storm inlet", async () => {
  const m = fixture();
  const before = canonicalJson(m.head.elements);
  const output = await preview(m, ctx => {
    const result = plumbing.drainEave(ctx, spec);
    expect(result).toMatchObject({
      gutterId: "south-gutter", outlet: { elementId: "south-gutter", port: "out" }, downpipeIds: ["south-s1", "south-s2"],
      eave: { start: point(0, 0), end: point(6000, 0) },
      // Half the 180 mm gutter outside the edge, flush with the top of the 150 mm roof.
      rim: { outward: mm(90), above: mm(150) },
      termination: { kind: "connected", elementId: "inlet", port: "in" },
    });
  });
  expect(canonicalJson(m.head.elements)).toBe(before);
  if (output.kind !== "edits") throw new Error("Missing drainage preview");
  expect(output.batches).toHaveLength(1);
  expect(output.batches[0]!.commands.map(c => c.type)).toEqual(["place_part", "route_run"]);
  const change = m.ok(output.batches[0]!);
  expect(m.head.elements["south-gutter"]).toMatchObject({
    position: { x: 2000, y: -90 }, offsetMm: 830,
    values: { roof_id: "shed", facet_index: 0, edge_index: 0, outlet_station: 2000 },
  });
  expect(m.head.elements["south-gutter-type"]).toMatchObject({ definition: {
    symbol: [{ kind: "rect", size: [6000, 180], center: [1000, 0] }, { kind: "circle", radius: 38.1 }],
    connectors: [{ systemKind: "storm", domain: "pipe", flowDirection: "out", diameter: 76.2 }],
  } });
  const port = (id: string, name: string) => portInfoIn(m.head.elements, { elementId: asElementId(id), port: name }, "L1");
  for (const [above, from, below, to, z] of [
    ["south-gutter", "out", "south-s1", "start", 4830],
    ["south-s1", "end", "south-s2", "start", 4000],
    ["south-s2", "end", "inlet", "in", 100],
  ] as const) {
    const position = { x: 2000, y: -90, z };
    expect(port(above, from)).toMatchObject({ position, direction: { z: -1 }, link: { elementId: below, port: to } });
    expect(port(below, to)).toMatchObject({ position, direction: { z: 1 }, link: { elementId: above, port: from } });
  }
  m.ok({ type: "undo", revision: change.revision });
  expect(Object.keys(m.head.elements).sort()).toEqual(["L1", "L2", "inlet", "inlet-type", "shed"]);
  expect(m.head.elements.inlet).not.toHaveProperty("links.in");
});

it("reports an intentionally open end on the final piece and leaves even an aligned inlet alone", async () => {
  const m = fixture();
  const output = await preview(m, ctx => {
    plumbing.drainEave(ctx, { ...spec, termination: { kind: "open", drop: mm(4200) } });
  });
  expect(output.report).toMatchObject([{ label: "Intentionally open downpipe", value: {
    termination: { kind: "intentionally_open", elementId: "south-s2", port: "end" },
  } }]);
  if (output.kind !== "edits") throw new Error("Missing open preview");
  m.ok(output.batches[0]!);
  expect(portInfoIn(m.head.elements, { elementId: asElementId("south-s2"), port: "end" }, "L1")?.position).toEqual({ x: 2000, y: -90, z: 630 });
  expect(m.head.elements["south-s2"]).not.toHaveProperty("links.end");
  expect(m.head.elements["inlet"]).not.toHaveProperty("links.in");
  expect(m.head.elements["south-gutter"]).toMatchObject({ values: { termination_intent: "intentionally_open" } });
});

it("checks which gable facet owns the selected edge and offsets the gutter outwards on a reversed edge", async () => {
  const m = fixture({}, 2000, "gable");
  const north = { ...spec, edgeIndex: 2, outlet: point(2000, 3000), termination: { kind: "open", drop: mm(1500) } } as const;
  await expect(preview(m, ctx => { plumbing.drainEave(ctx, north); })).rejects.toThrow(/facetIndex/);
  const output = await preview(m, ctx => { plumbing.drainEave(ctx, { ...north, facetIndex: 1 }); });
  if (output.kind !== "edits") throw new Error("Missing gable preview");
  m.ok(output.batches[0]!);
  expect(m.head.elements["south-gutter"]).toMatchObject({
    position: { x: 2000, y: 3090 }, values: { facet_index: 1, edge_index: 2, outlet_station: 4000 },
  });
});

function withStormRun() {
  const m = fixture();
  m.ok({ type: "route_run", idPrefix: "below", levelId: "L1", domain: "pipe", system: { id: "rain", kind: "storm" },
    size: { shape: "pipe", nominalMm: 76.2, material: "pvc" }, elevationMm: 1000,
    points: [],
    to: { kind: "part", partId: "inlet", connectorId: "in" } });
  return m;
}

const intoRun = { ...spec, termination: { kind: "connect", elementId: "below-s1", port: "start" } } as const;

it("refuses an occupied port and leaves both sides of the existing connection alone", async () => {
  const m = withStormRun(), before = canonicalJson(m.head);
  await expect(preview(m, ctx => { plumbing.drainEave(ctx, spec); })).rejects.toThrow(/already connected/);
  expect(canonicalJson(m.head)).toBe(before);
});

it("refuses a load point or capped inlet even though neither has a pipe link", async () => {
  const m = withStormRun();
  m.ok({ type: "create_load_point", points: [{ hostId: "below-s1", port: "start" }] });
  await expect(preview(m, ctx => { plumbing.drainEave(ctx, intoRun); })).rejects.toThrow(/load point/);
  const capped = fixture();
  capped.ok({ type: "set_parameters", id: "inlet", scope: "instance", connectorDispositions: { in: { status: "capped" } } });
  await expect(preview(capped, ctx => { plumbing.drainEave(ctx, spec); })).rejects.toThrow(/free storm inlet/);
});

it("continues an explicitly named open vertical storm run on another level", async () => {
  const m = withStormRun();
  const output = await preview(m, ctx => {
    plumbing.drainEave(ctx, intoRun);
  });
  if (output.kind !== "edits") throw new Error("Missing connected preview");
  m.ok(output.batches[0]!);
  expect(m.head.elements["below-s1"]).toMatchObject({ links: { start: { elementId: "south-s2", port: "end" } } });
});

it.each([
  ["off the edge", { outlet: point(2000, 30) }, /off the selected eave/],
  ["past the end", { outlet: point(6010, 0) }, /off the selected eave/],
  ["wrong facet", { facetIndex: 1 }, /facetIndex/],
  ["missing edge", { edgeIndex: undefined }, /edgeIndex/],
  ["high edge", { edgeIndex: 2, outlet: point(2000, 3000) }, /low eave/],
  ["rake", { edgeIndex: 1 }, /low eave/],
  ["undersized channel", { gutter: { ...spec.gutter, width: mm(50) } }, /leave room/],
  ["missing intent", { termination: undefined }, /explicitly/],
  ["mixed intent", { termination: { kind: "open", drop: mm(100), port: "in" } }, /explicitly/],
] as const)("refuses %s without edits", async (_, change, reason) => {
  const m = fixture(), before = canonicalJson(m.head);
  await expect(preview(m, ctx => { plumbing.drainEave(ctx, { ...spec, ...change } as EaveDrainSpec); })).rejects.toThrow(reason);
  expect(canonicalJson(m.head)).toBe(before);
});

it.each([
  ["sanitary", { systemKind: "sanitary" }, 2000],
  ["mismatched size", { diameter: 50 }, 2000],
  ["outflow", { flowDirection: "out" }, 2000],
  ["side facing", { direction: [1, 0, 0] }, 2000],
  ["offset", {}, 2001],
] as const)("refuses a %s target without falling back to an open drop", async (_, change, x) => {
  const m = fixture(change as Partial<PartConnector>, x), before = canonicalJson(m.head);
  await expect(preview(m, ctx => { plumbing.drainEave(ctx, spec); })).rejects.toThrow(/storm inlet/);
  expect(canonicalJson(m.head)).toBe(before);
});

it("stages neither gutter nor type when the router refuses a short leg, even when the script catches it", async () => {
  const m = fixture();
  const output = await preview(m, ctx => {
    expect(() => plumbing.drainEave(ctx, { ...spec, termination: { kind: "open", drop: mm(0.1) } })).toThrow(/below|short|leg/i);
    ctx.report("Caught refusal", true);
  });
  expect(output).toMatchObject({ report: [{ label: "Caught refusal" }], batches: [] });
});

it.each([7, 30, 61])("drains the eave of a building turned %s degrees", async deg => {
  const m = twoLevels(), t = deg * Math.PI / 180;
  const turn = (x: number, y: number) => ({ x: x * Math.cos(t) - y * Math.sin(t), y: x * Math.sin(t) + y * Math.cos(t) });
  m.ok({
    type: "create_element", kind: "architecture.roof", elementId: "shed", levelId: "L2",
    placement: { kind: "area", outline: [turn(0, 0), turn(6000, 0), turn(6000, 3000), turn(0, 3000)] }, size: { thicknessMm: 150 },
    values: { "architecture.roof_form": "shed", "architecture.slope_rise": 0.2, "architecture.slope_direction_deg": 90 + deg, "architecture.base_offset_mm": 800 },
  });
  const outlet = turn(2000, 0), axis = turn(2000, -90);
  const output = await preview(m, ctx => {
    plumbing.drainEave(ctx, { ...spec, outlet: point(outlet.x, outlet.y), termination: { kind: "open", drop: mm(1500) } });
  });
  if (output.kind !== "edits") throw new Error("Missing turned preview");
  m.ok(output.batches[0]!);
  const gutter = m.head.elements["south-gutter"];
  if (gutter?.kind !== "part") throw new Error("Missing gutter");
  expect(gutter.position.x).toBeCloseTo(axis.x, 2);
  expect(gutter.position.y).toBeCloseTo(axis.y, 2);
  expect(gutter.rotationDeg).toBeCloseTo(deg, 3);
});
