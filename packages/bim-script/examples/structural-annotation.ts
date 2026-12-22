import { building, defineScript, documents, units } from "@permitzip/bim-script";

/**
 * Compact structural annotation on a framing plan: what each beam and column prints, read from values the engineer entered.
 *
 * `documents.structuralAnnotation` turns the compact notation on for a plan and places a reference top of steel.
 * `building.annotateBeam` enters what the beam key prints: reactions in kips at the physical start and end, a stud
 * count, a typed grade note, and which ends are moment connections (a filled triangle at that end only).
 * `building.annotateColumn` enters the base plate and a typed grade note; the footing comes from the footing under the column.
 *
 * Nothing here is calculated. A reaction, stud count or grade note that is not entered prints nothing. A camber of 0
 * stays in the model and prints nothing; a camber above zero prints `C=3/4"`. The top of steel prints as an offset
 * from the reference, `[-6"]`, and prints nothing when the beam is at the reference.
 */
export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["beam", "column", "view", "organization"] },
  parameters: {},
  run(ctx) {
    ctx.note({ publicNote: "Annotate two steel beams and a column: reactions, studs, grade note, moment ends, reference top of steel." });
    const p = (x: number, y: number) => ({ x: units.ft(x), y: units.ft(y) });
    const level = building.level(ctx, { name: "Level 2", elevation: units.ft(12) });
    const b1 = building.beam(ctx, { level, from: p(0, 0), to: p(30, 0), section: "W18X35", camber: units.in(0.75), mark: "G-1" });
    const b2 = building.beam(ctx, { level, from: p(0, 20), to: p(30, 20), section: "W16X26", camber: units.in(0), baseOffset: units.in(-6), mark: "G-2" });
    const col = building.column(ctx, { level, at: p(0, 0), section: "W8X31", mark: "C-1", width: units.in(8), depth: units.in(8), height: units.ft(12) });
    const plan = documents.planView(ctx, { level, name: "Framing plan", scale: 96 });
    documents.structuralAnnotation(ctx, plan, {
      notation: "compact",
      references: [{ id: "tos-typ", at: p(-6, 10), level, offset: units.in(0), label: "Typical TOS" }],
    });
    building.annotateBeam(ctx, b1, { reactionStart: 15, reactionEnd: 12.5, studs: 24, gradeNote: "65 KSI", startConnection: "moment", endConnection: "moment" });
    building.annotateBeam(ctx, b2, { reactionStart: 8, reactionEnd: 9, endConnection: "moment" });
    building.annotateColumn(ctx, col, { basePlate: "BP1", basePlateSize: 'PL 14"X14"X1"' });
    ctx.report("Annotated", { beams: [b1, b2], column: col, view: plan });
    ctx.label("Annotate framing plan");
  },
});
