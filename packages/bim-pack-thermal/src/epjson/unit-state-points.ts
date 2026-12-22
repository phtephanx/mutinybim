// SPDX-License-Identifier: Apache-2.0
import { casingPathOf, type PartSection, type PartTypeDefinition } from "@permitzip/bim-kernel";

/**
 * The numbered air state points of a unit, from its sections. A point is the
 * air leaving a section, so its key is the section's id. Every drawing, the
 * state point table and the saved EnergyPlus results use this one list, which
 * keeps number 4 the same air on all of them. Only the key is ever stored.
 */
export interface UnitStatePoint {
  readonly number: number;
  readonly sectionId: string;
  readonly label: string;
}

const LEAVING: Readonly<Record<string, string>> = { cooling_coil: "Leaving cooling coil", reheat: "Leaving reheat coil", fan: "Leaving supply fan", heating_coil: "Leaving heat" };

/** The points in number order: outdoor, return, mixed, then along the air path. Empty when the type's sections don't make one path. */
export function unitStatePoints(def: Pick<PartTypeDefinition, "sections" | "sectionLinks">): readonly UnitStatePoint[] {
  const path = casingPathOf(def);
  if ("refused" in path) return [];
  const before = path.joinAt > 0 ? path.main.slice(0, path.joinAt) : path.main.filter((s) => s.role === "intake");
  const intake = before.find((s) => s.role === "intake");
  const back = path.upper.find((s) => s.role === "return") ?? path.upper[0] ?? path.main.find((s) => s.role === "return");
  const mixed = path.joinAt >= 0 ? path.main[path.joinAt] : path.main.find((s) => s.role === "mixing_box");
  const named: readonly (readonly [PartSection | undefined, string])[] = [
    [intake, "Outdoor air"],
    [back, "Return air"],
    [mixed, "Mixed air"],
    ...path.main.filter((s) => s !== mixed && s !== intake).map((s) => [s, LEAVING[s.role] ?? ""] as const),
  ];
  const seen = new Set<string>();
  return named
    .flatMap(([s, label]) => (s && label && !seen.has(s.id) && seen.add(s.id) ? [{ sectionId: s.id, label }] : []))
    .map((p, i) => ({ number: i + 1, ...p }));
}
