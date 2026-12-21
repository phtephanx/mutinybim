// SPDX-License-Identifier: Apache-2.0
/**
 * A Mediterranean facade: stucco walls, a moulded cornice round the eaves, a
 * sill course, and a clay barrel tile gable roof with a half-round ridge cap.
 *
 * The trim is one primitive, `building.sweep`: a closed section carried along
 * a plan path, mitred at every corner. `building.trimProfile` makes the usual
 * sections (cornice, band, sill, half round). `side: "outside"` turns a
 * closed loop's section out of the footprint, and `building.sweepAlongWall`
 * runs one along a wall's face. The roof's `material` is the clay barrel
 * tile, drawn in 3D as half-round courses.
 *
 * This script draws a 24 x 16 ft pavilion, 8 in. walls standing to the roof,
 * and reports the length of each sweep: 82.67 ft of cornice, 24.67 ft of sill
 * course and 27 ft of ridge cap.
 *
 * Run it: paste it to an assistant connected to the MutinyBIM tool server
 * ("run this script"), or `npm run example -- mediterranean-facade`.
 */
import { building, defineScript, units } from "@permitzip/bim-script";

const ft = units.ft;
const inch = units.in;
// Far outside the Showcase campus and the other examples.
const X0 = 1300;
const Y0 = 900;
const at = (x: number, y: number) => ({ x: ft(X0 + x), y: ft(Y0 + y) });
const rect = (x0: number, y0: number, x1: number, y1: number) => [at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)];

const WALL_IN = 8; // wall thickness, in.
const FACE = WALL_IN / 2 / 12; // centreline to exterior face, ft
const EAVE = 1.5; // roof edge past the wall centreline, ft
const RISE = 4 / 12; // 4 in 12
const ROOF_IN = 6;
const CORNICE_IN = 10; // cornice projection
// The roof's soffit meets the cornice's outer top edge at 10 ft and clears it inward.
const roofBaseIn = 120 - (EAVE - FACE - CORNICE_IN / 12) * 12 * RISE;
const ridgeTopIn = roofBaseIn + ((16 + 2 * EAVE) / 2) * 12 * RISE + ROOF_IN;

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["wall", "opening", "architecture.roof", "architecture.sweep"] },
  run(ctx) {
    const named = (name: string) => ctx.model.levels().find((l) => l.kind === "level" && l.name === name)?.id;
    const level = named("Level 1") ?? building.level(ctx, { name: "Level 1", elevation: ft(0) });

    // A 4 in 12 gable of clay barrel tile, its ridge running east-west.
    const roof = building.roof(ctx, {
      level, form: "gable", slopeRise: RISE, slopeDirectionDeg: 90, baseOffset: inch(roofBaseIn), thickness: inch(ROOF_IN),
      points: rect(-EAVE, -EAVE, 24 + EAVE, 16 + EAVE), material: "architecture.clay_barrel_tile",
    });
    // Stucco walls, counter-clockwise, their tops running up to the roof (the gable ends fill in).
    const walls = building.walls(ctx, { level, points: rect(0, 0, 24, 16), closed: true, thickness: inch(WALL_IN), top: "roof", material: "architecture.stucco_white" });
    const south = walls.element(1);
    building.window(ctx, { wall: south, along: ft(6), width: ft(3), height: ft(5), sill: ft(3) });
    building.window(ctx, { wall: south, along: ft(18), width: ft(3), height: ft(5), sill: ft(3) });
    building.door(ctx, { wall: walls.element(3), along: ft(12), width: ft(3), height: ft(7) });

    // A cornice all the way round the outside faces, its top at 10 ft: one sweep, mitred at the four corners.
    const cornice = building.sweep(ctx, {
      level, points: rect(-FACE, -FACE, 24 + FACE, 16 + FACE), closed: true, side: "outside", base: ft(10),
      section: building.trimProfile("cornice", { projection: inch(CORNICE_IN), height: inch(12) }), material: "architecture.plaster_warm", mark: "CR-1",
    });
    // A sill course under the south windows on the wall's outside face (right of its start → end), out to its
    // corners, its top at the 3 ft sills.
    const sill = building.sweepAlongWall(ctx, south, { side: "right", height: inch(33), extend: inch(WALL_IN / 2), section: building.trimProfile("sill"), material: "architecture.plaster_warm", mark: "SC-1" });
    // A half-round clay ridge cap sitting on the ridge.
    const ridge = building.sweep(ctx, {
      level, points: [at(-EAVE, 8), at(24 + EAVE, 8)], base: inch(ridgeTopIn),
      section: building.trimProfile("half_round", { projection: inch(5) }), material: "architecture.clay_barrel_tile", mark: "RC-1",
    });

    const lengthFt = (id: string) => {
      const s = ctx.model.get(id) as unknown as { start: { x: number; y: number }; end: { x: number; y: number }; points?: { x: number; y: number }[] };
      const pts = s.points ?? [s.start, s.end];
      const mm = pts.slice(1).reduce((sum, p, i) => sum + Math.hypot(p.x - pts[i]!.x, p.y - pts[i]!.y), 0);
      return Math.round((mm / 304.8) * 100) / 100;
    };
    ctx.report("Mediterranean facade", { roof, corniceFt: lengthFt(cornice), sillCourseFt: lengthFt(sill), ridgeCapFt: lengthFt(ridge) });
    ctx.note({ publicNote: "A stucco pavilion with a cornice, a sill course and a clay barrel tile roof with a ridge cap." });
    ctx.label("Mediterranean facade: cornice, sill course and barrel tile roof");
  },
});
