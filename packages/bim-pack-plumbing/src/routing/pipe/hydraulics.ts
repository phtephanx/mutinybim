import { slopeMeets, connectionTypeOf, connectorRoleOf, paramValue, resolveCoefficient, tableSource, type CoefficientQuery, type CoefficientSource, type CoefficientValue, resolveFitting, type ResolvedFitting, len3, segmentAxis, sub3, isSourceNode, isCouplingOutlet, runHeightMm, runNeighbours, type RunGraphNode, gravityOutfallNode, loadPointLoads, loadPointLabel, loadPointQuantities, primaryQuantity, QUANTITIES, frictionFactor, partLabelOf, runLabel, PIPE_DESIGN_DEFAULTS, gasProperties, mergePipeDesign, serviceOf, type PipeDesign, isVerticalLeg, nominalInOf, slopeInPerFt, pipeDims, pipeSizeIssue, specOfSize, accumulateBelow, sumMonoid, typicalEdgeFactor, elementsOfKind, pipeComponent as component, pipeNodeId as idOf, pipePositionOn as positionOn, pipeWalkTree as tree, type PipeWalk as Walk } from "@permitzip/bim-kernel";
import type { BimElement, ElementId, ModelState, PartInstance, MepSystem, RunFitting, RunSegment, RunSize } from "@permitzip/bim-kernel";
import { ipcTables } from "@permitzip/bim-calc";
import { fixtureLoad } from "../../load-points/fixture-load";
import { isHeaterInlet } from "../../load-points/water-heater";
import { projectPlumbingSettings } from "./plumbing-catalog";
import { resolvePlumbingCodeRulesFromEntry } from "./plumbing-settings";
import { ASHRAE_CURVE_POINTS, demandCurveLabelOf, isAshraeCurveId } from "./demand-curves";
import { gasInputOf, gasNetwork, gasSourceNode, HIGH_PRESSURE_IN_WC, IN_WC_PER_PSI, regulatorSettings, segmentBranchLengthFt, type GasNetwork } from "./gas-zones";
import {
  buildDhwrPumpMetadata,
  DHWR_DEFAULT_AMBIENT_TEMP_F,
  DHWR_DEFAULT_DELTA_T_F,
  DHWR_DEFAULT_FITTING_ALLOWANCE_PCT,
  DHWR_DEFAULT_MAX_VELOCITY_FPS,
  dhwrPartFlowGpm,
  evaluateDevicePressureDrop,
  evaluatePerformanceCurve,
  evaluatePumpCurve,
  extractBufferTankMetadata,
  extractRecircPumpPart,
  flowTestSupplyPsi,
  isRecircPumpPart,
  parsePerformanceCurve,
  pipeSegmentHeatLossBtuh,
  resolveDhwrDesign,
  resolveWaterFlowTest,
  WATER_STATIC_PSI_PER_FT,
  type DeviceLossResult,
  type DhwrBufferTankMetadata,
  type DhwrLoopSummary,
  type DhwrPumpMetadata,
  type FlowTestSupplyResult,
  type LookupPerformanceCurve,
  type PerformanceCurve,
  type PolynomialPerformanceCurve,
  type PumpCurveEvaluation,
} from "./hydraulics-extras";

export {
  DHWR_DEFAULT_AMBIENT_TEMP_F,
  DHWR_DEFAULT_DELTA_T_F,
  DHWR_DEFAULT_FITTING_ALLOWANCE_PCT,
  DHWR_DEFAULT_MAX_VELOCITY_FPS,
  dhwrPartFlowGpm,
  evaluateDevicePressureDrop,
  evaluatePerformanceCurve,
  evaluatePumpCurve,
  extractBufferTankMetadata,
  extractRecircPumpPart,
  flowTestSupplyPsi,
  isRecircPumpPart,
  parsePerformanceCurve,
  pipeSegmentHeatLossBtuh,
  resolveDhwrDesign,
  resolveWaterFlowTest,
  WATER_STATIC_PSI_PER_FT,
  type DeviceLossResult,
  type DhwrBufferTankMetadata,
  type DhwrLoopSummary,
  type DhwrPumpMetadata,
  type FlowTestSupplyResult,
  type LookupPerformanceCurve,
  type PerformanceCurve,
  type PolynomialPerformanceCurve,
  type PumpCurveEvaluation,
};

/**
 * Hydraulics for pipe systems, from published equations. No plumbing or
 * gas code sizing table is bundled; a firm or project enters its own tables
 * (demand, fixture values, drain capacities) and every built-in value is
 * labelled "verify for permit work".
 *
 * - Domestic water: friction by Hazen-Williams (C by material) or
 *   Darcy-Weisbach (Colebrook); fitting losses as K x velocity head or as an
 *   equivalent length; fixture units to demand by the firm's table or a
 *   Hunter-curve-style power fit; static head; pressure at every fixture and
 *   the critical one; velocity limits.
 * - Drainage: fixture units carried by every pipe, design flow, capacity at
 *   its slope by Manning's equation for a circular pipe flowing partly full,
 *   stacks by the Wyly-Eaton annular-flow equation; the firm's DFU capacity
 *   table when it has one.
 * - Fuel gas: pressure drop by the Spitzglass (low pressure) or Mueller
 *   equation with gas specific gravity; demand from appliance input; the
 *   longest run's developed length (fittings by equivalent length).
 */

export const VERIFY = "verify for permit work";
const IN = 25.4;
const MM_PER_FT = 304.8;
const GPM_PER_M3S = 15_850.323;
const PA_PER_PSI = 6894.757;
const G = 9.80665;

type Elements = Readonly<Record<string, BimElement>>;

// ------------------------------------------------------------------ equations (exported for hand checks)

/** Hazen-Williams friction, psi per 100 ft: 4.52 Q^1.852 / (C^1.852 d^4.8704) x 100 (Q gpm, d inside diameter in inches). */
export function hazenWilliamsPsiPer100Ft(gpm: number, c: number, idIn: number): number {
  if (gpm <= 0 || idIn <= 0) return 0;
  return (4.52 * gpm ** 1.852) / (c ** 1.852 * idIn ** 4.8704) * 100;
}

/** Water density, kg/m³ (Thiesen form), at °F. */
export function waterDensity(tempF: number): number {
  const t = ((tempF - 32) * 5) / 9;
  return 1000 * (1 - ((t + 288.9414) / (508_929.2 * (t + 68.12963))) * (t - 3.9863) ** 2);
}

/** Water dynamic viscosity, Pa·s (Vogel form), at °F. */
export function waterViscosity(tempF: number): number {
  const k = ((tempF - 32) * 5) / 9 + 273.15;
  return 2.414e-5 * 10 ** (247.8 / (k - 140));
}

/** Darcy-Weisbach friction for water, psi per 100 ft. */
export function darcyWaterPsiPer100Ft(gpm: number, idMm: number, roughnessMm: number, tempF: number): number {
  if (gpm <= 0 || idMm <= 0) return 0;
  const d = idMm / 1000;
  const v = gpm / GPM_PER_M3S / ((Math.PI * d * d) / 4);
  const rho = waterDensity(tempF);
  const re = (rho * v * d) / waterViscosity(tempF);
  const f = frictionFactor(re, roughnessMm / idMm);
  return ((((f / d) * rho * v * v) / 2) * (30.48 / PA_PER_PSI));
}

/** Fully turbulent Darcy friction factor for a relative roughness: 0.25 / log10(ε / 3.7D)². */
export function turbulentFrictionFactor(roughnessMm: number, idMm: number): number {
  const rel = Math.max(1e-7, roughnessMm / Math.max(1e-6, idMm));
  return 0.25 / Math.log10(rel / 3.7) ** 2;
}

/**
 * Peak demand from fixture units: a Hunter-curve-style power fit,
 * Q = 1.47 FU^0.735 gpm. A general approximation of the probability curve's
 * shape for tank-type fixtures, not a code table: verify for permit work.
 */
export function hunterStyleGpm(fu: number): number {
  return fu <= 0 ? 0 : 1.47 * fu ** 0.735;
}

/** Linear through a table of points, held at the ends. */
export function interpolateTable(points: ReadonlyArray<{ readonly x: number; readonly y: number }>, x: number): number | null {
  if (points.length === 0) return null;
  const s = [...points].sort((a, b) => a.x - b.x);
  const first = s[0];
  const last = s[s.length - 1];
  if (!first || !last) return null;
  if (x <= first.x) return first.y;
  if (x >= last.x) return last.y;
  for (let i = 1; i < s.length; i++) {
    const a = s[i - 1];
    const b = s[i];
    if (a && b && x <= b.x) return b.x === a.x ? b.y : a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x);
  }
  return last.y;
}

/** Flow area and hydraulic radius of a circular pipe of diameter `d` flowing at depth ratio y/D. */
export function partFull(d: number, depthRatio: number): { area: number; hydraulicRadius: number } {
  const y = Math.max(1e-6, Math.min(1, depthRatio));
  if (y >= 1) return { area: (Math.PI * d * d) / 4, hydraulicRadius: d / 4 };
  const theta = 2 * Math.acos(1 - 2 * y);
  const area = ((d * d) / 8) * (theta - Math.sin(theta));
  const wetted = (d * theta) / 2;
  return { area, hydraulicRadius: area / wetted };
}

/** Manning's equation (US units): Q = (1.486 / n) A R^(2/3) S^(1/2), Q gpm for an inside diameter in inches, slope as ft per ft. */
export function manningGpm(idIn: number, slope: number, n: number, depthRatio: number): { gpm: number; velocityFps: number } {
  if (idIn <= 0 || slope <= 0) return { gpm: 0, velocityFps: 0 };
  const { area, hydraulicRadius } = partFull(idIn / 12, depthRatio);
  const v = (1.486 / n) * hydraulicRadius ** (2 / 3) * Math.sqrt(slope);
  return { gpm: v * area * 448.831, velocityFps: v };
}

/** Velocity at a flow, by solving Manning for the depth (bisection on y/D up to full). */
export function manningVelocityAt(gpm: number, idIn: number, slope: number, n: number): { velocityFps: number; depthRatio: number } {
  if (gpm <= 0 || slope <= 0) return { velocityFps: 0, depthRatio: 0 };
  const full = manningGpm(idIn, slope, n, 0.94);
  if (gpm >= full.gpm) return { velocityFps: full.velocityFps, depthRatio: 1 };
  let lo = 1e-4;
  let hi = 0.94;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (manningGpm(idIn, slope, n, mid).gpm < gpm) lo = mid;
    else hi = mid;
  }
  const y = (lo + hi) / 2;
  return { velocityFps: manningGpm(idIn, slope, n, y).velocityFps, depthRatio: y };
}

/** Wyly-Eaton annular-flow stack capacity: Q = 27.8 r^(5/3) D^(8/3) gpm, r the fraction of the bore the water sheet fills (7/24 typical). */
export function stackCapacityGpm(idIn: number, fill = 7 / 24): number {
  return 27.8 * fill ** (5 / 3) * idIn ** (8 / 3);
}

/** Spitzglass low-pressure equation solved for drop, in. w.c.: h = S L Q² (1 + 3.6/d + 0.03 d) / (3550² d⁵); Q cfh, L ft, d in. */
export function spitzglassDropInWc(cfh: number, lengthFt: number, idIn: number, specificGravity: number): number {
  if (cfh <= 0 || lengthFt <= 0 || idIn <= 0) return 0;
  return (specificGravity * lengthFt * cfh * cfh * (1 + 3.6 / idIn + 0.03 * idIn)) / (3550 ** 2 * idIn ** 5);
}

/** Mueller low-pressure equation solved for drop, in. w.c.: Q = 2971 d^2.725 (h / L)^0.575 / S^0.425. */
export function muellerDropInWc(cfh: number, lengthFt: number, idIn: number, specificGravity: number): number {
  if (cfh <= 0 || lengthFt <= 0 || idIn <= 0) return 0;
  return lengthFt * ((cfh * specificGravity ** 0.425) / (2971 * idIn ** 2.725)) ** (1 / 0.575);
}

const IFGC_CR_Y = {
  natural: { cr: 0.6094, y: 0.9992 },
  propane: { cr: 1.2462, y: 0.991 },
} as const;
const ATM_PSIA = 14.7;

/**
 * IFGC 402.4 Equation 4-2 (high-pressure gas, >= 1.5 psi) solved for pressure
 * drop in in. w.c.:
 *   P1^2 - P2^2 = (Cr * L / Y) * (Q^0.381 / (18.93 * d))^(1 / 0.206)
 * where P1 = inletPsi + 14.7 psia, Q in cfh, L in ft, d inside diameter in inches.
 */
