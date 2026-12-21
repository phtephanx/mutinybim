// SPDX-License-Identifier: Apache-2.0
import type { Command } from "@permitzip/bim-kernel";

/**
 * S-508 (#1513): what a post stands on. A 12 ft square timber frame: a post on
 * a footing at each corner, a beam along each side with its top at Level 2,
 * and five posts on Level 2. TP-5 to TP-8 stand over the corner posts. TP-9
 * stands in the middle of beam TB-1.
 *
 * Nothing is reported for the first eight posts. For TP-9,
 * `struct.column_on_beam` warns and names TB-1: the gravity load path doesn't
 * carry TP-9's load into the beam yet. Move or delete TB-1 and that warning
 * gives way to `struct.footing_unsupported`'s error for a post with nothing
 * below it.
 *
 * The posts are 8 x 8 (7 1/2 in. square), so each beam bears 3 3/4 in. and
 * `struct.bearing_length` has nothing to report here. That rule is for precast
 * concrete: it doesn't check a timber seat.
 *
 * Synthetic, in its own group, shown only on S-508.
 */

const FT = 304.8;
const IN = 25.4;
const X0 = 540_000;
const Y0 = 400_000;
const BAY_FT = 12;
const POST_IN = 7.5;
const BEAM_DEPTH_IN = 11.25;
const at = (x: number, y: number) => ({ x: Math.round(X0 + x * FT), y: Math.round(Y0 + y * FT) });

/** The frame's member ids (the load-path test counts the campus without them). */
export const POST_ON_BEAM_IDS = {
  footings: ["s508-ftg-1", "s508-ftg-2", "s508-ftg-3", "s508-ftg-4"],
  groundPosts: ["s508-post-1", "s508-post-2", "s508-post-3", "s508-post-4"],
  beams: ["s508-beam-1", "s508-beam-2", "s508-beam-3", "s508-beam-4"],
  upperPosts: ["s508-post-5", "s508-post-6", "s508-post-7", "s508-post-8", "s508-post-9"],
} as const;
/** Left out of S-101's footing schedule: it lists the campus's footings. */
export const POST_ON_BEAM_FOOTING_MARKS = ["TF-1", "TF-2", "TF-3", "TF-4"] as const;
export const POST_ON_BEAM_SHEET = "sheet-s508-post-on-beam";
export const POST_ON_BEAM_PLAN_VIEW = "view-s508-plan";
export const POST_ON_BEAM_SECTION_VIEW = "view-s508-section";
export const POST_ON_BEAM_GROUP = "group-s508-post-on-beam";

