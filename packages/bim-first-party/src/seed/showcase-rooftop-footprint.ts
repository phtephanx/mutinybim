// SPDX-License-Identifier: Apache-2.0
import type { Command, PartTypeDefinition } from "@permitzip/bim-kernel";

/**
 * M-212: rooftop equipment against the modeled footprint. A wing roofed with
 * an Architecture roof on the Roof level, whose only slab there is a small
 * shaft cap 60 ft away. The coordination check's `outside-building` rule
 * reads the roof (through its surface face row, as `building.surfacesAt`
 * does), so condenser M212-1 standing on it is inside the footprint and on
 * the roof. Condenser M212-2, 20 ft past the roof's edge and over nothing of
 * the building, is still an ERROR measured from the roof's edge (and has
 * nothing under it, a floating-equipment WARNING). Synthetic,
 * far outside the campus.
 */
const pt = (x: number, y: number) => ({ x, y });
const FT = 304.8;
const IN = 25.4;
const X0 = 440_000;
const Y0 = 330_000;
const at = (xFt: number, yFt: number) => pt(Math.round(X0 + xFt * FT), Math.round(Y0 + yFt * FT));
const rect = (x0: number, y0: number, x1: number, y1: number) => [at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)];

// Keep the published identifiers stable when the printed sheet number changes.
export const ROOFTOP_FOOTPRINT_SHEET = "sheet-m209-rooftop-footprint";
export const ROOFTOP_FOOTPRINT_VIEW = "view-m209-rooftop-footprint";
export const ROOFTOP_FOOTPRINT_IDS = {
  roof: "m209-roof-wing",
  shaftCap: "m209-shaft-cap",
  onRoof: "m209-cu-1",
  pastEdge: "m209-cu-2",
} as const;
const ROOFTOP_FOOTPRINT_GROUP = "group-m209-rooftop-footprint";
export const ROOFTOP_FOOTPRINT_UNIT_TYPE = "showcase:m209-condensing-unit@1";

/** An air-cooled condensing unit standing on the roof (its `mounting` says so); a plain box. */
const CONDENSING_UNIT: PartTypeDefinition = {
  familyName: "Condensing unit",
  typeName: "Air-cooled, 3 ton",
  category: "mechanical_equipment",
  typeParams: [{ name: "mounting", label: "Mounting", kind: "text" }],
  typeValues: { mounting: "roof" },
  instanceParams: [],
  connectors: [],
  geometry: [{ kind: "box", center: [0, 0, 450], size: [900, 900, 900] }],
  symbol: [{ kind: "rect", center: [0, 0], size: [900, 900] }],
  tagFields: ["mark"],
  source: { kind: "builtin", libraryVersion: "showcase" },
};

/** The roofed wing, the shaft cap and the two condensers. */
export function showcaseRooftopFootprint(): readonly Command[] {
  return [
    { type: "create_group", groupId: ROOFTOP_FOOTPRINT_GROUP, name: "M-212 Rooftop Footprint", description: "Rooftop condensers against the modeled footprint; shown only on M-212.", defaultVisibility: "hide" },
    {
      type: "create_element", kind: "architecture.roof", elementId: ROOFTOP_FOOTPRINT_IDS.roof, levelId: "ROOF",
      placement: { kind: "area", outline: rect(0, 0, 40, 24) },
      size: { thicknessMm: Math.round(10 * IN) },
      values: { "architecture.assembly_name": "M-212 wing roof (flat)", "architecture.roof_form": "flat" },
    },
    // The only slab on the Roof level here: a 4 ft shaft cap 60 ft east of the wing.
    { type: "create_element", kind: "slab", elementId: ROOFTOP_FOOTPRINT_IDS.shaftCap, levelId: "ROOF", typeId: "type-slab-concrete", placement: { kind: "area", outline: rect(100, 10, 104, 14) }, size: { thicknessMm: Math.round(6 * IN) } },
    { type: "place_part", partId: ROOFTOP_FOOTPRINT_IDS.onRoof, typeId: ROOFTOP_FOOTPRINT_UNIT_TYPE, partType: CONDENSING_UNIT, levelId: "ROOF", position: at(20, 12), mark: "M212-1", values: {} },
    { type: "place_part", partId: ROOFTOP_FOOTPRINT_IDS.pastEdge, typeId: ROOFTOP_FOOTPRINT_UNIT_TYPE, levelId: "ROOF", position: at(60, 12), mark: "M212-2", values: {} },
  ];
}

