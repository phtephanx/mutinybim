/**
 * Which parts of a merge hang on which (round 8 step 8b, lane M), and the
 * landing plan: a part lands only when it is approved, has no conflict and
 * depends on no part that waits.
 *
 * Dependencies are read from the kernel's generic shapes only, never a
 * trade's fields: an element's host (`hostId`, `host.segmentId`,
 * `host.elementId`), a service link's source, members and the runs that
 * realise it, a placed point's anchor, and connections through the caller's
 * topology index (`connectionsOf`). A removal is ordered by what the
 * receiving side still stands on (`targetOf`). Cost: the changed set, what it
 * names and its connections; never a model scan.
 */
import { serviceNeighbours } from "../connections/links";
import { networkOf } from "../network";
import { linksOf } from "../routing/geometry";
import { routingNeighbours } from "../routing/validate";
import { isLiveElement } from "../store";
import type { BimElement, Connection, ElementId, ModelState } from "../types";
import { asElementId } from "../types";
import { MODEL_SETTINGS_DISCIPLINE, type LandingGroup, type LandingPlan, type MergeConflict, type MergePart, type PartVerdict, type PartWait } from "./merge-types";

export interface DependencyContext {
  /** Connections of an element on the branch head (the topology index). */
  connectionsOf(id: ElementId): readonly Connection[];
  /**
   * A changed element's record on the receiving side now (Main), null when it has none.
   * Absent: only what the branch's records need is ordered, not what a removal would strand.
   */
  targetOf?(id: ElementId): BimElement | null;
  /** A pack's own references, beyond the generic ones. */
  extraRefsOf?(el: BimElement): readonly ElementId[];
}

/** `connectionsOf` from a model's topology index (built once per head and shared). */
export function topologyConnections(model: Pick<ModelState, "elements" | "connections">): (id: ElementId) => readonly Connection[] {
  const index = networkOf(model);
  return (id) => index.connectionsOf(id);
}

function idAt(value: unknown, key: string): ElementId | null {
  if (typeof value !== "object" || value === null || !(key in value)) return null;
  const v: unknown = Reflect.get(value, key);
  return typeof v === "string" && v !== "" ? asElementId(v) : null;
}

function idsAt(value: unknown, key: string): ElementId[] {
  if (typeof value !== "object" || value === null || !(key in value)) return [];
  const v: unknown = Reflect.get(value, key);
  if (!Array.isArray(v)) return [];
  const out: ElementId[] = [];
  for (const item of v) {
    if (typeof item === "string") out.push(asElementId(item));
    else {
      const id = idAt(item, "elementId");
      if (id) out.push(id);
    }
  }
  return out;
}

function hostRefs(el: BimElement): ElementId[] {
  const out: ElementId[] = [];
  const hostId = idAt(el, "hostId");
  if (hostId) out.push(hostId);
  const host: unknown = "host" in el ? Reflect.get(el, "host") : undefined;
  for (const key of ["segmentId", "elementId"]) {
    const id = idAt(host, key);
    if (id) out.push(id);
  }
  return out;
}

/**
 * What a record stands on: its host, type, system and level, and the level
 * its placement, anchor or partition names. Paper references (a markup's
 * sheet, a tag's view) are left out: the kernel keeps such a record and
 * reports it as orphaned (#1180), so a merge does the same.
 */
export function mergeReferencedIds(el: BimElement): ElementId[] {
  const out = new Set(hostRefs(el));
  if (el.kind === "part" && el.supportedRunId) out.add(el.supportedRunId);
  for (const key of ["levelId", "typeId", "systemId"]) {
    const id = idAt(el, key);
    if (id) out.add(id);
  }
  const placement: unknown = "placement" in el ? Reflect.get(el, "placement") : undefined;
  for (const key of ["levelId", "topLevelId"]) {
    const id = idAt(placement, key);
    if (id) out.add(id);
  }
  if (placement && typeof placement === "object") {
    for (const key of ["topSurface", "baseSurface"]) {
      const surface = idAt(Reflect.get(placement, key), "elementId");
      if (surface) out.add(surface);
    }
  }
  const anchor: unknown = "anchor" in el ? Reflect.get(el, "anchor") : undefined;
  const anchored = idAt(anchor, "levelId");
  if (anchored) out.add(anchored);
  // A partition names its level by id (or, on older records, by name: a name never matches a removed id).
  if (el.partition?.level) out.add(asElementId(el.partition.level));
  out.delete(el.id);
  return [...out];
}

