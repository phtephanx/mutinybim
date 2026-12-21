// SPDX-License-Identifier: Apache-2.0
/**
 * Lay out a sheet, then change it the way a reviewer asks: move a viewport, edit a table's rows, add a note.
 *
 * The sheet frame: every position on a sheet is paper millimetres from the sheet's TOP-LEFT corner, x to
 * the right and y DOWN. `documents.place` and `documents.moveViewport` take a viewport's centre; a note's
 * `at` is its top-left corner. On a 36x24 (ARCH D, 914.4 x 609.6 mm) sheet, y = 150 is near the top.
 *
 * The sheet uses a custom title block strip along its bottom edge, and `documents.inspectSheet` reports
 * that title block (its name, `titleBlockSource: "library"`, its paper), not the built-in one every sheet
 * still stores beside it. Name limits: a view or table name takes up to 120 characters, a sheet name up to
 * 200, a sheet number up to 40; a static table column is 8 to 200 mm wide.
 */
import { building, defineScript, documents, drafting, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { levels: true },
  parameters: {},
  run(ctx) {
    ctx.label("Lay out a sheet, move its plan, edit its table and note the frame");
    ctx.note({ publicNote: "One sheet with a custom title block strip: a key plan moved after placing, a design criteria table with edited rows, and a note on the sheet frame." });

    const strip = documents.titleBlockDefinition({
      orientation: "bottom",
      stripHeight: units.mm(55),
      slots: [{ kind: "graphic", texts: [{ field: "sheet_number", x: 10, y: 34, capMm: 10 }] }],
    });
    const sheet = documents.sheet(ctx, { number: "G-062", name: "SHEET SCRIPTING - LAYOUT EDITS", discipline: "general", titleBlockRow: strip });

    const level = building.level(ctx, { name: "Level 1", elevation: units.ft(0) });
    const plan = documents.planView(ctx, {
      level,
      name: "Level 1 - Key Plan (Sheet Edits)",
      scale: 96,
      crop: { from: { x: units.ft(0), y: units.ft(0) }, to: { x: units.ft(60), y: units.ft(30) } },
      // A key plan: walls and openings, no labels or MEP.
      hide: ["tags", "dimensions", "opening_tags", "run_labels", "part_marks", "space_labels", "explicit_tags", "grids", "rooms",
        "duct", "duct_fitting", "pipe", "air_terminal", "equipment", "insulation", "electrical_devices", "lighting_fixtures", "electrical_equipment"],
    });
    // The plan's centre, 250 mm from the left and 200 mm down from the top.
    const vp = documents.place(ctx, sheet, plan, { x: units.mm(250), y: units.mm(200) }, 96);
    // The reviewer wants it lower and to the right: a positive y moves it DOWN the sheet.
    const moved = documents.moveViewport(ctx, vp, { by: { x: units.mm(40), y: units.mm(60) } });

    const table = documents.staticTable(ctx, {
      name: "DESIGN CRITERIA (SHEET EDITS)",
      columns: [
        { key: "item", label: "PARAMETER", widthMm: 50 },
        { key: "value", label: "BASIS", widthMm: 70 },
      ],
      rows: [
        { item: "Climate Zone", value: "4A" },
        { item: "Energy Code", value: "IECC 2018" },
        { item: "Draft row", value: "remove" },
      ],
    });
    documents.place(ctx, sheet, table, { x: units.mm(640), y: units.mm(130) });
    // Change the rows in place: by a cell match, by index, and add one after the first row.
    const rows = documents.editStaticTable(ctx, table, {
      update: [{ row: { item: "Energy Code" }, values: { value: "IECC 2021" } }],
      remove: [2],
      add: [{ item: "Occupancy", value: "B (business)" }],
      at: 1,
    });

    // A sheet note: `view` is the sheet, `at` its top-left corner.
    drafting.note(ctx, {
      view: sheet,
      at: { x: units.mm(560), y: units.mm(260) },
      width: units.mm(160),
      text: "SHEET FRAME: PAPER MM FROM THE TOP-LEFT CORNER, X RIGHT, Y DOWN.\nVIEWPORT POINTS ARE CENTRES; NOTE POINTS ARE TOP-LEFT CORNERS.",
    });

    const info = documents.inspectSheet(ctx, sheet);
    ctx.report(`${info.number}: ${info.titleBlock} (${info.titleBlockSource}), viewport centre ${moved.x}, ${moved.y} mm, ${rows.rows} table rows`, {
      sheet: { number: info.number, titleBlock: info.titleBlock, titleBlockSource: info.titleBlockSource, paperMm: info.paperMm, viewports: info.viewportCount },
      viewportCentreMm: moved,
      table: rows,
    });
  },
});
