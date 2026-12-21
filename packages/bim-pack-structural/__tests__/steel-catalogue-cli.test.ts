/** @jest-environment node */
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { strToU8, zipSync } from "fflate";
import { synthRow, synthTable, SYNTH_HEADERS, SYNTH_SHAPES, type SynthShape } from "./fixtures/synthetic-steel-shapes";

function columnName(index: number): string {
  let value = index + 1;
  let name = "";
  while (value > 0) {
    const digit = (value - 1) % 26;
    name = String.fromCharCode(65 + digit) + name;
    value = Math.floor((value - 1) / 26);
  }
  return name;
}

function escapeXml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

async function writeWorkbook(file: string, rows: readonly (readonly (string | undefined)[])[]): Promise<void> {
  const worksheetRows = rows.map((row, rowIndex) => {
    const cells = row.map((value, columnIndex) => value === undefined ? "" :
      `<c r="${columnName(columnIndex)}${rowIndex + 1}" t="inlineStr"><is><t>${escapeXml(value)}</t></is></c>`).join("");
    return `<row r="${rowIndex + 1}">${cells}</row>`;
  }).join("");
  const workbook = '<?xml version="1.0" encoding="UTF-8"?><workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Database v16.0" sheetId="1" r:id="rId1"/></sheets></workbook>';
  const rels = '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>';
  const sheet = `<?xml version="1.0" encoding="UTF-8"?><worksheet><sheetData>${worksheetRows}</sheetData></worksheet>`;
  const bytes = zipSync({
    "xl/workbook.xml": strToU8(workbook),
    "xl/_rels/workbook.xml.rels": strToU8(rels),
    "xl/worksheets/sheet1.xml": strToU8(sheet),
  });
  await writeFile(file, bytes);
}

function invoke(workbook: string, output: string, extraArgs: readonly string[] = []): ReturnType<typeof spawnSync> {
  const root = process.cwd();
  const cli = path.join(root, "tools/steel-shapes/import-aisc-shapes.ts");
  const args = ["--import", "tsx", cli, workbook, "--out", output, ...extraArgs];
  return spawnSync(process.execPath, args, { cwd: root, encoding: "utf8", timeout: 60_000 });
}

describe("AISC steel catalogue CLI", () => {
  it("imports and publishes a synthetic workbook without attesting it", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "mutinybim-steel-cli-"));
    try {
      const workbook = path.join(directory, "success.xlsx");
      const output = path.join(directory, "catalogue.json");
      await writeWorkbook(workbook, [SYNTH_HEADERS, ...SYNTH_SHAPES.map(synthRow)]);

      const result = invoke(workbook, output);
      expect(result.error).toBeUndefined();
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("wrote ");
      const imported = JSON.parse(await readFile(output, "utf8")) as { version: number; shapes: { propertyVerification: Record<string, unknown> }[] };
      expect(imported.version).toBe(3);
      expect(imported.shapes).toHaveLength(SYNTH_SHAPES.length);
      expect(imported.shapes.every((shape) => Object.keys(shape.propertyVerification).length === 0)).toBe(true);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("returns failure and writes no catalogue when the metric angle orientation is inconsistent", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "mutinybim-steel-cli-"));
    try {
      const workbook = path.join(directory, "failure.xlsx");
      const output = path.join(directory, "must-not-exist.json");
      const base = SYNTH_SHAPES.find((shape) => shape.manual === "2L4X3X1/4LLBB") as SynthShape;
      const invalid: SynthShape = { ...base, metricManual: "2L102X76X6.4SLBB", metricEdi: "2L102X76X6.4SLBB" };
      const table = synthTable([invalid]);
      await writeWorkbook(workbook, [SYNTH_HEADERS, ...table.rows]);

      const result = invoke(workbook, output);
      expect(result.error).toBeUndefined();
      expect(result.status).toBe(1);
      expect(`${result.stdout}\n${result.stderr}`).toContain("angle_orientation");
      expect(`${result.stdout}\n${result.stderr}`).toContain("Refused:");
      await expect(readFile(output)).rejects.toMatchObject({ code: "ENOENT" });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("rejects the unsafe catalogue-wide --attest option without writing output", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "mutinybim-steel-cli-"));
    try {
      const workbook = path.join(directory, "success.xlsx");
      const output = path.join(directory, "must-not-exist.json");
      await writeWorkbook(workbook, [SYNTH_HEADERS, ...SYNTH_SHAPES.map(synthRow)]);

      const result = invoke(workbook, output, ["--attest", "reviewed by someone"]);
      expect(result.error).toBeUndefined();
      expect(result.status).toBe(2);
      expect(`${result.stdout}\n${result.stderr}`).toContain("catalogue-wide notes cannot verify every property");
      await expect(readFile(output)).rejects.toMatchObject({ code: "ENOENT" });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
