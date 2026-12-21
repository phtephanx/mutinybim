/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
/**
 * Showcase G-909: parts laid on their side keep their own shape. The L unit's
 * section shows its L, not its box; the pipe in its open corner, inside the
 * box but clear of the unit, is not reported as a clash.
 */
import { MeshCache, type TriangleMesh } from "@permitzip/bim-geometry";
import { buildSheetSceneFor, buildViewPickIndex, elementsAabb, lyingMesh, partMesh, pickAt, placedGeometry, setPartMeshProvider, sheetProof, validateModel, type ModelState, type PartInstance, type PartTypeElement, type ViewElement } from "@permitzip/bim-kernel";
import { LintEngine, DEFAULT_LINT_CONFIG } from "@permitzip/bim-lint";
import { parts, units } from "@permitzip/bim-script";
import { nodeManifoldEngine } from "../../bim-geometry/testing/node-manifold";
import { createShowcaseDemoModel } from "../src/seed";
import { PARTS_ON_SIDE_SECTION_VIEW, PARTS_ON_SIDE_SHEET, PARTS_ON_SIDE_TRANSITION, PARTS_ON_SIDE_TRANSITION_TYPE, PARTS_ON_SIDE_X0, PARTS_ON_SIDE_Y0 } from "../src/seed/showcase-parts-on-side";

const model: ModelState = createShowcaseDemoModel("showcase-g909");

it("draws the L unit on its side as its L: its solid holds the L's area along its length, not its box's", () => {
  const part = model.elements["g909-l-unit"] as PartInstance;
  const [lying, ...more] = placedGeometry(model.elements[part.typeId] as PartTypeElement, part);
  expect(more).toEqual([]);
  if (lying?.kind !== "lying_extrusion") throw new Error(`expected a lying extrusion, got ${lying?.kind}`);
  const mesh = lyingMesh(lying);
  expect(mesh.exact).toBe(true);
  let volume = 0;
  for (let t = 0; t < mesh.indices.length; t += 3) {
    const [a, b, c] = [mesh.indices[t]!, mesh.indices[t + 1]!, mesh.indices[t + 2]!].map((i) => [mesh.positions[3 * i]!, mesh.positions[3 * i + 1]!, mesh.positions[3 * i + 2]!]) as [number[], number[], number[]];
    volume += (a[0]! * (b[1]! * c[2]! - b[2]! * c[1]!) - a[1]! * (b[0]! * c[2]! - b[2]! * c[0]!) + a[2]! * (b[0]! * c[1]! - b[1]! * c[0]!)) / 6;
  }
  // The L: a 600 x 150 foot and a 450 x 150 upstand above it, 2 m long; its box would be 600 x 600 x 2000.
  expect(volume).toBeCloseTo((600 * 150 + 450 * 150) * 2000, -3);
  const box = elementsAabb(model, ["g909-l-unit"])!;
  expect([box.max.x - box.min.x, box.max.y - box.min.y, box.max.z - box.min.z].map(Math.round)).toEqual([2000, 600, 600]);
});

it("reports no clash for the pipe in the L's open corner", () => {
  const engine = new LintEngine();
  engine.build(model, []);
  const findings = engine.check({ config: { ...DEFAULT_LINT_CONFIG, ruleset: "issue" } }).filter((f) => f.rule.startsWith("clash") && f.elementIds.some((id) => id.startsWith("g909-")));
  expect(findings).toEqual([]);
});

it("picks each part where G-909's section cuts it", () => {
  const index = buildViewPickIndex(model, model.elements[PARTS_ON_SIDE_SECTION_VIEW] as ViewElement);
  // Drawing frame: u along the cut from its start (800 mm south of the L's point), v the height above Level 1.
  const at = (y: number, z: number) => pickAt(index, { x: y + 800, y: z }, 1);
  expect(at(0, 75)).toEqual(["g909-l-unit"]); // its foot
  expect(at(225, 500)).toEqual(["g909-l-unit"]); // its upstand
  // A notched section is a mesh, and picking reads a mesh by its box, like any other: its open corner still picks it.
  expect(at(0, 400)).toEqual(expect.arrayContaining(["g909-pipe-s1"])); // the pipe in the corner
  expect(at(1500, 90)).toEqual(["g909-sleeper-1"]);
  // SL-2 turned 30°, its point at y 3500: the cut is 1600 mm back along it, so 800 mm south of its point.
  expect(at(3500 - 800, 90)).toEqual(["g909-sleeper-2"]);
});

