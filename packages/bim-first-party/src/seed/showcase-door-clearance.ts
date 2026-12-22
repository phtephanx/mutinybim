// SPDX-License-Identifier: Apache-2.0
import { BUILTIN_LIBRARY_VERSION, type Command, type ModelState, type PartTypeDefinition } from "@permitzip/bim-kernel";

const pt = (x: number, y: number) => ({ x, y });
const FT = 304.8;
const IN = 25.4;
// Far outside the campus, east of the P-104 moved stacks.
const X0 = 300_000;
const Y0 = 262_000;
const at = (xFt: number, yFt: number) => pt(Math.round(X0 + xFt * FT), Math.round(Y0 + yFt * FT));

export const DOOR_CLEARANCE_SHEET = "sheet-p109-door-clearance";
export const DOOR_CLEARANCE_VIEW = "view-p109-door-clearance";
export const DOOR_CLEARANCE_SYSTEM = "sys-p109-door-clearance";
/** The exterior entry door with a drain stack in its landing (an error). */
export const DOOR_CLEARANCE_ENTRY = "p109-entry-door";
/** The interior door with a sink in its leaf swing (a warning). */
export const DOOR_CLEARANCE_INTERIOR = "p109-interior-door";
/** What the check reports, and what it leaves alone, by element id. */
export const DOOR_CLEARANCE_IDS = {
  stack: "p109-stack-s1",
  overhead: "p109-overhead-s1",
  sinkBeside: "p109-sink-beside",
  sinkInSwing: "p109-sink-swing",
} as const;

const SYSTEM = { id: DOOR_CLEARANCE_SYSTEM, kind: "sanitary" as const, name: "Door clearance demo" };
const pipe2 = { shape: "pipe" as const, nominalMm: 2 * IN, material: "pvc" as const };
/**
 * A 24 in. laundry sink cabinet, 36 in. tall: a part with a body (so the IFC export writes one and the door clearance
 * check reads its height), in a generic category so no fixture schedule or legend lists it.
 */
export const DOOR_CLEARANCE_CABINET_TYPE = "showcase:p109-laundry-cabinet@1";
const CABINET: PartTypeDefinition = {
  familyName: "Laundry sink cabinet",
  typeName: "24\" × 24\" floor cabinet",
  category: "generic",
  description: "Synthetic P-109 obstruction for the door clearance check.",
  typeParams: [],
  typeValues: {},
  instanceParams: [],
  connectors: [],
  geometry: [{ kind: "box", center: [0, 0, Math.round(18 * IN)], size: [Math.round(24 * IN), Math.round(24 * IN), Math.round(36 * IN)] }],
  symbol: [{ kind: "rect", center: [0, 0], size: [Math.round(24 * IN), Math.round(24 * IN)], pen: "medium" }],
  tagFields: [],
  source: { kind: "builtin", libraryVersion: BUILTIN_LIBRARY_VERSION },
};

/**
 * P-109: the door clearance check (`architecture.door_clearance`). An exterior entry door with a 2 in. drain stack
 * 12 in. in front of it, which the hard clash check passes because the pipe never touches the door; a pipe above the
 * door head and a cabinet beside the door, both clear; and an interior door whose leaf swings into a cabinet. Synthetic, on
 * its own system, far outside the campus and hidden in every other view.
 */
export function showcaseDoorClearance(model: ModelState): readonly Command[] {
  const groupId = "group-p109-door-clearance";
  const entryWall = "p109-entry-wall";
  const interiorWall = "p109-interior-wall";
  return [
    { type: "create_group", groupId, name: "P-109 Door Clearance", description: "Pipes and fixtures in front of doors; shown only on P-109.", defaultVisibility: "hide" },
    // An exterior 6 in. wall with a 36 x 80 in. exterior entry door that swings in (to +y).
    { type: "create_element", elementId: entryWall, kind: "wall", levelId: "L1", placement: { kind: "line", start: at(0, 0), end: at(14, 0) },
      size: { heightMm: Math.round(9 * FT), thicknessMm: Math.round(6 * IN) }, values: { "architecture.is_external": true } },
    { type: "create_hosted", elementId: DOOR_CLEARANCE_ENTRY, kind: "opening", openingType: "door", hostId: entryWall, s: Math.round(7 * FT), side: 1,
      mark: "P109-1", size: { widthMm: Math.round(36 * IN), heightMm: Math.round(80 * IN) }, values: { "architecture.is_external": true } },
    // The live-job case: a 2 in. drain stack 12 in. in front of the wall face, floor to 8 ft 6 in.
    { type: "route_run", domain: "pipe", system: SYSTEM, idPrefix: "p109-stack", levelId: "L1", size: pipe2, elevationMm: 0,
      points: [{ ...pt(at(7, 0).x + Math.round(4 * IN), at(0, 0).y + Math.round(15 * IN)) }, { ...pt(at(7, 0).x + Math.round(4 * IN), at(0, 0).y + Math.round(15 * IN)), elevationMm: Math.round(8.5 * FT) }] },
    // The cleanout at the stack's base (IPC 708.1.4), 1 ft up.
    { type: "place_run_accessory", accessoryId: "p109-stack-co", segmentId: DOOR_CLEARANCE_IDS.stack, atMm: Math.round(1 * FT), family: "dwv.cleanout_tee" },
    // A pipe above the 80 in. head, crossing in front of the door: clear.
    { type: "route_run", domain: "pipe", system: SYSTEM, idPrefix: "p109-overhead", levelId: "L1", size: pipe2, elevationMm: Math.round(8.5 * FT), points: [at(2, 2), at(12, 2)] },
    // An interior 4 1/2 in. wall 12 ft north with a door hinged on the left whose leaf swings into a sink.
    { type: "create_element", elementId: interiorWall, kind: "wall", levelId: "L1", placement: { kind: "line", start: at(0, 12), end: at(14, 12) },
      size: { heightMm: Math.round(9 * FT), thicknessMm: Math.round(4.5 * IN) } },
    { type: "create_hosted", elementId: DOOR_CLEARANCE_INTERIOR, kind: "opening", openingType: "door", hostId: interiorWall, s: Math.round(7 * FT), side: 1,
      mark: "P109-2", size: { widthMm: Math.round(36 * IN), heightMm: Math.round(80 * IN) }, values: { "architecture.door_operation": "SINGLE_SWING_LEFT" } },
    // Two laundry sink cabinets: one 4 ft along the wall from the entry door's edge (outside both landings, clear), one
    // in the interior door's leaf swing, its label beyond the arc.
    { type: "place_part", partId: DOOR_CLEARANCE_IDS.sinkBeside, typeId: DOOR_CLEARANCE_CABINET_TYPE, ...(model.elements[DOOR_CLEARANCE_CABINET_TYPE] ? {} : { partType: CABINET }),
      levelId: "L1", position: at(12.5, 1.5), mark: "P109-C1", discipline: "architecture" },
    { type: "place_part", partId: DOOR_CLEARANCE_IDS.sinkInSwing, typeId: DOOR_CLEARANCE_CABINET_TYPE, levelId: "L1",
      position: pt(at(6.25, 12).x, at(0, 12).y + Math.round(25 * IN)), mark: "P109-C2", discipline: "architecture" },
  ];
}

