// SPDX-License-Identifier: Apache-2.0
import { levelElevationOf, type Command, type ModelState, type PartTypeDefinition } from "@permitzip/bim-kernel";
import { MECHANICAL_EQUIPMENT_SCHEDULE } from "@permitzip/bim-pack-mechanical";

const pt = (x: number, y: number) => ({ x, y });
const FT = 304.8;
const IN = 25.4;
// Far outside the campus, east of the M-210 turned fan coil units.
const X0 = 480_000;
const Y0 = 300_000;
const at = (dx: number, dy: number) => pt(Math.round(X0 + dx * FT), Math.round(Y0 + dy * FT));

export const PART_LEVEL_GROUP = "group-m215-part-level";
export const PART_LEVEL_SYSTEM = "sys-m215-toilet-exhaust";
export const PART_LEVEL_SHEET = "sheet-m215";
export const PART_LEVEL_ELEVATION = "view-m215-part-level-elev";
export const PART_LEVEL_SCHEDULE = "view-m215-part-level-schedule";
/** Wing A stays on the Roof as drawn; wing B's roof was lowered to Level 2 and its equipment moved down with `set_part_level`. Ids start `m215-<wing>-`. */
export const PART_LEVEL_WINGS = { asDrawn: "a", lowered: "b" } as const;
/** The heat pump's stand: its base above the roof, kept when it moves. */
export const PART_LEVEL_STAND_MM = 711;
/** EF-2's stand: its base above the roof, so its riser keeps a piece above Level 2 when it drops to Level 2. */
export const PART_LEVEL_FAN_STAND_MM = 610;
/** The exhaust grilles' height above Level 1 (the ceiling the risers start at). */
export const PART_LEVEL_GRILLE_MM = Math.round(9 * FT);
/** Wing B 30 ft east of wing A. */
const WING_DX: Readonly<Record<string, number>> = { a: 0, b: 30 };
export const partLevelId = (wing: string, s: string) => `m215-${wing}-${s}`;
/** What the building's live schematics leave out: the demo's exhaust system and its units (the line sets are mechanical service links). */
export const PART_LEVEL_SCHEMATIC_HIDDEN: readonly string[] = [
  PART_LEVEL_SYSTEM,
  ...Object.values(PART_LEVEL_WINGS).flatMap((w) => ["ef-1", "hp-1", "ah-1", "ef-2", "eg-1"].map((s) => partLevelId(w, s))),
];
/** The ceiling exhaust grilles on Level 1 at the foot of each wing's riser (standalone, outside the campus). */
export const PART_LEVEL_GRILLES: readonly string[] = Object.values(PART_LEVEL_WINGS).map((w) => partLevelId(w, "eg-1"));

const TYPES = { fan: "showcase.m215.exhaust-fan", grille: "showcase.m215.grille", hp: "showcase.m215.heat-pump", ah: "showcase.m215.air-handler" } as const;
const duct = (id: string, label: string, z: number, dz: number) =>
  ({ id, label, domain: "duct" as const, systemKind: "exhaust_air", position: [0, 0, z] as [number, number, number], direction: [0, 0, dz] as [number, number, number], shape: "rect" as const, width: 10 * IN, height: 10 * IN });
const definition = (familyName: string, typeName: string, category: PartTypeDefinition["category"], connectors: PartTypeDefinition["connectors"], size: [number, number, number]): PartTypeDefinition => ({
  familyName,
  typeName,
  category,
  typeParams: [],
  typeValues: {},
  instanceParams: [],
  connectors,
  geometry: [{ kind: "box", center: [0, 0, size[2] / 2], size }],
  symbol: [{ kind: "rect", center: [0, 0], size: [size[0], size[1]] }],
  tagFields: ["mark"],
  source: { kind: "builtin", libraryVersion: "showcase" },
});

const cap = (elementId: string, levelId: string, dx: number): Command => ({
  type: "create_element",
  elementId,
  kind: "slab",
  levelId,
  placement: { kind: "area", outline: [at(dx - 2, -2), at(dx + 2, -2), at(dx + 2, 2), at(dx - 2, 2)] },
  size: { thicknessMm: Math.round(6 * IN) },
  values: { mark: "CAP" },
});

