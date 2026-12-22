/**
 * @jest-environment node
 *
 * scriptPreflight: what a run refuses before its code matters, said from the
 * source with the run's own words (the manifest defineScript checks, the
 * values a run with none uses, a Storybook note on a strict-provenance model),
 * and ctx.params, which doesn't exist.
 */
import { KIT_ENTRIES, KIT_EXAMPLE_SOURCES, KIT_RECIPES, STRICT_PROVENANCE_NOTE_WORDS, ScriptDefinitionError, checkScriptManifest, defineScript, scriptPreflight, units } from "../src/index";

const script = (params: string, body: string, extra = "") =>
  ['import { defineScript, building, units } from "@permitzip/bim-script";', "export default defineScript({", '  kind: "layout",', "  reads: { levels: true },", `  parameters: ${params},`, extra, "  run(ctx, values) {", body, "  },", "});", ""].filter((l) => l !== "").join("\n");

/** What defineScript throws for the same declaration: the run's words. */
function runWords(decl: Parameters<typeof defineScript>[0]): string {
  try {
    defineScript(decl);
  } catch (err) {
    if (err instanceof ScriptDefinitionError) return err.message;
    throw err;
  }
  throw new Error("defineScript accepted it");
}

const run = () => undefined as never;

describe("scriptPreflight: the manifest, checked from the source with defineScript's words", () => {
  it('a "string" parameter: the same words as the run, which name text and the missing label', () => {
    const found = scriptPreflight(script('{\n    name: { type: "string", default: "x" },\n  }', '    ctx.report("n", values.name);'));
    const words = runWords({ kind: "layout", reads: { levels: true }, parameters: { name: { type: "string", default: "x" } as never }, run });
    expect(found.findings).toEqual([{ line: 6, rule: "parameters", message: words }]);
    expect(words).toBe(
      "This script's manifest isn't valid: parameters.name.type is \"string\"; a parameter's type is one of quantity, number, choice, boolean, text, part_type. Use type: \"text\" for words. It also needs a label, the words a form shows (label: \"Width\").",
    );
  });

  it("choices written as plain strings: the same words as the run, which show the object form", () => {
    const found = scriptPreflight(script('{ mode: { type: "choice", label: "Mode", choices: ["a", "b"], default: "a" } }', '    ctx.report("n", values.mode);'));
    const words = runWords({ kind: "layout", reads: { levels: true }, parameters: { mode: { type: "choice", label: "Mode", choices: ["a", "b"] as never, default: "a" } }, run });
    expect(found.findings).toEqual([{ line: 5, rule: "parameters", message: words }]);
    expect(words).toContain('parameters.mode.choices.0 is "a"; each choice is an object with a value and a label: { value: "a", label: "a" }');
  });

  it("a missing label on a known type", () => {
    const found = scriptPreflight(script('{ count: { type: "number", default: 2 } }', '    ctx.report("n", values.count);'));
    expect(found.findings).toEqual([{ line: 5, rule: "parameters", message: "This script's manifest isn't valid: parameters.count.label is missing: every parameter needs a label, the words a form shows (label: \"Width\")." }]);
  });

  it("a default outside its choices or range is the run's refusal; a parameter with no default is a warning", () => {
    const bad = scriptPreflight(script('{ mode: { type: "choice", label: "Mode", choices: [{ value: "a", label: "A" }], default: "c" } }', '    ctx.report("n", values.mode);'));
    expect(bad.findings).toEqual([{ line: 5, rule: "parameters", message: "Mode (mode) must be one of a." }]);
    const low = scriptPreflight(script('{ width: { type: "quantity", kind: "length", unit: "in", label: "Width", default: units.in(2), min: units.in(6) } }', '    ctx.report("n", values.width);'));
    expect(low.findings).toEqual([{ line: 5, rule: "parameters", message: expect.stringMatching(/^Width \(width\) is 0\.0508, below the minimum 0\.152\d* \(SI\)\.$/) }]);
    const required = scriptPreflight(script('{ name: { type: "text", label: "Name" } }', '    ctx.report("n", values.name);'));
    expect(required.findings).toEqual([]);
    expect(required.warnings).toEqual([{ line: 5, rule: "parameters", message: "Name (name) needs a value: it has no default. Give it in bim_run_script's values, or give it a default.", next: 'bim_run_script values: { "name": <value> }, or a default in parameters' }]);
  });

  it("parameters written as anything but plain values are left for the run (no false finding)", () => {
    const viaVariable = ["const P = { name: { type: \"string\" } };", script("P", '    ctx.report("n", 1);')].join("\n");
    expect(scriptPreflight(viaVariable).findings).toEqual([]);
    const computed = script('{ n: { type: "number", label: "N", default: Math.max(1, 2) }, bad: { type: "text" } }', '    ctx.report("n", 1);');
    // The unreadable one is skipped; the readable one is still checked.
    expect(scriptPreflight(computed).findings.map((f) => f.message)).toEqual(["This script's manifest isn't valid: parameters.bad.label is missing: every parameter needs a label, the words a form shows (label: \"Width\")."]);
  });

  it("checkScriptManifest is what defineScript uses", () => {
    expect(checkScriptManifest({ kind: "layout", parameters: { w: { type: "quantity", kind: "length", unit: "in", label: "W", default: units.in(1) } } })).toMatchObject({ ok: true, manifest: { parameters: { w: { default: 0.0254 } } } });
    const bad = checkScriptManifest({ kind: "layout", parameters: { w: { type: "text" } } });
    expect(bad.ok).toBe(false);
    expect(runWords({ kind: "layout", parameters: { w: { type: "text" } as never }, run })).toBe(bad.ok ? "" : bad.message);
  });
});

