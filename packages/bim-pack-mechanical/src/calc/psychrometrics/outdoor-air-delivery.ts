// SPDX-License-Identifier: Apache-2.0
import { z } from "zod";
import { siteOf, type ModelState } from "@permitzip/bim-kernel";
import { coolingDryBulbAtHour, coolingHumidityRatioAtTemperature, evaluateAnalyticalDesignDaySpaces, resolveDesignHumidityRatio, roomMoistureKgPerS, type EvaluateAnalyticalDesignDayOptions } from "@permitzip/bim-pack-thermal";
import type { MechanicalPackRead } from "../../agent-tools";
import { coilProcess, dryBulbFromEnthalpyAndW, mixAir, psychrometricState, type PsychrometricState } from "./engine";

const state = z.strictObject({ dryBulbC: z.number(), relativeHumidity: z.number().min(0).max(1) });
const supply = z.strictObject({
  dryAirKgPerS: z.number().positive(),
  leaving: z.union([state, z.literal("untreated")]),
});
const study = z.strictObject({
  spaceId: z.string().min(1),
  conditionId: z.string().min(1),
  destination: z.enum(["room", "return"]),
  room: state,
  primaryDryAirKgPerS: z.number().positive(),
  fanHeatW: z.number().nonnegative(),
  supply: z.union([supply, z.array(supply.extend({ hour: z.number().int() })).min(1).max(24)]),
});
export type OutdoorAirStudy = z.infer<typeof study>;

function load(sensibleW: number, latentW: number) {
  if (!Number.isFinite(sensibleW + latentW)) throw new RangeError("Check airflows and room loads.");
  return { sensibleW, latentW, totalW: sensibleW + latentW };
}

/** Positive heat and moisture must be removed. Keep negative credits visible. */
function difference(from: PsychrometricState, to: PsychrometricState, kgPerS: number) {
  const q = coilProcess(from, to, kgPerS * from.specificVolumeM3PerKg);
  return { ...load(-q.sensibleWatts, -q.latentWatts), waterKgPerS: kgPerS * (from.humidityRatioKgPerKg - to.humidityRatioKgPerKg) };
}

/**
 * One room, a recirculating primary unit and one balanced ventilation stream.
 * At steady state room air equal to the outdoor dry mass leaves the building.
 * Direct supply adds to the room's air balance. Return injection displaces
 * recirculated air upstream of the coil. The same enthalpy difference appears
 * exactly once. Fan heat is downstream of the coil. Any recovery and secondary
 * fan heat are already reflected in the specified delivery state.
 *
 * ASHRAE Fundamentals, ch. 1 (moist air) and nonresidential cooling load
 * calculations. A design-day scenario, subject to licensed review.
 */
export function outdoorAirDelivery(model: ModelState, spec: OutdoorAirStudy, boundaries?: EvaluateAnalyticalDesignDayOptions["boundaries"]) {
  return evaluate(model, study.parse(spec), boundaries);
}

