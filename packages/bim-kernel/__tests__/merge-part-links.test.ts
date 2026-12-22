/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import {
  DEFAULT_SETTINGS, asElementId, asRevision, commandSchema, landMergePart,
  planBranchMergeInto, planCommit, resolveThreeWayMerge, threeWayMerge, validateModel, withUpgradePolicy,
  type BimElement, type ElementAt, type ModelState, type PartInstance,
} from "../src";
import { straightPiece } from "./fixtures/j9-pieces";

const a = asElementId("A"), b = asElementId("B"), c = asElementId("C");
const left = { elementId: a, port: "b" }, right = { elementId: c, port: "a" };
const at = (model: ModelState): ElementAt => id => model.elements[id] ?? null;

function commit(model: ModelState, command: unknown): ModelState {
  const result = withUpgradePolicy(() => true, () => planCommit(model, [], {
    idempotencyKey: `join-on-branch-${model.revision}`, baseRevision: model.revision,
    actor: { id: "test", name: "Test", kind: "human" }, command: commandSchema.parse(command),
  }, () => "2026-12-01T12:00:00.000Z"));
  if (!result.ok) throw new Error(result.error.message);
  return result.model;
}

function pieces(): ModelState {
  let head = commit({ modelId: "join", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS },
    { type: "create_level", levelId: "level", name: "Level", elevationMm: 0 });
  for (const [i, id] of [a, b, c].entries()) {
    head = commit(head, {
      type: "place_part", partId: id, typeId: "piece", ...(i ? {} : { partType: straightPiece("Piece") }),
      levelId: "level", position: { x: i * 300, y: 0 }, offsetMm: 1000, mark: id,
    });
  }
  return head;
}

const base = pieces();
const target = commit(base, { type: "join_parts", a: left, b: { elementId: b, port: "a" } });
const source = commit(base, { type: "join_parts", a: { elementId: b, port: "b" }, b: right });
const sides = { base: at(base), target: at(target), source: at(source), changedOnTarget: [a, b], changedOnSource: [b, c] };
function part(model: ModelState): PartInstance {
  const record = model.elements[b];
  if (record?.kind !== "part") throw new Error("Expected the middle part.");
  return record;
}
const middle = part(base);
const both = { a: left, b: right };

test("two first joins at opposite ports merge and land with both links reciprocal", () => {
  expect(middle.links).toBeUndefined();
  const plan = planBranchMergeInto(sides);
  expect(plan.conflicts).toEqual([]);
  expect(plan.autoMergedIds).toEqual([b]);
  const result = withUpgradePolicy(() => true, () => landMergePart(target, plan.writes));
  if (!result.ok) throw new Error(result.error.message);
  expect(result.model.elements[b]).toMatchObject({ links: both });
  expect(result.model.elements[a]).toMatchObject({ links: { b: { elementId: b, port: "a" } } });
  expect(result.model.elements[c]).toMatchObject({ links: { a: { elementId: b, port: "b" } } });
  expect(validateModel(result.model)).toEqual([]);
  // Reverse the roles as in a rebase.
  const reverse = threeWayMerge(at(base), at(source), at(target), [a, b], [b, c]);
  expect(reverse.conflicts).toEqual([]);
  expect(reverse.writes.find(w => w.elementId === b)?.record).toMatchObject({ links: both });
});

test("a required peer cannot be deleted or kept out of a branch merge", () => {
  const withoutPeer = (model: ModelState): ElementAt => id => id === c ? null : at(model)(id);
  const sourceAddsPeer = { ...sides, base: withoutPeer(base), target: withoutPeer(target) };
  const plan = planBranchMergeInto({ ...sourceAddsPeer, resolutions: [{ elementId: c, choose: "ours" }] });
  expect(plan.conflicts).toMatchObject([{ elementId: b, kind: "deleted_on_main", dependentIds: [c] }]);
  expect(plan.writes).toEqual([]);
  const deleted = planBranchMergeInto({ ...sides, target: withoutPeer(target), changedOnTarget: [a, b, c] });
  expect(deleted.conflicts).toEqual(expect.arrayContaining([expect.objectContaining({ elementId: b, dependentIds: [c] })]));
  expect(deleted.autoMergedIds).toEqual([]);
});