/**
 * M-215: two identical wings' roof equipment, drawn on the Roof. Each has an
 * exhaust fan EF-1 on a cap slab, a heat pump HP-1 on a 2'-4" stand that is
 * the source of the refrigerant line set to air handler AH-1 on Level 1 (a
 * service link), and an exhaust fan EF-2 on a 2'-0" stand drawing up a duct
 * riser from a ceiling grille on Level 1 (split where it passes Level 2). Wing B also has the cap slab of its lowered roof,
 * on Level 2. Synthetic, far outside the campus and hidden in every other view.
 */
export function showcasePartLevelEquipment(): readonly Command[] {
  const system = { id: PART_LEVEL_SYSTEM, kind: "exhaust_air" as const, name: "Toilet exhaust (M-215 demo)" };
  const out: Command[] = [{
    type: "save_part_types",
    label: "Roof equipment (M-215 demo)",
    types: [
      { typeId: TYPES.fan, definition: definition("Roof exhaust fan", "Downblast, 800 cfm (M-215 demo)", "mechanical_equipment", [duct("inlet", "Inlet", 0, -1)], [762, 762, 610]) },
      { typeId: TYPES.grille, definition: definition("Ceiling exhaust grille", "10\"x10\" (M-215 demo)", "air_terminal", [duct("neck", "Neck", 0, 1)], [305, 305, 76]) },
      { typeId: TYPES.hp, definition: definition("Heat pump", "3 ton (M-215 demo)", "mechanical_equipment", [], [914, 381, 914]) },
      { typeId: TYPES.ah, definition: definition("Air handler", "3 ton (M-215 demo)", "mechanical_equipment", [], [559, 533, 1219]) },
    ],
  }];
  for (const wing of Object.values(PART_LEVEL_WINGS)) {
    const dx = WING_DX[wing] ?? 0;
    const id = (s: string) => partLevelId(wing, s);
    const mark = (s: string) => `${wing.toUpperCase()}-${s}`;
    out.push(
      cap(id("cap-roof"), "ROOF", dx),
      ...(wing === PART_LEVEL_WINGS.lowered ? [cap(id("cap-l2"), "L2", dx)] : []),
      { type: "place_part", partId: id("ef-1"), typeId: TYPES.fan, levelId: "ROOF", position: at(dx, 0), offsetMm: 0, mark: mark("EF-1"), host: { kind: "slab", elementId: id("cap-roof") } },
      { type: "place_part", partId: id("hp-1"), typeId: TYPES.hp, levelId: "ROOF", position: at(dx + 12, 0), offsetMm: PART_LEVEL_STAND_MM, rotationDeg: 90, mark: mark("HP-1") },
      { type: "place_part", partId: id("ah-1"), typeId: TYPES.ah, levelId: "L1", position: at(dx + 12, 12), offsetMm: 0, mark: mark("AH-1") },
      { type: "create_service_link", linkId: id("ls-1"), adapter: "mechanical", sourceId: id("hp-1"), members: [{ elementId: id("ah-1") }], description: `Refrigerant line set ${mark("HP-1")} to ${mark("AH-1")}` },
      { type: "place_part", partId: id("ef-2"), typeId: TYPES.fan, levelId: "ROOF", position: at(dx + 24, 0), offsetMm: PART_LEVEL_FAN_STAND_MM, mark: mark("EF-2") },
      { type: "place_part", partId: id("eg-1"), typeId: TYPES.grille, levelId: "L1", position: at(dx + 24, 0), offsetMm: PART_LEVEL_GRILLE_MM, mark: mark("EG-1") },
      { type: "route_run", idPrefix: id("ex-riser"), levelId: "L1", domain: "duct", size: { shape: "rect", width: 10 * IN, height: 10 * IN }, system, insulation: null, points: [], from: { kind: "part", partId: id("eg-1"), connectorId: "neck" }, to: { kind: "part", partId: id("ef-2"), connectorId: "inlet" } },
    );
  }
  return out;
}

/**
 * Wing B's roof lowered to Level 2, the way `equipment.changeLevel` moves its
 * equipment: EF-1 onto the new cap slab, HP-1 and EF-2 at the same height above
 * the new roof (`set_part_level`, keeping every link; EF-2's riser shrinks),
 * then the old cap slab is taken away.
 */
export function showcasePartLevelMove(): readonly Command[] {
  const id = (s: string) => partLevelId(PART_LEVEL_WINGS.lowered, s);
  return [
    { type: "set_part_level", ids: [id("ef-1")], levelId: "L2", host: { kind: "slab", elementId: id("cap-l2") } },
    { type: "set_part_level", ids: [id("hp-1"), id("ef-2")], levelId: "L2" },
    { type: "delete_elements", ids: [id("cap-roof")], policy: "refuse" },
  ];
}

