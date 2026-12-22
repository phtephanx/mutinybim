// SPDX-License-Identifier: Apache-2.0
import { SEQUENCE_PART_IDS } from "./showcase-sequence";
import { PA_PER_IN_WC, systemPressure } from "@permitzip/bim-pack-mechanical";
import { builtinPartType, insertPartOnRun, type Command, type ModelState, type PartTypeDefinition, type RunSegment } from "@permitzip/bim-kernel";

const pt = (x: number, y: number) => ({ x, y });
const IN = 25.4;
const FT = 304.8;
// Far outside the campus, east of every other demo.
const X0 = 640_000;
const Y0 = 250_000;
/** Duct centreline above Level 1: room for the elbow and the rectangular-to-round transition down into a diffuser at 8 ft. */
const DUCT_MM = Math.round(10.5 * FT);

export const DUCT_PRESSURE_GROUP = "group-m404-duct-pressure";
export const DUCT_PRESSURE_SYSTEM = "sys-m404-sa";
export const DUCT_PRESSURE_SHEET = "sheet-m404";
export const DUCT_PRESSURE_PLAN = "view-m404-duct-pressure";
export const DUCT_PRESSURE_SCHEMATIC = "view-m404-air-schematic";
export const DUCT_PRESSURE_NOTE = "note-m404-duct-pressure";
export const DUCT_PRESSURE_FAN = "m404-sf-1";
export const DUCT_PRESSURE_ATTENUATOR = "m404-sa-part";
export const DUCT_PRESSURE_DAMPER = "m404-vd-part";
export const DUCT_PRESSURE_DIFFUSER = "m404-s-101";
/** The diffuser with nothing entered: the report names it instead of counting it. */
export const DUCT_PRESSURE_DIFFUSER_OPEN = "m404-s-102";
const FAN_TYPE = "showcase:supply-fan-18x12@1";
const ATTENUATOR_TYPE = "showcase:sound-attenuator-18x12@1";
const DAMPER_TYPE = "showcase:volume-damper-18x12@1";
const DIFFUSER_TYPE = "builtin:supply-diffuser-24@1";

/** Made-up showcase entries, in. w.g. Real work uses the manufacturer's published value or the engineer's own. */
export const DUCT_PRESSURE_ENTRIES = {
  /** On the attenuator's type: every placement carries it. */
  attenuator: { inWc: 0.12, atCfm: 1000 },
  /** On the placed damper. */
  damper: { inWc: 0.05, atCfm: 1000 },
  /** On the placed diffuser, at its design airflow. */
  diffuser: { inWc: 0.08 },
} as const;
export const DUCT_PRESSURE_CFM = { [DUCT_PRESSURE_DIFFUSER]: 600, [DUCT_PRESSURE_DIFFUSER_OPEN]: 200 } as const;

const TRUNK = { shape: "rect" as const, width: 18 * IN, height: 12 * IN };
const source: PartTypeDefinition["source"] = { kind: "builtin", libraryVersion: "showcase" };

/** A cabinet supply fan with one side outlet and its rated external static pressure. */
function supplyFan(): PartTypeDefinition {
  return {
    familyName: "Supply fan, cabinet",
    typeName: "18x12 outlet, 800 CFM",
    category: "mechanical_equipment",
    description: "Showcase cabinet supply fan: one 18x12 side outlet and a rated external static pressure the air schematic compares with what the ductwork needs.",
    typeParams: [
      { name: "airflow", label: "Airflow", kind: "number", unit: "cfm", min: 0 },
      { name: "static_pressure", label: "External static pressure", kind: "number", unit: "in_wc", min: 0 },
    ],
    typeValues: { airflow: 800, static_pressure: 0.5 },
    instanceParams: [],
    tagFields: ["mark"],
    connectors: [{ id: "supply", label: "Supply", domain: "duct", systemKind: "supply_air", position: [450, 0, 300], direction: [1, 0, 0], shape: "rect", width: TRUNK.width, height: TRUNK.height, flowDirection: "out", role: "source" }],
    geometry: [{ kind: "box", center: [0, 0, 300], size: [900, 700, 600] }],
    symbol: [
      { kind: "rect", center: [0, 0], size: [900, 700], fill: "mask", pen: "medium" },
      { kind: "circle", center: [0, 0], radius: 220 },
    ],
    source,
  };
}

