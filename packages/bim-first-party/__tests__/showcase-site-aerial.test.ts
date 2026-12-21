/**
 * @jest-environment node
 *
 * Showcase sheet C-001: the public-domain NAIP aerial is georeferenced on the
 * site, drapes in 3D (the site record) and prints as a halftone underlay with
 * its credit line under the site context plan, in the SVG and in the PDF.
 */
import { PDFDocument, PDFName, PDFDict, PDFRawStream } from "pdf-lib";
import { buildSheetSceneFor, sceneToSvg, type SiteElement } from "@permitzip/bim-kernel";
// eslint-disable-next-line @typescript-eslint/no-restricted-imports -- test-only PDF verification of the Showcase sheet scene
import { nodeNoteFonts, renderSheetPdfWith } from "@permitzip/bim-sheets";
import { createShowcaseDemoModel } from "../src/seed/showcase";
import { SHOWCASE_SITE_AERIAL_URI } from "../src/seed/showcase-site-aerial";

describe("Showcase C-001 site aerial", () => {
  const model = createShowcaseDemoModel("showcase-site-aerial");

  it("stores the drape with its credit on the site", () => {
    const site = Object.values(model.elements).find((e): e is SiteElement => e.kind === "site");
    const drape = site?.visualContext?.imageryDrape;
    expect(drape?.uri).toBe(SHOWCASE_SITE_AERIAL_URI);
    expect(drape?.attribution).toMatch(/NAIP/);
    expect(drape?.license).toBe("public-domain");
    // About 600 m × 450 m of Richmond around the campus.
    const w = (drape!.boundsMm.maxX - drape!.boundsMm.minX) / 1000;
    const h = (drape!.boundsMm.maxY - drape!.boundsMm.minY) / 1000;
    expect(w).toBeGreaterThan(550);
    expect(w).toBeLessThan(650);
    expect(h).toBeGreaterThan(400);
    expect(h).toBeLessThan(500);
  });

  it("draws the aerial under the plan with the credit, halftone, clipped to the crop", () => {
    const scene = buildSheetSceneFor(model, "sheet-c001", { projectName: "Showcase" });
    const images = scene.images ?? [];
    const aerial = images.find((im) => im.uri === SHOWCASE_SITE_AERIAL_URI);
    expect(aerial).toBeDefined();
    expect(aerial!.grayscale).toBe(true);
    expect(aerial!.opacity).toBeCloseTo(0.5, 5);
    expect(aerial!.clip?.length).toBeGreaterThanOrEqual(4);
    expect(scene.primitives.some((p) => p.kind === "text" && /^Imagery: USDA NAIP/.test(p.text))).toBe(true);
    const svg = sceneToSvg(scene);
    expect(svg).toContain(`href="${SHOWCASE_SITE_AERIAL_URI}"`);
    expect(svg).toMatch(/clip-path="url\(#pic-clip-\d+\)"/);
  });

  it("leaves the other site plans alone", () => {
    const scene = buildSheetSceneFor(model, "sheet-c100", { projectName: "Showcase" });
    expect((scene.images ?? []).some((im) => im.uri === SHOWCASE_SITE_AERIAL_URI)).toBe(false);
  });

  it("prints the aerial into the PDF", async () => {
    const scene = buildSheetSceneFor(model, "sheet-c001", { projectName: "Showcase" });
    const pdf = await renderSheetPdfWith(scene, { title: "C-001", modelRevision: model.revision, snapshotSha256: "0".repeat(64), renderer: "test" }, null, nodeNoteFonts());
    const doc = await PDFDocument.load(pdf.bytes);
    const xobjects = doc.getPage(0).node.Resources()?.lookup(PDFName.of("XObject"), PDFDict);
    const kinds = (xobjects?.keys() ?? []).map((k) => {
      const obj = doc.context.lookup(xobjects!.get(k));
      return obj instanceof PDFRawStream ? obj.dict.get(PDFName.of("Subtype"))?.toString() : undefined;
    });
    expect(kinds).toContain("/Image");
  });
});
