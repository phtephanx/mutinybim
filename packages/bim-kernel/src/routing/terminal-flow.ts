import type { ModelState, PartInstance } from "../types";
import { resolveConnectors } from "../parts";
import { connectorLoadOf, declaredConnectorDemand, isSourceConnector, partNode, runLoadTree } from "./derive";
import { declaredLoadPointDemand, loadPointLabel } from "../load-points/model";
import { partLabelOf } from "./validate";

/** Where a unit's scheduled flow was read from. */
export type ScheduledFlowSource = "given" | "connector" | "part_value" | "not_set";

export interface UnitFlowTerminal {
  readonly partId: string;
  readonly name: string;
  readonly connector: string;
  /** The connector's design flow, or null when the part declares none. */
  readonly flow: number | null;
}

export interface UnitFlowLoadPoint {
  readonly id: string;
  readonly name: string;
  readonly flow: number | null;
}

/** Compare a single joined source connector to the loads reachable through the engine's joins.
 * Shared sources and missing nodes cannot establish an individual unit's contribution. */
export function terminalFlowOf(elements: ModelState["elements"], unit: PartInstance, connector: string, given?: number, tolerance = 0.5) {
  const start = partNode(unit.id, connector);
  const { order, points, incomplete } = runLoadTree(elements, start);
  const loadPoints: UnitFlowLoadPoint[] = [];
  for (const id of points.loadPointIds) {
    const point = elements[id];
    if (point?.kind === "load_point") loadPoints.push({ id, name: loadPointLabel(elements, point), flow: declaredLoadPointDemand(elements, point) });
  }
  const terminals: UnitFlowTerminal[] = [];
  const sharedWith: string[] = [];
  for (const node of order) {
    const hash = node.indexOf("#");
    if (node === start || hash < 0) continue;
    const part = elements[node.slice(0, hash)];
    if (part?.kind !== "part") continue;
    const conn = node.slice(hash + 1);
    const load = connectorLoadOf(elements, part, conn);
    if (load.role === "source") sharedWith.push(part.mark || part.id);
    // Mirror flowComponent: an attached point replaces the part, and coupled demand wins over its connector.
    if (load.role === "load" && !points.attachedParts.has(part.id)) {
      const flow = points.own.get(node) ?? (load.known ? load.value : null);
      terminals.push({ partId: part.id, name: partLabelOf(elements, part), connector: conn, flow });
    }
  }
  terminals.sort((a, b) => a.name.localeCompare(b.name) || a.partId.localeCompare(b.partId) || a.connector.localeCompare(b.connector));
  const loads = [...terminals, ...loadPoints];
  const connectedFlow = Math.round(loads.reduce((s, t) => s + (t.flow ?? 0), 0) * 1000) / 1000;
  const unknownTerminals = loads.filter((t) => t.flow === null).length;
  const type = elements[unit.typeId];
  const own = type?.kind === "part_type" ? resolveConnectors(type.definition, unit.values).find((c) => c.id === connector)?.flow : undefined;
  const scheduledFlow = given ?? own ?? declaredConnectorDemand(elements, unit, connector);
  const scheduledFrom: ScheduledFlowSource = given !== undefined ? "given" : own !== undefined ? "connector" : scheduledFlow !== null ? "part_value" : "not_set";
  const complete = !incomplete && unknownTerminals === 0 && !sharedWith.length && unit.links?.[connector] && isSourceConnector(elements, unit, connector);
  const difference = complete && scheduledFlow !== null ? Math.round((connectedFlow - scheduledFlow) * 1000) / 1000 : null;
  const state: "matches" | "over" | "under" | "unknown" = difference === null ? "unknown" : Math.abs(difference) <= tolerance ? "matches" : difference > 0 ? "over" : "under";
  return { terminals, loadPoints, connectedFlow, unknownTerminals, sharedWith, scheduledFlow, scheduledFrom, difference, state, incomplete };
}
