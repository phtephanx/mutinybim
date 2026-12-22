/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { payloadDigest } from "@permitzip/bim-kernel";
import { zipSync, strToU8 } from "fflate";
import { PDFDocument } from "pdf-lib";

const pack = (hidden: boolean) => {
  const main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
  const packageOffice = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const packageRel = "http://schemas.openxmlformats.org/package/2006/relationships";
  const contentType = "application/vnd.openxmlformats-officedocument.spreadsheetml";
  const members: Record<string, string> = {
    "[Content_Types].xml": `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
      <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
      <Override PartName="/xl/workbook.xml" ContentType="${contentType}.sheet.main+xml"/>
      <Override PartName="/xl/worksheets/sheet1.xml" ContentType="${contentType}.worksheet+xml"/>
      ${hidden ? `<Override PartName="/xl/worksheets/sheet2.xml" ContentType="${contentType}.worksheet+xml"/>` : ""}
      <Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
      </Types>`,
    "_rels/.rels": `<Relationships xmlns="${packageRel}"><Relationship Id="root" Type="${packageOffice}/officeDocument" Target="xl/workbook.xml"/>
      <Relationship Id="core" Type="${packageRel}/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`,
    "xl/workbook.xml": `<workbook xmlns="${main}" xmlns:r="${packageOffice}"><sheets><sheet name="Scope" sheetId="1" r:id="rId1"/>${hidden ? '<sheet name="Not for issue" sheetId="2" r:id="rId2" state="veryHidden"/>' : ""}</sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<Relationships xmlns="${packageRel}"><Relationship Id="rId1" Type="${packageOffice}/worksheet" Target="worksheets/sheet1.xml"/>${hidden ? `<Relationship Id="rId2" Type="${packageOffice}/worksheet" Target="worksheets/sheet2.xml"/>` : ""}</Relationships>`,
    "xl/worksheets/sheet1.xml": `<worksheet xmlns="${main}"><sheetData><row r='7'><c r='C7' t='inlineStr'><is><t>Scope reviewed</t></is></c></row></sheetData></worksheet>`,
    "docProps/core.xml": `<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Synthetic design matrix</dc:title></cp:coreProperties>`,
  };
  if (hidden) members["xl/worksheets/sheet2.xml"] = `<worksheet xmlns="${main}"><sheetData><row r='9'><c r='B9' t='inlineStr'><is><t>ORANGE-OLD-117</t></is></c></row></sheetData></worksheet>`;
  return zipSync(Object.fromEntries(Object.entries(members).map(([m, xml]) => [m, strToU8(xml)])));
};

