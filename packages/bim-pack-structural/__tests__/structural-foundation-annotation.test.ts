/**
 * @jest-environment node
 *
 * The compact column and foundation annotation: what it reads, how a column finds its footing, and what it never guesses.
 */
import type { BimElement, ModelState, PlanGraphic, PlanGraphicsContext } from "@permitzip/bim-kernel";
import { installedFirstPartyPacks, PackSet, withPackSet } from "@permitzip/bim-pack";
import { FOOTING_OUTLINE_KEY, FOOTING_STEPS_KEY, outlineText, stepsText } from "../src/footing-outline";
import { footingCandidates, footingFor, foundationCallout } from "../src/foundation-annotation";
import { STEEL_COLUMN_PLAN_GRAPHICS } from "../src/graphics";
import { FT, twoBayFrame } from "./two-bay-frame";

const SET = PackSet.create([...installedFirstPartyPacks()]);
const inPack = <R>(fn: () => R): R => withPackSet(SET, fn);

const patch = (m: ModelState, id: string, change: Record<string, unknown>): ModelState => ({ ...m, elements: { ...m.elements, [id]: { ...(m.elements[id] as object), ...change } as unknown as BimElement } });
const withValues = (m: ModelState, id: string, values: Record<string, unknown>): ModelState => {
  const e = m.elements[id] as BimElement;
  return patch(m, id, { values: { ...("values" in e ? e.values : {}), ...values } });
};
type Tag = Extract<PlanGraphic, { form: "tag_place" }>;
function draw(m: ModelState, id: string, hints?: unknown): Tag[] {
  const el = m.elements[id] as BimElement;
  const ctx = { elements: m.elements, scale: 50, detail: "medium", unitSystem: "imperial", discipline: "structure", ...(hints ? { viewHints: { structuralAnnotation: hints } } : {}) } as unknown as PlanGraphicsContext;
  const g = inPack(() => STEEL_COLUMN_PLAN_GRAPHICS.planGraphics(el, ctx) ?? []);
  return g.filter((x): x is Tag => x.form === "tag_place" && x.text !== undefined);
}
const texts = (g: Tag[]) => g.map((t) => t.text);

describe("column to footing", () => {
  const m0 = twoBayFrame() as ModelState;

  it("finds the one footing under the column by the load path's own test, and says how", () => {
    inPack(() => {
      expect(footingFor(m0, m0.elements["C1A"] as BimElement)).toEqual({ kind: "ok", footingId: "F1A", how: "geometry" });
    });
  });

  it("a column with nothing under it has no footing: none, not a nearby one", () => {
    const m = twoBayFrame({ withoutFooting: "C2B" }) as ModelState;
    inPack(() => expect(footingFor(m, m.elements["C2B"] as BimElement)).toEqual({ kind: "none" }));
  });

  it("checks the actual L footprint and prints its extents and variable thickness", () => {
    const l = [{ x: -FT, y: -FT }, { x: 5 * FT, y: -FT }, { x: 5 * FT, y: FT },
      { x: FT, y: FT }, { x: FT, y: 3 * FT }, { x: -FT, y: 3 * FT }];
    const m = withValues(m0, "F1A", { [FOOTING_OUTLINE_KEY]: outlineText(l), [FOOTING_STEPS_KEY]: stepsText([
      { thicknessMm: FT, outlines: [l] },
      { thicknessMm: 2 * FT, outlines: [[l[0]!, l[1]!, l[2]!, { x: -FT, y: FT }]] },
    ]) });
    inPack(() => {
      const col = m.elements.C1A as BimElement;
      expect(footingFor(m, col)).toMatchObject({ kind: "ok", footingId: "F1A" });
      expect(foundationCallout(m, col, "W8X10", "imperial").footing[0]).toBe(`F1A EXTENTS 6'-0"X4'-0" THK VARIES`);
      const notch = patch(m, "C1A", { position: { x: 2 * FT, y: 2 * FT } });
      expect(footingCandidates(notch, "C1A")).toEqual([]);
    });
  });

  it("flags a named component that is no longer a footing", () => {
    const m = withValues(patch(m0, "F1A", { category: "casework", classId: undefined }), "C1A", { "struct.footing": "F1A" });
    inPack(() => expect(footingFor(m, m.elements.C1A as BimElement)).toEqual({ kind: "named_missing", name: "F1A" }));
  });

  it("two footings under a column is ambiguous until the engineer names one", () => {
    const f = m0.elements["F1A"] as BimElement & { position: { x: number; y: number } };
    const extra = { ...(f as object), id: "F1A-2", values: { mark: "F9" } } as unknown as BimElement;
    const m = { ...m0, elements: { ...m0.elements, "F1A-2": extra } } as ModelState;
    inPack(() => {
      expect(footingCandidates(m, "C1A").map((x) => x.id).sort()).toEqual(["F1A", "F1A-2"]);
      expect(footingFor(m, m.elements["C1A"] as BimElement)).toEqual({ kind: "ambiguous", candidateIds: expect.arrayContaining(["F1A", "F1A-2"]) });
      const named = withValues(m, "C1A", { "struct.footing": "F1A-2" });
      expect(footingFor(named, named.elements["C1A"] as BimElement)).toEqual({ kind: "ok", footingId: "F1A-2", how: "named" });
      const gone = withValues(m, "C1A", { "struct.footing": "F-missing" });
      expect(footingFor(gone, gone.elements["C1A"] as BimElement)).toEqual({ kind: "named_missing", name: "F-missing" });
    });
  });
});

