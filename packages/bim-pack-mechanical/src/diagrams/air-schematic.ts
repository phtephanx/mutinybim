import {
  appendDiagramTitleAndNotes,
  asRevision,
  DEFAULT_SETTINGS,
  diagramContinuationText,
  diagramSheetCount,
  diagramSheetIndex,
  diagramSheetLabel,
  diagramSheetNotes,
  diagramSheetTitle,
  diagramWantsSheets,
  elementsOfKind,
  emForCapHeight,
  isSourceNode,
  loadOf,
  ONE_LINE_TEXT_MM,
  oneLineItemsExtent,
  paramValue,
  partitionBalanced,
  partLabelOf,
  runLabel,
  runNeighbours,
  sizeLabel,
  textWidth,
} from "@permitzip/bim-kernel";
import type { BimElement, DiagramBuildContext, DiagramEdge, DiagramGraph, DiagramGraphDef, DiagramGraphLayoutInput, DiagramGraphLayoutResult, DiagramHints, DiagramLayoutNode, DiagramLayoutRow, DiagramNode, DiagramPieceRef, DiagramPipeRole, ElementId, MepSystem, ModelState, OneLineItem, OneLineTextLine, RunGraphNode, RunSegment, UnitSystem, Vec2 } from "@permitzip/bim-kernel";
import type { PackRefusal } from "@permitzip/bim-kernel/packs";
import { airflowText, airPressureText } from "../connections/air-link-flow";
import { PA_PER_IN_WC, systemPressure, type SystemPressureReport } from "../routing/pressure";
import { AIR_SCHEMATIC_KIND } from "../ui";
import { EDGE_LABEL_CHAR_MM, EDGE_LABEL_LINE_MM, edgeLabelTopY } from "./edge-labels";

/**
 * The air schematic: each duct system drawn from its unit through the mains
 * and branches to every diffuser, grille, and discharge hood, each drawn run
 * with its size, airflow, and directional arrows. Stations are the unit, every
 * branch fitting and every part on the duct (one station per part, however
 * many of its connectors the air passes through); the duct between two
 * stations is one drawn run (one click target, standing for every segment and
 * fitting in it). A capped or open end closes its line with an end mark and
 * no airflow: it is not a terminal. Read from the routed model only: the same
 * model and hints give the same drawing.
 */

type Elements = Readonly<Record<string, BimElement>>;

const LABEL = "Air schematic";
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const elementOf = (elements: Elements, n: RunGraphNode): BimElement | undefined => elements[n.includes("#") ? n.slice(0, n.indexOf("#")) : n];
/** A straight piece whose ends are within this of the same height runs level, mm. */
const LEVEL_MM = 1;

/** Duct systems in the model, by name, filtered to the kinds asked for. */
export function airSystems(elements: Elements, kinds?: readonly string[]): MepSystem[] {
  const want = kinds && kinds.length > 0 ? new Set(kinds) : null;
  return elementsOfKind(elements, "mep_system")
    .filter((s) => s.domain === "duct" && (!want || want.has(s.systemKind)))
    .sort((a, b) => cmp(a.name, b.name) || cmp(a.id, b.id));
}

/** All disconnected routed components of a system (e.g., an exhaust fan's intake leg AND its roof discharge leg). */
function systemComponents(elements: Elements, system: MepSystem, units: UnitSystem): Walk[] {
  const members: ElementId[] = [];
  if (system.entryId) {
    const entry = elements[system.entryId];
    if ((entry?.kind === "run_segment" || entry?.kind === "run_fitting") && entry.systemId === system.id) {
      members.push(entry.id);
    }
  }
  for (const el of elementsOfKind(elements, "run_segment", "run_fitting")) {
    if (el.systemId === system.id && el.id !== system.entryId) members.push(el.id);
  }
  const seen = new Set<RunGraphNode>();
  const walks: Walk[] = [];
  for (const m of members) {
    if (seen.has(m)) continue;
    const w = walk(elements, m, units);
    for (const n of w.nodes) seen.add(n);
    walks.push(w);
  }
  // Put the primary (higher-load or larger) leg first so intake comes before atmospheric discharge.
  walks.sort((a, b) => (b.load.get(b.root) ?? 0) - (a.load.get(a.root) ?? 0) || b.nodes.length - a.nodes.length || cmp(a.root, b.root));
  return walks;
}

interface Walk {
  readonly root: RunGraphNode;
  readonly children: ReadonlyMap<RunGraphNode, readonly RunGraphNode[]>;
  readonly load: ReadonlyMap<RunGraphNode, number>;
  readonly nodes: readonly RunGraphNode[];
  /** The units the walk's labels print in (the model's). */
  readonly units: UnitSystem;
}

function walk(elements: Elements, start: RunGraphNode, units: UnitSystem): Walk {
  const seen = new Set<RunGraphNode>([start]);
  const stack = [start];
  const nodes: RunGraphNode[] = [];
  while (stack.length > 0) {
    const n = stack.pop();
    if (n === undefined) break;
    nodes.push(n);
    for (const m of runNeighbours(elements, n)) {
      if (seen.has(m) || (!m.includes("#") && !elements[m])) continue;
      seen.add(m);
      stack.push(m);
    }
  }
  nodes.sort();
  const unit = nodes.find((n) => isSourceNode(elements, n));
  const root = unit ?? nodes.find((n) => !n.includes("#")) ?? start;
  const parent = new Set<RunGraphNode>([root]);
  const children = new Map<RunGraphNode, RunGraphNode[]>();
  const order: RunGraphNode[] = [];
  const queue = [root];
  for (let i = 0; i < queue.length; i++) {
    const n = queue[i] as RunGraphNode;
    order.push(n);
    const kids: RunGraphNode[] = [];
    for (const m of runNeighbours(elements, n).sort()) {
      if (parent.has(m) || (!m.includes("#") && !elements[m])) continue;
      parent.add(m);
      kids.push(m);
      queue.push(m);
    }
    children.set(n, kids);
  }
  const load = new Map<RunGraphNode, number>();
  for (let i = order.length - 1; i >= 0; i--) {
    const n = order[i] as RunGraphNode;
    const el = n !== root && n.includes("#") ? elementOf(elements, n) : undefined;
    let sum = el?.kind === "part" ? loadOf(elements, el, n.slice(n.indexOf("#") + 1)) : 0;
    for (const c of children.get(n) ?? []) sum += load.get(c) ?? 0;
    load.set(n, sum);
  }
  return { root, children, load, nodes, units };
}

/** A node is a station (drawn on its own) when it is the root, a part, or where the duct splits or ends. */
function isStation(w: Walk, n: RunGraphNode): boolean {
  return n === w.root || n.includes("#") || (w.children.get(n)?.length ?? 0) !== 1;
}

/**
 * The connector nodes of one part the walk passes through, entered at `at` (first). Air through an inline part (a
 * damper's inlet and outlet) or a part that splits it (an inlet and two outlets) crosses several connector nodes of
 * the same part: they are one station, drawn once, with one mark.
 */
function partStation(w: Walk, at: RunGraphNode): readonly RunGraphNode[] {
  const hash = at.indexOf("#");
  if (hash < 0) return [at];
  const own = at.slice(0, hash + 1);
  const out = [at];
  for (let i = 0; i < out.length; i++) {
    for (const c of w.children.get(out[i] as RunGraphNode) ?? []) if (c.startsWith(own)) out.push(c);
  }
  return out;
}

/** What closes a line that feeds nothing: a cap, or a duct left open. Null for anything else. */
function deadEndKind(elements: Elements, n: RunGraphNode): "cap" | "open_end" | null {
  if (n.includes("#")) return null;
  const el = elements[n];
  if (el?.kind === "run_fitting") return el.fittingType === "cap" ? "cap" : "open_end";
  return el?.kind === "run_segment" ? "open_end" : null;
}

