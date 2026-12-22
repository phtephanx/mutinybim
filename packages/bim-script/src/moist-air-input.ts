// SPDX-License-Identifier: Apache-2.0
import { moistAirKJPerKg } from "@permitzip/bim-pack-thermal";
import { measureIn, type Measure } from "@permitzip/bim-units";
import { ScriptRunError } from "./context";

/** A Measure stores only its SI magnitude. Only explicit chart inputs use a 0 °F datum. */
export function moistAirInputKJPerKg(si: Measure | number | undefined, ip: number | undefined, what: string): number {
  if (ip !== undefined) {
    if (si !== undefined) throw new ScriptRunError(`${what}: supply either enthalpy or enthalpyBtuLb, not both.`);
    if (!Number.isFinite(ip)) throw new ScriptRunError(`${what}BtuLb must be a finite number.`);
    return moistAirKJPerKg(ip);
  }
  if (typeof si === "number") {
    if (!Number.isFinite(si)) throw new ScriptRunError(`${what} must be a finite number.`);
    return si;
  }
  if (si?.kind !== "specific_enthalpy") throw new ScriptRunError(`${what} must be a specific_enthalpy measure, got ${si?.kind}.`);
  return measureIn(si, "kJ/kg");
}
