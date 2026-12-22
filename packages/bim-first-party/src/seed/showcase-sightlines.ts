// SPDX-License-Identifier: Apache-2.0
import {
  SIGHTLINE_EYE_HEIGHT_MM,
  sightlineSectionCommands,
  sightlineTableCommand,
  sightlineViewCommands,
  sightlineVisibility,
  unitSystemOf,
  type Command,
  type ModelState,
  type SightlineReport,
  type SightlineTableRow,
} from "@permitzip/bim-kernel";

/**
 * A-1090: a line-of-sight study of the Showcase's rooftop equipment, the way
 * county staff review asks for one. Two eye-level viewpoints on the street
 * south of the main building, 5'-6" above grade: from the near sidewalk the
 * 3'-0" parapet hides rooftop unit RTU-1 and the gravity hood on the sloped
 * roof; from across the street the top of each shows over it. Each viewpoint
 * gets an eye-level view and a section along the critical sightline to
 * RTU-1, and a table lists every verdict. All of it is computed from the
 * model with the kernel's sightline test, the same one `sightlines.study`
 * runs from a script.
 */
const FT = 304.8;
const SHEET = "sheet-a1090-sightlines";
const TABLE = "view-a1090-sightline-table";
export const SIGHTLINE_SHOWCASE_SHEET = SHEET;
/** RTU-1 on the east roof deck, and the gravity hood on the sloped roof. */
const TARGETS = [
  { id: "rtu-1", label: "RTU-1" },
  { id: "gv-1", label: "GV-1" },
] as const;
/** On the street south of the main building, in line with RTU-1: 30 ft and 150 ft from the south wall. */
const VIEWPOINTS = [
  { key: "vp1", name: "VP-1 Sidewalk", at: { x: 14_210, y: -30 * FT }, sectionScale: 96 },
  { key: "vp2", name: "VP-2 Across street", at: { x: 14_210, y: -150 * FT }, sectionScale: 384 },
] as const;

export function showcaseSightlines(model: ModelState): Command[] {
  const units = unitSystemOf(model);
  const targets = TARGETS.filter((t) => model.elements[t.id]);
  if (!targets.some((t) => t.id === "rtu-1")) return [];
  const reports: Array<{ name: string; key: string; sectionScale: number; report: SightlineReport }> = VIEWPOINTS.map((vp) => ({
    name: vp.name,
    key: vp.key,
    sectionScale: vp.sectionScale,
    report: sightlineVisibility(model, { eye: { ...vp.at, z: SIGHTLINE_EYE_HEIGHT_MM }, groundMm: 0, targets: targets.map((t) => t.id) }),
  }));
  const label = (id: string) => targets.find((t) => t.id === id)?.label ?? id;
  const cmds: Command[] = [];
  const rows: SightlineTableRow[] = [];
  for (const { name, key, sectionScale, report } of reports) {
    const unit = report.targets.find((t) => t.id === "rtu-1");
    if (!unit) continue;
    cmds.push(...sightlineViewCommands(report, unit, { viewId: `view-a1090-${key}-eye`, name: `${name} eye level` }));
    cmds.push(...sightlineSectionCommands(report, unit, { viewId: `view-a1090-${key}-section`, name: `${name} sightline to RTU-1`, scale: sectionScale, label: name.split(" ")[0], targetLabel: "RTU-1", units, discipline: "architecture" }));
    for (const t of report.targets) rows.push({ viewpoint: name, target: label(t.id), result: t, groundMm: report.groundMm });
  }
  cmds.push(sightlineTableCommand(TABLE, "Line-of-sight study", rows, units, "architecture"));
  cmds.push(
    { type: "create_sheet", sheetId: SHEET, number: "A-1090", name: "LINE-OF-SIGHT STUDY", discipline: "architecture", group: "Architectural", sortOrder: 1090, titleBlock: "ansi_b_mutinybim" },
    {
      type: "create_text_note", itemId: "note-a1090-sightlines", ownerId: SHEET, at: { x: 19, y: 21 }, width: 320, textSize: 2.5,
      paragraphs: [
        { runs: [{ text: "ROOFTOP EQUIPMENT SCREENING: STREET SOUTH OF THE BUILDING. SEE SECTIONS FOR EYE HEIGHT ABOVE GRADE.", bold: true }] },
        { runs: [{ text: "Read the section and table for each sightline. Printed 3D views show orthographic context. Open the saved views for eye-level perspective. The study samples target boxes in the completed phase. Recheck after edits." }] },
      ],
    },
    { type: "place_viewport", viewportId: "vp-a1090-vp1-section", sheetId: SHEET, viewId: "view-a1090-vp1-section", center: { x: 122, y: 84 } },
    { type: "place_viewport", viewportId: "vp-a1090-vp2-section", sheetId: SHEET, viewId: "view-a1090-vp2-section", center: { x: 122, y: 165 } },
    { type: "place_viewport", viewportId: "vp-a1090-vp1-eye", sheetId: SHEET, viewId: "view-a1090-vp1-eye", center: { x: 286, y: 88 }, scale: 192 },
    { type: "place_viewport", viewportId: "vp-a1090-vp2-eye", sheetId: SHEET, viewId: "view-a1090-vp2-eye", center: { x: 286, y: 180 }, scale: 192 },
    { type: "place_viewport", viewportId: "vp-a1090-table", sheetId: SHEET, viewId: TABLE, center: { x: 115, y: 228 }, title: "none" },
  );
  return cmds;
}
