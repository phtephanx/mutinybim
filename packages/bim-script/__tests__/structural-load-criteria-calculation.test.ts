/** @jest-environment node */
import { DEFAULT_SETTINGS, GLOBAL_PARTITION, asElementId, asRevision, canonicalJson, commandSchema, executeCommand, type BimElement, type ModelState } from "@permitzip/bim-kernel";
import { PackSet, withPackSet } from "@permitzip/bim-kernel/packs";
import { installedFirstPartyPacks } from "@permitzip/bim-pack";
import { defineScript, runScript, sliceModel, structural, units } from "../src";

const SET = PackSet.create([...installedFirstPartyPacks()]);

function baseModel(): ModelState {
  const levelId = asElementId("L1");
  const level = {
    id: levelId, version: 1, authoredRev: {}, kind: "level", name: "Level 1", elevationMm: 0, partition: GLOBAL_PARTITION,
  } as unknown as BimElement;
  const beamId = asElementId("B1");
  const beam = {
    id: beamId, version: 1, authoredRev: {}, kind: "beam", sectionName: "W16x26",
    start: { x: 0, y: 0 }, end: { x: 6096, y: 0 },
    placement: { kind: "line", levelId, start: { x: 0, y: 0 }, end: { x: 6096, y: 0 }, startOffsetMm: 0, endOffsetMm: 0, lateral: "center", vertical: "top" },
    partition: { level: "Level 1", zone: "Z1", discipline: "structural" },
  } as unknown as BimElement;
  return {
    modelId: "issue79-simple-beam-adapter", revision: asRevision(0), elements: { [levelId]: level, [beamId]: beam },
    connections: [], settings: DEFAULT_SETTINGS,
  };
}

function saveCriteria(
  model: ModelState,
  value: number | undefined,
  classification: "floor" | "roof" = "floor",
  criterion: "superimposedDeadLoad" | "floorLiveLoad" | "roofLiveLoad" | "snowLoad" = "floorLiveLoad",
): ModelState {
  const command = commandSchema.parse({
    type: "save_catalog_entry",
    entry: {
      type: "structural_load_criteria", name: "Project",
      levels: { L1: { classification, ...(value === undefined ? {} : { [criterion]: { value, unit: "psf", source: "Synthetic test criterion" } }) } },
    },
  });
  const result = withPackSet(SET, () => executeCommand(model, command));
  if (!result.ok) throw new Error(result.error.message);
  return { ...result.model, revision: asRevision(Number(model.revision) + 1) };
}

function withRecordedAsce7(model: ModelState): ModelState {
  const id = asElementId("COR-ASCE7");
  const determination = {
    id, version: 1, authoredRev: {}, kind: "determination", partition: GLOBAL_PARTITION,
    determination: {
      subject: { kind: "model" }, key: "code_of_record.structural.asce7", value: "ASCE/SEI 7 2022", edition: "2022",
      inputs: [
        { key: "instrument", value: "ASCE/SEI 7" }, { key: "edition", value: "2022" },
        { key: "source_reference", value: "Synthetic Code of Record fixture; not an adopted project record." },
      ],
      reasoning: "Synthetic test fixture.", decidedBy: "Test reviewer", decidedAt: "2026-01-01T00:00:00.000Z", confidence: "high", status: "recorded",
    },
  } as unknown as BimElement;
  return { ...model, elements: { ...model.elements, [id]: determination } };
}

function script(input: Parameters<typeof structural.simpleBeamFromCriteria>[1]) {
  return defineScript({
    kind: "check",
    reads: { levels: true, kinds: ["beam", "service_catalog", "determination"], calc: ["struct.simple_beam"] },
    parameters: {},
    run(ctx) { ctx.report("calculation", structural.simpleBeamFromCriteria(ctx, input)); },
  });
}

async function run(model: ModelState, input: Parameters<typeof structural.simpleBeamFromCriteria>[1]): Promise<{ batchCount: number; report: Record<string, unknown> }> {
  const definition = script(input);
  const output = await runScript(definition, {
    slice: sliceModel(model, definition.manifest.reads), values: {}, scriptHash: "sha256:issue79-criteria-calc", packs: SET,
  });
  if (output.kind !== "edits") throw new Error(`Expected a read-only check output; got ${output.kind}.`);
  const report = output.report?.find((item) => item.label === "calculation")?.value;
  if (!report || typeof report !== "object") throw new Error("The script did not report its calculation result.");
  return { batchCount: output.batches.length, report: report as Record<string, unknown> };
}

function runValue(result: Record<string, unknown>, key: string): number | undefined {
  const calculation = result.calculation as { run?: { values?: readonly { key: string; value: number }[] } };
  return calculation.run?.values?.find((item) => item.key === key)?.value;
}

