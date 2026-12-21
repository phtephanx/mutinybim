// SPDX-License-Identifier: Apache-2.0
import { builtinCalcRegistry, type CalcRun } from "@permitzip/bim-calc";
import { siteOf, type Command, type ModelState } from "@permitzip/bim-kernel";
import { convert } from "@permitzip/bim-units";

/**
 * M-301: the winter heating duty of 201 Conference and the heat pump input it
 * needs, worked at seed time with the same calcs a script runs through
 * `ctx.calc` (the winter-heating-duty example). The envelope (net areas and
 * U-factors of the M-303 schedule), the leakage, the outdoor air and the
 * heating setpoint come from `mech.building_envelope_summary` over the model;
 * the outdoor temperature and the air density from the site's winter design
 * day. Only the ERV and heat pump below are PLACEHOLDER selections: the
 * Showcase's RTU-1 has neither.
 */
export const HEATING_DUTY_SPACE = "sp-201";
export const HEATING_DUTY_NOTE = "note-m301-heating-duty";
export const HEATING_DUTY_EQUIPMENT = { ervEffectiveness: 0.7, defrostBypass: 0.25, cop: 3, fanW: 90 } as const;

/** Dry air: gas constant J/(kg·K) and specific heat J/(kg·K). */
const R_AIR = 287.05;
const CP_AIR = 1006;

interface EnvelopeDetail {
  readonly assemblies: readonly { readonly category: string; readonly assemblyName: string; readonly thermalSource: string; readonly netAreaM2: number; readonly uValueSi: number }[];
  readonly spaceAssumptions: readonly { readonly spaceNumber: string; readonly spaceName: string; readonly infiltrationCfm: number; readonly totalOaCfm: number; readonly heatingSetpointF: number }[];
  readonly simulationBasis: { readonly barometricPressureKPa: number };
}

export interface ShowcaseHeatingDuty {
  readonly label: string;
  readonly outdoorC: number;
  readonly indoorC: number;
  readonly heat: CalcRun;
  readonly power: CalcRun;
}

function run(calc: string, inputs: unknown, model?: ModelState): CalcRun {
  const result = builtinCalcRegistry().run({ calc, inputs, ...(model ? { model } : {}) });
  if (!result.ok) throw new Error(`Showcase M-301: ${calc} refused: ${result.reason}`);
  return result.run;
}

const valueOf = (r: CalcRun, key: string): number => {
  const v = r.values.find((x) => x.key === key)?.value;
  if (typeof v !== "number") throw new Error(`Showcase M-301: no ${key}`);
  return v;
};

export function showcaseHeatingDuty(model: ModelState): ShowcaseHeatingDuty {
  const env = run("mech.building_envelope_summary", { space_ids: [HEATING_DUTY_SPACE], source_precision: true }, model).detail as EnvelopeDetail;
  const space = env.spaceAssumptions[0];
  const winter = siteOf(model).designConditions?.find((c) => c.season === "winter" && c.basis === "heating_dry_bulb");
  if (!space || !winter) throw new Error("Showcase M-301: 201 Conference or the winter design day is missing.");
  const indoorC = convert(space.heatingSetpointF, "degF", "degC");
  const outdoorC = winter.dryBulbC;
  // Outdoor air at the winter design day and the site's barometric pressure.
  const airCapacity = ((env.simulationBasis.barometricPressureKPa * 1000) / (R_AIR * (outdoorC + 273.15))) * CP_AIR;
  const e = HEATING_DUTY_EQUIPMENT;
  const label = `${space.spaceNumber} ${space.spaceName}`;
  const heat = run("mech.space_heating_load", {
    space: label,
    basis: `Showcase M-303 envelope and ${winter.label}; placeholder ERV`,
    indoor_c: indoorC,
    outdoor_c: outdoorC,
    // The net parent surfaces exclude openings. Assembly rows include each
    // window, door and skylight separately, including on fully glazed walls.
    surfaces: env.assemblies
      .filter((s) => s.category !== "Ground Slab" && s.netAreaM2 > 0)
      .map((s) => ({ assembly: `${s.assemblyName} (${s.thermalSource})`, net_area_m2: s.netAreaM2, u_w_m2k: s.uValueSi })),
    air_capacity_j_m3k: airCapacity,
    infiltration_m3_s: convert(space.infiltrationCfm, "cfm", "m3/s"),
    outdoor_air_m3_s: convert(space.totalOaCfm, "cfm", "m3/s"),
    erv_effectiveness: e.ervEffectiveness,
    defrost_bypass_fraction: e.defrostBypass,
  });
  const power = run("mech.heat_pump_electrical", { heating_w: valueOf(heat, "heating_w"), cop: e.cop, fan_w: e.fanW, basis: "Placeholder heat pump at the winter design day, fan separate" });
  return { label, outdoorC, indoorC, heat, power };
}

/** The M-301 note: every figure is the calcs' output for the model it is given. */
export function showcaseHeatingDutyNote(model: ModelState): Command {
  const d = showcaseHeatingDuty(model);
  const w = (key: string) => `${Math.round(valueOf(d.heat, key)).toLocaleString("en-US")} W`;
  const total = valueOf(d.heat, "heating_w");
  const e = HEATING_DUTY_EQUIPMENT;
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  return {
    type: "create_text_note", itemId: HEATING_DUTY_NOTE, ownerId: "sheet-m301", at: { x: 45, y: 72 }, width: 720, textSize: 2.8,
    paragraphs: [
      { runs: [{ bold: true, text: `WINTER ALTERNATE, ${d.label}  |  Snapshot at model creation. RTU-1 schedule unchanged.` }] },
      { runs: [{ text: `${d.indoorC.toFixed(1)}°C in, ${d.outdoorC.toFixed(1)}°C out. Envelope incl. glazing ${w("envelope_w")} + leakage ${w("infiltration_w")} + outdoor air ${w("outdoor_air_w")} less ${w("recovered_w")} recovered = ${w("heating_w")} [${Math.round(convert(total, "W", "Btu/h")).toLocaleString("en-US")} BTU/H].` }] },
      { runs: [{ text: `Assumed ERV ${pct(e.ervEffectiveness)}, ${pct(e.defrostBypass)} defrost bypass. Heat pump at gross COP ${e.cop} plus ${e.fanW} W fan draws ${valueOf(d.power, "electrical_kw").toFixed(3)} kW. No auxiliary heat.` }] },
    ],
  };
}
