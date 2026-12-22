/**
 * @jest-environment node
 *
 * Showcase S-526: a typical detail drawn once, read back as a reusable drawing
 * and placed again. The copy draws the same content as new, independent items.
 */
import { buildSheetSceneFor, captureDetailAssembly, detailLocalState, sceneToSvg, sheetProof, type DrawingItem } from "@permitzip/bim-kernel";
// eslint-disable-next-line @typescript-eslint/no-restricted-imports -- test-only PDF verification of the Showcase sheet scene
import { renderSheetPdf } from "@permitzip/bim-sheets";
import { createShowcaseDemoModel } from "../src/seed/showcase";
import { TYPICAL_DETAIL_ID, TYPICAL_DETAIL_REUSED_VIEW, TYPICAL_DETAIL_SHEET, TYPICAL_DETAIL_SOURCE_VIEW } from "../src/seed/showcase-typical-details";

const model = createShowcaseDemoModel("showcase-s526");
const itemsOf = (owner: string) => Object.values(model.elements).filter((e): e is DrawingItem => e.kind === "drawing_item" && e.ownerId === owner && !e.deleted);
const opts = { id: TYPICAL_DETAIL_ID, name: "Typical pad footing", discipline: "structure", category: "Footings" };

describe("Showcase S-526: a typical detail saved and reused", () => {
  it("draws the saved detail again with the same content, as new items", () => {
    const source = itemsOf(TYPICAL_DETAIL_SOURCE_VIEW);
    const copy = itemsOf(TYPICAL_DETAIL_REUSED_VIEW);
    expect(source.length).toBeGreaterThan(4);
    expect(copy.map((i) => i.shape).sort()).toEqual(source.map((i) => i.shape).sort());
    expect(copy.some((i) => source.some((s) => s.id === i.id))).toBe(false);
    // This is a paper width. An 800 mm note would spill out of a 180 mm viewport.
    expect(copy.find((i) => i.shape === "text")?.note?.box.width).toBe(65);
    expect(copy.some((i) => i.shape === "text" && ((i.note?.leaders?.length ?? 0) > 0 || i.note?.leader))).toBe(true);
  });

  it("reads back the same drawing from either view", () => {
    const a = captureDetailAssembly(model, TYPICAL_DETAIL_SOURCE_VIEW, opts);
    const b = captureDetailAssembly(model, TYPICAL_DETAIL_REUSED_VIEW, opts);
    if (!a.ok || !b.ok) throw new Error("capture refused");
    expect(b.definition.items).toEqual(a.definition.items);
  });

  it("keeps the dimension and its offset on the copy", () => {
    const dims = (owner: string) => itemsOf(owner).filter((i) => i.shape === "dimension");
    expect(dims(TYPICAL_DETAIL_SOURCE_VIEW)).toHaveLength(1);
    const [copy] = dims(TYPICAL_DETAIL_REUSED_VIEW);
    expect(copy?.dim).toMatchObject({ kind: "linear", direction: "horizontal", offsetMm: 9 });
    expect(copy?.points.map((p) => p.x - copy.points[0]!.x)).toEqual([0, 1000]);
  });

  it("records where the reused copy came from, and reads it as unchanged because nothing was edited", () => {
    const view = model.elements[TYPICAL_DETAIL_REUSED_VIEW];
    if (view?.kind !== "view") throw new Error("view");
    expect(view.props?.detailSource).toMatchObject({ itemId: TYPICAL_DETAIL_ID, scope: "project:showcase", revision: 1 });
    expect(detailLocalState(model, TYPICAL_DETAIL_REUSED_VIEW).state).toBe("unchanged");
    expect(detailLocalState(model, TYPICAL_DETAIL_SOURCE_VIEW).state).toBe("none");
  });

  it("prints S-526 to a PDF with both details", async () => {
    const pdf = await renderSheetPdf(buildSheetScene(), { title: "S-526", modelRevision: model.revision, snapshotSha256: "0".repeat(64), renderer: "test" });
    const text = Buffer.from(pdf.bytes).toString("latin1");
    expect(text.startsWith("%PDF-")).toBe(true);
    expect(text).not.toContain("NaN");
    expect(pdf.bytes.length).toBeGreaterThan(5000);
  });

  it("prints both details and the note on S-526", () => {
    const svg = sceneToSvg(buildSheetScene()).replace(/\u00a0/g, " ");
    expect(svg).toContain("TYPICAL DETAIL SAVED AND REUSED");
    expect(svg).toContain("#5 BARS EACH WAY, BOTTOM");
    expect(sheetProof(model, TYPICAL_DETAIL_SHEET, { projectName: "Showcase" }).counts).toMatchObject({ unit_leak: 0 });
  });
});

function buildSheetScene() {
  return buildSheetSceneFor(model, TYPICAL_DETAIL_SHEET, { projectName: "Showcase" });
}
