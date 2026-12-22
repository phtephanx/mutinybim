// SPDX-License-Identifier: Apache-2.0

/**
 * The cooling load on one unit, at the unit's own peak hour.
 *
 * Rooms peak at different hours: an east room in the morning, a west room late
 * in the afternoon. Adding each room's own peak gives a load the unit never
 * sees. Here every room on the unit is added at the same design day and hour,
 * then the stated outdoor air and supply fan heat go on top. Without a
 * verified model path this is a hypothetical load scenario only. It does
 * not certify the capacity of any installed unit.
 *
 * Method: ASHRAE Handbook—Fundamentals, nonresidential cooling and heating
 * load calculations (block load). Needs licensed review.
 */

/** One room at one design day and hour. */
export interface RoomCoolingHour {
  readonly conditionId: string;
  /** Solar hour, 0 to 24. */
  readonly hour: number;
  /** The room's own sensible load, without outdoor air, W. Negative when the room loses heat. */
  readonly roomSensibleW: number;
  readonly roomLatentW: number;
  /** What a cubic meter of outdoor air adds at the coil: watts per m³/s. */
  readonly outdoorAirSensibleJPerM3: number;
  readonly outdoorAirLatentJPerM3: number;
}

export interface UnitPeakRoom {
  readonly supplyAirflowM3PerS: number;
  readonly coolingHours: readonly RoomCoolingHour[];
  /** A load someone entered for the room. It counts in full at every hour. */
  readonly enteredLoad?: { readonly sensibleW: number; readonly latentW: number };
  /** True when the entered load stands in for the worked one instead of adding to it. */
  readonly enteredOnly?: boolean;
}

export interface UnitCoolingPeak {
  readonly conditionId: string;
  readonly hour: number;
  readonly roomSensibleW: number;
  readonly roomLatentW: number;
  /** The outdoor air's load at the coil, after any energy recovery. */
  readonly outdoorAirSensibleW: number;
  readonly outdoorAirLatentW: number;
  readonly fanHeatW: number;
  readonly sensibleW: number;
  readonly latentW: number;
  readonly totalW: number;
}

/** Fan total pressure and overall efficiency used when the unit gives none: the same figures its EnergyPlus export uses. */
export const DEFAULT_SUPPLY_FAN = { pressureRisePa: 600, totalEfficiency: 0.62 } as const;

/** Heat a supply fan adds to its air, W, with the motor in the airstream: airflow × total pressure ÷ overall efficiency. */
export function supplyFanHeatW(airflowM3PerS: number, pressureRisePa: number, totalEfficiency: number): number {
  return (airflowM3PerS * pressureRisePa) / totalEfficiency;
}

/** The largest coincident hour. A partial day or an invalid air state cannot establish a peak. */
export function unitCoolingPeak(input: {
  readonly rooms: readonly UnitPeakRoom[];
  /** Outdoor air the unit brings in, m³/s. */
  readonly outdoorAirM3PerS: number;
  readonly fanHeatW: number;
  /** Share of the outdoor air's load an energy recovery device takes off before the coil, 0 to 1. */
  readonly recovery?: { readonly sensible: number; readonly latent: number };
}): UnitCoolingPeak | null {
  const { rooms, outdoorAirM3PerS, fanHeatW } = input;
  if (!rooms.length || !Number.isFinite(fanHeatW) || fanHeatW < 0 || !Number.isFinite(outdoorAirM3PerS) || outdoorAirM3PerS < 0) return null;
  if (input.recovery && ![input.recovery.sensible, input.recovery.latent].every((v) => Number.isFinite(v) && v >= 0 && v <= 1)) return null;
  const left = { sensible: 1 - (input.recovery?.sensible ?? 0), latent: 1 - (input.recovery?.latent ?? 0) };
  const supply = rooms.reduce((sum, r) => sum + r.supplyAirflowM3PerS, 0);
  // Never invent equal airflow shares for an unknown return mix.
  if (outdoorAirM3PerS > 0 && (!Number.isFinite(supply) || supply <= 0)) return null;

  interface Hour { conditionId: string; hour: number; roomSensibleW: number; roomLatentW: number; sensibleJPerM3: number; latentJPerM3: number }
  const hours = new Map<string, Hour>();
  for (const room of rooms) {
    if (!room.coolingHours.length || (room.enteredOnly && !room.enteredLoad)) return null;
    if (room.enteredLoad && ![room.enteredLoad.sensibleW, room.enteredLoad.latentW].every(Number.isFinite)) return null;
    if (outdoorAirM3PerS > 0 && !(room.supplyAirflowM3PerS >= 0)) return null;
    const share = outdoorAirM3PerS > 0 ? room.supplyAirflowM3PerS / supply : 0;
    const seen = new Set<string>();
    for (const h of room.coolingHours) {
      const key = `${h.conditionId}\u0000${h.hour}`;
      if (!h.conditionId || !Number.isFinite(h.hour) || h.hour < 0 || h.hour > 24 || seen.has(key)) return null;
      if (!room.enteredOnly && ![h.roomSensibleW, h.roomLatentW].every(Number.isFinite)) return null;
      if (share > 0 && ![h.outdoorAirSensibleJPerM3, h.outdoorAirLatentJPerM3].every(Number.isFinite)) return null;
      seen.add(key);
      let at = hours.get(key);
      if (!at && room !== rooms[0]) return null;
      if (!at) hours.set(key, (at = { conditionId: h.conditionId, hour: h.hour, roomSensibleW: 0, roomLatentW: 0, sensibleJPerM3: 0, latentJPerM3: 0 }));
      at.roomSensibleW += (room.enteredLoad?.sensibleW ?? 0) + (room.enteredOnly ? 0 : h.roomSensibleW);
      at.roomLatentW += (room.enteredLoad?.latentW ?? 0) + (room.enteredOnly ? 0 : h.roomLatentW);
      if (share > 0) {
        at.sensibleJPerM3 += share * h.outdoorAirSensibleJPerM3;
        at.latentJPerM3 += share * h.outdoorAirLatentJPerM3;
      }
    }
    if (seen.size !== hours.size) return null;
  }

  let peak: UnitCoolingPeak | null = null;
  for (const h of hours.values()) {
    const outdoorAirSensibleW = h.sensibleJPerM3 * outdoorAirM3PerS * left.sensible;
    const outdoorAirLatentW = h.latentJPerM3 * outdoorAirM3PerS * left.latent;
    const sensibleW = Math.max(0, h.roomSensibleW + outdoorAirSensibleW + fanHeatW);
    const latentW = h.roomLatentW + outdoorAirLatentW;
    const totalW = sensibleW + latentW;
    if (!Number.isFinite(totalW)) return null;
    if (peak && totalW <= peak.totalW) continue;
    peak = { conditionId: h.conditionId, hour: h.hour, roomSensibleW: h.roomSensibleW, roomLatentW: h.roomLatentW, outdoorAirSensibleW, outdoorAirLatentW, fanHeatW, sensibleW, latentW, totalW };
  }
  return peak;
}
