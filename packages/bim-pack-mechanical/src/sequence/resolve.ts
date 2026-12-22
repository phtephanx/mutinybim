// SPDX-License-Identifier: Apache-2.0
import type { BimElement, PartInstance, PartSection } from "@permitzip/bim-kernel";
import { CONTROL_POINT_KIND } from "../controls/points";
import { controlName, controlsIndexOf, sectionsOf, type ResolvedControlPoint } from "../controls/resolve";
import { namesIn } from "./aliases";
import { readSequenceSteps, UNIT_REF, type SequenceStep } from "./steps";
import { fillLiveText } from "./text";

/**
 * Every sequence step as it prints, with what it can't read. The drawings, the
 * checks and the script read share this one index, so a step printed MISSING
 * is a step the check names.
 */

type Elements = Readonly<Record<string, BimElement>>;

export type SequenceProblemKind = "no_unit" | "no_section" | "no_point" | "no_device" | "no_value";
export interface SequenceProblem {
  readonly kind: SequenceProblemKind;
  readonly message: string;
}

export interface ResolvedStep {
  readonly step: SequenceStep;
  readonly unit: PartInstance | null;
  readonly unitMark: string;
  readonly text: string;
  readonly sections: readonly PartSection[];
  /** The control points it uses, by the name its text gives them. */
  readonly points: readonly { readonly name: string; readonly point: ResolvedControlPoint }[];
  readonly problems: readonly SequenceProblem[];
  readonly dependsOn: readonly string[];
}

export interface SequenceIndex {
  readonly steps: readonly ResolvedStep[];
  readonly byId: ReadonlyMap<string, ResolvedStep>;
  readonly byUnit: ReadonlyMap<string, readonly ResolvedStep[]>;
}

const indexes = new WeakMap<Elements, SequenceIndex>();

export function sequenceIndexOf(elements: Elements): SequenceIndex {
  let index = indexes.get(elements);
  if (!index) {
    const steps = readSequenceSteps(elements).map((step) => resolveStep(elements, step));
    const byUnit = new Map<string, ResolvedStep[]>();
    for (const s of steps) byUnit.set(s.step.unitId, [...(byUnit.get(s.step.unitId) ?? []), s]);
    index = { steps, byId: new Map(steps.map((s) => [s.step.id, s])), byUnit };
    indexes.set(elements, index);
  }
  return index;
}

function resolveStep(elements: Elements, step: SequenceStep): ResolvedStep {
  const el = elements[step.unitId];
  const unit = el?.kind === "part" ? el : null;
  const unitMark = unit ? controlName(elements, unit.id) : "MISSING UNIT";
  const problems: SequenceProblem[] = [];
  const add = (kind: SequenceProblemKind, message: string) => problems.push({ kind, message: `${unitMark} step "${step.title}" ${message}` });
  if (!unit) add("no_unit", "runs a unit that is no longer in the model");
  const has = unit ? sectionsOf(elements, unit) : [];
  const sections = step.sectionIds.flatMap((id) => has.filter((s) => s.id === id));
  if (unit) for (const id of step.sectionIds) if (!has.some((s) => s.id === id)) add("no_section", `uses section "${id}", which the unit's type no longer has`);

  const controls = controlsIndexOf(elements);
  const points: { name: string; point: ResolvedControlPoint }[] = [];
  const broken = new Set<string>();
  for (const [name, id] of Object.entries(step.refs)) {
    const target = elements[id];
    if (!target) {
      broken.add(name);
      add("no_point", `uses {${name}}, a point that is no longer in the model`);
      continue;
    }
    if (String(target.kind) !== CONTROL_POINT_KIND) continue;
    const point = controls.byId.get(id);
    if (!point) {
      broken.add(name);
      add("no_point", `uses {${name}}, a control point this release can't read`);
      continue;
    }
    points.push({ name, point });
    const gone = point.problems.find((p) => p.kind === "no_host" || p.kind === "no_section");
    if (gone) add("no_device", `uses {${name}}: ${gone.message}`);
  }
  const used = namesIn(step.text);
  for (const name of used) {
    if (step.refs[name] !== undefined) continue;
    broken.add(name);
    add("no_point", `has no point for {${name}}`);
  }
  const filled = fillLiveText({ elements }, { template: step.text, refs: { ...step.refs, [UNIT_REF]: step.unitId } });
  for (const path of filled.unresolved) {
    const name = path.split(".", 1)[0] ?? "";
    // A missing point is already named once, not again for each of its values.
    if (broken.has(name) || (name === UNIT_REF && !unit)) continue;
    const named = points.find((p) => p.name === name)?.point.point.name;
    add("no_value", `prints MISSING for ${named ? `${named} ({${path}})` : `{${path}}`}`);
  }
  return { step, unit, unitMark, text: filled.text, sections, points, problems, dependsOn: [...new Set([step.id, step.unitId, ...Object.values(step.refs), ...filled.dependsOn])].sort() };
}
