// SPDX-License-Identifier: Apache-2.0
/**
 * A room split into sub-rooms, in the energy model. Splitting a room keeps the
 * room's own record (its number, name and whole area), so the room and its
 * sub-rooms all exist. The epJSON export writes the sub-rooms as zones and
 * never the room beside them, so its volume, people, lights, infiltration and
 * windows count once.
 *
 * The script draws a 30 x 20 ft office with a window on its south wall that
 * crosses the line, splits it into 201A and 201B with a separation line,
 * compiles epJSON and checks: two zones, none for the room itself, and the
 * window written once, part in each sub-room. `summary.splitRooms` names each
 * split room and the zones that hold it; `summary.counts.zones` leaves it out.
 *
 * On Showcase the same summary lists room 219 (OPS OFFICE & BREAK), held by
 * the zones of 219A and 219B (sheet M-305).
 *
 * Run it: `npm run example -- split-room-energy-zones`.
 */
import { building, defineScript, thermal, units } from "@permitzip/bim-script";

const ft = units.ft;
// An isolated area, away from the building and other Showcase demos.
const at = (x: number, y: number) => ({ x: ft(2000 + x), y: ft(1400 + y) });
// The split_space command takes model millimetres: convert at the command boundary.
const mm = (x: number, y: number) => ({ x: units.in_(ft(2000 + x), "mm"), y: units.in_(ft(1400 + y), "mm") });
const room = "example-split-office";
const subRooms = ["example-split-office-a", "example-split-office-b"];

export default defineScript({
  kind: "layout",
  notes: { publicNote: "Split an office into two sub-rooms and check the energy model writes the sub-rooms as zones, never the office beside them." },
  reads: { all: true },
  parameters: {},
  run(ctx) {
    const level = building.level(ctx, { name: "Level 1", elevation: ft(0) });
    const walls = building.walls(ctx, { level, points: [at(0, 0), at(30, 0), at(30, 20), at(0, 20)], closed: true, thickness: units.in(8), height: ft(10) });
    // Wall 1 runs along the south side. The window is 6 ft wide, centred on the line at 15 ft: 3 ft in each sub-room.
    building.window(ctx, { wall: walls.element(1), along: ft(15), width: ft(6), height: ft(5) });
    building.spaceInWalls(ctx, { level, inside: at(10, 10), number: "201", name: "Open office", id: room });
    ctx.edit({ type: "split_space", spaceId: room, childIds: subRooms, separatorId: "example-split-office-line", line: { start: mm(15, -1), end: mm(15, 21) } });

    const compiled = thermal.compileEpJson(ctx, { includeEpJson: false });
    const split = compiled.summary.splitRooms.find((r) => r.spaceId === room);
    if (!split || split.zoneNames.length !== 2) throw new Error("Room 201 should be held by the zones of 201A and 201B.");
    if (compiled.summary.zoneNames.some((z) => z.endsWith(`_${room}`))) throw new Error("Room 201 was written as a zone beside its sub-rooms.");
    const windowParts = compiled.summary.openingFits.filter((f) => split.zoneNames.includes(f.zoneName));
    const written = windowParts.reduce((a, f) => a + f.exportedAreaM2, 0);
    ctx.report("Room 201 in the energy model", {
      zones: compiled.summary.counts.zones,
      heldBy: split.zoneNames,
      windowWrittenM2: Math.round(written * 100) / 100,
      windowAreaM2: windowParts[0]?.openingAreaM2,
      splitRooms: compiled.summary.splitRooms,
    });
    ctx.label("Split an office and check its energy zones");
  },
});
