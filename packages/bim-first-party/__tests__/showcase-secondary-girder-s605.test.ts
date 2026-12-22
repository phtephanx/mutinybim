/** @jest-environment node */
import { buildSheetSceneFor, fieldProviderRegistry, sceneToSvg, sheetProof, type ModelState, type ScheduleDefinitionV2 } from "@permitzip/bim-kernel";
import { openScheduleWithFallback } from "@permitzip/bim-kernel/schedules";
import { PackSet, installedFirstPartyPacks, runPackCalc } from "@permitzip/bim-pack";
import { withModelStatePacks } from "@permitzip/bim-kernel/packs";
import { structuralLoadPath, type LoadPathResult } from "@permitzip/bim-pack-structural";
import { createShowcaseDemoModel } from "../src/seed/showcase";

const SHEET = "sheet-s605-secondary-girder";
const model = createShowcaseDemoModel("showcase-s605-secondary-girder");
const SET = PackSet.create(installedFirstPartyPacks());

const SHEAR_SCHEDULE: ScheduleDefinitionV2 = {
  name: "S-605 shear verification",
  source: { kind: "classes", classes: ["struct.beam"], includeSubclasses: true },
  columns: [
    { id: "mark", kind: "field", path: "mark", heading: "MARK" },
    { id: "max_shear", kind: "field", path: "max_shear", heading: "MAX SHEAR", unit: "N", precision: { kind: "decimals", digits: 2 } },
  ],
  filters: [],
  sort: [{ path: "mark", direction: "asc" }],
  groups: [],
  grandTotals: false,
  itemize: true,
  presentation: { kind: "list" },
  display: { textSizeMm: 2.3, emptyText: "NONE" },
};

function withOffset(modelToChange: ModelState, connectorToleranceMm: number, offsetMm: number): ModelState {
  const elements = { ...modelToChange.elements };
  for (const id of ["s605-beam-b1", "s605-beam-b2"]) {
    const beam = elements[id];
    if (beam?.kind !== "beam" || beam.placement?.kind !== "line") throw new Error(`Missing placed secondary beam ${id}`);
    elements[id] = { ...beam, placement: { ...beam.placement, startOffsetMm: offsetMm } };
  }
  return { ...modelToChange, elements, settings: { ...modelToChange.settings, connectorToleranceMm } };
}

function girderShear(result: LoadPathResult): number {
  const girder = result.beams.find((beam) => beam.id === "s605-beam-g1");
  if (!girder) throw new Error("Missing S-605 girder");
  return girder.maxShear;
}

