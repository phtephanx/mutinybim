// SPDX-License-Identifier: Apache-2.0
/**
 * Raise existing partition walls to the underside of the slab above.
 *
 * Four partitions were drawn with their tops 10 in under Level 2. The Level 2
 * slab is 8 in thick, so a 2 in slot of daylight shows over each one.
 * `building.setWallTop` moves the tops of walls that already exist, taking the
 * same `top` that `building.walls` takes:
 *
 * - three walls go to 8 in under Level 2 (`{ level, offset }`): their tops
 *   meet the slab's underside and follow Level 2 if it moves;
 * - one wall runs to the structure above (`"structure above"`): its top
 *   follows the slab, its thickness included;
 * - `building.setWallBase` then stands that wall on the 1-1/2 in topping
 *   slab below it: its base rises onto the topping, its top stays.
 *
 * Each wall keeps its ends, thickness, type, material, door and joins. Every
 * wall is one `set_element_placement`, and the whole run is one undo step. A
 * wall id that isn't a wall, a curved wall and a top that isn't one are
 * refused in words before anything changes.
 *
 * In your own model, drop the drawing step and pick the walls by their top,
 * as `short` does below without the id prefix. The geometry here is synthetic
 * and sits away from the Showcase building.
 *
 * Run it: `npm run example -- raise-walls-to-slab`.
 */
import { building, defineScript, units } from "@permitzip/bim-script";

const { ft, mm } = units;
const inch = units.in;
const PREFIX = "raise-top-";
// An isolated demonstration area, away from the building and other Showcase demos.
const at = (x: number, y: number) => ({ x: mm(290_000 + x * 304.8), y: mm(330_000 + y * 304.8) });

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["wall", "slab", "opening"] },
  parameters: {},
  run(ctx) {
    const l1 = building.level(ctx, { name: "Level 1", elevation: ft(0) });
    // The model's own Level 2 when it has one (Showcase's is 12 ft up), else one 12 ft up.
    const l2 = ctx.model.levels().find((l) => l.name === "Level 2")?.id ?? building.level(ctx, { name: "Level 2", elevation: ft(12) });
    const l2Mm = ctx.model.levels().find((l) => l.id === l2)?.elevationMm ?? 12 * 304.8;

    // 1. A 30 ft by 20 ft bay: an 8 in slab over it on Level 2, and under it a topping slab 1-1/2 in above Level 1,
    //    both a foot past the walls on every side.
    const bay = [at(-1, -1), at(31, -1), at(31, 21), at(-1, 21)];
    building.floor(ctx, { id: `${PREFIX}slab-l2`, level: l2, points: bay, thickness: inch(8) });
    building.floor(ctx, { id: `${PREFIX}slab-l1`, level: l1, points: bay, thickness: inch(1.5), baseOffset: inch(1.5) });

    // 2. Four partitions drawn 10 in under Level 2 (the mistake), one with a door.
    const partition = (n: number, from: [number, number], to: [number, number]) =>
      building.wall(ctx, { id: `${PREFIX}p${n}`, level: l1, from: at(...from), to: at(...to), thickness: inch(4.875), top: { level: l2, offset: inch(-10) }, material: "architecture.gypsum_partition" });
    const p1 = partition(1, [10, 0], [10, 20]);
    partition(2, [20, 0], [20, 20]);
    partition(3, [0, 10], [10, 10]);
    const corridor = partition(4, [20, 10], [30, 10]);
    building.door(ctx, { id: `${PREFIX}d1`, wall: p1, along: ft(4), width: inch(36), height: ft(7) });

    // A wall as this script reads it: its line placement's top and base, its height and any body profile.
    type WallLine = { kind?: string; topLevelId?: string; topOffsetMm?: number; startOffsetMm?: number; topSurface?: unknown; baseSurface?: unknown };
    const read = (id: string) => {
      const w = ctx.model.get(id) as unknown as Record<string, unknown>;
      return { line: (w.placement ?? {}) as WallLine, heightMm: Number(w.height), profile: (w.bodyProfile ?? []) as { topMm: number }[] };
    };

    // 3. Which walls stop short: their top 10 in under Level 2. (In your own model, leave out the id prefix.)
    const short = ctx.model.ofKind("wall").map((w) => w.id).filter((id) => {
      const { line } = read(id);
      return id.startsWith(PREFIX) && line.kind === "line" && line.topLevelId === l2 && Math.abs((line.topOffsetMm ?? 0) + 254) < 1;
    });
    // The slab's underside less the wall's top, in inches to 1/10 (the kernel keeps wall heights in whole millimetres).
    // A wall's top above Level 1: from its body profile when it has one, else its base plus its height.
    const gapIn = (id: string) => {
      const { line, heightMm, profile } = read(id);
      const topMm = profile.length > 0 ? Math.max(...profile.map((q) => q.topMm)) : (line.startOffsetMm ?? 0) + heightMm;
      return Math.round(((l2Mm - 203.2 - topMm) / 25.4) * 10) / 10;
    };
    const before = Object.fromEntries(short.map((id) => [id, gapIn(id)]));

    // 4. Raise three to 8 in under Level 2 (the slab's underside); run the corridor wall to the structure above.
    building.setWallTop(ctx, short.filter((id) => id !== corridor), { level: l2, offset: inch(-8) });
    building.setWallTop(ctx, corridor, "structure above");
    // 5. Stand the corridor wall on the topping slab: its base rises 1-1/2 in; its top stays at the slab above.
    building.setWallBase(ctx, corridor, "slab below");

    const after = Object.fromEntries(short.map((id) => [id, gapIn(id)]));
    const w4 = read(corridor);
    ctx.report("Gap over each wall, in inches (slab underside less wall top)", { before, after });
    ctx.report("Corridor wall", { baseIn: Math.round(((w4.line.startOffsetMm ?? 0) / 25.4) * 10) / 10, heightIn: Math.round((w4.heightMm / 25.4) * 10) / 10, top: w4.line.topSurface, base: w4.line.baseSurface });
    ctx.note({ publicNote: "Raise synthetic partitions drawn 10 in under Level 2 to the underside of its 8 in slab, and stand one on the topping slab below." });
    ctx.label(`Raised ${short.length} partitions to the slab above`);
  },
});
