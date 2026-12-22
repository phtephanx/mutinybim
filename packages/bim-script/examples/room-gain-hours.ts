// SPDX-License-Identifier: Apache-2.0
/**
 * Give rooms their own hours in the cooling load.
 *
 * On a cooling design day and in a weather-file run, a room's people, lights and
 * equipment follow the operating schedule of the unit its thermal zone names. A
 * room that runs all night, such as a server room, needs to say so:
 * `"always_on"`. A room can also follow an operating schedule of its own.
 *
 * On Showcase this keeps the print room's equipment on all night, gives the
 * conference room an evening schedule, and reads the hours back from the
 * EnergyPlus model. Run it: `npm run example -- room-gain-hours`.
 */
import { defineScript, thermal } from "@permitzip/bim-script";

const PRINT_ROOM = "sp-105";
const CONFERENCE = "sp-201";
const OFFICE = "sp-104";

export default defineScript({
  kind: "layout",
  notes: { publicNote: "Keep the print room's equipment on all night and give the conference room its evening hours." },
  reads: { all: true },
  parameters: {},
  run(ctx) {
    ctx.label("Set the hours of two rooms");
    const rooms = new Set(thermal.compileEpJson(ctx, { includeEpJson: false }).summary.designOutdoorAir.map((z) => z.spaceId));
    if (![PRINT_ROOM, CONFERENCE, OFFICE].every((id) => rooms.has(id))) {
      ctx.report("Not the Showcase", { note: "Name your own rooms at the top of this script, then run it again." });
      return;
    }
    const evening = thermal.upsertSchedule(ctx, {
      id: "occ_evening_meetings", name: "Evening meetings", valueType: "fraction",
      rules: [{ dayTypes: ["all_days"], periods: [{ untilHour: 13, value: 0 }, { untilHour: 21, value: 1 }, { untilHour: 24, value: 0 }] }],
    });
    thermal.roomGainSchedule(ctx, { rooms: [PRINT_ROOM], schedule: "always_on" });
    thermal.roomGainSchedule(ctx, { rooms: [CONFERENCE], schedule: evening.key });

    const { epJson, warnings } = thermal.compileEpJson(ctx, {});
    const people = Object.entries((epJson?.People ?? {}) as Record<string, { number_of_people_schedule_name: string }>);
    const hours = (room: string) => people.find(([name]) => name.endsWith(`_${room}`))?.[1].number_of_people_schedule_name;
    ctx.report("Hours in the EnergyPlus model", { printRoom: hours(PRINT_ROOM), conference: hours(CONFERENCE), officeOnTheUnit: hours(OFFICE), warnings: warnings.length });
    if (hours(PRINT_ROOM) === hours(OFFICE) || hours(CONFERENCE) === hours(OFFICE)) throw new Error("A room still follows the unit's hours.");
  },
});