/** A part the air passes through that is a damper (its type carries a damper kind): it prints the damper symbol. */
function isDamperPart(elements: Elements, el: BimElement | undefined): boolean {
  if (el?.kind !== "part") return false;
  const type = elements[el.typeId];
  if (type?.kind !== "part_type") return false;
  const kind = paramValue(type.definition, el.values, "damper_kind");
  return typeof kind === "string" && kind.length > 0;
}

function isDischargeConnector(node: RunGraphNode): boolean {
  const hash = node.indexOf("#");
  if (hash < 0) return false;
  const conn = node.slice(hash + 1).toLowerCase();
  return conn.includes("discharge") || conn.includes("exhaust_out") || conn.includes("outlet");
}

function stationNode(
  elements: Elements,
  system: MepSystem,
  w: Walk,
  n: RunGraphNode,
  feed: DiagramEdge | undefined,
  children: readonly DiagramNode[],
  dischargeBranch = false,
): DiagramNode {
  const el = elementOf(elements, n);
  const cfm = w.load.get(n) ?? 0;
  const isPart = el?.kind === "part";
  const role: DiagramPipeRole = n === w.root ? "source" : isPart ? (children.length === 0 ? "terminal" : "device") : children.length === 0 ? "terminal" : "branch";
  const name = el?.kind === "part" ? partLabelOf(elements, el) : el?.kind === "run_segment" || el?.kind === "run_fitting" ? runLabel(elements, el) : n;
  // A cap or an open end feeds nothing: no text of its own. A part on the line prints its mark once; the duct beside
  // it carries the airflow, so the mark never sits on a second copy of it.
  const deadEnd = role === "terminal" ? deadEndKind(elements, n) : null;
  const marked = [{ text: name, bold: true }];
  const lines =
    deadEnd
      ? []
      : role === "device"
        ? marked
        : isPart || n === w.root
          ? [...marked, { text: dischargeBranch && cfm === 0 ? "ROOF DISCHARGE" : airflowText(cfm, w.units) }]
          : [];
  // A discharge leg left open ends at the roof hood symbol, as before; only a cap closes it.
  const kind =
    role === "source" ? "unit" : dischargeBranch && role === "terminal" && deadEnd !== "cap" ? "discharge" : deadEnd ? deadEnd : role === "device" && isDamperPart(elements, el) ? "damper" : role;
  return {
    id: n,
    elementId: el ? el.id : null,
    kind,
    labelKind: "equipment",
    name,
    lines,
    levelId: el && "levelId" in el && typeof el.levelId === "string" ? el.levelId : null,
    service: system.systemKind,
    ...(feed ? { feed } : {}),
    children,
    role,
  };
}

/** The duct from `from` down to the next station: what it stands for, and the station it ends at. */
function runToStation(elements: Elements, w: Walk, from: RunGraphNode): { readonly ids: ElementId[]; readonly segments: RunSegment[]; readonly end: RunGraphNode } {
  const ids: ElementId[] = [];
  const segments: RunSegment[] = [];
  const take = (n: RunGraphNode) => {
    const el = n.includes("#") ? undefined : elements[n];
    if (!el) return;
    ids.push(el.id);
    if (el.kind === "run_segment") segments.push(el);
  };
  let n = from;
  // Not a station: a run piece with exactly one child.
  while (!isStation(w, n)) {
    take(n);
    n = w.children.get(n)?.[0] ?? n;
  }
  // An open end is drawn as the run it ends on.
  if (elements[n]?.kind === "run_segment") take(n);
  return { ids, segments, end: n };
}

function edgeFor(elements: Elements, w: Walk, ids: readonly ElementId[], segments: readonly RunSegment[], end: RunGraphNode, fallbackCfm = 0): DiagramEdge {
  const first = segments[0];
  const last = segments[segments.length - 1];
  const a = first ? sizeLabel(first.size, w.units) : "";
  const b = last ? sizeLabel(last.size, w.units) : "";
  const size = first && last ? (a === b ? a : `${a} to ${b}`) : "";
  const selects = drawnRunSelects(segments);
  const cfm = w.load.get(end) ?? 0;
  const carried = cfm > 0 ? cfm : fallbackCfm;
  // The run into a cap or an open end carries no air: it prints its size alone, never "0 CFM".
  const endKind = (w.children.get(end)?.length ?? 0) === 0 ? deadEndKind(elements, end) : null;
  const dead = endKind === "cap" || (carried <= 0 && endKind === "open_end");
  return { linkId: null, device: "duct", label: size, elementIds: ids, ...(selects ? { selects } : {}), ...(dead ? {} : { load: airflowText(carried, w.units) }) };
}

/**
 * What a click on a drawn duct selects. The label names the duct, so its first level straight piece (the run as
 * drawn), else its first straight piece: never a transition, elbow or drop before it.
 */
export function drawnRunSelects(segments: readonly Pick<RunSegment, "id" | "start" | "end">[]): ElementId | undefined {
  return (segments.find((s) => Math.abs(s.start.z - s.end.z) < LEVEL_MM) ?? segments[0])?.id;
}

function treeOf(
  elements: Elements,
  system: MepSystem,
  w: Walk,
  at: RunGraphNode,
  feed: DiagramEdge | undefined,
  hidden: ReadonlySet<string>,
  dischargeBranch = false,
  fallbackCfm = 0,
): DiagramNode {
  const kids: DiagramNode[] = [];
  // Every connector of this part the air passes through is this one station: what leaves any of them is fed from it.
  const station = partStation(w, at);
  for (const from of station) {
    for (const c of w.children.get(from) ?? []) {
      if (station.includes(c)) continue;
      const run = runToStation(elements, w, c);
      if (hidden.has(run.end)) continue;
      kids.push(treeOf(elements, system, w, run.end, edgeFor(elements, w, run.ids, run.segments, run.end, fallbackCfm), hidden, dischargeBranch, fallbackCfm));
    }
  }
  // Sort terminal leaves cleanly by mark (SD-1, SD-2, SD-3, SD-4; RG-1, RG-2; EG-1, EG-2)
  kids.sort((a, b) => a.name.localeCompare(b.name, "en-US", { numeric: true }));
  return stationNode(elements, system, w, at, feed, kids, dischargeBranch);
}

const AIR_SYSTEM_TAG: Readonly<Record<string, string>> = {
  supply_air: "SA",
  return_air: "RA",
  exhaust_air: "EA",
  outside_air: "OA",
  relief_air: "RLA",
  transfer_air: "TA",
};

function airServiceTag(kind: string): string {
  return AIR_SYSTEM_TAG[kind] ?? kind.replace(/_air$/i, "").toUpperCase();
}

const COMBUSTION_CONNECTOR_RE = /(?:^|[_-])(flue|combustion|combustion_air|air_intake|intake|vent_in|vent_out|exhaust_vent)(?:$|[_-])/i;

/**
 * True when a disconnected duct component has no HVAC air-handling source and
 * attaches exclusively to fuel-fired appliance combustion-air / flue connectors
 * (e.g. a condensing water heater's 3" PVC intake & exhaust flue). Those belong
 * on plumbing/fuel-gas schematics rather than rendering as "! NO UNIT" HVAC alarms.
 */
function isCombustionVentComponent(_elements: Elements, w: Walk): boolean {
  let sawPartConnector = false;
  for (const n of w.nodes) {
    const hash = n.indexOf("#");
    if (hash < 0) continue;
    sawPartConnector = true;
    const conn = n.slice(hash + 1);
    if (!COMBUSTION_CONNECTOR_RE.test(conn)) return false;
  }
  return sawPartConnector && (w.load.get(w.root) ?? 0) === 0;
}

function asModelForPressure(elements: Elements): ModelState {
  return { modelId: "air-schematic", revision: asRevision(0), elements, connections: [], settings: DEFAULT_SETTINGS };
}

