/**
 * @jest-environment node
 *
 * Verifies 3D viewer (`bim-viewer-3d`) vertical spans for fixed-height,
 * base-offset, and multi-story top-level-tied columns, and rectangular beam geometry.
 */
import { DEFAULT_SETTINGS, executeCommand, withUpgradePolicy, type Command, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { BoxGeometry, Euler, Vector3 } from "three";
import { solidRotation } from "../src/solid-pose";
import { DEFAULT_ELEVATIONS, elementSolids, MM, type Solid } from "../src";

const FT = 304.8;

function run(model: ModelState, commands: readonly Command[]): ModelState {
  let cur = model;
  for (const command of commands) {
    const res = executeCommand(cur, command);
    if (!res.ok) throw new Error(`${command.type} failed: ${res.error.code} — ${res.error.message}`);
    cur = { ...res.model, revision: (cur.revision + 1) as Revision };
  }
  return cur;
}

function zBoundsMmOfSolids(solids: readonly Solid[]): { minZ: number; maxZ: number } {
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const s of solids) {
    if (s.shape === "mesh" && s.mesh) {
      for (let i = 1; i < s.mesh.positions.length; i += 3) {
        const zMm = (s.center[1] + s.mesh.positions[i]!) * 1000;
        minZ = Math.min(minZ, zMm);
        maxZ = Math.max(maxZ, zMm);
      }
    } else {
      minZ = Math.min(minZ, (s.center[1] - s.size[1] / 2) * 1000);
      maxZ = Math.max(maxZ, (s.center[1] + s.size[1] / 2) * 1000);
    }
  }
  return { minZ, maxZ };
}

