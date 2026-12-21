// SPDX-License-Identifier: Apache-2.0
/**
 * A building frame drawn as parts is structure, not ductwork.
 *
 * A metal building supplier's frame often comes in as part types: columns,
 * base plates, rod bracing, all category `generic`. The coordination check
 * reads a `generic` part as a service, so every column standing in its wall
 * and every plate or rod bolted to the next piece is a hard clash, as a duct
 * through a wall would be. None of them is a construction conflict.
 *
 * Say what the parts are: `equipment.setClass` gives them the Structural
 * add-on's class `struct.framing_part` (by part, or every placed part of a
 * part type). One answer, used everywhere: they draw under Structure, list
 * under that class, and the clash check reads them as an obstacle, as it
 * reads a column or beam. A frame piece in a wall or against another frame
 * piece is then no clash, and a duct through a brace rod still is.
 *
 * One 20 x 16 ft bay: four frame columns standing in two side walls, a base
 * plate under each, and two roof-plane brace rods crossing between the column
 * tops. SA-HIGH runs through rod BR-1; SA-LOW runs 3 ft under the rods.
 * As generic parts the bay reports 22 hard clashes, 12 of them against the
 * walls the frame stands in. Classed as structure it reports one: SA-HIGH
 * through BR-1.
 *
 * Not checked here: frame piece against frame piece. `struct.member_clash`
 * reads beams and columns, which have an axis and ends to tell a joint from
 * a clash. A part has neither, so review a part frame's own connections with
 * the supplier's drawings.
 *
 * Run it: paste it to an assistant connected to the MutinyBIM tool server
 * ("run this script"), or `npm run example -- structural-frame-parts`.
 */
import { building, checks, defineScript, equipment, parts, routes, units } from "@permitzip/bim-script";

