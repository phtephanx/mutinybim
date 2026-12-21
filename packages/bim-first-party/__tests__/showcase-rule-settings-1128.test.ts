/**
 * @jest-environment node
 *
 * The Showcase keeps its own check rule settings in the model (#1128): the
 * "Project" lint_settings record raises the stale-detail check to an error
 * and sets one declared parameter, every check of the Showcase runs with
 * them without being told, and sheet G-027 prints what the record holds.
 */
import { LINT_SETTINGS_FIRM_ID, LINT_SETTINGS_PROJECT_ID, type ModelState } from "@permitzip/bim-kernel";
import { withModelStatePacks } from "@permitzip/bim-kernel/packs";
import { ALL_RULES, DEFAULT_LINT_CONFIG, LintEngine, activeLintRules, effectiveLintConfig, inspectLintRules, ruleSettingSources, storedRuleOverrides } from "@permitzip/bim-lint";
import { SHOWCASE_RULE_SETTINGS, createShowcaseDemoModel } from "../src/seed/showcase";

const STALE = "linked-detail-stale";
const DRIFT = "equipment-requirements-drift";

function check(model: ModelState) {
  return withModelStatePacks(model, () => {
    const engine = new LintEngine();
    engine.build(model, []);
    return engine.check({ config: { ...DEFAULT_LINT_CONFIG, ruleset: "documents" } });
  });
}

describe("Showcase: project check rule settings (#1128)", () => {
  const model = createShowcaseDemoModel();

  it("keeps the project's settings as one record in the model, and no firm record", () => {
    expect(model.elements[LINT_SETTINGS_PROJECT_ID]).toMatchObject({ kind: "service_catalog", entry: { type: "lint_settings", name: "Project", rules: SHOWCASE_RULE_SETTINGS } });
    expect(model.elements[LINT_SETTINGS_FIRM_ID]).toBeUndefined();
    expect(storedRuleOverrides(model)).toEqual({ firm: {}, project: SHOWCASE_RULE_SETTINGS });
  });

  it("a check with default settings reports the stale detail as an error; without the record it is the shipped warning", () => {
    const stale = check(model).filter((f) => f.rule === STALE);
    expect(stale).toEqual([expect.objectContaining({ severity: "error", elementIds: expect.arrayContaining(["view-detail-wh-assembly"]) })]);

    // Control: the same model without the project's record.
    const { [LINT_SETTINGS_PROJECT_ID]: _record, ...elements } = model.elements;
    const plain = check({ ...model, elements });
    expect(plain.filter((f) => f.rule === STALE)).toEqual([expect.objectContaining({ severity: "warning", elementIds: stale[0]?.elementIds })]);
    // Nothing else moved: the project's settings change that one finding's severity.
    const key = (f: { id: string; severity: string }) => `${f.id}|${f.severity}`;
    const changed = check(model).map(key).filter((k) => !new Set(plain.map(key)).has(k));
    expect(changed).toEqual([`${stale[0]?.id}|error`]);
  });

  it("the rule list shows the project's values against the shipped defaults", () => {
    const entries = withModelStatePacks(model, () =>
      inspectLintRules(activeLintRules(), effectiveLintConfig(model, DEFAULT_LINT_CONFIG), new Set(ALL_RULES.map((r) => r.id)), ruleSettingSources(model, DEFAULT_LINT_CONFIG)));
    expect(entries.filter((e) => e.setBy).map((e) => e.id).sort()).toEqual([DRIFT, STALE]);
    expect(entries.find((e) => e.id === STALE)).toMatchObject({ defaultSeverity: "warning", severity: "error", setBy: ["project"] });
    expect(entries.find((e) => e.id === DRIFT)?.parameters.find((p) => p.name === "numericRelativeTolerance")).toMatchObject({ default: 1e-4, value: 0.02, overridden: true });
  });

  it("sheet G-027 prints the settings the record holds", () => {
    const sheet = model.elements["sheet-g027-rules"];
    expect(sheet).toMatchObject({ kind: "sheet", number: "G-027", title: "CHECK RULE SETTINGS" });
    const note = model.elements["note-g027-rules"];
    const text = JSON.stringify(note);
    expect(text).toContain("linked-detail-stale: severity error");
    expect(text).toContain("equipment-requirements-drift: numericRelativeTolerance = 0.02");
    expect(text).toContain("checks.configureRules");
    expect(text).toContain("SERVICE CHASE");
    expect(text).toContain("Fits   •   Hypothetical walls");
    expect(text).toContain("service-chase script example");
    expect(text).toContain("WET WALL");
    expect(text).toMatch(/dcw-main-s\d+\s+•\s+Review route\s+•\s+Sample allowance of 5 mm/);
    expect(text).toContain("Review fittings and framing separately.");
  });
});
