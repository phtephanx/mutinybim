// SPDX-License-Identifier: Apache-2.0
import { z } from "zod";
import type { PackReadScope } from "@permitzip/bim-pack/runtime";
import type { MechanicalPackRead } from "../agent-tools";
import { missingRtuReads } from "../automation/controls";
import { CONTROL_POINT_KIND } from "../controls/points";
import { sequenceProgramOf } from "./program";
import { SEQUENCE_TEST_KIND } from "./results";
import { starterSequenceOf } from "./starter";
import { SEQUENCE_STEP_KIND } from "./steps";

/** The reads the `sequence` script functions run: the same program BA-102 and BA-103 print. */

const KINDS = ["part", "part_type", "service_link", CONTROL_POINT_KIND, SEQUENCE_STEP_KIND, SEQUENCE_TEST_KIND] as const;

/** A script that brought part of the model would read a point or a fan as gone. */
function partial(scope: PackReadScope | undefined, includePaths = false): { refused: string } | null {
  const missing = [
    ...KINDS.filter((k) => !scope?.holdsAll(k)),
    ...(includePaths ? missingRtuReads(scope, "review") : []),
  ];
  return missing.length > 0 ? { refused: `include ${[...new Set(missing)].map((k) => `"${k}"`).join(", ")} in reads.kinds, or set reads.all to true, so a point or fan the script left out isn't read as missing` } : null;
}
const input = z.object({ unitId: z.string().min(1) }).strict();

export const SEQUENCE_READ: MechanicalPackRead = {
  id: "mechanical.sequence",
  label: "Sequence of operation",
  run: (model, raw, scope) => {
    const short = partial(scope, true);
    if (short) return short;
    const parsed = input.safeParse(raw);
    const program = parsed.success ? sequenceProgramOf(model.elements, parsed.data.unitId) : null;
    if (!program) return { refused: "name a placed unit" };
    return {
      unitId: program.unitId,
      unit: program.mark,
      steps: program.steps.map((s) => ({
        id: s.step.id, title: s.step.title, template: s.step.text, text: s.text, order: s.step.order, group: s.step.group, sectionIds: s.step.sectionIds, refs: s.step.refs,
        ...(s.step.starter ? { starter: s.step.starter } : {}),
        problems: s.problems.map((p) => ({ kind: p.kind, message: p.message })),
      })),
      airBalance: program.balance,
      alarms: program.alarms,
      tests: program.tests.map((t) => ({
        key: t.key, category: t.category, title: t.title, procedure: t.procedure, expected: t.expected, pointIds: t.pointIds, basis: t.basis, status: t.status, open: t.open, simulated: t.simulated,
        history: t.history.map((h) => ({ attempt: h.attempt, date: h.date, witness: h.witness, result: h.result, observation: h.observation, current: h.current })),
      })),
      simulation: program.coverage,
    };
  },
};

export const SEQUENCE_STARTER_READ: MechanicalPackRead = {
  id: "mechanical.sequence_starter",
  label: "Starter sequence of operation",
  run: (model, raw, scope) => {
    const short = partial(scope);
    if (short) return short;
    const parsed = input.safeParse(raw);
    const part = parsed.success ? model.elements[parsed.data.unitId] : undefined;
    if (part?.kind !== "part") return { refused: "name a placed unit" };
    return starterSequenceOf(model.elements, part.id) ?? { refused: `${part.mark || part.id}'s type has no sections, so what the unit has can't be read. Give the type sections first (parts.unitAirPath)` };
  },
};

export const SEQUENCE_READS: readonly MechanicalPackRead[] = [SEQUENCE_READ, SEQUENCE_STARTER_READ];
