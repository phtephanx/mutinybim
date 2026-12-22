// SPDX-License-Identifier: Apache-2.0
import {
  asElementId,
  paramNamed,
  paramValue,
  parameterUnitForKind,
  resolveConnectors,
  type BimElement,
  type ElementId,
  type PartConnector,
  type PartInstance,
  type PartTypeDefinition,
} from "@permitzip/bim-kernel";
import { convert, qty, to, type Quantity } from "@permitzip/bim-units";
import { AIRFLOW_KEY, airflowOf, carriesAir } from "./kinds";
import type { Terminal } from "./types";

type Elements = Readonly<Record<string, BimElement>>;

/** Air terminal system roles understood by the mechanical room compiler (#888). */
export const AIR_TERMINAL_SYSTEM_ROLES = ["supply_air", "return_air", "exhaust_air", "outside_air", "mechanical.transfer_air"] as const;
export type AirTerminalSystemRole = (typeof AIR_TERMINAL_SYSTEM_ROLES)[number];

const FLOW_CONFLICT_EPSILON_CFM = 1e-6;

export type AirTerminalFlowStatus = "present" | "zero" | "missing" | "invalid";

export type AirTerminalFlowSource =
  | "connector"
  | "mechanical_airflow"
  | "pack_parameter"
  | "legacy_cfm";

export type AirTerminalScheduleFlowSource =
  | "instance_param"
  | "type_value"
  | "param_default";

export type AirTerminalExcludedReason =
  | "missing_element"
  | "deleted"
  | "duct_run"
  | "equipment"
  | "non_air_terminal"
  | "not_air_terminal";

export type AirTerminalFlowIssueCode =
  | "excluded_element"
  | "missing_part_type"
  | "no_duct_connectors"
  | "connector_resolution_failed"
  | "missing_flow"
  | "invalid_flow"
  | "native_storage_conflict"
  | "ambiguous_pack_airflow"
  | "unknown_role"
  | "invalid_schedule_flow"
  | "schedule_flow_conflict";

export interface AirTerminalFlowIssue {
  readonly code: AirTerminalFlowIssueCode;
  readonly severity: "error" | "warning";
  readonly message: string;
  readonly connectorId?: string;
}

export interface AirTerminalConnectorFlow {
  /** Source element ID (`part.id` or native `terminal.id`). */
  readonly elementId: ElementId;
  /** Duct connector ID, or null for native terminals. */
  readonly connectorId: string | null;
  /** Connector system kind or the corresponding air role of a native system class. */
  readonly systemKind: string;
  /** Known air terminal role, or `"unknown"` when `systemKind` is not one of `AIR_TERMINAL_SYSTEM_ROLES`. */
  readonly role: AirTerminalSystemRole | "unknown";
  /** Explicit positive flow (`"present"`), explicit zero (`"zero"`), absent (`"missing"`), or bad value/expression (`"invalid"`). */
  readonly flowStatus: AirTerminalFlowStatus;
  /** Evaluated airflow in coherent SI (`m³/s`), or null when missing/invalid. */
  readonly flowM3s: Quantity<"flow_air"> | null;
  /** Source of the value or invalid input. Null when missing or no single source can be identified. */
  readonly flowSource: AirTerminalFlowSource | null;
  readonly flowDirection?: PartConnector["flowDirection"];
  readonly openAsDesigned?: boolean;
  readonly error?: string;
}

export interface AirTerminalScheduleFlow {
  /** Explicit numeric `cfm` schedule parameter converted to SI (`m³/s`). */
  readonly flowM3s: Quantity<"flow_air">;
  readonly source: AirTerminalScheduleFlowSource;
}

export interface AirTerminalScheduleConflict {
  readonly connectorId: string;
  /** Explicit schedule `cfm` parameter value in SI (`m³/s`). */
  readonly scheduleFlowM3s: Quantity<"flow_air">;
  /** Evaluated connector flow value in SI (`m³/s`). */
  readonly connectorFlowM3s: Quantity<"flow_air">;
  readonly scheduleSource: AirTerminalScheduleFlowSource;
}

