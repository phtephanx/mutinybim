/**
 * @jest-environment node
 *
 * A part type edit reshapes every placed part of that type, so a check scoped
 * to what the script touched reads those parts too: `checks.clashes` with
 * scope "touched" inside the script, the post-edit clash report and the
 * landed verification of the save (introduced and resolved findings).
 * Before, a type made taller pushed a placed part into the beam above it and
 * every touched-scope check said 0 clashes: only the type record had changed.
 * (A part against a slab is a hosting question, not a hard clash, so the
 * fixture puts a beam over the part.)
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import {
  DEFAULT_SETTINGS,
  TYPE_INSTANCE_REACH_LIMIT,
  asRevision,
  executeCommand,
  withTypeInstances,
  withUpgradePolicy,
  type BimElement,
  type Command,
  type ModelState,
  type PartTypeDefinition,
} from "@permitzip/bim-kernel";
import { LintEngine } from "@permitzip/bim-lint";
import { serverProtocol } from "@permitzip/bim-sync";
import {
  checkScriptOutput,
  checks,
  defineScript,
  evaluateClashReport,
  previewDuplicateReport,
  evaluateOpenEnds,
  evaluateSelfClashes,
  evaluateSelfClashesOnModel,
  runScript,
  sliceModel,
  verifyLanded,
  type ScriptOutput,
} from "../src";

installFirstPartyAddOns();

const TYPE_ID = "pt-cabinet";

/** A box `heightMm` tall standing on its insertion point. */
function cabinet(heightMm: number): PartTypeDefinition {
  return {
    familyName: "Storage Cabinet",
    typeName: "Standard",
    category: "generic",
    typeParams: [],
    typeValues: {},
    instanceParams: [],
    tagFields: ["mark"],
    connectors: [],
    geometry: [{ kind: "box", center: [0, 0, heightMm / 2], size: [600, 600, heightMm] }],
    symbol: [{ kind: "rect", center: [0, 0], size: [600, 600] }],
    source: { kind: "builtin", libraryVersion: "test" },
  } as PartTypeDefinition;
}

function apply(model: ModelState, commands: readonly Command[]): { model: ModelState; changedIds: string[] } {
  let m = model;
  const changedIds: string[] = [];
  withUpgradePolicy(() => true, () => {
    for (const c of commands) {
      const res = executeCommand(m, c, { actorId: "type-edit-touches-instances" });
      if (!res.ok) throw new Error(`${c.type}: ${res.error.message}`);
      changedIds.push(...res.changedIds, ...res.removedIds);
      m = res.model;
    }
  });
  return { model: m, changedIds };
}

/**
 * Level 1 at 0 and Level 2 at 3,000 mm with a 200 x 400 mm beam hung from it (2,600 to 3,000 mm) along y = 1,500 mm.
 * Two cabinets of one 1,600 mm type 600 mm off the floor: "under" sits below the beam (its top at 2,200 mm),
 * "open" stands 10 m away with nothing over it.
 */
function model(heightMm = 1600): ModelState {
  const level = (id: string, name: string, elevationMm: number) => ({ id, version: 1, authoredRev: {}, kind: "level", name, elevationMm }) as unknown as BimElement;
  const base: ModelState = {
    modelId: "type-edit-touches-instances", revision: asRevision(1),
    elements: { L1: level("L1", "Level 1", 0), L2: level("L2", "Level 2", 3000) }, connections: [], settings: DEFAULT_SETTINGS,
  };
  return apply(base, [
    { type: "create_element", kind: "beam", elementId: "beam", levelId: "L2", size: { widthMm: 200, depthMm: 400 },
      placement: { kind: "line", start: { x: 0, y: 1500 }, end: { x: 3000, y: 1500 } } },
    { type: "place_part", partId: "under", typeId: TYPE_ID, partType: cabinet(heightMm), levelId: "L1", position: { x: 1500, y: 1500 }, offsetMm: 600, rotationDeg: 0, mark: "C-1", values: {} },
    { type: "place_part", partId: "open", typeId: TYPE_ID, levelId: "L1", position: { x: 13000, y: 1500 }, offsetMm: 600, rotationDeg: 0, mark: "C-2", values: {} },
  ] as Command[]).model;
}

const SAVE = (heightMm: number): Command => ({ type: "save_part_types", types: [{ typeId: TYPE_ID, definition: cabinet(heightMm) }] }) as Command;
const HARD = { scope: "touched", types: ["hard"] } as const;

