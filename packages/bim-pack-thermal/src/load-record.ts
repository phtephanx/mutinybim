// SPDX-License-Identifier: Apache-2.0

import { bagChannel, setBagChannel, setBagMeasure, type LoadPointElement, type QuantityBag, type TypedCustomChannel } from "@permitzip/bim-kernel";
import { measure, measureIn } from "@permitzip/bim-units";

/**
 * How a room's saved load record says where its supply airflow came from.
 *
 * Records saved before the airflow rule changed counted the outdoor air's load
 * in the room airflow. They hold no room load, so they can be told apart: a
 * reader marks them out of date and never feeds them to a ventilation check.
 */
export const THERMAL_AIRFLOW_CHANNELS = {
  /** The room's peak sensible cooling load without outdoor air. */
  roomCoolingSensible: { name: "hvac.room_cooling_sensible", kind: "thermal_power", unit: "W", add: "sum" },
  /** The room's peak heat loss without outdoor air. */
  roomHeating: { name: "hvac.room_heating", kind: "thermal_power", unit: "W", add: "sum" },
  /** Assumed room air less supply air in cooling. */
  coolingSupplyDeltaT: { name: "hvac.cooling_supply_delta_t", kind: "temperature_delta", unit: "K", add: "none" },
  /** Assumed supply air less room air in heating. */
  heatingSupplyDeltaT: { name: "hvac.heating_supply_delta_t", kind: "temperature_delta", unit: "K", add: "none" },
} as const satisfies Readonly<Record<string, TypedCustomChannel>>;

export interface SavedAirflowBasis {
  readonly roomCoolingSensibleW: number;
  readonly roomHeatingW: number;
  readonly coolingSupplyDeltaTC: number;
  readonly heatingSupplyDeltaTC: number;
}

const roundTo = (v: number, step: number): number => Math.round(v * step) / step;

/** Custom entries hold at most one million of the stated unit. Keep both coil and room loads whole. */
export function setThermalPower(bag: QuantityBag, channel: TypedCustomChannel, watts: number): QuantityBag {
  const power = measure("thermal_power", watts, "W");
  return Math.abs(watts) <= 1_000_000 ? setBagChannel(bag, channel, power) : setBagMeasure(bag, channel.name, power, "kW", channel.add);
}

/** Adds how the airflow was sized to a room's load record. */
export function setAirflowBasis(bag: QuantityBag, basis: SavedAirflowBasis): QuantityBag {
  const watts = (w: number) => Math.max(0, roundTo(w, 100));
  const kelvin = (k: number) => measure("temperature_delta", roundTo(k, 10_000), "K");
  let out = setThermalPower(bag, THERMAL_AIRFLOW_CHANNELS.roomCoolingSensible, watts(basis.roomCoolingSensibleW));
  out = setThermalPower(out, THERMAL_AIRFLOW_CHANNELS.roomHeating, watts(basis.roomHeatingW));
  out = setBagChannel(out, THERMAL_AIRFLOW_CHANNELS.coolingSupplyDeltaT, kelvin(basis.coolingSupplyDeltaTC));
  return setBagChannel(out, THERMAL_AIRFLOW_CHANNELS.heatingSupplyDeltaT, kelvin(basis.heatingSupplyDeltaTC));
}

/**
 * Sources whose airflow comes from the room load rule and is saved with how it
 * was sized: the reference engine and the loads panel. Their airflow could
 * count the outdoor air's load before the rule changed. EnergyPlus zone sizing
 * never did, so its records stay current, and a typed airflow is the author's
 * own.
 */
const ROOM_LOAD_SOURCES = ["thermal:ashrae_design_day_reference:", "thermal:ashrae-design-day:", "thermal-loads:"] as const;

type SavedLoad = Partial<Pick<LoadPointElement, "basis" | "source" | "values">>;

const fromRoomLoad = (load: SavedLoad): boolean => {
  const source = load.basis === "calc" ? load.source : undefined;
  return source?.kind === "calc" && ROOM_LOAD_SOURCES.some((prefix) => source.ref.startsWith(prefix));
};

/**
 * How a saved airflow was sized, or `null` when the record does not say. An
 * edit merges values, so a record EnergyPlus wrote over a reference result
 * still holds the old channels: they are not the basis of its airflow.
 */
export function savedAirflowBasis(load: SavedLoad): SavedAirflowBasis | null {
  if (!fromRoomLoad(load)) return null;
  const bag = load.values;
  const cooling = bagChannel(bag, THERMAL_AIRFLOW_CHANNELS.roomCoolingSensible);
  const heating = bagChannel(bag, THERMAL_AIRFLOW_CHANNELS.roomHeating);
  const coolingDelta = bagChannel(bag, THERMAL_AIRFLOW_CHANNELS.coolingSupplyDeltaT);
  const heatingDelta = bagChannel(bag, THERMAL_AIRFLOW_CHANNELS.heatingSupplyDeltaT);
  if (!cooling || !heating || !coolingDelta || !heatingDelta) return null;
  if (cooling.value < 0 || heating.value < 0 || coolingDelta.value <= 0 || heatingDelta.value <= 0) return null;
  return {
    roomCoolingSensibleW: measureIn(cooling, "W"),
    roomHeatingW: measureIn(heating, "W"),
    coolingSupplyDeltaTC: measureIn(coolingDelta, "K"),
    heatingSupplyDeltaTC: measureIn(heatingDelta, "K"),
  };
}

/** True when a saved room airflow could count the outdoor air's load, so it must be calculated again. */
export function savedAirflowIsOutOfDate(load: SavedLoad): boolean {
  return fromRoomLoad(load) && savedAirflowBasis(load) === null;
}

/** "2 of 7 room airflows are out of date. …": what to tell a person, and what to do next. */
export function outOfDateAirflowMessage(outOfDate: number, rooms: number): string {
  return `${outOfDate} of ${rooms} room airflow${rooms === 1 ? "" : "s"} ${outOfDate === 1 ? "is" : "are"} out of date: saved by an earlier version that could count the outdoor air load in room airflow. Run the design-day loads again and save them.`;
}
