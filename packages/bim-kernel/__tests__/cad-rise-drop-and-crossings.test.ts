/**
 * @jest-environment node
 *
 * Kernel CAD/Revit rise/drop symbols (all 5 vertical topologies x single-line & fine
 * x round & rectangular profiles) and symmetric 2D plan crossing breaks.
 */
import { asElementId, DEFAULT_SETTINGS, type ModelState, type RunFitting, type RunSegment, type Vec2 } from "../src";
import { DEFAULT_PLAN_CROSSING_GAP_MM, breakCrossingSegments, breakPlanLineCrossings } from "../src/drawing/plan-crossings";
import { classifyRiseDrop, drawRiseDropSymbol, drawRunFitting, drawRunSegment, type RiseDropKind } from "../src/drawing/runs";
import type { Pen } from "../src/drawing/sheet";

interface DrawnLine {
  readonly a: Vec2;
  readonly b: Vec2;
  readonly pen: Pen;
  readonly dash?: readonly number[];
}

interface DrawnCircle {
  readonly c: Vec2;
  readonly r: number;
  readonly pen: Pen;
}

function capture() {
  const lines: DrawnLine[] = [];
  const circles: DrawnCircle[] = [];
  return {
    lines,
    circles,
    line: (a: Vec2, b: Vec2, pen: Pen, dash?: number[]) => lines.push({ a, b, pen, ...(dash ? { dash: [...dash] } : {}) }),
    circle: (c: Vec2, r: number, pen: Pen) => circles.push({ c, r, pen }),
  };
}

function emptyModel(elements: ModelState["elements"] = {}): ModelState {
  return {
    modelId: "cad-test",
    revision: 0 as ModelState["revision"],
    elements,
    connections: [],
    settings: DEFAULT_SETTINGS,
  };
}

