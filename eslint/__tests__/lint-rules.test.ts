/** @jest-environment node */
// @mutinybim-bare-kernel
import { Linter } from "eslint";
import config from "../../eslint.config.mjs";

const RULE = "permitzip-mutinybim-lint-rules/no-silent-catch";
const linter = new Linter();

/** How often the repo's own lint setup reports `source`, as if it were in `filename`. */
function reports(source: string, filename = "packages/bim-lint/src/rules/packs/new-rule.ts"): number {
  const messages = linter.verify(source, config as Linter.Config[], { filename });
  expect(messages.filter((m) => m.fatal)).toEqual([]);
  return messages.filter((m) => m.ruleId === RULE).length;
}
const rule = (caught: string, param = " (err)") => `const run = (ctx, el) => { let proof; try { proof = read(el); } catch${param} { ${caught} } if (proof.bad) ctx.emit({}); };`;
const inLoop = (caught: string) => `{ try { read(el); } catch (err) { ${caught} } }`;
const REPORT = `emitNotChecked(ctx, "new-rule", el.id, "Sheet not checked", err);`;

// What the document checks did in a catch before #1915.
it.each([
  ["empty-schedule-on-sheet", `console.error("[bim-lint] a schedule could not be evaluated", { viewId: el.id, err }); return;`],
  ["title-field-not-printing", `console.error("[bim-lint] a sheet's title block could not be drawn", { sheetId: el.id, err }); return;`],
  ["labels-collide-on-sheet", `console.error("[bim-lint] a sheet could not be proofed for label collisions", { sheetId: el.id, err }); return;`],
])("reports %s before #1915", (_, caught) => expect(reports(rule(caught))).toBe(1));

it.each([
  ["an empty catch", rule("", "")],
  ["a comment that gives no reason", rule("// not skipped:\n return;")],
  ["a comment that doesn't say nothing was skipped", rule("// Nothing to compare against.\n return;")],
  ["a reason beside the catch, not in it", `// not skipped: this is about something else\n${rule("return;")}`],
  ["a report on one path only", rule(`if (err instanceof RangeError) { ${REPORT} } return;`)],
  ["a silent path before the report", rule(`if (err instanceof RangeError) return; ${REPORT}`)],
  ["a silent path before a throw", rule("if (err instanceof RangeError) return; throw err;")],
  ["a silent path in a switch", rule(`switch (err.code) { case "missing": return; } throw err;`)],
  ["a switch that skips to the next element", `for (const el of all) ${inLoop(`switch (err.code) { case "missing": continue; } throw err;`)}`],
  ["a switch with no default", rule(`switch (err.code) { case "missing": ${REPORT} return; }`)],
  ["a case that breaks before the report", rule(`switch (err.code) { case "a": break; default: throw err; }`)],
  ["a silent way out after a possible break", rule(`switch (err.code) { default: if (err.a) break; return; } throw err;`)],
  ["a continue", `for (const el of all) ${inLoop("continue;")}`],
  ["a return in a loop", rule("for (const x of all) { if (x) return; } throw err;")],
  ["a return in a try inside it", rule("try { retry(); return; } finally { done(); } throw err;")],
  ["a reason that belongs to a catch inside it", rule("try { retry(); } catch { // not skipped: the first answer is still good\n } return;")],
  ["a report that only a nested function makes", rule(`later(() => { ${REPORT} });`)],
])("reports %s", (_, source) => expect(reports(source)).toBe(1));

it.each([
  ["a report, then carrying on", rule(`console.error("failed", err); ${REPORT} return;`)],
  ["a throw", rule("throw err;")],
  ["a report on both paths", rule(`if (err instanceof RangeError) { ${REPORT} return; } throw err;`)],
  ["a switch that reports or throws in every case", rule(`switch (err.code) { case "missing": case "gone": ${REPORT} return; default: throw err; }`)],
  ["a loop that ends before a throw", rule("for (const x of all) { if (x) break; else continue; } throw err;")],
  ["a try inside it, then a throw", rule("try { note(); } catch { // not skipped: the note is only for the log\n } throw err;")],
  ["a short reason", rule("// not skipped: retried\n")],
  ["a switch that runs on to a throw", rule(`switch (err.code) { case "missing": note(() => { return 1; }); break; } throw err;`)],
  ["a written reason", rule("// not skipped: the pair is kept and reported as unverified\n", "")],
])("allows %s", (_, source) => expect(reports(source)).toBe(0));

it("reads an add-on's files that use the lint package, and nothing else in it", () => {
  const silent = rule("return;");
  const addOn = "packages/bim-pack-plumbing/src/lint/new-rule.ts";
  expect(reports(`import { clip } from "@permitzip/bim-lint";\n${silent}`, addOn)).toBe(1);
  expect(reports(`import type { RuleContext } from "@permitzip/bim-pack/runtime";\n${silent}`, addOn)).toBe(1);
  expect(reports(`import { z } from "zod";\n${silent}`, addOn)).toBe(0);
  expect(reports(silent, "packages/bim-lint/__tests__/new-rule.test.ts")).toBe(0);
});

it.each([
  ["an exemption in a callback", rule("later(() => { // not skipped: the callback retries\n }); return;")],
  ["a locally shadowed helper", rule(`const emitNotChecked = () => {}; ${REPORT}`)],
  ["a throw suppressed by finally", rule("try { throw err; } finally { return; }")],
  ["a conditional report in finally", rule(`try { return; } finally { if (err) ${REPORT} }`)],
])("still reports %s", (_, source) => expect(reports(source)).toBe(1));

it.each([
  ["a report in finally", rule(`try { retry(); return; } finally { ${REPORT} }`)],
  ["a throw in finally", rule("try { retry(); } finally { throw err; }")],
  ["a report before a final return", rule(`try { ${REPORT} } finally { return; }`)],
  ["a report in a loop that runs at least once", rule(`do { ${REPORT} } while (more);`)],
])("accepts %s", (_, source) => expect(reports(source)).toBe(0));

it("checks registration through the pack runtime and follows renamed and namespaced helpers", () => {
  const addOn = "packages/bim-pack-plumbing/src/rules.ts";
  expect(reports(`import { LINT_RULE_POINT } from "@permitzip/bim-pack/runtime"; ${rule("return;")}`, addOn)).toBe(1);
  expect(reports(`import * as pack from "@permitzip/bim-pack/runtime"; register(pack.LINT_RULE_POINT); ${rule("return;")}`, addOn)).toBe(1);
  expect(reports(`import type { RuleDef } from "./placement"; ${rule("return;")}`, addOn)).toBe(0);
  expect(reports(`import { emitNotChecked as report } from "@permitzip/bim-pack/runtime"; ${rule(REPORT.replace("emitNotChecked", "report"))}`, addOn)).toBe(0);
  expect(reports(`import * as lint from "@permitzip/bim-lint"; ${rule("lint." + REPORT)}`, addOn)).toBe(0);
});
