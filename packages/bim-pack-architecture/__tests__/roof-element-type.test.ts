/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { DEFAULT_SETTINGS, commandSchema, executeCommand, withUpgradePolicy, type Command, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { PackSet, withPackSet } from "@permitzip/bim-kernel/packs";
import { ARCHITECTURE_PACK, ROOF_KIND } from "../src";

const packs = PackSet.create([ARCHITECTURE_PACK]);
const outline = [{ x: 0, y: 0 }, { x: 6000, y: 0 }, { x: 6000, y: 4000 }, { x: 0, y: 4000 }];

function apply(model: ModelState, cmd: Command): ReturnType<typeof executeCommand> {
  return withUpgradePolicy(() => true, () => withPackSet(packs, () => executeCommand(model, cmd)));
}

function levelModel(): ModelState {
  const model: ModelState = { modelId: "roof-type", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const level = apply(model, { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 3000 });
  if (!level.ok) throw new Error(level.error.message);
  return level.model;
}

describe("create_element_type for an add-on kind", () => {
  it("makes a roof type and draws a roof with it", () => {
    const make: Command = {
      type: "create_element_type",
      typeId: "type-roof-cool",
      name: "Cool roof, white membrane (R-30)",
      forKinds: [ROOF_KIND],
      values: { "material.id": "architecture.concrete_slab", "architecture.r_value": 5.28 },
      size: { thicknessMm: 254 },
    };
    // The command a script or tool sends is parsed first: the roof kind must get through.
    expect(withPackSet(packs, () => commandSchema.safeParse(make)).success).toBe(true);
    const typed = apply(levelModel(), make);
    if (!typed.ok) throw new Error(typed.error.message);
    expect(typed.model.elements["type-roof-cool"]).toMatchObject({ kind: "element_type", forKinds: [ROOF_KIND] });

    const roof = apply(typed.model, { type: "create_element", elementId: "roof-1", kind: ROOF_KIND, levelId: "L1", typeId: "type-roof-cool", placement: { kind: "area", outline } });
    if (!roof.ok) throw new Error(roof.error.message);
    expect(roof.model.elements["roof-1"]).toMatchObject({ kind: ROOF_KIND, typeId: "type-roof-cool" });

    // A roof type still refuses a wall.
    const wall = apply(roof.model, { type: "create_element", elementId: "w-1", kind: "wall", levelId: "L1", typeId: "type-roof-cool", placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 6000, y: 0 } } });
    expect(wall.ok).toBe(false);
  });

  it("refuses a kind nothing can draw", () => {
    const res = apply(levelModel(), { type: "create_element_type", typeId: "type-x", name: "Not a kind", forKinds: ["zz.not_a_kind"] });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.message).toContain("zz.not_a_kind");
  });
});