/** An inline 18x12 part, 36 or 6 in. long, with a connector on each end. */
function inline(familyName: string, typeName: string, lengthMm: number, description: string, extra: Pick<PartTypeDefinition, "typeParams" | "typeValues">): PartTypeDefinition {
  const end = (id: string, label: string, sign: 1 | -1, flowDirection: "in" | "out"): PartTypeDefinition["connectors"][number] => ({
    id,
    label,
    domain: "duct",
    systemKind: "supply_air",
    position: [(sign * lengthMm) / 2, 0, 0],
    direction: [sign, 0, 0],
    shape: "rect",
    width: TRUNK.width,
    height: TRUNK.height,
    flowDirection,
  });
  return {
    familyName,
    typeName,
    category: "duct_accessory",
    description,
    typeParams: [...extra.typeParams],
    typeValues: { ...extra.typeValues },
    instanceParams: [],
    tagFields: ["mark"],
    connectors: [end("in", "Inlet", -1, "in"), end("out", "Outlet", 1, "out")],
    geometry: [{ kind: "box", center: [0, 0, 0], size: [lengthMm, TRUNK.width, TRUNK.height] }],
    symbol: [
      { kind: "rect", center: [0, 0], size: [lengthMm, TRUNK.width], fill: "mask", pen: "medium" },
      { kind: "line", from: [-lengthMm / 2, -TRUNK.width / 2], to: [lengthMm / 2, TRUNK.width / 2] },
    ],
    source,
  };
}

const attenuatorType = (): PartTypeDefinition =>
  inline("Sound attenuator", "18x12, 36 in. long", 36 * IN, "Showcase sound attenuator whose type carries its air pressure drop: the duct pressure report counts it on every placement.", {
    typeParams: [
      { name: "pressure_drop", label: "Air pressure drop", kind: "number", unit: "in_wc", min: 0 },
      { name: "pressure_drop_airflow", label: "Pressure drop rated at", kind: "number", unit: "cfm", min: 0 },
    ],
    typeValues: { pressure_drop: DUCT_PRESSURE_ENTRIES.attenuator.inWc, pressure_drop_airflow: DUCT_PRESSURE_ENTRIES.attenuator.atCfm },
  });

const damperType = (): PartTypeDefinition =>
  inline("Volume damper", "18x12", 6 * IN, "Showcase balancing damper with no pressure drop on its type: each placement carries its own.", {
    typeParams: [{ name: "damper_kind", label: "Damper kind", kind: "text" }],
    typeValues: { damper_kind: "volume" },
  });

/** The level piece of the trunk that covers `x`, after any cuts. */
function trunkAt(model: ModelState, x: number): RunSegment {
  const seg = Object.values(model.elements).find(
    (el): el is RunSegment => el.kind === "run_segment" && el.systemId === DUCT_PRESSURE_SYSTEM && el.size.shape === "rect" && Math.abs(el.start.z - el.end.z) < 1 && Math.min(el.start.x, el.end.x) < x - 300 && Math.max(el.start.x, el.end.x) > x + 300,
  );
  if (!seg) throw new Error(`Route the M-404 trunk before placing a part at x = ${x}.`);
  return seg;
}

/**
 * M-404: a supply fan, an 18x12 trunk and two ceiling diffusers. SF-1 feeds
 * S-101 (600 CFM) at the end of the trunk and S-102 (200 CFM) off a branch.
 * Synthetic, far outside the campus and hidden in every other view.
 */
export function showcaseDuctPressureRuns(model: ModelState): readonly Command[] {
  const level = "L1";
  const system = { id: DUCT_PRESSURE_SYSTEM, kind: "supply_air" as const, name: "Supply Air (M-404 demo)" };
  const diffuser = builtinPartType(DIFFUSER_TYPE);
  if (!diffuser) throw new Error("The starter library has no 24 in. supply diffuser.");
  const place = (partId: string, x: number, y: number, mark: string, first: boolean): Command => ({
    type: "place_part",
    partId,
    typeId: DIFFUSER_TYPE,
    ...(first && !model.elements[DIFFUSER_TYPE] ? { partType: diffuser.definition } : {}),
    levelId: level,
    position: pt(X0 + Math.round(x * FT), Y0 + Math.round(y * FT)),
    offsetMm: Math.round(8 * FT),
    mark,
    values: { airflow: DUCT_PRESSURE_CFM[partId as keyof typeof DUCT_PRESSURE_CFM] },
  });
  return [
    { type: "save_part_types", label: "Supply fan, sound attenuator and volume damper (M-404 demo)", types: [{ typeId: FAN_TYPE, definition: supplyFan() }, { typeId: ATTENUATOR_TYPE, definition: attenuatorType() }, { typeId: DAMPER_TYPE, definition: damperType() }] },
    // The fan's outlet centreline sits at the duct's height.
    { type: "place_part", partId: DUCT_PRESSURE_FAN, typeId: FAN_TYPE, levelId: level, position: pt(X0, Y0), offsetMm: DUCT_MM - 300, mark: "SF-1" },
    place(DUCT_PRESSURE_DIFFUSER, 44, 0, "S-101", true),
    place(DUCT_PRESSURE_DIFFUSER_OPEN, 32, 8, "S-102", false),
    { type: "route_run", idPrefix: "m404-sa", levelId: level, domain: "duct", size: TRUNK, elevationMm: DUCT_MM, system, insulation: null, points: [], from: { kind: "part", partId: DUCT_PRESSURE_FAN, connectorId: "supply" }, to: { kind: "part", partId: DUCT_PRESSURE_DIFFUSER, connectorId: "neck" } },
  ];
}

