/**
 * @jest-environment node
 *
 * A branch-to-branch merge (#1339) lands through the same commit path as
 * every command, which refuses to change an element a lock on the target
 * holds. The plan must say so before anyone approves it, and `ours` keeps the
 * target's copy of any element, conflicted or not.
 *
 * Fails before the fix: the plan reads clean (the pinned wall is auto-merged,
 * no conflicts), the landing is then refused ("Wall … is locked as existing
 * conditions (Pinned by user)"), and `{ elementId, choose: "ours" }` on that
 * auto-merged wall is ignored, so nothing in the preview names a way through.
 */
import { createDemoModel } from "@permitzip/bim-pack-mechanical/seed";
import {
  DEFAULT_SETTINGS,
  MODEL_SETTINGS_MERGE_ID,
  applyChangeset,
  asElementId,
  executeCommand,
  mergeIntoConflictWords,
  mergeIntoPlanHasWrites,
  mergeResolutionWords,
  mergeTargetLocks,
  planBranchMergeInto,
  planCommit,
  withUpgradePolicy,
  type BimElement,
  type BranchMergeIntoInput,
  type Command,
  type ElementAt,
  type ElementId,
  type MergeResolution,
  type ModelState,
} from "../src";

const now = () => "2026-12-18T00:00:00.000Z";
const pat = { id: "pat", name: "Pat", kind: "human" } as const;
const WALL = asElementId("wall-storefront");
const SD1 = asElementId("sd-1");

/** Commit through the kernel's own commit path, element-core writes allowed (every peer of this release reads them). */
function commit(head: ModelState, command: Command, actor: { readonly id: string; readonly name: string; readonly kind: "human" } = pat): ModelState {
  const result = withUpgradePolicy(() => true, () => planCommit(head, [], { idempotencyKey: `locks-${head.revision}-${command.type}`, baseRevision: head.revision, actor, command }, now));
  if (!result.ok) throw new Error(result.error.message);
  expect(applyChangeset(head, result.changeset)).toEqual(result.model);
  return result.model;
}

const at = (model: ModelState): ElementAt => (id: ElementId) => model.elements[id] ?? null;

/** The three sides of a merge, and the ids each changed since the base. */
function sides(base: ModelState, target: ModelState, source: ModelState): BranchMergeIntoInput {
  const changed = (from: ModelState, to: ModelState) =>
    [...new Set([...Object.keys(from.elements), ...Object.keys(to.elements)])].filter((id) => from.elements[id] !== to.elements[id]).map(asElementId);
  return { base: at(base), target: at(target), source: at(source), changedOnSource: changed(base, source), changedOnTarget: changed(base, target), targetModel: target };
}

const landing = { type: "merge_branch_part", branchModelId: "merge-locks~facade", discipline: "branch", label: "Merge facade" } as const;

/** Plan, then land the plan on the target as the model server does (`merge_branch_part` with the plan's records). */
function land(target: ModelState, input: BranchMergeIntoInput, resolutions?: readonly MergeResolution[]) {
  const plan = planBranchMergeInto({ ...input, ...(resolutions ? { resolutions } : {}) });
  const context = { mergeLanding: { writes: plan.writes, add: plan.addConnections, remove: plan.removeConnections } };
  return { plan, landed: withUpgradePolicy(() => true, () => executeCommand(target, landing, context)) };
}

/** Demo model with a level and a storefront wall: where both branches start. */
function fork(): ModelState {
  const withLevel = commit(createDemoModel("merge-locks"), { type: "create_level", levelId: "lvl-g", name: "Ground", elevationMm: 0 } as Command);
  return commit(withLevel, {
    type: "create_element", kind: "wall", elementId: WALL, levelId: "lvl-g",
    placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 6000, y: 0 } }, size: { thicknessMm: 150 },
  } as Command);
}

