/**
 * Three partitions are tied to Level 2 with their tops 10 in. under it. P-1 is
 * under an 8 in. slab (a 2 in. slot of daylight) and P-2 under a flat roof
 * built up from Level 2 (a 10 in. slot). P-3 stands in the trough of a 12DT34
 * tee under a 3 in. topping: it is under the tee's flange, not short of the
 * topping. The junctions check reports P-1 and P-2 (rule
 * `wall-top-structure-gap`), a project allowance of 3 in. keeps only P-2, and
 * attaching both tops to the structure above clears them.
 *
 * Run locally with `npm run example -- wall-top-structure-gap`.
 */
import { building, checks, defineScript, units } from "@permitzip/bim-script";

const { ft, in: inch } = units;
const RULE = "wall-top-structure-gap";
/** Far from anything else in the model, in feet. */
const X0 = 400;
const Y0 = 400;
const at = (x: number, y: number) => ({ x: ft(X0 + x), y: ft(Y0 + y) });
const rect = (x0: number, y0: number, x1: number, y1: number) => [at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)];

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["wall", "slab", "beam", "architecture.roof"] },
  parameters: {},
  run(ctx) {
    const l1 = ctx.model.levels()[0]?.id ?? building.level(ctx, { id: "L1", name: "Level 1", elevation: ft(0) });
    const l2 =
      ctx.model.levels().find((l) => l.kind === "level" && l.name === "Level 2")?.id ??
      building.level(ctx, { id: "L2", name: "Level 2", elevation: ft(10) });
    const level2 = ctx.model.get(l2);
    const level1 = ctx.model.get(l1);
    if (level2.kind !== "level" || level1.kind !== "level") throw new Error("Expected both levels.");
    const storeyIn = (level2.elevationMm - level1.elevationMm) / 25.4;

    // 1. The structure over Level 1: an 8 in. slab, a 10 in. flat roof, and a 12DT34 tee under a 3 in. topping.
    building.floor(ctx, { id: "gap-slab", level: l2, thickness: inch(8), mark: "S-1", points: rect(-2, -2, 6, 14) });
    building.roof(ctx, { id: "gap-roof", level: l2, thickness: inch(10), form: "flat", values: { mark: "R-1" }, points: rect(8, -2, 16, 14) });
    building.floor(ctx, { id: "gap-topping", level: l2, thickness: inch(3), mark: "S-2", points: rect(18, -2, 30, 14) });
    building.beam(ctx, { id: "gap-dt", level: l2, section: "12DT34", mark: "DT-1", from: at(24, -2), to: at(24, 14), baseOffset: inch(-3) });
    // The tee's ends bear 8 in. on two walls, so the structure check has nothing to say about them either.
    for (const [mark, y] of [["BW-1", -2 + 4 / 12], ["BW-2", 14 - 4 / 12]] as const) {
      building.wall(ctx, { id: `gap-${mark.toLowerCase()}`, level: l1, thickness: inch(8), height: inch(storeyIn - 3 - 34), values: { mark }, from: at(18, y), to: at(30, y) });
    }

    // 2. Three partitions tied to Level 2, 10 in. under it.
    const partition = (mark: string, x: number) =>
      building.wall(ctx, { id: `gap-${mark.toLowerCase()}`, level: l1, thickness: inch(4.875), topLevel: l2, topOffset: inch(-10), values: { mark }, from: at(x, 1), to: at(x, 11) });
    const ids = [partition("P-1", 2), partition("P-2", 12), partition("P-3", 24)];

    // 3. The junctions check: P-1 is 2 in. short of the slab and P-2 10 in. short of the roof; P-3 is under the tee.
    const before = checks.clashReport(ctx, { ids, involving: true, types: ["junctions"], detail: "full" });
    ctx.report("Before: tops tied to Level 2", before);

    // 4. The same rule alone, with a project allowance of 3 in.: only P-2's 10 in. slot is left.
    const allowance = checks.clashes(ctx, { onlyRules: [RULE], ids, involving: true, ruleParams: { [RULE]: { min_gap_in: 3 } } });
    ctx.report("With a 3 in. allowance", allowance.map((f) => f.message));

    // 5. Attach P-1's and P-2's tops to the structure above: each runs up to the face it was short of.
    for (const id of ids.slice(0, 2)) {
      const wall = ctx.model.get(id);
      if (wall.kind !== "wall") throw new Error(`Expected wall ${id}.`);
      ctx.edit({
        type: "set_element_placement", elementId: id,
        placement: {
          kind: "line", levelId: l1, start: wall.start, end: wall.end, startOffsetMm: 0, endOffsetMm: 0,
          lateral: "center", vertical: "bottom", topSurface: { to: "structure" },
        },
      });
    }
    const after = checks.clashReport(ctx, { ids, involving: true, types: ["junctions"], detail: "full" });
    ctx.report("After: tops attached to the structure above", after);
    ctx.label("Find partition tops short of the slab or roof over them, and attach them");
  },
});
