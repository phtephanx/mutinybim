// SPDX-License-Identifier: Apache-2.0
import { builtinPartType, resolveConnectors, runFacePlacement, type Command, type ModelState, type RunSize } from "@permitzip/bim-kernel";

const sizes: RunSize[] = [
  { shape: "round", diameter: 400 },
  { shape: "rect", width: 500, height: 300 },
  { shape: "oval", width: 600, height: 300 },
];
const x = 550000;
const y = 220000;
const system = { id: "sys-m216-sa", name: "Register detail (M-216)", kind: "supply_air" as const };
export const REGISTER_DETAIL_GROUP = "group-m216";
const sheetId = "sheet-m216";
const viewId = "view-m216";
export const REGISTER_DETAIL_IDS = [system.id, ...sizes.map((_, i) => "m216-register-" + i)];

export function showcaseRegisterRuns(): readonly Command[] {
  return sizes.map((size, i) => ({
    type: "route_run", idPrefix: "m216-duct-" + i, levelId: "L1", domain: "duct", size, system,
    elevationMm: 3000, insulation: null, points: [{ x, y: y + i * 2000 }, { x: x + 5000, y: y + i * 2000 }],
  }));
}

/** Exercise direct face connections without affecting the sample building's air balance. */
export function showcaseRegisterSheet(m: ModelState): readonly Command[] {
  const type = builtinPartType("builtin:sidewall-register-10x6@1")!;
  const connector = resolveConnectors(type.definition)[0]!;
  const groupId = REGISTER_DETAIL_GROUP;
  const commands: Command[] = [];
  const ids: string[] = [];
  sizes.forEach((_, i) => {
    const segment = m.elements["m216-duct-" + i + "-s1"];
    if (segment?.kind !== "run_segment") throw new Error("M-216: missing duct");
    const partId = "m216-register-" + i;
    const fittingId = partId + "-tap";
    const pose = runFacePlacement(segment, 2500, "left", connector);
    if ("refused" in pose) throw new Error(pose.refused);
    ids.push(segment.id, partId, fittingId);
    commands.push(
      { type: "place_part", partId, typeId: type.id, ...(!i && !m.elements[type.id] ? { partType: type.definition } : {}),
        levelId: segment.levelId, mark: "DR-" + (i + 1), values: { airflow: 80 }, ...pose },
      { type: "attach_run_face", fittingId, segmentId: segment.id, partId, connectorId: connector.id, s: 2500, face: "left" },
    );
  });
  return [
    ...commands,
    { type: "create_group", groupId, name: "M-216 Register connections", defaultVisibility: "hide" },
    { type: "assign_elements_to_group", ids, groupId },
    { type: "create_sheet", sheetId, number: "M-216", name: "DUCT-MOUNTED REGISTERS", discipline: "mechanical", group: "Mechanical", sortOrder: 418 },
    { type: "create_view", viewId, name: "Register connections", viewType: "floor_plan",
      crop: { min: { x: x - 750, y: y - 750 }, max: { x: x + 5750, y: y + 5000 } },
      props: { level: "Level 1", discipline: "mechanical", scale: 24, showLineCodes: false, groupDisplay: { [groupId]: "show" } } },
    { type: "place_viewport", viewportId: "vp-m216", sheetId, viewId, center: { x: 330, y: 300 }, scale: 24 },
    { type: "create_text_note", itemId: "note-m216", ownerId: sheetId, at: { x: 45, y: 55 }, width: 560, paragraphs: [
      { runs: [{ text: "DIRECT MOUNTS ON EXPOSED DUCT", bold: true }] },
      { runs: [{ text: "From bottom to top, DR-1 on round, DR-2 on rectangular, DR-3 on flat oval. Each neck cuts its own opening in the 3D duct skin. Edit its airflow to update the connected duct. Slide the tap to reposition its register." }] },
      { runs: [{ text: "Generic boot geometry for coordination. Verify the selected opening, saddle radius and trim before fabrication. See the duct-registers script." }] },
    ] },
  ];
}
