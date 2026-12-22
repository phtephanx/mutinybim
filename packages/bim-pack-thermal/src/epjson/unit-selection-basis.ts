// SPDX-License-Identifier: Apache-2.0
import type { ParamDef } from "@permitzip/bim-kernel";

/**
 * The design load a packaged unit was picked for, kept on the placed unit.
 *
 * Each parameter is `design_` and the name of the unit selection check's own
 * input, so the check can be run again from the unit alone: a schematic draws
 * the air states from it and they follow the unit's tables and these values.
 * The humidity setpoint is `DEHUMIDIFICATION_SETPOINT_PARAM`, which the energy
 * model reads too. None has a default.
 */
export const SELECTION_BASIS_PREFIX = "design_";

export const SELECTION_BASIS_REQUIRED = ["outdoor_db_f", "outdoor_wb_f", "room_db_f", "room_rh_pct", "outdoor_air_cfm", "room_sensible_btuh", "room_latent_btuh", "fan_w", "fan_position"] as const;
export const SELECTION_BASIS_OPTIONAL = ["max_room_rh_pct", "plenum_btuh", "room_ua_btuh_per_f"] as const;
export type SelectionBasisKey = (typeof SELECTION_BASIS_REQUIRED)[number] | (typeof SELECTION_BASIS_OPTIONAL)[number];

export const selectionBasisParam = (key: SelectionBasisKey): string => `${SELECTION_BASIS_PREFIX}${key}`;

const number = (key: SelectionBasisKey, label: string, unit: ParamDef["unit"], min: number, max?: number): ParamDef => ({ name: selectionBasisParam(key), label, kind: "number", unit, min, ...(max !== undefined ? { max } : {}) });

/** The unit's own (per placement) parameters, in the order a person fills them in. */
export const SELECTION_BASIS_PARAM_DEFS: readonly ParamDef[] = [
  number("outdoor_db_f", "Design outdoor dry bulb", "degF", -60, 140),
  number("outdoor_wb_f", "Design outdoor wet bulb", "degF", -60, 110),
  number("room_db_f", "Design room dry bulb", "degF", 50, 100),
  number("room_rh_pct", "Design room humidity, RH", "%", 1, 99),
  number("max_room_rh_pct", "Highest accepted room humidity, RH", "%", 1, 99),
  number("outdoor_air_cfm", "Design outdoor airflow", "cfm", 0),
  number("room_sensible_btuh", "Design room sensible load", "Btu/h", 0),
  number("room_latent_btuh", "Design room latent load", "Btu/h", 0),
  number("plenum_btuh", "Design return plenum heat", "Btu/h", 0),
  // Btu/h per °F has no unit code: the label carries it.
  { name: selectionBasisParam("room_ua_btuh_per_f"), label: "Room load change per °F, Btu/h", kind: "number", min: 0 },
  number("fan_w", "Design indoor fan power", "W", 0),
  { name: selectionBasisParam("fan_position"), label: "Indoor fan position", kind: "choice", choices: ["blow_through", "draw_through"] },
];
