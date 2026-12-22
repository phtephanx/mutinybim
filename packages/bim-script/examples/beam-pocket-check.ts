/**
 * A precast girder through a beam pocket in a CMU wall. An 8 in. CMU wall
 * runs under a parking deck's IT42/24 inverted-tee girder, which crosses it
 * at mid-length with its top 1 ft below the wall's top.
 *
 * With no pocket, `struct.member_clash` reports the girder through the wall.
 * A 30 in. pocket (`building.wallOpening`) is still a clash: the 36 in. ledge
 * clips its jambs, and the finding says how big the pocket must be. Cut
 * 36 in. wide and full height, with a PC24X36 column standing in it under the
 * girder, the pocket clears the girder: it passes through the void and the
 * column bears it, so the structure check reports nothing. A column standing
 * in a pocket meets no wall either; the wall below a pocket's sill is still a
 * beam end's seat for `struct.bearing_length`.
 *
 * Read openings (`reads.kinds` includes "opening") so the check sees the
 * pockets.
 *
 * Run locally with `npm run example -- beam-pocket-check`.
 */
import { building, checks, defineScript, units } from "@permitzip/bim-script";

const { ft, in: inch } = units;

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["beam", "column", "wall", "slab", "element_type", "opening"] },
  parameters: {},
  notes: { publicNote: "Check a girder through a CMU wall with no pocket, a pocket too narrow and a full-height pocket with a column under the girder." },
  run(ctx) {
    // Far from anything else, so it also runs on a model that already has a building (the Showcase).
    const X = 700, Y = -200;
    const at = (x: number, y: number) => ({ x: ft(X + x), y: ft(Y + y) });
    const l1 = building.level(ctx, { name: "BP Level 1", elevation: ft(0) });
    const l2 = building.level(ctx, { name: "BP Level 2", elevation: ft(12) });

    // The girder on two end columns; its top is BP Level 2, its soffit 42 in. below.
    const end = (mark: string, x: number) =>
      building.column(ctx, { level: l1, topLevel: l2, topOffset: inch(-42), at: at(x, 0), section: "PC24X24", mark });
    const ids = [end("C-1", 0), end("C-2", 40)];
    ids.push(building.beam(ctx, { level: l2, from: at(0, 0), to: at(40, 0), section: "IT42/24", mark: "IT-1" }));
    // The CMU wall crosses it at x = 20 ft, 1 ft taller than the girder's top.
    const wallHeight = ft(13);
    const wall = building.wall(ctx, { level: l1, from: at(20, -60), to: at(20, 60), thickness: inch(8), height: wallHeight, values: { mark: "CMU-1" } });
    ids.push(wall);
    // `along` is from the wall's start: the girder crosses 60 ft along it.
    const along = ft(60);
    const structure = () => checks.clashReport(ctx, { ids, types: ["structure"], detail: "full", maxFindings: 20 });
    const findings = (r: ReturnType<typeof structure>) => (r.findings ?? []).map((f) => `${f.rule}: ${f.message}`);

    const none = structure();
    ctx.report("No pocket", findings(none));

    const narrow = building.wallOpening(ctx, { wall, along, sill: ft(0), width: inch(30), height: wallHeight, mark: "BP-1" });
    const tooNarrow = structure();
    ctx.report("A 30 in. pocket", findings(tooNarrow));

    // Cut it 36 in. wide, full height, and stand a column in it under the girder.
    ctx.edit({ type: "delete_elements", ids: [narrow], policy: "disconnect" });
    ids.push(building.wallOpening(ctx, { wall, along, sill: ft(0), width: inch(36), height: wallHeight, mark: "BP-1" }));
    ids.push(building.column(ctx, { level: l1, topLevel: l2, topOffset: inch(-42), at: at(20, 0), section: "PC24X36", mark: "C-3" }));
    const pocketed = structure();
    ctx.report("A 36 in. full-height pocket with C-3 under the girder", findings(pocketed));
    ctx.label(`Beam pocket: ${none.total} clash(es) with no pocket, ${tooNarrow.total} with a 30 in. pocket, ${pocketed.total} with the 36 in. pocket`);
  },
});
