/**
 * @jest-environment node
 *
 * Words an agent can act on, for two options agents get wrong (the core MCP tools hit both):
 *
 * - `checks.clashes` / `checks.clashReport`: `minSeverity` is a severity ("error", "warning",
 *   "info"), and agents send a clash type ("hard"); `scope` is "touched", "level" or "all", and
 *   agents send "changed". Fails on the old code: a value it didn't take passed unread
 *   (`minSeverity: "hard"` kept every severity), and `scope: "changed"` ran as if it were "all".
 * - `routes.along` `fittings`: a family's id alone (`{ elbow_round: "duct.elbow.round_smooth" }`,
 *   the form the short-leg refusal used to print) is shorthand for `{ family }`. Fails on the old
 *   code: "expected object, received string".
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, commandIssueMessage, commandSchema, executeCommand, withUpgradePolicy, type Command, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { building, checks, clashOptionsIssue, defineScript, routes, runScript, sliceModel, units, type ScriptDefinition, type ScriptOutput } from "@permitzip/bim-script";
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { serverProtocol } from "@permitzip/bim-sync";

installFirstPartyAddOns();

function runCmds(model: ModelState, cmds: readonly Command[]): ModelState {
  let cur = model;
  withUpgradePolicy(() => true, () => {
    for (const cmd of cmds) {
      const res = executeCommand(cur, cmd);
      if (!res.ok) throw new Error(`Command ${cmd.type} failed: ${res.error.message}`);
      cur = { ...res.model, revision: (cur.revision + 1) as Revision };
    }
  });
  return cur;
}

const empty = (): ModelState => ({ modelId: "refusal-words", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS });

async function exec(model: ModelState, script: ScriptDefinition): Promise<{ readonly output: ScriptOutput; readonly model: ModelState }> {
  const slice = sliceModel(model, script.manifest.reads, [], serverProtocol().features);
  const output = await withUpgradePolicy(() => true, () => runScript(script, { slice, values: {}, scriptHash: "sha256:refusal-words" }));
  return { output, model: output.kind === "edits" ? runCmds(model, output.batches) : model };
}

const ft = units.ft;
const at = (x: number, y: number) => ({ x: ft(x), y: ft(y) });

describe("clash options: the values each takes, and the nearest one meant", () => {
  it("min_severity \"hard\" is a clash type: offers min_severity \"error\" or types [\"hard\"]", () => {
    expect(clashOptionsIssue({ minSeverity: "hard" }, "tool")).toBe(
      'min_severity is the lowest severity to keep: "error", "warning", "info"; "hard" isn\'t one. "hard" is a clash type, not a severity. Did you mean min_severity: "error", or types: ["hard"]?',
    );
    expect(clashOptionsIssue({ minSeverity: "hard" }, "script")).toMatch(/Did you mean minSeverity: "error", or types: \["hard"\]\?$/);
  });

  it("scope \"changed\" is \"touched\"; other words and near spellings find theirs", () => {
    expect(clashOptionsIssue({ scope: "changed" }, "tool")).toBe(
      'scope is "touched" (what the script edited and what depends on it), "level" (every finding on the level), "all" (the whole model); "changed" isn\'t one. Did you mean scope: "touched"?',
    );
    expect(clashOptionsIssue({ scope: "model" })).toMatch(/Did you mean scope: "all"\?$/);
    expect(clashOptionsIssue({ minSeverity: "warnign" })).toMatch(/Did you mean minSeverity: "warning"\?$/);
    expect(clashOptionsIssue({ minSeverity: "critical" })).toMatch(/Did you mean minSeverity: "error"\?$/);
    expect(clashOptionsIssue({ types: ["clearances"] })).toMatch(/"clearances" isn't one\. Did you mean "clearance"\?$/);
    expect(clashOptionsIssue({ types: ["error"] }, "tool")).toMatch(/"error" is a severity: did you mean min_severity: "error"\?$/);
    expect(clashOptionsIssue({ detail: "brief" })).toMatch(/^detail is "summary", "compact", "full"; "brief" isn't one\.$/);
  });

  it("only suggests declared aliases for unknown scope and severity words", () => {
    const words = clashOptionsIssue({ scope: "constructor", minSeverity: "__proto__", types: ["constructor"] });
    expect(words).toContain("isn't one");
    expect(words).not.toMatch(/Did you mean|native code|object Object/i);
  });

  it("valid options pass", () => {
    expect(clashOptionsIssue({ scope: "touched", minSeverity: "info", types: ["hard", "clearance"], detail: "full" }, "tool")).toBeNull();
    expect(clashOptionsIssue({})).toBeNull();
  });

  it("checks.clashes and checks.clashReport refuse them in a script instead of running unfiltered", async () => {
    for (const spec of [{ minSeverity: "hard" }, { scope: "changed" }] as const) {
      const script = defineScript({
        kind: "layout",
        parameters: {},
        reads: { levels: true },
        run(ctx) {
          building.level(ctx, { name: "Level 1", elevation: ft(0) });
          ctx.report("findings", checks.clashes(ctx, spec as never).length);
        },
      });
      await expect(exec(empty(), script)).rejects.toThrow("minSeverity" in spec ? /"hard" is a clash type, not a severity\. Did you mean minSeverity: "error", or types: \["hard"\]\?/ : /"changed" isn't one\. Did you mean scope: "touched"\?/);
    }
    const ok = defineScript({
      kind: "layout",
      parameters: {},
      reads: { levels: true },
      run(ctx) {
        building.level(ctx, { name: "Level 1", elevation: ft(0) });
        ctx.report("report", checks.clashReport(ctx, { scope: "touched", minSeverity: "error", types: ["hard"], detail: "summary" }).total);
      },
    });
    const { output } = await exec(empty(), ok);
    expect(output.report?.find((r) => r.label === "report")?.value).toBe(0);
  });
});

describe("Showcase P-109: minSeverity keeps the door clearance error and drops the warning", () => {
  it("does what the sheet's note says, and refuses \"hard\" as a severity", async () => {
    const showcase = createShowcaseDemoModel("refusal-words-p109");
    const words = JSON.stringify(showcase.elements["note-p109-door-clearance"]);
    expect(words).toContain('minSeverity: \\"error\\" }) keeps P109-1 and drops the P109-2 warning');
    expect(words).toContain('\\"hard\\" is a clash type, not a severity');
    const script = defineScript({
      kind: "layout",
      parameters: {},
      reads: { levels: true, kinds: ["wall", "opening", "element_type", "part", "part_type", "run_segment", "run_fitting", "mep_system", "component"] },
      run(ctx) {
        const p109 = (sev: "error" | "warning") => checks.clashes(ctx, { types: ["door_clearance"], scope: "all", minSeverity: sev, maxFindings: 200 })
          .filter((f) => /P109-/.test(f.message)).map((f) => `${f.severity} ${f.message.slice(0, 12)}`).sort();
        let refused = "";
        try { checks.clashes(ctx, { types: ["door_clearance"], minSeverity: "hard" as never }); } catch (e) { refused = (e as Error).message; }
        ctx.report("p109", { error: p109("error"), warning: p109("warning"), refused });
      },
    });
    const { output } = await exec(showcase, script);
    expect(output.report?.find((r) => r.label === "p109")?.value).toEqual({
      error: ["error Door P109-1 "],
      warning: ["error Door P109-1 ", "warning Door P109-2:"],
      refused: expect.stringMatching(/"hard" is a clash type, not a severity\. Did you mean minSeverity: "error", or types: \["hard"\]\?/),
    });
  });
});

describe("fittings: a family's id alone is shorthand for { family }", () => {
  const route = (fittings: unknown) => defineScript({
    kind: "layout",
    parameters: {},
    reads: { levels: true },
    run(ctx) {
      const level = building.level(ctx, { name: "Level 1", elevation: ft(0) });
      routes.along(ctx, {
        id: "sa", level, domain: "duct", size: routes.round(units.in(10)), system: { id: "sa-1", kind: "supply_air" }, height: ft(9),
        fittings: fittings as never, points: [at(0, 0), at(10, 0), at(10, 10)],
      });
    },
  });

  it("routes the elbow with the family named by its id, the same as the object form", async () => {
    const bare = await exec(empty(), route({ elbow_round: "duct.elbow.round_smooth" }));
    const full = await exec(empty(), route({ elbow_round: { family: "duct.elbow.round_smooth" } }));
    const elbows = (m: ModelState) => Object.values(m.elements).filter((e) => e?.kind === "run_fitting" && e.fittingType === "elbow").map((e) => (e?.kind === "run_fitting" ? e.family : null));
    expect(elbows(bare.model)).toEqual(["duct.elbow.round_smooth"]);
    expect(elbows(bare.model)).toEqual(elbows(full.model));
    // The command the script sends is the object form.
    const step = bare.output.kind === "edits" ? bare.output.batches[0]?.commands.find((c) => c.type === "route_run") : undefined;
    expect(step && "fittings" in step ? step.fittings : undefined).toEqual({ elbow_round: { family: "duct.elbow.round_smooth" } });
  });

  it("a raw route_run with a bare family id is refused with the object it takes", () => {
    const raw = { type: "route_run", idPrefix: "x", levelId: "L1", domain: "duct", size: { shape: "round", diameter: 254 }, system: { id: "sa-1", kind: "supply_air" }, points: [], fittings: { elbow_round: "duct.elbow.round_smooth" } };
    const parsed = commandSchema.safeParse(raw);
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    expect(commandIssueMessage(parsed.error, raw)).toBe(
      'fittings.elbow_round: a fitting choice is an object, not a bare family id. Write elbow_round: { family: "duct.elbow.round_smooth" } (with params: { … } to set its parameters).',
    );
  });
});
