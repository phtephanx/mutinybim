// SPDX-License-Identifier: Apache-2.0
import { disciplineBriefMarkdown, prepareDisciplineBrief, projectIntakeBoard, type PortableDisciplineBriefInput } from "../src/coordination/project-intake";

const original = { id: "original", revision: "02", sha256: `sha256:${"a".repeat(64)}` };
const incoming = {
  project: "Synthetic project",
  inventory: [
    { pin: original, name: "Signed plan", project: "Synthetic project", group: "signed-original", codeHint: "A-01", opened: "complete", signatureEvidence: `sha256:${"a".repeat(64)}` },
    { pin: { ...original, id: "editable" }, name: "Editable design", project: "Synthetic project", group: "editable", codeHint: "A-01", opened: "complete" },
    { pin: { ...original, id: "supplement" }, name: "Clarification", project: "Synthetic project", group: "supplement", opened: "truncated" },
    { pin: { ...original, id: "template" }, name: "Reusable design structure", project: "shared-reference", group: "template", opened: "complete" },
    { pin: { ...original, id: "external" }, name: "Foreign synthetic name", project: "Other project", group: "signed-original", codeHint: "A-01", opened: "complete" },
    { pin: { ...original, id: "unknown" }, name: "Unknown input", project: "Synthetic project", group: "undefined", opened: "not-read" },
  ],
  requirements: [
    { id: "plan", label: "Signed plan", discipline: "structure", expectedKind: "signed-original", candidateCode: "a-01", expectedRevision: "02" },
    { id: "section", label: "Missing section", discipline: "structure", expectedKind: "editable", candidateCode: "S-02" },
  ],
  confirmations: [],
} satisfies PortableDisciplineBriefInput["intake"];

test("groups actual received documents and never treats a candidate or empty deliverable as confirmed", () => {
  const result = projectIntakeBoard(incoming);
  expect(result.documents.map((d) => d.category)).toEqual(["signed-original", "editable", "supplement", "template", "out-of-project", "undefined"]);
  expect(JSON.stringify(result)).not.toContain("Foreign synthetic name");
  expect(result.requirements).toMatchObject([
    { status: "candidate", candidates: [original], confirmed: null },
    { status: "missing", candidates: [], confirmed: null },
  ]);
});

test.each(["v1", "v2"] as const)("the %s intake respects exact revisions and project scope in source order", (version) => {
  const current = { ...incoming.inventory[0], codeHint: "Étage" };
  const older = { ...current, pin: { ...original, id: "older", revision: "01" } };
  const common = { ...incoming.requirements[0], candidateCode: "e\u0301tage" };
  const input = {
    ...incoming,
    inventory: [older, current, ...incoming.inventory.slice(1).map((item) => ({ ...item, codeHint: current.codeHint }))],
    requirements: [
      { ...common, id: "all", expectedRevision: undefined }, common,
      { ...common, id: "template", expectedKind: "template" },
    ],
  };
  const result = version === "v1" ? projectIntakeBoard(input) : projectIntakeBoard(input, "v2");
  expect(result.requirements.map((item) => item.candidates)).toEqual([
    [older.pin, original], [original], [incoming.inventory[3]?.pin],
  ]);
});

test("a stale receipt and truncated read each remain non-confirmed", () => {
  const confirmation = { requirementId: "plan", pin: original, reviewedBy: "Synthetic reviewer" };
  const edited = { ...incoming.inventory[0]!, pin: { ...original, sha256: `sha256:${"b".repeat(64)}` } };
  expect(projectIntakeBoard({ ...incoming, confirmations: [confirmation], inventory: [edited] }).requirements[0]?.status).toBe("stale-review");
  const result = projectIntakeBoard({ ...incoming, confirmations: [confirmation], inventory: [{ ...incoming.inventory[0], opened: "truncated" }] });
  expect(result.requirements[0]?.status).toBe("incomplete-read");
});

