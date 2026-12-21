/**
 * @jest-environment node
 *
 * Space uses (F3): one row per use carrying several codes' rates, each with
 * its clause; firms replace or add rows. Before this file there was no space
 * use anywhere, so a space could not get a default occupancy or a rate.
 */
import { BUILTIN_SPACE_USES, SPACE_USE_RATE_TARGETS, spaceUseCatalog, spaceUseRowSchema } from "@permitzip/bim-library";

describe("space uses", () => {
  it("ships rows that carry IMC, NEC, IBC and IPC values with a clause on every one", () => {
    const dining = BUILTIN_SPACE_USES.find((r) => r.id === "restaurant_dining");
    expect(dining?.occupantsPer1000Ft2?.value).toBe(70);
    expect(dining?.rates.map((r) => [r.key, r.value, r.unit, `${r.cite.code} ${r.cite.clause}`])).toEqual([
      ["outdoor_air_people", 7.5, "cfm/occ", "IMC Table 403.3.1.1"],
      ["outdoor_air_area", 0.18, "cfm/ft2", "IMC Table 403.3.1.1"],
      ["lighting", 1.5, "VA/ft2", "NEC Table 220.12"],
    ]);
    expect(dining?.occupantLoadFactor).toMatchObject({ ft2PerOccupant: 15, area: "net" });
    expect(dining?.occupancy?.group).toBe("A-2");
    // Nothing here has been checked against a code library record yet, and every row says so.
    expect(BUILTIN_SPACE_USES.flatMap((r) => r.rates).every((r) => r.cite.verified === false)).toBe(true);
  });

  // [id, people per 1,000 ft², cfm per person, cfm per ft², exhaust cfm per ft², note g], as read from 2021 IMC Table 403.3.1.1.
  const IMC_ROWS: readonly (readonly [string, number | null, number | null, number | null, number | null, boolean])[] = [
    ["art_classroom", 20, 10, 0.18, 0.7, true],
    ["auditorium", 150, 5, 0.06, null, false],
    ["classroom_5_8", 25, 10, 0.12, null, false],
    ["classroom_9_plus", 35, 10, 0.12, null, false],
    ["computer_lab", 25, 10, 0.12, null, false],
    ["day_care", 25, 10, 0.18, null, false],
    ["lecture_classroom", 65, 7.5, 0.06, null, false],
    ["lecture_hall", 150, 7.5, 0.06, null, false],
    ["locker_dressing_room", null, null, null, 0.25, true],
    ["media_center", 25, 10, 0.12, null, false],
    ["multiuse_assembly", 100, 7.5, 0.06, null, false],
    ["music_theater_dance", 35, 10, 0.06, null, false],
    ["science_laboratory", 25, 10, 0.18, 1, true],
    ["sports_locker_room", null, null, null, 0.5, true],
    ["wood_metal_shop", 20, 10, 0.18, 0.5, true],
    ["conference_meeting", 50, 5, 0.06, null, false],
    ["main_entry_lobby", 10, 5, 0.06, null, false],
    ["office_space", 5, 5, 0.06, null, false],
    ["reception_area", 30, 5, 0.06, null, false],
    ["telephone_data_entry", 60, 5, 0.06, null, false],
    ["bowling_alley_seating", 40, 10, 0.12, null, false],
    ["disco_dance_floor", 100, 20, 0.06, null, false],
    ["game_arcade", 20, 7.5, 0.18, null, false],
    ["gym_play_area", 7, 20, 0.18, null, false],
    ["health_club_aerobics", 40, 20, 0.06, null, false],
    ["health_club_weight_room", 10, 20, 0.06, null, false],
    ["ice_arena", null, null, 0.3, 0.5, false],
    ["spectator_area", 150, 7.5, 0.06, null, false],
    ["swimming_pool_deck", null, null, 0.48, null, false],
    ["computer_room", 4, 5, 0.06, null, false],
    ["copy_printing_room", 4, 5, 0.06, 0.5, false],
  ];

  it.each(IMC_ROWS)("%s carries the IMC table's density, outdoor air and exhaust, each cited to the IMC", (id, density, rp, ra, exhaust, noteG) => {
    const row = BUILTIN_SPACE_USES.find((r) => r.id === id);
    if (!row) throw new Error(`no built-in space use ${id}`);
    const rate = (key: string) => row.rates.find((r) => r.key === key);
    expect(row.occupantsPer1000Ft2?.value ?? null).toBe(density);
    expect(rate("outdoor_air_people")?.value ?? null).toBe(rp);
    expect(rate("outdoor_air_area")?.value ?? null).toBe(ra);
    expect(rate("exhaust_area")?.value ?? null).toBe(exhaust);
    expect(row.recirculation?.maxSupplyFraction ?? null).toBe(noteG ? 0.1 : null);
    for (const key of ["outdoor_air_people", "outdoor_air_area", "exhaust_area"]) {
      const r = rate(key);
      if (r) expect(`${r.cite.code} ${r.cite.edition} ${r.cite.clause}`).toMatch(/^IMC 2021 Table 403\.3\.1\.1/);
    }
    if (row.recirculation) expect(row.recirculation.cite.clause).toBe("Table 403.3.1.1 note g; 403.2.1 item 4");
  });

  it("names the table line on every row added from the IMC table, so a determination can cite it", () => {
    const art = BUILTIN_SPACE_USES.find((r) => r.id === "art_classroom");
    expect(art?.rates.map((r) => [r.key, r.cite.clause])).toEqual([
      ["outdoor_air_people", "Table 403.3.1.1 (Education: Art classroom)"],
      ["outdoor_air_area", "Table 403.3.1.1 (Education: Art classroom)"],
      ["exhaust_area", "Table 403.3.1.1 (Education: Art classroom)"],
    ]);
    expect(art?.occupantsPer1000Ft2?.cite.clause).toBe("Table 403.3.1.1 (Education: Art classroom)");
    // The ice arena row cites the IMC alone; the others also name ASHRAE 62.1 for outdoor air, never for exhaust.
    expect(BUILTIN_SPACE_USES.find((r) => r.id === "ice_arena")?.rates.some((r) => r.alsoCites)).toBe(false);
    expect(art?.rates.find((r) => r.key === "exhaust_area")?.alsoCites).toBeUndefined();
    expect(art?.rates.find((r) => r.key === "outdoor_air_area")?.alsoCites?.map((c) => c.code)).toEqual(["ASHRAE 62.1"]);
  });

  it("lists the complete Education, Offices and Sports and amusement groups", () => {
    const ids = (category: string) => BUILTIN_SPACE_USES.filter((r) => r.category === category).map((r) => r.id).sort();
    expect(ids("Education")).toHaveLength(15);
    expect(ids("Offices")).toEqual(["conference_meeting", "main_entry_lobby", "office_space", "reception_area", "telephone_data_entry"]);
    expect(ids("Sports and amusement")).toHaveLength(9);
    expect(new Set(BUILTIN_SPACE_USES.map((r) => r.id)).size).toBe(BUILTIN_SPACE_USES.length);
  });

  it("keeps exhaust off the outdoor-air quantity: it totals onto its own parameter, in cfm", () => {
    expect(SPACE_USE_RATE_TARGETS.outdoor_air_area.quantity).toBe("cfm");
    expect(SPACE_USE_RATE_TARGETS.exhaust_area).toMatchObject({ quantity: "exhaust_cfm", per: "area", unit: "cfm" });
  });

  it("takes a recirculation limit between none and all of a supply airstream, and refuses one outside that", () => {
    const cite = { code: "Firm", edition: null, clause: "PZ-M-14", verified: true };
    const lab = { id: "firm.fume_room", revision: 1, name: "Fume room", category: "Firm", rates: [], recirculation: { maxSupplyFraction: 0, why: "all of its air is exhausted.", cite } };
    expect(spaceUseRowSchema.safeParse(lab).success).toBe(true);
    expect(spaceUseRowSchema.safeParse({ ...lab, recirculation: { ...lab.recirculation, maxSupplyFraction: 1.5 } }).success).toBe(false);
  });

  it("refuses a rate in a unit that isn't a rate of that kind", () => {
    const bad = { id: "x", revision: 1, name: "X", category: "Firm", rates: [{ key: "outdoor_air_area", value: 1, unit: "cfm", cite: { code: "IMC", edition: null, clause: "T", verified: false } }] };
    expect(spaceUseRowSchema.safeParse(bad).success).toBe(false);
    expect(SPACE_USE_RATE_TARGETS.outdoor_air_area.kind).toBe("airflow_per_area");
  });

  it("layers a firm's rows: same id replaces, a new id adds, a bad row is reported and left out", () => {
    const firmDining = { ...BUILTIN_SPACE_USES[0], name: "Dining (firm standard)", revision: 2 };
    const brewery = { id: "firm.brewhouse", revision: 1, name: "Brewhouse", category: "Food and beverage", rates: [{ key: "exhaust_area", value: 0.7, unit: "cfm/ft2", cite: { code: "Firm", edition: null, clause: "PZ-M-12", verified: true } }] };
    const { catalog, issues } = spaceUseCatalog([firmDining, brewery, { id: "Bad Id" }]);
    expect(catalog.get("restaurant_dining")?.name).toBe("Dining (firm standard)");
    expect(catalog.get("firm.brewhouse")?.rates).toHaveLength(1);
    expect(catalog.rows).toHaveLength(spaceUseCatalog([]).catalog.rows.length + 1);
    expect(issues).toHaveLength(1);
    expect(issues[0]?.message).toMatch(/^Row 3:/);
  });
});
