/**
 * @jest-environment node
 *
 * #1128 item 9, from a script: `checks.rules` lists the check rules, `onlyRules` runs the named
 * ones and no others, and the plumbing venting limits a script sets are the limits the rules read.
 * The kit keeps its own copy of the plumbing add-on's default limits (it can't import an add-on):
 * the last tests hold the copy, the add-on and the IPC table in bim-calc together.
 */
import { ipcTables } from "@permitzip/bim-calc";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, catalogElementId, executeCommand, withUpgradePolicy, type Command, type LintSettingsEntry, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { PackSet, contribute, definePack } from "@permitzip/bim-kernel/packs";
import { LINT_RULE_POINT, storedRuleOverrides } from "@permitzip/bim-lint";
import { DEFAULT_PLUMBING_CODE_RULES, VENT_LAYOUT_RULES, resolvePlumbingCodeRulesFromEntry } from "@permitzip/bim-pack-plumbing";
import { checks, defineScript, plumbing, runScript, searchReference, sliceModel, type ScriptDefinition, type ScriptOutput } from "@permitzip/bim-script";
import { serverProtocol } from "@permitzip/bim-sync";
import ventingCheckExample from "../examples/plumbing-venting-check";

installFirstPartyAddOns();

const READS = { levels: true, kinds: ["part", "part_type", "run_segment", "run_fitting", "mep_system", "load_point", "service_catalog"] };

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

async function exec(model: ModelState, script: ScriptDefinition, values: Record<string, number> = {}): Promise<{ readonly output: ScriptOutput; readonly model: ModelState }> {
  const slice = sliceModel(model, script.manifest.reads, [], serverProtocol().features);
  const output = await withUpgradePolicy(() => true, () => runScript(script, { slice, values, scriptHash: "sha256:issue-1128" }));
  return { output, model: output.kind === "edits" ? runCmds(model, output.batches) : model };
}

const report = <T>(output: ScriptOutput, label: string): T => {
  const row = output.report?.find((r) => r.label === label);
  if (!row) throw new Error(`Missing report row '${label}'`);
  return row.value as T;
};