test("brief exports reviewed in-scope facts, exact sources and a truncation warning, excluding private and unmatched values", () => {
  const result = prepareDisciplineBrief({
    intake: { ...incoming, requirements: incoming.requirements.map((slot) => ({ ...slot, owner: "PRIVATE OWNER" })), confirmations: [{ requirementId: "plan", pin: original, reviewedBy: "Synthetic reviewer" }] },
    discipline: "structure",
    scope: ["Review stair opening"],
    permission: "preview-and-ask",
    facts: [
      { id: "confirmed", field: "Approved opening", statement: "Opening is centred on A-01.", discipline: "structure", basis: original, visibility: "discipline" },
      { id: "unreviewed", field: "Depth", statement: "UNREVIEWED SYNTHETIC VALUE", discipline: "structure", basis: { ...original, revision: "00" }, visibility: "discipline" },
      { id: "private", field: "Notes", statement: "PRIVATE SYNTHETIC NOTE", discipline: "structure", basis: original, visibility: "internal" },
      { id: "other", field: "Notes", statement: "OTHER SYNTHETIC DISCIPLINE", discipline: "civil", basis: original, visibility: "discipline" },
    ],
    decisions: [{ id: "confirm-frame", label: "Confirm frame layout", ownerRole: "Designer" }],
    importedInstructions: "truncated",
  });
  expect(result).toMatchObject({ readiness: "needs-review", permission: "preview-and-ask",
    facts: [{ id: "confirmed" }], missing: [{ id: "section" }], outstandingFacts: [{ id: "unreviewed", field: "Depth" }] });
  const markdown = disciplineBriefMarkdown(result);
  expect(markdown).toContain(original.sha256);
  expect(markdown).toContain("Unseen instructions were not reviewed.");
  expect(markdown).toContain("Confirm frame layout");
  expect(markdown).not.toMatch(/PRIVATE OWNER|PRIVATE SYNTHETIC|UNREVIEWED SYNTHETIC|OTHER SYNTHETIC/);
  expect(JSON.stringify(result)).not.toMatch(/PRIVATE OWNER|PRIVATE SYNTHETIC|UNREVIEWED SYNTHETIC|OTHER SYNTHETIC/);
});

