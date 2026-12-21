// SPDX-License-Identifier: Apache-2.0
/**
 * Water and sewer demand for a utility service-availability letter, from a
 * small multifamily floor: eight dwelling units drawn as spaces (Unit 1BR,
 * Unit 2BR, Unit 3BR), a pool and a clubhouse. plumbing.serviceDemand reads
 * the unit mix from the spaces (each row says which spaces it came from) and
 * each unit's fixture units from the project's typical-unit load templates,
 * then reports:
 *
 * - water: total WSFU, peak gpm on ASHRAE Curve C (apartments), average-day
 *   gpd, the meter (AWWA C700 maximum flows) and the service line (8 ft/s);
 * - sewer: average gpd by bedroom and use (12VAC5-610-670 Table 5.1:
 *   150 gpd per bedroom, 10 gpd per swimmer), the Harmon peak factor and the
 *   peak flow.
 *
 * Every rate is a default with its citation: give `sewerRates`, `meterSchedule`
 * or `peakFactor` to use the serving utility's own, which govern. The table on
 * the sheet is marked PRELIMINARY, FOR COORDINATION ONLY: a licensed engineer
 * reviews it before it goes to a utility.
 *
 * The templates' fixture units are illustrative: use the firm's adopted
 * private-use values (the code's table, IPC Table E103.3(2), is not in the
 * code library).
 *
 * npm run example -- utility-demand-letter
 */
import { building, defineScript, documents, plumbing, units } from "@permitzip/bim-script";

const { ft } = units;
// Plan in feet, clear of anything else in the model.
const at = (x: number, y: number) => ({ x: ft(3000 + x), y: ft(3000 + y) });
const rect = (x: number, y: number, w: number, h: number) => [at(x, y), at(x + w, y), at(x + w, y + h), at(x, y + h)];

// One typical unit's water fixtures (fixture units each, cold and total), by bathrooms.
const unitTemplate = (key: string, name: string, baths: number) => ({
  key,
  name,
  items: [
    { label: "Water closet, tank", count: baths, service: "cold_water" as const, values: { wsfu_cold: 2.2, wsfu_total: 2.2 } },
    { label: "Lavatory", count: baths, service: "cold_water" as const, values: { wsfu_cold: 0.7, wsfu_total: 1.0 } },
    { label: "Kitchen sink", service: "cold_water" as const, values: { wsfu_cold: 1.5, wsfu_total: 2.0 } },
  ],
});

// Eight units along a corridor: four 1BR, three 2BR, one 3BR.
const UNITS: ReadonlyArray<readonly [string, string, number]> = [
  ["101", "Unit 1BR", 25],
  ["102", "Unit 1BR", 25],
  ["103", "Unit 1BR", 25],
  ["104", "Unit 1BR", 25],
  ["105", "Unit 2BR", 32],
  ["106", "Unit 2BR", 32],
  ["107", "Unit 2BR", 32],
  ["108", "Unit 3BR", 40],
];

export default defineScript({
  kind: "layout",
  reads: { all: true },
  parameters: {},
  run(ctx) {
    ctx.label("Utility demand summary for a service-availability letter");
    ctx.note({ publicNote: "Preliminary water and sewer demand for the utility's service-availability letter, for coordination; a licensed engineer reviews it before it is sent." });
    const level = ctx.model.levels()[0]?.id ?? building.level(ctx, { name: "Level 1", elevation: ft(0) });

    building.loadTemplate(ctx, unitTemplate("P801-1BR", "P-801 One bedroom", 1));
    building.loadTemplate(ctx, unitTemplate("P801-2BR", "P-801 Two bedrooms", 2));
    building.loadTemplate(ctx, unitTemplate("P801-3BR", "P-801 Three bedrooms", 2));

    const spaceIds: string[] = [];
    let x = 0;
    for (const [number, name, width] of UNITS) {
      spaceIds.push(building.space(ctx, { level, number: "P801-" + number, name, outline: rect(x, 0, width, 30) }));
      x += width;
    }
    spaceIds.push(building.space(ctx, { level, number: "P801-120", name: "Pool", outline: rect(0, 40, 60, 30), occupants: 30 }));
    spaceIds.push(building.space(ctx, { level, number: "P801-121", name: "Clubhouse", outline: rect(60, 40, 40, 30) }));

    const sheet = documents.sheet(ctx, { number: "P-801", name: "UTILITY DEMAND SUMMARY", discipline: "plumbing" });
    // No unitMix: the unit mix comes from the spaces. The pool and clubhouse are given, so their spaces aren't counted twice.
    const demand = plumbing.serviceDemand(ctx, {
      spaceIds,
      unitTypes: {
        "1BR": { templateKey: "P801-1BR" },
        "2BR": { templateKey: "P801-2BR" },
        "3BR": { templateKey: "P801-3BR" },
      },
      amenities: [
        { kind: "pool", label: "Pool", persons: 30, fixtures: { HB: 1 } },
        { kind: "clubhouse", label: "Clubhouse", fixtures: { "WC-FT": 2, LAV: 2, SK1: 1 } },
      ],
      table: { sheet, at: { x: units.mm(300), y: units.mm(200) } },
    });

    ctx.report("Utility demand", {
      units: demand.dwellingUnits,
      bedrooms: demand.bedrooms,
      unitMix: demand.rows.map((r) => `${r.label}: ${r.count} (${r.source})`),
      totalWsfu: demand.water.totalWsfu,
      peakGpm: demand.water.peakGpm,
      averageDayGpd: demand.water.averageDayGpd,
      meter: demand.water.meter?.size ?? null,
      service: demand.water.service?.size ?? null,
      sewerAverageGpd: demand.sewer.averageGpd,
      sewerPeakFactor: demand.sewer.peakFactor,
      sewerPeakGpd: demand.sewer.peakGpd,
    });
    ctx.report("Notes and citations", { notes: demand.notes, citations: demand.citations, issues: demand.issues.map((i) => `${i.severity}: ${i.message}`) });
  },
});
