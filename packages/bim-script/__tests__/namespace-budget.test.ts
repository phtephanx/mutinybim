/** @jest-environment node */
import { COMPACT_NAMESPACE_THRESHOLD, namespacePage } from "../src/namespace-page";
import { allKitRecipes, KIT_ENTRIES, kitNamespaceCatalog, queryKitNamespace, referenceTopic } from "../src/index";

describe("namespace discovery budget", () => {
  it("keeps all functions and recipes in catalog order within the per-page budget", () => {
    const oversized: string[] = [];
    for (const { namespace } of kitNamespaceCatalog()) {
      if (!namespace) continue;
      const functions: string[] = [];
      const recipes: string[] = [];
      let offset = 0;
      for (;;) {
        const page = queryKitNamespace(namespace, undefined, { offset })!;
        const bytes = Buffer.byteLength(JSON.stringify(page));
        if (bytes >= 45_000) oversized.push(namespace + ": " + bytes);
        functions.push(...page.functions.map(f => f.name));
        recipes.push(...(page.recipes ?? []).map(r => r.name));
        if (page.next_offset === undefined) break;
        expect(page.next_offset).toBeGreaterThan(offset);
        offset = page.next_offset;
      }
      const prefixes = namespace === "parts" ? ["parts.", "PartBuilder."] : [namespace + "."];
      const member = (name: string) => prefixes.some((p) => name.startsWith(p));
      expect(functions).toEqual(KIT_ENTRIES.filter(e => member(e.name)).map(e => e.name));
      expect(recipes).toEqual(allKitRecipes().filter(r => r.uses.some(member)).map(r => r.name));
    }
    expect(oversized).toEqual([]);
  });

  it("bounds long first sentences without losing exact topics or examples", () => {
    for (const ns of ["documents", "equipment", "checks"]) {
      const response = queryKitNamespace(ns)!;
      expect(response.compact).toBe(true);
      for (const row of [...response.functions, ...response.recipes ?? []]) {
        expect(row.summary.length).toBeLessThanOrEqual(240);
        const full = referenceTopic(row.name)!;
        expect(full.name).toBe(row.name);
        expect(full.summary.startsWith(row.summary.replace(/ …$/, ""))).toBe(true);
        expect(full.example).toBeTruthy();
      }
    }
  });
});

