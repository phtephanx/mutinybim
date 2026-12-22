// SPDX-License-Identifier: Apache-2.0
//
// Evidence for what a run says it saved. After the run's last apply, the loop reads the model back through the core
// read tool (bim_query_elements, in fresh tool calls of its own), and checks what the saved answers named: the
// revision, and each changed element present (or gone, when the save said it removed it). The read asks by id, in
// pages of READ_BACK_MAX_IDS (what one read takes), at most READ_BACK_MAX_PAGES pages, and every page must answer at
// the same revision. A saved answer lists only its first changed ids; the outcome says how many changed elements that
// left unread, so a large edit is never reported as fully verified. No LLM call: the read is built from the apply
// records alone. The read never changes the model and never undoes a saved edit; when it fails or disagrees, the
// summary says so in plain words.

import { normalizeBranchModelArgs } from "@permitzip/bim-mcp";
import { isObject } from "./record";
import type { AgentTools } from "./tools";

/** The core read tool the read-back uses. */
export const READ_BACK_TOOL = "bim_query_elements";
/** The most element ids one read asks for (bim_query_elements takes up to 200): one page of the read-back. */
export const READ_BACK_MAX_IDS = 200;
/** The most reads (pages of READ_BACK_MAX_IDS ids) one read-back makes. */
export const READ_BACK_MAX_PAGES = 10;
/** How long the read-back may take, all pages together, before it counts as failed. */
export const READ_BACK_TIMEOUT_MS = 15_000;
const NAMED_IDS = 5;

/** What one saved apply said it changed: from the preview's apply_with.args and the saved answer. */
export interface ApplyEvidence {
  /** A receipt may never redirect verification to a different line. */
  readonly invalidTarget?: true;
  readonly otherWrites?: true;
  readonly projectId: string | null;
  readonly branch: string | null;
  /** The area the preview ran on (apply_with.args level and zone), when it was one level or zone: the read loads only that. */
  readonly level: string | null;
  readonly zone: string | null;
  /** The preview's counts, as apply_with.args carried them. */
  readonly changes: { readonly creates: number; readonly edits: number; readonly deletes: number } | null;
  /**
   * Every changed element id the saved answer names anywhere: changedIds, the confirmed writes and the action
   * receipt. Each list is capped by the tool, so past its cap some ids are not named at all.
   */
  readonly changedIds: readonly string[];
  /** How many elements the saved answer says changed in all (at least changedIds.length). */
  readonly changedIdCount: number;
  /** The ids the save reported removed, when it reported them. */
  readonly removedIds: readonly string[] | null;
}

/** The one read-back of a run. */
export interface AgentReadBack {
  readonly tool: string;
  /**
   * confirmed: every saved change was read back and matched; partial: what was read matched, but some changes could
   * not be read (ids the save did not name, past the bound); disagrees: the read contradicts a saved change; failed:
   * the read did not answer; skipped: no read was made.
   */
  readonly status: "confirmed" | "partial" | "disagrees" | "failed" | "skipped";
  /** The revision the read returned. */
  readonly revision: number | null;
  /** How many element ids it asked for, over all its reads. */
  readonly ids: number;
  /** How many reads it made (pages of at most READ_BACK_MAX_IDS ids). */
  readonly pages: number;
  /**
   * Changed elements never requested. Includes omitted ids, other destinations, skipped pages and ids beyond the
   * page limit. A failed request counts as asked, even though it could not verify those elements.
   */
  readonly unread: number;
  readonly note: string | null;
}

/** What the run saved, and how much of it an independent read of the model confirmed. */
export interface AgentOutcome {
  /** One line per saved apply, from the apply records. */
  readonly applied: readonly string[];
  /** What the read-back confirmed. */
  readonly verified: readonly string[];
  /** What it could not confirm, each with why. */
  readonly unverified: readonly string[];
  /** null when nothing was saved, so there was nothing to read back. */
  readonly readBack: AgentReadBack | null;
}

/** The parts of an apply record the read-back needs. */
interface Landed {
  readonly modelId: string;
  readonly revision: number | null;
  readonly evidence: ApplyEvidence | null;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const count = (v: unknown): number => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : 0);
