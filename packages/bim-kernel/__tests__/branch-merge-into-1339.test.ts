/**
 * #1339: branch-to-branch merges in the kernel. A pure plan (creates, edits,
 * deletes, conflicts, resolutions), the merge base (fork point or the last
 * merge recorded on the target) and the history graph's parent lanes and
 * branch-to-branch merge edges.
 *
 * Fails before #1339: there is no `planBranchMergeInto`, no merge record on
 * `merge_branch_part`, and the history graph forks every lane from Main.
 */
import {
  DEFAULT_SETTINGS,
  MERGE_INTO_MAIN_REFUSED,
  asElementId,
  asRevision,
  buildHistoryGraph,
  lastMergeInto,
  mergeIntoBase,
  mergeIntoPlanHasWrites,
  planBranchMergeInto,
  summarizeChangeset,
  type BimElement,
  type BranchRef,
  type Changeset,
  type ElementAt,
  type ElementId,
} from "../src/index";
import { serverCommandSchemas } from "../src/commands";

function part(id: string, values: Record<string, unknown>, mark = id): BimElement {
  return { id: asElementId(id), kind: "part", typeId: "t-equip", discipline: "discipline_a", mark, values, version: 1 } as unknown as BimElement;
}

function reader(records: readonly BimElement[]): ElementAt {
  const byId = new Map(records.map((r) => [r.id, r] as const));
  return (id: ElementId) => byId.get(id) ?? null;
}

const ids = (...xs: string[]) => xs.map(asElementId);

function landing(revision: number, branchModelId: string, sourceRevision?: number): Changeset {
  return {
    revision: asRevision(revision),
    actor: { id: "u1", name: "Pat", kind: "human" },
    committedAt: new Date(Date.UTC(2026, 11, 1, 0, revision)).toISOString(),
    command: { type: "merge_branch_part", branchModelId, discipline: "branch", label: "Merge", ...(sourceRevision !== undefined ? { sourceRevision } : {}) },
    elements: [],
    rebased: false,
  } as unknown as Changeset;
}

