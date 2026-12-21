import type { Command, PartTypeDefinition } from "@permitzip/bim-kernel";

const FT = 304.8;
const groupId = "group-g030-visibility";
export const EXCLUDE_GENERIC_IMPORT_STUDY = { path: "group_id", op: "not_equals", value: groupId } as const;

/** Synthetic IFC proxy beside explicit equipment on Showcase G-030. */
export function showcaseGenericImportCategoryCommands(): readonly Command[] {
  const rtuType = "showcase.generic-import-equipment-proxy";
  const proxyType = "showcase.generic-import-steel-proxy";
  const proxyId = "g030-generic-proxy";
  const rtuId = "g030-explicit-rtu";
  const viewId = "view-g030-generic-import";
  const sheetId = "sheet-g030-generic-import";
  const secondViewId = "view-g030-equipment";
  const groupDisplay = { [groupId]: "show" as const };
  const ids = [proxyId, rtuId];
  const origin = { x: Math.round(700 * FT), y: Math.round(120 * FT) };
  // The study needs category and geometry alone. A catalog RTU adds operating
  // weight to the structural frame and live ports to the campus HVAC diagram.
  const sample = (category: "generic" | "mechanical_equipment", typeName: string, size: [number, number, number]): PartTypeDefinition => ({
    familyName: "Synthetic manufacturer geometry",
    typeName, category,
    source: { kind: "ifc", entity: "IfcBuildingElementProxy", typeName, boundingBoxGeometry: true },
    typeParams: [], typeValues: {}, instanceParams: [], connectors: [],
    geometry: [{ kind: "box", center: [0, 0, 0], size }],
    symbol: [{ kind: "rect", center: [0, 0], size: [size[0], size[1]] }],
    tagFields: ["mark"],
  });
  return [
    { type: "save_part_types", label: "Synthetic generic import visibility", types: [
      { typeId: proxyType, definition: sample("generic", "W12x26 bounding box proxy", [12 * FT, 300, 300]) },
      { typeId: rtuType, definition: sample("mechanical_equipment", "Synthetic rooftop unit proxy", [8 * FT, 4 * FT, 4 * FT]) },
    ] },
    { type: "place_part", partId: proxyId, typeId: proxyType, levelId: "L1", discipline: "structure", position: origin, offsetMm: 10 * FT, mark: "GEN-1" },
    { type: "place_part", partId: rtuId, typeId: rtuType, levelId: "L1", discipline: "mechanical", position: { x: origin.x + 18 * FT, y: origin.y }, offsetMm: 10 * FT, mark: "EQ-1" },
    { type: "create_group", groupId, name: "G-030 visibility samples", defaultVisibility: "hide" },
    { type: "assign_elements_to_group", ids, groupId },
    { type: "create_3d_view", viewId, name: "Equipment hidden", fit: { elementIds: ids }, projection: "orthographic" },
    { type: "set_view_properties", viewId, props: { discipline: "structure", scale: 40, groupDisplay, hiddenCategories: ["equipment"] } },
    { type: "create_3d_view", viewId: secondViewId, name: "Generic models hidden", fit: { elementIds: ids }, projection: "orthographic" },
    { type: "set_view_properties", viewId: secondViewId, props: { discipline: "structure", scale: 40, groupDisplay, categoryOverrides: { "gen.generic_model": { visible: false } } } },
    { type: "create_sheet", sheetId, number: "G-030", name: "GENERIC IMPORT VISIBILITY", discipline: "general", group: "Coordination", sortOrder: 817 },
    { type: "place_viewport", viewportId: "vp-g030-generic-import", sheetId, viewId, center: { x: 220, y: 265 } },
    { type: "place_viewport", viewportId: "vp-g030-equipment", sheetId, viewId: secondViewId, center: { x: 585, y: 265 } },
    {
      type: "create_text_note", itemId: "note-g030-generic-import", ownerId: sheetId,
      at: { x: 30, y: 24 }, width: 720, textSize: 4.5,
      paragraphs: [
        { runs: [{ text: "GENERIC IMPORTS STAY OUT OF THE EQUIPMENT CATEGORY  /  SYNTHETIC ONLY", bold: true }] },
        { runs: [{ text: "Left — Hiding Equipment keeps the generic IFC proxy visible. Right — Hiding Generic models keeps the rooftop unit proxy visible." }] },
        { runs: [{ text: "Neither sample has design properties, operating weight or connections. Both samples are excluded from the campus and handoff schedules." }] },
      ],
    },
  ];
}
