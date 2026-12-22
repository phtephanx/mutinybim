// SPDX-License-Identifier: Apache-2.0
/**
 * Steel members drawn with their own cross-section.
 *
 * A beam or column can carry its own section: one closed outline with no
 * holes (`outline`), the shape an IFC file gives a rolled angle, a channel or
 * an I. It is drawn in 3D, cut in plans and sections, measured and exported as
 * that outline, and stays where it is drawn relative to the member's line or
 * point, so a section hung off-centre stays off-centre. Its outer box is the
 * member's width and depth for anything that only knows a box. This script
 * draws:
 *
 * - OS-L1: an L4x3x3/8 angle 12 ft long, hung from its heel on the line (its
 *   4 in. leg down, its 3 in. leg to the left), as a ledger is drawn.
 * - OS-B1: a W12X26 drawn from its real section (12.2 x 6.49 in., web 0.23,
 *   flanges 0.38) that also names its catalogue section, 20 ft long.
 * - OS-C1: an H column 10 x 10 in. (web 0.5, flanges 0.75) turned 30°, 10 ft.
 *
 * It schedules them (length, steel volume, weight, and what the takeoff
 * measured each from) and reports each section's area: the angle's 2.48 in2,
 * the W12X26's 7.56 in2 drawn from its corners without fillets (the catalogue
 * says 7.65 with them), the H's 19.25 in2. Only the W12X26 has a weight: it
 * names a catalogue section; the angle and the H don't, so theirs is blank. Moving or lengthening a member keeps its outline. Giving
 * it a type, or choosing a catalogue section for it, gives it that section
 * instead (undo brings the outline back).
 *
 * Run it: paste it to an assistant connected to the MutinyBIM tool server
 * ("run this script"), or `npm run example -- steel-section-outline`.
 */
import { building, defineScript, documents, units } from "@permitzip/bim-script";

const ft = units.ft;
const inch = units.in;
// Far outside the Showcase campus and the other structural examples.
const X0 = 900;
const Y0 = 760;
const at = (x: number, y: number) => ({ x: ft(X0 + x), y: ft(Y0 + y) });
/** A point of a section, in inches. */
const p = (x: number, y: number) => ({ x: inch(x), y: inch(y) });
const SCHEDULE = "Own Section Steel Takeoff";

/** An L4x3x3/8 angle across its line: x to its left, y up, its heel on the line at the top. */
const ANGLE = [p(0, 0), p(3, 0), p(3, -0.375), p(0.375, -0.375), p(0.375, -4), p(0, -4)];

/** An I section `b` wide and `d` deep, web `tw`, flanges `tf`, centred across its line, its top at 0. */
function iSection(b: number, d: number, tw: number, tf: number) {
  return [
    p(-b / 2, 0), p(-b / 2, -tf), p(-tw / 2, -tf), p(-tw / 2, -d + tf), p(-b / 2, -d + tf), p(-b / 2, -d),
    p(b / 2, -d), p(b / 2, -d + tf), p(tw / 2, -d + tf), p(tw / 2, -tf), p(b / 2, -tf), p(b / 2, 0),
  ];
}

/** An H in plan around a column's point, `b` across x and `d` across y. */
function hPlan(b: number, d: number, tw: number, tf: number) {
  return [
    p(-b / 2, -d / 2), p(b / 2, -d / 2), p(b / 2, -d / 2 + tf), p(tw / 2, -d / 2 + tf), p(tw / 2, d / 2 - tf), p(b / 2, d / 2 - tf),
    p(b / 2, d / 2), p(-b / 2, d / 2), p(-b / 2, d / 2 - tf), p(-tw / 2, d / 2 - tf), p(-tw / 2, -d / 2 + tf), p(-b / 2, -d / 2 + tf),
  ];
}

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["beam", "column", "view", "element_type", "opening", "room", "organization"] },
  run(ctx) {
    const named = (name: string) => ctx.model.levels().find((l) => l.kind === "level" && l.name === name)?.id;
    const l1 = named("Level 1") ?? building.level(ctx, { name: "Level 1", elevation: ft(0) });

    const angle = building.beam(ctx, { level: l1, from: at(0, 0), to: at(12, 0), baseOffset: ft(10), outline: ANGLE, label: "L4X3X3/8", classId: "struct.beam_steel", mark: "OS-L1" });
    const flange = building.beam(ctx, { level: l1, from: at(0, 6), to: at(20, 6), baseOffset: ft(10), outline: iSection(6.49, 12.2, 0.23, 0.38), section: "W12X26", mark: "OS-B1" });
    const column = building.column(ctx, { level: l1, at: at(24, 0), height: ft(10), rotationDeg: 30, outline: hPlan(10, 10, 0.5, 0.75), classId: "struct.column_steel", mark: "OS-C1" });

    // Marks are editable and may already exist on another sheet.
    const groupId = ctx.id("section-outlines");
    ctx.edit({ type: "create_group", groupId, name: SCHEDULE });
    ctx.edit({ type: "assign_elements_to_group", groupId, ids: [angle, flange, column] });
    documents.schedule(ctx, {
      name: SCHEDULE,
      classes: ["struct.beam", "struct.column"],
      columns: [
        "mark",
        { id: "qto.length", kind: "field", path: "qto.length", heading: "LENGTH", unit: "ft" },
        { id: "qto.volume", kind: "field", path: "qto.volume", heading: "STEEL", unit: "ft3", total: true },
        { id: "qto.mass", kind: "field", path: "qto.mass", heading: "WEIGHT", unit: "lb" },
        { id: "qto.measured_from", kind: "field", path: "qto.measured_from", heading: "MEASURED FROM" },
      ],
      filters: [{ path: "group_id", op: "equals", value: groupId }],
      sort: ["mark"],
      totals: true,
    });
    const read = documents.scheduleRows(ctx, SCHEDULE);
    const in3 = (m3: unknown, m: unknown) => (typeof m3 === "number" && typeof m === "number" && m > 0 ? Math.round((m3 / m / 0.00064516) * 100) / 100 : null);
    const rows = read.rows.map((r) => ({
      mark: r.cells["mark"],
      // Volume over length: the section's area, in square inches.
      sectionAreaIn2: in3(r.cells["qto.volume"], r.cells["qto.length"]),
      weightLb: typeof r.cells["qto.mass"] === "number" ? Math.round(r.cells["qto.mass"] / 0.45359237) : null,
      measuredFrom: r.cells["qto.measured_from"],
    }));
    ctx.report("Steel members with their own section", { rows });
    ctx.note({ publicNote: "Draw steel beams and a column with their own cross-section outline and read their section areas." });
    ctx.label("Own-section steel: an angle on its heel, a W12X26 from its real section, a turned H column");
  },
});
