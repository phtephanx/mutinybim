/** @jest-environment node */
import { CATALOG_ENTRY_POINT, DEFAULT_SETTINGS, GLOBAL_PARTITION, applyChangeset, asElementId, asRevision, canonicalJson, catalogElementId, commandSchema, executeCommand, planCommit, withUpgradePolicy, type BimElement, type Command, type ModelState } from "@permitzip/bim-kernel";
import { PACK_READ_POINT, PackSet, WHOLE_MODEL_READ_SCOPE, withPackSet } from "@permitzip/bim-kernel/packs";
import { installedFirstPartyPacks } from "@permitzip/bim-pack";
import { defineScript, runScript, searchReference, sliceModel, structural, type ScriptOutput } from "@permitzip/bim-script";
import {
  STRUCTURAL_LOAD_CRITERIA_NAME,
  STRUCTURAL_LOAD_CRITERIA_TYPE,
  STRUCTURAL_LOAD_CRITERIA_READ,
  STRUCTURAL_CATALOG_ENTRY_ROWS,
  structuralAreaLoadSchema,
  structuralLoadClassificationEvidence,
  structuralLoadCriteriaEntrySchema,
  structuralLoadCriteriaRecordState,
  structuralLoadValueRead,
  structuralLoadPath,
  STRUCTURAL_LOADING_STANDARD_KEY,
  structuralLoadingStandardOfRecord,
} from "../src";
import { twoBayFrame, GROUND, ROOF } from "./two-bay-frame";

const SET = PackSet.create([...installedFirstPartyPacks()]);
const modelWithLevels = (): ModelState => {
  const level = (id: string, name: string, elevationMm: number, buildingStory?: boolean): BimElement => ({
    id: asElementId(id), version: 1, authoredRev: {}, kind: "level", name, elevationMm, partition: GLOBAL_PARTITION,
    ...(buildingStory !== undefined ? { buildingStory } : {}),
  } as unknown as BimElement);
  const ground = level("L1", "Roof-like name", 0, true);
  const roof = level("L2", "Level 2", 4000);
  return { modelId: "load-criteria-test", revision: asRevision(0), elements: { [ground.id]: ground, [roof.id]: roof }, connections: [], settings: DEFAULT_SETTINGS };
};

function save(model: ModelState, levels: Record<string, unknown>): ModelState {
  const command = commandSchema.parse({ type: "save_catalog_entry", entry: { type: STRUCTURAL_LOAD_CRITERIA_TYPE, name: STRUCTURAL_LOAD_CRITERIA_NAME, levels } });
  const result = withPackSet(SET, () => executeCommand(model, command));
  if (!result.ok) throw new Error(result.error.message);
  return { ...result.model, revision: asRevision(Number(model.revision) + 1) };
}

function readReport(output: ScriptOutput): unknown {
  return output.kind === "edits" ? output.report?.find((row) => row.label === "criteria")?.value : undefined;
}

function loadingStandardRecord(id: string, status: "draft" | "recorded", instrument = "ASCE/SEI 7"): BimElement {
  return {
    id: asElementId(id), version: 1, authoredRev: {}, kind: "determination", partition: GLOBAL_PARTITION,
    determination: {
      subject: { kind: "model" }, key: STRUCTURAL_LOADING_STANDARD_KEY, value: `${instrument} 2022`, edition: "2022",
      inputs: [
        { key: "instrument", value: instrument }, { key: "edition", value: "2022" },
        { key: "adopted_as", value: "2022 IBC project adoption" }, { key: "source_reference", value: "Owner's adopted-code schedule, row 4" },
      ],
      reasoning: "Synthetic Code of Record test fixture.", decidedBy: "Test reviewer", decidedAt: "2026-01-01T00:00:00.000Z", confidence: "high", status,
    },
  } as unknown as BimElement;
}

const criteriaReader = (levelId?: string) => defineScript({
  kind: "check",
  reads: { levels: true, kinds: ["service_catalog", "determination"] },
  parameters: {},
  run(ctx) { ctx.report("criteria", structural.loadCriteria(ctx, levelId ? { levelId } : {})); },
});

