/**
 * Merging a branch back to Main (round 8 step 8b, lane M). The shapes the
 * kernel, the model server and a host share. `MergePart` and `MergeProposal`
 * are fixed by the round's README so every lane builds against them.
 *
 * A merge is never a change order and never carries a cost: a part lands on
 * Main as ordinary revisions attributed to the person who pressed Merge.
 */
import { z } from "zod";
import { boundedWords } from "../words";
import { asElementId, type BimElement, type Connection, type ElementId, type ModelSettings } from "../types";

/** Synthetic element id representing `ModelState.settings` in merge parts, conflicts, and resolutions. */
export const MODEL_SETTINGS_MERGE_ID: ElementId = asElementId("__model_settings__");

/** Discipline key for governed `ModelState.settings` changes (routed to the project lead). */
export const MODEL_SETTINGS_DISCIPLINE = "model_settings";

/** Longest conflict words: the merge contracts store them under this. */
export const MERGE_CONFLICT_WORDS_MAX = 1000;

/** A conflict whose words fit `MERGE_CONFLICT_WORDS_MAX` (cut at a space, never mid-id). */
export function boundedConflict<C extends { readonly words: string }>(conflict: C): C {
  return conflict.words.length <= MERGE_CONFLICT_WORDS_MAX ? conflict : { ...conflict, words: boundedWords(conflict.words, MERGE_CONFLICT_WORDS_MAX) };
}

/** One discipline's share of a merge, and the responsibilities that approve it. */
export interface MergePart {
  readonly discipline: string;
  /** Accepted responsibilities whose scope covers these elements (empty: the project lead approves). */
  readonly responsibilityIds: readonly string[];
  readonly elementIds: readonly ElementId[];
}

/** One conflicting field on an element changed differently by both sides. */
export interface MergeFieldConflict {
  /** Dot-separated field path (e.g. `"values.serves"`, `"mark"`, `"position"`). */
  readonly path: string;
  readonly base: unknown;
  readonly ours: unknown;
  readonly theirs: unknown;
}

export type MergeConflictKind = "both_modified" | "deleted_on_main" | "deleted_on_branch" | "both_added" | "connection" | "duplicate_document" | "locked_on_target";

/**
 * What holds an element a merge would change on the receiving side, so the
 * landing would be refused. `kind` is the element's own lock state
 * (`existing` conditions, `issued` work, or a newer state kept as stored), or
 * an organization lock: the element is in the locked elements (`element`), in
 * a locked group (`group`) or in a locked category (`category`).
 */
export interface MergeTargetLock {
  readonly kind: "existing" | "issued" | "element" | "group" | "category" | (string & {});
  /** Why it was locked, in the words of whoever locked it ("Pinned by user"). */
  readonly reason?: string;
  /** Who locked it (the actor id), when the lock records it. */
  readonly by?: string;
  /** When, ISO 8601, when the lock records it. */
  readonly at?: string;
  /** The locked group's name or category's label. */
  readonly name?: string;
}

/** An element both sides changed differently, with both plain words and structured field-level details for agents & UIs. */
export interface MergeConflict {
  readonly elementId: ElementId;
  /** The element's record kind (`"wall"`, `"level"`, `"view"`), when the merge read its record. */
  readonly elementKind?: string;
  /** The element's mark, name or label, when it has one. */
  readonly elementName?: string;
  readonly words: string;
  readonly kind?: MergeConflictKind;
  /** Structured per-field differences when both sides modified or added the element. */
  readonly fields?: readonly MergeFieldConflict[];
  /** On `duplicate_document` conflicts, the existing Main element id that this branch element duplicates or overlaps. */
  readonly duplicateOfElementId?: ElementId;
  /** On a removal that would leave records pointing at nothing (#1402): the records that still use it, or the removed records a carried record uses. */
  readonly dependentIds?: readonly ElementId[];
  /** The receiving side's lock on this element (`locked_on_target`, or a conflict whose element is also locked there): the landing would be refused. */
  readonly lock?: MergeTargetLock;
}

/** One explicit resolution supplied by a person or AI agent to settle a merge conflict. */
export interface MergeResolution {
  readonly elementId: ElementId;
  /** Optional field path (e.g. `"values.serves"`). Omit to resolve the entire element. */
  readonly field?: string;
  readonly choose: "ours" | "theirs" | "custom";
  /** Required when `choose === "custom"`. */
  readonly value?: unknown;
}

/** Whole-record null is an explicit deletion. An absent choice must never imply one. */
export function hasMergeResolutionValue(r: Pick<MergeResolution, "choose" | "value">): boolean {
  return r.choose !== "custom" || r.value !== undefined;
}

