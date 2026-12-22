/** @jest-environment node */
import { CEILINGS_FEATURE, DEFAULT_SETTINGS, measuredValue, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { railingSpec, asRailing } from "@permitzip/bim-pack-architecture";
import { SERVER_FEATURES } from "@permitzip/bim-sync";
import { building, checkScriptOutput, defineScript, runScript, sliceModel, units, type PlanAreaRead, type ScriptDefinition } from "../src";

/**
 * Two script reads that were easy to get wrong:
 * - A slab's holes live in `placement.holes`, not beside `outline`, so a total
 *   from `outline` alone counts every stairwell as floor. `building.planArea`
 *   reads the outline with its holes and gives gross, hole and net areas.
 * - `building.railing({ points })` refused a loop (first point = last), so a
 *   fence round a deck took one railing per side. `closed: true`, or a last
 *   point equal to the first, makes one continuous railing round it.
 */
const ft = units.ft;
const FEATURES = [...SERVER_FEATURES, CEILINGS_FEATURE];
const at = (x: number, y: number) => ({ x: ft(x), y: ft(y) });
const execute = (model: ModelState, script: ScriptDefinition) =>
  runScript(script, { slice: sliceModel(model, script.manifest.reads, [], FEATURES), values: {}, scriptHash: "sample" });
const empty = (): ModelState => ({ modelId: "plan-area", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS });

async function build(run: Parameters<typeof defineScript>[0]["run"]): Promise<{ model: ModelState; reports: readonly { label: string; value: unknown }[] }> {
  const start = empty();
  const script = defineScript({ kind: "layout", reads: { levels: true, kinds: ["slab", "ceiling", "wall", "architecture.railing"] }, parameters: {}, run });
  const output = await execute(start, script);
  let built: ModelState | undefined;
  const checked = checkScriptOutput(start, output, { features: FEATURES, pictures: false, onAfterEdits(m) { built = m; } });
  if (!checked.ok || !built) throw new Error(`The fixture didn't build: ${JSON.stringify(checked).slice(0, 400)}`);
  return { model: built, reports: output.kind === "edits" ? (output.report ?? []) as { label: string; value: unknown }[] : [] };
}

describe("building.planArea", () => {
  it.each(["flat", "shed"] as const)("keeps openings through a saved %s roof and reads the net plan area", async (form) => {
    const { model } = await build((ctx) => {
      const level = building.level(ctx, { id: "L1", name: "Level 1", elevation: ft(0) });
      const roof = building.roof(ctx, {
        id: "deck", level, form, ...(form === "shed" ? { slopeRise: 0.25, slopeDirectionDeg: 90 } : {}),
        points: [at(0, 0), at(40, 0), at(40, 30), at(0, 30)],
        holes: [[at(5, 5), at(15, 5), at(15, 13), at(5, 13)], [at(30, 20), at(30, 25), at(34, 25), at(34, 20)]],
      });
      expect(units.in_(building.planArea(ctx, roof).netArea, "ft2")).toBeCloseTo(1100, 6);
    });
    const read = defineScript({
      kind: "layout", reads: { ids: ["deck"] }, parameters: {},
      run(ctx) {
        const area = building.planArea(ctx, "deck");
        ctx.report("Roof", [area.holes.length, ...[area.grossArea, area.holesArea, area.netArea].map(a => units.in_(a, "ft2"))]);
      },
    });
    const result = await execute(model, read);
    expect(result.kind === "edits" && result.report?.[0]?.value).toEqual([2, expect.closeTo(1200, 6), expect.closeTo(100, 6), expect.closeTo(1100, 6)]);
  });

  it("nets a slab's holes (drawn with the floor, or cut later) out of its outline, and agrees with qto.area", async () => {
    let read: PlanAreaRead | undefined;
    let ceilingRead: PlanAreaRead | undefined;
    const { model } = await build((ctx) => {
      const level = building.level(ctx, { id: "L1", name: "Level 1", elevation: ft(0) });
      building.floor(ctx, { id: "deck", level, points: [at(0, 0), at(40, 0), at(40, 30), at(0, 30)], holes: [[at(5, 5), at(15, 5), at(15, 13), at(5, 13)]], thickness: units.in(6) });
      building.floorOpening(ctx, { floor: "deck", center: at(30, 20), width: ft(4), depth: ft(5) });
      // What a script sees on the element: no `holes` beside `outline`.
      expect((ctx.model.get("deck") as unknown as { holes?: unknown }).holes).toBeUndefined();
      read = building.planArea(ctx, "deck");
      building.ceiling(ctx, { id: "clg", level, outline: [at(0, 0), at(20, 0), at(20, 20), at(0, 20)], holes: [[at(2, 2), at(6, 2), at(6, 6), at(2, 6)]], height: ft(9) });
      ceilingRead = building.planArea(ctx, "clg");
      const wall = building.wall(ctx, { level, from: at(0, 40), to: at(10, 40), thickness: units.in(6), height: ft(9) });
      expect(() => building.planArea(ctx, wall)).toThrow(/no plan outline/);
    });
    const sf = (m: PlanAreaRead["netArea"]) => units.in_(m, "ft2");
    expect(read!.holes).toHaveLength(2);
    expect(sf(read!.grossArea)).toBeCloseTo(1200, 6);
    expect(sf(read!.holesArea)).toBeCloseTo(80 + 20, 6);
    expect(sf(read!.netArea)).toBeCloseTo(1100, 6);
    // The same number the schedules and Properties show.
    expect(units.in_(read!.netArea, "m2")).toBeCloseTo(measuredValue(model.elements, "deck", "qto.area")!, 9);
    expect(sf(ceilingRead!.netArea)).toBeCloseTo(400 - 16, 6);
    expect(units.in_(ceilingRead!.netArea, "m2")).toBeCloseTo(measuredValue(model.elements, "clg", "qto.area")!, 9);
  });
});

describe("building.railing closed loops", () => {
  const deck = [at(0, 0), at(16, 0), at(16, 12), at(0, 12)];

  it("closed: true runs one continuous railing round every side, a post at each corner", async () => {
    const { model } = await build((ctx) => {
      building.level(ctx, { id: "L1", name: "Level 1", elevation: ft(0) });
      building.railing(ctx, { id: "fence", level: "L1", points: deck, closed: true, postSpacing: ft(4) });
    });
    const spec = railingSpec(asRailing(model.elements["fence"]!)!, model.elements);
    expect(spec.closed).toBe(true);
    expect(spec.path).toHaveLength(5);
    expect(spec.lengthMm).toBeCloseTo(56 * 304.8, 0);
    expect(spec.postCount).toBe(4 + 3 + 2 + 3 + 2); // corners + intermediates at ≤ 4 ft
  });

  it("takes a last point equal to the first as the same closed loop", async () => {
    const { model } = await build((ctx) => {
      building.level(ctx, { id: "L1", name: "Level 1", elevation: ft(0) });
      building.railing(ctx, { id: "fence", level: "L1", points: [...deck, deck[0]!] });
    });
    const spec = railingSpec(asRailing(model.elements["fence"]!)!, model.elements);
    expect(spec.closed).toBe(true);
    expect(spec.lengthMm).toBeCloseTo(56 * 304.8, 0);
  });

  it("refuses closed: false on a loop, a closed loop of two corners, and closed with from/to", async () => {
    await expect(build((ctx) => {
      building.level(ctx, { id: "L1", name: "Level 1", elevation: ft(0) });
      building.railing(ctx, { level: "L1", points: [...deck, deck[0]!], closed: false });
    })).rejects.toThrow(/closes the loop/);
    await expect(build((ctx) => {
      building.level(ctx, { id: "L1", name: "Level 1", elevation: ft(0) });
      building.railing(ctx, { level: "L1", points: [deck[0]!, deck[1]!], closed: true });
    })).rejects.toThrow(/at least 3 different corners/);
    await expect(build((ctx) => {
      building.level(ctx, { id: "L1", name: "Level 1", elevation: ft(0) });
      building.railing(ctx, { level: "L1", from: deck[0]!, to: deck[1]!, closed: true });
    })).rejects.toThrow(/closed: true needs points/);
  });

  it("leaves an open run open", async () => {
    const { model } = await build((ctx) => {
      building.level(ctx, { id: "L1", name: "Level 1", elevation: ft(0) });
      building.railing(ctx, { id: "run", level: "L1", points: deck });
    });
    const spec = railingSpec(asRailing(model.elements["run"]!)!, model.elements);
    expect(spec.closed).toBe(false);
    expect(spec.lengthMm).toBeCloseTo(44 * 304.8, 0);
  });
});