function unitRatedEspInWc(elements: Elements, unitId: ElementId): number | null {
  const el = elements[unitId];
  if (el?.kind !== "part") return null;
  const pt = elements[el.typeId];
  const raw =
    pt?.kind === "part_type"
      ? paramValue(pt.definition, el.values, "static_pressure")
      : el.values["static_pressure"];
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) return raw;
  return null;
}

interface AirPressureSummary {
  readonly criticalElementIds: ReadonlySet<string>;
  readonly criticalEndIds: ReadonlySet<string>;
  readonly endLossInWcByElementId: ReadonlyMap<string, number>;
  readonly unitsToVerify: ReadonlySet<string>;
  readonly unitEspInWcByUnitId: ReadonlyMap<string, number>;
  readonly partLossInWcByElementId: ReadonlyMap<string, number>;
}

function computeAirPressureSummary(elements: Elements, systems: readonly MepSystem[]): AirPressureSummary {
  const model = asModelForPressure(elements);
  const criticalElementIds = new Set<string>();
  const criticalEndIds = new Set<string>();
  const endLossInWcByElementId = new Map<string, number>();
  const unitsToVerify = new Set<string>();
  const unitEspInWcByUnitId = new Map<string, number>();
  const partLossInWcByElementId = new Map<string, number>();

  for (const sys of systems) {
    let report: SystemPressureReport | null = null;
    try {
      report = systemPressure(model, sys.id);
    } catch {
      report = null;
    }
    // Missing data on either side of one fan can change its governing path.
    // Keep the known losses, but don't give the unit a pass on a partial sum.
    if (report?.hasFan && report.rootId && (!report.calculable || report.warnings.length)) unitsToVerify.add(report.rootId);
    if (!report || !report.calculable || report.totalPa <= 0) continue;

    for (const step of report.criticalPath) {
      criticalElementIds.add(step.elementId);
    }
    for (const [id, e] of Object.entries(report.elements)) {
      if (e.kind === "part") partLossInWcByElementId.set(id, e.lossPa / PA_PER_IN_WC);
    }
    for (const end of report.ends) {
      const lossInWc = end.pathPa / PA_PER_IN_WC;
      const prev = endLossInWcByElementId.get(end.elementId) ?? 0;
      if (lossInWc > prev) endLossInWcByElementId.set(end.elementId, lossInWc);
    }
    // The engine names the end its critical path runs to (a terminal, never a cap): the drawing rings that one.
    if (report.criticalEndId && report.totalPa > 0) criticalEndIds.add(report.criticalEndId);
    if (report.requiredEspInWc !== null && report.rootId) {
      const prev = unitEspInWcByUnitId.get(report.rootId) ?? 0;
      unitEspInWcByUnitId.set(report.rootId, prev + report.totalPa / PA_PER_IN_WC);
    }
  }

  return { criticalElementIds, criticalEndIds, endLossInWcByElementId, unitEspInWcByUnitId, unitsToVerify, partLossInWcByElementId };
}

/** The air schematic's graph: one tree per unit (combining Supply + Return trunks or Exhaust Intake + Roof Discharge off the same unit), or per duct system when no unit is attached yet. */
export function airSchematicGraph(elements: Elements, hints: DiagramHints = {}, context: DiagramBuildContext = { units: "imperial" }): DiagramGraph {
  const hidden = new Set<string>(hints.hidden ?? []);
  const reads = new Set<ElementId>();
  const roots: DiagramNode[] = [];
  const bySourceUnit = new Map<ElementId, { readonly idx: number; readonly summaries: string[]; primaryCfm: number }>();
  const warnings: DiagramGraph["warnings"][number][] = [];
  const systems = airSystems(elements, hints.systemKinds).filter((s) => !hidden.has(s.id));
  // `roots` names what to draw (a unit, or a duct system): every other tree is left out, including ones added later.
  const wantRoots = hints.roots && hints.roots.length > 0 ? new Set<string>(hints.roots) : null;

  const explicitKinds = Boolean(hints.systemKinds && hints.systemKinds.length > 0);
  const pressureSummary = computeAirPressureSummary(elements, systems);

  for (const system of systems) {
    reads.add(system.id);
    const comps = systemComponents(elements, system, context.units);
    for (const w of comps) {
      if (!explicitKinds && isCombustionVentComponent(elements, w)) continue;
      const unitId = w.root.includes("#") ? elementOf(elements, w.root)?.id ?? null : null;
      if (wantRoots && !wantRoots.has(system.id) && !(unitId && wantRoots.has(unitId))) continue;
      for (const n of w.nodes) {
        const el = elementOf(elements, n);
        if (el) reads.add(el.id);
      }
      const existing = unitId ? bySourceUnit.get(unitId) : undefined;
      const isDischargeLeg = isDischargeConnector(w.root) && system.systemKind === "exhaust_air";
      const fallbackCfm = isDischargeLeg && existing ? existing.primaryCfm : 0;
      const root = treeOf(elements, system, w, w.root, undefined, hidden, isDischargeLeg, fallbackCfm);
      const tag = isDischargeLeg ? "DISCH" : airServiceTag(system.systemKind);
      const rootLoad = w.load.get(w.root) ?? 0;
      const flow = airflowText(rootLoad > 0 ? rootLoad : fallbackCfm, w.units);
      const taggedChildren = root.children.map((c) =>
        c.feed
          ? {
              ...c,
              feed: { ...c.feed, label: c.feed.label ? `${tag} ${c.feed.label}` : tag },
            }
          : c,
      );

      if (unitId && existing) {
        if (!isDischargeLeg) {
          existing.summaries.push(`${tag} ${flow}`);
          existing.primaryCfm = Math.max(existing.primaryCfm, rootLoad);
        }
        const prev = roots[existing.idx]!;
        roots[existing.idx] = {
          ...prev,
          lines: [{ text: prev.name, bold: true }, { text: existing.summaries.join(" · ") }],
          children: [...prev.children, ...taggedChildren],
        };
      } else {
        const summary = `${tag} ${flow}`;
        const mergedRoot: DiagramNode = {
          ...root,
          lines: [{ text: root.name, bold: true }, { text: summary }],
          children: taggedChildren,
        };
        if (unitId) bySourceUnit.set(unitId, { idx: roots.length, summaries: [summary], primaryCfm: rootLoad });
        roots.push(mergedRoot);
      }
      if (!w.root.includes("#") && root.elementId) {
        warnings.push({ kind: "not_fed", elementId: root.elementId, short: "NO UNIT", message: `No unit is connected to ${system.name}; its schematic starts at ${root.name}` });
      }
    }
  }
  // Append Total Required ESP summary to each served HVAC unit box when duct pressure is calculable.
  for (let i = 0; i < roots.length; i++) {
    const r = roots[i]!;
    if (!r.elementId) continue;
    const reqEsp = pressureSummary.unitEspInWcByUnitId.get(r.elementId);
    if (reqEsp === undefined || reqEsp <= 0) continue;
    const rated = unitRatedEspInWc(elements, r.elementId);
    const verify = pressureSummary.unitsToVerify.has(r.elementId);
    // Compare before rounding for display, including both supply and return.
    const status = rated !== null && reqEsp > rated ? "OVER" : verify ? "VERIFY" : "OK";
    const espText =
      rated !== null
        ? `ESP ${airPressureText(reqEsp, context.units, rated)} ${status}`
        : `${verify ? "EST" : "REQ"} ESP ${airPressureText(reqEsp, context.units)}`;
    roots[i] = {
      ...r,
      lines: [...r.lines, { text: espText, bold: true }],
    };
  }

  return { roots, warnings, reads: [...reads].sort() };
}

// ------------------------------------------------------------------ layout

