// SPDX-License-Identifier: Apache-2.0
import { asElementId, withLineTop, type Command, type LinePlacement } from "@permitzip/bim-kernel";

/**
 * A-1077: partition heads raised to the slab above after they were drawn.
 *
 * Three partitions were drawn 10 in under Level 2, under an 8 in slab: a 2 in
 * slot of daylight over each. The left one is left as drawn. The middle one
 * is raised to 8 in under Level 2 and the right one runs to the structure
 * above, with the same `set_element_placement` that `building.setWallTop`
 * sends (its placement built by the kernel's `withLineTop`). A section through
 * all three shows the slot and the two fixes. Isolated from the building, and
 * in a group the other views hide.
 */
export function showcaseWallTops(): readonly Command[] {
  const viewId = "view-a1077-partition-heads";
  const sheetId = "sheet-a1077-partition-heads";
  const groupId = "group-a1077-partition-heads";
  const slabId = "showcase-heads-slab-l2";
  const at = (x: number, y: number) => ({ x: 300_000 + x, y: 300_000 + y });
  const INCH = 25.4;
  const SLAB_MM = Math.round(8 * INCH);
  const drawnTop = -Math.round(10 * INCH);
  const partitions = [
    { id: "showcase-heads-as-drawn", x: 1000 },
    { id: "showcase-heads-to-level", x: 3000 },
    { id: "showcase-heads-to-slab", x: 5000 },
  ] as const;
  const line = (x: number): LinePlacement => ({
    kind: "line", levelId: asElementId("L1"), start: at(x, 500), end: at(x, 3500),
    startOffsetMm: 0, endOffsetMm: 0, lateral: "center", vertical: "bottom",
    topLevelId: asElementId("L2"), topOffsetMm: drawnTop,
  });
  const [asDrawn, toLevel, toSlab] = partitions;
  return [
    { type: "create_group", groupId, name: "A-1077 Partition Heads", defaultVisibility: "hide" },
    {
      type: "create_element", elementId: slabId, kind: "slab", levelId: "L2",
      placement: { kind: "area", outline: [at(0, 0), at(6000, 0), at(6000, 4000), at(0, 4000)] },
      size: { thicknessMm: SLAB_MM },
    },
    // As drawn: each partition's top 10 in under Level 2.
    ...partitions.map(({ id, x }): Command => ({
      type: "create_element", elementId: id, kind: "wall", levelId: "L1", typeId: "type-wall-interior",
      placement: { kind: "line", start: line(x).start, end: line(x).end },
      topLevelId: "L2", topOffsetMm: drawnTop,
    })),
    // building.setWallTop(ctx, id, { level: "Level 2", offset: units.in(-8) }): the top meets the slab's underside.
    { type: "set_element_placement", elementId: toLevel.id, placement: withLineTop(line(toLevel.x), { topLevelId: asElementId("L2"), offsetMm: -SLAB_MM }) },
    // building.setWallTop(ctx, id, "structure above"): the top follows the slab, its thickness included.
    { type: "set_element_placement", elementId: toSlab.id, placement: withLineTop(line(toSlab.x), { surface: { to: "structure" } }) },
    { type: "assign_elements_to_group", groupId, ids: [slabId, ...partitions.map((p) => p.id)] },
    {
      type: "create_view", viewId, name: "Partition heads at the slab above", viewType: "section",
      crop: { min: { x: 0, y: -400 }, max: { x: 7000, y: 4300 } },
      props: {
        scale: 25, discipline: "architecture", groupDisplay: { [groupId]: "show" },
        section: { start: at(-500, 2000), end: at(6500, 2000), depthMm: 1500, direction: 1 },
      },
    },
    {
      type: "create_sheet", sheetId, number: "A-1077", name: "PARTITION HEADS", discipline: "architecture",
      group: "Architectural", sortOrder: 1077, titleBlock: "ansi_b_mutinybim",
    },
    {
      type: "create_text_note", itemId: "note-a1077-partition-heads", ownerId: sheetId, at: { x: 22, y: 20 },
      width: 310, textSize: 3.4,
      paragraphs: [
        { runs: [{ text: "RAISE EXISTING PARTITIONS TO THE SLAB ABOVE", bold: true }] },
        { runs: [{ text: `Left (${asDrawn.id}): as drawn, 10 in under Level 2 under an 8 in slab, a 2 in slot of daylight.` }] },
        { runs: [{ text: `Middle (${toLevel.id}): building.setWallTop(ctx, id, { level: "Level 2", offset: units.in(-8) }).` }] },
        { runs: [{ text: `Right (${toSlab.id}): building.setWallTop(ctx, id, "structure above"), which follows the slab.` }] },
        { runs: [{ text: "Ends, type, thickness and joins stay. Try the raise-walls-to-slab script." }] },
      ],
    },
    { type: "place_viewport", viewportId: "vp-a1077-partition-heads", sheetId, viewId, center: { x: 178, y: 150 }, scale: 25, title: "none" },
  ];
}
