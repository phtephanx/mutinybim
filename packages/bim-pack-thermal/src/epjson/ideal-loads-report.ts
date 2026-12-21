// SPDX-License-Identifier: Apache-2.0

/**
 * The time series an ideal-loads design-day run reports so its latent and
 * outdoor-air loads are read from EnergyPlus, never estimated.
 *
 * `ZoneHVAC:IdealLoadsAirSystem` reports its ideal cooling coil ("Supply Air")
 * separately from the load it takes out of the room ("Zone") and the load of
 * bringing outdoor air to the room condition ("Outdoor Air"). The coil rates
 * are the room load plus the outdoor-air load, sensible and latent: the same
 * coil-side load the analytical design-day path reports.
 *
 * The latent rate is a load only when the system holds the room at a design
 * humidity (`dehumidification_control_type: "Humidistat"`). Under the
 * EnergyPlus default (a constant sensible heat ratio) it is the sensible rate
 * times a fixed factor, which is not a solved latent load.
 */
export const IDEAL_LOADS_REPORT_VARIABLES = {
  coilSensibleCooling: "Zone Ideal Loads Supply Air Sensible Cooling Rate",
  coilLatentCooling: "Zone Ideal Loads Supply Air Latent Cooling Rate",
  outdoorAirSensibleCooling: "Zone Ideal Loads Outdoor Air Sensible Cooling Rate",
  outdoorAirLatentCooling: "Zone Ideal Loads Outdoor Air Latent Cooling Rate",
  outdoorAirFlow: "Zone Ideal Loads Outdoor Air Standard Density Volume Flow Rate",
  coilHeating: "Zone Ideal Loads Supply Air Total Heating Rate",
} as const;

export type IdealLoadsReportVariable = keyof typeof IDEAL_LOADS_REPORT_VARIABLES;

/** Design indoor relative humidity the ideal-loads systems dehumidify to when a run does not set one (50 %). */
export const DEFAULT_INDOOR_DESIGN_RELATIVE_HUMIDITY = 0.5;

export const INDOOR_DESIGN_RH_DEHUMIDIFY_SCHEDULE = "IndoorDesignRh_Dehumidify";
export const INDOOR_DESIGN_RH_HUMIDIFY_SCHEDULE = "IndoorDesignRh_Humidify";

/** `ZoneHVAC:IdealLoadsAirSystem` name for a compiled zone. */
export function idealLoadsSystemName(zoneName: string): string {
  return `IdealLoads_${zoneName}`;
}

/** `Output:Variable` objects for every ideal-loads system, at each timestep. */
export function idealLoadsReportOutputVariables(): Record<string, Record<string, unknown>> {
  const out: Record<string, Record<string, unknown>> = {};
  Object.values(IDEAL_LOADS_REPORT_VARIABLES).forEach((variableName, i) => {
    out[`IdealLoadsReport ${i + 1}`] = { key_value: "*", variable_name: variableName, reporting_frequency: "Timestep" };
  });
  return out;
}