describe("catalog growth", () => {
  it("keeps examples and rank order when a search grows past one detailed page", () => {
    const functions = Array.from({ length: COMPACT_NAMESPACE_THRESHOLD + 1 }, (_, i) => ({
      name: "trade." + i, summary: "Plan", signature: "plan()", example: "plan()",
    }));
    const recipe = { name: "task", task: "plan", summary: "Plan", steps: [], example: "plan()" };
    const header = { namespace: "trade", total: 100, matched: functions.length, search: "plan" };
    const first = namespacePage(header, functions, [recipe]);
    expect(first).toMatchObject({ compact: false, next_offset: COMPACT_NAMESPACE_THRESHOLD });
    expect(first.functions).toEqual(functions.slice(0, COMPACT_NAMESPACE_THRESHOLD));
    expect(first.recipes).toEqual([]);
    expect(first.remaining_topics).toEqual([functions[COMPACT_NAMESPACE_THRESHOLD]!.name, recipe.name]);
    const last = namespacePage(header, functions, [recipe], { offset: first.next_offset! });
    expect(last).toEqual({ ...header, compact: false, functions: functions.slice(COMPACT_NAMESPACE_THRESHOLD), recipes: [recipe] });
    expect(namespacePage({ namespace: "trade", total: functions.length }, functions, [recipe]).compact).toBe(true);
  });

  it("preserves every ranked key once across functions and recipes, charging escaped UTF-8 bytes", () => {
    const summary = "A" + "🧰".repeat(130);
    const functions = Array.from({ length: 360 }, (_, i) => ({
      name: 'trade.' + i + '"\\', summary, signature: "run()", example: "run()",
    }));
    const recipes = Array.from({ length: 250 }, (_, i) => ({
      name: "task " + i, summary: '"\\\n'.repeat(150), task: "work", steps: [], example: "run()",
    }));
    const header = { namespace: "trade", total: 700, matched: functions.length, search: '"schedule"' };
    const names: string[] = [];
    let offset = 0;
    do {
      const note = "additional info".repeat(100);
      const page = namespacePage(header, functions, recipes, { offset, reservedBytes: Buffer.byteLength(JSON.stringify({ note })) });
      expect(Buffer.byteLength(JSON.stringify({ ...page, note }))).toBeLessThan(45_000);
      expect(page).toMatchObject({ ...header, compact: true });
      const rows = [...page.functions, ...page.recipes ?? []];
      for (const row of rows) {
        expect(row.summary).not.toMatch(/[\uD800-\uDBFF] …$/);
        names.push(row.name);
      }
      if (!page.next_offset) break;
      expect(page.next_offset).toBeGreaterThan(offset);
      expect(page.next_offset).toBe(names.length);
      offset = page.next_offset;
    } while (offset <= functions.length + recipes.length);
    expect(names).toEqual([...functions, ...recipes].map(e => e.name));
  });

  it("offers only a complete, byte-bounded list of remaining topics for older clients", () => {
    const header = { namespace: "test", total: 2, matched: 2 };
    const fn = { name: "test.a", signature: "a()", summary: "", example: "x".repeat(26_000) };
    const other = { ...fn, name: "test.b" };
    const recipe = { name: 'Task "β"', task: "work", summary: "", steps: [], example: "run()" };
    const first = namespacePage(header, [fn, other], [recipe]);
    expect(first.remaining_topics).toEqual([other.name, recipe.name]);
    const long = { ...recipe, name: "x".repeat(121) };
    expect(namespacePage(header, [fn, other], [long]).remaining_topics).toBeUndefined();
    const bytes = Buffer.byteLength(JSON.stringify(first));
    const tight = namespacePage(header, [fn, other], [recipe], { reservedBytes: 45_000 - bytes });
    expect(tight.next_offset).toBe(1);
    expect(tight.remaining_topics).toBeUndefined();
    expect(Buffer.byteLength(JSON.stringify(tight))).toBeLessThan(bytes);
    expect(namespacePage(header, [fn, other], [recipe], { offset: 1 }).remaining_topics).toBeUndefined();
  });

  it("counts the envelope even when no rows match", () => {
    const header = { namespace: "trade", total: 1, matched: 0, search: "none" };
    expect(namespacePage(header, [], []).functions).toEqual([]);
    expect(() => namespacePage(header, [], [], { reservedBytes: 45_000 })).toThrow("budget");
    expect(() => queryKitNamespace("routes", "z".repeat(49_000))).toThrow("budget");
  });

  it("keeps complete worked examples on narrow pages and handles a single oversized recipe", () => {
    const header = { namespace: "trade", total: 2, matched: 2, search: "layout" };
    const fn = { name: "trade.a", signature: "a()", summary: "Layout", example: "x".repeat(25000) };
    const second = { ...fn, name: "trade.b" };
    const page = namespacePage(header, [fn, second], []);
    expect(page).toMatchObject({ functions: [fn], compact: false, next_offset: 1, remaining_topics: [second.name] });
    expect(namespacePage(header, [fn, second], [], { offset: 1 })).toEqual({ ...header, functions: [second], compact: false });
    const recipe = { name: "Task", task: "task", summary: "Description", steps: [], example: "é".repeat(23000) };
    const compact = namespacePage({ namespace: "kit", total: 0 }, [], [recipe]);
    expect(compact).toMatchObject({ compact: true, recipes: [{ name: "Task" }] });
    expect(compact.recipes![0]).not.toHaveProperty("example");
    expect(recipe.example.length).toBe(23000);
    expect(() => namespacePage(header, [fn], [], { offset: 1 })).toThrow("offset");
  });
});