function named(ids: readonly string[]): string {
  return ids.length <= NAMED_IDS ? ids.join(", ") : `${ids.slice(0, NAMED_IDS).join(", ")} and ${ids.length - NAMED_IDS} more`;
}

// Pin the read to the preview, even if another session has since checked
// out a different branch. A conflicting receipt is not a routing hint.
function readTarget(args: Record<string, unknown>, body: Record<string, unknown>): Pick<ApplyEvidence, "branch" | "invalidTarget"> {
  const invalid = { branch: null, invalidTarget: true } as const;
  const line = (model_id: string, branch?: string) => normalizeBranchModelArgs({ model_id, ...(branch ? { branch } : {}) });
  try {
    if (typeof args.model_id !== "string" || (args.branch !== undefined && typeof args.branch !== "string")) return invalid;
    const target = line(args.model_id, args.branch);
    const branch = target.branch ?? "main";
    const matches = (id: unknown) => {
      if (typeof id !== "string") return false;
      const other = line(id);
      return other.model_id === target.model_id && (!other.branch || other.branch === branch);
    };
    if (body.model_id !== undefined && !matches(body.model_id)) return invalid;
    if (body.project_id !== undefined && body.project_id !== args.project_id) return invalid;
    if (body.branch !== undefined && (isObject(body.branch) ? body.branch.id : body.branch) !== branch) return invalid;
    if (body.landed_on !== undefined) {
      const at = body.landed_on;
      if (!isObject(at) || !matches(at.model_id) || (isObject(at.branch) ? at.branch.id : at.branch) !== branch) return invalid;
    }
    return { branch: target.model_id === args.model_id ? branch : null };
  } catch { return invalid; }
}

/** The evidence of a saved apply: what its arguments (the preview's apply_with.args) and its answer name. */
export function applyEvidence(args: Record<string, unknown>, body: Record<string, unknown>): ApplyEvidence {
  const c = args.changes;
  const writes = isObject(body.confirmedWrites) ? body.confirmedWrites : null;
  const receipt = isObject(body.action_receipt) ? body.action_receipt : null;
  const records = [receipt?.actual].flatMap((side) => {
    const model = isObject(side) && isObject(side.model) ? side.model : null;
    return model && isObject(model.records) ? strings(model.records.ids) : [];
  });
  const removedIds = writes && Array.isArray(writes.removedIds) ? strings(writes.removedIds) : null;
  const changedIds = [...new Set([...strings(body.changedIds), ...strings(writes?.updatedIds), ...(removedIds ?? []), ...records])];
  const text = (v: unknown) => (typeof v === "string" ? v : null);
  return {
    ...readTarget(args, body),
    ...(writes && (writes.modelSettingsChanged || strings(writes.addedConnectionIds).length || strings(writes.removedConnectionIds).length)
      ? { otherWrites: true as const } : {}),
    projectId: text(args.project_id), level: text(args.level), zone: text(args.zone),
    changes: isObject(c) ? { creates: count(c.creates), edits: count(c.edits), deletes: count(c.deletes) } : null,
    changedIds,
    changedIdCount: Math.max(changedIds.length, count(body.changedIdCount),
      Math.max(count(writes?.updatedIdsCount), strings(writes?.updatedIds).length) + Math.max(count(writes?.removedIdsCount), removedIds?.length ?? 0)),
    removedIds,
  };
}

function appliedLine(a: Landed): string {
  const rev = a.revision === null ? "Saved" : `Rev ${a.revision}`;
  const e = a.evidence;
  const c = e?.changes;
  const counts = c ? `${plural(c.creates, "create")}, ${plural(c.edits, "edit")}, ${plural(c.deletes, "delete")}` : "saved";
  return `${rev}: ${counts}${e?.changedIds.length ? ` (${named(e.changedIds)})` : ""}`;
}

/** How each id should read after the run: present, gone, or one of an apply's deletes without saying which. */
type Expect = "present" | "absent" | "either";

