// SPDX-License-Identifier: Apache-2.0
import { asElementId, resolveThreeWayMerge, threeWayMerge, type ViewElement } from "../src/index";

const id = asElementId("view");
const at = (props?: ViewElement["props"]) => () => ({ kind: "view", id, props } as ViewElement);
const visible = { visible: true, halftone: false };
const screened = { visible: true, halftone: true };
const hidden = { visible: false, halftone: true };

test("both sides can hide and reveal individual elements and change different reference models", () => {
  const base = at({ hiddenElementIds: ["keep", "old", "show"], references: { local: visible, drop: visible } });
  const main = at({ hiddenElementIds: ["keep", "show", "fixture", "common"], references: { local: screened, drop: visible } });
  const branch = at({ hiddenElementIds: ["keep", "old", "roof", "common"], references: { local: visible, "new.link": hidden } });
  const result = threeWayMerge(base, main, branch, [id], [id]);
  expect(result.conflicts).toEqual([]);
  expect(result.writes[0]?.record).toMatchObject({ props: {
    hiddenElementIds: ["keep", "fixture", "common", "roof"],
    references: { local: screened, "new.link": hidden },
  } });
  expect((result.writes[0]?.record as ViewElement).props?.references).not.toHaveProperty("drop");
  expect(resolveThreeWayMerge(base, main, branch, [id], [id], []).writes).toEqual(result.writes);
});

test("first edits and clearing the last hidden id preserve independent hides", () => {
  const a = at({ hiddenElementIds: ["a"] }), b = at({ hiddenElementIds: ["b"] });
  expect(threeWayMerge(at(), a, b, [id], [id]).writes[0]?.record).toMatchObject({ props: { hiddenElementIds: ["a", "b"] } });
  expect(threeWayMerge(a, at({}), at({ hiddenElementIds: ["a", "b"] }), [id], [id]).writes[0]?.record)
    .toMatchObject({ props: { hiddenElementIds: ["b"] } });
  const cleared = threeWayMerge(at({ hiddenElementIds: ["a", "b"] }), a, b, [id], [id]);
  expect(cleared.writes[0]?.record).toEqual(at({})());
});

test("disagreement over one reference remains explicit and resolving it retains independent hides", () => {
  const base = at({ references: { link: visible } });
  const main = at({ hiddenElementIds: ["a"], references: { link: screened } });
  const branch = at({ hiddenElementIds: ["b"], references: { link: hidden } });
  expect(threeWayMerge(base, main, branch, [id], [id]).conflicts[0]?.fields?.map(f => f.path)).toEqual(["props.references"]);
  const resolved = resolveThreeWayMerge(base, main, branch, [id], [id], [{ elementId: id, field: "props.references", choose: "theirs" }]);
  expect(resolved.writes[0]?.record).toMatchObject({ props: { hiddenElementIds: ["a", "b"], references: { link: hidden } } });
  expect(threeWayMerge(base, at({}), branch, [id], [id]).conflicts).toHaveLength(1);
});

test("the merged list cannot exceed the view command limit", () => {
  const main = at({ hiddenElementIds: Array.from({ length: 5000 }, (_, i) => String(i)) });
  const branch = at({ hiddenElementIds: ["one-more"] });
  const result = threeWayMerge(at({}), main, branch, [id], [id]);
  expect(result.writes).toEqual([]);
  expect(result.conflicts[0]?.fields?.map(f => f.path)).toEqual(["props.hiddenElementIds"]);
});

test("a custom field or whole-view resolution cannot write a list the view command rejects", () => {
  const full = Array.from({ length: 5000 }, (_, i) => String(i));
  const main = at({ hiddenElementIds: full });
  const branch = at({ hiddenElementIds: ["more"] });
  const resolve = (value: unknown, field?: string) => resolveThreeWayMerge(at({}), main, branch, [id], [id],
    [{ elementId: id, field, choose: "custom", value }]);
  const tooMany = [...full, "more"];
  for (const proposed of [resolve(tooMany, "props.hiddenElementIds"), resolve(at({ hiddenElementIds: tooMany })())]) {
    expect(proposed.conflicts).toHaveLength(1);
    expect(proposed.writes).toEqual([]);
  }
  expect(resolve(full, "props.hiddenElementIds").conflicts).toEqual([]);
});

test("custom linked display choices use the same visibility limits as a view edit", () => {
  const resolve = (transparencyPct: number) => resolveThreeWayMerge(
    at({ references: { link: visible } }), at({ references: { link: screened } }), at({ references: { link: hidden } }),
    [id], [id], [{ elementId: id, field: "props.references", choose: "custom", value: { link: { ...visible, transparencyPct } } }],
  );
  expect(resolve(91).conflicts).toHaveLength(1);
  expect(resolve(90).conflicts).toEqual([]);
});
