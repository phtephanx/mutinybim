// SPDX-License-Identifier: Apache-2.0
import { DEFAULT_SETTINGS, executeCommand, partDefinition, type Command, type ModelState } from "@permitzip/bim-kernel";

/**
 * A saved model with one placed part drawn from a solid model: a round tank,
 * a 600 mm circle extruded 900 mm, whose solid has a curved side of many
 * triangles. Its simplified geometry is a box, what a scene takes for it
 * when the solid geometry engine is not loaded.
 */
export function modeledPartModel(modelId = "modeled-part"): ModelState {
  const tank = partDefinition("Tank", {
    typeName: "Tank", category: "generic", typeParams: [], typeValues: {}, connectors: [], instanceParams: [],
    geometry: [{ kind: "box", center: [0, 0, 450], size: [600, 600, 900] }],
    symbol: [{ kind: "text", at: [0, 0], text: "T", heightMm: 50 }], tagFields: ["mark"],
    source: { kind: "builtin", libraryVersion: "test" },
    model: {
      id: "tank", planDisplay: "model", referencePlanes: [], types: [],
      sketches: [{
        id: "shell", name: "Shell", plane: "base",
        points: [{ id: "c", u: 0, v: 0 }],
        entities: [{ kind: "circle", id: "shell-circle", center: "c", radius: 300 }],
        constraints: [{ kind: "fix", point: "c", u: 0, v: 0 }],
      }],
      features: [{ kind: "extrude", id: "shell-solid", name: "Shell", operation: "join", sketch: "shell", start: 0, end: 900 }],
    },
  });
  const commands: Command[] = [
    { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 },
    { type: "place_part", partId: "unit", typeId: "unit-type", partType: tank, mark: "T", levelId: "L1", position: { x: 0, y: 0 } },
  ];
  let model: ModelState = { modelId, revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  for (const command of commands) {
    const r = executeCommand(model, command);
    if (!r.ok) throw new Error(r.error.message);
    model = r.model;
  }
  return model;
}