test("same-port competition, deletion vs rewire, and a missing common part stay conflicts", () => {
  const other = { ...middle, links: { a: right } };
  const one = (element: BimElement | null): ElementAt => id => id === b ? element : null;
  for (const plan of [
    threeWayMerge(at(base), at(target), one(other), [b], [b]),
    threeWayMerge(at(target), at(base), one(other), [b], [b]),
  ]) {
    expect(plan.conflicts).toMatchObject([{ kind: "both_modified", fields: [{ path: "links" }] }]);
    expect(plan.writes).toEqual([]);
  }
  expect(threeWayMerge(one(null), at(target), at(source), [b], [b]).conflicts).toMatchObject([{ kind: "both_added" }]);
  expect(threeWayMerge(at(base), one(null), at(source), [b], [b]).conflicts).toMatchObject([{ kind: "deleted_on_main" }]);
});

test("resolving a different field retains independent joins and does not bypass reciprocal validation", () => {
  const mark = (model: ModelState, value: string): ElementAt => id => id === b ? { ...part(model), mark: value } : at(model)(id);
  const merged = resolveThreeWayMerge(at(base), mark(target, "one"), mark(source, "two"), [b, c], [a, b],
    [{ elementId: b, field: "mark", choose: "theirs" }]);
  expect(merged.conflicts).toEqual([]);
  expect(merged.writes.find(w => w.elementId === b)?.record).toMatchObject({ mark: "two", links: both });
  const broken = withUpgradePolicy(() => true, () => landMergePart(target, merged.writes.filter(w => w.elementId !== c)));
  expect(broken).toMatchObject({ ok: false, error: { code: "disconnected" } });
});

test("disconnecting one port preserves another new join and clearing both omits the map", () => {
  const joined: ElementAt = id => id === b ? { ...middle, links: both } : at(base)(id);
  const swapped = threeWayMerge(at(target), at(base), joined, [b], [b]);
  expect(swapped.conflicts).toEqual([]);
  expect(swapped.writes[0]?.record).toMatchObject({ links: { b: right } });
  expect(swapped.writes[0]?.record).not.toHaveProperty("links.a");
  const cleared = threeWayMerge(joined, at(target), at(source), [b], [b]);
  expect(cleared.conflicts).toEqual([]);
  expect(cleared.writes[0]?.record).toMatchObject({ kind: "part", id: b });
  expect(cleared.writes[0]?.record).not.toHaveProperty("links");
});

test("disjoint port changes do not loosen the guard on service ownership", () => {
  const ours: ElementAt = id => id === b ? { ...part(target), served: { service: a } } : at(target)(id);
  const theirs: ElementAt = id => id === b ? { ...part(source), feeds: [c] } : at(source)(id);
  const plan = threeWayMerge(at(base), ours, theirs, [b], [b]);
  expect(plan.writes).toEqual([]);
  expect(plan.conflicts[0]?.fields?.map(field => field.path)).toEqual(["feeds", "served"]);
});

test("keeping an existing peer cannot silently omit the other end of a join or disconnect", () => {
  const joined = commit(target, { type: "join_parts", a: { elementId: b, port: "b" }, b: right });
  for (const [before, after] of [[base, source], [joined, target]] as const) {
    for (const [held, other] of [[b, c], [c, b]] as const) {
      const plan = planBranchMergeInto({
        base: at(before), target: at(before), source: at(after), changedOnTarget: [], changedOnSource: [b, c],
        resolutions: [{ elementId: held, choose: "ours" }],
      });
      expect(plan.conflicts).toMatchObject([{ elementId: other, kind: "connection", dependentIds: [held] }]);
      expect(plan.writes).toEqual([]);
    }
  }
  const neither = planBranchMergeInto({ ...sides, resolutions: [b, c].map(elementId => ({ elementId, choose: "ours" as const })) });
  expect(neither.conflicts).toEqual([]);
  expect(neither.writes).toEqual([]);
});

test("a rebase resolution must leave complete, reciprocal endpoints", () => {
  const competing = (id: typeof b) => id === b ? { ...middle, links: { a: right } } : at(base)(id);
  for (const value of [{ a: null }, { a: right }]) {
    const plan = resolveThreeWayMerge(at(base), at(target), competing, [b], [a, b], [{ elementId: b, field: "links", choose: "custom", value }]);
    expect(plan.conflicts).toMatchObject([{ elementId: b }]);
    expect(plan.writes).toEqual([]);
    expect(plan.autoMerged ?? []).toEqual([]);
  }
});