const x = (ft: number) => X0 + Math.round(ft * FT);

/** The 8 in. branch to S-102 off the trunk at 32 ft. Run after `showcaseDuctPressureRuns`. */
export function showcaseDuctPressureBranch(model: ModelState): readonly Command[] {
  return [
    {
      type: "route_run",
      idPrefix: "m404-br",
      levelId: "L1",
      domain: "duct",
      size: { shape: "round", diameter: 8 * IN },
      elevationMm: DUCT_MM,
      system: { id: DUCT_PRESSURE_SYSTEM, kind: "supply_air", name: "Supply Air (M-404 demo)" },
      insulation: null,
      points: [pt(x(32), Y0), pt(x(32), Y0 + Math.round(8 * FT))],
      from: { kind: "run_branch", segmentId: trunkAt(model, x(32)).id },
      to: { kind: "part", partId: DUCT_PRESSURE_DIFFUSER_OPEN, connectorId: "neck" },
    },
  ];
}

function insert(model: ModelState, atFt: number, typeId: string, idPrefix: string, mark: string): readonly Command[] {
  const seg = trunkAt(model, x(atFt));
  const plan = insertPartOnRun(model, { runId: seg.id, atMm: Math.abs(x(atFt) - seg.start.x), partDefinitionId: typeId, idPrefix, mark });
  if ("refused" in plan) throw new Error(`M-404 ${mark}: ${plan.refused}`);
  return plan;
}

/** SA-1 cut into the trunk 10 ft from the fan. Each cut renames the trunk's pieces, so the damper is planned on the model this leaves. */
export const showcaseDuctPressureAttenuator = (model: ModelState): readonly Command[] => insert(model, 10, ATTENUATOR_TYPE, "m404-sa", "SA-1");

/** VD-1 cut into the trunk 22 ft from the fan, upstream of the branch. Run after `showcaseDuctPressureAttenuator`. */
export const showcaseDuctPressureDamper = (model: ModelState): readonly Command[] => insert(model, 22, DAMPER_TYPE, "m404-vd", "VD-1");

/**
 * What `mechanical.setPressureDrop` sends: the damper's and S-101's pressure
 * drop on the placed parts. SA-1 needs none (its type carries one) and S-102
 * is left without, so the report names it.
 */
export function showcaseDuctPressureValues(): readonly Command[] {
  const { damper, diffuser } = DUCT_PRESSURE_ENTRIES;
  return [
    { type: "set_element_values", elementIds: [DUCT_PRESSURE_DAMPER], values: { "mechanical.pressure_drop": damper.inWc, "mechanical.pressure_drop_airflow": damper.atCfm } },
    { type: "set_element_values", elementIds: [DUCT_PRESSURE_DIFFUSER], values: { "mechanical.pressure_drop": diffuser.inWc } },
  ];
}

const inWc = (pa: number): string => (pa / PA_PER_IN_WC).toFixed(3);