describe("missing-items board: exact owners and separate counts (backlog G05)", () => {
  const unsignedPin = { ...original, id: "unsigned" };
  const issue = {
    ...incoming,
    inventory: [
      ...incoming.inventory,
      { pin: unsignedPin, name: "Unsigned revision", project: "Synthetic project", group: "signed-original", codeHint: "A-02", opened: "complete" },
      { pin: { ...original, id: "supplement-round-03", revision: "03" }, name: "Round 03", project: "Synthetic project", group: "supplement", opened: "not-read" },
    ],
    requirements: [
      { ...incoming.requirements[0]!, owner: "Synthetic designer" },
      { ...incoming.requirements[1]!, owner: "Synthetic supplier" },
      { id: "elevation", label: "Signed elevation", discipline: "structure", expectedKind: "signed-original", candidateCode: "A-02" },
    ],
  } satisfies PortableDisciplineBriefInput["intake"];

  test("each slot names its declared owner, and an unowned slot says so instead of borrowing one", () => {
    const board = projectIntakeBoard(issue, "v2");
    expect(board.requirements.map((r) => [r.id, r.owner, r.status])).toEqual([
      ["plan", "Synthetic designer", "candidate"],
      ["section", "Synthetic supplier", "missing"],
      ["elevation", null, "candidate"],
    ]);
  });

  test("signed with evidence, signed without, supplement, unknown and absent inputs are counted apart", () => {
    const board = projectIntakeBoard(issue, "v2");
    expect(board.schema).toBe("project-intake-board/v2");
    expect(board.counts).toEqual({
      documents: {
        "signed-with-evidence": 1, "signed-without-evidence": 1, editable: 1, supplement: 2,
        template: 1, undefined: 1, "out-of-project": 1,
      },
      requirements: { confirmed: 0, candidate: 2, missing: 1, "stale-review": 0, "incomplete-read": 0, "signature-evidence-missing": 0 },
      requirementsWithoutOwner: 1,
      supplementRevisions: [{ revision: "02", count: 1 }, { revision: "03", count: 1 }],
    });
  });

  test("the default still reproduces the pinned v1 receipt without silently dropping owners", () => {
    const old = projectIntakeBoard(incoming);
    expect(old.schema).toBe("project-intake-board/v1");
    expect(old.sha256).toBe("sha256:cec1a0838531eb0813485deee2ce8f2edbb1fd0e69ff33890e7eaed52b401074");
    expect(old).toEqual(projectIntakeBoard(incoming, "v1"));
    expect(() => projectIntakeBoard(issue)).toThrow("Choose v2 to include intake slot owners");
    expect(projectIntakeBoard(incoming, "v2").sha256).not.toBe(old.sha256);
  });

  test("a declared owner affects the receipt, not the source review decision", () => {
    const review = { requirementId: "plan", pin: original, reviewedBy: "Synthetic reviewer" };
    const before = projectIntakeBoard({ ...issue, confirmations: [review] }, "v2");
    const unassigned = incoming.requirements[0]!;
    const after = projectIntakeBoard({ ...issue, confirmations: [review],
      requirements: [unassigned, ...issue.requirements.slice(1)],
    }, "v2");
    expect(after.sha256).not.toBe(before.sha256);
    expect(after.requirements[0]).toMatchObject({ status: "confirmed", owner: null, confirmed: review });
    expect(after.counts.requirements).toEqual(before.counts.requirements);
    expect(after.counts.requirementsWithoutOwner).toBe(before.counts.requirementsWithoutOwner + 1);
  });

  test("a changed source pin is stale and an exact incomplete read still is not confirmed", () => {
    const review = { requirementId: "plan", pin: original, reviewedBy: "Synthetic reviewer" };
    const exact = projectIntakeBoard({ ...issue, confirmations: [review] }, "v2");
    expect(exact.basis).toBe("supplied-metadata");
    expect(exact.requirements[0]).toMatchObject({ status: "confirmed", owner: "Synthetic designer", confirmed: review, reviewClaim: review });

    const truncated = projectIntakeBoard({ ...issue, confirmations: [review], inventory: [
      { ...issue.inventory[0], opened: "truncated" }, ...issue.inventory.slice(1),
    ] }, "v2");
    expect(truncated.requirements[0]).toMatchObject({ status: "incomplete-read", owner: "Synthetic designer", confirmed: null, reviewClaim: review });
    expect(truncated.counts.requirements).toMatchObject({ "incomplete-read": 1, confirmed: 0 });
    const stale = projectIntakeBoard({ ...issue, confirmations: [review], inventory: [
      { ...issue.inventory[0], pin: { ...original, sha256: "sha256:" + "d".repeat(64) } }, ...issue.inventory.slice(1),
    ] }, "v2");
    expect(stale.requirements[0]).toMatchObject({ status: "stale-review", confirmed: null, reviewClaim: null });
    expect(stale.sha256).not.toBe(exact.sha256);
  });

  test("a confirmed unsigned original stays apart from a signed one, and the receipt covers the counts", () => {
    const before = projectIntakeBoard(issue, "v2");
    const after = projectIntakeBoard({ ...issue, confirmations: [{ requirementId: "elevation", pin: unsignedPin, reviewedBy: "Synthetic reviewer" }] }, "v2");
    expect(after.requirements[2]).toMatchObject({ status: "signature-evidence-missing", owner: null, confirmed: null, reviewClaim: { pin: unsignedPin } });
    expect(after.counts.requirements).toMatchObject({ candidate: 1, "signature-evidence-missing": 1, confirmed: 0 });
    expect(after.counts.documents["signed-with-evidence"]).toBe(1);
    expect(after.sha256).not.toBe(before.sha256);
  });
});