describe("Showcase S-605: secondary beam reactions into a girder", () => {
  it("uses explicit instance supports and transfers both secondary reaction sets into G1", () => {
    const result = withModelStatePacks(model, () => structuralLoadPath(model));
    const beams = new Map(result.beams.map((beam) => [beam.id, beam]));
    const b1 = beams.get("s605-beam-b1");
    const b2 = beams.get("s605-beam-b2");
    const girder = beams.get("s605-beam-g1");
    expect(b1?.startSupport).toMatchObject({ kind: "girder", id: "s605-beam-g1" });
    expect(b2?.startSupport).toMatchObject({ kind: "girder", id: "s605-beam-g1" });
    expect(b1?.endSupport).toMatchObject({ kind: "column", id: "s605-c-C-B1" });
    expect(b2?.endSupport).toMatchObject({ kind: "column", id: "s605-c-C-B2" });
    expect(girder?.pointLoads.filter((point) => point.sourceMemberId === "s605-beam-b1").map((point) => point.loadCase)).toEqual(["dead", "live"]);
    expect(girder?.pointLoads.filter((point) => point.sourceMemberId === "s605-beam-b2").map((point) => point.loadCase)).toEqual(["dead", "live"]);
    expect(result.footings.find((footing) => footing.id === "s605-f-C-G1")?.load.live).toBeGreaterThan(0);
  });

  it("renders the support evidence and analysis boundary on S-605", () => {
    const svg = sceneToSvg(buildSheetSceneFor(model, SHEET, { projectName: "Showcase" })).replace(/\u00a0/g, " ");
    for (const mark of ["B1", "B2", "G1"]) expect(svg).toContain(`>${mark}</text>`);
    expect(svg.match(/>W16X26<\/text>/g)).toHaveLength(3);
    expect(svg).toContain("SECONDARY BEAMS FRAME INTO G1");
    expect(svg).toContain("CROSSING ALONE DOES NOT MAKE A SUPPORT.");
    expect(svg).toContain("NO LRFD/ASD COMBINATIONS");
    expect(model.elements[SHEET]).toMatchObject({ kind: "sheet", number: "S-605" });
    expect(sheetProof(model, SHEET, { projectName: "Showcase" }).counts).toMatchObject({ unit_leak: 0, viewport_overhang: 0 });
  });

  it("uses configured connector tolerance consistently through the calculation registry, Inspector field reader, and schedule reader", () => {
    const configured = withOffset(model, 25, 20);
    const expectedN = 36_253.006;

    const calculation = withModelStatePacks(configured, () => runPackCalc(SET, { calc: "struct.gravity_load_path", inputs: {}, model: configured }));
    expect(calculation.ok).toBe(true);
    if (!calculation.ok) throw new Error(calculation.reason);
    const calculatedDetail = calculation.run.detail as LoadPathResult;
    expect(girderShear(calculatedDetail)).toBeCloseTo(expectedN, 3);

    // This is the same registered provider call used by SelectionPanel's Inspector fields.
    const inspectorValue = withModelStatePacks(configured, () => {
      const field = fieldProviderRegistry().field("struct.beam_steel", "max_shear");
      const girder = configured.elements["s605-beam-g1"];
      if (!field?.read || !girder) throw new Error("Missing Inspector max-shear field");
      return field.read(girder, {
        elements: configured.elements,
        connectorToleranceMm: configured.settings.connectorToleranceMm,
      });
    });
    expect(inspectorValue).toBeCloseTo(expectedN, 3);

    // The schedule uses the standard openScheduleWithFallback → FieldReaders path.
    const scheduled = withModelStatePacks(configured, () => openScheduleWithFallback(configured, SHEAR_SCHEDULE, { viewId: "s605-shear", revision: configured.revision }).rows());
    const shearColumn = scheduled.values.get("max_shear");
    if (shearColumn?.type !== "quantity") throw new Error("Schedule max-shear column is not numeric");
    const girderRow = scheduled.elementIds.indexOf("s605-beam-g1");
    expect(girderRow).toBeGreaterThanOrEqual(0);
    expect(shearColumn.values[girderRow]).toBeCloseTo(expectedN, 3);
    // The schedule keeps canonical SI internally while using the model's default imperial display unit.
    expect(scheduled.columns.find((column) => column.id === "max_shear")?.unit).toBe("lbf");
  });

  it("preserves default, absent-settings, and outside-tolerance behavior", () => {
    const offset = withOffset(model, 0.5, 20);
    const defaultResult = withModelStatePacks(offset, () => structuralLoadPath(offset));
    expect(defaultResult.beams.find((beam) => beam.id === "s605-beam-b1")?.startSupport).toBeNull();
    expect(defaultResult.problems.some((problem) => problem.includes("model connector tolerance"))).toBe(true);

    // Older/partial schedule models may omit settings; the Structural reader keeps the kernel's existing default tolerance.
    const noScheduleSettings = { elements: offset.elements };
    const absentSettingsRows = withModelStatePacks(offset, () => openScheduleWithFallback(noScheduleSettings, SHEAR_SCHEDULE, { viewId: "s605-no-settings", revision: offset.revision }).rows());
    const absentSettingsColumn = absentSettingsRows.values.get("max_shear");
    if (absentSettingsColumn?.type !== "quantity") throw new Error("Schedule max-shear column is not numeric");
    const absentSettingsGirder = absentSettingsRows.elementIds.indexOf("s605-beam-g1");
    const directDefault = girderShear(defaultResult);
    expect(absentSettingsColumn.values[absentSettingsGirder]).toBeCloseTo(directDefault, 6);

    const outside = withOffset(model, 25, 26);
    const outsideResult = withModelStatePacks(outside, () => structuralLoadPath(outside));
    expect(outsideResult.beams.find((beam) => beam.id === "s605-beam-b1")?.startSupport).toBeNull();
    expect(outsideResult.problems.some((problem) => problem.includes("model connector tolerance"))).toBe(true);
    expect(girderShear(outsideResult)).not.toBeCloseTo(36_253.006, 3);

    // A legacy direct field caller with no context tolerance also uses the established default.
    const legacyFieldValue = withModelStatePacks(offset, () => {
      const field = fieldProviderRegistry().field("struct.beam_steel", "max_shear");
      const girder = offset.elements["s605-beam-g1"];
      if (!field?.read || !girder) throw new Error("Missing Structural max-shear field");
      return field.read(girder, { elements: offset.elements });
    });
    expect(legacyFieldValue).toBeCloseTo(directDefault, 6);
  });
});