const UNIT_W = 32;
const UNIT_H_MIN = 16;
const TERM_SIZE = 7;
const HOOD_W = 11;
const HOOD_H = 7;
/** A part on the line (a damper, a fitting that splits the air): its box. */
const DEVICE_W = 7;
const DEVICE_H = 5;
const MARK_GAP_MM = 1.2;
/** The bar that closes a capped or open end. */
const END_MARK_H = 5;
/** A continuation mark (the letter that joins two rows or two sheets). */
const CONT_W = 7;
const CONT_H = 5;
/** From a run's start to its label, and the room its arrow takes ahead of the station. */
const LABEL_LEAD = 2.4;
const ARROW_ROOM = 8;
/** The short run into a continuation mark. */
const CONT_RUN = 12;
/** From a splitting part's box to the header its outlets leave. */
const SPLIT_GAP = 6;
const r2 = (v: number) => Math.round(v * 100) / 100;
const pt = (x: number, y: number): Vec2 => ({ x: r2(x), y: r2(y) });

/** How far apart stations sit. */
interface Spacing {
  /** The least length of a run off the unit, and of any other run, mm (a run is never shorter than its label). */
  readonly trunkMinMm: number;
  readonly runMinMm: number;
  /** A run's size over its airflow (two short lines) instead of both on one line. */
  readonly stacked: boolean;
  /** Row to row, mm. */
  readonly rowMm: number;
}

/** The spacing an air schematic has always drawn at. */
const STANDARD: Spacing = { trunkMinMm: 62, runMinMm: 64, stacked: false, rowMm: 16 };
/** Every run as long as its label, no longer. */
const SNUG: Spacing = { trunkMinMm: 20, runMinMm: 20, stacked: false, rowMm: 16 };
/** `compact`: size over airflow, so a station takes about half the width; the rows open up to hold the second line. */
const COMPACT: Spacing = { trunkMinMm: 20, runMinMm: 20, stacked: true, rowMm: 21 };

const TEXT_EM = emForCapHeight(ONE_LINE_TEXT_MM);

/** The width of a block of text that never wraps: the conservative per-character room every diagram label uses, or its measured width when its letters are wide. */
function textBoxWidth(lines: readonly OneLineTextLine[]): number {
  let w = 0;
  for (const l of lines) w = Math.max(w, l.text.length * EDGE_LABEL_CHAR_MM, textWidth(l.bold ? "bold" : "regular", l.text, TEXT_EM) + 0.8);
  return Math.ceil(w * 10) / 10;
}

function rectItem(at: Vec2, w: number, h: number, nodeId: string, weight: "thin" | "medium" | "heavy" = "medium"): OneLineItem {
  const a = pt(at.x - w / 2, at.y - h / 2);
  const b = pt(at.x + w / 2, at.y + h / 2);
  return { shape: "polyline", points: [a, pt(b.x, a.y), b, pt(a.x, b.y)], closed: true, weight, nodeId };
}

/** Crisp solid-looking junction dot at a branch tee / header connection. */
function junctionDot(at: Vec2, nodeId: string): OneLineItem[] {
  const r = 0.75;
  const r2s = 0.35;
  return [
    rectItem(at, r * 2, r * 2, nodeId, "heavy"),
    rectItem(at, r2s * 2, r2s * 2, nodeId, "heavy"),
  ];
}

/** Crisp ASHRAE directional airflow chevron at `tip` pointing along `dir` (+1 right = supply/discharge, -1 left = return/exhaust intake). */
function flowArrow(tip: Vec2, dir: 1 | -1, nodeId: string): OneLineItem {
  const len = 3.0;
  const half = 1.35;
  return {
    shape: "polyline",
    points: [pt(tip.x - dir * len, tip.y + half), tip, pt(tip.x - dir * len, tip.y - half)],
    weight: "medium",
    nodeId,
  };
}

/** A continuation node: where a wrapped row or the next sheet picks a line up (`from`), or where this one leaves it (`on`). */
const CONTINUATION = "continuation";
const isContinuation = (n: DiagramNode): boolean => n.kind === CONTINUATION;
/** A part on the line with something downstream of it: a damper or any other part the air passes through. */
const isInlinePart = (n: DiagramNode): boolean => n.role === "device" && n.children.length > 0;
const isDeadEnd = (n: DiagramNode): boolean => n.kind === "cap" || n.kind === "open_end";

/** The symbol a station draws, with its left edge at `left` on the line at `y`. */
function stationSymbol(n: DiagramNode, left: number, y: number): { readonly items: OneLineItem[]; readonly w: number; readonly h: number } {
  if (isDeadEnd(n)) {
    // A cap closes the duct: a heavy bar across the line. An open end is the same bar, dashed (nothing closes it yet).
    const bar: OneLineItem = { shape: "line", points: [pt(left, y - END_MARK_H / 2), pt(left, y + END_MARK_H / 2)], weight: n.kind === "cap" ? "heavy" : "medium", nodeId: n.id, ...(n.kind === "open_end" ? { dashed: true } : {}) };
    return { items: [bar], w: 0, h: END_MARK_H };
  }
  if (isInlinePart(n)) {
    const at = pt(left + DEVICE_W / 2, y);
    const items: OneLineItem[] = [rectItem(at, DEVICE_W, DEVICE_H, n.id, "medium")];
    // A damper: its blade across the box.
    if (n.kind === "damper") items.push({ shape: "line", points: [pt(left, y - DEVICE_H / 2), pt(left + DEVICE_W, y + DEVICE_H / 2)], weight: "thin", nodeId: n.id });
    return { items, w: DEVICE_W, h: DEVICE_H };
  }
  if (n.kind === "discharge") {
    // Roof exhaust discharge hood / louver silhouette (sloped cap + throat)
    const at = pt(left + HOOD_W / 2, y);
    const hw = HOOD_W / 2;
    const hh = HOOD_H / 2;
    return {
      w: HOOD_W,
      h: HOOD_H,
      items: [
        // Sloped hood cap outline
        {
          shape: "polyline",
          points: [pt(at.x - hw, at.y - hh), pt(at.x - hw, at.y + hh), pt(at.x + hw * 0.6, at.y + hh), pt(at.x + hw, at.y - hh)],
          closed: true,
          weight: "medium",
          nodeId: n.id,
        },
        // Louver slats on the discharge face
        { shape: "line", points: [pt(at.x + hw * 0.1, at.y + hh * 0.35), pt(at.x + hw * 0.72, at.y + hh * 0.35)], weight: "thin", nodeId: n.id },
        { shape: "line", points: [pt(at.x + hw * 0.1, at.y - hh * 0.25), pt(at.x + hw * 0.85, at.y - hh * 0.25)], weight: "thin", nodeId: n.id },
      ],
    };
  }
  const at = pt(left + TERM_SIZE / 2, y);
  const h = TERM_SIZE / 2;
  const out: OneLineItem[] = [rectItem(at, TERM_SIZE, TERM_SIZE, n.id, "medium")];
  if (n.service === "supply_air") {
    // ASHRAE Supply Diffuser: square with diagonal X
    out.push(
      { shape: "line", points: [pt(at.x - h, at.y - h), pt(at.x + h, at.y + h)], weight: "thin", nodeId: n.id },
      { shape: "line", points: [pt(at.x - h, at.y + h), pt(at.x + h, at.y - h)], weight: "thin", nodeId: n.id },
    );
  } else if (n.service === "return_air") {
    // ASHRAE Return Grille: square with single diagonal /
    out.push({ shape: "line", points: [pt(at.x - h, at.y - h), pt(at.x + h, at.y + h)], weight: "thin", nodeId: n.id });
  } else if (n.service === "exhaust_air") {
    // ASHRAE Exhaust Grille: square with diagonal \ and inner frame
    out.push(
      { shape: "line", points: [pt(at.x - h, at.y + h), pt(at.x + h, at.y - h)], weight: "thin", nodeId: n.id },
      rectItem(at, TERM_SIZE * 0.5, TERM_SIZE * 0.5, n.id, "thin"),
    );
  }
  return { items: out, w: TERM_SIZE, h: TERM_SIZE };
}