export function ifgcHighPressureDropInWc(cfh: number, lengthFt: number, idIn: number, inletPsi: number, gas: "natural" | "propane"): number {
  if (cfh <= 0 || lengthFt <= 0 || idIn <= 0) return 0;
  const { cr, y } = IFGC_CR_Y[gas];
  const p1 = Math.max(0, inletPsi) + ATM_PSIA;
  const term = cfh ** 0.381 / (18.93 * idIn);
  const deltaP2 = ((cr * lengthFt) / y) * term ** (1 / 0.206);
  if (deltaP2 >= p1 * p1) {
    // Exceeds full absolute inlet pressure: keep finite and strictly increasing.
    return (p1 + (deltaP2 - p1 * p1) / (2 * p1)) * IN_WC_PER_PSI;
  }
  const p2 = Math.sqrt(p1 * p1 - deltaP2);
  return (p1 - p2) * IN_WC_PER_PSI;
}

// ------------------------------------------------------------------ reports

export interface PipeWarning {
  readonly elementId: ElementId | null;
  readonly message: string;
}

interface ReportBase {
  readonly systemId: ElementId;
  readonly systemName: string;
  readonly rootId: ElementId | null;
  readonly rootLabel: string;
  readonly memberIds: readonly ElementId[];
  readonly warnings: readonly PipeWarning[];
  /** What the numbers rest on, in words, each "verify for permit work" where it is a built-in value. */
  readonly basis: readonly string[];
}

export interface WaterSegmentResult {
  readonly elementId: ElementId;
  readonly label: string;
  readonly fixtureUnits: number;
  readonly gpm: number;
  readonly idIn: number;
  readonly velocityFps: number;
  readonly frictionPsiPer100Ft: number;
  readonly lengthFt: number;
  readonly frictionPsi: number;
  readonly elevationPsi: number;
  readonly overVelocity: boolean;
}

export interface FittingLossResult {
  readonly elementId: ElementId;
  readonly label: string;
  readonly family: string | null;
  readonly paths: ReadonlyArray<{ readonly role: CoefficientQuery["role"]; readonly k: number; readonly equivalentLengthFt: number; readonly loss: number; readonly source: string; readonly verify: boolean }>;
}

export interface FixtureEnd {
  readonly elementId: ElementId;
  readonly label: string;
  readonly isFixture: boolean;
  /** psi for water, in. w.c. for gas (the report's `unit`). */
  readonly pressure: number;
  readonly elevationFt: number;
}

export interface WaterReport extends ReportBase {
  readonly kind: "water";
  readonly unit: "psi";
  readonly method: {
    readonly friction: "hazen_williams" | "darcy";
    readonly fittings: "k" | "equivalent_length";
    readonly demand: string;
    readonly demandCurve?: string;
    readonly demandCurveLabel?: string;
    readonly waterTempF: number;
  };
  readonly supplyPsi: number | null;
  /** World elevation of the system root (source / entry), ft above project zero. */
  readonly rootElevationFt: number;
  readonly segments: readonly WaterSegmentResult[];
  readonly fittings: readonly FittingLossResult[];
  /** Inline part device pressure drops (RPZ, water meter, PRV, softener, strainer). */
  readonly deviceLosses: readonly DeviceLossResult[];
  /** Inline device losses along the path to the critical fixture (psi). */
  readonly criticalDeviceLossPsi: number;
  readonly ends: readonly FixtureEnd[];
  readonly critical: FixtureEnd | null;
  readonly minFixturePsi: number | null;
  /** True / false against the required fixture pressure; null when either is unknown. */
  readonly pass: boolean | null;
  readonly totalFixtureUnits: number;
  readonly peakGpm: number;
  /** Populated when supply pressure was derived from municipal hydrant / service flow-test data. */
  readonly flowTest?: FlowTestSupplyResult;
  /** Populated for `domestic_hot_water_return` systems (loop flow, head loss, recirc pump & buffer tank duty). */
  readonly dhwr?: DhwrLoopSummary;
}

export interface DrainSegmentResult {
  readonly elementId: ElementId;
  readonly label: string;
  readonly role: "horizontal" | "stack";
  readonly fixtureUnits: number;
  readonly designGpm: number;
  readonly nominalIn: number;
  readonly slopeInPerFt: number | null;
  readonly capacityGpm: number;
  readonly utilisation: number;
  readonly velocityFps: number;
  readonly tableMaxDfu: number | null;
  readonly ok: boolean;
}

export interface DrainageReport extends ReportBase {
  readonly kind: "drainage";
  readonly segments: readonly DrainSegmentResult[];
  readonly totalFixtureUnits: number;
  readonly stacks: ReadonlyArray<{ readonly elementId: ElementId; readonly label: string; readonly fixtureUnits: number }>;
  readonly fillRatio: number;
  readonly pass: boolean;
}

export interface GasSegmentResult {
  readonly elementId: ElementId;
  readonly label: string;
  readonly mbh: number;
  readonly cfh: number;
  readonly idIn: number;
  readonly lengthFt: number;
  readonly dropInWc: number;
  /** Drop over the design length (the longest run) at this flow: what the longest-run method sizes on. */
  readonly designDropInWc: number;
  readonly ok: boolean;
}

export interface GasReport extends ReportBase {
  readonly kind: "gas";
  readonly unit: "in_wc";
  readonly equation: "spitzglass" | "mueller" | "ifgc_high_pressure";
  readonly specificGravity: number;
  readonly heatingValueBtuPerCf: number;
  readonly inletInWc: number;
  readonly allowableDropInWc: number;
  readonly sizing: "longest_run" | "actual_length" | "branch_length";
  readonly longestRunFt: number;
  readonly segments: readonly GasSegmentResult[];
  readonly fittings: readonly FittingLossResult[];
  readonly ends: readonly FixtureEnd[];
  readonly critical: FixtureEnd | null;
  readonly totalMbh: number;
  readonly pass: boolean;
  /** Present when regulators split the system: each zone is checked from its regulator's outlet against its own allowable drop. */
  readonly zones?: ReadonlyArray<{ readonly id: string; readonly label: string; readonly inletInWc: number; readonly allowableDropInWc: number; readonly longestFt: number; readonly totalMbh: number; readonly pass: boolean }>;
}

export interface NotCalculatedReport extends ReportBase {
  readonly kind: "not_calculated";
  readonly reason: string;
}

export type PipeSystemReport = WaterReport | DrainageReport | GasReport | NotCalculatedReport;

// ------------------------------------------------------------------ engine

/** The same load walk drives the report, diagram labels, and cache dependencies.
 * Keep the transient maps out of the public report and its serialized form. */
interface PipeAnalysis {
  readonly report: PipeSystemReport;
  readonly own?: PipeLoadWalk["own"];
  readonly alsoRead?: readonly ElementId[];
  readonly groupIds?: readonly string[];
}

export interface PipeHydraulicsOptions {
  /** The firm's design inputs and tables, under each system's own. */
  readonly firm?: PipeDesign;
  /** Firm coefficient tables and licensed databases, after the system's project table. */
  readonly sources?: readonly CoefficientSource[];
}

export class PipeHydraulicsEngine {
  private readonly cache = new Map<string, { readonly system: MepSystem; readonly members: ReadonlyArray<readonly [ElementId, BimElement | undefined]>; readonly report: PipeSystemReport }>();
  private readonly anchors = new Map<string, ElementId>();
  readonly stats = { computed: 0, reused: 0, scans: 0 };

  constructor(private readonly options: PipeHydraulicsOptions = {}) {}

  report(model: ModelState, systemId: string, hint?: string): PipeSystemReport | null {
    const elements = model.elements;
    const system = elements[systemId];
    if (system?.kind !== "mep_system") return null;
    const cached = this.cache.get(systemId);
    const hinted = hint ? elements[hint] : undefined;
    const grew = hinted && (hinted.kind === "run_segment" || hinted.kind === "run_fitting") && hinted.systemId === systemId && cached && !cached.members.some(([id]) => id === hint);
    if (cached && cached.system === system && !grew && cached.members.every(([id, el]) => elements[id] === el)) {
      this.stats.reused += 1;
      return cached.report;
    }
    const anchor = this.anchorFor(elements, systemId, hint);
    const { report, alsoRead, groupIds } = computePipeReport(elements, system, anchor, this.options);
    this.stats.computed += 1;
    // Parts the walk read (fixtures) are members too: a fixture's new load changes the report.
    // So do the load points on the far side of a water heater it read, and the group records a typical's count came from
    // (kept even while a built-in group has no record yet, so making it a typical is seen).
    const memberIds = [...report.memberIds, ...(alsoRead ?? [])];
    const groupReads = new Set<string>(groupIds ?? []);
    this.cache.set(systemId, { system, members: memberIds.map((id) => [id, elements[id]] as const).filter(([id, el]) => el !== undefined || groupReads.has(id)), report });
    if (report.memberIds[0]) this.anchors.set(systemId, report.memberIds[0]);
    return report;
  }

  private anchorFor(elements: Elements, systemId: string, hint?: string): ElementId | null {
    const isMember = (id: string | undefined) => {
      const el = id ? elements[id] : undefined;
      return (el?.kind === "run_segment" || el?.kind === "run_fitting") && el.systemId === systemId;
    };
    if (hint && isMember(hint)) return hint as ElementId;
    const known = this.anchors.get(systemId);
    if (known && isMember(known)) return known;
    const system = elements[systemId];
    const entry = system?.kind === "mep_system" ? system.entryId : undefined;
    if (entry && isMember(entry)) return entry;
    this.stats.scans += 1;
    for (const id in elements) {
      const el = elements[id];
      if ((el?.kind === "run_segment" || el?.kind === "run_fitting") && el.systemId === systemId) return el.id;
    }
    return null;
  }
}

export function pipeSystemReport(model: ModelState, systemId: string, options: PipeHydraulicsOptions & { readonly hint?: string } = {}): PipeSystemReport | null {
  return new PipeHydraulicsEngine(options).report(model, systemId, options.hint);
}

/** The same report from the elements alone (live diagrams read it while drawing a view); `anchor` picks which connected piece of the system. */
export function pipeSystemReportOf(elements: Elements, systemId: string, options: PipeHydraulicsOptions = {}, anchor?: ElementId): PipeSystemReport | null {
  return pipeSystemAnalysisOf(elements, systemId, options, anchor)?.report ?? null;
}

/** Read a component's report and its per-node quantities without a second fixture lookup. */
export function pipeSystemAnalysisOf(elements: Elements, systemId: string, options: PipeHydraulicsOptions = {}, anchor?: ElementId): PipeAnalysis | null {
  const system = elements[systemId];
  if (system?.kind !== "mep_system") return null;
  const start = anchor ?? (system.entryId && elements[system.entryId] ? system.entryId : (elementsOfKind(elements, "run_segment", "run_fitting").find((el) => el.systemId === systemId)?.id ?? null));
  return computePipeReport(elements, system, start, options);
}

function base(system: MepSystem, rootId: ElementId | null, rootLabel: string, memberIds: readonly ElementId[], warnings: PipeWarning[], basis: string[]): ReportBase {
  return { systemId: system.id, systemName: system.name, rootId, rootLabel, memberIds, warnings, basis };
}

const r = (v: number, d = 3) => Math.round(v * 10 ** d) / 10 ** d;

function labelOf(elements: Elements, n: RunGraphNode): string {
  const el = elements[idOf(n)];
  if (el?.kind === "part") return partLabelOf(elements, el);
  if (el?.kind === "run_segment" || el?.kind === "run_fitting") return runLabel(elements, el);
  return n;
}

function computePipeReport(elements: Elements, system: MepSystem, anchor: ElementId | null, options: PipeHydraulicsOptions): PipeAnalysis {
  const service = serviceOf(system.systemKind);
  const warnings: PipeWarning[] = [];
  const design = mergePipeDesign(options.firm, system.design?.pipe);
  if (system.domain !== "pipe") return { report: { kind: "not_calculated", reason: `${system.name} is ${system.domain}; this report covers pipe systems`, ...base(system, null, "", [], warnings, []) } };
  if (service === null || service === "vent") {
    return { report: { kind: "not_calculated", reason: service === "vent" ? `${system.name} is vent piping; it carries no flow; Pipe sizing below sizes it on the fixture units it vents and its developed length` : `${system.name} isn't a water, drainage or gas system`, ...base(system, null, "", [], warnings, []) } };
  }
  if (!anchor) return { report: { kind: "not_calculated", reason: `${system.name} has no pipe routed yet`, ...base(system, null, "", [], warnings, []) } };
  const lw = pipeLoadWalk(elements, system, anchor, design, warnings);
  const { memberIds, root, walk, load, points } = lw;
  const rootEl = elements[idOf(root)];
  const rootId = (rootEl?.id ?? null) as ElementId | null;
  const rootLabel = labelOf(elements, root);
  for (const id of memberIds) {
    const el = elements[id];
    if (el?.kind === "run_segment" && el.size.shape === "pipe") {
      const issue = pipeSizeIssue(el.size);
      if (issue) warnings.push({ elementId: el.id, message: `${issue}; nominal size used for its bore` });
    }
  }
  const b = (basis: string[]) => base(system, rootId, rootLabel, memberIds, warnings, basis);
  const report = service === "drainage" ? drainage(elements, system, walk, load, design, b) : pressureWalk(elements, system, walk, load, design, service, options, warnings, b, service === "water" ? fixtureFlowCeilings(elements, lw) : null);
  return { report, own: lw.own, alsoRead: points.alsoRead as ElementId[], groupIds: lw.groupIds };
}