async function run(m: ModelState, heightMm: number): Promise<ScriptOutput> {
  const script = defineScript({
    kind: "layout", parameters: {}, reads: { levels: true, kinds: ["part_type", "part", "beam"] },
    run(ctx) {
      ctx.edit(SAVE(heightMm) as never);
      ctx.report("touched", checks.clashes(ctx, HARD).map((f) => f.elementIds));
    },
  });
  const slice = sliceModel(m, script.manifest.reads, [], serverProtocol().features);
  return withUpgradePolicy(() => true, () => runScript(script, { slice, values: {}, scriptHash: "sha256:type-edit-touches-instances" }));
}

const reported = <T>(output: ScriptOutput, label: string): T => {
  const row = output.report?.find((r) => r.label === label);
  if (!row) throw new Error(`Missing report row '${label}': ${JSON.stringify(output.report)}`);
  return row.value as T;
};

/** The ids the clash report gets after a run's edits, as bim_run_script reads them. */
function afterEdits(before: ModelState, output: ScriptOutput): { after: ModelState; touchedIds: readonly string[] } {
  let seen: { after: ModelState; touchedIds: readonly string[] } | undefined;
  withUpgradePolicy(() => true, () => checkScriptOutput(before, output, { features: serverProtocol().features, pictures: false, onAfterEdits(after, touchedIds) { seen = { after, touchedIds }; } }));
  if (!seen) throw new Error("the edits did not check");
  return seen;
}

