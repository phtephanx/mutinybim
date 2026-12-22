// SPDX-License-Identifier: Apache-2.0

import type { ElementId } from "@permitzip/bim-kernel";
import { convert } from "@permitzip/bim-units";
import { coolingCapacityAt, topCoolingStage, type CoolingCapacityTables, type CoolingMode } from "../epjson/cooling-capacity-table";
import { BTUH_TO_W } from "../epjson/hvac-product-data";
import { known } from "../epjson/known";
import {
  HVAC_COOLING_COIL_VARIABLES,
  HVAC_FAN_VARIABLE,
  HVAC_HEATING_VARIABLE,
  HVAC_NODE_VARIABLES,
  HVAC_REHEAT_VARIABLES,
  HVAC_RETURN_VARIABLES,
  HVAC_STAGE_VARIABLES,
  HVAC_ZONE_VARIABLES,
  type HvacReportSystem,
  type HvacStateName,
} from "../epjson/hvac-report";
import { readEsoSeries, type EsoSeries } from "./eso-series";

/**
 * A packaged unit's coil-side results from a design-day run: the coil load
 * EnergyPlus solved at its peak, the published capacity at those entering
 * conditions, the air state at each node and the hours a zone missed its
 * setpoint. Every number is one EnergyPlus reported or the published table
 * gives; anything else is `null` with a reason in `unavailable`.
 */

export interface HvacAirState {
  readonly dryBulbC: number;
  readonly wetBulbC: number;
  readonly humidityRatio: number;
  /** Standard-density airflow. */
  readonly airflowM3PerS: number;
}

export interface HvacCoilCapacity {
  readonly stage: number;
  readonly grossTotalW: number;
  readonly grossSensibleW: number;
  readonly grossLatentW: number;
}

export interface HvacCoolingResult {
  readonly designDay: string;
  readonly at: string;
  /** Gross loads on the cooling coil at the timestep with the largest total. The fan's heat is in them. */
  readonly coilTotalW: number;
  readonly coilSensibleW: number;
  readonly coilLatentW: number;
  readonly runtimeFraction: number;
  /** Highest stage running, and its share of the timestep against the stage below. Null for a coil without stages. */
  readonly stage: number | null;
  readonly stageFraction: number | null;
  readonly fanW: number;
  readonly compressorW: number;
  readonly outdoorDryBulbC: number | null;
  /** The top stage's published capacity at its airflow and the entering conditions above. */
  readonly available: HvacCoilCapacity | null;
  /** Coil total over available total, both in the mix of modes the coil ran. Near 1 the unit is flat out. */
  readonly loadFraction: number | null;
  readonly states: Readonly<Partial<Record<HvacStateName, HvacAirState>>>;
}

/** How the reheat coil ran over the simulated design days, from EnergyPlus's mode and mode ratio. */
export interface HvacDehumidificationResult {
  readonly setpointRhPct: number;
  /** Compressor hours in each mode. */
  readonly hours: Readonly<Partial<Record<CoolingMode, number>>>;
  /** At the unit's cooling peak: the mode blended with normal cooling, and its share. */
  readonly atPeak: { readonly mode: CoolingMode; readonly share: number } | null;
  /** Largest heat the reheat coil put back into the air. */
  readonly peakReheatW: number;
}

export interface HvacHeatingResult {
  readonly designDay: string;
  readonly at: string;
  /** Heating coil plus supplemental heat. */
  readonly coilW: number;
  readonly supplementalW: number | null;
  readonly states: Readonly<Partial<Record<HvacStateName, HvacAirState>>>;
}

export interface HvacZoneResult {
  readonly zoneName: string;
  /** Hours over the simulated design days outside the setpoint by more than EnergyPlus's 0.2 °C tolerance. */
  readonly coolingUnmetHours: number | null;
  readonly heatingUnmetHours: number | null;
  /** At the unit's cooling peak. */
  readonly dryBulbC: number | null;
  readonly relativeHumidityPct: number | null;
  /** Highest humidity while the cooling coil ran. Null when it never ran. */
  readonly maxRelativeHumidityPct: number | null;
}

/** A ceiling plenum at the unit's cooling peak: what the return air gains between the rooms and the unit. */
export interface HvacReturnPlenumResult {
  readonly spaceId: ElementId;
  readonly zoneName: string;
  readonly roomZoneNames: readonly string[];
  readonly airDryBulbC: number | null;
  /** The rooms' air, weighted by their return airflow. */
  readonly roomsDryBulbC: number | null;
  readonly leavingDryBulbC: number | null;
  /** Sensible heat the return air picks up above the room air, from the lights and the plenum. Negative when the plenum cools it. */
  readonly heatPickupW: number | null;
}