const ft = units.ft;
const inch = units.in;
// Far outside the Showcase campus and the other examples.
const X0 = 2600;
const Y0 = 1400;
const at = (xFt: number, yFt: number) => ({ x: ft(X0 + xFt), y: ft(Y0 + yFt) });
/** The bay: frame lines 20 ft apart, side walls 16 ft apart. */
const BAY = 20;
const DEPTH = 16;
const WALL_IN = 8;
const EAVE_FT = 12;
/** The brace rods' underside, where SA-HIGH's centre runs. */
const ROD_FT = 11;
/** The ducts' depth. */
const DUCT_IN = 12;
const STRUCTURE_CLASS = "struct.framing_part";

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["wall", "slab", "part", "part_type", "run_segment", "run_fitting", "mep_system"] },
  parameters: {},
  notes: { publicNote: "Class a frame drawn as parts as structure, then check it against its walls and two trial ducts." },
  run(ctx) {
    const level = building.level(ctx, { name: "Level 1", elevation: ft(0) });
    building.floor(ctx, { level, points: [at(-2, -2), at(BAY + 2, -2), at(BAY + 2, DEPTH + 2), at(-2, DEPTH + 2)], thickness: inch(6), mark: "FRAME-SLAB" });
    // The two side walls the frame columns stand in.
    const wall = (yFt: number) => building.wall(ctx, { level, from: at(-2, yFt), to: at(BAY + 2, yFt), thickness: inch(WALL_IN), height: ft(EAVE_FT) });
    const walls = [wall(0), wall(DEPTH)];

    // The frame as a supplier's model brings it in: plain boxes, category generic.
    const column = parts.part("Frame column", { type: "8 x 8 in.", category: "generic", hosting: "free" });
    column.box({ length: inch(8), width: inch(8), height: ft(EAVE_FT) });
    const plate = parts.part("Base plate", { type: "14 x 14 x 3/4 in.", category: "generic", hosting: "free" });
    plate.box({ length: inch(14), width: inch(14), height: inch(0.75) });
    const rodLength = Math.hypot(BAY, DEPTH);
    const rod = parts.part("Brace rod", { type: "1 in. rod", category: "generic", hosting: "free" });
    rod.box({ length: ft(rodLength), width: inch(1), height: inch(1) });
    ctx.edit({
      type: "save_part_types",
      label: "Frame column, base plate and brace rod",
      types: [
        { typeId: "example.frame-column", definition: column.build() },
        { typeId: "example.frame-base-plate", definition: plate.build() },
        { typeId: "example.frame-brace-rod", definition: rod.build() },
      ],
    });

    const marks = new Map<string, string>();
    const place = (type: string, mark: string, xFt: number, yFt: number, opts: { height?: ReturnType<typeof ft>; rotationDeg?: number } = {}) => {
      const placed = equipment.place(ctx, { level, type, at: at(xFt, yFt), mark, ...opts });
      marks.set(placed.id, mark);
      return placed.id;
    };
    const corners = [[0, 0], [BAY, 0], [0, DEPTH], [BAY, DEPTH]] as const;
    const columns = corners.map(([x, y], i) => place("example.frame-column", `FC-${i + 1}`, x, y));
    const plates = corners.map(([x, y], i) => place("example.frame-base-plate", `BP-${i + 1}`, x, y));
    // Roof-plane X bracing between the column tops: each rod turned onto its diagonal.
    const turn = (Math.atan2(DEPTH, BAY) * 180) / Math.PI;
    const rods = [
      place("example.frame-brace-rod", "BR-1", BAY / 2, DEPTH / 2, { height: ft(ROD_FT), rotationDeg: turn }),
      place("example.frame-brace-rod", "BR-2", BAY / 2, DEPTH / 2, { height: ft(ROD_FT), rotationDeg: -turn }),
    ];
    const frame = [...columns, ...plates, ...rods];

    // Two trial ducts across BR-1's line, 4 ft in from the south wall: one at the rods' height, one 3 ft under them.
    const duct = (mark: string, heightFt: number) => {
      const run = routes.along(ctx, {
        level, domain: "duct", size: routes.rect(inch(16), inch(DUCT_IN)), height: ft(heightFt),
        system: { id: ctx.id(`frame-parts-${mark.toLowerCase()}`), kind: "supply_air", name: mark },
        points: [at(2, 4), at(8, 4)],
      });
      marks.set(run.segment(1), mark);
      return run.segment(1);
    };
    const high = duct("SA-HIGH", ROD_FT);
    const low = duct("SA-LOW", ROD_FT - 3);
    walls.forEach((id, i) => marks.set(id, `WALL-${i + 1}`));

    const name = (id: string) => marks.get(id) ?? id;
    const hard = () => checks.clashes(ctx, { ids: [...frame, high, low], involving: true, types: ["hard"], scope: "all", maxFindings: 100 })
      .filter((f) => f.rule === "clash-hard")
      .map((f) => ({ between: f.elementIds.map(name).sort(), message: f.message }));

    // As the frame came in: every part a service.
    const asGeneric = hard();

    // Say what it is. The columns by their part type, the plates and rods by part.
    const classed = [
      ...equipment.setClass(ctx, { type: "example.frame-column", classId: STRUCTURE_CLASS }),
      ...equipment.setClass(ctx, { parts: [...plates, ...rods], classId: STRUCTURE_CLASS }),
    ];
    const asStructure = hard();

    ctx.report("Frame as generic parts", { hardClashes: asGeneric.length, againstWalls: asGeneric.filter((c) => c.between.some((m) => m.startsWith("WALL-"))).length });
    ctx.report("Frame classed as structure", {
      classId: STRUCTURE_CLASS,
      classed: classed.map(name).sort(),
      hardClashes: asStructure,
      clear: [...frame, high, low].map(name).filter((m) => !asStructure.some((c) => c.between.includes(m))).sort(),
    });
    ctx.label(`Frame of ${frame.length} parts classed as structure: ${asGeneric.length} hard clashes before, ${asStructure.length} after`);
  },
});
