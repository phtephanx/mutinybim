// SPDX-License-Identifier: Apache-2.0
import { landImport, layerSetOf, materialIn, planIfcImport, type Command, type ImportMaterialLayer, type ImportProduct, type ImportSource, type ModelState, type ParamValue } from "@permitzip/bim-kernel";

/**
 * G-917: walls and a slab keep the material layers their IFC file gives them.
 *
 * A small synthetic linked model comes in through the kernel's own import path (`planIfcImport` → `landImport`),
 * as the IFC reader would give it: each product's layers (`IfcMaterialLayerSetUsage` over an
 * `IfcMaterialLayerSet`), the way they run and where they start. On Level 1:
 *
 * - W-1 and W-2: two brick cavity walls of one layer set, its first (brick) layer on the south face of W-1 and the
 *   north face of W-2. One native layer set serves both; each wall says which face is its exterior.
 * - Each material has the surface colour its file states (red-brown brick, yellow wool); the cavity states none and
 *   comes in neutral grey.
 * - S-1: a floor slab built up from its underside (concrete, then screed), which comes in top layer first.
 * - W-3: a wall whose file gives layers 40 mm thinner than its body. It converts as before, without them, and the
 *   import says why.
 *
 * Sheet G-917 holds a plan, a 3D view (in the file's colours when opened; grey on paper) and a table of each
 * element's layers, read from the landed model with the same functions `building.layers` uses. Synthetic, in its own group, shown only on G-917.
 */

// Far east of the other sheets: S-1 is a floor, and the equipment-outside-the-footprint check measures parts against
// any floor within 200 ft (61 m). The nearest other element is over 80 m away.
export const IFC_LAYERS_X0 = 760_000;
export const IFC_LAYERS_Y0 = 330_000;
const X0 = IFC_LAYERS_X0;
const Y0 = IFC_LAYERS_Y0;

export const IFC_LAYERS_GROUP = "group-g917-ifc-layers";
export const IFC_LAYERS_SHEET = "sheet-g917";
export const IFC_LAYERS_PLAN_VIEW = "view-g917-plan";
export const IFC_LAYERS_3D_VIEW = "view-g917-3d";
/** The import's key: every element it lands is `imp.g917.<GlobalId>`. */
export const IFC_LAYERS_SOURCE_KEY = "g917";

const HEIGHT = 3000;

const layer = (material: string, thicknessMm: number, extra: Partial<ImportMaterialLayer> = {}): ImportMaterialLayer => ({ material, materialKey: `name:${material.toLowerCase()}`, thicknessMm, ...extra });

const CAVITY: readonly ImportMaterialLayer[] = [
  layer("Facing brick", 102.5, { color: "#a4553a" }),
  layer("Ventilated cavity", 50, { ventilated: true }),
  layer("Mineral wool batt", 100, { category: "Insulation", color: "#e8d27a" }),
  layer("Concrete block", 47.5, { category: "LoadBearing", color: "#8f9499" }),
];

/** A product as the IFC reader gives it, on Level 1, its body one box. */
function product(sourceId: string, entity: string, name: string, predefinedType: string, min: readonly [number, number, number], max: readonly [number, number, number], materialLayers: ImportProduct["materialLayers"]): ImportProduct {
  const [x0, y0, z0] = min;
  const [x1, y1, z1] = max;
  const base = [{ x: x0, y: y0, z: z0 }, { x: x1, y: y0, z: z0 }, { x: x1, y: y1, z: z0 }, { x: x0, y: y1, z: z0 }];
  return {
    sourceId, entity, predefinedType, objectType: null, name, longName: null, tag: null, storeyId: "g917-storey",
    // The type name many Showcase walls already have, so A-103's wall type schedule gains no row.
    typeId: null, typeName: entity === "IfcWall" ? "Wall" : name, hostId: null, groupIds: [],
    geometry: { extrusions: [{ base, along: { x: 0, y: 0, z: z1 - z0 } }], bounds: { min: { x: x0, y: y0, z: z0 }, max: { x: x1, y: y1, z: z1 } }, unread: null },
    properties: {}, overall: { width: null, height: null }, material: null, ports: [],
    ...(materialLayers ? { materialLayers } : {}),
  };
}