export interface HvacSystemResult {
  readonly equipmentId: ElementId;
  readonly equipmentMark: string;
  readonly airLoopName: string;
  readonly cooling: HvacCoolingResult | null;
  readonly heating: HvacHeatingResult | null;
  /** Null for a unit with no dehumidification mode in the simulation. */
  readonly dehumidification: HvacDehumidificationResult | null;
  readonly zones: readonly HvacZoneResult[];
  /** Empty when the return air passes through no plenum. */
  readonly returnPlenums: readonly HvacReturnPlenumResult[];
  /** One entry per value that is `null` or absent, and why. */
  readonly unavailable: readonly { readonly field: string; readonly reason: string }[];
}

/** A series holds one value per timestep (`readEsoSeries`). */
const sample = (series: Float64Array, i: number): number => known(series[i], "a reported timestep");
const r = (v: number, digits: number): number => {
  const f = 10 ** digits;
  const out = Math.round(v * f) / f;
  return Object.is(out, -0) ? 0 : out;
};
/** Specific heats of dry air and water vapor, J/(kg·K) (ASHRAE Fundamentals Ch. 1). */
const CP_DRY_AIR = 1006;
const CP_VAPOR = 1860;
const F = (c: number): number => convert(c, "degC", "degF");
const W = (btuh: number): number => r(btuh * BTUH_TO_W, 1);

/** Published top-stage capacity at the coil's own entering air, in the mix of modes it ran: `share` of the hour in `mode`, the rest in normal cooling. */
function availableCapacity(tables: CoolingCapacityTables, entering: Pick<HvacAirState, "dryBulbC" | "wetBulbC">, outdoorDryBulbC: number, ran: { readonly mode: CoolingMode; readonly share: number }): HvacCoilCapacity | string {
  const top = topCoolingStage(tables);
  const at = { airflowCfm: top.airflowCfm, edbF: F(entering.dryBulbC), ewbF: F(entering.wetBulbC), odbF: F(outdoorDryBulbC) };
  const normal = coolingCapacityAt(top, at);
  if (!normal.ok) return normal.reason;
  const table = ran.mode === "cooling" ? undefined : top.modes[ran.mode];
  if (ran.mode !== "cooling" && !table) return `No published capacity for ${ran.mode} at stage ${top.stage}.`;
  const drying = table ? coolingCapacityAt(table, at) : normal;
  if (!drying.ok) return drying.reason;
  const mix = (of: "grossTotalBtuh" | "grossSensibleBtuh" | "grossLatentBtuh"): number => W(normal[of] * (1 - ran.share) + drying[of] * ran.share);
  return { stage: top.stage, grossTotalW: mix("grossTotalBtuh"), grossSensibleW: mix("grossSensibleBtuh"), grossLatentW: mix("grossLatentBtuh") };
}

