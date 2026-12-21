/** @jest-environment node */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { builtinPartType, type BimElement, type ModelState, type ViewElement } from "../src";
import { elementSolid } from "../src/drawing/solids";
import { visibleViewLevelElements } from "../src/drawing/views";
import { builtinCategoryRegistry, drawnCategories, elementCategoryChain, elementClass, elementLook, elementViewCategory } from "../src/categories";
import { twoLevels } from "./a13a-fixtures";

installFirstPartyAddOns();

describe("generic imported geometry category resolution", () => {
  it("keeps unclassified imported geometry out of Equipment while preserving explicit equipment and structure", () => {
    const rtu = builtinPartType("builtin:rtu-5-ton@1");
    if (!rtu) throw new Error("missing synthetic equipment type");
    const modelLog = twoLevels("generic-import-category");
    modelLog.ok({
      type: "place_part",
      partId: "imported-frame",
      typeId: "type-imported-frame",
      partType: {
        ...rtu.definition,
        familyName: "W12x26 steel geometry",
        typeName: "Imported proxy geometry",
        category: "generic",
        source: { kind: "ifc", entity: "IfcBuildingElementProxy", typeName: "IfcBuildingElementProxy", boundingBoxGeometry: true },
      },
      levelId: "L1",
      position: { x: 1000, y: 1000 },
    });
    modelLog.ok({ type: "place_part", partId: "rtu", typeId: "type-rtu", partType: rtu.definition, levelId: "L1", position: { x: 2000, y: 1000 } });
    modelLog.ok({ type: "create_3d_view", viewId: "view-equipment-off", name: "Synthetic 3D view" });
    modelLog.ok({ type: "set_view_properties", viewId: "view-equipment-off", props: { hiddenCategories: ["equipment"] } });

    const model = modelLog.head as ModelState;
    const imported = model.elements["imported-frame"] as BimElement;
    const rtuPart = model.elements.rtu as BimElement;
    expect(elementClass(model.elements, imported)).toBe("gen.generic_model");
    expect(elementViewCategory(model.elements, imported)).toBeNull();
    expect(elementViewCategory(model.elements, rtuPart)).toBe("equipment");
    expect(elementCategoryChain(model.elements, imported)).toContain("gen.generic_model");
    expect(drawnCategories(builtinCategoryRegistry()).map((c) => c.id)).toContain("gen.generic_model");

    const equipmentHidden: Pick<ViewElement, "props"> = { props: { hiddenCategories: ["equipment"] } };
    expect(elementLook(model, equipmentHidden, imported).visible).toBe(true);
    expect(elementLook(model, equipmentHidden, rtuPart).visible).toBe(false);
    expect(elementSolid(model, imported, 0)?.category).toBeNull();
    const saved3d = model.elements["view-equipment-off"];
    if (saved3d?.kind !== "view") throw new Error("missing synthetic 3D view");
    const printedVisible = new Set(visibleViewLevelElements(model, saved3d).map((el) => el.id));
    expect(printedVisible.has(imported.id)).toBe(true);
    expect(printedVisible.has(rtuPart.id)).toBe(false);
    expect(elementLook(model, { props: { categoryOverrides: { "gen.generic_model": { visible: false } } } }, imported).visible).toBe(false);
    expect(elementLook(model, { props: { categoryOverrides: { equipment: { visible: false } } } }, imported).visible).toBe(true);

    // A persisted explicit class is authoritative; no name or geometry inference is used.
    const classified = { ...imported, classId: "struct.beam_steel" } as BimElement;
    const withClass: ModelState = { ...model, elements: { ...model.elements, "imported-frame": classified } };
    expect(elementViewCategory(withClass.elements, classified)).toBe("structure");
    expect(elementLook(withClass, equipmentHidden, classified).visible).toBe(true);
    expect(elementSolid(withClass, classified, 0)?.category).toBe("structure");
    const plant = { ...imported, classId: "mep.mechanical_equipment" } as BimElement;
    const asPlant = { ...model, elements: { ...model.elements, "imported-frame": plant } };
    expect(elementLook(asPlant, equipmentHidden, plant).visible).toBe(false);
    expect(elementSolid(asPlant, plant, 0)?.category).toBe("equipment");
    expect(model.elements["type-imported-frame"]?.kind === "part_type" && model.elements["type-imported-frame"].definition.category).toBe("generic");
  });
});
