// SPDX-License-Identifier: Apache-2.0
import { catalogElementId, catalogKey, elementsOfKind, jurisdictionWithin, jurisdictionWords, parseJurisdiction, readActiveCodeAdoptions, recordedModelCode, type CatalogEntryTypeRow, type ModelState } from "@permitzip/bim-kernel";
import { activePackSet, defineExtensionPoint } from "@permitzip/bim-kernel/packs";
import { z } from "zod";
import { resolveProvisionSet } from "./amend";
import { compileProvisionSet, type CompiledProvisionSet } from "./compile";
import { isAmendedProvisionSet, parseProvisionSet, type ProvisionVocabulary, type StoredProvisionSet } from "./types";

/**
 * Where provision sets come from: an add-on's rows, and the ones saved in the
 * model. A trade describes itself once (`ProvisionScope`) and gets the catalog
 * record, the lookup by id and the choice from the project's recorded code.
 */

/** A set an add-on supplies as data. */
export interface ProvisionSetRow {
  /** The vocabulary its formulas are written in (`ProvisionVocabulary.id`). */
  readonly vocabulary: string;
  readonly set: StoredProvisionSet;
}

/** Provision sets (v1). An add-on contributes a code, or a place's amendments to one, without any code of its own. */
export const PROVISION_SET_POINT = defineExtensionPoint<ProvisionSetRow>({ id: "calc.provision_set", version: 1, label: "Code provision sets" });

/** What is wrong with a pack's rows, before any is used. Formulas are read when a set is loaded, with its trade's vocabulary. */
export function provisionSetRowProblems(rows: readonly ProvisionSetRow[], all: readonly ProvisionSetRow[]): string[] {
  return rows.flatMap((row) => {
    const parsed = parseProvisionSet(row.set);
    if (!parsed.ok) return parsed.problems.map((p) => `provision set ${row.set?.id ?? "(no id)"}: ${p}`);
    const same = all.filter((r) => r.vocabulary === row.vocabulary && catalogKey(r.set.id) === catalogKey(row.set.id)).length;
    return [
      ...(row.vocabulary?.trim() ? [] : [`provision set ${row.set.id} names no vocabulary`]),
      ...(same > 1 ? [`provision set ${row.set.id} is supplied more than once`] : []),
    ];
  });
}

export interface ProvisionScope {
  readonly vocabulary: ProvisionVocabulary;
  /** The catalog record type that keeps a set in a model. */
  readonly recordType: string;
  /** The discipline of the code of record that picks a set: `energy` reads `code_of_record.energy`. */
  readonly codeDomain: string;
}

type Model = Pick<ModelState, "elements">;

export interface ProvisionSetEntry {
  readonly type: string;
  /** The set's id. */
  readonly name: string;
  readonly set: StoredProvisionSet;
}

const registered = (scope: ProvisionScope): readonly StoredProvisionSet[] => activePackSet().items(PROVISION_SET_POINT).filter((r) => r.vocabulary === scope.vocabulary.id).map((r) => r.set);

/** The catalog row that saves a trade's sets in a model. A whole set is checked in full; an amended one when it is used too, because its base can change. */
export function provisionSetCatalogRow(scope: ProvisionScope, words: { readonly label: string; readonly trade: string }): CatalogEntryTypeRow {
  const schema = z
    .strictObject({ type: z.literal(scope.recordType), name: z.string().min(1).max(80), set: z.record(z.string(), z.unknown()) })
    .superRefine((entry, ctx) => {
      const bad = (message: string): void => ctx.addIssue({ code: "custom", message });
      const parsed = parseProvisionSet(entry.set);
      if (!parsed.ok) return parsed.problems.forEach(bad);
      const { set } = parsed;
      if (set.id !== entry.name) return bad("the record's name must be the set's id");
      if (registered(scope).some((r) => catalogKey(r.id) === catalogKey(set.id))) return bad(`"${set.id}" is a set an add-on supplies. Give yours another id, and base it on that one`);
      if (isAmendedProvisionSet(set)) return;
      const made = compileProvisionSet({ set, amendments: [], chain: [set.id] }, scope.vocabulary);
      if (!made.ok) made.problems.forEach(bad);
    });
  return {
    type: scope.recordType,
    idPrefix: scope.recordType,
    label: words.label,
    schema,
    // What everyone's work is checked against: a model manager's to change.
    managedOnly: true,
    nameOf: (entry) => { const { name } = entry as { readonly name?: unknown }; return typeof name === "string" ? name : ""; },
    summary: (entry) => { const { set } = entry as ProvisionSetEntry; return `${set.label}${isAmendedProvisionSet(set) ? ` (from ${set.base}, ${set.changes.length} change${set.changes.length === 1 ? "" : "s"})` : ""}`; },
    trade: () => words.trade,
  };
}

