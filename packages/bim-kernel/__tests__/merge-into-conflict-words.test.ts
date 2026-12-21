/**
 * A branch-to-branch merge's conflict words name the two branches and say how
 * to settle the conflict there: resolve with ours / theirs / custom, then
 * preview the merge again.
 *
 * Fails before the fix: merging branch "Plumbing" into branch "Unified set"
 * said a wall "was removed on Main after this branch started" and told the
 * person to "put it back on Main, then propose again", though nothing was
 * removed on Main and a branch-to-branch merge is never proposed. A record
 * carried onto a level the target removed said "the receiving side". A merge
 * into Main keeps its words (control).
 */
import {
  asElementId,
  planBranchMergeInto,
  threeWayMerge,
  type BimElement,
  type ElementAt,
  type ElementId,
} from "../src/index";

const ids = (...xs: string[]) => xs.map(asElementId);
const level = (id: string, name: string): BimElement => ({ id: asElementId(id), kind: "level", name, elevationMm: 0, version: 1, authoredRev: {} }) as unknown as BimElement;
const wall = (id: string, levelId: string, mark: string, heightMm = 3000): BimElement =>
  ({ id: asElementId(id), kind: "wall", mark, heightMm, levelId, partition: { level: levelId, zone: "z", discipline: "architecture" }, placement: { kind: "line", levelId, start: { x: 0, y: 0 }, end: { x: 1000, y: 0 } }, version: 1, authoredRev: {} }) as unknown as BimElement;

function reader(records: readonly BimElement[]): ElementAt {
  const byId = new Map(records.map((r) => [r.id, r] as const));
  return (id: ElementId) => byId.get(id) ?? null;
}

const sides = { receiving: '"Unified set"', incoming: '"Plumbing"' };
const base = [level("L1", "Level 1"), level("L2", "Level 2"), wall("w1", "L1", "W-1")];

describe("branch-to-branch conflict words name both branches", () => {
  test("removed on the target, changed on the source: names the target and says to resolve, then preview again", () => {
    const plan = planBranchMergeInto({
      base: reader(base),
      target: reader([level("L1", "Level 1"), level("L2", "Level 2")]),
      source: reader([level("L1", "Level 1"), level("L2", "Level 2"), wall("w1", "L1", "W-1", 3600)]),
      changedOnSource: ids("w1"),
      changedOnTarget: ids("w1"),
      sides,
    });
    expect(plan.conflicts).toEqual([expect.objectContaining({ elementId: "w1", kind: "deleted_on_main" })]);
    const words = plan.conflicts[0]!.words;
    expect(words).toBe('W-1 was removed on "Unified set" since the merge base, but "Plumbing" changed it. Resolve w1 with "ours" to leave it removed, "theirs" to bring back the copy on "Plumbing", or "custom", then preview the merge again.');
    expect(words).not.toMatch(/Main|propose/);
  });

  test("removed on the source, changed on the target", () => {
    const plan = planBranchMergeInto({
      base: reader(base),
      target: reader([...base.slice(0, 2), wall("w1", "L1", "W-1", 3600)]),
      source: reader(base.slice(0, 2)),
      changedOnSource: ids("w1"),
      changedOnTarget: ids("w1"),
      sides,
    });
    expect(plan.conflicts).toEqual([expect.objectContaining({ elementId: "w1", kind: "deleted_on_branch" })]);
    expect(plan.conflicts[0]!.words).toBe('"Plumbing" removes W-1, but "Unified set" changed it since the merge base. Resolve w1 with "ours" to keep the copy on "Unified set", "theirs" to remove it, or "custom", then preview the merge again.');
  });

  test("both changed the same field: names both branches", () => {
    const plan = planBranchMergeInto({
      base: reader(base),
      target: reader([...base.slice(0, 2), wall("w1", "L1", "W-1", 3300)]),
      source: reader([...base.slice(0, 2), wall("w1", "L1", "W-1", 3600)]),
      changedOnSource: ids("w1"),
      changedOnTarget: ids("w1"),
      sides,
    });
    expect(plan.conflicts).toEqual([expect.objectContaining({ elementId: "w1", kind: "both_modified", fields: [expect.objectContaining({ path: "heightMm" })] })]);
    expect(plan.conflicts[0]!.words).toBe('"Unified set" and "Plumbing" both changed W-1, differently. Resolve w1 with "ours" to keep the one on "Unified set", "theirs" to take the one on "Plumbing", or "custom", then preview the merge again.');
  });

  test("a carried record on a level the target removed names the target, not the receiving side", () => {
    const plan = planBranchMergeInto({
      base: reader(base),
      target: reader([level("L1", "Level 1"), wall("w1", "L1", "W-1")]),
      source: reader([...base, wall("w2", "L2", "W-2")]),
      changedOnSource: ids("w2"),
      changedOnTarget: ids("L2"),
      sides,
    });
    expect(plan.conflicts).toEqual([expect.objectContaining({ elementId: "w2", kind: "deleted_on_main", dependentIds: ["L2"] })]);
    expect(plan.conflicts[0]!.words).toBe('W-2 uses Level 2, which "Unified set" removed since the merge base. Drop W-2 (resolve w2 with "ours"), give it a value that uses what is still there ("custom"), or put Level 2 back, then preview the merge again.');
  });

  test("a removal the target still uses names the target", () => {
    const plan = planBranchMergeInto({
      base: reader(base),
      target: reader([...base, wall("w2", "L2", "W-2")]),
      source: reader([level("L1", "Level 1"), wall("w1", "L1", "W-1")]),
      changedOnSource: ids("L2"),
      changedOnTarget: ids("w2"),
      sides,
    });
    expect(plan.conflicts).toEqual([expect.objectContaining({ elementId: "L2", kind: "deleted_on_branch", dependentIds: ["w2"] })]);
    expect(plan.conflicts[0]!.words).toContain('kept on "Unified set" still uses it (w2)');
    expect(plan.conflicts[0]!.words).toMatch(/then preview the merge again\.$/);
  });

  test("without names, a branch-to-branch plan still never says Main", () => {
    const plan = planBranchMergeInto({
      base: reader(base),
      target: reader(base.slice(0, 2)),
      source: reader([...base.slice(0, 2), wall("w1", "L1", "W-1", 3600)]),
      changedOnSource: ids("w1"),
      changedOnTarget: ids("w1"),
    });
    expect(plan.conflicts[0]!.words).toContain("was removed on the target branch since the merge base, but the source branch changed it.");
    expect(plan.conflicts[0]!.words).not.toMatch(/Main|propose/);
  });

  test("a merge into Main keeps its words (control)", () => {
    const merged = threeWayMerge(reader(base), reader(base.slice(0, 2)), reader([...base.slice(0, 2), wall("w1", "L1", "W-1", 3600)]), ids("w1"), ids("w1"));
    expect(merged.conflicts[0]!.words).toBe("W-1 was removed on Main after this branch started, but this branch changed it. Remove it on the branch too, or put it back on Main, then propose again.");
    const stranded = threeWayMerge(reader(base), reader([level("L1", "Level 1"), wall("w1", "L1", "W-1")]), reader([...base, wall("w2", "L2", "W-2")]), ids("w2"), ids("L2"));
    expect(stranded.conflicts[0]!.words).toContain("which the receiving side removed since the base");
  });
});