describe("planBranchMergeInto (#1339)", () => {
  const base = [part("p1", { cfm: 100 }), part("p2", { cfm: 200 }), part("p3", { cfm: 300 })];

  test("lists creates, edits and deletes and keeps the source's ids", () => {
    const source = [part("p1", { cfm: 150 }), part("p3", { cfm: 300 }), part("p9", { cfm: 900 })];
    const target = [...base];
    const plan = planBranchMergeInto({
      base: reader(base),
      target: reader(target),
      source: reader(source),
      changedOnSource: ids("p1", "p2", "p9"),
      changedOnTarget: [],
    });
    expect(plan.conflicts).toEqual([]);
    expect(plan.creates).toEqual(ids("p9"));
    expect(plan.edits).toEqual(ids("p1"));
    expect(plan.deletes).toEqual(ids("p2"));
    expect(plan.writes.map((w) => w.elementId)).toEqual(ids("p1", "p2", "p9"));
    expect(plan.writes.find((w) => w.elementId === "p9")?.record?.id).toBe("p9");
    expect(mergeIntoPlanHasWrites(plan)).toBe(true);
  });

  test("a same-field edit on both sides is a structured conflict, settled by a resolution", () => {
    const target = [part("p1", { cfm: 120 }), base[1]!, base[2]!];
    const source = [part("p1", { cfm: 150 }), base[1]!, base[2]!];
    const input = { base: reader(base), target: reader(target), source: reader(source), changedOnSource: ids("p1"), changedOnTarget: ids("p1") };
    const plan = planBranchMergeInto(input);
    expect(plan.writes).toEqual([]);
    expect(plan.conflicts).toEqual([
      expect.objectContaining({ elementId: "p1", kind: "both_modified", fields: [{ path: "values.cfm", base: 100, ours: 120, theirs: 150 }] }),
    ]);
    const theirs = planBranchMergeInto({ ...input, resolutions: [{ elementId: asElementId("p1"), field: "values.cfm", choose: "theirs" }] });
    expect(theirs.conflicts).toEqual([]);
    expect((theirs.writes[0]?.record as unknown as { values: { cfm: number } }).values.cfm).toBe(150);
    const ours = planBranchMergeInto({ ...input, resolutions: [{ elementId: asElementId("p1"), choose: "ours" }] });
    expect(ours.conflicts).toEqual([]);
    expect(ours.edits).toEqual([]);
  });

  test("only the winning choice is reported for a repeated field or a whole-record override", () => {
    const input = {
      base: reader(base),
      target: reader([part("p1", { cfm: 120 })]),
      source: reader([part("p1", { cfm: 150 })]),
      changedOnSource: ids("p1"),
      changedOnTarget: ids("p1"),
    };
    const elementId = asElementId("p1");
    const field = { elementId, field: "values.cfm", choose: "theirs" } as const;
    const repeated = planBranchMergeInto({ ...input, resolutions: [field, { ...field, choose: "ours" }] });
    expect(repeated.writes[0]?.record).toMatchObject({ values: { cfm: 150 } });
    expect(repeated.resolutions.map((r) => r.outcome)).toEqual(["applied", "not_applied"]);
    const whole = planBranchMergeInto({ ...input, resolutions: [field, { elementId, choose: "ours" }, { elementId, choose: "theirs" }] });
    expect(whole.writes).toEqual([]);
    expect(whole.resolutions.map((r) => r.outcome)).toEqual(["not_applied", "applied", "not_applied"]);
  });

  test("disjoint fields on the same record auto-merge", () => {
    const b = [part("p1", { cfm: 100, serves: "A" })];
    const plan = planBranchMergeInto({
      base: reader(b),
      target: reader([part("p1", { cfm: 100, serves: "A2" })]),
      source: reader([part("p1", { cfm: 140, serves: "A" })]),
      changedOnSource: ids("p1"),
      changedOnTarget: ids("p1"),
    });
    expect(plan.conflicts).toEqual([]);
    expect(plan.autoMergedIds).toEqual(ids("p1"));
    expect((plan.writes[0]?.record as unknown as { values: unknown }).values).toEqual({ cfm: 140, serves: "A2" });
  });

  test("a target edit the source never had is an overlap even when the target's side is read from after the last merge", () => {
    // After a merge, the base is the source's state at that merge. The target edited p1 before it; the source edits p1 now.
    const plan = planBranchMergeInto({
      base: reader(base),
      target: reader([part("p1", { cfm: 110 }), base[1]!, base[2]!]),
      source: reader([part("p1", { cfm: 150 }), base[1]!, base[2]!]),
      changedOnSource: ids("p1"),
      changedOnTarget: [],
    });
    expect(plan.writes).toEqual([]);
    expect(plan.conflicts.map((c) => c.elementId)).toEqual(ids("p1"));
  });

  test("an id both sides added differently is a conflict, never a duplicate", () => {
    const plan = planBranchMergeInto({
      base: reader([]),
      target: reader([part("pX", { cfm: 1 })]),
      source: reader([part("pX", { cfm: 2 })]),
      changedOnSource: ids("pX"),
      changedOnTarget: ids("pX"),
    });
    expect(plan.writes).toEqual([]);
    expect(plan.conflicts).toEqual([expect.objectContaining({ elementId: "pX", kind: "both_added" })]);
  });

  test("model settings merge by key, and nothing to land reads as no writes", () => {
    const plan = planBranchMergeInto({
      base: reader(base),
      target: reader(base),
      source: reader(base),
      changedOnSource: [],
      changedOnTarget: [],
      settings: { base: DEFAULT_SETTINGS, target: DEFAULT_SETTINGS, source: DEFAULT_SETTINGS },
    });
    expect(plan.settings).toBeNull();
    expect(mergeIntoPlanHasWrites(plan)).toBe(false);
  });

  test("Main is never a target: the refusal points to proposeMerge", () => {
    expect(MERGE_INTO_MAIN_REFUSED).toMatch(/reviewed merge/);
    expect(MERGE_INTO_MAIN_REFUSED).toMatch(/branches\.proposeMerge/);
  });
});

describe("merge base and merge record (#1339)", () => {
  test("the landing command carries the source head it merged", () => {
    const schema = serverCommandSchemas.find((s) => s.shape.type.value === "merge_branch_part")!;
    expect(schema.safeParse({ type: "merge_branch_part", branchModelId: "m~b", discipline: "branch", label: "x", sourceRevision: 7 }).success).toBe(true);
    expect(schema.safeParse({ type: "merge_branch_part", branchModelId: "m~b", discipline: "branch", label: "x" }).success).toBe(true);
    expect(schema.safeParse({ type: "merge_branch_part", branchModelId: "m~b", discipline: "branch", label: "x", sourceRevision: -1 }).success).toBe(false);
  });

  test("the last merge from a source is the newest record naming it; a rebase landing or another source isn't one", () => {
    const changes = [landing(11, "m~B", 9), landing(12, "m~A"), landing(14, "m~C", 13), landing(15, "m~B", 13)];
    expect(lastMergeInto(changes, "m~B")).toEqual({ sourceModelId: "m~B", sourceRevision: 13, targetRevision: 15 });
    expect(lastMergeInto(changes, "m~A")).toBeNull();
    expect(lastMergeInto([], "m~B")).toBeNull();
  });

  test("the base moves to the last merge, and falls back to the fork when the record predates the common ancestor", () => {
    expect(mergeIntoBase(5, null)).toEqual({ kind: "fork", sourceRevision: 5, targetFrom: 5 });
    expect(mergeIntoBase(5, { sourceModelId: "m~B", sourceRevision: 9, targetRevision: 11 })).toEqual({ kind: "last_merge", sourceRevision: 9, targetFrom: 11 });
    // The source was rebased onto the target after that merge: its line below the new pin is the target's now.
    expect(mergeIntoBase(12, { sourceModelId: "m~B", sourceRevision: 9, targetRevision: 11 })).toEqual({ kind: "fork", sourceRevision: 12, targetFrom: 12 });
  });

  test("summaries carry the merged source head", () => {
    expect(summarizeChangeset(landing(15, "m~B", 13), "A")).toMatchObject({ mergedFromBranchId: "B", mergedFromRevision: 13 });
    expect(summarizeChangeset(landing(12, "m~A"), "A").mergedFromRevision).toBeUndefined();
  });
});