/** The sets saved in a model. One that can't be read is left out here, and named when it is asked for. */
function savedSets(model: Model, scope: ProvisionScope): readonly StoredProvisionSet[] {
  return elementsOfKind(model.elements, "service_catalog").flatMap((el) => {
    const entry: { readonly type: string } = el.entry;
    if (entry.type !== scope.recordType) return [];
    const set = readSaved(entry);
    return typeof set === "string" ? [] : [set];
  });
}

const parsedSets = new WeakMap<object, StoredProvisionSet | string>();
function readSaved(entry: object): StoredProvisionSet | string {
  let read = parsedSets.get(entry);
  if (read === undefined) {
    const parsed = parseProvisionSet((entry as { readonly set?: unknown }).set);
    read = parsed.ok ? parsed.set : parsed.problems.join("; ");
    parsedSets.set(entry, read);
  }
  return read;
}

function storedSet(model: Model, scope: ProvisionScope, id: string): StoredProvisionSet | string | null {
  const own = registered(scope).find((s) => catalogKey(s.id) === catalogKey(id));
  if (own) return own;
  const el = model.elements[catalogElementId(scope.recordType, id)];
  return el?.kind === "service_catalog" ? readSaved(el.entry) : null;
}

export type ProvisionSetLoad = { readonly ok: true; readonly set: CompiledProvisionSet } | { readonly ok: false; readonly problem: string };

/** Compiled sets by the stored objects they were made from, so a check on every edit compiles once. */
const compiledSets = new WeakMap<StoredProvisionSet, { readonly from: readonly StoredProvisionSet[]; readonly vocabulary: ProvisionVocabulary; readonly load: ProvisionSetLoad }>();

/** A set ready to run, by id. */
export function loadProvisionSet(model: Model, scope: ProvisionScope, id: string): ProvisionSetLoad {
  const stored = storedSet(model, scope, id);
  if (typeof stored === "string") return { ok: false, problem: `The saved set ${id} can't be read: ${stored}.` };
  if (!stored) return { ok: false, problem: `There is no code "${id}" here. There ${known(model, scope)}.` };
  return compileStored(model, scope, stored);
}

/** Checks a set as it would run in this model, before it is saved. */
export function compileStored(model: Model, scope: ProvisionScope, stored: StoredProvisionSet): ProvisionSetLoad {
  const from: StoredProvisionSet[] = [stored];
  const find = (id: string): StoredProvisionSet | null => {
    const s = catalogKey(id) === catalogKey(stored.id) ? stored : storedSet(model, scope, id);
    if (!s || typeof s === "string") return null;
    from.push(s);
    return s;
  };
  const resolved = resolveProvisionSet(stored, find);
  const cached = compiledSets.get(stored);
  if (cached && cached.vocabulary === scope.vocabulary && cached.from.length === from.length && cached.from.every((s, i) => s === from[i])) return cached.load;
  let load: ProvisionSetLoad;
  if (!resolved.ok) load = { ok: false, problem: resolved.problem };
  else {
    const made = compileProvisionSet(resolved.resolved, scope.vocabulary);
    load = made.ok ? { ok: true, set: made.compiled } : { ok: false, problem: `${stored.id} can't be used. ${made.problems.join(". ")}.` };
  }
  compiledSets.set(stored, { from, vocabulary: scope.vocabulary, load });
  return load;
}

/** The ids of every set a model can use: the add-ons' and its own. */
export const provisionSetIds = (model: Model, scope: ProvisionScope): readonly string[] => [...registered(scope), ...savedSets(model, scope)].map((s) => s.id);

const known = (model: Model, scope: ProvisionScope): string => {
  const ids = provisionSetIds(model, scope);
  return ids.length === 0 ? "are none" : `${ids.length === 1 ? "is" : "are"} ${ids.join(", ")}`;
};

// ---------------------------------------------------------------- the project's own code

export type RecordedProvisionSet =
  | { readonly ok: true; readonly set: CompiledProvisionSet; /** What a reviewer should know about the choice. */ readonly notes: readonly string[] }
  | { readonly ok: false; /** Nothing is recorded, as against a recorded code with no set here. */ readonly recorded: boolean; readonly problem: string };

const bare = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, "");