/** A wall from (x, y) east `length`, `thickness` thick centred on its line, its layers built up from its south face (`north`: from its north face). */
function wall(sourceId: string, name: string, y: number, thickness: number, layers: readonly ImportMaterialLayer[], north = false): ImportProduct {
  const lo = Y0 + y - thickness / 2;
  const hi = Y0 + y + thickness / 2;
  // What the reader gives for a usage along the wall's y (AXIS2): POSITIVE from offset -t/2, or NEGATIVE from +t/2.
  const usage = north
    ? { direction: "AXIS2", sense: -1 as const, offsetMm: thickness / 2, towards: { x: 0, y: -1, z: 0 }, startMm: -hi, body: { lo: -hi, hi: -lo } }
    : { direction: "AXIS2", sense: 1 as const, offsetMm: -thickness / 2, towards: { x: 0, y: 1, z: 0 }, startMm: lo, body: { lo, hi } };
  return product(sourceId, "IfcWall", name, "STANDARD", [X0, lo, 0], [X0 + 6000, hi, HEIGHT], { name: "Brick cavity wall 300", from: "occurrence", layers, usage });
}

/** The synthetic linked model. */
export function ifcLayersSource(): ImportSource {
  const slabLayers = [layer("Concrete C30/37", 200, { category: "LoadBearing", color: "#b9b7b0" }), layer("Sand-cement screed", 50, { color: "#cdbb97" })];
  return {
    id: "g917-source",
    label: "G-917 layered walls (synthetic IFC)",
    disciplines: ["architecture"],
    storeys: [{ sourceId: "g917-storey", name: "Level 1", elevationMm: 0 }],
    groups: [],
    unreadable: [],
    products: [
      wall("g917-w1", "W-1", 0, 300, CAVITY),
      wall("g917-w2", "W-2", 3000, 300, CAVITY, true),
      // Its body is 200 thick; its layers add up to 160.
      wall("g917-w3", "W-3", 6000, 200, [layer("Facing brick", 102.5), layer("Mineral wool batt", 57.5)]),
      // Its top at Level 1, built up from its underside: concrete first, then screed.
      product("g917-s1", "IfcSlab", "S-1", "FLOOR", [X0 + 7000, Y0, -250], [X0 + 11000, Y0 + 4000, 0], {
        name: "Concrete floor with screed", from: "occurrence", layers: slabLayers,
        usage: { direction: "AXIS3", sense: 1, offsetMm: 0, towards: { x: 0, y: 0, z: 1 }, startMm: -250, body: { lo: -250, hi: 0 } },
      }),
    ],
  };
}

/** The import landed on `model`, and what it said. */
export function landIfcLayers(model: ModelState): { readonly model: ModelState; readonly notes: readonly string[] } {
  const plan = planIfcImport(ifcLayersSource(), { model, referenceId: "g917-linked", sourceKey: IFC_LAYERS_SOURCE_KEY });
  const landed = landImport(model, plan.records);
  if (landed.dropped.length > 0 || landed.dependents.length > 0) throw new Error(`G-917: the import set records aside: ${JSON.stringify([...landed.dropped, ...landed.dependents])}`);
  return { model: landed.model, notes: plan.report.notes };
}

const ids = (model: ModelState) => Object.keys(model.elements).filter((id) => id.startsWith(`imp.${IFC_LAYERS_SOURCE_KEY}.`)).sort();

/** One line per element: its layers as the model reads them, or that it has none. */
function layerLines(model: ModelState): string[] {
  return ids(model).map((id) => {
    const el = model.elements[id];
    if (!el) return "";
    const values = (el as { readonly values?: Readonly<Record<string, ParamValue>> }).values;
    const mark = typeof values?.mark === "string" ? values.mark : el.id.slice(`imp.${IFC_LAYERS_SOURCE_KEY}.g917-`.length).toUpperCase().replace(/^([A-Z])(\d)/, "$1-$2");
    const set = layerSetOf(model.elements, el);
    if (!set) return `${mark}: NO LAYERS (SEE NOTE 4)`;
    const side = values?.["material.exterior_side"];
    const face = side === "left" ? ", FIRST LAYER ON ITS LEFT (NORTH) FACE" : side === "right" ? ", FIRST LAYER ON ITS RIGHT (SOUTH) FACE" : ", TOP LAYER FIRST";
    const layers = set.layers.map((l) => `${(materialIn(model.elements, l.materialId)?.name ?? l.materialId).toUpperCase()} ${l.thicknessMm} MM`).join(" / ");
    return `${mark}: ${(set.name ?? set.id).toUpperCase()}${face}: ${layers}`;
  });
}

