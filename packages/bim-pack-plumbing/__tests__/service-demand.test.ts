/**
 * @jest-environment node
 *
 * `plumbing.service_demand`: water and sewer demand for a utility
 * service-availability letter. Every number below is worked by hand from the
 * tables the calc cites, so a change to a rate or a curve shows up here:
 *
 * - sewer: 12VAC5-610-670 Table 5.1, 75 gpd per person, two persons per
 *   bedroom (150 gpd per bedroom), swimming pools 10 gpd per swimmer,
 *   shopping centers 300 gpd per 1,000 sq. ft. (upper value);
 * - water: ASHRAE Curve C (apartments) as the plumbing pack digitized it,
 *   linear between its points;
 * - meter: AWWA C700 displacement meters (3/4 in. 30 gpm, 1 in. 50 gpm);
 * - service: ASTM B88 type K inside diameters (1-1/2 in. 1.481, 2 in. 1.959)
 *   at the 8 ft/s design default;
 * - peak: Harmon PF = 1 + 14 / (4 + sqrt(P)), bounded 1.5–4.0.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { builtinCalcRegistry, harmonPeakingFactor, type CalcRun } from "@permitzip/bim-calc";
import { DEFAULT_SETTINGS, type ModelState } from "@permitzip/bim-kernel";
import { amenityKindOfSpace, bedroomsOfUnitType, unitTypeOfSpace, type ServiceDemandReport } from "../src";

beforeAll(() => {
  installFirstPartyAddOns();
});

const EMPTY: ModelState = { modelId: "service-demand-test", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };

function run(inputs: unknown): CalcRun {
  const r = builtinCalcRegistry().run({ calc: "plumbing.service_demand", inputs, model: EMPTY });
  if (!r.ok) throw new Error(r.reason);
  return r.run;
}
const value = (r: CalcRun, key: string) => r.values.find((v) => v.key === key)?.value;
const errors = (r: CalcRun) => r.issues.filter((i) => i.severity === "error").map((i) => i.message);
const report = (r: CalcRun) => r.detail as ServiceDemandReport;

// A small multifamily building: 44 units with a pool, a clubhouse, a fitness room and a corner shop.
const SMALL_MULTIFAMILY = {
  unit_mix: { "1BR": 24, "2BR": 16, "3BR": 4 },
  // The firm's fixture units per unit (5.2: one bath and a kitchen; 8.4: two baths and a kitchen).
  unit_types: { "1BR": { wsfu: 5.2 }, "2BR": { wsfu: 8.4 }, "3BR": { wsfu: 8.4 } },
  amenities: [
    { kind: "pool", persons: 40, fixtures: { HB: 1 } },
    { kind: "clubhouse", fixtures: { "WC-FT": 2, LAV: 2, SK1: 1 } },
    { kind: "fitness", fixtures: { "WC-FT": 1, LAV: 1, DF: 1 } },
    { kind: "retail", area_ft2: 2400, fixtures: { "WC-FT": 1, LAV: 1, MS: 1 } },
  ],
};

describe("plumbing.service_demand, a small multifamily unit mix", () => {
  const r = run(SMALL_MULTIFAMILY);
  const d = report(r);

  it("totals fixture units from the units and the starter connection types", () => {
    // 24 × 5.2 + 16 × 8.4 + 4 × 8.4 = 292.8; pool HB 2.5; clubhouse 2 × 5 + 2 × 2 + 2 = 16; fitness 5 + 2 + 0.25 = 7.25; retail 5 + 2 + 3 = 10.
    expect(value(r, "total_wsfu")).toBe(328.55);
    expect(d.rows.find((row) => row.kind === "clubhouse")?.wsfuSource).toMatch(/2 WC-FT × 5 \(starter connection type WC-FT/);
  });

  it("reads peak gpm on ASHRAE Curve C and sizes the meter and the service", () => {
    // Curve C: 325 WSFU 43.4 gpm, 350 WSFU 44.5 gpm → 43.4 + 3.55 / 25 × 1.1 = 43.556.
    expect(value(r, "peak_gpm")).toBe(43.6);
    expect(d.water.curve).toBe("Curve C: apartment houses");
    expect(d.water.beyondCurve).toBe(false);
    // 3/4 in. carries 30 gpm, 1 in. 50 gpm (AWWA C700).
    expect(value(r, "meter_size")).toBe('1"');
    // 43.556 gpm in 1-1/2 in. type K (1.481 in. bore) is 8.11 ft/s, over 8; 2 in. (1.959 in.) is 4.64 ft/s.
    expect(value(r, "service_size")).toBe('2"');
    expect(d.water.service).toEqual(expect.objectContaining({ velocityFps: 4.64, governs: "velocity", material: "Copper tube, type K" }));
  });

  it("gives sewer flow by bedroom and use, with the Harmon peak", () => {
    // Dwellings: (24 × 1 + 16 × 2 + 4 × 3) bedrooms × 150 gpd = 10,200; pool 40 × 10 = 400; retail 2.4 × 300 = 720.
    expect(value(r, "sewer_avg_gpd")).toBe(11_320);
    expect(value(r, "bedrooms")).toBe(68);
    expect(value(r, "dwelling_units")).toBe(44);
    // P = 11,320 / 75 = 150.9 persons: Harmon 1 + 14 / (4 + sqrt(0.1509)) = 4.19, bounded to 4.0.
    expect(d.sewer.population).toBe(150.9);
    expect(harmonPeakingFactor(150.93).raw).toBeCloseTo(4.19, 2);
    expect(value(r, "sewer_peak_factor")).toBe(4);
    expect(value(r, "sewer_peak_gpd")).toBe(45_280);
    expect(value(r, "sewer_peak_gpm")).toBe(31.4);
    // Average-day water equal to the design sewage flow by default.
    expect(value(r, "water_avg_gpd")).toBe(11_320);
  });

  it("cites every rate, marks the result preliminary and says the utility's rates govern", () => {
    expect(errors(r)).toEqual([]);
    const texts = r.citations.map((c) => c.text);
    expect(texts).toEqual(expect.arrayContaining([expect.stringMatching(/^12VAC5-610-670 Table 5\.1/), expect.stringMatching(/^AWWA C700/), expect.stringMatching(/Harmon/), expect.stringMatching(/ASHRAE modified Hunter Curve C/)]));
    expect(d.notes[0]).toMatch(/^PRELIMINARY, FOR COORDINATION ONLY/);
    expect(d.notes[1]).toMatch(/utility's own design flow rates, meter schedule and peaking method govern/);
    expect(d.table.footerNotes).toEqual(expect.arrayContaining([expect.stringMatching(/^PRELIMINARY/), expect.stringMatching(/^Basis: 12VAC5-610-670/)]));
    // The table has no clubhouse or fitness row: they add no sewer flow and say so.
    expect(r.issues.filter((i) => i.severity === "warning").map((i) => i.message)).toEqual([expect.stringMatching(/^Clubhouse: 12VAC5-610-670 Table 5\.1 has no clubhouse rate/), expect.stringMatching(/^Fitness: .*has no fitness rate/)]);
    expect(d.table.rows.map((row) => row.item)).toEqual(["1BR unit", "2BR unit", "3BR unit", "Pool", "Clubhouse", "Fitness", "Retail", "Total", "Peak water demand", "Average-day water", "Water meter", "Water service", "Peak sewer flow"]);
  });
});

describe("a jurisdiction overrides the rates", () => {
  const single = { unit_mix: { "1BR": 1 }, unit_types: { "1BR": { wsfu: 5.2 } } };

  it("keeps the dwelling source separate from a utility amenity rate in the trace and print", () => {
    const calc = run({
      ...single,
      amenities: [{ kind: "pool", persons: 4, wsfu: 2.5 }],
      sewer_rates: { source: "City Water", uses: { pool: { gpd: 12, per: "swimmer", clause: "Pool tariff 4" } } },
    });
    const d = report(calc);
    const step = calc.steps.find(s => s.label === "Sewer rates");
    expect(step?.detail).toContain("75 gpd per person × 2 persons per bedroom = 150 gpd per bedroom");
    expect(step?.detail).not.toContain("City Water");
    expect(step?.cite.map(c => c.text)).toEqual(d.rows[0]?.cites);
    expect(d.rows[0]).toMatchObject({ sewerGpd: 150, cites: [expect.stringMatching(/^12VAC5-610-670/)] });
    expect(d.rows[1]).toMatchObject({ sewerGpd: 48, cites: [expect.stringMatching(/City Water.*Pool tariff 4/)] });
    expect(d.table.rows[0]?.basis).toContain("[R1]");
    expect(d.table.rows[1]?.basis).toContain("[R2]");
    expect(d.table.footerNotes).toEqual(expect.arrayContaining([expect.stringMatching(/12VAC5-610-670.*\[R1\]/), expect.stringMatching(/City Water.*Pool tariff 4.*\[R2\]/)]));
  });

  it("cites the utility alone for fully specified bedroom inputs", () => {
    const calc = run({ ...single, sewer_rates: { source: "City Water", gpd_per_person: 80, persons_per_bedroom: 2.5 } });
    const d = report(calc);
    expect(d.rows[0]).toMatchObject({ sewerGpd: 200, cites: ["City Water (sewer design flow rates)"] });
    expect(calc.steps.find(s => s.label === "Sewer rates")?.detail).toContain("City Water: 80 gpd per person × 2.5 persons per bedroom = 200 gpd per bedroom");
    expect(d.table.footerNotes.join(" ")).not.toContain("12VAC5-610-670");
  });

  it("names both factors when only the occupancy is overridden and respects a given flat flow", () => {
    const calc = run({ ...single, sewer_rates: { source: "City Water", persons_per_bedroom: 3 } });
    expect(report(calc).rows[0]).toMatchObject({ sewerGpd: 225, cites: [expect.stringContaining("12VAC5-610-670"), expect.stringContaining("City Water")] });
    expect(report(calc).table.footerNotes.join(" ")).toMatch(/75 gpd per person .*12VAC5-610-670.*3 persons per bedroom .*City Water/);
    const flat = run({ ...single, unit_types: { "1BR": { wsfu: 5.2, sewer_gpd: 160 } }, sewer_rates: { source: "City Water", gpd_per_bedroom: 250 } });
    expect(report(flat).rows[0]).toMatchObject({ sewerGpd: 160, cites: [expect.stringContaining("Given")] });
    expect(flat.steps.some(s => s.label === "Sewer rates")).toBe(false);
  });

  it("withholds both service recommendations when some fixture units are missing", () => {
    const calc = run({ ...single, unit_mix: { "1BR": 1, "2BR": 1 } });
    expect(report(calc).water).toMatchObject({ meter: null, service: null });
    expect(report(calc).table.footerNotes.join(" ")).toContain("Missing fixture units");
  });

  it("takes the utility's sewer rates, peak factor and meter schedule, and cites them", () => {
    const r = run({
      ...SMALL_MULTIFAMILY,
      sewer_rates: { source: "Example utility design standards, Table 2", gpd_per_bedroom: 200, uses: { clubhouse: { gpd: 5, per: "person" } } },
      amenities: [{ kind: "clubhouse", persons: 60, wsfu: 16 }],
      peak_factor: 3,
      meter_schedule: [{ size: '1"', size_in: 1, max_gpm: 40 }, { size: '1-1/2"', size_in: 1.5, max_gpm: 80 }],
      meter_schedule_source: "Example utility meter schedule",
    });
    // 68 bedrooms × 200 = 13,600; clubhouse 60 × 5 = 300.
    expect(value(r, "sewer_avg_gpd")).toBe(13_900);
    expect(value(r, "sewer_peak_factor")).toBe(3);
    expect(value(r, "sewer_peak_gpd")).toBe(41_700);
    // 292.8 + 16 = 308.8 WSFU: 42.1 + 8.8 / 25 × 1.3 = 42.56 gpm, over the utility's 40 gpm 1 in. meter.
    expect(value(r, "peak_gpm")).toBe(42.6);
    expect(value(r, "meter_size")).toBe('1-1/2"');
    // 42.558 gpm in 1-1/2 in. type K is 7.93 ft/s, inside 8: the service matches the meter.
    expect(value(r, "service_size")).toBe('1-1/2"');
    const texts = r.citations.map((c) => c.text);
    expect(texts).toEqual(expect.arrayContaining(["Example utility design standards, Table 2 (sewer design flow rates)", "Example utility meter schedule (as given)", "Peak factor: 3, the utility's, as given"]));
    expect(texts.some((t) => t.startsWith("12VAC5-610"))).toBe(false);
  });

  it("an unbounded Harmon factor for a larger population", () => {
    const r = run({ unit_mix: { "2BR": 1000 }, unit_types: { "2BR": { wsfu: 8.4 } } });
    // 1,000 × 2 × 150 = 300,000 gpd; P = 4,000: 1 + 14 / (4 + 2) = 3.333.
    expect(value(r, "sewer_avg_gpd")).toBe(300_000);
    expect(value(r, "sewer_peak_factor")).toBe(3.33);
    expect(value(r, "sewer_peak_gpd")).toBe(1_000_000);
    // 8,400 WSFU is far past Curve C's last point (400): the peak is held and the run says so.
    expect(report(r).water.beyondCurve).toBe(true);
    expect(report(r).water).toMatchObject({ meter: null, service: null });
    expect(report(r).table.footerNotes.join(" ")).toContain("Demand exceeds the curve");
    expect(r.issues.some((i) => i.severity === "warning" && /past the last point of Curve C: apartment houses \(400 WSFU\)/.test(i.message))).toBe(true);
  });

  it("a firm's Appendix E import replaces the curve", () => {
    const r = run({ unit_mix: { "2BR": 1000 }, unit_types: { "2BR": { wsfu: 8.4 } }, curve: "ipc_e_tank", firm_curve_points: [{ wsfu: 0, gpm: 0 }, { wsfu: 10_000, gpm: 300 }], firm_curve_note: "test points" });
    expect(value(r, "peak_gpm")).toBe(252);
    // Past the 2 in. displacement meter's 160 gpm: the utility's compound or turbine schedule is needed.
    expect(errors(r)).toEqual([expect.stringMatching(/over the largest meter in the schedule \(2", 160 gpm\)\. Give the utility's compound or turbine meter schedule/)]);
  });
});

describe("what it refuses or warns about", () => {
  it("rejects a missing selected space instead of offering a partial demand", () => {
    const r = run({ space_ids: ["missing"] });
    expect(errors(r)).toEqual([expect.stringContaining("Selected space missing")]);
    expect(r.values).toEqual([]);
  });

  it("a unit type with no fixture units names the template to add", () => {
    const r = run({ unit_mix: { "2BR": 10 } });
    expect(errors(r)).toEqual([expect.stringMatching(/^Unit type 2BR: no water fixture units\. .*load template UNIT-2BR .*IPC Table E103\.3\(2\), is not in the code library/)]);
    // Sewer still computes: 10 × 2 × 150.
    expect(value(r, "sewer_avg_gpd")).toBe(3000);
  });

  it("an unknown fixture designator and a unit type whose bedrooms aren't in its name", () => {
    const r = run({ unit_mix: { Penthouse: 2 }, unit_types: { Penthouse: { fixtures: { "XX-9": 1 } } } });
    expect(errors(r)).toEqual([expect.stringMatching(/no fixture units for connection type "XX-9"/), expect.stringMatching(/Unit type Penthouse: its bedrooms aren't in its name/)]);
  });

  it("nothing to count", () => {
    expect(builtinCalcRegistry().run({ calc: "plumbing.service_demand", inputs: { unit_mix: {} }, model: EMPTY })).toEqual(expect.objectContaining({ ok: true }));
    const r = run({ unit_mix: {} });
    expect(errors(r)).toEqual([expect.stringMatching(/^Give unit_mix/)]);
  });
});

describe("reading unit types and amenities from names", () => {
  it.each([
    ["1BR", 1],
    ["Unit 2BR-A", 2],
    ["3 Bedroom", 3],
    ["two bedroom", 2],
    ["Studio 104", "studio"],
    ["Efficiency", "studio"],
    ["Corridor", null],
  ] as const)("%s → %s", (name, bedrooms) => {
    expect(bedroomsOfUnitType(name)).toBe(bedrooms);
  });

  it("maps spaces to unit types and amenities", () => {
    expect(unitTypeOfSpace("Unit 2BR")).toBe("2BR");
    expect(unitTypeOfSpace("Studio")).toBe("Studio");
    expect(amenityKindOfSpace("Pool Deck")).toBe("pool");
    expect(amenityKindOfSpace("Clubhouse")).toBe("clubhouse");
    expect(amenityKindOfSpace("Fitness Center")).toBe("fitness");
    expect(amenityKindOfSpace("Retail A")).toBe("retail");
    expect(amenityKindOfSpace("Corridor")).toBeNull();
  });
});
