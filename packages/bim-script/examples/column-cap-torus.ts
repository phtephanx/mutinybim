// SPDX-License-Identifier: Apache-2.0
/**
 * A pier's round mouldings: a torus at its base and an astragal under its cap.
 *
 * A 16 in. square stucco pier, 10 ft tall. Round it run two `building.sweep`
 * loops (`closed: true`, `side: "outside"`), each mitred at the pier's four
 * corners: a torus at the base, a round section 6 in. across drawn with 96
 * corners, and an astragal 8 ft up, a round bead 3 in. across drawn with 128
 * corners. A sweep's section takes up to 128 corners, so a round moulding
 * stays smooth. As text a section that round is longer than 400 characters;
 * a model server older than `elements:create_long_values` refuses it in
 * words, so draw it with fewer corners there.
 *
 * This script reports each moulding's corners, its section's size and its
 * length round the pier: 96 corners 6 x 6 in. and 128 corners 3 x 3 in., each
 * 5.33 ft round.
 *
 * Run it: paste it to an assistant connected to the MutinyBIM tool server
 * ("run this script"), or `npm run example -- column-cap-torus`.
 */
import { building, defineScript, units } from "@permitzip/bim-script";

const ft = units.ft;
const inch = units.in;
// Far outside the Showcase campus and the other examples.
const X0 = 1700;
const Y0 = 1500;
const PIER_IN = 16;

/** The pier's outside faces, counter-clockwise from its south-west corner. */
const faces = () => {
  const h = PIER_IN / 2 / 12;
  return [[-h, -h], [h, -h], [h, h], [-h, h]].map(([x, y]) => ({ x: ft(X0 + x!), y: ft(Y0 + y!) }));
};

/** A round section `diameterIn` across drawn with `corners` corners, standing on the path and out from it. */
const roundSection = (corners: number, diameterIn: number) => {
  const r = diameterIn / 2;
  return Array.from({ length: corners }, (_, i) => {
    const t = (2 * Math.PI * i) / corners;
    return { x: inch(r + r * Math.cos(t)), y: inch(r + r * Math.sin(t)) };
  });
};

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["column", "architecture.sweep"] },
  run(ctx) {
    const named = (name: string) => ctx.model.levels().find((l) => l.kind === "level" && l.name === name)?.id;
    const level = named("Level 1") ?? building.level(ctx, { name: "Level 1", elevation: ft(0) });

    building.column(ctx, { level, at: { x: ft(X0), y: ft(Y0) }, width: inch(PIER_IN), depth: inch(PIER_IN), height: ft(10), columnMaterial: "concrete", material: "architecture.stucco_white", mark: "P-1" });
    // A torus round the pier's foot: one closed sweep, its 96-corner round section 6 in. across.
    const torus = building.sweep(ctx, {
      level, points: faces(), closed: true, side: "outside", base: ft(0),
      section: roundSection(96, 6), material: "architecture.plaster_warm", mark: "TO-1",
    });
    // An astragal 8 ft up, under the cap: a 128-corner round bead 3 in. across, the most corners a section takes.
    const astragal = building.sweep(ctx, {
      level, points: faces(), closed: true, side: "outside", base: ft(8),
      section: roundSection(128, 3), material: "architecture.plaster_warm", mark: "AS-1",
    });

    const read = (id: string) => {
      const s = ctx.model.get(id) as unknown as { points: { x: number; y: number }[]; sectionOutline: { x: number; y: number }[] };
      const xs = s.sectionOutline.map((p) => p.x);
      const ys = s.sectionOutline.map((p) => p.y);
      const inches = (mm: number) => Math.round((mm / 25.4) * 100) / 100;
      const mm = s.points.slice(1).reduce((sum, p, i) => sum + Math.hypot(p.x - s.points[i]!.x, p.y - s.points[i]!.y), 0);
      return {
        corners: s.sectionOutline.length,
        sectionIn: [inches(Math.max(...xs) - Math.min(...xs)), inches(Math.max(...ys) - Math.min(...ys))],
        lengthFt: Math.round((mm / 304.8) * 100) / 100,
      };
    };
    ctx.report("Pier mouldings", { torus: read(torus), astragal: read(astragal) });
    ctx.note({ publicNote: "A square pier with a round torus at its base and a round astragal under its cap, each one sweep round the pier." });
    ctx.label("Pier: torus and astragal of 96 and 128 corners");
  },
});
