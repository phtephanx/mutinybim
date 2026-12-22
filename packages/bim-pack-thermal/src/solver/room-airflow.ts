// SPDX-License-Identifier: Apache-2.0

import type { ThermalAirflowBasis } from "./types";

/**
 * A room's design supply airflow, from the room's own load.
 *
 *   airflow = room sensible load / (air density × specific heat × supply air difference)
 *
 * The room's own load is its envelope, sun, people, lights, equipment and
 * infiltration. The outdoor air a unit brings in is not part of it: that air
 * is cooled or heated at the coil before it reaches the room. Counting it here
 * would raise every room's airflow, and an airflow that reads too high makes
 * the ASHRAE 62.1 multiple-zone check ask for too little outdoor air.
 *
 * The airflow is the largest of the cooling airflow, the heating airflow and
 * the room's design outdoor air.
 *
 * Method: ASHRAE Handbook—Fundamentals, nonresidential cooling and heating
 * load calculations. Needs licensed review.
 */

/** Room air less supply air in cooling, K: 20 °F, a 75 °F room with 55 °F supply air. */
export const DEFAULT_COOLING_SUPPLY_DELTA_T_C = 11.1;
/** Supply air less room air in heating, K: 34 °F, a 70 °F room with 104 °F supply air. */
export const DEFAULT_HEATING_SUPPLY_DELTA_T_C = 18.9;

const CP_AIR_J_PER_KG_K = 1006;

export interface RoomAirflowInput {
  /** The room's peak sensible cooling load without outdoor air, W. */
  readonly roomCoolingSensibleW: number;
  /** The room's peak heat loss without outdoor air, W. */
  readonly roomHeatingW: number;
  /** The room's design outdoor air, m³/s. */
  readonly outdoorAirM3PerS: number;
  readonly airDensityKgPerM3: number;
  readonly roomCoolingTempC: number;
  readonly roomHeatingTempC: number;
  /** Room air less supply air in cooling, K. Default 11.1 K (20 °F). */
  readonly coolingSupplyDeltaTC?: number;
  /** Supply air less room air in heating, K. Default 18.9 K (34 °F). */
  readonly heatingSupplyDeltaTC?: number;
}

const positiveOr = (value: number | undefined, fallback: number): number =>
  value !== undefined && Number.isFinite(value) && value > 0 ? value : fallback;

/** The room's design supply airflow, m³/s, with what set it and the supply air it assumes. */
export function roomSupplyAirflow(input: RoomAirflowInput): { readonly m3PerS: number; readonly basis: ThermalAirflowBasis } {
  const coolingSupplyDeltaTC = positiveOr(input.coolingSupplyDeltaTC, DEFAULT_COOLING_SUPPLY_DELTA_T_C);
  const heatingSupplyDeltaTC = positiveOr(input.heatingSupplyDeltaTC, DEFAULT_HEATING_SUPPLY_DELTA_T_C);
  const roomCoolingSensibleW = Math.max(0, input.roomCoolingSensibleW);
  const roomHeatingW = Math.max(0, input.roomHeatingW);
  const wattsPerM3PerSPerK = input.airDensityKgPerM3 * CP_AIR_J_PER_KG_K;
  const coolingM3PerS = roomCoolingSensibleW / (wattsPerM3PerSPerK * coolingSupplyDeltaTC);
  const heatingM3PerS = roomHeatingW / (wattsPerM3PerSPerK * heatingSupplyDeltaTC);
  const ventilationM3PerS = Math.max(0, input.outdoorAirM3PerS);
  const m3PerS = Math.max(coolingM3PerS, heatingM3PerS, ventilationM3PerS);
  return {
    m3PerS,
    basis: {
      governedBy: m3PerS === coolingM3PerS ? "cooling" : m3PerS === heatingM3PerS ? "heating" : "ventilation",
      roomCoolingSensibleW,
      roomHeatingW,
      coolingM3PerS,
      heatingM3PerS,
      ventilationM3PerS,
      coolingSupplyDeltaTC,
      heatingSupplyDeltaTC,
      coolingSupplyTempC: input.roomCoolingTempC - coolingSupplyDeltaTC,
      heatingSupplyTempC: input.roomHeatingTempC + heatingSupplyDeltaTC,
    },
  };
}
