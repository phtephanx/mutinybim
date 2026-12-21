/**
 * @jest-environment node
 *
 * Showcase sheet M-210: two fan coil units turned 6° and 0.41° off the
 * model's axes, each condensate drain leaving its connector straight and
 * running square to its unit. Every level leg is on its unit's frame, none on
 * a world 22½° step: the kernel takes pipe legs square to what the run joins.
 * The plan prints on the sheet and the model validates.
 */
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { buildSheetSceneFor, partConnector, sceneToSvg, validateModel, withUpgradePolicy, type PartInstance, type PartTypeElement, type RunSegment } from "@permitzip/bim-kernel";
import { WHOLE_MODEL_READ_SCOPE } from "@permitzip/bim-kernel/packs";
import { reviewIndirectWaste } from "@permitzip/bim-pack-plumbing";
import { CONNECTOR_FRAME_PLAN, CONNECTOR_FRAME_SHEET, CONNECTOR_FRAME_UNITS } from "../src/seed/showcase-connector-frame";

const heading = (s: RunSegment) => (((Math.atan2(s.end.y - s.start.y, s.end.x - s.start.x) * 180) / Math.PI) + 360) % 360;
const onSteps = (deg: number, step: number) => {
  const off = ((deg % step) + step) % step;
  return off < 0.01 || off > step - 0.01;
};

describe("Showcase M-210: pipe square to a turned unit", () => {
  const m = createShowcaseDemoModel();

  it.each(CONNECTOR_FRAME_UNITS.map((u) => [u.mark, u] as const))("%s: the drain leaves the connector straight and every level leg is square to the unit", (_mark, u) => {
    const part = m.elements[u.id] as PartInstance;
    expect(part.rotationDeg).toBe(u.turnDeg);
    const c = partConnector(part, m.elements[part.typeId] as PartTypeElement, "condensate");
    expect(c).not.toBeNull();
    const segs = Object.values(m.elements).filter((e): e is RunSegment => e.kind === "run_segment" && e.id.startsWith(`${u.id}-cd`));
    const level = segs.filter((s) => Math.hypot(s.end.x - s.start.x, s.end.y - s.start.y) > 100);
    expect(level.length).toBe(3);
    const first = segs.find((s) => s.links.start?.elementId === u.id);
    expect(first?.links.start).toEqual({ elementId: u.id, port: "condensate" });
    for (const s of level) {
      // Square to the unit (its turn on 90° steps), and not on any world 22½° step.
      expect(onSteps(heading(s) - u.turnDeg, 90)).toBe(true);
      expect(onSteps(heading(s), 22.5)).toBe(false);
    }
    // Every plan leg drains away at 1/4 inch per foot. The final drop
    // alone cannot prove the upstream legs have fall.
    for (const s of level) {
      const run = Math.hypot(s.end.x - s.start.x, s.end.y - s.start.y);
      expect(s.start.z - s.end.z).toBeCloseTo(run / 48, 3);
    }
    const stub = segs.find(s => s.start.x === s.end.x && s.start.y === s.end.y);
    expect(stub?.start.z).toBeCloseTo(c!.position.z - 13 * 6.35, 3);
    expect(stub?.end.z).toBe(150);
    expect(reviewIndirectWaste(m, { segment: stub?.id, end: "end" }, WHOLE_MODEL_READ_SCOPE))
      .toMatchObject({ status: "unverified", receptor: null, reason: expect.stringContaining("receptor") });
  });

  it("the model holds no issue on the demo's elements", () => {
    const issues = withUpgradePolicy(() => true, () => validateModel(m)).filter((i) => i.elementIds.some((id) => id.startsWith("m210-")));
    expect(issues).toEqual([]);
  });

  it("M-210 prints the plan with both drains", () => {
    const sheet = m.elements[CONNECTOR_FRAME_SHEET];
    expect(sheet).toMatchObject({ kind: "sheet", number: "M-210", props: { sortOrder: 412 } });
    const matching = Object.values(m.elements).filter((el) => el.kind === "sheet" && el.number === "M-210");
    expect(matching.map((el) => el.id)).toEqual([CONNECTOR_FRAME_SHEET]);
    expect(m.elements[CONNECTOR_FRAME_PLAN]?.kind).toBe("view");
    const scene = buildSheetSceneFor(m, CONNECTOR_FRAME_SHEET, { projectName: "Showcase" });
    const svg = sceneToSvg(scene);
    expect(m.elements["m210-fs-a"]).toMatchObject({ kind: "part", mark: "FS-A" });
    // (250 mm clear opening − 27 mm supplied OD) / 2
    expect(svg.replace(/\s+/g, " ")).toContain("150 mm gap and 111.5 mm edge margin");
    expect(svg).toContain("PIPE SQUARE TO A TURNED UNIT");
    expect(svg).toMatch(/nominal\s+pipe\s+diameter/);
    expect(svg.length).toBeGreaterThan(2000);
  });
});
