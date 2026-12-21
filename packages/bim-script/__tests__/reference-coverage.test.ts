import * as sdk from "../src/index";
import {
  COMPACT_NAMESPACE_THRESHOLD,
  KIT_ENTRIES,
  formatKitNamespaceLine,
  kitNamespaceCatalog,
  queryKitNamespace,
} from "../src/index";

/**
 * Zero-gap scripting discoverability contract:
 * Every callable helper exported on every `@permitzip/bim-script` kit namespace MUST have
 * a matching `KIT_ENTRIES` record (which powers incremental `bim_script_reference` topic
 * search, dynamic namespace summaries, AND auto-generated `docs/reference/script-kit/*.md`),
 * and no `KIT_ENTRIES` record may reference a removed/renamed kit function.
 *
 * Namespaces are discovered dynamically from `src/index.ts` exports so adding a brand-new
 * kit namespace cannot silently bypass coverage or reference discovery.
 */
function discoverKitNamespaces(): Readonly<Record<string, Record<string, unknown>>> {
  const found: Record<string, Record<string, unknown>> = {};
  for (const [exportName, value] of Object.entries(sdk)) {
    if (typeof value !== "object" || value === null || Array.isArray(value)) continue;
    // Plain namespace bags hold callable kit functions (skip Zod schemas / class instances).
    if (Object.getPrototypeOf(value) !== Object.prototype) continue;
    const record = value as Record<string, unknown>;
    if (Object.values(record).some((member) => typeof member === "function")) {
      found[exportName] = record;
    }
  }
  return found;
}

const KIT_NAMESPACES = discoverKitNamespaces();

describe("bim-script reference auto-discovery coverage", () => {
  const exportedFunctions = new Set<string>();
  const exportedMembers = new Set<string>();
  for (const [ns, obj] of Object.entries(KIT_NAMESPACES)) {
    for (const [key, value] of Object.entries(obj)) {
      exportedMembers.add(`${ns}.${key}`);
      if (typeof value === "function") exportedFunctions.add(`${ns}.${key}`);
    }
  }

  const entryByName = new Map(KIT_ENTRIES.map((e) => [e.name, e]));

  it("discovers every exported kit namespace dynamically (no hardcoded namespace list to drift)", () => {
    expect(Object.keys(KIT_NAMESPACES)).toEqual(
      expect.arrayContaining([
        "units", "parts", "routes", "building", "equipment", "documents",
        "markups", "drafting", "checks", "cost", "schedule", "electrical",
        "plumbing", "mechanical", "civil", "branches",
      ]),
    );
  });

  it("documents every exported kit function in KIT_ENTRIES (zero drift between code and reference/docs)", () => {
    const missing = [...exportedFunctions].filter((name) => !entryByName.has(name)).sort();
    expect(missing).toEqual([]);
  });

  it("has no stale KIT_ENTRIES pointing to removed or renamed kit members", () => {
    const knownNamespaces = new Set(Object.keys(KIT_NAMESPACES));
    const stale = KIT_ENTRIES.map((e) => e.name)
      .filter((name) => {
        const dot = name.indexOf(".");
        if (dot <= 0) return false;
        const ns = name.slice(0, dot);
        if (!knownNamespaces.has(ns)) return false;
        return !exportedMembers.has(name);
      })
      .sort();
    expect(stale).toEqual([]);
  });

  it("requires every KIT_ENTRIES record to have non-empty summary, signature, and search topics for incremental discovery", () => {
    const incomplete = KIT_ENTRIES.filter(
      (e) => !e.summary.trim() || !e.signature.trim() || e.topics.length === 0,
    ).map((e) => e.name);
    expect(incomplete).toEqual([]);
  });

  it("lists the local trial controls together and keeps builder internals out of the public methods", () => {
    const trial = sdk.referenceTopic("ctx.history");
    expect(trial?.example).toContain("ctx.history.begin()");
    expect(trial?.example).toContain("ctx.history.commit()");
    expect(trial?.example).toContain("ctx.history.undo()");
    const methods = Object.getOwnPropertyNames(sdk.PartBuilder.prototype).filter((key) => key !== "constructor");
    expect(methods.filter((key) => !entryByName.has(`PartBuilder.${key}`))).toEqual([]);
  });

  it.each(["rooftop unit", "how do I make a rooftop unit"])("finds the recipe and both its part and placement helpers for %s", (query) => {
    const hits = sdk.searchReference(query);
    expect(hits[0]).toMatchObject({ kind: "recipe", name: "Rooftop unit" });
    expect(hits.map((hit) => hit.name)).toEqual(expect.arrayContaining(["parts.part", "equipment.place"]));
  });

  it("keeps long descriptions discoverable when a namespace shows a shorter preview", () => {
    const name = "documents.proofSheet";
    const entry = KIT_ENTRIES.find((row) => row.name === name)!;
    const preview = queryKitNamespace("documents")?.functions.find((row) => row.name === name)?.summary;
    expect(preview).toMatch(/[.!?] …$/);
    expect(entry.summary.startsWith(preview!.slice(0, -2))).toBe(true);
    expect(sdk.referenceTopic(name)?.summary).toBe(entry.summary);
    expect(queryKitNamespace("documents", "disagree")?.functions).toContainEqual(
      expect.objectContaining({ name, summary: entry.summary, signature: entry.signature }),
    );
  });

  it("derives compact O(namespaces) catalog lines and progressive namespace queries directly from KIT_ENTRIES", () => {
    const catalog = kitNamespaceCatalog();
    const byNs = new Map(catalog.map((c) => [c.namespace, c]));
    for (const ns of Object.keys(KIT_NAMESPACES)) {
      const item = byNs.get(ns);
      expect(item).toBeDefined();
      expect(item?.count).toBeGreaterThan(0);
      expect(item?.topics.length).toBeGreaterThan(0);
      expect(formatKitNamespaceLine(item!)).toMatch(new RegExp(`^${ns} \\(\\d+\\): `));
    }

    const docs = queryKitNamespace("documents");
    expect(docs).not.toBeNull();
    expect(docs?.compact).toBe(true);
    expect(docs?.total).toBeGreaterThan(COMPACT_NAMESPACE_THRESHOLD);
    expect(docs?.functions.every((fn) => !("example" in fn) && !("signature" in fn))).toBe(true);

    const docsUnderlay = queryKitNamespace("documents", "underlay");
    expect(docsUnderlay).not.toBeNull();
    expect(docsUnderlay?.compact).toBe(false);
    expect(docsUnderlay?.functions.length).toBeGreaterThan(0);
    expect(docsUnderlay?.functions.every((fn) => "example" in fn && "signature" in fn)).toBe(true);

    // A namespace at or under the threshold lists every function in full. (branches grew past it with the
    // branch approval rule, #1402, and now lists compactly like documents.)
    const unitsQuery = queryKitNamespace("units");
    expect(unitsQuery).not.toBeNull();
    expect(unitsQuery?.total).toBeLessThanOrEqual(COMPACT_NAMESPACE_THRESHOLD);
    expect(unitsQuery?.compact).toBe(false);
    expect(unitsQuery?.functions.every((fn) => "example" in fn)).toBe(true);
  });
});
