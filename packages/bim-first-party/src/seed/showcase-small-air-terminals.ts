// SPDX-License-Identifier: Apache-2.0
import { AIR_DEVICE_SCHEDULE } from "@permitzip/bim-pack-mechanical";
import { OPENING_SHAPE_KEY, OPENING_SILL_KEY, builtinPartType, planAutoTags, type Command, type ModelState, type PartTypeDefinition } from "@permitzip/bim-kernel";

const pt = (x: number, y: number) => ({ x, y });
const FT = 304.8;
const IN = 25.4;
// Far outside the campus, south of the M-211 wall openings demo.
const X0 = 460_000;
const Y0 = 220_000;
const at = (dx: number, dy: number) => pt(Math.round(X0 + dx * FT), Math.round(Y0 + dy * FT));

export const SMALL_AIR_TERMINALS_GROUP = "group-m403-small-air-terminals";
export const SMALL_AIR_TERMINALS_SHEET = "sheet-m403";
export const SMALL_AIR_TERMINALS_PLAN = "view-m403-small-air-terminals";
export const SMALL_AIR_TERMINALS_SCHEDULE = "view-m403-air-devices";
/** ERV-1 and the four devices its one link serves, each line in the direction the air runs. */
export const SMALL_AIR_TERMINALS_SCHEMATIC = "view-m403-erv-schematic";
/** The facade (south) wall: the wall caps and the intake hood sit on its outside face (side -1). */
export const SMALL_AIR_TERMINALS_FACADE = "m403-wall-facade";
export const SMALL_AIR_TERMINALS_ERV = "m403-erv";
/** The service link that says the ERV serves the bath grille, the bedroom diffuser, the wall cap and the intake hood. */
export const SMALL_AIR_TERMINALS_LINK = "m403-erv-serves";
export const SMALL_AIR_TERMINALS_SYSTEMS = { oa: "sys-m403-oa", ea: "sys-m403-ea", sa: "sys-m403-sa", ta: "sys-m403-ta" } as const;
/** The placed terminals by id, with their built-in (or showcase) type, mark and per-placement values. */
export const SMALL_AIR_TERMINALS = {
  transferFrom: { id: "m403-tg-1", type: "showcase.m403.ta-out", mark: "TG-1", values: { airflow: 50, room: "Bedroom" } },
  transferTo: { id: "m403-tg-2", type: "showcase.m403.ta-in", mark: "TG-2", values: { airflow: 50, room: "Living" } },
  hood: { id: "m403-ih-1", type: "builtin:intake-hood-6@1", mark: "IH-1", values: { airflow: 100, room: "ERV outdoor air" } },
  cap: { id: "m403-wc-1", type: "builtin:wall-cap-6@1", mark: "WC-1", values: { airflow: 100, room: "ERV exhaust" } },
  dryer: { id: "m403-wc-2", type: "builtin:dryer-wall-cap-4@1", mark: "WC-2", values: { airflow: 150, room: "Laundry" } },
  bath: { id: "m403-eg-1", type: "showcase.m403.bath-exhaust-grille", mark: "EG-1", values: { airflow: 50, room: "Bath" } },
  bedroom: { id: "m403-sd-3", type: "builtin:supply-diffuser-10@1", mark: "SD-3", values: { airflow: 50, room: "Bedroom" } },
  living1: { id: "m403-sd-1", type: "builtin:supply-diffuser-12@1", mark: "SD-1", values: { airflow: 150, room: "Living" } },
  living2: { id: "m403-sd-2", type: "builtin:supply-diffuser-12@1", mark: "SD-2", values: { airflow: 150, room: "Living" } },
  register: { id: "m403-sr-1", type: "builtin:sidewall-register-10x6@1", mark: "SR-1", values: { airflow: 75, room: "Bedroom" } },
  ret: { id: "m403-rg-1", type: "builtin:return-filter-grille-20@1", mark: "RG-1", values: { airflow: 450, room: "Hall" } },
} as const;

