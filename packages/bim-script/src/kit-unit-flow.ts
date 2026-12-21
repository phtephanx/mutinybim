import {
  terminalFlowOf,
  type ScheduledFlowSource,
  type UnitFlowTerminal,
  type UnitFlowLoadPoint,
  elementsOfKind,
  isSourceConnector,
  partLabelOf,
  resolveConnectors,
  systemRules,
  type BimElement,
  type ModelState,
  type PartInstance,
} from "@permitzip/bim-kernel";
import { ScriptRunError } from "./context";

/**
 * Each unit's connected terminal flow beside its scheduled flow (idea 268).
 *
 * A unit here is a part connector the engine roots a system at (a source
 * connector: a heat pump's supply outlet, an air handler's). The report walks
 * the same joins the engine's flow walk follows (`runNeighbours`) out from
 * that connector and adds up the design flow of every load connector it
 * reaches. Nothing is guessed: a terminal with no flow is listed as unknown,
 * and the total is then only a lower bound.
 */

export type { ScheduledFlowSource, UnitFlowLoadPoint, UnitFlowTerminal } from "@permitzip/bim-kernel";

export interface UnitFlowRow {
  readonly unitId: string;
  readonly unitName: string;
  readonly connector: string;
  readonly systemKind: string;
  /** "CFM", "GPM"…, as the system's routing rules print flow; "" when they print none. */
  readonly flowUnit: string;
  readonly terminals: readonly UnitFlowTerminal[];
  /** Load points are separate from parts. A point replaces its attached part's demand. */
  readonly loadPoints: readonly UnitFlowLoadPoint[];
  /** The sum of the terminals’ and load points’ known flows. */
  readonly connectedFlow: number;
  /** Terminals or load points reached with no flow: while any are, `connectedFlow` is a lower bound. */
  readonly unknownTerminals: number;
  /** Other units' source connectors on the same joined runs (the engine roots the system at only one of them). */
  readonly sharedWith: readonly string[];
  readonly scheduledFlow: number | null;
  readonly scheduledFrom: ScheduledFlowSource;
  /** connectedFlow − scheduledFlow; null when either is unknown. */
  readonly difference: number | null;
  readonly state: "matches" | "over" | "under" | "unknown";
  /** One line to print beside the unit, e.g. "HP-1 supply air: 2000 CFM from 4 terminals, scheduled 2000 CFM (connector): matches". */
  readonly line: string;
}

export interface UnitFlowsOptions {
  /** Only these units (part id or mark). Absent: every part with a source connector that has a run joined to it. */
  readonly units?: readonly string[];
  /** Scheduled flows to compare against, by part id or mark (e.g. the mechanical schedule's), over what the unit declares. */
  readonly scheduled?: Readonly<Record<string, number>>;
  /** How far apart the two flows may be and still match, in the flow's own unit. Default 0.5. */
  readonly tolerance?: number;
}

export interface UnitFlowsReport {
  readonly units: readonly UnitFlowRow[];
  readonly summary: string;
}

const fmt = (n: number): string => String(Math.round(n * 1000) / 1000);

