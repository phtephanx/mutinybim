// SPDX-License-Identifier: Apache-2.0
/**
 * A rotunda's cornice: one profile swept round a ring of many corners.
 *
 * A round building drawn as a 48-sided ring of 8 in. walls, 20 ft to their
 * centreline. Its trim is `building.sweep` with `closed: true` and
 * `side: "outside"`: a moulded cornice round the outside faces under the
 * eaves, and a band course at the sill line. Each is one sweep through all
 * 48 corners, mitred at every one, with no joints and no ends. A path takes
 * up to 512 points, so never split a ring into pieces.
 *
 * This script reports the length of each sweep: 127.67 ft of cornice and
 * 127.67 ft of band course, round the 48 outside faces.
 *
 * Run it: paste it to an assistant connected to the MutinyBIM tool server
 * ("run this script"), or `npm run example -- rotunda-cornice`.
 */
import { building, defineScript, units } from "@permitzip/bim-script";

const ft = units.ft;
const inch = units.in;
// Far outside the Showcase campus and the other examples.
const X0 = 1500;
const Y0 = 1500;
const SIDES = 48;
const RADIUS = 20; // wall centreline, ft
const WALL_IN = 8;
const FACE = WALL_IN / 2 / 12; // centreline to the outside face, ft

/** The ring's corners, counter-clockwise, `out` ft outside the wall centreline (measured square to each face). */
const ring = (out: number) => {
  const r = RADIUS + out / Math.cos(Math.PI / SIDES);
  return Array.from({ length: SIDES }, (_, i) => {
    const t = (2 * Math.PI * i) / SIDES;
    return { x: ft(X0 + r * Math.cos(t)), y: ft(Y0 + r * Math.sin(t)) };
  });
};

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["wall", "architecture.sweep"] },
  run(ctx) {
    const named = (name: string) => ctx.model.levels().find((l) => l.kind === "level" && l.name === name)?.id;
    const level = named("Level 1") ?? building.level(ctx, { name: "Level 1", elevation: ft(0) });

    building.walls(ctx, { level, points: ring(0), closed: true, thickness: inch(WALL_IN), height: ft(12), material: "architecture.stucco_white" });
    // A cornice all the way round the outside faces, its top at 12 ft: one sweep through all 48 corners.
    const cornice = building.sweep(ctx, {
      level, points: ring(FACE), closed: true, side: "outside", base: ft(12),
      section: building.trimProfile("cornice", { projection: inch(10), height: inch(12) }), material: "architecture.plaster_warm", mark: "CR-1",
    });
    // A band course at the 3 ft sill line, the same way.
    const band = building.sweep(ctx, {
      level, points: ring(FACE), closed: true, side: "outside", base: ft(3),
      section: building.trimProfile("band", { projection: inch(3), height: inch(8) }), material: "architecture.plaster_warm", mark: "BC-1",
    });

    const lengthFt = (id: string) => {
      const s = ctx.model.get(id) as unknown as { points: { x: number; y: number }[] };
      const mm = s.points.slice(1).reduce((sum, p, i) => sum + Math.hypot(p.x - s.points[i]!.x, p.y - s.points[i]!.y), 0);
      return Math.round((mm / 304.8) * 100) / 100;
    };
    ctx.report("Rotunda cornice", { corners: SIDES, corniceFt: lengthFt(cornice), bandCourseFt: lengthFt(band) });
    ctx.note({ publicNote: "A 48-sided rotunda with a cornice and a band course, each one sweep round all its corners." });
    ctx.label("Rotunda: cornice and band course round 48 corners");
  },
});
