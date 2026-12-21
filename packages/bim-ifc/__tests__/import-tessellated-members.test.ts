/**
 * @jest-environment node
 *
 * A beam, column or slab written as a closed IfcTriangulatedFaceSet or IfcPolygonalFaceSet (how Revit writes every
 * body in an IFC4 Reference View) reads like the same solid written as a faceted brep: its triangles are put back
 * into the faces they were cut from, and a straight prism converts. Rolled and rounded sections stay linked even
 * when the prism can be recognised. A solid that bends, an open set of faces, and a member
 * written as several separate solids stay linked with a reason. Synthetic STEP only.
 *
 * Fails on main: every one of these stayed linked as "its shape is a mesh".
 */
import { landImport, signedArea, type Column, type Slab } from "@permitzip/bim-kernel";
import { importIfc } from "../src";
import { hostModel, IfcText } from "./i9-fixtures";

const opts = { model: hostModel(), referenceId: "ref", sourceKey: "v1", sourceId: "ver-1", label: "Mesh", disciplines: ["architecture", "structure"] };

type P3 = readonly [number, number, number];

const num = (n: number) => (Number.isInteger(n) ? `${n}.` : String(n));

/** An IfcCartesianPointList3D and the 1-based index of each point. */
function pointList(f: IfcText, points: readonly P3[]): number {
  return f.add("IFCCARTESIANPOINTLIST3D", `(${points.map((p) => `(${p.map(num).join(",")})`).join(",")})`);
}

/**
 * A closed triangulated prism through `stations`: each station is the section's corners (the same count, in the same
 * order round) at one place along it. Side quads are split into two triangles; convex ends use a fan, concave ones need an explicit cap.
 */
function triangulatedTube(f: IfcText, stations: readonly (readonly P3[])[], drop = 0, cap?: readonly P3[]): number {
  const n = (stations[0] as readonly P3[]).length;
  const points = stations.flat();
  const at = (s: number, i: number) => s * n + (i % n) + 1;
  const tris: [number, number, number][] = [];
  for (let s = 0; s + 1 < stations.length; s++) {
    for (let i = 0; i < n; i++) {
      tris.push([at(s, i), at(s, i + 1), at(s + 1, i + 1)], [at(s, i), at(s + 1, i + 1), at(s + 1, i)]);
    }
  }
  const last = stations.length - 1;
  const ends = cap ?? Array.from({ length: n - 2 }, (_, i) => [0, i + 1, i + 2] as const);
  for (const [a, b, c] of ends) tris.push([at(0, a), at(0, c), at(0, b)], [at(last, a), at(last, b), at(last, c)]);
  const kept = tris.slice(drop);
  return f.add("IFCTRIANGULATEDFACESET", `#${pointList(f, points)},$,.T.,(${kept.map((t) => `(${t.join(",")})`).join(",")}),$`);
}

/** A beam along +x: its section's corners (across, up) at each x. */
const along = (xs: readonly number[], section: (x: number) => readonly (readonly [number, number])[]): P3[][] => xs.map((x) => section(x).map(([u, v]) => [x, u, v] as const));
/** A column or slab, up: its footprint at each height. */
const upward = (zs: readonly number[], footprint: readonly (readonly [number, number])[]): P3[][] => zs.map((z) => footprint.map(([x, y]) => [x, y, z] as const));

/** An I section 200 wide and 400 deep, web 10, flanges 16, centred on its line; anticlockwise. */
const I_SECTION: readonly (readonly [number, number])[] = [
  [-100, -200], [100, -200], [100, -184], [5, -184], [5, 184], [100, 184], [100, 200], [-100, 200], [-100, 184], [-5, 184], [-5, -184], [-100, -184],
];

// Bottom flange, web and top flange. A single fan here would cut through air between the flanges.
const I_CAP: readonly P3[] = [
  [0, 1, 3], [1, 2, 3], [0, 3, 10], [0, 10, 11],
  [10, 3, 4], [10, 4, 9],
  [9, 4, 7], [4, 6, 7], [4, 5, 6], [9, 7, 8],
];

/** A 200 x 400 section whose top right corner is rounded (radius 10), its arc sampled at `angles` (degrees, 0 to 90). */
function roundedSection(angles: readonly number[]): [number, number][] {
  const r = 10;
  const arc = angles.map((a) => [100 - r + r * Math.cos((a * Math.PI) / 180), 200 - r + r * Math.sin((a * Math.PI) / 180)] as [number, number]);
  return [[-100, -200], [100, -200], ...arc, [-100, 200]];
}

function linkedReasons(plan: ReturnType<typeof importIfc>): string[] {
  return plan.report.classes.flatMap((c) => c.linked.flatMap((l) => Array<string>(l.count).fill(l.reason))).sort();
}

