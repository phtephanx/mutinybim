/** @jest-environment node */
import { anchorOf, ELEMENT_KIND_POINT, type BimElement, type ElementKindItem } from "../src";
import { tagFieldValue, tagLeaderTarget, tagLines, type TagSpec } from "../src/annotation/annotations";
import { PackSet, contribute, definePack, PACK_CONTRACT_VERSION, withPackSet } from "../src/packs";

const row: ElementKindItem = {
  kind: "lift.car", label: "Car", nature: "physical",
  anchor: () => ({ x: 1200, y: 2000 }),
  tagText: (_el, _elements, units) => units === "metric" ? "1.52 m" : "5 ft",
};
const pack = definePack({ id: "lift", name: "Vertical transport", version: "1.0.0", kernel: `^${PACK_CONTRACT_VERSION}` }, [
  contribute(ELEMENT_KIND_POINT, [
    row,
    { ...row, kind: "lift.platform", shape: { fields: [], points: () => [{ x: 0, y: 0 }, { x: 2400, y: 0 }, { x: 2400, y: 4000 }, { x: 0, y: 4000 }] } },
    { ...row, kind: "lift.button", shape: { fields: [], points: () => [{ x: 60, y: 70 }] } },
  ]),
]);
const set = PackSet.create([pack]);
const car = { id: "c", kind: row.kind, version: 0, authoredRev: {} } as unknown as BimElement;
const model = { elements: { c: car }, settings: { unitSystem: "metric" as const } };
const tag: TagSpec = { elementId: car.id, template: "auto", leader: true };

it("uses a registered tag in model units for an unmarked add-on record", () => {
  withPackSet(set, () => {
    expect(tagLines(model, tag)).toEqual(["1.52 m"]);
    expect(tagLines({ elements: model.elements }, tag)).toEqual(["5 ft"]);
    expect(tagFieldValue(model, car, "size")).toBe("1.52 m");
    expect(tagLines(model, { ...tag, template: "mark" })).toEqual(["?"]);
    expect(tagLines({ elements: { c: { ...car, mark: "A" } as BimElement } }, tag)).toEqual(["A"]);
  });
  expect(tagLines(model, tag)).toEqual(["?"]);
});

it("lets the registered point anchor carry a leader only while its add-on is active", () => {
  const target = () => tagLeaderTarget(model, null, tag, { x: 4000, y: 2000 });
  expect(withPackSet(set, target)).toEqual({ x: 1200, y: 2000 });
  expect(target()).toBeNull();
});

it("keeps area centroids out of point annotations and preserves a marked point's placement", () => {
  withPackSet(set, () => {
    const platform = { ...car, kind: "lift.platform" } as unknown as BimElement;
    const button = { ...car, kind: "lift.button" } as unknown as BimElement;
    const target = (c: BimElement) => tagLeaderTarget({ elements: { c } }, null, tag, { x: 4000, y: 2000 });
    expect(anchorOf(platform)).toEqual({ x: 1200, y: 2000 });
    expect(target(platform)).toBeNull();
    expect(target(button)).toEqual({ x: 1200, y: 2000 });
    expect(target({ ...button, mark: "A" } as BimElement)).toEqual({ x: 60, y: 70 });
  });
});