describe("history graph: parent lanes and branch-to-branch merges (#1339)", () => {
  const ref = (branchId: string, baseRevision: number, parentBranchId?: string): BranchRef => ({
    branchId,
    modelId: `m~${branchId}`,
    baseModelId: "m",
    baseRevision,
    name: branchId === "A" ? "Unified set" : "Plumbing",
    createdBy: "u1",
    createdAt: new Date(Date.UTC(2026, 11, 1)).toISOString(),
    state: "open",
    ...(parentBranchId ? { parentBranchId } : {}),
  });
  const edit = (revision: number, lineage: string): Changeset => ({
    revision: asRevision(revision),
    actor: { id: "u1", name: "Pat", kind: "human" },
    committedAt: new Date(Date.UTC(2026, 11, 1, 0, revision)).toISOString(),
    command: { type: "set_parameters", id: "p1", values: { cfm: revision } },
    elements: [part("p1", { cfm: revision })],
    rebased: false,
    lineage,
  } as unknown as Changeset);

  test("a child forks from its parent's lane and its merge lands on the parent's lane", () => {
    const graph = buildHistoryGraph({
      mainModelId: "m",
      mainHead: 5,
      mainCommits: [summarizeChangeset(edit(5, "main"), "main")],
      branches: [ref("A", 5), ref("B", 6, "A")],
      branchCommits: {
        A: [summarizeChangeset(edit(6, "A"), "A"), summarizeChangeset(landing(9, "m~B", 8), "A")],
        B: [summarizeChangeset(edit(7, "B"), "B"), summarizeChangeset(edit(8, "B"), "B")],
      },
      versions: [],
    });
    const laneB = graph.lanes.find((l) => l.lineageId === "B")!;
    const laneA = graph.lanes.find((l) => l.lineageId === "A")!;
    expect(laneB.parentLineageId).toBe("A");
    expect(laneA.parentLineageId).toBe("main");
    expect(graph.edges.filter((e) => e.kind === "fork").map((e) => e.id).sort()).toEqual(["fork:A@6->B@7", "fork:main@5->A@6"]);
    expect(graph.edges.filter((e) => e.kind === "merge").map((e) => e.id)).toEqual(["merge:B@8->A@9"]);
    expect(graph.nodes.find((n) => n.id === "A@9")?.isMergeCommit).toBe(true);
    // Main has no baseline anchor for B: B forked from A, not Main.
    expect(graph.nodes.some((n) => n.id === "main@6")).toBe(false);
  });

  test("a branch whose parent isn't listed (or an older server's, with none) forks from Main", () => {
    const graph = buildHistoryGraph({ mainModelId: "m", mainHead: 5, mainCommits: [], branches: [ref("B", 4, "gone")], branchCommits: { B: [summarizeChangeset(edit(5, "B"), "B")] }, versions: [] });
    expect(graph.lanes.find((l) => l.lineageId === "B")?.parentLineageId).toBe("main");
    expect(graph.edges.find((e) => e.kind === "fork")?.id).toBe("fork:main@4->B@5");
  });

  test("filtering out a known parent preserves the fork label and never invents a Main revision", () => {
    const graph = buildHistoryGraph({
      mainModelId: "m", mainHead: 5, mainCommits: [], branches: [ref("B", 8, "A")],
      branchLabels: new Map([["A", "Structure"]]), branchCommits: {}, versions: [],
    });
    expect(graph.lanes.map(l => l.lineageId)).toEqual(["main", "B"]);
    expect(graph.lanes[1]?.parentLineageId).toBe("A");
    expect(graph.nodes.find(n => n.lineageId === "B")?.commit.summary).toContain('from "Structure" Rev 8');
    expect(graph.nodes.some(n => n.id === "main@8")).toBe(false);
    expect(graph.edges).toHaveLength(0);
  });

  test("a nested session uses its parent as the base lane and lands the exact revision carried", () => {
    const parent = ref("A", 5);
    const graph = buildHistoryGraph({
      rootBranch: parent, mainModelId: parent.modelId, mainHead: 10,
      mainCommits: [summarizeChangeset(edit(6, "A"), "main"), summarizeChangeset(landing(10, "m~B", 7), "main")],
      branches: [parent, ref("B", 6, "A"), ref("C", 7, "B")],
      branchCommits: { B: [summarizeChangeset(edit(7, "B"), "B"), summarizeChangeset(edit(9, "B"), "B")] },
      versions: [],
    });
    expect(graph.lanes.map(l => l.lineageId)).toEqual(["A", "B", "C"]);
    expect(graph.lanes.map(l => l.behindCount)).toEqual([0, 4, 2]);
    expect(graph.edges.filter(e => e.kind === "fork").map(e => e.id).sort()).toEqual(["fork:A@6->B@7", "fork:B@7->C@7"]);
    expect(graph.edges.filter(e => e.kind === "merge").map(e => e.id)).toEqual(["merge:B@7->A@10"]);
  });

  test("a child forked before the first parent edit keeps its real anchor and only one parent tip", () => {
    const graph = buildHistoryGraph({
      mainModelId: "m", mainHead: 5, mainCommits: [], branches: [ref("A", 5), ref("B", 5, "A")],
      branchCommits: { A: [summarizeChangeset(edit(6, "A"), "A")] }, versions: [],
    });
    expect(graph.nodes.find(n => n.id === "A@5")).toMatchObject({ isForkPoint: true, branchTips: [] });
    expect(graph.nodes.find(n => n.id === "A@6")?.branchTips).toEqual(["A"]);
    expect(graph.edges.map(e => e.id)).toContain("fork:A@5->B@5");
    expect(graph.totalCommits).toBe(1);
  });

  test("missing history cannot connect forks or merges to newer edits on the same lane", () => {
    const graph = buildHistoryGraph({
      mainModelId: "m", mainHead: 5, mainCommits: [],
      branches: [ref("A", 5), ref("B", 6, "A")],
      branchCommits: {
        A: [summarizeChangeset(landing(10, "m~B", 7), "A")],
        B: [summarizeChangeset(edit(9, "B"), "B")],
      },
      versions: [],
    });
    expect(graph.edges.map(e => e.id)).toEqual(["fork:main@5->A@10"]);
    expect(graph.nodes.find(n => n.id === "A@10")?.isMergeCommit).toBe(true);
  });

  test("orders nested landings above their exact sources even when the source revision is larger", () => {
    const graph = buildHistoryGraph({
      mainModelId: "m", mainHead: 6, mainCommits: [summarizeChangeset(landing(6, "m~A", 7), "main")],
      branches: [ref("A", 5), ref("B", 6, "A")],
      branchCommits: {
        A: [summarizeChangeset(edit(6, "A"), "A"), summarizeChangeset(landing(7, "m~B", 12), "A")],
        B: [summarizeChangeset(edit(12, "B"), "B"), summarizeChangeset(edit(13, "B"), "B")],
      },
      versions: [],
    });
    expect(graph.edges.filter(e => e.kind === "merge").map(e => e.id).sort()).toEqual(["merge:A@7->main@6", "merge:B@12->A@7"]);
    for (const edge of graph.edges) {
      expect(edge.fromRow).toBeGreaterThan(edge.toRow);
      expect(graph.nodes[edge.fromRow]?.id).toBe(edge.fromNodeId);
      expect(graph.nodes[edge.toRow]?.id).toBe(edge.toNodeId);
    }
  });

  test("neither merged state nor a later edit proves a merge endpoint", () => {
    const graph = buildHistoryGraph({
      mainModelId: "m", mainHead: 7, mainCommits: [summarizeChangeset(edit(6, "main"), "main"), summarizeChangeset(landing(7, "m~B"), "main")],
      branches: [{ ...ref("A", 5), state: "merged" }, ref("B", 5)],
      branchCommits: { A: [summarizeChangeset(edit(6, "A"), "A")], B: [summarizeChangeset(edit(8, "B"), "B")] },
      versions: [],
    });
    expect(graph.edges.filter(e => e.kind === "merge")).toEqual([]);
    expect(graph.nodes.find(n => n.id === "main@7")?.isMergeCommit).toBe(true);
  });

  test("a rebase on a branch's own lane is not a merge commit", () => {
    const graph = buildHistoryGraph({ mainModelId: "m", mainHead: 5, mainCommits: [], branches: [ref("A", 5)], branchCommits: { A: [summarizeChangeset(landing(6, "m~A"), "A")] }, versions: [] });
    expect(graph.nodes.find((n) => n.id === "A@6")?.isMergeCommit).toBeUndefined();
  });
});