/**
 * The drawing a paper record sits on. The kernel keeps the record as an
 * orphan when that drawing goes (#1180), so it orders what lands, never what is removed.
 */
function paperRefs(el: BimElement): ElementId[] {
  const out: ElementId[] = [];
  for (const key of ["viewId", "sheetId"]) {
    const id = idAt(el, key);
    if (id) out.push(id);
  }
  // A paper markup can have a different reviewer from its parent sheet.
  // Do not land it before its drawing exists on Main.
  if (el.kind === "drawing_item") out.push(el.ownerId);
  return out;
}

/** What a record stands on or serves through in the model: hosts, a link's ends, an anchor. */
function modelRefs(el: BimElement): ElementId[] {
  const out = hostRefs(el);
  const source: unknown = "source" in el ? Reflect.get(el, "source") : undefined;
  const sourceId = idAt(source, "elementId");
  if (sourceId) out.push(sourceId);
  out.push(...idsAt(el, "members"), ...idsAt(el, "realizedBy"));
  const at: unknown = "at" in el ? Reflect.get(el, "at") : undefined;
  const anchor = idAt(at, "elementId");
  if (anchor) out.push(anchor);
  for (const key of ["targetId", "parentId", "servedBy"]) {
    const id = idAt(el, key);
    if (id) out.push(id);
  }
  out.push(...idsAt(el, "feeds"), ...idsAt(el, "served"));
  return out;
}

/** The elements a record stands on or serves through: hosts, a link's ends, an anchor, the drawing it is on. */
export function recordRefs(el: BimElement): ElementId[] {
  return [...modelRefs(el), ...paperRefs(el)].filter((id) => id !== el.id);
}

/** Joints stored on both ends (a run and what it connects to, a service link and what it serves): the kernel refuses one end that names the other alone. */
function pairedIds(el: BimElement | null): Set<ElementId> {
  return new Set(el ? [...routingNeighbours(el), ...serviceNeighbours(el)] : []);
}

/** A change of socket on the same neighbour also replaces a joint. A
 * route records the ports at both ends. A logical link records its member's
 * connector in the part's served map. Check both sides of a reassignment,
 * even when the set of neighbour IDs didn't change. */
function changedPorts(before: BimElement, after: BimElement, bind: (other: ElementId) => void): void {
  const previous = new Map(linksOf(before));
  for (const [port, next] of linksOf(after)) {
    const prior = previous.get(port);
    previous.delete(port);
    if (prior?.elementId === next.elementId && prior.port === next.port) continue;
    if (prior) bind(prior.elementId);
    bind(next.elementId);
  }
  for (const prior of previous.values()) bind(prior.elementId);
  if (before.kind !== "part" || after.kind !== "part") return;
  for (const [port, id] of Object.entries(before.served ?? {})) {
    if (after.served?.[port] !== id) bind(id);
  }
  for (const [port, id] of Object.entries(after.served ?? {})) {
    if (before.served?.[port] !== id) bind(id);
  }
}

const liveOrNull = (el: BimElement | null | undefined): BimElement | null => (el && isLiveElement(el) ? el : null);

/**
 * For each changed element, the other changed elements it depends on.
 * `records`: each changed element's branch record (null, or `deleted`, when
 * the branch removed it). Connections between two changed elements bind both
 * ways.
 *
 * A removed element's own references bind nothing, but with `targetOf` it
 * waits for every changed element that stands on it on the receiving side
 * and no longer does on the branch: landing the removal first would strand
 * that record. A joint stored on both ends that the branch made or cut binds
 * both ends. A joint both sides already have binds nothing new, so either
 * end can still land alone.
 */