/** M-212's group, Roof plan, sheet and note. Run after `showcaseRooftopFootprint`. */
export function showcaseRooftopFootprintSheet(): readonly Command[] {
  const groupId = ROOFTOP_FOOTPRINT_GROUP;
  const ids = Object.values(ROOFTOP_FOOTPRINT_IDS);
  return [
    { type: "assign_elements_to_group", ids, groupId },
    {
      type: "create_view",
      viewId: ROOFTOP_FOOTPRINT_VIEW,
      name: "Rooftop equipment and the modeled footprint",
      viewType: "floor_plan",
      crop: { min: at(-4, -4), max: at(108, 28) },
      props: { level: "Roof", discipline: "mechanical", scale: 48, showLineCodes: false, groupDisplay: { [groupId]: "show" } },
    },
    ...[
      { target: ROOFTOP_FOOTPRINT_IDS.onRoof, point: at(20, 18) },
      { target: ROOFTOP_FOOTPRINT_IDS.pastEdge, point: at(60, 18) },
    ].map(({ target, point }): Command => ({
      type: "add_drawing_item", itemId: "tag-" + target, ownerId: ROOFTOP_FOOTPRINT_VIEW, shape: "tag", points: [point],
      tag: { elementId: target, template: "equipment", leader: true },
    })),
    { type: "create_sheet", sheetId: ROOFTOP_FOOTPRINT_SHEET, number: "M-212", name: "ROOFTOP EQUIPMENT FOOTPRINT", discipline: "mechanical", group: "Mechanical", sortOrder: 414 },
    { type: "place_viewport", viewportId: "vp-m209-rooftop-footprint", sheetId: ROOFTOP_FOOTPRINT_SHEET, viewId: ROOFTOP_FOOTPRINT_VIEW, center: { x: 400, y: 330 }, scale: 48, title: "none" },
    {
      type: "create_text_note",
      itemId: "note-m209-rooftop-footprint",
      ownerId: ROOFTOP_FOOTPRINT_SHEET,
      at: { x: 45, y: 55 },
      width: 520,
      paragraphs: [
        { runs: [{ text: "SHOWCASE: ROOFTOP EQUIPMENT AND THE MODELED FOOTPRINT (ROOF PLAN BELOW)", bold: true }] },
        { runs: [{ text: "The coordination check's outside-building rule reports equipment over nothing of the building. It reads slabs, rooms, spaces and the roofs and decks drawn with the Architecture add-on, the same faces building.surfacesAt reads. A unit set on a roof's level stands on that roof." }] },
        { runs: [{ text: "READ IT ON THE PLAN", bold: true }] },
        { runs: [{ text: "1. M212-1 stands on the wing roof. The only slab on this level is the 4 ft shaft cap to the east, but the roof is the footprint here: no finding." }] },
        { runs: [{ text: "2. M212-2 is 20 ft past the roof's edge, over no slab, roof or room: an ERROR, \"outside the modeled footprint, 20'-0\" past the edge of roof m209-roof-wing\", and a WARNING that it has no floor, roof or curb under it." }] },
        { runs: [{ text: "Run it: checks.clashes(ctx, { types: [\"placement\"] }) or checks.clashReport(ctx, { types: [\"placement\"] }); building.surfacesAt(ctx, { element: \"m209-cu-1\" }) gives the roof as its floor. Preview native-roof-clash here. Only the upper trial duct intersects the wing roof. For linked roofs, use linked-run-crossings and verify bounds warnings in section." }] },
      ],
    },
  ];
}
