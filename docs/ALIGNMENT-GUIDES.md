# Align objects on drawing sheets

In a sheet’s title block properties, turn on **Show Alignment Guides**. Built-in and older blocks start with four columns, two rows and centerlines. Each sheet remembers visibility separately. Existing sheets start with guides hidden.

In the graphic title block inspector, choose **Layout & ink** to configure 1–24 columns and rows and include or omit centerlines. Apply a sheet copy or save the definition in the title block library for reuse. The grid fits inside the usable drawing area, leaving the title strip and the placement margins clear.

Set the header offset in paper millimeters to add short horizontal guides below the top of each row. Leave it blank to hide them. The offset must fit inside a row.

Drag a detail or schedule onto the paper, or move a placed view or drawing item. Near a visible guide, the closest edge or center snaps independently in each direction. Hold Alt to bypass snapping. Use a viewport edge grip to span more than one column. Hiding guides leaves existing positions unchanged. Review markups have their own controls. Guides overlay the live sheet and never enter print or PDF output.

Try **G-075** in Showcase. Run `npm run example -- sheet-guides` for a two-column note. Pass `alignmentGuides: { columns: 4, rows: 3, centerlines: true, headerOffsetMm: 12 }` to `documents.titleBlockDefinition`. Use `showAlignmentGuides` on `documents.sheet` or `documents.setSheet`. Read the visible boundaries, centers and header positions in paper millimeters with `documents.alignmentGuides(ctx, sheet)`. It returns `null` for hidden guides.

## Example on G-075

The visibility setting is next to the title block controls.

![Show Alignment Guides selected on a sheet](guide/images/sheet-guides-light.png)

Long dashes show the edges of the four columns. Short dashes mark their centers.

![Four columns and two rows overlaid on G-075](guide/images/sheet-guides-dark.png)