export interface AirTerminalFlowResult {
  readonly elementId: ElementId;
  readonly sourceKind: "part" | "native_terminal" | "excluded" | "missing";
  readonly excludedReason?: AirTerminalExcludedReason;
  /** True only when the element is an air terminal with known roles, valid flows, and no schedule conflict. */
  readonly usable: boolean;
  /** Per-duct-connector flows in definition order (never collapsed across mixed roles). */
  readonly connectors: readonly AirTerminalConnectorFlow[];
  /** Distinct `systemKind` values across `connectors`, in first-seen order. */
  readonly systemKinds: readonly string[];
  /** True when `connectors` span more than one distinct `systemKind` (map each connector/role to its face separately). */
  readonly hasMixedRoles: boolean;
  /** True when any connector has `role === "unknown"`. */
  readonly hasUnknownRole: boolean;
  /** Explicit numeric `cfm` schedule parameter when declared on a part, converted to SI (`m³/s`). */
  readonly explicitScheduleFlow: AirTerminalScheduleFlow | null;
  /** Explicit schedule CFM disagrees with the sole connector or the only active neck. */
  readonly scheduleConflict: AirTerminalScheduleConflict | null;
  readonly issues: readonly AirTerminalFlowIssue[];
}

type Flow = Pick<AirTerminalConnectorFlow, "flowStatus" | "flowM3s" | "flowSource" | "error">;
const missing: Flow = { flowStatus: "missing", flowM3s: null, flowSource: null };

function issue(code: AirTerminalFlowIssueCode, message: string, connectorId?: string): AirTerminalFlowIssue {
  return { code, severity: "error", message, ...(connectorId === undefined ? {} : { connectorId }) };
}

function invalid(flowSource: AirTerminalFlowSource | null, error: string): Flow {
  return { flowStatus: "invalid", flowM3s: null, flowSource, error };
}

