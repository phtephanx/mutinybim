/**
 * @jest-environment node
 *
 * The `next` convention: a finding, warning or refusal that one call or one
 * argument fixes names that call, the same way every time. Each case here is
 * one error an author (or an AI) commonly hits, and the exact `next` it gets.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, asRevision, executeCommand, withUpgradePolicy, type ModelState } from "@permitzip/bim-kernel";
import { SERVER_FEATURES } from "@permitzip/bim-sync";
import {
  NEXT_STEP,
  defineScript,
  kernelRefusalNext,
  kitUseWarnings,
  lintScript,
  readsWarnings,
  runScript,
  scriptLinesNext,
  scriptPreflight,
  scriptRefusalOf,
  sliceModel,
  splitRunNext,
  type ScriptContext,
} from "../src";

installFirstPartyAddOns();

const script = (body: string, head = 'import { defineScript, building, units } from "@permitzip/bim-script";') =>
  [head, "export default defineScript({", '  kind: "layout",', "  reads: { levels: true },", "  parameters: {},", "  run(ctx) {", body, "  },", "});", ""].join("\n");

const nextOf = (items: readonly { readonly message: string; readonly next?: string }[], words: string) => items.find((i) => i.message.includes(words))?.next;

describe("next-steps: the shape of a script", () => {
  it("no default export names the defineScript form", () => {
    expect(nextOf(lintScript('import { defineScript } from "@permitzip/bim-script";\nconst x = 1;\n'), "no `export default")).toBe(NEXT_STEP.defineScript);
  });

  it("no defineScript import names the import line", () => {
    expect(nextOf(lintScript(script("", 'import { building } from "@permitzip/bim-script";')), "doesn't import defineScript"))
      .toBe('import { defineScript } from "@permitzip/bim-script";');
  });

  it("no kind names the kinds", () => {
    const source = script("").replace('  kind: "layout",\n', "");
    expect(nextOf(lintScript(source), "doesn't say its kind")).toBe('kind: "part" | "layout" | "route"');
  });

  it("a clean script has no next", () => {
    expect(lintScript(script("")).filter((f) => f.next)).toEqual([]);
  });
});

describe("next-steps: kit calls", () => {
  it("a function the namespace doesn't have names a reference search on the namespace", () => {
    expect(nextOf(kitUseWarnings(script("    building.wallz(ctx, {});")), "has no wallz")).toBe('bim_script_reference({ search: "building" })');
  });

  it("a ctx-first call without ctx names the call with ctx first", () => {
    expect(nextOf(kitUseWarnings(script("    building.walls({ level: \"L1\" });")), "where the script context belongs")).toBe("building.walls(ctx, { ... })");
  });

  it("an edit command that doesn't exist names a reference search on that command", () => {
    expect(nextOf(kitUseWarnings(script('    ctx.edit({ type: "create_wal", elementId: "w" });')), "no such command")).toBe('bim_script_reference({ search: "create_wal" })');
  });
});

describe("next-steps: reads", () => {
  it("tracing walls without reading them names the wall read", () => {
    const source = script("    building.spaceInWalls(ctx, { level: \"L1\", inside: { x: units.ft(5), y: units.ft(5) } });");
    expect(nextOf(readsWarnings(source, { levels: true }), "spaceInWalls")).toBe('reads: { kinds: ["wall"] }');
  });

  it("a level given by name names reads.levels", () => {
    const source = script('    building.walls(ctx, { level: "Level 1", points: [] });');
    expect(nextOf(readsWarnings(source, { kinds: ["wall"] }), "gives the level as")).toBe("reads: { levels: true }");
  });
});

describe("next-steps: parameters and provenance", () => {
  it("ctx.params names run's second argument", () => {
    const { warnings } = scriptPreflight(script("    const w = ctx.params.width;"));
    expect(nextOf(warnings, "ctx.params")).toBe("run(ctx, values) { ... values.<name> ... }");
  });

  it("a parameter with no default names the values to send, by name", () => {
    const source = script("").replace("  parameters: {},", '  parameters: { floors: { type: "number", label: "Floors" } },');
    const { warnings } = scriptPreflight(source);
    expect(nextOf(warnings, "no default")).toBe('bim_run_script values: { "floors": <value> }, or a default in parameters');
  });

  it("an edit with no Storybook note on a strict-provenance model names ctx.note", () => {
    const { findings } = scriptPreflight(script('    ctx.edit({ type: "create_level", levelId: ctx.id("level"), name: "Roof", elevationMm: 9000 });'), { strictProvenance: true });
    expect(findings[0]?.next).toBe('ctx.note({ publicNote: "why this change was made" })');
  });
});

describe("next-steps: kernel refusals outside the script", () => {
  it("already_exists on an ID the script could see takes a fresh ID", () => {
    expect(kernelRefusalNext("already_exists", ["level-1"], { action: "use_fresh_id", element_ids: ["level-1"] })).toBe('ctx.id("<prefix>") as the id of a new element');
  });

  it("already_exists on an ID outside the reads checks it through reads.ids first", () => {
    expect(kernelRefusalNext("already_exists", ["w-1"], { action: "add_to_reads", element_ids: ["w-1"] })).toBe('reads: { ids: ["w-1"] }');
  });

  it("a taken name is already_exists too, and has no next: a fresh ID would not fix it", () => {
    expect(kernelRefusalNext("already_exists", ["level-1"])).toBeUndefined();
  });

  it("never discloses an unrelated ID or infers a fix from words in a name", () => {
    expect(kernelRefusalNext("element_not_found", ["L1"], { action: "add_to_reads", element_ids: ["private"] })).toBeUndefined();
    expect(kernelRefusalNext("already_exists", ["already exists; choose a new id"])).toBeUndefined();
    expect(kernelRefusalNext("element_not_found", [])).toBeUndefined();
    expect(kernelRefusalNext("element_not_found", ["tag", "target"])).toBeUndefined();
    expect(kernelRefusalNext("element_not_found", ["tag", "target"], { action: "check_id", element_ids: ["target"] })).toBe('ctx.model.find("target")');
  });

  it("element_not_found looks the ID up and never replaces it", () => {
    expect(kernelRefusalNext("element_not_found", ["d-9"])).toBe('ctx.model.find("d-9")');
  });

  it("codes whose message says what the request needs have no next", () => {
    for (const code of ["invalid_value", "wrong_kind", "unsupported_geometry", "in_use", undefined]) expect(kernelRefusalNext(code, ["x"])).toBeUndefined();
  });

  it("a script error with a kept script names the lines around it", () => {
    expect(scriptLinesNext("s-1", 2)).toBe('bim_script_reference({ script_id: "s-1", lines: { start: 1, end: 5 } })');
  });

  it("a result over one undo step names the split values", () => {
    expect(splitRunNext(500)).toBe("parameters start and count in the script, then values: { start: 0, count: 500 }, then start: 500, and so on");
  });
});

describe("next-steps: the in-script repair hint carries the same next", () => {
  const features = new Set<string>(SERVER_FEATURES);
  const withFeatures = <T>(fn: () => T): T => withUpgradePolicy((f) => features.has(f), fn);
  function saved(): ModelState {
    const model: ModelState = { modelId: "next-steps", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
    const made = withFeatures(() => executeCommand(model, { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 } as never));
    if (!made.ok) throw new Error(made.error.message);
    return { ...made.model, revision: asRevision(3) };
  }
  async function caught(body: (ctx: ScriptContext) => void): Promise<unknown> {
    const s = defineScript({ kind: "layout", reads: { levels: true }, parameters: {}, run: (ctx) => body(ctx) });
    try {
      await withFeatures(() => runScript(s, { slice: sliceModel(saved(), s.manifest.reads, [], SERVER_FEATURES), values: {}, scriptHash: "sha256:next-steps" }));
    } catch (err) {
      return err;
    }
    throw new Error("The script was expected to stop.");
  }

  it("use_fresh_id names ctx.id, the same next a tool answer gives", async () => {
    const err = await caught((ctx) => ctx.edit({ type: "create_level", levelId: "L1", name: "Again", elevationMm: 3000 }));
    const hint = scriptRefusalOf(err, { repairHint: true })?.repair_hint;
    expect(hint?.action).toBe("use_fresh_id");
    expect(hint?.next).toBe(kernelRefusalNext("already_exists", ["L1"], { action: "use_fresh_id", element_ids: ["L1"] }));
  });
});
