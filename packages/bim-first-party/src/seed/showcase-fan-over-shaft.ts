// SPDX-License-Identifier: Apache-2.0
import type { Command, PartTypeDefinition } from "@permitzip/bim-kernel";

/**
 * M-214: exhaust fans over shaft openings in concrete cap slabs on the Roof.
 * Each cap is 3.6 m x 1.8 m with a 1.2 m square shaft opening, and each fan
 * names its cap as its host (`host: { kind: "slab" }`). The coordination
 * check's floating-equipment rule read the host's top at the fan's insertion
 * point only, so a fan centred over the opening read as having no host: "its
 * host slab … is gone", with the slab standing there. It reads the fan's
 * footprint now. Fan M214-1's 1.5 m curb bears on the slab round the
 * opening: it stands on the cap, no finding. Fan M214-2 is 1.0 m square, all
 * of it over its cap's opening: a WARNING worded as over an opening, not a
 * host that is gone.
 *
 * A third cap carries rooftop unit M214-3 over a framed opening 400 mm (east
 * to west) by 600 mm, with a 500 x 300 mm supply drop straight down out of
 * the unit through it to supply grille M214-4. The drop's 500 mm runs north
 * to south, as the unit's opening says, so it is 50 mm clear of the frame on
 * every side. The clash check tested a plumb rectangular duct with its width
 * turned to plan X: 50 mm into the cap on the east and west, a hard clash
 * that is not there. It tests the section the duct is drawn with now.
 * Synthetic, far outside the campus.
 */
const pt = (x: number, y: number) => ({ x, y });
const X0 = 500_000;
const Y0 = 330_000;
/** Plan points in mm from the demo's corner. */
const at = (x: number, y: number) => pt(X0 + x, Y0 + y);
const rect = (x0: number, y0: number, x1: number, y1: number) => [at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)];

// Keep the published identifiers stable when the printed sheet number changes.
export const FAN_OVER_SHAFT_SHEET = "sheet-m214-fan-over-shaft";
export const FAN_OVER_SHAFT_VIEW = "view-m214-fan-over-shaft";
export const FAN_OVER_SHAFT_IDS = {
  capBearing: "m214-cap-1",
  capClear: "m214-cap-2",
  fanBearing: "m214-ef-1",
  fanClear: "m214-ef-2",
} as const;
/** The rooftop unit, its cap, the supply grille below and the drop between them (one straight piece, `${drop}-s1`). */
export const CURB_DROP_IDS = { cap: "m214-cap-3", unit: "m214-rtu-3", grille: "m214-sg-3", drop: "m214-sa-drop" } as const;
export const CURB_DROP_SYSTEM = "sys-m214-curb-drop";
/** The drop: 500 mm north to south by 300 mm. The framed opening leaves 50 mm round it. */
export const CURB_DROP_SIZE = { widthMm: 500, heightMm: 300 } as const;
export const CURB_DROP_OPENING = { xMm: 400, yMm: 600 } as const;
/** The unit's centre, mm east of the demo's corner (on the caps' centre line). */
const CURB_DROP_X = 10_900;
/** The grille's face below the Roof, mm; its inlet is 100 mm above that. */
const CURB_DROP_GRILLE_MM = -1600;
export const FAN_OVER_SHAFT_GROUP = "group-m214-fan-over-shaft";
/** What the building's live air schematics leave out: the drop's own system, its unit and its grille. */
export const CURB_DROP_SCHEMATIC_HIDDEN: readonly string[] = [CURB_DROP_SYSTEM, CURB_DROP_IDS.unit, CURB_DROP_IDS.grille];
/** Curb height under each fan, mm. */
export const FAN_CURB_MM = 300;
/** Cap thickness, mm. */
const CAP_MM = 200;

