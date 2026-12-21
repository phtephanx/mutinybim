/**
 * @jest-environment node
 *
 * Showcase G-025's title block names the built-in Liberation Sans faces by
 * their served path (`/mutinybim/fonts/LiberationSans-Bold.ttf`). On a Node
 * host the default scene font loader only accepted `/mutinybim/firm/`, so
 * `mutiny render sheet G-025 --out x.pdf` refused with "outside the fonts
 * folder" (main, Dec 2026). This prints it with the defaults every Node host
 * uses: no note font source and no scene font source passed in.
 */
import { buildSheetSceneFor } from "@permitzip/bim-kernel";
// eslint-disable-next-line @typescript-eslint/no-restricted-imports -- test-only PDF verification of the Showcase sheet scene
import { renderSheetPdf } from "@permitzip/bim-sheets";
import { withShowcaseFixture } from "../testing/showcase";

describe("Showcase G-025 prints with the default font loaders", () => {
  const freshShowcase = withShowcaseFixture();

  it("embeds the built-in title block faces named under /mutinybim/fonts/", async () => {
    const model = freshShowcase("showcase-g025-default-fonts");
    const scene = buildSheetSceneFor(model, "sheet-g025-title", { projectName: model.modelId, projectNumber: "", firmName: "" });
    const files = (scene.fonts ?? []).map((f) => f.file);
    expect(files.some((f) => f.startsWith("/mutinybim/fonts/LiberationSans-"))).toBe(true);

    const pdf = await renderSheetPdf(scene, { title: "G-025", modelRevision: model.revision, snapshotSha256: "0".repeat(64), renderer: "test" });
    const text = Buffer.from(pdf.bytes).toString("latin1");
    expect(text.startsWith("%PDF-")).toBe(true);
    expect(text).toMatch(/\/BaseFont \/[A-Z]{6}\+MutinyBIMTitle-/);
    expect(text).not.toContain("NaN");
  });
});
