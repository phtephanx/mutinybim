// SPDX-License-Identifier: Apache-2.0
import type { ElementId } from "@permitzip/bim-kernel";
import {
  HVAC_COOLING_COIL_VARIABLES,
  HVAC_ECONOMIZER_VARIABLE,
  HVAC_FAN_VARIABLE,
  HVAC_HEATING_VARIABLE,
  HVAC_NODE_HUMIDITY_VARIABLE,
  HVAC_NODE_VARIABLES,
  HVAC_REHEAT_VARIABLES,
  HVAC_SETPOINT_VARIABLES,
  HVAC_ZONE_VARIABLES,
  type HvacReportSystem,
} from "../epjson/hvac-report";
import { known } from "../epjson/known";
import type { UnitAirMode, UnitSimulationMap } from "../epjson/unit-parts";
import { runSeries, type EsoSeries, type RunSeries } from "./eso-series";

/**
 * The air leaving each section of a packaged unit, and the coil and fan duty,
 * in each mode the unit ran. Every number is one EnergyPlus reported at one
 * timestep. A value or a mode the run did not give is null with the reason.
 */

/** One value of the result, in the shape the model saves (`save_analysis_result`). */
export interface UnitAirValue {
  /** A section id, or `UNIT_ROOM_KEY`. */
  readonly key: string;
  readonly mode: UnitAirMode;
  readonly quantity: UnitAirQuantity;
  readonly value: number | null;
  readonly unit: string;
  readonly reason?: string;
}

/** The room that controls the unit. */
export const UNIT_ROOM_KEY = "room";
export const UNIT_AIR_QUANTITIES = {
  dry_bulb: { unit: "degC", digits: 2 },
  wet_bulb: { unit: "degC", digits: 2 },
  humidity_ratio: { unit: "kg/kg", digits: 6 },
  relative_humidity: { unit: "%", digits: 2 },
  airflow: { unit: "m3/s", digits: 5 },
  coil_total: { unit: "W", digits: 1 },
  coil_sensible: { unit: "W", digits: 1 },
  fan_power: { unit: "W", digits: 1 },
  /** Share of the timestep the mode ran. */
  run_share: { unit: "fraction", digits: 4 },
} as const;
export type UnitAirQuantity = keyof typeof UNIT_AIR_QUANTITIES;
const NODE_QUANTITIES = { dry_bulb: HVAC_NODE_VARIABLES.dryBulbC, wet_bulb: HVAC_NODE_VARIABLES.wetBulbC, humidity_ratio: HVAC_NODE_VARIABLES.humidityRatio, relative_humidity: HVAC_NODE_HUMIDITY_VARIABLE, airflow: HVAC_NODE_VARIABLES.airflowM3PerS } as const satisfies Partial<Record<UnitAirQuantity, string>>;

export interface UnitAirModeResult {
  readonly mode: UnitAirMode;
  /** The timestep the values are read at. Null when the mode did not run. */
  readonly at: { readonly designDay: string; readonly time: string } | null;
  /** Whether the control room was at its occupied setpoint then. Absent when the run gives no setpoints. */
  readonly occupied?: boolean;
  /** Whether the control room had reached that setpoint, within 1 °C. False through warm-up or pull-down. Absent as above. */
  readonly settled?: boolean;
  readonly reason?: string;
}

export interface UnitAirStatesResult extends Pick<UnitSimulationMap, "parts" | "notSimulated" | "mismatches"> {
  readonly equipmentId: ElementId;
  readonly equipmentMark: string;
  readonly modes: readonly UnitAirModeResult[];
  readonly values: readonly UnitAirValue[];
}

export const UNIT_AIR_MODE_LABELS: Readonly<Record<UnitAirMode, string>> = {
  cooling: "Cooling",
  subcooling: "Subcooling reheat",
  hot_gas_reheat: "Hot gas reheat",
  economizer: "Free cooling",
  heating: "Heating",
};