describe("bim-viewer-3d structural columns and beams", () => {
  beforeAll(() => {
    installFirstPartyAddOns();
  });

  const model = withUpgradePolicy(
    () => true,
    () =>
      run({ modelId: "viewer-cols", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS }, [
        { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 },
        { type: "create_level", levelId: "L2", name: "Level 2", elevationMm: Math.round(12 * FT) },
        { type: "create_level", levelId: "ROOF", name: "Roof", elevationMm: Math.round(24 * FT) },
        { type: "create_element", elementId: "col-short", levelId: "L1", kind: "column", classId: "struct.column_steel", material: "steel", placement: { kind: "point", position: { x: 0, y: 0 }, rotationDeg: 30 }, size: { widthMm: 254, depthMm: 254, heightMm: 2000 }, baseOffsetMm: 100, values: { "struct.section": "W10x33", mark: "CS1" } },
        { type: "create_element", elementId: "col-tall", levelId: "L1", kind: "column", classId: "struct.column_steel", material: "steel", placement: { kind: "point", position: { x: 4000, y: 0 } }, size: { widthMm: 254, depthMm: 254 }, topLevelId: "ROOF", topOffsetMm: -200, values: { "struct.section": "W10x33", mark: "CT1" } },
      ]),
  );

  it("builds exact heights for short fixed-height and multi-story tied columns", () => {
    const shortSolids = elementSolids(model.elements["col-short"]!, DEFAULT_ELEVATIONS, model);
    expect(shortSolids.length).toBeGreaterThan(0);
    const shortZ = zBoundsMmOfSolids(shortSolids);
    expect(shortZ.minZ).toBeCloseTo(100, 0);
    expect(shortZ.maxZ).toBeCloseTo(2100, 0);

    const tallSolids = elementSolids(model.elements["col-tall"]!, DEFAULT_ELEVATIONS, model);
    expect(tallSolids.length).toBeGreaterThan(0);
    const tallZ = zBoundsMmOfSolids(tallSolids);
    expect(tallZ.minZ).toBeCloseTo(0, 0);
    expect(tallZ.maxZ).toBeCloseTo(Math.round(24 * FT) - 200, 0);
  });

  it("preserves explicit untied column height under a slab and uses positive CCW yaw on fallback columns", () => {
    const m2 = withUpgradePolicy(
      () => true,
      () =>
        run({ modelId: "viewer-col-edge", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS }, [
          { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 },
          { type: "create_level", levelId: "L2", name: "Level 2", elevationMm: 2000 },
          { type: "create_element", elementId: "slab-2", levelId: "L2", kind: "slab", size: { thicknessMm: 200 }, placement: { kind: "area", outline: [{ x: -1000, y: -1000 }, { x: 5000, y: -1000 }, { x: 5000, y: 5000 }, { x: -1000, y: 5000 }] } },
          { type: "create_element", elementId: "col-fixed-rot", levelId: "L1", kind: "column", placement: { kind: "point", position: { x: 1000, y: 1000 }, rotationDeg: 30 }, size: { widthMm: 300, depthMm: 200, heightMm: 2000 } },
        ]),
    );
    const colSolids = elementSolids(m2.elements["col-fixed-rot"]!, DEFAULT_ELEVATIONS, m2);
    expect(colSolids).toHaveLength(1);
    expect(zBoundsMmOfSolids(colSolids).maxZ).toBeCloseTo(2000, 0);
    expect(colSolids[0]?.yaw).toBeCloseTo((30 * Math.PI) / 180, 5);
  });

  function beam(vertical: "top" | "center" | "bottom", startOffsetMm: number, endOffsetMm: number, rollDeg = 0): Solid {
    const line = { kind: "line", start: { x: 0, y: 0 }, end: { x: 600, y: 800 } } as const;
    const m = withUpgradePolicy(() => true, () => run(model, [
      { type: "create_element", elementId: "b", kind: "beam", levelId: "L2", placement: line, size: { widthMm: 80, depthMm: 160 } },
      { type: "set_element_placement", elementId: "b", placement: { ...line, levelId: "L2", vertical, lateral: "center", startOffsetMm, endOffsetMm, rollDeg } },
    ]));
    const solids = elementSolids(m.elements.b!, DEFAULT_ELEVATIONS, m);
    expect(solids).toHaveLength(1);
    return solids[0]!;
  }

  it.each([
    ["top", 605, 1395, 445, 1235],
    ["center", 605, 1395, 525, 1315],
    ["bottom", 1395, 605, 1395, 605],
  ] as const)("keeps both ends plumb and the depth vertical for a %s-aligned sloped beam", (vertical, start, end, bottomA, bottomB) => {
    const s = beam(vertical, start, end);
    // Compare the rendered corners in model mm. A pitched box rotates the end
    // faces and puts the centre-aligned underside at 898.05 instead of 920 mm.
    const positions = s.mesh?.positions ?? new BoxGeometry(...s.size).getAttribute("position").array;
    const rotation = new Euler(...solidRotation(s), "YXZ");
    const corners = new Set<string>();
    for (let i = 0; i < positions.length; i += 3) {
      const v = new Vector3().fromArray(positions, i).applyEuler(rotation).add(new Vector3(...s.center));
      corners.add([v.x / MM, -v.z / MM, v.y / MM - Math.round(12 * FT)].map(Math.round).join(","));
    }
    // A 40 mm half-width normal to the 600 by 800 plan line is (-32, 24).
    expect(corners).toEqual(new Set([
      [-32, 24, bottomA], [-32, 24, bottomA + 160], [32, -24, bottomA], [32, -24, bottomA + 160],
      [568, 824, bottomB], [568, 824, bottomB + 160], [632, 776, bottomB], [632, 776, bottomB + 160],
    ].map((point) => point.join(","))));
  });

  it("rolls around the bottom line and picks the wider footprint", () => {
    const s = beam("bottom", 1000, 1000, 90);
    // The up vector turns to the right (+0.8, -0.6) around (0.6, 0.8).
    expect(s.center[0] / MM).toBeCloseTo(364);
    expect(-s.center[2] / MM).toBeCloseTo(352);
    expect(s.center[1] / MM).toBeCloseTo(Math.round(12 * FT) + 1000);
    expect(s.size[1] / MM).toBeCloseTo(80);
    expect(s.planFootprint?.halfWidth).toBeCloseTo(0.08);
  });

  it("picks the longitudinal overhang of a rising beam about its rolled top", () => {
    const s = beam("top", 1000, 1750, 90);
    // With a 3:4 slope, width projects 0.60 and depth 0.48 along the plan axis.
    // The centroid moves 80 mm opposite the rolled up vector (0.928, -0.096, 0.36).
    expect(s.center[0] / MM).toBeCloseTo(225.76);
    expect(-s.center[2] / MM).toBeCloseTo(407.68);
    expect(s.center[1] / MM).toBeCloseTo(Math.round(12 * FT) + 1346.2);
    expect(s.planFootprint?.halfLength).toBeCloseTo((1000 + 80 * 0.6 + 160 * 0.48) * MM / 2, 6);
    expect(s.planFootprint?.halfWidth).toBeCloseTo(0.064, 6);
  });

  it("keeps a level beam as an instanced box", () => {
    const s = beam("center", 1000, 1000);
    expect(s.shape).toBe("box");
    expect(s.size).toEqual([1, 0.16, 0.08]);
    expect(s.center[1] / MM).toBeCloseTo(Math.round(12 * FT) + 1000);
  });
});
