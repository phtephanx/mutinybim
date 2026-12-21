import { loadPointAt } from "../load-points/model";
import type { BimElement, ElementId } from "../types";
import { isPlumbRiserSegment, linksOf } from "./geometry";
import { RUN_FACE_PORT, TAP_FITTING, type PortRef, type RunFitting, type RunSegment } from "./types";

type Elements = Readonly<Record<string, BimElement>>;

/** Why a `run_fitting` is orphaned and serves no live run or hosted inline function. */
export type OrphanedFittingReason = "zero_links" | "dead_branch_takeoff" | "fitting_only_island";

/** True for branch takeoffs hosted on a continuous trunk (every hosted fitting except inline accessories). */
export function isBranchTakeoff(el: RunFitting): boolean {
  return el.host !== undefined && el.fittingType !== "accessory";
}

/** A face-mounted part is served at the tap itself, without a downstream segment. */
export function isFaceConnection(elements: Elements, f: RunFitting): boolean {
  const link = f.ports[0]?.link;
  return !!f.host && f.fittingType === TAP_FITTING && f.ports.length === 1 && f.ports[0]?.id === RUN_FACE_PORT && !!link && elements[link.elementId]?.kind === "part";
}

/** True for an inline accessory (`accessory`) still hosted on an existing run segment. */
export function isHostedAccessory(
  elements: Elements,
  el: RunFitting,
  excluded?: ReadonlySet<ElementId>,
): boolean {
  if (el.fittingType !== "accessory" || !el.host) return false;
  if (excluded?.has(el.host.segmentId)) return false;
  return elements[el.host.segmentId]?.kind === "run_segment";
}

/** True when a fitting port either links to a live non-excluded element or hosts a non-excluded load point. */
function portHasLiveLoadPoint(
  elements: Elements,
  el: RunFitting,
  portId: string,
  excluded?: ReadonlySet<ElementId>,
): boolean {
  const lp = loadPointAt(elements, el.id, portId);
  return lp !== null && !excluded?.has(lp.id);
}

interface FittingComponentAnalysis {
  readonly component: RunFitting[];
  readonly anchored: boolean;
}

/**
 * Walk a connected cluster of surviving `run_fitting` elements and determine
 * whether the cluster is anchored to a live run or valid part-to-part joint.
 *
 * A fitting cluster is anchored when:
 * - it contains a hosted inline accessory on a live segment, OR
 * - it touches at least one live `run_segment` or `load_point`, OR
 * - it bridges at least two distinct part connectors (direct `join_parts`), OR
 * - it is a single `cap` sealing one part connector.
 *
 * A non-cap fitting (e.g. a reducer/transition or elbow) left hanging off a
 * single part connector with zero live `run_segment`s is NOT anchored — it is
 * an abandoned stub that would block re-routing to that connector.
 */
function analyzeFittingComponent(
  elements: Elements,
  seed: RunFitting,
  excluded?: ReadonlySet<ElementId>,
): FittingComponentAnalysis {
  const component: RunFitting[] = [];
  const seen = new Set<ElementId>([seed.id]);
  const queue: RunFitting[] = [seed];
  let hasRunOrLoadAnchor = false;
  const partConnectorAnchors = new Set<string>();

  while (queue.length > 0) {
    const cur = queue.shift() as RunFitting;
    component.push(cur);
    if (isHostedAccessory(elements, cur, excluded)) {
      hasRunOrLoadAnchor = true;
    }
    for (const p of cur.ports) {
      if (portHasLiveLoadPoint(elements, cur, p.id, excluded)) {
        hasRunOrLoadAnchor = true;
      }
      const link = p.link;
      if (!link || excluded?.has(link.elementId)) continue;
      const target = elements[link.elementId];
      if (!target) continue;
      if (target.kind === "run_segment" || target.kind === "load_point") {
        hasRunOrLoadAnchor = true;
      } else if (target.kind === "part") {
        if (cur.host && isFaceConnection(elements, cur) && !excluded?.has(cur.host.segmentId) && elements[cur.host.segmentId]?.kind === "run_segment") hasRunOrLoadAnchor = true;
        partConnectorAnchors.add(`${target.id}:${link.port}`);
      } else if (target.kind === "run_fitting" && !seen.has(target.id)) {
        seen.add(target.id);
        queue.push(target);
      }
    }
  }

  const anchored =
    hasRunOrLoadAnchor ||
    partConnectorAnchors.size >= 2 ||
    (partConnectorAnchors.size === 1 && component.length === 1 && component[0]!.fittingType === "cap");

  return { component, anchored };
}