describe("Structural project load criteria", () => {
  it("discovers the criteria reader from structural loading-assumption language", () => {
    const rank = searchReference("get structural loading assumptions from the model")
      .findIndex((hit) => hit.name === "structural.loadCriteria");
    expect(rank).toBeGreaterThanOrEqual(0);
    expect(rank).toBeLessThan(3);
  });

  it("registers a single typed Project catalog record and validates psf, nonnegative, finite loads", () => {
    expect(STRUCTURAL_CATALOG_ENTRY_ROWS).toContainEqual(expect.objectContaining({ type: STRUCTURAL_LOAD_CRITERIA_TYPE, idPrefix: "structural" }));
    expect(SET.packItems(CATALOG_ENTRY_POINT).map((row) => row.type)).toContain(STRUCTURAL_LOAD_CRITERIA_TYPE);
    expect(SET.packItems(PACK_READ_POINT).map((read) => read.id)).toContain("structural.load_criteria");
    expect(structuralAreaLoadSchema.safeParse({ value: 0, unit: "psf" }).success).toBe(true);
    for (const bad of [{ value: -1, unit: "psf" }, { value: Number.NaN, unit: "psf" }, { value: Infinity, unit: "psf" }, { value: 5, unit: "kPa" }, { value: 5, unit: "psf", source: " " }]) {
      expect(structuralAreaLoadSchema.safeParse(bad).success).toBe(false);
    }
    expect(structuralLoadCriteriaEntrySchema.safeParse({ type: STRUCTURAL_LOAD_CRITERIA_TYPE, name: "Project", levels: { L1: { classification: "floor", superimposedDeadLoad: { value: 0, unit: "psf" } } } }).success).toBe(true);
    expect(structuralLoadCriteriaEntrySchema.safeParse({ type: STRUCTURAL_LOAD_CRITERIA_TYPE, name: "Floor 1", levels: {} }).success).toBe(false);
    expect(structuralLoadCriteriaEntrySchema.safeParse({ type: STRUCTURAL_LOAD_CRITERIA_TYPE, name: "Project", levels: { L1: { classification: "floor", floorLiveLoad: { value: -3, unit: "psf" } } } }).success).toBe(false);
  });

  it("keeps explicit zero distinct from missing criteria", () => {
    expect(structuralLoadValueRead(undefined)).toEqual({ status: "unset", value: null, unit: "psf", source: null });
    expect(structuralLoadValueRead({ value: 0, unit: "psf", source: "Owner confirmed no allowance" })).toEqual({ status: "set", value: 0, unit: "psf", source: "Owner confirmed no allowance" });
  });

  it("reads only a single recorded ASCE 7 Code of Record and never infers an edition", () => {
    expect(structuralLoadingStandardOfRecord({ elements: {} })).toMatchObject({ status: "unconfigured", edition: null, hasUnconfirmedDraft: false });
    expect(structuralLoadingStandardOfRecord({ elements: { draft: loadingStandardRecord("draft", "draft") } })).toMatchObject({ status: "unconfigured", hasUnconfirmedDraft: true });

    const recorded = loadingStandardRecord("asce7", "recorded");
    expect(structuralLoadingStandardOfRecord({ elements: { asce7: recorded } })).toMatchObject({
      status: "recorded", instrument: "ASCE/SEI 7", edition: "2022", sourceReference: "Owner's adopted-code schedule, row 4", adoptedAs: "2022 IBC project adoption",
    });
    // Drafts can coexist with a recorded determination without replacing it.
    const draft = loadingStandardRecord("draft", "draft", "IBC");
    expect(structuralLoadingStandardOfRecord({ elements: { asce7: recorded, draft } })).toMatchObject({
      status: "recorded", hasUnconfirmedDraft: true, instrument: "ASCE/SEI 7", edition: "2022",
    });
    expect(structuralLoadingStandardOfRecord({ elements: { asce7: recorded, draft, duplicate: loadingStandardRecord("duplicate", "recorded") } })).toMatchObject({
      status: "unresolved", hasUnconfirmedDraft: true, edition: null,
    });
    expect(structuralLoadingStandardOfRecord({ elements: { asce7: loadingStandardRecord("asce7", "recorded", "IBC") } })).toMatchObject({ status: "unresolved", edition: null });
    expect(structuralLoadingStandardOfRecord({ elements: { a: loadingStandardRecord("a", "recorded"), b: loadingStandardRecord("b", "recorded") } })).toMatchObject({ status: "unresolved", edition: null });
  });

  it("saves and reloads criteria by stable level ID, preserves other levels, and reports removed levels as orphaned", async () => {
    const first = save(modelWithLevels(), {
      L1: { classification: "floor", superimposedDeadLoad: { value: 0, unit: "psf", source: "Explicit project zero" }, floorLiveLoad: { value: 40, unit: "psf", source: "Owner design basis" } },
      L2: { classification: "roof", snowLoad: { value: 25, unit: "psf", source: "Project criteria" } },
    });
    const reloaded = JSON.parse(JSON.stringify(first)) as ModelState;
    expect(structuralLoadCriteriaRecordState(reloaded.elements)).toMatchObject({ status: "valid", entry: { levels: { L1: { classification: "floor", superimposedDeadLoad: { value: 0 }, floorLiveLoad: { value: 40 } }, L2: { classification: "roof", snowLoad: { value: 25 } } } } });

    const changed = save(reloaded, {
      L1: { classification: "floor", superimposedDeadLoad: { value: 0, unit: "psf", source: "Explicit project zero" }, floorLiveLoad: { value: 40, unit: "psf", source: "Owner design basis" } },
      L2: { classification: "roof", snowLoad: { value: 30, unit: "psf", source: "Revised criteria" } },
    });
    const idsReorderedAndRenamed = { ...changed, elements: { ...changed.elements, L1: { ...changed.elements.L1!, name: "Renamed level", elevationMm: 5000 } } };
    const script = criteriaReader("L1");
    const output = await runScript(script, { slice: sliceModel(idsReorderedAndRenamed, script.manifest.reads), values: {}, scriptHash: "sha256:structural-load-criteria", packs: SET });
    const report = readReport(output) as { recordStatus: string; appliedToAnalysis: boolean; levels: readonly { levelId: string; name: string; elevationMm: number; values: { superimposedDeadLoad: { status: string; value: number | null; source: string | null } } }[] };
    expect(report.recordStatus).toBe("saved");
    expect(report.appliedToAnalysis).toBe(false);
    expect(report.levels).toHaveLength(1);
    expect(report.levels[0]).toMatchObject({ levelId: "L1", name: "Renamed level", elevationMm: 5000, values: { superimposedDeadLoad: { status: "set", value: 0, source: "Explicit project zero" } } });

    const withoutL2 = { ...changed, elements: Object.fromEntries(Object.entries(changed.elements).filter(([id]) => id !== "L2")) } as ModelState;
    const all = criteriaReader();
    const orphanOutput = await runScript(all, { slice: sliceModel(withoutL2, all.manifest.reads), values: {}, scriptHash: "sha256:structural-load-criteria-orphan", packs: SET });
    expect(readReport(orphanOutput)).toMatchObject({ orphaned: [{ levelId: "L2", classification: "roof", values: { snowLoad: { status: "set", value: 30, unit: "psf", source: "Revised criteria" } } }] });
    const recreatedWithTheSameName = { id: asElementId("L3"), version: 1, authoredRev: {}, kind: "level", name: "Level 2", elevationMm: 4000, partition: GLOBAL_PARTITION } as unknown as BimElement;
    const replacementModel = { ...withoutL2, elements: { ...withoutL2.elements, [recreatedWithTheSameName.id]: recreatedWithTheSameName } };
    const replacementOutput = await runScript(all, { slice: sliceModel(replacementModel, all.manifest.reads), values: {}, scriptHash: "sha256:structural-load-criteria-recreated", packs: SET });
    const replacementReport = readReport(replacementOutput) as { levels: readonly unknown[]; orphaned: readonly unknown[] };
    expect(replacementReport.levels).toEqual(expect.arrayContaining([
      expect.objectContaining({ levelId: "L3", name: "Level 2", classification: null, values: expect.objectContaining({ snowLoad: { status: "unset", value: null, unit: "psf", source: null } }) }),
    ]));
    expect(replacementReport.orphaned).toEqual(expect.arrayContaining([
      expect.objectContaining({ levelId: "L2", classification: "roof" }),
    ]));
  });

  it("requires full level and catalog read scope and refuses an unknown stable ID", () => {
    const model = modelWithLevels();
    const refused = STRUCTURAL_LOAD_CRITERIA_READ.run(model, { levelId: "L1" }, undefined);
    expect(refused).toMatchObject({ refused: expect.stringContaining("reads: { levels: true }") });
    const withLevelsAndCatalog = { holdsAll: (kind: string) => kind === "level" || kind === "service_catalog" };
    expect(STRUCTURAL_LOAD_CRITERIA_READ.run(model, {}, withLevelsAndCatalog as never)).toMatchObject({ refused: expect.stringContaining('kinds: ["determination"]') });
    expect(STRUCTURAL_LOAD_CRITERIA_READ.run(model, { levelId: "not-a-level" }, WHOLE_MODEL_READ_SCOPE)).toMatchObject({ refused: expect.stringContaining("There is no model level") });
  });

  it("returns backward-compatible unset values when old models have no criteria record", async () => {
    const model = modelWithLevels();
    const script = criteriaReader();
    const output = await runScript(script, { slice: sliceModel(model, script.manifest.reads), values: {}, scriptHash: "sha256:structural-load-criteria-empty", packs: SET });
    expect(readReport(output)).toMatchObject({ recordStatus: "not_saved", appliedToAnalysis: false, levels: [
      { levelId: "L1", classification: null, values: { superimposedDeadLoad: { status: "unset", value: null }, floorLiveLoad: { status: "unset" } } },
      { levelId: "L2", classification: null, values: { snowLoad: { status: "unset", value: null } } },
    ] });
  });

  it("saves through the normal revision and undo path", () => {
    const start = modelWithLevels();
    const command = commandSchema.parse({ type: "save_catalog_entry", entry: { type: STRUCTURAL_LOAD_CRITERIA_TYPE, name: "Project", levels: { L1: { classification: "floor", floorLiveLoad: { value: 40, unit: "psf" } } } } }) as Command;
    const actor = { id: "issue79-test", name: "Issue 79 test", kind: "human" as const };
    const now = () => "2026-06-01T12:00:00.000Z";
    const saved = withPackSet(SET, () => withUpgradePolicy(() => true, () => planCommit(start, [], { idempotencyKey: "issue79-save", baseRevision: start.revision, actor, command }, now, [])));
    if (!saved.ok) throw new Error(saved.error.message);
    expect(canonicalJson(applyChangeset(start, saved.changeset))).toBe(canonicalJson(saved.model));
    const recordId = withPackSet(SET, () => catalogElementId(STRUCTURAL_LOAD_CRITERIA_TYPE, "Project"));
    expect(saved.model.elements[recordId]).toMatchObject({ kind: "service_catalog", entry: { type: STRUCTURAL_LOAD_CRITERIA_TYPE, levels: { L1: { floorLiveLoad: { value: 40 } } } } });
    const undone = withPackSet(SET, () => withUpgradePolicy(() => true, () => planCommit(saved.model, [saved.changeset], {
      idempotencyKey: "issue79-undo", baseRevision: saved.model.revision, actor,
      command: { type: "undo", revision: saved.changeset.revision },
    }, now, [saved.changeset])));
    if (!undone.ok) throw new Error(undone.error.message);
    expect(undone.model.elements[recordId]).toBeUndefined();
    expect(canonicalJson(applyChangeset(saved.model, undone.changeset))).toBe(canonicalJson(undone.model));
  });

  it("does not infer classification from names and keeps explicit modeled evidence as a suggestion only", () => {
    const base = modelWithLevels();
    const floorDeck = { id: asElementId("FD-1"), version: 1, authoredRev: {}, kind: "slab", classId: "struct.floor_deck", placement: { kind: "area", levelId: "L1" } } as unknown as BimElement;
    const roofDeck = { id: asElementId("RD-1"), version: 1, authoredRev: {}, kind: "slab", classId: "struct.roof_deck", placement: { kind: "area", levelId: "L2" } } as unknown as BimElement;
    const model = { ...base, elements: { ...base.elements, [floorDeck.id]: floorDeck, [roofDeck.id]: roofDeck } };
    const evidence = structuralLoadClassificationEvidence(model);
    expect(evidence.get(asElementId("L1"))).toMatchObject({ suggestion: "floor", status: "suggested", floorDeckIds: ["FD-1"], buildingStory: true });
    expect(evidence.get(asElementId("L2"))).toMatchObject({ suggestion: "roof", status: "suggested", roofDeckIds: ["RD-1"] });
    expect(structuralLoadCriteriaRecordState(model.elements)).toEqual({ status: "missing" });
    const conflict = { ...roofDeck, placement: { kind: "area" as const, levelId: "L1" } } as unknown as BimElement;
    const conflictingModel = { ...base, elements: { ...base.elements, [floorDeck.id]: floorDeck, [conflict.id]: conflict } };
    const recordsOnly = { holdsAll: (kind: string) => ["level", "service_catalog", "determination"].includes(kind) };
    expect(STRUCTURAL_LOAD_CRITERIA_READ.run(base, { levelId: "L1" }, recordsOnly)).toMatchObject({
      levels: [{ classificationEvidence: { suggestion: null, status: "unresolved" } }],
    });
    expect(STRUCTURAL_LOAD_CRITERIA_READ.run(conflictingModel, { levelId: "L1" }, WHOLE_MODEL_READ_SCOPE)).toMatchObject({
      levels: [{ classificationEvidence: { suggestion: null, status: "conflicting" } }],
    });
    expect(structuralLoadClassificationEvidence(conflictingModel).get(asElementId("L1"))).toMatchObject({ suggestion: null, status: "conflicting" });
  });

  it("saving criteria does not change the existing Structural gravity load path", () => {
    const model = twoBayFrame();
    const before = withPackSet(SET, () => structuralLoadPath(model));
    const withCriteria = save(model, { [ROOF]: { classification: "roof", superimposedDeadLoad: { value: 5, unit: "psf", source: "Not applied to analysis" } } });
    expect(withPackSet(SET, () => structuralLoadPath(withCriteria))).toEqual(before);
    expect(withCriteria.elements[GROUND]).toBe(model.elements[GROUND]);
  });
});
