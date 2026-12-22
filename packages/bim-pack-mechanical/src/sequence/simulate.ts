// SPDX-License-Identifier: Apache-2.0
import { limits } from "../automation/policies";
import { rtuOperation } from "../automation/sequence";
import { isSetting, SETTINGS } from "./aliases";
import type { AirBalance } from "./balance";
import type { Names } from "./checks";
import type { UnitFacts } from "./unit";

/**
 * Whether the offline simulation (#1957) says anything about this unit. It
 * runs one set of design values: gas heat, two DX stages, an economizer and
 * fixed airflows, setpoints and times. Its results are claimed for a unit only
 * when every one of those is this unit's own value; any other unit prints NOT
 * SIMULATED with what differs.
 */

export const NOT_SIMULATED = "NOT SIMULATED";

export interface Coverage {
  readonly covered: boolean;
  readonly reasons: readonly string[];
}

const SETTING_LIMITS: readonly (readonly [string, number])[] = [
  ["hsp", limits.heating], ["csp", limits.cooling], ["uhsp", limits.setbackHeat], ["ucsp", limits.setbackCool],
  ["ovr", limits.overrideSec / 60], ["lead", limits.leadSec / 60], ["proof", limits.proofSec], ["chg", limits.changeoverSec],
  ["con", limits.minimumOnSec], ["coff", limits.minimumOffSec], ["cs2t", limits.stageDelaySec], ["edly", limits.freeCoolingSec],
  ["boost", limits.boostOutdoor], ["oaband", limits.trimBandCfm], ["co2sp", 1000], ["co2rel", 900], ["rhsp", 55], ["rhrel", 50], ["sathi", 110], ["satlo", 45],
];

export function simulationCoverage(facts: UnitFacts, names: Names, balance: AirBalance | null): Coverage {
  const reasons: string[] = [];
  if (facts.heat !== "gas") reasons.push(`it covers gas heat, and this unit has ${facts.heat === null ? "no heat" : facts.heat === "electric" ? "electric heat" : "a heating coil of another kind"}`);
  if (facts.cooling !== "dx" || facts.coolingStages !== 2) reasons.push("it covers two compressor stages");
  if (!facts.economizer) reasons.push("it covers a unit with an economizer");
  const air = (what: string, cfm: number | null, covers: number) => {
    if (cfm !== covers) reasons.push(`it covers ${covers.toLocaleString("en-US")} CFM of ${what}, and this unit has ${cfm === null ? "none given" : `${cfm.toLocaleString("en-US")} CFM`}`);
  };
  air("supply air", facts.airflow.supply.cfm, limits.supply);
  air("outdoor air", facts.airflow.outdoor.cfm, limits.minimumOutdoor);
  air("exhaust", balance?.rows[0]?.exhaust ?? null, limits.exhaust);
  if ((balance?.units.length ?? 1) > 1) reasons.push("it covers one unit on its own exhaust fan");
  for (const [name, covers] of SETTING_LIMITS) {
    // With no reheat there is no dehumidification step or test, so its setpoints don't matter.
    if (facts.reheat === null && (name === "rhsp" || name === "rhrel")) continue;
    const point = names[name]?.point;
    const value = Number(point?.setpoint.replace(/,/g, "") || Number.NaN);
    if (value === covers) continue;
    const label = point?.name ?? (isSetting(name) ? SETTINGS[name].name : name);
    const units = point?.units ?? (isSetting(name) ? SETTINGS[name].units : "");
    reasons.push(`its ${label.charAt(0).toLowerCase()}${label.slice(1)} is ${covers.toLocaleString("en-US")}${units ? ` ${units}` : ""}, and this unit's is ${point?.setpoint || "not given"}`);
  }
  return { covered: reasons.length === 0, reasons };
}

/** The simulation's own result for a case, or null when it has none. Never a field result. */
export function simulatedResult(caseId: string | undefined): "pass" | "fail" | null {
  const t = caseId === undefined ? undefined : rtuOperation().tests.find((x) => x.id === caseId);
  return t ? (t.passed ? "pass" : "fail") : null;
}
