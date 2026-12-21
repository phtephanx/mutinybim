/**
 * @jest-environment node
 *
 * Generated words fit their stored contract by construction. A part across
 * many long level and system names made "Take responsibility for this"
 * words longer than 300 characters, so saving the merge preview failed.
 * Only the words summarize: the structured scope keeps every value.
 */
import {
  asElementId,
  boundedConflict,
  boundedList,
  boundedWords,
  MERGE_CONFLICT_WORDS_MAX,
  modelCoverageContext,
  partitionOf,
  SCOPE_WORDS_MAX,
  scopeSelects,
  scopeWordsFor,
  suggestedScopeFor,
  SUGGESTED_SCOPE_MAX,
  type BimElement,
  type ModelState,
} from "@permitzip/bim-kernel";
import { createDemoModel } from "@permitzip/bim-pack-mechanical/seed";

describe("scopeWordsFor", () => {
  it("keeps short labels exactly as before", () => {
    expect(scopeWordsFor(["Level 2", "Level 3"], ["SA-1"])).toBe("Level 2 and Level 3; system SA-1");
    expect(scopeWordsFor(["Level 1"], [])).toBe("Level 1");
    expect(scopeWordsFor([], ["SA-1", "RA-1"])).toBe("systems SA-1 and RA-1");
    expect(scopeWordsFor([], [])).toBe("all of it");
  });

  it("keeps words of exactly the limit, and summarizes one character past it", () => {
    // "A and B" is the two names plus 5 characters.
    const fits = scopeWordsFor(["L".repeat(150), "M".repeat(145)], []);
    expect(fits).toBe(`${"L".repeat(150)} and ${"M".repeat(145)}`);
    expect(fits).toHaveLength(SCOPE_WORDS_MAX);
    const over = scopeWordsFor(["L".repeat(150), "M".repeat(146)], []);
    expect(over.length).toBeLessThanOrEqual(SCOPE_WORDS_MAX);
    expect(over).toBe(`2 levels (${"L".repeat(150)}, … and 1 more)`);
  });

  it("summarizes long level and system names with exact counts, never splitting a name", () => {
    const levels = Array.from({ length: 11 }, (_, i) => `North wing level ${i + 1}, east facade bay`);
    const systems = ["Supply air system serving the north wing upper floors", "Return air", "Exhaust"];
    const words = scopeWordsFor(levels, systems);
    expect(words.length).toBeLessThanOrEqual(SCOPE_WORDS_MAX);
    expect(words).toMatch(/^11 levels \(North wing level 1, east facade bay, .*… and \d+ more\); 3 systems/);
    const shown = words.match(/^11 levels \((.*), … and (\d+) more\)/)!;
    const named = shown[1]!.split(/, (?=North)/);
    expect(named.length + Number(shown[2])).toBe(11);
    for (const name of named) expect(levels).toContain(name);
  });

  it("falls back to bare counts when no single name fits", () => {
    expect(scopeWordsFor(["L".repeat(400)], ["S".repeat(400)])).toBe("1 level; 1 system");
  });

  it("holds any limit it is given", () => {
    for (const max of [20, 60, 120, SCOPE_WORDS_MAX]) {
      const words = scopeWordsFor(Array.from({ length: 12 }, (_, i) => `Level ${i}`.repeat(4)), ["SA-1", "RA-1"], max);
      expect(words.length).toBeLessThanOrEqual(max);
    }
  });
});

describe("suggestedScopeFor with long names", () => {
  const base = createDemoModel("scope-words-bound");
  const systems = Array.from({ length: 3 }, (_, i) => ({
    id: asElementId(`sys-${i}`), version: 1, authoredRev: {}, kind: "mep_system",
    name: `Supply air system ${i + 1} serving the north wing upper floors and mezzanine`, systemKind: "supply_air",
  }) as unknown as BimElement);
  const model: ModelState = { ...base, elements: { ...base.elements, ...Object.fromEntries(systems.map((s) => [s.id, s])) } };
  const ctx = modelCoverageContext(model);
  const sd = model.elements["sd-1"]!;
  const levels = Array.from({ length: SUGGESTED_SCOPE_MAX }, (_, i) => `North wing level ${String(i + 1).padStart(2, "0")}, east facade bay`);
  const changed = levels.map((level, i) => ({ ...sd, id: asElementId(`sd-long-${i}`), partition: { ...partitionOf(sd), level }, systemId: `sys-${i % 3}` }) as BimElement);

  it("keeps the whole scope and bounds only the words", () => {
    const s = suggestedScopeFor(changed, ctx, model);
    expect(s.scope).toEqual({ levels: [...levels].sort(), systems: ["sys-0", "sys-1", "sys-2"] });
    expect(s.words.length).toBeLessThanOrEqual(SCOPE_WORDS_MAX);
    expect(s.words).toMatch(/^12 levels \(.*\); 3 systems/);
    // Taking it still covers every changed element.
    for (const el of changed) expect(scopeSelects(s.scope, el, ctx)).toBe(true);
  });
});

describe("bounded prose", () => {
  it("leaves text that fits and cuts longer text at a space", () => {
    expect(boundedWords("Keep the view too.", 18)).toBe("Keep the view too.");
    expect(boundedWords("Keep the view too.", 12)).toBe("Keep the…");
    expect(boundedWords("Keep viewport-123 or view-456", 20)).toBe("Keep viewport-123…");
  });

  it("bounds conflict words to the stored limit", () => {
    const words = `Uses ${Array.from({ length: 200 }, (_, i) => `element-${i}`).join(", ")}.`;
    const c = boundedConflict({ elementId: asElementId("w-1"), kind: "both_modified" as const, words });
    expect(c.words.length).toBeLessThanOrEqual(MERGE_CONFLICT_WORDS_MAX);
    expect(c.words.endsWith("…")).toBe(true);
    expect(c.words.slice(0, -1).split(/[ ,]+/).filter(Boolean).every((w) => w === "Uses" || /^element-\d+$/.test(w))).toBe(true);
    const short = { elementId: asElementId("w-2"), kind: "both_modified" as const, words: "Both changed it." };
    expect(boundedConflict(short)).toBe(short);
  });

  it("boundedList leaves out empty lists", () => {
    expect(boundedList([{ names: [], one: "level", many: "levels", full: (n) => n }], "; ", 10)).toBe("");
  });
});
