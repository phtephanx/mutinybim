// SPDX-License-Identifier: Apache-2.0
import {
  canonicalJson,
  captureDetailAssembly,
  detailAssemblyCommands,
  detailDrawingDigest,
  sha256HexOf,
  type Command,
  type DetailAssemblyDef,
  type ModelState,
} from "@permitzip/bim-kernel";

/**
 * S-526: a typical detail drawn once, saved as a reusable drawing and placed
 * again.
 *
 * The left detail is drawn with plain drafting items: a footing, a pier, a
 * hatched slab, a dimension and a note with two leaders. The right detail is that same
 * drawing read back by `captureDetailAssembly` (what "Save as reusable
 * detail" in the Views panel and `documents.captureDetailAssembly` do) and
 * expanded again with `detailAssemblyCommands`, the way placing it from the
 * Content Library does. The two draw the same content; the copy is a new,
 * independent set of items.
 *
 * Synthetic, not for construction.
 */

export const TYPICAL_DETAIL_SHEET = "sheet-s526";
export const TYPICAL_DETAIL_SOURCE_VIEW = "view-s526-source";
export const TYPICAL_DETAIL_REUSED_VIEW = "view-s526-reused";
export const TYPICAL_DETAIL_ID = "project:detail_assembly:typical-pad-footing";

/** The footing drawn with plain drafting items, in a detail view at 1:20. */
export function showcaseTypicalDetailSource(): readonly Command[] {
  const item = (id: string, shape: "polyline" | "rect" | "region", points: { x: number; y: number }[], extra: Record<string, unknown> = {}): Command =>
    ({ type: "add_drawing_item", itemId: `s526-src-${id}`, ownerId: TYPICAL_DETAIL_SOURCE_VIEW, shape, points, ...extra }) as Command;
  return [
    { type: "create_view", viewId: TYPICAL_DETAIL_SOURCE_VIEW, name: "Typical pad footing", viewType: "detail", props: { scale: 20, discipline: "structure" } },
    item("slab", "region", [{ x: 0, y: 900 }, { x: 2400, y: 900 }, { x: 2400, y: 1050 }, { x: 0, y: 1050 }], { fill: { pattern: "concrete", spacingMm: 3 }, lineStyle: { weight: "wide" } }),
    item("footing", "rect", [{ x: 700, y: 0 }, { x: 1700, y: 400 }], { lineStyle: { weight: "wide" } }),
    item("pier", "rect", [{ x: 1000, y: 400 }, { x: 1400, y: 900 }], { lineStyle: { weight: "medium" } }),
    item("bars", "polyline", [{ x: 760, y: 80 }, { x: 1640, y: 80 }], { lineStyle: { weight: "thin", pattern: "dashed" } }),
    { type: "add_drawing_item", itemId: "s526-src-dim", ownerId: TYPICAL_DETAIL_SOURCE_VIEW, shape: "dimension", points: [{ x: 700, y: 0 }, { x: 1700, y: 0 }], dim: { kind: "linear", direction: "horizontal", offsetMm: 9 } } as Command,
    {
      type: "create_text_note",
      itemId: "s526-src-note",
      ownerId: TYPICAL_DETAIL_SOURCE_VIEW,
      at: { x: 1900, y: 650 },
      width: 65, // Note boxes use paper millimetres at every view scale.
      textSize: 3,
      paragraphs: [{ runs: [{ text: "#5 BARS EACH WAY, BOTTOM" }] }],
      leaders: [{ to: { x: 1640, y: 80 }, arrow: "dot" }, { to: { x: 1700, y: 300 }, arrow: "dot" }],
    } as Command,
  ];
}

/** The saved drawing: the source detail read back as a reusable definition. */
export function showcaseTypicalDetailDefinition(model: ModelState): DetailAssemblyDef {
  const captured = captureDetailAssembly(model, TYPICAL_DETAIL_SOURCE_VIEW, {
    id: TYPICAL_DETAIL_ID,
    name: "Typical pad footing",
    discipline: "structure",
    category: "Footings",
    description: "Pad footing and pier with bottom bars each way.",
  });
  if (!captured.ok) throw new Error(`Showcase S-526: ${captured.message}`);
  return captured.definition;
}

