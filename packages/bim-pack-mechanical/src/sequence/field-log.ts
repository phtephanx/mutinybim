// SPDX-License-Identifier: Apache-2.0
import { csvRows } from "../automation/bacnet";
import type { SequenceProgram } from "./program";

/** The commissioning log: every test, and every witnessed attempt at it, oldest first. */
export function fieldLogCsv({ mark, tests }: SequenceProgram): string {
  return csvRows([
    ["Equipment", "Category", "Test ID", "Test", "Procedure", "Expected", "Current status", "Attempt", "Date", "Witness", "Result", "Observation", "Design"],
    ...tests.flatMap((t) => {
      const row = [mark, t.category, t.key, t.title, t.procedure, t.expected, t.status];
      return t.history.length > 0
        ? t.history.map((h) => [...row, String(h.attempt), h.date, h.witness, h.result, h.observation, h.current ? "Current" : "Previous"])
        : [[...row, "", "", "", "", "", ""]];
    }),
  ]);
}