/** The plan and sheet G-917. Run after `landIfcLayers`. */
export function showcaseIfcLayersSheet(model: ModelState, notes: readonly string[]): readonly Command[] {
  const show = { [IFC_LAYERS_GROUP]: "show" as const };
  const leftOff = notes.filter((n) => n.startsWith("Material layers left off"));
  return [
    { type: "create_group", groupId: IFC_LAYERS_GROUP, name: "G-917 IFC material layers", description: "Walls and a slab from a synthetic IFC file, with the material layers they kept; shown only on G-917.", defaultVisibility: "hide" },
    { type: "assign_elements_to_group", ids: ids(model).filter((id) => model.elements[id]?.kind === "wall" || model.elements[id]?.kind === "slab"), groupId: IFC_LAYERS_GROUP },
    {
      type: "create_view",
      viewId: IFC_LAYERS_PLAN_VIEW,
      name: "IFC material layers plan",
      viewType: "floor_plan",
      crop: { min: { x: X0 - 1000, y: Y0 - 1000 }, max: { x: X0 + 12_000, y: Y0 + 7000 } },
      props: { level: "Level 1", scale: 48, discipline: "architecture", groupDisplay: show },
    },
    {
      // From the south west: W-1's brick on its near face, and W-2's block on its own.
      type: "create_3d_view", viewId: IFC_LAYERS_3D_VIEW, name: "IFC material colours 3D", projection: "orthographic", lookFrom: "south_west",
      fit: { region: { min: { x: X0 - 500, y: Y0 - 500, z: -300 }, max: { x: X0 + 11_500, y: Y0 + 6500, z: HEIGHT + 200 } } },
    },
    { type: "set_view_properties", viewId: IFC_LAYERS_3D_VIEW, // No discipline: one would fade the structural slab to its group's colour, hiding the screed's.
      props: { visualStyle: "shaded_edges", detailLevel: "fine", groupDisplay: show } },
    { type: "create_sheet", sheetId: IFC_LAYERS_SHEET, number: "G-917", name: "IFC MATERIAL LAYERS", discipline: "general", group: "Coordination", sortOrder: 917 },
    { type: "place_viewport", viewportId: "vp-g917-plan", sheetId: IFC_LAYERS_SHEET, viewId: IFC_LAYERS_PLAN_VIEW, center: { x: 300, y: 330 } },
    { type: "place_viewport", viewportId: "vp-g917-3d", sheetId: IFC_LAYERS_SHEET, viewId: IFC_LAYERS_3D_VIEW, center: { x: 600, y: 330 }, scale: 60 },
    {
      type: "create_text_note",
      itemId: "note-g917-layers",
      ownerId: IFC_LAYERS_SHEET,
      at: { x: 165, y: 150 },
      width: 560,
      textSize: 2.3,
      paragraphs: [
        { runs: [{ text: "LAYERS KEPT FROM THE IFC FILE (READ FROM THE MODEL)", bold: true }] },
        ...layerLines(model).map((text) => ({ runs: [{ text }] })),
      ],
    },
    {
      type: "create_text_note",
      itemId: "note-g917-basis",
      ownerId: IFC_LAYERS_SHEET,
      at: { x: 165, y: 80 },
      width: 560,
      textSize: 2.3,
      paragraphs: [
        { runs: [{ text: "IFC MATERIAL LAYERS", bold: true }] },
        { runs: [{ text: "1. AN IFC WALL, SLAB OR ROOF KEEPS ITS FILE'S LAYERS (IFCMATERIALLAYERSETUSAGE): EACH LAYER'S MATERIAL, THICKNESS AND ORDER, AND THE FACE ITS FIRST LAYER IS ON. ONE LAYER SET SHARED BY MANY WALLS COMES IN ONCE." }] },
        { runs: [{ text: "2. A NATIVE IFC EXPORT WRITES THEM BACK, SO EXPORT, IMPORT AND EXPORT AGAIN KEEPS THEM. A SCRIPT READS THEM WITH BUILDING.LAYERS." }] },
        { runs: [{ text: "3. EACH MATERIAL HAS THE SURFACE COLOUR THE FILE STATES (OPEN THE VIEW IFC MATERIAL COLOURS 3D; ON THIS SHEET IT PRINTS GREY, AS PAPER DOES): BRICK RED-BROWN, WOOL YELLOW. ONE WITH NO COLOUR IN THE FILE, LIKE THE CAVITY, IS NEUTRAL GREY." }] },
        { runs: [{ text: `4. LAYERS THAT DON'T FIT THEIR ELEMENT ARE LEFT OFF, AND THE ELEMENT COMES IN AS BEFORE. THIS IMPORT SAID: ${leftOff.map((n) => n.toUpperCase()).join(" ") || "NOTHING LEFT OFF."}` }] },
        { runs: [{ text: "5. SYNTHETIC DEMONSTRATION ELEMENTS, NOT FOR CONSTRUCTION." }] },
      ],
    },
  ];
}
