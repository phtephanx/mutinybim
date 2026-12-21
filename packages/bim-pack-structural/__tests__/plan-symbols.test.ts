/**
 * @jest-environment node
 *
 * Structural plan symbols: the bare deck, composite deck and negative-moment
 * notes. They register as drafting components, draw a circle with hatch lines,
 * a solid tapered leader and a boxed note, take only what the engineer typed,
 * wrap long notes, keep a slab-linked elevation line apart from the engineer's
 * words, and say nothing for a figure that is missing.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { componentFormOf, componentOptionProblems, detailComponent, detailComponents, paperTextWidth, shapedComponent, type BimElement, type ComponentOptions } from "@permitzip/bim-kernel";
import {
  DECK_BARE_SYMBOL,
  DECK_COMPOSITE_SYMBOL,
  NEGATIVE_MOMENT_SYMBOL,
  STRUCTURAL_PLAN_SYMBOL_FAMILIES,
  bareDeckNote,
  compositeDeckNote,
  formatPlanLength,
  negativeMomentNote,
  planLengthToken,
  planNoteOf,
  rawPlanNoteOf,
  slabToscToken,
  planNoteOptions,
  PLAN_NOTE_MAX,
  REBAR_MARK_COUNT,
  REBAR_MARK_LENGTH,
  REBAR_MARK_PITCH,
  planSymbolLinkState,
  slabToscFigure,
  withToscFigure,
  wrapPlanNote,
} from "../src/plan-symbols";

installFirstPartyAddOns();

const FT = 304.8;
const IDS = [DECK_BARE_SYMBOL, DECK_COMPOSITE_SYMBOL, NEGATIVE_MOMENT_SYMBOL];
const shaped = (id: string, options: ComponentOptions = {}) => {
  const s = detailComponent(id);
  if (!s) throw new Error(`${id} is not registered`);
  return shapedComponent(s, { options });
};
const areaOf = (pts: readonly (readonly [number, number])[]) => Math.abs(pts.reduce((a, p, i) => { const q = pts[(i + 1) % pts.length]!; return a + (p[0] * q[1] - q[0] * p[1]); }, 0) / 2);

describe("registration", () => {
  it("lists the three symbols as drafting components with a form, under two families", () => {
    for (const id of IDS) {
      expect(detailComponent(id)?.id).toBe(id);
      expect(detailComponents().some((c) => c.id === id)).toBe(true);
      expect(componentFormOf(id)?.options.length).toBeGreaterThan(5);
    }
    expect(STRUCTURAL_PLAN_SYMBOL_FAMILIES["Deck Symbols"]).toEqual([DECK_BARE_SYMBOL, DECK_COMPOSITE_SYMBOL]);
    expect(STRUCTURAL_PLAN_SYMBOL_FAMILIES["Reinforcement Symbols"]).toEqual([NEGATIVE_MOMENT_SYMBOL]);
  });
});

describe("drawing", () => {
  it("draws the marker as a hatched circle, one solid tapered leader and a boxed note, with the note's words as labels", () => {
    const { sym, labels } = shaped(DECK_BARE_SYMBOL, { note: '1.5WR 22 GA TYPE "B"\nMTL DECK REF GENERAL NOTES ON SHT S0.02', noteWidth: 120 });
    const lines = sym.prims.filter((p) => p.k === "line");
    const fills = sym.prims.filter((p) => p.k === "fill");
    expect(fills).toHaveLength(1);
    expect(fills[0]!.k === "fill" && fills[0]!.pts).toHaveLength(3);
    // circle, five hatch lines, the box
    expect(lines).toHaveLength(7);
    expect(lines.filter((p) => p.k === "line" && p.pen === "thin")).toHaveLength(5);
    expect(labels.map((l) => l.text)).toEqual(['1.5WR 22 GA TYPE "B"', "MTL DECK REF GENERAL NOTES ON SHT S0.02"]);
  });

  it("turns the hatch vertical on request, and puts the box on the chosen side", () => {
    const horiz = shaped(DECK_COMPOSITE_SYMBOL, { note: "X", hatch: "horizontal", notePos: "right" });
    const vert = shaped(DECK_COMPOSITE_SYMBOL, { note: "X", hatch: "vertical", notePos: "right" });
    const hatchOf = (s: typeof horiz) => s.sym.prims.filter((p) => p.k === "line" && p.pen === "thin").map((p) => (p.k === "line" ? p.pts : []));
    expect(hatchOf(horiz).every(([a, b]) => a![1] === b![1])).toBe(true);
    expect(hatchOf(vert).every(([a, b]) => a![0] === b![0])).toBe(true);
    const side = shaped(DECK_COMPOSITE_SYMBOL, { note: "X", notePos: "right", leaderGap: 40 });
    const top = shaped(DECK_COMPOSITE_SYMBOL, { note: "X", notePos: "above", leaderGap: 6 });
    expect(side.sym.widthMm).toBeGreaterThan(side.sym.heightMm);
    expect(top.sym.heightMm).toBeGreaterThan(top.sym.widthMm / 4);
    // the long side leader is a longer wedge than the short top one
    const wedgeLen = (s: typeof side) => { const f = s.sym.prims.find((p) => p.k === "fill"); if (f?.k !== "fill") throw new Error("no leader"); return Math.hypot((f.pts[0]![0] - f.pts[2]![0]) * s.sym.widthMm, (f.pts[0]![1] - f.pts[2]![1]) * s.sym.heightMm); };
    expect(wedgeLen(side)).toBeGreaterThan(wedgeLen(top) * 2);
  });

  it("keeps the leader apex on the circle edge and its base on the box edge", () => {
    const { sym } = shaped(DECK_BARE_SYMBOL, { note: "X", viewScale: 1, circleDia: 10, leaderGap: 8, notePos: "above" });
    const f = sym.prims.find((p) => p.k === "fill");
    if (f?.k !== "fill") throw new Error("no leader");
    const w = sym.widthMm;
    const h = sym.heightMm;
    const apex = [f.pts[2]![0] * w, f.pts[2]![1] * h];
    const base = [f.pts[0]![0] * w, f.pts[0]![1] * h];
    // The circle's centre is half the diameter above the symbol's bottom: the apex is 5 mm from it.
    const centre = [w / 2, 5];
    expect(Math.hypot(apex[0]! - centre[0]!, apex[1]! - centre[1]!)).toBeCloseTo(5, 1);
    expect(base[1]).toBeGreaterThan(apex[1]! + 7);
  });

  it("draws a negative-moment note with two independent leaders, or one", () => {
    const two = shaped(NEGATIVE_MOMENT_SYMBOL, { note: "#3 x 8'-0\" AT 12\" OC", leader1X: -40, leader1Y: -20, leader2X: 25, leader2Y: -30 });
    expect(two.sym.prims.filter((p) => p.k === "fill")).toHaveLength(2);
    const one = shaped(NEGATIVE_MOMENT_SYMBOL, { note: "X", twoLeaders: false });
    expect(one.sym.prims.filter((p) => p.k === "fill")).toHaveLength(1);
    // moving a leader point changes only that leader's tip
    const moved = shaped(NEGATIVE_MOMENT_SYMBOL, { note: "#3 x 8'-0\" AT 12\" OC", leader1X: -40, leader1Y: -20, leader2X: 25, leader2Y: -50 });
    const tips = (s: typeof two) => s.sym.prims.filter((p) => p.k === "fill").map((p) => (p.k === "fill" ? [p.pts[2]![0] * s.sym.widthMm, p.pts[2]![1] * s.sym.heightMm] : []));
    expect(Math.abs(tips(moved)[0]![0]! - tips(two)[0]![0]!)).toBeLessThan(1e-6);
  });

  describe("top-bar marks over the girders", () => {
    // Printed mm from the symbol's lower-left; the marks are the two-point horizontal lines of the medium pen outside the box.
    type Shaped = ReturnType<typeof shaped>;
    const marks = (s: Shaped) => {
      const w = s.sym.widthMm;
      const h = s.sym.heightMm;
      const out: { x0: number; x1: number; y: number; pen: string }[] = [];
      for (const p of s.sym.prims) {
        if (p.k !== "line" || p.pts.length !== 2 || p.pts[0]![1] !== p.pts[1]![1]) continue;
        const x0 = Math.min(p.pts[0]![0], p.pts[1]![0]) * w;
        const x1 = Math.max(p.pts[0]![0], p.pts[1]![0]) * w;
        if (Math.abs(x1 - x0 - REBAR_MARK_LENGTH * 48) < 1) out.push({ x0, x1, y: p.pts[0]![1] * h, pen: String(p.pen) });
      }
      return out;
    };
    const opts = { note: "#3 x 8'-0\" AT 12\" OC", leader1X: -40, leader1Y: -20, leader2X: 25, leader2Y: -30 };

    it("draws four equally spaced marks per girder: eight for two, four for one", () => {
      expect(REBAR_MARK_COUNT).toBe(4);
      expect(marks(shaped(NEGATIVE_MOMENT_SYMBOL, opts))).toHaveLength(8);
      expect(marks(shaped(NEGATIVE_MOMENT_SYMBOL, { ...opts, twoLeaders: false }))).toHaveLength(4);
    });

    it.each([0, 29, -29])("keeps suppressed leaders and their marks out of the note at x=%s", (x) => {
      const symbol = shaped(NEGATIVE_MOMENT_SYMBOL, { ...opts, noteWidth: 55, twoLeaders: false, leader1X: x, leader1Y: 0 });
      expect(marks(symbol)).toHaveLength(0);
      expect(symbol.sym.prims.filter((p) => p.k === "fill")).toHaveLength(0);
    });

    it("centres each group on its own leader target, parallel, solid and equally spaced", () => {
      const m = marks(shaped(NEGATIVE_MOMENT_SYMBOL, opts)).sort((p, q) => p.x0 - q.x0 || p.y - q.y);
      const groups = [m.slice(0, 4), m.slice(4)];
      for (const g of groups) {
        const gaps = g.slice(1).map((x, i) => x.y - g[i]!.y);
        gaps.forEach((d) => expect(Math.abs(d - REBAR_MARK_PITCH * 48)).toBeLessThan(1));
        expect(g.every((x) => Math.abs(x.x0 - g[0]!.x0) < 1 && x.pen === "medium")).toBe(true);
      }
      // the groups sit where the targets do: 65 printed mm across and 10 vertically, the first line of each at its leader tip
      const c = groups.map((g) => ({ x: (g[0]!.x0 + g[0]!.x1) / 2, y: g[3]!.y }));
      expect(Math.abs((c[1]!.x - c[0]!.x) / 48 - 65)).toBeLessThan(0.05);
      expect(Math.abs((c[0]!.y - c[1]!.y) / 48 - 10)).toBeLessThan(0.05);
    });

    it("moves one group with its own target and leaves the other where it was", () => {
      const a = marks(shaped(NEGATIVE_MOMENT_SYMBOL, opts)).sort((p, q) => p.x0 - q.x0 || p.y - q.y);
      const b = marks(shaped(NEGATIVE_MOMENT_SYMBOL, { ...opts, leader2X: 35 })).sort((p, q) => p.x0 - q.x0 || p.y - q.y);
      // the first group is the same set of marks; the second moved 10 printed mm to the right
      expect(Math.abs((b[4]!.x0 - a[4]!.x0) / 48 - 10)).toBeLessThan(0.05);
      expect(Math.abs(b[0]!.x0 - a[0]!.x0)).toBeLessThan(1);
    });

    it("keeps the marks symbolic: they do not change with the note's bar size, length or spacing", () => {
      const a = marks(shaped(NEGATIVE_MOMENT_SYMBOL, { ...opts, note: "#3 x 8'-0\" AT 12\" OC" }));
      const b = marks(shaped(NEGATIVE_MOMENT_SYMBOL, { ...opts, note: "#5 x 12'-0\" AT 6\" OC" }));
      expect(b.map((m) => m.y)).toEqual(a.map((m) => m.y));
    });
  });

  it("draws no leader for a point inside the box, and no box or leader for an empty marker note", () => {
    const inside = shaped(NEGATIVE_MOMENT_SYMBOL, { note: "X", twoLeaders: false, leader1X: 1, leader1Y: 0 });
    expect(inside.sym.prims.filter((p) => p.k === "fill")).toHaveLength(0);
    const bare = shaped(DECK_BARE_SYMBOL, { note: "" });
    expect(bare.sym.prims.filter((p) => p.k === "fill")).toHaveLength(0);
    expect(bare.labels).toEqual([]);
  });

  it("scales with the view so the printed size stays the same", () => {
    const a = shaped(DECK_BARE_SYMBOL, { note: "X", viewScale: 48 });
    const b = shaped(DECK_BARE_SYMBOL, { note: "X", viewScale: 96 });
    expect(b.sym.widthMm / a.sym.widthMm).toBeCloseTo(2, 3);
    expect(a.labels[0]!.sizeMm).toBe(b.labels[0]!.sizeMm);
  });

  it("wraps a long note inside the box and grows the box with it", () => {
    const long = "3\" CONC SLAB REINF WITH 6x6 W2.9xW2.9 WWF ON 3VL 20 GA MTL DECK REF GENERAL NOTES ON SHT S0.01 (TYP, UNO) (TOTAL SLAB THICKNESS = 6\")";
    const lines = wrapPlanNote(long, 28);
    expect(lines.length).toBeGreaterThan(3);
    expect(lines.every((l) => l.length <= 28)).toBe(true);
    expect(lines.join(" ")).toBe(long);
    const one = shaped(DECK_COMPOSITE_SYMBOL, { note: "SHORT", notePos: "above" });
    const many = shaped(DECK_COMPOSITE_SYMBOL, { ...planNoteOptions(long), notePos: "above" });
    expect(many.sym.heightMm).toBeGreaterThan(one.sym.heightMm);
    expect(many.labels.length).toBeGreaterThan(3);
    expect(wrapPlanNote("A\n\nB", 10)).toEqual(["A", "B"]);
  });

  it("splits a long note across the note options and joins it back unchanged", () => {
    const long = `TOSC EL = 114'-0"\n3" CONC SLAB REINF WITH 6x6 W2.9xW2.9 WWF ON 3VL 20 GA MTL DECK REF GENERAL NOTES ON SHT S0.01 (TYP, UNO) (TOTAL SLAB THICKNESS = 6")\nPROVIDE ADDITIONAL 6 1/2" PROTECTION SLAB ABOVE ROOFING MATERIALS, REF 7/S5.02`;
    const parts = planNoteOptions(long);
    expect(Object.keys(parts).length).toBeGreaterThan(1);
    expect(Object.values(parts).every((p) => p.length <= 120)).toBe(true);
    expect(planNoteOf(parts)).toBe(long);
    expect(planNoteOptions("")).toEqual({ note: "" });
    expect(() => planNoteOptions("WORD ".repeat(200))).toThrow(new RegExp(`at most ${PLAN_NOTE_MAX}`));
    expect(() => planNoteOptions("X".repeat(130))).toThrow(/longer than 120/);
    const form = componentFormOf(DECK_COMPOSITE_SYMBOL);
    expect(componentOptionProblems(DECK_COMPOSITE_SYMBOL, form ?? null, parts)).toEqual([]);
  });

  it("preserves every separator at field boundaries and wraps wide identifiers within the print width", () => {
    for (const note of ["X".repeat(120), "X".repeat(120) + " Y", "A  B\n\nC", "A B ".repeat(120)]) {
      const options = planNoteOptions(note);
      expect(rawPlanNoteOf(options)).toBe(note);
      expect(Object.values(options).every(part => part.length <= 120)).toBe(true);
    }
    const note = "W".repeat(36);
    const { labels } = shaped(DECK_BARE_SYMBOL, { note, noteWidth: 20, textSize: 6 });
    expect(labels.map(l => l.text).join("")).toBe(note);
    for (const label of labels) {
      expect(paperTextWidth(label.text, label.sizeMm)).toBeLessThanOrEqual(20 - 2 * 1.4);
      expect(label).toMatchObject({ orientation: "along", lineOffsetMm: expect.any(Number) });
    }
  });

  it("refuses an option the symbol does not take, or a value out of range, in words", () => {
    const form = componentFormOf(DECK_BARE_SYMBOL);
    expect(componentOptionProblems(DECK_BARE_SYMBOL, form ?? null, { notePos: "diagonal" }).join(" ")).toMatch(/notePos/);
    expect(componentOptionProblems(DECK_BARE_SYMBOL, form ?? null, { circleDia: 500 }).join(" ")).toMatch(/circleDia/);
    expect(componentOptionProblems(DECK_BARE_SYMBOL, form ?? null, { note: "x".repeat(121) }).join(" ")).toMatch(/note/);
    expect(componentOptionProblems(DECK_BARE_SYMBOL, form ?? null, { note: "ok", viewScale: 48 })).toEqual([]);
  });

  it("uses a visible solid fill for the leader, not a stroke", () => {
    const { sym } = shaped(DECK_BARE_SYMBOL, { note: "X" });
    const f = sym.prims.find((p) => p.k === "fill");
    expect(f?.k === "fill" && f.grey).toBe(0);
    expect(f?.k === "fill" && areaOf(f.pts.map((p) => [p[0] * sym.widthMm, p[1] * sym.heightMm] as const))).toBeGreaterThan(1);
  });
});

describe("note text: only what was entered", () => {
  it("writes the bare deck example from its parts", () => {
    expect(bareDeckNote({ profile: "1.5WR", gauge: "22", deckType: 'TYPE "B"', reference: "S0.02" })).toBe('1.5WR 22 GA TYPE "B" MTL DECK REF GENERAL NOTES ON SHT S0.02');
    expect(bareDeckNote({ profile: "1.5WR", instructions: "FIELD VERIFY" })).toBe("1.5WR MTL DECK\nFIELD VERIFY");
  });

  it("says nothing for a missing figure and invents no gauge or reference", () => {
    expect(bareDeckNote({})).toBe("");
    expect(bareDeckNote({ profile: "3VL" })).toBe("3VL MTL DECK");
    expect(bareDeckNote({ profile: "3VL" })).not.toMatch(/GA|REF/);
    expect(compositeDeckNote({})).toBe("");
    expect(compositeDeckNote({ topping: '3"' })).toBe('3" CONC SLAB');
  });

  it("writes the composite note with the TOSC line first and the total last", () => {
    const text = compositeDeckNote({ tosc: `114'-0"`, topping: '3"', wwr: "6x6 W2.9xW2.9 WWF", profile: "3VL", gauge: "20", reference: "S0.01", instructions: "(TYP, UNO)", total: '6"' });
    expect(text).toBe(`TOSC EL = 114'-0"\n3" CONC SLAB REINF WITH 6x6 W2.9xW2.9 WWF ON 3VL 20 GA MTL DECK REF GENERAL NOTES ON SHT S0.01 (TYP, UNO) (TOTAL SLAB THICKNESS = 6")`);
  });

  it("writes the negative-moment example", () => {
    expect(negativeMomentNote({ barSize: "#3", barLength: `8'-0"`, spacing: '12"', cover: '1"', location: "OVER EVERY GIRDER EXCEPT WHERE LONGER BARS ARE INDICATED" })).toBe(`#3 x 8'-0" AT 12" OC 1" CLR FROM TOSC OVER EVERY GIRDER EXCEPT WHERE LONGER BARS ARE INDICATED`);
    expect(negativeMomentNote({ barSize: "#4" })).toBe("#4");
    expect(negativeMomentNote({})).toBe("");
  });

  it("formats lengths in the project's units", () => {
    expect(formatPlanLength(8 * FT, "imperial")).toBe(`8'-0"`);
    expect(formatPlanLength(2438.4, "metric")).toBe("2 438 mm");
  });
});

describe("model link", () => {
  const level: BimElement = { id: "L1", kind: "level", name: "L1", elevationMm: 114 * FT } as unknown as BimElement;
  const slab = (extra: object = {}): BimElement => ({ id: "s1", kind: "slab", thickness: 150, outline: [], placement: { kind: "area", levelId: "L1", outline: [], offsetMm: 0, vertical: "top" }, ...extra }) as unknown as BimElement;
  const els = (s: BimElement = slab()) => ({ L1: level, s1: s }) as Readonly<Record<string, BimElement>>;

  it("reads a slab's elevation from its level and top face", () => {
    expect(slabToscFigure(els(), "s1", "imperial")).toBe(`114'-0"`);
    expect(slabToscFigure(els(slab({ placement: { kind: "area", levelId: "L1", outline: [], offsetMm: -6 * 25.4, vertical: "top" } })), "s1", "imperial")).toBe(`113'-6"`);
  });

  it("gives no elevation for a missing, sloped or level-less slab", () => {
    expect(slabToscFigure(els(), "nope", "imperial")).toBeNull();
    expect(slabToscFigure(els(slab({ placement: { kind: "area", levelId: "L1", outline: [], offsetMm: 0, vertical: "top", slope: { directionDeg: 0, rise: 0.02 } } })), "s1", "imperial")).toBeNull();
    expect(slabToscFigure({ s1: slab() }, "s1", "imperial")).toBeNull();
  });

  it("reformats the snapshot in a new unit system without interpreting a written designation", () => {
    const text = compositeDeckNote({ tosc: slabToscToken(els(), "s1")!, topping: planLengthToken(76.2), instructions: 'TYPE 4" @ GRID 6' });
    const options = { ...planNoteOptions(text), noteUnits: "imperial" };
    expect(planNoteOf(options)).toContain('3" CONC SLAB');
    const metric = planNoteOf(options, "metric");
    expect(metric).toContain('76 mm CONC SLAB TYPE 4" @ GRID 6');
    expect(planSymbolLinkState(els(), metric, "s1", "metric").state).toBe("current");
    expect(planNoteOf({ note: "{mm:76.2}" }, "metric")).toBe("{mm:76.2}");
    expect(slabToscToken({ ...els(), L1: { ...level, deleted: true } } as unknown as Record<string, BimElement>, "s1")).toBeNull();
    expect(withToscFigure("TOSC EL = A\nTOSC EL = B", "NEW")).toBeNull();
  });

  it("flags a stale elevation line, never touching the engineer's words", () => {
    const note = compositeDeckNote({ tosc: `113'-0"`, topping: '3"', instructions: "MY OWN WORDS" });
    const st = planSymbolLinkState(els(), note, "s1", "imperial");
    expect(st).toEqual({ state: "stale", current: `114'-0"`, stated: `113'-0"` });
    const fixed = withToscFigure(note, st.current!);
    expect(fixed).toBe(`TOSC EL = 114'-0"\n3" CONC SLAB MY OWN WORDS`);
    expect(planSymbolLinkState(els(), fixed!, "s1", "imperial").state).toBe("current");
  });

  it("reports a missing slab, no elevation and a note with no TOSC line", () => {
    expect(planSymbolLinkState(els(), "X", "gone", "imperial").state).toBe("slab_missing");
    expect(planSymbolLinkState(els(), "X", "s1", "imperial").state).toBe("no_tosc_line");
    expect(withToscFigure("X", `1'-0"`)).toBeNull();
    expect(planSymbolLinkState({ s1: slab() }, "TOSC EL = 1", "s1", "imperial").state).toBe("no_elevation");
  });
});
