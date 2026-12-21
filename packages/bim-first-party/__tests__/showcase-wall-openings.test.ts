/**
 * @jest-environment node
 *
 * Showcase M-211: an outside-air duct that ends inside a layered exterior wall
 * at a round opening made for it, and an exhaust duct through a louver
 * opening. Neither is a hard clash with the wall; each is a penetration to
 * sleeve and seal. Before the fix, the duct ending in the wall reported
 * `passes ... into wall` and asked for the opening it already had.
 */
import { buildViewScene, validateModel, type ModelState } from "@permitzip/bim-kernel";
import { DEFAULT_LINT_CONFIG, LintEngine, type Finding } from "@permitzip/bim-lint";
import { installFirstPartyAddOns } from "../src";
import { createShowcaseDemoModel } from "../src/seed";
import {
  WALL_OPENINGS_EA_DUCT,
  WALL_OPENINGS_ELEVATION,
  WALL_OPENINGS_LOUVER,
  WALL_OPENINGS_OA_DUCT,
  WALL_OPENINGS_PLAN,
  WALL_OPENINGS_PLENUM,
  WALL_OPENINGS_PLENUM_OPENING,
  WALL_OPENINGS_ROUND,
  WALL_OPENINGS_SHEET,
  WALL_OPENINGS_WALL,
} from "../src/seed/showcase-wall-openings";

describe("Showcase M-211: ducts through wall openings", () => {
  let m: ModelState;
  let found: Finding[];
  beforeAll(() => {
    installFirstPartyAddOns();
    m = createShowcaseDemoModel();
    const engine = new LintEngine();
    engine.build(m);
    found = engine.check({ config: { ...DEFAULT_LINT_CONFIG, ruleset: "issue" } }).filter((f) => f.elementIds.some((id) => id.startsWith("m211-")));
  });

  it("lists each duct as a penetration at its opening, not a hard clash with the layered wall", () => {
    expect(m.elements[WALL_OPENINGS_WALL]).toMatchObject({ kind: "wall", typeId: "type-wall-cedar" });
    expect(found.filter((f) => f.rule.startsWith("clash-"))).toEqual([]);
    const pen = found.filter((f) => f.rule === "penetration");
    for (const [prefix, mark] of [[WALL_OPENINGS_OA_DUCT, "OA-1"], [WALL_OPENINGS_EA_DUCT, "L-1"]] as const) {
      const mine = pen.filter((f) => f.elementIds.includes(`${prefix}-s1`));
      expect(mine).toHaveLength(1);
      expect(mine[0]!.elementIds).toContain(WALL_OPENINGS_WALL);
      expect(mine[0]!.message).toMatch(new RegExp(`at opening ${mark}$`));
    }
    // The unit's wall plenum (a part) seated in louver opening L-2 meets nothing in the wall.
    expect(m.elements[WALL_OPENINGS_PLENUM]).toMatchObject({ kind: "part", mark: "PTAC-1" });
    expect(m.elements[WALL_OPENINGS_PLENUM_OPENING]).toMatchObject({ kind: "opening", mark: "L-2" });
    expect(found.filter((f) => f.elementIds.includes(WALL_OPENINGS_PLENUM))).toEqual([]);
    // The outside-air duct ends inside the wall.
    const oa = m.elements[`${WALL_OPENINGS_OA_DUCT}-s1`];
    const wall = m.elements[WALL_OPENINGS_WALL];
    if (oa?.kind !== "run_segment" || wall?.kind !== "wall") throw new Error("Missing duct or wall");
    expect(Math.max(oa.start.y, oa.end.y) - wall.start.y).toBeLessThan(wall.thickness / 2);
  });

  it("puts the elevation, the plan and the note on M-211, and the demo adds no model problems", () => {
    expect(m.elements[WALL_OPENINGS_SHEET]).toMatchObject({ kind: "sheet", number: "M-211", props: { sortOrder: 413 } });
    const sheets = Object.values(m.elements).filter((e) => e.kind === "sheet");
    expect(sheets.filter((e) => e.number === "M-211" || (e.props?.discipline === "mechanical" && e.props.sortOrder === 413)).map((e) => e.id)).toEqual([WALL_OPENINGS_SHEET]);
    const viewports = Object.values(m.elements).filter((e) => e.kind === "viewport" && (e as { sheetId?: string }).sheetId === WALL_OPENINGS_SHEET);
    expect(viewports.map((v) => (v as { viewId?: string }).viewId).sort()).toEqual([WALL_OPENINGS_PLAN, WALL_OPENINGS_ELEVATION].sort());
    // Each view draws the demo: hiding its group takes the wall, openings and ducts away.
    for (const viewId of [WALL_OPENINGS_PLAN, WALL_OPENINGS_ELEVATION]) {
      const view = m.elements[viewId];
      if (view?.kind !== "view") throw new Error(`Missing ${viewId}`);
      const hidden: ModelState = { ...m, elements: { ...m.elements, [viewId]: { ...view, props: { ...view.props, groupDisplay: { "group-m211-wall-openings": "hide" } } } } };
      expect(buildViewScene(m, viewId).scene.primitives.length).toBeGreaterThan(buildViewScene(hidden, viewId).scene.primitives.length + 10);
    }
    expect(m.elements[WALL_OPENINGS_ROUND]).toMatchObject({ kind: "opening", mark: "OA-1" });
    expect(m.elements[WALL_OPENINGS_LOUVER]).toMatchObject({ kind: "opening", mark: "L-1" });
    expect(validateModel(m).filter((i) => i.elementIds?.some((id) => String(id).startsWith("m211-")))).toEqual([]);
  });
});
