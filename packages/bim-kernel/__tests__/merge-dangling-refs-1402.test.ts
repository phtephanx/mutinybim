/**
 * #1402: a merge never strands records on a level (or any host) it removes.
 *
 * One branch re-created per-building levels and deleted "Level 6" and
 * "Roof"; another drew walls, a slab and a roof on those levels. Merging the
 * first into the second used to report `conflicts: []` and land the
 * deletes, leaving walls and slabs whose `levelId` / `partition.level`
 * named nothing. The removal now conflicts with the records that still use
 * it, keyed on the removed record, and nothing is written for it; "ours"
 * keeps it, "theirs" stays refused while anything uses it. The same check
 * guards a carried record that uses something the receiving side removed,
 * merges into Main and rebases (the shared three-way merge).
 */
import {
  asElementId,
  mergeDependencies,
  mergeReferencedIds,
  planBranchMergeInto,
  resolveThreeWayMerge,
  threeWayMerge,
  type BimElement,
  type ElementAt,
  type ElementId,
} from "../src/index";

const ids = (...xs: string[]) => xs.map(asElementId);
const level = (id: string, name: string, elevationMm: number): BimElement => ({ id: asElementId(id), kind: "level", name, elevationMm, version: 1, authoredRev: {} }) as unknown as BimElement;
const wall = (id: string, levelId: string): BimElement =>
  ({ id: asElementId(id), kind: "wall", levelId, partition: { level: levelId, zone: "z", discipline: "architecture" }, placement: { kind: "line", levelId, start: { x: 0, y: 0 }, end: { x: 1000, y: 0 } }, version: 1, authoredRev: {} }) as unknown as BimElement;
const slab = (id: string, levelId: string): BimElement => ({ id: asElementId(id), kind: "slab", partition: { level: levelId, zone: "z", discipline: "structure" }, version: 1, authoredRev: {} }) as unknown as BimElement;

function reader(records: readonly BimElement[]): ElementAt {
  const byId = new Map(records.map((r) => [r.id, r] as const));
  return (id: ElementId) => byId.get(id) ?? null;
}

describe("merges and the records a removal would strand (#1402)", () => {
  const base = [level("L6", "Level 6", 18000), level("ROOF", "Roof", 21000), level("L1", "Level 1", 0)];
  // Source: per-building levels replace Level 6 and Roof.
  const source = [level("L1", "Level 1", 0), level("A6", "Bldg A Level 6", 18000), level("AR", "Bldg A Roof", 21000)];
  const changedOnSource = ids("L6", "ROOF", "A6", "AR");
  // Target: work on Level 6 and the Roof since the fork, and a wall on Level 1 that stays fine.
  const targetWork = [wall("w1", "L6"), wall("w2", "L6"), slab("s1", "ROOF"), wall("w3", "L1")];
  const target = [...base, ...targetWork];
  const changedOnTarget = ids("w1", "w2", "s1", "w3");

  test("names every level reference a record carries", () => {
    expect(mergeReferencedIds(wall("w1", "L6"))).toEqual(["L6"]);
    expect(mergeReferencedIds(slab("s1", "ROOF"))).toEqual(["ROOF"]);
  });

  test("a wall tied to a surface needs that same support for partial landing and deletion checks", () => {
    const roof = slab("deck", "ROOF");
    const tied = {
      ...wall("w", "L1"),
      placement: { kind: "line", levelId: "L1", start: { x: 0, y: 0 }, end: { x: 1000, y: 0 }, topSurface: { to: "structure", elementId: roof.id } },
    } as unknown as BimElement;
    const current = [...base, roof];
    const result = threeWayMerge(reader(current), reader([...current, tied]), reader(base), [roof.id], [tied.id]);
    expect(result.conflicts).toMatchObject([{ elementId: roof.id, dependentIds: [tied.id] }]);
    expect(result.writes).toEqual([]);
    const dependencies = mergeDependencies(new Map([[tied.id, tied], [roof.id, roof]]), { connectionsOf: () => [] });
    expect(dependencies.get(tied.id)).toEqual([roof.id]);
  });

  test("branch-to-branch: the level deletes conflict with the records on them; nothing is orphaned", () => {
    const plan = planBranchMergeInto({ base: reader(base), target: reader(target), source: reader(source), changedOnSource, changedOnTarget });
    expect(plan.conflicts).toEqual(expect.arrayContaining([
      expect.objectContaining({ elementId: "L6", kind: "deleted_on_branch", dependentIds: ["w1", "w2"], words: expect.stringContaining("Level 6") }),
      expect.objectContaining({ elementId: "ROOF", kind: "deleted_on_branch", dependentIds: ["s1"] }),
    ]));
    expect(plan.conflicts).toHaveLength(2);
    expect(plan.deletes).toEqual([]);
    expect(plan.creates).toEqual(ids("A6", "AR"));
    // Whatever lands, no live record on the result names a level that is gone.
    const result = new Map(target.map((r) => [r.id, r] as const));
    for (const w of plan.writes) w.record ? result.set(w.elementId, w.record) : result.delete(w.elementId);
    for (const el of result.values()) for (const ref of mergeReferencedIds(el)) expect(result.has(ref)).toBe(true);
  });

  test('"ours" keeps the level; "theirs" stays a conflict while anything uses it', () => {
    const plan = planBranchMergeInto({ base: reader(base), target: reader(target), source: reader(source), changedOnSource, changedOnTarget, resolutions: [{ elementId: asElementId("L6"), choose: "ours" }, { elementId: asElementId("ROOF"), choose: "theirs" }] });
    expect(plan.conflicts.map((c) => c.elementId)).toEqual(["ROOF"]);
    expect(plan.deletes).toEqual([]);
  });

  test("with nothing on the level, the delete merges cleanly (control)", () => {
    const plan = planBranchMergeInto({ base: reader(base), target: reader([...base, wall("w3", "L1")]), source: reader(source), changedOnSource, changedOnTarget: ids("w3") });
    expect(plan.conflicts).toEqual([]);
    expect(plan.deletes).toEqual(ids("L6", "ROOF"));
  });

  test("a carried record on a level the receiving side removed conflicts (Main merge and rebase share it)", () => {
    // Main removed Level 6; the branch drew a wall on it.
    const main = reader([level("L1", "Level 1", 0)]);
    const branch = reader([...base, wall("bw", "L6")]);
    const merged = threeWayMerge(reader(base), main, branch, ids("bw"), ids("L6"));
    expect(merged.conflicts).toEqual([expect.objectContaining({ elementId: "bw", kind: "deleted_on_main", dependentIds: ["L6"] })]);
    expect(merged.writes).toEqual([]);
    const dropped = resolveThreeWayMerge(reader(base), main, branch, ids("bw"), ids("L6"), [{ elementId: asElementId("bw"), choose: "ours" }]);
    expect(dropped.conflicts).toEqual([]);
    expect(dropped.writes).toEqual([]);
    const moved = resolveThreeWayMerge(reader(base), main, branch, ids("bw"), ids("L6"), [{ elementId: asElementId("bw"), choose: "custom", value: wall("bw", "L1") }]);
    expect(moved.conflicts).toEqual([]);
    expect(moved.writes).toEqual([{ elementId: "bw", record: expect.objectContaining({ levelId: "L1" }) }]);
  });
});

