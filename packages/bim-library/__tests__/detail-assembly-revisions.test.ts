import { detailAssemblyOf, detailUpdateState, lookupDetailSource, reviseDetailItem, detailItemHash, buildDetailAssemblyItem, type DetailAssemblyItem } from "../src";
import type { DetailAssemblyDef, DetailLocalState, DetailSource } from "@permitzip/bim-kernel";

const DEF: DetailAssemblyDef = { id: "f", name: "Footing", discipline: "structure", category: "Footings", widthMm: 100, heightMm: 100, items: [{ id: "l", kind: "line", points: [{ x: 0, y: 0 }, { x: 50, y: 0 }] }] };
const item = (revision: number, def: DetailAssemblyDef = DEF): DetailAssemblyItem => ({ ...buildDetailAssemblyItem({ id: "f", name: "Footing", discipline: "structure", category: "Footings", definition: def }), revision });
const layer = (id: string, items: DetailAssemblyItem[]) => ({ scope: { id, kind: "firm" as const, name: "My library" }, items });
const sourceOf = (i: DetailAssemblyItem): DetailSource => ({ itemId: i.id, scope: "firm:local", revision: i.revision, contentHash: detailItemHash(i), placedDigest: "sha256:" + "a".repeat(64) });
const unchanged = (s: DetailSource): DetailLocalState => ({ state: "unchanged", source: s });

const R1 = item(1);
const R2 = item(2, { ...DEF, items: [...DEF.items, { id: "m", kind: "line", points: [{ x: 0, y: 10 }, { x: 50, y: 10 }] }] });

describe("where a placed detail stands against the library", () => {
  it("is current when the library holds what it was made from, newer when the library has changed drawing at a higher revision", () => {
    const s = sourceOf(R1);
    expect(detailUpdateState(s, lookupDetailSource([layer("firm:local", [R1])], s, true), unchanged(s)).kind).toBe("current");
    expect(detailUpdateState(s, lookupDetailSource([layer("firm:local", [R2])], s, true), unchanged(s))).toMatchObject({ kind: "newer", locallyModified: false, latest: { revision: 2 } });
  });

  it("does not offer an update for an unchanged drawing republished under a new revision number, or for an older or different one", () => {
    const s = sourceOf(R1);
    expect(detailUpdateState(s, lookupDetailSource([layer("firm:local", [{ ...R1, revision: 5 }])], s, true), unchanged(s)).kind).toBe("current");
    const s2 = sourceOf(R2);
    expect(detailUpdateState(s2, lookupDetailSource([layer("firm:local", [R1])], s2, true), unchanged(s2)).kind).toBe("differs");
  });

  it("marks a newer revision as one a locally changed copy would lose", () => {
    const s = sourceOf(R1);
    const local: DetailLocalState = { state: "modified", source: s };
    expect(detailUpdateState(s, lookupDetailSource([layer("firm:local", [R2])], s, true), local)).toMatchObject({ kind: "newer", locallyModified: true });
  });

  it("tells a missing item (read in full, not there) from an unreadable library (nothing known)", () => {
    const s = sourceOf(R1);
    expect(detailUpdateState(s, lookupDetailSource([layer("firm:local", [])], s, true), unchanged(s)).kind).toBe("source_missing");
    expect(detailUpdateState(s, lookupDetailSource([layer("firm:local", [])], s, false), unchanged(s)).kind).toBe("unavailable");
    expect(detailUpdateState(s, lookupDetailSource([], s, true), unchanged(s)).kind).toBe("unavailable");
  });

  it("never substitutes another project when the original scope is unavailable or missing the item", () => {
    const s = sourceOf(R1);
    expect(lookupDetailSource([layer("project:9", [R2])], s, true)).toEqual({ found: false, reason: "unreadable" });
    expect(lookupDetailSource([layer("project:9", [R2]), layer(s.scope, [])], s, true)).toEqual({ found: false, reason: "missing" });
  });
});

describe("the next revision of a library item", () => {
  it("keeps the id, name and discipline, takes the new drawing, and leaves the earlier item as it was", () => {
    const before = JSON.stringify(R1);
    const next = reviseDetailItem(R1, R2.definition as unknown as DetailAssemblyDef);
    expect(next.id).toBe(R1.id);
    expect(next.name).toBe(R1.name);
    expect((next.definition as unknown as DetailAssemblyDef).items).toHaveLength(2);
    expect(JSON.stringify(R1)).toBe(before);
  });

  it("uses the edited drawing even if the original referenced a registered assembly", () => {
    const next = reviseDetailItem({ ...R1, assemblyId: "structure.original" }, R2.definition as unknown as DetailAssemblyDef);
    expect(detailAssemblyOf(next, () => DEF)?.items).toHaveLength(2);
  });

  it("refuses a drawing that is not valid, in words", () => {
    expect(() => reviseDetailItem(R1, { ...DEF, items: [{ id: "x", kind: "line", points: [{ x: 0, y: 0 }] }] } as unknown as DetailAssemblyDef)).toThrow(/not valid/);
  });
});