function readSystem(system: HvacReportSystem, eso: EsoSeries): HvacSystemResult {
  const unavailable: { field: string; reason: string }[] = [];
  const step = (i: number) => known(eso.timesteps[i], "a reported timestep");
  const series = (field: string, key: string, variable: string): Float64Array | null => {
    const got = eso.get(key, variable);
    if ("values" in got) return got.values;
    unavailable.push({ field, reason: got.problem });
    return null;
  };
  const nodes = new Map<HvacStateName, Record<keyof HvacAirState, Float64Array>>();
  for (const [name, node] of Object.entries(system.nodes) as [HvacStateName, string][]) {
    const got = Object.entries(HVAC_NODE_VARIABLES).map(([k, v]) => [k, series(`states.${name}.${k}`, node, v)] as const);
    if (got.every(([, v]) => v !== null)) nodes.set(name, Object.fromEntries(got) as Record<keyof HvacAirState, Float64Array>);
  }
  const statesAt = (i: number): Partial<Record<HvacStateName, HvacAirState>> =>
    Object.fromEntries(
      [...nodes].map(([name, s]) => [name, { dryBulbC: r(sample(s.dryBulbC, i), 2), wetBulbC: r(sample(s.wetBulbC, i), 2), humidityRatio: r(sample(s.humidityRatio, i), 6), airflowM3PerS: r(sample(s.airflowM3PerS, i), 5) }]),
    );
  const peakOf = (values: Float64Array): number => {
    let best = -1;
    for (let i = 0; i < values.length; i++) if (sample(values, i) > (best < 0 ? 0 : sample(values, best))) best = i;
    return best;
  };

  const coil = Object.fromEntries(
    Object.entries(HVAC_COOLING_COIL_VARIABLES).map(([k, v]) => [k, series(`cooling.${k}`, system.coolingCoilName, v)]),
  ) as Record<keyof typeof HVAC_COOLING_COIL_VARIABLES, Float64Array | null>;
  const fan = series("cooling.fanW", system.fanName, HVAC_FAN_VARIABLE);
  const modes = system.dehumidification?.modes ?? [];
  const [mode, ratio, recovered] = system.dehumidification
    ? (["mode", "ratio", "recoveredW"] as const).map((k) => series(`dehumidification.${k}`, system.coolingCoilName, HVAC_REHEAT_VARIABLES[k]))
    : [];
  /** The mode at one timestep and its share; normal cooling fills the rest. Alternative 1 is subcooling when the unit has it; a unit with one mode gives it as both. */
  const ranAt = (i: number): { readonly mode: CoolingMode; readonly share: number } | null => {
    if (!system.dehumidification) return { mode: "cooling", share: 1 };
    if (!mode || !ratio) return null;
    const v = sample(mode, i);
    return v < 2 ? { mode: "cooling", share: 1 } : { mode: known(v < 3 ? modes[0] : modes[modes.length - 1], "the dehumidification mode"), share: sample(ratio, i) };
  };
  let cooling: HvacCoolingResult | null = null;
  let peak = -1;
  if (coil.totalW && coil.sensibleW && coil.latentW && coil.runtimeFraction && coil.electricW && fan) {
    peak = peakOf(coil.totalW);
    if (peak < 0) unavailable.push({ field: "cooling", reason: "The cooling coil never ran on the simulated design days." });
    else {
      const states = statesAt(peak);
      const condenser = system.condenserNode ? series("cooling.outdoorDryBulbC", system.condenserNode, HVAC_NODE_VARIABLES.dryBulbC) : null;
      // Use the actual operating point for table limits, before rounding the displayed states.
      const entering = nodes.get("coilEntering");
      const outdoor = system.condenserNode ? condenser : nodes.get("outdoorAir")?.dryBulbC;
      const outdoorDryBulbC = outdoor ? sample(outdoor, peak) : null;
      if (outdoorDryBulbC === null && !system.condenserNode) unavailable.push({ field: "cooling.outdoorDryBulbC", reason: "The unit has no outdoor-air or condenser node to read." });
      let available: HvacCoilCapacity | null = null;
      const ran = ranAt(peak);
      const capacity = !system.coolingTables
        ? "The part type has no published capacity table (PartBuilder.coolingCapacityTables), so there is no real capacity to compare with."
        : !entering || outdoorDryBulbC === null
          ? "The coil entering or outdoor condition was not reported."
          : !ran
            ? "EnergyPlus did not report the reheat coil's mode, so its capacity at the peak is not known."
            : availableCapacity(system.coolingTables, { dryBulbC: sample(entering.dryBulbC, peak), wetBulbC: sample(entering.wetBulbC, peak) }, outdoorDryBulbC, ran);
      if (typeof capacity === "string") unavailable.push({ field: "cooling.available", reason: capacity });
      else available = capacity;
      let stage: number | null = null;
      let stageFraction: number | null = null;
      const stages = system.simulatedStages;
      if (stages?.length === 1) {
        stage = stages[0] ?? null;
        stageFraction = r(sample(coil.runtimeFraction, peak), 4);
      } else if (stages) {
        const [level, cycling, speed] = (["level", "cycling", "speed"] as const).map((k) => series(`cooling.stage.${k}`, system.unitarySystemName, HVAC_STAGE_VARIABLES[k]));
        if (level && cycling && speed) {
          stage = sample(level, peak);
          stageFraction = r(stage > 1 ? sample(speed, peak) : sample(cycling, peak), 4);
        }
      }
      cooling = {
        designDay: step(peak).environment,
        at: step(peak).at,
        coilTotalW: r(sample(coil.totalW, peak), 1),
        coilSensibleW: r(sample(coil.sensibleW, peak), 1),
        coilLatentW: r(sample(coil.latentW, peak), 1),
        runtimeFraction: r(sample(coil.runtimeFraction, peak), 4),
        stage,
        stageFraction,
        fanW: r(sample(fan, peak), 1),
        compressorW: r(sample(coil.electricW, peak), 1),
        outdoorDryBulbC: outdoorDryBulbC === null ? null : r(outdoorDryBulbC, 2),
        available,
        loadFraction: available ? r(sample(coil.totalW, peak) / available.grossTotalW, 4) : null,
        states,
      };
    }
  }

  let dehumidification: HvacDehumidificationResult | null = null;
  if (system.dehumidification) {
    const { setpointRhPct } = system.dehumidification;
    const total = coil.totalW;
    if (mode && ratio && recovered && coil.runtimeFraction && total) {
      const hours: Partial<Record<CoolingMode, number>> = Object.fromEntries((["cooling", ...modes] as const).map((m) => [m, 0]));
      let peakReheatW = 0;
      coil.runtimeFraction.forEach((run, i) => {
        // EnergyPlus 26.1 keeps this coil's last runtime after it stops: only a timestep with cooling counts.
        if (run <= 0 || sample(total, i) <= 0) return;
        const h = run * step(i).hours;
        const ran = known(ranAt(i), "the reheat coil's mode");
        hours[ran.mode] = (hours[ran.mode] ?? 0) + h * ran.share;
        if (ran.mode === "cooling") return;
        hours.cooling = (hours.cooling ?? 0) + h * (1 - ran.share);
        peakReheatW = Math.max(peakReheatW, sample(recovered, i));
      });
      dehumidification = {
        setpointRhPct,
        hours: Object.fromEntries(Object.entries(hours).map(([m, h]) => [m, r(h, 2)])),
        atPeak: peak >= 0 ? ranAt(peak) : null,
        peakReheatW: r(peakReheatW, 1),
      };
    }
  }

  let heating: HvacHeatingResult | null = null;
  if (!system.heatingCoilName) unavailable.push({ field: "heating", reason: "The unit has no heating coil." });
  else {
    const main = series("heating.coilW", system.heatingCoilName, HVAC_HEATING_VARIABLE);
    const supp = system.supplementalHeatingCoilName ? series("heating.supplementalW", system.supplementalHeatingCoilName, HVAC_HEATING_VARIABLE) : undefined;
    if (main && supp !== null) {
      const total = supp ? main.map((v, i) => v + sample(supp, i)) : main;
      const i = peakOf(total);
      if (i < 0) unavailable.push({ field: "heating", reason: "The heating coil never ran on the simulated design days." });
      else heating = { designDay: step(i).environment, at: step(i).at, coilW: r(sample(total, i), 1), supplementalW: supp ? r(sample(supp, i), 1) : null, states: statesAt(i) };
    }
  }

  const maxWhileCooling = (zoneName: string): number | null => {
    const got = eso.get(zoneName, HVAC_ZONE_VARIABLES.relativeHumidityPct);
    if (!("values" in got) || !coil.totalW) return null;
    const total = coil.totalW;
    const during = [...got.values].filter((_, i) => sample(total, i) > 0);
    return during.length > 0 ? r(Math.max(...during), 2) : null;
  };
  const zones = system.zoneNames.map((zoneName): HvacZoneResult => {
    const sum = (field: string, variable: string): number | null => {
      const v = series(`zones.${zoneName}.${field}`, zoneName, variable);
      return v ? r(v.reduce((a, b) => a + b, 0), 2) : null;
    };
    const at = (field: string, variable: string): number | null => {
      const v = series(`zones.${zoneName}.${field}`, zoneName, variable);
      return v && peak >= 0 ? r(sample(v, peak), 2) : null;
    };
    return {
      zoneName,
      coolingUnmetHours: sum("coolingUnmetHours", HVAC_ZONE_VARIABLES.coolingUnmet),
      heatingUnmetHours: sum("heatingUnmetHours", HVAC_ZONE_VARIABLES.heatingUnmet),
      dryBulbC: at("dryBulbC", HVAC_ZONE_VARIABLES.dryBulbC),
      relativeHumidityPct: at("relativeHumidityPct", HVAC_ZONE_VARIABLES.relativeHumidityPct),
      maxRelativeHumidityPct: maxWhileCooling(zoneName),
    };
  });
  const returnPlenums = (system.returnPlenums ?? []).map((p): HvacReturnPlenumResult => {
    const at = (field: string, key: string, variable: string): number | null => {
      const v = series(`returnPlenums.${p.zoneName}.${field}`, key, variable);
      return v && peak >= 0 ? sample(v, peak) : null;
    };
    const air = at("airDryBulbC", p.zoneName, HVAC_ZONE_VARIABLES.dryBulbC);
    const leaving = at("leavingDryBulbC", p.outletNode, HVAC_RETURN_VARIABLES.dryBulbC);
    const humidityRatio = at("heatPickupW", p.outletNode, HVAC_RETURN_VARIABLES.humidityRatio);
    const mass = at("heatPickupW", p.outletNode, HVAC_RETURN_VARIABLES.massKgPerS);
    const rooms = p.rooms.map((z) => ({
      massKgPerS: at("roomsDryBulbC", z.returnNode, HVAC_RETURN_VARIABLES.massKgPerS),
      dryBulbC: at("roomsDryBulbC", z.zoneName, HVAC_ZONE_VARIABLES.dryBulbC),
    }));
    const flow = rooms.reduce((sum, z) => sum + (z.massKgPerS ?? 0), 0);
    const known = rooms.every((z) => z.massKgPerS !== null && z.massKgPerS >= 0 && z.dryBulbC !== null) && flow > 0;
    const fromRooms = known ? rooms.reduce((sum, z) => sum + (z.massKgPerS ?? 0) * (z.dryBulbC ?? 0), 0) / flow : null;
    // This compiled plenum has only the named inlets and one outlet. Allow
    // output rounding, never infer an inlet or use a negative flow as a credit.
    const balanced = mass !== null && mass > 0 && Math.abs(mass - flow) <= 1e-6 * Math.max(flow, mass);
    const heatPickupW = fromRooms !== null && leaving !== null && humidityRatio !== null && humidityRatio >= 0 && balanced
      ? r(mass * (CP_DRY_AIR + CP_VAPOR * humidityRatio) * (leaving - fromRooms), 1)
      : null;
    if (peak >= 0 && heatPickupW === null && mass !== null && humidityRatio !== null && leaving !== null &&
        rooms.every((z) => z.massKgPerS !== null && z.dryBulbC !== null)) {
      unavailable.push({ field: `returnPlenums.${p.zoneName}.heatPickupW`, reason: "Check the return humidity ratio and flow directions. The room flows must sum to a positive plenum outlet flow at the cooling peak." });
    }
    return {
      spaceId: p.plenumSpaceId,
      zoneName: p.zoneName,
      roomZoneNames: p.rooms.map((z) => z.zoneName),
      airDryBulbC: air === null ? null : r(air, 2),
      roomsDryBulbC: fromRooms === null ? null : r(fromRooms, 2),
      leavingDryBulbC: leaving === null ? null : r(leaving, 2),
      heatPickupW,
    };
  });
  return { equipmentId: system.equipmentId, equipmentMark: system.equipmentMark, airLoopName: system.airLoopName, cooling, heating, dehumidification, zones, returnPlenums, unavailable };
}