export function showcasePostOnBeam(): readonly Command[] {
  const ids = POST_ON_BEAM_IDS;
  const show = { [POST_ON_BEAM_GROUP]: "show" as const };
  const corners: readonly (readonly [number, number])[] = [[0, 0], [BAY_FT, 0], [BAY_FT, BAY_FT], [0, BAY_FT]];
  const square = { widthMm: POST_IN * IN, depthMm: POST_IN * IN };
  const tag = (view: string, elementId: string, x: number, y: number): Command => ({
    type: "add_drawing_item", itemId: `tag-${view}-${elementId}`, ownerId: view, shape: "tag", points: [{ x: Math.round(x), y: Math.round(y) }], tag: { elementId, template: "mark", leader: false, mask: true },
  });
  const planTag = (elementId: string, x: number, y: number) => { const p = at(x, y); return tag(POST_ON_BEAM_PLAN_VIEW, elementId, p.x, p.y); };
  // Section coordinates: feet from TP-1 along TB-1, and feet above Level 1.
  const cutTag = (elementId: string, x: number, z: number) => tag(POST_ON_BEAM_SECTION_VIEW, elementId, (x + 3) * FT, z * FT);
  const upper = [...corners, [BAY_FT / 2, 0] as const];
  return [
    { type: "create_group", groupId: POST_ON_BEAM_GROUP, name: "S-508 Posts on Beams", description: "A timber frame with one post standing on a beam, shown only on S-508.", defaultVisibility: "hide" },
    ...corners.flatMap(([x, y], i): Command[] => {
      const [x2, y2] = corners[(i + 1) % corners.length]!;
      return [
        {
          type: "create_element", elementId: ids.footings[i]!, levelId: "L1", kind: "component", category: "footing", classId: "struct.footing_pad",
          placement: { kind: "point", position: at(x, y) }, baseOffsetMm: 0, size: { widthMm: Math.round(2 * FT), depthMm: Math.round(2 * FT) }, values: { mark: POST_ON_BEAM_FOOTING_MARKS[i]! },
        },
        {
          type: "create_element", elementId: ids.groundPosts[i]!, levelId: "L1", kind: "column", material: "timber",
          placement: { kind: "point", position: at(x, y) }, size: square, topLevelId: "L2", topOffsetMm: -BEAM_DEPTH_IN * IN, values: { mark: `TP-${i + 1}` },
        },
        {
          type: "create_element", elementId: ids.beams[i]!, levelId: "L2", kind: "beam", label: `TB-${i + 1}`,
          placement: { kind: "line", start: at(x, y), end: at(x2, y2) }, size: { widthMm: POST_IN * IN, depthMm: BEAM_DEPTH_IN * IN }, values: { mark: `TB-${i + 1}` },
        },
      ];
    }),
    ...upper.map(([x, y], i): Command => ({
      type: "create_element", elementId: ids.upperPosts[i]!, levelId: "L2", kind: "column", material: "timber",
      placement: { kind: "point", position: at(x, y) }, size: { ...square, heightMm: Math.round(8 * FT) }, values: { mark: `TP-${i + 5}` },
    })),
    { type: "assign_elements_to_group", groupId: POST_ON_BEAM_GROUP, ids: [...ids.footings, ...ids.groundPosts, ...ids.beams, ...ids.upperPosts] },
    {
      type: "create_view", viewId: POST_ON_BEAM_PLAN_VIEW, name: "Posts On Beams Plan", viewType: "floor_plan",
      crop: { min: at(-3, -3), max: at(BAY_FT + 3, BAY_FT + 3) },
      props: { level: "Level 2", scale: 24, discipline: "structure", groupDisplay: show },
    },
    {
      type: "create_view", viewId: POST_ON_BEAM_SECTION_VIEW, name: "Section Along TB-1 Under TP-9", viewType: "section",
      crop: { min: { x: 0, y: -3 * FT }, max: { x: (BAY_FT + 11) * FT, y: 22 * FT } },
      props: {
        scale: 48, discipline: "structure", groupDisplay: show,
        section: { start: at(-3, 0), end: at(BAY_FT + 8, 0), depthMm: Math.round(2 * FT), direction: 1, referencingViewId: POST_ON_BEAM_PLAN_VIEW, showInDisciplines: ["structure"] },
      },
    },
    planTag(ids.upperPosts[0], 1.1, 0.9), planTag(ids.upperPosts[1], BAY_FT - 1.1, 0.9), planTag(ids.upperPosts[2], BAY_FT - 1.1, BAY_FT - 0.9), planTag(ids.upperPosts[3], 1.1, BAY_FT - 0.9),
    planTag(ids.upperPosts[4], BAY_FT / 2, 0.9), planTag(ids.beams[0], BAY_FT / 4, 0.9),
    cutTag(ids.groundPosts[0], 1.5, 5), cutTag(ids.groundPosts[1], BAY_FT - 1.5, 5), cutTag(ids.beams[0], BAY_FT / 2, 10.2),
    cutTag(ids.upperPosts[0], 1.5, 17), cutTag(ids.upperPosts[4], BAY_FT / 2 + 1.5, 17), cutTag(ids.upperPosts[1], BAY_FT - 1.5, 15),
    { type: "create_sheet", sheetId: POST_ON_BEAM_SHEET, number: "S-508", name: "POSTS ON BEAMS", discipline: "structure", group: "Structural", sortOrder: 361.75 },
    { type: "place_viewport", viewportId: "vp-s508-plan", sheetId: POST_ON_BEAM_SHEET, viewId: POST_ON_BEAM_PLAN_VIEW, center: { x: 170, y: 390 } },
    { type: "place_viewport", viewportId: "vp-s508-section", sheetId: POST_ON_BEAM_SHEET, viewId: POST_ON_BEAM_SECTION_VIEW, center: { x: 170, y: 160 } },
    {
      type: "create_text_note", itemId: "note-s508-posts", ownerId: POST_ON_BEAM_SHEET, at: { x: 340, y: 120 }, width: 300, textSize: 3,
      paragraphs: [
        { runs: [{ text: "WHAT EACH POST STANDS ON (struct.column_on_beam)", bold: true }] },
        { runs: [{ text: "1. TP-1 TO TP-4 STAND ON FOOTINGS. TP-5 TO TP-8 STAND ON TP-1 TO TP-4. NOTHING IS REPORTED FOR THEM." }] },
        { runs: [{ text: "2. TP-9 STANDS ON BEAM TB-1. THE CHECK WARNS AND NAMES THE BEAM: THE LOAD PATH DOES NOT YET CARRY TP-9'S LOAD INTO TB-1. ALLOW FOR THAT LOAD IN THE BEAM'S DESIGN SEPARATELY." }] },
        { runs: [{ text: "3. MOVE, LOWER OR DELETE TB-1 AND AN ERROR REPLACES THE WARNING (struct.footing_unsupported): NO FOOTING BELOW TP-9." }] },
        { runs: [{ text: "4. \"STANDS ON\" IS POSITION ONLY. IT DOES NOT SAY THE BEAM IS STRONG ENOUGH." }] },
        { runs: [{ text: "5. THE timber-post-and-beam-stages EXAMPLE BUILDS A FRAME LIKE THIS IN FOUR STAGES. SYNTHETIC, NOT FOR CONSTRUCTION." }] },
      ],
    },
  ];
}
