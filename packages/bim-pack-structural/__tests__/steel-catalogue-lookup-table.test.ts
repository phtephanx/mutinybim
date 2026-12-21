/** @jest-environment node */
import { to } from "@permitzip/bim-units";
import { PackSet } from "@permitzip/bim-kernel/packs";
import { runPackCalc } from "@permitzip/bim-pack";
import {
  SIMPLE_BEAM_CALC,
  STEEL_FAMILIES,
  STEEL_SECTIONS_TABLE_SLOT,
  STRUCTURAL_PACK,
  importSteelShapes,
  recordSteelPropertyVerification,
  steelCatalogueFileSchema,
  steelCatalogueFromLookupTable,
  steelCatalogueFromSources,
  steelCatalogueTableProblems,
  steelCatalogueToLookupTable,
} from "../src";
import { SYNTH_SHAPES, synthTable, type SynthShape } from "./fixtures/synthetic-steel-shapes";

const SOURCE = {
  publication: "Synthetic steel shapes",
  release: "test-1",
  consistentWith: "synthetic fixture only",
  releaseDate: "test date",
  notice: "Invented values; no published table data.",
};
const imported = importSteelShapes(synthTable(), { source: SOURCE });
if (!imported.file) throw new Error(`Synthetic catalogue fixture failed import: ${JSON.stringify(imported.problems)}`);
const unverifiedFile = imported.file;
const verifiedFile = recordSteelPropertyVerification(unverifiedFile, "W99X1", "Ix", {
  method: "printed_reference",
  reference: "Synthetic test reference",
  location: "W99X1 test row, Ix column",
  checkedBy: "Synthetic test reviewer",
  checkedAt: "2026-01-01T00:00:00.000Z",
  note: "Synthetic fixture only; not engineering data.",
});
const SET = PackSet.create([STRUCTURAL_PACK]);

const calc = (inputs: Record<string, unknown>) => {
  const result = runPackCalc(SET, { calc: "struct.simple_beam", inputs });
  if (!result.ok) throw new Error(result.reason);
  return result.run;
};