function evaluate(model: ModelState, input: OutdoorAirStudy, boundaries?: EvaluateAnalyticalDesignDayOptions["boundaries"]) {
  const { spaceId, conditionId, destination, primaryDryAirKgPerS: primary, fanHeatW, supply: schedule } = input;
  const days = siteOf(model).designConditions?.filter(c => c.id === conditionId);
  const day = days?.[0];
  if (!day || days?.length !== 1 || day.season !== "summer" || day.basis === "heating_dry_bulb" ||
      ![day.wetBulbC, day.dewPointC, day.enthalpyKJPerKg, day.relativeHumidity].some(Number.isFinite)) {
    throw new RangeError("Choose one site summer design day with explicit humidity.");
  }
  const space = model.elements[spaceId];
  if (space?.kind !== "space") throw new RangeError("Choose a modeled room.");
  // Always start at the room balance. The normal ventilation allowance and
  // primary coil estimate must never be added to this independent study.
  const { barometricPa, spaces } = evaluateAnalyticalDesignDaySpaces({
    model, allowedSpaceIds: new Set([space.id]), designConditions: [day],
    ...(boundaries ? { boundaries } : {}), signedMoistureBalance: true,
    indoorCoolingTempC: input.room.dryBulbC, indoorRelativeHumidity: input.room.relativeHumidity,
    outdoorAirM3PerSForSpace: () => 0,
  });
  const hours = spaces[0]?.coolingHours;
  if (!hours?.length || spaces.length !== 1) throw new RangeError("Choose one leaf room with hourly cooling loads.");
  const byHour = Array.isArray(schedule) ? new Map(schedule.map(s => [s.hour, s])) : null;
  if (byHour && (byHour.size !== hours.length || !Array.isArray(schedule) || schedule.length !== hours.length)) {
    throw new RangeError("Supply one outdoor air state per design hour without duplicates.");
  }
  const room = psychrometricState({ ...input.room, barometricPressurePa: barometricPa });
  const designW = resolveDesignHumidityRatio(day, barometricPa, true);
  const rows = hours.map(h => {
    const stream = Array.isArray(schedule) ? byHour?.get(h.hour) : schedule;
    if (!stream) throw new RangeError("Supply the missing outdoor air state at hour " + h.hour);
    const dryBulbC = coolingDryBulbAtHour(day, h.hour);
    const humidityRatioKgPerKg = coolingHumidityRatioAtTemperature(designW, dryBulbC, barometricPa);
    const outdoor = psychrometricState({ dryBulbC, humidityRatioKgPerKg, barometricPressurePa: barometricPa });
    if (Math.abs(outdoor.humidityRatioKgPerKg - humidityRatioKgPerKg) > 1e-8) {
      throw new RangeError("Outdoor air exceeds saturation at hour " + h.hour + ". Verify the design day.");
    }
    const delivered = stream.leaving === "untreated" ? outdoor : psychrometricState({ ...stream.leaving, barometricPressurePa: barometricPa });
    const mass = stream.dryAirKgPerS;
    const direct = destination === "room";
    const recirculated = direct ? primary : primary - mass;
    if (recirculated < 0) throw new RangeError("Outdoor air into the return exceeds the primary supply at hour " + h.hour);
    const mixed = direct ? null : mixAir([
      { state: room, dryAirMassFlowKgPerS: recirculated },
      { state: delivered, dryAirMassFlowKgPerS: mass },
    ]);
    if (mixed?.condensed) throw new RangeError("Condensation at the return mixer needs a separate check at hour " + h.hour);
    const inlet = mixed?.state ?? room;
    const upstream = difference(outdoor, delivered, mass);
    const delivery = difference(delivered, room, mass);
    const spaceLoad = load(h.roomSensibleW, h.roomLatentW);
    const residual = direct ? load(spaceLoad.sensibleW + delivery.sensibleW, spaceLoad.latentW + delivery.latentW) : spaceLoad;
    const mixedLoad = direct ? load(0, 0) : difference(inlet, room, primary);
    const coil = load(residual.sensibleW + mixedLoad.sensibleW + fanHeatW, residual.latentW + mixedLoad.latentW);
    // Solve both conservation equations for the required air leaving the coil.
    // A signed heat balance alone can disguise negative humidity or saturation.
    const coilWaterKgPerS = roomMoistureKgPerS(h.roomLatentW) + delivery.waterKgPerS;
    const offW = inlet.humidityRatioKgPerKg - coilWaterKgPerS / primary;
    const offT = dryBulbFromEnthalpyAndW(inlet.enthalpyKJPerKg - coil.totalW / (1000 * primary), offW);
    const warnings: string[] = [];
    let offCoil = null;
    if (offW < 0) {
      warnings.push("Airflow too low to carry the moisture load.");
    } else if (!Number.isFinite(offT) || offT <= 0 || offT >= 100) {
      warnings.push("Required leaving temperature outside the cooling study. Check airflow.");
    } else {
      const state = psychrometricState({ dryBulbC: offT, humidityRatioKgPerKg: offW, barometricPressurePa: barometricPa });
      if (state.humidityRatioKgPerKg + 1e-9 < offW) warnings.push("Required leaving air exceeds saturation. Check airflow and humidity.");
      else offCoil = { dryBulbC: offT, humidityRatioKgPerKg: offW };
    }
    if (coilWaterKgPerS < -1e-10) warnings.push("Holding the target requires humidification. Cooling alone leaves the room drier.");
    if (coil.sensibleW < 0) warnings.push("Check heating or reheat to hold the room temperature.");
    return {
      coilWaterKgPerS, offCoil, warnings,
      hour: h.hour, spaceLoad, upstream, delivery, residual, coil,
      outdoorDryBulbC: outdoor.dryBulbC, outdoorHumidityRatio: outdoor.humidityRatioKgPerKg,
      deliveredDryBulbC: delivered.dryBulbC, deliveredHumidityRatio: delivered.humidityRatioKgPerKg,
      roomSupplyKgPerS: direct ? primary + mass : primary, exhaustKgPerS: mass, recirculatedKgPerS: recirculated,
      inletDryBulbC: inlet.dryBulbC, inletHumidityRatio: inlet.humidityRatioKgPerKg,
      netW: upstream.totalW + coil.totalW,
    };
  });
  const peak = (value: (row: typeof rows[number]) => number) =>
    rows.reduce((a, b) => value(b) > value(a) ? b : a);
  return {
    spaceId, conditionId, destination, fanHeatW, barometricPa, rows,
    coilPeak: peak(row => row.coil.totalW), upstreamPeak: peak(row => row.upstream.totalW), netPeak: peak(row => row.netW),
  };
}

export const OUTDOOR_AIR_READ: MechanicalPackRead = {
  id: "mechanical.outdoor_air_delivery",
  label: "Hourly room and return outdoor air delivery",
  run(model, input, scope) {
    if (!scope?.complete) return { refused: "Use reads.all for room boundaries, shading and design conditions." };
    const parsed = study.safeParse(input);
    if (!parsed.success) return { refused: "Give the room, summer day, air destination, dry mass flow and humidity at delivery." };
    try {
      return evaluate(model, parsed.data);
    } catch (error) {
      if (error instanceof RangeError) return { refused: error.message };
      throw error;
    }
  },
};
