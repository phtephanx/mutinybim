/**
 * @jest-environment node
 *
 * #1247 on Showcase sheet M-203: a shaft exhaust riser with unit 1's branch
 * leaving its north face, unit 2's its south face and a corridor branch its
 * east face, all at 10'-0". The model holds them with no tap_spacing issue,
 * and M-203 shows them in one plan.
 */
import { createShowcaseDemoModel, showcaseInUnits } from "@permitzip/bim-first-party/seed";
import { buildSheetSceneFor, sceneToSvg, sheetProof, takeoffPairs, validateModel, type RunFitting, type RunSegment } from "@permitzip/bim-kernel";
import { RISER_TAKEOFF_HEIGHT_MM, RISER_TAKEOFF_RISER, RISER_TAKEOFF_SHEET, RISER_TAKEOFF_VIEW, RISER_TAKEOFF_VIEWPORT } from "../src/seed/showcase-duct-riser-takeoffs";

describe("Showcase M-203: opposed takeoffs on a shaft riser (#1247)", () => {
  const m = createShowcaseDemoModel();
  const riser = m.elements[`${RISER_TAKEOFF_RISER}-s1`] as RunSegment | undefined;

  it("three takeoffs share one height on the riser: north, south and east", () => {
    expect(riser?.kind).toBe("run_segment");
    if (!riser) return;
    const taps = riser.branches.map((id) => m.elements[id] as RunFitting);
    expect(taps).toHaveLength(3);
    expect(new Set(taps.map((t) => t.host?.s))).toEqual(new Set([RISER_TAKEOFF_HEIGHT_MM - Math.round(2 * 304.8)]));
    const dirs = taps.map((t) => t.ports[0]?.direction).map((d) => `${Math.round(d?.x ?? 0)},${Math.round(d?.y ?? 0)}`).sort();
    expect(dirs).toEqual(["0,-1", "0,1", "1,0"]);
    expect(takeoffPairs(m.elements, riser, m.settings.minTapSpacingMm).map((p) => [p.relation, p.bodiesOverlap]).sort()).toEqual([
      ["adjacent", false],
      ["adjacent", false],
      ["opposite", false],
    ]);
  });

  it("the separate round riser connects to both sides of VD-203", () => {
    const part = m.elements["m203-ea-vd-part"];
    expect(part).toMatchObject({ kind: "part", mark: "VD-203" });
    expect(m.elements["m203-ea-vd-riser-s1"]).toMatchObject({ links: { end: { elementId: part?.id, port: "in" } } });
    expect(m.elements["m203-ea-vd-cut-s1"]).toMatchObject({ links: { start: { elementId: part?.id, port: "out" } } });
  });

  it("the model holds them with no tap_spacing issue", () => {
    expect(validateModel(m).filter((i) => i.code === "tap_spacing")).toEqual([]);
  });

  it("prints the bellmouth note with branch sizes in the model's units", () => {
    for (const units of ["imperial", "metric"] as const) {
      const model = showcaseInUnits(m, units);
      const svg = sceneToSvg(buildSheetSceneFor(model, RISER_TAKEOFF_SHEET, { projectName: "Showcase" }));
      expect(svg).toContain("bellmouth");
      expect(svg).toContain(units === "metric" ? "102Ø" : "4&quot;Ø");
      expect(sheetProof(model, RISER_TAKEOFF_SHEET, { projectName: "Showcase" }).counts.unit_leak).toBe(0);
    }
  });

  it("M-203 shows the riser plan", () => {
    const vp = m.elements[RISER_TAKEOFF_VIEWPORT];
    expect(vp).toMatchObject({ kind: "viewport", sheetId: RISER_TAKEOFF_SHEET, viewId: RISER_TAKEOFF_VIEW });
    expect(m.elements[RISER_TAKEOFF_SHEET]).toMatchObject({ number: "M-203" });
  });
});