/**
 * Inspect a single `run_fitting` and explain why it is orphaned, or return `null`
 * when it belongs to a live run, a valid part-to-part joint, a capped port, or
 * a hosted inline accessory on a live segment.
 *
 * Complexity: O(k) local walk across immediately linked fittings (zero full-model scans).
 */
export function orphanedFittingReason(
  elements: Elements,
  el: RunFitting,
  excluded?: ReadonlySet<ElementId>,
): OrphanedFittingReason | null {
  if (isHostedAccessory(elements, el, excluded)) return null;

  const liveLinks: PortRef[] = [];
  for (const p of el.ports) {
    if (p.link && !excluded?.has(p.link.elementId) && elements[p.link.elementId]) {
      liveLinks.push(p.link);
    } else if (portHasLiveLoadPoint(elements, el, p.id, excluded)) {
      return null;
    }
  }

  if (liveLinks.length === 0) {
    if (isBranchTakeoff(el) && el.host && !excluded?.has(el.host.segmentId) && elements[el.host.segmentId]?.kind === "run_segment") {
      return "dead_branch_takeoff";
    }
    return "zero_links";
  }

  const { anchored } = analyzeFittingComponent(elements, el, excluded);
  return anchored ? null : "fitting_only_island";
}

/**
 * Given a delete's `removed` set and the surviving neighbors whose links were
 * cut, return every surviving `run_fitting` that would become orphaned
 * (zero-link fittings, dead trunk-hosted branch takeoffs, fitting-only islands,
 * or non-cap fittings left dangling from a single part connector with no live
 * run segments).
 *
 * Inspects only connected fitting components reachable from `cutNeighbors`
 * (O(local cuts), never scans the full model).
 */
export function findOrphanedFittingsAfterDelete(
  elements: Elements,
  removed: ReadonlySet<ElementId>,
  cutNeighbors: Iterable<ElementId>,
): ElementId[] {
  const checked = new Set<ElementId>();
  const orphaned: ElementId[] = [];

  for (const seedId of cutNeighbors) {
    if (removed.has(seedId) || checked.has(seedId)) continue;
    const seed = elements[seedId];
    if (seed?.kind !== "run_fitting") continue;

    const { component, anchored } = analyzeFittingComponent(elements, seed, removed);
    for (const f of component) checked.add(f.id);
    if (!anchored) {
      for (const f of component) orphaned.push(f.id);
    }
  }

  return orphaned;
}

export interface FreedPartConnector {
  readonly partId: ElementId;
  readonly connectorId: string;
}

export interface BranchCollection {
  /** Every run segment and fitting in the branch, including its trunk takeoff(s). */
  readonly elementIds: readonly ElementId[];
  readonly segmentIds: readonly ElementId[];
  readonly fittingIds: readonly ElementId[];
  /** Hosted takeoffs (`tap`, `tee`, `wye`) whose host trunks stay intact. */
  readonly takeoffIds: readonly ElementId[];
  /** Surviving host trunks that the removed branch left from. */
  readonly trunkIds: readonly ElementId[];
  /** Part connectors freed when the branch is removed. */
  readonly freedParts: readonly FreedPartConnector[];
}

export type BranchSeed =
  | ElementId
  | { readonly partId: ElementId; readonly connectorId: string };