/** One pipe system walked for loads: its tree from the source (else the outfall or entry), and what every node carries. */
export interface PipeLoadWalk {
  readonly nodes: readonly RunGraphNode[];
  readonly memberIds: readonly ElementId[];
  readonly root: RunGraphNode;
  readonly walk: Walk;
  /** Each node's own load (load points, fixtures, heater inlets). */
  readonly own: ReadonlyMap<RunGraphNode, number>;
  /** What each node carries: its own plus everything below it. */
  readonly load: ReadonlyMap<RunGraphNode, number>;
  readonly points: ReturnType<typeof loadPointLoads>;
  /** The groups the walk's elements are in: a typical's count (its group record) changes the totals. Also in `points.alsoRead`. */
  readonly groupIds: readonly string[];
}

const { findFixtureRow } = ipcTables;

/** The most water supply fixture units one fixture carries in the code's fixture tables (a public flushometer water closet). */
export const SINGLE_FIXTURE_MAX_WSFU = 10;

/** What a fixture node is called: a part's fixture type name, or a load point's connection type ("Water closet"). */
export function fixtureNameOf(elements: Elements, n: RunGraphNode): string | null {
  const el = elements[n];
  if (el?.kind === "load_point") {
    const attached = el.attachedPartId ? elements[el.attachedPartId] : undefined;
    const type = attached?.kind === "part" ? elements[attached.typeId] : undefined;
    if (type?.kind === "part_type") return type.definition.familyName;
    return connectionTypeOf(elements, el.connectionType)?.description ?? null;
  }
  if (!n.includes("#")) return null;
  const part = elements[idOf(n)];
  if (part?.kind !== "part") return null;
  const type = elements[part.typeId];
  return type?.kind === "part_type" ? type.definition.familyName : null;
}

/**
 * The most each node of a water walk can carry: every fixture it serves running at once, each at its
 * IPC Table 604.3 flow by fixture name, else its own units on the Hunter-style fit. A demand curve reads a
 * building's probable demand; on a branch serving a few fixtures that reading is more than they can draw,
 * so the branch carries their sum instead. A node whose own load is more than one fixture has and isn't a
 * named fixture (a heater's hot side, a whole kitchen on one point) has no ceiling (infinite).
 * `plumbing.size_system` sizes on this and `plumbing.pipe_system` checks velocity on it, so the two agree.
 */
export function fixtureFlowCeilings(elements: Elements, lw: Pick<PipeLoadWalk, "walk" | "own">): Map<RunGraphNode, number> {
  const most = new Map<RunGraphNode, number>();
  for (let i = lw.walk.order.length - 1; i >= 0; i--) {
    const n = lw.walk.order[i];
    if (n === undefined) continue;
    const own = lw.own.get(n) ?? 0;
    const name = own > 0 ? fixtureNameOf(elements, n) : null;
    const row = name ? findFixtureRow(ipcTables.TABLE_604_3, name) : null;
    // A heater's cold inlet carries its hot side, sized on the curve as the hot side is (#288); more units than any one
    // fixture has is a lump (a whole kitchen on one point). Neither has a ceiling below the curve.
    const mine = own > 0 && isHeaterInletNode(elements, n) ? Number.POSITIVE_INFINITY : own > SINGLE_FIXTURE_MAX_WSFU && !row ? Number.POSITIVE_INFINITY : own > 0 ? (row?.gpm ?? hunterStyleGpm(own)) : 0;
    most.set(
      n,
      mine +
        (lw.walk.children.get(n) ?? []).reduce((sum, k) => {
          const child = most.get(k) ?? 0;
          const factor = typicalEdgeFactor(elements, k, n);
          return sum + (factor === 1 ? child : child * factor);
        }, 0),
    );
  }
  return most;
}

/** A coupled equipment's cold inlet (a water heater's): it carries the whole hot side it feeds, not one fixture. */
function isHeaterInletNode(elements: Elements, n: RunGraphNode): boolean {
  const hash = n.indexOf("#");
  if (hash < 0) return false;
  const part = elements[n.slice(0, hash) as keyof Elements];
  return part?.kind === "part" && isHeaterInlet(elements, part, n.slice(hash + 1));
}

/** A pipe's design flow: the curve's reading, held to what its fixtures can draw at once when that is less. */
export function branchCappedFlow(curveGpm: number, ceilingGpm: number): number {
  return ceilingGpm > 0 && ceilingGpm < curveGpm ? ceilingGpm : curveGpm;
}

const NON_CONSUMING_STARTER_CODES: ReadonlySet<string> = new Set([
  "ET",
  "MTR",
  "RPZ",
  "DCVA",
  "PVB",
  "PRV",
  "RP",
  "BP",
  "BT",
  "WS",
  "TMV",
  "CN",
  "FCO",
  "WCO",
  "CO",
  "VTR",
  "GR",
  "ST",
  "GM",
  "GI",
]);

const NON_CONSUMING_TEXT_RE =
  /\b(expansion[- ]?tank|thermal[- ]?expansion|water[- ]?meter|gas[- ]?meter|backflow|reduced[- ]?pressure[- ]?zone|rpz|dcva|double[- ]?check|pvb|vacuum[- ]?breaker|prv|pressure[- ]?reduc\w*|recirc\w*[- ]?pump|circulat\w*[- ]?pump|booster[- ]?pump|buffer[- ]?tank|strainer|valve|shutoff|shut[- ]?off|check[- ]?valve|balancing|gauge|thermometer|arrestor|hammer[- ]?arrestor|air[- ]?separator|sediment[- ]?trap|drip[- ]?leg|cleanout|neutralizer|water[- ]?softener|softener|mixing[- ]?valve|regulator|vent[- ]?through[- ]?roof|vtr|service[- ]?entry)\b/i;

const NON_CONSUMING_MARK_RE = /^(ET|MTR|RPZ|DCVA|PVB|PRV|RP|BP|BT|TMV|WS|CN|FCO|WCO|CO|VTR|GR|ST|GM|GI|WHA|BV|CV|GV|SOV|STR)(?:[-_\s]|\d|$)/i;

function partStarterCode(elements: Elements, part: PartInstance): string {
  const type = elements[part.typeId];
  if (type?.kind !== "part_type") return "";
  const raw = paramValue(type.definition, part.values, "default_connection_type") ?? type.definition.typeValues.default_connection_type;
  return typeof raw === "string" ? raw.trim().toUpperCase() : "";
}

function isWaterMeterPart(elements: Elements, part: PartInstance): boolean {
  const type = elements[part.typeId];
  if (type?.kind !== "part_type") return false;
  const src = paramValue(type.definition, part.values, "plumbing_source");
  if (src === "water_meter") return true;
  if (partStarterCode(elements, part) === "MTR") return true;
  if (/water[-_]?meter/i.test(part.typeId) || /\bwater[- ]?meter\b/i.test(`${type.definition.familyName} ${type.definition.typeName}`)) return true;
  return /^MTR(?:[-_\s]|\d|$)/i.test(part.mark.trim());
}

function isWaterBackflowOrServicePart(elements: Elements, part: PartInstance): boolean {
  const type = elements[part.typeId];
  if (type?.kind !== "part_type") return false;
  const starter = partStarterCode(elements, part);
  if (starter === "RPZ" || starter === "DCVA" || starter === "PVB" || starter === "PRV" || starter === "BP") return true;
  const text = `${part.typeId} ${type.definition.familyName} ${type.definition.typeName}`;
  return /\b(backflow|reduced[- ]?pressure[- ]?zone|rpz|dcva|double[- ]?check|pvb|vacuum[- ]?breaker|service[- ]?entry|water[- ]?service|booster[- ]?pump)\b/i.test(text);
}

/**
 * Inline or branch-mounted non-consuming plumbing accessories (expansion tanks,
 * water meters, backflow preventers, PRVs, recirc/booster pumps, buffer tanks,
 * valves, strainers, arrestors, cleanouts, regulators, sediment traps) that
 * never draw fixture units and should not emit missing-WSFU/DFU/gas-input warnings.
 */
export function isNonConsumingPlumbingAccessory(elements: Elements, part: PartInstance, connectorId?: string): boolean {
  if (connectorId !== undefined && connectorRoleOf(elements, part, connectorId) !== "load") return true;
  if (isWaterMeterPart(elements, part) || isWaterBackflowOrServicePart(elements, part)) return true;
  const type = elements[part.typeId];
  if (type?.kind !== "part_type") return false;
  const def = type.definition;
  if (paramValue(def, part.values, "expansion_tank") === true || paramValue(def, part.values, "non_consuming") === true) return true;
  const starter = partStarterCode(elements, part);
  if (NON_CONSUMING_STARTER_CODES.has(starter)) return true;
  // Never misclassify actual load-bearing plumbing fixtures or storm/sewage drain equipment.
  if (starter === "RD" || starter === "ORD" || starter === "SP" || starter === "TP") return false;
  if (def.category === "plumbing_fixture") {
    return /\b(expansion[- ]?tank|thermal[- ]?expansion|water[- ]?meter|backflow|rpz|dcva|pvb)\b/i.test(`${def.familyName} ${def.typeName}`);
  }
  const text = `${part.typeId} ${def.familyName} ${def.typeName}`;
  if (NON_CONSUMING_TEXT_RE.test(text)) return true;
  if (def.category === "pipe_accessory" && NON_CONSUMING_MARK_RE.test(part.mark.trim())) return true;
  return false;
}

/** Pick the root source node of a domestic water or DHWR walk without mistaking a coupler's cold inlet or inline accessory for the source. */
function waterSourceNode(elements: Elements, nodes: readonly RunGraphNode[], system: MepSystem): RunGraphNode | undefined {
  const partNodes = nodes.filter((n) => n.includes("#"));
  const preferOutOn = (predicate: (p: PartInstance) => boolean): RunGraphNode | undefined => {
    const matches = partNodes.filter((n) => {
      const p = elements[idOf(n)];
      return p?.kind === "part" && predicate(p);
    });
    if (matches.length === 0) return undefined;
    const out = matches.find((n) => {
      const hash = n.indexOf("#");
      const p = elements[n.slice(0, hash)];
      if (p?.kind !== "part") return false;
      const type = elements[p.typeId];
      if (type?.kind !== "part_type") return false;
      const portId = n.slice(hash + 1);
      const c = type.definition.connectors.find((x) => x.id === portId);
      return c?.flowDirection === "out" || portId === "out" || portId === "hw";
    });
    return out ?? matches[0];
  };

  if (system.systemKind === "domestic_hot_water_return") {
    const pumpOut = partNodes.find((n) => {
      const hash = n.indexOf("#");
      const p = elements[n.slice(0, hash)];
      if (p?.kind !== "part" || !isRecircPumpPart(elements, p)) return false;
      const type = elements[p.typeId];
      if (type?.kind !== "part_type") return false;
      const c = type.definition.connectors.find((x) => x.id === n.slice(hash + 1));
      return c?.flowDirection === "out";
    });
    if (pumpOut) return pumpOut;
    const hwrPort = partNodes.find((n) => {
      const hash = n.indexOf("#");
      const p = elements[n.slice(0, hash)];
      if (p?.kind !== "part") return false;
      const type = elements[p.typeId];
      if (type?.kind !== "part_type") return false;
      const portId = n.slice(hash + 1);
      const c = type.definition.connectors.find((x) => x.id === portId);
      return c?.systemKind === "domestic_hot_water_return" && (connectorRoleOf(elements, p, portId) === "source" || isHeaterInlet(elements, p, "cw") || type.definition.category === "mechanical_equipment");
    });
    if (hwrPort) return hwrPort;
  }
  // Priority 1: coupling outlet (e.g., water heater / boiler / heat exchanger hot outlet on DHW).
  const couplingOut = partNodes.find((n) => {
    const hash = n.indexOf("#");
    const p = elements[n.slice(0, hash)];
    return p?.kind === "part" && isCouplingOutlet(elements, p, n.slice(hash + 1));
  });
  if (couplingOut) return couplingOut;
  // Priority 1b (DHW): water heater hot outlet even when its part type lacks an explicit network coupling row.
  if (system.systemKind === "domestic_hot_water") {
    const whHotOut = partNodes.find((n) => {
      const hash = n.indexOf("#");
      const p = elements[n.slice(0, hash)];
      if (p?.kind !== "part") return false;
      const type = elements[p.typeId];
      if (type?.kind !== "part_type") return false;
      const isWh =
        paramValue(type.definition, p.values, "heater_kind") !== undefined ||
        paramValue(type.definition, p.values, "plumbing_source") === "water_heater" ||
        /\bwater[- ]?heater\b/i.test(`${type.definition.familyName} ${type.definition.typeName}`);
      if (!isWh) return false;
      const portId = n.slice(hash + 1);
      const c = type.definition.connectors.find((x) => x.id === portId);
      return c?.systemKind === "domestic_hot_water" && (c.flowDirection === "out" || portId === "hw" || portId === "out");
    });
    if (whHotOut) return whHotOut;
  }
  // Priority 2: water meter (MTR-* / water-meter*), even when piped inline between street main and building service.
  const meterOut = preferOutOn((p) => isWaterMeterPart(elements, p));
  if (meterOut) return meterOut;
  // Priority 3: terminal supply part connector (flowDirection "out" whose other ports on this system are not in `nodes`, e.g., a service stub).
  const partNodesByPart = new Map<string, number>();
  for (const n of partNodes) {
    const pId = idOf(n);
    partNodesByPart.set(pId, (partNodesByPart.get(pId) ?? 0) + 1);
  }
  const terminalOut = partNodes.find((n) => {
    const hash = n.indexOf("#");
    const pId = n.slice(0, hash);
    if ((partNodesByPart.get(pId) ?? 0) > 1) return false;
    const p = elements[pId];
    if (p?.kind !== "part" || isHeaterInlet(elements, p, n.slice(hash + 1))) return false;
    const type = elements[p.typeId];
    if (type?.kind !== "part_type") return false;
    const c = type.definition.connectors.find((x) => x.id === n.slice(hash + 1));
    return c?.flowDirection === "out";
  });
  if (terminalOut) return terminalOut;
  // Priority 4: general source node, excluding any coupler's cold inlet (e.g. a mechanical_equipment boiler on cold water).
  const generalSource = partNodes.find((n) => {
    const hash = n.indexOf("#");
    const p = elements[n.slice(0, hash)];
    if (p?.kind === "part" && isHeaterInlet(elements, p, n.slice(hash + 1))) return false;
    return isSourceNode(elements, n);
  });
  if (generalSource) return generalSource;
  // Priority 5: backflow preventer / service entry (RPZ, DCVA, PVB, PRV, booster pump) when no meter or kernel source exists.
  return preferOutOn((p) => isWaterBackflowOrServicePart(elements, p));
}

