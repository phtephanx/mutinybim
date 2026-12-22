// SPDX-License-Identifier: Apache-2.0
import { moistAirBtuPerLb, type DesignHumidity } from "@permitzip/bim-pack-thermal";
import { convert } from "@permitzip/bim-units";

/** Print the value the selected design-day basis actually uses. */
export function designHumidityText(input: DesignHumidity, metric: boolean, compact: boolean): string {
  if (input.kind === "enthalpy") return metric ? `${input.kJPerKg.toFixed(1)} kJ/kg` : `${moistAirBtuPerLb(input.kJPerKg).toFixed(1)} Btu/lb`;
  if (input.kind === "relative_humidity") return `${(input.fraction * 100).toFixed(1)}% RH`;
  const t = metric ? input.tempC : convert(input.tempC, "degC", "degF");
  const unit = compact ? (metric ? "°C" : "F") : (metric ? " °C" : " °F");
  const label = input.kind === "wet_bulb" ? (compact ? "WB" : "wet bulb") : (compact ? "DP" : "dew point");
  return `${t.toFixed(1)}${unit} ${label}`;
}
