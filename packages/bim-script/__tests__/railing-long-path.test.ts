/**
 * @jest-environment node
 *
 * A railing (`building.railing`, `architecture.railing`) round a ring of many points. The path used to travel as
 * text in the `architecture.railing_path` value, which holds at most 400 characters, so a railing round a curved
 * balcony of more than about eight to twenty points (fewer the further from the origin) was refused and a script
 * had to split it into pieces, with a doubled post at each split and a closed loop broken. The path now travels as
 * plan geometry (`create_element` with a `polyline` placement, `elements:create_polyline`, the primitive the sweep
 * uses) and is stored as the record's `points`, up to `RAILING_PATH_MAX_POINTS`. A railing drawn the old way (a line
 * placement and the path as text) still loads and moves, and an older model server still gets the old way.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, ELEMENTS_CREATE_POLYLINE_FEATURE, PARAM_TEXT_DEFAULT_MAX, asRevision, gatedRecordFeatures, type ModelState } from "@permitzip/bim-kernel";
import { RAILING_KIND, RAILING_KIND_ROW, RAILING_PATH_MAX_POINTS, asRailing, encodeRailingPath, railingClassParts, railingSpec } from "@permitzip/bim-pack-architecture";
import { exportGlb } from "@permitzip/bim-kernel/formats";
import { PROTOCOL_FEATURES } from "@permitzip/bim-sync";
import { building, defineScript, runScript, sliceModel, units, type ScriptDefinition, type ScriptOutput } from "../src";
import { Log } from "../../bim-kernel/__tests__/a13a-fixtures";

installFirstPartyAddOns();

const { ft } = units;
const FT = 304.8;
const FEATURES = [...new Set([...Object.values(PROTOCOL_FEATURES), ...gatedRecordFeatures()])];
const OLDER_SERVER = FEATURES.filter((f) => f !== ELEMENTS_CREATE_POLYLINE_FEATURE);
const READS = { levels: true, kinds: ["architecture.railing"] };

/** A same-level move of a line-placed element to new ends. */
const line = (levelId: string, start: { x: number; y: number }, end: { x: number; y: number }) => ({ kind: "line" as const, levelId, start, end, startOffsetMm: 0, endOffsetMm: 0, lateral: "center" as const, vertical: "bottom" as const });

const fresh = () => new Log({ modelId: "railing-long-path", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS });

async function run(def: ScriptDefinition, features: readonly string[] = FEATURES, log = fresh()): Promise<{ readonly out: ScriptOutput; readonly model: ModelState }> {
  const out = await runScript(def, { slice: sliceModel(log.head, def.manifest.reads, [], features), values: {}, scriptHash: "sha256:railing-long-path" });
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

/** A 40-point closed guard round a 6 ft radius fountain and a 60-point open guard along a 12 ft radius curved balcony. */
const rings = defineScript({
  kind: "layout",
  reads: READS,
  run(ctx) {
    const level = building.level(ctx, { name: "Level 1", elevation: ft(0) });
    const ring = building.railing(ctx, { level, points: arc(40, 6), closed: true, style: "picket", height: units.in(36), id: "ring-40" });
    const balcony = building.railing(ctx, { level, points: arc(60, 12, 180, 180), style: "glass", id: "balcony-60" });
    ctx.report("ids", { ring, balcony });
  },
});

const specOf = (model: ModelState, id: string) => {
  const r = asRailing(model.elements[id]!);
  if (!r) throw new Error(`${id} is not a railing`);
  return { r, spec: railingSpec(r, model.elements) };
};

describe("building.railing round a ring of many points", () => {
  it("saves a closed 40-point guard and an open 60-point balcony guard whole, each as one railing", async () => {
    const { out, model } = await run(rings);
    expect(out.kind).toBe("edits");
    // The path travels as plan geometry, never as text in a value.
    const sent = out.kind === "edits" ? out.batches.flatMap((b) => b.commands).filter((c) => c.type === "create_element") : [];
    expect(sent.map((c) => (c as { placement: { kind: string; closed?: boolean } }).placement)).toEqual([
      expect.objectContaining({ kind: "polyline", closed: true }),
      expect.objectContaining({ kind: "polyline" }),
    ]);
    expect((sent[0] as { placement: { points: unknown[] } }).placement.points).toHaveLength(40);
    expect(sent.every((c) => (c as { values?: Record<string, unknown> }).values?.["architecture.railing_path"] === undefined)).toBe(true);

    const ring = specOf(model, "ring-40");
    expect(ring.r.points).toHaveLength(41);
    expect(ring.spec.closed).toBe(true);
    // A 40-gon inscribed in a 6 ft circle: 40 sides of 2 r sin(π/40).
    expect(ring.spec.lengthMm / FT).toBeCloseTo(40 * 2 * 6 * Math.sin(Math.PI / 40), 3);
    // One post at each of the 40 corners, the first counted once; no side is longer than a post spacing.
    expect(ring.spec.postCount).toBe(40);
    expect(ring.r.start).toEqual(ring.r.points![0]);
    expect(ring.r.end).toEqual(ring.r.points![39]);
    expect(ring.r.values?.["architecture.railing_path"]).toBeUndefined();

    const balcony = specOf(model, "balcony-60");
    expect(balcony.r.points).toHaveLength(60);
    expect(balcony.spec.closed).toBe(false);
    expect(balcony.spec.lengthMm / FT).toBeCloseTo(59 * 2 * 12 * Math.sin(Math.PI / 2 / 59), 3);
    expect(balcony.r.end).toEqual(balcony.r.points![59]);
  });

  it("draws both in plan and 3D, and exports them", async () => {
    const { model } = await run(rings);
    const level = Object.values(model.elements).find((e) => e.kind === "level")!.id;
    for (const id of ["ring-40", "balcony-60"]) {
      expect((RAILING_KIND_ROW.planGraphics!(model.elements[id]!, { levelId: level, elements: model.elements } as never) ?? []).length).toBeGreaterThan(40);
      expect((railingClassParts(model.elements[id]!, { elements: model.elements, floorMm: 0 } as never) ?? []).length).toBeGreaterThan(40);
    }
    const glb = exportGlb(model);
    expect(glb.scene.nodes.filter((n) => n.kind === RAILING_KIND).map((n) => n.id).sort()).toEqual(["balcony-60", "ring-40"]);
  });

  it("moves a railing drawn along a polyline as a whole, keeping its shape", async () => {
    const log = fresh();
    await run(rings, FEATURES, log);
    const before = specOf(log.head, "ring-40").r;
    const shift = 1000;
    log.ok({ type: "set_element_placement", elementId: "ring-40", placement: line(before.levelId, { x: before.start.x + shift, y: before.start.y }, { x: before.end.x + shift, y: before.end.y }) });
    const after = specOf(log.head, "ring-40");
    expect(after.r.points).toHaveLength(41);
    after.r.points!.forEach((p, i) => {
      expect(p.x).toBeCloseTo(before.points![i]!.x + shift, 1);
      expect(p.y).toBeCloseTo(before.points![i]!.y, 1);
    });
    expect(after.spec.closed).toBe(true);
    expect(after.r.values?.["architecture.railing_path"]).toBeUndefined();
  });

  it("takes a small ring whose sides are each under 100 mm (a rail on a fountain's curb) and moves it, but not an open run whose ends are that close", async () => {
    const small = defineScript({
      kind: "layout",
      reads: READS,
      run(ctx) {
        const level = building.level(ctx, { name: "Level 1", elevation: ft(0) });
        // A 40-gon round a 1'-9" circle: each side, the closing one too, is about 84 mm. A loop has no ends, so its length is its run.
        building.railing(ctx, { level, points: arc(40, 1.75), closed: true, height: units.in(24), id: "curb-rail" });
      },
    });
    const log = fresh();
    await run(small, FEATURES, log);
    const rail = specOf(log.head, "curb-rail");
    expect(rail.spec.closed).toBe(true);
    expect(rail.spec.lengthMm / FT).toBeCloseTo(40 * 2 * 1.75 * Math.sin(Math.PI / 40), 3);
    const { start, end, levelId } = rail.r;
    expect(Math.hypot(end.x - start.x, end.y - start.y)).toBeLessThan(100);
    log.ok({ type: "set_element_placement", elementId: "curb-rail", placement: line(levelId, { x: start.x, y: start.y + 500 }, { x: end.x, y: end.y + 500 }) });
    expect(specOf(log.head, "curb-rail").r.points![0]!.y).toBeCloseTo(start.y + 500, 1);
    // An open run still needs its ends 100 mm apart, as before.
    const open = defineScript({
      kind: "layout",
      reads: READS,
      run(ctx) {
        const level = building.level(ctx, { name: "Level 1", elevation: ft(0) });
        building.railing(ctx, { level, points: arc(40, 1.75) });
      },
    });
    await expect(run(open)).rejects.toThrow(/at least 100 mm long/);
  });

  it("refuses more points than a railing takes, in words", async () => {
    const many = defineScript({
      kind: "layout",
      reads: READS,
      run(ctx) {
        const level = building.level(ctx, { name: "Level 1", elevation: ft(0) });
        building.railing(ctx, { level, points: arc(RAILING_PATH_MAX_POINTS + 1, 300), closed: true });
      },
    });
    await expect(run(many)).rejects.toThrow(new RegExp(`${RAILING_PATH_MAX_POINTS + 1} points; give at most ${RAILING_PATH_MAX_POINTS}`));
  });
});

describe("railings drawn the old way, and older model servers", () => {
  const square = [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 4000 }, { x: 0, y: 4000 }];

  it("loads and moves a railing whose path came as text beside a line placement", () => {
    const log = fresh();
    log.ok({ type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
    log.ok({ type: "create_element", elementId: "legacy", levelId: "L1", kind: RAILING_KIND, placement: { kind: "line", start: square[0], end: square[3] }, values: { "architecture.railing_path": encodeRailingPath([...square, square[0]!]) } });
    const legacy = specOf(log.head, "legacy");
    expect(legacy.r.points).toHaveLength(5);
    expect(legacy.spec.closed).toBe(true);
    expect(legacy.spec.lengthMm).toBeCloseTo(16_000, 6);
    log.ok({ type: "set_element_placement", elementId: "legacy", placement: line("L1", { x: 1000, y: 0 }, { x: 1000, y: 4000 }) });
    expect(specOf(log.head, "legacy").r.values?.["architecture.railing_path"]).toBe("1000,0;5000,0;5000,4000;1000,4000;1000,0");
  });

  it("sends an older model server the old way when the path fits, and says why when it doesn't", async () => {
    const short = defineScript({
      kind: "layout",
      reads: READS,
      run(ctx) {
        const level = building.level(ctx, { name: "Level 1", elevation: ft(0) });
        building.railing(ctx, { level, points: [{ x: ft(0), y: ft(0) }, { x: ft(20), y: ft(0) }, { x: ft(20), y: ft(20) }, { x: ft(0), y: ft(20) }], closed: true, id: "short" });
      },
    });
    const { out, model } = await run(short, OLDER_SERVER);
    const sent = out.kind === "edits" ? out.batches.flatMap((b) => b.commands).find((c) => c.type === "create_element") : undefined;
    expect((sent as { placement: { kind: string } }).placement.kind).toBe("line");
    expect(typeof (sent as { values?: Record<string, unknown> }).values?.["architecture.railing_path"]).toBe("string");
    expect(specOf(model, "short").r.points).toHaveLength(5);
    await expect(run(rings, OLDER_SERVER)).rejects.toThrow(new RegExp(`older version that takes a railing's path as text of at most ${PARAM_TEXT_DEFAULT_MAX} characters`));
  });

  it("checks a polyline placement for a railing: the feature, the path given twice, and a run too short", () => {
    const log = fresh();
    log.ok({ type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
    const draw = (id: string, placement: unknown, extra: Record<string, string> = {}) => ({ type: "create_element", elementId: id, levelId: "L1", kind: RAILING_KIND, placement, ...(Object.keys(extra).length > 0 ? { values: extra } : {}) });
    const loop = { kind: "polyline", points: square, closed: true };
    expect(log.refused(draw("a", loop), (f) => f !== ELEMENTS_CREATE_POLYLINE_FEATURE)).toMatch(/older version/);
    expect(log.refused(draw("b", loop, { "architecture.railing_path": encodeRailingPath(square) }))).toMatch(/Give the railing's path once/);
    expect(log.refused(draw("c", { kind: "polyline", points: [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 40 }] }))).toMatch(/at least 100 mm long/);
    log.ok(draw("ok", loop));
    expect(specOf(log.head, "ok").r.points).toHaveLength(5);
    expect(specOf(log.head, "ok").spec.closed).toBe(true);
  });
});