/** The read-back's arguments and what each id should read as, from the saved applies in order (a later one wins). */
function plan(landed: readonly Landed[]) {
  const last = landed.at(-1) as Landed;
  // An edit on another branch must never widen this line's read scope.
  const onTarget = (a: Landed) => a.evidence && !a.evidence.invalidTarget && a.modelId === last.modelId &&
    a.evidence.branch === last.evidence?.branch && a.evidence.projectId === last.evidence?.projectId;
  const sameLine = landed.filter(onTarget);
  const oneArea = (last.evidence?.level ?? null) !== null && sameLine.every(a =>
    a.evidence?.level === last.evidence?.level && a.evidence?.zone === last.evidence?.zone);
  const target = {
    modelId: last.modelId, projectId: last.evidence?.projectId ?? null, branch: last.evidence?.branch ?? null,
    level: oneArea ? last.evidence?.level ?? null : null, zone: oneArea ? last.evidence?.zone ?? null : null,
  };
  const expect = new Map<string, Expect>();
  const unverified: string[] = [];
  let eitherDeletes = 0;
  let unlisted = 0;
  const otherTargets = new Set<string>();
  for (const a of landed) {
    const e = a.evidence;
    const rev = a.revision === null ? "A saved apply" : `Rev ${a.revision}`;
    if (e) unlisted += Math.max(0, e.changedIdCount - e.changedIds.length);
    if (!e || !onTarget(a)) {
      // The same id can name different elements across destinations. Never send these ids to the last target.
      if (e) for (const id of e.changedIds) otherTargets.add(JSON.stringify([e.projectId, a.modelId, e.branch, id]));
      unverified.push(`${rev}: not read back (it landed on another model or branch than the last apply)`);
      continue;
    }
    if (e.otherWrites) unverified.push(`${rev}: connections or model settings are outside the element read`);
    if (a.revision === null || !Number.isSafeInteger(a.revision) || a.revision < 0) unverified.push("The save gave no usable revision");
    if (!e.changedIds.length) unverified.push(`${rev}: the save named no changed element ids`);

    const removed = new Set(e.removedIds ?? []);
    const deletes = e.changes?.deletes ?? 0;
    if (e.removedIds === null && deletes > 0) eitherDeletes += deletes;
    for (const id of e.changedIds) expect.set(id, e.removedIds !== null ? (removed.has(id) ? "absent" : "present") : deletes > 0 ? "either" : "present");
    for (const id of removed) expect.set(id, "absent");
  }
  const ids = [...expect.keys()];
  const most = READ_BACK_MAX_IDS * READ_BACK_MAX_PAGES;
  if (ids.length > most) {
    unverified.push(`only the first ${most} of ${ids.length} changed elements the saves listed were read back (${READ_BACK_MAX_PAGES} reads of ${READ_BACK_MAX_IDS}); ${ids.length - most} were not checked`);
    for (const id of ids.slice(most)) expect.delete(id);
  }
  // A save can omit ids and also straddle the page limit. Count the ids that survived the limit, including
  // any ids already covered by an earlier save. A failed page discards this plan's verification statements.
  for (const a of sameLine) {
    const e = a.evidence;
    if (!e || e.changedIdCount <= e.changedIds.length) continue;
    const rev = a.revision === null ? "A saved apply" : `Rev ${a.revision}`;
    const covered = e.changedIds.filter(id => expect.has(id)).length;
    const omitted = e.changedIdCount - e.changedIds.length;
    unverified.push(covered === e.changedIds.length
      ? `${rev}: only the first ${covered} of ${e.changedIdCount} changed elements were read back; the save listed no more ids, so ${omitted} were not checked`
      : `${rev}: ${covered} of ${e.changedIdCount} changed elements were read back. The save omitted ${omitted} ids and the page limit left ${e.changedIds.length - covered} listed ids unchecked`);
  }
  return { target, expect, unverified, eitherDeletes, sameLine, unread: unlisted + otherTargets.size + Math.max(0, ids.length - most) };
}

class ReadTimeout extends Error {}

async function within<T>(work: (signal: AbortSignal) => Promise<T>, ms: number, signal?: AbortSignal): Promise<T> {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  const timeout = setTimeout(cancel, ms);
  signal?.addEventListener("abort", cancel, { once: true });
  try {
    const stopped = new Promise<never>((_, reject) => {
      controller.signal.addEventListener("abort", () => reject(new ReadTimeout(`no answer within ${ms} ms`)), { once: true });
    });
    return await Promise.race([work(controller.signal), stopped]);
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener("abort", cancel);
  }
}

