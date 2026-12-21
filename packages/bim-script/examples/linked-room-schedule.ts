// SPDX-License-Identifier: Apache-2.0
/**
 * A room schedule and an envelope takeoff from the architect's linked IFC,
 * before any room of our own is drawn. Read only.
 *
 * Each linked room comes with the number and name the file gives it and the
 * area of its own outline. `footprintSource` says where that outline came
 * from: "mesh" is the room's body projected to plan (an L-shaped room is its
 * six corners), while "hull" and "bounding_box" are fallbacks that can count
 * floor outside the room, so those rows are flagged for a check.
 *
 * Walls, windows and doors carry what the file states: IsExternal, the thermal
 * transmittance in W/(m2.K) and a window's solar heat gain. A value the file
 * does not state is absent; it is never read as "interior" or as zero. A
 * window names the wall it sits in, and says whether the file related the two
 * ("ifc") or the wall was found round it in plan ("geometry").
 */
import { defineScript } from "@permitzip/bim-script";

const M2_TO_FT2 = 10.7639104;

export default defineScript({
  kind: "layout",
  reads: { levels: true, linked: true },
  parameters: {
    level: { type: "text", label: "Level name or id (blank: every level)", default: "" },
  },
  run(ctx, values) {
    const filter = values.level.trim() ? { levelId: values.level.trim() } : {};
    const rooms = ctx.model.linkedSpaces(filter);
    if (!rooms.length) {
      ctx.report("Linked room schedule", "No linked rooms here. Link the architect's IFC with its rooms (IfcSpace) exported, then run again.");
      return;
    }
    const byNumber = [...rooms].sort((a, b) => (a.number ?? a.name).localeCompare(b.number ?? b.name, undefined, { numeric: true }));
    ctx.report("Linked room schedule", byNumber.map((room) => ({
      number: room.number ?? null,
      name: room.name,
      storey: room.storey ?? null,
      areaM2: room.areaM2,
      areaFt2: Math.round(room.areaM2 * M2_TO_FT2 * 10) / 10,
      occupancyType: room.occupancyType ?? null,
      occupants: room.occupants ?? null,
      outlineFrom: room.footprintSource,
      // A hull or a box can count floor outside the room.
      checkArea: room.footprintSource === "hull" || room.footprintSource === "bounding_box",
      globalId: room.globalId,
    })));

    const walls = ctx.model.linkedWalls(filter);
    const wallName = new Map(walls.map((wall) => [wall.globalId, wall.typeName ?? wall.name]));
    ctx.report("Linked exterior walls", walls.filter((wall) => wall.isExternal === true).map((wall) => ({
      wall: wall.typeName ?? wall.name,
      lengthMm: wall.lengthMm,
      heightMm: wall.topMm - wall.baseMm,
      uValueWPerM2K: wall.uValueWPerM2K ?? null,
      globalId: wall.globalId,
    })));
    ctx.report("Linked windows", ctx.model.linkedOpenings({ ...filter, kind: "window" }).map((opening) => ({
      window: opening.typeName ?? opening.name,
      widthMm: opening.widthMm,
      heightMm: opening.topMm - opening.baseMm,
      isExternal: opening.isExternal ?? null,
      uValueWPerM2K: opening.uValueWPerM2K ?? null,
      shgc: opening.shgc ?? null,
      wall: opening.hostGlobalId ? wallName.get(opening.hostGlobalId) ?? opening.hostGlobalId : null,
      wallFrom: opening.hostSource ?? null,
      globalId: opening.globalId,
    })));
    ctx.report("Linked walls that do not say inside or outside", walls.filter((wall) => wall.isExternal === undefined).length);
  },
});
