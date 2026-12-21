// SPDX-License-Identifier: Apache-2.0

import type { PackParameterSet } from "@permitzip/bim-kernel";
import { LOSS_COEFFICIENT_KEY, PRESSURE_DROP_AIRFLOW_KEY, PRESSURE_DROP_KEY } from "../routing/part-pressure";

/**
 * The air pressure drop of a part on a duct system, as parameters any air
 * terminal, duct accessory or piece of mechanical equipment takes without
 * its type declaring them: `mechanical.pressure_drop` with the airflow it is
 * rated at (`mechanical.pressure_drop_airflow`), or
 * `mechanical.loss_coefficient`. The duct pressure report counts the value
 * where the air passes through the part or a path ends on it
 * (`routing/part-pressure.ts`). The value is the manufacturer's published
 * figure or the engineer's own; none is built in.
 */
const CLASSES = ["mep.air_terminal", "mep.duct_accessory", "mep.mechanical_equipment"] as const;

export const MECHANICAL_AIR_PRESSURE_DROP_PARAMETER_SET: PackParameterSet = {
  id: "mechanical.air_pressure_drop",
  label: "Air pressure drop",
  parameters: [
    {
      key: PRESSURE_DROP_KEY,
      label: "Air pressure drop",
      classes: CLASSES,
      valueType: "quantity",
      kind: "pressure",
      unit: "in_wc",
      group: "Mechanical",
      description:
        "What this part takes out of the air passing through it, from the manufacturer's data or the engineer's entry, at the airflow in “Pressure drop rated at” (at the part's design airflow when that is blank). The duct pressure report adds it to every path through the part and to the fan's external static pressure.",
    },
    {
      key: PRESSURE_DROP_AIRFLOW_KEY,
      label: "Pressure drop rated at",
      classes: CLASSES,
      valueType: "quantity",
      kind: "flow_air",
      unit: "cfm",
      group: "Mechanical",
      description: "The airflow the air pressure drop is published at. The report scales the drop to the airflow the part carries by the square of the flow ratio. Leave blank when the drop is already at the design airflow.",
    },
    {
      key: LOSS_COEFFICIENT_KEY,
      label: "Loss coefficient (C)",
      classes: CLASSES,
      valueType: "quantity",
      kind: "dimensionless",
      unit: "1",
      group: "Mechanical",
      description: "Used when no air pressure drop is entered: the loss is C times the velocity pressure at the part's duct connector on the fan side. From the manufacturer's data or the engineer's entry.",
    },
  ],
};
