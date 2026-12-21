/** @jest-environment node */
import { activeClassRegistry, asElementId, buildClassIndex, CLASS_POINT, DEFAULT_SETTINGS, executeCommand, fieldProviderRegistry, measuredValue, withUpgradePolicy, type ModelState, type Revision, type Vec2 } from "@permitzip/bim-kernel";
import { contribute, definePack, PackSet, withPackSet } from "@permitzip/bim-kernel/packs";
import { ARCHITECTURE_PACK } from "../src";

const packs = PackSet.create([ARCHITECTURE_PACK]);
const rect = (x0: number, y0: number, x1: number, y1: number): Vec2[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];

function slabs(): ModelState {
  return withUpgradePolicy(() => true, () => withPackSet(packs, () => {
    let model: ModelState = { modelId: "slab-area", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
    const step = (command: Parameters<typeof executeCommand>[1]) => {
      const r = executeCommand(model, command);
      if (!r.ok) throw new Error(r.error.message);
      model = r.model;
    };
    step({ type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
    step({ type: "create_element", elementId: "plain", kind: "slab", levelId: "L1", placement: { kind: "area", outline: rect(0, 0, 9000, 7000) }, size: { thickness: 137 } });
    step({ type: "create_element", elementId: "holed", kind: "slab", levelId: "L1", placement: { kind: "area", outline: rect(0, 0, 9000, 7000), holes: [rect(1100, 1300, 2800, 3400).reverse()] }, size: { thickness: 137 } });
    return model;
  }));
}

it("a slab's area field is net of its holes and matches its quantity", () => {
  withPackSet(packs, () => {
    const model = slabs();
    expect(model.elements.plain).toMatchObject({ classId: "arch.slab", classSource: "recognised" });
    const field = fieldProviderRegistry().field("arch.slab", "area");
    const read = (id: string) => field?.read?.(model.elements[id]!, { elements: model.elements });
    expect(read("plain")).toBeCloseTo(63, 9);
    expect(read("holed")).toBeCloseTo(59.43, 9);
    expect(read("holed")).toBe(measuredValue(model.elements, "holed", "qto.area"));
  });
});

it("lists plain floors, explicitly classified floors and deck subclasses, but not unrelated prisms", () => {
  const pack = definePack({ id: "fixture", name: "Test", version: "1.0.0", kernel: "^1.8.0" }, [
    contribute(CLASS_POINT, [
      { id: "fixture.deck", label: "Deck", discipline: "structure", parent: "arch.slab" },
      { id: "fixture.fill", label: "Fill", discipline: "civil" },
    ]),
  ]);
  const original = slabs().elements.plain!;
  const make = (id: string, classId?: string) => ({ ...original, id: asElementId(id), classId, classSource: undefined });
  const model = { elements: { plain: make("plain"), floor: make("floor", "arch.slab"), deck: make("deck", "fixture.deck"), fill: make("fill", "fixture.fill") } };
  withPackSet(PackSet.create([ARCHITECTURE_PACK, pack]), () => {
    const index = buildClassIndex(activeClassRegistry(), model);
    expect(index.elementsOf("arch.slab").map((el) => el.id).sort()).toEqual(["deck", "floor", "plain"]);
    expect(index.classesOf(model.elements.fill.id)).toContain("fixture.fill");
    expect(index.classesOf(model.elements.fill.id)).not.toContain("arch.slab");
  });
});
