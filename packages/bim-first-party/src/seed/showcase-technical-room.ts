// SPDX-License-Identifier: Apache-2.0
import type { Command, TechnicalRoomFitSpec } from "@permitzip/bim-kernel";

const pt = (x: number, y: number) => ({ x, y });
export const SHOWCASE_TECHNICAL_ROOM_FIT: TechnicalRoomFitSpec = {
  equipmentId: "rtu-1",
  drawingBasisIds: ["view-mech-roof"],
  inletIds: ["return"],
  clearanceIds: ["service", "headroom"],
  variants: [
    { name: "Wider installation region", regionId: "region-fit-a" },
    { name: "Reduced installation region", regionId: "region-fit-b" },
  ],
};

export function showcaseTechnicalRoomPlate(): readonly Command[] {
  const sheetId = "sheet-q211-fit";
  return [
    {
      type: "create_zone",
      zoneId: "region-fit-a",
      name: "TF-A Wide RTU service region",
      purpose: "firm:fit_review_region",
      outline: { levelId: "L2", outline: [pt(11900, 2300), pt(17200, 2300), pt(17200, 7200), pt(11900, 7200)] },
    },
    {
      type: "create_zone",
      zoneId: "region-fit-b",
      name: "TF-B Tight RTU service region",
      purpose: "firm:fit_review_region",
      outline: { levelId: "L2", outline: [pt(11900, 2300), pt(15500, 2300), pt(15500, 7200), pt(11900, 7200)] },
    },
    {
      type: "create_sheet",
      sheetId,
      number: "Q-211",
      name: "TECHNICAL ROOM PLAN FIT",
      discipline: "general",
      group: "Coordination",
      sortOrder: 811,
      titleBlock: "ansi_b_mutinybim",
    },
    // Option A viewport: TF-A Wide region (5.3 m x 4.9 m) — encloses RTU-1 + native service clearance
    {
      type: "create_view",
      viewId: "view-q211-fit",
      name: "Option A: TF-A Wide",
      viewType: "floor_plan",
      crop: { min: { x: 11750, y: 1950 }, max: { x: 17550, y: 7450 } },
      props: { level: "Level 2", scale: 68, discipline: "mechanical" },
    },
    {
      type: "add_drawing_item",
      itemId: "q211-region-a-box",
      ownerId: "view-q211-fit",
      shape: "rect",
      points: [pt(11900, 2300), pt(17200, 7200)],
      lineStyle: { pattern: "dashed", weight: "medium" },
    },
    {
      type: "add_drawing_item",
      itemId: "q211-region-a-lbl",
      ownerId: "view-q211-fit",
      shape: "text",
      points: [pt(12080, 6920)],
      text: "TF-A WIDE REGION (5.3m x 4.9m) — CLEAR",
      textSize: 2.8,
    },
    // Option B viewport: TF-B Tight region (3.6 m x 4.9 m) — clips RTU-1 east service clearance
    {
      type: "create_view",
      viewId: "view-q211-fit-b",
      name: "Option B: TF-B Tight",
      viewType: "floor_plan",
      crop: { min: { x: 11750, y: 1950 }, max: { x: 17550, y: 7450 } },
      props: { level: "Level 2", scale: 68, discipline: "mechanical" },
    },
    {
      type: "add_drawing_item",
      itemId: "q211-region-b-box",
      ownerId: "view-q211-fit-b",
      shape: "rect",
      points: [pt(11900, 2300), pt(15500, 7200)],
      lineStyle: { pattern: "dashed", weight: "medium" },
    },
    {
      type: "add_drawing_item",
      itemId: "q211-region-b-conflict",
      ownerId: "view-q211-fit-b",
      shape: "cloud",
      points: [pt(15250, 3550), pt(16550, 5600)],
    },
    {
      type: "add_drawing_item",
      itemId: "q211-region-b-lbl",
      ownerId: "view-q211-fit-b",
      shape: "text",
      points: [pt(12080, 6920)],
      text: "TF-B TIGHT REGION (3.6m) — SVC CLR CLIPPED",
      textSize: 2.8,
    },
    {
      type: "place_viewport",
      viewportId: "vp-q211-fit",
      sheetId,
      viewId: "view-q211-fit",
      center: { x: 100, y: 118 },
    },
    {
      type: "place_viewport",
      viewportId: "vp-q211-fit-b",
      sheetId,
      viewId: "view-q211-fit-b",
      center: { x: 256, y: 118 },
    },
    // Top basis banner + rule
    {
      type: "create_text_note",
      itemId: "note-q211-fit",
      ownerId: sheetId,
      at: { x: 20, y: 15 },
      width: 316,
      textSize: 3.5,
      paragraphs: [
        { runs: [{ text: "TWO PLAN REGIONS  ·  OPTION A vs OPTION B ON ONE FIXED EQUIPMENT BASIS (RTU-1, LEVEL 2)", bold: true }] },
        { runs: [{ text: "TF-A wide (5.3m × 4.9m) and TF-B tight (3.6m × 4.9m) are non-occupancy plan review regions using the same RTU-1, orientation, return inlet and source roof plan." }] },
      ],
    },
    {
      type: "add_drawing_item",
      itemId: "q211-top-rule",
      ownerId: sheetId,
      shape: "line",
      points: [pt(20, 38), pt(336, 38)],
    },
    // Bottom structured comparison table frame + header + body
    {
      type: "add_drawing_item",
      itemId: "q211-table-frame",
      ownerId: sheetId,
      shape: "rect",
      points: [pt(20, 196), pt(336, 258)],
    },
    {
      type: "add_drawing_item",
      itemId: "q211-table-hdr-rule",
      ownerId: sheetId,
      shape: "line",
      points: [pt(20, 208), pt(336, 208)],
    },
    {
      type: "create_text_note",
      itemId: "note-q211-compare-hdr",
      ownerId: sheetId,
      at: { x: 25, y: 199 },
      width: 306,
      textSize: 3.3,
      paragraphs: [
        { runs: [{ text: "FIT COMPARISON SUMMARY  (PLAN EVIDENCE ONLY — DOES NOT APPROVE INSTALLATION OR CODE COMPLIANCE)", bold: true }] },
      ],
    },
    {
      type: "create_text_note",
      itemId: "note-q211-compare",
      ownerId: sheetId,
      at: { x: 25, y: 212 },
      width: 306,
      textSize: 3.3,
      paragraphs: [
        { runs: [{ text: "• OPTION A — TF-A WIDE (5.3m × 4.9m):  ", bold: true }, { text: "RTU-1 footprint INSIDE  ·  Native service clearance (SVC CLR) INSIDE  ·  Headroom: UNMEASURABLE (missing section/elevation evidence)." }] },
        { runs: [{ text: "• OPTION B — TF-B TIGHT (3.6m × 4.9m):  ", bold: true }, { text: "RTU-1 footprint INSIDE  ·  Service clearance EXCEEDS east boundary at x = 15.5m (see revision cloud)  ·  Headroom: UNMEASURABLE." }] },
        { runs: [{ text: "• Run the technical-room-fit script to inspect exact measured clearance margins and region checks." }] },
      ],
    },
  ];
}
