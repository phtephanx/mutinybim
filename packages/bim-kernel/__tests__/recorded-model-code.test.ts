/** @jest-environment node */
import { GLOBAL_PARTITION, asElementId, readActiveCodeAdoptions, recordedModelCode, type DeterminationElement } from "../src";

const record = (id: string, patch: Partial<DeterminationElement["determination"]> = {}): DeterminationElement => ({
  id: asElementId(id), kind: "determination", version: 1, authoredRev: {}, partition: GLOBAL_PARTITION,
  determination: {
    subject: { kind: "model" }, key: "code_of_record.example", value: " Code ", edition: " 2021 ", status: "recorded",
    reasoning: "Test project", decidedBy: "Reviewer", confidence: "high", inputs: [], ...patch,
  },
});
const read = (...rows: DeterminationElement[]) => recordedModelCode({ elements: Object.fromEntries(rows.map((r) => [r.id, r])) }, "example");

describe("recorded model code", () => {
  it("requires one project decision for this domain and keeps the title separate from the edition", () => {
    const unrelated = [
      record("draft", { status: "draft" }), record("old", { status: "superseded" }),
      record("other", { key: "code_of_record.other" }), record("local", { subject: { kind: "element", id: "example" } }),
    ];
    expect(read(...unrelated)).toBeNull();
    expect(read(...unrelated, record("current"))).toEqual({ code: "Code", edition: "2021" });
    expect(read(record("title", { value: "Code 2021", edition: undefined }))).toEqual({ code: "Code 2021", edition: "" });
  });

  it("uses only model-wide recorded decisions for both the code and the project place", () => {
    const rows = [
      record("draft", { status: "draft", value: "Proposed code" }),
      record("site", { key: "jurisdiction", value: "US-VA", status: "draft" }),
      record("local", { subject: { kind: "element", id: "example" }, value: "Local code" }),
      record("current"),
      record("place", { key: "jurisdiction", value: "US-MD" }),
    ];
    const active = readActiveCodeAdoptions({ elements: Object.fromEntries(rows.map((r) => [r.id, r])) });
    expect(active.jurisdiction).toBe("US-MD");
    expect(active.byDomain.example).toMatchObject({ codeName: "Code", edition: "2021", status: "confirmed" });
  });

  it("leaves conflicting or incomplete decisions unresolved in either order", () => {
    const current = record("current");
    for (const value of ["Other Code", "", false]) {
      const other = record("another", { value });
      expect(read(current, other)).toBeNull();
      expect(read(other, current)).toBeNull();
    }
  });
});