/** A curb-mounted roof exhaust fan `side` mm square (its curb's footprint); a plain box. */
function exhaustFan(side: number): PartTypeDefinition {
  return {
    familyName: "Roof exhaust fan",
    typeName: `Curb-mounted, ${side} mm curb`,
    category: "mechanical_equipment",
    typeParams: [{ name: "mounting", label: "Mounting", kind: "text" }],
    typeValues: { mounting: "roof curb" },
    instanceParams: [],
    connectors: [],
    geometry: [{ kind: "box", center: [0, 0, 350], size: [side, side, 700] }],
    symbol: [{ kind: "rect", center: [0, 0], size: [side, side] }, { kind: "circle", center: [0, 0], radius: Math.round(side * 0.35) }],
    tagFields: ["mark"],
    source: { kind: "builtin", libraryVersion: "showcase" },
  };
}

/** A curb-mounted rooftop unit 1.5 m square with one supply opening in its base, 500 mm along the unit's Y by 300 mm. */
function rooftopUnit(): PartTypeDefinition {
  return {
    familyName: "Rooftop unit",
    typeName: "Curb-mounted, bottom supply",
    category: "mechanical_equipment",
    typeParams: [{ name: "mounting", label: "Mounting", kind: "text" }],
    typeValues: { mounting: "roof curb" },
    instanceParams: [],
    connectors: [{
      id: "supply", label: "Supply air (bottom)", domain: "duct", systemKind: "supply_air", position: [0, 0, 0], direction: [0, 0, -1],
      shape: "rect", width: CURB_DROP_SIZE.widthMm, height: CURB_DROP_SIZE.heightMm, widthAxis: [0, 1, 0], flowDirection: "out",
    }],
    geometry: [{ kind: "box", center: [0, 0, 500], size: [1500, 1500, 1000] }],
    symbol: [{ kind: "rect", center: [0, 0], size: [1500, 1500] }, { kind: "rect", center: [0, 0], size: [CURB_DROP_SIZE.heightMm, CURB_DROP_SIZE.widthMm] }],
    tagFields: ["mark"],
    source: { kind: "builtin", libraryVersion: "showcase" },
  };
}

/** The supply grille at the foot of the drop: its inlet on top, the size and turn of the unit's opening. */
function supplyGrille(): PartTypeDefinition {
  return {
    familyName: "Supply grille",
    typeName: "500 x 300 mm, top inlet",
    category: "air_terminal",
    typeParams: [],
    typeValues: {},
    instanceParams: [],
    connectors: [{
      id: "in", label: "Supply air (top)", domain: "duct", systemKind: "supply_air", position: [0, 0, 100], direction: [0, 0, 1],
      shape: "rect", width: CURB_DROP_SIZE.widthMm, height: CURB_DROP_SIZE.heightMm, widthAxis: [0, 1, 0], flowDirection: "in", flow: 1200,
    }],
    geometry: [{ kind: "box", center: [0, 0, 50], size: [CURB_DROP_SIZE.heightMm + 100, CURB_DROP_SIZE.widthMm + 100, 100] }],
    symbol: [{ kind: "rect", center: [0, 0], size: [CURB_DROP_SIZE.heightMm + 100, CURB_DROP_SIZE.widthMm + 100] }],
    tagFields: ["mark"],
    source: { kind: "builtin", libraryVersion: "showcase" },
  };
}

/** One 3.6 m x 1.8 m cap at `x0` (mm east of the demo's corner), its 1.2 m opening centred 0.9 m from its west and south edges. */
function cap(elementId: string, x0: number): Command {
  return {
    type: "create_element", kind: "slab", elementId, levelId: "ROOF", typeId: "type-slab-concrete",
    placement: { kind: "area", outline: rect(x0, 0, x0 + 3600, 1800), holes: [rect(x0 + 300, 300, x0 + 1500, 1500)] },
    size: { thicknessMm: CAP_MM },
  };
}

