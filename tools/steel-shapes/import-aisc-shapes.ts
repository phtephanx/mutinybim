/**
 * Imports the AISC Shapes Database workbook into a MutinyBIM steel catalogue
 * file, on this computer, with a summary and no silent skips.
 *
 *   node --import tsx tools/steel-shapes/import-aisc-shapes.ts <workbook.xlsx> [--out <catalogue.json>] [--report <summary.json>]
 *     [--library <existing.mutinylib.json> --scope firm:<id>|project:<id> [--table-id <id>]]
 *
 * The output defaults to `.steel-catalogue/aisc-shapes.json`, which is
 * git-ignored. Load it with `loadSteelCatalogue(JSON.parse(readFileSync(path, "utf8")))`.
 * Every imported property starts unverified. Record evidence for an individual
 * shape-property with `recordSteelPropertyVerification`; no CLI flag can
 * attest an entire workbook.
 *
 * Exit status: 0 when the file was written, 1 when any row was refused (no
 * file is written), 2 on a usage error.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { FileLibraryProvider, makeItem } from "@permitzip/bim-library";
import { nodeLibraryFileSystem } from "@permitzip/bim-library/node";
import { bimFormulaEngine, bimUnitsCatalog } from "@permitzip/bim-library/bim-formula";
import { importSteelShapes } from "../../packages/bim-pack-structural/src/steel-catalogue/import";
import { STEEL_SECTIONS_TABLE_SLOT, steelCatalogueToLookupTable } from "../../packages/bim-pack-structural/src/steel-catalogue/lookup-table";
import { readWorkbook, sheetToTable, type WorkbookSheet } from "./xlsx-table";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main(): Promise<void> {
  if (process.argv.includes("--attest")) {
    console.error("--attest is not supported: catalogue-wide notes cannot verify every property. Record explicit evidence for each reviewed shape-property with recordSteelPropertyVerification.");
    process.exitCode = 2;
    return;
  }
  const workbook = process.argv[2];
  if (!workbook || workbook.startsWith("--")) {
    console.error("usage: import-aisc-shapes.ts <workbook.xlsx> [--out file.json] [--report summary.json] [--library existing.mutinylib.json --scope firm:company|project:id]");
    process.exitCode = 2;
    return;
  }
  const out = arg("--out") ?? ".steel-catalogue/aisc-shapes.json";

  const sheets = readWorkbook(workbook);
  const readme: WorkbookSheet | undefined = sheets.find((s) => /readme/i.test(s.name));
  const data = sheets.find((s) => /database/i.test(s.name));
  if (!data) {
    console.error(`No "Database" sheet in ${workbook}; found: ${sheets.map((s) => s.name).join(", ")}.`);
    process.exitCode = 2;
    return;
  }
  const readmeText = (readme?.rows ?? []).map((r) => r.cells.filter((c) => c !== undefined).join(" ")).join("\n");
  const release = /Database\s+(v[\d.]+)/i.exec(data.name)?.[1] ?? /\b(v\d+\.\d+)\b/i.exec(readmeText)?.[1] ?? "unknown";
  const consistent = /consistent with[^.]*?(\d+(?:th|st|nd|rd) Edition[^.]*)/i.exec(readmeText)?.[1]?.trim();
  const dated = /\(([A-Z][a-z]+ \d{4})\)/.exec(readmeText)?.[1];

  const result = importSteelShapes(sheetToTable(data), {
    source: { publication: "AISC Shapes Database", release, ...(consistent ? { consistentWith: `AISC Steel Construction Manual, ${consistent}` } : {}), ...(dated ? { releaseDate: dated } : {}) },
  });

  const report = arg("--report");
  if (report) {
    mkdirSync(dirname(report), { recursive: true });
    writeFileSync(report, `${JSON.stringify({ summary: result.summary, problems: result.problems }, null, 2)}\n`);
  }
  const s = result.summary;
  console.log(`${s.recordCount} shapes (${s.blankRows} blank rows ignored): ${Object.entries(s.byFamily).map(([k, v]) => `${k} ${v}`).join(", ")}`);
  console.log(`designations: ${s.uniqueManualDesignations} manual, ${s.uniqueEdiDesignations} EDI, ${s.uniqueMetricDesignations} metric; ${s.ambiguousAliases.length} ambiguous alias(es)`);
  console.log(`cells: ${s.numericCells} numeric, ${s.notApplicableCells} not applicable; metric vs customary: ${s.metricAgainstCustomary.compared} compared, ${s.metricAgainstCustomary.outsideRounding} outside rounding`);
  for (const p of result.problems) console.error(`${p.severity} ${p.code}${p.row ? ` row ${p.row}` : ""}${p.designation ? ` ${p.designation}` : ""}: ${p.message}`);
  if (!result.file) {
    console.error(`Refused: ${s.errors} error(s); nothing written.`);
    process.exitCode = 1;
    return;
  }
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify(result.file)}\n`);
  console.log(`wrote ${out} (property-level verification; imported properties are unverified)`);

  const libraryPath = arg("--library");
  const scopeId = arg("--scope");
  if (libraryPath === undefined && scopeId !== undefined) {
    console.error("--scope requires --library; nothing was published.");
    process.exitCode = 2;
    return;
  }
  if (libraryPath !== undefined) {
    if (!scopeId || (!scopeId.startsWith("firm:") && !scopeId.startsWith("project:"))) {
      console.error("--library requires --scope firm:<id> or project:<id>; nothing was published.");
      process.exitCode = 2;
      return;
    }
    const kind = scopeId.startsWith("project:") ? "project" : "firm";
    const tableId = arg("--table-id") ?? STEEL_SECTIONS_TABLE_SLOT;
    const table = steelCatalogueToLookupTable(result.file, { id: tableId });
    const provider = new FileLibraryProvider({
      sources: [{ scope: { id: scopeId, kind, name: arg("--scope-name") ?? scopeId }, kind: "file", path: libraryPath }],
      fs: nodeLibraryFileSystem(),
      env: { formula: bimFormulaEngine, units: bimUnitsCatalog },
    });
    await provider.load();
    const existing = (await provider.list(scopeId, { type: "lookup_table" })).find((item) => item.key === tableId);
    const item = makeItem("lookup_table", {
      id: table.id,
      key: table.id,
      revision: existing?.revision ?? 1,
      slot: table.slot,
      name: table.name,
      columns: table.columns,
      rows: table.rows,
      citation: table.citation,
      ...(table.stages ? { stages: table.stages } : {}),
    });
    const saved = await provider.publish(scopeId, item, existing?.revision ?? 0);
    if (!saved.ok) {
      console.error(`Library publish refused: ${saved.message}`);
      process.exitCode = 1;
      return;
    }
    console.log(`published ${tableId} to ${scopeId} revision ${saved.summary.revision} in ${libraryPath}`);
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
