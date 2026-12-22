/**
 * A precast bay: two inverted-tee girders on 34 x 34 in. columns, two 12 ft
 * double tees on the girders' ledges and a 3 in. topping over them, plus a
 * drop beam at the next column line. Check structure against structure
 * (`types: ["structure"]`): member clashes and each beam end's bearing.
 *
 * DT-2 sits only 1 in. on each ledge and the drop beam runs through column
 * C-5 at mid-span. The script reports both, seats DT-2 4 in., splits the drop
 * beam at the column and checks again. DT-1's 4 in. seats, the girders on
 * their columns and the topping over the tees are joints and stay quiet.
 *
 * Three rules answer: `struct.member_clash` and `struct.bearing_length`
 * (errors: a short seat, an end short of its column) and
 * `struct.beam_end_unsupported` (a warning under its own id: an end on
 * nothing may be a cantilever, and accepting it never hides a seat error).
 * The seat settings on `struct.bearing_length` govern both bearing rules.
 *
 * Run locally with `npm run example -- precast-bearing-check`.
 */
import { building, checks, defineScript, units } from "@permitzip/bim-script";

const { ft, in: inch } = units;

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["beam", "column", "wall", "slab", "element_type"] },
  parameters: {},
  notes: { publicNote: "Check a precast bay's tee seats and member clashes, then seat DT-2 4 in. and split the drop beam at C-5." },
  run(ctx) {
    // Far from anything else, so it also runs on a model that already has a building (the Showcase).
    const X = 600, Y = 0;
    const at = (x: number, y: number) => ({ x: ft(X + x), y: ft(Y + y) });
    const l1 = building.level(ctx, { name: "PC Level 1", elevation: ft(0) });
    const l2 = building.level(ctx, { name: "PC Level 2", elevation: ft(12) });
    const l3 = building.level(ctx, { name: "PC Level 3", elevation: ft(23) });

    const column = (mark: string, x: number, y: number, top = l2) =>
      building.column(ctx, { level: l1, topLevel: top, at: at(x, y), width: inch(34), depth: inch(34), columnMaterial: "concrete", mark });
    // An inverted tee drawn as its envelope: 24 in. over the ledges, 46 in. deep (a 34 in. tee on a 12 in. ledge).
    const girder = (mark: string, y: number) =>
      building.beam(ctx, { level: l2, from: at(0, y), to: at(30, y), width: inch(24), depth: inch(46), mark });
    // A 12DT34 drawn as its envelope, spanning between the girders; `seat` is how far each end sits on a ledge.
    const tee = (mark: string, x: number, seat: number) =>
      building.beam(ctx, { level: l2, from: at(x, 1 - seat / 12), to: at(x, 39 + seat / 12), width: ft(12), depth: inch(34), mark });

    const ids = [
      column("C-1", 0, 0), column("C-2", 30, 0), column("C-3", 0, 40), column("C-4", 30, 40),
      girder("IT-1", 0), girder("IT-2", 40),
    ];
    // The sloped edge beam frames flush into both girder faces. Neither plumb cut sits on a ledge.
    ids.push(building.beam(ctx, { level: l2, from: at(2, 1), to: at(2, 39), width: inch(12), depth: inch(18), endOffset: ft(-1), mark: "E-1" }));
    const dt1 = tee("DT-1", 10, 4);
    let dt2 = tee("DT-2", 22, 1);
    const topping = building.floor(ctx, { level: l2, thickness: inch(3), points: [at(4, 0), at(28, 0), at(28, 40), at(4, 40)] });
    // A drop beam on the next line, run straight through column C-5, which continues to the level above.
    ids.push(column("C-5", 60, 0, l3), column("C-6", 50, 0), column("C-7", 70, 0));
    let drop = [building.beam(ctx, { level: l2, from: at(50, 0), to: at(70, 0), width: inch(16), depth: inch(24), mark: "B-1" })];
    ids.push(dt1, topping);

    const structure = () => checks.clashReport(ctx, { ids: [...ids, dt2, ...drop], types: ["structure"], detail: "full", maxFindings: 50 });
    ctx.report("Before: structure against structure", structure());

    // Compare a trial steel tube on C-6 with the tee above. The 1 in. overlap
    // still needs a connection review. Filter by subject, independent
    // of the message wording or units. Keep the trial out of the final bay.
    const trial = building.beam(ctx, { level: l2, from: at(50, 16 / 12), to: at(50, 12),
      width: inch(5), depth: inch(8), baseOffset: inch(8), material: "steel", label: "HSS8x5", mark: "HSS-1" });
    ctx.report("Steel connection review", checks.clashes(ctx, { ids: [trial], onlyRules: ["struct.bearing_length", "struct.steel_connectivity"] })
      .filter((f) => f.subject?.startsWith("steel_connection:"))
      .map((f) => [f.subject, f.message, f.fix?.hint]));
    ctx.edit({ type: "delete_elements", ids: [trial], policy: "disconnect" });

    // Seat DT-2 4 in. on each ledge, and frame the drop beam into C-5 from each side.
    ctx.edit({ type: "delete_elements", ids: [dt2, ...drop], policy: "disconnect" });
    dt2 = tee("DT-2", 22, 4);
    drop = [
      building.beam(ctx, { level: l2, from: at(50, 0), to: at(60, 0), width: inch(16), depth: inch(24), mark: "B-1A" }),
      building.beam(ctx, { level: l2, from: at(60, 0), to: at(70, 0), width: inch(16), depth: inch(24), mark: "B-1B" }),
    ];
    ctx.report("After: structure against structure", structure());
    ctx.report("The rules and their settings", checks.rules(ctx, { ids: ["struct.member_clash", "struct.bearing_length", "struct.beam_end_unsupported"] })
      .map((r) => ({ id: r.id, severity: r.severity, parameters: r.parameters.map((p) => `${p.name} = ${String(p.value)}${p.unit ? ` ${p.unit}` : ""}`), ...(r.limits ? { limits: r.limits } : {}) })));
    ctx.label("Check precast bearing and member clashes");
  },
});
