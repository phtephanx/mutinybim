/** @jest-environment node */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DEFAULT_SETTINGS, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { PackSet } from "@permitzip/bim-kernel/packs";
import { runPackCalc } from "@permitzip/bim-pack";
import { STRUCTURAL_PACK, recordSteelPropertyVerification, steelCatalogueFromSources, steelCatalogueToLookupTable } from "@permitzip/bim-pack-structural";
import {
  FileLibraryProvider,
  LIBRARY_FORMAT,
  LIBRARY_FORMAT_VERSION,
  libraryBundleSchema,
  lookupTableFromItem,
  makeItem,
  type LookupTableItem,
} from "@permitzip/bim-library";
import { nodeLibraryFileSystem } from "@permitzip/bim-library/node";
import { bimFormulaEngine, bimUnitsCatalog } from "@permitzip/bim-library/bim-formula";
import { importSteelShapes } from "../../bim-pack-structural/src/steel-catalogue/import";
import { synthTable } from "../../bim-pack-structural/__tests__/fixtures/synthetic-steel-shapes";
import steelExample from "../examples/beam-steel-deflection";
import { defineScript, runScript, sliceModel } from "../src";

const SOURCE = {
  publication: "Synthetic importer fixture",
  release: "test-1",
  consistentWith: "invented test rows only",
  notice: "No real AISC values are included.",
};
const imported = importSteelShapes(synthTable(), { source: SOURCE });
if (!imported.file) throw new Error(`Synthetic importer fixture failed: ${JSON.stringify(imported.problems)}`);
const verifiedFirmFixture = recordSteelPropertyVerification(imported.file, "W99X1", "Ix", {
  method: "printed_reference",
  reference: "Synthetic firm reference",
  location: "W99X1 test row, Ix column",
  checkedBy: "Synthetic firm test reviewer",
  checkedAt: "2026-01-01T00:00:00.000Z",
  note: "Test-only property evidence; not engineering data.",
});

const projectFixture = {
  format: "mutinybim.steel-shapes" as const,
  version: 3 as const,
  source: { publication: "Synthetic project fixture", release: "test-2", consistentWith: "invented project values only", notice: "Not AISC data." },
  shapes: [{
    type: "W",
    manual: "W-PROJECT-DEMO",
    edi: "W-PROJECT-DEMO",
    metricManual: "W-PROJECT-DEMO-M",
    metricEdi: "W-PROJECT-DEMO-M",
    specialNote: "F" as const,
    values: { Ix: "200" },
    metricValues: { Ix: "83.2" },
    propertyVerification: {},
    legacyPropertyVerification: {},
  }],
};
const verifiedProjectFixture = recordSteelPropertyVerification(projectFixture, "W-PROJECT-DEMO", "Ix", {
  method: "printed_reference",
  reference: "Synthetic project reference",
  location: "W-PROJECT-DEMO test row, Ix column",
  checkedBy: "Synthetic project test reviewer",
  checkedAt: "2026-01-01T00:00:00.000Z",
  note: "Test-only property evidence; not engineering data.",
});

function emptyBundle(id: string, name: string) {
  return libraryBundleSchema.parse({ format: LIBRARY_FORMAT, version: LIBRARY_FORMAT_VERSION, id, name, publisher: "MutinyBIM test", revision: 1 });
}

function tableItem(input: ReturnType<typeof steelCatalogueToLookupTable>) {
  return makeItem("lookup_table", {
    id: input.id,
    key: input.id,
    revision: 1,
    slot: input.slot,
    name: input.name,
    columns: input.columns,
    rows: input.rows,
    citation: input.citation,
    ...(input.stages ? { stages: input.stages } : {}),
  });
}

