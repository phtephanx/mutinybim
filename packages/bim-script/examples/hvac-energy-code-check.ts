// SPDX-License-Identifier: Apache-2.0
/**
 * Check rooftop units against the energy code, and see what one size up brings in.
 *
 * Four units from one synthetic product line sit on a roof in climate zone 4A:
 * a 4 ton size, the same unit at 5 tons with the same options, a 7.5 ton size
 * with every option, and one that states only its nominal tons.
 *
 * 1. `PartBuilder.hvacRatings` and `PartBuilder.energyCodeData` put what the
 *    submittal states on each type. Leave out what it doesn't state.
 * 2. `mechanical.energyCodeCheck` compares each unit with a code. This example
 *    names IECC 2021 C403; without `code` it uses the project's energy code of
 *    record, and there is no default edition. See energy-code-local-amendment
 *    for another edition or a place's amendments. Each answer is required, not required or unknown, with the section, the input
 *    and whether the product provides it. A missing input is never a pass.
 * 3. The report's tables go on a sheet: provisions by unit, the open items,
 *    and the values to type into COMcheck by hand.
 *
 * The 5 ton unit passes 54,000 Btu/h, so it needs an economizer, relief air
 * and demand control ventilation that the 4 ton one doesn't. The check rule
 * `energy-code-option-missing` warns about it too, once the project records its
 * energy code and the site states its climate zone.
 *
 * Every number is synthetic. For review by a licensed professional against the
 * locally adopted, amended code.
 *
 * Run it: `npm run example -- hvac-energy-code-check`.
 */
import { building, defineScript, documents, equipment, mechanical, parts, units, type EnergyCodeData, type HvacRatings } from "@permitzip/bim-script";

const ft = units.ft;
const inch = units.in;
const mm = units.mm;
// An isolated area, away from the building and other Showcase demos.
const at = (x: number, y: number) => ({ x: ft(2600 + x), y: ft(1500 + y) });

interface Size { readonly mark: string; readonly type: string; readonly ratings?: HvacRatings; readonly code?: EnergyCodeData; readonly nominalTons?: number }
const COMMON: EnergyCodeData = { equipmentClass: "packaged_air_conditioner", zoning: "single_zone", fanVolumeControl: "constant", automaticStart: true, setbackControl: true, outdoorDamperMotorized: true, outdoorDamperLeakage: 4 };
const SIZES: readonly Size[] = [
  { mark: "RTU-E1", type: "4 ton (synthetic)", ratings: { heating: "gas", coolingBtuh: 48_000, heatingBtuh: 64_000, airflowCfm: 1_600, outdoorAirCfm: 150, seer2: 14, eer: 11.5, afue: 81 }, code: { ...COMMON, economizer: "none", modulatingOutdoorDamper: false, exhaustAirCfm: 0, fanMotorHp: 1 } },
  { mark: "RTU-E2", type: "5 ton (synthetic)", ratings: { heating: "gas", coolingBtuh: 60_000, heatingBtuh: 64_000, airflowCfm: 2_000, outdoorAirCfm: 190, seer2: 14, eer: 11.5, afue: 81 }, code: { ...COMMON, economizer: "none", modulatingOutdoorDamper: false, exhaustAirCfm: 0, fanMotorHp: 1.5 } },
  {
    mark: "RTU-E3", type: "7.5 ton, all options (synthetic)",
    ratings: { heating: "gas", coolingBtuh: 88_000, heatingBtuh: 120_000, airflowCfm: 3_000, outdoorAirCfm: 290, eer: 11.2, afue: 81 },
    code: {
      ...COMMON, ieer: 15, economizer: "air", economizerHighLimit: "fixed_dry_bulb", economizerHighLimitF: 65, economizerRelief: "barometric", economizerFaultDetection: true, modulatingOutdoorDamper: true, demandControlVentilation: true,
      exhaustAirCfm: 2_700, exhaustDamperMotorized: false, exhaustDamperLeakage: 20, fanMotorHp: 3, fanVolumeControl: "single_zone_variable", fanLowSpeedPct: 60, fanLowPowerPct: 30,
    },
  },
  { mark: "RTU-E4", type: "5 ton, nominal size only (synthetic)", nominalTons: 5 },
];

export default defineScript({
  kind: "layout",
  notes: { publicNote: "Check four synthetic rooftop units against IECC 2021 C403 and print the result, the open items and the values to type into COMcheck." },
  reads: { all: true, calc: ["mech.energy_code_check"] },
  parameters: {
    climate_zone: { type: "text", label: "Climate zone", default: "4A" },
    stories: { type: "number", label: "Stories above grade", default: 1 },
  },
  run(ctx, { climate_zone, stories }) {
    const level = building.level(ctx, { name: "Energy code roof", elevation: ft(14) });
    const marks = SIZES.map((size, i) => {
      const rtu = parts.part("Packaged rooftop unit", { type: size.type, category: "mechanical_equipment" });
      rtu.box({ length: inch(84), width: inch(48), height: inch(42) });
      if (size.ratings) rtu.hvacRatings(size.ratings);
      if (size.code) rtu.energyCodeData(size.code);
      if (size.nominalTons) {
        rtu.param("cooling_tons", { kind: "number", label: "Nominal cooling", unit: "tons", value: size.nominalTons });
        rtu.param("supply_cfm", { kind: "number", label: "Supply airflow", unit: "cfm", value: 2_000 });
      }
      const typeId = `example.energy-code-${size.mark.toLowerCase()}`;
      ctx.edit({ type: "save_part_types", label: `${size.mark} type`, types: [{ typeId, definition: rtu.build() }] });
      equipment.place(ctx, { level, type: typeId, at: at(i * 14, 0), mark: size.mark });
      return size.mark;
    });

    const report = mechanical.energyCodeCheck(ctx, { units: marks, code: "iecc_2021", climateZone: climate_zone, occupancy: "all_other", storiesAboveGrade: stories, ventilationHoursPerYear: 4_000 });
    if (!report.ok || !report.tables) throw new Error(report.issues.map((i) => i.message).join(" "));
    ctx.report("Climate zone", report.climateZoneNote);
    ctx.report("Economizer by unit", report.units.map((u) => { const c = u.checks.find((x) => x.id === "economizer"); return { unit: u.label, requirement: c?.requirement, provided: c?.provided, section: c?.section, reason: c?.reason }; }));
    ctx.report("Open items", report.openItems.map((o) => `${o.unit}: ${o.provision}, ${o.requirement}`));
    ctx.report("Over all units", report.overall.map((o) => `${o.label}: ${o.provided}. ${o.reason}`));
    ctx.report("Not checked", report.notChecked);

    // The three tables, one under the other. View names are unique in a model, so a second check needs names of its own.
    const sheet = documents.sheet(ctx, { number: "M-EC1", name: "HVAC ENERGY CODE CHECK" });
    let top = 30;
    for (const table of [report.tables.requirements, report.tables.openItems, report.tables.comcheck]) {
      const view = documents.staticTable(ctx, { ...table, name: `${table.name}, RTU-E units` });
      const size = documents.printedSize(ctx, view);
      documents.place(ctx, sheet, view, { x: mm(40 + size.widthMm / 2), y: mm(top + size.heightMm / 2) });
      top += size.heightMm + 18;
    }
    const open = report.openItems.filter((o) => o.requirement === "required").length;
    ctx.label(`${marks.length} units: ${open} required provisions not on the product data`);
  },
});
