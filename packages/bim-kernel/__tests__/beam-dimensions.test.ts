/**
 * @jest-environment node
 *
 * Kernel primitive coverage for `Beam.widthMm` / `Beam.depthMm` and `beamDimensions`:
 * - explicit `create_element` `size: { widthMm, depthMm }`
 * - `element_type.size` inheritance on creation and `set_element_type`
 * - exact 3D solid bounds via `elementSolid`
 * - backward-compatible fallback (`200 × 400 mm`) for legacy beams without dimensions
 */
import {
  DEFAULT_BEAM_DEPTH_MM,
  DEFAULT_BEAM_WIDTH_MM,
  DEFAULT_SETTINGS,
  beamDimensions,
  executeCommand,
  withUpgradePolicy,
  type Beam,
  type Command,
  type ModelState,
  type Revision,
} from "../src/index";
import { elementSolid } from "../src/drawing/solids";

function runCmds(initial: ModelState, commands: readonly Command[]): ModelState {
  return withUpgradePolicy(
    () => true,
    () => {
      let m = initial;
      for (const cmd of commands) {
        const res = executeCommand(m, cmd);
        if (!res.ok) throw new Error(`${cmd.type} failed: ${res.error.code} — ${res.error.message}`);
        m = res.model;
      }
      return m;
    },
  );
}

function baseModel(): ModelState {
  return runCmds(
    {
      modelId: "beam-dimensions-test",
      revision: 0 as Revision,
      elements: {},
      connections: [],
      settings: DEFAULT_SETTINGS,
    },
    [{ type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 3000 }],
  );
}

function solidExtent(model: ModelState, beamId: string) {
  const el = model.elements[beamId]!;
  const solid = elementSolid(model, el, 3000);
  if (!solid) throw new Error(`no solid for ${beamId}`);
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const piece of solid.pieces) {
    for (const q of [...piece.r0, ...piece.r1]) {
      minY = Math.min(minY, q.y);
      maxY = Math.max(maxY, q.y);
      minZ = Math.min(minZ, q.z);
      maxZ = Math.max(maxZ, q.z);
    }
  }
  return { widthMm: maxY - minY, depthMm: maxZ - minZ };
}

describe("beam widthMm / depthMm kernel primitive", () => {
  it("stores explicit size on create_element and draws the exact solid cross-section", () => {
    const m = runCmds(baseModel(), [
      {
        type: "create_element",
        elementId: "bm-custom",
        levelId: "L1",
        kind: "beam",
        label: "Concrete 300x600",
        placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 5000, y: 0 } },
        size: { widthMm: 300, depthMm: 600 },
      },
    ]);
    const bm = m.elements["bm-custom"] as Beam;
    expect(bm.widthMm).toBe(300);
    expect(bm.depthMm).toBe(600);
    expect(beamDimensions(m.elements, bm)).toEqual({ widthMm: 300, depthMm: 600 });
    expect(elementSolid(m, bm, 3000, "check")).toEqual(elementSolid(m, bm, 3000));
    expect(solidExtent(m, "bm-custom")).toEqual({ widthMm: 300, depthMm: 600 });
  });

  it("inherits widthMm/depthMm from element_type.size and updates on set_element_type", () => {
    const m1 = runCmds(baseModel(), [
      {
        type: "create_element_type",
        typeId: "bt-small",
        name: "Concrete 250x500",
        forKinds: ["beam"],
        size: { widthMm: 250, depthMm: 500 },
      },
      {
        type: "create_element_type",
        typeId: "bt-large",
        name: "Concrete 350x700",
        forKinds: ["beam"],
        size: { widthMm: 350, depthMm: 700 },
      },
      {
        type: "create_element",
        elementId: "bm-typed",
        levelId: "L1",
        kind: "beam",
        typeId: "bt-small",
        placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 4000, y: 0 } },
      },
    ]);
    expect(solidExtent(m1, "bm-typed")).toEqual({ widthMm: 250, depthMm: 500 });

    const m2 = runCmds(m1, [{ type: "set_element_type", elementIds: ["bm-typed"], typeId: "bt-large" }]);
    const bm2 = m2.elements["bm-typed"] as Beam;
    expect(bm2.widthMm).toBe(350);
    expect(bm2.depthMm).toBe(700);
    expect(elementSolid(m2, bm2, 3000, "check")).toEqual(elementSolid(m2, bm2, 3000));
    expect(solidExtent(m2, "bm-typed")).toEqual({ widthMm: 350, depthMm: 700 });
  });

  it("falls back cleanly to 200 × 400 mm when neither beam nor type specifies dimensions", () => {
    const m = runCmds(baseModel(), [
      {
        type: "create_element",
        elementId: "bm-default",
        levelId: "L1",
        kind: "beam",
        placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 4000, y: 0 } },
      },
    ]);
    const bm = m.elements["bm-default"] as Beam;
    expect(beamDimensions(m.elements, bm)).toEqual({ widthMm: DEFAULT_BEAM_WIDTH_MM, depthMm: DEFAULT_BEAM_DEPTH_MM });
    expect(elementSolid(m, bm, 3000, "check")).toBeNull();
    expect(elementSolid(m, { ...bm, widthMm: 200 }, 3000, "check")).toBeNull();
    expect(elementSolid(m, { ...bm, widthMm: 200, depthMm: 400 }, 3000, "check")).toEqual(elementSolid(m, bm, 3000));
    expect(solidExtent(m, "bm-default")).toEqual({ widthMm: 200, depthMm: 400 });
  });
});