describe("a part type edit touches its placed parts", () => {
  it("reuses the duplicate index across previews and committed revisions without leaking draft heights", () => {
    const base = apply(model(), [{
      type: "place_part", partId: "above", typeId: TYPE_ID, levelId: "L1", position: { x: 1500, y: 1500 },
      offsetMm: 2300, rotationDeg: 0, mark: "C-3", values: {},
    } as Command]).model;
    const builds = jest.spyOn(LintEngine.prototype, "build");
    try {
      const preview = (head: ModelState, height: number) => {
        const draft = apply(head, [SAVE(height)]);
        expect(draft.changedIds).toEqual([TYPE_ID]);
        return previewDuplicateReport(head, draft.model, draft.changedIds);
      };
      expect(preview(base, 2200)).toMatchObject({ total: 1, by_rule: { "duplicate-footprint": 1 } });
      expect(preview(base, 1500)?.total).toBe(0);
      expect(preview(base, 2200)?.total).toBe(1);
      const saved = apply(base, [SAVE(2200)]).model;
      expect(previewDuplicateReport(saved, saved, ["under"])?.total).toBe(1);
      expect(preview(saved, 1500)?.total).toBe(0);
      expect(builds).toHaveBeenCalledTimes(1);
    } finally {
      builds.mockRestore();
    }
  });

  it("the fixture is clear at 1,600 mm and clashes once the type is 2,200 mm tall", () => {
    expect(evaluateClashReport(model(), { scope: "all", types: ["hard"] }).total).toBe(0);
    const tall = evaluateClashReport(model(2200), { scope: "all", types: ["hard"] });
    expect(tall.findings?.map((f) => [...("elements" in f ? f.elements : f.elementIds)].sort())).toEqual([["beam", "under"]]);
  });

  it("withTypeInstances adds the live placed parts of an edited type, sorted, and nothing for other ids", () => {
    const m = model();
    expect(withTypeInstances(m.elements, [TYPE_ID])).toEqual({ ids: [TYPE_ID, "open", "under"], added: 2, omitted: 0 });
    expect(withTypeInstances(m.elements, [TYPE_ID, "under"])).toEqual({ ids: [TYPE_ID, "under", "open"], added: 1, omitted: 0 });
    expect(withTypeInstances(m.elements, ["beam"])).toEqual({ ids: ["beam"], added: 0, omitted: 0 });
    expect(withTypeInstances(m.elements, [TYPE_ID], 1)).toEqual({ ids: [TYPE_ID, "open"], added: 1, omitted: 1 });
  });

  it("checks.clashes with scope touched in the script reports the placed part the taller type pushed into the beam", async () => {
    const out = await run(model(), 2200);
    expect(reported<string[][]>(out, "touched").map((ids) => [...ids].sort())).toEqual([["beam", "under"]]);
  });

  it("the post-edit clash report (bim_run_script's clashes option, scope touched) counts it", async () => {
    const before = model();
    const out = await run(before, 2200);
    const { after, touchedIds } = afterEdits(before, out);
    expect(touchedIds).toEqual([TYPE_ID]);
    const report = evaluateClashReport(after, { ...HARD, detail: "compact" }, touchedIds, before);
    expect(report).toMatchObject({ scope: "touched", total: 1, by_rule: { "clash-hard": 1 } });
    expect(report.warning).toBeUndefined();
    // The self-clash guard reads the same parts.
    expect(evaluateSelfClashes(before, out, { features: serverProtocol().features })).toMatchObject({ evaluated: true, checkedElementCount: 2, total: 1 });
  });

  it("the landed verification counts the clash as introduced by the taller type, and resolved by the reverse edit", () => {
    const before = model();
    const up = apply(before, [SAVE(2200)]);
    expect(up.changedIds).toEqual([TYPE_ID]);
    const raised = verifyLanded({ before, after: up.model, preview: { base: before, after: up.model, changedIds: up.changedIds } });
    expect(raised.verdict).toBe("verified with new findings");
    expect(raised.findings.introduced.map((f) => [f.rule, [...f.element_ids].sort()])).toEqual([["clash-hard", ["beam", "under"]]]);
    expect(raised.findings.resolved).toBe(0);

    const down = apply(up.model, [SAVE(1600)]);
    const lowered = verifyLanded({ before: up.model, after: down.model, preview: { base: up.model, after: down.model, changedIds: down.changedIds } });
    expect(lowered.verdict).toBe("verified");
    expect(lowered.findings).toMatchObject({ introduced: [], already_present: 0 });
    expect(lowered.findings.resolved).toBe(1);
  });

  it("one save can change two types while keeping multiple instance overrides", () => {
    const other = "pt-other";
    const placed = apply(model(), [{
      type: "place_part", partId: "other-under", typeId: other, levelId: "L1", position: { x: 2400, y: 1500 },
      offsetMm: 600, rotationDeg: 0, mark: "C-3", values: { room: "101", finish: "oak" },
      partType: { ...cabinet(1600), instanceParams: [{ name: "room", label: "Room", kind: "text" }, { name: "finish", label: "Finish", kind: "text" }] },
    } as Command]).model;
    const changed = apply(placed, [{ type: "set_parameters", id: "other-under", scope: "instance", values: { room: "102", finish: "ash" } } as Command]).model;
    const types = [other, TYPE_ID].map((typeId) => ({ typeId, definition: cabinet(2200) }));
    // Dropping stored overrides without permission must still fail.
    expect(() => apply(changed, [{ type: "save_part_types", types } as Command])).toThrow(/drops instance/);
    const saved = apply(changed, [{ type: "save_part_types", preserveInstanceParams: true, types } as Command]);
    expect(saved.model.elements["other-under"]).toMatchObject({ values: { room: "102", finish: "ash" } });
    expect(new Set(saved.changedIds)).toEqual(new Set([other, TYPE_ID]));
    expect(evaluateClashReport(saved.model, HARD, saved.changedIds).total).toBe(2);
    expect(evaluateClashReport(saved.model, { ...HARD, ids: ["open"] }, saved.changedIds).total).toBe(0);
    expect(verifyLanded({ before: changed, after: saved.model, preview: { base: changed, after: saved.model, changedIds: saved.changedIds } }).findings.introduced.filter((f) => f.rule === "clash-hard")).toHaveLength(2);
  });

  it("past the reach limit the touched report reads the first parts by id and says how many it left out", () => {
    const m = model(2200);
    const extra = Array.from({ length: TYPE_INSTANCE_REACH_LIMIT }, (_, i) => [`zz-${i}`, { ...m.elements.open, id: `zz-${i}`, position: { x: 20000 + i * 1000, y: 1500 } }]);
    // Only the last id clashes. Expanding the first 5,000 ids again would incorrectly count it.
    const { under, ...rest } = m.elements;
    const big = { ...m, elements: { ...rest, ...Object.fromEntries(extra), "zzz-under": { ...under, id: "zzz-under" } } } as ModelState;
    const reach = withTypeInstances(big.elements, [TYPE_ID]);
    expect(reach).toMatchObject({ added: TYPE_INSTANCE_REACH_LIMIT, omitted: 2 });
    expect(reach.ids.slice(1, 3)).toEqual(["open", "zz-0"]);
    const report = evaluateClashReport(big, { scope: "touched", types: ["hard"], detail: "summary" }, [TYPE_ID]);
    expect(report.warning).toContain(`reaches ${TYPE_INSTANCE_REACH_LIMIT + 2} placed elements`);
    expect(report.warning).toContain("other 2");
    expect(report.total).toBe(0);
    expect(evaluateOpenEnds(big, { scope: "touched" }, [TYPE_ID]).summary).toContain("other 2");
    const guard = evaluateSelfClashesOnModel(big, [TYPE_ID]);
    expect(guard).toMatchObject({ total: 0, scopeWarning: report.warning });
    expect(guard.summary).not.toContain("guard passed");
    const explicit = evaluateClashReport(big, { ...HARD, ids: ["zzz-under"] }, [TYPE_ID]);
    expect(explicit.warning).toBeUndefined();
    expect(explicit.total).toBe(1);
  });
});
