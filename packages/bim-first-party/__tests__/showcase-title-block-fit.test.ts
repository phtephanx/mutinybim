/**
 * @jest-environment node
 *
 * Title block fit-to-slot on the Showcase. S-301's title is longer than one line of the built-in 36x24 block:
 * it prints on two lines inside the SHEET TITLE slot, and Print Proof finds nothing. Every other title block
 * prints as it did unless its value overflowed its slot at its own size, which is the only case the fit changes.
 */
import { buildSheetSceneFor, frameForViewport, sheetProof, sheetViewports, titleBlockTextWidthMm, type Primitive } from "@permitzip/bim-kernel";
import { openScheduleWithFallback } from "@permitzip/bim-kernel/schedules";
import { createShowcaseDemoModel } from "../src/seed/showcase";

const PROJECT = "MutinyBIM Showcase";
type TextPrim = Extract<Primitive, { kind: "text" }>;

describe("Showcase title blocks fit their slots", () => {
  const model = createShowcaseDemoModel("showcase-title-block-fit");
  const sheets = Object.values(model.elements).filter((e) => e.kind === "sheet" && !e.deleted);

  it("S-301's long title wraps onto two lines inside the built-in SHEET TITLE slot", () => {
    const scene = buildSheetSceneFor(model, "sheet-s301", { projectName: PROJECT });
    const fit = scene.titleBlockFits?.find((f) => f.field === "sheet_title");
    expect(fit).toMatchObject({ fits: true, size: 2.8, nominalSize: 2.8, text: "STRUCTURAL SCHEDULES - COLUMN SCHEDULE & BEAM SCHEDULE" });
    expect(fit!.lines).toEqual(["STRUCTURAL SCHEDULES - COLUMN", "SCHEDULE & BEAM SCHEDULE"]);
    const strip = { left: scene.paper.x - 12.7 - 100, right: scene.paper.x - 12.7 };
    for (const line of fit!.lines) {
      const p = scene.primitives.find((q): q is TextPrim => q.kind === "text" && q.text === line);
      if (!p) throw new Error(`${line} not printed`);
      expect(p.at.x).toBeGreaterThan(strip.left);
      expect(p.at.x + titleBlockTextWidthMm(p.text, p.size, true)).toBeLessThanOrEqual(strip.right - 3 + 1e-6);
    }
    const proof = sheetProof(model, "sheet-s301", { projectName: PROJECT });
    expect(proof.findings.filter((f) => ["title_block_overflow", "viewport_overhang", "viewport_overlap"].includes(f.kind))).toEqual([]);
  });

  it("prints the full title of the two-riser P-106 sheet inside the title strip", () => {
    const scene = buildSheetSceneFor(model, "sheet-p106", { projectName: PROJECT });
    const fit = scene.titleBlockFits?.find((f) => f.field === "sheet_title");
    if (!fit?.fits) throw new Error("missing fitted P-106 title");
    expect(fit.lines.join(" ")).toBe("VENT DEAD LEGS TRIMMED BACK TO THEIR TEES");
    for (const line of fit.lines) {
      const printed = scene.primitives.find((p): p is TextPrim => p.kind === "text" && p.text === line && p.size === fit.size);
      if (!printed) throw new Error(`${line} not printed`);
      expect(titleBlockTextWidthMm(printed.text, printed.size, true)).toBeLessThanOrEqual(fit.widthMm + 1e-6);
    }
  });

  it("keeps the full column schedule above the S-301 design basis note", () => {
    const sheet = model.elements["sheet-s301"];
    const note = model.elements["note-s301-basis"];
    if (sheet?.kind !== "sheet" || note?.kind !== "drawing_item") throw new Error("missing S-301 or its basis note");
    const column = sheetViewports(model, sheet).find(({ viewport }) => viewport.id === "vp-sched-columns");
    if (!column) throw new Error("missing S-301 column schedule");
    const frame = frameForViewport(model, column.viewport, column.view);
    expect(frame.center.y + frame.size.y / 2).toBeLessThan(note.points[0]!.y);
  });

  it("keeps the complete P-101 fixture schedule above the Hunter curve", () => {
    const sheet = model.elements["sheet-p101"];
    const chart = model.elements["fig-hunter-curve"];
    if (sheet?.kind !== "sheet" || chart?.kind !== "drawing_item") throw new Error("missing P-101 or its Hunter curve");
    const fixtures = sheetViewports(model, sheet).find(({ viewport }) => viewport.id === "vp-sched-plumb");
    if (!fixtures) throw new Error("missing P-101 fixture schedule");
    const frame = frameForViewport(model, fixtures.viewport, fixtures.view);
    expect(frame.center.y + frame.size.y / 2).toBeLessThan(chart.points[0]!.y);
  });

  it("counts every system once on G-026 and retains an itemized directory in the browser", () => {
    const sheet = model.elements["sheet-g026"];
    expect(sheet?.kind === "sheet" && sheet.viewIds).toContain("sched-mep-systems-summary");
    const systems = Object.values(model.elements).flatMap(e => e.kind === "mep_system" ? [e] : []);
    const ids = systems.map(e => e.id).sort();
    const schedule = (viewId: string) => {
      const view = model.elements[viewId];
      if (view?.kind !== "view" || !view.props?.scheduleV2) throw new Error("missing " + viewId);
      return openScheduleWithFallback(model, view.props.scheduleV2, { viewId, revision: model.revision }).rows();
    };
    const summary = schedule("sched-mep-systems-summary");
    const directory = schedule("sched-mep-systems-directory");
    expect(summary.rowElementIds?.flat().sort()).toEqual(ids);
    expect(summary.totals?.get("count")?.value).toBe(ids.length);
    expect(summary.rowCount).toBe(new Set(systems.map(s => s.domain + "/" + s.systemKind)).size);
    expect(directory.rowCount).toBe(ids.length);
    expect([...directory.elementIds].sort()).toEqual(ids);
    const names = directory.values.get("name");
    if (names?.type !== "text") throw new Error("missing system names in directory");
    expect([...names.values].sort()).toEqual(systems.map(s => s.name).sort());
  });

  it("only values that overflowed their slot at their own size changed, and every one now fits", () => {
    const changed: string[] = [];
    for (const sheet of sheets) {
      const scene = buildSheetSceneFor(model, sheet.id, { projectName: PROJECT });
      for (const fit of scene.titleBlockFits ?? []) {
        changed.push(`${sheet.kind === "sheet" ? sheet.number : sheet.id} ${fit.field}`);
        expect([sheet.id, fit.field, fit.fits]).toEqual([sheet.id, fit.field, true]);
        // At its own size, on one line, in the face it prints in, it ran past its room: the built-in block prints
        // values bold; G-025's library row prints its sheet data cells in its regular body face (cap height 0.716 em).
        const row = sheet.kind === "sheet" && sheet.props?.titleBlockRow;
        expect(titleBlockTextWidthMm(fit.text, fit.nominalSize, !row, row ? row.definition.fonts.body.capHeight : undefined)).toBeGreaterThan(fit.widthMm);
      }
    }
    // The long sheet titles that used to run under the border, S-301 among them, and G-025's contract number; A-202's
    // title is long too and is fitted from the start.
    expect(changed.sort()).toEqual(["A-151 sheet_title", "A-202 sheet_title", "E-152 sheet_title", "G-025 contract_number", "M-152 sheet_title", "P-001 sheet_title", "P-105 sheet_title", "P-106 sheet_title", "S-151 sheet_title", "S-301 sheet_title"]);
  });

  it("no Showcase sheet has a title block overflow, a viewport past the drawing area, or overlapping viewports", () => {
    const found: string[] = [];
    for (const sheet of sheets) {
      for (const f of sheetProof(model, sheet.id, { projectName: PROJECT }).findings) {
        if (f.kind === "title_block_overflow" || f.kind === "viewport_overhang" || f.kind === "viewport_overlap") found.push(`${sheet.id}: ${f.message}`);
      }
    }
    expect(found).toEqual([]);
  });
});
