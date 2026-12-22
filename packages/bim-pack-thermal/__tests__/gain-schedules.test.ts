// SPDX-License-Identifier: Apache-2.0

import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { asElementId, organizationOf, withZoneSpaceIds, type ModelState } from "@permitzip/bim-kernel";
import { extractThermalEnvelopeAndAssumptions, roomGainHours, GAIN_SCHEDULE_PARAM, GAINS_ALWAYS_ON, compileModelToEpJson, coolingDayGainFraction, coolingDayGainHours, evaluateAnalyticalDesignDaySpaces, gainScheduleData, roomGainSchedules, type RoomGainSchedule } from "@permitzip/bim-pack-thermal";

const JULY = { month: 7, day: 21 };
const room = (over: Partial<RoomGainSchedule["schedule"]> = {}): RoomGainSchedule => ({
  key: "office",
  schedule: { id: "office", name: "Office", valueType: "fraction", rules: [{ dayTypes: ["summer_design_day"], periods: [{ untilHour: 7, untilMinute: 30, value: 0 }, { untilHour: 18, value: 1 }, { untilHour: 24, value: 0.25 }] }], ...over },
});

describe("people, lights and equipment on a cooling design day", () => {
  const model = createShowcaseDemoModel();
  type Objects = Record<string, Record<string, Record<string, unknown>>>;

  it("follow the unit that serves the room, in the load calculation and in the export with real units", () => {
    const gains = roomGainSchedules(model);
    expect(gains.bySpace.get(asElementId("sp-104"))?.key).toBe("occ_showcase_office");
    // The operations center states always_on.
    expect([gains.bySpace.has(asElementId("sp-218")), gains.stated.has(asElementId("sp-218"))]).toEqual([false, true]);
    expect(gains.watchedElementIds).toEqual(expect.arrayContaining(["rtu-1", "zone-thermal-rtu1", "showcase:rtu-design-6t@1"]));
    const [loads, units] = (["ideal_loads", "auto"] as const).map((hvacMode) => {
      const compiled = compileModelToEpJson(model, { hvacMode });
      expect(compiled.watchedElementIds).toEqual(expect.arrayContaining([...gains.watchedElementIds]));
      const doc = compiled.epJson as unknown as Objects;
      const used = [...Object.entries(doc.People!), ...Object.entries(doc.Lights!), ...Object.entries(doc.ElectricEquipment!)].map(([id, o]) => [id, o.number_of_people_schedule_name ?? o.schedule_name]);
      return { used, schedules: Object.entries(doc["Schedule:Compact"]!).filter(([id]) => id.startsWith("InternalGains")) };
    });
    expect(loads).toEqual(units);
    const names = new Map(loads!.used as [string, string][]);
    expect(names.get("People_Zone_104_sp-104")).toBe("InternalGains_occ_showcase_office");
    expect(names.get("People_Zone_218_sp-218")).toBe("InternalGains_DesignDay");
  });

  it("write the room's hours for every day of a weather file's year, and none for the heating design day", () => {
    const day = [{ untilHour: 7, untilMinute: 30, value: 0 }, { untilHour: 18, value: 1 }, { untilHour: 24, value: 0.25 }];
    const week = room({ rules: [
      { dayTypes: ["weekday", "summer_design_day"], periods: day },
      { dayTypes: ["saturday"], periods: [{ untilHour: 12, value: 0.5 }, { untilHour: 24, value: 0 }] },
      { dayTypes: ["all_other_days"], periods: [{ untilHour: 24, value: 0 }] },
    ] });
    const open = ["Until: 07:30", 0, "Until: 18:00", 1, "Until: 24:00", 0.25];
    expect(gainScheduleData(week).map((d) => d.field)).toEqual([
      "Through: 12/31", "For: WinterDesignDay", "Until: 24:00", 0,
      "For: SummerDesignDay", ...open, "For: Weekdays", ...open,
      "For: Saturday", "Until: 12:00", 0.5, "Until: 24:00", 0,
      ...["Sunday", "Holidays", "AllOtherDays"].flatMap((d) => [`For: ${d}`, "Until: 24:00", 0]),
    ]);
    expect(coolingDayGainHours(room(), JULY).slice(6, 9)).toEqual([0, 0.5, 1]);
    // A day the schedule says nothing about stays at full, as does a room without a schedule.
    expect(gainScheduleData(room()).map((d) => d.field).slice(-3)).toEqual(["For: AllOtherDays", "Until: 24:00", 1]);
    expect(gainScheduleData().map((d) => d.field)).toEqual(["Through: 12/31", "For: WinterDesignDay", "Until: 24:00", 0, "For: AllOtherDays", "Until: 24:00", 1]);
    const seasons = gainScheduleData(room({ rules: [
      { throughMonth: 5, throughDay: 31, dayTypes: ["all_days"], periods: [{ untilHour: 24, value: 0.5 }] },
      { dayTypes: ["all_days"], periods: [{ untilHour: 24, value: 1 }] },
    ] })).map((d) => d.field);
    expect(seasons.filter((f) => String(f).startsWith("Through"))).toEqual(["Through: 05/31", "Through: 12/31"]);
    expect(seasons[6]).toBe(0.5);
    expect(gainScheduleData().map((d) => d.field)).not.toContain("For: SummerDesignDay");
  });

  it("stay at full when nothing says otherwise", () => {
    expect(coolingDayGainFraction(undefined, 3, JULY)).toBe(1);
    expect(coolingDayGainFraction(room({ rules: [{ dayTypes: ["winter_design_day"], periods: [{ untilHour: 24, value: 0 }] }] }), 3, JULY)).toBe(1);
    expect([3, 12, 20].map((h) => coolingDayGainFraction(room(), h, JULY))).toEqual([0, 1, 0.25]);
  });

  it("stay at full in a room whose two units keep different hours", () => {
    const zone = model.elements[asElementId("zone-thermal-ba201")]!;
    if (zone.kind !== "zone") throw new Error("expected a zone");
    const shared: ModelState = { ...model, elements: { ...model.elements, [zone.id]: withZoneSpaceIds(zone, [asElementId("sp-104")]) } } as ModelState;
    expect(roomGainSchedules(shared).bySpace.has(asElementId("sp-104"))).toBe(false);
  });

  it("follow the room's own schedule before the unit's, and stay at full for always_on", () => {
    const withHours = (id: string, value: string): ModelState => {
      const el = model.elements[asElementId(id)]!;
      if (el.kind !== "space") throw new Error("expected a room");
      return { ...model, elements: { ...model.elements, [id]: { ...el, values: { ...el.values, [GAIN_SCHEDULE_PARAM]: value } } } } as ModelState;
    };
    const sp104 = asElementId("sp-104");
    const own = roomGainSchedules(withHours("sp-104", "occ_showcase_datacenter_24x7"));
    expect([own.bySpace.get(sp104)?.key, own.stated.has(sp104), own.warnings]).toEqual(["occ_showcase_datacenter_24x7", true, []]);
    const server = roomGainSchedules(withHours("sp-104", GAINS_ALWAYS_ON));
    expect([server.bySpace.has(sp104), server.stated.has(sp104), server.warnings]).toEqual([false, true, []]);
    // A split room speaks for its sub-rooms.
    const split = roomGainSchedules(withHours("sp-219", "occ_showcase_office"));
    expect(["sp-219a", "sp-219b"].map((id) => split.bySpace.get(asElementId(id))?.key)).toEqual(["occ_showcase_office", "occ_showcase_office"]);
    // The other rooms on the unit still follow it.
    expect(server.bySpace.get(asElementId("sp-103"))?.key).toBe("occ_showcase_office");
    const compiled = compileModelToEpJson(withHours("sp-104", "night_shift"), {});
    expect((compiled.epJson as unknown as Objects).People!["People_Zone_104_sp-104"]!.number_of_people_schedule_name).toBe("InternalGains_DesignDay");
    expect(compiled.warnings.filter((w) => w.includes('"night_shift" is not an operating schedule'))).toHaveLength(1);
  });

  it("uses the nearest suite's hours, regardless of creation order", () => {
    const suite = model.elements[asElementId("sp-219")]!;
    const office = model.elements[asElementId("sp-219a")]!;
    if (suite.kind !== "space" || office.kind !== "space") throw new Error("expected rooms");
    const desk = { ...office, id: asElementId("desk"), parentId: office.id, values: {} };
    const gains = roomGainSchedules({ ...model, elements: {
      ...model.elements,
      [suite.id]: { ...suite, values: { [GAIN_SCHEDULE_PARAM]: "occ_showcase_office" } },
      [office.id]: { ...office, values: { [GAIN_SCHEDULE_PARAM]: GAINS_ALWAYS_ON } },
      [desk.id]: desk,
    } } as ModelState);
    expect(gains.stated.has(desk.id)).toBe(true);
    expect(roomGainHours(gains, desk.id, JULY)).toMatchObject({ source: "room", inheritedFromSpaceId: office.id, coolingDay: "All day" });
    expect(gains.bySpace.has(desk.id)).toBe(false);
    expect(gains.watchedElementIds).toEqual(expect.arrayContaining([suite.id, office.id]));
  });

  it("say in the load assumptions report which hours each room has, and whether the room, its unit or nothing set them", () => {
    const report = extractThermalEnvelopeAndAssumptions(model);
    const hours = (m: ModelState, id: string) => roomGainHours(roomGainSchedules(m), asElementId(id), JULY);
    expect(hours(model, "sp-104")).toEqual({ scheduleKey: "occ_showcase_office", scheduleName: "Showcase Office HVAC Occupancy", source: "unit", coolingDay: "06:00–21:00 (20–100%)" });
    expect(hours(model, "sp-218")).toEqual({ scheduleKey: null, scheduleName: null, source: "room", coolingDay: "All day" });
    expect(hours(model, "sp-101")).toEqual({ scheduleKey: null, scheduleName: null, source: "none", coolingDay: "All day" });
    for (const row of report.spaceAssumptions) expect(row.gainHours).toEqual(hours(model, row.spaceId));

    // A stated schedule the loads can't use is not reported as the room's hours.
    const office = model.elements[asElementId("sp-104")]!;
    if (office.kind !== "space") throw new Error("expected a room");
    const typo = { ...model, elements: { ...model.elements, [office.id]: { ...office, values: { ...office.values, [GAIN_SCHEDULE_PARAM]: "no_such_schedule" } } } } as ModelState;
    expect(hours(typo, "sp-104")).toMatchObject({ scheduleKey: null, source: "none", coolingDay: "All day", fallback: "unusable_schedule" });
  });

  it("distinguishes a missing design day rule from a stated full day", () => {
    const id = asElementId("r");
    const profile = room({ rules: [{ dayTypes: ["weekday"], periods: [{ untilHour: 24, value: 0.25 }] }] });
    const gains = { bySpace: new Map([[id, profile]]), stated: new Set([id]), unusable: new Set<typeof id>(), watchedElementIds: [], warnings: [] };
    expect(roomGainHours(gains, id, JULY)).toMatchObject({
      source: "room", scheduleKey: profile.key, coolingDay: "All day", fallback: "no_cooling_rule",
    });
    expect(coolingDayGainFraction(profile, 12, JULY)).toBe(1);
  });

  it.each([
    ["Off", [{ untilHour: 24, value: 0 }]],
    ["All day (0.4–99.6%)", [{ untilHour: 8, value: 0.004 }, { untilHour: 24, value: 0.996 }]],
    ["All day (<0.1%)", [{ untilHour: 24, value: 0.00001 }]],
    ["All day (>99.9%)", [{ untilHour: 24, value: 0.99999 }]],
    ["All day (50%)", [{ untilHour: 24, value: 0.5 }]],
    ["00:00–02:00, 07:30–18:00", [{ untilHour: 2, value: 1 }, { untilHour: 7, untilMinute: 30, value: 0 }, { untilHour: 18, value: 1 }, { untilHour: 24, value: 0 }]],
  ])("reads a cooling day as %s", (text, periods) => {
    const id = asElementId("r");
    const gains = { bySpace: new Map([[id, room({ rules: [{ dayTypes: ["all_days"], periods }] })]]), stated: new Set([id]), unusable: new Set<typeof id>(), watchedElementIds: [], warnings: [] };
    expect(roomGainHours(gains, id, JULY).coolingDay).toBe(text);
  });

  it("includes the night shift in every room's coincident load profile", () => {
    const { id, entry } = organizationOf(model).operatingScheduleByKey.get("occ_showcase_office")!;
    const el = model.elements[id]!;
    const hours = Array.from({ length: 24 }, (_, h) => h === 20 || h === 21 ? 1 : 0);
    const night = JSON.parse(JSON.stringify(el).replaceAll(JSON.stringify(entry.schedule.rules), JSON.stringify([{ dayTypes: ["all_days"], hourly: hours }]))) as typeof el;
    const shifted = { ...model, elements: { ...model.elements, [id]: night } } as ModelState;
    const { spaces } = evaluateAnalyticalDesignDaySpaces({ model: shifted, infiltrationAch: 0 });
    const profile = spaces.find((s) => s.spaceId === "sp-104")!.coolingHours;
    expect(spaces.every((s) => s.coolingHours.some((h) => h.hour === 20))).toBe(true);
    for (const conditionId of ["summer-0.4-db", "summer-0.4-enth"]) {
      expect(profile.filter((h) => h.conditionId === conditionId && h.roomLatentW > 0).map((h) => h.hour)).toEqual([20, 21]);
    }
    expect(gainScheduleData(roomGainSchedules(shifted).bySpace.get(asElementId("sp-104"))).map((v) => v.field)).toContain("Until: 22:00");
  });

  it("keeps the all-day schedule distinct from a room's similarly named EnergyPlus schedule", () => {
    const { id } = organizationOf(model).operatingScheduleByKey.get("occ_showcase_office")!;
    const el = model.elements[id]!;
    const renamed = JSON.parse(JSON.stringify(el).replaceAll('"occ_showcase_office"', '"designday"')) as typeof el;
    const office = model.elements[asElementId("sp-104")]!;
    if (office.kind !== "space") throw new Error("expected a room");
    const custom = { ...model, elements: {
      ...model.elements,
      [id]: renamed,
      [office.id]: { ...office, values: { ...office.values, [GAIN_SCHEDULE_PARAM]: "designday" } },
    } } as ModelState;
    const doc = compileModelToEpJson(custom, {}).epJson as unknown as Objects;
    expect(doc.People!["People_Zone_104_sp-104"]!.number_of_people_schedule_name).toBe("InternalGains_designday_2");
    expect(doc.People!["People_Zone_218_sp-218"]!.number_of_people_schedule_name).toBe("InternalGains_DesignDay");
  });

  it("change the built-in calculation by the same rule", () => {
    const { id, entry } = organizationOf(model).operatingScheduleByKey.get("occ_showcase_office")!;
    const el = model.elements[id]!;
    const closed = JSON.parse(JSON.stringify(el).replaceAll(JSON.stringify(entry.schedule.rules), JSON.stringify([{ dayTypes: ["all_days"], periods: [{ untilHour: 24, value: 0 }] }]))) as typeof el;
    expect(closed).not.toEqual(el);
    const at = (m: ModelState, space: string): number => evaluateAnalyticalDesignDaySpaces({ model: m }).spaces.find((s) => s.spaceId === space)!.coolingTotalW;
    const off = { ...model, elements: { ...model.elements, [id]: closed } } as ModelState;
    expect(at(off, "sp-104")).toBeLessThan(at(model, "sp-104"));
    expect(at(off, "sp-218")).toBe(at(model, "sp-218"));
  });
});
