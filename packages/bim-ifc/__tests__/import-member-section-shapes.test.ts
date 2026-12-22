/**
 * @jest-environment node
 *
 * Unsupported sections stay linked across materials and encodings (#923). The tolerant fit
 * only forgives how a straight member's triangles were cut. A mesh too big to read leaves
 * its product linked and the rest of the file converts. Synthetic STEP only.
 */
import { landImport, measureElement, sectionProperties, type Beam, type Column } from "@permitzip/bim-kernel";
import { exportIfc, importIfc } from "../src";
import { hostModel, IfcText } from "./i9-fixtures";

const opts = { model: hostModel(), referenceId: "ref", sourceKey: "v1", sourceId: "ver-1", label: "Sections", disciplines: ["architecture", "structure"] };

type P2 = readonly [number, number];
type P3 = readonly [number, number, number];

const num = (n: number) => (Number.isInteger(n) ? `${n}.` : String(n));

function start(): IfcText {
  const f = IfcText.start();
  f.storey("Level 1", 0);
  return f;
}

function linkedReasons(plan: ReturnType<typeof importIfc>): string[] {
  return plan.report.classes.flatMap((c) => c.linked.flatMap((l) => Array<string>(l.count).fill(l.reason))).sort();
}


/** A closed IfcPolygonalFaceSet of these faces (each a loop of points, turning outward), points shared by position. */
function faceSet(f: IfcText, loops: readonly (readonly P3[])[]): number {
  const index = new Map<string, number>();
  const points: P3[] = [];
  const at = (p: P3) => {
    const key = p.map((v) => v.toFixed(3)).join(",");
    let i = index.get(key);
    if (i === undefined) {
      points.push(p);
      i = points.length;
      index.set(key, i);
    }
    return i;
  };
  const faces = loops.map((loop) => f.add("IFCINDEXEDPOLYGONALFACE", `(${loop.map(at).join(",")})`));
  const list = f.add("IFCCARTESIANPOINTLIST3D", `(${points.map((p) => `(${p.map(num).join(",")})`).join(",")})`);
  return f.add("IFCPOLYGONALFACESET", `#${list},.T.,(${faces.map((x) => `#${x}`).join(",")}),$`);
}

/** A faceted brep of the same faces, each an IfcFace of one IfcPolyLoop. */
function brep(f: IfcText, loops: readonly (readonly P3[])[]): number {
  const faces = loops.map((loop) => {
    const poly = f.add("IFCPOLYLOOP", `(${loop.map(([x, y, z]) => `#${f.pt(x, y, z)}`).join(",")})`);
    return f.add("IFCFACE", `(#${f.add("IFCFACEOUTERBOUND", `#${poly},.T.`)})`);
  });
  return f.add("IFCFACETEDBREP", `#${f.add("IFCCLOSEDSHELL", `(${faces.map((x) => `#${x}`).join(",")})`)}`);
}

/**
 * The faces of a solid through `stations`, each a section (the same number of corners, anticlockwise seen from the
 * last station towards the first) at one place along it: the two ends and a quad for each side between stations.
 */
function tubeFaces(stations: readonly (readonly P3[])[]): P3[][] {
  const n = (stations[0] as readonly P3[]).length;
  const last = stations.length - 1;
  const loops: P3[][] = [[...(stations[0] as readonly P3[])].reverse(), [...(stations[last] as readonly P3[])]];
  for (let s = 0; s < last; s++) {
    const a = stations[s] as readonly P3[];
    const b = stations[s + 1] as readonly P3[];
    for (let i = 0; i < n; i++) loops.push([a[i] as P3, a[(i + 1) % n] as P3, b[(i + 1) % n] as P3, b[i] as P3]);
  }
  return loops;
}

/** A beam along +x: its section's corners (across, up) at each x. */
const along = (xs: readonly number[], section: (x: number) => readonly P2[]): P3[][] => xs.map((x) => section(x).map(([u, v]) => [x, u, v] as const));
/** A column, up: its footprint at each height. */
const upward = (zs: readonly number[], footprint: readonly P2[]): P3[][] => zs.map((z) => footprint.map(([x, y]) => [x, y, z] as const));

/** A concrete L column, 600 x 600 with 200 legs: its box is 80% more than it. */
const L: readonly P2[] = [[0, 0], [600, 0], [600, 200], [200, 200], [200, 600], [0, 600]];
/** A concrete T beam, 1200 wide flange 150 deep, web 300 wide, 600 deep in all: its box is 130% more than it. */
const T: readonly P2[] = [[-600, 0], [-600, -150], [-150, -150], [-150, -600], [150, -600], [150, -150], [600, -150], [600, 0]];
/** An I section 200 wide and 400 deep, web 10, flanges 16, centred on its line; anticlockwise. */
const I_SECTION: readonly P2[] = [
  [-100, -200], [100, -200], [100, -184], [5, -184], [5, 184], [100, 184], [100, 200], [-100, 200], [-100, 184], [-5, 184], [-5, -184], [-100, -184],
];

describe("a member whose section isn't a rectangle", () => {
  it("a concrete L column stays linked as a brep or a face set, and comes in with its outline when extruded", () => {
    const f = start();
    f.product("Level 1", "IFCCOLUMN", "L brep", [0, 0, 0], f.body([brep(f, tubeFaces(upward([0, 3000], L)))], "Body", "Brep"), ".COLUMN.");
    f.product("Level 1", "IFCCOLUMN", "L mesh", [2000, 0, 0], f.body([faceSet(f, tubeFaces(upward([0, 3000], L)))], "Body", "Tessellation"), ".COLUMN.");
    f.product("Level 1", "IFCCOLUMN", "L extruded", [4000, 0, 0], f.body([f.extrude(f.polygon(L), 3000)]), ".COLUMN.");
    const plan = importIfc(f.text(), opts);
    const columns = plan.records.filter((r): r is Column => r.kind === "column");
    expect(columns.map((c) => c.position)).toEqual([{ x: 4000, y: 0 }]);
    // Around the file's own point, the L's corner: its outline keeps that offset.
    expect(columns[0]!.sectionOutline).toHaveLength(L.length);
    expect(columns[0]!.size).toEqual({ x: 600, y: 600 });
    expect(linkedReasons(plan)).toEqual(Array(2).fill("its section isn't a rectangle"));
  });

  it("a concrete L column whose inside corner is an arc comes in with that outline, as the same L with a straight corner does", () => {
    const f = start();
    // The L above, its inside corner rounded to 50 about (250, 250).
    const lines = (points: readonly P2[]) => f.add("IFCPOLYLINE", `(${points.map(([x, y]) => `#${f.pt(x, y)}`).join(",")})`);
    const circle = f.add("IFCCIRCLE", `#${f.axis2([250, 250])},50.`);
    const arc = f.add("IFCTRIMMEDCURVE", `#${circle},(IFCPARAMETERVALUE(${1.5 * Math.PI})),(IFCPARAMETERVALUE(${Math.PI})),.F.,.PARAMETER.`);
    const curves = [lines([[0, 0], [600, 0], [600, 200], [250, 200]]), arc, lines([[200, 250], [200, 600], [0, 600], [0, 0]])];
    const segs = curves.map((c) => f.add("IFCCOMPOSITECURVESEGMENT", `.CONTINUOUS.,.T.,#${c}`));
    const profile = f.add("IFCARBITRARYCLOSEDPROFILEDEF", `.AREA.,'L600',#${f.add("IFCCOMPOSITECURVE", `(${segs.map((s) => `#${s}`).join(",")}),.F.`)}`);
    f.product("Level 1", "IFCCOLUMN", "L arc", [0, 0, 0], f.body([f.extrude(profile, 3000)]), ".COLUMN.");
    const plan = importIfc(f.text(), opts);
    const columns = plan.records.filter((r): r is Column => r.kind === "column");
    expect(linkedReasons(plan)).toEqual([]);
    expect(columns).toHaveLength(1);
    expect(columns[0]!.sectionOutline!.length).toBeGreaterThan(L.length);
  });

  it("a concrete T beam stays linked as a brep, and comes in with its outline when extruded", () => {
    const f = start();
    f.product("Level 1", "IFCBEAM", "T brep", [0, 0, 3000], f.body([brep(f, tubeFaces(along([0, 8000], () => T)))], "Body", "Brep"), ".BEAM.");
    const extruded = f.extrude(f.polygon(T), 8000, f.axis3([0, 0, 0], [1, 0, 0], [0, 1, 0]));
    f.product("Level 1", "IFCBEAM", "T extruded", [0, 2000, 3000], f.body([extruded]), ".BEAM.");
    const plan = importIfc(f.text(), opts);
    const beams = plan.records.filter((r): r is Beam => r.kind === "beam");
    expect(beams.map((b) => [b.start, b.end, b.widthMm, b.depthMm])).toEqual([[{ x: 0, y: 2000 }, { x: 8000, y: 2000 }, 1200, 600]]);
    expect(beams[0]!.placement).toMatchObject({ startOffsetMm: 3000, endOffsetMm: 3000, vertical: "top" });
    expect(linkedReasons(plan)).toEqual(["its section isn't a solid rectangle or circle"]);
  });

  it("a slim T beam stays linked in steel, concrete or unknown material", () => {
    const slimT: readonly P2[] = [[-200, 0], [-200, -100], [-50, -100], [-50, -600], [50, -600], [50, -100], [200, -100], [200, 0]];
    const f = start();
    const beam = (name: string, y: number, material: string | null) => {
      const id = f.product("Level 1", "IFCBEAM", name, [0, y, 3000], f.body([brep(f, tubeFaces(along([0, 6000], () => slimT)))], "Body", "Brep"), ".BEAM.");
      if (material) f.add("IFCRELASSOCIATESMATERIAL", `${f.guid()},$,$,$,(#${id}),#${f.add("IFCMATERIAL", `'${material}',$,$`)}`);
    };
    beam("Concrete T", 0, "Concrete, Cast-in-Place gray");
    beam("Steel T", 2000, "Metal - Steel 345 MPa");
    beam("Unknown T", 4000, null);
    const plan = importIfc(f.text(), opts);
    expect(plan.records.filter((r) => r.kind === "beam")).toEqual([]);
    expect(linkedReasons(plan)).toEqual(Array(3).fill("its section isn't a solid rectangle or circle"));
  });

  it("keeps a slim T linked with IFC4 profile set usage", () => {
    const slimT: readonly P2[] = [[-200, 0], [-200, -100], [-50, -100], [-50, -600], [50, -600], [50, -100], [200, -100], [200, 0]];
    const f = start();
    const beam = (name: string, y: number) => {
      const id = f.product("Level 1", "IFCBEAM", name, [0, y, 3000], f.body([brep(f, tubeFaces(along([0, 6000], () => slimT)))], "Body", "Brep"), ".BEAM.");
      const material = f.add("IFCMATERIAL", `'${name}',$,$`);
      const profile = f.add("IFCMATERIALPROFILE", `$,$,#${material},#${f.polygon(slimT)},$,$`);
      const set = f.add("IFCMATERIALPROFILESET", `$,$,(#${profile}),$`);
      const usage = f.add("IFCMATERIALPROFILESETUSAGE", `#${set},$,$`);
      f.add("IFCRELASSOCIATESMATERIAL", `${f.guid()},$,$,$,(#${id}),#${usage}`);
    };
    beam("Concrete", 0);
    beam("Steel", 2000);
    const plan = importIfc(f.text(), opts);
    expect(plan.records.filter((r) => r.kind === "beam")).toEqual([]);
    expect(linkedReasons(plan)).toEqual(Array(2).fill("its section isn't a solid rectangle or circle"));
  });

  it("a brep I beam stays linked even with a named steel ObjectType", () => {
    const f = start();
    const shape = f.body([brep(f, tubeFaces(along([0, 6000], () => I_SECTION)))], "Body", "Brep");
    f.product("Level 1", "IFCBEAM", "B1", [0, 0, 2800], shape, ".BEAM.", { objectType: "M_W-Wide Flange:W460X60:176883" });
    const plan = importIfc(f.text(), opts);
    expect(plan.records.filter((r) => r.kind === "beam")).toEqual([]);
    expect(linkedReasons(plan)).toEqual(["its section isn't a solid rectangle or circle"]);
  });

  it("lands exact I and H sections and keeps the steel volume on export and reimport", () => {
    const f = start();
    const profile = (axis: number) => f.add("IFCISHAPEPROFILEDEF", `.AREA.,'W',#${axis},200.,400.,10.,16.,$,$,$`);
    const beam = f.extrude(profile(f.axis2([0, 0])), 6000, f.axis3([0, 0, 0], [1, 0, 0], [0, 1, 0]));
    const post = f.extrude(profile(f.axis2([40, 0], [0, 1])), 3000, f.axis3([0, 0, 0]));
    f.product("Level 1", "IFCBEAM", "I", [0, 0, 2800], f.body([beam]), ".BEAM.");
    f.product("Level 1", "IFCCOLUMN", "H", [0, 1000, 0], f.body([post]), ".COLUMN.");
    const read = (text: string) => {
      const plan = importIfc(text, opts);
      expect(linkedReasons(plan)).toEqual([]);
      const { model } = landImport(opts.model, plan.records);
      const members = Object.values(model.elements).filter((el) => el.kind === "beam" || el.kind === "column");
      expect(members.map((el) => el.kind).sort()).toEqual(["beam", "column"]);
      for (const el of members) {
        if (el.kind !== "beam" && el.kind !== "column") throw new Error("missing member");
        const outline = el.sectionOutline;
        if (!outline) throw new Error("missing I section");
        expect(outline).toHaveLength(12);
        const area = 2 * 200 * 16 + (400 - 2 * 16) * 10;
        expect(sectionProperties(outline).areaMm2).toBeCloseTo(area, 6);
        const values = measureElement(model.elements, el)?.values;
        expect(values?.["qto.volume"]).toBeCloseTo(area * (el.kind === "beam" ? 6 : 3) / 1e6, 8);
        expect(values?.["qto.mass"]).toBeUndefined();
        if (el.kind === "column") {
          expect(el.size).toEqual({ x: 400, y: 200 });
          expect(Math.min(...outline.map((p) => p.x))).toBeCloseTo(-160);
          expect(Math.max(...outline.map((p) => p.x))).toBeCloseTo(240);
        }
      }
      return model;
    };
    const model = read(f.text());
    const out = exportIfc({ model, project: { id: "2b7e3c10-4f1a-4d8e-9b55-0c6f7a8e9d21", name: "Sharp I sections" }, timeStamp: "2026-12-01T00:00:00" });
    read(out.text);
  });

  it.each(["IFC2X3", "IFC4", "IFC4X3_ADD2"])("reads a sharp %s section in file units", (schema) => {
    const f = IfcText.start("ft");
    f.storey("Level 1", 0);
    const legacy = schema === "IFC2X3";
    const position = legacy ? `#${f.axis2([0, 0])}` : "$";
    const profile = f.add("IFCISHAPEPROFILEDEF", `.AREA.,$,${position},1.,2.,0.1,0.2,${legacy ? "$" : "$,$,0."}`);
    const beam = f.extrude(profile, 20, f.axis3([0, 0, 0], [1, 0, 0], [0, 1, 0]));
    f.product("Level 1", "IFCBEAM", "I", [0, 0, 10], f.body([beam]), legacy ? "" : ".BEAM.");
    const plan = importIfc(f.text().replace("'IFC4'", `'${schema}'`), opts);
    const member = plan.records.find((r) => r.kind === "beam");
    expect(member).toMatchObject({ widthMm: 304.8, depthMm: 609.6 });
    expect(sectionProperties(member?.sectionOutline ?? []).areaMm2).toBeCloseTo((2 * 1 * 0.2 + 1.6 * 0.1) * 304.8 ** 2, 4);
  });

  it("leaves a separately cut I section linked", () => {
    const f = start();
    const profile = f.add("IFCISHAPEPROFILEDEF", ".AREA.,$,$,200.,400.,10.,16.,$,$,$");
    const shape = f.body([f.extrude(profile, 6000, f.axis3([0, 0, 0], [1, 0, 0], [0, 1, 0]))]);
    const beam = f.product("Level 1", "IFCBEAM", "Cut", [0, 0, 2800], shape, ".BEAM.");
    const at = f.place(null, f.axis3([1500, 0, 2500]));
    const cut = f.body([f.extrude(f.rect(100, 100), 600)]);
    const opening = f.add("IFCOPENINGELEMENT", `${f.guid()},$,'Opening',$,$,#${at},#${cut},$,.OPENING.`);
    f.add("IFCRELVOIDSELEMENT", `${f.guid()},$,$,$,#${beam},#${opening}`);
    const plan = importIfc(f.text(), opts);
    expect(plan.records.some((r) => r.kind === "beam")).toBe(false);
    expect(linkedReasons(plan)).toContain("the file cuts openings in it separately, and a beam or column here can't have those cuts");
  });

  it("keeps profiled members linked when the section has curves, slopes or unusable dimensions", () => {
    const f = start();
    const axis = f.axis2([0, 0]);
    const profiles = [
      f.add("IFCISHAPEPROFILEDEF", `.AREA.,$,#${f.axis2([0, 0], [0, 0])},200.,400.,10.,16.,$,$,$`),
      ...["10.,16.,5.,$,$", "10.,16.,$,3.,$", "10.,16.,$,$,0.1", "10.,16.,'bad',$,$", "200.,16.,$,$,$", "10.,200.,$,$,$", "0.,16.,$,$,$", "$,16.,$,$,$"]
        .map((params) => f.add("IFCISHAPEPROFILEDEF", `.AREA.,'W',#${axis},200.,400.,${params}`)),
      f.add("IFCRECTANGLEHOLLOWPROFILEDEF", `.AREA.,$,#${axis},200.,400.,10.,$,$`),
      f.add("IFCROUNDEDRECTANGLEPROFILEDEF", `.AREA.,$,#${axis},200.,400.,20.`),
      f.add("IFCCIRCLEHOLLOWPROFILEDEF", `.AREA.,$,#${axis},200.,10.`),
    ];
    profiles.forEach((profile, i) => {
      f.product("Level 1", "IFCBEAM", `B${i}`, [0, i * 1000, 2800], f.body([f.extrude(profile, 6000, f.axis3([0, 0, 0], [1, 0, 0], [0, 1, 0]))]), ".BEAM.");
    });
    const plan = importIfc(f.text(), opts);
    expect(plan.records.filter((r) => r.kind === "beam")).toEqual([]);
    expect(linkedReasons(plan)).toEqual(Array(profiles.length).fill("its section isn't a solid rectangle or circle"));
  });

  it("an octagonal beam or column is an octagon, not a circle: it stays linked", () => {
    const f = start();
    const octagon = Array.from({ length: 8 }, (_, i) => {
      const a = (i * Math.PI) / 4 + Math.PI / 8;
      return [Math.round(300 * Math.cos(a) * 1000) / 1000, Math.round(300 * Math.sin(a) * 1000) / 1000] as const;
    });
    f.product("Level 1", "IFCBEAM", "Oct beam", [0, 0, 3000], f.body([brep(f, tubeFaces(along([0, 6000], () => octagon)))], "Body", "Brep"), ".BEAM.");
    f.product("Level 1", "IFCCOLUMN", "Oct column", [0, 2000, 0], f.body([faceSet(f, tubeFaces(upward([0, 3000], octagon)))], "Body", "Tessellation"), ".COLUMN.");
    const plan = importIfc(f.text(), opts);
    expect(plan.records.filter((r) => r.kind === "beam" || r.kind === "column")).toEqual([]);
    // Not a 600 round section (which the beam rule would then weigh against the library): an outline it can't take.
    expect(linkedReasons(plan)).toEqual(["its section isn't a rectangle", "its section isn't a solid rectangle or circle"]);
  });

  it("a round bar faceted finely enough (each piece within 1 mm of the circle) still reads as a circle", () => {
    const f = start();
    const round = Array.from({ length: 64 }, (_, i) => [150 * Math.cos((i * Math.PI) / 32), 150 * Math.sin((i * Math.PI) / 32)] as const);
    f.product("Level 1", "IFCCOLUMN", "Round", [0, 0, 0], f.body([faceSet(f, tubeFaces(upward([0, 3000], round)))], "Body", "Tessellation"), ".COLUMN.");
    const plan = importIfc(f.text(), opts);
    // Round columns aren't converted today; the reason says why, and it isn't a box.
    expect(plan.records.filter((r) => r.kind === "column")).toEqual([]);
    expect(linkedReasons(plan)).toEqual(["its section isn't a rectangle"]);
  });
});

describe("the tolerant fit of a tessellated member refuses one that isn't straight", () => {
  const tessellated = (f: IfcText, loops: readonly (readonly P3[])[]) => f.body([faceSet(f, loops)], "Body", "Tessellation");
  const rect = (w: number, d: number): P2[] => [[-w / 2, -d], [w / 2, -d], [w / 2, 0], [-w / 2, 0]];

  it("a tapered beam (600 deep at one end, 400 at the other) stays linked", () => {
    const f = start();
    f.product("Level 1", "IFCBEAM", "Taper", [0, 0, 3000], tessellated(f, tubeFaces(along([0, 6000], (x) => rect(300, x === 0 ? 600 : 400)))), ".BEAM.");
    const plan = importIfc(f.text(), opts);
    expect(plan.records.filter((r) => r.kind === "beam")).toEqual([]);
    expect(linkedReasons(plan)).toEqual([expect.stringMatching(/^its shape is a mesh/)]);
  });

  it("bounds the end search for densely sampled beams before comparing every face pair", () => {
    const f = start();
    const beam = (name: string, y: number, count: number) => {
      // Three sides change slope at each station, by less than the 1 mm section tolerance.
      const xs = Array.from({ length: count + 1 }, (_, i) => i * 8);
      const faces = tubeFaces(along(xs, (x) => (x % 16 ? rect(300.4, 600.4) : rect(300, 600))));
      f.product("Level 1", "IFCBEAM", name, [0, y, 3000], tessellated(f, faces), ".BEAM.");
    };
    beam("Dense", 0, 1100); // 3,303 faces after merging, over five million pairs
    beam("Control", 2000, 200);
    const plan = importIfc(f.text(), opts);
    const beams = plan.records.filter((r): r is Beam => r.kind === "beam");
    expect(beams.map((b) => b.start.y)).toEqual([2000]);
    expect(linkedReasons(plan)).toEqual(["its shape is a mesh"]);
  });

  it("keeps a beam with a short reduction to half depth linked even when volume changes by under 5%", () => {
    const f = start();
    const stations = [0, 2700, 2900, 3100, 3300, 6000];
    const beam = (name: string, y: number, depth: (x: number) => number) => {
      const faces = tubeFaces(along(stations, (x) => rect(300, depth(x))));
      f.product("Level 1", "IFCBEAM", name, [0, y, 3000], tessellated(f, faces), ".BEAM.");
    };
    beam("Notched", 0, (x) => (x === 2900 || x === 3100 ? 300 : 600));
    beam("Straight", 2000, () => 600);
    const plan = importIfc(f.text(), opts);
    const beams = plan.records.filter((r): r is Beam => r.kind === "beam");
    expect(beams.map((b) => [b.start.y, b.widthMm, b.depthMm])).toEqual([[2000, 300, 600]]);
    expect(linkedReasons(plan)).toEqual(["its shape is a mesh"]);
  });

  it("a haunched beam (deeper at both ends) stays linked", () => {
    const f = start();
    const depth = (x: number) => (x === 0 || x === 6000 ? 700 : 400);
    f.product("Level 1", "IFCBEAM", "Haunch", [0, 0, 3000], tessellated(f, tubeFaces(along([0, 1000, 5000, 6000], (x) => rect(300, depth(x))))), ".BEAM.");
    const plan = importIfc(f.text(), opts);
    expect(plan.records.filter((r) => r.kind === "beam")).toEqual([]);
    expect(linkedReasons(plan)).toEqual([expect.stringMatching(/^its shape is a mesh/)]);
  });

  it("a column standing on a base plate (one solid) stays linked", () => {
    const f = start();
    const square = (h: number, z: number): P3[] => [[-h, -h, z], [h, -h, z], [h, h, z], [-h, h, z]];
    const plateBottom = square(250, 0);
    const plateTop = square(250, 20);
    const foot = square(150, 20);
    const head = square(150, 3000);
    const sides = (lo: P3[], hi: P3[]) => lo.map((p, i) => [p, lo[(i + 1) % 4] as P3, hi[(i + 1) % 4] as P3, hi[i] as P3]);
    const loops: P3[][] = [
      [...plateBottom].reverse(),
      ...sides(plateBottom, plateTop),
      // The plate's top round the column's foot, in four pieces.
      ...plateTop.map((p, i) => [p, plateTop[(i + 1) % 4] as P3, foot[(i + 1) % 4] as P3, foot[i] as P3]),
      ...sides(foot, head),
      head,
    ];
    f.product("Level 1", "IFCCOLUMN", "On plate", [0, 0, 0], tessellated(f, loops), ".COLUMN.");
    const plan = importIfc(f.text(), opts);
    expect(plan.records.filter((r) => r.kind === "column")).toEqual([]);
    expect(linkedReasons(plan)).toEqual([expect.stringMatching(/^its shape is a mesh/)]);
  });

  it("an I beam notched through its top flange at one end (coped) stays linked: a native beam can't carry the cut", () => {
    const f = start();
    // Over its first 300 the top flange and the web above 150 are cut away. The full section gets points on its web
    // at 150, so the faces either side of the step meet edge to edge.
    const full: P2[] = [[-100, -200], [100, -200], [100, -184], [5, -184], [5, 150], [5, 184], [100, 184], [100, 200], [-100, 200], [-100, 184], [-5, 184], [-5, 150], [-5, -184], [-100, -184]];
    const cut: P2[] = [[-100, -200], [100, -200], [100, -184], [5, -184], [5, 150], [-5, 150], [-5, -184], [-100, -184]];
    const at = (x: number, section: readonly P2[]): P3[] => section.map(([u, v]) => [x, u, v] as const);
    const sides = (section: readonly P2[], x0: number, x1: number): P3[][] => section.map((p, i) => {
      const q = section[(i + 1) % section.length] as P2;
      return [[x0, p[0], p[1]], [x0, q[0], q[1]], [x1, q[0], q[1]], [x1, p[0], p[1]]];
    });
    // The step at 300, facing back along the beam: the full section above 150.
    const step: P3[] = at(300, [[5, 150], [-5, 150], [-5, 184], [-100, 184], [-100, 200], [100, 200], [100, 184], [5, 184]]);
    const loops: P3[][] = [at(0, [...cut].reverse()), ...sides(cut, 0, 300), step, ...sides(full, 300, 6000), at(6000, full)];
    f.product("Level 1", "IFCBEAM", "Coped", [0, 0, 2800], tessellated(f, loops), ".BEAM.");
    const plan = importIfc(f.text(), opts);
    expect(plan.records.filter((r) => r.kind === "beam")).toEqual([]);
    expect(linkedReasons(plan)).toEqual([expect.stringMatching(/^its shape is a mesh/)]);
  });
});

describe("a mesh too big to read", () => {
  it("leaves its column linked and the rest of the file converts", () => {
    // The reviewer's case: a tapered round column of 19,000 sides, its top drawn with a point between each pair of
    // corners, so its faces have about 150,000 corners in all (more than a spread into Math.min can take).
    const n = 19000;
    const f = start();
    const ring = (r: number, z: number, shift = 0): P3[] => Array.from({ length: n }, (_, i) => {
      const a = (2 * Math.PI * (i + shift)) / n;
      return [r * Math.cos(a), r * Math.sin(a), z] as const;
    });
    const bottom = ring(300, 0);
    const top = ring(250, 3000);
    const mid = ring(250 * Math.cos(Math.PI / n), 3000, 0.5);
    const index = (k: number, i: number) => k * n + (i % n) + 1;
    const points = [...bottom, ...top, ...mid];
    const list = f.add("IFCCARTESIANPOINTLIST3D", `(${points.map((p) => `(${p.map((v) => String(v)).join(",")})`).join(",")})`);
    const loops: number[][] = [Array.from({ length: n }, (_, i) => index(0, n - 1 - i)), Array.from({ length: n }, (_, i) => [index(1, i), index(2, i)]).flat()];
    for (let i = 0; i < n; i++) loops.push([index(0, i), index(0, i + 1), index(1, i + 1), index(2, i), index(1, i)]);
    const faces = loops.map((l) => f.add("IFCINDEXEDPOLYGONALFACE", `(${l.join(",")})`));
    const set = f.add("IFCPOLYGONALFACESET", `#${list},.T.,(${faces.map((x) => `#${x}`).join(",")}),$`);
    f.product("Level 1", "IFCCOLUMN", "Big", [0, 0, 0], f.body([set], "Body", "Tessellation"), ".COLUMN.");
    f.product("Level 1", "IFCCOLUMN", "Plain", [2000, 0, 0], f.body([f.extrude(f.rect(400, 400), 3000)]), ".COLUMN.");
    const plan = importIfc(f.text(), opts);
    const columns = plan.records.filter((r): r is Column => r.kind === "column");
    expect(columns.map((c) => c.position)).toEqual([{ x: 2000, y: 0 }]);
    expect(linkedReasons(plan)).toEqual([expect.stringMatching(/^its shape is/)]);
  });
});