function start(): IfcText {
  const f = IfcText.start();
  f.storey("Level 1", 0);
  return f;
}

const tessellation = (f: IfcText, items: readonly number[]) => f.body(items, "Body", "Tessellation");

describe("a member or slab written as a closed triangulated or polygonal face set", () => {
  it.each([
    { form: "triangles", closed: ".F.", converts: false },
    { form: "polygons", closed: ".F.", converts: false },
    { form: "triangles", closed: ".f.", converts: false },
    { form: "polygons", closed: ".INVALID.", converts: false },
    { form: "polygons", closed: ".t.", converts: true },
    { form: "four indices per triangle", closed: ".T.", converts: false },
    { form: "missing void loops", closed: ".T.", converts: false },
    { form: "polygons", closed: "$", converts: true },
    { form: "triangles", closed: ".T.", converts: true },
  ])("checks $form with Closed=$closed before promoting the mesh to a solid", ({ form, closed, converts }) => {
    const f = start();
    const pts = pointList(f, upward([0, 3000], [[0, 0], [400, 0], [400, 300], [0, 300]]).flat());
    const faces = [[1, 4, 3, 2], [5, 6, 7, 8], [1, 2, 6, 5], [2, 3, 7, 6], [3, 4, 8, 7], [4, 1, 5, 8]];
    let set: number;
    if (form === "polygons" || form === "missing void loops") {
      const refs = faces.map((indices, i) => {
        const loop = `(${indices.join(",")})`;
        return i === 0 && form === "missing void loops"
          ? f.add("IFCINDEXEDPOLYGONALFACEWITHVOIDS", `${loop},$`)
          : f.add("IFCINDEXEDPOLYGONALFACE", loop);
      });
      set = f.add("IFCPOLYGONALFACESET", `#${pts},${closed},(${refs.map((x) => `#${x}`).join(",")}),$`);
    } else {
      const loops = form === "triangles" ? faces.flatMap(([a, b, c, d]) => [[a, b, c], [a, c, d]]) : faces;
      set = f.add("IFCTRIANGULATEDFACESET", `#${pts},$,${closed},(${loops.map((loop) => `(${loop.join(",")})`).join(",")}),$`);
    }
    f.product("Level 1", "IFCCOLUMN", "C1", [0, 0, 0], tessellation(f, [set]), ".COLUMN.");
    const plan = importIfc(f.text(), opts);
    expect(plan.records.filter((r) => r.kind === "column")).toHaveLength(converts ? 1 : 0);
    expect(linkedReasons(plan)).toEqual(converts ? [] : ["its shape is a mesh"]);
  });

  it.each(["IFCBEAM", "IFCCOLUMN"])("keeps a rectangular %s linked when a separate opening cuts it", (entity) => {
    const f = start();
    const beam = entity === "IFCBEAM";
    const section = [[-200, -150], [200, -150], [200, 150], [-200, 150]] as const;
    const body = triangulatedTube(f, beam ? along([0, 3000], () => section) : upward([0, 3000], section));
    const member = f.product("Level 1", entity, "Member", [0, 0, 0], tessellation(f, [body]), beam ? ".BEAM." : ".COLUMN.");
    const shape = f.body([f.extrude(f.rect(100, 100), beam ? 320 : 3020)]);
    const at = f.place(null, f.axis3(beam ? [1500, 0, -160] : [0, 0, -10]));
    const opening = f.add("IFCOPENINGELEMENT", `${f.guid()},$,'Opening',$,$,#${at},#${shape},$,.OPENING.`);
    f.add("IFCRELVOIDSELEMENT", `${f.guid()},$,$,$,#${member},#${opening}`);
    const plan = importIfc(f.text(), opts);
    expect(plan.records.filter((r) => r.kind === "beam" || r.kind === "column")).toHaveLength(0);
    expect(linkedReasons(plan)).toContainEqual("the file cuts openings in it separately, and a beam or column here can't have those cuts");
  });

  it("a column converts as the box it is", () => {
    const f = start();
    const box = triangulatedTube(f, upward([0, 3000], [[-200, -150], [200, -150], [200, 150], [-200, 150]]));
    f.product("Level 1", "IFCCOLUMN", "C1", [2000, 1000, 0], tessellation(f, [box]), ".COLUMN.");
    const plan = importIfc(f.text(), opts);
    expect(linkedReasons(plan)).toEqual([]);
    const [column] = plan.records.filter((r): r is Column => r.kind === "column");
    expect(column?.position).toEqual({ x: 2000, y: 1000 });
    expect(column?.size).toEqual({ x: 400, y: 300 });
    expect(column?.height).toBe(3000);
  });

  it("an L-shaped slab whose ends are fanned into triangles converts with its outline", () => {
    const f = start();
    const outline: [number, number][] = [[0, 0], [6000, 0], [6000, 3000], [3000, 3000], [3000, 5000], [0, 5000]];
    f.product("Level 1", "IFCSLAB", "Floor", [0, 0, -200], tessellation(f, [triangulatedTube(f, upward([0, 200], outline))]), ".FLOOR.");
    const plan = importIfc(f.text(), opts);
    expect(linkedReasons(plan)).toEqual([]);
    const [slab] = plan.records.filter((r): r is Slab => r.kind === "slab");
    expect(slab).toBeDefined();
    expect(JSON.stringify(slab)).toContain("6000");
  });

  it.each(["Tessellation", "SweptSolid"])("brings in a %s slab with the shaft a separate opening cuts, as its hole", (kind) => {
    const f = start();
    const outline = [[0, 0], [4000, 0], [4000, 3000], [0, 3000]] as const;
    const floor = (name: string, y: number) => {
      const body = kind === "Tessellation"
        ? tessellation(f, [triangulatedTube(f, upward([0, 200], outline))])
        : f.body([f.extrude(f.polygon(outline), 200)]);
      return f.product("Level 1", "IFCSLAB", name, [0, y, -200], body, ".FLOOR.");
    };
    // Filling the shaft would bring in 2.4 m³ of material instead of 2.2 m³: the shaft comes in as the slab's hole.
    const cut = floor("Floor with shaft", 0);
    floor("Uncut floor", 4000);
    const shape = f.body([f.extrude(f.rect(1000, 1000), 220)]);
    const at = f.place(null, f.axis3([2000, 1500, -210]));
    const opening = f.add("IFCOPENINGELEMENT", `${f.guid()},$,'Shaft',$,$,#${at},#${shape},$,.OPENING.`);
    f.add("IFCRELVOIDSELEMENT", `${f.guid()},$,$,$,#${cut},#${opening}`);

    const plan = importIfc(f.text(), opts);
    const landed = landImport(opts.model, plan.records);
    expect(landed.dropped).toEqual([]);
    const slabs = Object.values(landed.model.elements).filter((r): r is Slab => r.kind === "slab");
    expect(slabs.map((s) => Math.min(...s.outline.map((q) => q.y))).sort((a, b) => a - b)).toEqual([0, 4000]);
    const holes = slabs.flatMap((s) => (s.placement?.kind === "area" ? s.placement.holes ?? [] : []));
    expect(holes.map((h) => h.map((q) => `${q.x},${q.y}`).sort())).toEqual([["1500,1000", "1500,2000", "2500,1000", "2500,2000"]]);
    expect(linkedReasons(plan)).toEqual([]);
  });

  it("a slab written as an IfcPolygonalFaceSet converts", () => {
    const f = start();
    const pts = pointList(f, [[0, 0, 0], [4000, 0, 0], [4000, 3000, 0], [0, 3000, 0], [0, 0, 250], [4000, 0, 250], [4000, 3000, 250], [0, 3000, 250]]);
    const faces = [[1, 4, 3, 2], [5, 6, 7, 8], [1, 2, 6, 5], [2, 3, 7, 6], [3, 4, 8, 7], [4, 1, 5, 8]].map((loop) => f.add("IFCINDEXEDPOLYGONALFACE", `(${loop.join(",")})`));
    const set = f.add("IFCPOLYGONALFACESET", `#${pts},.T.,(${faces.map((x) => `#${x}`).join(",")}),$`);
    f.product("Level 1", "IFCSLAB", "Floor", [0, 0, -250], tessellation(f, [set]), ".FLOOR.");
    const plan = importIfc(f.text(), opts);
    expect(linkedReasons(plan)).toEqual([]);
    expect(plan.records.filter((r) => r.kind === "slab")).toHaveLength(1);
  });

  it("a straight I beam stays linked to preserve its section area", () => {
    const f = start();
    // Filling the gaps between the flanges would turn 0.06048 m³ of steel into 0.48 m³.
    const steelArea = signedArea(I_SECTION.map(([u, v]) => ({ u, v, near: 0 })));
    expect(steelArea * 6000 / 1e9).toBeCloseTo(0.06048, 6);
    const tube = triangulatedTube(f, along([0, 6000], () => I_SECTION), 0, I_CAP);
    f.product("Level 1", "IFCBEAM", "B1", [0, 0, 2800], tessellation(f, [tube]), ".BEAM.");
    const plan = importIfc(f.text(), opts);
    expect(plan.records.filter((r) => r.kind === "beam")).toEqual([]);
    expect(linkedReasons(plan)).toEqual(["its section isn't a solid rectangle or circle"]);
  });

  it("an angle (L) beam stays linked", () => {
    const f = start();
    const angle: [number, number][] = [[-45, -100], [45, -100], [45, -90], [-35, -90], [-35, 100], [-45, 100]];
    f.product("Level 1", "IFCBEAM", "Lintel", [0, 0, 2100], tessellation(f, [triangulatedTube(f, along([0, 2000], () => angle))]), ".LINTEL.");
    const plan = importIfc(f.text(), opts);
    expect(plan.records.filter((r) => r.kind === "beam")).toEqual([]);
    expect(linkedReasons(plan)).toEqual(["its section isn't a solid rectangle or circle"]);
  });

  it("a rounded section stays linked even when its samples fit one prism within 1 mm", () => {
    const f = start();
    // The ends sample the arc at 0, 30, 60 and 90 degrees; the middle station at 0, 20, 50 and 90.
    const ends = roundedSection([0, 30, 60, 90]);
    const middle = roundedSection([0, 20, 50, 90]);
    const tube = triangulatedTube(f, along([0, 3000, 6000], (x) => (x === 3000 ? middle : ends)));
    f.product("Level 1", "IFCBEAM", "B2", [0, 0, 2800], tessellation(f, [tube]), ".BEAM.");
    const plan = importIfc(f.text(), opts);
    expect(plan.records.filter((r) => r.kind === "beam")).toEqual([]);
    expect(linkedReasons(plan)).toEqual(["its section isn't a solid rectangle or circle"]);
  });

  it("a beam that bends stays linked as a mesh", () => {
    const f = start();
    // Along an arc of radius 20 m in plan, 30 degrees of it, in six pieces.
    const stations = Array.from({ length: 7 }, (_, k) => {
      const a = (k * 5 * Math.PI) / 180;
      return I_SECTION.map(([u, v]) => [(20000 + u) * Math.sin(a), 20000 - (20000 + u) * Math.cos(a), v] as const);
    });
    f.product("Level 1", "IFCBEAM", "Curved", [0, 0, 2800], tessellation(f, [triangulatedTube(f, stations, 0, I_CAP)]), ".BEAM.");
    const plan = importIfc(f.text(), opts);
    expect(plan.records.filter((r) => r.kind === "beam")).toEqual([]);
    expect(linkedReasons(plan)).toEqual(["its shape is a mesh"]);
  });

  it("a face set with a face missing (open) stays linked as a mesh", () => {
    const f = start();
    const open = triangulatedTube(f, upward([0, 3000], [[-200, -150], [200, -150], [200, 150], [-200, 150]]), 1);
    f.product("Level 1", "IFCCOLUMN", "Open", [0, 0, 0], tessellation(f, [open]), ".COLUMN.");
    const plan = importIfc(f.text(), opts);
    expect(plan.records.filter((r) => r.kind === "column")).toEqual([]);
    expect(linkedReasons(plan)).toEqual(["its shape is a mesh"]);
  });

  it("a beam written as several separate solids (a joist's chords and webs) says so", () => {
    const f = start();
    const shell = (z0: number) => {
      const loops = [
        [[0, -50, z0], [0, 50, z0], [0, 50, z0 + 50], [0, -50, z0 + 50]],
        [[6000, -50, z0], [6000, -50, z0 + 50], [6000, 50, z0 + 50], [6000, 50, z0]],
        [[0, -50, z0], [0, -50, z0 + 50], [6000, -50, z0 + 50], [6000, -50, z0]],
        [[0, 50, z0], [6000, 50, z0], [6000, 50, z0 + 50], [0, 50, z0 + 50]],
        [[0, -50, z0], [6000, -50, z0], [6000, 50, z0], [0, 50, z0]],
        [[0, -50, z0 + 50], [0, 50, z0 + 50], [6000, 50, z0 + 50], [6000, -50, z0 + 50]],
      ] as const;
      const faces = loops.map((loop) => {
        const poly = f.add("IFCPOLYLOOP", `(${loop.map(([x, y, z]) => `#${f.pt(x, y, z)}`).join(",")})`);
        return f.add("IFCFACE", `(#${f.add("IFCFACEOUTERBOUND", `#${poly},.T.`)})`);
      });
      return f.add("IFCCONNECTEDFACESET", `(${faces.map((x) => `#${x}`).join(",")})`);
    };
    const model = f.add("IFCFACEBASEDSURFACEMODEL", `(#${shell(0)},#${shell(500)})`);
    f.product("Level 1", "IFCBEAM", "Joist", [0, 0, 2500], f.body([model], "Body", "SurfaceModel"), ".JOIST.");
    const plan = importIfc(f.text(), opts);
    expect(linkedReasons(plan)).toEqual(["its shape is a mesh of several separate solids"]);
  });
});
