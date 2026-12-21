/**
 * @jest-environment node
 *
 * Hosts draw the Showcase starter card from SHOWCASE_OUTLINE instead of
 * building the whole campus in a request. These rows are only trustworthy
 * while they equal what the real build contains.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import type { ModelState } from "@permitzip/bim-kernel";
import { copyOfShowcase } from "../src/seed/showcase-copy";
import { SHOWCASE_OUTLINE } from "../src/seed/showcase-outline";
import { showcaseOutlineSource, starterOutlineOf } from "../src/seed/starter-outline";

const STALE = "The Showcase starter outline no longer matches createShowcaseDemoModel(). Run `npm run showcase:outline` and commit the result.";

describe("the declared Showcase starter outline", () => {
  let built: ModelState;
  // The one full build in this suite: the thing the declared rows stand in for.
  beforeAll(() => { built = copyOfShowcase("showcase-outline-check"); });

  it("equals the levels, sheets and pins of the real build", () => {
    const actual = starterOutlineOf(built);
    if (JSON.stringify(actual) !== JSON.stringify(SHOWCASE_OUTLINE)) throw new Error(STALE);
    expect(SHOWCASE_OUTLINE).toEqual(actual);
    expect(SHOWCASE_OUTLINE.levels).toContainEqual({ name: "L1 Ceiling", datum: true });
    expect(SHOWCASE_OUTLINE.sheets.length).toBeGreaterThan(100);
  });

  it("is read from a copy that is detached from every other copy", () => {
    const next = copyOfShowcase("showcase-outline-next");
    expect(built.modelId).toBe("showcase-outline-check");
    expect(next.modelId).toBe("showcase-outline-next");
    expect(next.elements).not.toBe(built.elements);
    expect(next.settings).not.toBe(built.settings);
    const [id, element] = Object.entries(next.elements)[0]!;
    expect(element).toEqual(built.elements[id]);
    expect(element).not.toBe(built.elements[id]);
  });

  it("is the committed generated file, byte for byte", () => {
    const file = readFileSync(path.join(__dirname, "../src/seed/showcase-outline.generated.ts"), "utf8").replace(/\r\n/g, "\n");
    if (file !== showcaseOutlineSource(starterOutlineOf(built))) throw new Error(STALE);
  });
});

describe("starterOutlineOf", () => {
  it("orders levels by elevation, keeps sheets in number order and leaves deleted sheets out", () => {
    const sheet = (id: string, number: string, title: string, deleted?: true) => ({ id, kind: "sheet", number, title, ...(deleted ? { deleted } : {}) });
    const model = {
      modelId: "outline-order", revision: 0, connections: [], settings: { packs: [{ id: "acme", version: "1.0.0" }] },
      elements: {
        b: { id: "b", kind: "level", name: "Roof", elevationMm: 9000 },
        a: { id: "a", kind: "level", name: "Level 1", elevationMm: 0 },
        s2: sheet("s2", "A-102", "Second"), s1: sheet("s1", "A-101", "First"), gone: sheet("gone", "A-100", "Removed", true),
      },
    } as unknown as ModelState;
    expect(starterOutlineOf(model)).toEqual({
      levels: [{ name: "Level 1", datum: false }, { name: "Roof", datum: true }],
      sheets: [{ number: "A-101", title: "First" }, { number: "A-102", title: "Second" }],
      pins: [{ id: "acme", version: "1.0.0" }],
    });
  });
});
