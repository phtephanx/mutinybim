/** @jest-environment node */
import { executeCommand, sheetProof, type Command } from "@permitzip/bim-kernel";
import { LintEngine, DEFAULT_LINT_CONFIG } from "@permitzip/bim-lint";
import { createShowcaseDemoModel } from "../src/seed";
import { SHOWCASE_RECEIVING_HALL } from "../src/seed/showcase-receiving-hall";

it("prints G-059 and clears one real hard clash with each Receiving Hall edit", () => {
  const { ids, sheetId } = SHOWCASE_RECEIVING_HALL;
  let model = createShowcaseDemoModel("showcase-review");
  expect(sheetProof(model, sheetId, { projectName: "MutinyBIM Showcase" }).findings).toEqual([]);
  const lint = new LintEngine();
  const blockers = () => {
    lint.build(model);
    const findings = lint.check({ config: DEFAULT_LINT_CONFIG, onlyRules: ["clash-hard"], ids: [ids.load] });
    return findings.filter(f => f.elementIds.includes(ids.load))
      .flatMap(f => f.elementIds.filter(id => id !== ids.load)).sort();
  };
  const move = (command: Command) => {
    const result = executeCommand(model, command);
    if (!result.ok) throw new Error(result.error.message);
    model = result.model;
  };
  expect(blockers()).toEqual([ids.bollard, ids.duct, ids.guide]);
  move({ type: "move_elements", ids: [ids.bollard], delta: { x: 1050, y: 0 } });
  expect(blockers()).toEqual([ids.duct, ids.guide]);
  move({ type: "move_elements", ids: [ids.guide], delta: { x: -720, y: 0 } });
  expect(blockers()).toEqual([ids.duct]);
  move({ type: "move_elements", ids: [ids.duct], delta: { x: 0, y: 0 }, dzMm: 650 });
  expect(blockers()).toEqual([]);
});
