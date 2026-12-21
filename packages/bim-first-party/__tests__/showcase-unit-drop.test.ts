/**
 * @jest-environment node
 *
 * Showcase sheet M-218: three synthetic units over plenum boxes, each joined
 * by a rectangular drop routed straight from the unit's bottom opening into
 * the box's top opening. No elbow says which way such a drop lies; it takes
 * its width from the openings, so its section covers them: square to the
 * model, turned 30° with its unit, and sized the other way round. The plan
 * and the section through the drops print on the sheet and the model validates.
 */
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { buildSheetSceneFor, partConnector, ringPoint, sceneToSvg, segmentRings, segmentWidthAxis, storedViewportOverhangs, validateModel, withUpgradePolicy, type PartInstance, type PartTypeElement, type RunSegment } from "@permitzip/bim-kernel";
import { UNIT_DROPS, UNIT_DROP_GROUP, UNIT_DROP_PLAN, UNIT_DROP_SECTION, UNIT_DROP_SHEET, unitDropIds } from "../src/seed/showcase-unit-drop";

const IN = 25.4;

describe("Showcase M-218: rectangular drop straight out of a unit", () => {
  const m = createShowcaseDemoModel();

  it.each(UNIT_DROPS.map((d) => [d.unit, d] as const))("%s: the drop joins the two openings directly and its section covers both", (_mark, d) => {
    const ids = unitDropIds(d.key);
    const drop = m.elements[ids.drop] as RunSegment;
    expect(drop).toMatchObject({ kind: "run_segment", groupId: UNIT_DROP_GROUP, links: { start: { elementId: ids.unit, port: "supply" }, end: { elementId: ids.box, port: "feed" } } });
    expect(drop.start.x).toBe(drop.end.x);
    expect(drop.start.y).toBe(drop.end.y);
    // Nothing is saved on the piece and no fitting joins it: only the openings say which way it lies.
    expect(drop.widthAxis).toBeUndefined();
    expect(Object.values(m.elements).filter((e) => e.kind === "run_fitting" && e.id.startsWith(`m218-drop-${d.key}`))).toEqual([]);

    const ring = segmentRings(m.elements, drop).start;
    const drawn = [0, 1, 2, 3].map((k) => ringPoint(ring, Math.PI / 4 + (k * Math.PI) / 2));
    const plan = (points: readonly { x: number; y: number }[]) => points.map((q) => `${Math.round(q.x)},${Math.round(q.y)}`).sort();
    for (const [partId, connectorId] of [[ids.unit, "supply"], [ids.box, "feed"]] as const) {
      const part = m.elements[partId] as PartInstance;
      expect(part.rotationDeg).toBe(d.turnDeg);
      const c = partConnector(part, m.elements[part.typeId] as PartTypeElement, connectorId)!;
      // The opening from the part alone: 24" along the part's own +X, 12" across, turned with the part.
      const a = (part.rotationDeg * Math.PI) / 180;
      const [ux, uy] = [Math.cos(a), Math.sin(a)];
      const opening = [[1, 1], [1, -1], [-1, -1], [-1, 1]].map(([sw, sh]) => ({ x: c.position.x + sw! * 12 * IN * ux - sh! * 6 * IN * uy, y: c.position.y + sw! * 12 * IN * uy + sh! * 6 * IN * ux }));
      expect(plan(drawn)).toEqual(plan(opening));
    }
  });

  it("A lies 24\" east-west, B turns 30° with its unit, and C, sized 12\" x 24\", lies a quarter turn from the opening's width", () => {
    const axis = (key: string) => segmentWidthAxis(m.elements, m.elements[unitDropIds(key).drop] as RunSegment);
    expect(axis("a")).toMatchObject({ x: 1, y: 0, z: 0 });
    expect(axis("b").x).toBeCloseTo(Math.cos(Math.PI / 6), 5);
    expect(axis("b").y).toBeCloseTo(Math.sin(Math.PI / 6), 5);
    expect(Math.abs(axis("c").y)).toBeCloseTo(1, 5);
    expect((m.elements[unitDropIds("c").drop] as RunSegment).size).toMatchObject({ shape: "rect", width: 12 * IN, height: 24 * IN });
  });

  it("the model holds no issue on the demo's elements", () => {
    const issues = withUpgradePolicy(() => true, () => validateModel(m)).filter((i) => i.elementIds.some((id) => id.startsWith("m218-")));
    expect(issues).toEqual([]);
  });

  it("M-218 prints the plan and the section through the drops", () => {
    expect(m.elements[UNIT_DROP_SHEET]).toMatchObject({ kind: "sheet", number: "M-218", props: { sortOrder: 420 } });
    const matching = Object.values(m.elements).filter((el) => el.kind === "sheet" && el.number === "M-218");
    expect(matching.map((el) => el.id)).toEqual([UNIT_DROP_SHEET]);
    expect(m.elements[UNIT_DROP_PLAN]).toMatchObject({ kind: "view", viewType: "floor_plan" });
    expect(m.elements[UNIT_DROP_SECTION]).toMatchObject({ kind: "view", viewType: "section" });
    expect(storedViewportOverhangs(m, ["vp-m218-unit-drop", "vp-m218-unit-drop-section"])).toEqual([]);
    const svg = sceneToSvg(buildSheetSceneFor(m, UNIT_DROP_SHEET, { projectName: "Showcase" }));
    expect(svg).toContain("RECTANGULAR DROP OUT OF A UNIT");
    expect(svg).toContain("SECTION LOOKING NORTH THROUGH THE DROPS");
    for (const d of UNIT_DROPS) expect(svg).toContain(d.unit);
    expect(svg).toContain("unit-drop-to-fitting");
  });
});