/** The ERV and every terminal: kept off the building's schematics, which otherwise draw unrouted terminals and the ERV's link. */
export const SMALL_AIR_TERMINALS_PART_IDS: readonly string[] = [SMALL_AIR_TERMINALS_ERV, ...Object.values(SMALL_AIR_TERMINALS).map((t) => t.id)];

const ERV_TYPE = "showcase.m403.erv";
/** The ERV's duct collars sit 9'-4" above the floor, over the 8'-0" ceiling: the caps and hood are set so their collars meet them. */
const DUCT_HEIGHT_MM = 2845;
const CEILING_MM = Math.round(8 * FT);

const round6 = { shape: "round" as const, diameter: 6 * IN };
const collar = (id: string, label: string, systemKind: string, position: [number, number, number], direction: [number, number, number], flowDirection: "in" | "out", flow?: number) =>
  ({ id, label, domain: "duct" as const, systemKind, position, direction, shape: "round" as const, diameter: 6 * IN, flowDirection, ...(flow === undefined ? {} : { flow }) });

function builtin(id: string): PartTypeDefinition {
  const t = builtinPartType(id);
  if (!t) throw new Error(`showcase: missing built-in part type ${id}`);
  return t.definition;
}

/** A ceiling bath exhaust grille drawn for the demo, with the built-in terminals' airflow and room (what `PartBuilder.terminalParams` declares). */
function ceilingGrille(transfer?: "in" | "out"): PartTypeDefinition {
  const diffuser = builtin("builtin:supply-diffuser-10@1");
  const face = { param: "face_size" };
  const low = { ...face, scale: -0.5 };
  const high = { ...face, scale: 0.5 };
  return {
    familyName: transfer ? "Transfer grille" : "Exhaust grille, ceiling",
    typeName: "8x8, 6\" neck (M-403 demo)",
    category: "air_terminal",
    typeParams: diffuser.typeParams.filter((p) => p.name === "face_size" || p.name === "neck_diameter"),
    typeValues: { face_size: 8 * IN, neck_diameter: round6.diameter },
    instanceParams: diffuser.instanceParams.map((p) => (p.name === "airflow" ? { ...p, default: 50 } : p)),
    connectors: [{ ...collar("neck", "Neck", transfer ? "mechanical.transfer_air" : "exhaust_air", [0, 0, 2 * IN], [0, 0, 1], transfer ?? "out"), diameter: { param: "neck_diameter" }, flow: { param: "airflow" } }],
    geometry: [{ kind: "box", center: [0, 0, IN], size: [face, face, 2 * IN] }],
    symbol: [{ kind: "rect", center: [0, 0], size: [face, face] }, { kind: "line", from: [low, low], to: [high, high] }, { kind: "line", from: [low, high], to: [high, low] }],
    tagFields: ["mark", "airflow"],
    source: { kind: "builtin", libraryVersion: "showcase" },
  };
}

/** A 150 CFM ERV drawn for the demo: outdoor air and room exhaust in from the west, supply and exhaust out to the east. */
function erv(): PartTypeDefinition {
  return {
    familyName: "Energy recovery ventilator",
    typeName: "150 CFM, 6\" collars (M-403 demo)",
    category: "mechanical_equipment",
    typeParams: [],
    typeValues: {},
    instanceParams: [],
    connectors: [
      // It draws 100 CFM of outdoor air from the intake hood, the source of the outdoor air duct.
      collar("oa", "Outdoor air", "outside_air", [-15 * IN, -4 * IN, 6 * IN], [-1, 0, 0], "in", 100),
      collar("ea_in", "Exhaust from rooms", "exhaust_air", [-15 * IN, 4 * IN, 6 * IN], [-1, 0, 0], "in"),
      collar("ea_out", "To outdoors", "exhaust_air", [15 * IN, -4 * IN, 6 * IN], [1, 0, 0], "out"),
      collar("sa", "To rooms", "supply_air", [15 * IN, 4 * IN, 6 * IN], [1, 0, 0], "out"),
    ],
    geometry: [{ kind: "box", center: [0, 0, 6 * IN], size: [30 * IN, 20 * IN, 12 * IN] }],
    symbol: [{ kind: "rect", center: [0, 0], size: [30 * IN, 20 * IN] }, { kind: "text", at: [0, 0], text: "ERV", heightMm: 3 }],
    schematic: { mode: "auto", heightMm: 24 },
    tagFields: ["mark", "type_name"],
    source: { kind: "builtin", libraryVersion: "showcase" },
  };
}