/**
 * The walk the pipe report, the "Carries…" line and the network engine
 * (load-points/engine.ts) all share, so they never disagree.
 */
export function pipeLoadWalk(elements: Elements, system: MepSystem, anchor: ElementId, design: PipeDesign, warnings: PipeWarning[]): PipeLoadWalk {
  const service = serviceOf(system.systemKind);
  if (service === null || service === "vent") throw new Error(`${system.name} carries no load to walk (${system.systemKind})`);
  const nodes = component(elements, anchor);
  const memberIds = [...new Set(nodes.map(idOf))].filter((id) => elements[id] !== undefined) as ElementId[];
  // Root: the source (meter, heater) for water and gas; the lowest open end or outfall for drainage.
  const sourceNode = service === "gas" ? gasSourceNode(elements, nodes, design) : service === "water" ? waterSourceNode(elements, nodes, system) : nodes.find((n) => isSourceNode(elements, n));
  let root: RunGraphNode | undefined = sourceNode;
  if (!root && service === "drainage") root = gravityOutfallNode(elements, nodes);
  if (!root) {
    root = system.entryId && nodes.includes(system.entryId) ? system.entryId : nodes.find((n) => !n.includes("#")) ?? anchor;
    warnings.push({ elementId: null, message: service === "drainage" ? `No outfall found; flows are counted towards ${labelOf(elements, root)}` : `No ${service === "gas" ? "meter" : "water source"} is connected to ${system.name}; pressures are counted from ${labelOf(elements, root)}` });
  }
  const walk = tree(elements, nodes, root);
  // Loads below every node: load points first (their attached fixtures don't count twice), then fixtures.
  const points = loadPointLoads(elements, walk, system.systemKind, (n) => runNeighbours(elements, n));
  const own = new Map<RunGraphNode, number>(points.own);
  const isDhwr = system.systemKind === "domestic_hot_water_return";
  const quantity = primaryQuantity(system.systemKind);
  for (const id of points.loadPointIds) {
    const lp = elements[id];
    if (lp?.kind !== "load_point") continue;
    if (isDhwr) {
      const q = loadPointQuantities(elements, lp);
      if (typeof q.gpm_fixed === "number") {
        own.set(id, q.gpm_fixed);
        continue;
      }
    }
    // Warn only when nothing says the value: a connection type that sets 0 means "none here".
    if (quantity && loadPointQuantities(elements, lp)[quantity] === undefined) warnings.push({ elementId: lp.id, message: `${loadPointLabel(elements, lp)} has no ${quantity ? QUANTITIES[quantity].label.toLowerCase() : "load"}; set it on the point or its connection type` });
  }
  for (const n of walk.order) {
    if (!n.includes("#") || n === root) continue;
    const p = elements[idOf(n)];
    // Attached to a load point (the point counts), or a water heater's inlet (it carries its hot side).
    if (p?.kind !== "part" || points.attachedParts.has(p.id) || points.own.has(n)) continue;
    // Inline pass-through parts (regulators, RPZs, meters, PRVs, strainers, pumps) carry downstream flow rather than acting as fixtures.
    if ((walk.children.get(n) ?? []).length > 0) continue;
    if (isDhwr) {
      const dhwrGpm = dhwrPartFlowGpm(elements, p, n.slice(n.indexOf("#") + 1));
      if (dhwrGpm !== null) own.set(n, (own.get(n) ?? 0) + dhwrGpm);
      continue;
    }
    const connectorId = n.slice(n.indexOf("#") + 1);
    const gasIn = service === "gas" ? gasInputOf(elements, p, connectorId, design) : null;
    const l = gasIn ? { value: gasIn.mbh, found: gasIn.found } : fixtureLoad(elements, p, connectorId, service, system.systemKind, design);
    if (!l.found && !isNonConsumingPlumbingAccessory(elements, p, connectorId)) {
      warnings.push({ elementId: p.id, message: `${partLabelOf(elements, p)} has no ${service === "water" ? "water supply fixture units" : service === "drainage" ? "drainage fixture units" : "gas input"}; add it to the fixture table or the part type` });
    }
    own.set(n, (own.get(n) ?? 0) + l.value);
  }
  // Fixture units are additive; demand (gpm, cfh) is taken from each node's total, never by adding the children's demands.
  // A typical unit's branch counts once per instance where it joins pipe outside the unit (F6).
  const load = accumulateBelow(walk.order, (n) => walk.children.get(n) ?? [], (n) => own.get(n), sumMonoid, (c, p, t) => {
    const k = typicalEdgeFactor(elements, c, p);
    return k === 1 ? t : t * k;
  });
  // The group records the walk's factors read: a typical's copies changing changes every total.
  const groups = new Set<string>();
  for (const n of nodes) {
    const g = elements[idOf(n)]?.groupId;
    if (g) groups.add(g);
  }
  const groupIds = [...groups].sort();
  const withGroups = groups.size === 0 ? points : { ...points, alsoRead: [...points.alsoRead, ...groupIds.filter((g) => !points.alsoRead.includes(g))] };
  return { nodes, memberIds, root, walk, own, load, points: withGroups, groupIds };
}

// ------------------------------------------------------------------ drainage

function drainage(elements: Elements, system: MepSystem, walk: Walk, load: ReadonlyMap<RunGraphNode, number>, design: PipeDesign, b: (basis: string[]) => ReportBase): DrainageReport {
  const fill = design.fillRatio ?? PIPE_DESIGN_DEFAULTS.fillRatio;
  const storm = system.systemKind === "storm";
  const flowTable = design.drainFlowTable?.map((p) => ({ x: p.dfu, y: p.gpm })) ?? [];
  const toGpm = (dfu: number) => (storm ? dfu : (flowTable.length > 0 ? interpolateTable(flowTable, dfu) : null) ?? hunterStyleGpm(dfu));
  const basis = [
    storm ? "Storm loads are read as gpm from each drain" : flowTable.length > 0 ? "Design flow from the firm/project DFU-to-gpm table" : `Design flow from drainage fixture units by a Hunter-curve-style fit (Q = 1.47 DFU^0.735 gpm), ${VERIFY}`,
    `Horizontal capacity by Manning's equation, circular pipe flowing ${Math.round(fill * 100)}% full at its slope; n by material, ${VERIFY}`,
    `Stack capacity by the Wyly-Eaton annular-flow equation at 7/24 fill, ${VERIFY}`,
    design.capacityTable && design.capacityTable.length > 0 ? "DFU limits from the firm/project capacity table" : "No DFU capacity table entered: compare fixture units with the adopted code's tables",
  ];
  const segments: DrainSegmentResult[] = [];
  const stacks: Array<{ elementId: ElementId; label: string; fixtureUnits: number }> = [];
  let total = 0;
  for (const n of walk.order) {
    const el = elements[n];
    if (el?.kind !== "run_segment" || el.size.shape !== "pipe") continue;
    const dfu = load.get(n) ?? 0;
    total = Math.max(total, dfu);
    const spec = specOfSize(el.size);
    const idIn = pipeDims(el.size).idMm / IN;
    const nMan = design.manningN ?? spec?.manningN ?? 0.012;
    const vertical = isVerticalLeg(sub3(el.end, el.start));
    const q = toGpm(dfu);
    const nominal = nominalInOf(el.size);
    const label = runLabel(elements, el);
    let capacity = 0;
    let velocity = 0;
    let slope: number | null = null;
    if (vertical) {
      capacity = stackCapacityGpm(idIn);
      stacks.push({ elementId: el.id, label, fixtureUnits: dfu });
    } else {
      slope = slopeInPerFt(el);
      const s = slope / 12;
      capacity = manningGpm(idIn, s, nMan, fill).gpm;
      velocity = manningVelocityAt(q, idIn, s, nMan).velocityFps;
    }
    const table = design.capacityTable ?? [];
    const rows = table.filter((t) => Math.abs(t.nominalIn - nominal) < 1e-3 && (vertical ? t.inPerFt === undefined : t.inPerFt !== undefined && slope !== null && slopeMeets(el, t.inPerFt)));
    const tableMax = rows.length > 0 ? Math.max(...rows.map((t) => t.maxDfu)) : null;
    const utilisation = capacity > 0 ? q / capacity : q > 0 ? Number.POSITIVE_INFINITY : 0;
    const ok = (capacity > 0 || q === 0) && utilisation <= 1 + 1e-9 && (tableMax === null || dfu <= tableMax);
    segments.push({ elementId: el.id, label, role: vertical ? "stack" : "horizontal", fixtureUnits: r(dfu, 2), designGpm: r(q, 2), nominalIn: nominal, slopeInPerFt: slope === null ? null : r(slope, 4), capacityGpm: r(capacity, 2), utilisation: r(utilisation, 3), velocityFps: r(velocity, 2), tableMaxDfu: tableMax, ok });
  }
  const report = b(basis);
  const warnings = report.warnings as PipeWarning[];
  for (const s of segments) {
    if (!s.ok) {
      warnings.push({
        elementId: s.elementId,
        message:
          s.tableMaxDfu !== null && s.fixtureUnits > s.tableMaxDfu
            ? `The ${s.label} carries ${s.fixtureUnits} DFU; the capacity table allows ${s.tableMaxDfu} at this size and slope`
            : s.role === "horizontal" && (s.slopeInPerFt ?? 0) <= 0
              ? `The ${s.label} is level, so it has no gravity capacity`
              : `The ${s.label} needs ${s.designGpm} gpm and carries ${s.capacityGpm} gpm ${s.role === "stack" ? "as a stack" : `at ${Math.round(100 * (design.fillRatio ?? PIPE_DESIGN_DEFAULTS.fillRatio))}% full`}; go up a size${s.role === "horizontal" ? " or steepen it" : ""}`,
      });
    } else if (s.role === "horizontal" && s.designGpm > 0 && s.velocityFps < 2) {
      warnings.push({ elementId: s.elementId, message: `The ${s.label} runs ${s.velocityFps} ft/s at its design flow, under the 2 ft/s usually wanted to scour solids (${VERIFY})` });
    }
  }
  return { kind: "drainage", ...report, segments, totalFixtureUnits: r(total, 2), stacks, fillRatio: fill, pass: segments.every((s) => s.ok) };
}

// ------------------------------------------------------------------ water and gas (a pressure walk from the source)