/** M-404 with the plan, the system's own air schematic and a note that reads the live pressure report. Run last, after every other duct system is in the model. */
export function showcaseDuctPressureSheet(model: ModelState): readonly Command[] {
  const groupId = DUCT_PRESSURE_GROUP;
  const ids = Object.values(model.elements)
    .filter((el) => (el.kind === "part" || el.kind === "run_segment" || el.kind === "run_fitting") && /^m404-/.test(el.id))
    .map((el) => el.id);
  // This sheet's schematic draws this system only.
  const otherSystems = Object.values(model.elements)
    .filter((el) => el.kind === "mep_system" && el.domain === "duct" && el.id !== DUCT_PRESSURE_SYSTEM)
    .map((el) => el.id);
  const report = systemPressure(model, DUCT_PRESSURE_SYSTEM);
  if (!report?.calculable || report.requiredEspInWc === null) throw new Error(`M-404: ${report?.reason ?? "the supply system has no pressure report"}`);
  const partSteps = report.criticalPath.filter((s) => report.elements[s.elementId]?.kind === "part");
  const partsPa = partSteps.reduce((sum, s) => sum + s.lossPa, 0);
  const { attenuator, damper, diffuser } = DUCT_PRESSURE_ENTRIES;
  return [
    { type: "create_group", groupId, name: "M-404 Duct pressure with parts counted", description: "A supply fan, trunk, sound attenuator, balancing damper and two diffusers, shown only on M-404.", defaultVisibility: "hide" },
    { type: "assign_elements_to_group", ids, groupId },
    { type: "create_sheet", sheetId: DUCT_PRESSURE_SHEET, number: "M-404", name: "DUCT PRESSURE: PARTS AND TERMINALS", discipline: "mechanical", group: "Mechanical", sortOrder: 415 },
    {
      type: "create_view",
      viewId: DUCT_PRESSURE_PLAN,
      name: "SF-1 supply air distribution",
      viewType: "floor_plan",
      crop: { min: pt(X0 - 1200, Y0 - 1500), max: pt(x(44) + 1200, Y0 + Math.round(8 * FT) + 1200) },
      props: { level: "Level 1", discipline: "mechanical", scale: 48, showLineCodes: false, groupDisplay: { [groupId]: "show" } },
    },
    {
      type: "create_view",
      viewId: DUCT_PRESSURE_SCHEMATIC,
      name: "Air schematic: SF-1 required ESP",
      viewType: "detail",
      props: { discipline: "mechanical", diagram: { kind: "air_schematic", hints: { highlightCriticalPath: true, hidden: [...otherSystems, ...SEQUENCE_PART_IDS] } } },
    },
    {
      type: "create_text_note",
      itemId: DUCT_PRESSURE_NOTE,
      ownerId: DUCT_PRESSURE_SHEET,
      at: { x: 45, y: 60 },
      width: 300,
      paragraphs: [
        { runs: [{ text: "SHOWCASE: FAN STATIC PRESSURE WITH PARTS AND TERMINALS COUNTED", bold: true }] },
        { runs: [{ text: `SF-1 needs ${report.requiredEspInWc.toFixed(2)} in. w.g. of external static pressure to reach ${report.criticalPath[report.criticalPath.length - 1]?.label ?? "the critical end"}: ${inWc(report.totalPa - partsPa)} in duct friction and routed fittings, and ${inWc(partsPa)} in the parts on the path.` }] },
        ...partSteps.map((s) => ({ runs: [{ text: `${s.label}: ${inWc(s.lossPa)} in. w.g.` }] })),
        { runs: [{ text: `SA-1 carries ${attenuator.inWc} in. w.g. at ${attenuator.atCfm} CFM on its type (PartBuilder.airPressureDrop). VD-1 (${damper.inWc} at ${damper.atCfm} CFM) and S-101 (${diffuser.inWc} at its design airflow) carry theirs on the placed part (mechanical.setPressureDrop). A drop rated at another airflow is scaled by the square of the flow ratio.` }] },
        ...report.warnings.filter((w) => w.includes("no pressure drop")).map((w) => ({ runs: [{ text: `Reported with the total: ${w}` }] })),
        { runs: [{ text: "These drops are examples. Use the manufacturer's data or the engineer's own values. Disconnect SF-1 in a copy to estimate the path loss from its open duct end. Without a unit, this estimate cannot establish fan ESP. See open-duct-pressure." }] },
      ],
    },
    { type: "place_viewport", viewportId: "vp-m404-plan", sheetId: DUCT_PRESSURE_SHEET, viewId: DUCT_PRESSURE_PLAN, center: { x: 400, y: 400 }, scale: 48 },
    { type: "place_viewport", viewportId: "vp-m404-air-schematic", sheetId: DUCT_PRESSURE_SHEET, viewId: DUCT_PRESSURE_SCHEMATIC, center: { x: 400, y: 230 } },
  ];
}