/**
 * M-403: a one-bedroom apartment's air terminals from the built-in
 * library: 10x10 and 12x12 ceiling diffusers, a sidewall register,
 * a 20x20 return filter grille, and on the facade's outside face a hooded wall
 * cap (damper and screen), a dryer wall cap (damper, no screen) and a screened
 * intake hood, ducted to an ERV the demo draws. The ERV serves the bath grille,
 * the bedroom diffuser, the cap and the hood through one service link. Mirrors
 * the air-terminals-and-wall-caps example. Synthetic, far outside the campus and
 * hidden in every other view.
 */
export function showcaseSmallAirTerminals(model: ModelState): readonly Command[] {
  // Partitions stop at the 8'-0" ceiling; the ducts run over them at 9'-4".
  const wall = (elementId: string, from: [number, number], to: [number, number], thicknessIn: number, external: boolean): Command => ({
    type: "create_element",
    elementId,
    kind: "wall",
    levelId: "L1",
    placement: { kind: "line", start: at(...from), end: at(...to) },
    size: { heightMm: Math.round((external ? 10 : 8) * FT), thicknessMm: Math.round(thicknessIn * IN) },
    ...(external ? { values: { "architecture.is_external": true } } : {}),
  });
  const T = SMALL_AIR_TERMINALS;
  const opening = (elementId: string, hostId: string, alongFt: number, widthIn: number, heightIn: number, centreMm: number, round: boolean): Command => ({
    type: "create_hosted",
    elementId,
    kind: "opening",
    openingType: "opening",
    mark: elementId.replace("m403-", "").toUpperCase(),
    hostId,
    s: Math.round(alongFt * FT * 10) / 10,
    side: 1,
    size: { widthMm: widthIn * IN, heightMm: heightIn * IN },
    values: { [OPENING_SILL_KEY]: Math.round((centreMm - (heightIn * IN) / 2) * 10) / 10, ...(round ? { [OPENING_SHAPE_KEY]: "round" } : {}) },
  });
  const typeOf = (type: string) => (type.startsWith("builtin:") && !model.elements[type] ? { partType: builtin(type) } : {});
  const onCeiling = (t: (typeof T)[keyof typeof T], x: number, y: number): Command =>
    ({ type: "place_part", partId: t.id, typeId: t.type, ...typeOf(t.type), levelId: "L1", position: at(x, y), offsetMm: CEILING_MM, mark: t.mark, values: { ...t.values } });
  const onWall = (t: (typeof T)[keyof typeof T], hostId: string, stationFt: number, heightMm: number): Command =>
    ({ type: "place_part", partId: t.id, typeId: t.type, ...typeOf(t.type), levelId: "L1", position: at(0, 0), offsetMm: Math.round(heightMm * 10) / 10, mark: t.mark, values: { ...t.values }, host: { kind: "wall_face", elementId: hostId, stationMm: Math.round(stationFt * FT * 10) / 10, side: -1 } });
  const oa = { id: SMALL_AIR_TERMINALS_SYSTEMS.oa, kind: "outside_air" as const, name: "ERV outdoor air (M-403 demo)" };
  const ea = { id: SMALL_AIR_TERMINALS_SYSTEMS.ea, kind: "exhaust_air" as const, name: "ERV exhaust (M-403 demo)" };
  const sa = { id: SMALL_AIR_TERMINALS_SYSTEMS.sa, kind: "supply_air" as const, name: "ERV supply (M-403 demo)" };
  const run = (idPrefix: string, system: typeof oa | typeof ea | typeof sa, points: readonly { x: number; y: number }[], from: { partId: string; connectorId: string }, to?: { partId: string; connectorId: string }): Command => ({
    type: "route_run",
    idPrefix,
    levelId: "L1",
    domain: "duct",
    size: round6,
    system,
    insulation: null,
    points: [...points],
    from: { kind: "part", ...from },
    ...(to ? { to: { kind: "part" as const, ...to } } : {}),
  });
  return [
    {
      type: "save_part_types",
      label: "Bath grille and ERV (M-403 demo)",
      types: [
        { typeId: T.bath.type, definition: ceilingGrille() },
        { typeId: T.transferFrom.type, definition: ceilingGrille("out") },
        { typeId: T.transferTo.type, definition: ceilingGrille("in") },
        { typeId: ERV_TYPE, definition: erv() },
      ],
    },
    // The apartment: a 6" facade along the south, 32 ft x 24 ft, with the bath and laundry on the facade.
    wall(SMALL_AIR_TERMINALS_FACADE, [0, 0], [32, 0], 6, true),
    wall("m403-wall-east", [32, 0], [32, 24], 6, true),
    wall("m403-wall-north", [32, 24], [0, 24], 6, true),
    wall("m403-wall-west", [0, 24], [0, 0], 6, true),
    wall("m403-wall-bedroom", [18, 0], [18, 24], 4.5, false),
    wall("m403-wall-bath", [18, 10], [32, 10], 4.5, false),
    wall("m403-wall-laundry", [25, 0], [25, 10], 4.5, false),
    // The openings the caps' and hood's sleeves and the register's boot pass through, each centred on its collar:
    // the walls are then penetrations, not hard clashes. A cap's collar is half its hood size above its height.
    opening("m403-wo-1", SMALL_AIR_TERMINALS_FACADE, 12, 6.5, 6.5, DUCT_HEIGHT_MM, true),
    opening("m403-wo-2", SMALL_AIR_TERMINALS_FACADE, 31, 6.5, 6.5, DUCT_HEIGHT_MM, true),
    opening("m403-wo-3", SMALL_AIR_TERMINALS_FACADE, 27, 4.5, 4.5, 2 * FT + 3.5 * IN, true),
    opening("m403-wo-4", "m403-wall-bedroom", 20, 10.5, 6.5, 7 * FT + 3.75 * IN, false),
    { type: "place_part", partId: SMALL_AIR_TERMINALS_ERV, typeId: ERV_TYPE, levelId: "L1", position: at(28.5, 6), offsetMm: DUCT_HEIGHT_MM - 152.4, mark: "ERV-1" },
    // The facade: intake hood and exhaust cap 19 ft apart, and the dryer's cap; side -1 is the wall's outside face.
    onWall(T.hood, SMALL_AIR_TERMINALS_FACADE, 12, DUCT_HEIGHT_MM - 127),
    onWall(T.cap, SMALL_AIR_TERMINALS_FACADE, 31, DUCT_HEIGHT_MM - 114.3),
    onWall(T.dryer, SMALL_AIR_TERMINALS_FACADE, 27, 2 * FT),
    onCeiling(T.transferFrom, 21, 13),
    onCeiling(T.transferTo, 14, 13),
    {
      type: "route_run", idPrefix: "m403-ta", levelId: "L1", domain: "duct", size: round6, elevationMm: DUCT_HEIGHT_MM,
      system: { id: SMALL_AIR_TERMINALS_SYSTEMS.ta, kind: "mechanical.transfer_air", name: "Bedroom transfer (M-403 demo)" },
      points: [at(21, 13), at(14, 13)],
      from: { kind: "part", partId: T.transferFrom.id, connectorId: "neck" },
      to: { kind: "part", partId: T.transferTo.id, connectorId: "neck" },
    },
    onCeiling(T.bath, 21.5, 8.5),
    onCeiling(T.bedroom, 27, 14),
    onCeiling(T.living1, 8, 8),
    onCeiling(T.living2, 8, 16),
    onWall(T.register, "m403-wall-bedroom", 20, 7 * FT),
    onCeiling(T.ret, 15, 20),
    // Outdoor air from the hood and exhaust out to the cap, straight off their collars; bath exhaust in; supply out to the bedroom.
    run("m403-oa-hood", oa, [at(12, 6 - 4 / 12)], { partId: T.hood.id, connectorId: "outlet" }, { partId: SMALL_AIR_TERMINALS_ERV, connectorId: "oa" }),
    run("m403-ea-cap", ea, [at(31, 6 - 4 / 12)], { partId: SMALL_AIR_TERMINALS_ERV, connectorId: "ea_out" }, { partId: T.cap.id, connectorId: "inlet" }),
    run("m403-ea-bath", ea, [at(19, 6 + 4 / 12)], { partId: SMALL_AIR_TERMINALS_ERV, connectorId: "ea_in" }),
    run("m403-sa-bed", sa, [at(31, 6 + 4 / 12), at(31, 17), at(25, 17)], { partId: SMALL_AIR_TERMINALS_ERV, connectorId: "sa" }),
    { type: "connect_into", from: [{ elementId: T.bath.id, port: "neck" }], into: "m403-ea-bath-s1", idPrefix: "m403-diff-bath" },
    { type: "connect_into", from: [{ elementId: T.bedroom.id, port: "neck" }], into: "m403-sa-bed-s3", idPrefix: "m403-diff-bed" },
    // The ERV serves the grille, the diffuser, the cap and the hood; the cap and hood through their duct collar, not their opening to outdoors.
    {
      type: "create_service_link",
      linkId: SMALL_AIR_TERMINALS_LINK,
      sourceId: SMALL_AIR_TERMINALS_ERV,
      members: [{ elementId: T.bath.id }, { elementId: T.bedroom.id }, { elementId: T.cap.id, connector: "inlet" }, { elementId: T.hood.id, connector: "outlet" }],
      description: "ERV-1 balanced ventilation (M-403 demo)",
      adapter: "mechanical",
    },
  ];
}

