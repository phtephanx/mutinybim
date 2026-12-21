/**
 * @jest-environment node
 *
 * A swept trim profile (`building.sweep`, `architecture.sweep`) round a ring of many points. The path used to travel
 * as text in the `architecture.sweep_path` value, which holds at most 400 characters, so a facade ring of more than
 * about eight points was refused and a script had to split a cornice into pieces, with a joint and a mitre gap at
 * each split. The path now travels as plan geometry (`create_element` with a `polyline` placement,
 * `elements:create_polyline`) and is stored as the record's `points`, up to `SWEEP_PATH_MAX_POINTS`. A sweep drawn
 * the old way (a line placement and the path as text) still loads, and an older model server still gets the old way.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, ELEMENTS_CREATE_LONG_VALUES_FEATURE, ELEMENTS_CREATE_POLYLINE_FEATURE, SWEEP_PATH_MAX_POINTS, asRevision, gatedRecordFeatures, type BimElement, type ModelState } from "@permitzip/bim-kernel";
import { SWEEP_KIND, SWEEP_KIND_ROW, asSweep, encodeSweepPoints, sweepClosed, sweepLengthMm, sweepPath, trimProfileSection } from "@permitzip/bim-pack-architecture";
import { exportGlb } from "@permitzip/bim-kernel/formats";
import type { Measure } from "@permitzip/bim-units";
import { PROTOCOL_FEATURES } from "@permitzip/bim-sync";
import { building, checks, defineScript, routes, runScript, sliceModel, units, type ScriptContext, type ScriptDefinition, type ScriptOutput } from "../src";
import { Log } from "../../bim-kernel/__tests__/a13a-fixtures";

installFirstPartyAddOns();

const { ft, in: inch } = units;
const FT = 304.8;
const FEATURES = [...new Set([...Object.values(PROTOCOL_FEATURES), ...gatedRecordFeatures()])];
const OLDER_SERVER = FEATURES.filter((f) => f !== ELEMENTS_CREATE_POLYLINE_FEATURE);
const READS = { levels: true, kinds: ["architecture.sweep", "run_segment", "run_fitting", "mep_system", "part", "part_type"] };

const fresh = () => new Log({ modelId: "sweep-long-path", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS });

async function run(def: ScriptDefinition, features: readonly string[] = FEATURES, log = fresh()): Promise<{ readonly out: ScriptOutput; readonly model: ModelState }> {
  const out = await runScript(def, { slice: sliceModel(log.head, def.manifest.reads, [], features), values: {}, scriptHash: "sha256:sweep-long-path" });
  if (out.kind === "edits") for (const batch of out.batches) log.ok(batch);
  return { out, model: log.head };
}

/** `n` points round a circle of `radiusFt` about (`cx`, `cy`) ft, counter-clockwise, from `fromDeg` through `sweepDeg`. */
function arc(n: number, radiusFt: number, fromDeg = 0, sweepDeg = 360, cx = 2000, cy = 2000) {
  const step = sweepDeg === 360 ? sweepDeg / n : sweepDeg / (n - 1);
  return Array.from({ length: n }, (_, i) => {
    const t = ((fromDeg + step * i) * Math.PI) / 180;
    return { x: ft(cx + radiusFt * Math.cos(t)), y: ft(cy + radiusFt * Math.sin(t)) };
  });
}

/** A 40-point closed cornice round a 20 ft radius drum, its top at 10 ft, and a 60-point open band course along a 30 ft radius half circle. */
const rings = defineScript({
  kind: "layout",
  reads: READS,
  run(ctx) {
    const level = building.level(ctx, { name: "Level 1", elevation: ft(0) });
    const cornice = building.sweep(ctx, { level, points: arc(40, 20), closed: true, side: "outside", base: ft(10), section: building.trimProfile("cornice"), material: "architecture.plaster_warm", mark: "CR-40", id: "cornice-40" });
    const band = building.sweep(ctx, { level, points: arc(60, 30, 180, 180), side: "right", base: ft(4), section: building.trimProfile("band"), mark: "BC-60", id: "band-60" });
    ctx.report("ids", { cornice, band, level });
  },
});