/**
 * Walk a connected branch from a segment, fitting, takeoff, or part connector
 * and collect every segment and fitting belonging to it — including its hosted
 * trunk takeoff (`tap`/`tee`/`wye`) — without traversing onto the host trunk
 * itself. Optionally follows nested sub-branches hosted on segments in the
 * branch (`includeSubBranches`, default `true`).
 */
export function collectBranchElements(
  elements: Elements,
  seed: BranchSeed,
  options: { readonly includeSubBranches?: boolean } = {},
): BranchCollection {
  const includeSubBranches = options.includeSubBranches ?? true;
  const startIds: ElementId[] = [];
  if (typeof seed === "string") {
    if (elements[seed]) startIds.push(seed);
  } else {
    const part = elements[seed.partId];
    if (part?.kind === "part") {
      const link = part.links?.[seed.connectorId];
      if (link && elements[link.elementId]) startIds.push(link.elementId);
    }
  }

  const visited = new Set<ElementId>();
  const segmentIds: ElementId[] = [];
  const fittingIds: ElementId[] = [];
  const takeoffIds: ElementId[] = [];
  const trunkSet = new Set<ElementId>();
  const freedMap = new Map<string, FreedPartConnector>();
  const queue: ElementId[] = [];

  const enqueue = (id: ElementId) => {
    if (visited.has(id)) return;
    const el = elements[id];
    if (!el || (el.kind !== "run_segment" && el.kind !== "run_fitting")) return;
    visited.add(id);
    queue.push(id);
  };

  for (const id of startIds) enqueue(id);

  while (queue.length > 0) {
    const id = queue.shift() as ElementId;
    const el = elements[id];
    if (!el) continue;

    if (el.kind === "run_segment") {
      segmentIds.push(id);
      for (const [, link] of linksOf(el)) {
        const target = elements[link.elementId];
        if (!target) continue;
        if (target.kind === "part") {
          freedMap.set(`${target.id}:${link.port}`, { partId: target.id, connectorId: link.port });
        } else if (target.kind === "run_segment" || target.kind === "run_fitting") {
          enqueue(target.id);
        }
      }
      if (includeSubBranches) {
        for (const brId of el.branches) enqueue(brId);
      }
    } else if (el.kind === "run_fitting") {
      fittingIds.push(id);
      if (isBranchTakeoff(el) && el.host) {
        takeoffIds.push(id);
        trunkSet.add(el.host.segmentId);
      }
      for (const [, link] of linksOf(el)) {
        const target = elements[link.elementId];
        if (!target) continue;
        if (target.kind === "part") {
          freedMap.set(`${target.id}:${link.port}`, { partId: target.id, connectorId: link.port });
        } else if (target.kind === "run_segment" || target.kind === "run_fitting") {
          enqueue(target.id);
        }
      }
    }
  }

  // A trunk segment that was itself collected (nested sub-branch) is not a surviving trunk.
  for (const id of visited) trunkSet.delete(id);

  return {
    elementIds: [...segmentIds, ...fittingIds],
    segmentIds,
    fittingIds,
    takeoffIds,
    trunkIds: [...trunkSet],
    freedParts: [...freedMap.values()],
  };
}

/**
 * An in-line fitting (not hosted on a trunk, not a cap) that loses at least one
 * side to `removed` and keeps at most one side joined to something (a piece, a
 * part, a load point): it no longer joins anything to anything.
 */
function isOneSidedAfter(elements: Elements, el: RunFitting, removed: ReadonlySet<ElementId>): boolean {
  if (el.host || el.fittingType === "cap" || el.fittingType === "accessory") return false;
  let lost = false;
  let kept = 0;
  for (const p of el.ports) {
    if (p.link && removed.has(p.link.elementId)) {
      lost = true;
      continue;
    }
    if ((p.link && elements[p.link.elementId]) || portHasLiveLoadPoint(elements, el, p.id, removed)) kept += 1;
  }
  return lost && kept <= 1;
}

