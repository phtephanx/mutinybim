import { finish, runEditHooks, type ExecuteResult } from "../command-core";
import { recomputeDerivedAfter } from "../derived";
import { KernelError, TrackedReader } from "../model";
import { stampNewElements } from "../organization/rules";
import { MESH_FILE_KIND } from "../part-model/mesh-file";
import { draftElements } from "../store";
import type { BimElement, ElementId, ModelState } from "../types";
import { validateModel } from "../validate";
import { isProjectAssetRecord } from "../materials/project";

/**
 * Landing an import on a branch (round 9 I9). The model server applies a
 * plan in chunks through the server-only `import_elements` command, the
 * records supplied as the command's context from the server's own
 * conversion, never from a client. An import only adds: a record whose id is
 * already in the model, or one without `provenance`, refuses the chunk.
 */

/** Peers (model servers) that apply an IFC import on a new branch. A client never sends `import_elements`. */
export const BRANCHES_IMPORT_FEATURE = "branches:import";

/** What a client hears if it sends `import_elements` itself. */
export const IMPORT_SERVER_ONLY_REFUSAL = "A linked model opens as a branch only through Propose changes to this model (Building Model › Linked models). Nothing changed.";

/** Records per `import_elements` revision: the size `merge.apply.2k_changed` is budgeted at. */
export const IMPORT_CHUNK_SIZE = 2000;

export interface ImportLanding {
  readonly records: readonly BimElement[];
}

function provenanceOf(el: BimElement): unknown {
  return Reflect.get(el, "provenance");
}

/** The live record's exact imported product and any source parts folded into it. */
export function importSourceOf(el: BimElement): { readonly globalId: string; readonly source: string; readonly referenceId: string | null; readonly partGlobalIds: readonly string[] } | null {
  if ("deleted" in el && el.deleted) return null;
  const provenance = provenanceOf(el);
  if (typeof provenance !== "object" || provenance === null) return null;
  const globalId: unknown = Reflect.get(provenance, "ifcGlobalId");
  const source: unknown = Reflect.get(provenance, "source");
  if (typeof globalId !== "string" || !globalId || typeof source !== "string" || !source) return null;
  const parts: unknown = Reflect.get(provenance, "ifcPartGlobalIds");
  const partGlobalIds = Array.isArray(parts) && parts.every((part): part is string => typeof part === "string" && !!part) ? parts : [];
  const referenceId: unknown = Reflect.get(provenance, "ifcReferenceId");
  return { globalId, source, referenceId: typeof referenceId === "string" && referenceId ? referenceId : null, partGlobalIds };
}

/** Records an import shares rather than owns, so they carry no import's provenance: types, levels and mesh files. */
function sharedByContent(r: BimElement): boolean {
  return r.kind === "part_type" || r.kind === "level" || String(r.kind) === MESH_FILE_KIND;
}

/** Add one chunk of imported records as one revision. */
export function landImportChunk(model: ModelState, records: readonly BimElement[]): ExecuteResult {
  const reader = new TrackedReader(model);
  const working = draftElements(model.elements);
  const touched: ElementId[] = [];
  for (const r of records) {
    if (reader.find(r.id) || working[r.id] !== model.elements[r.id]) {
      return { ok: false, error: { code: "already_exists", message: `${r.id} is already in this model; an import only adds. Nothing changed.`, elementIds: [r.id] } };
    }
    if (!sharedByContent(r) && !isProjectAssetRecord(r) && typeof provenanceOf(r) !== "object") {
      return { ok: false, error: { code: "invalid_value", message: `${r.id} doesn't say which linked model it came from. Nothing changed.`, elementIds: [r.id] } };
    }
    working[r.id] = r;
    touched.push(r.id);
  }
  if (touched.length === 0) return { ok: false, error: { code: "invalid_value", message: "Nothing to import in this part of the model. Nothing changed.", elementIds: [] } };
  return finish(reader, working, touched, [], () => []);
}