/**
 * The set for the code the project records. It must match by name and edition:
 * a project under another code, or none, gets no set and the reason, never the
 * nearest one. A set for the project's own place is chosen over a general one.
 */
export function recordedProvisionSet(model: Model, scope: ProvisionScope): RecordedProvisionSet {
  const slot = `code_of_record.${scope.codeDomain}`;
  const adoptions = readActiveCodeAdoptions(model);
  const code = adoptions.byDomain[scope.codeDomain];
  if (!code) return { ok: false, recorded: false, problem: `The project doesn't record its ${scope.codeDomain} code (${slot}).` };
  if (!recordedModelCode(model, scope.codeDomain)) return { ok: false, recorded: true, problem: `The project records more than one ${scope.codeDomain} code (${slot}), or one without a name. Keep one.` };
  const name = `${code.instrument ?? code.codeName} ${code.edition}`;
  // readActiveCodeAdoptions exposes the first place for display. Never choose
  // amendments on the basis of iteration order when records disagree.
  for (const { determination: det } of elementsOfKind(model.elements, "determination")) {
    if (det?.key !== "jurisdiction" || det.status !== "recorded" || det.subject?.kind !== "model") continue;
    if (typeof det.value === "string" && det.value.trim() && det.value.trim() !== adoptions.jurisdiction) {
      return { ok: false, recorded: true, problem: "The project records multiple jurisdictions. Resolve them or name the provision set to use." };
    }
  }
  const place = parseJurisdiction(adoptions.jurisdiction);
  const saved = savedSets(model, scope);
  const inherited = (s: StoredProvisionSet, depth = 0): { readonly instrument?: string | undefined; readonly edition?: string | undefined; readonly jurisdiction?: string | undefined } => {
    if (!isAmendedProvisionSet(s) || depth > 8) return s;
    const base = storedSet(model, scope, s.base);
    const below = base && typeof base !== "string" ? inherited(base, depth + 1) : {};
    return { instrument: s.instrument ?? below.instrument, edition: s.edition ?? below.edition, jurisdiction: s.jurisdiction ?? below.jurisdiction };
  };
  const isCode = (s: StoredProvisionSet): boolean => {
    const { instrument = "", edition = "" } = inherited(s);
    const [i, e] = [bare(instrument), bare(edition)];
    if (!i || bare(code.edition) !== e && ![i + e, e + i].includes(bare(code.edition))) return false;
    // The title can supply an omitted instrument. It cannot override an explicit one.
    return [i, i + e, e + i].includes(bare(code.instrument ?? code.codeName));
  };
  const rank = (s: StoredProvisionSet): number => {
    const at = inherited(s).jurisdiction;
    if (at === undefined) return saved.includes(s) ? 1 : 0;
    const where = parseJurisdiction(at);
    if (!(place && where ? jurisdictionWithin(place, where) : adoptions.jurisdiction !== null && bare(adoptions.jurisdiction) === bare(at))) return -1;
    return 2 + (where ? [where.subdivision, where.locality, where.authority].filter(Boolean).length : 0);
  };
  const matches = [...registered(scope), ...saved].filter(isCode).map((set) => ({ set, rank: rank(set) }));
  const best = Math.max(-1, ...matches.map((m) => m.rank));
  const chosen = best < 0 ? [] : matches.filter((m) => m.rank === best);
  const elsewhere = matches.filter((m) => m.rank < 0).map((m) => `${m.set.id} (${inherited(m.set).jurisdiction})`);
  const [one] = chosen;
  if (!one) return { ok: false, recorded: true, problem: `The project's ${scope.codeDomain} code is ${name}, and there is no set of its provisions here${elsewhere.length > 0 ? ` for this place, only ${elsewhere.join(", ")}` : `. There ${known(model, scope)}`}.` };
  if (chosen.length > 1) return { ok: false, recorded: true, problem: `${chosen.map((m) => m.set.id).join(" and ")} are both for ${name} here. Name one.` };
  const load = compileStored(model, scope, one.set);
  if (!load.ok) return { ok: false, recorded: true, problem: load.problem };
  const notes = [
    ...(best === 0 && adoptions.jurisdiction ? [`The project is in ${place ? jurisdictionWords(place) : adoptions.jurisdiction}, and no amendments for it are saved: this is ${load.set.set.label} as it stands.`] : []),
    ...(elsewhere.length > 0 && !adoptions.jurisdiction ? [`${elsewhere.join(", ")} wasn't used: the project records no jurisdiction.`] : []),
  ];
  return { ok: true, set: load.set, notes };
}
