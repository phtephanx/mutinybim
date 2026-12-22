// SPDX-License-Identifier: Apache-2.0
/**
 * Read the load assumptions, room by room.
 *
 * Each room's lights, equipment and people come with where they came from, and
 * so do the hours they run on a cooling design day: `room` when the room or
 * its suite sets the hours, `unit` when it follows the schedule of the unit that serves it,
 * and `none` when nothing says, which leaves them at full all day.
 *
 * It changes nothing. Showcase sheet M-303 prints the same rows.
 * Run it: `npm run example -- load-assumptions --showcase`.
 */
import { defineScript, mechanical } from "@permitzip/bim-script";

export default defineScript({
  kind: "route",
  notes: { publicNote: "List each room's load assumptions and the hours they run." },
  reads: { all: true, calc: ["mech.building_envelope_summary"] },
  parameters: {},
  run(ctx) {
    const { ok, issues, spaceAssumptions } = mechanical.envelopeSchedule(ctx);
    if (!ok) throw new Error(issues[0]?.message ?? "The load assumptions can't be read.");
    ctx.report("Load assumptions", {
      rooms: spaceAssumptions.map(({ spaceNumber, lpdWPerFt2, lightingSource, epdWPerFt2, equipmentSource, occupants, gainHours }) => ({
        room: spaceNumber,
        lightsWPerFt2: lpdWPerFt2,
        lightsFrom: lightingSource,
        equipmentWPerFt2: epdWPerFt2,
        equipmentFrom: equipmentSource,
        people: occupants,
        hours: gainHours.coolingDay,
        hoursFrom: gainHours.source,
        inheritedFromSpaceId: gainHours.inheritedFromSpaceId ?? null,
        fallback: gainHours.fallback ?? null,
        schedule: gainHours.scheduleName,
      })),
      // Give these a unit schedule or their own hours, unless they really run all day.
      fullAllDayUnstated: spaceAssumptions.filter((r) => r.gainHours.source === "none" && !r.gainHours.fallback).map((r) => r.spaceNumber),
    });
  },
});
