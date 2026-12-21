# Place a PDF page on a drawing sheet

Open a sheet. Drag a local PDF onto the paper, or choose **Sheets → PDF page**. Hosts with project drawings also list accessible PDFs there. Use **Previous** and **Next** to select a page. Set the margins as percentages of the displayed page, then choose **Place page**.

Drag the figure to move it. Drag a corner or enter a width or height in the properties panel to scale it proportionally. **Apply crop** changes just that placement. **Reset crop** restores the whole page at the current width. Repeat placement to use another part of the same file. Undo and redo work like other sheet figures.

The editor saves the full selected page, including its resources, in the model. Everyone with model access can read that page. **Cropping is not redaction.** Remove sensitive content before import. Each copy must fit in 1,000,000 data URI characters (about 750 KB). Optimize larger pages before placement. A missing project file raises a warning. Printing still uses the saved page.

The display uses a bitmap preview. Print PDF and script exports embed the original page content as a clipped PDF form. Existing raster content retains its source resolution. Flatten interactive fields and annotations first. Use an unencrypted document.

Try **G-075** in Showcase. Run `npm run example -- sheet-pdf` for a synthetic script. `documents.placePdf` takes the source PDF data URI, one-based page, full displayed width divided by height, paper position, printed width and optional fractional crop margins. A script embeds its entire supplied file, so extract only pages suitable for sharing. Print the saved sheet with `documents.exportModel(ctx, { format: "pdf", scope: { sheet: "G-PDF" } })`.

## Example on G-075

The second page of this synthetic PDF has a 20% bottom crop.

![Page 2 selected in the sheet dialog](guide/images/sheet-pdf-light.png)

Setting the printed width to 4 inches keeps the crop and gives a height of 1.6 inches.

![Selected PDF with its printed size and crop margins](guide/images/sheet-pdf-dark.png)
