// SPDX-License-Identifier: Apache-2.0
import { measure } from "@permitzip/bim-units";
import type { Command } from "@permitzip/bim-kernel";
import { acousticPanel, TREATMENT_SCHEDULE } from "@permitzip/bim-pack-architecture";
import { SHOWCASE_LOUNGE_ARMCHAIR } from "./showcase-parts";

/** Conference 201. Synthetic sources only. The two gaps share one stock item. */
export function showcaseAcoustics(): Command[] {
  const sheetId = "sheet-a107";
  const plan = "view-acoustic-plan";
  const schedule = "view-acoustic-treatment";
  const planeId = "acoustic-backing-201";
  const levelId = "L2";
  const groupId = "group-acoustic-treatment-201";
  const ids: string[] = [];
  const size = { width: measure("length", 600, "mm"), length: measure("length", 1200, "mm"), thickness: measure("length", 50, "mm") };
  const fabric = { product: "Fabric 50", mount: "wall", role: "absorber" } as const;
  const oak = { product: "Oak face", mount: "wall", role: "reflector" } as const;
  const commands: Command[] = [
    // Keep the demo panels and marks off unrelated Showcase drawings.
    { type: "create_group", groupId, name: "Conference 201 • Listening positions and panels", defaultVisibility: "hide" },
    { type: "save_part_types", label: "Conference treatment", types: [
      { typeId: "demo.ac.fabric", definition: acousticPanel({ ...size, ...fabric, reports: [
        { ...fabric, thicknessMm: 50, backing: "Board", gapMm: 25, source: "Synthetic example", revision: "A", basis: "assumed",
          bands: [0.15, 0.45, 0.72, 0.81, 0.86, 0.75] },
      ] }) },
      { typeId: "demo.ac.oak", definition: acousticPanel({ ...size, ...oak, reports: [
        { ...oak, thicknessMm: 50, backing: "Board", gapMm: 25, source: "Synthetic listening example", revision: "B", basis: "assumed",
          bands: [0.18, 0.12, 0.09, 0.07, 0.08, 0.10] },
      ] }) },
      { typeId: "demo.ac.cloud", definition: acousticPanel({ ...size, product: "Cloud 50", mount: "cloud", role: "absorber" }) },
    ] },
    { type: "create_mounting_plane", planeId, name: "Cloud backing 201", levelId, heightMm: 2743,
      corner1: { x: 1900, y: 2300 }, corner2: { x: 3600, y: 3800 } },
    { type: "create_3d_view", viewId: "view-3d-treatment-201", name: "Acoustic panels • Conference 201", projection: "perspective",
      camera: { eye: { x: 3350, y: 910, z: 4950 }, target: { x: 2710, y: 6050, z: 5240 }, up: { x: 0, y: 0, z: 1 },
        fovDeg: 59, orthoHeightMm: 3500 } },
    { type: "set_view_properties", viewId: "view-3d-treatment-201",
      props: { discipline: "architecture", visualStyle: "realistic", detailLevel: "fine", groupDisplay: { [groupId]: "show" } } },
    { type: "create_3d_view", viewId: "view-reflections-201", name: "Reflection paths • Conference 201", projection: "orthographic",
      cropBox: { center: { x: 2740, y: 3580, z: 4995 }, halfSize: { x: 2100, y: 2930, z: 1400 }, rotationDeg: 0 },
      cropView: true, showCropBox: false,
      camera: { eye: { x: 6800, y: -8300, z: 12300 }, target: { x: 3550, y: 3600, z: 4700 }, up: { x: 0, y: 0, z: 1 },
        fovDeg: 55, orthoHeightMm: 7700 } },
    { type: "set_view_properties", viewId: "view-reflections-201",
      props: { discipline: "architecture", visualStyle: "realistic", detailLevel: "fine", groupDisplay: { [groupId]: "show" },
        hiddenCategories: ["pipe", "lighting_fixtures", "electrical_devices"],
        hiddenElementIds: ["bm-rf-b1", "bm-l2-b1", "tree-conf-l2", "lt-201", "lt-202", "lt-203", "lt-204"] } },
    { type: "create_view", viewId: plan, name: "Treatment layout 201", viewType: "floor_plan",
      crop: { min: { x: -250, y: -250 }, max: { x: 5630, y: 6510 } },
      props: { level: "Level 2", discipline: "general", scale: 50, groupDisplay: { [groupId]: "show" }, hiddenElementIds: ["grid-1", "grid-2", "grid-a", "grid-b", "fb-conf-1", "sp-201", "lt-201", "lt-202", "lt-203", "lt-204"] } },
    { type: "create_tag_style", styleId: "tag-ac-mark", name: "Treatment mark", lines: ["{mark}"],
      textSizeMm: 2.7, leader: false, box: "none", appliesTo: [] },
  ];
  for (const [i, x] of [1913, 2743, 3573, 3573, 2743, 1913].entries()) {
    const mark = "S" + (i + 1);
    const partId = "seat-201-" + mark;
    const y = i < 3 ? 1998 : 4098;
    ids.push(partId);
    commands.push({
      type: "place_part", partId, typeId: SHOWCASE_LOUNGE_ARMCHAIR.id, levelId, mark, position: { x, y },
      rotationDeg: i < 3 ? 0 : 180, values: { room: "Conference 201" },
    }, {
      type: "add_drawing_item", itemId: "tag-" + partId, ownerId: plan, shape: "tag", points: [{ x, y }],
      tag: { elementId: partId, template: "fields", fields: ["mark"], styleId: "tag-ac-mark", leader: false, mask: true },
    });
  }
  for (const [i, product] of ["fabric", "oak", "fabric", "oak", "fabric", "cloud", "cloud"].entries()) {
    const cloud = product === "cloud";
    const mark = cloud ? "C0" + (i - 4) : "W0" + (i + 1);
    const partId = "ac-201-" + mark;
    ids.push(partId);
    const x = cloud ? 2390 + (i - 5) * 700 : 1340 + i * 700;
    commands.push({
      type: "place_part", partId, typeId: "demo.ac." + product, levelId, mark,
      position: { x, y: 3050 }, values: { ac_backing: "Board", ac_gap: cloud ? 80 : i === 4 ? 75 : 25 },
      ...(cloud ? { planeId } : { offsetMm: 850, host: { kind: "wall_face" as const, elementId: "w-l2-wet", stationMm: x, side: -1 as const } }),
    }, {
      type: "add_drawing_item", itemId: "tag-" + partId, ownerId: plan, shape: "tag",
      points: [{ x, y: cloud ? 3050 : 5810 }],
      tag: { elementId: partId, template: "fields", fields: ["mark"], styleId: "tag-ac-mark", leader: false, mask: true },
    });
  }
  commands.push(
    { type: "assign_elements_to_group", groupId, ids },
    { type: "create_view", viewId: schedule, name: TREATMENT_SCHEDULE.name, viewType: "schedule",
      props: { discipline: "architecture", scheduleV2: { ...TREATMENT_SCHEDULE, display: { textSizeMm: 2.2, emptyText: "NONE", graphics: { cellPaddingMm: 1.7, headerFill: "light", zebraStripe: true } } } } },
    { type: "create_sheet", sheetId, number: "A-107", name: "ACOUSTIC TREATMENT", discipline: "architecture",
      group: "Architectural", sortOrder: 107, titleBlock: "ansi_b_mutinybim" },
    { type: "place_viewport", viewportId: "vp-ac-plan", viewId: plan, sheetId, center: { x: 82, y: 135 }, scale: 50, title: "none" },
    { type: "place_viewport", viewportId: "vp-ac-list", viewId: schedule, sheetId, center: { x: 246, y: 98 }, title: "none" },
    { type: "create_text_note", itemId: "note-ac-header", ownerId: sheetId, at: { x: 20, y: 18 }, width: 320, textSize: 4,
      paragraphs: [{ runs: [{ text: "CONFERENCE 201    /    WALL PANELS AND CEILING CLOUDS", bold: true }] }] },
    { type: "create_text_note", itemId: "note-ac-legend", ownerId: sheetId, at: { x: 158, y: 151 }, width: 166, textSize: 3,
      paragraphs: [
        { runs: [{ text: "MOUNTING REVIEW", bold: true }] },
        { runs: [{ text: "Compare W01 and W05. Changing the air gap moves the face while preserving the cut size." }] },
        { runs: [{ text: "W marks locate wall panels. C marks locate overhead panels below the backing plane." }] },
        { runs: [{ text: "LISTENING POSITIONS   /   S1–S6", bold: true }] },
        { runs: [{ text: "Open Reflection paths in 3D and on the Architecture tab. In Room response, pin A and swap W03 with W04. Try Blind X/Y at S1 to S4. Use the seat map. Import a marked WAV or decay CSV. Recheck saved summaries against the source file." }] },
        { runs: [{ text: "Synthetic absorption data only. Verify mounts, fire performance and air paths separately." }] },
      ] },
  );
  return commands;
}
