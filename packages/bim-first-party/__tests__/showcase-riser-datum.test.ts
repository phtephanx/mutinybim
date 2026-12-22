/**
 * @jest-environment node
 *
 * Showcase M-204 (#1251): a supply riser on Level 1 rises through the L1
 * Ceiling datum and Level 2. It is cut at Level 2 only, so it runs through
 * the datum as one piece, and an 8" branch is tapped 6" above the datum line.
 */
import { buildSheetSceneFor, levelElevationOf, sheetProof, validateModel, type ModelState, type RunFitting, type RunSegment } from "@permitzip/bim-kernel";
import { openScheduleWithFallback } from "@permitzip/bim-kernel/schedules";
import { checkRouteLegs } from "@permitzip/bim-kernel/rated-routes";
import { createShowcaseDemoModel } from "../src/seed";
import {
  RISER_BRANCH_SECTION,
  RISER_DATUM_BRANCH,
  RISER_DATUM_ELEVATION,
  RISER_DATUM_LEVEL,
  RISER_DATUM_PLAN,
  RISER_DATUM_PREFIX,
  RISER_DATUM_SHEET,
  RISER_DATUM_SYSTEM,
  RISER_DATUM_TAP_ABOVE_MM,
} from "../src/seed/showcase-riser-datum";

describe("Showcase M-204: a supply riser through a datum level", () => {
  let m: ModelState;
  beforeAll(() => {
    m = createShowcaseDemoModel();
  });

  const ours = () => Object.values(m.elements).filter((el): el is RunSegment => el.kind === "run_segment" && el.id.startsWith(`${RISER_DATUM_PREFIX}-`));
  const plumb = (s: RunSegment) => Math.abs(s.start.x - s.end.x) < 1 && Math.abs(s.start.y - s.end.y) < 1 && Math.abs(s.start.z - s.end.z) > 1;

  it("the riser is cut at Level 2 only: one piece through the L1 Ceiling datum, each filed under its story", () => {
    const risers = ours().filter(plumb).sort((a, b) => Math.min(a.start.z, a.end.z) - Math.min(b.start.z, b.end.z));
    expect(risers.map((s) => s.partition?.level)).toEqual(["Level 1", "Level 2"]);
    const datum = levelElevationOf(m.elements, RISER_DATUM_LEVEL);
    const [low] = risers;
    expect(Math.min(low!.start.z, low!.end.z)).toBeLessThan(datum);
    expect(Math.max(low!.start.z, low!.end.z)).toBeCloseTo(levelElevationOf(m.elements, "L2"), 0);
  });

  it("the branch is tapped 6\" above the datum, on the piece through it", () => {
    const low = m.elements[`${RISER_DATUM_PREFIX}-s2`];
    if (low?.kind !== "run_segment") throw new Error("riser piece");
    const tap = Object.values(m.elements).find((el): el is RunFitting => el.kind === "run_fitting" && el.host?.segmentId === low.id);
    expect(tap).toBeDefined();
    expect(low.start.z + tap!.host!.s).toBeCloseTo(levelElevationOf(m.elements, RISER_DATUM_LEVEL) + RISER_DATUM_TAP_ABOVE_MM, 0);
    expect(m.elements[`${RISER_DATUM_BRANCH}-s1`]).toMatchObject({
      kind: "run_segment", levelId: RISER_DATUM_LEVEL, links: { start: { elementId: "m204-tap-1-s1" } },
    });
  });

  it("only the barrier at the ceiling datum intersects the supply branch", () => {
    const [tap, branch] = checkRouteLegs(m, ["m204-tap-1-s1", `${RISER_DATUM_BRANCH}-s1`]);
    expect(tap?.refused).toBeUndefined();
    expect(branch?.refused).toBeUndefined();
    expect(tap?.hits.map(hit => hit.hostId)).toEqual(["m204-barrier"]);
    expect(branch?.hits).toEqual([]);
  });

  it("prints the branch across both wall stations in a separate west elevation", () => {
    const view = m.elements[RISER_BRANCH_SECTION];
    if (view?.kind !== "view" || !view.props?.section) throw new Error("missing west elevation");
    const { start, end } = view.props.section;
    const branch = m.elements[`${RISER_DATUM_BRANCH}-s1`];
    if (branch?.kind !== "run_segment") throw new Error("missing supply branch");
    expect(start.x).toBe(end.x);
    expect(start.y).toBeLessThan(branch.start.y);
    expect(end.y).toBeGreaterThan(branch.end.y);
    const options = { projectName: "Showcase" };
    const page = buildSheetSceneFor(m, RISER_DATUM_SHEET, options);
    expect(page.primitives.some(p => p.kind === "text" && /branch at rated walls/i.test(p.text))).toBe(true);
    expect(sheetProof(m, RISER_DATUM_SHEET, options).findings).toEqual([]);
  });

  it("keeps both walls and both branch legs on M-204 and out of the building inventory", () => {
    const walls = ["m204-barrier", "m204-low-wall"];
    const legs = ["m204-tap-1-s1", `${RISER_DATUM_BRANCH}-s1`];
    const group = "group-m204-riser-datum";
    for (const id of walls) expect(m.elements[id]).toMatchObject({ kind: "wall", groupId: group });
    for (const id of legs) expect(m.elements[id]).toMatchObject({ kind: "run_segment", groupId: group });
    const section = m.elements[RISER_BRANCH_SECTION];
    expect(section?.kind === "view" && section.props?.groupDisplay?.[group]).toBe("show");
    for (const id of ["view-sched-walls", "view-sched-campus-takeoff", "view-quantity-handoff"]) {
      const view = m.elements[id];
      if (view?.kind !== "view" || !view.props?.scheduleV2) throw new Error("Missing schedule " + id);
      const rows = openScheduleWithFallback(m, view.props.scheduleV2, { viewId: id, revision: m.revision }).rows();
      const ids = rows.rowElementIds?.flat() ?? rows.elementIds;
      expect(ids.length).toBeGreaterThan(0);
      expect(ids.filter(id => m.elements[id]?.groupId === group)).toEqual([]);
    }
    expect(sheetProof(m, "sheet-a103").counts.viewport_overhang).toBe(0);
  });

  it("keeps the isolated riser off the two building air schematics", () => {
    for (const id of ["view-diag-air", "view-diag-hvac-system"]) {
      const view = m.elements[id];
      expect(view?.kind === "view" && view.props?.diagram?.hints?.hidden).toContain(RISER_DATUM_SYSTEM);
    }
  });

  it("raises no issue on the demo's runs, and has its sheet and views", () => {
    const ids = new Set(Object.values(m.elements).filter((el) => el.id.startsWith("m204-")).map((el) => el.id));
    expect(validateModel(m).filter((issue) => issue.elementIds.some((id) => ids.has(id)))).toEqual([]);
    expect(m.elements[RISER_DATUM_SHEET]?.kind).toBe("sheet");
    expect(m.elements[RISER_DATUM_PLAN]?.kind).toBe("view");
    expect(m.elements[RISER_DATUM_ELEVATION]?.kind).toBe("view");
  });
});
