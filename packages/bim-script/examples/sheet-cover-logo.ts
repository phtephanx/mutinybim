/** Run locally with `npm run example -- sheet-cover-logo`. */
import { defineScript, documents, drafting, units } from "@permitzip/bim-script";

const { mm } = units;

// A made-up studio mark (stacked hexagons), 240 x 240 px PNG. A picture kept in the
// model is a data URI: PNG or JPEG (SVG can't print in a PDF; export it as a PNG at
// about 300 dpi for its printed size). Keep a sheet picture under 200 000 characters
// and a title block picture under 64 000 (the title block is copied onto every sheet).
const STUDIO_MARK =
  "data:image/png;base64," +
  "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";

export default defineScript({
  kind: "layout",
  reads: { kinds: ["sheet", "drawing_item"] },
  parameters: {},
  run(ctx) {
    // A custom ANSI B title block whose top panel carries the mark as a picture.
    // Picture x / y are mm from the panel's top-left (y down); give width and/or height.
    const fonts = documents.titleBlockFonts(ctx);
    const titleBlock = documents.titleBlockDefinition({
      paperName: "ANSI B",
      paper: { width: units.in(17), height: units.in(11) },
      margins: { top: mm(10), right: mm(10), bottom: mm(10), left: mm(12.7) },
      stripWidth: mm(76),
      fonts: { display: fonts[1]!, displayBold: fonts[1]!, body: fonts[0]! },
      slots: [
        {
          kind: "graphic",
          height: mm(34),
          label: "Studio panel",
          images: [{ uri: STUDIO_MARK, x: mm(4), y: mm(5), height: mm(24), name: "Studio mark" }],
          texts: [
            { text: "SAMPLE", x: 32, y: 14, capMm: 4, font: "displayBold" },
            { text: "DESIGN STUDIO", x: 32, y: 20, capMm: 2.2 },
          ],
        },
        { kind: "project", heightMm: 30 },
        { kind: "revisions" },
        { kind: "sheet_data", heightMm: 30 },
        { kind: "sheet_id", heightMm: 30, titleCapMm: 3, numberCapMm: 9 },
      ],
    });
    const sheet = documents.sheet(ctx, { number: "G-001", name: "Cover Sheet", titleBlockRow: titleBlock, discipline: "general" });

    // A solid black band across the head of the sheet (grey 0; a solid fill is 0.8, light grey, by default).
    drafting.region(ctx, { view: sheet, rect: { at: { x: mm(22), y: mm(20) }, width: mm(314), height: mm(14) }, hatch: "solid", grey: 0, boundary: false });

    // The logo on the sheet: its top-left corner in paper mm from the sheet's top-left
    // (y down), 40 mm wide; its height follows the picture's shape.
    const logo = documents.placeImage(ctx, sheet, { uri: STUDIO_MARK, at: { x: mm(30), y: mm(48) }, width: mm(40), name: "Studio mark" });
    ctx.report("Logo", logo);

    // A mid-grey swatch beside it, and a note under both.
    drafting.region(ctx, { view: sheet, rect: { at: { x: mm(90), y: mm(48) }, width: mm(40), height: mm(40) }, hatch: "solid", grey: 0.5 });
    drafting.note(ctx, { view: sheet, at: { x: mm(30), y: mm(100) }, width: mm(200), text: "COVER SHEET: LOGO, TITLE BLOCK PICTURE AND SOLID FILLS" });

    ctx.report("Title block fonts", fonts.map((f) => `${f.family} ${f.weight}`));
    ctx.note({ publicNote: "Made cover sheet G-001 with a logo picture, a title block panel picture and a solid black band." });
    ctx.label("Cover sheet with a logo, a title block picture and solid fills");
  },
});