describe("structural steel lookup-table adapter", () => {
  it("round-trips importer rows, all thirteen families, units, source and unverified status through lookup_table", () => {
    const table = steelCatalogueToLookupTable(unverifiedFile);
    expect(table.slot).toBe(STEEL_SECTIONS_TABLE_SLOT);
    expect(table.citation).toEqual({ source: SOURCE.publication, section: SOURCE.consistentWith, edition: SOURCE.release });
    expect(table.columns.find((column) => column.key === "customary:Ix")).toMatchObject({ unit: "in4" });
    expect(table.columns.find((column) => column.key === "metric:Ix")).toMatchObject({ unit: "mm4" });
    expect(steelCatalogueTableProblems(table)).toEqual([]);

    const catalogue = steelCatalogueFromLookupTable(table);
    expect(catalogue.size).toBe(SYNTH_SHAPES.length);
    expect([...new Set(catalogue.shapes().map((shape) => shape.family))].sort()).toEqual([...STEEL_FAMILIES].sort());
    expect(catalogue.source).toEqual(SOURCE);
    expect(catalogue.value("W99X1", "Ix")?.verified).toBe(false);
    for (const original of unverifiedFile.shapes) {
      const restored = catalogue.byId(original.manual);
      expect(restored).toMatchObject({ family: original.type, ediName: original.edi, metricLabel: original.metricManual, metricEdiName: original.metricEdi });
      expect(catalogue.value(original.manual, "Ix")?.raw).toBe(original.values.Ix);
      expect(catalogue.metricRaw(original.manual, "Ix")?.raw).toBe(original.metricValues.Ix);
    }
  });

  it("rejects malformed slots, column units, values and row widths at the table boundary", () => {
    const table = steelCatalogueToLookupTable(unverifiedFile);
    expect(steelCatalogueTableProblems({ ...table, slot: "struct.other" })).toContain(`The table slot must be ${STEEL_SECTIONS_TABLE_SLOT}.`);
    const badUnit = { ...table, columns: table.columns.map((column) => column.key === "customary:Ix" ? { ...column, unit: "in3" } : column) };
    expect(steelCatalogueTableProblems(badUnit).join(" ")).toContain("customary:Ix must use in4");
    const ixIndex = table.columns.findIndex((column) => column.key === "customary:Ix");
    const badValue = { ...table, rows: table.rows.map((row, index) => index === 1 ? row.map((value, i) => i === ixIndex ? "not-a-number" : value) : row) };
    expect(steelCatalogueTableProblems(badValue).join(" ")).toContain("Ix values must be finite numbers");
    const badWidth = { ...table, rows: table.rows.map((row, index) => index === 1 ? row.slice(1) : row) };
    expect(steelCatalogueTableProblems(badWidth).join(" ")).toContain("row 2 has");
  });

  it("downgrades legacy lookup-table-wide attestation markers to non-authorizing notes", () => {
    const table = steelCatalogueToLookupTable(unverifiedFile);
    const stateColumn = table.columns.findIndex((column) => column.key === "verification_state");
    const noteColumn = table.columns.findIndex((column) => column.key === "verification_note");
    const rows = table.rows.map((row, index) => index === 0
      ? row.map((cell, column) => column === stateColumn ? "attested" : column === noteColumn ? "Legacy table-wide note" : cell)
      : row);
    const migrated = steelCatalogueFromLookupTable({ ...table, rows });
    expect(migrated.legacyVerificationNote).toBe("Legacy table-wide note");
    expect(migrated.require("W99X1", ["Ix"], { verified: true })).toMatchObject({ ok: false, refusals: [{ reason: "unverified" }] });
  });

  it("preserves legacy v2 property notes through a table without authorizing them", () => {
    const original = unverifiedFile.shapes.find((shape) => shape.manual === "W99X1")!;
    const oldEvidence = {
      state: "verified",
      sourceValue: original.values.Ix,
      metricValue: original.metricValues.Ix,
      evidence: {
        method: "printed_reference",
        reference: "Legacy synthetic reference",
        location: "W99X1 row, Ix column",
        checkedBy: "Legacy synthetic reviewer",
        checkedAt: "2026-01-01T00:00:00.000Z",
      },
    };
    const legacy = {
      ...unverifiedFile,
      version: 2,
      shapes: unverifiedFile.shapes.map((shape) => {
        const oldShape = { ...shape } as Record<string, unknown>;
        delete oldShape.propertyVerification;
        delete oldShape.legacyPropertyVerification;
        return { ...oldShape, propertyVerification: shape.manual === "W99X1" ? { Ix: oldEvidence } : {} };
      }),
    };
    const migrated = steelCatalogueFileSchema.parse(legacy);
    expect(migrated.shapes.find((shape) => shape.manual === "W99X1")?.propertyVerification).toEqual({});
    const table = steelCatalogueToLookupTable(migrated);
    const legacyColumn = table.columns.findIndex((column) => column.key === "legacy-verification:Ix");
    const manualColumn = table.columns.findIndex((column) => column.key === "manual");
    const row = table.rows.find((candidate) => candidate[manualColumn] === "W99X1");
    expect(JSON.parse(String(row?.[legacyColumn]))).toEqual(oldEvidence);
    expect(steelCatalogueFromLookupTable(table).require("W99X1", ["Ix"], { verified: true }))
      .toMatchObject({ ok: false, refusals: [{ reason: "unverified" }] });
  });

  it("keeps mismatched metric data for audit but refuses to verify or calculate with it", () => {
    const row = verifiedFile.shapes.find((shape) => shape.manual === "W99X1")!;
    const evidence = row.propertyVerification.Ix!;
    // 100 in⁴ converts to 41.623 × 10⁶ mm⁴. Matching evidence text alone cannot fix a 100-fold scale error.
    const bad = {
      ...row,
      values: { ...row.values, Ix: "100" },
      metricValues: { ...row.metricValues, Ix: "0.416" },
      propertyVerification: { Ix: { ...evidence, sourceValue: "100", metricValue: "0.416" } },
    };
    const file = { ...verifiedFile, shapes: [bad] };
    expect(() => recordSteelPropertyVerification(file, bad.manual, "Ix", evidence.evidence)).toThrow(/metric/i);
    const table = steelCatalogueToLookupTable(file);
    const catalogue = steelCatalogueFromLookupTable(table);
    expect(catalogue.metricRaw(bad.manual, "Ix")?.raw).toBe("0.416");
    expect(catalogue.value(bad.manual, "Ix")?.verified).toBe(false);
    const run = calc({ span_ft: 20, uniform_plf: 500, elastic_modulus_ksi: 29000, steel_section: { designation: bad.manual, catalogue: table } });
    expect(run.values).toEqual([]);
    expect(run.issues[0]?.message).toMatch(/metric/i);
  });

  it("uses project over firm and explicit inline over both; invalid inline data does not fall back", () => {
    const changedIx = (value: number) => ({
      ...unverifiedFile,
      shapes: unverifiedFile.shapes.map((shape) => shape.type === "W"
        ? { ...shape, values: { ...shape.values, Ix: String(value) }, metricValues: { ...shape.metricValues, Ix: (value * 25.4 ** 4 / 1e6).toPrecision(3) } }
        : shape),
    });
    const firm = steelCatalogueToLookupTable(changedIx(500), { id: "firm:steel-sections" });
    const project = steelCatalogueToLookupTable(changedIx(300), { id: "project:steel-sections" });
    const inline = steelCatalogueToLookupTable(changedIx(100), { id: "inline:steel-sections" });
    const projectSelection = steelCatalogueFromSources({ firm: [firm], project: [project] });
    expect(projectSelection).toMatchObject({ ok: true, scope: "project" });
    if (projectSelection.ok) expect(to(projectSelection.catalogue.value("W99X1", "Ix")!.quantity, "in4")).toBeCloseTo(300, 10);
    const inlineSelection = steelCatalogueFromSources({ firm: [firm], project: [project], inline });
    expect(inlineSelection).toMatchObject({ ok: true, scope: "inline" });
    if (inlineSelection.ok) expect(to(inlineSelection.catalogue.value("W99X1", "Ix")!.quantity, "in4")).toBeCloseTo(100, 10);
    const invalidInline = { ...firm, slot: "struct.wrong" };
    const refused = steelCatalogueFromSources({ firm: [firm], project: [project], inline: invalidInline });
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.message).toContain("explicit structural steel catalogue was refused");
    const invalidProject = { ...project, columns: project.columns.map((column) => column.key === "customary:Ix" ? { ...column, unit: "in3" } : column) };
    const noFallback = steelCatalogueFromSources({ firm: [firm], project: [invalidProject] });
    expect(noFallback.ok).toBe(false);
    if (!noFallback.ok) expect(noFallback.message).toContain("project structural steel catalogue was refused");
    expect(steelCatalogueFromSources({}).ok).toBe(false);
  });

  it("feeds a verified catalogue Ix into the registered simple-beam calc and cites its source", () => {
    const table = steelCatalogueToLookupTable(verifiedFile);
    const shape = unverifiedFile.shapes.find((candidate) => candidate.type === "W") as SynthShape | undefined;
    if (!shape) throw new Error("No synthetic W shape in fixture");
    const ix = Number(unverifiedFile.shapes.find((candidate) => candidate.manual === shape.manual)?.values.Ix);
    const fromCatalogue = calc({
      span_ft: 20,
      uniform_plf: 500,
      elastic_modulus_ksi: 29000,
      steel_section: { designation: shape.manual, catalogue: table },
    });
    const direct = calc({ span_ft: 20, uniform_plf: 500, elastic_modulus_ksi: 29000, moment_inertia_in4: ix });
    expect(fromCatalogue.values.find((value) => value.key === "max_deflection")?.value).toBe(direct.values.find((value) => value.key === "max_deflection")?.value);
    expect(fromCatalogue.values.find((value) => value.key === "max_deflection")?.cite).toEqual(expect.arrayContaining([expect.objectContaining({ code: SOURCE.publication, clause: `${shape.manual} Ix` })]));
    expect(fromCatalogue.issues).toContainEqual(expect.objectContaining({ severity: "info", message: expect.stringMatching(/reviewer identity/i) }));
    expect(direct.issues.some((issue) => /reviewer identity/i.test(issue.message))).toBe(false);
    expect(fromCatalogue.steps).toEqual(expect.arrayContaining([expect.objectContaining({ label: "Section property", detail: expect.stringContaining("Synthetic test reviewer") })]));
    const restored = steelCatalogueFromLookupTable(table);
    expect(restored.require(shape.manual, ["Ix"], { verified: true }).ok).toBe(true);
    expect(restored.require(shape.manual, ["A"], { verified: true })).toMatchObject({ ok: false, refusals: [{ reason: "unverified" }] });
    expect(SIMPLE_BEAM_CALC.info.version).toBe("2.3.0");
  });

  it("invalidates property evidence when either source string changes", () => {
    for (const editedBlock of ["customary", "metric"] as const) {
      const changed = {
        ...verifiedFile,
        shapes: verifiedFile.shapes.map((shape) => shape.manual === "W99X1"
          ? editedBlock === "customary"
            ? { ...shape, values: { ...shape.values, Ix: "999" } }
            : { ...shape, metricValues: { ...shape.metricValues, Ix: "999" } }
          : shape),
      };
      const restored = steelCatalogueFromLookupTable(steelCatalogueToLookupTable(changed));
      expect(restored.require("W99X1", ["Ix"], { verified: true })).toMatchObject({ ok: false, refusals: [{ reason: "stale_verification" }] });
    }
  });

  it("rejects copied evidence on a different shape even when both source values match", () => {
    const table = steelCatalogueToLookupTable(verifiedFile);
    const manualIndex = table.columns.findIndex((column) => column.key === "manual");
    const shapeIndex = table.rows.findIndex((row) => row[0] === "shape" && row[manualIndex] === "W99X1");
    const copied = [...(table.rows[shapeIndex] ?? [])];
    for (const [key, value] of Object.entries({
      manual: "W-COPIED",
      edi: "W-COPIED",
      metric_manual: "W-COPIED-M",
      metric_edi: "W-COPIED-M",
    })) {
      const index = table.columns.findIndex((column) => column.key === key);
      copied[index] = value;
    }
    const payload = { ...table, rows: [...table.rows, copied] };
    const catalogue = steelCatalogueFromLookupTable(payload);
    expect(catalogue.value("W-COPIED", "Ix")?.raw).toBe(catalogue.value("W99X1", "Ix")?.raw);
    expect(catalogue.metricRaw("W-COPIED", "Ix")?.raw).toBe(catalogue.metricRaw("W99X1", "Ix")?.raw);
    expect(catalogue.require("W-COPIED", ["Ix"], { verified: true })).toMatchObject({ ok: false, refusals: [{ reason: "stale_verification" }] });

    const refused = calc({ span_ft: 20, uniform_plf: 500, elastic_modulus_ksi: 29000, steel_section: { designation: "W-COPIED", catalogue: payload } });
    expect(refused.values).toEqual([]);
    expect(refused.issues[0]?.message).toContain("shape, property, source or source values no longer match");
  });

  it.each(["designation", "family", "property key", "unit", "kind", "metric unit", "metric scale", "publication", "release"] as const)(
    "invalidates evidence when its %s identity changes",
    (identity) => {
      const base = steelCatalogueToLookupTable(verifiedFile);
      const col = (key: string) => base.columns.findIndex((column) => column.key === key);
      const updateCell = (rowIndex: number, key: string, value: string) => ({
        ...base,
        rows: base.rows.map((row, index) => index === rowIndex ? row.map((cell, column) => column === col(key) ? value : cell) : row),
      });
      const evidence = JSON.parse(String(base.rows[1]?.[col("verification:Ix")])) as Record<string, unknown>;
      const withEvidence = (patch: Record<string, unknown>) => updateCell(1, "verification:Ix", JSON.stringify({ ...evidence, ...patch }));
      let changed = base;
      let designation = "W99X1";
      if (identity === "designation") {
        changed = updateCell(1, "manual", "W-RENAMED");
        changed = { ...changed, rows: changed.rows.map((row, index) => index === 1 ? row.map((cell, column) =>
          column === col("edi") ? "W-RENAMED" : column === col("metric_manual") || column === col("metric_edi") ? "W-RENAMED-M" : cell) : row) };
        designation = "W-RENAMED";
      } else if (identity === "family") changed = updateCell(1, "family", "M");
      else if (identity === "property key") changed = withEvidence({ propertyKey: "Iy" });
      else if (identity === "unit") changed = withEvidence({ unit: "in3" });
      else if (identity === "kind") changed = withEvidence({ kind: "area" });
      else if (identity === "metric unit") changed = withEvidence({ metricUnit: "cm4" });
      else if (identity === "metric scale") changed = withEvidence({ metricScale: 1 });
      else if (identity === "publication") {
        changed = updateCell(0, "source_publication", "Different publication");
        changed = { ...changed, citation: { ...changed.citation, source: "Different publication" } };
      } else {
        changed = updateCell(0, "source_release", "different-release");
        changed = { ...changed, citation: { ...changed.citation, edition: "different-release" } };
      }
      expect(steelCatalogueFromLookupTable(changed).require(designation, ["Ix"], { verified: true }))
        .toMatchObject({ ok: false, refusals: [{ reason: "stale_verification" }] });
    },
  );

  it("refuses unverified, missing and malformed section properties without falling back to a direct value", () => {
    const table = steelCatalogueToLookupTable(unverifiedFile);
    const shape = unverifiedFile.shapes.find((candidate) => candidate.type === "W");
    if (!shape) throw new Error("No synthetic W shape in fixture");
    const unverified = calc({ span_ft: 20, uniform_plf: 500, elastic_modulus_ksi: 29000, steel_section: { designation: shape.manual, catalogue: table } });
    expect(unverified.values).toEqual([]);
    expect(unverified.issues[0]?.message).toContain("has no property-specific verification evidence");

    const missingIxFile = {
      ...unverifiedFile,
      shapes: unverifiedFile.shapes.map((row) => row.manual === shape.manual
        ? { ...row, values: Object.fromEntries(Object.entries(row.values).filter(([key]) => key !== "Ix")), metricValues: Object.fromEntries(Object.entries(row.metricValues).filter(([key]) => key !== "Ix")) }
        : row),
    };
    const missingIx = steelCatalogueToLookupTable(missingIxFile);
    const missing = calc({ span_ft: 20, uniform_plf: 500, elastic_modulus_ksi: 29000, steel_section: { designation: shape.manual, catalogue: missingIx } });
    expect(missing.values).toEqual([]);
    expect(missing.issues[0]?.message).toContain("has no tabulated Ix");

    const conflict = calc({ span_ft: 20, uniform_plf: 500, elastic_modulus_ksi: 29000, moment_inertia_in4: 200, steel_section: { designation: shape.manual, catalogue: table } });
    expect(conflict.values).toEqual([]);
    expect(conflict.issues[0]?.message).toContain("Give either moment_inertia_in4 or a steel_section");
    const badTable = calc({ span_ft: 20, uniform_plf: 500, elastic_modulus_ksi: 29000, steel_section: { designation: shape.manual, catalogue: { ...table, slot: "wrong" } } });
    expect(badTable.values).toEqual([]);
    expect(badTable.issues[0]?.message).toContain(STEEL_SECTIONS_TABLE_SLOT);
  });

  it("keeps the imported property unit as a typed second moment of area", () => {
    const catalogue = steelCatalogueFromLookupTable(steelCatalogueToLookupTable(unverifiedFile));
    const ix = catalogue.value("W99X1", "Ix");
    expect(ix).not.toBeNull();
    expect(ix?.unit).toBe("in4");
    expect(ix && to(ix.quantity, "in4")).toBeCloseTo(Number(unverifiedFile.shapes[0]?.values.Ix), 12);
  });
});
