/**
 * @jest-environment node
 *
 * The self-clash guard and `checks.clashes` read the same wall-opening rule
 * as the coordination check: a duct that passes through, or ends inside, a
 * wall opening made for it is not a hard clash; one at an opening too small
 * for it is, and says so. The wall is a layered exterior wall on an upper
 * floor, as in a typical apartment unit.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { SERVER_FEATURES } from "@permitzip/bim-sync";
import { DEFAULT_SETTINGS, executeCommand, withUpgradePolicy, type ModelState, type PartTypeDefinition, type Revision } from "@permitzip/bim-kernel";
import { building, checks, defineScript, evaluateSelfClashes, rendering, routes, runScript, sliceModel, units, type ScriptContext, type ScriptOutput } from "../src";

const { ft, in: inch } = units;
const CENTRE_IN = 10.85 * 12;
const READS = { levels: true, kinds: ["wall", "opening", "run_segment", "run_fitting", "mep_system"] };

async function output(model: ModelState, run: (ctx: ScriptContext) => void, reads: Parameters<typeof defineScript>[0]["reads"] = READS): Promise<ScriptOutput> {
  const script = defineScript({ kind: "layout", reads, parameters: {}, run });
  return runScript(script, { slice: sliceModel(model, script.manifest.reads, [], SERVER_FEATURES), values: {}, scriptHash: "sha256:wall-opening-self-clash" });
}

function apply(model: ModelState, out: ScriptOutput): ModelState {
  if (out.kind !== "edits") throw new Error("Expected edits");
  return withUpgradePolicy(() => true, () => {
    for (const batch of out.batches) {
      const r = executeCommand(model, batch);
      if (!r.ok) throw new Error(r.error.message);
      model = { ...r.model, revision: (model.revision + 1) as Revision };
    }
    return model;
  });
}

const duct = (ctx: ScriptContext, size: ReturnType<typeof routes.round>, x: number, endY: number) =>
  routes.along(ctx, {
    level: "L2", domain: "duct", size, height: inch(CENTRE_IN),
    system: { id: "oa-1", kind: "outside_air", name: "Outside air" },
    points: [{ x: ft(x), y: ft(-4) }, { x: ft(x), y: ft(endY) }],
  });

describe("wall openings in the self-clash guard and checks.clashes", () => {
  let unit: ModelState;
  beforeAll(async () => {
    installFirstPartyAddOns();
    const empty: ModelState = { modelId: "typical-unit", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
    unit = apply(empty, await output(empty, (ctx) => {
      building.level(ctx, { id: "L2", name: "Level 2", elevation: ft(10) });
      const wall = building.wall(ctx, { id: "ext", level: "L2", from: { x: ft(0), y: ft(0) }, to: { x: ft(30), y: ft(0) }, thickness: inch(8), height: ft(12) });
      rendering.setLayerSet(ctx, wall, "architecture.ext_wall_cedar_rainscreen");
      building.wallOpening(ctx, { wall, along: ft(5), diameter: inch(7), sill: inch(CENTRE_IN - 3.5), mark: "OA-1" });
      building.wallOpening(ctx, { wall, along: ft(12), width: inch(13), height: inch(9), sill: inch(CENTRE_IN - 4.5), mark: "L-1" });
      building.wallOpening(ctx, { wall, along: ft(20), diameter: inch(5), sill: inch(CENTRE_IN - 2.5), mark: "OA-2" });
    }));
  });

  it("passes a round duct ending in its opening and a rectangular duct through a louver opening", async () => {
    const out = await output(unit, (ctx) => {
      duct(ctx, routes.round(inch(6)), 5, 2 / 12);
      duct(ctx, routes.rect(inch(12), inch(8)), 12, 2);
    });
    const report = evaluateSelfClashes(unit, out);
    expect(report).toMatchObject({ evaluated: true, total: 0 });
    const after = apply(unit, out);
    const found = await output(after, (ctx) => ctx.report("found", checks.clashes(ctx, { scope: "all", onlyRules: ["clash-hard", "penetration"] }).map((f) => f.rule)));
    expect(found.report?.[0]?.value).toEqual(["penetration", "penetration"]);
  });

  it("still reports a duct at an opening too small for it, and says so", async () => {
    const out = await output(unit, (ctx) => { duct(ctx, routes.round(inch(6)), 20, 2); });
    const report = evaluateSelfClashes(unit, out);
    expect(report.total).toBe(1);
    expect(report.warnings[0]).toMatchObject({ rule: "clash-hard", message: expect.stringMatching(/opening OA-2 is too small for it/), fixHint: expect.stringMatching(/^enlarge opening OA-2/) });
  });

  it("still reports a duct through the wall where there is no opening", async () => {
    const out = await output(unit, (ctx) => { duct(ctx, routes.round(inch(6)), 25, 2); });
    const report = evaluateSelfClashes(unit, out);
    expect(report.total).toBe(1);
    expect(report.warnings[0]?.fixHint).toMatch(/building\.wallOpening/);
  });
});

/**
 * Moving the runs and re-cutting their openings in one script: the ducts are
 * moved along the wall with `move_elements`, and in the same edit batch the
 * openings are deleted and cut again with `building.wallOpening`, keeping
 * their ids, size and sill, centred on the moved ducts. The wall is turned
 * 0.41° off the plan grid and the ducts run square to the grid, so each
 * duct's open end, drawn to where the exterior face is at the wall's start,
 * stops inside the wall's thickness by a different amount along it. A
 * packaged unit's wall plenum (a part) moves into its re-cut louver opening
 * the same way.
 */