describe("foundation callout", () => {
  const m0 = twoBayFrame() as ModelState;
  const col = (m: ModelState) => m.elements["C1A"] as BimElement;

  it("reads the footing's mark, size and top of footing from the footing itself", () => {
    inPack(() => {
      const c = foundationCallout(m0, col(m0), "W8X31", "imperial");
      expect(c.flagged).toBeNull();
      expect(c.column).toEqual(["W8X31"]);
      expect(c.footing[0]).toBe(`F1A 5'-0"X5'-0"X1'-6"`);
      expect(c.footing[1]).toBe(`0'-0"`);
      // Edit the footing: the annotation follows, nothing was copied.
      const bigger = patch(m0, "F1A", { size: { x: 6 * FT, y: 6 * FT }, values: { mark: "F7" } });
      expect(foundationCallout(bigger, col(bigger), "W8X31", "imperial").footing[0]).toBe(`F7 6'-0"X6'-0"X1'-6"`);
    });
  });

  it("base plate, grade note and foundation note print as typed, and only when typed", () => {
    inPack(() => {
      const m = withValues(m0, "C1A", { "struct.base_plate": "BP1", "struct.base_plate_size": `PL 14"x14"x1"`, "struct.grade_note": "65 KSI", "struct.base_note": "GROUT 2 IN" });
      const c = foundationCallout(m, col(m), "W8X31", "imperial");
      expect(c.column).toEqual(["W8X31 [65 KSI]", `BP1 PL 14"x14"x1"`]);
      expect(c.footing.at(-1)).toBe("[GROUT 2 IN]");
      const blank = withValues(m0, "C1A", { "struct.base_plate": "  ", "struct.grade_note": "" });
      expect(foundationCallout(blank, col(blank), "W8X31", "imperial").column).toEqual(["W8X31"]);
    });
  });

  it("an ambiguous or missing named footing is one flagged ?, a column with no footing prints no footing lines", () => {
    inPack(() => {
      const none = twoBayFrame({ withoutFooting: "C1A" }) as ModelState;
      expect(foundationCallout(none, col(none), "W8X31", "imperial").footing).toEqual([]);
      const named = withValues(m0, "C1A", { "struct.footing": "F-missing" });
      expect(foundationCallout(named, col(named), "W8X31", "imperial")).toMatchObject({ footing: ["?"], flagged: "named_missing" });
    });
  });
});

describe("column plan key", () => {
  const m0 = twoBayFrame() as ModelState;

  it("older columns in older views print their mark as before", () => {
    expect(texts(draw(m0, "C1A"))).toEqual(["C1A"]);
  });

  it("the compact column key replaces the plain mark: mark, section, base plate, footing, elevation", () => {
    const m = withValues(m0, "C1A", { "struct.base_plate": "BP1" });
    expect(texts(draw(m, "C1A"))).toEqual(["C1A", "W8X31", "BP1", `F1A 5'-0"X5'-0"X1'-6"`, `0'-0"`]);
    // A view that asks for it gets it with no values typed at all.
    expect(texts(draw(m0, "C1A", { notation: "compact" }))).toEqual(["C1A", "W8X31", `F1A 5'-0"X5'-0"X1'-6"`, `0'-0"`]);
    expect(texts(draw(m, "C1A", { notation: "legacy" }))).toEqual(["C1A"]);
  });

  it("changing the footing under the column changes its annotation", () => {
    const m = patch(m0, "F1A", { values: { mark: "F2" } });
    expect(texts(draw(m, "C1A", { notation: "compact" }))[2]).toBe(`F2 5'-0"X5'-0"X1'-6"`);
  });
});