const sweepOf = (model: ModelState, id: string) => {
  const s = asSweep(model.elements[id]!);
  if (!s) throw new Error(`${id} is not a sweep`);
  return s;
};

describe("building.sweep round a ring of many points", () => {
  it("saves a closed 40-point cornice and an open 60-point band course whole, each as one sweep", async () => {
    const { out, model } = await run(rings);
    expect(out.kind).toBe("edits");
    // The path travels as plan geometry, never as text in a value.
    const sent = out.kind === "edits" ? out.batches.flatMap((b) => b.commands).filter((c) => c.type === "create_element") : [];
    expect(sent.map((c) => (c as { placement: { kind: string } }).placement.kind)).toEqual(["polyline", "polyline"]);
    expect(sent.every((c) => (c as { values?: Record<string, unknown> }).values?.["architecture.sweep_path"] === undefined)).toBe(true);

    const cornice = sweepOf(model, "cornice-40");
    expect(cornice.points).toHaveLength(41);
    expect(sweepClosed(sweepPath(cornice))).toBe(true);
    // A 40-gon inscribed in a 20 ft circle: 40 sides of 2 r sin(π/40).
    expect(sweepLengthMm(cornice) / FT).toBeCloseTo(40 * 2 * 20 * Math.sin(Math.PI / 40), 3);
    expect((cornice.values as Record<string, unknown>)["mark"]).toBe("CR-40");
    expect((cornice.values as Record<string, unknown>)["architecture.sweep_path"]).toBeUndefined();

    const band = sweepOf(model, "band-60");
    expect(band.points).toHaveLength(60);
    expect(sweepClosed(sweepPath(band))).toBe(false);
    expect(sweepLengthMm(band) / FT).toBeCloseTo(59 * 2 * 30 * Math.sin(Math.PI / 2 / 59), 3);
  });

  it("draws both in plan: two mitred outer lines each, the open one capped at its ends", async () => {
    const { model } = await run(rings);
    const level = Object.values(model.elements).find((e) => e.kind === "level")!.id;
    const plan = (id: string) => SWEEP_KIND_ROW.planGraphics!(model.elements[id]!, { levelId: level, elements: model.elements } as never) ?? [];
    const cornice = plan("cornice-40");
    expect(cornice.map((g) => g.form)).toEqual(["polyline", "polyline"]);
    for (const g of cornice) if (g.form === "polyline") expect(g.points).toHaveLength(41);
    // The cornice stands outside the drum: its outer line is 12 in. further out than its inner one.
    const radius = (g: (typeof cornice)[number]) => (g.form === "polyline" ? Math.hypot(g.points[0]!.x - 2000 * FT, g.points[0]!.y - 2000 * FT) : 0);
    expect(Math.max(...cornice.map(radius)) - Math.min(...cornice.map(radius))).toBeGreaterThan(11.9 * 25.4);
    const band = plan("band-60");
    expect(band.map((g) => g.form)).toEqual(["polyline", "polyline", "line", "line"]);
  });

  it("gives each a closed 3D body with one set of convex pieces per leg, and exports it to GLB", async () => {
    const { model } = await run(rings);
    for (const [id, legs] of [["cornice-40", 40], ["band-60", 59]] as const) {
      const solid = SWEEP_KIND_ROW.solid!(model.elements[id]!, { elements: model.elements, floorMm: 0 });
      if (solid?.form !== "mesh") throw new Error(`${id} has no body`);
      expect(solid.indices.length).toBeGreaterThan(0);
      expect((solid.convex?.length ?? 0) % legs).toBe(0);
      expect(solid.convex?.length).toBeGreaterThanOrEqual(legs);
    }
    const glb = exportGlb(model);
    const nodes = glb.scene.nodes.filter((n) => n.kind === SWEEP_KIND);
    expect(nodes.map((n) => n.id).sort()).toEqual(["band-60", "cornice-40"]);
    for (const n of nodes) expect(n.indices.length).toBeGreaterThan(0);
    expect(glb.scene.skipped.noProviderKinds).not.toContain(SWEEP_KIND);
  });

  it("clash-checks the cornice by its own body: a duct through it clashes, one inside the drum it rings does not", async () => {
    const def = defineScript({
      kind: "layout",
      reads: READS,
      run(ctx: ScriptContext) {
        const level = building.level(ctx, { name: "Level 1", elevation: ft(0) });
        const cornice = building.sweep(ctx, { level, points: arc(40, 20), closed: true, side: "outside", base: ft(10), section: building.trimProfile("cornice"), id: "cornice-40" });
        const duct = (mark: string, from: { x: Measure; y: Measure }, to: { x: Measure; y: Measure }) =>
          routes.along(ctx, { level, domain: "duct", size: routes.round(inch(6)), height: inch(9.5 * 12), system: { id: `sys-${mark}`, kind: "exhaust_air", name: mark }, points: [from, to] }).segment(1);
        const through = duct("through", { x: ft(2000 + 17), y: ft(2000) }, { x: ft(2000 + 23), y: ft(2000) });
        const inside = duct("inside", { x: ft(2000 - 5), y: ft(2000) }, { x: ft(2000 + 5), y: ft(2000) });
        const found = checks.clashes(ctx, { types: ["hard"], scope: "all", maxFindings: 100 }).filter((f) => f.elementIds.includes(cornice));
        ctx.report("clashes", { through: found.some((f) => f.elementIds.includes(through)), inside: found.some((f) => f.elementIds.includes(inside)) });
      },
    });
    const { out } = await run(def);
    expect(out.report?.find((r) => r.label === "clashes")?.value).toEqual({ through: true, inside: false });
  });

  it("still refuses a leg too short for the section to turn its corners", async () => {
    const tight = defineScript({
      kind: "layout",
      reads: READS,
      run(ctx) {
        const level = building.level(ctx, { name: "Level 1", elevation: ft(0) });
        // A 2 ft cornice inside a 40-point ring of 2 ft radius: each 0.3 ft leg is shorter than its mitres take.
        building.sweep(ctx, { level, points: arc(40, 2), closed: true, side: "inside", section: building.trimProfile("cornice", { projection: ft(2) }) });
      },
    });
    await expect(run(tight)).rejects.toThrow(/too short for a section .* wide to turn its corners/);
  });

  it("takes a section longer than 400 characters as text, and refuses it on an older model server in words", async () => {
    // A 64-corner round section: as text it needs more than the 400 characters an older server's value holds.
    const round = Array.from({ length: 64 }, (_, i) => ({ x: inch(6 * Math.cos((2 * Math.PI * i) / 64)), y: inch(6 + 6 * Math.sin((2 * Math.PI * i) / 64)) }));
    const tube = defineScript({
      kind: "layout",
      reads: READS,
      run(ctx) {
        const level = building.level(ctx, { name: "Level 1", elevation: ft(0) });
        building.sweep(ctx, { level, points: arc(8, 20), closed: true, section: round, id: "tube" });
      },
    });
    expect(sweepOf((await run(tube)).model, "tube").sectionOutline).toHaveLength(64);
    await expect(run(tube, FEATURES.filter((f) => f !== ELEMENTS_CREATE_LONG_VALUES_FEATURE))).rejects.toThrow(/older version that takes a sweep's section as text of at most 400 characters \(about 30 to 40 corners\), and this section of 64 corners needs \d+/);
  });

  it("refuses more points than a sweep takes, in words", async () => {
    const many = defineScript({
      kind: "layout",
      reads: READS,
      run(ctx) {
        const level = building.level(ctx, { name: "Level 1", elevation: ft(0) });
        building.sweep(ctx, { level, points: arc(SWEEP_PATH_MAX_POINTS + 1, 200), closed: true, section: building.trimProfile("band") });
      },
    });
    await expect(run(many)).rejects.toThrow(new RegExp(`${SWEEP_PATH_MAX_POINTS + 1} points; give at most ${SWEEP_PATH_MAX_POINTS}`));
  });
});

describe("sweeps drawn the old way, and older model servers", () => {
  const section = encodeSweepPoints(trimProfileSection("band"));
  const square = [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 4000 }, { x: 0, y: 4000 }];

  it("loads a short sweep whose path came as text beside a line placement", () => {
    const log = fresh();
    log.ok({ type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
    log.ok({ type: "create_element", elementId: "legacy", levelId: "L1", kind: SWEEP_KIND, placement: { kind: "line", start: square[0], end: square[3] }, values: { "architecture.sweep_path": encodeSweepPoints([...square, square[0]!]), "architecture.sweep_section": section } });
    const s = sweepOf(log.head, "legacy");
    expect(s.points).toHaveLength(5);
    expect(sweepClosed(sweepPath(s))).toBe(true);
    expect(sweepLengthMm(s)).toBeCloseTo(16_000, 6);
    expect(SWEEP_KIND_ROW.solid!(log.head.elements.legacy as BimElement, { elements: log.head.elements, floorMm: 0 })?.form).toBe("mesh");
  });

  it("sends an older model server the old way when the path fits, and says why when it doesn't", async () => {
    const short = defineScript({
      kind: "layout",
      reads: READS,
      run(ctx) {
        const level = building.level(ctx, { name: "Level 1", elevation: ft(0) });
        building.sweep(ctx, { level, points: [{ x: ft(0), y: ft(0) }, { x: ft(20), y: ft(0) }, { x: ft(20), y: ft(20) }, { x: ft(0), y: ft(20) }], closed: true, side: "outside", section: building.trimProfile("band"), id: "short" });
      },
    });
    const { out, model } = await run(short, OLDER_SERVER);
    const sent = out.kind === "edits" ? out.batches.flatMap((b) => b.commands).find((c) => c.type === "create_element") : undefined;
    expect((sent as { placement: { kind: string } }).placement.kind).toBe("line");
    expect(sweepOf(model, "short").points).toHaveLength(5);
    await expect(run(rings, OLDER_SERVER)).rejects.toThrow(/older version that takes a sweep's path as text of at most 400 characters/);
  });

  it("checks a polyline placement in the kernel: the feature, a repeated point, and the path given twice", () => {
    const log = fresh();
    log.ok({ type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
    const draw = (id: string, placement: unknown, extra: Record<string, string> = {}) => ({ type: "create_element", elementId: id, levelId: "L1", kind: SWEEP_KIND, placement, values: { "architecture.sweep_section": section, ...extra } });
    const loop = { kind: "polyline", points: square, closed: true };
    expect(log.refused(draw("a", loop), (f) => f !== ELEMENTS_CREATE_POLYLINE_FEATURE)).toMatch(/older version/);
    expect(log.refused(draw("b", { ...loop, points: [...square, square[0]] }))).toMatch(/last point is the first one again/);
    expect(log.refused(draw("c", { kind: "polyline", points: [square[0], square[1], square[1], square[2]] }))).toMatch(/Points 2 and 3 are the same point/);
    expect(log.refused(draw("d", loop, { "architecture.sweep_path": encodeSweepPoints(square) }))).toMatch(/Give the sweep's path once/);
    expect(log.refused({ type: "create_element", elementId: "w", levelId: "L1", kind: "wall", placement: loop })).toMatch(/A wall is drawn on a line, not along a polyline/);
    log.ok(draw("ok", loop));
    expect(sweepOf(log.head, "ok").points).toHaveLength(5);
  });
});
