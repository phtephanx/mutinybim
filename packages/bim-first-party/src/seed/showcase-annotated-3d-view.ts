// SPDX-License-Identifier: Apache-2.0
import { bodyEdgeDimension, elementBodyBox, planAutoTags, pointInView3d, type Command, type ModelState } from "@permitzip/bim-kernel";

export const ANNOTATED_3D_VIEW = "view-m219-rtu-1-iso";
export const ANNOTATED_3D_SHEET = "sheet-m219";
export const ANNOTATED_3D_VIEWPORT = "vp-m219-rtu-1-iso";
/** What the isometric is of: the rooftop unit on the east roof and its disconnect on the parapet. */
export const ANNOTATED_3D_PARTS = { unit: "rtu-1", disconnect: "disc-rtu-1" } as const;
export const ANNOTATED_3D_ITEMS = {
  length: "dim-m219-unit-length",
  height: "dim-m219-unit-height",
  note: "note-m219-service-clearance",
  tagPrefix: "tag-m219",
} as const;
/** The scale the view is annotated and placed at: 1/2" = 1'-0". */
export const ANNOTATED_3D_SCALE = 24;

const FT = 304.8;

/**
 * M-219's saved 3D view: RTU-1 on the east roof from the south-west, in
 * parallel projection, cropped to the unit and its disconnect, then locked.
 * The lock freezes its camera, projection and crop box, which is what lets
 * it take the notes, tags and dimensions `showcaseAnnotated3dViewSheet` adds.
 */
export function showcaseAnnotated3dView(model: ModelState): readonly Command[] {
  const boxes = Object.values(ANNOTATED_3D_PARTS).flatMap((id) => elementBodyBox(model, id) ?? []);
  if (boxes.length < 2) return [];
  const corners = boxes.flatMap((b) =>
    [0, 1].flatMap((x) => [0, 1].flatMap((y) => [0, 1].map((z) => ({ x: b.origin.x + b.ax.x * x + b.ay.x * y, y: b.origin.y + b.ax.y * x + b.ay.y * y, z: b.origin.z + b.az.z * z })))),
  );
  const lo = (k: "x" | "y" | "z") => Math.min(...corners.map((c) => c[k]));
  const hi = (k: "x" | "y" | "z") => Math.max(...corners.map((c) => c[k]));
  // The two bodies, 3 ft of roof around them, from 1 ft under the unit to 1 ft over it.
  const cropBox = {
    center: { x: Math.round((lo("x") + hi("x")) / 2), y: Math.round((lo("y") + hi("y")) / 2), z: Math.round((lo("z") + hi("z")) / 2) },
    halfSize: { x: Math.round((hi("x") - lo("x")) / 2 + 3 * FT), y: Math.round((hi("y") - lo("y")) / 2 + 3 * FT), z: Math.round((hi("z") - lo("z")) / 2 + FT) },
    rotationDeg: 0,
  };
  return [
    { type: "create_3d_view", viewId: ANNOTATED_3D_VIEW, name: "RTU-1 on the East Roof — Isometric", cropBox, lookFrom: "south_west", projection: "orthographic", showCropBox: false },
    { type: "set_view_properties", viewId: ANNOTATED_3D_VIEW, props: { discipline: "mechanical", detailLevel: "fine", scale: ANNOTATED_3D_SCALE } },
    { type: "set_view_properties", viewId: ANNOTATED_3D_VIEW, props: { locked: true } },
  ];
}

/**
 * M-219: annotation on a saved 3D view. The view owns two dimensions (the
 * unit's true length and height, read from the model, not from the shortened
 * picture), a note whose leader follows the disconnect, and a tag on each
 * part. They print with the view wherever it is placed. Run after
 * `showcaseAnnotated3dView`.
 */
