/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
/**
 * Showcase G-911: two pergola frames of one type and a cornice 100 mm under
 * the first frame's beam. As seeded nothing clashes; lowering the type's beam
 * puts PG-1 in the cornice. (examples-run.test.ts runs the
 * type-edit-touches-instances example on it: its touched-scope check reads
 * both frames to find that clash.)
 */
import { buildSheetSceneFor, executeCommand, sheetProof, validateModel, withUpgradePolicy, type Command, type ModelState, type PartTypeElement } from "@permitzip/bim-kernel";
import { LintEngine, DEFAULT_LINT_CONFIG } from "@permitzip/bim-lint";
import { createShowcaseDemoModel } from "../src/seed";
import {
  TYPE_EDIT_REACH_CORNICE, TYPE_EDIT_REACH_PERGOLA_TYPE, TYPE_EDIT_REACH_PG1, TYPE_EDIT_REACH_PG2, TYPE_EDIT_REACH_SHEET,
  TYPE_EDIT_REACH_X0, TYPE_EDIT_REACH_Y0,
} from "../src/seed/showcase-type-edit-reach";

const model: ModelState = createShowcaseDemoModel("showcase-g911");
const g911 = (ids: readonly string[]) => ids.some((id) => id.startsWith("g911-") || id === TYPE_EDIT_REACH_SHEET);

it("places both frames from the one type, with the cornice over PG-1", () => {
  for (const id of [TYPE_EDIT_REACH_PG1, TYPE_EDIT_REACH_PG2]) expect(model.elements[id]).toMatchObject({ kind: "part", typeId: TYPE_EDIT_REACH_PERGOLA_TYPE });
  expect(model.elements[TYPE_EDIT_REACH_CORNICE]).toMatchObject({ kind: "part", mark: "CR-1" });
});

it("adds no model problems: no lint finding on any G-911 element or the sheet, and nothing invalid", () => {
  const engine = new LintEngine();
  engine.build(model, []);
  const findings = engine.check({ config: { ...DEFAULT_LINT_CONFIG, ruleset: "issue" }, projectName: "Showcase" }).filter((f) => g911(f.elementIds));
  expect(findings.map((f) => `${f.rule}: ${f.message}`)).toEqual([]);
  expect(validateModel(model).filter((i) => g911(i.elementIds ?? []))).toEqual([]);
});

it("lowering the type's beam 300 mm puts PG-1's beam in the cornice and leaves PG-2 clear", () => {
  const type = model.elements[TYPE_EDIT_REACH_PERGOLA_TYPE] as PartTypeElement;
  const geometry = type.definition.geometry.map((g) => g.kind === "box" && (g.center[2] as number) > (g.size[2] as number) / 2
    ? { ...g, center: [g.center[0], g.center[1], (g.center[2] as number) - 300] as typeof g.center } : g);
  const saved = withUpgradePolicy(() => true, () => executeCommand(model, { type: "save_part_types", types: [{ typeId: type.id, definition: { ...type.definition, geometry } }] } as Command));
  if (!saved.ok) throw new Error(saved.error.message);
  expect(saved.changedIds).toEqual([TYPE_EDIT_REACH_PERGOLA_TYPE]);
  const engine = new LintEngine();
  engine.build(saved.model, []);
  const hits = engine.check({ config: { ...DEFAULT_LINT_CONFIG, ruleset: "coordination" } }).filter((f) => f.rule === "clash-hard" && g911(f.elementIds));
  expect(hits.map((f) => [...f.elementIds].sort())).toEqual([[TYPE_EDIT_REACH_CORNICE, TYPE_EDIT_REACH_PG1]]);
});

it("holds the plan, the section and the note on G-911, its labels clear", () => {
  const scene = JSON.stringify(buildSheetSceneFor(model, TYPE_EDIT_REACH_SHEET, { projectName: "Showcase" }));
  for (const text of ["G-911", "TYPE EDIT CLASH SCOPE"]) expect(scene).toContain(text);
  expect(sheetProof(model, TYPE_EDIT_REACH_SHEET, { labelsOnly: true }).findings.filter((f) => f.kind === "collision")).toEqual([]);
});

it("keeps clear of every other Showcase element", () => {
  const near = (p: { x: number; y: number } | undefined) => !!p && typeof p.x === "number" && p.x > TYPE_EDIT_REACH_X0 - 12_000 && p.x < TYPE_EDIT_REACH_X0 + 17_000 && p.y > TYPE_EDIT_REACH_Y0 - 12_000 && p.y < TYPE_EDIT_REACH_Y0 + 12_000;
  const others = Object.values(model.elements).filter((el) => {
    if (el.id.startsWith("g911-")) return false;
    const r = el as { position?: { x: number; y: number }; outline?: readonly { x: number; y: number }[]; start?: { x: number; y: number }; end?: { x: number; y: number } };
    return [r.position, r.start, r.end, ...(r.outline ?? [])].some(near);
  });
  expect(others.map((el) => el.id)).toEqual([]);
});