/** Whether a record is joined to anything: the common case is that it isn't, and this allocates nothing to say so. */
function isJoined(r: BimElement): boolean {
  if (r.kind === "run_segment") return r.links.start !== undefined || r.links.end !== undefined || r.branches.length > 0;
  if (r.kind === "run_fitting") return r.host !== undefined || r.ports.some((p) => p.link !== undefined);
  if (r.kind === "part") return (r.links !== undefined && Object.keys(r.links).length > 0) || (r.feeds !== undefined && r.feeds.length > 0) || (r.served !== undefined && Object.keys(r.served).length > 0);
  if (r.kind === "service_link") return true;
  return false;
}

/** The records a record is joined to: its links, the fittings on it, the run it sits on, and what a served-from link feeds from and serves. Each side of a join names the other. */
function joinedIds(r: BimElement): ElementId[] {
  if (r.kind === "run_segment") return [...(r.links.start ? [r.links.start.elementId] : []), ...(r.links.end ? [r.links.end.elementId] : []), ...r.branches];
  if (r.kind === "run_fitting") return [...r.ports.flatMap((p) => (p.link ? [p.link.elementId] : [])), ...(r.host ? [r.host.segmentId] : [])];
  if (r.kind === "part") return [...(r.links ? Object.values(r.links).map((link) => link.elementId) : []), ...(r.feeds ?? []), ...(r.served ? Object.values(r.served) : [])];
  if (r.kind === "service_link") return [r.source.elementId, ...r.members.map((m) => m.elementId)];
  return [];
}

/**
 * The plan's records in the chunks they land in, order kept (levels and
 * shared types before what uses them). Records joined to each other land in
 * one chunk, at the place of the last of them: a join is two records naming
 * each other and a chunk is checked as it lands, so a chunk holding one side
 * alone would be refused, and no revision is left with a half-made join.
 * Joined records that outnumber `size` land whole, as one chunk over size.
 */
export function importChunks(records: readonly BimElement[], size: number = IMPORT_CHUNK_SIZE): BimElement[][] {
  const out: BimElement[][] = [];
  if (!records.some(isJoined)) {
    for (let i = 0; i < records.length; i += size) out.push(records.slice(i, i + size));
    return out;
  }
  // Joined records grouped (union-find over the joins, each group kept under its last record); one joined to nothing is a group of one.
  const at = new Map<ElementId, number>();
  records.forEach((r, i) => at.set(r.id, i));
  const parent = new Int32Array(records.length);
  for (let i = 0; i < parent.length; i++) parent[i] = i;
  const root = (i: number): number => {
    let r = i;
    while (parent[r] !== r) r = parent[r] ?? r;
    // Point everything on the way straight at the root, so the next walk is one step.
    for (let walk = i; walk !== r; ) {
      const next = parent[walk] ?? r;
      parent[walk] = r;
      walk = next;
    }
    return r;
  };
  records.forEach((r, i) => {
    if (!isJoined(r)) return;
    for (const id of joinedIds(r)) {
      const j = at.get(id);
      if (j === undefined) continue;
      const a = root(i);
      const b = root(j);
      if (a !== b) parent[Math.min(a, b)] = Math.max(a, b);
    }
  });
  const groups = new Map<number, BimElement[]>();
  records.forEach((r, i) => {
    const g = root(i);
    const members = groups.get(g);
    if (members) members.push(r);
    else groups.set(g, [r]);
  });
  let chunk: BimElement[] = [];
  for (let i = 0; i < records.length; i++) {
    // A group comes out where its last record was, so whatever any of its records uses is in this chunk or an earlier one.
    const group = groups.get(i);
    if (!group) continue;
    if (chunk.length > 0 && chunk.length + group.length > size) {
      out.push(chunk);
      chunk = [];
    }
    for (const r of group) chunk.push(r);
    if (chunk.length >= size) {
      out.push(chunk);
      chunk = [];
    }
  }
  if (chunk.length > 0) out.push(chunk);
  return out;
}

