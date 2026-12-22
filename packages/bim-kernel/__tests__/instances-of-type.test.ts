/**
 * @jest-environment node
 * @mutinybim-bare-kernel
 */
import { draftElements, freezeElements } from "../src/store";
import { instancesOfType } from "../src/elements/types";
import type { BimElement } from "../src/types";

it("keeps type membership in model order without caching mutable drafts or sharing returned lists", () => {
  const entry = (id: string, typeId: string) => ({ id, typeId, kind: "component" }) as BimElement;
  const before = { a: entry("a", "t"), b: entry("b", "u"), c: entry("c", "t") };
  const ids = (els: typeof before | Record<string, BimElement>, type: string) => instancesOfType(els, type).map((el) => el.id);
  expect(ids(before, "t")).toEqual(["a", "c"]);
  instancesOfType(before, "t").pop();
  expect(ids(before, "t")).toEqual(["a", "c"]);
  const edit = draftElements(before);
  expect(ids(edit, "u")).toEqual(["b"]);
  edit["a"] = entry("a", "u");
  delete edit["c"];
  expect(ids(edit, "u")).toEqual(["a", "b"]);
  expect(ids(freezeElements(edit), "t")).toEqual([]);
  expect(ids(before, "t")).toEqual(["a", "c"]);
});
