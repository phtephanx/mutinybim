/**
 * @jest-environment node
 *
 * `anchorage`: base plate and anchor rod assemblies through the script kit.
 * Every number is typed by the test; the kit picks none. The coexistence
 * test puts an imported, manufacturer-owned part (a synthetic body reference
 * with a source notice) beside a native assembly and checks the part's
 * records are byte-identical through create, update, undo, redo and delete.
 */
import { canonicalJson, commandSchema, DEFAULT_SETTINGS, ELEMENTS_CORE_FEATURE, ELEMENTS_CREATE_FEATURE, ELEMENTS_CREATE_LONG_VALUES_FEATURE, ELEMENT_TYPES_FEATURE, WALLS_TOP_CONSTRAINT_FEATURE, type Command, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { readAnchorAssembly } from "@permitzip/bim-pack-structural";
import { measureIn } from "@permitzip/bim-units";
import { Log } from "../../bim-kernel/__tests__/a13a-fixtures";
import { anchorage, building, defineScript, parts, runScript, sliceModel, units, type ScriptContext } from "../src";

const IN = units.in;
const MM = units.mm;
const empty = (): ModelState => ({ modelId: "script-anchor", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS });

/** Runs a script against `log.head` and returns the commands it recorded, or the refusal. */
async function record(log: Log, body: (ctx: ScriptContext) => void, kind: "layout" | "part" = "layout"): Promise<{ readonly commands: readonly Command[] } | { readonly refused: string }> {
  const script = defineScript({ kind, reads: kind === "part" ? {} : { all: true }, parameters: {}, run: body });
  try {
    const out = await runScript(script, { slice: sliceModel(log.head, script.manifest.reads, [], [ELEMENTS_CORE_FEATURE, ELEMENTS_CREATE_FEATURE, ELEMENT_TYPES_FEATURE, ELEMENTS_CREATE_LONG_VALUES_FEATURE, WALLS_TOP_CONSTRAINT_FEATURE]), values: {}, scriptHash: "sha256:anchor-test" });
    if (out.kind === "edits") return { commands: out.batches as readonly Command[] };
    return { refused: `${out.kind}: ${JSON.stringify(out)}` };
  } catch (err) {
    return { refused: err instanceof Error ? err.message : String(err) };
  }
}

async function apply(log: Log, body: (ctx: ScriptContext) => void, kind: "layout" | "part" = "layout"): Promise<void> {
  const r = await record(log, body, kind);
  if ("refused" in r) throw new Error(r.refused);
  for (const c of r.commands) log.ok(JSON.parse(JSON.stringify(c)) as never);
}

const base = (): Log => {
  const log = new Log(empty());
  log.ok({ type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
  return log;
};

const PLATE = { width: IN(16), depth: IN(12), thickness: IN(1), holeDiameter: MM(25) } as const;
const RODS = { diameter: IN(0.75), length: IN(18), embedment: IN(12), mark: "AR1" } as const;
const place = (ctx: ScriptContext, over: Partial<Parameters<typeof anchorage.assembly>[1]> = {}) =>
  anchorage.assembly(ctx, { id: "bp1", level: "L1", at: { x: MM(1000), y: MM(2000) }, plate: { ...PLATE, mark: "BP1" }, rods: { ...RODS, pattern: { nx: 2, ny: 2, spacingX: IN(10), spacingY: IN(6) } }, ...over });

beforeAll(() => installFirstPartyAddOns());

describe("anchorage.assembly", () => {
  it("makes one element with stored dimensions, explicit rod coordinates and stable id", async () => {
    const log = base();
    await apply(log, (ctx) => { place(ctx); });
    const el = log.head.elements["bp1"]!;
    expect(el).toMatchObject({ kind: "component", classId: "struct.anchor_assembly", category: "anchorage", size: { x: 406.4, y: 304.8 } });
    const a = readAnchorAssembly(el)!;
    expect(a.plateThicknessMm).toBe(25.4);
    expect(a.rodDiameterMm).toBe(19.05);
    expect(a.rodLengthMm).toBe(457.2);
    expect(a.rodEmbedmentMm).toBe(304.8);
    expect(a.rods).toEqual([{ x: -127, y: -76.2 }, { x: 127, y: -76.2 }, { x: -127, y: 76.2 }, { x: 127, y: 76.2 }]);
    expect(a.pattern).toEqual({ kind: "rectangular", nx: 2, ny: 2, spacingXMm: 254, spacingYMm: 152.4 });
  });

  it("takes a custom arrangement as given, a rotation and a base offset", async () => {
    const log = base();
    await apply(log, (ctx) => {
      anchorage.assembly(ctx, { id: "bp2", level: "L1", at: { x: MM(0), y: MM(0) }, rotationDeg: 90, baseOffset: MM(50), plate: PLATE, rods: { ...RODS, coordinates: [{ x: MM(-100), y: MM(0) }, { x: MM(0), y: MM(80) }, { x: MM(100), y: MM(-60) }], count: 3 } });
    });
    const el = log.head.elements["bp2"]!;
    expect(el).toMatchObject({ rotationDeg: 90, placement: { offsetMm: 50 } });
    expect(readAnchorAssembly(el)!.rods).toEqual([{ x: -100, y: 0 }, { x: 0, y: 80 }, { x: 100, y: -60 }]);
    expect(readAnchorAssembly(el)!.pattern).toEqual({ kind: "custom" });
  });

  it("derives a pattern from edge offsets and exposes the coordinates before anything is made", () => {
    const pts = anchorage.patternCoordinates({ width: IN(16), depth: IN(12) }, { nx: 2, ny: 2, edgeX: IN(3), edgeY: IN(2) });
    expect(pts.map((p) => [measureIn(p.x, "mm"), measureIn(p.y, "mm")])).toEqual([[-127, -101.6], [127, -101.6], [-127, 101.6], [127, 101.6]]);
  });

  it.each([
    ["a zero plate width", { plate: { ...PLATE, width: IN(0), mark: "X" } }, /plate width must be a number greater than zero/],
    ["a negative thickness", { plate: { ...PLATE, thickness: MM(-1) } }, /plate thickness must be a number greater than zero/],
    ["a hole smaller than the rod", { plate: { ...PLATE, holeDiameter: MM(10) } }, /smaller than the/],
    ["embedment longer than the rod", { rods: { ...RODS, embedment: IN(20), pattern: { nx: 2, ny: 2, spacingX: IN(10), spacingY: IN(6) } } }, /longer than the rod/],
    ["a count that does not match the pattern", { rods: { ...RODS, count: 6, pattern: { nx: 2, ny: 2, spacingX: IN(10), spacingY: IN(6) } } }, /says 6 rods but lists 4/],
    ["a spacing and an edge distance that disagree", { rods: { ...RODS, pattern: { nx: 2, ny: 1, spacingX: IN(8), edgeX: IN(3) } } }, /do not fit/],
    ["a rod outside the plate", { rods: { ...RODS, coordinates: [{ x: IN(9), y: IN(0) }] } }, /outside the/],
    ["duplicate coordinates", { rods: { ...RODS, coordinates: [{ x: IN(1), y: IN(1) }, { x: IN(1), y: IN(1) }] } }, /same coordinate/],
    ["rods closer than their diameter", { rods: { ...RODS, coordinates: [{ x: IN(0), y: IN(0) }, { x: MM(10), y: IN(0) }] } }, /closer than one/],
    ["a pattern and a list together", { rods: { ...RODS, pattern: { nx: 1, ny: 1 }, coordinates: [{ x: IN(0), y: IN(0) }] } }, /not both/],
    ["no arrangement at all", { rods: { ...RODS } }, /give rods.pattern/],
    ["a missing column", { column: "col-missing", rods: { ...RODS, pattern: { nx: 1, ny: 1 } } }, /column col-missing is not in the model/],
  ] as const)("refuses %s in words, and records no edit", async (_name, over, words) => {
    const log = base();
    const r = await record(log, (ctx) => { place(ctx, over as never); });
    expect(r).toMatchObject({ refused: expect.stringMatching(words) });
  });

  it("allows a plate larger than its pedestal, as a warning finding only", async () => {
    const log = base();
    log.ok({ type: "create_element", elementId: "ped", levelId: "L1", kind: "component", category: "pedestal", placement: { kind: "point", position: { x: 1000, y: 2000 }, rotationDeg: 0 }, size: { widthMm: 380, depthMm: 500 } });
    await apply(log, (ctx) => { place(ctx, { support: "ped" }); });
    const f = await record(log, (ctx) => { ctx.report("findings", { f: anchorage.findings(ctx, "bp1") }); });
    expect(f).toHaveProperty("commands");
    let findings: readonly { code: string; severity: string }[] = [];
    await record(log, (ctx) => { findings = anchorage.findings(ctx, "bp1"); });
    expect(findings.map((x) => [x.code, x.severity])).toEqual([["plate-exceeds-support", "warning"]]);
  });
});

describe("anchorage.update and anchorage.read", () => {
  it("changes values in place, keeping id and untouched rod coordinates", async () => {
    const log = base();
    await apply(log, (ctx) => { place(ctx); });
    await apply(log, (ctx) => { anchorage.update(ctx, "bp1", { rods: { length: IN(24), embedment: IN(14) }, plate: { thickness: IN(1.25) }, rotationDeg: 30, at: { x: MM(1500), y: MM(2500) } }); });
    const a = readAnchorAssembly(log.head.elements["bp1"]!)!;
    expect([a.rodLengthMm, a.rodEmbedmentMm, a.plateThicknessMm, a.rotationDeg, a.center]).toEqual([609.6, 355.6, 31.75, 30, { x: 1500, y: 2500 }]);
    expect(a.rods).toHaveLength(4);
    expect(a.rods![0]).toEqual({ x: -127, y: -76.2 });
  });

  it("refuses an update that cannot be built and leaves the assembly as it was", async () => {
    const log = base();
    await apply(log, (ctx) => { place(ctx); });
    const before = canonicalJson(log.head);
    const r = await record(log, (ctx) => { anchorage.update(ctx, "bp1", { rods: { embedment: IN(40) } }); });
    expect(r).toMatchObject({ refused: expect.stringMatching(/longer than the rod/) });
    expect(canonicalJson(log.head)).toBe(before);
  });

  it("resizes the plate under the same id with every stored value kept", async () => {
    const log = base();
    await apply(log, (ctx) => { place(ctx); });
    await apply(log, (ctx) => { anchorage.update(ctx, "bp1", { plate: { width: IN(20), depth: IN(14) } }); });
    const el = log.head.elements["bp1"]!;
    expect(el.id).toBe("bp1");
    expect(el).toMatchObject({ size: { x: 508, y: 355.6 }, values: expect.objectContaining({ mark: "BP1", "struct.rod_mark": "AR1" }) });
    expect(readAnchorAssembly(el)!.rods).toHaveLength(4);
  });

  it("reads back lengths, derived quantities and plan coordinates for a turned plate", async () => {
    const log = base();
    await apply(log, (ctx) => { place(ctx, { rotationDeg: 90 }); });
    let out: ReturnType<typeof anchorage.read> | undefined;
    await record(log, (ctx) => { out = anchorage.read(ctx, "bp1"); });
    expect(out!.rods.count).toBe(4);
    expect(measureIn(out!.rods.projection!, "mm")).toBeCloseTo(152.4, 9);
    // Rod (127, 76.2) turned 90 degrees at (1000, 2000): (1000 - 76.2, 2000 + 127).
    const last = out!.rods.planCoordinates[3]!;
    expect([measureIn(last.x, "mm"), measureIn(last.y, "mm")].map((v) => Math.round(v * 1000) / 1000)).toEqual([923.8, 2127]);
    const net = 406.4 * 304.8 * 25.4 - 4 * (Math.PI / 4) * 25 * 25 * 25.4;
    expect(out!.plateVolume!.value).toBeCloseTo(net / 1e9, 12);
    expect(out!.plateWeight!.value).toBeCloseTo((net / 1e9) * 7850, 9);
    expect(out!.findings).toEqual([]);
  });

  it("makes both schedules and keeps them live", async () => {
    const log = base();
    await apply(log, (ctx) => { place(ctx); anchorage.schedules(ctx, { anchorRods: "sch-rods", basePlates: "sch-plates" }); });
    expect(log.head.elements["sch-rods"]).toMatchObject({ kind: "view", name: "ANCHOR ROD SCHEDULE" });
    expect(log.head.elements["sch-plates"]).toMatchObject({ kind: "view", name: "BASE PLATE SCHEDULE" });
  });
});

describe("coexistence with imported manufacturer geometry", () => {
  /** A synthetic manufacturer part: an imported body pinned by hash, and an instance carrying its source notice. Nothing real. */
  async function withManufacturerPart(log: Log): Promise<readonly string[]> {
    const script = defineScript({
      kind: "part", reads: {}, parameters: {},
      run(ctx) {
        const p = parts.part("Synthetic vendor base", { type: "std", category: "generic" });
        p.importBody({ fileId: "synthetic-vendor-file", format: "gltf", contentHash: "sha256:synthetic0000", mmPerUnit: 1 }, { x: MM(0), y: MM(0), z: MM(0) });
        ctx.parts.define("vendor.synthetic-base", p.build());
      },
    });
    const out = await runScript(script, { slice: sliceModel(log.head, script.manifest.reads, [], []), values: {}, scriptHash: "sha256:vendor-part" });
    if (out.kind !== "part_types") throw new Error(`expected a part type, got ${out.kind}`);
    const def = out.types[0]!;
    log.ok(JSON.parse(JSON.stringify({ type: "place_part", partId: "vendor-1", typeId: def.typeId, partType: def.definition, levelId: "L1", position: { x: 5000, y: 5000 } })));
    // The importer stamps the manufacturer's notice on what it brings in; stamp the same field here.
    log.head = { ...log.head, elements: { ...log.head.elements, "vendor-1": { ...log.head.elements["vendor-1"]!, sourceNotice: "Synthetic manufacturer model; owned by the manufacturer." } as never } };
    return [def.typeId, "vendor-1"];
  }

  it("leaves the manufacturer's part type and instance byte-identical through every edit of a native assembly", async () => {
    const log = base();
    const owned = await withManufacturerPart(log);
    const snap = () => owned.map((id) => canonicalJson(log.head.elements[id]));
    const before = snap();
    expect(JSON.parse(before[1]!)).toMatchObject({ sourceNotice: expect.stringContaining("manufacturer") });

    await apply(log, (ctx) => { place(ctx, { support: "vendor-1" }); });
    expect(snap()).toEqual(before);
    // Referencing the manufacturer's part by id changes neither record: the assembly is the only one that holds the id.
    expect(readAnchorAssembly(log.head.elements["bp1"]!)!.supportId).toBe("vendor-1");

    await apply(log, (ctx) => { anchorage.update(ctx, "bp1", { rods: { length: IN(30) }, rotationDeg: 45, support: null }); });
    expect(snap()).toEqual(before);
    await apply(log, (ctx) => { anchorage.update(ctx, "bp1", { plate: { width: IN(20) } }); });
    expect(snap()).toEqual(before);

    const last = log.log[log.log.length - 1]!;
    const undo = log.ok({ type: "undo", revision: last.revision });
    expect(snap()).toEqual(before);
    log.ok({ type: "undo", revision: undo.revision });
    expect(snap()).toEqual(before);
    log.ok({ type: "delete_elements", ids: ["bp1"], policy: "disconnect" });
    expect(snap()).toEqual(before);
  });

  it("never merges or dedupes: two assemblies with the same geometry stay two, and the part stays one", async () => {
    const log = base();
    const owned = await withManufacturerPart(log);
    const before = owned.map((id) => canonicalJson(log.head.elements[id]));
    await apply(log, (ctx) => { place(ctx); place(ctx, { id: "bp2" }); });
    const natives = Object.values(log.head.elements).filter((e) => (e as { classId?: string }).classId === "struct.anchor_assembly");
    expect(natives.map((e) => e.id).sort()).toEqual(["bp1", "bp2"]);
    expect(Object.values(log.head.elements).filter((e) => e.kind === "part")).toHaveLength(1);
    expect(owned.map((id) => canonicalJson(log.head.elements[id]))).toEqual(before);
  });
});

describe("the kit is registered", () => {
  it("is part of the kit namespaces and the commands it records parse", async () => {
    const log = base();
    const r = await record(log, (ctx) => { place(ctx); });
    if ("refused" in r) throw new Error(r.refused);
    for (const c of r.commands) expect(commandSchema.safeParse(JSON.parse(JSON.stringify(c))).success).toBe(true);
    expect(typeof building.footing).toBe("function");
  });
});