export function showcaseAnnotated3dViewSheet(model: ModelState): readonly Command[] {
  const view = model.elements[ANNOTATED_3D_VIEW];
  if (view?.kind !== "view" || !view.props?.locked) return [];
  const { unit, disconnect } = ANNOTATED_3D_PARTS;
  const length = bodyEdgeDimension(model, view, unit, "length", 14);
  const height = bodyEdgeDimension(model, view, unit, "height", 10);
  const box = elementBodyBox(model, disconnect);
  const face = box ? pointInView3d(view, { x: box.origin.x + box.ax.x / 2 + box.ay.x / 2, y: box.origin.y + box.ax.y / 2 + box.ay.y / 2, z: box.origin.z + box.az.z / 2 }) : null;
  if (!length || !height || !face) return [];
  const dims: Command[] = [
    { type: "add_drawing_item", itemId: ANNOTATED_3D_ITEMS.length, ownerId: ANNOTATED_3D_VIEW, shape: "dimension", points: length.points, dim: { kind: "aligned", offsetMm: length.offsetMm, anchors3d: length.anchors3d } },
    { type: "add_drawing_item", itemId: ANNOTATED_3D_ITEMS.height, ownerId: ANNOTATED_3D_VIEW, shape: "dimension", points: height.points, dim: { kind: "aligned", offsetMm: height.offsetMm, anchors3d: height.anchors3d } },
  ];
  // The note's text sits a paper distance up and right of the disconnect; its arrow is tied to the disconnect itself.
  const note: Command = {
    type: "create_text_note",
    itemId: ANNOTATED_3D_ITEMS.note,
    ownerId: ANNOTATED_3D_VIEW,
    at: { x: Math.round(face.x + 14 * ANNOTATED_3D_SCALE), y: Math.round(face.y + 30 * ANNOTATED_3D_SCALE) },
    width: 46,
    paragraphs: [{ runs: [{ text: "DISCONNECT WITHIN SIGHT OF UNIT. KEEP WORKING SPACE CLEAR." }] }],
    leaders: [{ to: { x: Math.round(face.x), y: Math.round(face.y) }, anchor: { elementId: disconnect, point: { x: 0.5, y: 0.5, z: 0.5 } } }],
  };
  return [...dims, note];
}

/** M-219's tags, sheet and explanation. Run after `showcaseAnnotated3dViewSheet`, so each tag lands clear of the dimensions and the note. */
export function showcaseAnnotated3dViewTags(model: ModelState): readonly Command[] {
  const view = model.elements[ANNOTATED_3D_VIEW];
  if (view?.kind !== "view" || !view.props?.locked) return [];
  const plan = planAutoTags(model, ANNOTATED_3D_VIEW, { categories: ["equipment"], idPrefix: ANNOTATED_3D_ITEMS.tagPrefix, onlyElementIds: new Set(Object.values(ANNOTATED_3D_PARTS)), leader: "always" });
  return [
    ...plan.items.map((it): Command => ({ type: "add_drawing_item", itemId: it.itemId, ownerId: ANNOTATED_3D_VIEW, shape: "tag", points: [it.at], tag: it.tag })),
    { type: "create_sheet", sheetId: ANNOTATED_3D_SHEET, number: "M-219", name: "ANNOTATED 3D VIEW: ROOFTOP UNIT", discipline: "mechanical", group: "Mechanical", sortOrder: 421 },
    { type: "place_viewport", viewportId: ANNOTATED_3D_VIEWPORT, sheetId: ANNOTATED_3D_SHEET, viewId: ANNOTATED_3D_VIEW, center: { x: 500, y: 340 }, scale: ANNOTATED_3D_SCALE },
    {
      type: "create_text_note",
      itemId: "note-m219-annotated-3d-view",
      ownerId: ANNOTATED_3D_SHEET,
      at: { x: 45, y: 55 },
      width: 250,
      paragraphs: [
        { runs: [{ text: "SHOWCASE: NOTES, TAGS AND DIMENSIONS ON A 3D VIEW", bold: true }] },
        { runs: [{ text: "This saved 3D view is locked: its camera, projection and crop box are frozen (its scale is not). A locked 3D view takes notes, tags and dimensions of its own, so they no longer have to be drawn on the sheet over it. They belong to the view and print with it wherever it is placed, at any scale, clipped to its frame." }] },
        { runs: [{ text: "READ IT ON THE SHEET", bold: true }] },
        { runs: [{ text: "1. The two dimensions read RTU-1's true length and height from the model. The picture shortens both; the text does not. A dimension is refused on a perspective view and along a direction the view looks straight down." }] },
        { runs: [{ text: "2. Each tag and the note's arrow are tied to a part, not to the paper. Move the part and they follow; hide it in the view and they leave the print; delete it and the check \"annotation-lost-anchor\" names what was left behind." }] },
        { runs: [{ text: "3. To turn the camera, unlock the view first. Arrows, tags and dimensions then follow the new picture; text placed in the picture stays where it was put." }] },
        { runs: [{ text: "Script: documents.setView(ctx, view, { locked: true }), then drafting.note, documents.tag or documents.autoTag, and documents.dimension(ctx, { view, along: { element, edge: \"length\" } }) with the view's id. See the annotated-3d-detail example." }] },
      ],
    },
  ];
}