export interface ImportSetAside {
  readonly id: ElementId;
  readonly reason: string;
}

export interface LandedImport {
  readonly model: ModelState;
  readonly revisions: number;
  /** Records a chunk refused (an issue the model won't accept), dropped so the rest lands; each stays on the linked model. */
  readonly dropped: readonly ImportSetAside[];
  /** Records that can't land because something they need was dropped (a door in a dropped wall); each stays on the linked model, and the reason names what it needs. */
  readonly dependents: readonly ImportSetAside[];
}

/** Refused rounds a chunk gets after its first before what is left of it is set aside: each round sets aside every record the model refuses, not one. */
export const IMPORT_RETRIES = 3;

/**
 * Every record of `records` the model would refuse if they landed on `model`
 * together, each with the reason, found in one pass (an id already in the
 * model or given twice, a record that doesn't say where it came from, a check
 * an edit hook makes, an issue the landed records would raise). A chunk
 * refuses at its first problem; landing sets all of these aside at once, so
 * the rounds a chunk takes don't grow with how many records are refused.
 * Writes nothing; the chunk as landed stays the judge.
 */
export function importRefusals(model: ModelState, records: readonly BimElement[]): ImportSetAside[] {
  const out: ImportSetAside[] = [];
  const refused = new Set<ElementId>();
  const refuse = (id: ElementId, reason: string) => {
    if (refused.has(id)) return;
    refused.add(id);
    out.push({ id, reason });
  };
  const seen = new Set<ElementId>();
  for (const r of records) {
    if (model.elements[r.id] || seen.has(r.id)) refuse(r.id, `${r.id} is already in this model; an import only adds. Nothing changed.`);
    else if (!sharedByContent(r) && !isProjectAssetRecord(r) && typeof provenanceOf(r) !== "object") refuse(r.id, `${r.id} doesn't say which linked model it came from. Nothing changed.`);
    seen.add(r.id);
  }
  // The rest is checked as it would land: without what is refused so far, what can't land without it, and the joins to them.
  let kept = landable(records, refused);
  let working = draftElements(model.elements);
  const before = refused.size;
  for (const r of kept) {
    working[r.id] = r;
    // One record at a time, so a check that refuses one record names each record it refuses, not just the first.
    try {
      runEditHooks(model, working, [r.id]);
    } catch (err) {
      if (!(err instanceof KernelError)) throw err;
      // The record isn't in the model (one that was is refused above): take it back out.
      delete working[r.id];
      refuse(r.id, err.message);
    }
  }
  if (refused.size > before) {
    kept = landable(records, refused);
    working = draftElements(model.elements);
    for (const r of kept) working[r.id] = r;
    try {
      runEditHooks(model, working, kept.map((r) => r.id));
    } catch (err) {
      // A check that refuses now refused nothing alone: the landing names it next round.
      if (err instanceof KernelError) return out;
      throw err;
    }
  }
  if (kept.length === 0) return out;
  const touched = kept.map((r) => r.id);
  stampNewElements(model, working, touched);
  const derived = recomputeDerivedAfter(model, working, touched);
  const mine = new Set(touched);
  for (const issue of validateModel(derived.model)) {
    for (const id of issue.elementIds) if (mine.has(id)) refuse(id, issue.message);
  }
  return out;
}

/** The records that would land once `refused` are set aside: without them, a served-from link fed from one, what can't land without them, and the joins to all of those. */
function landable(records: readonly BimElement[], refused: ReadonlySet<ElementId>): BimElement[] {
  if (refused.size === 0) return [...records];
  const gone = new Set(refused);
  for (const lost of linksLostWith(records, gone)) gone.add(lost.id);
  return withoutDropped(records, gone);
}

