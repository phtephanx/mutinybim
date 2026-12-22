// SPDX-License-Identifier: Apache-2.0
import { titleBlockRowSchema, type Command, type TitleBlockRow } from "@permitzip/bim-kernel";
import { SHOWCASE_SAMPLE_LOGO_PNG, SHOWCASE_SAMPLE_MARK_PNG } from "./showcase-sheet-images-logo";

/**
 * G-075: a custom cover sheet with pictures and solid fills, the way a script
 * builds one (`documents.placeImage`, a title block panel's `images`,
 * `drafting.region` with `hatch: "solid"` and `grey`). The commands are the
 * ones the kit sends:
 *
 * - a raster logo (PNG kept in the model) placed by its top-left corner on the
 *   sheet (paper mm, y down), sized by its width with the height following its
 *   shape (90 x 30 mm);
 * - a custom ANSI B title block whose top graphic panel carries the studio
 *   mark as a picture (24 x 24 mm), cut to the panel;
 * - a solid black band (grey 0) across the head of the sheet and three shade
 *   swatches (0, 0.5 and the 0.8 default).
 *
 * The logo is made up for this repository (`showcase-sheet-images-logo.ts`).
 */
export const SHEET_IMAGES_SHEET = "sheet-g075-cover";
export const SHEET_IMAGES_LOGO = "img-g075-logo";
export const SHEET_IMAGES_BAND = "reg-g075-black-band";
export const SHEET_IMAGES_SWATCHES = ["reg-g075-swatch-black", "reg-g075-swatch-mid", "reg-g075-swatch-default"] as const;

const FONT = {
  display: { family: "Liberation Sans", weight: 700, file: "/mutinybim/fonts/LiberationSans-Bold.ttf", capHeight: 0.716 },
  displayBold: { family: "Liberation Sans", weight: 700, file: "/mutinybim/fonts/LiberationSans-Bold.ttf", capHeight: 0.716 },
  body: { family: "Liberation Sans", weight: 400, file: "/mutinybim/fonts/LiberationSans-Regular.ttf", capHeight: 0.716 },
} as const;

/** ANSI B, a 76 mm right strip: the studio panel (mark picture and words), revisions, sheet data and the sheet number. */
export function showcaseSheetImagesTitleBlock(): TitleBlockRow {
  return titleBlockRowSchema.parse({
    id: "showcase:title_block:g075_studio_panel",
    revision: 1,
    name: "Sample Studio ANSI B",
    definition: {
      schema: 1,
      borderStyles: { left: "dashed", strip: "dashed" },
      alignmentGuides: { columns: 4, rows: 2, centerlines: true },
      paperName: "ANSI B",
      paperMm: { x: 17 * 25.4, y: 11 * 25.4 },
      marginsMm: { top: 10, right: 10, bottom: 10, left: 12.7 },
      orientation: "right",
      stripWidthMm: 76,
      colors: { ink: "#1C1E1B", label: "#5B6157", accent: "#0F766E" },
      fonts: FONT,
      lines: { borderMm: 0.7, dividerMm: 0.35, ruleMm: 0.18 },
      slots: [
        {
          kind: "graphic",
          heightMm: 34,
          label: "Studio panel",
          images: [{ x: 4, y: 5, width: 24, height: 24, uri: SHOWCASE_SAMPLE_MARK_PNG, name: "Sample Design Studio mark" }],
          texts: [
            { text: "SAMPLE", x: 32, y: 14, capMm: 4, font: "displayBold", maxWidthMm: 40 },
            { text: "DESIGN STUDIO", x: 32, y: 20, capMm: 2.2, font: "body", maxWidthMm: 40 },
            { text: "MADE-UP FIRM FOR THE DEMO", x: 32, y: 26, capMm: 1.6, font: "body", color: "#5B6157", maxWidthMm: 40 },
          ],
        },
        { kind: "project", heightMm: 30 },
        { kind: "revisions" },
        { kind: "sheet_data", heightMm: 30 },
        { kind: "sheet_id", heightMm: 30, titleCapMm: 3, numberCapMm: 9 },
      ],
    },
  });
}