const thicken = (mm: number): Command => ({ type: "set_element_thickness", elementIds: [WALL], thicknessMm: mm }) as Command;
const pin = { type: "lock_elements", elementIds: [WALL], state: "existing", reason: "Pinned by user" } as Command;
const thicknessOf = (model: ModelState) => (model.elements[WALL] as { thickness?: number } | undefined)?.thickness;

describe("merge into a branch that pins what the merge changes", () => {
  const base = fork();
  // The source thickens the wall and adds a level; the target pins the wall (a different field: it auto-merges).
  const source = commit(commit(base, thicken(300)), { type: "create_level", levelId: "lvl-roof", name: "Roof", elevationMm: 9000 } as Command);
  const target = commit(base, pin);

  test("without the target's locks the plan reads clean and the landing is refused: the bug the plan now prevents", () => {
    const { targetModel: _omit, ...noLocks } = sides(base, target, source);
    const { plan, landed } = land(target, noLocks);
    expect(plan.conflicts).toEqual([]);
    expect(plan.autoMergedIds).toContain(WALL);
    expect(landed).toMatchObject({ ok: false, error: { code: "locked", message: expect.stringContaining("is locked as existing conditions (Pinned by user)") } });
  });

  test("the plan names the pinned wall as locked_on_target, with the lock's kind, reason and who pinned it", () => {
    const plan = planBranchMergeInto(sides(base, target, source));
    expect(plan.conflicts).toEqual([
      expect.objectContaining({ elementId: WALL, kind: "locked_on_target", lock: { kind: "existing", reason: "Pinned by user", by: "pat" } }),
    ]);
    const words = plan.conflicts[0]!.words;
    expect(words).toContain("is locked on the target as existing conditions (Pinned by user), by pat");
    expect(words).toContain("building.unlock");
    expect(words).toContain(`resolve ${WALL} with "ours"`);
    // It no longer reads as a change that lands.
    expect(plan.edits).not.toContain(WALL);
    expect(plan.autoMergedIds).not.toContain(WALL);
    expect(plan.writes.map((w) => w.elementId)).not.toContain(WALL);
    expect(plan.creates).toEqual(["lvl-roof"]);
    expect(mergeIntoConflictWords(plan.conflicts, "Unified set", "Facade")).toMatch(/^1 element this merge would change is locked or pinned on "Unified set" \(wall-storefront\).*choose: "ours".*Then preview again\.$/);
  });

  test("ours on the auto-merged wall keeps the target's copy: the plan is clean and the landing succeeds", () => {
    const resolutions = [
      { elementId: WALL, choose: "ours" as const },
      { elementId: asElementId("wall-nowhere"), choose: "ours" as const },
    ];
    const { plan, landed } = land(target, sides(base, target, source), resolutions);
    expect(plan.conflicts).toEqual([]);
    expect(plan.autoMergedIds).not.toContain(WALL);
    expect(plan.creates).toEqual(["lvl-roof"]);
    expect(plan.edits).toEqual([]);
    expect(plan.resolutions).toEqual([
      expect.objectContaining({ elementId: WALL, choose: "ours", outcome: "applied" }),
      expect.objectContaining({ elementId: "wall-nowhere", choose: "ours", outcome: "unmatched" }),
    ]);
    expect(mergeResolutionWords(plan.resolutions)).toBe("Resolutions: 1 applied; 1 matched nothing in this merge (wall-nowhere).");
    if (!landed.ok) throw new Error(landed.error.message);
    expect(thicknessOf(landed.model)).toBe(150);
    expect(landed.model.elements[WALL]).toMatchObject({ locked: { state: "existing", reason: "Pinned by user" } });
    expect(landed.model.elements["lvl-roof"]).toBeDefined();
  });

  test("a resolution that can't help is reported, never silently ignored", () => {
    const plan = planBranchMergeInto({ ...sides(base, target, source), resolutions: [{ elementId: WALL, choose: "theirs" }, { elementId: asElementId("lvl-roof"), field: "name", choose: "ours" }] });
    // theirs on a wall without a field conflict changes nothing: the lock still holds it.
    expect(plan.conflicts).toEqual([expect.objectContaining({ elementId: WALL, kind: "locked_on_target" })]);
    expect(plan.resolutions).toEqual([
      expect.objectContaining({ elementId: WALL, outcome: "not_applied", words: expect.stringContaining('Resolve the whole element with "ours"') }),
      expect.objectContaining({ elementId: "lvl-roof", field: "name", outcome: "not_applied" }),
    ]);
  });

  test("after unlocking on the target the merge lands the source's change", () => {
    const unpinned = commit(target, { type: "unlock_elements", elementIds: [WALL] } as Command);
    const { plan, landed } = land(unpinned, sides(base, unpinned, source));
    expect(plan.conflicts).toEqual([]);
    if (!landed.ok) throw new Error(landed.error.message);
    expect(thicknessOf(landed.model)).toBe(300);
  });

  test("a field conflict on a pinned wall carries the lock, so theirs is known up front to need the unlock", () => {
    const both = commit(commit(base, thicken(200)), pin);
    const plan = planBranchMergeInto(sides(base, both, source));
    const conflict = plan.conflicts.find((c) => c.elementId === WALL);
    expect(conflict).toMatchObject({ kind: "both_modified", lock: { kind: "existing", by: "pat" } });
    expect(conflict?.words).toContain("is locked on the target");
    // Settling it with theirs leaves the lock: the landing would still be refused, and the plan says so.
    const theirs = planBranchMergeInto({ ...sides(base, both, source), resolutions: [{ elementId: WALL, choose: "theirs" }] });
    expect(theirs.conflicts).toEqual([expect.objectContaining({ elementId: WALL, kind: "locked_on_target" })]);
    expect(theirs.resolutions).toEqual([expect.objectContaining({ outcome: "applied" })]);
    const ours = planBranchMergeInto({ ...sides(base, both, source), resolutions: [{ elementId: WALL, choose: "ours" }] });
    expect(ours.conflicts).toEqual([]);
  });

  test("the plan's locks are the landing's: removing a wall pinned on the target too", () => {
    // Pinned before the fork; the source unpins and removes it, the target keeps it pinned.
    const pinned = commit(base, pin);
    const removed = commit(commit(pinned, { type: "unlock_elements", elementIds: [WALL] } as Command), { type: "delete_elements", ids: [WALL], policy: "refuse" } as Command);
    const input = sides(pinned, pinned, removed);
    const { targetModel: _omit, ...noLocks } = input;
    expect(land(pinned, noLocks).landed).toMatchObject({ ok: false, error: { code: "locked", elementIds: [WALL] } });
    const plan = planBranchMergeInto(input);
    expect(plan.conflicts).toEqual([expect.objectContaining({ elementId: WALL, kind: "locked_on_target", lock: expect.objectContaining({ kind: "existing" }) })]);
    expect(plan.deletes).toEqual([]);
    const kept = land(pinned, input, [{ elementId: WALL, choose: "ours" }]);
    expect(kept.plan.conflicts).toEqual([]);
    expect(kept.landed.ok).toBe(true);
  });
});

