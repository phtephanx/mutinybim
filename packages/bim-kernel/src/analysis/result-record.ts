// SPDX-License-Identifier: Apache-2.0
import { z } from "zod";
import { authorFromActor, authorWords, PROVIDER_ID } from "../authorship/author";
import { sha256HexOf } from "../authorship/canonical";
import type { AuthorRef } from "../authorship/types";
import { UNSIGNED_PROVIDER_ID } from "../authorship/unsigned";
import { canonicalJson } from "../canonical";
import { finish, guard, refuse, type ExecuteResult } from "../command-core";
import { peerReads } from "../elements/feature";
import { ELEMENT_ID_MAX_LENGTH } from "../ids";
import { TrackedReader } from "../model";
import { GLOBAL_PARTITION } from "../partition";
import type { CommandContext } from "../part-commands";
import { registerKernelKindRows, type ElementKindItem } from "../registry/element-kind-point";
import { siteOf } from "../site";
import { draftElements, isLiveElement, recordsOfKinds } from "../store";
import { asElementId, type BimElement, type ElementId, type ModelElementBase, type ModelState } from "../types";

/**
 * What an analysis found about one element, saved in the model so a sheet can
 * print it without running the engine again: named values, the engine and
 * version, when it ran and who ran it, and which inputs it read. One record
 * per element and analysis; a new run replaces it. Kind `analysis_result`,
 * nature `record`, no geometry.
 *
 * A record never says it is current. Every reader compares the inputs with
 * the fingerprint the record was saved with (`analysisResultStatus`), so an
 * edit marks it out of date and an undo brings it back. Room and equipment
 * loads stay on `load_point`; this holds what those can't, such as the state
 * of the air after each part of a unit in each mode.
 */
export const ANALYSIS_RESULT_KIND = "analysis_result";

/** Peers that store saved analysis results. An older peer is refused in its words. */
export const ANALYSIS_RESULTS_FEATURE = "analysis:results";

export const ANALYSIS_RESULT_LIMITS = { values: 2000, parts: 200, watchedIds: 5000, watchedKinds: 40, notes: 40, bytes: 256 * 1024 } as const;

const word = (max: number) => z.string().trim().min(1).max(max);
const name = (max: number) => z.string().regex(/^[A-Za-z][A-Za-z0-9_.-]*$/, "A name starts with a letter and has letters, digits, dots, hyphens and underscores").max(max);

const valueSchema = z
  .object({
    /** What it is about within the subject: a section id, or a name such as `room`. */
    key: word(80),
    mode: name(40),
    quantity: name(60),
    /** Null: not known, with the reason. Never a stand-in number. */
    value: z.number().finite().nullable(),
    unit: word(24),
    reason: word(400).optional(),
  })
  .strict()
  .refine((v) => v.value !== null || v.reason !== undefined, "A value that isn't known says why");

const partSchema = z
  .object({
    /** The part of the subject this object stands for, or null when none does. */
    sectionId: word(80).nullable(),
    objectType: word(120),
    objectName: word(200),
  })
  .strict();

const id = word(ELEMENT_ID_MAX_LENGTH);

export const saveAnalysisResultSchema = z
  .object({
    type: z.literal("save_analysis_result"),
    subjectId: id,
    /** Which analysis (`thermal.unit_air_states`). */
    analysis: name(120),
    source: z.enum(["simulation", "calculation"]),
    engine: word(80),
    engineVersion: word(80),
    /** When the engine ran, ISO 8601 UTC. */
    ranAt: z.iso.datetime(),
    watchedIds: z.array(id).max(ANALYSIS_RESULT_LIMITS.watchedIds),
    /** Kinds the run read all of: a new one also puts the result out of date. */
    watchedKinds: z.array(word(80)).max(ANALYSIS_RESULT_LIMITS.watchedKinds).optional(),
    /** `analysisInputDigest` taken when the run started. Given: a result whose inputs changed meanwhile is refused. */
    ranOnInputs: word(100).optional(),
    values: z.array(valueSchema).min(1).max(ANALYSIS_RESULT_LIMITS.values),
    parts: z.array(partSchema).max(ANALYSIS_RESULT_LIMITS.parts).optional(),
    notes: z.array(word(600)).max(ANALYSIS_RESULT_LIMITS.notes).optional(),
  })
  .strict();

export type SaveAnalysisResultCommand = z.infer<typeof saveAnalysisResultSchema>;
export type AnalysisValue = z.infer<typeof valueSchema>;
export type AnalysisPart = z.infer<typeof partSchema>;

export interface AnalysisWatch {
  readonly watchedIds: readonly string[];
  readonly watchedKinds?: readonly string[];
}

export interface AnalysisResultElement extends ModelElementBase {
  readonly kind: typeof ANALYSIS_RESULT_KIND;
  readonly subjectId: ElementId;
  readonly analysis: string;
  readonly source: "simulation" | "calculation";
  readonly engine: string;
  readonly engineVersion: string;
  readonly ranAt: string;
  /** Who saved the run, from the session. Null: a host that gave no actor. */
  readonly ranBy: AuthorRef | null;
  readonly watchedIds: readonly ElementId[];
  readonly watchedKinds: readonly string[];
  readonly inputDigest: string;
  readonly values: readonly AnalysisValue[];
  readonly parts: readonly AnalysisPart[];
  readonly notes: readonly string[];
}