/** A chunk landed, with a kernel refusal thrown by a check answered as a refused result, as the model server's command guard does. */
function landChunk(model: ModelState, records: readonly BimElement[]): ExecuteResult {
  try {
    return landImportChunk(model, records);
  } catch (err) {
    if (err instanceof KernelError) return { ok: false, error: { code: err.code, message: err.message, elementIds: err.elementIds } };
    throw err;
  }
}

/**
 * Land every chunk on `model` in memory (tests, drills and the perf row; the
 * model server does the same through its sequencer). A chunk refused for
 * named records lands without every record the model would refuse
 * (`importRefusals`), and without what can't land without them. After
 * `retries` refused rounds, what is left of the chunk is set aside, so a
 * chunk takes at most `retries + 1` rounds whatever is refused.
 */
export function landImport(model: ModelState, records: readonly BimElement[], opts: { readonly size?: number; readonly retries?: number } = {}): LandedImport {
  let current = model;
  let revisions = 0;
  const dropped: ImportSetAside[] = [];
  const dependents: ImportSetAside[] = [];
  const droppedIds = new Set<ElementId>();
  const retries = opts.retries ?? IMPORT_RETRIES;
  for (const chunk of importChunks(records, opts.size)) {
    for (const lost of linksLostWith(chunk, droppedIds)) {
      droppedIds.add(lost.id);
      dropped.push(lost);
    }
    const initial = settleDropped(chunk, droppedIds);
    for (const need of initial.needing) {
      droppedIds.add(need.id);
      dependents.push(need);
    }
    let pending = initial.kept;
    for (let attempt = 0; pending.length > 0; attempt++) {
      const result = landChunk(current, pending);
      if (result.ok) {
        current = result.model;
        revisions += 1;
        break;
      }
      const inChunk = new Set(pending.map((r) => r.id));
      const named = result.error.elementIds.filter((id) => inChunk.has(id));
      if (named.length === 0) throw new Error(`[bim-kernel/import] a chunk was refused: ${result.error.message}`);
      const setAside = attempt < retries ? [...named.map((id) => ({ id, reason: result.error.message })), ...importRefusals(current, pending)] : keptRefusing(pending, result.error.message);
      for (const { id, reason } of setAside) {
        if (droppedIds.has(id) || !inChunk.has(id)) continue;
        droppedIds.add(id);
        dropped.push({ id, reason });
      }
      // A served-from link can't stay without what feeds it: it goes too, and says so.
      for (const lost of linksLostWith(pending, droppedIds)) {
        droppedIds.add(lost.id);
        dropped.push(lost);
      }
      const settled = settleDropped(pending, droppedIds);
      for (const need of settled.needing) {
        droppedIds.add(need.id);
        dependents.push(need);
      }
      pending = settled.kept;
    }
  }
  return { model: current, revisions, dependents, dropped };
}

/** What is left of a chunk the model went on refusing after every round: set aside whole, each record with why. */
export function keptRefusing(records: readonly BimElement[], lastReason: string): ImportSetAside[] {
  return records.map((r) => ({ id: r.id, reason: `${r.id} wasn't brought in: the model went on refusing the part of the import it was in (the last reason: ${lastReason})` }));
}

/** The records a record can't be in the model without: its host, its type, its system, its level, what a served-from link is fed from. */
function neededIds(r: BimElement): ElementId[] {
  if (r.kind === "opening") return [r.hostId];
  if (r.kind === "run_segment") return [r.systemId, r.levelId];
  if (r.kind === "run_fitting") return [r.systemId, r.levelId, ...(r.host ? [r.host.segmentId] : [])];
  if (r.kind === "part") return [r.typeId, r.levelId];
  if (r.kind === "service_link") return [r.source.elementId];
  return [];
}

/** Whether a record can't land without a dropped one (a door in a dropped wall, a branch fitting on a dropped run, a served-from link fed from a dropped part). */
export function usesDropped(r: BimElement, id: ElementId): boolean {
  return neededIds(r).includes(id);
}