function symbolWidth(n: DiagramNode): number {
  if (isDeadEnd(n)) return 0;
  if (isContinuation(n)) return CONT_W;
  if (isInlinePart(n)) return DEVICE_W;
  return n.kind === "discharge" ? HOOD_W : TERM_SIZE;
}

function isReturnFlow(n: DiagramNode): boolean {
  if (n.kind === "discharge") return false;
  return n.service === "return_air" || n.service === "exhaust_air" || n.service === "relief_air";
}

function isDashedFlow(n: DiagramNode): boolean {
  if (n.kind === "discharge") return false;
  return isReturnFlow(n) || n.service === "outside_air";
}

function portLabelOf(c: DiagramNode): string {
  if (c.kind === "discharge" || c.feed?.label?.startsWith("DISCH")) return "OUT";
  return airServiceTag(c.service);
}

/** What a run prints over its line: size and airflow on one line, or (stacked) the size over the airflow. */
function runLabelLines(n: DiagramNode, spacing: Spacing): OneLineTextLine[] {
  // The run into a continuation mark is labelled where it carries on, once.
  if (isContinuation(n)) return [];
  const parts = [n.feed?.label, n.feed?.load].filter((s): s is string => typeof s === "string" && s.length > 0);
  if (parts.length === 0) return [];
  return spacing.stacked ? parts.map((text) => ({ text })) : [{ text: parts.join(" · ") }];
}

/** How far a station's mark, centred under its symbol, reaches left of the symbol (into the run that feeds it). */
function markOverhang(n: DiagramNode): number {
  return isInlinePart(n) ? Math.max(0, (textBoxWidth(n.lines) - DEVICE_W) / 2) : 0;
}

/** The least length of the run into `n`: its label, then its arrow (and any mark that reaches back under it). */
function runNeed(n: DiagramNode, spacing: Spacing): number {
  if (isContinuation(n)) return CONT_RUN;
  const lines = runLabelLines(n, spacing);
  const tail = Math.max(ARROW_ROOM, markOverhang(n) + 1.5);
  return lines.length === 0 ? LABEL_LEAD + tail : LABEL_LEAD + textBoxWidth(lines) + tail;
}

/** Where what a station feeds leaves it, measured from the station's left edge. */
function outletOffset(n: DiagramNode): number {
  if (n.role === "branch" && !isContinuation(n)) return 0;
  if (isInlinePart(n)) return n.children.length > 1 ? DEVICE_W + Math.max(SPLIT_GAP, markOverhang(n) + 2.5) : DEVICE_W;
  return symbolWidth(n);
}

/** Where each depth's stations start (their left edge), from the runs and symbols of the forest drawn. */
interface Columns {
  /** Left edge of the stations at each depth; depth 0 is the roots' centre line. */
  readonly x: readonly number[];
  /** The width each depth past the roots adds (its run and what the depth before it needs to leave). */
  readonly widths: readonly number[];
}

function columnsOf(roots: readonly DiagramNode[], spacing: Spacing): Columns {
  const need: number[] = [];
  const outlet: number[] = [];
  const visit = (n: DiagramNode, depth: number) => {
    if (depth > 0) need[depth] = Math.max(need[depth] ?? 0, runNeed(n, spacing), isContinuation(n) ? 0 : depth === 1 ? spacing.trunkMinMm : spacing.runMinMm);
    if (n.children.length > 0) outlet[depth] = Math.max(outlet[depth] ?? 0, depth === 0 ? (isContinuation(n) ? CONT_W / 2 : UNIT_W / 2) : outletOffset(n));
    for (const c of n.children) visit(c, depth + 1);
  };
  for (const r of roots) visit(r, 0);
  const x: number[] = [0];
  const widths: number[] = [0];
  for (let d = 1; d < need.length; d++) {
    widths[d] = r2((outlet[d - 1] ?? 0) + Math.ceil(need[d] ?? 0));
    x[d] = r2((x[d - 1] ?? 0) + (widths[d] ?? 0));
  }
  return { x, widths };
}

/** One row of a wrapped diagram, or one sheet of a split one: the stations it draws. */
type Band = readonly DiagramNode[];

/** What the marks at a cut say, given the band they are drawn on (0-based). */
interface ContinuationWords {
  /** Beside the mark where a line leaves band `band`. */
  on(band: number): string;
  /** Beside the mark where a line arrives on band `band`. */
  from(band: number): string;
}