describe("explicit saved Structural criteria to simple-beam calculation", () => {
  it("uses one saved criterion and explicit width/support inputs in the existing calc, with no mutation or combination", async () => {
    const model = withRecordedAsce7(saveCriteria(baseModel(), 50));
    const before = canonicalJson(model);
    const { batchCount, report } = await run(model, {
      beamId: "B1", criterion: "floorLiveLoad", tributaryWidth: units.ft(12), supportCondition: "simply_supported",
      elasticModulus: units.of("stress", 29000, "ksi"), momentOfInertia: units.of("second_moment_of_area", 301, "in4"),
    });
    expect(report).toMatchObject({
      calc: "struct.simple_beam", beamId: "B1", levelId: "L1", criterion: "floorLiveLoad", criterionSource: "Synthetic test criterion",
      areaLoadPsf: 50, tributaryWidthFt: 12, lineLoadPlf: 600, spanFt: 20,
      assumptions: { supportCondition: "simply_supported", loadCombinationApplied: false, structuralSelfWeightIncluded: false, otherCriteriaCombined: false, modelMutated: false, deflection: "calculated" },
      governingLoadingStandard: { status: "recorded", instrument: "ASCE/SEI 7", edition: "2022", sourceReference: "Synthetic Code of Record fixture; not an adopted project record." },
    });
    expect(runValue(report, "start_reaction")).toBe(6000);
    expect(runValue(report, "end_reaction")).toBe(6000);
    expect(runValue(report, "max_moment")).toBe(30000);
    expect(runValue(report, "max_moment_at")).toBe(10);
    // Independent closed form: Δ = 5wL⁴/(384EI), with w=50 lbf/in, L=240 in,
    // E=29,000,000 psi, I=301 in⁴. Calc output rounds to 0.247 in.
    expect(runValue(report, "max_deflection")).toBe(0.247);
    expect(runValue(report, "max_deflection_at")).toBe(10);
    const calculation = report.calculation as { run?: { issues?: readonly { message: string }[] } };
    expect(calculation.run?.issues?.map((issue) => issue.message)).toContain("One supplied service-level load case, unfactored. Load combinations are not applied.");
    expect(batchCount).toBe(0);
    expect(canonicalJson(model)).toBe(before);
  });

  it("accepts explicit zero, preserves the no-deflection statics path when E and I are absent, and converts units", async () => {
    const model = saveCriteria(baseModel(), 0);
    const { report } = await run(model, {
      beamId: "B1", criterion: "floorLiveLoad", tributaryWidth: units.of("length", 144, "in"), supportCondition: "simply_supported",
    });
    expect(report).toMatchObject({ areaLoadPsf: 0, tributaryWidthFt: 12, lineLoadPlf: 0, spanFt: 20, assumptions: { deflection: "not_calculated_missing_EI" } });
    expect(runValue(report, "start_reaction")).toBe(0);
    expect(runValue(report, "max_moment")).toBe(0);
    const calculation = report.calculation as { run?: { values?: readonly { key: string }[] } };
    expect(calculation.run?.values?.some((item) => item.key.startsWith("max_deflection"))).toBe(false);
  });

  it("uses exactly the one selected roof criterion and never combines roof live load with snow", async () => {
    const model = baseModel();
    const command = commandSchema.parse({
      type: "save_catalog_entry", entry: { type: "structural_load_criteria", name: "Project", levels: {
        L1: { classification: "roof", roofLiveLoad: { value: 20, unit: "psf" }, snowLoad: { value: 25, unit: "psf" } },
      } },
    });
    const result = withPackSet(SET, () => executeCommand(model, command));
    if (!result.ok) throw new Error(result.error.message);
    const saved = { ...result.model, revision: asRevision(Number(model.revision) + 1) };
    const { report } = await run(saved, {
      beamId: "B1", criterion: "snowLoad", tributaryWidth: units.ft(12), supportCondition: "simply_supported",
    });
    expect(report).toMatchObject({ criterion: "snowLoad", areaLoadPsf: 25, lineLoadPlf: 300, assumptions: { otherCriteriaCombined: false } });
    expect(runValue(report, "start_reaction")).toBe(3000);
    expect(runValue(report, "max_moment")).toBe(15000);
  });

  it("refuses missing criteria, an unset field, an inapplicable classification, and equipment allowance", async () => {
    const input = { beamId: "B1", criterion: "floorLiveLoad" as const, tributaryWidth: units.ft(12), supportCondition: "simply_supported" as const };
    await expect(run(baseModel(), input)).rejects.toThrow("No saved Structural Load Criteria record exists");
    await expect(run(saveCriteria(baseModel(), undefined), input)).rejects.toThrow("floorLiveLoad is unset");
    await expect(run(saveCriteria(baseModel(), 50, "roof"), input)).rejects.toThrow("not applicable to the saved roof level");
    await expect(run(saveCriteria(baseModel(), 50), { ...input, criterion: "equipmentAllowance" })).rejects.toThrow("not actual equipment weight");
  });

  it("refuses missing or unsupported geometry, invalid width, unsupported supports, and only-half stiffness", async () => {
    const model = saveCriteria(baseModel(), 50);
    const input = { beamId: "B1", criterion: "floorLiveLoad" as const, tributaryWidth: units.ft(12), supportCondition: "simply_supported" as const };
    await expect(run(model, { ...input, beamId: "missing" })).rejects.toThrow("is missing from the script's model read");
    const noGeometry = { ...model, elements: { ...model.elements, B1: { ...model.elements.B1!, placement: undefined } as BimElement } };
    await expect(run(noGeometry, input)).rejects.toThrow("has no readable line geometry");
    await expect(run(model, { ...input, tributaryWidth: 12 as never })).rejects.toThrow("Use a typed measure for ft");
    await expect(run(model, { ...input, elasticModulus: 29000 as never, momentOfInertia: 301 as never })).rejects.toThrow("Use a typed measure for ksi");
    await expect(run(model, { ...input, criterion: ["equipmentAllowance"] as never })).rejects.toThrow("Choose a single saved criterion");
    await expect(run(model, { ...input, criterion: "unknownLoad" as never })).rejects.toThrow("Choose a single saved criterion");
    await expect(run(model, { ...input, tributaryWidth: units.ft(0) })).rejects.toThrow("Explicit tributary width must be finite and greater than zero");
    await expect(run(model, { ...input, supportCondition: "fixed_fixed" as never })).rejects.toThrow("supports only an explicitly confirmed simply supported beam");
    await expect(run(model, { ...input, elasticModulus: units.of("stress", 29000, "ksi") })).rejects.toThrow("Deflection requires both E and I");
    await expect(run(model, { ...input, tributaryWidth: units.of("area", 120, "ft2") as never })).rejects.toThrow("Area can't be written in feet");
  });
});