/** The reused copy, the notes and sheet S-526. Run after `showcaseTypicalDetailSource`. */
export function showcaseTypicalDetailSheet(model: ModelState): readonly Command[] {
  const definition = showcaseTypicalDetailDefinition(model);
  return [
    { type: "create_view", viewId: TYPICAL_DETAIL_REUSED_VIEW, name: "Pad footing at grid B (from the saved detail)", viewType: "detail", props: { scale: 20, discipline: "structure" } },
    ...detailAssemblyCommands(definition, { ownerId: TYPICAL_DETAIL_REUSED_VIEW, idPrefix: "s526-reuse", origin: { x: 0, y: 0 }, detailGroup: TYPICAL_DETAIL_ID }),
    // Where the copy came from, so the Views panel offers "Library revision…" on it. The Showcase holds no
    // firm library, so this reads as revision 1 of a project detail; saving the detail to a library and
    // placing it from the Content Library records the same thing with the library's own hash.
    {
      type: "set_view_properties",
      viewId: TYPICAL_DETAIL_REUSED_VIEW,
      props: {
        detailSource: {
          itemId: TYPICAL_DETAIL_ID,
          scope: "project:showcase",
          scopeName: "This project",
          revision: 1,
          contentHash: `sha256:${sha256HexOf(canonicalJson(definition))}`,
          placedDigest: detailDrawingDigest(definition),
        },
      },
    },
    { type: "set_view_crop", viewId: TYPICAL_DETAIL_SOURCE_VIEW, crop: { min: { x: -300, y: -300 }, max: { x: 3300, y: 1500 } } },
    { type: "set_view_crop", viewId: TYPICAL_DETAIL_REUSED_VIEW, crop: { min: { x: -300, y: -300 }, max: { x: 3300, y: 1500 } } },
    { type: "create_sheet", sheetId: TYPICAL_DETAIL_SHEET, number: "S-526", name: "TYPICAL DETAIL SAVED AND REUSED", discipline: "structure", group: "Structural", sortOrder: 370 },
    { type: "place_viewport", viewportId: "vp-s526-source", sheetId: TYPICAL_DETAIL_SHEET, viewId: TYPICAL_DETAIL_SOURCE_VIEW, center: { x: 200, y: 280 } },
    { type: "place_viewport", viewportId: "vp-s526-reused", sheetId: TYPICAL_DETAIL_SHEET, viewId: TYPICAL_DETAIL_REUSED_VIEW, center: { x: 520, y: 280 } },
    {
      type: "create_text_note",
      itemId: "note-s526-basis",
      ownerId: TYPICAL_DETAIL_SHEET,
      at: { x: 80, y: 120 },
      width: 560,
      textSize: 3,
      paragraphs: [
        { runs: [{ text: "SAVING A DETAIL FOR REUSE", bold: true }] },
        { runs: [{ text: "1. THE LEFT DETAIL IS DRAWN WITH PLAIN DRAFTING ITEMS. IN THE VIEWS PANEL, CHOOSE SAVE AS REUSABLE DETAIL, OR CALL DOCUMENTS.CAPTUREDETAILASSEMBLY IN A SCRIPT." }] },
        { runs: [{ text: "2. THE RIGHT DETAIL IS THE SAVED DRAWING PLACED AGAIN: THE SAME LINES, HATCH, NOTE AND LEADERS, AS NEW ITEMS THAT DO NOT FOLLOW THE ORIGINAL." }] },
        { runs: [{ text: "3. SAVED TO A FIRM LIBRARY, THE DRAWING IS FOUND IN THE CONTENT LIBRARY OF EVERY PROJECT. SAVED TO THE PROJECT, ONLY IN THIS ONE." }] },
        { runs: [{ text: "4. THE COPY REMEMBERS WHICH LIBRARY ITEM AND REVISION IT CAME FROM. RIGHT-CLICK IT IN THE VIEWS PANEL AND CHOOSE LIBRARY REVISION TO SEE WHETHER IT WAS CHANGED HERE AND WHETHER A NEWER REVISION EXISTS. A NEWER REVISION IS ONLY OFFERED, NEVER APPLIED." }] },
        { runs: [{ text: "5. SYNTHETIC DEMONSTRATION DETAIL, NOT FOR CONSTRUCTION." }] },
      ],
    } as Command,
  ];
}
