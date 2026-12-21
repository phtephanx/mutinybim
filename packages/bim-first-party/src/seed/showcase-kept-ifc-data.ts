// SPDX-License-Identifier: Apache-2.0
import {
  keptSetsOf,
  keptValueText,
  landImport,
  planIfcImport,
  type Command,
  type IfcKeptSet,
  type ImportPoint,
  type ImportProduct,
  type ModelState,
} from "@permitzip/bim-kernel";

/**
 * G-912: what an imported wall keeps from its IFC file. A partition west of the main building comes in through the
 * importer as it would from another tool's file: a straight wall the model converts, with a type. It keeps every
 * property set and quantity set the file gives it, its type's merged under its own: single values, a list, a range,
 * a choice from an enumeration, a table and a group of properties, and its base quantities. The sheet's table is read
 * from the wall's kept sets, the same data `ifc.keptSets` gives a script.
 */
const FT = 304.8;
const SHEET = "sheet-g912-kept-ifc-data";
const TABLE = "view-g912-kept-ifc-data";
export const KEPT_IFC_DATA_SHOWCASE_SHEET = SHEET;
/** The import's source key and the wall's GlobalId in the file: the wall lands as `imp.<key>.<GlobalId>`. */
const SOURCE_KEY = "showcase-ifc";
const WALL_GLOBAL_ID = "2kEpT0dQX3x8vUa1Lr5wQe";
export const KEPT_IFC_DATA_WALL_ID = `imp.${SOURCE_KEY}.${WALL_GLOBAL_ID}`;

const label = (value: string) => ({ kind: "single" as const, value, measure: "IFCLABEL" });

const TYPE_GLOBAL_ID = "1tYpE0dQX3x8vUa1Lr5wQe";

/** The type's sets, as the importer reads them from the file. */
const TYPE_SETS: readonly IfcKeptSet[] = [
  {
    name: "Pset_ManufacturerTypeInformation", kind: "properties", properties: [
      { name: "Manufacturer", value: label("Example Block Co") },
      { name: "ModelLabel", value: label("CMU 200 lightweight") },
    ],
  },
];

/** The wall's own sets, as the importer reads them from the file. */
const OWN_SETS: readonly IfcKeptSet[] = [
  {
    name: "Pset_WallCommon", kind: "properties", properties: [
      { name: "FireRating", value: label("2 HR") },
      { name: "AcousticRating", value: label("STC 50") },
      { name: "IsExternal", value: { kind: "single", value: false, measure: "IFCBOOLEAN" } },
    ],
  },
  {
    name: "Pset_FieldData", kind: "properties", properties: [
      { name: "Finishes", value: { kind: "list", values: ["Primer", "Two coats latex"], measure: "IFCLABEL" } },
      { name: "InstallTolerance", value: { kind: "bounded", lower: -3, upper: 3, measure: "IFCLENGTHMEASURE", unit: "mm" } },
      { name: "Finish", value: { kind: "enumerated", values: ["PAINTED"], measure: "IFCLABEL", enumeration: { name: "PEnum_WallFinish", choices: ["PAINTED", "RAW", "TILED"] } } },
      {
        name: "TransmissionLoss", description: "Sound transmission loss by octave band", value: {
          kind: "table", defining: [125, 500, 2000], defined: [36, 48, 56],
          definingMeasure: { measure: "IFCFREQUENCYMEASURE", unit: "Hz" }, definedMeasure: { measure: "IFCREAL" }, interpolation: "LINEAR",
        },
      },
      {
        name: "Inspection", value: {
          kind: "complex", usage: "FieldInspection", properties: [
            { name: "Inspector", value: label("Field team A") },
            { name: "Passed", value: { kind: "single", value: true, measure: "IFCBOOLEAN" } },
          ],
        },
      },
    ],
  },
  {
    name: "Qto_WallBaseQuantities", kind: "quantities", properties: [
      { name: "Length", value: { kind: "quantity", quantity: "length", value: 3657.6, unit: "mm" } },
      { name: "Width", value: { kind: "quantity", quantity: "length", value: 203.2, unit: "mm" } },
      { name: "Height", value: { kind: "quantity", quantity: "length", value: 3048, unit: "mm" } },
      { name: "NetSideArea", value: { kind: "quantity", quantity: "area", value: 11.148, unit: "m2" } },
      { name: "NetVolume", value: { kind: "quantity", quantity: "volume", value: 2.265, unit: "m3" } },
    ],
  },
];

const pt = (x: number, y: number, z: number): ImportPoint => ({ x, y, z });

