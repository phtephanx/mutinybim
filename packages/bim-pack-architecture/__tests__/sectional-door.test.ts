/** @jest-environment node */
import { DEFAULT_SETTINGS, activeClassRegistry, classSolidsOf, executeCommand, withUpgradePolicy, type Command, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { PackSet, withPackSet } from "@permitzip/bim-kernel/packs";
import { ARCHITECTURE_PACK } from "../src";

function run(commands: readonly Command[]): ModelState {
  let model: ModelState = { modelId: "sectional-door-test", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  for (const command of commands) {
    const result = executeCommand(model, command);
    if (!result.ok) throw new Error(`${command.type} failed: ${result.error.message}`);
    model = { ...result.model, revision: (model.revision + 1) as Revision };
  }
  return model;
}

describe("sectional overhead door body", () => {
  it("draws fixed panels and tracks only for a door explicitly classified as sectional", () => {
    withPackSet(PackSet.create([ARCHITECTURE_PACK]), () => withUpgradePolicy(() => true, () => {
      const model = run([
        { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 },
        { type: "create_element_type", typeId: "high-lift", name: "Synthetic high lift", classId: "arch.sectional_door", forKinds: ["opening"], values: {
          "architecture.sectional_section_count": 6,
          "architecture.keep_out_headroom_mm": 900,
          "architecture.keep_out_backroom_mm": 2400,
        } },
        { type: "create_element", elementId: "wall", kind: "wall", levelId: "L1", size: { thicknessMm: 200, heightMm: 5000 }, placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 12000, y: 0 } } },
        { type: "create_hosted", elementId: "sectional", kind: "opening", openingType: "door", hostId: "wall", mark: "OH-1", s: 3000, side: 1, typeId: "high-lift", size: { widthMm: 3000, heightMm: 2400 } },
        { type: "set_element_class", elementIds: ["sectional"], classId: "arch.sectional_door" },
        { type: "create_hosted", elementId: "swing", kind: "opening", openingType: "door", hostId: "wall", mark: "D-1", s: 9000, side: 1, size: { widthMm: 900, heightMm: 2100 } },
      ]);
      const sectional = model.elements.sectional;
      const swing = model.elements.swing;
      if (!sectional || sectional.kind !== "opening" || !swing || swing.kind !== "opening") throw new Error("expected both doors");
      const registry = activeClassRegistry();
      const trackParts = classSolidsOf(sectional, { elements: model.elements, floorMm: 0 }, registry);
      const swingParts = classSolidsOf(swing, { elements: model.elements, floorMm: 0 }, registry);
      expect(trackParts?.length).toBe(10);
      const trackTops = (trackParts ?? []).flatMap((part) => "z1" in part.shape ? [part.shape.z1] : []);
      const swingTops = (swingParts ?? []).flatMap((part) => "z1" in part.shape ? [part.shape.z1] : []);
      expect(Math.max(...trackTops)).toBe(3030);
      expect(Math.max(...swingTops)).toBeLessThanOrEqual(2100);
    }));
  });
});