interface Context {
  readonly design: PipeDesign;
  readonly service: "water" | "gas";
  readonly sources: readonly CoefficientSource[];
  readonly hot: boolean;
  readonly tempF: number;
  readonly rho: number;
  readonly friction: "hazen_williams" | "darcy";
  readonly fittings: "k" | "equivalent_length";
  readonly toFlow: (load: number) => number;
  readonly gas: "natural" | "propane";
  readonly gasS: number;
  readonly gasHv: number;
  readonly gasEq: "spitzglass" | "mueller";
}

function boreOf(size: RunSize): { idMm: number; roughnessMm: number; c: number } {
  if (size.shape !== "pipe") return { idMm: 0, roughnessMm: 0.05, c: 130 };
  const spec = specOfSize(size);
  return { idMm: pipeDims(size).idMm, roughnessMm: spec?.roughnessMm ?? 0.05, c: spec?.hazenWilliamsC ?? 130 };
}

/** Loss along a length of pipe at a flow: psi (water) or in. w.c. (gas). Uses IFGC Equation 4-2 for gas zones >= 1.5 psi. */
function pipeLoss(ctx: Context, size: RunSize, flow: number, lengthFt: number, zoneInletInWc?: number): { loss: number; ratePer100: number; velocityFps: number } {
  const bore = boreOf(size);
  const idIn = bore.idMm / IN;
  const area = (Math.PI * (bore.idMm / 1000) ** 2) / 4;
  if (ctx.service === "gas") {
    const highPressure = zoneInletInWc !== undefined && zoneInletInWc >= HIGH_PRESSURE_IN_WC - 1e-3;
    const inletPsi = highPressure ? zoneInletInWc / IN_WC_PER_PSI : 0;
    const drop = highPressure
      ? ifgcHighPressureDropInWc(flow, Math.max(lengthFt, 0), idIn, inletPsi, ctx.gas)
      : ctx.gasEq === "mueller"
        ? muellerDropInWc(flow, Math.max(lengthFt, 0), idIn, ctx.gasS)
        : spitzglassDropInWc(flow, Math.max(lengthFt, 0), idIn, ctx.gasS);
    const per100 = highPressure
      ? ifgcHighPressureDropInWc(flow, 100, idIn, inletPsi, ctx.gas)
      : ctx.gasEq === "mueller"
        ? muellerDropInWc(flow, 100, idIn, ctx.gasS)
        : spitzglassDropInWc(flow, 100, idIn, ctx.gasS);
    const v = area > 0 ? (flow * 0.0283168) / 3600 / area / 0.3048 : 0;
    return { loss: drop, ratePer100: per100, velocityFps: v };
  }
  const rate = ctx.friction === "darcy" ? darcyWaterPsiPer100Ft(flow, bore.idMm, bore.roughnessMm, ctx.tempF) : hazenWilliamsPsiPer100Ft(flow, ctx.design.hazenC ?? bore.c, idIn);
  const v = area > 0 ? flow / GPM_PER_M3S / area / 0.3048 : 0;
  return { loss: (rate * lengthFt) / 100, ratePer100: rate, velocityFps: v };
}

/** K x velocity head (water, psi) or the K's equivalent length at the pipe's rate (gas, in. w.c.; water with the equivalent-length method). */
function fittingLoss(ctx: Context, k: number, size: RunSize, flow: number, zoneInletInWc?: number): { loss: number; equivalentLengthFt: number } {
  const bore = boreOf(size);
  const fT = turbulentFrictionFactor(bore.roughnessMm, bore.idMm);
  const leFt = fT > 0 ? ((k / fT) * bore.idMm) / MM_PER_FT : 0;
  if (ctx.service === "gas" || ctx.fittings === "equivalent_length") return { loss: pipeLoss(ctx, size, flow, leFt, zoneInletInWc).loss, equivalentLengthFt: leFt };
  const area = (Math.PI * (bore.idMm / 1000) ** 2) / 4;
  const v = area > 0 ? flow / GPM_PER_M3S / area : 0;
  return { loss: (k * ctx.rho * v * v) / 2 / PA_PER_PSI, equivalentLengthFt: leFt };
}

function coefficient(ctx: Context, system: MepSystem, rf: ResolvedFitting, f: RunFitting, role: CoefficientQuery["role"], size: RunSize, areaRatio = 1, expanding = false): CoefficientValue | null {
  const bore = boreOf(size);
  const q: CoefficientQuery = {
    family: rf.family,
    params: rf.params,
    role,
    angleDeg: f.angleDeg ?? 90,
    rOverW: 1,
    aspectRatio: 1,
    areaRatio,
    expanding,
    includedAngleDeg: 30,
    velocityRatio: 1,
    diverging: true,
    turbulentFrictionFactor: turbulentFrictionFactor(bore.roughnessMm, bore.idMm),
  };
  const sources = [...(system.coefficientTable ? [tableSource(system.coefficientTable)] : []), ...ctx.sources];
  return resolveCoefficient(q, sources, f.coefficientOverride);
}