describe("steel catalogue library and script integration", () => {
  it("imports into existing firm/project library scopes, saves and reads back the table, then consumes the project override", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "mutinybim-steel-library-"));
    const firmPath = path.join(directory, "firm.mutinylib.json");
    const projectPath = path.join(directory, "project.mutinylib.json");
    try {
      await writeFile(firmPath, `${JSON.stringify(emptyBundle("firm-test", "Firm test"))}\n`);
      await writeFile(projectPath, `${JSON.stringify(emptyBundle("project-test", "Project test"))}\n`);
      const firmTable = steelCatalogueToLookupTable(verifiedFirmFixture, { id: "firm:struct.steel_sections" });
      const projectTable = steelCatalogueToLookupTable(verifiedProjectFixture, { id: "project:struct.steel_sections" });
      const sources = [
        { scope: { id: "project:test", kind: "project" as const, name: "Project test" }, kind: "file" as const, path: projectPath },
        { scope: { id: "firm:test", kind: "firm" as const, name: "Firm test" }, kind: "file" as const, path: firmPath },
      ];
      const makeProvider = () => new FileLibraryProvider({
        sources,
        fs: nodeLibraryFileSystem(),
        env: { formula: bimFormulaEngine, units: bimUnitsCatalog },
      });
      const writer = makeProvider();
      await writer.load();
      expect((await writer.publish("firm:test", tableItem(firmTable), 0)).ok).toBe(true);
      expect((await writer.publish("project:test", tableItem(projectTable), 0)).ok).toBe(true);

      // New provider proves that both writes survive serialization and reload.
      const reader = makeProvider();
      await reader.load();
      const firmStored = await reader.get(firmTable.id);
      const projectStored = await reader.get(projectTable.id);
      expect(firmStored.type).toBe("lookup_table");
      expect(projectStored.type).toBe("lookup_table");
      const firmRead = lookupTableFromItem(firmStored.body as LookupTableItem);
      const projectRead = lookupTableFromItem(projectStored.body as LookupTableItem);
      expect(steelCatalogueFromSources({ firm: [firmRead] })).toMatchObject({ ok: true, scope: "firm" });
      const selected = steelCatalogueFromSources({ firm: [firmRead], project: [projectRead] });
      expect(selected).toMatchObject({ ok: true, scope: "project" });
      if (!selected.ok) throw new Error(selected.message);
      expect(selected.catalogue.require("W-PROJECT-DEMO", ["Ix"], { verified: true }).ok).toBe(true);

      const run = runPackCalc(PackSet.create([STRUCTURAL_PACK]), {
        calc: "struct.simple_beam",
        inputs: {
          span_ft: 20,
          uniform_plf: 500,
          elastic_modulus_ksi: 29000,
          steel_section: { designation: "W-PROJECT-DEMO", catalogue: selected.table },
        },
      });
      expect(run.ok).toBe(true);
      if (!run.ok) throw new Error(run.reason);
      const maxDeflectionIn = Number(run.run.values.find((value) => value.key === "max_deflection")?.value);
      const independentlyCalculatedIn = (5 * (500 / 12) * 240 ** 4) / (384 * 29_000_000 * 200);
      expect(maxDeflectionIn).toBeCloseTo(Math.round(independentlyCalculatedIn * 1000) / 1000, 3);
      expect(run.run.values.find((value) => value.key === "max_deflection")?.cite).toEqual(expect.arrayContaining([expect.objectContaining({ code: "Synthetic project fixture", clause: "W-PROJECT-DEMO Ix" })]));

      // The firm table preserves one reviewed property without authorizing the other.
      const firmSelection = steelCatalogueFromSources({ firm: [firmRead] });
      expect(firmSelection.ok).toBe(true);
      if (firmSelection.ok) {
        expect(firmSelection.catalogue.require("W99X1", ["Ix"], { verified: true }).ok).toBe(true);
        expect(firmSelection.catalogue.require("W99X1", ["A"], { verified: true })).toMatchObject({ ok: false, refusals: [{ reason: "unverified" }] });
      }
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("executes the runnable script example through ctx.calc with an explicit catalogue payload", async () => {
    const model: ModelState = { modelId: "steel-script-example", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
    const output = await runScript(steelExample, {
      slice: sliceModel(model, steelExample.manifest.reads),
      values: {},
      scriptHash: "steel-catalogue-script-example",
      packs: PackSet.create([STRUCTURAL_PACK]),
    });
    expect(output.kind).toBe("edits");
    if (output.kind !== "edits") throw new Error("Expected a report-only script result.");
    expect(output.report?.[0]?.value).toMatchObject({ section: "W-DEMO", IxIn4: 100, maxDeflectionIn: 0.621 });
    expect(output.label).toContain("fabricated data only");
  });

  it("keeps shape-identity mismatches refused after library readback, project override and explicit script use", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "mutinybim-steel-identity-"));
    const firmPath = path.join(directory, "firm.mutinylib.json");
    const projectPath = path.join(directory, "project.mutinylib.json");
    try {
      await writeFile(firmPath, `${JSON.stringify(emptyBundle("firm-identity", "Firm identity"))}\n`);
      await writeFile(projectPath, `${JSON.stringify(emptyBundle("project-identity", "Project identity"))}\n`);
      const firmTable = steelCatalogueToLookupTable(verifiedFirmFixture, { id: "firm:identity-steel" });
      const original = verifiedProjectFixture.shapes[0];
      const copiedProjectFixture = {
        ...verifiedProjectFixture,
        shapes: [{
          ...original,
          manual: "W-PROJECT-COPY",
          edi: "W-PROJECT-COPY",
          metricManual: "W-PROJECT-COPY-M",
          metricEdi: "W-PROJECT-COPY-M",
        }],
      };
      const copiedProjectTable = steelCatalogueToLookupTable(copiedProjectFixture, { id: "project:identity-steel" });
      const sources = [
        { scope: { id: "project:identity", kind: "project" as const, name: "Project identity" }, kind: "file" as const, path: projectPath },
        { scope: { id: "firm:identity", kind: "firm" as const, name: "Firm identity" }, kind: "file" as const, path: firmPath },
      ];
      const makeProvider = () => new FileLibraryProvider({
        sources,
        fs: nodeLibraryFileSystem(),
        env: { formula: bimFormulaEngine, units: bimUnitsCatalog },
      });
      const writer = makeProvider();
      await writer.load();
      expect((await writer.publish("firm:identity", tableItem(firmTable), 0)).ok).toBe(true);
      expect((await writer.publish("project:identity", tableItem(copiedProjectTable), 0)).ok).toBe(true);

      const reader = makeProvider();
      await reader.load();
      const firmRead = lookupTableFromItem((await reader.get(firmTable.id)).body as LookupTableItem);
      const projectRead = lookupTableFromItem((await reader.get(copiedProjectTable.id)).body as LookupTableItem);
      const selected = steelCatalogueFromSources({ firm: [firmRead], project: [projectRead] });
      expect(selected).toMatchObject({ ok: true, scope: "project" });
      if (!selected.ok) throw new Error(selected.message);
      expect(selected.catalogue.require("W-PROJECT-COPY", ["Ix"], { verified: true }))
        .toMatchObject({ ok: false, refusals: [{ reason: "stale_verification" }] });

      const script = defineScript({
        kind: "layout",
        reads: {},
        parameters: {},
        run(ctx) {
          const answer = ctx.calc({
            calc: "struct.simple_beam",
            inputs: {
              span_ft: 20,
              uniform_plf: 500,
              elastic_modulus_ksi: 29000,
              steel_section: { designation: "W-PROJECT-COPY", catalogue: selected.table },
            },
          });
          ctx.report("Mismatched section evidence", {
            values: answer.ok ? answer.run.values : [],
            issues: answer.ok ? answer.run.issues.map((issue) => issue.message) : [answer.reason],
          });
        },
      });
      const model: ModelState = { modelId: "steel-identity-script", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
      const output = await runScript(script, {
        slice: sliceModel(model, script.manifest.reads),
        values: {},
        scriptHash: "steel-identity-script",
        packs: PackSet.create([STRUCTURAL_PACK]),
      });
      expect(output.kind).toBe("edits");
      if (output.kind !== "edits") throw new Error("Expected a report-only script result.");
      const report = output.report?.[0]?.value as { values?: unknown[]; issues?: string[] } | undefined;
      expect(report?.values).toEqual([]);
      expect(report?.issues?.join(" ")).toContain("shape, property, source or source values no longer match");
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