describe("a removal waits for what still stands on it on the receiving side", () => {
  const rec = (id: string, kind: string, extra: Record<string, unknown> = {}) => ({ id: asElementId(id), kind, version: 1, authoredRev: {}, ...extra }) as unknown as BimElement;
  const link = (id: string, realizedBy: string[], extra: Record<string, unknown> = {}) => rec(id, "service_link", { source: { elementId: "panel", positions: [] }, members: [], realizedBy, ...extra });
  const order = (main: readonly BimElement[], branch: Record<string, BimElement | null>) =>
    Object.fromEntries(mergeDependencies(new Map(Object.entries(branch).map(([id, el]) => [asElementId(id), el])), { connectionsOf: () => [], targetOf: reader(main) }));
  const old = rec("old", "slab");
  const gone = { ...old, deleted: true } as unknown as BimElement;

  test.each([["dropped", null], ["marked deleted", gone]])("the record is %s", (_how, removed) => {
    // Moved off it, or removed too: either way the removal can't land first.
    expect(order([old, link("c", ["old"])], { old: removed, c: link("c", []) })).toEqual({ old: ["c"] });
    expect(order([old, link("c", ["old"])], { old: removed, c: null })).toEqual({ old: ["c"] });
    expect(order([old, link("c", ["old"])], { old: removed, c: link("c", ["old"], { deleted: true }) })).toEqual({ old: ["c"] });
  });

  test("a removal nothing on the receiving side stands on waits for nothing", () => {
    expect(order([old, link("c", [])], { old: null, c: link("c", [], { description: "New" }) })).toEqual({});
    // Made and removed on the branch: the receiving side never had it.
    expect(order([link("c", [])], { old: gone, c: link("c", [], { description: "New" }) })).toEqual({});
    // Without the receiving side's records only what the branch needs is ordered.
    expect(mergeDependencies(new Map([[old.id, null], [asElementId("c"), link("c", [])]]), { connectionsOf: () => [] }).size).toBe(0);
  });

  test("a run moved to the other port on the same equipment waits for both records", () => {
    const unit = (port: string) => rec("unit", "part", { links: { [port]: { elementId: "pipe", port: "start" } } });
    const pipe = (port: string) => rec("pipe", "run_segment", { links: { start: { elementId: "unit", port } }, branches: [] });
    const main = [unit("left"), pipe("left")];
    expect(order(main, { unit: unit("right"), pipe: pipe("right") })).toEqual({ unit: ["pipe"], pipe: ["unit"] });
    expect(order(main, { unit: unit("left"), pipe: pipe("left") })).toEqual({});
  });

  test("a view's removal does not wait for the drawings on it: the kernel keeps those as orphans", () => {
    const view = rec("v", "view");
    const placed = rec("vp", "viewport", { viewId: "v", sheetId: "s" });
    expect(order([view, placed], { v: { ...view, deleted: true } as unknown as BimElement, vp: { ...placed, deleted: true } as unknown as BimElement })).toEqual({});
  });
});