/** Same wire contract for raw script actions and hosted branch messages. */
export const mergeResolutionInputSchema = z.object({
  elementId: z.string().min(1).max(200),
  field: z.string().min(1).max(200).optional(),
  choose: z.enum(["ours", "theirs", "custom"]),
  value: z.unknown().optional(),
}).strict().refine(hasMergeResolutionValue, { path: ["value"], message: "A custom resolution requires an explicit value." });

/**
 * What became of one supplied resolution. `applied`: it settled a conflict,
 * or (`ours` on the whole element) kept the receiving side's copy of an
 * element the merge would otherwise change. `not_applied`: it names an
 * element this merge changes, but it changed nothing (`words` says why).
 * `unmatched`: nothing in this merge has that id.
 */
export interface MergeResolutionOutcome {
  readonly elementId: ElementId;
  readonly field?: string;
  readonly choose: MergeResolution["choose"];
  readonly outcome: "applied" | "not_applied" | "unmatched";
  readonly words: string;
}

export interface MergeProposal {
  readonly branchId: string;
  readonly baseRevision: number;
  readonly branchHead: number;
  readonly mainHead: number;
  readonly parts: readonly MergePart[];
  readonly conflicts: readonly MergeConflict[];
}

/** An element at one revision: the record, `null` when it doesn't exist there. */
export type ElementAt = (id: ElementId) => BimElement | null;

/**
 * How a merge's conflict words name its two sides. Absent: a merge into Main,
 * whose words say "Main" and "this branch" and end in "propose again". A
 * branch-to-branch merge names both branches and settles a conflict with
 * resolutions (`ours` = receiving, `theirs` = incoming, or `custom`), then a
 * fresh preview.
 */
export interface MergeSideNames {
  /** The receiving side ("ours") as people name it, e.g. `"Unified set"`. */
  readonly receiving: string;
  /** The incoming side ("theirs") as people name it, e.g. `"Option B"`. */
  readonly incoming: string;
}

/** Connections a side made and cut since the base revision. */
export interface ConnectionChanges {
  readonly added: readonly Connection[];
  readonly removed: readonly Connection[];
}

/** What the branch brings to Main, per element: the record to write, or `null` to remove it. */
export interface MergeWrite {
  readonly elementId: ElementId;
  readonly record: BimElement | null;
}

export interface ThreeWayMerge {
  /** Branch changes Main doesn't have yet, in the order the branch listed them. */
  readonly writes: readonly MergeWrite[];
  readonly addConnections: readonly Connection[];
  readonly removeConnections: readonly Connection[];
  /** Branch changes Main already has the same way: nothing to do. */
  readonly alreadyOnMain: readonly ElementId[];
  /** Elements where Main and Branch edited disjoint fields and the kernel auto-merged both cleanly. */
  readonly autoMerged?: readonly ElementId[];
  readonly conflicts: readonly MergeConflict[];
}

/** Why a part can't land yet. */
export type PartWait =
  | { readonly kind: "conflict"; readonly elementIds: readonly ElementId[] }
  | { readonly kind: "approval"; readonly waitingFor: readonly string[] }
  | { readonly kind: "no_lead" }
  | { readonly kind: "depends_on"; readonly discipline: string; readonly elementId: ElementId; readonly on: ElementId };

/** A part's verdict in a landing plan. */
export interface PartVerdict {
  readonly part: MergePart;
  readonly lands: boolean;
  readonly waits: readonly PartWait[];
  /** The reason in plain words, when it doesn't land. */
  readonly words: string | null;
}

/** Outcome of a key-level three-way merge over `ModelSettings`. */
export interface SettingsMergeResult {
  /** Merged settings to write, or `null` when identical to `ours` (`main`). */
  readonly nextSettings: ModelSettings | null;
  readonly changedKeys: readonly string[];
  readonly autoMergedKeys: readonly string[];
  readonly alreadyOnMainKeys: readonly string[];
  readonly conflict: MergeConflict | null;
}

/**
 * One atomic landing unit on Main (Tarjan strongly-connected component):
 * length 1 for acyclic parts; >1 when mutually dependent parts form a cycle
 * and must commit together in a single Main revision.
 */
export interface LandingGroup {
  readonly parts: readonly MergePart[];
  /** Union of `elementIds` across `parts`, deduplicated in deterministic part order. */
  readonly elementIds: readonly ElementId[];
  /** Deduplicated disciplines in deterministic part order. */
  readonly disciplines: readonly string[];
}

/** What a merge apply may land, and what waits. */
export interface LandingPlan {
  readonly verdicts: readonly PartVerdict[];
  readonly landingElementIds: readonly ElementId[];
  /** Atomic landing groups for landing parts, in dependency-first topological order. */
  readonly landingGroups: readonly LandingGroup[];
}