it("draws TR-1, a transition between rectangles of different proportions, with four flat sides", async () => {
  const part = model.elements[PARTS_ON_SIDE_TRANSITION] as PartInstance;
  expect(part).toMatchObject({ typeId: PARTS_ON_SIDE_TRANSITION_TYPE, mark: "TR-1", offsetMm: 150 });
  const type = model.elements[part.typeId] as PartTypeElement;
  const cornersOf = (m: TriangleMesh) => {
    const out = new Set<string>();
    for (let i = 0; i < m.positions.length; i += 3) out.add([m.positions[i]!, m.positions[i + 1]!, m.positions[i + 2]!].map((v) => Math.round(v * 100) / 100 + 0).join(","));
    return [...out].sort();
  };
  setPartMeshProvider(new MeshCache(await nodeManifoldEngine()));
  try {
    const mesh = partMesh(type.definition);
    // The two openings' eight corners and nothing between them: two triangles to a side, two to an opening.
    expect(cornersOf(mesh)).toEqual([
      [-300, -400, 75], [-300, 400, 75], [-300, 400, 175], [-300, -400, 175],
      [300, -25, 0], [300, 325, 0], [300, 325, 250], [300, -25, 250],
    ].map((p) => p.join(",")).sort());
    expect(mesh.triangleCount).toBe(12);
    // Each side's two triangles share a plane: their normals agree.
    const sides: number[][] = [];
    for (let t = 0; t < mesh.indices.length; t += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => [0, 1, 2].map((d) => mesh.positions[mesh.indices[t + k]! * 3 + d]!));
      if (a![0] === b![0] && b![0] === c![0]) continue; // an opening
      const [u, v] = [b!.map((x, d) => x - a![d]!), c!.map((x, d) => x - a![d]!)];
      const n = [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!];
      const l = Math.hypot(...n);
      const unit = n.map((x) => x / l);
      if (!sides.some((s) => s[0]! * unit[0]! + s[1]! * unit[1]! + s[2]! * unit[2]! > 1 - 1.5e-8)) sides.push(unit);
    }
    expect(sides).toHaveLength(4);
    // The same solid the kit's transition makes (example rect-duct-transition).
    const { mm } = units;
    const kit = parts.part("Rectangular transition", { type: "800x100-350x250", category: "duct_accessory" })
      .transition({ length: mm(600), fromWidth: mm(800), fromHeight: mm(100), toWidth: mm(350), toHeight: mm(250), offset: [mm(150), mm(0)] }).build();
    expect(cornersOf(partMesh(kit))).toEqual(cornersOf(mesh));
  } finally {
    setPartMeshProvider(null);
  }
  const box = elementsAabb(model, [PARTS_ON_SIDE_TRANSITION])!;
  expect([box.min.x - PARTS_ON_SIDE_X0, box.max.x - PARTS_ON_SIDE_X0, box.min.y - PARTS_ON_SIDE_Y0, box.max.y - PARTS_ON_SIDE_Y0, box.min.z, box.max.z].map(Math.round)).toEqual([2800, 3400, 500, 1300, 150, 400]);
});

it("holds the plan, the section and the note on G-909, its labels clear", () => {
  const scene = JSON.stringify(buildSheetSceneFor(model, PARTS_ON_SIDE_SHEET, { projectName: "Showcase" }));
  for (const text of ["G-909", "PARTS ON THEIR SIDE", "g909-pipe-s1", "6. TR-1 TAPERS FROM 800 x 100 TO 350 x 250 MM"]) expect(scene).toContain(text);
  expect(sheetProof(model, PARTS_ON_SIDE_SHEET, { labelsOnly: true }).findings.filter((f) => f.kind === "collision")).toEqual([]);
});

it("adds no model problems: no lint finding on any G-909 element or the sheet, and nothing invalid", () => {
  const engine = new LintEngine();
  engine.build(model, []);
  const g909 = (ids: readonly string[]) => ids.some((id) => id.startsWith("g909-") || id === PARTS_ON_SIDE_SHEET);
  const findings = engine.check({ config: { ...DEFAULT_LINT_CONFIG, ruleset: "issue" }, projectName: "Showcase" }).filter((f) => g909(f.elementIds));
  expect(findings.map((f) => `${f.rule}: ${f.message}`)).toEqual([]);
  expect(validateModel(model).filter((i) => g909(i.elementIds ?? []))).toEqual([]);
});

it("sits near the rest of the Showcase and keeps clear of it", () => {
  const near = (p: { x: number; y: number } | undefined) => !!p && typeof p.x === "number" && p.x > PARTS_ON_SIDE_X0 - 3000 && p.x < PARTS_ON_SIDE_X0 + 7000 && p.y > PARTS_ON_SIDE_Y0 - 3000 && p.y < PARTS_ON_SIDE_Y0 + 7000;
  const others = Object.values(model.elements).filter((el) => {
    if (el.id.startsWith("g909-")) return false;
    const r = el as { position?: { x: number; y: number }; outline?: readonly { x: number; y: number }[]; start?: { x: number; y: number }; end?: { x: number; y: number } };
    return [r.position, r.start, r.end, ...(r.outline ?? [])].some(near);
  });
  expect(others.map((el) => el.id)).toEqual([]);
  // Beside the S-505 footings and the M-212 rooftop units, not tens of metres out.
  expect(PARTS_ON_SIDE_X0).toBeGreaterThan(330_000);
  expect(PARTS_ON_SIDE_X0).toBeLessThan(440_000);
  expect(PARTS_ON_SIDE_Y0).toBeLessThan(400_000);
});
