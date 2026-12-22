// SPDX-License-Identifier: Apache-2.0
import { isAmendedProvisionSet, type AmendedProvisionSet, type ProvisionChange, type ProvisionSet, type StoredProvisionSet } from "./types";

/** One change as it applies: what it touches (`param.x`, `table.y`, `result.z`…) and why. */
export interface AppliedAmendment {
  readonly target: string;
  readonly text: string;
}

/** A set ready to use, with the changes made to its base. */
export interface ResolvedProvisionSet {
  readonly set: ProvisionSet;
  readonly amendments: readonly AppliedAmendment[];
  /** The ids from this set down to the whole set it starts from. */
  readonly chain: readonly string[];
}

export type ProvisionSetResolution = { readonly ok: true; readonly resolved: ResolvedProvisionSet } | { readonly ok: false; readonly problem: string };

const MAX_DEPTH = 8;

/** Replace the item with the same key, or add it. */
function put<T>(list: readonly T[], item: T, key: (t: T) => string): T[] {
  const at = list.findIndex((t) => key(t) === key(item));
  return at < 0 ? [...list, item] : list.map((t, i) => (i === at ? item : t));
}

function apply(set: ProvisionSet, c: ProvisionChange): { readonly set: ProvisionSet; readonly target: string } | string {
  switch (c.change) {
    case "parameter": {
      const was = set.parameters.find((p) => p.name === c.name);
      if (!was && c.label === undefined) return `there is no parameter ${c.name}. To add one, give it a label`;
      if (was && typeof was.value !== typeof c.value) return `parameter ${c.name} is a ${typeof was.value}, not a ${typeof c.value}`;
      const next = { ...was, name: c.name, value: c.value, ...(c.unit !== undefined ? { unit: c.unit } : {}), ...(c.label !== undefined ? { label: c.label } : {}), ...(c.section !== undefined ? { section: c.section } : {}) };
      return { set: { ...set, parameters: put(set.parameters, next, (p) => p.name) }, target: `param.${c.name}` };
    }
    case "rows": {
      const table = set.tables.find((t) => t.name === c.table);
      if (!table) return `there is no table ${c.table}`;
      const rows = c.rows.reduce<ProvisionSet["tables"][number]["rows"]>((all, row) => put(all, row, (r) => String(r[0])), table.rows);
      return { set: { ...set, tables: put(set.tables, { ...table, rows }, (t) => t.name) }, target: `table.${c.table}` };
    }
    case "table":
      return { set: { ...set, tables: put(set.tables, c.table, (t) => t.name) }, target: `table.${c.table.name}` };
    case "fact":
      return { set: { ...set, facts: put(set.facts, c.fact, (f) => `${f.of}.${f.name}`) }, target: `${c.fact.of}.${c.fact.name}` };
    case "derived":
      return { set: { ...set, derived: put(set.derived, c.derived, (d) => d.name) }, target: `derived.${c.derived.name}` };
    case "exception":
      return { set: { ...set, exceptions: put(set.exceptions, c.exception, (e) => e.id) }, target: `claim.${c.exception.id.replace(":", ".")}` };
    case "remove_exception":
      if (!set.exceptions.some((e) => e.id === c.id)) return `there is no exception ${c.id}`;
      return { set: { ...set, exceptions: set.exceptions.filter((e) => e.id !== c.id) }, target: `claim.${c.id.replace(":", ".")}` };
    case "provision": {
      const overall = c.scope === "overall" || (c.scope === undefined && set.overall.some((p) => p.id === c.provision.id));
      const list = overall ? "overall" : "provisions";
      return { set: { ...set, [list]: put(set[list], c.provision, (p) => p.id) }, target: `result.${c.provision.id}` };
    }
    case "remove_provision":
      if (![...set.provisions, ...set.overall].some((p) => p.id === c.id)) return `there is no provision ${c.id}`;
      return { set: { ...set, provisions: set.provisions.filter((p) => p.id !== c.id), overall: set.overall.filter((p) => p.id !== c.id) }, target: `result.${c.id}` };
  }
}

function amend(base: ResolvedProvisionSet, s: AmendedProvisionSet): ProvisionSetResolution {
  let set: ProvisionSet = {
    ...base.set,
    id: s.id,
    label: s.label,
    ...(s.version !== undefined ? { version: s.version } : {}),
    ...(s.instrument !== undefined ? { instrument: s.instrument } : {}),
    ...(s.edition !== undefined ? { edition: s.edition } : {}),
    ...(s.jurisdiction !== undefined ? { jurisdiction: s.jurisdiction } : {}),
    ...(s.source !== undefined ? { source: s.source } : {}),
  };
  const amendments = [...base.amendments];
  for (const [i, c] of s.changes.entries()) {
    const next = apply(set, c);
    if (typeof next === "string") return { ok: false, problem: `${s.id}, change ${i + 1}: ${next}.` };
    set = next.set;
    amendments.push({ target: next.target, text: `${c.reason}${c.section ? ` (${c.section})` : ""}` });
  }
  return { ok: true, resolved: { set, amendments, chain: [s.id, ...base.chain] } };
}

/** A stored set with its base's changes applied. `find` gives a set by id: the trade's own, or one saved in the model. */
export function resolveProvisionSet(stored: StoredProvisionSet, find: (id: string) => StoredProvisionSet | null): ProvisionSetResolution {
  const walk = (s: StoredProvisionSet, path: readonly string[]): ProvisionSetResolution => {
    if (!isAmendedProvisionSet(s)) return { ok: true, resolved: { set: s, amendments: [], chain: [s.id] } };
    if (path.includes(s.id)) return { ok: false, problem: `${[...path, s.id].join(" → ")} are each based on the next, in a circle. Base one of them on a whole set.` };
    if (path.length >= MAX_DEPTH) return { ok: false, problem: `${path[0]} is amended through more than ${MAX_DEPTH} sets.` };
    const base = find(s.base);
    if (!base) return { ok: false, problem: `${s.id} is based on ${s.base}, which isn't here.` };
    const below = walk(base, [...path, s.id]);
    return below.ok ? amend(below.resolved, s) : below;
  };
  return walk(stored, []);
}
