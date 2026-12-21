// SPDX-License-Identifier: Apache-2.0
/** Preview a fictional receiving discipline's brief and an optional synthetic review sheet. */
import { defineScript, documents } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: {},
  parameters: { add_review_sheet: { type: "boolean", label: "Preview a synthetic brief sheet", default: true } },
  run(ctx, values) {
    const source = { id: "fixture-plan", revision: "02", sha256: "sha256:" + "a".repeat(64) };
    const intake = {
      project: "Synthetic workspace",
      inventory: [
        { pin: source, name: "Reviewed plan", project: "Synthetic workspace", group: "signed-original", codeHint: "PLAN", opened: "complete", signatureEvidence: "sha256:" + "b".repeat(64) },
        { pin: { ...source, id: "draft-sheet" }, name: "Candidate draft", project: "Synthetic workspace", group: "editable", codeHint: "SECTION", opened: "complete" },
        { pin: { ...source, id: "unsigned-plan" }, name: "Unsigned revision", project: "Synthetic workspace", group: "signed-original", codeHint: "PLAN", opened: "complete" },
        { pin: { ...source, id: "round-02" }, name: "Supplement round 02", project: "Synthetic workspace", group: "supplement", opened: "complete" },
        { pin: { ...source, id: "round-03", revision: "03" }, name: "Supplement round 03", project: "Synthetic workspace", group: "supplement", opened: "truncated" },
        { pin: { ...source, id: "unknown-source" }, name: "Unclassified source", project: "Synthetic workspace", group: "undefined", opened: "not-read" },
      ],
      confirmations: [{ requirementId: "plan", pin: source, reviewedBy: "Synthetic reviewer" }],
      requirements: [
        { id: "plan", label: "Approved plan", discipline: "structure", expectedKind: "signed-original", candidateCode: "PLAN", owner: "Synthetic designer" },
        { id: "section", label: "Section drawing", discipline: "structure", expectedKind: "editable", candidateCode: "SECTION", owner: "Synthetic designer" },
        { id: "loads", label: "Supplier reactions", discipline: "structure", expectedKind: "supplement", candidateCode: "LOADS" },
      ],
    };
    const board = documents.projectIntakeBoard(intake, "v2");
    ctx.report("Review intake missing items", board.requirements.map((requirement) => ({ id: requirement.id, status: requirement.status, owner: requirement.owner ?? "no owner assigned" })));
    ctx.report("Intake counts", board.counts);
    ctx.report("Intake receipt", { schema: board.schema, basis: board.basis, sha256: board.sha256 });
    const snapshot = documents.portableDisciplineBrief({
      intake, discipline: "structure", scope: ["Coordinate equipment opening"], permission: "preview-and-ask", importedInstructions: "truncated",
      facts: [{ id: "current", field: "Approved position", statement: "Opening aligns to the grid shown on the reviewed plan.", discipline: "structure", basis: source, visibility: "discipline" },
        { id: "private", field: "Private internal note", statement: "WITHHELD FICTIONAL INTERNAL CONTENT", discipline: "structure", basis: source, visibility: "internal" }],
      decisions: [{ id: "reactions", label: "Confirm the support reactions", ownerRole: "Designer" }],
    });
    ctx.report("Portable Markdown brief", snapshot.markdown);
    if (!values.add_review_sheet) return;
    const sheet = documents.sheet(ctx, { number: "Q-006", name: "Synthetic discipline brief preview" });
    ctx.edit({ type: "create_text_note", itemId: ctx.id("brief-proof"), ownerId: sheet, at: { x: 41, y: 52 }, width: 625,
      paragraphs: [
        { runs: [{ text: "DISCIPLINE BRIEF · REVIEW COPY", bold: true }] },
        { runs: [{ text: `Readiness: ${snapshot.brief.readiness}. Required sources: ${snapshot.brief.confirmed.length} reviewed, ${snapshot.brief.missing.length} not confirmed.` }] },
        { runs: [{ text: "The brief showed one reviewed source revision and told the reviewer that the instructions were truncated." }] },
      ],
    });
    ctx.note({ publicNote: "This synthetic display sheet illustrates a discipline brief with missing inputs. It does not send anything." });
    ctx.label("Build a read-only discipline brief from confirmed evidence");
  },
});
