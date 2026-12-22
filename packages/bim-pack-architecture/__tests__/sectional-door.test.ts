/** @jest-environment node */
import { DEFAULT_SETTINGS, OPENING_CUT_KEYS, activeClassRegistry, classSolidsOf, executeCommand, withUpgradePolicy, type Command, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { PackSet, withPackSet } from "@permitzip/bim-kernel/packs";
import { ARCHITECTURE_PACK, DOOR_PLAN_GRAPHICS } from "../src";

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
      const plan = DOOR_PLAN_GRAPHICS.planGraphics(sectional, { elements: model.elements, scale: 24, levelId: "L1", detail: "medium", drawing: "view", lookingUp: false, connectedTo: () => null });
      // Neither a generic 2200 mm guide nor a swing arc. The guides trace the actual track centres.
      expect(plan?.flatMap(g => g.form === "line" && g.dash === "dashed" ? [[g.a.x, g.a.y, g.b.x, g.b.y]] : []))
        .toEqual([[1475, 100, 1475, 2500], [4525, 100, 4525, 2500], [1475, 2500, 4525, 2500]]);
      const trackParts = classSolidsOf(sectional, { elements: model.elements, floorMm: 0 }, registry);
      const swingParts = classSolidsOf(swing, { elements: model.elements, floorMm: 0 }, registry);
      expect(trackParts?.length).toBe(10);
      const trackTops = (trackParts ?? []).flatMap((part) => "z1" in part.shape ? [part.shape.z1] : []);
      const swingTops = (swingParts ?? []).flatMap((part) => "z1" in part.shape ? [part.shape.z1] : []);
      expect(Math.max(...trackTops)).toBe(3030);
      expect(Math.max(...swingTops)).toBeLessThanOrEqual(2100);
    }));
  });

  it("keeps its own size and track height when the hole in its wall reaches past it, and lines the rest of the hole", () => {
    withPackSet(PackSet.create([ARCHITECTURE_PACK]), () => withUpgradePolicy(() => true, () => {
      // No section count: the body works it out from the door's height, 2710 / 450 rounded up = 7. The level is 3500 mm up.
      const setup: Command[] = [
        { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 3500 },
        { type: "create_element_type", typeId: "high-lift", name: "Synthetic high lift", classId: "arch.sectional_door", forKinds: ["opening"], values: {
          "architecture.keep_out_headroom_mm": 900,
          "architecture.keep_out_backroom_mm": 2400,
        } },
        { type: "create_element", elementId: "wall", kind: "wall", levelId: "L1", size: { thicknessMm: 200, heightMm: 5000 }, placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 12000, y: 0 } } },
        { type: "create_hosted", elementId: "sectional", kind: "opening", openingType: "door", hostId: "wall", mark: "OH-1", s: 3000, side: 1, typeId: "high-lift", size: { widthMm: 3000, heightMm: 2710 }, values: { "opening.sill_mm": 100 } },
        { type: "set_element_class", elementIds: ["sectional"], classId: "arch.sectional_door" },
      ];
      const shapes = (values?: Record<string, number>, steps = setup) => {
        const model = run(values ? [...steps, { type: "set_element_values", elementIds: ["sectional"], values }] : steps);
        const door = model.elements.sectional;
        if (door?.kind !== "opening") throw new Error("expected the sectional door");
        return classSolidsOf(door, { elements: model.elements, floorMm: 3500 }, activeClassRegistry())?.map((part) => part.shape);
      };
      const own = shapes();
      expect(own?.length).toBe(11);
      expect(Math.max(...(own ?? []).flatMap((shape) => "z1" in shape ? [shape.z1] : []))).toBe(6940);
      for (const side of Object.values(OPENING_CUT_KEYS)) expect(shapes({ [side]: 90 })?.slice(-11)).toEqual(own);
      const all = shapes({ [OPENING_CUT_KEYS.start]: 40, [OPENING_CUT_KEYS.end]: 75, [OPENING_CUT_KEYS.below]: 30, [OPENING_CUT_KEYS.above]: 90 });
      expect(all?.slice(-11)).toEqual(own);
      // The door is 1500 to 4500 along the wall and 3600 to 6310 up. The hole is 1460 to 4575 and 3570 to 6400.
      const lining = all?.slice(0, -11).map((shape) => {
        if (shape.form !== "prism") throw new Error("expected a prism");
        const x = shape.outline.map((p) => p.x), y = shape.outline.map((p) => p.y);
        return [Math.min(...x), Math.max(...x), Math.min(...y), Math.max(...y), shape.z0, shape.z1];
      });
      expect(lining).toEqual([[1460, 1500, -100, 100, 3600, 6400], [4500, 4575, -100, 100, 3600, 6400], [1500, 4500, -100, 100, 6310, 6400]]);
      // A track on the other face still points away from the wall, with outward-facing prism normals.
      const mirrored = setup.map(step => step.type === "create_hosted" ? { ...step, side: -1 as const } : step);
      const reversed = shapes({ [OPENING_CUT_KEYS.start]: 40, [OPENING_CUT_KEYS.above]: 90, "architecture.frame_depth": 80 }, mirrored);
      expect(reversed?.length).toBe(13);
      for (const [i, shape] of (reversed ?? []).entries()) {
        if (shape.form !== "prism") throw new Error("expected a prism");
        const [a, b, c] = shape.outline;
        if (!a || !b || !c) throw new Error("expected a rectangular outline");
        expect((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)).toBeGreaterThan(0);
        const ys = shape.outline.map(p => p.y);
        if (i < 9) expect([Math.min(...ys), Math.max(...ys)]).toEqual([-100, 100]);
        else expect(Math.max(...ys)).toBe(-100);
      }
      // 4050 / 450 is exactly 9. Working back from a hole 101.6 mm higher gives 4050.0000000000005, and a tenth section.
      const tall = setup.map((step) => step.type === "create_hosted" ? { ...step, size: { widthMm: 3000, heightMm: 4050 }, values: {} } : step);
      expect(shapes(undefined, tall)?.length).toBe(13);
      expect(shapes({ [OPENING_CUT_KEYS.above]: 101.6 }, tall)?.length).toBe(14);
    }));
  });
});