/**
 * Reads the model back once and checks the saved applies against it. Never throws: a read that fails or times out
 * is an outcome too. With nothing saved, nothing is read.
 */
export async function readBackOutcome(applies: readonly (Landed & { readonly landed: boolean })[], tools: AgentTools, options: {
  readonly offered: ReadonlySet<string>;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
}): Promise<AgentOutcome> {
  const landed = applies.filter((a) => a.landed);
  if (!landed.length) return { applied: [], verified: [], unverified: [], readBack: null };
  const applied = landed.map(appliedLine);
  const { target, expect, unverified, eitherDeletes, sameLine, unread } = plan(landed);
  const ids = [...expect.keys()];
  const pages: string[][] = [];
  for (let i = 0; i < ids.length; i += READ_BACK_MAX_IDS) pages.push(ids.slice(i, i + READ_BACK_MAX_IDS));
  let reads = 0;
  let requestedIds = 0;
  const counts = () => ({ ids: requestedIds, pages: reads, unread: unread + (ids.length - requestedIds) });
  const skip = (status: "failed" | "skipped", why: string): AgentOutcome => ({
    applied, verified: [], unverified: landed.map((a) => `${a.revision === null ? "A saved apply" : `Rev ${a.revision}`}: not read back (${why})`),
    readBack: { tool: READ_BACK_TOOL, status, revision: null, ...counts(), note: why },
  });
  if (options.signal?.aborted) return skip("skipped", "the run was cancelled");
  if (!options.offered.has(READ_BACK_TOOL)) return skip("skipped", `this tool server does not offer ${READ_BACK_TOOL}`);

  if (!landed.at(-1)?.evidence || landed.at(-1)?.evidence?.invalidTarget) return skip("skipped", "the save target could not be verified");
  if (!ids.length) return skip("skipped", "the save named no element ids");

  const argsFor = (page: readonly string[]): Record<string, unknown> => ({
    ...(target.projectId !== null ? { project_id: target.projectId } : {}),
    model_id: target.modelId, ...(target.branch !== null ? { branch: target.branch } : {}),
    ...(target.level !== null ? { level: target.level, ...(target.zone !== null ? { zone: target.zone } : {}) } : {}),
    ids: page, limit: Math.max(1, page.length),
  });
  // One page's rows, or why the read-back cannot use it. Every page must answer at the first page's revision: rows from
  // two revisions cannot be checked against one.
  type Page = { readonly revision: number; readonly rows: readonly string[] } | { readonly failed: string };
  const readPage = async (page: readonly string[], signal: AbortSignal, at: number | null): Promise<Page> => {
    const args = argsFor(page);
    reads++;
    requestedIds += page.length;
    const answer = await tools.call(READ_BACK_TOOL, args, undefined, signal);
    if (signal.aborted) return { failed: "" };
    if (answer.isError) return { failed: "the read tool refused or failed" };
    const body = answer.body;
    const revision = typeof body.revision === "number" ? body.revision : null;
    if (revision === null || !Number.isSafeInteger(revision) || revision < 0 || !Array.isArray(body.rows)) return { failed: "the read returned no revision or rows" };
    if ((body.status !== undefined && body.status !== "ok") || readTarget(args, body).invalidTarget) return { failed: "the read did not confirm the requested target" };
    if (at !== null && revision !== at) return { failed: `the model moved from Rev ${at} to Rev ${revision} between reads` };
    const asked = new Set(page);
    const rows = new Set<string>();
    for (const row of body.rows) {
      if (!isObject(row) || typeof row.id !== "string" || !asked.has(row.id) || rows.has(row.id)) return { failed: "the read returned unexpected element ids" };
      rows.add(row.id);
    }
    if (body.total !== undefined && body.total !== rows.size) return { failed: "the read returned incomplete rows" };
    return { revision, rows: [...rows] };
  };
  let read: Page = { failed: "the read failed" };
  try {
    read = await within(async (signal) => {
      let revision: number | null = null;
      const rows: string[] = [];
      for (const page of pages) {
        const got = await readPage(page, signal, revision);
        if ("failed" in got) return got;
        revision = got.revision;
        rows.push(...got.rows);
      }
      return { revision: revision as number, rows };
    }, options.timeoutMs ?? READ_BACK_TIMEOUT_MS, options.signal);
  } catch (err) {
    if (options.signal?.aborted) return skip("skipped", "the run was cancelled");
    return skip("failed", err instanceof ReadTimeout ? `the read failed: ${err.message}` : "the read failed");
  }
  if (options.signal?.aborted) return skip("skipped", "the run was cancelled");
  if ("failed" in read) return skip("failed", read.failed || "the read failed");
  const { revision } = read;
  const present = new Set(read.rows);

  const verified: string[] = [];
  const contradicts: string[] = [];
  for (const a of sameLine) {
    if (a.revision === null || !Number.isSafeInteger(a.revision) || a.revision < 0) continue;
    if (revision >= a.revision) verified.push(`Rev ${a.revision} is in the model${revision > a.revision ? ` (read at Rev ${revision})` : ""}`);
    else contradicts.push(`Rev ${a.revision}: the read returned Rev ${revision}, an older revision`);
  }
  // Rows from an older revision cannot verify a later edit, even if an
  // element with the same id happened to exist before it.
  if (contradicts.length) return {
    applied, verified: [], unverified: [...contradicts, ...unverified],
    readBack: { tool: READ_BACK_TOOL, status: "disagrees", revision, ...counts(), note: null },
  };
  const by = (want: Expect, there: boolean) => ids.filter((id) => expect.get(id) === want && present.has(id) === there);
  const [found, missing, gone, still] = [by("present", true), by("present", false), by("absent", false), by("absent", true)];
  if (found.length) verified.push(`${plural(found.length, "changed element")} present (${named(found)})`);
  // A scoped query cannot distinguish a deletion from a move off the level.
  const missingReport = target.level === null ? contradicts : unverified;
  if (gone.length && target.level !== null) unverified.push("Absence from this level does not prove removal.");
  else if (gone.length) verified.push(`${plural(gone.length, "removed element")} gone (${named(gone)})`);
  if (missing.length) missingReport.push(`${plural(missing.length, "changed element")} not found on read-back (${named(missing)})`);
  if (still.length) contradicts.push(`${plural(still.length, "removed element")} still in the model (${named(still)})`);
  const either = ids.filter((id) => expect.get(id) === "either");
  if (either.length) {
    const absent = either.filter((id) => !present.has(id));
    const line = `${plural(either.length - absent.length, "changed element")} present and ${absent.length} gone, of which the preview said ${eitherDeletes} ${eitherDeletes === 1 ? "is a delete" : "are deletes"}`;
    if (target.level !== null) unverified.push("Filtered rows do not prove which elements were removed.");
    else if (absent.length === eitherDeletes) unverified.push(line + " (removed ids unknown)");
    else contradicts.push(line);
  }
  return {
    applied, verified,
    unverified: [...contradicts, ...unverified],
    readBack: { tool: READ_BACK_TOOL, status: contradicts.length ? "disagrees" : unverified.length ? "partial" : "confirmed", revision, ...counts(), note: null },
  };
}

/** The line the summary ends with: what the read-back verified, or why it could not. */
export function outcomeLine(o: AgentOutcome): string | null {
  const r = o.readBack;
  if (!r) return null;
  if (r.status === "failed" || r.status === "skipped") {
    return `Not verified: the edit was saved, but the model was not read back (${r.note ?? "no read"}). Check the model before relying on it.`;
  }
  const head = `Read back at Rev ${r.revision}`;
  if (r.status === "confirmed") return `${head}, verified: ${o.verified.join("; ")}.`;
  if (r.status === "partial") return `${head}, verified: ${o.verified.join("; ") || "nothing"}. Not verified: ${o.unverified.join("; ")}.`;
  return `${head}, NOT verified: ${o.unverified.join("; ")}.${o.verified.length ? ` Verified: ${o.verified.join("; ")}.` : ""} The saved edit stands; check the model.`;
}
