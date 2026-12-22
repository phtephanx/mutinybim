// SPDX-License-Identifier: Apache-2.0
import type { SiteDesignCondition } from "@permitzip/bim-kernel";
import { designHumidity } from "@permitzip/bim-pack-thermal";
import { psychrometricState, type PsychrometricState } from "./engine";

/** Select the same controlling weather datum as the hourly study. Use the
 * full chart equations at the declared design point, including over ice.
 * A missing or physically impossible state cannot prove a coil load. */
export function designAirState(dc: SiteDesignCondition, barometricPressurePa: number): PsychrometricState | null {
  const humidity = designHumidity(dc);
  if (!humidity) return null;
  const base = { dryBulbC: dc.dryBulbC, barometricPressurePa };
  try {
    switch (humidity.kind) {
      case "wet_bulb": return psychrometricState({ ...base, wetBulbC: humidity.tempC });
      case "dew_point": return psychrometricState({ ...base, dewPointC: humidity.tempC });
      case "relative_humidity": return psychrometricState({ ...base, relativeHumidity: humidity.fraction });
      case "enthalpy": {
        const state = psychrometricState({ ...base, enthalpyKJPerKg: humidity.kJPerKg });
        // The chart clips supersaturated states. Never use a different
        // enthalpy to substantiate the condition specified by the designer.
        return Math.abs(state.enthalpyKJPerKg - humidity.kJPerKg) < 1e-8 ? state : null;
      }
    }
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
}