describe("organization locks on the target", () => {
  const base = createDemoModel("merge-org-locks");
  const source = commit(base, { type: "set_terminal_cfm", terminalId: SD1, cfm: 499 } as Command);

  test("a locked group: named with the group, and the landing refuses the same element", () => {
    const grouped = commit(base, { type: "assign_elements_to_group", ids: [SD1], groupId: "grp-existing" } as Command);
    const src = commit(grouped, { type: "set_terminal_cfm", terminalId: SD1, cfm: 499 } as Command);
    const target = commit(grouped, { type: "lock_group", groupId: "grp-existing", locked: true } as Command);
    const input = sides(grouped, target, src);
    const { targetModel: _omit, ...noLocks } = input;
    const refused = land(target, noLocks).landed;
    expect(refused).toMatchObject({ ok: false, error: { code: "locked", elementIds: [SD1] } });
    const plan = planBranchMergeInto(input);
    expect(plan.conflicts).toEqual([expect.objectContaining({ elementId: SD1, kind: "locked_on_target", lock: { kind: "group", name: "Existing to remain" } })]);
    expect(plan.conflicts[0]!.words).toContain('in the locked group "Existing to remain"');
    expect(mergeIntoConflictWords(plan.conflicts, "Unified set", "Facade")).not.toContain("building.unlock");
    // The same element and words the landing gives.
    expect(refused.ok ? [] : refused.error.elementIds).toEqual(plan.conflicts.map((c) => c.elementId));
    expect(plan.conflicts[0]!.words).toContain(refused.ok ? "" : refused.error.message);
  });

  test("a locked element (set_element_locks)", () => {
    const target = commit(base, { type: "set_element_locks", ids: [SD1], locked: true } as Command);
    const input = sides(base, target, source);
    const { targetModel: _omit, ...noLocks } = input;
    expect(land(target, noLocks).landed).toMatchObject({ ok: false, error: { code: "locked" } });
    expect(planBranchMergeInto(input).conflicts).toEqual([expect.objectContaining({ elementId: SD1, kind: "locked_on_target", lock: { kind: "element" } })]);
    const { plan, landed } = land(target, input, [{ elementId: SD1, choose: "ours" }]);
    expect(plan.conflicts).toEqual([]);
    expect(plan.writes.map((w) => w.elementId)).not.toContain(SD1);
    if (!landed.ok) throw new Error(landed.error.message);
    expect(landed.model.elements[SD1]).toBe(target.elements[SD1]);
  });

  test("a new record that would land in the target's locked active group", () => {
    const start = fork();
    const target = commit(commit(start, { type: "set_active_group", groupId: "grp-existing" } as Command), { type: "lock_group", groupId: "grp-existing", locked: true } as Command);
    const src = commit(start, {
      type: "create_element", kind: "wall", elementId: "wall-new", levelId: "lvl-g",
      placement: { kind: "line", start: { x: 0, y: 3000 }, end: { x: 6000, y: 3000 } }, size: { thicknessMm: 150 },
    } as Command);
    const input = sides(start, target, src);
    const { targetModel: _omit, ...noLocks } = input;
    const landed = land(target, noLocks).landed;
    expect(landed).toMatchObject({ ok: false, error: { code: "locked", elementIds: ["wall-new"] } });
    const plan = planBranchMergeInto(input);
    expect(plan.conflicts).toEqual([expect.objectContaining({ elementId: "wall-new", kind: "locked_on_target", lock: { kind: "group", name: "Existing to remain" } })]);
    expect(plan.conflicts[0]!.words).toContain(landed.ok ? "" : landed.error.message);
    expect(mergeTargetLocks(target, [{ elementId: asElementId("wall-new"), record: src.elements["wall-new"]! }]).map((l) => l.elementId)).toEqual(["wall-new"]);
    // ours keeps it out: nothing new lands in the locked group.
    expect(land(target, input, [{ elementId: asElementId("wall-new"), choose: "ours" }]).plan.conflicts).toEqual([]);
  });
});

