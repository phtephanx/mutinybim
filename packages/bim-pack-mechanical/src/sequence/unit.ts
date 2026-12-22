// SPDX-License-Identifier: Apache-2.0
import { paramValue, EXHAUST_CFM_PARAMS, type BimElement, type PartInstance, type PartSection } from "@permitzip/bim-kernel";
import type { EconomizerHighLimit } from "@permitzip/bim-pack-thermal";
import { controlName, controlsIndexOf, type ResolvedControlPoint } from "../controls/resolve";
import { unitDescription, type UnitAirflow } from "../units/unit-description";

/**
 * What a unit has and moves, for its sequence of operation: the shared
 * description of the unit (`unitDescription`), its stage counts and airflows,
 * and the control points that serve it. A value the model doesn't
 * have is null with a reason.
 */

type Elements = Readonly<Record<string, BimElement>>;

export type Airflow = UnitAirflow;

export interface UnitFacts {
  readonly unit: PartInstance;
  readonly mark: string;
  readonly sections: readonly PartSection[];
  readonly fan: PartSection | null;
  /** "other": a heating coil whose type doesn't say gas or electric. */
  readonly heat: "gas" | "electric" | "other" | null;
  readonly heatStages: number | null;
  readonly cooling: "dx" | "other" | null;
  readonly coolingStages: number | null;
  readonly reheat: "hot_gas" | "electric" | "other" | null;
  readonly outdoorDamper: PartSection | null;
  readonly economizer: boolean;
  /** What the unit states, and its energy model uses. */
  readonly economizerLimit: EconomizerHighLimit;
  readonly relief: "barometric" | "powered" | null;
  readonly smoke: readonly PartSection[];
  readonly airflow: { readonly supply: Airflow; readonly outdoor: Airflow; readonly stages: readonly number[] };
}

function numberOf(elements: Elements, part: PartInstance, names: readonly string[]): number | null {
  const type = elements[part.typeId];
  if (type?.kind !== "part_type") return null;
  for (const n of names) {
    const v = paramValue(type.definition, part.values, n);
    if (typeof v === "number" && Number.isFinite(v)) return v;
  }
  return null;
}
const wholeCount = (section: PartSection | null | undefined, ...names: string[]): number | null => {
  for (const n of names) {
    const v = section?.params?.[n];
    if (typeof v === "number" && Number.isInteger(v) && v > 0) return v;
  }
  return null;
};

export function unitFactsOf(elements: Elements, unitId: string): UnitFacts | null {
  const unit = elements[unitId];
  const described = unitDescription(elements, unitId);
  if (unit?.kind !== "part" || !described) return null;
  const { sections, relief, airflow } = described;
  const role = (name: string): PartSection | null => sections.find((s) => s.role === name) ?? null;
  const [heating, cooling, compressor] = [role("heating_coil"), role("cooling_coil"), role("compressor")];
  const { heat, reheat } = described;
  // The damper on the outdoor side: by the contract's id, or the only one.
  const dampers = sections.filter((s) => s.role === "damper");
  const outdoorDamper = dampers.find((s) => s.id === "oa_damper") ?? (dampers.length === 1 ? (dampers[0] ?? null) : null);
  const stages: number[] = [];
  for (let n = 1; n <= 6; n += 1) {
    const cfm = numberOf(elements, unit, [`cooling_stage_${n}_airflow_cfm`]);
    if (cfm === null) break;
    stages.push(cfm);
  }
  return {
    unit, mark: controlName(elements, unit.id), sections, fan: role("fan"),
    heat: !heat ? null : heat.medium === "gas" ? "gas" : heat.medium === "electric" ? "electric" : "other",
    heatStages: wholeCount(heating, "stages", "heat_stages"),
    cooling: !cooling && !compressor ? null : compressor || described.cooling?.medium === "dx" ? "dx" : "other",
    coolingStages: described.coolingStages ?? wholeCount(cooling, "cooling_stages") ?? wholeCount(compressor, "stages") ?? (stages.length > 0 ? stages.length : null),
    reheat: !reheat ? null : reheat.medium === "hot_gas" ? "hot_gas" : reheat.medium === "electric" ? "electric" : "other",
    outdoorDamper,
    economizer: described.economizer ?? outdoorDamper?.params?.control === "modulating",
    economizerLimit: described.economizerLimit,
    relief,
    smoke: sections.filter((s) => s.role === "smoke_detector" || (s.role === "sensor" && s.params?.sensor_kind === "smoke")),
    airflow: { supply: airflow.supply, outdoor: airflow.outdoor, stages },
  };
}

export interface UnitPoints {
  /** On the unit, listed under it, or serving it. */
  readonly points: readonly ResolvedControlPoint[];
  /** First point for each purpose, in id order. */
  readonly byPurpose: ReadonlyMap<string, ResolvedControlPoint>;
  /** Start points of other equipment that one of this unit's points starts or releases, or that serve this unit. */
  readonly exhaust: readonly ResolvedControlPoint[];
  /** The proof point of each of those fans, by the fan's id. */
  readonly exhaustProof: ReadonlyMap<string, ResolvedControlPoint>;
}

/** A fan's starter points are named by its section ("fan.proof"); the end says which one it is. */
const isStart = (r: ResolvedControlPoint): boolean => r.point.purpose.endsWith(".start");
const isProof = (r: ResolvedControlPoint): boolean => r.point.purpose.endsWith(".proof");

export function unitPointsOf(elements: Elements, unitId: string): UnitPoints {
  const index = controlsIndexOf(elements);
  const points = index.points.filter((r) => r.systemId === unitId || r.host?.id === unitId);
  const own = new Set(points.map((r) => r.point.id as string));
  const byPurpose = new Map<string, ResolvedControlPoint>();
  for (const r of points) {
    const { purpose } = r.point;
    if (purpose && !byPurpose.has(purpose)) byPurpose.set(purpose, r);
  }
  const exhaust = index.points.filter((r) => r.host !== null && r.host.id !== unitId && numberOf(elements, r.host, EXHAUST_CFM_PARAMS) !== null
    && ((r.interlocks.some((i) => own.has(i.id)) && (isStart(r) || r.point.purpose === "")) || (own.has(r.point.id) && isStart(r))));
  const fans = new Set(exhaust.map((r) => r.host?.id));
  const exhaustProof = new Map(index.points.flatMap((r) => (r.host && fans.has(r.host.id) && isProof(r) ? [[r.host.id as string, r] as const] : [])));
  return { points, byPurpose, exhaust, exhaustProof };
}

/** The room humidity its EnergyPlus run holds with reheat, when the unit has one. */
export const energyHumidityOf = (elements: Elements, part: PartInstance): number | null => numberOf(elements, part, ["dehumidification_setpoint_rh_pct"]);

export const exhaustCfmOf = (elements: Elements, part: PartInstance): number | null => numberOf(elements, part, EXHAUST_CFM_PARAMS);
