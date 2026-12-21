/**
 * @jest-environment node
 *
 * A beam whose body is a faceted brep (ArchiCAD writes beams this way) converts like an extruded beam when the brep
 * is one section pushed straight along the beam's length: read along its longest edge, not stood on its end. So does
 * a beam extruded from a closed polyline that is a rectangle. Anything else stays linked with its reason. Synthetic
 * STEP only.
 *
 * Fails on main: every brep beam stayed linked as "its shape is a mesh", and a polyline rectangle as "it isn't one
 * straight piece with a constant section".
 */
import type { Beam } from "@permitzip/bim-kernel";
import { importIfc } from "../src";
import { hostModel, IfcText } from "./i9-fixtures";

type P3 = readonly [number, number, number];
type P2 = readonly [number, number];

const opts = { model: hostModel(), referenceId: "ref", sourceKey: "v1", sourceId: "ver-1", label: "Breps", disciplines: ["structure"] };

/** A faceted brep of the given faces, each one loop of corners. */
function brep(f: IfcText, faces: readonly (readonly P3[])[]): number {
  const ids = faces.map((pts) => {
    const loop = f.add("IFCPOLYLOOP", `(${pts.map(([x, y, z]) => `#${f.pt(x, y, z)}`).join(",")})`);
    return f.add("IFCFACE", `(#${f.add("IFCFACEOUTERBOUND", `#${loop},.T.`)})`);
  });
  return f.add("IFCFACETEDBREP", `#${f.add("IFCCLOSEDSHELL", `(${ids.map((id) => `#${id}`).join(",")})`)}`);
}

/** The faces of a section (y, z) pushed along x from 0 to `length`: the two ends and one face per edge. */
function sweepFaces(section: readonly P2[], length: number): P3[][] {
  const sides = section.map(([y, z], i): P3[] => {
    const [ny, nz] = section[(i + 1) % section.length] as P2;
    return [[0, y, z], [length, y, z], [length, ny, nz], [0, ny, nz]];
  });
  return [[...section].reverse().map(([y, z]): P3 => [0, y, z]), section.map(([y, z]): P3 => [length, y, z]), ...sides];
}

const box: P2[] = [[-100, -200], [100, -200], [100, 200], [-100, 200]];

function beamOf(f: IfcText, name: string, at: P3, item: number, axis?: P3, kind = "Brep"): number {
  return f.product("Level 1", "IFCBEAM", name, at, f.body([item], "Body", kind), ".BEAM.", axis ? { axis } : {});
}

/** Why each object stayed linked, one entry per object. */
function linkedReasons(plan: ReturnType<typeof importIfc>): string[] {
  return plan.report.classes.flatMap((c) => c.linked.flatMap((l) => Array<string>(l.count).fill(l.reason)));
}

/** The beams, by the fields that say where they are and what section they have. */
function beams(plan: ReturnType<typeof importIfc>) {
  return plan.records.filter((r): r is Beam => r.kind === "beam").map((b) => ({ sectionName: b.sectionName, start: b.start, end: b.end, placement: b.placement }));
}

/** The same beam as the file would write it extruded: a 200 wide, 400 deep rectangle pushed along the product's x. */
function extrudedBeam(f: IfcText, name: string, at: P3, length: number, axis?: P3): number {
  return beamOf(f, name, at, f.extrude(f.rect(200, 400), length, f.axis3([0, 0, 0], [1, 0, 0], [0, 1, 0])), axis, "SweptSolid");
}

describe("a beam drawn as a faceted brep", () => {
  it("a box converts along its length, exactly as the same beam extruded", () => {
    const want = IfcText.start();
    want.storey("Level 1", 0);
    extrudedBeam(want, "B1", [0, 0, 2600], 4000);
    const f = IfcText.start();
    f.storey("Level 1", 0);
    beamOf(f, "B1", [0, 0, 2600], brep(f, sweepFaces(box, 4000)));
    const plan = importIfc(f.text(), opts);
    expect(linkedReasons(plan)).toEqual([]);
    const got = beams(plan);
    expect(got).toEqual(beams(importIfc(want.text(), opts)));
    expect(got[0]).toMatchObject({ start: { x: 0, y: 0 }, end: { x: 4000, y: 0 }, placement: { startOffsetMm: 2800, endOffsetMm: 2800, vertical: "top" } });
  });

  it("turned in plan, with its underside split into two faces, it keeps its exact line and section", () => {
    const want = IfcText.start();
    want.storey("Level 1", 0);
    extrudedBeam(want, "B2", [1000, 2000, 3000], 5000, [0.6, 0.8, 0]);
    const f = IfcText.start();
    f.storey("Level 1", 0);
    beamOf(f, "B2", [1000, 2000, 3000], brep(f, sweepFaces([[-100, -200], [20, -200], [100, -200], [100, 200], [-100, 200]], 5000)), [0.6, 0.8, 0]);
    const plan = importIfc(f.text(), opts);
    expect(linkedReasons(plan)).toEqual([]);
    expect(beams(plan)).toEqual(beams(importIfc(want.text(), opts)));
    expect(beams(plan)[0]).toMatchObject({ start: { x: 1000, y: 2000 }, end: { x: 4000, y: 6000 } });
  });

  it("a short, deep beam is read along its longest edge, not across its depth", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    // 500 long, 200 wide, 400 deep: its longest edge is still its length.
    beamOf(f, "Stub", [0, 0, 2500], brep(f, sweepFaces(box, 500)));
    const plan = importIfc(f.text(), opts);
    expect(linkedReasons(plan)).toEqual([]);
    expect(beams(plan)[0]).toMatchObject({ start: { x: 0, y: 0 }, end: { x: 500, y: 0 }, placement: { startOffsetMm: 2700 } });
  });

  it("a tapered beam, an end cut at an angle, or a sloping beam stays linked with its reason", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    // Tapered: 400 deep at one end, 300 at the other.
    beamOf(f, "Tapered", [0, 0, 2600], brep(f, [
      [[0, -100, -200], [0, -100, 200], [0, 100, 200], [0, 100, -200]],
      [[4000, -100, -200], [4000, 100, -200], [4000, 100, 100], [4000, -100, 100]],
      [[0, -100, -200], [4000, -100, -200], [4000, -100, 100], [0, -100, 200]],
      [[0, 100, -200], [0, 100, 200], [4000, 100, 100], [4000, 100, -200]],
      [[0, -100, 200], [4000, -100, 100], [4000, 100, 100], [0, 100, 200]],
      [[0, -100, -200], [0, 100, -200], [4000, 100, -200], [4000, -100, -200]],
    ]));
    // An end cut at an angle in plan: one long side 4000, the other 3800.
    beamOf(f, "Cut", [0, 2000, 2600], brep(f, [
      [[0, -100, -200], [0, -100, 200], [0, 100, 200], [0, 100, -200]],
      [[4000, -100, -200], [3800, 100, -200], [3800, 100, 200], [4000, -100, 200]],
      [[0, -100, -200], [4000, -100, -200], [4000, -100, 200], [0, -100, 200]],
      [[0, 100, -200], [0, 100, 200], [3800, 100, 200], [3800, 100, -200]],
      [[0, -100, 200], [4000, -100, 200], [3800, 100, 200], [0, 100, 200]],
      [[0, -100, -200], [0, 100, -200], [3800, 100, -200], [4000, -100, -200]],
    ]));
    // Sloping: the box tilted up 3 in 4 along its length.
    const tilt = ([x, y, z]: P3): P3 => [x * 0.8 - z * 0.6, y, x * 0.6 + z * 0.8];
    beamOf(f, "Sloping", [0, 4000, 2600], brep(f, sweepFaces(box, 4000).map((face) => face.map(tilt))));
    const plan = importIfc(f.text(), opts);
    expect(beams(plan)).toEqual([]);
    expect(linkedReasons(plan).sort()).toEqual(["it slopes", "its shape is a mesh", "its shape is a mesh"]);
  });
});