describe("ours keeps the target's copy of an element without a conflict", () => {
  const part = (id: string, values: Record<string, unknown>, extra: Record<string, unknown> = {}): BimElement =>
    ({ id: asElementId(id), kind: "part", typeId: "t-equip", discipline: "discipline_a", mark: id, values, version: 1, ...extra }) as unknown as BimElement;
  const reader = (records: readonly BimElement[]): ElementAt => {
    const byId = new Map(records.map((r) => [r.id, r] as const));
    return (id) => byId.get(id) ?? null;
  };
  const ids = (...xs: string[]) => xs.map(asElementId);

  test("an auto-merged record: ours drops the incoming change; a field resolution there is reported as not applied", () => {
    const input = {
      base: reader([part("p1", { cfm: 100, serves: "A" })]),
      target: reader([part("p1", { cfm: 100, serves: "A2" })]),
      source: reader([part("p1", { cfm: 140, serves: "A" })]),
      changedOnSource: ids("p1"),
      changedOnTarget: ids("p1"),
    };
    expect(planBranchMergeInto(input).autoMergedIds).toEqual(ids("p1"));
    const ours = planBranchMergeInto({ ...input, resolutions: [{ elementId: asElementId("p1"), choose: "ours" }] });
    expect(ours).toMatchObject({ writes: [], autoMergedIds: [], conflicts: [], resolutions: [expect.objectContaining({ outcome: "applied" })] });
    const field = planBranchMergeInto({ ...input, resolutions: [{ elementId: asElementId("p1"), field: "values.cfm", choose: "ours" }] });
    expect(field.writes.map((w) => w.elementId)).toEqual(ids("p1"));
    expect(field.resolutions).toEqual([expect.objectContaining({ outcome: "not_applied" })]);
  });

  test("a new record kept out: a carried record that uses it conflicts instead of dangling", () => {
    const level = { id: asElementId("lvl-x"), kind: "level", name: "X", elevationMm: 0, version: 1 } as unknown as BimElement;
    const input = {
      base: reader([]),
      target: reader([]),
      source: reader([level, part("p2", { cfm: 1 }, { levelId: "lvl-x" })]),
      changedOnSource: ids("lvl-x", "p2"),
      changedOnTarget: [],
    };
    const plan = planBranchMergeInto({ ...input, resolutions: [{ elementId: asElementId("lvl-x"), choose: "ours" }] });
    expect(plan.writes).toEqual([]);
    expect(plan.conflicts).toEqual([expect.objectContaining({ elementId: "p2", kind: "deleted_on_main", dependentIds: ["lvl-x"] })]);
    const both = planBranchMergeInto({ ...input, resolutions: [{ elementId: asElementId("lvl-x"), choose: "ours" }, { elementId: asElementId("p2"), choose: "ours" }] });
    expect(both.conflicts).toEqual([]);
    expect(mergeIntoPlanHasWrites(both)).toBe(false);
    // A chain: a record that uses one left out for that reason is left out too.
    const chained = planBranchMergeInto({
      ...input,
      source: reader([level, part("p2", { cfm: 1 }, { levelId: "lvl-x" }), part("p3", { cfm: 1 }, { hostId: "p2" })]),
      changedOnSource: ids("lvl-x", "p2", "p3"),
      resolutions: [{ elementId: asElementId("lvl-x"), choose: "ours" }],
    });
    expect(chained.writes).toEqual([]);
    expect(chained.conflicts.map((c) => [c.elementId, c.dependentIds])).toEqual([["p2", ["lvl-x"]], ["p3", ["p2"]]]);
  });

  test("model settings: ours on the whole of them keeps the target's when they don't conflict", () => {
    const changed = { ...DEFAULT_SETTINGS, unitSystem: DEFAULT_SETTINGS.unitSystem === "metric" ? "imperial" : "metric" } as typeof DEFAULT_SETTINGS;
    const input = { base: reader([]), target: reader([]), source: reader([]), changedOnSource: [], changedOnTarget: [], settings: { base: DEFAULT_SETTINGS, target: DEFAULT_SETTINGS, source: changed } };
    expect(planBranchMergeInto(input).settings).not.toBeNull();
    const ours = planBranchMergeInto({ ...input, resolutions: [{ elementId: MODEL_SETTINGS_MERGE_ID, choose: "ours" }] });
    expect(ours.settings).toBeNull();
    expect(ours.resolutions).toEqual([expect.objectContaining({ outcome: "applied" })]);
  });
});