/** What `collectRunElements` takes `prefix` to mean: a run's id (`cd-1a-dis` for `cd-1a-dis-s1`), with or without a trailing hyphen. */
export function runPrefixMatches(id: string, prefix: string): boolean {
  const run = prefix.replace(/-+$/, "");
  return run.length > 0 && (id === run || id.startsWith(`${run}-`));
}

export interface RunCollection {
  readonly elementIds: readonly ElementId[];
  readonly segmentIds: readonly ElementId[];
  readonly fittingIds: readonly ElementId[];
  readonly trunkIds: readonly ElementId[];
  readonly freedParts: readonly FreedPartConnector[];
}

/**
 * Collect every `run_segment` and `run_fitting` matching an id prefix (`"<prefix>-*"`),
 * a connected run starting at `segmentId`, or an explicit list of ids, plus any
 * fittings that would be orphaned by removing them.
 */
export function collectRunElements(
  elements: Elements,
  spec: {
    readonly prefix?: string;
    readonly segmentId?: ElementId;
    readonly ids?: readonly ElementId[];
    readonly includeSubBranches?: boolean;
  },
): RunCollection {
  if (spec.segmentId && !spec.prefix && (!spec.ids || spec.ids.length === 0)) {
    const br = collectBranchElements(elements, spec.segmentId, { includeSubBranches: spec.includeSubBranches ?? true });
    return {
      elementIds: br.elementIds,
      segmentIds: br.segmentIds,
      fittingIds: br.fittingIds,
      trunkIds: br.trunkIds,
      freedParts: br.freedParts,
    };
  }

  const removed = new Set<ElementId>();
  const includeSubBranches = spec.includeSubBranches ?? true;

  if (spec.prefix) {
    for (const el of Object.values(elements)) {
      if ((el.kind === "run_segment" || el.kind === "run_fitting") && runPrefixMatches(el.id, spec.prefix)) {
        removed.add(el.id);
      }
    }
  }
  if (spec.ids) {
    for (const id of spec.ids) {
      const el = elements[id];
      if (el && (el.kind === "run_segment" || el.kind === "run_fitting")) removed.add(el.id);
    }
  }
  if (spec.segmentId) {
    const br = collectBranchElements(elements, spec.segmentId, { includeSubBranches });
    for (const id of br.elementIds) removed.add(id);
  }

  // Cascade sub-branches hosted on collected segments when requested.
  if (includeSubBranches) {
    const queue = [...removed];
    while (queue.length > 0) {
      const id = queue.shift() as ElementId;
      const el = elements[id];
      if (el?.kind !== "run_segment") continue;
      for (const brId of el.branches) {
        if (removed.has(brId) || !elements[brId]) continue;
        const sub = collectBranchElements(elements, brId, { includeSubBranches: true });
        for (const subId of sub.elementIds) {
          if (!removed.has(subId)) {
            removed.add(subId);
            queue.push(subId);
          }
        }
      }
    }
  }

  // Also include any adjacent fittings that would become orphaned by deleting `removed`.
  const cutNeighbors = new Set<ElementId>();
  for (const id of removed) {
    const el = elements[id];
    if (!el) continue;
    for (const [, link] of linksOf(el)) {
      if (!removed.has(link.elementId)) cutNeighbors.add(link.elementId);
    }
  }
  for (const orphanId of findOrphanedFittingsAfterDelete(elements, removed, cutNeighbors)) {
    removed.add(orphanId);
  }
  // An in-line fitting (an elbow, a transition, a tee) the run left with one side or none joined goes too, so the
  // piece it still holds ends open and can be routed to again. Repeat: taking one off can leave the next one-sided.
  for (let queue = [...cutNeighbors]; queue.length > 0; ) {
    const id = queue.shift() as ElementId;
    const el = elements[id];
    if (removed.has(id) || el?.kind !== "run_fitting" || !isOneSidedAfter(elements, el, removed)) continue;
    removed.add(id);
    for (const [, link] of linksOf(el)) if (!removed.has(link.elementId)) queue.push(link.elementId);
  }

  const segmentIds: ElementId[] = [];
  const fittingIds: ElementId[] = [];
  const trunkSet = new Set<ElementId>();
  const freedMap = new Map<string, FreedPartConnector>();

  for (const id of removed) {
    const el = elements[id];
    if (!el) continue;
    if (el.kind === "run_segment") segmentIds.push(id);
    else if (el.kind === "run_fitting") {
      fittingIds.push(id);
      if (el.host && !removed.has(el.host.segmentId)) trunkSet.add(el.host.segmentId);
    }
    for (const [, link] of linksOf(el)) {
      if (removed.has(link.elementId)) continue;
      const target = elements[link.elementId];
      if (target?.kind === "part") {
        freedMap.set(`${target.id}:${link.port}`, { partId: target.id, connectorId: link.port });
      }
    }
  }

  return {
    elementIds: [...segmentIds, ...fittingIds],
    segmentIds,
    fittingIds,
    trunkIds: [...trunkSet],
    freedParts: [...freedMap.values()],
  };
}

