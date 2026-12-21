/**
 * @jest-environment node
 *
 * G-061 on the Showcase: the sheet edits a script makes with the kit. The key plan was placed by its
 * centre and moved down the sheet (paper mm from the top-left corner, y down); the design criteria
 * static table's rows were edited in place; a note on the sheet states the frame; the sheet prints with
 * a custom title block, which is the one reported as in use. Print Proof finds nothing to fix.
 */
import { buildSheetSceneFor, executeCommand, frameForViewport, sheetProof, sheetTitleBlock, sheetViewports, type Sheet } from "@permitzip/bim-kernel";
import { createShowcaseDemoModel } from "../src/seed/showcase";
import { SHOWCASE_SHEET_SCRIPTING_SHEET_ID } from "../src/seed/showcase-sheet-scripting";

describe("Showcase G-061: sheet scripting layout edits", () => {
  const model = createShowcaseDemoModel("showcase-sheet-scripting");
  const sheet = model.elements[SHOWCASE_SHEET_SCRIPTING_SHEET_ID] as Sheet | undefined;

  it("is the only G-061, and prints with its custom title block rather than the stored built-in one", () => {
    const numbered = Object.values(model.elements).filter((e) => e.kind === "sheet" && !e.deleted && e.number === "G-061");
    expect(numbered).toHaveLength(1);
    expect(sheet?.props?.titleBlock).toBe("ansi_b_mutinybim");
    expect(sheetTitleBlock(sheet!)).toMatchObject({ source: "library", name: "Sheet Scripting Strip (ANSI B)", rowId: "showcase:title_block:sheet_scripting_strip" });
  });

  it("the key plan sits where it was moved (25 mm right, 45 mm down), and the table shows its edited rows", () => {
    const placed = sheetViewports(model, sheet!);
    const plan = placed.find((p) => p.view.id === "view-g061-key-plan");
    expect(plan?.viewport.center).toEqual({ x: 130, y: 140 });
    const table = placed.find((p) => p.view.id === "view-g061-design-criteria")?.view;
    const rows = table?.kind === "view" ? table.props?.scheduleV2?.source : undefined;
    expect(rows?.kind === "static" ? rows.rows : null).toEqual([
      { item: "Climate Zone", value: "4A" },
      { item: "Occupancy", value: "B (business)" },
      { item: "Energy Code", value: "IECC 2021" },
    ]);
    const scene = buildSheetSceneFor(model, SHOWCASE_SHEET_SCRIPTING_SHEET_ID, { projectName: "MutinyBIM Showcase" });
    const text = scene.primitives.flatMap((p) => (p.kind === "text" ? [p.text] : [])).join("\n");
    expect(text).toContain("IECC 2021");
    expect(text).toContain("Occupancy");
    expect(text).not.toContain("IECC 2018");
    // The moved plan is lower on the paper than where it was placed: y grows down the sheet.
    const frame = frameForViewport(model, plan!.viewport, plan!.view);
    expect(frame.center.y).toBeGreaterThan(95);
  });

  it("flags the sheet frame note when moved into the G-061 title strip", () => {
    const itemId = "note-g061-sheet-frame";
    const moved = executeCommand(model, { type: "move_text_note", itemId, at: { x: 320, y: 150 } });
    if (!moved.ok) throw new Error(moved.error.message);
    const proof = sheetProof(moved.model, SHOWCASE_SHEET_SCRIPTING_SHEET_ID, { projectName: "MutinyBIM Showcase" });
    expect(proof.findings.filter(f => f.kind === "note_overhang")).toEqual([expect.objectContaining({ ids: [itemId] })]);
  });

  it("Print Proof finds no overhang, overlap, title block overflow or label collision on G-061", () => {
    const proof = sheetProof(model, SHOWCASE_SHEET_SCRIPTING_SHEET_ID, { projectName: "MutinyBIM Showcase" });
    expect(proof.findings.map((f) => `${f.kind}: ${f.message}`)).toEqual([]);
  });
});