function pressureWalk(
  elements: Elements,
  system: MepSystem,
  walk: Walk,
  load: ReadonlyMap<RunGraphNode, number>,
  design: PipeDesign,
  service: "water" | "gas",
  options: PipeHydraulicsOptions,
  warnings: PipeWarning[],
  b: (basis: string[]) => ReportBase,
  /** What each node's fixtures can draw at once (`fixtureFlowCeilings`); null for gas. */
  ceilings: ReadonlyMap<RunGraphNode, number> | null,
): WaterReport | GasReport {
  const isDhwr = system.systemKind === "domestic_hot_water_return";
  const hot = system.systemKind === "domestic_hot_water" || isDhwr;
  const tempF = design.waterTempF ?? (hot ? PIPE_DESIGN_DEFAULTS.hotWaterTempF : PIPE_DESIGN_DEFAULTS.waterTempF);
  const gpmLoads = design.demandMethod === "flow_is_gpm" || isDhwr || system.systemKind === "hydronic_supply" || system.systemKind === "hydronic_return";
  const table = design.demandTable?.map((p) => ({ x: p.fu, y: p.gpm })) ?? [];
  const demandMethod = gpmLoads ? "flow_is_gpm" : design.demandMethod ?? PIPE_DESIGN_DEFAULTS.demandMethod;
  const projectSettings = projectPlumbingSettings(elements);
  const selectedCurveId = design.demandCurve ?? projectSettings?.demandCurve ?? null;
  const curveTable = !gpmLoads && table.length === 0 && isAshraeCurveId(selectedCurveId) ? ASHRAE_CURVE_POINTS[selectedCurveId] : null;
  const effectiveCurveLabel = curveTable
    ? (demandCurveLabelOf(selectedCurveId) ?? selectedCurveId!)
    : demandCurveLabelOf(selectedCurveId);
  if (demandMethod === "table" && table.length === 0 && !curveTable) warnings.push({ elementId: null, message: `${system.name} is set to use the demand table, but it is empty; the Hunter-curve-style fit is used instead (${VERIFY})` });
  const gasProps = gasProperties(design);
  const gasHv = gasProps.heatingValueBtuPerCf;
  const ctx: Context = {
    design,
    service,
    sources: options.sources ?? [],
    hot,
    tempF,
    rho: waterDensity(tempF),
    friction: design.frictionMethod ?? PIPE_DESIGN_DEFAULTS.frictionMethod,
    fittings: design.fittingMethod ?? PIPE_DESIGN_DEFAULTS.fittingMethod,
    toFlow: (l: number) =>
      service === "gas"
        ? (l * 1000) / gasHv
        : demandMethod === "flow_is_gpm"
          ? l
          : demandMethod === "table" && table.length > 0
            ? (interpolateTable(table, l) ?? 0)
            : curveTable
              ? (interpolateTable(curveTable, l) ?? 0)
              : hunterStyleGpm(l),
    gas: gasProps.gas,
    gasS: gasProps.specificGravity,
    gasHv,
    gasEq: design.gasEquation ?? PIPE_DESIGN_DEFAULTS.gasEquation,
  };
  // A small branch carries what its fixtures can draw at once when the curve reads more, as plumbing.size_system sizes it.
  const capFlows = service === "water" && !isDhwr && demandMethod !== "flow_is_gpm" && ceilings !== null;
  let branchCapped = 0;
  const ceilingOf = (n: RunGraphNode): number => (capFlows ? (ceilings?.get(n) ?? Number.POSITIVE_INFINITY) : Number.POSITIVE_INFINITY);
  const flowOf = (units: number, ceiling: number): number => {
    const curve = ctx.toFlow(units);
    return capFlows ? branchCappedFlow(curve, ceiling) : curve;
  };
  const rootZ = (() => {
    const el = elements[idOf(walk.root)];
    if (el?.kind === "run_segment") return runHeightMm(elements, el.levelId, el.start.z);
    if (el?.kind === "run_fitting") return runHeightMm(elements, el.levelId, el.position.z);
    const first = walk.children.get(walk.root)?.[0];
    const firstEl = first ? elements[idOf(first)] : undefined;
    if (firstEl?.kind === "run_segment") {
      const link = idOf(walk.root);
      const localZ = firstEl.links.start?.elementId === link ? firstEl.start.z : firstEl.end.z;
      return runHeightMm(elements, firstEl.levelId, localZ);
    }
    if (firstEl?.kind === "run_fitting") return runHeightMm(elements, firstEl.levelId, firstEl.position.z);
    if (el?.kind === "part") return runHeightMm(elements, el.levelId, el.offsetMm);
    return 0;
  })();
  const rootElevationFt = rootZ / MM_PER_FT;

  const nodePositionOn = (els: Elements, seg: RunSegment, n: RunGraphNode | null, total: number): number => {
    if (n === null) return 0;
    const el = els[idOf(n)];
    if (el?.kind === "load_point" && el.host?.elementId === seg.id) {
      return el.host.port === "end" ? total : 0;
    }
    return positionOn(els, seg, n, total);
  };

  // DHWR loop flow setup: explicit GPM (design, load point, or recirc pump) or steady-state heat loss / ΔT.
  const dhwrDesign = isDhwr ? resolveDhwrDesign(elements, system, design) : null;
  let dhwrLoopGpm = 0;
  let dhwrFlowBasis: "explicit_gpm" | "heat_loss_delta_t" = "explicit_gpm";
  let dhwrPipeLossBtuh = 0;
  let dhwrBufferTank = null as DhwrBufferTankMetadata | null;
  let dhwrPumpPart: PartInstance | null = null;
  let dhwrLoopLengthFt = 0;
  let dhwrSupplyIncludedFt = 0;
  const dhwrDeltaTF = dhwrDesign?.deltaTF ?? DHWR_DEFAULT_DELTA_T_F;
  const dhwrAmbientF = dhwrDesign?.ambientTempF ?? DHWR_DEFAULT_AMBIENT_TEMP_F;
  if (isDhwr && dhwrDesign) {
    const walkParts: PartInstance[] = [];
    const seenParts = new Set<string>();
    const walkSegs: RunSegment[] = [];
    for (const n of walk.order) {
      const el = elements[idOf(n)];
      if (el?.kind === "run_segment" && el.size.shape === "pipe") walkSegs.push(el);
      else if (el?.kind === "part" && !seenParts.has(el.id)) {
        seenParts.add(el.id);
        walkParts.push(el);
      }
    }
    dhwrPumpPart = extractRecircPumpPart(elements, walkParts);
    dhwrBufferTank = extractBufferTankMetadata(elements, walkParts, dhwrDesign);
    dhwrLoopLengthFt = walkSegs.reduce((sum, s) => sum + len3(sub3(s.end, s.start)) / MM_PER_FT, 0);
    const returnPipeLossBtuh = walkSegs.reduce((sum, s) => sum + pipeSegmentHeatLossBtuh(s, tempF, dhwrAmbientF, dhwrDesign.heatLossBtuhPerFt), 0);
    if (dhwrDesign.heatLossBtuh !== undefined) {
      dhwrPipeLossBtuh = dhwrDesign.heatLossBtuh;
      dhwrSupplyIncludedFt = dhwrDesign.supplyLoopLengthFt ?? 0;
    } else if (dhwrDesign.supplyLoopLengthFt !== undefined && dhwrLoopLengthFt > 0) {
      dhwrSupplyIncludedFt = dhwrDesign.supplyLoopLengthFt;
      const avgPerFt = returnPipeLossBtuh / dhwrLoopLengthFt;
      dhwrPipeLossBtuh = returnPipeLossBtuh + dhwrSupplyIncludedFt * avgPerFt;
    } else {
      dhwrPipeLossBtuh = returnPipeLossBtuh;
    }
    const totalHeatLossBtuh = dhwrPipeLossBtuh + (dhwrBufferTank?.standbyLossBtuh ?? 0);
    const walkedRoot = load.get(walk.root) ?? 0;
    const pumpExplicit = dhwrPumpPart ? dhwrPartFlowGpm(elements, dhwrPumpPart) : null;
    if (dhwrDesign.designFlowGpm !== undefined && dhwrDesign.designFlowGpm > 0) {
      dhwrLoopGpm = dhwrDesign.designFlowGpm;
      dhwrFlowBasis = "explicit_gpm";
    } else if (walkedRoot > 0) {
      dhwrLoopGpm = walkedRoot;
      dhwrFlowBasis = "explicit_gpm";
    } else if (pumpExplicit !== null && pumpExplicit > 0 && dhwrDesign.heatLossBtuh === undefined && dhwrDesign.heatLossBtuhPerFt === undefined && dhwrDesign.deltaTF === undefined) {
      dhwrLoopGpm = pumpExplicit;
      dhwrFlowBasis = "explicit_gpm";
    } else if (totalHeatLossBtuh > 0) {
      dhwrLoopGpm = totalHeatLossBtuh / (500 * dhwrDeltaTF);
      dhwrFlowBasis = "heat_loss_delta_t";
    }
  }
  const effectiveLoad = (n: RunGraphNode): number => {
    const raw = load.get(n) ?? 0;
    return isDhwr && dhwrLoopGpm > 0 ? Math.max(raw, dhwrLoopGpm) : raw;
  };
  /** What child `k` draws through its parent `p`: a typical unit's load counts once per instance where it joins pipe outside the unit, as in pipeLoadWalk. */
  const exitLoad = (k: RunGraphNode, p: RunGraphNode): number => {
    const factor = typicalEdgeFactor(elements, k, p);
    const raw = (load.get(k) ?? 0) * factor;
    return isDhwr && dhwrLoopGpm > 0 ? Math.max(raw, dhwrLoopGpm) : raw;
  };

  // Water supply pressure: hydrant/service flow test curve at peak GPM when provided, else system supplyPressurePsi.
  const peakAtRoot = flowOf(effectiveLoad(walk.root), ceilingOf(walk.root));
  const waterFlowTest = service === "water" && !isDhwr ? resolveWaterFlowTest(elements, system, design) : null;
  const flowTestResult = waterFlowTest ? flowTestSupplyPsi(waterFlowTest, peakAtRoot, rootElevationFt) : undefined;
  if (flowTestResult?.extrapolated) {
    warnings.push({ elementId: null, message: `Design flow (${r(peakAtRoot, 1)} gpm) exceeds flow-test rate (${flowTestResult.testGpm} gpm); supply pressure is extrapolated on the N^1.85 curve` });
  }
  const resolvedSupplyPsi = flowTestResult ? flowTestResult.availableAtDesignPsi : design.supplyPressurePsi;

  // Pressure (psi for water, in. w.c. for gas) at the outlet of each node; where a hosted child starts.
  const at = new Map<RunGraphNode, number>();
  const childStart = new Map<RunGraphNode, number>();
  const lengthTo = new Map<RunGraphNode, number>();
  const childLength = new Map<RunGraphNode, number>();
  const zAt = new Map<RunGraphNode, number>();
  const childZ = new Map<RunGraphNode, number>();
  const zoneInletAt = new Map<RunGraphNode, number>();
  const childZoneInlet = new Map<RunGraphNode, number>();
  const deviceLossTo = new Map<RunGraphNode, number>();
  const childDeviceLoss = new Map<RunGraphNode, number>();
  const segs: WaterSegmentResult[] = [];
  const gasSegs: Array<Omit<GasSegmentResult, "designDropInWc" | "ok">> = [];
  const fits: FittingLossResult[] = [];
  const deviceLosses: DeviceLossResult[] = [];
  const endDeviceLoss = new Map<string, number>();
  const ends: FixtureEnd[] = [];
  const mainPaths = new Map<ElementId, { k: number; loss: number; le: number; source: string; verify: boolean }>();
  const rootInletInWc = design.inletPressureInWc ?? PIPE_DESIGN_DEFAULTS.inletPressureInWc;
  const supply = service === "gas" ? rootInletInWc : resolvedSupplyPsi !== undefined ? resolvedSupplyPsi - (design.fixedLossesPsi ?? 0) : 0;
  // Static head per mm of rise: psi for water; gas is too light to count at these heights.
  const headPerMm = service === "gas" ? 0 : (ctx.rho * G) / 1000 / PA_PER_PSI;

  for (const n of walk.order) {
    const parentNode = walk.parent.get(n) ?? null;
    const start = n === walk.root ? supply : (childStart.get(n) ?? at.get(parentNode ?? "") ?? supply);
    const len0 = n === walk.root ? 0 : (childLength.get(n) ?? lengthTo.get(parentNode ?? "") ?? 0);
    const z0 = n === walk.root ? rootZ : (childZ.get(n) ?? zAt.get(parentNode ?? "") ?? rootZ);
    const zoneIn0 = n === walk.root ? rootInletInWc : (childZoneInlet.get(n) ?? zoneInletAt.get(parentNode ?? "") ?? rootInletInWc);
    const devLoss0 = n === walk.root ? 0 : (childDeviceLoss.get(n) ?? deviceLossTo.get(parentNode ?? "") ?? 0);
    const el = elements[idOf(n)];
    const kids = walk.children.get(n) ?? [];
    if (!el) continue;
    if (el.kind === "load_point") {
      at.set(n, start);
      lengthTo.set(n, len0);
      zAt.set(n, z0);
      zoneInletAt.set(n, zoneIn0);
      deviceLossTo.set(n, devLoss0);
      ends.push({ elementId: el.id, label: loadPointLabel(elements, el), isFixture: true, pressure: start, elevationFt: z0 / MM_PER_FT });
      endDeviceLoss.set(el.id, devLoss0);
      continue;
    }
    if (el.kind === "part") {
      const throughPart = kids.some((k) => k.includes("#") && idOf(k) === el.id);
      const reg = service === "gas" && throughPart ? regulatorSettings(elements, el) : null;
      if (reg) {
        at.set(n, Math.min(start, reg.outletInWc));
        lengthTo.set(n, len0);
        zAt.set(n, z0);
        zoneInletAt.set(n, reg.outletInWc);
        deviceLossTo.set(n, devLoss0);
        continue;
      }
      let p = start;
      let devLoss = devLoss0;
      if (service === "water" && (throughPart || n === walk.root)) {
        const flow = flowOf(effectiveLoad(n), ceilingOf(n));
        const drop = evaluateDevicePressureDrop(elements, el, flow);
        if (drop) {
          p -= drop.lossPsi;
          devLoss += drop.lossPsi;
          deviceLosses.push({ elementId: el.id, label: partLabelOf(elements, el), flowGpm: r(flow, 3), lossPsi: r(drop.lossPsi, 4), basis: drop.basis, extrapolated: drop.extrapolated });
          if (drop.extrapolated) warnings.push({ elementId: el.id, message: `${partLabelOf(elements, el)}: flow (${r(flow, 1)} gpm) is outside its pressure-drop curve; drop held at curve end` });
        }
      }
      at.set(n, p);
      lengthTo.set(n, len0);
      zAt.set(n, z0);
      zoneInletAt.set(n, zoneIn0);
      deviceLossTo.set(n, devLoss);
      if (n !== walk.root && kids.length === 0) {
        ends.push({ elementId: el.id, label: partLabelOf(elements, el), isFixture: !isNonConsumingPlumbingAccessory(elements, el), pressure: p, elevationFt: z0 / MM_PER_FT });
        endDeviceLoss.set(el.id, devLoss);
      }
      continue;
    }
    if (el.kind === "run_segment") {
      const seg = el;
      const total = len3(sub3(seg.end, seg.start));
      const axis = segmentAxis(seg);
      const entry = nodePositionOn(elements, seg, parentNode, total);
      const segStartZ = runHeightMm(elements, seg.levelId, seg.start.z);
      const entryWorldZ = total > 0 ? segStartZ + entry * axis.z : segStartZ;
      const stepDz = n === walk.root ? 0 : entryWorldZ - z0;
      const segEntryStart = start - stepDz * headPerMm;
      const exits = kids.map((k) => ({ k, s: nodePositionOn(elements, seg, k, total), q: exitLoad(k, n) }));
      let friction = 0;
      let firstFlow = 0;
      let firstRate = 0;
      let firstV = 0;
      let elevation = stepDz * headPerMm;
      let lastZoneIn = zoneIn0;
      if (exits.length === 0) {
        const flow = flowOf(effectiveLoad(n), ceilingOf(n));
        const lenFt = total / MM_PER_FT;
        if (flow > 0 && lenFt > 0) {
          const run = pipeLoss(ctx, seg.size, flow, lenFt, zoneIn0);
          friction += run.loss;
          firstFlow = flow;
          firstRate = run.ratePer100;
          firstV = run.velocityFps;
        }
        const deadDz = (entry === 0 ? total : -entry) * axis.z;
        elevation += deadDz * headPerMm;
      }
      for (const forward of [true, false]) {
        const side = exits.filter((e) => (entry < total && e.s >= entry) === forward).sort((a, c) => (forward ? a.s - c.s : c.s - a.s));
        let remaining = side.reduce((sum, e) => sum + e.q, 0);
        if (isDhwr && dhwrLoopGpm > 0 && side.length > 0 && remaining === 0) remaining = dhwrLoopGpm;
        let pos = entry;
        let p = segEntryStart;
        let len = len0;
        let z = entryWorldZ;
        let zoneIn = zoneIn0;
        // ceilingFrom[i]: what the fixtures beyond the i-th exit on this side can draw at once (with typical multiplicity across group edges).
        const edgeCeiling = (k: RunGraphNode): number => {
          const c = ceilingOf(k);
          const factor = typicalEdgeFactor(elements, k, n);
          return factor === 1 ? c : c * factor;
        };
        const ceilingFrom = side.map((_, i) => side.slice(i).reduce((sum, e) => sum + edgeCeiling(e.k), 0));
        for (const [i, e] of side.entries()) {
          const lenMm = Math.abs(e.s - pos);
          const flow = isDhwr && dhwrLoopGpm > 0 ? ctx.toFlow(Math.max(remaining, dhwrLoopGpm)) : flowOf(remaining, ceilingFrom[i] ?? Number.POSITIVE_INFINITY);
          const run = pipeLoss(ctx, seg.size, flow, lenMm / MM_PER_FT, zoneIn);
          const dz = (e.s - pos) * axis.z;
          if (firstFlow === 0 && flow > 0) {
            firstFlow = flow;
            firstRate = run.ratePer100;
            firstV = run.velocityFps;
          }
          p -= run.loss + dz * headPerMm;
          friction += run.loss;
          elevation += dz * headPerMm;
          len += lenMm / MM_PER_FT;
          z += dz;
          pos = e.s;
          childStart.set(e.k, p);
          childLength.set(e.k, len);
          childZ.set(e.k, z);
          childZoneInlet.set(e.k, zoneIn);
          childDeviceLoss.set(e.k, devLoss0);
          const hosted = elements[idOf(e.k)];
          if (hosted?.kind !== "run_fitting" || hosted.host?.segmentId !== seg.id) {
            remaining = Math.max(0, remaining - e.q);
            continue;
          }
          const rf = resolveFitting(system, hosted);
          if (!rf) {
            remaining = Math.max(0, remaining - e.q);
            continue;
          }
          if (hosted.fittingType === "accessory") {
            const reg = service === "gas" ? regulatorSettings(elements, hosted) : null;
            if (reg) {
              // A regulator holds its outlet setting downstream (it cannot raise a pressure that has already fallen below it).
              p = Math.min(p, reg.outletInWc);
              zoneIn = reg.outletInWc;
              lastZoneIn = zoneIn;
              childStart.set(e.k, p);
              childZoneInlet.set(e.k, zoneIn);
              remaining = Math.max(0, remaining - e.q);
              continue;
            }
            // Inline: everything still beyond pays its loss.
            const v = coefficient(ctx, system, rf, hosted, "body", seg.size);
            if (v) {
              const fl = fittingLoss(ctx, v.c, seg.size, flowOf(remaining, ceilingFrom[i] ?? Number.POSITIVE_INFINITY), zoneIn);
              p -= fl.loss;
              len += fl.equivalentLengthFt;
              fits.push({ elementId: hosted.id, label: runLabel(elements, hosted), family: rf.family.name, paths: [{ role: "body", k: r(v.c, 4), equivalentLengthFt: r(fl.equivalentLengthFt, 2), loss: r(fl.loss, 5), source: v.sourceLabel, verify: v.verify }] });
            }
            remaining = Math.max(0, remaining - e.q);
            continue;
          }
          const beyond = Math.max(0, remaining - e.q);
          remaining = beyond;
          if (beyond <= 0) continue;
          const v = coefficient(ctx, system, rf, hosted, "main", seg.size);
          if (!v) continue;
          const fl = fittingLoss(ctx, v.c, seg.size, flowOf(beyond, ceilingFrom[i + 1] ?? 0), zoneIn);
          mainPaths.set(hosted.id, { k: v.c, loss: fl.loss, le: fl.equivalentLengthFt, source: v.sourceLabel, verify: v.verify });
          p -= fl.loss;
          len += fl.equivalentLengthFt;
        }
      }
      const lengthFt = total / MM_PER_FT;
      const label = runLabel(elements, seg);
      const idIn = boreOf(seg.size).idMm / IN;
      if (service === "gas") {
        gasSegs.push({ elementId: seg.id, label, mbh: r(load.get(n) ?? 0, 2), cfh: r(firstFlow || ctx.toFlow(load.get(n) ?? 0), 2), idIn: r(idIn, 4), lengthFt: r(lengthFt, 2), dropInWc: r(friction, 5) });
      } else {
        const codeRules = resolvePlumbingCodeRulesFromEntry(projectPlumbingSettings(elements));
        const maxV = isDhwr
          ? (dhwrDesign?.maxVelocityFps ?? design.maxVelocityFps ?? codeRules.water.maxDhwrVelocityFps)
          : (design.maxVelocityFps ?? (hot ? codeRules.water.maxHotVelocityFps : codeRules.water.maxColdVelocityFps));
        const flow = firstFlow || flowOf(effectiveLoad(n), ceilingOf(n));
        if (capFlows && flow < ctx.toFlow(effectiveLoad(n)) - 1e-9) branchCapped += 1;
        const run = pipeLoss(ctx, seg.size, flow, 1);
        const v = firstV || run.velocityFps;
        segs.push({
          elementId: seg.id,
          label,
          fixtureUnits: r(effectiveLoad(n), 2),
          gpm: r(flow, 3),
          idIn: r(idIn, 4),
          velocityFps: r(v, 3),
          frictionPsiPer100Ft: r(firstRate || run.ratePer100, 4),
          lengthFt: r(lengthFt, 2),
          frictionPsi: r(friction, 4),
          elevationPsi: r(elevation, 4),
          overVelocity: v > maxV + 1e-9,
        });
        if (v > maxV + 1e-9) warnings.push({ elementId: seg.id, message: `The ${label} runs ${r(v, 2)} ft/s, over the ${maxV} ft/s limit${design.maxVelocityFps === undefined ? ` (typical, ${VERIFY})` : ""}; go up a size` });
      }
      const far = exits.find((e) => e.s === (entry === 0 ? total : 0));
      const farWorldZ = far ? (childZ.get(far.k) ?? (segStartZ + (entry === 0 ? total : 0) * axis.z)) : (segStartZ + (entry === 0 ? total : 0) * axis.z);
      at.set(n, far ? (childStart.get(far.k) ?? start - friction) : start - friction - elevation);
      lengthTo.set(n, far ? (childLength.get(far.k) ?? len0 + lengthFt) : len0 + lengthFt);
      zAt.set(n, farWorldZ);
      zoneInletAt.set(n, lastZoneIn);
      deviceLossTo.set(n, devLoss0);
      if (kids.length === 0) {
        ends.push({ elementId: seg.id, label: `open end of ${label}`, isFixture: false, pressure: at.get(n) ?? start, elevationFt: farWorldZ / MM_PER_FT });
        endDeviceLoss.set(seg.id, devLoss0);
      }
      continue;
    }
    if (el.kind !== "run_fitting") continue;
    const f = el;
    const rf = resolveFitting(system, f);
    let p = start;
    let len = len0;
    const fitZ = runHeightMm(elements, f.levelId, f.position.z);
    if (rf && f.fittingType !== "accessory") {
      const flow = flowOf(effectiveLoad(n), ceilingOf(n));
      const paths: Array<FittingLossResult["paths"][number]> = [];
      if (f.host) {
        const port = f.ports[0];
        const v = port ? coefficient(ctx, system, rf, f, "branch", port.size) : null;
        if (v && port) {
          const fl = fittingLoss(ctx, v.c, port.size, flow, zoneIn0);
          paths.push({ role: "branch", k: r(v.c, 4), equivalentLengthFt: r(fl.equivalentLengthFt, 2), loss: r(fl.loss, 5), source: v.sourceLabel, verify: v.verify });
          p -= fl.loss;
          len += fl.equivalentLengthFt;
        }
        const main = mainPaths.get(f.id);
        if (main) paths.push({ role: "main", k: r(main.k, 4), equivalentLengthFt: r(main.le, 2), loss: r(main.loss, 5), source: main.source, verify: main.verify });
      } else {
        const [pa, pb] = f.ports;
        const small = pa && pb && pb.size.shape === "pipe" && pa.size.shape === "pipe" ? (pa.size.nominalMm <= pb.size.nominalMm ? pa.size : pb.size) : pa?.size;
        const large = pa && pb && pb.size.shape === "pipe" && pa.size.shape === "pipe" ? (pa.size.nominalMm <= pb.size.nominalMm ? pb.size : pa.size) : pa?.size;
        if (small && large) {
          const ai = (boreOf(small).idMm / Math.max(1e-6, boreOf(large).idMm)) ** 2;
          const parentId = parentNode ? idOf(parentNode) : "";
          const inlet = pa?.link?.elementId === parentId ? pa : pb;
          const expanding = inlet ? inlet.size === small : false;
          const v = coefficient(ctx, system, rf, f, "body", small, ai, expanding);
          if (v) {
            const fl = fittingLoss(ctx, v.c, small, flow, zoneIn0);
            paths.push({ role: "body", k: r(v.c, 4), equivalentLengthFt: r(fl.equivalentLengthFt, 2), loss: r(fl.loss, 5), source: v.sourceLabel, verify: v.verify });
            p -= fl.loss;
            len += fl.equivalentLengthFt;
          }
        }
      }
      fits.push({ elementId: f.id, label: runLabel(elements, f), family: rf.family.name, paths });
    }
    at.set(n, p);
    lengthTo.set(n, len);
    zAt.set(n, Number.isFinite(fitZ) ? fitZ : z0);
    zoneInletAt.set(n, zoneIn0);
    deviceLossTo.set(n, devLoss0);
    if (kids.length === 0 && f.fittingType !== "accessory" && f.fittingType !== "cap") {
      ends.push({ elementId: f.id, label: `open end at ${runLabel(elements, f)}`, isFixture: false, pressure: p, elevationFt: z0 / MM_PER_FT });
      endDeviceLoss.set(f.id, devLoss0);
    }
  }
  const fixtures = ends.filter((e) => e.isFixture);
  const pool = fixtures.length > 0 ? fixtures : ends;
  const critical = [...pool].sort((a, c) => a.pressure - c.pressure)[0] ?? null;
  const rounded = (e: FixtureEnd): FixtureEnd => ({ ...e, pressure: r(e.pressure, 5), elevationFt: r(e.elevationFt, 2) });
  if (service === "gas") {
    // Developed length from source to each node's farthest downstream outlet (IFGC 402.4.2 branch length).
    const anyLoaded = [...load.values()].some((v) => v > 0);
    const farthest = new Map<RunGraphNode, number>();
    for (let i = walk.order.length - 1; i >= 0; i--) {
      const k = walk.order[i];
      if (!k) continue;
      const kids = walk.children.get(k) ?? [];
      let far = kids.length === 0 && (!anyLoaded || (load.get(k) ?? 0) > 0) ? (lengthTo.get(k) ?? 0) : 0;
      for (const c of kids) far = Math.max(far, farthest.get(c) ?? 0);
      farthest.set(k, far);
    }
    const longest = Math.max(0, ...[...lengthTo.entries()].filter(([k]) => (walk.children.get(k) ?? []).length === 0 && (!anyLoaded || (load.get(k) ?? 0) > 0)).map(([, v]) => v));
    const sizing = design.gasSizing ?? PIPE_DESIGN_DEFAULTS.gasSizing;
    const allowable = design.allowableDropInWc ?? PIPE_DESIGN_DEFAULTS.allowableDropInWc;
    const inlet = design.inletPressureInWc ?? PIPE_DESIGN_DEFAULTS.inletPressureInWc;
    const highPressure = inlet >= HIGH_PRESSURE_IN_WC - 1e-3;
    const network = gasNetwork({ elements }, system.id, { firm: design, ...(gasSegs[0] ? { anchor: gasSegs[0].elementId } : {}) });
    if (network && network.zones.length > 1) return zonedGasReport(elements, network, gasSegs, fits, ends.map(rounded), ctx, design, b, warnings, load.get(walk.root) ?? 0);
    const designLengths = new Map<ElementId, number>();
    const segments: GasSegmentResult[] = gasSegs.map((s) => {
      const el = elements[s.elementId];
      const size = el?.kind === "run_segment" ? el.size : null;
      const designLen =
        sizing === "longest_run"
          ? longest
          : sizing === "branch_length"
            ? (farthest.get(s.elementId) || longest)
            : s.lengthFt;
      designLengths.set(s.elementId, designLen);
      const designDrop = size ? pipeLoss(ctx, size, s.cfh, designLen, inlet).loss : 0;
      return { ...s, designDropInWc: r(designDrop, 5), ok: designDrop <= allowable + 1e-9 };
    });
    const worst = critical ? inlet - critical.pressure : 0;
    for (const s of segments) {
      if (!s.ok) {
        const dl = designLengths.get(s.elementId) ?? longest;
        const lenWords = sizing === "branch_length" ? `${r(dl, 1)} ft branch length` : sizing === "longest_run" ? `${r(dl, 1)} ft longest run` : `${r(dl, 1)} ft segment length`;
        warnings.push({ elementId: s.elementId, message: `The ${s.label} carries ${s.cfh} cfh; over the ${lenWords} it would drop ${r(s.designDropInWc, 3)} in. w.c., more than the ${allowable} in. allowed; go up a size` });
      }
    }
    if (worst > allowable + 1e-9 && critical) warnings.push({ elementId: critical.elementId, message: `${critical.label} sees ${r(worst, 3)} in. w.c. of drop from the meter, more than the ${allowable} in. allowed` });
    const totalMbh = load.get(walk.root) ?? 0;
    const eqWord = highPressure ? "IFGC 402.4 high-pressure (Equation 4-2)" : ctx.gasEq === "mueller" ? "Mueller" : "Spitzglass low-pressure";
    const basis = [
      `${eqWord} equation, gas specific gravity ${ctx.gasS}, ${gasHv} Btu/cf, ${VERIFY}`,
      `Fittings by equivalent length (typical L/D), ${VERIFY}`,
      sizing === "longest_run"
        ? `Each pipe checked at its own flow over the longest run's developed length (${r(longest, 1)} ft)`
        : sizing === "branch_length"
          ? "Each pipe checked at its own flow over the developed length from the source to its branch's farthest outlet (IFGC 402.4.2)"
          : "Each pipe checked over its own path length",
      ...(segments.some((s) => elements[s.elementId]?.kind === "run_segment" && (elements[s.elementId] as RunSegment).size.shape === "pipe" && ((elements[s.elementId] as RunSegment).size as { material: string }).material === "csst")
        ? ["CSST bores are placeholders: use the manufacturer's capacity tables for CSST"]
        : []),
    ];
    return {
      kind: "gas",
      unit: "in_wc",
      ...b(basis),
      equation: highPressure ? "ifgc_high_pressure" : ctx.gasEq,
      specificGravity: ctx.gasS,
      heatingValueBtuPerCf: gasHv,
      inletInWc: inlet,
      allowableDropInWc: allowable,
      sizing,
      longestRunFt: r(longest, 2),
      segments,
      fittings: fits,
      ends: ends.map(rounded),
      critical: critical ? rounded(critical) : null,
      totalMbh: r(totalMbh, 2),
      pass: segments.every((s) => s.ok) && worst <= allowable + 1e-9,
    };
  }
  const minPsi = design.minFixturePressurePsi ?? null;
  const supplyKnown = resolvedSupplyPsi !== undefined;
  if (!isDhwr && !supplyKnown) warnings.push({ elementId: null, message: `${system.name} has no supply pressure set, so fixture pressures are losses below 0 psi at the source; set the supply pressure to get pressures` });
  if (!isDhwr && minPsi === null) warnings.push({ elementId: null, message: "Set the pressure the critical fixture needs to get a pass or fail" });
  const peak = flowOf(effectiveLoad(walk.root), ceilingOf(walk.root));
  const criticalDeviceLoss = critical ? (endDeviceLoss.get(critical.elementId) ?? 0) : deviceLosses.reduce((sum, d) => sum + d.lossPsi, 0);

  let dhwrSummary: DhwrLoopSummary | undefined;
  if (isDhwr && dhwrDesign) {
    const segFrictionPsi = segs.reduce((sum, s) => sum + s.frictionPsi, 0);
    const fittingPsi = fits.reduce((sum, f) => sum + f.paths.reduce((ps, p) => ps + p.loss, 0), 0);
    const fitAllowPct = fits.length === 0 ? (dhwrDesign.fittingAllowancePct ?? DHWR_DEFAULT_FITTING_ALLOWANCE_PCT) : 0;
    const loopFrictionPsi = segFrictionPsi * (1 + fitAllowPct / 100) + fittingPsi;
    const devLossPsi = deviceLosses.reduce((sum, d) => sum + d.lossPsi, 0);
    const totalHeadPsi = loopFrictionPsi + devLossPsi;
    const totalHeadFt = totalHeadPsi / WATER_STATIC_PSI_PER_FT;
    const maxV = dhwrDesign.maxVelocityFps ?? design.maxVelocityFps ?? DHWR_DEFAULT_MAX_VELOCITY_FPS;
    const pump = buildDhwrPumpMetadata(elements, dhwrPumpPart, dhwrLoopGpm, totalHeadFt, dhwrDesign);
    if (pump && pump.meetsDuty === false) {
      warnings.push({ elementId: pump.elementId, message: `${pump.label} delivers ${pump.availableHeadAtDutyFt ?? pump.ratedHeadFt ?? 0} ft at ${r(dhwrLoopGpm, 2)} gpm, less than the ${r(totalHeadFt, 2)} ft DHWR loop head required` });
    }
    dhwrSummary = {
      flowBasis: dhwrFlowBasis,
      designFlowGpm: r(dhwrLoopGpm, 3),
      deltaTF: dhwrDeltaTF,
      waterTempF: tempF,
      ambientTempF: dhwrAmbientF,
      pipeHeatLossBtuh: r(dhwrPipeLossBtuh, 1),
      bufferTankLossBtuh: r(dhwrBufferTank?.standbyLossBtuh ?? 0, 1),
      totalHeatLossBtuh: r(dhwrPipeLossBtuh + (dhwrBufferTank?.standbyLossBtuh ?? 0), 1),
      loopLengthFt: r(dhwrLoopLengthFt, 2),
      supplyLengthIncludedFt: r(dhwrSupplyIncludedFt, 2),
      loopFrictionPsi: r(loopFrictionPsi, 4),
      deviceLossPsi: r(devLossPsi, 4),
      totalHeadPsi: r(totalHeadPsi, 4),
      totalHeadFt: r(totalHeadFt, 2),
      maxVelocityFps: maxV,
      pump,
      bufferTank: dhwrBufferTank,
    };
  }

  const basis = [
    ctx.friction === "darcy" ? `Darcy-Weisbach friction (Colebrook), water at ${tempF} °F, roughness by material, ${VERIFY}` : `Hazen-Williams friction, C by material${design.hazenC ? ` (system C ${design.hazenC})` : ""}, ${VERIFY}`,
    ctx.fittings === "k" ? `Fittings as K x velocity head, K = typical L/D x turbulent friction factor, ${VERIFY}` : `Fittings as equivalent lengths (typical L/D), ${VERIFY}`,
    isDhwr && dhwrSummary
      ? dhwrSummary.flowBasis === "heat_loss_delta_t"
        ? `DHWR loop flow from heat loss (${dhwrSummary.totalHeatLossBtuh} Btu/h) / (500 × ${dhwrSummary.deltaTF} °F ΔT) = ${dhwrSummary.designFlowGpm} gpm`
        : `DHWR loop flow ${dhwrSummary.designFlowGpm} gpm (explicit)`
      : demandMethod === "flow_is_gpm"
        ? "Loads read as gpm"
        : demandMethod === "table" && table.length > 0
          ? "Demand from the firm/project fixture-unit table"
          : curveTable
            ? `Demand from fixture units via ${effectiveCurveLabel}`
            : `Demand from fixture units by a Hunter-curve-style fit (Q = 1.47 FU^0.735 gpm), ${VERIFY}`,
    ...(flowTestResult
      ? [`Supply pressure ${flowTestResult.availableAtDesignPsi} psi at ${r(peak, 1)} gpm from hydrant/service flow test (${flowTestResult.staticPsi} psi static, ${flowTestResult.residualPsi} psi @ ${flowTestResult.testGpm} gpm, N^1.85 curve${flowTestResult.elevationAdjustPsi !== 0 ? `, ${flowTestResult.elevationAdjustPsi > 0 ? "+" : ""}${flowTestResult.elevationAdjustPsi} psi elevation adj` : ""})`]
      : []),
    ...(branchCapped > 0
      ? [`${branchCapped} small branch${branchCapped === 1 ? "" : "es"} carry what their fixtures draw at once (IPC Table 604.3 flow by fixture, else 1.47 FU^0.735 gpm, ${VERIFY}), not the curve's building-level reading, as Pipe sizing sizes them`]
      : []),
    ...(deviceLosses.length > 0 ? [`Inline device pressure drops applied (${deviceLosses.map((d) => `${d.label}: ${r(d.lossPsi, 2)} psi`).join(", ")})`] : []),
    "Static head from each fixture's height above the source",
  ];
  const dhwrPass = dhwrSummary ? segs.every((s) => !s.overVelocity) && (dhwrSummary.pump?.meetsDuty ?? true) : null;
  return {
    kind: "water",
    unit: "psi",
    ...b(basis),
    method: {
      friction: ctx.friction,
      fittings: ctx.fittings,
      demand: demandMethod,
      ...(selectedCurveId ? { demandCurve: selectedCurveId } : {}),
      ...(effectiveCurveLabel ? { demandCurveLabel: effectiveCurveLabel } : {}),
      waterTempF: tempF,
    },
    supplyPsi: supplyKnown ? r(resolvedSupplyPsi as number, 3) : null,
    rootElevationFt: r(rootElevationFt, 2),
    segments: segs,
    fittings: fits,
    deviceLosses,
    criticalDeviceLossPsi: r(criticalDeviceLoss, 4),
    ends: ends.map(rounded),
    critical: critical ? rounded(critical) : null,
    minFixturePsi: minPsi,
    pass: isDhwr ? dhwrPass : minPsi === null || !supplyKnown || !critical ? null : critical.pressure >= minPsi - 1e-9,
    totalFixtureUnits: r(effectiveLoad(walk.root), 2),
    peakGpm: r(peak, 3),
    ...(flowTestResult ? { flowTest: flowTestResult } : {}),
    ...(dhwrSummary ? { dhwr: dhwrSummary } : {}),
  };
}

