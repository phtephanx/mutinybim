// SPDX-License-Identifier: Apache-2.0
import type { Command, ModelState, PartTypeDefinition, RunSize } from "@permitzip/bim-kernel";

const FT = 304.8;
const IN = 25.4;
// Far outside the campus, east of the M-215 equipment move demo.
const X0 = 540_000;
const Y0 = 300_000;
const at = (dxFt: number, dyFt: number) => ({ x: Math.round(X0 + dxFt * FT), y: Math.round(Y0 + dyFt * FT) });

export const UNIT_DROP_GROUP = "group-m218-unit-drop";
export const UNIT_DROP_SYSTEM = "sys-m218-sa";
export const UNIT_DROP_SHEET = "sheet-m218";
export const UNIT_DROP_PLAN = "view-m218-unit-drop";
export const UNIT_DROP_SECTION = "view-m218-unit-drop-section";
const UNIT_TYPE = "showcase.m218.rooftop-unit";
const BOX_TYPE = "showcase.m218.plenum-box";

/** The opening both types share: 24" along the part's own +X, 12" across. */
const OPENING = { width: 24 * IN, height: 12 * IN } as const;
/** Unit bases and box bases above Level 1; the drop is the 2'-6" between the two openings. */
const UNIT_BASE_MM = Math.round(9 * FT);
const BOX_BASE_MM = Math.round(5 * FT);
const BOX_HEIGHT_MM = 18 * IN;

/**
 * Each pair: a unit over a plenum box, how far the pair is turned off the
 * model's axes, and the drop's size. Pair C's drop is sized the other way
 * round (12" x 24"), so it lies a quarter turn from the opening's width and
 * still covers the opening.
 */
export const UNIT_DROPS: readonly { readonly key: string; readonly unit: string; readonly box: string; readonly turnDeg: number; readonly dx: number; readonly size: RunSize }[] = [
  { key: "a", unit: "M218-A", box: "M218-PB-A", turnDeg: 0, dx: 0, size: { shape: "rect", width: OPENING.width, height: OPENING.height } },
  { key: "b", unit: "M218-B", box: "M218-PB-B", turnDeg: 30, dx: 14, size: { shape: "rect", width: OPENING.width, height: OPENING.height } },
  { key: "c", unit: "M218-C", box: "M218-PB-C", turnDeg: 0, dx: 28, size: { shape: "rect", width: OPENING.height, height: OPENING.width } },
];
export const unitDropIds = (key: string) => ({ unit: `m218-unit-${key}`, box: `m218-box-${key}`, drop: `m218-drop-${key}-s1` });

/** The demo's system and units, kept out of the building's air schematics. */
export const UNIT_DROP_SCHEMATIC_HIDDEN: readonly string[] = [UNIT_DROP_SYSTEM, ...UNIT_DROPS.flatMap((d) => [unitDropIds(d.key).unit, unitDropIds(d.key).box])];

function boxed(familyName: string, typeName: string, size: readonly [number, number, number], connector: PartTypeDefinition["connectors"][number]): PartTypeDefinition {
  return {
    familyName,
    typeName,
    category: "mechanical_equipment",
    typeParams: [],
    typeValues: {},
    instanceParams: [],
    connectors: [connector],
    geometry: [{ kind: "box", center: [0, 0, size[2] / 2], size: [size[0], size[1], size[2]] }],
    symbol: [{ kind: "rect", center: [0, 0], size: [size[0], size[1]] }],
    tagFields: ["mark"],
    source: { kind: "builtin", libraryVersion: "showcase" },
  };
}

const unitType = boxed("Rooftop unit", "Synthetic, bottom supply (M-218 demo)", [72 * IN, 48 * IN, 40 * IN], {
  id: "supply", label: "Supply air", domain: "duct", systemKind: "supply_air", position: [0, 0, 0], direction: [0, 0, -1],
  shape: "rect", ...OPENING, flowDirection: "out", role: "source", widthAxis: [1, 0, 0],
});
const boxType = boxed("Supply plenum box", "Synthetic, top feed (M-218 demo)", [36 * IN, 24 * IN, BOX_HEIGHT_MM], {
  id: "feed", label: "Feed", domain: "duct", systemKind: "supply_air", position: [0, 0, BOX_HEIGHT_MM], direction: [0, 0, 1],
  shape: "rect", ...OPENING, flowDirection: "in", role: "load", widthAxis: [1, 0, 0],
});

/**
 * M-218: three synthetic units on Level 1, each over a plenum box, and the
 * rectangular drop routed straight from the unit's bottom opening into the
 * box's top opening, connector to connector with no points, the way the
 * `unit-drop-to-fitting` example routes it. Synthetic, far outside the
 * campus, hidden in every other view.
 */
