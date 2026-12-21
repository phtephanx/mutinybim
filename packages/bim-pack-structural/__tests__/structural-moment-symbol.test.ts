/**
 * @jest-environment node
 *
 * The moment symbol: a filled triangle at a beam end the engineer classified as a moment connection.
 */
import type { BimElement, ModelState, PlanGraphic, PlanGraphicsContext } from "@permitzip/bim-kernel";
import { installedFirstPartyPacks, PackSet, withPackSet } from "@permitzip/bim-pack";
import { MOMENT_SYMBOL_PAPER_MM, STEEL_BEAM_PLAN_GRAPHICS } from "../src/graphics";
import { twoBayFrame } from "./two-bay-frame";

const SET = PackSet.create([...installedFirstPartyPacks()]);
const inPack = <R>(fn: () => R): R => withPackSet(SET, fn);

function draw(m: ModelState, id: string, scale = 50): readonly PlanGraphic[] {
  const el = m.elements[id] as BimElement;
  const ctx = { elements: m.elements, scale, detail: "medium", unitSystem: "imperial" } as unknown as PlanGraphicsContext;
  return inPack(() => STEEL_BEAM_PLAN_GRAPHICS.planGraphics(el, ctx) ?? []);
}
const withValues = (m: ModelState, id: string, values: Record<string, unknown>): ModelState => {
  const e = m.elements[id] as BimElement;
  return { ...m, elements: { ...m.elements, [id]: { ...e, values: { ...("values" in e ? e.values : {}), ...values } } as BimElement } };
};
const triangles = (g: readonly PlanGraphic[]) => g.filter((x) => x.form === "polyline" && x.closed === true && x.points.length === 3 && x.fill === "#000000") as Extract<PlanGraphic, { form: "polyline" }>[];

describe("moment symbol", () => {
  const m0 = twoBayFrame() as ModelState;
  const beam = m0.elements["B1"] as unknown as { start: { x: number; y: number }; end: { x: number; y: number } };

  it("draws nothing on a beam nobody classified, a shear end, or a junk value", () => {
    expect(triangles(draw(m0, "B1"))).toHaveLength(0);
    expect(triangles(draw(withValues(m0, "B1", { "struct.connection_start": "shear", "struct.connection_end": "pinned?" }), "B1"))).toHaveLength(0);
  });

  it("draws one triangle at the classified end only, the other end alone, or both ends", () => {
    const start = triangles(draw(withValues(m0, "B1", { "struct.connection_start": "moment" }), "B1"));
    const end = triangles(draw(withValues(m0, "B1", { "struct.connection_end": "moment" }), "B1"));
    const both = triangles(draw(withValues(m0, "B1", { "struct.connection_start": "moment", "struct.connection_end": "moment" }), "B1"));
    expect([start.length, end.length, both.length]).toEqual([1, 1, 2]);
    const near = (p: { x: number; y: number }, q: { x: number; y: number }) => Math.hypot(p.x - q.x, p.y - q.y);
    // The base sits at the beam end (set back from the column centre by the plan's stick setback), so the start triangle is nearer the start.
    const cStart = start[0]!.points[2]!;
    const cEnd = end[0]!.points[2]!;
    expect(near(cStart, beam.start)).toBeLessThan(near(cStart, beam.end));
    expect(near(cEnd, beam.end)).toBeLessThan(near(cEnd, beam.start));
  });

  it("follows the beam when its geometry reverses: the classified end stays with its own end", () => {
    const flipped = { ...m0, elements: { ...m0.elements, B1: { ...(m0.elements["B1"] as object), start: beam.end, end: beam.start, values: { "struct.connection_start": "moment" } } as unknown as BimElement } } as ModelState;
    const t = triangles(draw(flipped, "B1"))[0]!;
    // Start is now the far point of the original beam, so the point of the triangle lies nearer it.
    expect(Math.hypot(t.points[2]!.x - beam.end.x, t.points[2]!.y - beam.end.y)).toBeLessThan(Math.hypot(t.points[2]!.x - beam.start.x, t.points[2]!.y - beam.start.y));
  });

  it("scales with paper space: the symbol is a fixed size on the sheet at any drawing scale", () => {
    const m = withValues(m0, "B1", { "struct.connection_start": "moment" });
    for (const scale of [24, 48, 96]) {
      const t = triangles(draw(m, "B1", scale))[0]!;
      const len = Math.hypot(t.points[2]!.x - (t.points[0]!.x + t.points[1]!.x) / 2, t.points[2]!.y - (t.points[0]!.y + t.points[1]!.y) / 2);
      expect(len / scale).toBeCloseTo(MOMENT_SYMBOL_PAPER_MM, 5);
    }
  });
});