/** The group, an elevation of both wings, an equipment schedule with each unit's level, the sheet and its note. Run after `showcasePartLevelMove`. */
export function showcasePartLevelSheet(model: ModelState): readonly Command[] {
  const groupId = PART_LEVEL_GROUP;
  const ids = Object.values(model.elements)
    .filter((el) => /^m215-/.test(el.id) && (el.kind === "part" || el.kind === "slab" || el.kind === "run_segment" || el.kind === "run_fitting"))
    .map((el) => el.id);
  const l1 = levelElevationOf(model.elements, "L1");
  return [
    { type: "create_group", groupId, name: "M-215 Move Equipment to Another Level", description: "Two wings' roof equipment, one on the Roof as drawn and one moved down to its roof lowered to Level 2; shown only on M-215.", defaultVisibility: "hide" },
    { type: "assign_elements_to_group", ids, groupId },
    // Looking north at both wings: B's fans and heat pump 10 ft lower, its riser 10 ft shorter.
    {
      type: "create_view",
      viewId: PART_LEVEL_ELEVATION,
      name: "Roof equipment, looking north (A on the Roof as drawn, B moved to Level 2)",
      viewType: "elevation",
      crop: { min: pt(0, l1 - FT), max: pt(66 * FT, l1 + 30 * FT) },
      props: {
        scale: 48,
        discipline: "mechanical",
        groupDisplay: { [groupId]: "show" },
        section: { start: at(-6, -10), end: at(60, -10), depthMm: Math.round(30 * FT), direction: 1 },
      },
    },
    {
      type: "create_view",
      viewId: PART_LEVEL_SCHEDULE,
      name: "Roof equipment levels (M-215)",
      viewType: "schedule",
      props: {
        discipline: "mechanical",
        scheduleV2: {
          ...MECHANICAL_EQUIPMENT_SCHEDULE,
          name: "ROOF EQUIPMENT BY LEVEL",
          columns: [
            { id: "mark", kind: "field", path: "mark", heading: "MARK" },
            { id: "family", kind: "field", path: "family", heading: "DESCRIPTION" },
            { id: "level", kind: "field", path: "level", heading: "LEVEL" },
          ],
          filters: [...MECHANICAL_EQUIPMENT_SCHEDULE.filters, { path: "group_id", op: "equals", value: groupId }],
          grandTotals: false,
        },
      },
    },
    { type: "create_sheet", sheetId: PART_LEVEL_SHEET, number: "M-215", name: "MOVE EQUIPMENT TO ANOTHER LEVEL", discipline: "mechanical", group: "Mechanical", sortOrder: 417 },
    { type: "place_viewport", viewportId: "vp-m215-part-level-elev", sheetId: PART_LEVEL_SHEET, viewId: PART_LEVEL_ELEVATION, center: { x: 420, y: 270 }, scale: 48 },
    { type: "place_viewport", viewportId: "vp-m215-part-level-schedule", sheetId: PART_LEVEL_SHEET, viewId: PART_LEVEL_SCHEDULE, center: { x: 200, y: 470 } },
    {
      type: "create_text_note",
      itemId: "note-m215-part-level",
      ownerId: PART_LEVEL_SHEET,
      at: { x: 45, y: 55 },
      width: 640,
      paragraphs: [
        { runs: [{ text: "ROOF EQUIPMENT | A ORIGINAL (LEFT) AND B LOWERED (RIGHT)", bold: true }] },
        { runs: [{ text: "Compare the two wings against the level lines below. In each wing, read from left to right: exhaust fan EF-1 on a cap slab, heat pump HP-1 above air handler AH-1, and exhaust fan EF-2 above its duct riser." }] },
        { runs: [{ text: "Wing B's roof now sits at Level 2. EF-1 stands on the new cap slab. HP-1 keeps its stand height and refrigerant line to AH-1 on Level 1. Only the top section of the EF-2 riser shortens. Both ends stay connected." }] },
        { runs: [{ text: "BIMScript example: change-level. Use equipment.changeLevel to keep each unit at its original height above the new roof. Choose keep = elevation to change the level reference without moving the unit." }] },
      ],
    },
  ];
}