const DID_NOT_RUN: Readonly<Record<UnitAirMode, string>> = {
  cooling: "Normal cooling alone did not run in this simulation.",
  subcooling: "Subcooling reheat did not run in this simulation.",
  hot_gas_reheat: "Hot gas reheat did not run in this simulation.",
  economizer: "Free cooling without the compressor did not happen in this simulation.",
  heating: "The heating coil did not run in this simulation.",
};

const round = (v: number, digits: number): number => {
  const f = 10 ** digits;
  const out = Math.round(v * f) / f;
  return Object.is(out, -0) ? 0 : out;
};

function readUnit(system: HvacReportSystem & { readonly sections: UnitSimulationMap }, eso: EsoSeries): UnitAirStatesResult {
  const map = system.sections;
  type Got = { readonly values: Float64Array } | { readonly problem: string };
  const at = (got: Got, i: number): number | string => ("values" in got ? known(got.values[i], "a reported timestep") : got.problem);
  const total = eso.get(system.coolingCoilName, HVAC_COOLING_COIL_VARIABLES.totalW);
  const sensible = eso.get(system.coolingCoilName, HVAC_COOLING_COIL_VARIABLES.sensibleW);
  const runtime = eso.get(system.coolingCoilName, HVAC_COOLING_COIL_VARIABLES.runtimeFraction);
  const fan = eso.get(system.fanName, HVAC_FAN_VARIABLE);
  const heating = system.heatingCoilName ? eso.get(system.heatingCoilName, HVAC_HEATING_VARIABLE) : null;
  const supplemental = system.supplementalHeatingCoilName ? eso.get(system.supplementalHeatingCoilName, HVAC_HEATING_VARIABLE) : null;
  const economizer = map.modes.includes("economizer") ? eso.get(system.airLoopName, HVAC_ECONOMIZER_VARIABLE) : null;
  const reheat = system.dehumidification ? { mode: eso.get(system.coolingCoilName, HVAC_REHEAT_VARIABLES.mode), ratio: eso.get(system.coolingCoilName, HVAC_REHEAT_VARIABLES.ratio), recovered: eso.get(system.coolingCoilName, HVAC_REHEAT_VARIABLES.recoveredW) } : null;
  const drying = system.dehumidification?.modes ?? [];

  /** The reheat mode at a timestep and its share of the compressor's running time; null in normal cooling. */
  const dryingAt = (i: number): { readonly mode: UnitAirMode; readonly share: number } | null | string => {
    if (!reheat) return null;
    const [mode, ratio] = [at(reheat.mode, i), at(reheat.ratio, i)];
    if (typeof mode === "string") return mode;
    if (typeof ratio === "string") return ratio;
    // EnergyPlus numbers normal cooling 1 and the coil's two alternatives 2 and 3.
    return mode < 2 || ratio <= 0 ? null : { mode: known(mode < 3 ? drying[0] : drying[drying.length - 1], "the dehumidification mode"), share: ratio };
  };

  /** Watts from the unit's heating coils. */
  const heatAt = (i: number): number | string => {
    const [main, extra] = [heating ? at(heating, i) : 0, supplemental ? at(supplemental, i) : 0];
    return typeof main === "string" ? main : typeof extra === "string" ? extra : main + extra;
  };
  const outdoorAt = (i: number): number | string => (system.nodes.outdoorAir ? at(eso.get(system.nodes.outdoorAir, HVAC_NODE_VARIABLES.airflowM3PerS), i) : 0);

  /** Timesteps with the control room at its occupied setpoint: its warmest heating setpoint, or its coolest cooling one. */
  const occupiedBy = (variable: string, best: (values: readonly number[]) => number): ((i: number) => boolean) | null => {
    const got = system.controlZoneName ? eso.get(system.controlZoneName, variable) : null;
    if (!got || !("values" in got)) return null;
    // A schedule that is off holds the setpoint at 0.
    const set = [...got.values].filter((v) => v > 0);
    if (set.length === 0) return null;
    const held = best(set);
    return (i) => Math.abs((got.values[i] ?? 0) - held) < 0.05;
  };
  const occupied = { heating: occupiedBy(HVAC_SETPOINT_VARIABLES.heatingC, (v) => Math.max(...v)), cooling: occupiedBy(HVAC_SETPOINT_VARIABLES.coolingC, (v) => Math.min(...v)) };
  const occupiedIn = (mode: UnitAirMode) => (mode === "heating" ? occupied.heating : occupied.cooling);
  const roomC = system.controlZoneName ? eso.get(system.controlZoneName, HVAC_ZONE_VARIABLES.dryBulbC) : null;

  /** Within 1 °C of the setpoint, or past it: not the recovery from a night with the unit off, whose room is not a design state. */
  const settledIn = (mode: UnitAirMode, i: number): boolean => {
    const got = system.controlZoneName ? eso.get(system.controlZoneName, mode === "heating" ? HVAC_SETPOINT_VARIABLES.heatingC : HVAC_SETPOINT_VARIABLES.coolingC) : null;
    const [room, setpoint] = [roomC ? at(roomC, i) : "", got ? at(got, i) : ""];
    if (typeof room === "string" || typeof setpoint === "string") return false;
    return mode === "heating" ? room >= setpoint - 1 : room <= setpoint + 1;
  };

  /** The timestep that stands for a mode, or why there is none: the largest coil load with the room held at its occupied setpoint, else while occupied, else of all. */
  const pick = (mode: UnitAirMode): number | string => {
    let best = -1;
    let bestRank: readonly number[] = [-Infinity];
    const held = occupiedIn(mode);
    const offer = (i: number, ...load: readonly number[]): void => {
      const rank = [held?.(i) ? (settledIn(mode, i) ? 2 : 1) : 0, ...load];
      const at = rank.findIndex((v, k) => v !== bestRank[k]);
      if (at >= 0 && (rank[at] ?? 0) > (bestRank[at] ?? -Infinity)) [best, bestRank] = [i, rank];
    };
    const minimumOutdoor = mode === "economizer" ? eso.timesteps.reduce((least, _, i) => {
      const flow = outdoorAt(i);
      return typeof flow === "number" && flow > 0 ? Math.min(least, flow) : least;
    }, Infinity) : 0;
    for (let i = 0; i < eso.timesteps.length; i++) {
      const w = at(total, i);
      if (typeof w === "string") return w;
      if (mode === "heating") {
        if (!heating) return "The simulated unit has no heating coil.";
        const heat = heatAt(i);
        if (typeof heat === "string") return heat;
        // A heater runs flat out through warm-up. Of equal loads, take the room nearest its setpoint.
        const room = roomC ? at(roomC, i) : 0;
        if (heat > 0) offer(i, Number(heat.toPrecision(3)), typeof room === "number" ? room : 0);
      } else if (mode === "economizer") {
        const [open, outdoor, heat] = [economizer ? at(economizer, i) : 0, outdoorAt(i), heatAt(i)];
        if (typeof open === "string") return open;
        if (typeof outdoor === "string") return outdoor;
        if (typeof heat === "string") return heat;
        // EnergyPlus also calls the economizer on at the minimum damper position and while a heating coil runs. Neither is free cooling.
        if (open >= 1 && w <= 0 && heat <= 0 && outdoor > minimumOutdoor * 1.01) offer(i, outdoor);
      } else if (w > 0) {
        const dry = dryingAt(i);
        if (typeof dry === "string") return dry;
        if (mode === "cooling") {
          if (!dry) offer(i, w);
        } else if (dry?.mode === mode) {
          // The timestep nearest to this mode alone, then the largest load.
          offer(i, round(dry.share, 3), w);
        }
      }
    }
    return best < 0 ? DID_NOT_RUN[mode] : best;
  };

  const values: UnitAirValue[] = [];
  const modes: UnitAirModeResult[] = [];
  const coolingSection = map.parts.find((p) => p.objectName === system.coolingCoilName)?.sectionId ?? null;
  const fanSection = map.parts.find((p) => p.objectName === system.fanName)?.sectionId ?? null;
  const reheatSection = map.parts.find((p) => p.sectionId !== null && p.objectType === "Coil:Cooling:DX:CurveFit:OperatingMode")?.sectionId ?? null;
  const heaters = ([[system.heatingCoilName, heating], [system.supplementalHeatingCoilName, supplemental]] as const).flatMap(([name, got]) => {
    const sectionId = map.parts.find((p) => p.objectName === name)?.sectionId;
    return got && sectionId ? [{ sectionId, got }] : [];
  });

  for (const mode of map.modes) {
    const i = pick(mode);
    const add = (key: string, quantity: UnitAirQuantity, value: number | string): void => {
      const { unit, digits } = UNIT_AIR_QUANTITIES[quantity];
      values.push(typeof value === "number" && Number.isFinite(value) ? { key, mode, quantity, value: round(value, digits), unit } : { key, mode, quantity, value: null, unit, reason: typeof value === "string" ? value : "EnergyPlus did not report a number." });
    };
    const read = (got: Got): number | string => (typeof i === "string" ? i : at(got, i));
    if (typeof i === "string") modes.push({ mode, at: null, reason: i });
    else {
      const step = known(eso.timesteps[i], "a reported timestep");
      const held = occupiedIn(mode);
      modes.push({ mode, at: { designDay: step.environment, time: step.at }, ...(held ? { occupied: held(i), settled: held(i) && settledIn(mode, i) } : {}) });
    }
    for (const point of map.points) {
      const blocked = point.except?.[mode] ?? point.reason ?? null;
      for (const [quantity, variable] of Object.entries(NODE_QUANTITIES) as [keyof typeof NODE_QUANTITIES, string][]) {
        add(point.sectionId, quantity, typeof i === "string" ? i : (blocked ?? (point.node ? read(eso.get(point.node, variable)) : "EnergyPlus reports no air here.")));
      }
    }
    if (system.controlZoneName) {
      add(UNIT_ROOM_KEY, "dry_bulb", read(eso.get(system.controlZoneName, HVAC_ZONE_VARIABLES.dryBulbC)));
      add(UNIT_ROOM_KEY, "relative_humidity", read(eso.get(system.controlZoneName, HVAC_ZONE_VARIABLES.relativeHumidityPct)));
    }
    if (fanSection) add(fanSection, "fan_power", read(fan));
    const dry = typeof i === "string" ? i : dryingAt(i);
    if (mode === "heating") {
      for (const { sectionId, got } of heaters) add(sectionId, "coil_total", read(got));
    } else if (mode !== "economizer" && coolingSection) {
      // With the reheat coil on, these are the cooling and reheat coils together: total cooling less the heat put back.
      const key = mode === "cooling" ? coolingSection : (reheatSection ?? coolingSection);
      add(key, "coil_total", read(total));
      add(key, "coil_sensible", read(sensible));
      const ran = read(runtime);
      add(key, "run_share", typeof ran === "string" ? ran : mode === "cooling" ? ran : typeof dry === "string" ? dry : ran * (dry?.share ?? 0));
    }
  }
  return { equipmentId: system.equipmentId, equipmentMark: system.equipmentMark, parts: map.parts, notSimulated: map.notSimulated, mismatches: map.mismatches, modes, values };
}

/** Air states by section and mode for every reported unit whose part has sections. With no usable output file, every value is null with that reason. */
export function readUnitAirStates(systems: readonly HvacReportSystem[], run: RunSeries): readonly UnitAirStatesResult[] {
  const withSections = systems.flatMap((s) => (s.sections ? [{ ...s, sections: s.sections }] : []));
  if (withSections.length === 0) return [];
  const eso = runSeries(run);
  return withSections.map((s) => readUnit(s, "problem" in eso ? { timesteps: [{ environment: "", at: "", hours: 0 }], get: () => eso } : eso));
}