/** A, B … Z, AA, AB …: the letter that joins the two halves of a cut line. */
function continuationMark(index: number): string {
  let n = index;
  let out = "";
  do {
    out = String.fromCharCode(65 + (n % 26)) + out;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return out;
}

/**
 * Cut the forest across its depth at `cuts` (ascending depths, each the first depth of the next band). A line that
 * crosses a cut ends on a lettered mark in one band and starts from the same letter in the next, so every station is
 * drawn once and every cut can be followed. Stations keep their ids; a mark's id is its station's plus `:cont-on` /
 * `:cont-from`.
 */
function cutBands(roots: readonly DiagramNode[], cuts: readonly number[], words: ContinuationWords): Band[] {
  if (cuts.length === 0) return [roots];
  // Every station sitting exactly on a cut, in drawing order: it starts a line of the next band.
  const crossing: DiagramNode[][] = cuts.map(() => []);
  // A sheet can itself wrap. Keep the letters that already refer to neighbouring sheets distinct.
  const reserved = new Set<string>();
  const scan = (n: DiagramNode, depth: number) => {
    if (isContinuation(n)) {
      reserved.add(n.name);
    } else {
      const k = cuts.indexOf(depth);
      if (k >= 0) crossing[k]?.push(n);
    }
    for (const c of n.children) scan(c, depth + 1);
  };
  for (const r of roots) scan(r, 0);
  const markOf = new Map<string, string>();
  let next = 0;
  for (const list of crossing) {
    for (const n of list) {
      while (reserved.has(continuationMark(next))) next++;
      markOf.set(n.id, continuationMark(next++));
    }
  }

  const stub = (n: DiagramNode, side: "on" | "from", band: number, children: readonly DiagramNode[]): DiagramNode => {
    const mark = markOf.get(n.id) ?? "";
    return {
      id: `${n.id}:cont-${side}`,
      elementId: null,
      kind: CONTINUATION,
      labelKind: "equipment",
      name: mark,
      lines: [{ text: side === "on" ? words.on(band) : words.from(band) }],
      levelId: null,
      service: n.service,
      ...(side === "on" && n.feed ? { feed: n.feed } : {}),
      children,
      role: side === "on" ? "terminal" : "source",
    };
  };
  /** `n` and what it feeds, down to the cut that ends band `band` (stations on it become marks). */
  const upTo = (n: DiagramNode, depth: number, band: number): DiagramNode => {
    const end = cuts[band];
    if (end === undefined || n.children.length === 0) return n;
    return { ...n, children: n.children.map((c) => (depth + 1 === end && !isContinuation(c) ? stub(c, "on", band, []) : upTo(c, depth + 1, band))) };
  };
  const bands: Band[] = [roots.map((r) => upTo(r, 0, 0))];
  cuts.forEach((depth, k) => {
    bands.push((crossing[k] ?? []).map((n) => stub(n, "from", k + 1, [upTo(n, depth, k + 1)])));
  });
  return bands.filter((b) => b.length > 0);
}

/** The cut depths that split the forest's depths into `count` bands of about the same width. */
function balancedCuts(columns: Columns, count: number): number[] {
  const depths = columns.widths.map((_, d) => d).slice(1);
  if (depths.length < 2 || count < 2) return [];
  const slices = partitionBalanced(depths, depths.map((d) => columns.widths[d] ?? 0), count);
  return slices.slice(1).flatMap((slice) => (slice[0] !== undefined ? [slice[0]] : []));
}

export interface AirSchematicLayoutOptions {
  readonly units?: UnitSystem;
  readonly elements?: Elements;
  readonly highlightCriticalPath?: boolean;
  readonly systemKinds?: readonly string[];
  /** Size over airflow on every run, so stations sit about half as far apart. Absent with `maxWidthMm`: only when the drawing would not fit. */
  readonly compact?: boolean;
  /** The widest the drawing may be, mm. Stations tighten to fit, then the line wraps onto rows joined by lettered marks. */
  readonly maxWidthMm?: number;
  /** One sheet (1-based) of the drawing split across `sheetCount` sheets (or as many `maxWidthMm` wide sheets as it takes). */
  readonly sheetIndex?: number;
  readonly sheetCount?: number;
  /** The sheets' own numbers, in order, for the continuation marks ("CONT. ON SHEET M-502"). */
  readonly sheetNumbers?: readonly string[];
  /** Printed over the drawing. */
  readonly title?: string;
  /** Printed under the drawing as a numbered block. */
  readonly notes?: readonly string[];
}

/**
 * Publication-grade ASHRAE HVAC air schematic layout:
 * - Source units (RTU, AHU, EF) on the left with crisp unwrapped SA / RA / EA / DISCH port stubs aligned horizontally to each trunk.
 * - Single clean vertical branch header bus with solid junction dots (zero floating mystery squares, zero overlapping vertical lines).
 * - Crisp ASHRAE terminal symbols (X = supply diffuser, / = return grille, \+box = exhaust grille, sloped hood = roof discharge) with mark + airflow cleanly to the right.
 * - A part on the line (a damper, a fitting that splits the air) drawn once, on the line, with its mark under it; a cap or an open end as a bar across the line.
 * - Duct size & airflow labels floating cleanly ABOVE each horizontal line with directional airflow arrowheads (zero white masks erasing lines).
 * - Every run is at least as long as its label, so no label reaches the station at its end; `compact`, `maxWidthMm`
 *   and `sheetIndex` / `sheetCount` tighten, wrap and split the drawing (the shared diagram pagination rules).
 */
export function layoutAirSchematic(inputRoots: readonly DiagramNode[], opts: AirSchematicLayoutOptions = {}): DiagramGraphLayoutResult {
  const units = opts.units ?? "imperial";
  const highlightCritical = opts.highlightCriticalPath === true && opts.elements !== undefined;
  const pressure = highlightCritical && opts.elements ? computeAirPressureSummary(opts.elements, airSystems(opts.elements, opts.systemKinds)) : null;
  // Include inline pressure labels before measuring columns so the fitted and paginated drawings reserve space for them.
  const withPartLoss = (n: DiagramNode): DiagramNode => {
    const loss = isInlinePart(n) && n.elementId ? pressure?.partLossInWcByElementId.get(n.elementId) : undefined;
    const lines = loss === undefined ? n.lines : [...n.lines, { text: `ΔP ${airPressureText(loss, units)}` }];
    return { ...n, lines, children: n.children.map(withPartLoss) };
  };
  const roots = pressure?.partLossInWcByElementId.size ? inputRoots.map(withPartLoss) : inputRoots;
  const draw = (bands: readonly Band[], spacing: Spacing) => drawBands(bands, spacing, pressure, units);
  const widthOf = (r: DiagramGraphLayoutResult) => r.extent.max.x - r.extent.min.x;
  const maxWidth = opts.maxWidthMm !== undefined && Number.isFinite(opts.maxWidthMm) && opts.maxWidthMm > 0 ? opts.maxWidthMm : undefined;
  const fits = (r: DiagramGraphLayoutResult) => maxWidth === undefined || widthOf(r) <= maxWidth + 0.01;
  const finish = (r: DiagramGraphLayoutResult, title: string | undefined, notes: readonly string[] | undefined): DiagramGraphLayoutResult => {
    if (r.items.length === 0 || (!title && !(notes && notes.length > 0))) return r;
    const items = [...r.items];
    appendDiagramTitleAndNotes(items, { ...(title ? { title } : {}), ...(notes ? { notes } : {}), ...(maxWidth !== undefined ? { maxWidthMm: maxWidth } : {}) });
    return { ...r, items, extent: oneLineItemsExtent(items) };
  };

  let page = roots;
  let title = opts.title;
  let notes = opts.notes;
  if (diagramWantsSheets(opts)) {
    // One sheet of a split drawing: the sheet count, the sheet an index names and the callout words are every paginated diagram's.
    const spacing = opts.compact === true ? COMPACT : STANDARD;
    const count = diagramSheetCount(widthOf(draw([roots], spacing)), { ...(opts.sheetCount !== undefined ? { sheetCount: opts.sheetCount } : {}), ...(maxWidth !== undefined ? { maxWidthMm: maxWidth } : {}) });
    const label = (band: number) => diagramSheetLabel(band + 1, opts.sheetNumbers);
    const words: ContinuationWords = { on: (band) => diagramContinuationText("on", label(band + 1)), from: (band) => diagramContinuationText("from", label(band - 1)) };
    const bands = cutBands(roots, balancedCuts(columnsOf(roots, spacing), count), words);
    const index = diagramSheetIndex(opts.sheetIndex, bands.length);
    page = bands[index - 1] ?? roots;
    title = diagramSheetTitle(opts.title, index, bands.length);
    notes = diagramSheetNotes(opts.notes, index, bands.length);
  }

  // Sheet cuts balance column widths. Fit the selected page including its continuation labels,
  // just as we fit an unsplit drawing, without changing which stations belong to each sheet.
  const tries: readonly Spacing[] = maxWidth === undefined ? [opts.compact === true ? COMPACT : STANDARD] : opts.compact === true ? [COMPACT] : opts.compact === false ? [STANDARD, SNUG] : [STANDARD, SNUG, COMPACT];
  let best = draw([page], tries[0] ?? STANDARD);
  let tightest = tries[0] ?? STANDARD;
  for (const spacing of tries.slice(1)) {
    if (fits(best)) break;
    best = draw([page], spacing);
    tightest = spacing;
  }
  if (!fits(best)) {
    // Still too wide at the tightest spacing: wrap the line onto rows, each picking up where the row above left off.
    const columns = columnsOf(page, tightest);
    const words: ContinuationWords = { on: () => "CONT. BELOW", from: () => "CONT. FROM ABOVE" };
    for (let rows = 2; rows <= Math.min(columns.widths.length - 1, 20); rows++) {
      const wrapped = draw(cutBands(page, balancedCuts(columns, rows), words), tightest);
      if (widthOf(wrapped) < widthOf(best)) best = wrapped;
      if (fits(best)) break;
    }
  }
  return finish(best, title, notes);
}

/** Draw the bands one under another (one band: the whole drawing, or one sheet of it). */
function drawBands(bands: readonly Band[], spacing: Spacing, pressure: AirPressureSummary | null, units: UnitSystem): DiagramGraphLayoutResult {
  const items: OneLineItem[] = [];
  const nodes: DiagramLayoutNode[] = [];
  const pieces: Record<string, DiagramPieceRef> = {};
  const ranges: Record<string, readonly [number, number]> = {};
  const entries: Record<string, Vec2> = {};

  const nodeOnCriticalPath = (n: DiagramNode): boolean => {
    if (!pressure) return false;
    if (n.elementId && (pressure.criticalEndIds.has(n.elementId) || pressure.criticalElementIds.has(n.elementId))) return true;
    if (n.feed?.elementIds?.some((id) => pressure.criticalElementIds.has(id))) return true;
    return n.children.some((c) => nodeOnCriticalPath(c));
  };

  const edgeOnCriticalPath = (n: DiagramNode): boolean => {
    if (!pressure) return false;
    if (n.feed?.elementIds?.some((id) => pressure.criticalElementIds.has(id))) return true;
    return n.children.length === 0 ? Boolean(n.elementId && pressure.criticalEndIds.has(n.elementId)) : nodeOnCriticalPath(n);
  };

  // Step 1: Assign clean top-to-bottom Y coordinates to every node (leaves stack a row apart; branch headers center vertically across their children).
  const yOf = new Map<string, number>();
  let cursorY = 0;

  const assignY = (n: DiagramNode, depth: number): number => {
    if (n.children.length === 0) {
      const y = r2(cursorY);
      cursorY -= spacing.rowMm;
      yOf.set(n.id, y);
      return y;
    }
    const childYs: number[] = [];
    n.children.forEach((c, idx) => {
      if (depth === 0 && idx > 0 && !isContinuation(n)) cursorY -= 8; // crisp visual break between RA, SA, and DISCH trunks off one unit
      childYs.push(assignY(c, depth + 1));
    });
    const y = r2(((childYs[0] ?? 0) + (childYs[childYs.length - 1] ?? 0)) / 2);
    // A pressure line under an inline mark may reach the duct label above
    // the next leaf. Open just that gap, once for the lowest mark in a chain.
    if (isInlinePart(n) && n.lines.length > 1) {
      const bottom = y - DEVICE_H / 2 - MARK_GAP_MM - n.lines.length * EDGE_LABEL_LINE_MM;
      cursorY = Math.min(cursorY, bottom - MARK_GAP_MM - edgeLabelTopY(0, spacing.stacked ? 2 : 1));
    }
    yOf.set(n.id, y);
    return y;
  };

  /** Draw a clean horizontal duct run from `from` to `toX` (same Y) with directional arrowhead and its label cleanly ABOVE the line. */
  const drawRun = (n: DiagramNode, from: Vec2, toX: number, pieceId: string) => {
    const to = pt(toX, from.y);
    const dashed = isDashedFlow(n);
    const isCrit = edgeOnCriticalPath(n);
    const dir: 1 | -1 = isReturnFlow(n) ? -1 : 1;
    items.push({
      shape: "line",
      points: [from, to],
      weight: isCrit ? "heavy" : "medium",
      nodeId: pieceId,
      ...(dashed ? { dashed: true } : {}),
    });
    // Place airflow chevron cleanly in the open right zone of the horizontal run (clear of labels on the left)
    const span = to.x - from.x;
    // A capped stub has no load, even when its line is split across rows.
    if (span >= 8 && n.feed?.load !== undefined) {
      const arrowX = dir === 1 ? r2(to.x - Math.min(7, span * 0.18)) : r2(to.x - Math.min(10, span * 0.24));
      items.push(flowArrow(pt(arrowX, to.y), dir, pieceId));
    }
    const lines = runLabelLines(n, spacing);
    const label = lines.map((l) => l.text).join(" · ");
    if (lines.length > 0) {
      // The column is as long as its longest label plus the arrow, so the label ends before the station it runs to.
      items.push({
        shape: "text",
        at: pt(from.x + LABEL_LEAD, edgeLabelTopY(to.y, lines.length)),
        widthMm: textBoxWidth(lines),
        lines,
        nodeId: pieceId,
        role: "conductor",
      });
    }
    const ids = n.feed?.elementIds ?? [];
    const first = n.feed?.selects ?? ids[0];
    if (first) pieces[pieceId] = { elementId: first, elementIds: ids, name: label ? `Duct ${label}` : "Duct" };
  };

  /** The mark of a part on the line, centred under its symbol (the run's own label is above the line). */
  const markUnder = (n: DiagramNode, centerX: number, y: number, symbolH: number) => {
    if (n.lines.length === 0) return;
    const w = textBoxWidth(n.lines);
    items.push({ shape: "text", at: pt(centerX - w / 2, y - symbolH / 2 - MARK_GAP_MM), widthMm: w, lines: n.lines, nodeId: n.id, role: "equipment", align: "center" });
  };

  /** A lettered continuation mark with its words (where the line carries on, or where it comes from). */
  const drawContinuation = (n: DiagramNode, left: number, y: number, wordsBefore: boolean) => {
    const center = pt(left + CONT_W / 2, y);
    items.push({ shape: "oval", center, text: n.name, widthMm: CONT_W, heightMm: CONT_H, nodeId: n.id });
    if (n.lines.length === 0) return;
    // The words sit on the open side of the letter, clear of the run and of every label along it.
    const w = textBoxWidth(n.lines);
    items.push({ shape: "text", at: pt(wordsBefore ? left - 2 - w : left + CONT_W + 2, y + 1.6), widthMm: w, lines: n.lines, nodeId: n.id, role: "note" });
  };

  const drawBand = (band: Band) => {
    const columns = columnsOf(band, spacing);
    const leftOf = (depth: number): number => columns.x[depth] ?? 0;

    /** Header bus across what `n` feeds, at `x`: one clean vertical line with a dot wherever a run leaves it between its ends. */
    const drawHeader = (n: DiagramNode, x: number, y: number, busId: string, depth: number) => {
      const childYs = n.children.map((c) => yOf.get(c.id) ?? y);
      const topY = Math.max(...childYs);
      const botY = Math.min(...childYs);
      if (Math.abs(topY - botY) > 0.05) {
        items.push({
          shape: "line",
          points: [pt(x, topY), pt(x, botY)],
          weight: nodeOnCriticalPath(n) ? "heavy" : "medium",
          nodeId: busId,
          ...(isDashedFlow(n) ? { dashed: true } : {}),
        });
      }
      // Solid junction dot where the feed meets the header
      items.push(...junctionDot(pt(x, y), busId));
      for (const c of n.children) {
        const cy = yOf.get(c.id) ?? y;
        // Solid tee junction dot for intermediate takeoffs along the vertical spine
        if (Math.abs(cy - topY) > 0.5 && Math.abs(cy - botY) > 0.5 && Math.abs(cy - y) > 0.5) {
          items.push(...junctionDot(pt(x, cy), busId));
        }
        emit(c, depth + 1, pt(x, cy));
      }
    };

    const emit = (n: DiagramNode, depth: number, from: Vec2 | null) => {
      const start = items.length;
      const y = yOf.get(n.id) ?? 0;
      const column = leftOf(depth);
      const pieceId = `piece:${n.id}`;

      if (n.role === "source" && isContinuation(n)) {
        // A line carried over from the row or sheet before: its letter, then on as drawn.
        drawContinuation(n, -CONT_W / 2, y, true);
        nodes.push({ id: n.id, name: n.name, center: pt(0, y), depth, kind: String(n.kind) });
        for (const c of n.children) emit(c, depth + 1, pt(CONT_W / 2, yOf.get(c.id) ?? y));
      } else if (n.role === "source") {
        const childYs = n.children.map((c) => yOf.get(c.id) ?? y);
        const topY = childYs.length > 0 ? Math.max(...childYs) : y;
        const botY = childYs.length > 0 ? Math.min(...childYs) : y;
        const unitH = Math.max(UNIT_H_MIN, r2(topY - botY + 12));
        const unitCenter = pt(0, r2((topY + botY) / 2));

        // Bold equipment enclosure
        items.push(rectItem(unitCenter, UNIT_W, unitH, n.id, "medium"));
        // Equipment mark cleanly inside the left side of the unit box, summary cleanly below the box
        const markLine = n.lines[0] ?? { text: n.name, bold: true };
        const summaryLines = n.lines.slice(1);
        items.push({
          shape: "text",
          at: pt(unitCenter.x - UNIT_W / 2 + 2.5, unitCenter.y + 1.6),
          // Up to the port tags on the right face, never under them.
          widthMm: UNIT_W - 14.5,
          lines: [markLine],
          nodeId: n.id,
          role: "equipment",
        });
        if (summaryLines.length > 0) {
          items.push({
            shape: "text",
            at: pt(unitCenter.x - UNIT_W / 2, unitCenter.y - unitH / 2 - 1.5),
            widthMm: Math.max(UNIT_W + 24, 48, textBoxWidth(summaryLines)),
            lines: summaryLines,
            nodeId: n.id,
            role: "equipment",
          });
        }
        nodes.push({ id: n.id, name: n.name, center: unitCenter, depth, kind: String(n.kind) });

        // Connect each trunk straight horizontally out of the right face of the equipment box!
        const rightX = r2(unitCenter.x + UNIT_W / 2);
        for (const c of n.children) {
          const cy = yOf.get(c.id) ?? unitCenter.y;
          // Unwrapped crisp port tag inside right edge of unit box (so RA/SA/EA/DISCH never wraps!)
          items.push({
            shape: "text",
            at: pt(rightX - 11.5, cy + 1.4),
            widthMm: 10.5,
            lines: [{ text: portLabelOf(c) }],
            nodeId: n.id,
            role: "conductor",
            align: "center",
          });
          emit(c, depth + 1, pt(rightX, cy));
        }
      } else if (n.role === "branch" && n.children.length > 0) {
        // Single clean vertical header bus spanning first child to last child — ZERO floating empty squares, ZERO overlapping vertical drops!
        if (from && n.feed) {
          entries[n.id] = from;
          drawRun(n, from, column, pieceId);
        }
        nodes.push({ id: n.id, name: n.name, center: pt(column, y), depth, kind: String(n.kind) });
        // Vertical header spine & junction dots use `n.id` so the branch header is itself directly draggable via DiagramLayer!
        drawHeader(n, column, y, n.id, depth);
      } else if (isContinuation(n)) {
        // The line carries on below, or on the next sheet: a short run into its letter.
        if (from) {
          entries[n.id] = from;
          drawRun(n, from, column, pieceId);
        }
        drawContinuation(n, column, y, false);
        nodes.push({ id: n.id, name: n.name, center: pt(column + CONT_W / 2, y), depth, kind: String(n.kind) });
      } else {
        // A part on the line, a terminal (diffuser / return grille / exhaust grille / discharge hood), or the end of a capped or open duct
        // (a closed end with nothing to say about its run sits a short stub past the takeoff before it, not a column away).
        const left = from && isDeadEnd(n) && runLabelLines(n, spacing).length === 0 ? Math.min(column, r2(from.x + CONT_RUN)) : column;
        const sym = stationSymbol(n, left, y);
        const center = pt(left + sym.w / 2, y);
        if (from && n.feed) {
          entries[n.id] = from;
          drawRun(n, from, left, pieceId);
        }
        items.push(...sym.items);
        nodes.push({ id: n.id, name: n.name, center, depth, kind: String(n.kind) });
        if (isInlinePart(n)) {
          // Drawn once, on the line, its mark under it: what it feeds leaves its far side (through a header when it splits the air).
          markUnder(n, center.x, y, sym.h);
          const out = left + sym.w;
          if (n.children.length === 1) {
            for (const c of n.children) emit(c, depth + 1, pt(out, yOf.get(c.id) ?? y));
          } else {
            const busX = left + outletOffset(n);
            const busId = `${n.id}:header`;
            items.push({ shape: "line", points: [pt(out, y), pt(busX, y)], weight: nodeOnCriticalPath(n) ? "heavy" : "medium", nodeId: busId, ...(isDashedFlow(n) ? { dashed: true } : {}) });
            drawHeader(n, busX, y, busId, depth);
          }
        } else if (!isDeadEnd(n)) {
          const isCritTerminal = Boolean(pressure && n.elementId && pressure.criticalEndIds.has(n.elementId));
          if (isCritTerminal) {
            // Double heavy border around governing critical terminal (matching Domestic Water Riser convention)
            items.push(rectItem(center, sym.w + 2.2, sym.h + 2.2, `${n.id}:crit-ring`, "heavy"));
          }
          if (n.lines.length > 0) {
            const lossInWc = pressure && n.elementId ? pressure.endLossInWcByElementId.get(n.elementId) : undefined;
            const termLines =
              isCritTerminal && lossInWc !== undefined
                ? [...n.lines, { text: `CRIT · ΔP ${airPressureText(lossInWc, units)}`, bold: true }]
                : n.lines;
            // Place terminal mark + airflow (+ CRIT ΔP when governing) cleanly to the RIGHT of the symbol
            items.push({
              shape: "text",
              at: pt(center.x + sym.w / 2 + 2.8, y + 2.6),
              widthMm: textBoxWidth(termLines),
              lines: termLines,
              nodeId: n.id,
              role: "equipment",
            });
          }
          for (const c of n.children) emit(c, depth + 1, pt(left + sym.w, yOf.get(c.id) ?? y));
        }
      }

      ranges[n.id] = [start, items.length];
    };

    band.forEach((r, idx) => {
      if (idx > 0) cursorY -= isContinuation(r) ? 4 : 16; // crisp separation between independent equipment units (e.g. EF-1 vs RTU-1)
      assignY(r, 0);
    });
    for (const r of band) emit(r, 0, null);
  };

  bands.forEach((band, idx) => {
    // A wrapped row starts well under the one above it, clear of its unit's summary and its lowest labels.
    if (idx > 0) cursorY -= 18;
    drawBand(band);
  });
  return {
    items,
    extent: items.length > 0 ? oneLineItemsExtent(items) : { min: pt(0, 0), max: pt(0, 0) },
    nodes,
    ranges,
    entries,
    pieces,
  };
}

const NO_STORED_SPEC: PackRefusal = { refused: "An air schematic is drawn from the model's ducts, not from a stored spec" };

export const AIR_SCHEMATIC_GRAPH_ROW: DiagramGraphDef = {
  kind: AIR_SCHEMATIC_KIND,
  ui: {
    schematicHints: true,
    emptyMessage: "nothing to draw yet. Place HVAC equipment and route ducts or hydronic piping from the Mechanical tab.",
  },
  build: (elements, hints, context) => airSchematicGraph(elements, hints, context),
};

/** The engineer's hints the air schematic's layout reads: the critical path, and everything that fits, splits and titles the drawing. */
export function airSchematicLayoutOptions(input: Pick<DiagramGraphLayoutInput, "elements" | "hints" | "units">): AirSchematicLayoutOptions {
  const h = input.hints;
  return {
    elements: input.elements,
    units: input.units ?? "imperial",
    highlightCriticalPath: h.highlightCriticalPath === true,
    ...(h.systemKinds ? { systemKinds: h.systemKinds } : {}),
    ...(h.compact !== undefined ? { compact: h.compact } : {}),
    ...(h.maxWidthMm !== undefined ? { maxWidthMm: h.maxWidthMm } : {}),
    ...(h.sheetIndex !== undefined ? { sheetIndex: h.sheetIndex } : {}),
    ...(h.sheetCount !== undefined ? { sheetCount: h.sheetCount } : {}),
    ...(h.sheetNumbers !== undefined ? { sheetNumbers: h.sheetNumbers } : {}),
    ...(h.title ? { title: h.title } : {}),
    ...(h.notes && h.notes.length > 0 ? { notes: h.notes } : {}),
  };
}

export const AIR_SCHEMATIC_LAYOUT_ROW: DiagramLayoutRow = {
  kind: AIR_SCHEMATIC_KIND,
  label: LABEL,
  serviceSections: false,
  check: () => null,
  layout: () => NO_STORED_SPEC,
  layoutGraph: (input: DiagramGraphLayoutInput) => layoutAirSchematic(input.roots, airSchematicLayoutOptions(input)),
};
