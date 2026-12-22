// SPDX-License-Identifier: Apache-2.0
import type { Beam } from "@permitzip/bim-kernel";

/** Preserve the original inventory and identify the extra steel by model ID,
 * so a missing campus beam cannot be masked by an extra demonstration beam. */
export function showcaseBeamInventory(originals: readonly Beam[]) {
  const edge = originals.find((beam) => beam.id === "pc-edge");
  if (!edge) throw new Error("Missing S-601 edge beam");
  const level = originals.filter((beam) => beam !== edge);
  const secondaryBay = level.filter((b) => b.groupId === "group-s605-secondary-girder");
  expect(secondaryBay.map((b) => b.id).sort()).toEqual(["s605-beam-b1", "s605-beam-b2", "s605-beam-g1"]);
  const annotationBay = level.filter((b) => b.groupId === "group-s509-annotation");
  expect(annotationBay.map((b) => b.id).sort()).toEqual(["s509-g1", "s509-g2", "s509-g3", "s509-g4"]);
  const statedBay = level.filter((b) => b.groupId === "group-s533-own-sections");
  expect(statedBay.map((b) => b.id)).toEqual(["s533-beam-1"]);
  const tubes = level.filter(b => b.groupId === "group-s510-hss-tubes");
  expect(tubes.map(b => b.id).sort()).toEqual(["s510-bar", "s510-tube-beam"]);
  const studyBeams = [...secondaryBay, ...annotationBay, ...statedBay, ...tubes];
  for (const beam of studyBeams) expect(beam.classId).toBe("struct.beam_steel");
  // S-602 uses material-tagged rectangular beams without catalogue sections.
  // They must keep their geometry without inflating the classified steel count.
  const connectivity = level.filter((beam) => beam.groupId === "group-s602-steel-bay");
  expect(connectivity.map((beam) => beam.id).sort()).toEqual(["st-b-1", "st-b-2", "st-g-1", "st-g-2"]);
  // S-522's stretched joists and girder have rectangular sections. Check
  // their axes separately and never add them to the steel conversion count.
  const stretched = level.filter((beam) => beam.id.startsWith("s522-"));
  expect(stretched.map((beam) => beam.id).sort()).toEqual(["s522-girder", "s522-joist-long", "s522-joist-short"]);
  const moved = level.filter((beam) => beam.id.startsWith("s532-"));
  expect(moved.map((beam) => beam.id).sort()).toEqual(["s532-girder", "s532-girder2"]);
  const bay = level.filter((beam) => beam.id.startsWith("pc-"));
  expect(bay.map((beam) => beam.id).sort()).toEqual(["pc-dt-1", "pc-dt-2", "pc-it-1", "pc-it-2"]);
  const timber = level.filter((beam) => beam.id.startsWith("s508-"));
  expect(timber.map((beam) => beam.id).sort()).toEqual(["s508-beam-1", "s508-beam-2", "s508-beam-3", "s508-beam-4"]);
  expect(level.length - studyBeams.length - moved.length - stretched.length - connectivity.length).toBe(84);
  return { level, edge, steelCount: 74 + studyBeams.length, stretched, moved, connectivity, bay, timber, statedBay };
}
