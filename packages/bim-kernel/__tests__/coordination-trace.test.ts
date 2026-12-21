import {
  coordinationImpactsFor,
  coordinationRecordsForSheet,
  elementCoordinationTrace,
  previewEdit,
  sheetsShowingElements,
} from "@permitzip/bim-kernel";
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { releaseBuswaySegment } from "./fixtures/shared-busway";

describe("bidirectional coordination traceability & edit/delete impacts", () => {
  const model = createShowcaseDemoModel("coord-trace-showcase");

  it("maps RFI-101, SUB-26-01, and divergence anchors to the sheets that show them and back again", () => {
    const q = model.elements["q-campus-busway-clearance"];
    expect(q?.kind).toBe("question");
    const ids = q?.kind === "question" ? (q.anchor.elementIds ?? []) : [];
    expect(ids.length).toBeGreaterThan(0);

    const trace = elementCoordinationTrace(model, ids);
    expect(trace.missingElementIds).toEqual([]);
    expect(trace.questions.some((item) => item.id === "q-campus-busway-clearance")).toBe(true);
    expect(trace.submittals.some((item) => item.id === "sub-campus-26-01")).toBe(true);
    expect(trace.divergences.some((item) => item.id === "div-campus-crah-plenum")).toBe(true);
    expect(trace.sheets.length).toBeGreaterThan(0);

    // Round-trip from the first matching sheet back to RFI-101 & SUB-26-01
    const firstSheet = trace.sheets[0]!;
    const reverse = coordinationRecordsForSheet(model, firstSheet.sheetId);
    expect(reverse).not.toBeNull();
    expect(reverse!.questions.some((item) => item.id === "q-campus-busway-clearance")).toBe(true);
    expect(reverse!.submittals.some((item) => item.id === "sub-campus-26-01")).toBe(true);
  });

  it("lists RFI-101 on E-152, the sheet it names in documentRefs, from the reference itself", () => {
    const q = model.elements["q-campus-busway-clearance"];
    const refs = q?.kind === "question" ? (q.anchor.documentRefs ?? []) : [];
    expect(refs).toEqual([{ kind: "sheet", id: "sheet-e152" }, { kind: "view", id: "view-data-hall-electrical" }]);
    // With the pinned busway hidden from every view, the sheet still lists the RFI because the RFI names it.
    const elements = { ...model.elements };
    for (const id of q?.kind === "question" ? q.anchor.elementIds : []) delete (elements as Record<string, unknown>)[id];
    const onSheet = coordinationRecordsForSheet({ ...model, elements }, "sheet-e152");
    expect(onSheet?.questions.some((item) => item.id === "q-campus-busway-clearance")).toBe(true);
  });

  it("warns via coordinationImpactsFor and previewEdit when an anchored element is deleted (orphaned anchor)", () => {
    const q = model.elements["q-campus-busway-clearance"];
    const targetId = q?.kind === "question" ? (q.anchor.elementIds?.[1] ?? q.anchor.elementIds?.[0]) : undefined;
    expect(targetId).toBeTruthy();

    const impacts = coordinationImpactsFor(model, [], [targetId!]);
    expect(impacts.some((i) => i.recordKind === "question" && i.severity === "orphan" && i.orphanedElementIds.includes(targetId!))).toBe(true);
    expect(impacts.some((i) => i.recordKind === "submittal" && i.severity === "orphan")).toBe(true);
    expect(impacts.some((i) => i.recordKind === "divergence" && i.severity === "orphan")).toBe(true);

    const remove = { type: "delete_elements" as const, ids: [targetId!] };
    const assigned = previewEdit(model, remove);
    expect(assigned.status).toBe("refused");
    if (assigned.status === "refused") expect(assigned.message).toContain(`needs run segment ${targetId}`);

    const preview = previewEdit(releaseBuswaySegment(model, targetId!), remove);
    expect(preview.status).toBe("checked");
    if (preview.status === "checked") {
      expect(preview.removedIds).toContain(targetId);
      expect(preview.reopens.some((r) => r.what.includes("RFI-101") && r.because.includes("Deletes"))).toBe(true);
      expect(preview.reopens.some((r) => r.what.includes("SUB-26-01") && r.because.includes("Re-anchor"))).toBe(true);
    }
  });

  it("handles unknown/deleted ids cleanly in sheetsShowingElements and elementCoordinationTrace", () => {
    expect(sheetsShowingElements(model, ["non-existent-id"])).toEqual([]);
    const trace = elementCoordinationTrace(model, ["non-existent-id"]);
    expect(trace.missingElementIds).toEqual(["non-existent-id"]);
    expect(trace.sheets).toEqual([]);
  });
});