/** P-109's group, plan, sheet and note. Run after `showcaseDoorClearance`. */
export function showcaseDoorClearanceSheet(model: ModelState): readonly Command[] {
  const groupId = "group-p109-door-clearance";
  const ids = Object.values(model.elements).filter((el) => el.id.startsWith("p109-")).map((el) => el.id);
  return [
    { type: "assign_elements_to_group", ids, groupId },
    {
      type: "create_view",
      viewId: DOOR_CLEARANCE_VIEW,
      name: "Door clearance for pipes and fixtures",
      viewType: "floor_plan",
      crop: { min: at(-2, -5), max: at(16, 17) },
      props: { level: "Level 1", discipline: "plumbing", scale: 24, showLineCodes: false, groupDisplay: { [groupId]: "show" } },
    },
    ...[
      { target: DOOR_CLEARANCE_IDS.sinkBeside, point: at(12.5, 4.5) },
      { target: DOOR_CLEARANCE_IDS.sinkInSwing, point: at(6.25, 16) },
    ].map(({ target, point }): Command => ({
      type: "add_drawing_item", itemId: "tag-" + target, ownerId: DOOR_CLEARANCE_VIEW, shape: "tag", points: [point],
      tag: { elementId: target, template: "fixture", leader: true },
    })),
    { type: "create_sheet", sheetId: DOOR_CLEARANCE_SHEET, number: "P-109", name: "DOOR CLEARANCE FOR PIPES AND FIXTURES", discipline: "plumbing", group: "Plumbing", sortOrder: 609 },
    { type: "place_viewport", viewportId: "vp-p109-door-clearance", sheetId: DOOR_CLEARANCE_SHEET, viewId: DOOR_CLEARANCE_VIEW, center: { x: 300, y: 330 }, scale: 24, title: "none" },
    {
      type: "create_text_note",
      itemId: "note-p109-door-clearance",
      ownerId: DOOR_CLEARANCE_SHEET,
      at: { x: 45, y: 55 },
      width: 520,
      paragraphs: [
        { runs: [{ text: "SHOWCASE: PIPES AND FIXTURES IN FRONT OF DOORS (PLAN BELOW)", bold: true }] },
        { runs: [{ text: "A pipe can block a door without touching it. This coordination check screens the native leaf swing to the head and landings on both sides to the lower of the head or 80 in. The example uses a 36 in. depth and 3 in. beyond each jamb. Linked doors use an estimated landing frame only. Verify the adopted code, occupancy and accessibility requirements separately." }] },
        { runs: [{ text: "READ IT ON THE PLAN", bold: true }] },
        { runs: [{ text: "1. P109-1, an exterior entry door: the 2\" drain stack 12\" in front of it is an ERROR (in its leaf swing and in the landing of an exterior door)." }] },
        { runs: [{ text: "2. The 2\" pipe at 8'-6\" crossing in front of P109-1 is above the 6'-8\" head, and the cabinet P109-C1 is 4 ft along the wall from the door: neither is reported." }] },
        { runs: [{ text: "3. P109-2, an interior door: its leaf swings into the laundry sink cabinet P109-C2, a WARNING (in its leaf swing and landing)." }] },
        { runs: [{ text: "Run it: checks.doorClearance(ctx), or checks.clashes(ctx, { types: [\"door_clearance\"] }); preview the door-clearance-mep script to check a low beam across the opposite landing too. The Coordination panel lists the findings." }] },
        { runs: [{ text: "Errors alone: checks.clashes(ctx, { types: [\"door_clearance\"], minSeverity: \"error\" }) keeps P109-1 and drops the P109-2 warning. minSeverity (min_severity in bim_run_script's clashes option) is \"error\", \"warning\" or \"info\". \"hard\" is a clash type, not a severity: it is refused with the values minSeverity takes." }] },
      ],
    },
  ];
}