/** A record with its joins to records that are gone taken off: its end, opening or connector there is open. */
function unjoined(r: BimElement, gone: ReadonlySet<ElementId>): BimElement {
  if (!isJoined(r) || !joinedIds(r).some((id) => gone.has(id))) return r;
  if (r.kind === "run_segment") {
    const { start, end } = r.links;
    return { ...r, links: { ...(start && !gone.has(start.elementId) ? { start } : {}), ...(end && !gone.has(end.elementId) ? { end } : {}) }, branches: r.branches.filter((id) => !gone.has(id)) };
  }
  if (r.kind === "run_fitting") {
    return { ...r, ports: r.ports.map((p) => (p.link && gone.has(p.link.elementId) ? { id: p.id, position: p.position, direction: p.direction, size: p.size } : p)) };
  }
  if (r.kind === "part") {
    const { links, feeds, served, ...rest } = r;
    const keptLinks = Object.fromEntries(Object.entries(links ?? {}).filter(([, link]) => !gone.has(link.elementId)));
    const keptFeeds = (feeds ?? []).filter((id) => !gone.has(id));
    const keptServed = Object.fromEntries(Object.entries(served ?? {}).filter(([, id]) => !gone.has(id)));
    return {
      ...rest,
      ...(Object.keys(keptLinks).length > 0 ? { links: keptLinks } : {}),
      ...(keptFeeds.length > 0 ? { feeds: keptFeeds } : {}),
      ...(Object.keys(keptServed).length > 0 ? { served: keptServed } : {}),
    };
  }
  // A served-from link keeps going without a member that is gone (one whose source is gone is gone itself).
  if (r.kind === "service_link") return { ...r, members: r.members.filter((m) => !gone.has(m.elementId)) };
  return r;
}

/**
 * The served-from links among `records` that go because what feeds them was dropped, each with the reason in plain
 * words, for the report: the link isn't a thing that stays on the linked model, so it is said on its own.
 */
export function linksLostWith(records: readonly BimElement[], dropped: ReadonlySet<ElementId>): { readonly id: ElementId; readonly reason: string }[] {
  const out: { id: ElementId; reason: string }[] = [];
  for (const r of records) {
    if (r.kind !== "service_link" || dropped.has(r.id) || !dropped.has(r.source.elementId)) continue;
    out.push({ id: r.id, reason: `${r.description || r.id} wasn't brought in: what feeds it didn't fit the model. Set it up again by hand.` });
  }
  return out;
}

/**
 * What is left of a chunk once some records are dropped: without them, without
 * whatever can't land without them (a door in a dropped wall), and with every
 * join to one of those taken off the record that stays, so nothing is left
 * naming a record that isn't there.
 */
export function withoutDropped(records: readonly BimElement[], dropped: ReadonlySet<ElementId>): BimElement[] {
  return settleDropped(records, dropped).kept;
}

/**
 * `withoutDropped`, and the records it left out because something they need
 * is gone (not the dropped records themselves), each with a reason that
 * names what it needs.
 */
export function settleDropped(records: readonly BimElement[], dropped: ReadonlySet<ElementId>): { readonly kept: BimElement[]; readonly needing: ImportSetAside[] } {
  if (dropped.size === 0) return { kept: [...records], needing: [] };
  const gone = new Set(dropped);
  const needing: ImportSetAside[] = [];
  let kept = records.filter((r) => !gone.has(r.id));
  for (;;) {
    const next = kept.filter((r) => {
      const need = neededIds(r).find((id) => gone.has(id));
      if (need === undefined) return true;
      gone.add(r.id);
      needing.push({ id: r.id, reason: `${r.id} wasn't brought in: it needs ${need}, which didn't fit the model. It stays on the linked model.` });
      return false;
    });
    if (next.length === kept.length) break;
    kept = next;
  }
  return { kept: kept.map((r) => unjoined(r, gone)), needing };
}