export function mergeDependencies(records: ReadonlyMap<ElementId, BimElement | null>, ctx: DependencyContext): Map<ElementId, ElementId[]> {
  const deps = new Map<ElementId, Set<ElementId>>();
  const add = (from: ElementId, to: ElementId) => {
    if (from === to || !records.has(to)) return;
    const on = deps.get(from);
    if (on) on.add(to);
    else deps.set(from, new Set([to]));
  };
  for (const [id, written] of records) {
    const record = liveOrNull(written);
    // Require the same physical supports that a removal would otherwise strand.
    const needs = new Set(record ? [...recordRefs(record), ...mergeReferencedIds(record), ...(ctx.extraRefsOf?.(record) ?? [])] : []);
    for (const ref of needs) add(id, ref);
    for (const c of ctx.connectionsOf(id)) {
      const other = c.a.elementId === id ? c.b.elementId : c.a.elementId;
      add(id, other);
      add(other, id);
    }
    if (!ctx.targetOf) continue;
    const target = liveOrNull(ctx.targetOf(id));
    if (target) {
      for (const ref of [...modelRefs(target), ...mergeReferencedIds(target), ...(ctx.extraRefsOf?.(target) ?? [])]) {
        if (!needs.has(ref) && records.has(ref) && !liveOrNull(records.get(ref))) add(ref, id);
      }
    }
    const bind = (other: ElementId) => {
      if (!records.has(other)) return;
      add(id, other);
      add(other, id);
    };
    const was = pairedIds(target);
    const now = pairedIds(record);
    for (const other of was) if (!now.has(other)) bind(other);
    for (const other of now) if (!was.has(other)) bind(other);
    if (target && record && was.size && now.size) changedPorts(target, record, bind);
  }
  return new Map([...deps].map(([id, on]) => [id, [...on]]));
}

/**
 * Partition landing parts into atomic `LandingGroup`s via Tarjan's strongly
 * connected components algorithm, emitted in deterministic dependency-first
 * topological order.
 *
 * Edge `i -> j` (`i !== j`) means part `i` depends on part `j` (`j` must land
 * before `i`). Tarjan's natural finish order emits every dependency SCC before
 * every SCC that depends on it. Within each SCC, member parts stay sorted in
 * their original `parts` order. Standalone `model_settings` groups with no
 * outgoing dependencies are placed first so updated tolerances/packs take
 * effect before element validation runs.
 */
export function groupLandingParts(
  parts: readonly MergePart[],
  deps: ReadonlyMap<ElementId, readonly ElementId[]>,
): LandingGroup[] {
  const n = parts.length;
  if (n === 0) return [];

  const partOf = new Map<ElementId, number>();
  parts.forEach((p, i) => p.elementIds.forEach((id) => partOf.set(id, i)));

  const adj: number[][] = Array.from({ length: n }, () => []);
  for (let i = 0; i < n; i++) {
    const targets = new Set<number>();
    for (const id of parts[i]!.elementIds) {
      for (const on of deps.get(id) ?? []) {
        const j = partOf.get(on);
        if (j !== undefined && j !== i) targets.add(j);
      }
    }
    adj[i] = [...targets].sort((a, b) => a - b);
  }

  let nextIndex = 0;
  const index = new Int32Array(n).fill(-1);
  const lowlink = new Int32Array(n).fill(0);
  const onStack = new Uint8Array(n);
  const stack: number[] = [];
  const sccs: number[][] = [];

  // Iterative Tarjan SCC so deep dependency chains never overflow the call stack.
  for (let start = 0; start < n; start++) {
    if (index[start] !== -1) continue;
    const frames: { v: number; edge: number }[] = [{ v: start, edge: 0 }];
    index[start] = nextIndex;
    lowlink[start] = nextIndex;
    nextIndex += 1;
    stack.push(start);
    onStack[start] = 1;

    while (frames.length > 0) {
      const frame = frames[frames.length - 1]!;
      const neighbors = adj[frame.v]!;
      if (frame.edge < neighbors.length) {
        const w = neighbors[frame.edge]!;
        frame.edge += 1;
        if (index[w] === -1) {
          index[w] = nextIndex;
          lowlink[w] = nextIndex;
          nextIndex += 1;
          stack.push(w);
          onStack[w] = 1;
          frames.push({ v: w, edge: 0 });
        } else if (onStack[w] === 1) {
          if (index[w]! < lowlink[frame.v]!) lowlink[frame.v] = index[w]!;
        }
      } else {
        frames.pop();
        if (frames.length > 0) {
          const parent = frames[frames.length - 1]!.v;
          if (lowlink[frame.v]! < lowlink[parent]!) lowlink[parent] = lowlink[frame.v]!;
        }
        if (lowlink[frame.v] === index[frame.v]) {
          const comp: number[] = [];
          while (true) {
            const w = stack.pop()!;
            onStack[w] = 0;
            comp.push(w);
            if (w === frame.v) break;
          }
          comp.sort((a, b) => a - b);
          sccs.push(comp);
        }
      }
    }
  }

  const isStandaloneSettings = (comp: readonly number[]): boolean => {
    if (comp.length !== 1) return false;
    const idx = comp[0]!;
    return parts[idx]?.discipline === MODEL_SETTINGS_DISCIPLINE && (adj[idx]?.length ?? 0) === 0;
  };

  const settingsFirst: number[][] = [];
  const rest: number[][] = [];
  for (const comp of sccs) {
    if (isStandaloneSettings(comp)) settingsFirst.push(comp);
    else rest.push(comp);
  }

  return [...settingsFirst, ...rest].map((comp): LandingGroup => {
    const groupParts = comp.map((idx) => parts[idx]!);
    const seenIds = new Set<ElementId>();
    const elementIds: ElementId[] = [];
    const seenDisc = new Set<string>();
    const disciplines: string[] = [];
    for (const p of groupParts) {
      if (!seenDisc.has(p.discipline)) {
        seenDisc.add(p.discipline);
        disciplines.push(p.discipline);
      }
      for (const id of p.elementIds) {
        if (!seenIds.has(id)) {
          seenIds.add(id);
          elementIds.push(id);
        }
      }
    }
    return { parts: groupParts, elementIds, disciplines };
  });
}

