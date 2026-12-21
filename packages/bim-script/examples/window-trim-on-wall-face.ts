/**
 * Facade trim at a window, drawn as two wall-face parts: a stone surround
 * that stands out from the wall's outside face round the window, and an
 * install kit (sill pan, sealant joint, frame anchors) seated back from the
 * face inside the window's rough opening. Each is placed with
 * `equipment.place({ onWall: { wall, along, toward } })` on the outside
 * face of the facade, `toward` a point outdoors.
 *
 * The coordination check reads them as the building has them: a part
 * mounted on a face of a wall that is there is held up by that wall, so
 * neither is outside the building or floating, whichever face it is on,
 * and touching the face it is mounted on is no clash. For a declared opening
 * accessory mounted on the wall, a window or door cuts its rough opening through the wall as a
 * plain `building.wallOpening` does, so the kit, inside the opening, meets
 * no wall. A kit 100 mm wider than the opening still runs into the jambs: a
 * `clash-hard` that says the window is too small for it. A duct or a loose
 * part across a window or doorway still clashes: it hits the glass or the
 * leaf. A bench standing in mid-air outside, on nothing, is still
 * `outside-building`.
 *
 * Run locally with `npm run example -- window-trim-on-wall-face`.
 */
import { building, checks, defineScript, equipment, parts, units } from "@permitzip/bim-script";

const { mm } = units;
// Plan in mm, clear of anything else in the model. The facade runs west to east along y = 0; outdoors is south.
const at = (x: number, y: number) => ({ x: mm(800_000 + x), y: mm(y) });
const rect = (x0: number, y0: number, x1: number, y1: number) => [at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)];

/** The window: 900 mm wide, 1200 mm tall, its sill 900 mm up, 2000 mm along the 200 mm facade. */
const WINDOW = { along: 2000, width: 900, height: 1200, sill: 900 };
const WALL = 200;

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["wall", "opening", "slab", "part", "part_type"] },
  parameters: {},
  run(ctx) {
    ctx.note({ publicNote: "Compare synthetic window trim and install kits against the placement and clash checks. Check support and fit separately." });
    const level = building.level(ctx, { name: "Level 1", elevation: mm(0) });
    // A 4 m x 3 m room: its floor runs to the walls' outside faces.
    const h = WALL / 2;
    building.floor(ctx, { level, points: rect(-h, -h, 4000 + h, 3000 + h), thickness: mm(150), mark: "SLAB-1" });
    const wall = (x0: number, y0: number, x1: number, y1: number) => building.wall(ctx, { level, from: at(x0, y0), to: at(x1, y1), thickness: mm(WALL), height: mm(3000) });
    const facade = wall(0, 0, 4000, 0);
    wall(4000, 0, 4000, 3000);
    wall(4000, 3000, 0, 3000);
    wall(0, 3000, 0, 0);
    const window = building.window(ctx, { wall: facade, along: mm(WINDOW.along), width: mm(WINDOW.width), height: mm(WINDOW.height), sill: mm(WINDOW.sill), mark: "W-1" });

    // Part y = 0 is the wall face, + away from the wall: the surround stands proud (y >= 0), the kit sits back in the opening (y <= 0).
    // A box `size` [along, out, up] mm, centred at [along, out] on the face, its base `z` up from the part's base.
    type Part = ReturnType<typeof parts.part>;
    const box = (p: Part, [x, y, z]: readonly [number, number, number], [l, w, h]: readonly [number, number, number]) =>
      p.box({ length: mm(l), width: mm(w), height: mm(h) }, { x: mm(x), y: mm(y), base: mm(z) });
    const surround = parts.part("Stone window surround", { type: "100 mm band, 50 mm proud", category: "generic", hosting: "wall_face" });
    const band = 100;
    const proud = 50;
    const outer = WINDOW.width + 2 * band;
    const tall = WINDOW.height + 2 * band;
    box(surround, [0, proud / 2, 0], [outer, proud, band]);
    box(surround, [0, proud / 2, tall - band], [outer, proud, band]);
    box(surround, [-(WINDOW.width + band) / 2, proud / 2, band], [band, proud, WINDOW.height]);
    box(surround, [(WINDOW.width + band) / 2, proud / 2, band], [band, proud, WINDOW.height]);
    const kit = (width: number) => {
      const k = parts.part("Window install kit", { type: `Sill pan, sealant and anchors, ${width} mm`, category: "generic", hosting: "wall_face" });
      k.param("opening_accessory", { label: "Opening accessory", value: true });
      // Sill pan along the rough sill and a sealant joint, both 30 mm back from the face (clear of the surround); an anchor in each jamb.
      box(k, [0, -105, 0], [width, 150, 10]);
      box(k, [0, -40, WINDOW.height / 2], [width, 20, 20]);
      box(k, [-(width / 2 - 20), -100, WINDOW.height / 2], [40, 60, 80]);
      box(k, [width / 2 - 20, -100, WINDOW.height / 2], [40, 60, 80]);
      return k;
    };
    const bench = parts.part("Bench", { type: "Free-standing, 1200 mm", category: "generic" });
    box(bench, [0, 0, 0], [1200, 400, 450]);
    ctx.edit({
      type: "save_part_types",
      label: "Window trim and install kits",
      types: [
        { typeId: "example.window-surround", definition: surround.build() },
        { typeId: "example.window-kit", definition: kit(WINDOW.width - 10).build() },
        { typeId: "example.window-kit-wide", definition: kit(WINDOW.width + 100).build() },
        { typeId: "example.bench", definition: bench.build() },
      ],
    });

    // On the facade's outside face, `toward` a point outdoors. Heights are each part's base above the level.
    const outdoors = at(WINDOW.along, -5000);
    const onFacade = (along: number) => ({ wall: facade, along: mm(along), toward: outdoors });
    const sr = equipment.place(ctx, { level, type: "example.window-surround", onWall: onFacade(WINDOW.along), height: mm(WINDOW.sill - band), mark: "SR-1" });
    const ik = equipment.place(ctx, { level, type: "example.window-kit", onWall: onFacade(WINDOW.along), height: mm(WINDOW.sill), mark: "IK-1" });
    // The same kit 100 mm too wide for the opening, at a second window.
    const window2 = building.window(ctx, { wall: facade, along: mm(3200), width: mm(WINDOW.width), height: mm(WINDOW.height), sill: mm(WINDOW.sill), mark: "W-2" });
    const wide = equipment.place(ctx, { level, type: "example.window-kit-wide", onWall: onFacade(3200), height: mm(WINDOW.sill), mark: "IK-2" });
    // A bench 3 m out from the facade, 1 m off the ground, on nothing.
    const out = equipment.place(ctx, { level, type: "example.bench", at: at(1000, -3000), height: mm(1000), mark: "BN-1" });

    const findings = checks.clashes(ctx, { ids: [sr.id, ik.id, wide.id, out.id], involving: true, types: ["placement", "hard", "soft"] });
    ctx.report("Parts", { surround: sr.id, kit: ik.id, tooWide: wide.id, bench: out.id, windows: [window, window2] });
    // Expect two: IK-2's hard clash with the wall (W-2 too small for it) and BN-1 outside the building.
    ctx.report("Findings", findings.map((f) => ({ rule: f.rule, severity: f.severity, elements: f.elementIds, message: f.message })));
    ctx.label(`Window trim on a facade's outside face: ${findings.length} finding(s)`);
  },
});
