// SPDX-License-Identifier: Apache-2.0
import type { SiteDesignCondition } from "@permitzip/bim-kernel";
import { convert } from "@permitzip/bim-units";

// ASHRAE moist-air charts use zero enthalpy at 0 °F dry air in IP units
// and 0 °C in SI. The 32 °F shift is specific to the chart convention.
// Energy differences and ordinary unit conversions have no such offset.
const DRY_AIR_ZERO_BTU_LB = 0.24 * 32;

export function moistAirKJPerKg(btuPerLb: number): number {
  return convert(btuPerLb - DRY_AIR_ZERO_BTU_LB, "Btu/lb", "kJ/kg");
}

export function moistAirBtuPerLb(kJPerKg: number): number {
  return convert(kJPerKg, "kJ/kg", "Btu/lb") + DRY_AIR_ZERO_BTU_LB;
}

export type DesignHumidity =
  | { readonly kind: "enthalpy"; readonly kJPerKg: number }
  | { readonly kind: "dew_point" | "wet_bulb"; readonly tempC: number }
  | { readonly kind: "relative_humidity"; readonly fraction: number };

/** Select the controlling site datum once, even if the station supplies several coincident values. */
export function designHumidity(c: SiteDesignCondition): DesignHumidity | undefined {
  if (c.basis === "peak_enthalpy" && c.enthalpyKJPerKg !== undefined) return { kind: "enthalpy", kJPerKg: c.enthalpyKJPerKg };
  if (c.basis === "peak_dew_point" && c.dewPointC !== undefined) return { kind: "dew_point", tempC: c.dewPointC };
  if (c.wetBulbC !== undefined) return { kind: "wet_bulb", tempC: c.wetBulbC };
  if (c.dewPointC !== undefined) return { kind: "dew_point", tempC: c.dewPointC };
  if (c.enthalpyKJPerKg !== undefined) return { kind: "enthalpy", kJPerKg: c.enthalpyKJPerKg };
  if (c.relativeHumidity !== undefined) return { kind: "relative_humidity", fraction: c.relativeHumidity };
  return undefined;
}