describe("scriptPreflight: ctx.params and ctx.parameters don't exist", () => {
  it("warns with the line and the run(ctx, values) form", () => {
    const found = scriptPreflight(script('{ n: { type: "number", label: "N", default: 2 } }', '    ctx.report("n", ctx.params.n);\n    ctx.report("m", ctx.parameters);'));
    expect(found.findings).toEqual([]);
    expect(found.warnings).toEqual([
      { line: 7, rule: "parameters", message: "Line 7 reads ctx.params, which is undefined: the script context has no parameters. A script's parameter values arrive as run's second argument: run(ctx, values) { ... values.width ... }.", next: "run(ctx, values) { ... values.<name> ... }" },
      { line: 8, rule: "parameters", message: expect.stringContaining("Line 8 reads ctx.parameters, which is undefined"), next: "run(ctx, values) { ... values.<name> ... }" },
    ]);
  });

  it("leaves values.params, ctx.model.parameters and words in strings alone", () => {
    const found = scriptPreflight(script("{}", '    ctx.report("ctx.params", values.params);\n    ctx.report("p", ctx.model.parameters);'));
    expect(found.warnings).toEqual([]);
  });
});

describe("scriptPreflight: a Storybook note on a strict-provenance model", () => {
  const edits = '    ctx.edit({ type: "create_level", levelId: "level-9", name: "Level 9", elevationMm: 9000 });';
  it("an edit command with no note is the run's refusal, in its words", () => {
    const found = scriptPreflight(script("{}", edits), { strictProvenance: true });
    expect(found.findings).toEqual([{ line: 7, rule: "provenance", message: STRICT_PROVENANCE_NOTE_WORDS, next: 'ctx.note({ publicNote: "why this change was made" })' }]);
  });

  it("no finding without strict provenance, with a publicNote, a note given as a value, notes in defineScript, or a decision", () => {
    expect(scriptPreflight(script("{}", edits)).findings).toEqual([]);
    expect(scriptPreflight(script("{}", `    ctx.note({ publicNote: "Add level 9" });\n${edits}`), { strictProvenance: true }).findings).toEqual([]);
    expect(scriptPreflight(script("{}", `    const n = { publicNote: "x" };\n    ctx.note(n);\n${edits}`), { strictProvenance: true }).findings).toEqual([]);
    expect(scriptPreflight(script("{}", edits, '  notes: { publicNote: "Add level 9" },'), { strictProvenance: true }).findings).toEqual([]);
    expect(scriptPreflight(script("{}", `    ctx.decisions.record({ subject: { kind: "model" }, key: "k", title: "t", value: "v" });\n${edits}`), { strictProvenance: true }).findings).toEqual([]);
  });

  it("a privateNote alone doesn't count, as in the run", () => {
    const found = scriptPreflight(script("{}", `    ctx.note({ privateNote: "QA" });\n${edits}`), { strictProvenance: true });
    expect(found.findings.map((f) => f.message)).toEqual([STRICT_PROVENANCE_NOTE_WORDS]);
  });

  it("a kit call that may only read is a warning, never a refusal; a part script and a report-only script say nothing", () => {
    const kit = scriptPreflight(script("{}", '    building.level(ctx, { name: "L9", elevation: units.ft(30) });'), { strictProvenance: true });
    expect(kit.findings).toEqual([]);
    expect(kit.warnings).toEqual([{ line: 7, rule: "provenance", message: expect.stringContaining(STRICT_PROVENANCE_NOTE_WORDS), next: 'ctx.note({ publicNote: "why this change was made" })' }]);
    expect(scriptPreflight(script("{}", '    ctx.report("levels", ctx.model.levels());'), { strictProvenance: true })).toEqual({ findings: [], warnings: [] });
    const part = script("{}", edits).replace('kind: "layout"', 'kind: "part"');
    expect(scriptPreflight(part, { strictProvenance: true }).findings).toEqual([]);
  });
});

describe("scriptPreflight finds nothing wrong in the kit's own scripts", () => {
  const sources: [string, string][] = [
    ...Object.entries(KIT_EXAMPLE_SOURCES),
    ...KIT_ENTRIES.map((e): [string, string] => [`entry ${e.name}`, e.example]),
    ...KIT_RECIPES.map((r): [string, string] => [`recipe ${r.name}`, r.example]),
  ];
  it.each(sources)("%s: no parameter finding and no ctx.params warning", (_name, source) => {
    const found = scriptPreflight(source);
    expect(found.findings).toEqual([]);
    expect(found.warnings.filter((w) => !/needs a value: it has no default/.test(w.message))).toEqual([]);
  });
});