/** The group, the plan and the air device schedule, the sheet and its note. Run after `showcaseSmallAirTerminals`. */
export function showcaseSmallAirTerminalsSheet(model: ModelState): readonly Command[] {
  const groupId = SMALL_AIR_TERMINALS_GROUP;
  const ids = Object.values(model.elements)
    .filter((el) => (el.kind === "part" || el.kind === "run_segment" || el.kind === "run_fitting" || el.kind === "wall" || el.kind === "opening") && /^m403-/.test(el.id))
    .map((el) => el.id);
  return [
    { type: "create_group", groupId, name: "M-403 Small air terminals", description: "An apartment's diffusers, register, return filter grille, wall caps and intake hood from the built-in library; shown only on M-403.", defaultVisibility: "hide" },
    { type: "assign_elements_to_group", ids, groupId },
    {
      type: "create_view",
      viewId: SMALL_AIR_TERMINALS_PLAN,
      name: "Apartment ventilation plan",
      viewType: "floor_plan",
      crop: { min: at(-3, -4), max: at(35, 27) },
      props: { level: "Level 1", discipline: "mechanical", scale: 24, showLineCodes: false, groupDisplay: { [groupId]: "show" } },
    },
    {
      type: "create_view",
      viewId: SMALL_AIR_TERMINALS_SCHEDULE,
      name: "Air Device Schedule (M-403)",
      viewType: "schedule",
      props: {
        discipline: "mechanical",
        scheduleV2: {
          ...AIR_DEVICE_SCHEDULE,
          name: "APARTMENT AIR DEVICES",
          // Supply, return and outdoor devices include both ends of a flow path. Summing these rows double-counts the same air.
          grandTotals: false,
          // The NECK and FACE columns print the sizes in the model's units; the type names spell them in inches.
          columns: AIR_DEVICE_SCHEDULE.columns.filter((c) => c.id !== "type_name"),
          filters: [...AIR_DEVICE_SCHEDULE.filters, { path: "group_id", op: "equals", value: groupId }],
        },
      },
    },
    {
      type: "create_view",
      viewId: SMALL_AIR_TERMINALS_SCHEMATIC,
      name: "ERV-1 air schematic",
      viewType: "detail",
      props: { discipline: "mechanical", diagram: { kind: "hvac_system_schematic", hints: { systemScope: "ERV-1", showControls: false } }, groupDisplay: { [groupId]: "show" } },
    },
    { type: "create_sheet", sheetId: SMALL_AIR_TERMINALS_SHEET, number: "M-403", name: "SMALL AIR TERMINALS", discipline: "mechanical", group: "Mechanical", sortOrder: 414 },
    { type: "place_viewport", viewportId: "vp-m403-plan", sheetId: SMALL_AIR_TERMINALS_SHEET, viewId: SMALL_AIR_TERMINALS_PLAN, center: { x: 525, y: 295 }, scale: 24 },
    { type: "place_viewport", viewportId: "vp-m403-air-devices", sheetId: SMALL_AIR_TERMINALS_SHEET, viewId: SMALL_AIR_TERMINALS_SCHEDULE, center: { x: 150, y: 275 } },
    { type: "place_viewport", viewportId: "vp-m403-erv-schematic", sheetId: SMALL_AIR_TERMINALS_SHEET, viewId: SMALL_AIR_TERMINALS_SCHEMATIC, center: { x: 150, y: 430 } },
    {
      type: "create_text_note",
      itemId: "note-m403-small-air-terminals",
      ownerId: SMALL_AIR_TERMINALS_SHEET,
      at: { x: 45, y: 55 },
      width: 210,
      paragraphs: [
        { runs: [{ text: "APARTMENT VENTILATION", bold: true }] },
        { runs: [{ text: "Match plan marks to scheduled neck sizes and flows. Count TG-1 and TG-2 once. Air moves from the bedroom to the living room without passing through ERV-1." }] },
        { runs: [{ text: "The intake hood supplies outdoor air to ERV-1. The hood and two wall caps sit outside the facade. Their sleeves pass through openings WO-1 to WO-3." }] },
        { runs: [{ text: "Schematic 3 follows the ducts and service link. Room exhaust and outdoor air enter ERV-1. Supply air and exhaust to WC-1 leave it." }] },
        { runs: [{ text: "Airflow review: ", bold: true }, { text: "The ERV outdoor terminals show twice the airflow of its room terminals. Reconcile both paths before sizing." }] },
        { runs: [{ text: "Both exhaust caps have backdraft dampers. The dryer cap has no screen. Verify airflow, intake separation and dryer termination against the adopted code and equipment instructions." }] },
      ],
    },
  ];
}

/** Mark and airflow tags on the plan, the same automatic placement as documents.autoTag. Run after `showcaseSmallAirTerminalsSheet`. */
export function showcaseSmallAirTerminalsTags(model: ModelState): readonly Command[] {
  const onlyElementIds = new Set<string>(Object.values(SMALL_AIR_TERMINALS).map((t) => t.id));
  const plan = planAutoTags(model, SMALL_AIR_TERMINALS_PLAN, { categories: ["air_terminal"], idPrefix: "tag-m403", onlyElementIds, leader: "when_away" });
  if (plan.items.length === 0) return [];
  return [{
    type: "batch_documents",
    label: "Tag M-403 air terminals",
    commands: plan.items.map((item) => ({ type: "add_drawing_item", itemId: item.itemId, ownerId: SMALL_AIR_TERMINALS_PLAN, shape: "tag", points: [item.at], tag: item.tag })),
  }];
}
