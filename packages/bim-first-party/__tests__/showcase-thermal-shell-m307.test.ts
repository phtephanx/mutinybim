/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
/**
 * Showcase M-307: a linked model's walls, windows and rooms drawn as native
 * analytical stand-ins, the way `building.thermalShellFromLink` draws them.
 * The rooms close, every stand-in names the linked GlobalIds it came from,
 * and the post inside a stand-in wall is no clash while the same post in a
 * real wall is. No space is placed: the wing joins none of the Showcase
 * building's loads, energy model, lighting checks or schedules.
 */
import { ANALYTICAL_STAND_IN_KEY, analyticalSourceOf, buildSheetSceneFor, executeCommand, isAnalyticalStandIn, sheetProof, validateModel, withUpgradePolicy, type ModelState, type Wall } from "@permitzip/bim-kernel";
import { LintEngine, DEFAULT_LINT_CONFIG } from "@permitzip/bim-lint";
import { createShowcaseDemoModel } from "../src/seed";
import { THERMAL_SHELL_LINK, THERMAL_SHELL_LINKED_ROOMS, THERMAL_SHELL_POST, THERMAL_SHELL_SHEET, THERMAL_SHELL_X0, THERMAL_SHELL_Y0, showcaseThermalShellPlan, showcaseThermalShellRooms } from "../src/seed/showcase-thermal-shell";

const model: ModelState = createShowcaseDemoModel("showcase-m307");
const mine = (id: string): boolean => id.startsWith("m307-");
const findingsOf = (m: ModelState) => {
  const engine = new LintEngine();
  engine.build(m, []);
  return engine.check({ config: { ...DEFAULT_LINT_CONFIG, ruleset: "issue" }, projectName: "Showcase" });
};
const findings = findingsOf(model);

it("draws the linked walls as six stand-in walls that close three rooms", () => {
  const plan = showcaseThermalShellPlan();
  expect(plan.openEnds).toEqual([]);
  expect(plan.droppedWalls.map((d) => `${d.globalId}: ${d.reason}`)).toEqual(["m307-w-furring: thin", "m307-w-parapet: other_level"]);
  expect(plan.droppedOpenings.map((d) => `${d.globalId}: ${d.reason}`)).toEqual(["m307-door-101: interior"]);
  expect(plan.merged.map((m) => [...m.sources].sort())).toEqual([["m307-w-south", "m307-w-south-facing"]]);

  const walls = Object.values(model.elements).filter((el): el is Wall => el.kind === "wall" && mine(el.id));
  expect(walls).toHaveLength(6);
  for (const w of walls) {
    expect(isAnalyticalStandIn(w)).toBe(true);
    expect(analyticalSourceOf(w)?.linkedModelId).toBe(THERMAL_SHELL_LINK);
    expect(analyticalSourceOf(w)?.globalIds.length).toBeGreaterThan(0);
  }
  const openings = Object.values(model.elements).filter((el) => el.kind === "opening" && mine(el.id));
  expect(openings.map((o) => analyticalSourceOf(o)?.globalIds[0]).sort()).toEqual(["m307-win-100", "m307-win-101", "m307-win-102"]);
});

it("closes one room per linked room, and places no space in the Showcase", () => {
  const rooms = showcaseThermalShellRooms(model);
  expect(rooms.map((r) => `${r.number} ${r.name} <- ${r.globalId}`)).toEqual(THERMAL_SHELL_LINKED_ROOMS.map((r) => `${r.number} ${r.name} <- ${r.globalId}`).sort());
  // 12 m by 8 m, less the walls: the rooms hold most of the 96 m².
  const area = rooms.reduce((sum, r) => sum + r.areaM2, 0);
  expect(area).toBeGreaterThan(85);
  expect(area).toBeLessThan(96);
  // A space in each would join the building's loads, energy model and lighting checks.
  const inside = (p: { x: number; y: number }) => p.x > THERMAL_SHELL_X0 - 500 && p.x < THERMAL_SHELL_X0 + 12500 && p.y > THERMAL_SHELL_Y0 - 500 && p.y < THERMAL_SHELL_Y0 + 8500;
  const spaces = Object.values(model.elements).filter((el) => el.kind === "space" && (el.bounds.kind === "outline" || el.bounds.kind === "bounded") && el.bounds.outline.some(inside));
  expect(spaces.map((el) => el.id)).toEqual([]);
});

