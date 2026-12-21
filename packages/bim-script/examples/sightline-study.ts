// SPDX-License-Identifier: Apache-2.0
/**
 * Line-of-sight study: is rooftop equipment hidden behind the parapet from
 * where people stand?
 *
 * A county staff review asks for eye-level viewpoints around a property, each
 * with a view and a sightline section, proving that rooftop units and
 * exhaust discharges are screened. The script draws a small one-story
 * building with a 3'-0" parapet, a rooftop unit set back 12 ft from the
 * south parapet and an exhaust fan 3 ft from the north one. It tests both
 * from three viewpoints at 5'-6" eye height (`sightlines.study`), saves an
 * eye-level perspective view from each (`sightlines.viewpoints`), cuts a
 * section along the critical sightline of two of them (`sightlines.section`)
 * and puts the views, sections and a verdict table (`sightlines.table`) on
 * one sheet.
 *
 * From the near sidewalk the unit is hidden: the line over the parapet's top
 * passes above it. From across the street the top of the unit shows. From
 * the alley the fan, close behind its parapet, shows too.
 *
 * Run it: paste it to an assistant connected to the MutinyBIM tool server
 * ("run this script"), or `npm run example -- sightline-study`.
 */
import { building, defineScript, documents, parts, equipment, sightlines, units } from "@permitzip/bim-script";

const ft = units.ft;
// Clear of anything else in the model.
const at = (x: number, y: number) => ({ x: ft(2000 + x), y: ft(2000 + y) });
const rect = (x0: number, y0: number, x1: number, y1: number) => [at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)];

export default defineScript({
  kind: "layout",
  // A sightline is blocked by anything between the eye and the target, so the study reads the whole model.
  reads: { all: true },
  parameters: {},
  run(ctx) {
    ctx.label("Line-of-sight study: rooftop unit and exhaust fan behind a 3'-0\" parapet");
    ctx.note({ publicNote: "Test whether the rooftop unit and exhaust fan are hidden behind the parapet from three street viewpoints, with views, sections and a verdict table on one sheet." });

    // A 60 ft x 40 ft one-story building, its flat roof at 14 ft, a 3'-0" parapet all round.
    const ground = building.level(ctx, { name: "Level 1", elevation: ft(0) });
    const roof = building.level(ctx, { name: "Sightline study roof", elevation: ft(14), buildingStory: false });
    building.walls(ctx, { level: ground, points: rect(0, 0, 60, 40), closed: true, thickness: units.in(8), height: ft(14) });
    building.floor(ctx, { level: roof, points: rect(0, 0, 60, 40), thickness: units.in(10) });
    building.walls(ctx, { level: roof, points: rect(0, 0, 60, 40), closed: true, thickness: units.in(8), height: ft(3) });

    // The equipment: a 4 ft tall unit 12 ft back from the south parapet, and a 5 ft tall fan 3 ft from the north one.
    const unitType = parts.part("Rooftop unit", { type: "Example 8 ft", category: "mechanical_equipment" });
    unitType.box({ length: ft(8), width: ft(5), height: ft(4) });
    const fanType = parts.part("Exhaust fan", { type: "Example upblast", category: "mechanical_equipment" });
    fanType.box({ length: ft(2.5), width: ft(2.5), height: ft(5) });
    ctx.edit({ type: "save_part_types", types: [{ typeId: "example.sightline.unit", definition: unitType.build() }, { typeId: "example.sightline.fan", definition: fanType.build() }] });
    const unit = equipment.place(ctx, { level: roof, type: "example.sightline.unit", at: at(30, 14.5), height: ft(0), mark: "ST-RTU-1" });
    const fan = equipment.place(ctx, { level: roof, type: "example.sightline.fan", at: at(45, 35.75), height: ft(0), mark: "ST-EF-1" });

    // Three viewpoints at 5'-6" above grade (the default eye height).
    const study = sightlines.study(ctx, {
      targets: { ids: [unit.id, fan.id] },
      viewpoints: [
        { name: "VP-1 South sidewalk", at: at(30, -25), level: ground },
        { name: "VP-2 Across the street", at: at(30, -160), level: ground },
        { name: "VP-3 North alley", at: at(45, 70), level: ground },
      ],
    });
    const verdict = (vp: string, mark: string) => study.rows.find((r) => r.viewpoint.startsWith(vp) && r.target === mark)?.verdict;
    if (verdict("VP-1", "ST-RTU-1") !== "hidden" || verdict("VP-2", "ST-RTU-1") === "hidden" || verdict("VP-3", "ST-EF-1") === "hidden") {
      throw new Error(`Unexpected study: ${JSON.stringify(study.rows)}`);
    }

    // An eye-level view from each viewpoint, sections along two critical sightlines, and the verdict table.
    const views = sightlines.viewpoints(ctx, { study, target: "ST-RTU-1" });
    const near = sightlines.section(ctx, { result: study.viewpoints[0]!, target: "ST-RTU-1" });
    const far = sightlines.section(ctx, { result: study.viewpoints[1]!, target: "ST-RTU-1" });
    const table = sightlines.table(ctx, { study, name: "Sightline example results" });

    // Sections down the left; the eye-level views at 1/16" = 1'-0" (a printed 3D view draws square to the camera); the table below them.
    const sheet = documents.sheet(ctx, { number: "A-801", name: "Line-of-sight study" });
    documents.place(ctx, sheet, near, { x: units.mm(200), y: units.mm(140) });
    documents.place(ctx, sheet, far, { x: units.mm(200), y: units.mm(340) });
    views.forEach((view, i) => documents.place(ctx, sheet, view, { x: units.mm(450 + i * 125), y: units.mm(140) }, 192));
    documents.place(ctx, sheet, table, { x: units.mm(570), y: units.mm(340) });

    ctx.report("Line-of-sight study", { summary: study.summary, rows: study.rows });
    ctx.report("Critical sightlines to ST-RTU-1", study.viewpoints.map((r) => {
      const unit = r.targets.find((t) => t.mark === "ST-RTU-1")!;
      return { viewpoint: r.viewpoint, verdict: unit.verdict, screen: unit.critical.occluderLabel, clearance: unit.clearanceText };
    }));
  },
});