it("blocks exact located disallowed and unresolved evidence and stages only a reviewed clean package", async () => {
  const folder = await mkdtemp(join(tmpdir(), "mutiny-preflight-"));
  const at = (name: string) => join(folder, name);
  const x = await PDFDocument.create();
  x.setSubject("Internal note: Violet synthetic notes");
  await x.attach(strToU8("Dummy"), "synthetic-attachment.txt");
  x.addPage([180, 90]).drawText("[TBD] Synthetic plan", { x: 10, y: 30 });
  const cleanPdf = await PDFDocument.create();
  cleanPdf.addPage([180, 90]).drawText("Reviewed synthetic plan", { x: 10, y: 30 });
  const withDetachedStream = await PDFDocument.create();
  withDetachedStream.addPage([180, 90]).drawText("Reviewed synthetic plan", { x: 10, y: 30 });
  const detached = withDetachedStream.context.register(withDetachedStream.context.flateStream("SYNTHETIC DETACHED TEXT"));
  // Include cents so the private amount cannot occur in an artifact's hexadecimal digest.
  const privatePrice = "12345.67";
  const input = {
    notes: strToU8(`Approved exterior description\nPrivate price: ${privatePrice}\nClient address: None but restricted\nCoffee placeholder [TODO]`),
    estimate: pack(true), drawing: await x.save(), clean: pack(false), cleanPlan: await cleanPdf.save(), detachedPdf: await withDetachedStream.save(),
  };
  const expected = Object.fromEntries(await Promise.all(Object.entries(input).map(async ([id, bytes]) => {
    const kind = /^(clean|estimate)$/.test(id) ? "xlsx" : id === "notes" ? "txt" : "pdf";
    const file = `${id}.${kind}`;
    await writeFile(at(file), bytes);
    return [id, { id, file, kind, sha256: payloadDigest(bytes) }];
  })));
  const rules = [{ id: "obsolete-supplier", category: "old_supplier_code", phrase: "ORANGE-OLD-117", audiences: ["submission"] }];
  async function invoke(request: unknown, extra: string[] = []) {
    await writeFile(at("request.json"), JSON.stringify(request));
    const result = spawnSync(process.execPath, [resolve("packages/bim-cli/bin/mutiny.mjs"),
      "audience-preflight", at("request.json"), "--json", ...extra], { encoding: "utf8", timeout: 20_000 });
    expect(result.error).toBeUndefined();
    return { exit: result.status, report: result.stdout.trim() ? JSON.parse(result.stdout) : null, stderr: result.stderr };
  }
  const dirtyRequest = { audience: "submission", rules, files: [expected.notes, expected.drawing, expected.estimate, expected.detachedPdf,
    { ...expected.notes, id: "missing", file: "unavailable.txt" }] };
  const blocked = await invoke(dirtyRequest);
  expect(blocked).toMatchObject({ exit: 1, report: { status: "blocked", findings: expect.arrayContaining([
    { artifactId: "notes", at: "Line 2", code: "private_price" },
    { artifactId: "notes", at: "Line 3", code: "client_detail" },
    { artifactId: "notes", at: "Line 4", code: "placeholder" },
    { artifactId: "drawing", at: "PDF document information /Subject", code: "internal_note" },
    { artifactId: "drawing", at: "PDF document information /Subject", code: "unreviewed_metadata" },
    { artifactId: "drawing", at: "PDF page 1, text line 1", code: "placeholder" },
    expect.objectContaining({ artifactId: "drawing", code: "embedded_file" }),
    { artifactId: "detachedPdf", at: `PDF object ${detached.objectNumber} ${detached.generationNumber} stream without a supported role`, code: "unsupported_surface" },
    { artifactId: "estimate", at: "Worksheet 2", code: "hidden_sheet" },
    { artifactId: "estimate", at: "Worksheet 2 cell B9", code: "old_supplier_code", ruleId: "obsolete-supplier" },
    { artifactId: "missing", at: "Original artifact bytes", code: "source_missing" },
  ]) } });
  const report = JSON.stringify(blocked.report);
  expect(report).not.toContain(privatePrice);
  expect(report).not.toMatch(/Private price|ORANGE-OLD-117|Violet synthetic|unavailable.txt|synthetic-attachment.txt|SYNTHETIC DETACHED TEXT/);
  const out = at("preflight-out");
  const detachedOnly = { audience: "submission", rules: [], files: [expected.detachedPdf] };
  const detachedReview = await invoke(detachedOnly);
  expect(detachedReview).toMatchObject({ exit: 1, report: { status: "blocked", findings: [{ artifactId: "detachedPdf", code: "unsupported_surface" }] } });
  expect(await invoke(detachedOnly, ["--receipt", detachedReview.report.digest, "--out", out])).toMatchObject({ exit: 1 });
  await expect(stat(out)).rejects.toMatchObject({ code: "ENOENT" });
  const owner = await invoke({ audience: "owner", rules, files: [expected.estimate] });
  expect(owner.report.findings).toEqual([{ artifactId: "estimate", at: "Worksheet 2", code: "hidden_sheet" }]);

  const clean = { audience: "submission", rules, files: [expected.clean, expected.cleanPlan] };
  const preview = await invoke(clean);
  expect(preview).toMatchObject({ exit: 0, report: { status: "reviewable", scope: "observed_supported_surfaces", findings: [] } });
  const flags = ["--receipt", preview.report.digest, "--out", out];
  await writeFile(at("clean.xlsx"), input.estimate);
  expect(await invoke(clean, flags)).toMatchObject({ exit: 1, report: { findings: [{ artifactId: "clean", at: "Original artifact bytes", code: "source_changed" }] } });
  await expect(stat(out)).rejects.toMatchObject({ code: "ENOENT" });
  await writeFile(at("clean.xlsx"), input.clean);
  expect(await invoke(clean, flags)).toMatchObject({ exit: 0 });
  expect(new Uint8Array(await readFile(join(out, "clean.xlsx")))).toEqual(input.clean);
  expect(new Uint8Array(await readFile(join(out, "cleanPlan.pdf")))).toEqual(input.cleanPlan);
}, 90_000);