/** The two caps and their fans, each fan standing on its cap by its stated host, on a 300 mm curb. */
export function showcaseFanOverShaft(): readonly Command[] {
  const fan = (partId: string, side: number, capId: string, x: number, mark: string): Command => ({
    type: "place_part", partId, typeId: `showcase:m214-exhaust-fan-${side}@1`, partType: exhaustFan(side), levelId: "ROOF",
    position: at(x, 900), offsetMm: FAN_CURB_MM, mark, values: {}, host: { kind: "slab", elementId: capId }, curbMm: FAN_CURB_MM,
  });
  return [
    { type: "create_group", groupId: FAN_OVER_SHAFT_GROUP, name: "M-214 Fans over shaft openings", description: "Roof exhaust fans curb-mounted over shaft openings in their host slabs; shown only on M-214.", defaultVisibility: "hide" },
    cap(FAN_OVER_SHAFT_IDS.capBearing, 0),
    cap(FAN_OVER_SHAFT_IDS.capClear, 5000),
    // A 1.5 m curb over the 1.2 m opening: its edge bears on the cap round it.
    fan(FAN_OVER_SHAFT_IDS.fanBearing, 1500, FAN_OVER_SHAFT_IDS.capBearing, 900, "M214-1"),
    // A 1.0 m fan over the 1.2 m opening: none of the cap is under it.
    fan(FAN_OVER_SHAFT_IDS.fanClear, 1000, FAN_OVER_SHAFT_IDS.capClear, 5900, "M214-2"),
    ...curbDrop(),
  ];
}

/** The third cap with its framed opening, the unit on its curb over it, the grille below, and the drop from the unit down through the opening to the grille. */
function curbDrop(): readonly Command[] {
  const { xMm, yMm } = CURB_DROP_OPENING;
  const centre = at(CURB_DROP_X, 900);
  return [
    {
      type: "create_element", kind: "slab", elementId: CURB_DROP_IDS.cap, levelId: "ROOF", typeId: "type-slab-concrete",
      placement: { kind: "area", outline: rect(10_000, 0, 13_600, 1800), holes: [rect(CURB_DROP_X - xMm / 2, 900 - yMm / 2, CURB_DROP_X + xMm / 2, 900 + yMm / 2)] },
      size: { thicknessMm: CAP_MM },
    },
    {
      type: "place_part", partId: CURB_DROP_IDS.unit, typeId: "showcase:m214-rooftop-unit@1", partType: rooftopUnit(), levelId: "ROOF",
      position: centre, offsetMm: FAN_CURB_MM, mark: "M214-3", values: {}, host: { kind: "slab", elementId: CURB_DROP_IDS.cap }, curbMm: FAN_CURB_MM,
    },
    {
      type: "place_part", partId: CURB_DROP_IDS.grille, typeId: "showcase:m214-supply-grille@1", partType: supplyGrille(), levelId: "ROOF",
      position: centre, offsetMm: CURB_DROP_GRILLE_MM, mark: "M214-4", values: {},
    },
    {
      type: "route_run", idPrefix: CURB_DROP_IDS.drop, levelId: "ROOF", domain: "duct", insulation: null,
      size: { shape: "rect", width: CURB_DROP_SIZE.widthMm, height: CURB_DROP_SIZE.heightMm },
      system: { id: CURB_DROP_SYSTEM, kind: "supply_air", name: "Supply air (M-214 demo)" },
      from: { kind: "part", partId: CURB_DROP_IDS.unit, connectorId: "supply" },
      to: { kind: "part", partId: CURB_DROP_IDS.grille, connectorId: "in" }, points: [],
    },
  ];
}

