// SPDX-License-Identifier: Apache-2.0
/**
 * Run with npm run example -- room-body --showcase
 *
 * Reads the height and floor offset of rooms brought in from an IFC file.
 * Showcase sheet G-916 has three: a mezzanine office whose floor is 450 mm
 * above Level 1, a sunken lounge 400 mm below it, and a round reading room
 * drawn with more corners than a room keeps, which came in cut to fewer.
 *
 * `ifc.roomBody` gives each room's floor offset from its level and its
 * height, as its IFC space's body drew them: what an IFC export sweeps the
 * room to. A room drawn here states no height (`heightMm` null), and an
 * export then sweeps it to the next storey. On an empty model the rooms
 * aren't there, so the script reports that and stops. Makes no edits.
 */
import { defineScript, ifc } from "@permitzip/bim-script";

const ROOMS = ["imp.showcase-ifc-rooms.0rOoMmEzZaNiNe0fFiCe01", "imp.showcase-ifc-rooms.0rOoMsUnKeNlOuNgE00002", "imp.showcase-ifc-rooms.0rOoMrOuNdReAdInG00003"];

export default defineScript({
  kind: "layout",
  reads: { ids: ["imp.showcase-ifc-rooms.0rOoMmEzZaNiNe0fFiCe01", "imp.showcase-ifc-rooms.0rOoMsUnKeNlOuNgE00002", "imp.showcase-ifc-rooms.0rOoMrOuNdReAdInG00003"] },
  parameters: {},
  run(ctx) {
    const bodies = [];
    for (const id of ROOMS) {
      try {
        bodies.push(ifc.roomBody(ctx, id));
      } catch {
        ctx.report("No imported rooms", "This model has no imported rooms R-IFC-1 to R-IFC-3. Run with --showcase.");
        return;
      }
    }
    ctx.report("Room bodies", bodies.map((b) => ({ room: b.roomId, floorOffsetMm: b.floorOffsetMm, heightMm: b.heightMm })));
    ctx.report("Rooms below their level", bodies.filter((b) => b.floorOffsetMm < 0).map((b) => b.roomId));
  },
});
