// SPDX-License-Identifier: Apache-2.0
import { elementValues, type Command, type ModelState } from "@permitzip/bim-kernel";

export const PIPE_ISO_VIEW = "view-p108-dcw-service-iso";
export const PIPE_ISO_SHEET = "sheet-p108";

/** The domestic cold-water service: the street main under the slab, the meter and the riser up to the backflow preventer. */
export function pipeIsoElements(model: ModelState): string[] {
  return elementValues(model.elements)
    .filter((e) => e.kind === "run_segment" && (e.id.startsWith("dcw-street-") || e.id.startsWith("dcw-svc-")))
    .map((e) => e.id)
    .sort();
}

/**
 * P-108: a coordination iso of a few pipes in the context of the building
 * (#1279). The saved 3D view is fitted to the cold-water service pipes, so its
 * crop box grows out to the levels and grid lines around them and the camera
 * looks at that box from the south-east. Printed, it clips to the box: the
 * wet-wall walls and the meter stay, the rest of the floor plate does not.
 * Opened with a linked architectural IFC (the `showcase-ifc` MCP server), the
 * linked walls inside the box draw as halftone context.
 */
export function showcasePipeIsoSheet(model: ModelState): readonly Command[] {
  const pipes = pipeIsoElements(model);
  if (pipes.length === 0) return [];
  return [
    { type: "create_3d_view", viewId: PIPE_ISO_VIEW, name: "DCW Service — Coordination Iso", fit: { elementIds: pipes }, lookFrom: "south_east", projection: "orthographic", showCropBox: false,
      references: { "showcase-architecture": { visible: true, halftone: true, categories: { IFCCOVERING: { visible: true } } } } },
    { type: "set_view_properties", viewId: PIPE_ISO_VIEW, props: { discipline: "plumbing", detailLevel: "fine" } },
    { type: "create_sheet", sheetId: PIPE_ISO_SHEET, number: "P-108", name: "DOMESTIC WATER SERVICE COORDINATION ISO", discipline: "plumbing", group: "Plumbing", sortOrder: 608 },
    { type: "place_viewport", viewportId: "vp-p108-dcw-service-iso", sheetId: PIPE_ISO_SHEET, viewId: PIPE_ISO_VIEW, center: { x: 420, y: 340 }, scale: 20 },
    {
      type: "create_text_note",
      itemId: "note-p108-dcw-service-iso",
      ownerId: PIPE_ISO_SHEET,
      at: { x: 45, y: 55 },
      width: 520,
      paragraphs: [
        { runs: [{ text: "SHOWCASE: A PIPE ISO IN THE CONTEXT OF THE BUILDING", bold: true }] },
        { runs: [{ text: "This 3D view is fitted to the domestic cold-water service: the street main under the slab, the meter and the riser to the backflow preventer. Its crop box grows out to the levels and grid lines around those pipes, and the camera looks at the box from the south-east. The print clips to the box, so the rest of the floor plate stays out." }] },
        { runs: [{ text: "Script: documents.view3d(ctx, { fitElements: pipeIds, lookFrom: \"south_east\" }), then documents.renderView(ctx, view). Linked architectural models draw inside the box as halftone context (pass linkedModels: false to leave them out). The Studio link explicitly includes the overhead ceiling in this print. Linked outlines are approximate. See the pipe-iso-in-context example." }] },
      ],
    },
  ];
}
