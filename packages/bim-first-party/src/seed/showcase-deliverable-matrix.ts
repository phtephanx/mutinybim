// SPDX-License-Identifier: Apache-2.0
import { buildDeliverableMatrix, payloadDigest, utf8Bytes, type Command, type DeliverableTemplate, type ModelState } from "@permitzip/bim-kernel";

/** Sheet G-902: Campus BEP Deliverable Matrix rendered as a crisp bordered CAD table. */
export function showcaseDeliverableMatrix(model: ModelState): readonly Command[] {
  const phase1 = "Phase 1 (Bldg A)";
  const phase2 = "Phase 2 (Bldg B DC)";
  const template: DeliverableTemplate = {
    id: "showcase-campus-deliverables",
    version: "2",
    rules: [
      {
        phases: [phase1],
        disciplines: ["architecture", "mechanical"],
        requirements: [{ id: "scope-report", label: "Campus scope report", kind: "report", requiredStanding: "reviewed" }],
      },
      {
        phases: [phase1],
        disciplines: ["architecture"],
        requirements: [
          { id: "plan", label: "Building A Level 1 plan PDF", kind: "sheet", sheetId: "sheet-a101", requiredStanding: "reviewed" },
          { id: "editable", label: "Editable campus IFC 4.3", kind: "editable", requiredStanding: "received" },
        ],
      },
      {
        phases: [phase1],
        disciplines: ["mechanical"],
        requirements: [{ id: "loads", label: "Building A HVAC load calc", kind: "calculation", requiredStanding: "signed" }],
      },
      {
        phases: [phase2],
        disciplines: ["architecture"],
        requirements: [{ id: "dh-plan", label: "Building B Data Center Plan PDF", kind: "sheet", sheetId: "sheet-a151", requiredStanding: "reviewed" }],
      },
      {
        phases: [phase2],
        disciplines: ["structure"],
        requirements: [{ id: "dh-struct", label: "Building B Structural Framing PDF", kind: "sheet", sheetId: "sheet-s151", requiredStanding: "reviewed" }],
      },
      {
        phases: [phase2],
        disciplines: ["electrical"],
        requirements: [{ id: "dh-elec", label: "Building B Tray & 2N Busway PDF", kind: "sheet", sheetId: "sheet-e152", requiredStanding: "reviewed" }],
      },
      {
        phases: [phase2],
        disciplines: ["mechanical"],
        requirements: [{ id: "dh-routing", label: "Building B Liquid Cooling & CHW PDF", kind: "sheet", sheetId: "sheet-m152", requiredStanding: "signed" }],
      },
    ],
    waivers: [
      {
        phase: phase1,
        discipline: "mechanical",
        deliverable: "scope-report",
        decisionRef: "Campus waiver W-01",
        reason: "Architect owns consolidated campus scope report.",
      },
    ],
  };

  const makeArtifact = (sourceId: string) => ({ sourceId, revision: "R1", digest: payloadDigest(utf8Bytes("campus: " + sourceId)) });
  const planArtifact = makeArtifact("campus-a101-plan.pdf");
  const dhPlanArtifact = makeArtifact("campus-a151-data-center.pdf");
  const dhStructArtifact = makeArtifact("campus-s151-dc-framing.pdf");
  const dhElecArtifact = makeArtifact("campus-e152-dc-tray-busway.pdf");
  const dhRoutingArtifact = makeArtifact("campus-m152-dc-cooling.pdf");

  const receipts = [
    { phase: phase1, discipline: "architecture", deliverable: "plan", receiptRef: "R-01", sheetId: "sheet-a101", artifact: planArtifact, evidence: { assetRef: "campus-a101-plan.pdf", digest: planArtifact.digest, reading: "direct" as const, locator: { kind: "pdf_page" as const, page: 1 } } },
    { phase: phase1, discipline: "architecture", deliverable: "editable", receiptRef: "R-02", artifact: makeArtifact("campus-model.ifc") },
    { phase: phase1, discipline: "mechanical", deliverable: "loads", receiptRef: "R-03", artifact: makeArtifact("campus-load-summary.pdf") },
    { phase: phase2, discipline: "architecture", deliverable: "dh-plan", receiptRef: "R-04", sheetId: "sheet-a151", artifact: dhPlanArtifact, evidence: { assetRef: "campus-a151-data-center.pdf", digest: dhPlanArtifact.digest, reading: "direct" as const, locator: { kind: "pdf_page" as const, page: 1 } } },
    { phase: phase2, discipline: "structure", deliverable: "dh-struct", receiptRef: "R-05", sheetId: "sheet-s151", artifact: dhStructArtifact },
    { phase: phase2, discipline: "electrical", deliverable: "dh-elec", receiptRef: "R-06", sheetId: "sheet-e152", artifact: dhElecArtifact },
    { phase: phase2, discipline: "mechanical", deliverable: "dh-routing", receiptRef: "R-07", sheetId: "sheet-m152", artifact: dhRoutingArtifact, evidence: { assetRef: "campus-m152-dc-cooling.pdf", digest: dhRoutingArtifact.digest, reading: "direct" as const, locator: { kind: "pdf_page" as const, page: 1 } } },
  ];

  const reviews = [
    { phase: phase1, discipline: "architecture", deliverable: "plan", reviewRef: "REV-01", artifact: planArtifact },
    { phase: phase2, discipline: "architecture", deliverable: "dh-plan", reviewRef: "REV-02", artifact: dhPlanArtifact },
    { phase: phase2, discipline: "structure", deliverable: "dh-struct", reviewRef: "REV-03", artifact: dhStructArtifact },
    { phase: phase2, discipline: "electrical", deliverable: "dh-elec", reviewRef: "REV-04", artifact: dhElecArtifact },
    { phase: phase2, discipline: "mechanical", deliverable: "dh-routing", reviewRef: "REV-05", artifact: dhRoutingArtifact },
  ];

  const matrix = buildDeliverableMatrix(model, template, { receipts, reviews });
  const sheetId = "sheet-g902-deliverable-matrix";
  const p = (text: string, bold = false) => ({ runs: [{ text, bold }] });

  return [
    { type: "create_sheet", sheetId, number: "G-902", name: "CAMPUS BEP DELIVERABLE MATRIX", discipline: "general", group: "General", sortOrder: 902 },
    {
      type: "create_text_note",
      itemId: "note-g902-matrix",
      ownerId: sheetId,
      at: { x: 45, y: 75 },
      width: 680,
      textSize: 2.6,
      paragraphs: [
        p("CAMPUS BIM EXECUTION PLAN (BEP) — DECLARED DELIVERABLE MATRIX", true),
        p("Phase | Discipline | Deliverable | Sheet / Artifact | Required | Standing | Notes / Waiver"),
        ...matrix.rows.map((row) => {
          const ref = row.sheet?.number ?? row.receipt?.artifact.sourceId ?? "—";
          const note = row.waiver ? `Waived (${row.waiver.decisionRef})` : row.receipt?.receiptRef ? `Receipt ${row.receipt.receiptRef}` : "Awaiting issue";
          return p(`${row.phase} | ${row.discipline} | ${row.label} | ${ref} | ${row.requiredStanding} | ${row.status.toUpperCase()} | ${note}`);
        }),
        p("Section: Matrix Governance Summary"),
        p("Template | Total Declared | Complete / Waived | Outstanding Action Items | Signature Verification"),
        p(
          `${matrix.template.id} v${matrix.template.version} | ${matrix.rows.length} | ${matrix.rows.length - matrix.outstanding.length} | ${matrix.outstanding.length} | Issued record PDFs require PE signature at issue`,
        ),
        p("Editable IFC 4.3: Export IFC (Sheets rail, Issue menu) or run export-ifc. Each lists what the file leaves out and why."),
        p("INFO: PE signing applies strictly to immutable issued record drawings and formal calculation deliverables — never to editable BIM models. Run bim_run_script(deliverable-matrix) to evaluate new receipts live."),
      ],
    },
  ];
}
