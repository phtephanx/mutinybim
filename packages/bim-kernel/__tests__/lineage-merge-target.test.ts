/**
 * @jest-environment node
 * @mutinybim-bare-kernel
 *
 * Re-parent on merge: an open copy whose parent already merged into its own
 * parent merges into, and rebases onto, that line (`mergeTarget`), at the
 * revision its chain pins it. A copy closed without merging stops the walk,
 * so an abandoned parent stays the target. `connectionChangesSinceFork` is
 * the target's connection change relative to a fork on the merged line.
 *
 * Fails before the fix: neither exists, and a child of a merged parent could
 * only name its (merged, read-only) parent.
 */
import type { Connection } from "../src";
import { connectionChangesSinceFork } from "../src/lineages/acts";
import { assertLineageAncestry, lineageChain, lineageLookup, mergeTarget } from "../src/lineages/chain";
import { LINEAGE_WORDS, LineageError, type Lineage } from "../src/lineages/types";
import { AVERY } from "./l11-fixtures";

function copy(id: string, parent: { lineageId: string; revision: number } | null, state = "open"): Lineage {
  return { id, parent, role: "proposal", returnPolicy: "merge", state, name: id, createdBy: AVERY, createdAt: "2026-12-01T00:00:00Z" };
}

const conn = (id: string): Connection => ({ id, a: { elementId: `${id}-a`, port: "out" }, b: { elementId: `${id}-b`, port: "in" } } as unknown as Connection);

describe("validating ancestry for many copies on one model", () => {
  it("looks up each reachable copy once in either order, including a shared closed parent", () => {
    const rows = Array.from({ length: 4096 }, (_, i) =>
      copy(String(i), i ? { lineageId: String(i - 1), revision: i } : null, i === 2048 ? "closed" : "open"));
    rows.push(copy("sibling", { lineageId: "2048", revision: 2 }));
    const lookup = lineageLookup(rows);
    const ids = rows.filter(row => row.state === "open" && row.parent).map(row => row.id);
    for (const order of [ids, [...ids].reverse()]) {
      let calls = 0;
      assertLineageAncestry(id => { calls++; return lookup(id); }, [...order, "sibling"].values());
      expect(calls).toBe(rows.length);
    }
  });

  it("reports the same failing copy as a single walk, even after a valid chain", () => {
    const lookup = lineageLookup([
      copy("root", null), copy("valid", { lineageId: "root", revision: 1 }),
      copy("missing", { lineageId: "gone", revision: 1 }, "closed"),
      copy("broken", { lineageId: "missing", revision: 2 }),
      copy("a", { lineageId: "b", revision: 1 }), copy("b", { lineageId: "a", revision: 2 }),
      copy("tail", { lineageId: "a", revision: 3 }),
    ]);
    for (const [id, message] of [
      ["absent", LINEAGE_WORDS.unknownLineage("absent")],
      ["broken", LINEAGE_WORDS.brokenChain("missing")],
      ["tail", LINEAGE_WORDS.cycle("tail")],
    ] as const) {
      const expected = new LineageError(message);
      expect(() => assertLineageAncestry(lookup, ["valid", id])).toThrow(expected);
      expect(() => lineageChain(lookup, id)).toThrow(expected);
    }
  });
});

describe("mergeTarget", () => {
  // Design ← P (forked at 4) ← C (forked at 9 of P's line) ← D (forked at 12 of C's line)
  const lineages = [copy("design", null), copy("p", { lineageId: "design", revision: 4 }), copy("c", { lineageId: "p", revision: 9 }), copy("d", { lineageId: "c", revision: 12 })];
  const chainOf = (id: string) => lineageChain(lineageLookup(lineages), id);

  it("is the parent while nothing above merged", () => {
    expect(mergeTarget(chainOf("c"), () => false)).toEqual({ lineage: lineages[1], pinnedAt: 9, merged: [] });
  });

  it("skips a merged parent to the line it merged into, pinned where the parent forked from it", () => {
    const target = mergeTarget(chainOf("c"), (l) => l.id === "p");
    expect(target?.lineage.id).toBe("design");
    expect(target?.pinnedAt).toBe(4);
    expect(target?.merged.map((l) => l.id)).toEqual(["p"]);
  });

  it("skips every merged copy at any depth, and stops at the first that did not merge", () => {
    expect(mergeTarget(chainOf("d"), (l) => l.id === "c" || l.id === "p")).toMatchObject({ lineage: { id: "design" }, pinnedAt: 4, merged: [{ id: "c" }, { id: "p" }] });
    // C merged into P, P still open: D goes to P, pinned where C forked from P.
    expect(mergeTarget(chainOf("d"), (l) => l.id === "c")).toMatchObject({ lineage: { id: "p" }, pinnedAt: 9, merged: [{ id: "c" }] });
  });

  it("keeps an abandoned (closed, unmerged) parent as the target", () => {
    const closed = lineages.map((l) => (l.id === "p" ? { ...l, state: "closed" } : l));
    const target = mergeTarget(lineageChain(lineageLookup(closed), "c"), () => false);
    expect(target).toMatchObject({ lineage: { id: "p", state: "closed" }, pinnedAt: 9, merged: [] });
  });

  it("is null for the first lineage", () => {
    expect(mergeTarget(chainOf("design"), () => true)).toBeNull();
  });
});

describe("connectionChangesSinceFork", () => {
  it("drops what the merged line already made or cut, and turns the rest of its changes around", () => {
    // Since the target's pin: the target made x (landed from the merged line) and y, and cut q (landed) and r.
    const target = { added: [conn("x"), conn("y")], removed: [conn("q"), conn("r")] };
    // The merged line up to the fork made x and z (z was later undone before landing) and cut q and s (s was made again before landing).
    const fork = { added: [conn("x"), conn("z")], removed: [conn("q"), conn("s")] };
    const net = connectionChangesSinceFork(target, fork);
    expect(net.added.map((c) => c.id).sort()).toEqual(["s", "y"]);
    expect(net.removed.map((c) => c.id).sort()).toEqual(["r", "z"]);
  });

  it("is the target's own change when the fork made none", () => {
    const target = { added: [conn("y")], removed: [conn("r")] };
    expect(connectionChangesSinceFork(target, { added: [], removed: [] })).toEqual(target);
  });
});
