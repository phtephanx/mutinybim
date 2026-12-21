import { OutlineGrid } from "../src/outline-grid";
import { inkGreyTextOnFills } from "../src/drawing/text-ground";
import type { Primitive } from "../src/drawing/sheet";

const square = (size: number, grey: number, color?: string): Primitive => ({
  kind: "fill", grey, ...(color ? { color } : {}),
  points: [{ x: 0, y: 0 }, { x: size, y: 0 }, { x: size, y: size }, { x: 0, y: size }],
});
const label = (over: Partial<Extract<Primitive, { kind: "text" }>> = {}): Primitive => ({ kind: "text", at: { x: 10, y: 10 }, text: "L-1", size: 2, anchor: "middle", tone: "halftone", ...over });
const toneAfter = (...prims: Primitive[]) => {
  const last = inkGreyTextOnFills(prims).at(-1)!;
  return last.kind === "text" ? (last.tone ?? "ink") : undefined;
};

describe("grey labels on fills", () => {
  it("print in ink where the fill is too dark for grey", () => {
    expect(toneAfter(square(20, 0.8), label())).toBe("ink");
    expect(toneAfter(square(20, 1, "#9caddb"), label())).toBe("ink");
  });

  it("stay grey on paper, on a pale fill, beside a fill and over a masked ground", () => {
    expect(toneAfter(label())).toBe("halftone");
    expect(toneAfter(square(20, 0.95), label())).toBe("halftone");
    expect(toneAfter(square(5, 0.5), label())).toBe("halftone");
    expect(toneAfter(square(20, 0.5), label({ mask: true }))).toBe("halftone");
  });

  it("go by the topmost fill drawn before them", () => {
    expect(toneAfter(square(20, 0.5), square(20, 1), label())).toBe("halftone");
    expect(inkGreyTextOnFills([label(), square(20, 0.5)])[0]).toMatchObject({ tone: "halftone" });
  });

  it("uses a white knockout on grounds that even black cannot contrast with", () => {
    for (const text of [label(), label({ tone: "ink" }), label({ tone: "ink", color: "#000000" })]) {
      const ink = inkGreyTextOnFills([square(20, 0), text])[1]!;
      expect(ink).toMatchObject({ kind: "text", text: "L-1", mask: true });
      expect(ink).not.toHaveProperty("tone");
      expect(ink).not.toHaveProperty("color");
    }
    const note = label({ tone: "ink", color: "#ffffff" });
    expect(inkGreyTextOnFills([square(20, 0), note])[1]).toBe(note);
    expect(inkGreyTextOnFills([square(20, 1, "#0f172a"), label()])[1]).toMatchObject({ mask: true });
    expect(inkGreyTextOnFills([square(20, 0, "#ffffff"), label()])[1]).toMatchObject({ mask: true });
    expect(inkGreyTextOnFills([square(20, 0.5), label()])[1]).not.toHaveProperty("mask");
  });

  it("preserves paint order between sheet-wide and local fills", () => {
    const wide = square(1000, 0.1);
    const local = square(20, 1);
    const text = label({ rotate: 30 });
    expect(inkGreyTextOnFills([wide, local, text])[2]).toBe(text);
    expect(inkGreyTextOnFills([local, wide, text])[2]).toMatchObject({ mask: true });
    const far = label({ at: { x: 991, y: 992 } });
    expect(inkGreyTextOnFills([wide, local, far])[2]).toMatchObject({ mask: true });
  });
});

it("checks only the local bucket when looking up the last printed fill", () => {
  const holds = jest.fn(() => true);
  const grid = new OutlineGrid<{ outline: { x: number; y: number }[]; id: number }>(10, holds);
  for (let id = 0; id < 1000; id++) {
    const x = id * 10;
    grid.add({ id, outline: [{ x, y: 0 }, { x: x + 5, y: 0 }, { x, y: 5 }] });
  }
  expect(grid.lastAt({ x: 1, y: 1 })?.id).toBe(0);
  expect(grid.lastAt({ x: 1, y: 20 })).toBeUndefined();
  expect(holds).toHaveBeenCalledTimes(1);
});