/** Coil-side results for every reported unit. With no usable output file, each unit says so and holds no numbers. */
export function readHvacSystemResults(systems: readonly HvacReportSystem[], esoText: string | undefined): readonly HvacSystemResult[] {
  if (systems.length === 0) return [];
  const eso = esoText && esoText.trim() ? readEsoSeries(esoText) : { problem: "The EnergyPlus worker returned no time series (eplusout.eso). Update the thermal worker, or raise its time-series size limit." };
  if ("problem" in eso) {
    return systems.map((s) => ({
      equipmentId: s.equipmentId,
      equipmentMark: s.equipmentMark,
      airLoopName: s.airLoopName,
      cooling: null,
      heating: null,
      dehumidification: null,
      zones: s.zoneNames.map((zoneName) => ({ zoneName, coolingUnmetHours: null, heatingUnmetHours: null, dryBulbC: null, relativeHumidityPct: null, maxRelativeHumidityPct: null })),
      returnPlenums: (s.returnPlenums ?? []).map((p) => ({ spaceId: p.plenumSpaceId, zoneName: p.zoneName, roomZoneNames: p.rooms.map((z) => z.zoneName), airDryBulbC: null, roomsDryBulbC: null, leavingDryBulbC: null, heatPickupW: null })),
      unavailable: [{ field: "all", reason: eso.problem }],
    }));
  }
  return systems.map((s) => readSystem(s, eso));
}