/** M-214's group, Roof plan, sheet and note. Run after `showcaseFanOverShaft`. */
export function showcaseFanOverShaftSheet(): readonly Command[] {
  const groupId = FAN_OVER_SHAFT_GROUP;
  const ids = [...Object.values(FAN_OVER_SHAFT_IDS), CURB_DROP_IDS.cap, CURB_DROP_IDS.unit, CURB_DROP_IDS.grille, `${CURB_DROP_IDS.drop}-s1`];
  return [
    { type: "assign_elements_to_group", ids, groupId },
    {
      type: "create_view",
      viewId: FAN_OVER_SHAFT_VIEW,
      name: "Roof exhaust fans over shaft openings",
      viewType: "floor_plan",
      crop: { min: at(-900, -900), max: at(14_500, 3600) },
      props: { level: "Roof", discipline: "mechanical", scale: 24, showLineCodes: false, groupDisplay: { [groupId]: "show" } },
    },
    ...[
      { target: FAN_OVER_SHAFT_IDS.fanBearing, point: at(2400, 2700) },
      { target: FAN_OVER_SHAFT_IDS.fanClear, point: at(7400, 2700) },
      { target: CURB_DROP_IDS.unit, point: at(12_400, 2700) },
    ].map(({ target, point }): Command => ({
      type: "add_drawing_item", itemId: "tag-" + target, ownerId: FAN_OVER_SHAFT_VIEW, shape: "tag", points: [point],
      tag: { elementId: target, template: "equipment", leader: true },
    })),
    { type: "create_sheet", sheetId: FAN_OVER_SHAFT_SHEET, number: "M-214", name: "ROOF EXHAUST FANS OVER SHAFT OPENINGS", discipline: "mechanical", group: "Mechanical", sortOrder: 416 },
    { type: "place_viewport", viewportId: "vp-m214-fan-over-shaft", sheetId: FAN_OVER_SHAFT_SHEET, viewId: FAN_OVER_SHAFT_VIEW, center: { x: 400, y: 330 }, scale: 24, title: "none" },
    {
      type: "create_text_note",
      itemId: "note-m214-fan-over-shaft",
      ownerId: FAN_OVER_SHAFT_SHEET,
      at: { x: 45, y: 55 },
      width: 520,
      paragraphs: [
        { runs: [{ text: "SHOWCASE: ROOF EXHAUST FANS OVER SHAFT OPENINGS (ROOF PLAN BELOW)", bold: true }] },
        { runs: [{ text: "Each fan names its concrete cap slab as its host. Each cap is 3.6 m x 1.8 m with a 1.2 m square shaft opening. The coordination check's floating-equipment rule reads the fan's footprint against the opening, so an opening is distinct from a missing slab. This compares plan bounds only. Verify actual curb dimensions, support and loads separately." }] },
        { runs: [{ text: "READ IT ON THE PLAN", bold: true }] },
        { runs: [{ text: "1. M214-1 sits on a 1.5 m curb whose edge bears on the cap round the opening: it stands on the cap, no finding." }] },
        { runs: [{ text: "2. M214-2 is 1.0 m square, all of it over its cap's 1.2 m opening: a WARNING, \"has nothing under it: it is over an opening in its host slab m214-cap-2 on Roof, with none of the slab under its footprint\"." }] },
        { runs: [{ text: "3. Delete a cap and its fan's host is gone: \"its host slab … (deleted) is gone\". A curb that bears with the opening running out past it gets an INFO note to check its bearing." }] },
        { runs: [{ text: "4. M214-3 drops a 500 x 300 mm supply duct straight down to supply grille M214-4 through a framed opening 400 mm (east to west) by 600 mm. The duct's 500 mm runs north to south, as the unit's opening does, so it is 50 mm clear of the frame on every side: no clash finding. The clash check tests a plumb rectangular or flat-oval duct in the section it is drawn with. Turned a quarter turn it would stand 50 mm into the cap." }] },
        { runs: [{ text: "Run it: checks.clashes(ctx, { types: [\"placement\"] }) or checks.clashReport(ctx, { types: [\"placement\"] }); building.surfacesAt(ctx, { element: \"m214-ef-1\" }) gives the cap's top as its floor. checks.clashes(ctx, { ids: [\"m214-sa-drop-s1\"], involving: true, types: [\"hard\"] }) reads the drop: none. The Coordination panel lists the findings." }] },
      ],
    },
  ];
}