describe("a beam extruded from a closed polyline", () => {
  it("a rectangle converts as the same beam with a rectangle profile", () => {
    const want = IfcText.start();
    want.storey("Level 1", 0);
    extrudedBeam(want, "B3", [0, 0, 2600], 4000);
    const f = IfcText.start();
    f.storey("Level 1", 0);
    beamOf(f, "B3", [0, 0, 2600], f.extrude(f.polygon([[-100, -200], [100, -200], [100, 200], [-100, 200]]), 4000, f.axis3([0, 0, 0], [1, 0, 0], [0, 1, 0])), undefined, "SweptSolid");
    const plan = importIfc(f.text(), opts);
    expect(linkedReasons(plan)).toEqual([]);
    expect(beams(plan)).toEqual(beams(importIfc(want.text(), opts)));
  });

  it("any other outline comes in as the beam's own section outline (#923), not a rectangle", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    beamOf(f, "Ell", [0, 0, 2600], f.extrude(f.polygon([[-100, -200], [100, -200], [100, 0], [0, 0], [0, 200], [-100, 200]]), 4000, f.axis3([0, 0, 0], [1, 0, 0], [0, 1, 0])), undefined, "SweptSolid");
    const plan = importIfc(f.text(), opts);
    expect(linkedReasons(plan)).toEqual([]);
    const [ell] = plan.records.filter((r): r is Beam => r.kind === "beam");
    expect(ell).toMatchObject({ widthMm: 200, depthMm: 400 });
    expect(ell?.sectionOutline).toHaveLength(6);
  });

  it("converts a non-400mm rectangular brep beam with its own widthMm and depthMm and preserves exact dimensions on solid/export", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    const custom: P2[] = [[-150, -300], [150, -300], [150, 300], [-150, 300]]; // 300 mm wide × 600 mm deep
    beamOf(f, "ConcreteBeam300x600", [0, 0, 3000], brep(f, sweepFaces(custom, 5000)));
    const plan = importIfc(f.text(), opts);
    expect(linkedReasons(plan)).toEqual([]);
    const imported = plan.records.filter((r): r is Beam => r.kind === "beam");
    expect(imported).toHaveLength(1);
    expect(imported[0]).toMatchObject({ widthMm: 300, depthMm: 600, start: { x: 0, y: 0 }, end: { x: 5000, y: 0 } });
  });
});