function isValidFlow(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function readFlow(cfm: unknown, source: AirTerminalFlowSource): Flow {
  if (cfm === undefined) return missing;
  if (!isValidFlow(cfm)) return invalid(source, `Expected a finite, non-negative airflow in CFM. Got ${String(cfm)}.`);
  return { flowStatus: cfm === 0 ? "zero" : "present", flowM3s: qty("flow_air", cfm, "cfm"), flowSource: source };
}

function formatCfm(flow: number): string {
  return Number(flow.toFixed(6)) + " CFM";
}

function result(
  elementId: ElementId,
  sourceKind: AirTerminalFlowResult["sourceKind"],
  issues: AirTerminalFlowIssue[],
  connectors: AirTerminalConnectorFlow[] = [],
  explicitScheduleFlow: AirTerminalScheduleFlow | null = null,
): AirTerminalFlowResult {
  const systemKinds = [...new Set(connectors.map((c) => c.systemKind))];
  const active = connectors.filter((c) => !c.openAsDesigned);
  // For a multi-port device, an open mouth has no independent load.
  const single = connectors.length === 1 ? connectors[0] : active.length === 1 ? active[0] : undefined;
  let scheduleConflict: AirTerminalScheduleConflict | null = null;
  if (explicitScheduleFlow && single && single.connectorId !== null && single.flowM3s !== null) {
    const scheduled = to(explicitScheduleFlow.flowM3s, "cfm");
    const resolved = to(single.flowM3s, "cfm");
    if (Math.abs(scheduled - resolved) > FLOW_CONFLICT_EPSILON_CFM) {
      scheduleConflict = {
        connectorId: single.connectorId, scheduleSource: explicitScheduleFlow.source,
        scheduleFlowM3s: explicitScheduleFlow.flowM3s, connectorFlowM3s: single.flowM3s,
      };
      issues.push(issue("schedule_flow_conflict",
        `Reconcile the schedule (${formatCfm(scheduled)}) with connector "${single.connectorId}" (${formatCfm(resolved)}) on ${elementId}.`, single.connectorId));
    }
  }
  return {
    elementId, sourceKind, connectors, systemKinds, issues, explicitScheduleFlow, scheduleConflict,
    usable: issues.every((i) => i.severity !== "error"),
    hasMixedRoles: systemKinds.length > 1,
    hasUnknownRole: connectors.some((c) => c.role === "unknown"),
  };
}

function excluded(id: ElementId, reason: AirTerminalExcludedReason, message: string): AirTerminalFlowResult {
  const kind = reason === "missing_element" ? "missing" : "excluded";
  return { ...result(id, kind, [issue("excluded_element", message)]), excludedReason: reason };
}

// Match the schedule's paramRecord: a declared instance value/default overrides
// the type's. The schedule reads raw numbers in the CFM column's unit, even
// when the parameter has a formula or declares another unit.
function explicitCfm(def: PartTypeDefinition, part: PartInstance, issues: AirTerminalFlowIssue[]): AirTerminalScheduleFlow | null {
  let value: unknown;
  let source: AirTerminalScheduleFlowSource = "param_default";
  for (const [params, values, origin] of [
    [def.typeParams, def.typeValues, "type_value"],
    [def.instanceParams, part.values, "instance_param"],
  ] as const) {
    for (const param of params) {
      if (param.name !== "cfm") continue;
      const cfm = values.cfm ?? param.default;
      if (cfm === undefined) continue;
      value = cfm;
      source = values.cfm === undefined ? "param_default" : origin;
    }
  }
  if (value === undefined) return null;
  if (isValidFlow(value)) return { flowM3s: qty("flow_air", value, "cfm"), source };
  issues.push(issue("invalid_schedule_flow", `Enter a finite, non-negative number for the schedule CFM on ${part.id}.`));
  return null;
}

// A grille without connector bindings can carry one design load on the part.
function partLoad(def: PartTypeDefinition, part: PartInstance): Flow {
  const unit = parameterUnitForKind(def.instanceParams.find((p) => p.name === "airflow"), "flow_air");
  if (!unit) return readFlow(part.values[AIRFLOW_KEY], "mechanical_airflow");
  try {
    const value = paramValue(def, part.values, "airflow");
    return readFlow(isValidFlow(value) ? convert(value, unit, "cfm") : value, "pack_parameter");
  } catch (error) {
    return invalid("pack_parameter", error instanceof Error ? error.message : String(error));
  }
}

function ductFlows(def: PartTypeDefinition, part: PartInstance, ducts: readonly PartConnector[], issues: AirTerminalFlowIssue[]): AirTerminalConnectorFlow[] {
  const necks = ducts.filter((c) => !c.openAsDesigned);
  const load = ducts.every((c) => c.flow === undefined) ? partLoad(def, part) : undefined;
  const sharedLoad = necks.length > 1 && load !== undefined && load.flowStatus !== "missing";

  function connector(c: PartConnector, flow: Flow, errorCode: AirTerminalFlowIssueCode = "invalid_flow"): AirTerminalConnectorFlow {
    const role = AIR_TERMINAL_SYSTEM_ROLES.find((r) => r === c.systemKind) ?? "unknown";
    if (role === "unknown") {
      issues.push(issue("unknown_role", `Assign an air role to "${c.id}" on ${part.id}. Its system kind is "${c.systemKind}".`, c.id));
    }
    if (flow.flowStatus === "invalid") {
      issues.push(issue(errorCode, `Check connector "${c.id}" on ${part.id}. ${flow.error}`, c.id));
    }
    // An open mouth needs no separate load when the device has a duct neck.
    if (flow.flowStatus === "missing" && !sharedLoad && (!c.openAsDesigned || !necks.length)) {
      issues.push(issue("missing_flow", `Set airflow for "${c.id}" on ${part.id}. Use 0 for a closed terminal.`, c.id));
    }
    return {
      elementId: part.id, connectorId: c.id, systemKind: c.systemKind, role, ...flow,
      ...(c.flowDirection && { flowDirection: c.flowDirection }),
      ...(c.openAsDesigned && { openAsDesigned: true }),
    };
  }

  if (load) {
    if (sharedLoad) {
      // Report one problem on the part when no individual neck owns the load.
      issues.push(load.flowStatus === "invalid"
        ? issue("invalid_flow", `Check the design airflow on ${part.id}. ${load.error}`)
        : issue("ambiguous_pack_airflow", `Assign airflow separately to the ${necks.length} duct connectors on ${part.id}.`));
    }
    return ducts.map((c) => connector(c, necks.length === 1 && c === necks[0] ? load : missing));
  }

  // Resolve in definition order. Retry separately only if a broken expression
  // would otherwise hide valid siblings, including on a different service.
  let resolved: ReturnType<typeof resolveConnectors> | undefined;
  try {
    resolved = resolveConnectors(def, part.values).filter((c) => c.domain === "duct");
  } catch {
    // The per-connector retry below attributes failures to their own IDs.
  }
  return ducts.map((c, index) => {
    if (c.flow === undefined) return connector(c, missing);
    try {
      // resolveDim substitutes zero for missing/text bindings before scale
      // and offset. Boolean bindings are valid and evaluate as 1 or 0.
      if (typeof c.flow === "object" && "param" in c.flow && !paramNamed(def, c.flow.param)?.formula) {
        const value = paramValue(def, part.values, c.flow.param);
        if (value === undefined) return connector(c, missing);
        if (typeof value !== "boolean" && !Number.isFinite(value)) {
          return connector(c, invalid("connector", `Check the value of "${c.flow.param}".`));
        }
      }
      const evaluated = resolved ? resolved[index] : resolveConnectors({ ...def, connectors: [c] }, part.values)[0];
      return connector(c, readFlow(evaluated?.flow, "connector"));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return connector(c, invalid("connector", message), "connector_resolution_failed");
    }
  });
}

function resolvePart(def: PartTypeDefinition, part: PartInstance): AirTerminalFlowResult {
  const issues: AirTerminalFlowIssue[] = [];
  const schedule = explicitCfm(def, part, issues);
  const ducts = def.connectors.filter((c) => c.domain === "duct");
  if (!ducts.length) {
    issues.push(issue("no_duct_connectors", `Add a duct connector to air terminal ${part.id}.`));
    return result(part.id, "part", issues, [], schedule);
  }

  const connectors = ductFlows(def, part, ducts, issues);
  return result(part.id, "part", issues, connectors, schedule);
}

function resolveNative(el: Terminal): AirTerminalFlowResult {
  const issues: AirTerminalFlowIssue[] = [];
  // Service confirms the medium. The native network's system class gives its role.
  const system = el.systemClass;
  const role = system === "supply" || system === "return" || system === "exhaust" ? `${system}_air` as const : "unknown";
  if (role === "unknown") {
    issues.push(issue("unknown_role", `Set a supply, return or exhaust system class on ${el.id}.`));
  }
  const legacy = el.cfm;
  const current = el.values?.[AIRFLOW_KEY];
  const badLegacy = legacy !== undefined && !isValidFlow(legacy);
  const badCurrent = current !== undefined && !isValidFlow(current);
  let flow: Flow;
  if (badLegacy || badCurrent) {
    const source = badLegacy && badCurrent ? null : badLegacy ? "legacy_cfm" : "mechanical_airflow";
    const fields = [badLegacy && "cfm", badCurrent && AIRFLOW_KEY].filter(Boolean).join(" and ");
    const message = `Enter a finite, non-negative airflow in CFM for ${fields} on ${el.id}.`;
    flow = invalid(source, message);
    issues.push(issue("invalid_flow", message));
  } else if (legacy !== undefined && current !== undefined && Math.abs(legacy - current) > FLOW_CONFLICT_EPSILON_CFM) {
    const message = `Reconcile legacy cfm (${legacy} CFM) with ${AIRFLOW_KEY} (${current} CFM) on ${el.id}.`;
    flow = invalid(null, message);
    issues.push(issue("native_storage_conflict", message));
  } else {
    flow = readFlow(airflowOf(el) ?? undefined, legacy === undefined ? "mechanical_airflow" : "legacy_cfm");
    if (flow.flowStatus === "missing") issues.push(issue("missing_flow", `Set airflow on ${el.id}. Use 0 for a closed terminal.`));
  }
  const systemKind = role === "unknown" ? system || "air" : role;
  return result(el.id, "native_terminal", issues, [{ elementId: el.id, connectorId: null, systemKind, role, ...flow }]);
}

/** Read one terminal's design flows in m³/s for room CFD (#1457). No network traversal or model edits. */
export function resolveAirTerminalFlow(elements: Elements, elementId: string): AirTerminalFlowResult {
  const el = elements[elementId];
  if (!el) return excluded(asElementId(elementId), "missing_element", `Element "${elementId}" was not found.`);
  if ("deleted" in el && el.deleted === true) return excluded(el.id, "deleted", `Element ${el.id} was deleted.`);
  if (el.kind === "part") {
    const type = elements[el.typeId];
    if (type?.kind !== "part_type") {
      return result(el.id, "part", [issue("missing_part_type", `Restore part type "${el.typeId}" for ${el.id}.`)]);
    }
    const def = type.definition;
    if (def.category === "air_terminal") return resolvePart(def, el);
    if (def.category === "mechanical_equipment") return excluded(el.id, "equipment", `${el.id} is mechanical equipment.`);
  }
  if (el.kind === "terminal") {
    if (!carriesAir(el)) return excluded(el.id, "non_air_terminal", `Terminal ${el.id} carries ${el.service}.`);
    return resolveNative(el);
  }
  if (el.kind === "duct_segment" || (el.kind === "run_segment" && el.domain === "duct")) {
    return excluded(el.id, "duct_run", `${el.id} carries duct flow.`);
  }
  if (el.kind === "equipment") return excluded(el.id, "equipment", `${el.id} carries an equipment total.`);
  return excluded(el.id, "not_air_terminal", `${el.id} is not an air terminal.`);
}