/**
 * A gas system with regulators: each pipe is checked at its own flow over its
 * zone's longest length (or branch length in branch_length mode) against its
 * zone's allowable drop, using IFGC Equation 4-2 for high-pressure zones
 * (>= 1.5 psi) and Spitzglass/Mueller for low-pressure zones.
 */
function zonedGasReport(
  elements: Elements,
  network: GasNetwork,
  gasSegs: ReadonlyArray<Omit<GasSegmentResult, "designDropInWc" | "ok">>,
  fits: readonly FittingLossResult[],
  ends: readonly FixtureEnd[],
  ctx: Context,
  design: PipeDesign,
  b: (basis: string[]) => ReportBase,
  warnings: PipeWarning[],
  totalMbh: number,
): GasReport {
  const zoneById = new Map(network.zones.map((z) => [z.id, z]));
  const inZones = new Map<string, string[]>();
  for (const z of network.zones) for (const s of z.segments) if (s.elementId) inZones.set(s.elementId, [...new Set([...(inZones.get(s.elementId) ?? []), z.id])]);
  const zoneFail = new Set<string>();
  const segments: GasSegmentResult[] = gasSegs.map((s) => {
    const el = elements[s.elementId];
    const size = el?.kind === "run_segment" ? el.size : null;
    const zs = (inZones.get(s.elementId) ?? []).map((id) => zoneById.get(id)).filter((z): z is NonNullable<typeof z> => z !== undefined);
    if (!size || zs.length === 0) return { ...s, designDropInWc: 0, ok: true };
    const strict = [...zs].sort((a, c) => a.allowableDropInWc - c.allowableDropInWc)[0] ?? zs[0];
    if (!strict) return { ...s, designDropInWc: 0, ok: true };
    const length =
      network.method === "longest_length"
        ? strict.longestFt
        : (segmentBranchLengthFt(strict, s.elementId) ?? strict.longestFt);
    const drop = pipeLoss(ctx, size, s.cfh, length, strict.inletInWc).loss;
    const ok = drop <= strict.allowableDropInWc + 1e-9;
    if (!ok) {
      zoneFail.add(strict.id);
      const lenKind = network.method === "branch_length" ? `${r(length, 1)} ft branch length` : `${r(strict.longestFt, 1)} ft longest run`;
      warnings.push({ elementId: s.elementId, message: `The ${s.label} carries ${s.cfh} cfh; over ${strict.label}'s ${lenKind} it would drop ${r(drop, 3)} in. w.c., more than the ${strict.allowableDropInWc} in. allowed there; go up a size` });
    }
    return { ...s, designDropInWc: r(drop, 5), ok };
  });
  for (const a of network.appliances) {
    const z = zoneById.get(a.zoneId);
    const end = ends.find((e) => e.elementId === a.elementId);
    if (!z || !end) continue;
    const drop = z.inletInWc - end.pressure;
    if (drop > z.allowableDropInWc + 1e-9) {
      zoneFail.add(z.id);
      warnings.push({ elementId: a.elementId, message: `${a.label} sees ${r(drop, 3)} in. w.c. of drop from the start of ${z.label}, more than the ${z.allowableDropInWc} in. allowed` });
    }
  }
  for (const issue of network.issues) if (issue.severity === "error") warnings.push({ elementId: issue.elementId, message: issue.message });
  const high = network.zones.filter((z) => z.highPressure);
  const allHigh = high.length > 0 && high.length === network.zones.length;
  const basis = [
    `${allHigh ? "IFGC 402.4 high-pressure (Equation 4-2)" : ctx.gasEq === "mueller" ? "Mueller" : "Spitzglass low-pressure"} equation, gas specific gravity ${ctx.gasS}, ${ctx.gasHv} Btu/cf, ${VERIFY}`,
    `${network.zones.length} pressure zones split by regulators: each pipe is checked over its zone's ${network.method === "branch_length" ? "branch length (IFGC 402.4.2)" : "longest pipe length (from the regulator)"} against that zone's allowable drop, each appliance from its zone's start`,
    ...(high.length > 0 ? [`${high.map((z) => z.label).join(", ")} ${high.length === 1 ? "is" : "are"} at 1-1/2 psi or more, evaluated with the fuel gas code's high-pressure equation (IFGC Equation 4-2)`] : []),
  ];
  const source = zoneById.get("zone-source");
  const critical = [...ends.filter((e) => e.isFixture)].sort((a, c) => a.pressure - c.pressure)[0] ?? null;
  return {
    kind: "gas",
    unit: "in_wc",
    ...b(basis),
    equation: allHigh ? "ifgc_high_pressure" : ctx.gasEq,
    specificGravity: ctx.gasS,
    heatingValueBtuPerCf: ctx.gasHv,
    inletInWc: source?.inletInWc ?? design.inletPressureInWc ?? PIPE_DESIGN_DEFAULTS.inletPressureInWc,
    allowableDropInWc: source?.allowableDropInWc ?? design.allowableDropInWc ?? PIPE_DESIGN_DEFAULTS.allowableDropInWc,
    sizing: design.gasSizing ?? PIPE_DESIGN_DEFAULTS.gasSizing,
    longestRunFt: source?.longestFt ?? 0,
    segments,
    fittings: fits,
    ends,
    critical,
    totalMbh: r(totalMbh, 2),
    pass: zoneFail.size === 0 && !network.issues.some((i) => i.severity === "error"),
    zones: network.zones.map((z) => ({ id: z.id, label: z.label, inletInWc: z.inletInWc, allowableDropInWc: z.allowableDropInWc, longestFt: z.longestFt, totalMbh: z.totalMbh, pass: !zoneFail.has(z.id) })),
  };
}

/** The pipe walk helpers, for the gas zones (same tree as the reports). */
export { component as pipeComponent, tree as pipeWalkTree, idOf as pipeNodeId, positionOn as pipePositionOn };
export type { Walk as PipeWalk };

/** One element's numbers with its system's report: what a properties panel shows. */
export function elementHydraulics(engine: PipeHydraulicsEngine, model: ModelState, elementId: string): { report: PipeSystemReport; segment: WaterSegmentResult | DrainSegmentResult | GasSegmentResult | null; fitting: FittingLossResult | null } | null {
  const el = model.elements[elementId];
  if ((el?.kind !== "run_segment" && el?.kind !== "run_fitting") || el.domain !== "pipe") return null;
  const report = engine.report(model, el.systemId, el.id);
  if (!report) return null;
  if (report.kind === "not_calculated") return { report, segment: null, fitting: null };
  const segment = (report.segments as ReadonlyArray<WaterSegmentResult | DrainSegmentResult | GasSegmentResult>).find((s) => s.elementId === el.id) ?? null;
  const fitting = report.kind === "drainage" ? null : (report.fittings.find((f) => f.elementId === el.id) ?? null);
  return { report, segment, fitting };
}

