/**
 * @jest-environment node
 *
 * Regression tests for:
 * 1. Unequal two-flight stair riser splits (e.g. 14 + 9, 11 + 12) in stairLayout
 * 2. Reading `architecture.risers` and `architecture.flight1_risers` from `values`
 *    so `set_element_values` updates stair geometry instead of silently dropping
 * 3. Refusing `set_element_values` writes that shadow geometry-owned fields
 *    (opening width/height/offset, wall thickness/height, slab thickness,
 *    stair bare risers / flight1Risers / width) while allowing real metadata keys
 */
import {
  DEFAULT_SETTINGS,
  executeCommand,
  kindRowOf,
  withUpgradePolicy,
  type Command,
  type ModelState,
  type Revision,
} from "@permitzip/bim-kernel";
import { PackSet, withPackSet } from "@permitzip/bim-kernel/packs";
import { ARCHITECTURE_PACK, asStair, stairGeometry, stairLayout } from "../src";

const PACKS = PackSet.create([ARCHITECTURE_PACK]);

function empty(): ModelState {
  return { modelId: "stair-values-test", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
}

function run(commands: readonly Command[]): ModelState {
  return withUpgradePolicy(() => true, () =>
    withPackSet(PACKS, () => {
      let cur = empty();
      for (const command of commands) {
        const res = executeCommand(cur, command);
        if (!res.ok) throw new Error(`${command.type} failed: ${res.error.code} — ${res.error.message}`);
        cur = { ...res.model, revision: (cur.revision + 1) as Revision };
      }
      return cur;
    }),
  );
}

function fail(model: ModelState, command: Command): string {
  return withUpgradePolicy(() => true, () =>
    withPackSet(PACKS, () => {
      const res = executeCommand(model, command);
      if (res.ok) throw new Error(`Expected ${command.type} to fail, but it succeeded`);
      return res.error.message;
    }),
  );
}

function baseModel(): ModelState {
  return run([
    { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 },
    { type: "create_level", levelId: "L2", name: "Level 2", elevationMm: 3600 },
    { type: "create_element", elementId: "w1", kind: "wall", levelId: "L1", placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 8000, y: 0 } }, size: { thicknessMm: 200, heightMm: 3600 } },
    { type: "create_hosted", elementId: "d1", kind: "opening", openingType: "door", hostId: "w1", s: 2500, side: 1, size: { widthMm: 914, heightMm: 2134 }, mark: "D-101" },
    { type: "create_element", elementId: "sl1", kind: "slab", levelId: "L1", placement: { kind: "area", outline: [{ x: 0, y: 0 }, { x: 8000, y: 0 }, { x: 8000, y: 6000 }, { x: 0, y: 6000 }] }, size: { thicknessMm: 150 } },
  ]);
}