export interface RiserCollection {
  /** Everything a move of the riser names: its plumb pieces, the fittings in line between them, its takeoffs and its stubs. */
  readonly elementIds: readonly ElementId[];
  /** The plumb pieces joined end to end, lowest first. */
  readonly segmentIds: readonly ElementId[];
  /** Fittings in line between plumb pieces (a reducer, a coupling). */
  readonly fittingIds: readonly ElementId[];
  /** Takeoffs and inline accessories hosted on the plumb pieces. */
  readonly takeoffIds: readonly ElementId[];
  /** Branches that hang on the riser alone and reach nothing fixed (a stub with an open end): they move whole with it. */
  readonly stubIds: readonly ElementId[];
  /** Takeoffs whose branch goes on to a part or to another trunk: that branch follows by the move's own rules. */
  readonly connectedTakeoffIds: readonly ElementId[];
  /** The riser's centreline in plan, mm; null when nothing was found. */
  readonly position: { readonly x: number; readonly y: number } | null;
}

/** The plumb piece `seed` names or hangs on: itself, the trunk of a takeoff, or the trunk a stub leaves from. */
function plumbSeed(elements: Elements, seed: ElementId): RunSegment | null {
  const el = elements[seed];
  if (el?.kind === "run_segment" && isPlumbRiserSegment(el)) return el;
  const hostOf = (f: BimElement | undefined): RunSegment | null => {
    if (f?.kind !== "run_fitting" || !f.host) return null;
    const host = elements[f.host.segmentId];
    return host?.kind === "run_segment" && isPlumbRiserSegment(host) ? host : null;
  };
  if (el?.kind === "run_fitting") return hostOf(el);
  if (el?.kind === "run_segment") {
    for (const [, link] of linksOf(el)) {
      const host = hostOf(elements[link.elementId]);
      if (host) return host;
    }
  }
  return null;
}

/**
 * A riser from any one piece of it: the plumb pieces joined end to end (across
 * levels, through fittings in line between them), the takeoffs and accessories
 * hosted on them, and the stubs that hang on it alone. `seed` is a plumb
 * piece, a takeoff on one, or the first piece of a branch off one. A branch
 * that reaches a part or another trunk is not collected: it is reported in
 * `connectedTakeoffIds`. The walk visits the riser and its own branches only,
 * and leaves a branch at the first fixed thing it meets.
 */