export function showcaseUnitDrops(): readonly Command[] {
  const system = { id: UNIT_DROP_SYSTEM, kind: "supply_air" as const, name: "Unit drops (M-218 demo)" };
  return [
    { type: "save_part_types", label: "Rooftop unit and plenum box (M-218 demo)", types: [{ typeId: UNIT_TYPE, definition: unitType }, { typeId: BOX_TYPE, definition: boxType }] },
    ...UNIT_DROPS.flatMap((d): Command[] => {
      const ids = unitDropIds(d.key);
      return [
        { type: "place_part", partId: ids.unit, typeId: UNIT_TYPE, levelId: "L1", position: at(d.dx, 0), offsetMm: UNIT_BASE_MM, rotationDeg: d.turnDeg, mark: d.unit },
        { type: "place_part", partId: ids.box, typeId: BOX_TYPE, levelId: "L1", position: at(d.dx, 0), offsetMm: BOX_BASE_MM, rotationDeg: d.turnDeg, mark: d.box },
        {
          type: "route_run", idPrefix: `m218-drop-${d.key}`, levelId: "L1", domain: "duct", size: d.size, system, insulation: null, points: [],
          from: { kind: "part", partId: ids.unit, connectorId: "supply" }, to: { kind: "part", partId: ids.box, connectorId: "feed" },
        },
      ];
    }),
  ];
}

export function showcaseUnitDropSheet(model: ModelState): readonly Command[] {
  const groupId = UNIT_DROP_GROUP;
  const ids = Object.values(model.elements)
    .filter((el) => (el.kind === "part" || el.kind === "run_segment" || el.kind === "run_fitting") && /^m218-/.test(el.id))
    .map((el) => el.id);
  return [
    { type: "create_group", groupId, name: "M-218 Rectangular Drop Out of a Unit", description: "Three units over plenum boxes, each joined by a rectangular drop routed connector to connector; shown only on M-218.", defaultVisibility: "hide" },
    { type: "assign_elements_to_group", ids, groupId },
    {
      type: "create_view",
      viewId: UNIT_DROP_PLAN,
      name: "Units over plenum boxes",
      viewType: "floor_plan",
      crop: { min: at(-6, -6), max: at(34, 6) },
      props: { level: "Level 1", discipline: "mechanical", scale: 24, showLineCodes: false, groupDisplay: { [groupId]: "show" } },
    },
    {
      type: "create_view",
      viewId: UNIT_DROP_SECTION,
      name: "Section looking north through the drops",
      viewType: "section",
      crop: { min: { x: 0, y: 4 * FT }, max: { x: 40 * FT, y: 13.5 * FT } },
      props: {
        scale: 24,
        discipline: "mechanical",
        groupDisplay: { [groupId]: "show" },
        // West to east, 5 ft south of the units, looking north: each drop between its unit and its box, as wide as it lies east-west.
        section: { start: at(-6, -5), end: at(34, -5), depthMm: Math.round(10 * FT), direction: 1, referencingViewId: UNIT_DROP_PLAN },
      },
    },
    { type: "create_sheet", sheetId: UNIT_DROP_SHEET, number: "M-218", name: "RECTANGULAR DROP OUT OF A UNIT", discipline: "mechanical", group: "Mechanical", sortOrder: 420 },
    { type: "place_viewport", viewportId: "vp-m218-unit-drop", sheetId: UNIT_DROP_SHEET, viewId: UNIT_DROP_PLAN, center: { x: 400, y: 230 }, scale: 24 },
    { type: "place_viewport", viewportId: "vp-m218-unit-drop-section", sheetId: UNIT_DROP_SHEET, viewId: UNIT_DROP_SECTION, center: { x: 400, y: 430 }, scale: 24 },
    {
      type: "create_text_note",
      itemId: "note-m218-unit-drop",
      ownerId: UNIT_DROP_SHEET,
      at: { x: 45, y: 55 },
      width: 640,
      paragraphs: [
        { runs: [{ text: "SHOWCASE: RECTANGULAR DROP STRAIGHT OUT OF A UNIT (PLAN AND SECTION BELOW)", bold: true }] },
        { runs: [{ text: "Three synthetic units, each over a plenum box. Every unit has a 24\" x 12\" supply opening on its underside, 24\" along the unit's length, and every box has the same opening on top. Each drop is one plumb piece routed from the unit's connector to the box's, with no elbow to say which way its width lies." }] },
        { runs: [{ text: "A plumb duct that joins no elbow and continues no run takes its width from the part openings it joins, so its section covers them: M218-A's 24\" x 12\" drop lies 24\" along the unit, M218-B's turns 30° with its unit, and M218-C's drop, sized the other way round (12\" x 24\"), lies a quarter turn from the opening's width and still covers it. Plan, 3D, sections, clash checks and exports all draw the same section." }] },
        { runs: [{ text: "READ IT ON THE SECTION: looking north, A's drop is the full 24\" of the opening (it used to stand 12\" wide, a quarter turn off both openings), B's is seen turned 30°, and C's 12\" x 24\" drop is also 24\" wide. The plan shows the units from above; the drops are under them." }] },
        { runs: [{ text: "Where an elbow turns into the drop, or it continues a run, that still decides. Where the two openings disagree, the one the drop starts from decides." }] },
        { runs: [{ text: "Script: routes.along({ from: unit.connector(\"supply\"), to: box.connector(\"feed\"), points: [] }), then routes.section(ctx, drop.segment(1)).widthAxis against parts.connectorAt(ctx, unit.id, \"supply\").widthAxis. Example: unit-drop-to-fitting." }] },
        { runs: [{ text: "SYNTHETIC DEMO: NOT FOR CONSTRUCTION.", bold: true }] },
      ],
    },
  ];
}