it("reports no clash for the post inside the stand-in wall; the same wall as a real wall clashes", () => {
  const clashes = (m: ModelState) => findingsOf(m).filter((f) => f.rule.startsWith("clash") && f.elementIds.some(mine));
  expect(findings.filter((f) => f.rule.startsWith("clash") && f.elementIds.some(mine))).toEqual([]);

  const host = Object.values(model.elements).find((el) => el.kind === "wall" && mine(el.id) && analyticalSourceOf(el)?.globalIds.includes("m307-w-commons"));
  if (!host) throw new Error("the commons stand-in wall is missing");
  const real = withUpgradePolicy(() => true, () => executeCommand(model, { type: "set_element_values", elementIds: [host.id], values: { [ANALYTICAL_STAND_IN_KEY]: null } }));
  if (!real.ok) throw new Error(real.error.message);
  const hard = clashes(real.model).filter((f) => f.rule === "clash-hard");
  expect(hard.map((f) => [...f.elementIds].sort())).toEqual([[THERMAL_SHELL_POST, host.id].sort()]);
});

it("holds the plan, the section and the note on M-307, its labels clear", () => {
  const scene = JSON.stringify(buildSheetSceneFor(model, THERMAL_SHELL_SHEET, { projectName: "Showcase" }));
  for (const text of ["M-307", "THERMAL SHELL FROM A LINKED MODEL", "building.thermalShellFromLink", "analytical.stand_in", "TS-101 CLASSROOM", "TS-100 COMMONS", "SECTION THROUGH THE STAND-IN SHELL", "TS-W1"]) expect(scene).toContain(text);
  // The linked rows drawn dashed over the stand-ins: every linked wall on the floor, every linked door and window.
  const linked = Object.keys(model.elements).filter((id) => id.startsWith("link-m307-"));
  expect(linked).toHaveLength(8 + 4);
  expect(sheetProof(model, THERMAL_SHELL_SHEET, { labelsOnly: true }).findings.filter((f) => f.kind === "collision")).toEqual([]);
});

it("adds no model problems: no finding of its own, and nothing invalid", () => {
  const m307 = (ids: readonly string[]) => ids.some((id) => mine(id) || id === THERMAL_SHELL_SHEET);
  const own = findings.filter((f) => m307(f.elementIds));
  // One finding lists every ground slab in the Showcase; the stand-in floor joins that list.
  const alone = own.filter((f) => f.elementIds.every((id) => mine(id) || id === THERMAL_SHELL_SHEET));
  expect(alone.map((f) => `${f.severity} ${f.rule}: ${f.message}`)).toEqual([]);
  expect(own.filter((f) => !alone.includes(f)).map((f) => f.rule)).toEqual(["civil.setback_encroachment"]);
  expect(validateModel(model).filter((i) => m307(i.elementIds ?? []))).toEqual([]);
});

it("sits clear of the rest of the Showcase", () => {
  const near = (p: { x: number; y: number } | undefined) => !!p && typeof p.x === "number" && p.x > THERMAL_SHELL_X0 - 3000 && p.x < THERMAL_SHELL_X0 + 15000 && p.y > THERMAL_SHELL_Y0 - 3000 && p.y < THERMAL_SHELL_Y0 + 11000;
  const others = Object.values(model.elements).filter((el) => {
    if (mine(el.id)) return false;
    const r = el as { position?: { x: number; y: number }; outline?: readonly { x: number; y: number }[]; start?: { x: number; y: number }; end?: { x: number; y: number } };
    return [r.position, r.start, r.end, ...(r.outline ?? [])].some(near);
  });
  expect(others.map((el) => el.id)).toEqual([]);
});
