/**
 * @jest-environment node
 *
 * Small namespaces fit in a short search. Larger families use an explicit wildcard. A longer
 * query still ranks on its own meaning, including pipe and duct branches.
 */
import { searchReference } from "../src";

const names = (q: string, limit?: number) => searchReference(q, limit).map((h) => h.name);

describe("search: a namespace's own name finds its functions", () => {
  it.each(["branch", "branches", " BRANCH? "])("'%s' prioritizes the branch family within the default budget", (query) => {
    const hits = names(query);
    expect(hits).toHaveLength(8);
    expect(hits.every(name => name.startsWith("branches."))).toBe(true);
    expect(hits).toEqual(expect.arrayContaining(["branches.create", "branches.checkout", "branches.proposeMerge"]));
  });

  it.each(["branch", "branches", " BRANCH? "])("retrieves the whole family for '%s' when space is requested", (query) => {
    const all = names("branches.*");
    expect(names(query, all.length).sort()).toEqual(all.sort());
  });

  it("respects short limits and finds every branch action with an explicit wildcard", () => {
    expect(names("branch", 3)).toHaveLength(3);
    expect(names("branches", 3)).toHaveLength(3);
    expect(names("branches.*", 3).sort()).toEqual([
      "branches.create", "branches.checkout", "branches.proposeMerge", "branches.close",
      "branches.list", "branches.current", "branches.rebaseFromMain", "branches.rebase",
      "branches.mergeInto", "branches.ownRevisions", "branches.undo", "branches.discardChanges",
      "branches.approvals", "branches.setApprovals",
    ].sort());
  });

  it.each([
    ["close pipe branch", "routes.trimExtend"],
    ["branch from a pipe", "routes.branch"],
    ["branch from riser", "routes.branch"],
    ["branch too close", "routes.resize"],
    ["branch history", "checks.collapseHistoryRows"],
    ["check valve", "plumbing.placeAccessory"],
    ["building section", "documents.sectionView"],
    ["visual check", "documents.renderSheet"],
  ])("keeps '%s' on its original operation", (query, target) => {
    expect(names(query)[0]).toBe(target);
  });

  it.each([
    ["which branch am I on?", "branches.current"],
    ["request review before merging to Main", "branches.proposeMerge"],
    ["submit branch for approval", "branches.proposeMerge"],
  ])("finds the hosted branch action for '%s'", (query, target) => {
    expect(names(query)[0]).toBe(target);
  });

  it("keeps a specific query's best match first", () => {
    expect(names("close branch")[0]).toBe("branches.close");
    expect(names("merge branch")[0]).toBe("branches.proposeMerge");
    expect(names("rebase from main")[0]).toBe("branches.rebaseFromMain");
    expect(names("tap a branch next to a datum")[0]).toBe("Tap a branch next to a datum level on a riser");
    expect(names("tap a branch next to a datum")).toContain("routes.branch");
  });

  it("leaves searches with no namespace word as they were", () => {
    expect(names("render a 3d view to png")[0]).toBe("documents.renderView");
  });
});
