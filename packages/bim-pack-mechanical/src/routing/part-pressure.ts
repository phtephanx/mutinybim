// SPDX-License-Identifier: Apache-2.0

import { convert } from "@permitzip/bim-units";
import { paramNamed, paramValue, parameterUnitForKind, type BimElement, type PartInstance } from "@permitzip/bim-kernel";

/**
 * What a part takes out of the air passing through it: a balancing, fire or
 * smoke damper, a sound attenuator, a filter, a coil, a modeled fitting, or
 * the diffuser, grille, register or louver a duct path ends on.
 *
 * The value is an entry, never a built-in table: the manufacturer's
 * published pressure drop for the product, or the engineer's own number.
 * It is given one of two ways:
 *
 * - a pressure drop in inches of water, with the airflow it is rated at.
 *   The duct pressure report scales it to the airflow the part carries by
 *   the square of the flow ratio (fixed-geometry loss in turbulent flow).
 *   Left without a rated airflow, the drop is taken as already being at the
 *   part's design airflow;
 * - a loss coefficient C, multiplied by the velocity pressure at the part's
 *   duct connector on the fan side.
 *
 * It is stored two ways, the same way a terminal's airflow is:
 *
 * - on one placed part, in the Mechanical add-on's parameters
 *   (`mechanical.pressure_drop`, `mechanical.pressure_drop_airflow`,
 *   `mechanical.loss_coefficient`), which any air terminal, duct accessory
 *   or piece of mechanical equipment takes without its type declaring them;
 * - on the part type, as the parameters `pressure_drop` (a pressure unit;
 *   inches of water unless the parameter says otherwise),
 *   `pressure_drop_airflow` (CFM) and `loss_coefficient`.
 *
 * A value on the placed part wins over its type's.
 */
export const PRESSURE_DROP_KEY = "mechanical.pressure_drop";
export const PRESSURE_DROP_AIRFLOW_KEY = "mechanical.pressure_drop_airflow";
export const LOSS_COEFFICIENT_KEY = "mechanical.loss_coefficient";

export const PRESSURE_DROP_PARAM = "pressure_drop";
export const PRESSURE_DROP_AIRFLOW_PARAM = "pressure_drop_airflow";
export const LOSS_COEFFICIENT_PARAM = "loss_coefficient";

export interface PartPressureEntry {
  /** Where it was read: the placed part's own value, or its type's. */
  readonly source: "instance" | "type";
  /** Pressure drop, in. w.g., at `ratedFlowCfm` (at the part's design airflow when that is absent). */
  readonly dropInWc?: number;
  readonly ratedFlowCfm?: number;
  /** Loss coefficient C on the velocity pressure at the part's fan-side duct connector. Used when no drop is entered. */
  readonly lossCoefficient?: number;
}

type Elements = Readonly<Record<string, BimElement>>;

const entered = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined);
const positive = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : undefined);

function entry(source: PartPressureEntry["source"], drop: number | undefined, ratedFlow: number | undefined, c: number | undefined): PartPressureEntry | null {
  if (drop !== undefined) return { source, dropInWc: drop, ...(ratedFlow !== undefined ? { ratedFlowCfm: ratedFlow } : {}) };
  if (c !== undefined) return { source, lossCoefficient: c };
  return null;
}

/** The air pressure drop entered for a placed part, or null when neither the part nor its type carries one. */
export function partPressureEntry(elements: Elements, part: PartInstance): PartPressureEntry | null {
  const own = entry("instance", entered(part.values[PRESSURE_DROP_KEY]), positive(part.values[PRESSURE_DROP_AIRFLOW_KEY]), entered(part.values[LOSS_COEFFICIENT_KEY]));
  if (own) return own;
  const type = elements[part.typeId];
  if (type?.kind !== "part_type") return null;
  const def = type.definition;
  const read = (name: string): unknown => {
    if (!paramNamed(def, name)) return undefined;
    try {
      return paramValue(def, part.values, name);
    } catch {
      // A formula that can't be worked out yet is an entry that isn't there.
      return undefined;
    }
  };
  const dropParam = paramNamed(def, PRESSURE_DROP_PARAM);
  const rawDrop = entered(read(PRESSURE_DROP_PARAM));
  const dropUnit = parameterUnitForKind(dropParam, "pressure");

  const flowParam = paramNamed(def, PRESSURE_DROP_AIRFLOW_PARAM);
  const rawFlow = positive(read(PRESSURE_DROP_AIRFLOW_PARAM));
  const flowUnit = parameterUnitForKind(flowParam, "flow_air");
  // Legacy unitless numbers use in. w.g. and CFM. An explicit unit of a
  // different dimension invalidates the rating, including its flow basis.
  const plainNumber = (p: typeof dropParam) => p?.kind === "number" && (!p.unit || p.unit === "none");
  const validRating = (dropUnit || plainNumber(dropParam)) && (rawFlow === undefined || flowUnit || plainNumber(flowParam));
  const drop = validRating && rawDrop !== undefined ? convert(rawDrop, dropUnit ?? "in_wc", "in_wc") : undefined;
  const ratedFlow = rawFlow !== undefined ? convert(rawFlow, flowUnit ?? "cfm", "cfm") : undefined;
  const cParam = paramNamed(def, LOSS_COEFFICIENT_PARAM);
  const coefficient = plainNumber(cParam) || parameterUnitForKind(cParam, "dimensionless") === "1" ? entered(read(LOSS_COEFFICIENT_PARAM)) : undefined;
  const fromInstance = [PRESSURE_DROP_PARAM, PRESSURE_DROP_AIRFLOW_PARAM, LOSS_COEFFICIENT_PARAM].some((name) => part.values[name] !== undefined);
  return entry(fromInstance ? "instance" : "type", drop, ratedFlow, coefficient);
}

/** A part as a pressure step names it: its mark and what it is ("VD-3 volume damper"), else what it is. */
export function partPressureLabel(elements: Elements, part: PartInstance): string {
  const type = elements[part.typeId];
  const family = type?.kind === "part_type" ? (type.definition.familyName.split(",")[0] ?? "").trim() : "";
  if (!part.mark) return family || part.id;
  if (!family) return part.mark;
  // "Volume damper" reads "volume damper" after a mark; "VAV terminal unit" keeps its capitals.
  const second = family.charAt(1);
  const lower = second !== "" && second === second.toLowerCase() && second !== second.toUpperCase() ? family.charAt(0).toLowerCase() + family.slice(1) : family;
  return `${part.mark} ${lower}`;
}