/** The wall as the IFC reader hands it to the importer: 12 ft long, 8 in. (203 mm) thick, 10 ft tall, set off to the side of the site. */
function importedWall(): ImportProduct {
  // Well clear of the buildings and the site lighting grid, like the other stand-alone demos.
  const x0 = -200_000;
  const y0 = 250_000;
  const length = 12 * FT;
  const half = (8 * 25.4) / 2;
  const height = 10 * FT;
  const base = [pt(x0, y0 - half, 0), pt(x0 + length, y0 - half, 0), pt(x0 + length, y0 + half, 0), pt(x0, y0 + half, 0)];
  const bounds = { min: pt(x0, y0 - half, 0), max: pt(x0 + length, y0 + half, height) };
  return {
    sourceId: WALL_GLOBAL_ID,
    entity: "IfcWall",
    physical: true,
    predefinedType: "STANDARD",
    objectType: null,
    name: "Imported CMU partition",
    longName: null,
    tag: "W-IFC-1",
    storeyId: "showcase-ifc-level-1",
    typeId: TYPE_GLOBAL_ID,
    typeName: "CMU 200",
    hostId: null,
    groupIds: [],
    geometry: { extrusions: [{ base, along: pt(0, 0, height), rectangle: { x: length, y: 2 * half } }], bounds, unread: null },
    placement: { origin: pt(x0, y0, 0), xAxis: pt(1, 0, 0), zAxis: pt(0, 0, 1), bounds },
    properties: {},
    keptSets: [...TYPE_SETS, ...OWN_SETS],
    overall: { width: null, height: null },
    material: null,
    ports: [],
  };
}

/** The Showcase with the imported wall landed as the importer lands it. */
export function showcaseKeptIfcWall(model: ModelState): ModelState {
  const source = {
    id: "showcase-ifc-partition", label: "Partition from another tool", disciplines: ["architecture"],
    storeys: [{ sourceId: "showcase-ifc-level-1", name: "Level 1", elevationMm: 0 }], groups: [], products: [importedWall()], unreadable: [],
  };
  const plan = planIfcImport(source, { model, referenceId: "showcase-ifc-partition", sourceKey: SOURCE_KEY });
  if (!plan.records.some((r) => r.id === KEPT_IFC_DATA_WALL_ID)) throw new Error(`showcase: the imported partition didn't convert (${JSON.stringify(plan.report.classes)})`);
  const landed = landImport(model, plan.records);
  if (landed.dropped.length > 0) throw new Error(`showcase: the imported partition didn't land (${JSON.stringify(landed.dropped)})`);
  return landed.model;
}

/** Sheet G-912: the wall's kept sets as a table, read from the wall. */
export function showcaseKeptIfcDataSheet(model: ModelState): Command[] {
  const wall = model.elements[KEPT_IFC_DATA_WALL_ID];
  const sets = keptSetsOf(wall, model.elements);
  if (sets.length === 0) return [];
  const rows = sets.flatMap((set) => set.properties.map((p) => ({
    set: set.name,
    kind: set.kind === "quantities" ? "Quantity set" : "Property set",
    property: p.name,
    form: p.value.kind === "single" ? "Single value" : p.value.kind === "quantity" ? `Quantity (${p.value.quantity})` : p.value.kind === "bounded" ? "Range" : p.value.kind === "enumerated" ? "Choice" : p.value.kind === "complex" ? "Group" : p.value.kind === "list" ? "List" : "Table",
    value: keptValueText(p.value),
  })));
  const columns = [
    { key: "set", label: "SET" },
    { key: "kind", label: "KIND" },
    { key: "property", label: "PROPERTY" },
    { key: "form", label: "FORM" },
    { key: "value", label: "VALUE AS THE FILE GIVES IT" },
  ];
  return [
    {
      type: "create_view", viewId: TABLE, name: "Imported wall: kept IFC data", viewType: "schedule",
      props: {
        discipline: "architecture",
        scheduleV2: {
          name: "Imported wall: kept IFC data",
          source: { kind: "static", columns: columns.map((c) => ({ ...c })), rows },
          columns: columns.map((c) => ({ id: c.key, kind: "field" as const, path: c.key, heading: c.label })),
          filters: [], sort: [], groups: [], grandTotals: false, itemize: true,
          presentation: { kind: "list" },
          display: { textSizeMm: 2.2, emptyText: "—" },
          footerNotes: ["Read from the wall's kept sets (ifc.keptSets in a script). Its type's sets are merged under its own.", "Quantities in the unit the file settles. Once the wall is edited, an IFC export leaves its quantity set out."],
        },
      },
    },
    { type: "create_sheet", sheetId: SHEET, number: "G-912", name: "IMPORTED IFC DATA", discipline: "general", group: "General", sortOrder: 912, titleBlock: "ansi_b_mutinybim" },
    {
      type: "create_text_note", itemId: "note-g912-kept-ifc-data", ownerId: SHEET, at: { x: 19, y: 21 }, width: 320, textSize: 2.5,
      paragraphs: [
        { runs: [{ text: `IMPORTED PARTITION W-IFC-1 (${KEPT_IFC_DATA_WALL_ID}): A NATIVE WALL THAT KEEPS ITS FILE'S DATA.`, bold: true }] },
        { runs: [{ text: "Every property set and quantity set the IFC file gave it, with lists, ranges, choices, tables and groups as written. An IFC export writes them back; the model's own fields win where both name a value." }] },
      ],
    },
    { type: "place_viewport", viewportId: "vp-g912-kept-ifc-data", sheetId: SHEET, viewId: TABLE, center: { x: 140, y: 120 }, title: "none" },
  ];
}
