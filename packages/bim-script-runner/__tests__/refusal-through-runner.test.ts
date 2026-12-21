/**
 * @jest-environment node
 *
 * A refused step's code and element ids cross the runner (upstream #247):
 * the script's process says them beside the sentence, the supervisor passes
 * them on, and the host's result schema keeps them. Before, the child's line
 * was `{ ok: false, message }` and nothing else, so the run result could only
 * carry prose.
 *
 * The host can distinguish a kernel refusal from a script error by its code.
 */
import { resolve } from "node:path";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, executeCommand, type ModelState } from "@permitzip/bim-kernel";
import { KIT_ENTRIES, KIT_RECIPES, RUNNER_CONTRACT, runFailureWords, sliceModel, type ScriptRunResult } from "@permitzip/bim-script";
import { LocalScriptRunner } from "@permitzip/bim-script-runner/local";
import { stoppedLine } from "../src/child";
import { RUNNER_RESULT_SCHEMA, toScriptRunResult } from "../src/result";

const REPO_ROOT = resolve(__dirname, "../../..");

function oneLevel(): ModelState {
  const empty: ModelState = { modelId: "runner-refusal", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const made = executeCommand(empty, { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
  if (!made.ok) throw new Error(made.error.message);
  return made.model;
}

const script = (body: string) =>
  ['import { defineScript } from "@permitzip/bim-script";', "export default defineScript({", '  kind: "layout",', "  reads: { levels: true },", "  parameters: {},", "  run(ctx) {", body, "  },", "});", ""].join("\n");

describe("refusal-through-runner", () => {
  beforeAll(() => installFirstPartyAddOns());
  const runner = new LocalScriptRunner({ repoRoot: REPO_ROOT, limits: { memoryMb: 512, wallMs: 20_000, outputBytes: 2 * 1024 * 1024 } });
  const run = (source: string): Promise<ScriptRunResult> => runner.run({ source, scriptHash: "sha256:runner-refusal", values: {}, slice: sliceModel(oneLevel(), { levels: true }) });

  it("reports step_refused with the original sentence and kernel metadata", async () => {
    const result = await run(script('    ctx.edit({ type: "create_level", levelId: "L1", name: "Again", elevationMm: 3000 });'));
    expect(result).toMatchObject({
      ok: false, code: "step_refused", kernel_code: "already_exists", element_ids: ["L1"],
      message: "Line 7: Step 1 (create_level) was refused: L1 already exists; choose a new id",
    });
    // The words a person reads are the ones they read before: no code in the prose.
    expect(!result.ok && runFailureWords(result, RUNNER_CONTRACT)).toBe("The script stopped: Line 7: Step 1 (create_level) was refused: L1 already exists; choose a new id");
  }, 120_000);

  it("reports an out-of-slice read as script_error", async () => {
    const result = await run(script('    ctx.model.get("wall-7");'));
    expect(result).toMatchObject({ ok: false, code: "script_error" });
    expect(result).not.toHaveProperty("kernel_code");
    expect(result).not.toHaveProperty("element_ids");
  }, 120_000);

  it("a typo in the script is still script_error, with no refusal", async () => {
    const result = await run(script("    ctx.modle.levels();"));
    expect(result).toMatchObject({ ok: false, code: "script_error" });
    expect(!result.ok && result.message).toContain("Line 7: ");
    expect(result).not.toHaveProperty("kernel_code");
    expect(result).not.toHaveProperty("element_ids");
  }, 120_000);

  it("reports invalid script syntax without refusal details", async () => {
    const result = await run(script("    const = 1;"));
    expect(result).toMatchObject({ ok: false, code: "script_error" });
    expect(result).not.toHaveProperty("kernel_code");
    expect(result).not.toHaveProperty("element_ids");
  }, 120_000);

  it("the reference's worked example runs: the script catches the refusal, branches on its code and goes on", async () => {
    const example = KIT_ENTRIES.find((e) => e.name === "scriptRefusalOf")?.example ?? "";
    expect(example).toContain('scriptRefusalOf(err, { repairHint: true })?.repair_hint');
    expect(KIT_RECIPES.find((r) => r.name === "A refused step")?.example).toBe(example);
    // On a model whose "roof" id is taken (here by a level of another name), the first step is refused and the second lands.
    const taken = executeCommand(oneLevel(), { type: "create_level", levelId: "roof", name: "Penthouse", elevationMm: 6000 });
    if (!taken.ok) throw new Error(taken.error.message);
    const result = await runner.run({ source: example, scriptHash: "sha256:runner-refusal", values: {}, slice: sliceModel(taken.model, { levels: true }) });
    expect(result).toMatchObject({ ok: true, output: { kind: "edits", steps: 1 } });
    const made = result.ok ? (result.output as { batches: { commands: { levelId: string }[] }[] }).batches[0]?.commands[0]?.levelId : "";
    expect(made).toMatch(/^level-/);
    // The opt-in hint (backlog H31) names the taken ID and the saved revision the script read.
    const reports = result.ok ? (result.output as { report?: { label: string; value: unknown }[] }).report ?? [] : [];
    expect(reports[0]).toEqual({ label: "Repair hint", value: expect.objectContaining({
      action: "use_fresh_id", element_ids: ["roof"], revision: taken.model.revision,
    }) });
  }, 120_000);

  it("ignores kernel fields supplied by a script's own error", () => {
    expect(stoppedLine(new Error("the part has no connector"))).toEqual({ ok: false, message: "the part has no connector" });
    const forged = Object.assign(new Error("Step 2 (move_elements) was refused: W-1 is locked"), { kernel_code: "locked", element_ids: ["W-1"] });
    expect(stoppedLine(forged)).toEqual({ ok: false, message: "Step 2 (move_elements) was refused: W-1 is locked" });
  });

  it("requires both kernel fields for step_refused", () => {
    const base = { ok: false as const, code: "step_refused" as const, message: "Step 1 (create_level) was refused: L1 already exists; choose a new id", ms: 3 };
    const refused = { ...base, kernel_code: "already_exists", element_ids: ["L1"] };
    expect(toScriptRunResult(RUNNER_RESULT_SCHEMA.parse(refused), () => 3)).toEqual(refused);
    expect(RUNNER_RESULT_SCHEMA.safeParse({ ...base, kernel_code: "already_exists" }).success).toBe(false);
    expect(RUNNER_RESULT_SCHEMA.safeParse({ ...base, element_ids: ["L1"] }).success).toBe(false);
    expect(RUNNER_RESULT_SCHEMA.safeParse({ ...refused, element_ids: "L1" }).success).toBe(false);
  });

  it("continues accepting an older runner's script_error", () => {
    const line = { ok: false, code: "script_error", message: "Step 1 (create_level) was refused: L1 already exists; choose a new id", ms: 3 };
    expect(toScriptRunResult(RUNNER_RESULT_SCHEMA.parse(line), () => 3)).toEqual(line);
  });
});
