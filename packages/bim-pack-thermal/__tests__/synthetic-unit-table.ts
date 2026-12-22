// SPDX-License-Identifier: Apache-2.0
import { COOLING_TABLE_SOURCE_PARAM, buildCoolingCapacityTables, coolingStageAirflowParam, readCoolingCapacityTables, type CoolingCapacityRow, type CoolingCapacityTables, type CoolingCapacityTableSpec } from "../src";

/**
 * A synthetic two-stage unit, not a manufacturer's data. Total capacity is a
 * product of straight lines in wet bulb, outdoor temperature and airflow, so
 * a published value can be worked out by hand anywhere in the table:
 *
 *   total = nominal × (1 + 0.012 (wb − 67)) × (1 − 0.006 (od − 95)) × (0.8 + 0.2 cfm / stage cfm)
 *   sensible = total × min(1, 0.72 − 0.03 (wb − 67) + 0.03 (db − 80))
 */
export const NOMINAL = [
  { cfm: 1400, btuh: 36_000 },
  { cfm: 2000, btuh: 60_000 },
] as const;

export const syntheticTotal = (stage: 1 | 2, wb: number, od: number, cfm: number = NOMINAL[stage - 1]!.cfm): number =>
  NOMINAL[stage - 1]!.btuh * (1 + 0.012 * (wb - 67)) * (1 - 0.006 * (od - 95)) * (0.8 + (0.2 * cfm) / NOMINAL[stage - 1]!.cfm);
export const syntheticShr = (wb: number, db: number): number => Math.min(1, 0.72 - 0.03 * (wb - 67) + 0.03 * (db - 80));

/** Rows for one stage. `reheatShare` of the evaporator's total comes back as heat; the evaporator does 4 % more in a reheat mode. */
export function syntheticRows(stage: 1 | 2, reheatShare = 0): CoolingCapacityRow[] {
  const cfm = NOMINAL[stage - 1]!.cfm;
  return [cfm * 0.8, cfm, cfm * 1.2].flatMap((airflowCfm) =>
    [57, 62, 67, 72].flatMap((ewbF) =>
      [75, 80, 85].flatMap((edbF) =>
        [75, 85, 95, 105].map((odbF) => {
          const total = syntheticTotal(stage, ewbF, odbF, airflowCfm);
          const reheat = reheatShare * total;
          return { airflowCfm, ewbF, edbF, odbF, totalBtuh: total * (reheatShare > 0 ? 1.04 : 1) - reheat, sensibleBtuh: total * syntheticShr(ewbF, edbF) - reheat };
        }),
      ),
    ),
  );
}

export const syntheticSpec = (reheat = false): CoolingCapacityTableSpec => ({
  basis: "gross",
  source: "Synthetic table, not a manufacturer's data",
  stages: ([1, 2] as const).map((stage) => ({
    airflowCfm: NOMINAL[stage - 1]!.cfm,
    rows: syntheticRows(stage),
    ...(reheat ? { subcooling: { rows: syntheticRows(stage, 0.25) }, hotGasReheat: { rows: syntheticRows(stage, 0.7) } } : {}),
  })),
});

/** Built, stored on a part type and read back, the way a unit in a model is. */
export function tablesOf(spec: CoolingCapacityTableSpec): CoolingCapacityTables {
  const built = buildCoolingCapacityTables(spec);
  if (built.issues.length > 0) throw new Error(built.issues.join(" "));
  const read = readCoolingCapacityTables({ def: partTypeWith(built.curves, built.stageAirflowCfm, spec.source) });
  if (!read.tables) throw new Error(read.issues.join(" "));
  return read.tables;
}

export function partTypeWith(curves: ReturnType<typeof buildCoolingCapacityTables>["curves"], stageAirflowCfm: readonly number[], source = "Synthetic table for tests") {
  return {
    curves,
    typeParams: stageAirflowCfm.map((_, i) => ({ name: coolingStageAirflowParam(i + 1), label: `Stage ${i + 1} airflow`, kind: "number" as const })),
    typeValues: { ...(stageAirflowCfm.length ? { [COOLING_TABLE_SOURCE_PARAM]: source } : {}), ...Object.fromEntries(stageAirflowCfm.map((cfm, i) => [coolingStageAirflowParam(i + 1), cfm])) },
    instanceParams: [],
  };
}
