// SPDX-License-Identifier: Apache-2.0
import { z } from "zod";
import { asElementId, draftElements, finish, guard, refuse, TrackedReader, type BimElement, type ParamValue } from "@permitzip/bim-kernel";
import type { PackCommandDef } from "@permitzip/bim-pack/runtime";
import { checksAirPath, sequenceProgramOf } from "./program";
import { SEQUENCE_TEST_KIND, TEST } from "./results";

/** Records a witnessed field test. The offline simulation can't call it a result: this asks who saw what, and when. */
export const RECORD_SEQUENCE_TEST = "mechanical.record_sequence_test";

/** A day on the calendar: 2026-02-30 isn't one. */
const isDate = (d: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(d) && new Date(`${d}T00:00:00Z`).toJSON()?.slice(0, 10) === d;
const schema = z
  .object({
    type: z.literal(RECORD_SEQUENCE_TEST),
    id: z.string().trim().min(1).max(120),
    unitId: z.string().trim().min(1).max(120),
    testKey: z.string().trim().min(1).max(140),
    /** The design the test was read against (`sequence.review`): refused when it changed since. */
    basis: z.string().min(1).max(200),
    witness: z.string().trim().min(1, "a field test needs its witness").max(120),
    date: z.string().refine(isDate, "a field test needs a real date like 2026-12-22"),
    result: z.enum(["pass", "fail"]),
    observation: z.string().trim().min(1, "a field test needs what was observed").max(400),
  })
  .strict();
export type RecordSequenceTest = z.infer<typeof schema>;
declare module "@permitzip/bim-kernel/commands" {
  interface PackCommandTypes {
    "mechanical.record_sequence_test": RecordSequenceTest;
  }
}

export const RECORD_SEQUENCE_TEST_COMMAND: PackCommandDef = {
  type: RECORD_SEQUENCE_TEST,
  schema,
  execute(model, command) {
    return guard(() => {
      const parsed = schema.safeParse(command);
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        refuse("invalid_value", `A field test needs its unit, test, witness, date, result and what was observed${issue ? ` (${issue.path.join(".")}: ${issue.message})` : ""}`);
      }
      const input = parsed.data;
      const reader = new TrackedReader(model);
      const testId = asElementId(input.id);
      if (model.elements[testId]) refuse("already_exists", `${input.id} already exists; choose another id`, [testId]);
      const unit = reader.get(asElementId(input.unitId));
      const program = sequenceProgramOf(model.elements, unit.id);
      const test = program?.tests.find((t) => t.key === input.testKey);
      if (!program || !test) refuse("invalid_value", `${input.testKey} is not a test of this unit's sequence`, [unit.id]);
      if (test.basis !== input.basis) refuse("invalid_value", `The design changed since "${test.title}" was opened. Read it again before recording a result`, [unit.id]);
      // A pass says the sequence works as written, so what it is written from must be there.
      if (input.result === "pass" && test.open.length > 0) refuse("invalid_value", `"${test.title}" can't pass yet: ${test.open[0]}`, [unit.id]);
      // Everything it was read against, so an edit saved meanwhile refuses this record.
      for (const id of [...program.reads, ...(checksAirPath(test.key) ? program.airPath : [])]) if (model.elements[id]) reader.get(asElementId(id));
      const working = draftElements(model.elements);
      const points = test.pointIds.join(" ");
      const values: Record<string, ParamValue> = {
        [TEST.unit]: unit.id, [TEST.test]: test.key, [TEST.basis]: test.basis, [TEST.attempt]: test.history.length + 1,
        [TEST.witness]: input.witness, [TEST.date]: input.date, [TEST.result]: input.result, [TEST.observation]: input.observation,
        ...(points ? { [TEST.points]: points } : {}),
      };
      const record: object = { id: testId, kind: SEQUENCE_TEST_KIND, version: 0, authoredRev: {}, partition: unit.partition, values };
      working[testId] = record as BimElement; // the kernel stores an add-on's kind without naming it
      return finish(reader, working, [testId], [], () => [], { summary: [`Recorded a ${input.result} for "${test.title}"`] });
    });
  },
};
