/**
 * @jest-environment node
 *
 * Showcase G-075: a cover sheet with a raster logo kept in the model, a title
 * block panel picture and solid black and grey fills. The sheet scene carries
 * both pictures with their bytes, the SVG draws them, the PDF embeds them,
 * the fills print at the shades asked for, and Print Proof is clean.
 */
import { buildSheetSceneFor, sceneToSvg, sheetProof, type Primitive } from "@permitzip/bim-kernel";
// eslint-disable-next-line @typescript-eslint/no-restricted-imports -- test-only PDF verification of the Showcase sheet scene
import { renderSheetPdf } from "@permitzip/bim-sheets";
import { createShowcaseDemoModel } from "../src/seed/showcase";
import { SHEET_IMAGES_BAND, SHEET_IMAGES_LOGO, SHEET_IMAGES_SHEET } from "../src/seed/showcase-sheet-images";
import { SHOWCASE_SAMPLE_LOGO_PNG, SHOWCASE_SAMPLE_MARK_PNG } from "../src/seed/showcase-sheet-images-logo";

describe("Showcase G-075: pictures and solid fills on a sheet", () => {
  const model = createShowcaseDemoModel();
  const scene = buildSheetSceneFor(model, SHEET_IMAGES_SHEET, { projectName: "Showcase" });

  it("is one sheet, numbered G-075 only once", () => {
    const sheets = Object.values(model.elements).filter((e) => e.kind === "sheet" && !e.deleted && e.number === "G-075");
    expect(sheets.map((s) => s.id)).toEqual([SHEET_IMAGES_SHEET]);
  });

  it("carries the logo by its top-left corner and the title block mark cut to its panel, each with its own bytes", () => {
    const images = scene.images ?? [];
    expect(images.filter(im => !im.pdf)).toHaveLength(2);
    expect(images.find(im => im.pdf)).toMatchObject({ itemId: "pdf-g075-detail", size: { x: 90, y: 36 } });
    const logo = images.find((im) => im.itemId === SHEET_IMAGES_LOGO);
    expect(logo).toMatchObject({ uri: SHOWCASE_SAMPLE_LOGO_PNG, mime: "image/png", at: { x: 30, y: 48 }, size: { x: 90, y: 30 } });
    const mark = images.find((im) => im.itemId.startsWith("title-block:"));
    expect(mark?.uri).toBe(SHOWCASE_SAMPLE_MARK_PNG);
    expect(mark?.size).toEqual({ x: 24, y: 24 });
    // Strip: paper 431.8 wide, 10 mm right margin, 76 mm strip; the panel starts at the top margin.
    expect(mark?.at.x).toBeCloseTo(431.8 - 10 - 76 + 4, 3);
    expect(mark?.at.y).toBeCloseTo(10 + 5, 3);
  });

  it("prints the band solid black and the swatches at 0, 0.5 and the 0.8 default", () => {
    const fills = scene.primitives.filter((p): p is Extract<Primitive, { kind: "fill" }> => p.kind === "fill");
    const at = (x: number, y: number) => fills.find((f) => f.points.some((q) => Math.abs(q.x - x) < 1e-6 && Math.abs(q.y - y) < 1e-6));
    expect(at(22, 20)?.grey).toBe(0);
    expect(at(30, 190)?.grey).toBe(0);
    expect(at(90, 190)?.grey).toBe(0.5);
    expect(at(150, 190)?.grey).toBe(0.8);
    expect(model.elements[SHEET_IMAGES_BAND]).toMatchObject({ fill: { pattern: "solid", grey: 0, boundary: false } });
  });

  it("draws both pictures in the SVG and embeds them in the PDF", async () => {
    const svg = sceneToSvg(scene);
    expect(svg).toContain(`href="${SHOWCASE_SAMPLE_LOGO_PNG}"`);
    expect(svg).toContain(`href="${SHOWCASE_SAMPLE_MARK_PNG}"`);
    expect(svg).toContain('fill="#000000"');
    const pdf = await renderSheetPdf(scene, { title: "G-075", snapshotSha256: "0".repeat(64), modelRevision: model.revision, renderer: "showcase-test" });
    const text = Buffer.from(pdf.bytes).toString("latin1");
    expect(text.match(/\/Subtype \/Image/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
    // The logo (900 px) and the mark (240 px) as image objects, not a "not printed" frame.
    expect(text).toMatch(/\/Width 900\b/);
    expect(text).toMatch(/\/Width 240\b/);
  });

  it("has a clean Print Proof", () => {
    const proof = sheetProof(model, SHEET_IMAGES_SHEET, { projectName: "Showcase" });
    expect(proof.findings).toEqual([]);
  });
});
