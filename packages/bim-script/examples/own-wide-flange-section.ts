// SPDX-License-Identifier: Apache-2.0
/**
 * Use a wide flange the Structural catalogue has no row for.
 *
 * Give the section where its name would go: its designation, its published
 * depth, flange width, web and flange thickness and weight, and where the
 * numbers were read. The member is then drawn, tagged, scheduled, weighed and
 * exported like one with a catalogue section. Area, Ix and Sx are optional: a
 * calculation that needs one nobody gave leaves its result out and says so.
 *
 * The two sections here are made up. Copy real numbers from the handbook or
 * drawing the member is on, and name it in `source`.
 *
 * Run it: paste it to an assistant connected to the MutinyBIM tool server
 * ("run this script"), or `npm run example -- own-wide-flange-section`.
 */
import { building, cost, defineScript, units, type WideFlangeSpec } from "@permitzip/bim-script";

const ft = units.ft;
// Far outside the Showcase campus and the other examples.
const X0 = 860;
const Y0 = 820;
const at = (x: number, y: number) => ({ x: ft(X0 + x), y: ft(Y0 + y) });

const COLUMN: WideFlangeSpec = {
  name: "DW13X58",
  depth: units.in(13),
  flangeWidth: units.in(10),
  webThickness: units.in(0.4),
  flangeThickness: units.in(0.6),
  weight: units.of("line_load", 58, "plf"),
  area: units.of("area", 17.05, "in2"),
  ix: units.of("second_moment_of_area", 524, "in4"),
  sx: units.of("section_modulus", 80.6, "in3"),
  source: "Made-up demonstration section",
};
// No Ix, as when a drawing gives only the shape's dimensions.
const BEAM: WideFlangeSpec = {
  name: "DW15X39",
  depth: units.in(15),
  flangeWidth: units.in(7),
  webThickness: units.in(0.3),
  flangeThickness: units.in(0.5),
  weight: units.of("line_load", 39, "plf"),
  source: "Made-up demonstration section, dimensions only",
};
const inches = (mm: number | undefined) => (mm === undefined ? null : Math.round((mm / 25.4) * 100) / 100);

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["level", "beam", "column", "slab", "component", "part", "part_type", "element_type"] },
  run(ctx) {
    const named = (name: string) => ctx.model.levels().find((l) => l.kind === "level" && l.name === name)?.id;
    const l1 = named("Level 1") ?? building.level(ctx, { name: "Level 1", elevation: ft(0) });
    const l2 = named("Level 2") ?? building.level(ctx, { name: "Level 2", elevation: ft(11) });

    const steelKg = () => cost.takeoff(ctx).filter((t) => (t.classId === "struct.column_steel" || t.classId === "struct.beam_steel") && t.measure.key === "qto.mass").reduce((sum, t) => sum + t.value, 0);
    const before = steelKg();

    const top = { topLevel: l2, topOffset: units.in(-15) };
    const c1 = building.column(ctx, { level: l1, at: at(0, 0), ...top, section: COLUMN, mark: "OWN-C1" });
    const c2 = building.column(ctx, { level: l1, at: at(20, 0), ...top, section: "W8X31", mark: "OWN-C2" });
    const beam = building.beam(ctx, { level: l2, from: at(0, 0), to: at(20, 0), section: BEAM, elasticModulus: units.of("stress", 29000, "ksi"), mark: "OWN-B1" });

    // C2 turns out to match C1: re-section it in place.
    building.setSection(ctx, c2, COLUMN);

    let refused = "";
    try {
      building.setSection(ctx, c1, { ...COLUMN, weight: units.of("line_load", 58, "N/m") });
    } catch (e) {
      refused = (e as Error).message;
    }

    const column = (id: string) => {
      const c = ctx.model.get(id);
      if (c.kind !== "column") throw new Error(`${id} is not a column`);
      return { id, section: c.values?.["struct.section"], sizeIn: [inches(c.size.x), inches(c.size.y)] };
    };
    const b = ctx.model.get(beam);
    if (b.kind !== "beam") throw new Error(`${beam} is not a beam`);
    const loads = ctx.read<{ beams: { id: string; maxDeflection?: number }[]; problems: string[] }>("struct.load_path");
    ctx.report("Members with their own sections", {
      columns: [column(c1), column(c2)],
      beam: { id: beam, section: b.values?.["struct.section"], sizeIn: [inches(b.widthMm), inches(b.depthMm)] },
      weightLb: Math.round((steelKg() - before) / 0.45359237),
      deflection: loads?.beams.find((x) => x.id === beam)?.maxDeflection ?? null,
      missing: loads?.problems.filter((p) => p.includes(BEAM.name)) ?? [],
      refused,
    });
    ctx.note({ publicNote: "Draw steel members with wide-flange sections the catalogue lacks, from their own published dimensions." });
    ctx.label("Draw steel members with their own wide-flange sections");
  },
});
