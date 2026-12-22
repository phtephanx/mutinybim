// SPDX-License-Identifier: Apache-2.0
import { recordsOfKinds, type BimElement, type ElementKindItem } from "@permitzip/bim-kernel";
import type { PackClass } from "@permitzip/bim-pack/runtime";

/**
 * A witnessed field test of a unit's sequence (`mechanical.sequence_test`),
 * one record per attempt, on the control points it exercised. A record is
 * never edited: a second try is a second record. Each keeps the design it was
 * run against (`basis`); when that design changes the test reads RETEST, and
 * an undo back to the same design reads current again.
 *
 * Only `record-test.ts` makes a result, and it asks for a witness, a date
 * and what was observed. The offline simulation never makes one (#1957).
 */

export const SEQUENCE_TEST_KIND = "mechanical.sequence_test";

const key = (name: string): string => `mechanical.test_${name}`;
export const TEST = {
  unit: key("unit"), test: key("key"), points: key("points"), basis: key("basis"), attempt: key("attempt"),
  witness: key("witness"), date: key("date"), result: key("result"), observation: key("observation"),
} as const;

export interface SequenceTestResult {
  readonly id: string;
  readonly unitId: string;
  readonly testKey: string;
  readonly pointIds: readonly string[];
  readonly basis: string;
  readonly attempt: number;
  readonly witness: string;
  readonly date: string;
  readonly result: "pass" | "fail";
  readonly observation: string;
}

export const SEQUENCE_TEST_CLASS: PackClass = {
  id: SEQUENCE_TEST_KIND,
  label: "Sequence field tests",
  discipline: "mechanical",
  recognize: { elementKinds: [SEQUENCE_TEST_KIND] },
  description: "One witnessed field test of a unit's sequence of operation",
};

export function readSequenceTest(el: object): SequenceTestResult | null {
  const raw: unknown = "values" in el ? el.values : undefined;
  const v = (typeof raw === "object" && raw !== null ? raw : {}) as Readonly<Record<string, unknown>>;
  const str = (k: string): string => (typeof v[k] === "string" ? (v[k] as string).trim() : "");
  const id = "id" in el && typeof el.id === "string" ? el.id : "";
  const result = str(TEST.result);
  if (!id || !str(TEST.unit) || !str(TEST.test) || (result !== "pass" && result !== "fail")) return null;
  const attempt = v[TEST.attempt];
  return {
    id, unitId: str(TEST.unit), testKey: str(TEST.test), pointIds: str(TEST.points).split(/\s+/).filter(Boolean), basis: str(TEST.basis),
    attempt: typeof attempt === "number" ? attempt : 0, witness: str(TEST.witness), date: str(TEST.date), result, observation: str(TEST.observation),
  };
}

/** A unit's results, first attempt first. */
export function sequenceTestsOf(elements: Readonly<Record<string, BimElement>>, unitId: string): SequenceTestResult[] {
  return recordsOfKinds(elements, [SEQUENCE_TEST_KIND])
    .flatMap((el) => {
      const t = readSequenceTest(el);
      return t && t.unitId === unitId ? [t] : [];
    })
    .sort((a, b) => a.attempt - b.attempt || (a.id < b.id ? -1 : 1));
}

export const SEQUENCE_TEST_KIND_ROW: ElementKindItem = {
  kind: SEQUENCE_TEST_KIND,
  label: "Sequence field test",
  nature: "record",
  upgrade: { newForOlderPeers: true },
  values: [
    [TEST.unit, "Unit"], [TEST.test, "Test"], [TEST.points, "Control points"], [TEST.attempt, "Attempt"], [TEST.date, "Date"], [TEST.witness, "Witness"], [TEST.result, "Result"],
    [TEST.observation, "Observed"], [TEST.basis, "Design tested"],
  ].map(([k, label]) => ({ key: k as string, label: label as string, unit: "", authored: true })),
  read: (record) => (readSequenceTest(record) ? { ok: true } : { ok: false, reason: "A sequence field test needs its unit, its test and a pass or fail." }),
  tagText: (el) => {
    const t = readSequenceTest(el);
    return t ? `${t.testKey} ${t.result}` : null;
  },
  describes: (el) => {
    const t = readSequenceTest(el);
    return t ? [t.unitId] : [];
  },
  validateValues: () => "A witnessed result isn't edited. Record another test with sequence.recordTest",
};
