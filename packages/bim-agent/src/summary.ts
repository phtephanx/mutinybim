// SPDX-License-Identifier: Apache-2.0

import { DECLINED, EXPORTS_ASK, NOBODY_TO_ASK, NO_VERIFICATION, UNKNOWN_SCRIPT } from "./approval";
import type { AgentApply } from "./loop";

// Only fixed protocol values may enter a correction request as trusted text.
// A transport failure or an unknown status cannot prove the server did nothing.
const NOT_SAVED = new Set(["not_approved", "stale_preview", "refused", "conflict", "invalid", "blocked"]);

export function uncertainApply(apply: AgentApply): boolean {
  return !apply.landed && !NOT_SAVED.has(apply.status);
}

function revisionOf(apply: AgentApply): number[] {
  const n = apply.revision;
  return apply.landed && n !== null && Number.isSafeInteger(n) && n >= 0 ? [n] : [];
}

/** What the apply records say was saved, in one line a person reads. */
export type LibraryWrite = "saved" | "partly_saved" | "unconfirmed";

export function savedOutcome(applies: readonly AgentApply[], library: readonly LibraryWrite[] = []): string {
  const model = modelOutcome(applies, library.length > 0);
  const rendering = applies.some((a) => a.status === "pending" && a.landed) ? " File rendering is still pending." : "";
  if (!library.length) return model + rendering;
  const saved = library.filter((status) => status === "saved").length;
  const partial = library.includes("partly_saved") ? " At least one part-library save was partial." : "";
  return `${model}${rendering} Firm library: ${saved} of ${library.length} requests confirmed in full.${partial}`;
}

function modelOutcome(applies: readonly AgentApply[], alsoLibrary: boolean): string {
  if (alsoLibrary && !applies.length) return "Recorded outcome: no model apply was made.";
  if (!applies.length) return "Recorded outcome: no apply was made, so nothing was saved.";
  const landed = applies.filter((a) => a.landed);
  const uncertain = applies.some(uncertainApply);
  if (!landed.length && !uncertain) return `Recorded outcome: ${alsoLibrary ? "no model edit" : "nothing"} was saved (${applies.map((a) => a.status).join(", ")}).`;
  const revisions = landed.flatMap(revisionOf).map((n) => `Rev ${n}`);
  const summary = `${landed.length} of ${applies.length} ${applies.length === 1 ? "apply" : "applies"} ${uncertain ? "confirmed " : ""}saved${revisions.length ? ` (${revisions.join(", ")})` : ""}.`;
  return `Recorded outcome: ${summary}${uncertain ? " Some results are unconfirmed. Check the model before retrying." : ""}`;
}

/** Give the person a useful next step, without echoing arbitrary tool output as instructions. */
export function fallbackSummary(applies: readonly AgentApply[], library: readonly LibraryWrite[] = []): string {
  const facts = savedOutcome(applies, library);
  const last = applies.at(-1);
  if (last?.status === "stale_preview") return `${facts} Preview the current model again before applying.`;
  if (last?.status !== "not_approved") return facts;
  const reason = [DECLINED, EXPORTS_ASK, NOBODY_TO_ASK, NO_VERIFICATION, UNKNOWN_SCRIPT].find((message) => message === last.message);
  return `${facts} ${reason ?? "Check the approval decision before retrying."}`;
}

const SAVE_CLAIM = /\b(?:saved|applied|landed|committed|added|created|placed|moved|deleted|removed|renamed|updated|changed)\b/gi;
// Separate independent actions ("saved a part and added a wall") so a
// library receipt cannot support a model claim. Keep a shared object
// ("created and saved a part") with both verbs.
const NEXT_ACTION = new RegExp(String.raw`(?<!${SAVE_CLAIM.source}\s)\band\s+(?=(?:(?:I|we)\s+)?${SAVE_CLAIM.source})`, "i");
const DENIAL = /\b(?:not|never|no|nothing|none|nobody|without|unable|cannot|failed)\b|n['\u2019]t\b/i;
const REVISION = /\brev(?:ision)?\.?\s*#?\s*(\d+)\b/gi;

/** A conservative check for common English save claims, independent of the actual approval gate. */
export function overstatesSaves(summary: string, applies: readonly AgentApply[], library: readonly LibraryWrite[] = []): boolean {
  const revisions = new Set(applies.flatMap(revisionOf));
  const anyLanded = applies.some((a) => a.landed);
  const sentences = summary.split(/[!?;,\n]|\.(?=\s|$)(?<!\brev\.)|\b(?:but|however|yet|although)\b/i);
  for (const clause of sentences.flatMap((sentence) => sentence.split(NEXT_ACTION))) {
    let start = 0;
    let claimed = false;
    for (const claim of clause.matchAll(SAVE_CLAIM)) {
      const prefix = clause.slice(start, claim.index);
      start = claim.index + claim[0].length;
      if (!DENIAL.test(prefix) && !/^\s+(?:nothing|no\b)/i.test(clause.slice(start))) claimed = true;
    }
    if (!claimed) continue;
    if (library.length && /\b(?:library|part types?|script version)\b/i.test(clause)) {
      if (!library.some((s) => s === "saved" || s === "partly_saved")) return true;
      continue;
    }
    if (!anyLanded) return true;
    for (const m of clause.matchAll(REVISION)) {
      // Only an asserted destination is a saved revision. A read, base or
      // earlier version mentioned alongside it can legitimately be older.
      if (/\b(?:from|base|before|previous|read|starting(?: at)?)\s*$/i.test(clause.slice(0, m.index))) continue;
      if (!revisions.has(Number(m[1]))) return true;
    }
  }
  return false;
}
