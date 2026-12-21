// SPDX-License-Identifier: Apache-2.0
/**
 * An eave bracket row bolted to the outside face of a facade, placed free
 * (no host). Re-hosting it on the face with `equipment.hostOnWall` would
 * turn its local +Y into the room and flip the brackets inward, so facade
 * parts like it (eave brackets and corbels under a cornice, an eyebrow
 * pergola's ledger, a sunshade, a canopy) are often placed with `at` and
 * `rotationDeg` instead.
 *
 * The coordination check reads such a part as the building has it: a part
 * whose body touches or overlaps a wall's outside face, within the check's
 * tolerance (`tolerance_in`, 1/2 in. by default), along the wall's length
 * and within its height, is held up by that wall. It is not
 * `outside-building`, nor `floating-equipment`, though its centre is past
 * the slab's edge, and touching the face is no `clash-soft`. The wall is
 * measured on its own turned body (centreline, thickness and direction), so
 * a building a fraction of a degree off the grid reads the same.
 *
 * Still found: the same row 300 mm off the face (near the wall, not on it)
 * and a bench standing in mid-air out in the parking lot: each is
 * `outside-building`.
 *
 * Run locally with `npm run example -- facade-bracket-placement`.
 */
import { building, checks, defineScript, equipment, parts, units } from "@permitzip/bim-script";

const { mm } = units;
/** The building is turned this far off the grid, as surveyed buildings often are. */
const TURN_DEG = 0.4;
const rad = (TURN_DEG * Math.PI) / 180;
// Building frame in mm: x along the south facade, y north into the building. Clear of anything else in the model.
const at = (x: number, y: number) => ({ x: mm(820_000 + x * Math.cos(rad) - y * Math.sin(rad)), y: mm(x * Math.sin(rad) + y * Math.cos(rad)) });

const LENGTH = 12_000;
const DEPTH = 6000;
const WALL = 200;
const HEIGHT = 3000;
/** Five brackets 150 mm wide, 300 mm out from the face and 250 mm tall, 900 mm apart; their base 2.6 m up. */
const BRACKET = { width: 150, out: 300, height: 250, base: 2600, along: [-1800, -900, 0, 900, 1800] };

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["wall", "slab", "part", "part_type"] },
  parameters: {},
  run(ctx) {
    ctx.note({ publicNote: "Compare a synthetic eave bracket row against the placement and clash checks. Check its fixings to the wall separately." });
    const level = building.level(ctx, { name: "Level 1", elevation: mm(0) });
    // The floor runs to the walls' outside faces.
    const h = WALL / 2;
    building.floor(ctx, { level, points: [at(-h, -h), at(LENGTH + h, -h), at(LENGTH + h, DEPTH + h), at(-h, DEPTH + h)], thickness: mm(150), mark: "SLAB-1" });
    const wall = (x0: number, y0: number, x1: number, y1: number) => building.wall(ctx, { level, from: at(x0, y0), to: at(x1, y1), thickness: mm(WALL), height: mm(HEIGHT) });
    const facade = wall(0, 0, LENGTH, 0);
    wall(LENGTH, 0, LENGTH, DEPTH);
    wall(LENGTH, DEPTH, 0, DEPTH);
    wall(0, DEPTH, 0, 0);

    // Part y = 0 is the face it bears on, +y out from it (outdoors once turned 180 degrees).
    const row = parts.part("Eave bracket row", { type: "Five brackets, 300 mm projection", category: "generic", hosting: "free" });
    for (const x of BRACKET.along) row.box({ length: mm(BRACKET.width), width: mm(BRACKET.out), height: mm(BRACKET.height) }, { x: mm(x), y: mm(BRACKET.out / 2), base: mm(0) });
    const bench = parts.part("Bench", { type: "Free-standing, 1200 mm", category: "generic" });
    bench.box({ length: mm(1200), width: mm(400), height: mm(450) });
    ctx.edit({
      type: "save_part_types",
      label: "Eave bracket row and a bench",
      types: [
        { typeId: "example.eave-bracket-row", definition: row.build() },
        { typeId: "example.bench", definition: bench.build() },
      ],
    });

    // Free (no onWall): on the facade's outside face line, turned with the building so its +y points outdoors.
    const offFace = (along: number, out: number, mark: string) =>
      equipment.place(ctx, { level, type: "example.eave-bracket-row", at: at(along, -h - out), rotationDeg: TURN_DEG + 180, height: mm(BRACKET.base), mark });
    const onFace = offFace(3500, 0, "EB-1");
    // The same row farther along, 300 mm off the face: near the wall, not on it.
    const offWall = offFace(8500, 300, "EB-2");
    // A bench out in the parking lot, 1 m off the ground, on nothing.
    const out = equipment.place(ctx, { level, type: "example.bench", at: at(3000, -6000), height: mm(1000), mark: "BN-1" });

    const findings = checks.clashes(ctx, { ids: [onFace.id, offWall.id, out.id], involving: true, types: ["placement", "hard", "soft"] });
    ctx.report("Parts", { onFace: onFace.id, offWall: offWall.id, bench: out.id, facade });
    // Expect two: EB-2 and BN-1 outside the building. EB-1 bears on the facade: none.
    ctx.report("Findings", findings.map((f) => ({ rule: f.rule, severity: f.severity, elements: f.elementIds, message: f.message })));
    ctx.label(`Eave bracket row on a facade's outside face: ${findings.length} finding(s)`);
  },
});