/** The sheet, its logo, the black band and the shade swatches, with notes saying what each is. */
export function showcaseSheetImagesSheet(): readonly Command[] {
  const p = (text: string, bold = false) => ({ runs: [{ text, bold }] });
  const box = (x: number, y: number, w: number, h: number) => [
    { x, y },
    { x: x + w, y },
    { x: x + w, y: y + h },
    { x, y: y + h },
  ];
  // Drawing area: x 18.7 .. 339.8, y 16 .. 263.4 (inside the border, left of the strip, 6 mm padding).
  const swatchY = 190;
  return [
    {
      type: "create_sheet",
      sheetId: SHEET_IMAGES_SHEET,
      number: "G-075",
      showAlignmentGuides: true,
      // Short enough for one line of the 68 mm SHEET TITLE at its own 3 mm size.
      name: "COVER: PICTURES AND FILLS",
      titleBlockRow: showcaseSheetImagesTitleBlock(),
      // One line in the studio block's 68 mm project slot at its 5 mm size; the cover's own title, SHOWCASE PAVILION, prints below.
      fields: { project_name: "SHOWCASE", drawn_by: "MB", checked_by: "QC", issue_purpose: "FOR REVIEW" },
      discipline: "general",
      group: "General",
      sortOrder: 75,
    },
    // A solid black band across the head of the sheet: grey 0, no outline.
    { type: "add_drawing_item", itemId: SHEET_IMAGES_BAND, ownerId: SHEET_IMAGES_SHEET, shape: "region", points: box(22, 20, 314, 14), fill: { pattern: "solid", grey: 0, boundary: false } },
    // Synthetic vector PDF, cropped at the lower edge. Select it to adjust the crop.
    {
      type: "add_drawing_item", itemId: "pdf-g075-detail", ownerId: SHEET_IMAGES_SHEET, shape: "figure",
      points: [{ x: 230, y: 184 }, { x: 320, y: 220 }],
      figure: { kind: "pdf", pdf: {
        name: "Sample detail.pdf", page: 1, aspect: 2, crop: { left: 0, top: 0, right: 0, bottom: 0.2 },
        uri: "data:application/pdf;base64,JVBERi0xLjcKJYGBgYEKCjUgMCBvYmoKPDwKL0ZpbHRlciAvRmxhdGVEZWNvZGUKL0xlbmd0aCAxNzUKPj4Kc3RyZWFtCnicZU7LCsJADLznK3IWxGw2a7cgHlpfBy/q3sSD1PqiPVREf99s0SpIYGY2yeykgSwAYazbCQaLsnqU90ux7yeUevGU+BSNx3AEFgxLMO2qQfZoSPs1jJwVIxNHkotj0ppFFBHnRCep5EyWrBljuELowTTACppvKOMTtjvVh+53SyiMRd01Iv4/I0UUwkrv+xGRz5D9BK3n6tYgj/LOcjhktX+YfSsq2KjrBS4ROIIKZW5kc3RyZWFtCmVuZG9iagoKNiAwIG9iago8PAovRmlsdGVyIC9GbGF0ZURlY29kZQovVHlwZSAvT2JqU3RtCi9OIDQKL0ZpcnN0IDIwCi9MZW5ndGggMjMxCj4+CnN0cmVhbQp4nFWP0WoCMRBF3/MV8wNlEt1lVxBBpbVQiqKFFqQPcXdYUiQRM1v0782kW0Tykrn3znCuAQ0jKAoYQ1VDAaOygulU4cf1RIAb21FU+ObaCPsU0bCFb4XL0HsGo2Yzdc8uLdtj6NTfEhgJPybEEPtMsp193FIM/blJC5J7CcmRzysdf4ldY58qPamLWlf1JNENJ/FrffihJkdlfL7waseWaRBEe6fW2UW4JG6d3lhrMKUW+rn3gaVPbuI50chUDu0ekAVI4a4/cB5FNAoXNlJGvXMmCN+E1vkO8NP5uY/uX5CLN/DZYtIKZW5kc3RyZWFtCmVuZG9iagoKNyAwIG9iago8PAovU2l6ZSA4Ci9Sb290IDIgMCBSCi9GaWx0ZXIgL0ZsYXRlRGVjb2RlCi9UeXBlIC9YUmVmCi9MZW5ndGggMzkKL1cgWyAxIDIgMiBdCi9JbmRleCBbIDAgOCBdCj4+CnN0cmVhbQp4nGNgYPj/n4mBjYEBRDCCCCYQwczIIMDAwMjIASSYQhkYAE7RApgKZW5kc3RyZWFtCmVuZG9iagoKc3RhcnR4cmVmCjU5NwolJUVPRg==",
      } },
    },
    // The studio logo kept in the model: top-left at (30, 48), 90 mm wide, 30 mm tall from its 3:1 shape.
    {
      type: "add_drawing_item",
      itemId: SHEET_IMAGES_LOGO,
      ownerId: SHEET_IMAGES_SHEET,
      shape: "figure",
      points: [{ x: 30, y: 48 }, { x: 120, y: 78 }],
      figure: { kind: "image", image: { uri: SHOWCASE_SAMPLE_LOGO_PNG, name: "Sample Design Studio logo", mime: "image/png" } },
    },
    {
      type: "create_text_note", itemId: "note-g075-title", ownerId: SHEET_IMAGES_SHEET, at: { x: 30, y: 96 }, width: 290, textSize: 6,
      paragraphs: [p("SHOWCASE PAVILION", true)],
    },
    {
      type: "create_text_note", itemId: "note-g075-about", ownerId: SHEET_IMAGES_SHEET, at: { x: 30, y: 112 }, width: 290, textSize: 2.5,
      paragraphs: [
        p("PICTURES AND SOLID FILLS ON A SHEET", true),
        p("The logo above is a PNG kept in the model (documents.placeImage): placed by its top-left corner in paper mm (y down), 90 mm wide, its height from the picture's shape. It prints in its own colours in the SVG, the PDF and the editor; everything else on the sheet stays black on white."),
        p("The title block's studio panel carries the mark as a picture (a graphic panel's images), cut to the panel and copied with the title block onto each sheet that uses it."),
        p("The band across the top is a solid region at grey 0 (black). The swatches below are grey 0, 0.5 and the 0.8 default (drafting.region with hatch: \"solid\" and grey)."),
        p("Title block fonts are the faces the host serves (documents.titleBlockFonts): Liberation Sans 400/700, Jost 500/700, Questrial 400. Fonts can't be uploaded."),
      ],
    },
    ...([
      [SHEET_IMAGES_SWATCHES[0], 0, "GREY 0 (BLACK)"],
      [SHEET_IMAGES_SWATCHES[1], 0.5, "GREY 0.5"],
      [SHEET_IMAGES_SWATCHES[2], null, "GREY 0.8 (DEFAULT)"],
    ] as const).flatMap(([id, grey, label], i): Command[] => [
      { type: "add_drawing_item", itemId: id, ownerId: SHEET_IMAGES_SHEET, shape: "region", points: box(30 + i * 60, swatchY, 40, 20), fill: grey === null ? { pattern: "solid" } : { pattern: "solid", grey } },
      { type: "create_text_note", itemId: `note-${id}`, ownerId: SHEET_IMAGES_SHEET, at: { x: 30 + i * 60, y: swatchY + 24 }, width: 55, textSize: 2.2, paragraphs: [p(label, true)] },
    ]),
  ];
}