type Elements = Readonly<Record<string, BimElement>>;

const storedSchema = z.looseObject({
  id: word(ELEMENT_ID_MAX_LENGTH),
  kind: z.literal(ANALYSIS_RESULT_KIND),
  subjectId: id,
  analysis: z.string(),
  source: z.enum(["simulation", "calculation"]),
  engine: z.string(),
  engineVersion: z.string(),
  ranAt: z.string(),
  ranBy: z.looseObject({ provider: z.string(), subject: z.string(), kind: z.string() }).nullable(),
  watchedIds: z.array(z.string()),
  watchedKinds: z.array(z.string()),
  inputDigest: z.string(),
  values: z.array(valueSchema),
  parts: z.array(partSchema),
  notes: z.array(z.string()),
});
const readable = new WeakMap<object, boolean>();

/** One stored result, or null when it can't be read (kept as stored, never guessed at). */
export function readAnalysisResult(el: object | undefined): AnalysisResultElement | null {
  return el !== undefined && isAnalysisResult(el) ? el : null;
}

/** Checked once for each stored record. */
function isAnalysisResult(el: object): el is AnalysisResultElement {
  let known = readable.get(el);
  if (known === undefined) readable.set(el, (known = storedSchema.safeParse(el).success));
  return known;
}

export const ANALYSIS_RESULT_KIND_ROW: ElementKindItem = {
  kind: ANALYSIS_RESULT_KIND,
  label: "Analysis result",
  nature: "record",
  upgrade: { newForOlderPeers: true, feature: ANALYSIS_RESULTS_FEATURE },
  read: (el) => (readAnalysisResult(el) ? { ok: true } : { ok: false, reason: "This saved analysis result can't be read. Run the analysis again." }),
  describes: (el) => {
    const subject: unknown = Reflect.get(el, "subjectId");
    return typeof subject === "string" ? [subject] : [];
  },
};

registerKernelKindRows("kernel.analysis", [ANALYSIS_RESULT_KIND_ROW]);

// ---------------------------------------------------------------- inputs

const digests = new WeakMap<BimElement, string>();

/** Fields any write may add or change without changing what the element is: its version, authorship and storage format. */
const BOOKKEEPING = new Set(["version", "authoredRev", "schemaVersion"]);
/** The class a write fills in by recognition. One a person chose is content. */
const RECOGNISED_CLASS = new Set(["classId", "classSource"]);

/** One element's content, so an undo back to the same content reads the same. */
function contentDigest(el: BimElement): string {
  const known = digests.get(el);
  if (known) return known;
  const recognised = Reflect.get(el, "classSource") === "recognised";
  const content = Object.fromEntries(Object.entries(el).filter(([key]) => !BOOKKEEPING.has(key) && !(recognised && RECOGNISED_CLASS.has(key))));
  const digest = sha256HexOf(canonicalJson(content));
  digests.set(el, digest);
  return digest;
}

interface Digested {
  readonly ids: readonly string[];
  readonly elements: readonly (BimElement | undefined)[];
  readonly site: string;
  readonly digest: string;
}
/** The last inputs digested for one watch. Most edits touch none of them, and comparing records is far cheaper than hashing. */
const lastDigested = new WeakMap<AnalysisWatch, Digested>();

/**
 * A digest (`sha256:<hex>`) of what an analysis read: the named elements, every
 * record of the watched kinds and the site. Each element is digested once and
 * remembered. After an edit to something else, asking again compares the
 * watched records and hashes nothing.
 */
export function analysisInputDigest(model: Pick<ModelState, "elements">, watch: AnalysisWatch): string {
  const { elements } = model;
  const kinds = [...new Set(watch.watchedKinds ?? [])].sort();
  const found = new Set<string>(watch.watchedIds);
  for (const el of recordsOfKinds(elements, kinds)) found.add(el.id);
  const ids = [...found];
  const read = ids.map((key) => elements[key]);
  const site = canonicalJson(siteOf(model));
  const last = lastDigested.get(watch);
  if (last && last.site === site && last.ids.length === ids.length && ids.every((key, i) => last.ids[i] === key && last.elements[i] === read[i])) return last.digest;

  const rows = ids.map((key, i) => {
    const el = read[i];
    return `${key} ${el && isLiveElement(el) ? contentDigest(el) : "gone"}`;
  });
  const digest = `sha256:${sha256HexOf(canonicalJson({ v: 1, kinds, rows: rows.sort(), site }))}`;
  lastDigested.set(watch, { ids, elements: read, site, digest });
  return digest;
}

// ---------------------------------------------------------------- reading

export const analysisResultId = (subjectId: string, analysis: string): ElementId => asElementId(`ar-${sha256HexOf(canonicalJson([subjectId, analysis])).slice(0, 24)}`);

