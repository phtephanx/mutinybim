import {
  BLOCKS_CALC_FEATURE,
  buildSheetSceneFor,
  elementsOfKind,
  evaluateDiagram,
  registerChartKind,
} from "@permitzip/bim-kernel";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import {
  BIM_CALC_CHART_KINDS,
  FRICTION_LOSS_CHART_KIND,
  HUNTER_CHART_KIND,
  frictionLossChart,
  hunterChart,
  waterReportOf,
} from "../src";
import {
  defineScript,
  documents,
  dryRunScript,
  plumbing,
  searchReference,
  sliceModel,
  units,
} from "@permitzip/bim-script";

beforeAll(() => {
  installFirstPartyAddOns();
  for (const kind of BIM_CALC_CHART_KINDS) registerChartKind(kind);
});

describe("Hydraulic charts & Hunter curve unification (kernel, plumbing pack, bim-script, showcase)", () => {
  test("showcase-demo runs on ASHRAE Curve D and places both live charts cleanly on Sheet P-101", () => {
    const model = createShowcaseDemoModel();
    const dcw = waterReportOf(model.elements, "sys-dcw");
    expect(dcw).not.toBeNull();
    expect(dcw!.method.demandCurve).toBe("ashrae_d");
    expect(dcw!.method.demandCurveLabel).toContain("ASHRAE Curve D");
    expect(dcw!.totalFixtureUnits).toBeGreaterThan(40);
    // ASHRAE Curve D at 50 WSFU is 12.5 gpm (far lower than power fit or Curve A)
    expect(dcw!.peakGpm).toBeGreaterThan(10);
    expect(dcw!.peakGpm).toBeLessThan(18);

    // Hunter chart includes both DCW & DHW design dots on Curve D
    const hc = hunterChart(model);
    expect(hc.points.some((p) => p.systemId === "sys-dcw" && p.curveId === "ashrae_d")).toBe(true);
    expect(hc.points.some((p) => p.systemId === "sys-dhw" && p.curveId === "ashrae_d")).toBe(true);

    // Friction loss chart plots modeled copper sizes, velocity envelope, and CW/HW operating points
    const fc = frictionLossChart(model);
    expect(fc.material).toBe("copper");
    expect(fc.cFactor).toBe(130);
    expect(fc.curves.some((c) => c.used)).toBe(true);
    expect(fc.velocityBoundary.length).toBeGreaterThanOrEqual(2);
    expect(fc.points.length).toBeGreaterThanOrEqual(2);

    // Sheet P-101 renders both charts + concrete ASHRAE Curve D basis in Water Pressure Loss Calculation
    const scene = buildSheetSceneFor(model, "sheet-p101", { projectName: "Showcase" });
    const texts = scene.primitives.filter((p) => p.kind === "text").map((p) => p.text);
    expect(texts.some((t) => /MODIFIED HUNTER'S CURVE/i.test(t))).toBe(true);
    expect(texts.some((t) => /PIPE FRICTION LOSS/i.test(t))).toBe(true);
    expect(texts.some((t) => /ASHRAE Curve D/i.test(t))).toBe(true);

    // Verify chart kinds are registered and evaluate cleanly
    const hunterEval = HUNTER_CHART_KIND.evaluate(model, {});
    const frictionEval = FRICTION_LOSS_CHART_KIND.evaluate(model, {});
    expect("markers" in hunterEval && hunterEval.markers.length >= 2).toBe(true);
    expect("markers" in frictionEval && frictionEval.markers.length >= 2).toBe(true);
  });

  test("Water Riser diagram formats fixture demand as 'WSFU (gpm)'", () => {
    const model = createShowcaseDemoModel();
    const riserView = elementsOfKind(model.elements, "view").find((v) => v.id === "view-plumb-riser-water");
    expect(riserView?.props?.diagram).toBeDefined();
    const withCapacity = {
      ...riserView!,
      props: {
        ...riserView!.props,
        diagram: {
          ...riserView!.props!.diagram!,
          hints: { ...(riserView!.props!.diagram!.hints ?? {}), showLoad: true, showCapacity: true },
        },
      },
    };
    const evaluated = evaluateDiagram(model.elements, withCapacity, "imperial");
    expect(evaluated).not.toBeNull();
    const texts = evaluated!.items
      .filter((i) => i.shape === "text")
      .map((i) => (i.note ? i.note.paragraphs.map((p) => p.runs.map((r) => r.text).join("")).join("\n") : (i.text ?? "")));
    expect(texts.some((t) => /[\d.]+\s*WSFU\s*\([\d.]+\s*gpm\)/i.test(t))).toBe(true);
    expect(texts.some((t) => /gpm\s*\/\s*[\d.]+\s*WSFU/i.test(t))).toBe(false);
  });

  test("@permitzip/bim-script exposes documents.placeChart, reference discovery, and live demandCurve switching", async () => {
    const model = createShowcaseDemoModel();

    // 1. Reference discovery for friction loss & hunter curve
    const frictionHits = searchReference("friction loss");
    expect(frictionHits.some((h) => h.name === "documents.placeChart")).toBe(true);
    const hunterHits = searchReference("hunter curve");
    expect(hunterHits.some((h) => h.name === "documents.placeChart")).toBe(true);
    expect(hunterHits.some((h) => h.name === "documents.updateCalcBlock")).toBe(true);

    // 2. documents.placeChart + documents.updateCalcBlock + documents.setDiagramLabel(Measure) dry-run
    const placeDef = defineScript({
      kind: "edits",
      parameters: {},
      reads: { kinds: ["sheet", "drawing_item", "mep_system", "view"] },
      run(ctx) {
        ctx.note({ publicNote: "Place Hunter curve and Hazen-Williams pipe friction loss charts on P-101." });
        const c1 = documents.placeChart(ctx, "P-101", "plumbing.hunter_curve", {
          x: units.mm(246), y: units.mm(424), width: units.mm(152), height: units.mm(80),
        }, { title: "HUNTER TEST" });
        const c2 = documents.placeChart(ctx, "P-101", "plumbing.friction_loss_chart", {
          x: units.mm(246), y: units.mm(508), width: units.mm(152), height: units.mm(80),
        }, { params: { material: "copper", cFactor: 130, maxVelocityFps: 8 } });
        documents.updateCalcBlock(ctx, "calc-water-loss", { options: { hunterCurve: "ashrae_a" } });
        documents.setDiagramLabel(ctx, "view-plumb-riser-water", "node:root", { dx: units.mm(10), dy: units.mm(-8), leader: false });
        documents.setDiagramLabel(ctx, "view-plumb-riser-water", "node:root", null);
        ctx.report("placed", { c1, c2 });
      },
    });
    const basePlaceSlice = sliceModel(model, placeDef.manifest.reads);
    const placeRes = await dryRunScript(placeDef, {
      slice: { ...basePlaceSlice, features: [...(basePlaceSlice.features ?? []), BLOCKS_CALC_FEATURE] },
      values: {},
      scriptHash: "unify-place-charts",
    });
    expect(placeRes.output.kind).toBe("edits");
    if (placeRes.output.kind === "edits") {
      const cmds = placeRes.output.batches.flatMap((b) => b.commands);
      const charts = cmds
        .filter((c) => c.type === "add_drawing_item" && c.shape === "figure")
        .map((c) => (c.type === "add_drawing_item" && c.figure?.kind === "chart" ? c.figure.chart : null));
      expect(charts).toEqual(["plumbing.hunter_curve", "plumbing.friction_loss_chart"]);
    }

    // 3. In-script curve switch: ASHRAE D -> ASHRAE A updates plumbing.waterReport immediately
    const curveDef = defineScript({
      kind: "edits",
      parameters: {},
      reads: { calc: ["plumbing.size_system"], kinds: ["mep_system", "run_segment", "run_fitting", "part", "part_type", "service_catalog", "level", "space"] },
      run(ctx) {
        ctx.note({ publicNote: "Evaluate restaurant occupancy (ASHRAE Curve A) vs office (ASHRAE Curve D)." });
        const before = plumbing.waterReport(ctx, "sys-dcw");
        plumbing.setSystemDesign(ctx, "sys-dcw", { demandCurve: "ashrae_a" });
        const after = plumbing.waterReport(ctx, "sys-dcw");
        ctx.report("curve-switch", {
          beforeCurve: before.curve,
          beforeGpm: before.designGpm,
          afterCurve: after.curve,
          afterGpm: after.designGpm,
        });
      },
    });
    const curveRes = await dryRunScript(curveDef, {
      slice: sliceModel(model, curveDef.manifest.reads),
      values: {},
      scriptHash: "unify-switch-curve",
    });
    expect(curveRes.output.kind).toBe("edits");
    if (curveRes.output.kind === "edits") {
      const rep = (curveRes.output.report ?? []).find((r) => r.label === "curve-switch")?.value as {
        beforeCurve: string | null;
        beforeGpm: number | null;
        afterCurve: string | null;
        afterGpm: number | null;
      };
      expect(rep.beforeCurve).toMatch(/Curve D/i);
      expect(rep.afterCurve).toMatch(/Curve A/i);
      expect(rep.afterGpm ?? 0).toBeGreaterThan((rep.beforeGpm ?? 0) * 2);
    }
  });
});