describe("openings re-cut in the same edit batch as the runs they serve", () => {
  const SHIFT_FT = 1.5;
  const EXTERIOR_FACE = inch(4);
  const TURN = (0.41 * Math.PI) / 180;
  /** A plan point `along` the wall line from its start, mm. */
  const on = (alongFt: number) => ({ x: Math.round(alongFt * 304.8 * Math.cos(TURN)), y: Math.round(alongFt * 304.8 * Math.sin(TURN)) });
  const SLEEVES = [
    { id: "sl-oa", mark: "OA-1", along: 5, duct: 6, sleeve: 7 },
    { id: "sl-bx", mark: "BX-1", along: 9, duct: 4, sleeve: 5 },
    { id: "sl-ea", mark: "EA-1", along: 24, duct: 6, sleeve: 7 },
  ] as const;
  const plenumType: PartTypeDefinition = {
    familyName: "Packaged unit wall plenum", typeName: "24 x 30", category: "generic",
    typeParams: [], typeValues: {}, instanceParams: [], connectors: [], tagFields: ["mark"],
    geometry: [{ kind: "box", center: [0, 0, 0], size: [24 * 25.4, 12 * 25.4, 30 * 25.4] }], symbol: [{ kind: "rect", center: [0, 0], size: [24 * 25.4, 12 * 25.4] }],
    source: { kind: "builtin", libraryVersion: "test" },
  };
  const ALL = { all: true };
  /** `building.wall` numbers the walls it draws from `id`. */
  const WALL = "ext-1";
  let before: ModelState;
  beforeAll(async () => {
    installFirstPartyAddOns();
    const empty: ModelState = { modelId: "re-cut", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
    before = apply(empty, await output(empty, (ctx) => {
      building.level(ctx, { id: "L2", name: "Level 2", elevation: ft(10) });
      const wall = building.wall(ctx, { id: "ext", level: "L2", from: { x: ft(0), y: ft(0) }, to: { x: units.mm(on(30).x), y: units.mm(on(30).y) }, thickness: inch(8), height: ft(14) });
      for (const s of SLEEVES) {
        building.wallOpening(ctx, { id: s.id, wall, along: ft(s.along), diameter: inch(s.sleeve), sill: inch(CENTRE_IN - s.sleeve / 2), mark: s.mark });
        routes.along(ctx, {
          level: "L2", domain: "duct", size: routes.round(inch(s.duct)), height: inch(CENTRE_IN),
          system: { id: `oa-${s.mark}`, kind: "outside_air", name: `Outside air ${s.mark}` },
          points: [{ x: units.mm(on(s.along).x), y: ft(-4) }, { x: units.mm(on(s.along).x), y: EXTERIOR_FACE }],
        });
      }
      building.wallOpening(ctx, { id: "sl-pl", wall, along: ft(15), width: inch(24.625), height: inch(30.875), sill: inch(CENTRE_IN - 30.875 / 2), mark: "L-1" });
      ctx.edit({ type: "place_part", partId: "plenum", typeId: "plenum-type", partType: plenumType, levelId: "L2", position: on(15), rotationDeg: 0.41, offsetMm: Math.round(CENTRE_IN * 25.4), mark: "PTAC-1" });
    }));
  });

  const moveAndRecut = (ctx: ScriptContext) => {
    const ducts = ctx.model.ofKind("run_segment").map((e) => e.id);
    ctx.edit({ type: "move_elements", ids: [...ducts, "plenum"], delta: on(SHIFT_FT) });
    ctx.edit({ type: "delete_elements", ids: [...SLEEVES.map((s) => s.id), "sl-pl"], policy: "refuse" });
    for (const s of SLEEVES) building.wallOpening(ctx, { id: s.id, wall: WALL, along: ft(s.along + SHIFT_FT), diameter: inch(s.sleeve), sill: inch(CENTRE_IN - s.sleeve / 2), mark: s.mark });
    building.wallOpening(ctx, { id: "sl-pl", wall: WALL, along: ft(15 + SHIFT_FT), width: inch(24.625), height: inch(30.875), sill: inch(CENTRE_IN - 30.875 / 2), mark: "L-1" });
    ctx.report("found", checks.clashes(ctx, { scope: "all", onlyRules: ["clash-hard", "penetration"] }).map((f) => `${f.rule} ${[...f.elementIds].sort().join(" ")}`).sort());
  };
  const expected = (model: ModelState) => {
    const ducts = Object.values(model.elements).filter((e) => e.kind === "run_segment").map((e) => `penetration ${WALL} ${e.id}`);
    return ducts.sort();
  };

  it("finds the open end at the exterior face in its opening before the move", async () => {
    const found = await output(before, (ctx) => ctx.report("found", checks.clashes(ctx, { scope: "all", onlyRules: ["clash-hard", "penetration"] }).map((f) => `${f.rule} ${[...f.elementIds].sort().join(" ")}`).sort()), ALL);
    expect(found.report?.[0]?.value).toEqual(expected(before));
  });

  it("passes every duct and the plenum in the preview, the self-clash guard and a read after saving", async () => {
    const out = await output(before, moveAndRecut, ALL);
    // In the script's own working copy, after the batch.
    expect(out.report?.[0]?.value).toEqual(expected(before));
    // The self-clash guard on the moved ducts and plenum.
    expect(evaluateSelfClashes(before, out)).toMatchObject({ evaluated: true, total: 0 });
    // A fresh read of the saved model.
    const after = apply(before, out);
    for (const s of SLEEVES) expect(after.elements[s.id]).toMatchObject({ kind: "opening", offset: expect.closeTo((s.along + SHIFT_FT) * 304.8, 0) });
    const found = await output(after, (ctx) => ctx.report("found", checks.clashes(ctx, { scope: "all", onlyRules: ["clash-hard", "penetration"] }).map((f) => `${f.rule} ${[...f.elementIds].sort().join(" ")}`).sort()), ALL);
    expect(found.report?.[0]?.value).toEqual(expected(after));
  });
});
