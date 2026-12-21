// SPDX-License-Identifier: Apache-2.0
import { z } from "zod";
import { defineCalc, methodCite, type CalcValue } from "@permitzip/bim-calc";
import { convert } from "@permitzip/bim-units";

const source = z.string().trim().min(1).max(500);
const fraction = z.number().min(0).max(1);
const nonnegative = z.number().nonnegative();
const roomInput = z.object({
  space: source.describe("Room id or mark."),
  basis: source.describe("Source of the air properties, balanced airflow and design conditions."),
  indoor_c: z.number().gt(-273.15),
  outdoor_c: z.number().gt(-273.15),
  surfaces: z.array(z.object({
    assembly: source.describe("Assembly id and source of its U-value."),
    net_area_m2: z.number().positive().describe("Net exposed area, excluding openings entered separately."),
    u_w_m2k: nonnegative,
  }).strict()).min(1).max(1000),
  air_capacity_j_m3k: z.number().positive().describe("Volumetric sensible heat capacity at the specified air conditions."),
  infiltration_m3_s: nonnegative.describe("Unrecovered leakage, separate from outdoor air."),
  outdoor_air_m3_s: nonnegative,
  erv_effectiveness: fraction.describe("Balanced sensible recovery at this duty, before bypass."),
  defrost_bypass_fraction: fraction.describe("Fraction of time the ERV bypasses recovery at unchanged airflow."),
}).strict();

const dutyInput = z.object({
  basis: source.describe("Equipment selection and operating conditions for this duty."),
  heating_w: nonnegative.describe("Required gross coil heat output, without fan heat credit."),
  cop: z.number().positive().describe("Gross heating COP at this operating point, excluding supply fan power."),
  fan_w: nonnegative.describe("Coincident supply fan power, counted exactly once."),
}).strict();

function heating(input: z.infer<typeof roomInput>) {
  const delta = Math.max(0, input.indoor_c - input.outdoor_c);
  const envelope = input.surfaces.reduce((sum, s) => sum + s.net_area_m2 * s.u_w_m2k, 0) * delta;
  const infiltration = input.infiltration_m3_s * input.air_capacity_j_m3k * delta;
  const ventilation = input.outdoor_air_m3_s * input.air_capacity_j_m3k * delta;
  const recovery = input.erv_effectiveness * (1 - input.defrost_bypass_fraction);
  const remaining = ventilation * (1 - recovery);
  return { envelope, infiltration, ventilation, recovered: ventilation * recovery, remaining, total: envelope + infiltration + remaining };
}

const finite = (values: Record<string, number>) => Object.values(values).every(Number.isFinite);
const loss = [methodCite("Steady sensible heat balance", "Sum of net area × U × positive indoor-outdoor temperature difference, plus separate leakage and balanced ventilation losses")];
const erv = [methodCite("Balanced ERV with full bypass during defrost", "Effective sensible recovery = effectiveness × (1 − bypass time fraction), constant outdoor airflow")];
const electric = [methodCite("Gross heating COP at selected duty", "Gross coil output / gross COP + separate supply fan input. No auxiliary heat or fan heat credit.")];

export const spaceHeating = defineCalc({
  id: "mech.space_heating_load", version: "1.0.0", domain: "mechanical",
  title: "Space heating load at one outdoor condition",
  summary: "Sensible envelope, infiltration and balanced outdoor air heating with ERV defrost bypass. Explicit net areas and air properties. No gains, latent load, warm-up or equipment selection.",
  codeFamily: null, needsModel: false,
  input: roomInput.refine((v) => finite(heating(v)), { message: "Check the units. The resulting heat loss exceeds the numeric range." }),
  example: {
    space: "Station 0 day room", basis: "Synthetic winter exercise", indoor_c: 20, outdoor_c: -10,
    surfaces: [{ assembly: "Exercise wall A", net_area_m2: 20, u_w_m2k: 0.5 }],
    air_capacity_j_m3k: 1200, infiltration_m3_s: 0.01, outdoor_air_m3_s: 0.05, erv_effectiveness: 0.8, defrost_bypass_fraction: 0.25,
  },
  run(input) {
    const h = heating(input);
    const values: CalcValue[] = [
      { key: "envelope_w", label: "Envelope", value: h.envelope, unit: "W", cite: loss },
      { key: "infiltration_w", label: "Infiltration", value: h.infiltration, unit: "W", cite: loss },
      { key: "outdoor_air_w", label: "Outdoor air before recovery", value: h.ventilation, unit: "W", cite: loss },
      { key: "recovered_w", label: "Recovered heat", value: h.recovered, unit: "W", cite: erv },
      { key: "ventilation_w", label: "Remaining outdoor air load", value: h.remaining, unit: "W", cite: erv },
      { key: "heating_w", label: "Required sensible heating", value: h.total, unit: "W", cite: [...loss, ...erv] },
    ];
    return { values, issues: [], detail: { ...h, space: input.space, basis: input.basis, surfaces: input.surfaces },
      steps: [{ label: input.space, detail: input.basis, cite: loss }, { label: "Net outdoor air", detail: "Only the ventilation stream receives recovery credit.", cite: erv }] };
  },
});

export const heatPumpElectrical = defineCalc({
  id: "mech.heat_pump_electrical", version: "1.0.0", domain: "mechanical",
  title: "Heat pump electrical demand at one duty",
  summary: "Gross heating watts divided by operating COP, plus supply fan watts. Reports real power only. Excludes auxiliary heating and does not size electrical feeders.",
  codeFamily: null, needsModel: false,
  input: dutyInput.refine((v) => Number.isFinite(v.heating_w / v.cop + v.fan_w), { message: "Check heating watts and COP. Electrical demand exceeds the numeric range." }),
  example: { heating_w: 1380, cop: 3, fan_w: 90, basis: "Synthetic winter selection" },
  run(input) {
    const coil = input.heating_w / input.cop;
    const total = coil + input.fan_w;
    const values: CalcValue[] = [
      { key: "coil_input_w", label: "Heat pump input excluding supply fan", value: coil, unit: "W", cite: electric },
      { key: "fan_w", label: "Supply fan input", value: input.fan_w, unit: "W", cite: electric },
      { key: "electrical_kw", label: "Coincident real power", value: convert(total, "W", "kW"), unit: "kW", cite: electric },
    ];
    return { values, issues: [], steps: [{ label: "Operating point", detail: input.basis, cite: electric }], detail: { ...input, electrical_w: total } };
  },
});