/** The waits a part has before dependencies: conflicts and approvals (from `partApprovalWaits`). */
export type PartGate = (part: MergePart) => readonly PartWait[];

function waitWords(part: MergePart, waits: readonly PartWait[], label: (discipline: string) => string, name: (id: ElementId) => string): string | null {
  const first = waits[0];
  if (!first) return null;
  const what = label(part.discipline);
  switch (first.kind) {
    case "conflict":
      return `${what} has ${first.elementIds.length === 1 ? "a conflict" : `${first.elementIds.length} conflicts`} with Main to resolve on the branch first.`;
    case "approval":
      return `${what} is waiting for approval from ${first.waitingFor.join(", ")}.`;
    case "no_lead":
      return `${what} waits: no one is named for it and no project lead is named. Name one in Manage › Responsibilities.`;
    case "depends_on":
      return `${what} can't land alone: ${name(first.elementId)} depends on ${name(first.on)} in ${label(first.discipline)}, which is still waiting.`;
  }
}

/**
 * The landing plan: every part's verdict. A part lands when its gate has no
 * waits and none of its elements depends on an element of a part that
 * doesn't land; that repeats until nothing changes, so a chain of waits is
 * followed to its end.
 */
export function planLanding(
  parts: readonly MergePart[],
  gate: PartGate,
  deps: ReadonlyMap<ElementId, readonly ElementId[]>,
  conflicts: readonly MergeConflict[],
  words: { readonly label: (discipline: string) => string; readonly name: (id: ElementId) => string },
): LandingPlan {
  const conflicted = new Set(conflicts.map((c) => c.elementId));
  const partOf = new Map<ElementId, number>();
  parts.forEach((p, i) => p.elementIds.forEach((id) => partOf.set(id, i)));
  const waits: PartWait[][] = parts.map((p) => {
    const own: PartWait[] = [];
    const clash = p.elementIds.filter((id) => conflicted.has(id));
    if (clash.length > 0) own.push({ kind: "conflict", elementIds: clash });
    own.push(...gate(p));
    return own;
  });
  let moved = true;
  while (moved) {
    moved = false;
    parts.forEach((p, i) => {
      if ((waits[i] ?? []).length > 0) return;
      for (const id of p.elementIds) {
        const blocker = (deps.get(id) ?? []).find((on) => {
          const j = partOf.get(on);
          return j !== undefined && j !== i && (waits[j] ?? []).length > 0;
        });
        if (blocker === undefined) continue;
        const j = partOf.get(blocker);
        const discipline = j === undefined ? p.discipline : (parts[j]?.discipline ?? p.discipline);
        waits[i] = [{ kind: "depends_on", discipline, elementId: id, on: blocker }];
        moved = true;
        return;
      }
    });
  }
  const verdicts: PartVerdict[] = parts.map((part, i) => {
    const w = waits[i] ?? [];
    return { part, lands: w.length === 0, waits: w, words: waitWords(part, w, words.label, words.name) };
  });
  const landingParts = verdicts.filter((v) => v.lands).map((v) => v.part);
  return {
    verdicts,
    landingElementIds: landingParts.flatMap((p) => p.elementIds),
    landingGroups: groupLandingParts(landingParts, deps),
  };
}