function unitRow(model: ModelState, unit: PartInstance, connector: string, connectorLabel: string | null, systemKind: string, options: UnitFlowsOptions): UnitFlowRow {
  const elements = model.elements;
  const schedule = options.scheduled;
  const given = schedule && Object.hasOwn(schedule, unit.id) ? schedule[unit.id]
    : schedule && unit.mark && Object.hasOwn(schedule, unit.mark) ? schedule[unit.mark] : undefined;
  const { terminals, loadPoints, connectedFlow, unknownTerminals, sharedWith, scheduledFlow, scheduledFrom, difference, state, incomplete } = terminalFlowOf(elements, unit, connector, given, options.tolerance);
  const rules = systemRules(systemKind);
  const unitWord = rules.flowUnit ? ` ${rules.flowUnit}` : "";
  const unitName = partLabelOf(elements, unit);
  const pointCount = loadPoints.length ? ` and ${loadPoints.length} load point${loadPoints.length === 1 ? "" : "s"}` : "";
  const count = `${terminals.length} terminal${terminals.length === 1 ? "" : "s"}${pointCount}`;
  const connectedText = incomplete ? `incomplete network, at least ${fmt(connectedFlow)}${unitWord} from ${count}` : unknownTerminals > 0 ? `at least ${fmt(connectedFlow)}${unitWord} from ${count} (${unknownTerminals} with no flow set)` : `${fmt(connectedFlow)}${unitWord} from ${count}`;
  const scheduledText = scheduledFlow === null ? "no scheduled flow (pass it in scheduled, or set the unit connector's flow)" : `scheduled ${fmt(scheduledFlow)}${unitWord} (${scheduledFrom.replace("_", " ")})`;
  const verdict = state === "matches" ? "matches" : state === "over" ? `${fmt(difference ?? 0)}${unitWord} over` : state === "under" ? `${fmt(-(difference ?? 0))}${unitWord} short` : "not compared";
  const shared = sharedWith.length > 0 ? `; also joined to ${sharedWith.join(", ")}, so the engine roots this system at only one of them` : "";
  // A unit with more than one joined outlet names which one the line is about.
  const which = connectorLabel ? ` (${connectorLabel.toLowerCase()})` : "";
  const line = `${unitName}${which} ${rules.label.toLowerCase()}: ${connectedText}, ${scheduledText}: ${verdict}${shared}`;
  return { unitId: unit.id, unitName, connector, systemKind, flowUnit: rules.flowUnit, terminals, loadPoints, connectedFlow, unknownTerminals, sharedWith, scheduledFlow, scheduledFrom, difference, state, line };
}

/** Every unit's connected terminal flow beside its scheduled flow. Reads: `part`, `part_type`, `run_segment`, `run_fitting`, `mep_system`, `load_point`, `service_catalog`. */
export function unitFlows(model: ModelState, options: UnitFlowsOptions = {}): UnitFlowsReport {
  for (const value of [options.tolerance ?? 0.5, ...Object.values(options.scheduled ?? {})]) {
    if (!Number.isFinite(value) || value < 0) throw new ScriptRunError("Scheduled flows and tolerance must be finite nonnegative numbers.");
  }
  const elements = model.elements;
  const wanted = options.units ? new Set(options.units) : null;
  const rows: UnitFlowRow[] = [];
  const parts = elementsOfKind(elements, "part").sort((a, b) => a.id.localeCompare(b.id));
  for (const unit of parts) {
    if (wanted && !wanted.has(unit.id) && !(unit.mark && wanted.has(unit.mark))) continue;
    const type: BimElement | undefined = elements[unit.typeId];
    if (type?.kind !== "part_type") continue;
    const outlets = resolveConnectors(type.definition, unit.values).filter((c) => unit.links?.[c.id] && isSourceConnector(elements, unit, c.id));
    for (const c of outlets) rows.push(unitRow(model, unit, c.id, outlets.length > 1 ? c.label : null, c.systemKind, options));
  }
  if (wanted) {
    const found = new Set(rows.flatMap((r) => [r.unitId, ...(elements[r.unitId]?.kind === "part" ? [(elements[r.unitId] as PartInstance).mark ?? ""] : [])]));
    const missing = [...wanted].filter((w) => !found.has(w));
    if (missing.length > 0) {
      throw new ScriptRunError(`mechanical.unitFlows found no unit with a joined source connector for ${missing.join(", ")}. Check the part id or mark, that a run is joined to the unit's outlet, and that part, part_type, run_segment, run_fitting, mep_system, load_point and service_catalog are in reads.kinds.`);
    }
  }
  const compared = rows.filter((r) => r.state !== "unknown");
  const off = compared.filter((r) => r.state !== "matches").length;
  const summary = rows.length === 0 ? "No unit has a run joined to a source connector." : `${rows.length} unit outlet${rows.length === 1 ? "" : "s"}: ${compared.length - off} match their scheduled flow, ${off} do not, ${rows.length - compared.length} could not be compared.`;
  return { units: rows, summary };
}