describe("CAD / Revit rise & drop symbols (all 5 topologies, coarse & fine, round & rect)", () => {
  const center: Vec2 = { x: 1000, y: 1000 };
  const scale = 48;

  it("renders round single-line symbols distinctly for all 5 cases", () => {
    // 1. Elbow Up: full outer circle + true solid inner dot (heavy circle, zero crosshair lines)
    const eu = capture();
    drawRiseDropSymbol({ kind: "elbow_up", center, axis: { x: 1, y: 0 }, singleLine: true, shape: "round", radius: 72, scaleMmPerPaperMm: scale, pen: "medium", line: eu.line, circle: eu.circle });
    expect(eu.circles).toHaveLength(2);
    expect(eu.circles[0]!.r).toBeCloseTo(72, 3);
    expect(eu.circles[1]!.pen).toBe("heavy");
    expect(eu.circles[1]!.r).toBeLessThanOrEqual(0.2 * scale + 1e-6);
    expect(eu.lines).toHaveLength(0);

    // 2. Elbow Down: solid far half-circle + dashed hidden near half-circle (no full circle, no center dot)
    const ed = capture();
    drawRiseDropSymbol({ kind: "elbow_down", center, axis: { x: 1, y: 0 }, singleLine: true, shape: "round", radius: 72, scaleMmPerPaperMm: scale, pen: "medium", line: ed.line, circle: ed.circle });
    expect(ed.circles).toHaveLength(0);
    const farSolid = ed.lines.filter((l) => l.pen === "medium");
    const nearDashed = ed.lines.filter((l) => l.pen === "thin");
    expect(farSolid.length).toBeGreaterThanOrEqual(8);
    expect(nearDashed.length).toBeGreaterThanOrEqual(6);
    // Far arc lies on x <= center.x; near hidden arc lies on x >= center.x
    expect(farSolid.every((l) => l.a.x <= center.x + 1e-3 && l.b.x <= center.x + 1e-3)).toBe(true);
    expect(nearDashed.every((l) => l.a.x >= center.x - 1e-3 && l.b.x >= center.x - 1e-3)).toBe(true);

    // 3. Tee Up: full outer circle + solid center dot
    const tu = capture();
    drawRiseDropSymbol({ kind: "tee_up", center, axis: { x: 1, y: 0 }, singleLine: true, shape: "round", radius: 72, scaleMmPerPaperMm: scale, pen: "medium", line: tu.line, circle: tu.circle });
    expect(tu.circles).toHaveLength(2);
    expect(tu.lines).toHaveLength(0);

    // 4. Tee Down: dashed/hidden half-circle arcs on BOTH sides (+Y and -Y) underneath uninterrupted straight run
    const td = capture();
    drawRiseDropSymbol({ kind: "tee_down", center, axis: { x: 1, y: 0 }, singleLine: true, shape: "round", radius: 72, scaleMmPerPaperMm: scale, pen: "medium", line: td.line, circle: td.circle });
    expect(td.circles).toHaveLength(0);
    expect(td.lines.length).toBeGreaterThanOrEqual(12);
    expect(td.lines.some((l) => l.a.y > center.y + 10)).toBe(true);
    expect(td.lines.some((l) => l.a.y < center.y - 10)).toBe(true);

    // 5. Up & Down (Through-riser): full outer circle + concentric inner circle (0.55r) + bisecting diameter
    const ud = capture();
    drawRiseDropSymbol({ kind: "up_and_down", center, axis: { x: 1, y: 0 }, singleLine: true, shape: "round", radius: 72, scaleMmPerPaperMm: scale, pen: "medium", line: ud.line, circle: ud.circle });
    expect(ud.circles).toHaveLength(2);
    expect(ud.circles[0]!.r).toBeCloseTo(72, 3);
    expect(ud.circles[1]!.r).toBeCloseTo(72 * 0.55, 3);
    expect(ud.lines).toHaveLength(1);
    const bisectorLen = Math.hypot(ud.lines[0]!.b.x - ud.lines[0]!.a.x, ud.lines[0]!.b.y - ud.lines[0]!.a.y);
    expect(bisectorLen).toBeCloseTo(144, 3);
  });

  it("renders fine/double-line round symbols with Revit S-curve (yin-yang) on rises and hidden arcs on drops", () => {
    const euFine = capture();
    drawRiseDropSymbol({ kind: "elbow_up", center, axis: { x: 1, y: 0 }, singleLine: false, shape: "round", radius: 150, scaleMmPerPaperMm: scale, pen: "medium", line: euFine.line, circle: euFine.circle });
    // Full outer circle + 20 S-curve chords passing through center and reaching both poles (+Y / -Y)
    expect(euFine.circles).toHaveLength(1);
    expect(euFine.circles[0]!.r).toBeCloseTo(150, 3);
    expect(euFine.lines.length).toBe(20);
    const maxY = Math.max(...euFine.lines.flatMap((l) => [l.a.y, l.b.y]));
    const minY = Math.min(...euFine.lines.flatMap((l) => [l.a.y, l.b.y]));
    expect(maxY).toBeCloseTo(center.y + 150, 2);
    expect(minY).toBeCloseTo(center.y - 150, 2);
    // S-curve bulges symmetrically into +X on top half and -X on bottom half
    expect(euFine.lines.some((l) => l.a.x > center.x + 50 && l.a.y > center.y)).toBe(true);
    expect(euFine.lines.some((l) => l.a.x < center.x - 50 && l.a.y < center.y)).toBe(true);

    const tuFine = capture();
    drawRiseDropSymbol({ kind: "tee_up", center, axis: { x: 1, y: 0 }, singleLine: false, shape: "round", radius: 150, scaleMmPerPaperMm: scale, pen: "medium", line: tuFine.line, circle: tuFine.circle });
    expect(tuFine.circles).toHaveLength(1);
    expect(tuFine.lines.length).toBe(20);
  });

  it("renders rectangular rise/drop symbols uniformly across all 5 cases", () => {
    const cases: RiseDropKind[] = ["elbow_up", "elbow_down", "tee_up", "tee_down", "up_and_down"];
    const results = Object.fromEntries(
      cases.map((kind) => {
        const cap = capture();
        drawRiseDropSymbol({ kind, center, axis: { x: 1, y: 0 }, singleLine: false, shape: "rect", radius: 200, halfDepth: 150, scaleMmPerPaperMm: scale, pen: "medium", line: cap.line, circle: cap.circle });
        return [kind, cap];
      }),
    ) as Record<RiseDropKind, ReturnType<typeof capture>>;

    // Rise (elbow_up / tee_up): 4 solid outline edges + 1 diagonal + 3 parallel half-shading lines = 8 solid lines
    expect(results.elbow_up.lines.filter((l) => !l.dash)).toHaveLength(8);
    expect(results.tee_up.lines.filter((l) => !l.dash)).toHaveLength(8);
    // Elbow down: 3 solid edges + 1 dashed near edge + 2 dashed X diagonals
    expect(results.elbow_down.lines.filter((l) => !l.dash)).toHaveLength(3);
    expect(results.elbow_down.lines.filter((l) => Boolean(l.dash))).toHaveLength(3);
    // Tee down: all 6 lines (4 edges + X diagonals) dashed hidden under uninterrupted passing run
    expect(results.tee_down.lines.filter((l) => Boolean(l.dash))).toHaveLength(6);
    expect(results.tee_down.lines.filter((l) => !l.dash)).toHaveLength(0);
    // Up & down: 4 solid outer + 2 solid X + 1 bisector + 4 inner concentric rect = 11 solid lines
    expect(results.up_and_down.lines.filter((l) => !l.dash)).toHaveLength(11);
  });

  it("classifies vertical fittings and trims horizontal single-line legs only on rises/through-risers (never on drops)", () => {
    const roundSz = { shape: "round" as const, diameter: 50 };
    const rev: Readonly<Record<string, number>> = {};
    const mkFitting = (id: string, fittingType: RunFitting["fittingType"], dirs: Array<{ x: number; y: number; z: number }>, host?: RunFitting["host"]): RunFitting => ({
      id: asElementId(id),
      kind: "run_fitting",
      domain: "pipe",
      systemId: asElementId("sys-1"),
      levelId: asElementId("lvl-1"),
      fittingType,
      label: fittingType,
      position: { x: 2000, y: 1000, z: 1000 },
      ports: dirs.map((d, idx) => ({ id: `p${idx}`, position: { x: 2000, y: 1000, z: 1000 }, direction: d, size: roundSz })),
      ...(host ? { host } : {}),
      version: 1,
      authoredRev: rev,
    });

    const fElbowUp = mkFitting("f-eu", "elbow", [{ x: -1, y: 0, z: 0 }, { x: 0, y: 0, z: 1 }]);
    const fElbowDown = mkFitting("f-ed", "elbow", [{ x: -1, y: 0, z: 0 }, { x: 0, y: 0, z: -1 }]);
    const fTeeUp = mkFitting("f-tu", "tee", [{ x: -1, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, { x: 0, y: 0, z: 1 }]);
    const fTeeDown = mkFitting("f-td", "tee", [{ x: -1, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, { x: 0, y: 0, z: -1 }]);
    const fUpDown = mkFitting("f-ud", "tee", [{ x: -1, y: 0, z: 0 }, { x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: -1 }]);

    const baseModel = emptyModel({ "f-eu": fElbowUp, "f-ed": fElbowDown, "f-tu": fTeeUp, "f-td": fTeeDown, "f-ud": fUpDown });
    expect(classifyRiseDrop(baseModel, fElbowUp)?.kind).toBe("elbow_up");
    expect(classifyRiseDrop(baseModel, fElbowDown)?.kind).toBe("elbow_down");
    expect(classifyRiseDrop(baseModel, fTeeUp)?.kind).toBe("tee_up");
    expect(classifyRiseDrop(baseModel, fTeeDown)?.kind).toBe("tee_down");
    expect(classifyRiseDrop(baseModel, fUpDown)?.kind).toBe("up_and_down");

    // Verify horizontal single-line segment trims at elbow_up perimeter, but runs to center on elbow_down
    const segUp: RunSegment = {
      id: asElementId("seg-up"),
      kind: "run_segment",
      domain: "pipe",
      systemId: asElementId("sys-1"),
      levelId: asElementId("lvl-1"),
      size: roundSz,
      start: { x: 0, y: 1000, z: 1000 },
      end: { x: 2000, y: 1000, z: 1000 },
      flow: 0,
      branches: [],
      links: { end: { elementId: asElementId("f-eu"), port: "p0" } },
      version: 1,
      authoredRev: rev,
    };
    const segDown: RunSegment = {
      ...segUp,
      id: asElementId("seg-dn"),
      links: { end: { elementId: asElementId("f-ed"), port: "p0" } },
    };
    const m = emptyModel({ ...baseModel.elements, "seg-up": segUp, "seg-dn": segDown });

    const capUp = capture();
    drawRunSegment(m, segUp, capUp.line, null, scale, { detail: "coarse", circle: capUp.circle });
    expect(capUp.lines).toHaveLength(1);
    expect(capUp.lines[0]!.b.x).toBeCloseTo(2000 - 1.5 * scale, 2);

    // View symbolScale (e.g. 75% or 200%) scales schematic fitting & rise/drop symbols and segment trim cleanly
    const capBig = capture();
    drawRunSegment(m, segUp, capBig.line, null, scale, { detail: "coarse", circle: capBig.circle, symbolScale: 2 });
    expect(capBig.lines[0]!.b.x).toBeCloseTo(2000 - 1.5 * scale * 2, 2);
    const fitSmall = capture();
    drawRunFitting(m, fElbowUp, fitSmall.line, false, scale, { detail: "coarse", circle: fitSmall.circle, symbolScale: 0.75 });
    const fitBig = capture();
    drawRunFitting(m, fElbowUp, fitBig.line, false, scale, { detail: "coarse", circle: fitBig.circle, symbolScale: 2 });
    expect(fitBig.circles[0]!.r).toBeCloseTo(fitSmall.circles[0]!.r * (2 / 0.75), 2);

    const capDown = capture();
    drawRunSegment(m, segDown, capDown.line, null, scale, { detail: "coarse", circle: capDown.circle });
    expect(capDown.lines).toHaveLength(1);
    expect(capDown.lines[0]!.b.x).toBeCloseTo(2000, 2);

    // Fine detail drawRunFitting emits S-curve for elbow_up even without a library family
    const capFine = capture();
    drawRunFitting(m, fElbowUp, capFine.line, true, scale, { detail: "fine", circle: capFine.circle });
    expect(capFine.circles).toHaveLength(1);
    expect(capFine.lines.length).toBe(20);
  });
});

describe("symmetric 2D plan crossing breaks", () => {
  it("breaks horizontal-under-vertical AND vertical-under-horizontal symmetrically by elevation", () => {
    // Case A: Horizontal (z=520) crosses UNDER Vertical (z=700) -> Horizontal breaks on both sides
    const horizUnderVert = breakPlanLineCrossings(
      [
        { kind: "line", a: { x: 0, y: 20 }, b: { x: 40, y: 20 }, pen: "medium", runGroup: "g-a", runElevationMm: 520 },
        { kind: "line", a: { x: 20, y: 0 }, b: { x: 20, y: 40 }, pen: "medium", runGroup: "g-b", runElevationMm: 700 },
      ],
      DEFAULT_PLAN_CROSSING_GAP_MM,
    );
    const hPieces = horizUnderVert.filter((p) => p.runGroup === "g-a");
    const vPieces = horizUnderVert.filter((p) => p.runGroup === "g-b");
    expect(vPieces).toHaveLength(1);
    expect(hPieces).toHaveLength(2);
    expect(hPieces[0]!.b.x).toBeCloseTo(20 - DEFAULT_PLAN_CROSSING_GAP_MM / 2, 2);
    expect(hPieces[1]!.a.x).toBeCloseTo(20 + DEFAULT_PLAN_CROSSING_GAP_MM / 2, 2);

    // Case B: Vertical (z=520) crosses UNDER Horizontal (z=700) -> Vertical breaks on both sides
    const vertUnderHoriz = breakPlanLineCrossings(
      [
        { kind: "line", a: { x: 0, y: 20 }, b: { x: 40, y: 20 }, pen: "medium", runGroup: "g-a", runElevationMm: 700 },
        { kind: "line", a: { x: 20, y: 0 }, b: { x: 20, y: 40 }, pen: "medium", runGroup: "g-b", runElevationMm: 520 },
      ],
      DEFAULT_PLAN_CROSSING_GAP_MM,
    );
    const hPieces2 = vertUnderHoriz.filter((p) => p.runGroup === "g-a");
    const vPieces2 = vertUnderHoriz.filter((p) => p.runGroup === "g-b");
    expect(hPieces2).toHaveLength(1);
    expect(vPieces2).toHaveLength(2);
    expect(vPieces2[0]!.b.y).toBeCloseTo(20 - DEFAULT_PLAN_CROSSING_GAP_MM / 2, 2);
    expect(vPieces2[1]!.a.y).toBeCloseTo(20 + DEFAULT_PLAN_CROSSING_GAP_MM / 2, 2);
  });

  it("breaks crossings near the end of long runs (no 1.5% relative-length blind spot)", () => {
    // 250 mm long horizontal run crossed 2.5 mm from its left end (t = 0.01 < old 0.015 cutoff!)
    const pieces = breakCrossingSegments(
      [
        { a: [0, 50], b: [250, 50], groupId: "g-low", elevationMm: 500 },
        { a: [2.5, 40], b: [2.5, 60], groupId: "g-high", elevationMm: 800 },
      ],
      2.6,
    );
    const lowPieces = pieces.filter((p) => p.sourceIndex === 0);
    expect(lowPieces).toHaveLength(2);
    expect(lowPieces[0]!.b[0]).toBeCloseTo(1.2, 2);
    expect(lowPieces[1]!.a[0]).toBeCloseTo(3.8, 2);
  });

  it("trims an elevation-separated lower segment starting immediately beside a higher vertical crossing (no false tee look)", () => {
    // Mirrors Enlarged L1 Water Core: inline label ends horizontal CW at x=80.98 right beside vertical HW at x=80.94 (elev 700 vs 520)
    const broken = breakPlanLineCrossings(
      [
        { kind: "line", a: { x: 80.98, y: 63.33 }, b: { x: 102.69, y: 63.33 }, pen: "medium", runGroup: "sys-cw", runElevationMm: 520 },
        { kind: "line", a: { x: 80.94, y: 67.88 }, b: { x: 80.94, y: 58.68 }, pen: "medium", runGroup: "sys-hw", runElevationMm: 700 },
      ],
      2.6,
    );
    const cw = broken.find((p) => p.runGroup === "sys-cw")!;
    // Trimmed back to 80.94 + 1.30 = 82.24 so there is unmistakable visual clearance on the right side too
    expect(cw.a.x).toBeCloseTo(82.24, 2);
    expect(cw.b.x).toBeCloseTo(102.69, 2);
  });
});

describe("flex plan linework", () => {
  const seg: RunSegment = {
    id: asElementId("flex"), kind: "run_segment", domain: "duct",
    systemId: asElementId("supply"), levelId: asElementId("level"),
    size: { shape: "round", diameter: 200 }, flow: 0, branches: [], links: {}, version: 1, authoredRev: {},
    start: { x: 0, y: 0, z: 3000 }, end: { x: 1600, y: 0, z: 2600 },
    flex: { path: [{ x: 0, y: 0, z: 2600 }, { x: 800, y: 500, z: 2600 }] },
    insulation: { kind: "wrap", thicknessMm: 25 },
  };
  const model = emptyModel({ [seg.id]: seg });

  it("draws wrap and liner edges around a bend even after a vertical start", () => {
    for (const kind of ["wrap", "liner"] as const) {
      const cap = capture();
      drawRunSegment(model, { ...seg, insulation: { kind, thicknessMm: 25 } }, cap.line, null, 48, { detail: "fine" });
      const sides = cap.lines.filter(l => l.dash?.length);
      const radius = kind === "wrap" ? 125 : 75;
      expect(sides).toHaveLength(4);
      expect(sides.map(l => l.b)).toEqual(expect.arrayContaining([{ x: 800, y: 500 + radius }, { x: 800, y: 500 - radius }]));
    }
    const hidden = capture();
    drawRunSegment(model, seg, hidden.line, null, 48, { detail: "fine", showInsulation: false });
    expect(hidden.lines.some(l => l.dash?.length)).toBe(false);
  });

  it("includes both ends of the single-line curve without insulation or zero-length spans", () => {
    const cap = capture();
    drawRunSegment(model, seg, cap.line, null, 48, { detail: "coarse" });
    const direct = capture();
    drawRunSegment(model, { ...seg, flex: { path: [] } }, direct.line, null, 48, { detail: "coarse" });
    expect(direct.lines.map(l => [l.a, l.b])).toEqual([[{ x: 0, y: 0 }, { x: 1600, y: 0 }]]);
    expect(cap.lines.map(l => [l.a, l.b])).toEqual([
      [{ x: 0, y: 0 }, { x: 800, y: 500 }],
      [{ x: 800, y: 500 }, { x: 1600, y: 0 }],
    ]);
  });
});