/** The example's bathroom group with the floor drain 10 ft from the wet-vented branch (a 2 in. trap is allowed 8 ft). */
async function longTrapArmModel(): Promise<ModelState> {
  const empty: ModelState = { modelId: "issue-1128-kit", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const { model } = await exec(empty, ventingCheckExample, { floorDrainArm: 10 * 0.3048 });
  return model;
}

describe("checks.rules: the rule ids a script can name", () => {
  it("lists each venting rule with its clause, version and the rule sets that run it, and narrows by words", async () => {
    const script = defineScript({
      kind: "layout",
      parameters: {},
      reads: { levels: true },
      run(ctx) {
        ctx.report("all", checks.rules(ctx).length);
        ctx.report("trap", checks.rules(ctx, { search: "trap vent table" }));
        ctx.report("coordination", checks.rules(ctx, { ruleset: "coordination" }).map((r) => r.id));
        ctx.report("layout", checks.rules(ctx).filter((r) => (VENT_LAYOUT_RULES as readonly string[]).includes(r.id)));
      },
    });
    const { output } = await exec(await longTrapArmModel(), script);
    expect(report<number>(output, "all")).toBeGreaterThan(100);
    expect(report<unknown[]>(output, "trap")).toEqual([
      { id: "trap-arm-length", title: "Fixture drain longer from trap weir to vent than its trap size allows (IPC 909.1 / Table 909.1)", severity: "error", defaultSeverity: "error", version: 1, pack: "systems", source: "addon", scope: "system", rulesets: ["default", "issue"], inRuleset: true, enabled: true, setBy: [], parameters: [], limits: "plumbing.getCodeRules(ctx).venting (set with plumbing.configureCodeRules)" },
    ]);
    const coordination = report<string[]>(output, "coordination");
    expect(coordination).toContain("clash-hard");
    expect(coordination).not.toContain("trap-arm-length");
    const layout = report<{ id: string; title: string; version: number; rulesets: string[] }[]>(output, "layout");
    expect(layout.map((r) => r.id)).toEqual([...VENT_LAYOUT_RULES]);
    for (const r of layout) {
      expect(r.title).toMatch(/IPC/);
      expect(r.version).toBe(1);
      expect(r.rulesets).toEqual(["default", "issue"]);
    }
  });

  it("lists a model add-on's rule only in the script that has it installed", async () => {
    const id = "scopetest.review";
    const pack = definePack({ id: "scopetest", name: "Scope test", version: "1.0.0", kernel: "^1.14.0" }, [
      contribute(LINT_RULE_POINT, [{ id, title: "Review a part", version: 1, pack: "scopetest", severity: "info", scope: "element", kinds: ["part"], run: () => undefined }]),
    ]);
    const script = defineScript({
      kind: "check", parameters: {}, reads: { levels: true },
      run(ctx) {
        const ids = checks.rules(ctx).map((r) => r.id);
        ctx.report("visible", { plumbing: ids.includes("trap-arm-length"), extra: ids.includes(id) });
      },
    });
    const model: ModelState = { modelId: "issue-1128-packs", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
    const input = { slice: sliceModel(model, script.manifest.reads, [], serverProtocol().features), values: {}, scriptHash: "sha256:issue-1128" };
    expect(report(await runScript(script, { ...input, packs: PackSet.create([pack]) }), "visible")).toEqual({ plumbing: true, extra: true });
    expect(report(await runScript(script, { ...input, packs: PackSet.create([]) }), "visible")).toEqual({ plumbing: true, extra: false });
  });

  it("the reference finds it, and the venting example, from the words a person would use", () => {
    const top = (query: string) => searchReference(query).slice(0, 5).map((h) => `${h.kind}:${h.name}`);
    expect(top("run only named lint rules")).toEqual(expect.arrayContaining(["function:checks.rules"]));
    expect(top("trap arm length vent")).toEqual(expect.arrayContaining(["example:plumbing-venting-check"]));
  });
});

describe("rule settings written as catalog commands", () => {
  it("finds the settings writer when an author asks to disable clash checks", () => {
    expect(searchReference("disable clash checks", 3).map((hit) => hit.name)).toContain("checks.configureRules");
  });

  const empty: ModelState = { modelId: "settings", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const layer = (rules: LintSettingsEntry["rules"]): Command => ({
    type: "save_catalog_entry", entry: { type: "lint_settings", name: "Project", rules },
  });
  const trap = "trap-arm-length";

  it("refuses a direct or batched departure without a reason, including a partial read", async () => {
    for (const batch of [false, true]) {
      const script = defineScript({
        kind: "layout", parameters: {}, reads: { levels: true },
        run(ctx) {
          if (batch) ctx.editSteps({ type: "batch_edits", commands: [layer({ [trap]: { severity: "warning" } })] });
          else ctx.edit(layer({ [trap]: { enabled: false } }));
        },
      });
      await expect(exec(empty, script)).rejects.toThrow(/trap-arm-length.*needs a note/);
    }
  });

  it("keeps the last accepted working record if a later replacement drops its reason", async () => {
    const script = defineScript({
      kind: "layout", parameters: {}, reads: { levels: true },
      run(ctx) {
        ctx.edit(layer({ [trap]: { enabled: false, note: "Variance A" } }));
        try {
          ctx.edit(layer({ [trap]: { enabled: false } }));
        } catch (err) {
          ctx.report("refusal", String(err));
        }
        ctx.report("off", checks.clashReport(ctx, { ruleset: "issue" }).turned_off);
      },
    });
    const { output, model } = await exec(empty, script);
    expect(report(output, "refusal")).toMatch(/needs a note/);
    expect(report(output, "off")).toEqual([expect.objectContaining({ rule: trap, note: "Variance A" })]);
    expect(output.kind === "edits" && output.batches.flatMap((b) => b.commands)).toHaveLength(1);
    expect(storedRuleOverrides(model).project[trap]?.note).toBe("Variance A");
    expect(storedRuleOverrides(empty).project).toEqual({});
  });

  it("preserves old settings and undeclared parameters carried through an unrelated edit", async () => {
    const prior = {
      [trap]: { enabled: false },
      "future.rule": { enabled: false },
      "equipment-requirements-drift": { params: { futureLimit: 12 } },
    };
    const before = runCmds(empty, [layer(prior)]);
    const script = defineScript({
      kind: "layout", parameters: {}, reads: { levels: true },
      run(ctx) {
        ctx.edit({ type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
        checks.configureRules(ctx, { rules: { "equipment-requirements-drift": { severity: "error" } } });
      },
    });
    const { model } = await exec(before, script);
    expect(model.elements.L1?.kind).toBe("level");
    expect(storedRuleOverrides(model).project).toEqual({
      ...prior, "equipment-requirements-drift": { params: { futureLimit: 12 }, severity: "error" },
    });
    expect(storedRuleOverrides(before).project).toEqual(prior);
  });

  it("checks changed parameters and uses the script's own add-ons", async () => {
    const id = "scopetest.capacity";
    const pack = definePack({ id: "scopetest", name: "Scope test", version: "1.0.0", kernel: "^1.14.0" }, [
      contribute(LINT_RULE_POINT, [{ id, title: "Check a part", version: 1, pack: "scopetest", severity: "info", scope: "element", kinds: ["part"], run: () => undefined }]),
    ]);
    const save = (rules: LintSettingsEntry["rules"], packs: PackSet) => {
      const script = defineScript({ kind: "layout", parameters: {}, reads: { all: true }, run(ctx) { ctx.edit(layer(rules)); } });
      return runScript(script, { slice: sliceModel(empty, script.manifest.reads, [], serverProtocol().features), packs, values: {}, scriptHash: "sha256:settings" });
    };
    await expect(save({ [id]: { enabled: false } }, PackSet.create([pack]))).resolves.toMatchObject({ kind: "edits" });
    await expect(save({ [id]: { enabled: false } }, PackSet.create([]))).rejects.toThrow(/runs no rule/);
    await expect(save({ "equipment-requirements-drift": { params: { numericRelativeTolerance: 4 } } }, PackSet.create([]))).rejects.toThrow(/numericRelativeTolerance/);
  });
});

describe("onlyRules: run the named rules and no others", () => {
  it("returns the named rule's findings, the same ones the whole rule set reports for that rule", async () => {
    const model = await longTrapArmModel();
    const script = defineScript({
      kind: "layout",
      parameters: {},
      reads: READS,
      run(ctx) {
        const named = checks.clashes(ctx, { onlyRules: ["trap-arm-length"], scope: "all" });
        const whole = checks.clashes(ctx, { ruleset: "issue", scope: "all", includeLinked: false });
        ctx.report("named", named.map((f) => ({ id: f.id, rule: f.rule, message: f.message })));
        ctx.report("whole", { rules: [...new Set(whole.map((f) => f.rule))].sort(), sameRule: whole.filter((f) => f.rule === "trap-arm-length").map((f) => f.id) });
        ctx.report("counts", checks.clashReport(ctx, { onlyRules: ["trap-arm-length", "trap-arm-fall", "wet-vent-order"], scope: "all", detail: "summary" }));
      },
    });
    const { output } = await exec(model, script);
    const named = report<{ id: string; rule: string; message: string }[]>(output, "named");
    expect(named.map((f) => f.rule)).toEqual(["trap-arm-length"]);
    expect(named[0]?.message).toMatch(/VC-FD1 .* 2 in\. trap allows 8 ft \(IPC Table 909\.1\)/);
    const whole = report<{ rules: string[]; sameRule: string[] }>(output, "whole");
    expect(whole.sameRule).toEqual(named.map((f) => f.id));
    expect(whole.rules.length).toBeGreaterThan(1);
    expect(report<{ total: number; by_rule: Record<string, number> }>(output, "counts")).toMatchObject({ total: 2, by_rule: { "trap-arm-length": 1, "trap-arm-fall": 1 } });
  });

  const refusal = async (spec: Parameters<typeof checks.clashes>[1]): Promise<string> => {
    const script = defineScript({ kind: "layout", parameters: {}, reads: READS, run: (ctx) => void checks.clashes(ctx, spec) });
    try {
      await exec(await longTrapArmModel(), script);
      return "no refusal";
    } catch (err) {
      return err instanceof Error ? err.message : String(err);
    }
  };

  it("validates a requested rule even when the touched set is empty", async () => {
    expect(await refusal({ scope: "touched", onlyRules: ["trap-arm-lenght"] })).toMatch(/No check rule is named/);
    expect(await refusal({ scope: "touched", onlyRules: ["trap-arm-length"] })).toBe("no refusal");
  });

  it("refuses an explicitly requested check disabled by the project", async () => {
    const script = defineScript({
      kind: "layout", parameters: {}, reads: READS,
      run(ctx) {
        // Turning off a rule that cites a code clause needs a reason (#1128 licensed review).
        checks.configureRules(ctx, { rules: { "trap-arm-length": { enabled: false, note: "Variance from the plumbing official" } } });
        checks.clashes(ctx, { onlyRules: ["trap-arm-length"], scope: "all" });
      },
    });
    await expect(exec(await longTrapArmModel(), script)).rejects.toThrow(/trap-arm-length.*disabled/i);
  });

  it("reports each new exclusion when the rule set or saved reason changes in a script", async () => {
    const script = defineScript({
      kind: "layout", parameters: {}, reads: { all: true },
      run(ctx) {
        checks.configureRules(ctx, { rules: {
          "labels-collide-on-sheet": { enabled: false, note: "Drawing standard" },
          "trap-arm-length": { enabled: false, note: "Variance A" },
        } });
        checks.clashes(ctx, { ruleset: "documents", scope: "all" });
        checks.clashes(ctx, { ruleset: "issue", scope: "all" });
        checks.clashes(ctx, { ruleset: "issue", scope: "all" });
        checks.configureRules(ctx, { rules: { "trap-arm-length": { note: "Variance B" } } });
        checks.clashes(ctx, { ruleset: "issue", scope: "all" });
      },
    });
    const { output } = await exec(await longTrapArmModel(), script);
    const disclosures = output.report?.filter((r) => r.label === "Rules the stored settings turned off");
    expect(disclosures?.map((r) => r.value)).toEqual([
      [expect.objectContaining({ rule: "labels-collide-on-sheet", note: "Drawing standard" })],
      [expect.objectContaining({ rule: "trap-arm-length", note: "Variance A" })],
      [expect.objectContaining({ rule: "trap-arm-length", note: "Variance B" })],
    ]);
  });

  it("a misspelt id is refused with the close names, not read as no findings", async () => {
    expect(await refusal({ onlyRules: ["trap-arm-lenght"] })).toMatch(/No check rule is named "trap-arm-lenght"\. Close: .*trap-arm-length/);
  });

  it("a rule the named rule set doesn't run is refused, and so is a rule both named and skipped", async () => {
    expect(await refusal({ ruleset: "coordination", onlyRules: ["trap-arm-length"] })).toMatch(/The "coordination" rule set doesn't run "trap-arm-length"/);
    expect(await refusal({ onlyRules: ["trap-arm-length"], skipRules: ["trap-arm-length"] })).toMatch(/is in both onlyRules and skipRules/);
    expect(await refusal({ onlyRules: [] })).toMatch(/onlyRules is empty/);
  });
});

describe("the venting limits a script sets are the limits the rules read", () => {
  it("a project table that allows 12 ft for a 2 in. trap clears the 10 ft floor drain, in the same script and after it is saved", async () => {
    const model = await longTrapArmModel();
    const script = defineScript({
      kind: "layout",
      parameters: {},
      reads: READS,
      run(ctx) {
        ctx.report("before", checks.clashes(ctx, { onlyRules: ["trap-arm-length"], scope: "all" }).length);
        const rules = plumbing.configureCodeRules(ctx, { codeBasis: "Sample County Plumbing Code", venting: { trapToVentMaxFtByTrapIn: { "1.25": 5, "1.5": 6, "2": 12 }, wetVentMaxUpstreamFixtures: 2, aavRequireOpenAirVent: false } });
        ctx.report("rules", rules.venting);
        ctx.report("after", checks.clashes(ctx, { onlyRules: ["trap-arm-length"], scope: "all" }).length);
      },
    });
    const { output, model: saved } = await exec(model, script);
    expect(report<number>(output, "before")).toBe(1);
    expect(report<number>(output, "after")).toBe(0);
    expect(report<Record<string, unknown>>(output, "rules")).toMatchObject({ trapToVentMaxFtByTrapIn: { "1.25": 5, "1.5": 6, "2": 12 }, wetVentMaxUpstreamFixtures: 2, aavRequireOpenAirVent: false, dryVentMinRiseAboveFloodRimIn: 6 });
    // The add-on reads the saved record the same way.
    const entry = Object.values(saved.elements).find((el) => el.kind === "service_catalog" && (el.entry as { type?: string }).type === "plumbing_settings");
    const resolved = resolvePlumbingCodeRulesFromEntry(entry?.kind === "service_catalog" ? (entry.entry as never) : null);
    expect(resolved.codeBasis).toBe("Sample County Plumbing Code");
    expect(resolved.venting.trapToVentMaxFtByTrapIn).toEqual({ "1.25": 5, "1.5": 6, "2": 12 });
    expect(resolved.venting.wetVentMaxUpstreamFixtures).toBe(2);
  });

  it.each(["clashes", "clashReport"] as const)("checks.%s refuses a partial network or missing project limits instead of using defaults", async (method) => {
    const codeRules = { codeBasis: "Sample County Plumbing Code", venting: { trapToVentMaxFtByTrapIn: { "1.25": 5, "1.5": 6, "2": 12 } } };
    const model = runCmds(await longTrapArmModel(), [
      { type: "save_catalog_entry", entry: { type: "plumbing_settings", name: "Project", sizingMode: "check", codeRules } },
    ]);
    const run = (kinds: string[], ids: string[] = []) => exec(model, defineScript({
      kind: "check", parameters: {}, reads: { levels: true, kinds, ids },
      run(ctx) {
        const options = { onlyRules: ["trap-arm-length"], scope: "all" as const };
        ctx.report("count", method === "clashes" ? checks.clashes(ctx, options).length : checks.clashReport(ctx, options).total);
      },
    }));
    const network = READS.kinds.filter((kind) => kind !== "service_catalog");
    await expect(run(network)).rejects.toThrow(/service_catalog.*reads.kinds/);
    await expect(run(["service_catalog"])).rejects.toThrow(/run_segment/);
    const { output } = await run(network, [catalogElementId("plumbing_settings", "Project")]);
    expect(report<number>(output, "count")).toBe(0);
  });

  it.each(["vent-roof-terminal", "air-admittance-valve-check"])("requires roof geometry for %s even with a complete pipe network", async (rule) => {
    const model = await longTrapArmModel();
    const run = (kinds: string[]) => exec(model, defineScript({
      kind: "check", parameters: {}, reads: { levels: true, kinds },
      run(ctx) {
        ctx.report("total", checks.clashReport(ctx, { onlyRules: [rule], scope: "all" }).total);
      },
    }));
    await expect(run(READS.kinds)).rejects.toThrow(/architecture[.]roof.*reads.kinds/);
    const { output } = await run([...READS.kinds, "architecture.roof"]);
    expect(report<number>(output, "total")).toBe(0);
  });

  it.each(["read", "edit"])("refuses to %s project limits omitted by a partial script", async (action) => {
    const codeRules = { codeBasis: "Sample County Plumbing Code", venting: { trapToVentMaxFtByTrapIn: { "2": 12 } } };
    const model = runCmds(await longTrapArmModel(), [
      { type: "save_catalog_entry", entry: { type: "plumbing_settings", name: "Project", sizingMode: "auto", codeRules } },
    ]);
    const read = defineScript({
      kind: "check", parameters: {}, reads: { levels: true },
      run(ctx) { ctx.report("limits", plumbing.getCodeRules(ctx)); },
    });
    const edit = (reads: { levels: true } | { ids: string[] }) => defineScript({
      kind: "layout", parameters: {}, reads,
      run(ctx) { plumbing.configureCodeRules(ctx, { cleanouts: { maxSpacingFt: 75 } }); },
    });
    if (action === "read") {
      await expect(exec(model, read)).rejects.toThrow(/service_catalog.*reads.kinds/);
      return;
    }
    await expect(exec(model, edit({ levels: true }))).rejects.toThrow(/service_catalog.*reads.kinds/);

    // Reading the project record by id suffices to preserve the rest of its settings.
    const id = catalogElementId("plumbing_settings", "Project");
    const saved = await exec(model, edit({ ids: [id] }));
    const fresh = sliceModel(saved.model, { kinds: ["service_catalog"] });
    expect(fresh.elements[id]).toMatchObject({
      entry: { sizingMode: "auto", codeRules: { ...codeRules, cleanouts: { maxSpacingFt: 75 } } },
    });
  });

  it("the kit's default limits are the add-on's, key for key", async () => {
    const script = defineScript({ kind: "layout", parameters: {}, reads: { kinds: ["service_catalog"] }, run: (ctx) => ctx.report("rules", plumbing.getCodeRules(ctx)) });
    const empty: ModelState = { modelId: "issue-1128-defaults", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
    const { output } = await exec(empty, script);
    expect(report<unknown>(output, "rules")).toEqual(JSON.parse(JSON.stringify(DEFAULT_PLUMBING_CODE_RULES)));
  });

  it("the default trap to vent limits are IPC Table 909.1 as bim-calc holds it", () => {
    expect(DEFAULT_PLUMBING_CODE_RULES.venting.trapToVentMaxFtByTrapIn).toEqual(Object.fromEntries(ipcTables.TABLE_909_1.map((row) => [String(row.trapIn), row.maxFt])));
    expect(ipcTables.TABLE_909_1.map((row) => [row.trapIn, row.maxFt])).toEqual([[1.25, 5], [1.5, 6], [2, 8], [3, 12], [4, 16]]);
    expect(DEFAULT_PLUMBING_CODE_RULES.venting.trapArmMaxFallDiameters).toBe(ipcTables.TRAP_ARM_MAX_FALL_DIAMETERS);
    expect(DEFAULT_PLUMBING_CODE_RULES.venting.ventUpsizeOverFt).toBe(ipcTables.VENT_UPSIZE_OVER_FT);
    // Each row is the length at which its slope uses up one pipe diameter of fall (909.2): 6 ft at 1/4 in. per ft is 1-1/2 in.
    for (const row of ipcTables.TABLE_909_1) expect(row.maxFt * row.slopeInPerFt).toBeLessThanOrEqual(row.trapIn + 1e-9);
  });
});