describe("unequal two-flight stairs and value updates", () => {
  it("builds a U-stair with explicit 14 + 9 flights and uniform riser height", () => {
    const model = run([
      { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 },
      { type: "create_level", levelId: "L2", name: "Level 2", elevationMm: 3600 },
      {
        type: "create_element",
        elementId: "st1",
        kind: "architecture.stair",
        levelId: "L1",
        placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 4000, y: 0 } },
        size: { widthMm: 1200 },
        values: {
          "architecture.stair_form": "u_shape",
          "architecture.stair_turn": "right",
          "architecture.risers": 23,
          "architecture.flight1_risers": 14,
        },
      },
    ]);
    const stair = asStair(model.elements["st1"]!);
    expect(stair?.risers).toBe(23);
    expect(stair?.flight1Risers).toBe(14);
    const geom = stairGeometry(stair!, model.elements)!;
    const layout = stairLayout(stair!, geom, 0);
    expect(layout.flights).toHaveLength(2);
    expect(layout.flights[0]!.risers).toBe(14);
    expect(layout.flights[0]!.treads).toBe(13);
    expect(layout.flights[1]!.risers).toBe(9);
    expect(layout.flights[1]!.treads).toBe(8);
    expect(layout.flights[0]!.riserMm).toBeCloseTo(3600 / 23, 6);
    expect(layout.flights[1]!.riserMm).toBeCloseTo(3600 / 23, 6);
    expect(layout.landings[0]!.zTop).toBeCloseTo((3600 / 23) * 14, 6);

    // The 3D and clearance readers share both flights' supplemental pieces.
    const row = withPackSet(PACKS, () => kindRowOf("architecture.stair"));
    for (const whole of [false, true]) {
      const extra = row?.displaySupplement?.(model.elements.st1!, { elements: model.elements, floorMm: 0, whole });
      if (extra?.form !== "prisms") throw new Error("Missing stair supplement");
      const caps = extra.blocks.filter(block => block.finishRole === "body");
      expect(caps).toHaveLength(2);
      expect(caps[0]!.z1).toBeCloseTo((3600 / 23) * 14, 6);
      expect(caps[1]!.z1).toBeCloseTo(3600, 6);
      expect(extra.blocks.some(block => block.tilt1 && block.finishRole !== "body")).toBe(true);
    }
  });

  it("updates stair risers and flight split in place via set_element_values", () => {
    const start = run([
      { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 },
      { type: "create_level", levelId: "L2", name: "Level 2", elevationMm: 3600 },
      {
        type: "create_element",
        elementId: "st1",
        kind: "architecture.stair",
        levelId: "L1",
        placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 4000, y: 0 } },
        values: { "architecture.stair_form": "u_shape", "architecture.risers": 20 },
      },
    ]);
    const updated = withUpgradePolicy(() => true, () =>
      withPackSet(PACKS, () => {
        const res = executeCommand(start, {
          type: "set_element_values",
          elementIds: ["st1"],
          values: { "architecture.risers": 23, "architecture.flight1_risers": 11 },
        });
        if (!res.ok) throw new Error(res.error.message);
        return res.model;
      }),
    );
    const stair = asStair(updated.elements["st1"]!)!;
    const layout = stairLayout(stair, stairGeometry(stair, updated.elements)!, 0);
    expect(stair.risers).toBe(23);
    expect(layout.flights.map((f) => f.risers)).toEqual([11, 12]);
  });

  it("refuses invalid flight1_risers on creation and on set_element_values", () => {
    const model = baseModel();
    expect(
      fail(model, {
        type: "create_element",
        elementId: "st-straight",
        kind: "architecture.stair",
        levelId: "L1",
        placement: { kind: "line", start: { x: 0, y: 1000 }, end: { x: 4000, y: 1000 } },
        values: { "architecture.stair_form": "straight", "architecture.risers": 20, "architecture.flight1_risers": 12 },
      }),
    ).toMatch(/two-flight stairs/);

    expect(
      fail(model, {
        type: "create_element",
        elementId: "st-bad-split",
        kind: "architecture.stair",
        levelId: "L1",
        placement: { kind: "line", start: { x: 0, y: 1000 }, end: { x: 4000, y: 1000 } },
        values: { "architecture.stair_form": "u_shape", "architecture.risers": 20, "architecture.flight1_risers": 19 },
      }),
    ).toMatch(/leave at least 2 risers for Flight 2/);

    const uStair = run([
      { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 },
      { type: "create_level", levelId: "L2", name: "Level 2", elevationMm: 3600 },
      {
        type: "create_element",
        elementId: "st-u",
        kind: "architecture.stair",
        levelId: "L1",
        placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 4000, y: 0 } },
        values: { "architecture.stair_form": "u_shape", "architecture.risers": 20 },
      },
    ]);
    expect(fail(uStair, { type: "set_element_values", elementIds: ["st-u"], values: { risers: 23 } })).toMatch(/architecture\.risers/);
    expect(fail(uStair, { type: "set_element_values", elementIds: ["st-u"], values: { flight1Risers: 14 } })).toMatch(/architecture\.flight1_risers/);
    expect(fail(uStair, { type: "set_element_values", elementIds: ["st-u"], values: { width: 1500 } })).toMatch(/geometry field on a stair/);
    expect(fail(uStair, { type: "set_element_values", elementIds: ["st-u"], values: { "architecture.flight1_risers": 19 } })).toMatch(/leave at least 2 risers/);
  });
});

describe("set_element_values refuses geometry-shadowing keys instead of silently ignoring them", () => {
  it("refuses width, height, and offset on openings while still accepting sill and custom metadata keys", () => {
    const model = baseModel();
    expect(fail(model, { type: "set_element_values", elementIds: ["d1"], values: { width: 1000 } })).toMatch(/geometry field on an opening/);
    expect(fail(model, { type: "set_element_values", elementIds: ["d1"], values: { "opening.width": 1000 } })).toMatch(/geometry field on an opening/);
    expect(fail(model, { type: "set_element_values", elementIds: ["d1"], values: { height: 2400 } })).toMatch(/geometry field on an opening/);
    expect(fail(model, { type: "set_element_values", elementIds: ["d1"], values: { offset: 3000 } })).toMatch(/geometry field on an opening/);

    const ok = withUpgradePolicy(() => true, () =>
      withPackSet(PACKS, () => {
        const res = executeCommand(model, {
          type: "set_element_values",
          elementIds: ["d1"],
          values: { "opening.sill_mm": 0, "project.conflict_width": "914 mm vs 965 mm" },
        });
        if (!res.ok) throw new Error(res.error.message);
        return res.model;
      }),
    );
    const door = ok.elements["d1"] as { values?: Record<string, unknown> };
    expect(door.values?.["project.conflict_width"]).toBe("914 mm vs 965 mm");
  });

  it("refuses thickness/height on walls and thickness on slabs, pointing to the real commands", () => {
    const model = baseModel();
    expect(fail(model, { type: "set_element_values", elementIds: ["w1"], values: { thickness: 250 } })).toMatch(/set_element_thickness/);
    expect(fail(model, { type: "set_element_values", elementIds: ["w1"], values: { height: 4000 } })).toMatch(/set_element_placement/);
    expect(fail(model, { type: "set_element_values", elementIds: ["sl1"], values: { thickness: 200 } })).toMatch(/set_element_thickness/);
  });
});
