/**
 * @jest-environment node
 *
 * Showcase sheet M-220: three stepped supply trunks. A keeps the system's
 * concentric reducers, B's were swapped to flat on top (`swap_fitting`), and
 * C was drawn with reducers flat on the left, its tap side
 * (`fittings.transition`). On B the top of duct is level, on C the tapped
 * face is one line, every reducer's far duct is on its small end, the taps
 * went with their ducts, and the model holds all of it.
 */
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { transitionSeat, validateModel, type RunFitting, type RunSegment } from "@permitzip/bim-kernel";
import {
  FLAT_REDUCER_ELEVATION,
  FLAT_REDUCER_PLAN,
  FLAT_REDUCER_SHEET,
  FLAT_REDUCER_SIZES,
  FLAT_REDUCER_TRUNKS,
  FLAT_REDUCER_TRUNK_MM,
  flatReducersOf,
} from "../src/seed/showcase-flat-reducers";

const IN = 25.4;

describe("Showcase M-220: reducers flat on one side carry the run", () => {
  const m = createShowcaseDemoModel();
  const l1 = (m.elements["L1"] as unknown as { elevationMm: number }).elevationMm;
  const pieces = (trunk: string) => FLAT_REDUCER_SIZES.map((_, i) => m.elements[`m220-${trunk}-${i + 1}-s1`] as RunSegment);
  const depth = (s: RunSegment) => (s.size.shape === "rect" ? s.size.height : 0);
  const width = (s: RunSegment) => (s.size.shape === "rect" ? s.size.width : 0);

  it("A: concentric reducers keep every size on one centreline", () => {
    const a = pieces(FLAT_REDUCER_TRUNKS.concentric);
    expect(a.map((s) => s.size)).toEqual(FLAT_REDUCER_SIZES.map(([w, h]) => ({ shape: "rect", width: w * IN, height: h * IN })));
    for (const s of a) {
      expect(s.start.z - l1).toBeCloseTo(FLAT_REDUCER_TRUNK_MM, 1);
      expect(s.start.y).toBeCloseTo(a[0]!.start.y, 1);
    }
    expect(flatReducersOf(m, FLAT_REDUCER_TRUNKS.concentric).map((f) => f.family)).toEqual(["duct.transition.concentric", "duct.transition.concentric"]);
  });

  it("B: swapped to flat on top, the top of duct is level and each smaller duct rose by half the change in depth", () => {
    const b = pieces(FLAT_REDUCER_TRUNKS.flatTop);
    const top = (s: RunSegment) => s.start.z + depth(s) / 2;
    for (const s of b) {
      expect(top(s)).toBeCloseTo(top(b[0]!), 1);
      expect(s.end.z).toBeCloseTo(s.start.z, 3);
      expect(s.start.y).toBeCloseTo(b[0]!.start.y, 1);
    }
    expect(b.map((s) => Math.round((s.start.z - l1 - FLAT_REDUCER_TRUNK_MM) / IN))).toEqual([0, 3, 6]);
    expect(flatReducersOf(m, FLAT_REDUCER_TRUNKS.flatTop).map((f) => [f.family, f.params?.flat])).toEqual([["duct.transition.eccentric", "top"], ["duct.transition.eccentric", "top"]]);
  });

  it("C: drawn flat on the left, the tapped north face is one line and the centreline height never changes", () => {
    const c = pieces(FLAT_REDUCER_TRUNKS.flatLeft);
    const north = (s: RunSegment) => s.start.y + width(s) / 2;
    for (const s of c) {
      expect(north(s)).toBeCloseTo(north(c[0]!), 1);
      expect(s.end.y).toBeCloseTo(s.start.y, 3);
      expect(s.start.z - l1).toBeCloseTo(FLAT_REDUCER_TRUNK_MM, 1);
    }
    expect(c.map((s) => Math.round((s.start.y - c[0]!.start.y) / IN))).toEqual([0, 3, 7]);
    expect(flatReducersOf(m, FLAT_REDUCER_TRUNKS.flatLeft).map((f) => f.params?.flat)).toEqual(["left", "left"]);
  });

  it.each(Object.values(FLAT_REDUCER_TRUNKS))("trunk %s: each reducer joins both ducts, and its far duct is on its small end", (trunk) => {
    const reducers = flatReducersOf(m, trunk);
    expect(reducers).toHaveLength(2);
    for (const f of reducers) {
      const seat = transitionSeat(m.elements, f);
      expect(seat).not.toBeNull();
      expect(Math.hypot(seat!.offBy.x, seat!.offBy.y, seat!.offBy.z)).toBeLessThan(0.01);
      for (const port of f.ports) {
        const joined = m.elements[port.link!.elementId] as RunSegment;
        expect(joined.kind).toBe("run_segment");
        // Each end of the reducer is on the centreline of the duct joined there.
        expect(port.position.y).toBeCloseTo(joined.start.y, 1);
        expect(port.position.z).toBeCloseTo(joined.start.z, 1);
      }
    }
  });

  it("every tap went with its duct", () => {
    for (const trunk of Object.values(FLAT_REDUCER_TRUNKS)) {
      for (const s of pieces(trunk)) {
        expect(s.branches).toHaveLength(1);
        const tap = m.elements[s.branches[0]!] as RunFitting;
        expect(tap.position.y).toBeCloseTo(s.start.y, 1);
        expect(tap.position.z).toBeCloseTo(s.start.z, 1);
        const stub = m.elements[`${s.id.replace(/-s1$/, "")}-tap-s1`] as RunSegment;
        expect(stub.start.z).toBeCloseTo(s.start.z, 1);
        expect(stub.end.z).toBeCloseTo(s.start.z, 1);
      }
    }
  });

  it("the model holds all three trunks, and M-220 shows the elevation and the plan", () => {
    expect(validateModel(m).filter((i) => i.elementIds.some((id) => String(id).startsWith("m220-")))).toEqual([]);
    expect(m.elements[FLAT_REDUCER_SHEET]).toMatchObject({ number: "M-220", props: { sortOrder: 422 } });
    expect(m.elements["vp-m220-flat-reducers-elev"]).toMatchObject({ kind: "viewport", sheetId: FLAT_REDUCER_SHEET, viewId: FLAT_REDUCER_ELEVATION });
    expect(m.elements["vp-m220-flat-reducers"]).toMatchObject({ kind: "viewport", sheetId: FLAT_REDUCER_SHEET, viewId: FLAT_REDUCER_PLAN });
  });
});