/** The saved result of one analysis of one element, or null. */
export function analysisResultOf(elements: Elements, subjectId: string, analysis: string): AnalysisResultElement | null {
  const el = elements[analysisResultId(subjectId, analysis)];
  return el && isLiveElement(el) ? readAnalysisResult(el) : null;
}

export type AnalysisResultStatus = "current" | "out_of_date";

const statuses = new WeakMap<Elements, Map<AnalysisResultElement, AnalysisResultStatus>>();

/** Whether the inputs are still what the run read. Worked out once per result for each state of the model. */
export function analysisResultStatus(model: Pick<ModelState, "elements">, result: AnalysisResultElement): AnalysisResultStatus {
  let known = statuses.get(model.elements);
  if (!known) statuses.set(model.elements, (known = new Map<AnalysisResultElement, AnalysisResultStatus>()));
  const hit = known.get(result);
  if (hit) return hit;
  const status = analysisInputDigest(model, result) === result.inputDigest ? "current" : "out_of_date";
  known.set(result, status);
  return status;
}

/** "EnergyPlus 26.1, 2026-01-15, by A. Example": the source line a table prints under itself. */
export function analysisResultWords(result: AnalysisResultElement): string {
  return `${result.engine} ${result.engineVersion}, ${result.ranAt.slice(0, 10)}${result.ranBy ? `, by ${authorWords(result.ranBy)}` : ""}`;
}

// ---------------------------------------------------------------- the writer

export function executeSaveAnalysisResult(model: ModelState, c: SaveAnalysisResultCommand, ctx: CommandContext): ExecuteResult {
  return guard(() => {
    if (!peerReads(ANALYSIS_RESULTS_FEATURE)) {
      refuse("invalid_value", "Analysis results can't be saved yet: the model server this model is open on is an older version that doesn't store them. Try again once the server is updated. Nothing changed");
    }
    const reader = new TrackedReader(model);
    const subjectId = asElementId(c.subjectId);
    const subject = reader.find(subjectId);
    if (!subject || !isLiveElement(subject)) refuse("element_not_found", "The element this result is about is not in the model.", [subjectId]);

    const recordId = analysisResultId(subjectId, c.analysis);
    const watchedKinds = [...new Set(c.watchedKinds ?? [])].sort();
    if (c.watchedIds.includes(recordId) || watchedKinds.includes(ANALYSIS_RESULT_KIND)) {
      refuse("invalid_value", "A result can't watch saved results: saving it would put it out of date at once. Watch the inputs the run read.", [subjectId]);
    }
    const seen = new Set<string>();
    for (const v of c.values) {
      const key = canonicalJson([v.key, v.mode, v.quantity]);
      if (seen.has(key)) refuse("invalid_value", `${v.quantity} is given twice for ${v.key} in ${v.mode}. Give each value once.`, [subjectId]);
      seen.add(key);
    }
    const watchedIds = [...new Set(c.watchedIds)].sort().map(asElementId);
    const inputDigest = analysisInputDigest(model, { watchedIds, watchedKinds });
    if (c.ranOnInputs !== undefined && c.ranOnInputs !== inputDigest) {
      refuse("invalid_value", "The model changed after this analysis started, so its result is already out of date. Run it again.", [subjectId]);
    }

    const { actor } = ctx;
    const own: unknown = actor ? Reflect.get(actor, "provider") : undefined;
    const body = {
      subjectId, analysis: c.analysis, source: c.source, engine: c.engine, engineVersion: c.engineVersion, ranAt: c.ranAt,
      ranBy: actor ? authorFromActor(actor, typeof own === "string" && PROVIDER_ID.test(own) ? own : UNSIGNED_PROVIDER_ID) : null,
      watchedIds, watchedKinds, inputDigest,
      values: c.values.map((v) => ({ ...v })), parts: (c.parts ?? []).map((p) => ({ ...p })), notes: [...(c.notes ?? [])],
    };
    const text = canonicalJson(body);
    if (text.length > ANALYSIS_RESULT_LIMITS.bytes) {
      refuse("invalid_value", `This result is ${Math.ceil(text.length / 1024)} KB; the most a model keeps for one is ${ANALYSIS_RESULT_LIMITS.bytes / 1024} KB. Save design values, not hourly output.`, [subjectId]);
    }

    const working = draftElements(model.elements);
    const prior = working[recordId];
    if (prior && String(prior.kind) !== ANALYSIS_RESULT_KIND) refuse("already_exists", `${recordId} is already used by another element`, [recordId]);
    const record: AnalysisResultElement = { id: recordId, kind: ANALYSIS_RESULT_KIND, version: prior?.version ?? 0, authoredRev: prior?.authoredRev ?? {}, partition: GLOBAL_PARTITION, ...body };
    Object.assign(working, { [recordId]: record });
    return finish(reader, working, [recordId], [{ elementId: recordId, field: ANALYSIS_RESULT_KIND, value: text }], () => [], {
      summary: [`Saved the ${c.engine} result for ${subject.kind === "part" && subject.mark ? subject.mark : subjectId}`],
    });
  });
}
