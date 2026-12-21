/** @jest-environment node */
import { createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PDFDocument } from "pdf-lib";
import { asRevision, canonicalJson, DEFAULT_SETTINGS, demoSheetDefinition, executeCommand, GRAPH_DETERMINATIONS_FEATURE, withUpgradePolicy, type ModelState } from "@permitzip/bim-kernel";
import { captureSnapshot, issueFromSnapshot } from "../src/issue";
import { nodeNoteFonts } from "../src/pdf";
import { issueDrawingSet, renderDrawingSet } from "../src/set-issue";

function fixture(): ModelState {
  let model: ModelState = { modelId: "drawing-set-receipt", revision: asRevision(14), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  for (const [sheetId, number, name, titleBlock] of [
    ["compact", "A-101", "Compact drawing", "ansi_b_mutinybim"],
    ["full", "A-201", "Full drawing", "arch_d_mutinybim"],
    ["omitted", "A-301", "Unselected drawing", "arch_d_mutinybim"],
  ] as const) {
    const made = executeCommand(model, { type: "create_sheet", sheetId, number, name, titleBlock });
    if (!made.ok) throw new Error(made.error.message);
    model = made.model;
  }
  return model;
}

const opts = {
  // Select in a different order from the model and repeat one sheet by its other identifier.
  sheets: ["A-201", "compact", "full"],
  projectName: "Sample Workshop",
  title: "Test drawing set",
  renderer: "test",
  noteFonts: nodeNoteFonts(),
};

const confirmed = [
  { number: "A-201", title: "Full drawing", page: 1 },
  { number: "A-101", title: "Compact drawing", page: 2 },
];

const sha = (bytes: string | Uint8Array) => createHash("sha256").update(bytes).digest("hex");

async function expectPdfMatchesPages(bytes: Uint8Array, revision: number) {
  const pdf = await PDFDocument.load(bytes);
  expect(pdf.getSubject()).toBe(`Model revision ${revision}`);
  expect(pdf.getPageCount()).toBe(confirmed.length);
  const [full, compact] = pdf.getPages().map((page) => page.getSize());
  // Independent page dimensions tell us the actual PDF pages are in receipt order.
  expect(full!.width).toBeCloseTo(36 * 72, 4);
  expect(full!.height).toBeCloseTo(24 * 72, 4);
  expect(compact!.width).toBeCloseTo(17 * 72, 4);
  expect(compact!.height).toBeCloseTo(11 * 72, 4);
}

it("prints exact sheet IDs ahead of matching sheet numbers and keeps number lookup case insensitive", async () => {
  const made = executeCommand(fixture(), { type: "create_sheet", sheetId: "A-101", number: "B-202", name: "Another drawing" });
  if (!made.ok) throw new Error(made.error.message);
  const printed = await renderDrawingSet(made.model, {
    ...opts, sheets: ["A-101", "a-101", "B-202"], snapshotSha256: sha(canonicalJson(made.model)),
  });
  expect(printed.sheetPdfs.map(({ sheetId, number }) => [sheetId, number])).toEqual([
    ["A-101", "B-202"], ["compact", "A-101"],
  ]);
});

it("binds rendered and issued receipts to one PDF page per selected sheet in actual page order", async () => {
  const model = fixture();
  const captured = canonicalJson(model);
  const printed = await renderDrawingSet(model, { ...opts, snapshotSha256: sha(captured) });
  expect(printed.pdf.pages).toEqual(confirmed);
  expect(printed.sheetPdfs.map(({ number }) => number)).toEqual(["A-201", "A-101"]);
  await expectPdfMatchesPages(printed.pdf.bytes, 14);

  const issued = await issueDrawingSet(captured, {
    ...opts, issueId: "test-issue", name: "Test issue", issuedBy: "tester", capturedAt: "2026-01-02T00:00:00Z",
  });
  const { manifest } = issued;
  expect(manifest.sheets.map(({ number, title, page }) => ({ number, title, page }))).toEqual(confirmed);
  expect(manifest.modelRevision).toBe(14);
  expect(manifest.snapshotSha256).toBe(sha(issued.snapshot.text));
  expect(manifest.pdfSha256).toBe(sha(issued.pdf.bytes));
  await expectPdfMatchesPages(issued.pdf.bytes, 14);
});

const privateNote = "Internal issue fixture for project staff only.";
const publicNote = "Coordination reviewed for issue.";
const issueOptions = {
  ...opts, issueId: "private-note-test", name: "Test issue", issuedBy: "tester", capturedAt: "2026-01-02T00:00:00Z",
};

function modelWithNote(): ModelState {
  const result = withUpgradePolicy(
    (feature) => feature === GRAPH_DETERMINATIONS_FEATURE,
    () => executeCommand(fixture(), {
      type: "record_determination",
      determinationId: "issue-note",
      subject: { kind: "model" },
      key: "issue_rationale",
      value: true,
      reasoning: "Drawing review",
      publicNote,
      privateNote,
      decidedBy: "Engineer",
      confidence: "high",
    }),
  );
  if (!result.ok) throw new Error(result.error.message);
  return result.model;
}

it("issues a set from the note-free snapshot and hashes the exact file recipients get", async () => {
  const model = modelWithNote();
  const raw = canonicalJson(model);
  expect(raw).toContain(privateNote);

  const issued = await issueDrawingSet(raw, issueOptions);
  expect(issued.snapshot.text).toContain(publicNote);
  expect(issued.snapshot.text).not.toContain(privateNote);
  expect(issued.snapshot.text).not.toContain('"privateNote"');
  const digest = sha(issued.snapshot.text);
  expect(issued.snapshot.sha256).toBe(digest);
  expect(digest).not.toBe(sha(raw));
  expect(issued.manifest).toMatchObject({
    modelId: model.modelId,
    modelRevision: model.revision,
    snapshotSha256: digest,
    snapshotFile: issued.snapshot.name,
  });
  expect(issued.snapshot.name).toBe("snapshot-" + digest + ".json");
  await expectPdfMatchesPages(issued.pdf.bytes, model.revision);
  expect(canonicalJson(model)).toBe(raw);

  const alreadyPublic = issued.snapshot.text + "\n";
  const reissued = await issueDrawingSet(alreadyPublic, issueOptions);
  expect(reissued.snapshot.text).toBe(alreadyPublic);
  expect(reissued.manifest.snapshotSha256).toBe(sha(alreadyPublic));
});

it("captures a shareable single-sheet snapshot and will not issue an older raw one", async () => {
  const model = modelWithNote();
  const dir = await mkdtemp(path.join(os.tmpdir(), "mutinybim-issue-notes-"));
  const legacy = path.join(dir, "legacy.json");
  const raw = canonicalJson(model);
  const issue = (snapshot: string) => issueFromSnapshot(dir, snapshot, demoSheetDefinition(), "test", issueOptions.capturedAt);
  try {
    await writeFile(legacy, raw);
    expect(raw).toContain(privateNote);
    await expect(issue(legacy)).rejects.toThrow("internal notes");
    expect(await readdir(dir)).toEqual(["legacy.json"]);
    expect(await readFile(legacy, "utf8")).toBe(raw);

    const captured = await captureSnapshot(dir, model);
    const text = await readFile(captured.file, "utf8");
    expect(text).toContain(publicNote);
    expect(text).not.toContain(privateNote);
    expect(text).not.toContain('"privateNote"');
    expect(captured.sha256).toBe(sha(text));
    expect(path.basename(captured.file)).toBe("snapshot-" + captured.sha256 + ".json");
    await expect(captureSnapshot(dir, model)).resolves.toEqual(captured);
    await expect(issue(captured.file)).resolves.toMatchObject({
      modelId: model.modelId,
      modelRevision: model.revision,
      snapshotSha256: captured.sha256,
    });
    expect(canonicalJson(model)).toBe(raw);

    // A name alone does not make an older or damaged snapshot safe to re-use.
    const otherDir = await mkdtemp(path.join(dir, "bad-capture-"));
    await writeFile(path.join(otherDir, path.basename(captured.file)), raw);
    await expect(captureSnapshot(otherDir, model)).rejects.toThrow("does not match the saved revision");
    expect(await readFile(path.join(otherDir, path.basename(captured.file)), "utf8")).toBe(raw);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});