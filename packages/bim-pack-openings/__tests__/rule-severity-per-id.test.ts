/**
 * One severity per rule id, across every add-on (idea #379 in Mike's idea bank).
 *
 * A person accepts a finding by its id, and the id is the rule, the elements
 * and the subject: never the severity. So a rule that says "warning" about a
 * door today and "error" about the same door tomorrow keeps the same id, and
 * the earlier acceptance of the warning hides the error. A softer claim must
 * have its own rule id (the Openings add-on splits its rules this way).
 *
 * This test runs every lint rule of every add-on (first-party and Openings)
 * on the Showcase, with Openings selected, and checks that each finding has
 * the severity its rule declares. The rules below already emit two
 * severities under one id (found by reading them); the list may only shrink.
 */
import { DEFAULT_LINT_CONFIG, LINT_RULE_POINT, LintEngine, type Finding, type RuleDef } from "@permitzip/bim-lint";
import { PackSet, withPackSet } from "@permitzip/bim-pack";
import { addOnPack as openingsPack } from "../src";
import { FIRST_PARTY_ADDONS } from "@permitzip/bim-first-party";
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { apply, emptyModel, level } from "./helpers/model";

/**
 * Rules that emit two severities under one finding id today. Each needs a
 * second rule id for its softer (or harder) claim; until then an accepted
 * warning can hide a later error. Remove a line when its rule is split.
 */
const KNOWN_TWO_SEVERITY_RULES: Readonly<Record<string, string>> = {
  "clearance-intrusion": "bim-lint rules/packs/spatial.ts: error inside a hard clearance zone, warning inside a soft one, same pair",
  "part-draws-nothing": "bim-lint rules/packs/systems.ts: warning with a plan symbol, error without, same part",
  "question-anchor-gone": "bim-lint rules/packs/questions.ts: warning when nothing is left, info when some anchors remain, same question",
  "equipment-requirements-drift": "bim-lint rules/packs/requirements.ts: error or warning by the worst drift, same part",
  "ocpd-ignitable-material": "bim-pack-electrical lint/electrical.ts: error in the space, warning next to it, same pair",
  "sewer-walk": "bim-pack-plumbing lint/drainage.ts: info, warning or error by the walk's finding code, same elements",
};


function everyRule(set: PackSet): readonly RuleDef[] {
  return withPackSet(set, () => set.items(LINT_RULE_POINT));
}

interface Seen {
  readonly rule: string;
  readonly declared: string;
  readonly emitted: string;
  readonly findingId: string;
}

/** Each rule wrapped so every finding it emits is compared with the severity its own rule id declares. */
function watched(rules: readonly RuleDef[], seen: Seen[]): readonly RuleDef[] {
  const declared = new Map(rules.map((r) => [r.id, r.severity] as const));
  return rules.map((rule) => ({
    ...rule,
    run: (ctx, el) =>
      rule.run(
        {
          ...ctx,
          emit: (f) => {
            const want = declared.get(f.rule) ?? rule.severity;
            if (f.severity !== want) seen.push({ rule: f.rule, declared: want, emitted: f.severity, findingId: `${f.rule}:${[...f.elementIds].sort().join("|")}` });
            ctx.emit(f);
          },
        },
        el,
      ),
  }));
}

describe("one severity per lint rule id", () => {
  const set = PackSet.create([...FIRST_PARTY_ADDONS, openingsPack]);
  const rules = everyRule(set);

  it("sees the rules of every add-on, Openings included", () => {
    const packs = new Set(rules.map((r) => r.id.split(".")[0]));
    expect(rules.length).toBeGreaterThan(100);
    expect(packs.has("openings")).toBe(true);
    expect(packs.has("civil")).toBe(true);
    expect(rules.some((r) => r.id === "clash-hard")).toBe(true);
  });

  it("gives each rule id one declared severity", () => {
    const byId = new Map<string, Set<string>>();
    for (const r of rules) byId.set(r.id, (byId.get(r.id) ?? new Set()).add(r.severity));
    const twice = [...byId].filter(([, s]) => s.size > 1).map(([id]) => id);
    expect(twice).toEqual([]);
  });

  it("keeps the list of known two-severity rules to rules that still exist", () => {
    const ids = new Set(rules.map((r) => r.id));
    expect(Object.keys(KNOWN_TWO_SEVERITY_RULES).filter((id) => !ids.has(id))).toEqual([]);
  });

  it("on the Showcase with Openings, every finding has the severity its rule declares", () => {
    const seen: Seen[] = [];
    const findings: Finding[] = withPackSet(set, () => {
      const model = createShowcaseDemoModel("severity-per-id", { optIn: [openingsPack] });
      const engine = new LintEngine(watched(rules, seen));
      engine.build(model);
      return engine.check({ config: { ...DEFAULT_LINT_CONFIG, ruleset: "issue" } });
    });
    expect(findings.length).toBeGreaterThan(0);
    const unexpected = seen.filter((s) => KNOWN_TWO_SEVERITY_RULES[s.rule] === undefined);
    expect(unexpected).toEqual([]);
    // And so no finding id is shared by two severities in one run.
    const byId = new Map<string, Set<string>>();
    for (const f of findings) byId.set(f.id, (byId.get(f.id) ?? new Set()).add(f.severity));
    expect([...byId].filter(([, s]) => s.size > 1)).toEqual([]);
  });

  it("would catch a rule that softens a claim under its own id", () => {
    const seen: Seen[] = [];
    const base = rules.find((r) => r.id === "clash-hard")!;
    const softening: RuleDef = { ...base, id: "zz-softens", run: (ctx, el) => ctx.emit({ rule: "zz-softens", severity: "warning", elementIds: [el.id], at: { level: "L1", x_ft: 0, y_ft: 0, z_ft: 0 }, message: "softer claim" }) };
    // One duct is enough: the made-up rule speaks once for each element of its kinds, so a second Showcase would only cost time.
    const duct = { type: "route_run", idPrefix: "duct", levelId: "L1", domain: "duct", size: { shape: "rect", width: 500, height: 300 }, elevationMm: 2700, system: { id: "sys-sa", kind: "supply_air", name: "Supply Air 1" }, points: [{ x: 0, y: 0 }, { x: 3000, y: 0 }] };
    const model = apply(set, emptyModel("severity-per-id-probe"), [level, duct]);
    const findings = withPackSet(set, () => {
      const engine = new LintEngine(watched([softening], seen));
      engine.build(model);
      return engine.check({ config: { ...DEFAULT_LINT_CONFIG, ruleset: "issue" } });
    });
    expect(findings.map((f) => [f.rule, f.severity])).toEqual([["zz-softens", "warning"]]);
    expect(seen).toEqual([expect.objectContaining({ rule: "zz-softens", declared: "error", emitted: "warning" })]);
  });
});
