// Each suite proves its own examples, whichever CI shard runs it. Install before
// first-party setup. The lazy factory also sees engines loaded after resetModules.
export function watchRuleExamples(ids) {
  const missing = new Set(ids);
  const engine = require.resolve("../../packages/bim-lint/src/engine");
  jest.doMock(engine, () => {
    const actual = jest.requireActual(engine);
    const { run } = actual.LintEngine.prototype;
    actual.LintEngine.prototype.run = function (...args) {
      const findings = run.apply(this, args);
      for (const finding of findings) {
        if (finding.subject !== "not-checked") missing.delete(finding.rule);
      }
      return findings;
    };
    return actual;
  });
  // Jest skips afterAll when every test in a file is skipped. Keep one
  // active test so disabling the last example cannot silently pass.
  test("lists a nonempty set of rule examples", () => {
    expect(ids.length).toBeGreaterThan(0);
    expect(new Set(ids).size).toBe(ids.length);
  });
  afterAll(() => {
    if (missing.size) throw new Error(
      `This suite produced no finding for ${[...missing].join(", ")}. Add a failing model here or move the rule ID to the suite that triggers it in tools/jest/rule-examples.json.`,
    );
  });
}