export function collectRiserElements(elements: Elements, seed: ElementId): RiserCollection {
  const first = plumbSeed(elements, seed);
  if (!first) return { elementIds: [], segmentIds: [], fittingIds: [], takeoffIds: [], stubIds: [], connectedTakeoffIds: [], position: null };

  const segments = new Map<ElementId, RunSegment>([[first.id, first]]);
  const inline = new Set<ElementId>();
  const queue: RunSegment[] = [first];
  const joinPlumb = (ref: PortRef | undefined, via?: ElementId): void => {
    const next = ref ? elements[ref.elementId] : undefined;
    if (next?.kind !== "run_segment" || !isPlumbRiserSegment(next)) return;
    if (via) inline.add(via);
    if (segments.has(next.id)) return;
    segments.set(next.id, next);
    queue.push(next);
  };
  while (queue.length > 0) {
    const seg = queue.shift() as RunSegment;
    for (const [, link] of linksOf(seg)) {
      const other = elements[link.elementId];
      if (other?.kind === "run_segment") joinPlumb(link);
      else if (other?.kind === "run_fitting" && !other.host && other.ports.length === 2) {
        // In line only when the piece past it is plumb too (an elbow at the foot is not).
        joinPlumb(other.ports.find((p) => p.id !== link.port)?.link, other.id);
      }
    }
  }

  const riser = new Set<ElementId>([...segments.keys(), ...inline]);
  const takeoffIds: ElementId[] = [];
  const stubIds: ElementId[] = [];
  const connectedTakeoffIds: ElementId[] = [];
  for (const seg of segments.values()) {
    for (const id of seg.branches) {
      const f = elements[id];
      if (f?.kind !== "run_fitting") continue;
      takeoffIds.push(f.id);
      riser.add(f.id);
    }
  }
  for (const id of takeoffIds) {
    const takeoff = elements[id];
    if (takeoff?.kind !== "run_fitting") continue;
    // Walk the branch; it is a stub when nothing in it is fixed anywhere but on this riser.
    const seen = new Set<ElementId>();
    const walk: ElementId[] = [];
    let fixed = false;
    const visit = (ref: PortRef): void => {
      const el = elements[ref.elementId];
      if (!el || riser.has(el.id) || seen.has(el.id)) return;
      if (el.kind !== "run_segment" && el.kind !== "run_fitting") {
        fixed = true;
        return;
      }
      if (el.kind === "run_fitting" && el.host && !seen.has(el.host.segmentId) && !riser.has(el.host.segmentId)) {
        fixed = true;
        return;
      }
      seen.add(el.id);
      walk.push(el.id);
    };
    for (const [, link] of linksOf(takeoff)) visit(link);
    for (let i = 0; i < walk.length && !fixed; i++) {
      const el = elements[walk[i] as ElementId];
      if (!el) continue;
      for (const [, link] of linksOf(el)) visit(link);
      if (el.kind === "run_segment") {
        for (const bid of el.branches) {
          const b = elements[bid];
          if (!b || seen.has(b.id)) continue;
          seen.add(b.id);
          walk.push(b.id);
        }
      }
    }
    if (fixed) {
      if (walk.length > 0 || linksOf(takeoff).length > 0) connectedTakeoffIds.push(takeoff.id);
      continue;
    }
    for (const w of walk) {
      stubIds.push(w);
      riser.add(w);
    }
  }

  // Heights are above each piece's own level, so the order needs the level's elevation too.
  const foot = (g: RunSegment): number => {
    const level = elements[g.levelId];
    return (level?.kind === "level" ? level.elevationMm : 0) + Math.min(g.start.z, g.end.z);
  };
  const ordered = [...segments.values()].sort((a, b) => foot(a) - foot(b) || (a.id < b.id ? -1 : 1));
  return {
    elementIds: [...ordered.map((g) => g.id), ...inline, ...takeoffIds, ...stubIds],
    segmentIds: ordered.map((g) => g.id),
    fittingIds: [...inline],
    takeoffIds,
    stubIds,
    connectedTakeoffIds,
    // The lowest piece's centreline, so a riser with an offset reads the same whichever piece named it.
    position: { x: (ordered[0] ?? first).start.x, y: (ordered[0] ?? first).start.y },
  };
}
