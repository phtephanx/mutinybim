/**
 * @jest-environment node
 *
 * A space whose body is faces (a faceted brep, a closed surface model, or an IFC4 triangulated face set) instead of
 * an extrusion converts to a room when the faces close round one upright prism: a flat floor outline, the same flat
 * top and upright sides. It comes in exactly as the same room extruded, holes and all. A space whose faces slope, step
 * or don't close stays linked and says which. ArchiCAD writes every space as a brep this way. Synthetic STEP only.
 *
 * Fails on main: every such space stayed linked as "its outline is a mesh".
 */
import type { Level, Room } from "@permitzip/bim-kernel";
import { GeometryReader, importIfc, readStep } from "../src";
import { IDENTITY } from "../src/import/geometry";
import { hostModel, IfcText } from "./i9-fixtures";

type P3 = readonly [number, number, number];
type P2 = readonly [number, number];

const opts = { model: hostModel(), referenceId: "ref", sourceKey: "v1", sourceId: "ver-1", label: "Spaces", disciplines: ["architecture"] };

/** An L-shaped room, 2.5 m tall. */
const L: P2[] = [[0, 0], [5000, 0], [5000, 2000], [2000, 2000], [2000, 4000], [0, 4000]];
const H = 2500;
/** A 1 m square shaft through it. */
const SHAFT: P2[] = [[500, 500], [1500, 500], [1500, 1500], [500, 1500]];

const SLOPED = "its shape is faces with a sloped ceiling, floor or side, and a room here is one floor outline with upright sides to a flat ceiling";
const STEPPED = "its shape is faces with a ceiling or floor at more than one height, and a room here is one floor outline with upright sides to a flat ceiling";
const OPEN = "its shape is faces that don't close round a solid, and a room here is one floor outline with upright sides to a flat ceiling";

/** One upright face per edge of `outline`, from `z0` up by `height`. */
function sideFaces(outline: readonly P2[], z0: number, height: number): P3[][] {
  return outline.map(([x, y], i): P3[] => {
    const [nx, ny] = outline[(i + 1) % outline.length] as P2;
    return [[x, y, z0], [nx, ny, z0], [nx, ny, z0 + height], [x, y, z0 + height]];
  });
}

/** `outline` pushed up from `z0` by `height`: bottom, top and one upright face per edge. */
function prismFaces(outline: readonly P2[], z0 = 0, height = H): P3[][] {
  return [[...outline].reverse().map(([x, y]): P3 => [x, y, z0]), outline.map(([x, y]): P3 => [x, y, z0 + height]), ...sideFaces(outline, z0, height)];
}

/** How `brep` writes a face's bounds: every one a plain IfcFaceBound, holes listed first, and outlines marked .F. */
interface BoundsAs {
  readonly plain?: boolean;
  readonly holesFirst?: boolean;
  /** These faces' outlines are written .F. with their points reversed: the same face, written the other way. */
  readonly flipped?: ReadonlySet<number>;
  /** These faces' outlines are marked .F. with their points left as they are: the face turned round. */
  readonly markedOnly?: ReadonlySet<number>;
}

/** A faceted brep of `faces`; `holes` adds inner loops to a face by its index. */
function brep(f: IfcText, faces: readonly (readonly P3[])[], holes: ReadonlyMap<number, readonly (readonly P3[])[]> = new Map(), as: BoundsAs = {}): number {
  const loop = (pts: readonly P3[]) => f.add("IFCPOLYLOOP", `(${pts.map(([x, y, z]) => `#${f.pt(x, y, z)}`).join(",")})`);
  const ids = faces.map((pts, i) => {
    const flip = as.flipped?.has(i) ?? false;
    const flag = flip || as.markedOnly?.has(i) ? ".F." : ".T.";
    const outer = `#${f.add(as.plain ? "IFCFACEBOUND" : "IFCFACEOUTERBOUND", `#${loop(flip ? [...pts].reverse() : pts)},${flag}`)}`;
    const inner = (holes.get(i) ?? []).map((hole) => `#${f.add("IFCFACEBOUND", `#${loop(hole)},.F.`)}`);
    return f.add("IFCFACE", `(${(as.holesFirst ? [...inner, outer] : [outer, ...inner]).join(",")})`);
  });
  return f.add("IFCFACETEDBREP", `#${f.add("IFCCLOSEDSHELL", `(${ids.map((id) => `#${id}`).join(",")})`)}`);
}

/** The same faces as one closed IfcFaceBasedSurfaceModel. */
function surfaceModel(f: IfcText, faces: readonly (readonly P3[])[]): number {
  const ids = faces.map((pts) => {
    const loop = f.add("IFCPOLYLOOP", `(${pts.map(([x, y, z]) => `#${f.pt(x, y, z)}`).join(",")})`);
    return f.add("IFCFACE", `(#${f.add("IFCFACEOUTERBOUND", `#${loop},.T.`)})`);
  });
  return f.add("IFCFACEBASEDSURFACEMODEL", `(#${f.add("IFCCONNECTEDFACESET", `(${ids.map((id) => `#${id}`).join(",")})`)})`);
}

/** The same faces as an IFC4 IfcTriangulatedFaceSet, each face fanned into triangles, shared corners listed once. */
function triangles(f: IfcText, faces: readonly (readonly P3[])[]): number {
  const index = new Map<string, number>();
  const at = (p: P3) => {
    const k = p.join(",");
    if (!index.has(k)) index.set(k, index.size + 1);
    return index.get(k) as number;
  };
  const tris = faces.flatMap((pts) => pts.slice(2).map((p, i) => [at(pts[0] as P3), at(pts[i + 1] as P3), at(p)]));
  const list = f.add("IFCCARTESIANPOINTLIST3D", `(${[...index.keys()].map((k) => `(${k.split(",").map((v) => `${v}.`).join(",")})`).join(",")})`);
  return f.add("IFCTRIANGULATEDFACESET", `#${list},$,.T.,(${tris.map((t) => `(${t.join(",")})`).join(",")}),$`);
}

/** A space with one body item, its number `name` and its name `longName`. */
function space(f: IfcText, name: string, item: number, at: P3 = [0, 0, 0], kind = "Brep", storey = "Level 1", axis?: P3): number {
  return f.product(storey, "IFCSPACE", name, at, f.body([item], "Body", kind), ".ELEMENT.,.INTERNAL.,$", { tag: `Room ${name}`, ...(axis ? { axis } : {}) });
}

function start(units: "mm" | "ft" = "mm"): IfcText {
  const f = IfcText.start(units);
  f.storey("Level 1", 0);
  return f;
}

function rooms(plan: ReturnType<typeof importIfc>): Room[] {
  return plan.records.filter((r): r is Room => r.kind === "room");
}

/** What a test compares: everything a room keeps but its ids, which come from the GlobalId. */
function shapeOf(room: Room | undefined) {
  return room && { number: room.number, name: room.name, outline: room.outline, areaSqM: room.areaSqM, placement: "placement" in room ? room.placement : undefined };
}

function linkedReasons(plan: ReturnType<typeof importIfc>): string[] {
  return plan.report.classes.flatMap((c) => c.linked.flatMap((l) => Array<string>(l.count).fill(l.reason)));
}

/** The same room, written as an extrusion: what a room drawn as faces must come in as. */
function extruded(outline: readonly P2[], at: P3 = [0, 0, 0]): Room | undefined {
  const f = start();
  space(f, "1", f.extrude(f.polygon(outline), H), at, "SweptSolid");
  return rooms(importIfc(f.text(), opts))[0];
}

/** Corners sorted, so loops that start at different corners compare equal. */
const corners = (loop: readonly { readonly x: number; readonly y: number }[]): string[] => loop.map((p) => `${Math.round(p.x)},${Math.round(p.y)}`).sort();

it("reports the configured face and corner limits without treating a truncated mesh as malformed", () => {
  const f = start();
  const id = triangles(f, prismFaces([[0, 0], [1000, 0], [1000, 1000], [0, 1000]]));
  const file = readStep(f.text());
  const reader = new GeometryReader(file, 1);
  const set = file.entities.get(id)!;
  expect(reader.faceSetFaces(set, IDENTITY, 11, 36)).toBe("a body of 12 faces, more than the 11 read as faces");
  expect(reader.faceSetFaces(set, IDENTITY, 12, 5)).toBe("a body of at least 6 face corners, more than the 5 read as faces");
  expect(reader.faceSetFaces(set, IDENTITY, 12, 36)).toHaveLength(12);
});

describe("a space drawn as faces that close round one upright prism", () => {
  it("a faceted brep converts exactly as the same room extruded: number, name, outline and area", () => {
    const f = start();
    space(f, "1", brep(f, prismFaces(L)), [3000, 1000, 0]);
    const plan = importIfc(f.text(), opts);
    expect(linkedReasons(plan)).toEqual([]);
    const [room] = rooms(plan);
    const want = extruded(L, [3000, 1000, 0]);
    expect(room?.number).toBe("1");
    expect(room?.name).toBe("Room 1");
    expect(room?.areaSqM).toBe(14);
    expect(corners(room?.outline ?? [])).toEqual(corners(want?.outline ?? []));
    expect(room?.areaSqM).toBe(want?.areaSqM);
  });

  it("a closed surface model and an IFC4 triangulated face set convert to the same room", () => {
    const want = (() => {
      const f = start();
      space(f, "1", brep(f, prismFaces(L)));
      return rooms(importIfc(f.text(), opts))[0];
    })();
    for (const [kind, write] of [["SurfaceModel", surfaceModel], ["Tessellation", triangles]] as const) {
      const f = start();
      space(f, "1", write(f, prismFaces(L)), [0, 0, 0], kind);
      const plan = importIfc(f.text(), opts);
      expect(linkedReasons(plan)).toEqual([]);
      const [room] = rooms(plan);
      expect(corners(room?.outline ?? [])).toEqual(corners(want?.outline ?? []));
      expect(room?.areaSqM).toBe(14);
    }
  });

  it("a shaft cut right through it comes back as the room's hole, and its area stays net", () => {
    const f = start();
    const holes = new Map([[0, [[...SHAFT].reverse().map(([x, y]): P3 => [x, y, 0])]], [1, [SHAFT.map(([x, y]): P3 => [x, y, H])]]]);
    space(f, "1", brep(f, [...prismFaces(L), ...sideFaces([...SHAFT].reverse(), 0, H)], holes));
    const plan = importIfc(f.text(), opts);
    expect(linkedReasons(plan)).toEqual([]);
    const [room] = rooms(plan);
    expect(room?.areaSqM).toBe(13);
    expect(room && "placement" in room ? room.placement : null).toMatchObject({ kind: "area", holes: [expect.any(Array)] });
  });

  it("comes in on the level of the storey that holds it", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    f.storey("Level 2", 3500);
    space(f, "201", brep(f, prismFaces(L)), [0, 0, 0], "Brep", "Level 2");
    const plan = importIfc(f.text(), { ...opts, model: hostModel([]) });
    const level = plan.records.find((r): r is Level => r.kind === "level" && r.name === "Level 2");
    expect(level?.elevationMm).toBe(3500);
    expect(rooms(plan).map((r) => r.partition?.level)).toEqual(["Level 2"]);
  });

  it("reversed faces, a repeated corner and a top split into triangles change nothing", () => {
    const [bottom, top, ...sides] = prismFaces(L) as [P3[], P3[], ...P3[][]];
    const fan = top.slice(2).map((p, i): P3[] => [top[0] as P3, top[i + 1] as P3, p]);
    const variants: P3[][][] = [
      prismFaces(L).map((face) => [...face].reverse()),
      [[...bottom, bottom[bottom.length - 1] as P3], top, ...sides],
      [bottom, ...fan, ...sides],
    ];
    for (const faces of variants) {
      const f = start();
      space(f, "1", brep(f, faces));
      const plan = importIfc(f.text(), opts);
      expect(linkedReasons(plan)).toEqual([]);
      expect(rooms(plan).map((r) => r.areaSqM)).toEqual([14]);
    }
  });

  it("turned, and placed far from the origin, it lands where the file puts it", () => {
    const far: P3 = [2_500_000, -1_200_000, 0];
    const f = start();
    // Turned 30° about the vertical.
    space(f, "1", brep(f, prismFaces(L)), far, "Brep", "Level 1", [Math.cos(Math.PI / 6), Math.sin(Math.PI / 6), 0]);
    const plan = importIfc(f.text(), opts);
    expect(linkedReasons(plan)).toEqual([]);
    const [room] = rooms(plan);
    expect(room?.areaSqM).toBe(14);
    const c = Math.cos(Math.PI / 6), s = Math.sin(Math.PI / 6);
    const want = L.map(([x, y]) => ({ x: far[0] + x * c - y * s, y: far[1] + x * s + y * c }));
    expect(corners(room?.outline ?? [])).toEqual(corners(want));
  });

  it("in feet it comes in in millimetres", () => {
    const f = start("ft");
    // 10 ft x 8 ft, 8 ft tall.
    space(f, "1", brep(f, prismFaces([[0, 0], [10, 0], [10, 8], [0, 8]], 0, 8)));
    const plan = importIfc(f.text(), opts);
    expect(linkedReasons(plan)).toEqual([]);
    const [room] = rooms(plan);
    expect(corners(room?.outline ?? [])).toEqual(corners([{ x: 0, y: 0 }, { x: 3048, y: 0 }, { x: 3048, y: 2438.4 }, { x: 0, y: 2438.4 }]));
    expect(room?.areaSqM).toBe(7.43);
  });
});

describe("a space drawn as faces that aren't one upright prism stays linked and says why", () => {
  it("a sloped ceiling (an attic room)", () => {
    const f = start();
    // A 4 m x 3 m room whose ceiling falls from 2.5 m to 1.5 m across it.
    const faces: P3[][] = [
      [[0, 0, 0], [0, 3000, 0], [4000, 3000, 0], [4000, 0, 0]],
      [[0, 0, 2500], [4000, 0, 1500], [4000, 3000, 1500], [0, 3000, 2500]],
      [[0, 0, 0], [4000, 0, 0], [4000, 0, 1500], [0, 0, 2500]],
      [[4000, 0, 0], [4000, 3000, 0], [4000, 3000, 1500], [4000, 0, 1500]],
      [[4000, 3000, 0], [0, 3000, 0], [0, 3000, 2500], [4000, 3000, 1500]],
      [[0, 3000, 0], [0, 0, 0], [0, 0, 2500], [0, 3000, 2500]],
    ];
    space(f, "attic", brep(f, faces));
    const plan = importIfc(f.text(), opts);
    expect(rooms(plan)).toEqual([]);
    expect(linkedReasons(plan)).toEqual([SLOPED]);
  });

  it("a ceiling at two heights (a raised pocket over part of it)", () => {
    const f = start();
    // The L room, 2.5 m tall, and a 1 m square pocket rising 300 mm above its ceiling.
    const [bottom, top, ...sides] = prismFaces(L) as [P3[], P3[], ...P3[][]];
    const pocket = [SHAFT.map(([x, y]): P3 => [x, y, H + 300]), ...sideFaces(SHAFT, H, 300)];
    const holes = new Map([[1, [[...SHAFT].reverse().map(([x, y]): P3 => [x, y, H])]]]);
    space(f, "hall", brep(f, [bottom, top, ...sides, ...pocket], holes));
    const plan = importIfc(f.text(), opts);
    expect(rooms(plan)).toEqual([]);
    expect(linkedReasons(plan)).toEqual([STEPPED]);
  });

  it("a notch cut into the top of one side", () => {
    const f = start();
    // A 4 m x 3 m room with a 200 mm deep, 300 mm tall notch along the top of its y = 0 side.
    const faces: P3[][] = [
      [[0, 0, 0], [0, 3000, 0], [4000, 3000, 0], [4000, 0, 0]],
      [[0, 200, 2500], [4000, 200, 2500], [4000, 3000, 2500], [0, 3000, 2500]],
      [[0, 0, 2200], [4000, 0, 2200], [4000, 200, 2200], [0, 200, 2200]],
      [[0, 0, 0], [4000, 0, 0], [4000, 0, 2200], [0, 0, 2200]],
      [[0, 200, 2200], [4000, 200, 2200], [4000, 200, 2500], [0, 200, 2500]],
      [[4000, 0, 0], [4000, 3000, 0], [4000, 3000, 2500], [4000, 200, 2500], [4000, 200, 2200], [4000, 0, 2200]],
      [[4000, 3000, 0], [0, 3000, 0], [0, 3000, 2500], [4000, 3000, 2500]],
      [[0, 3000, 0], [0, 0, 0], [0, 0, 2200], [0, 200, 2200], [0, 200, 2500], [0, 3000, 2500]],
    ];
    space(f, "notched", brep(f, faces));
    const plan = importIfc(f.text(), opts);
    expect(rooms(plan)).toEqual([]);
    expect(linkedReasons(plan)).toEqual([STEPPED]);
  });

  it("a face missing: one triangle of a split top, or a whole side", () => {
    const [bottom, top, ...sides] = prismFaces(L) as [P3[], P3[], ...P3[][]];
    const fan = top.slice(2).map((p, i): P3[] => [top[0] as P3, top[i + 1] as P3, p]);
    for (const faces of [[bottom, ...fan.slice(1), ...sides], [bottom, top, ...sides.slice(1)]]) {
      for (const kind of ["Brep", "SurfaceModel", "Tessellation"] as const) {
        const f = start();
        const item = kind === "Brep" ? brep(f, faces) : kind === "SurfaceModel" ? surfaceModel(f, faces) : triangles(f, faces);
        space(f, "gap", item, [0, 0, 0], kind);
        const plan = importIfc(f.text(), opts);
        expect(rooms(plan)).toEqual([]);
        expect(linkedReasons(plan)).toEqual([OPEN]);
      }
    }
  });

  it("two spaces that share a GlobalId both stay linked, as any two products would", () => {
    const f = start();
    space(f, "1", brep(f, prismFaces(L)));
    space(f, "2", brep(f, prismFaces(L)), [10000, 0, 0]);
    const text = f.text();
    const ids = [...text.matchAll(/IFCSPACE\('([^']+)'/g)].map((m) => m[1] as string);
    const plan = importIfc(text.replace(`IFCSPACE('${ids[1]}'`, `IFCSPACE('${ids[0]}'`), opts);
    expect(rooms(plan)).toEqual([]);
    expect(linkedReasons(plan)).toEqual([`another object in the file has the same GlobalId (${ids[0]}), so neither can be told apart`, `another object in the file has the same GlobalId (${ids[0]}), so neither can be told apart`]);
  });
});

it("a room drawn as faces matches the same room extruded, all it keeps", () => {
  const f = start();
  space(f, "1", brep(f, prismFaces(L)));
  const [room] = rooms(importIfc(f.text(), opts));
  const want = extruded(L);
  expect({ ...shapeOf(room), outline: corners(room?.outline ?? []) }).toEqual({ ...shapeOf(want), outline: corners(want?.outline ?? []) });
});

/** A 4 m x 3 m room. */
const SQ: P2[] = [[0, 0], [4000, 0], [4000, 3000], [0, 3000]];
const ROOM_RULE = ", and a room here is one floor outline with upright sides to a flat ceiling";

/** The one room `faces` make, in each way a file writes faces, or why it stayed linked. */
function each(faces: readonly (readonly P3[])[], kinds: readonly ("Brep" | "SurfaceModel" | "Tessellation")[] = ["Brep", "SurfaceModel", "Tessellation"]) {
  return kinds.map((kind) => {
    const f = start();
    space(f, "1", kind === "Brep" ? brep(f, faces) : kind === "SurfaceModel" ? surfaceModel(f, faces) : triangles(f, faces), [0, 0, 0], kind);
    const plan = importIfc(f.text(), opts);
    return { kind, areas: rooms(plan).map((r) => r.areaSqM), linked: linkedReasons(plan) };
  });
}

describe("a room's faces must prove one solid of its volume", () => {
  it("a box inside another in one body is two solids, not a room with a hole", () => {
    const inner: P2[] = [[1000, 1000], [2000, 1000], [2000, 2000], [1000, 2000]];
    for (const got of each([...prismFaces(SQ), ...prismFaces(inner)], ["Brep", "Tessellation"])) {
      expect(got).toEqual({ kind: got.kind, areas: [], linked: [`its shape is faces that make more than one closed solid (a cavity inside it, or one solid inside or beside another)${ROOM_RULE}`] });
    }
  });

  it("a side turned the wrong way doesn't face like the rest, and says so", () => {
    const faces = prismFaces(SQ);
    faces[3] = [...(faces[3] as P3[])].reverse();
    for (const got of each(faces, ["Brep"])) {
      expect(got).toEqual({ kind: got.kind, areas: [], linked: [`its shape is faces that don't all face the same way (some point into the room)${ROOM_RULE}`] });
    }
  });

  it("a side split across or along, its edges meeting in a T, is still the room", () => {
    const [bottom, top, side, ...rest] = prismFaces(SQ) as [P3[], P3[], P3[], ...P3[][]];
    const across: P3[][] = [[[0, 0, 0], [4000, 0, 0], [4000, 0, 1000], [0, 0, 1000]], [[0, 0, 1000], [4000, 0, 1000], [4000, 0, H], [0, 0, H]]];
    const along: P3[][] = [[[0, 0, 0], [1500, 0, 0], [1500, 0, H], [0, 0, H]], [[1500, 0, 0], [4000, 0, 0], [4000, 0, H], [1500, 0, H]]];
    expect(side[0]).toEqual([0, 0, 0]);
    for (const split of [across, along]) {
      for (const got of each([bottom, top, ...split, ...rest])) expect(got).toEqual({ kind: got.kind, areas: [12], linked: [] });
    }
  });
});

describe("a room's faces that aren't one prism say what is wrong", () => {
  const why = (faces: readonly (readonly P3[])[]) => each(faces, ["Brep"])[0]?.linked;

  it("a ceiling tilted 3 mm across the room slopes", () => {
    const tilt = (x: number, y: number): P3 => [x, y, H + (3 * y) / 3000];
    const sides = SQ.map(([x, y], i): P3[] => {
      const [nx, ny] = SQ[(i + 1) % 4] as P2;
      return [[x, y, 0], [nx, ny, 0], tilt(nx, ny), tilt(x, y)];
    });
    expect(why([[...SQ].reverse().map(([x, y]): P3 => [x, y, 0]), SQ.map(([x, y]) => tilt(x, y)), ...sides])).toEqual([SLOPED]);
  });

  it("a 0.3 mm jog in the outline", () => {
    expect(why(prismFaces([[0, 0], [2000, 0], [2000, 0.3], [4000, 0.3], [4000, 3000], [0, 3000]]))).toEqual([`its shape is faces with a jog or sliver in the outline narrower than 0.5 mm${ROOM_RULE}`]);
  });

  it("a closed cavity floating inside it", () => {
    const inner: P2[] = [[1000, 1000], [2000, 1000], [2000, 2000], [1000, 2000]];
    expect(why([...prismFaces(SQ), ...prismFaces(inner, 500, 1000).map((face) => [...face].reverse())])).toEqual([`its shape is faces that make more than one closed solid (a cavity inside it, or one solid inside or beside another)${ROOM_RULE}`]);
  });

  it("a face written twice", () => {
    const faces = prismFaces(SQ);
    expect(why([...faces, faces[3] as P3[]])).toEqual([`its shape is faces with one face written twice${ROOM_RULE}`]);
  });

  it("an outline that touches itself at a corner", () => {
    expect(why(prismFaces([[0, 0], [2000, 0], [2000, 2000], [4000, 2000], [4000, 4000], [2000, 4000], [2000, 2000], [0, 2000]]))).toEqual([`its shape is faces that meet more than twice along one edge (an outline that touches itself, say)${ROOM_RULE}`]);
  });
});

describe("what a room keeps of the file", () => {
  const BOW_TIE: P2[] = [[0, 0], [4000, 3000], [4000, 0], [0, 3000]];

  it("an outline that crosses itself stays linked, drawn as faces or extruded", () => {
    const f = start();
    space(f, "1", brep(f, prismFaces(BOW_TIE)));
    space(f, "2", f.extrude(f.polygon(BOW_TIE), H), [10000, 0, 0], "SweptSolid");
    const plan = importIfc(f.text(), opts);
    expect(rooms(plan)).toEqual([]);
    expect(linkedReasons(plan)).toEqual(["its outline crosses itself", "its outline crosses itself"]);
  });

  it("a floor 1.2 m above its level comes in 1.2 m above it, its faces' height kept, with no note", () => {
    const f = start();
    space(f, "M1", brep(f, prismFaces(SQ, 1200, 2000)));
    const plan = importIfc(f.text(), opts);
    expect(rooms(plan).map((r) => [r.areaSqM, r.heightMm, r.placement?.kind === "area" ? r.placement.offsetMm : 0])).toEqual([[12, 2000, 1200]]);
    expect(plan.report.notes.filter((n) => n.startsWith("M1:"))).toEqual([]);
  });

  it("keeps a room linked when a separate opening makes its net area uncertain", () => {
    for (const kind of ["Brep", "SweptSolid"]) {
      const f = start();
      const body = kind === "Brep" ? brep(f, prismFaces(SQ)) : f.extrude(f.polygon(SQ), H);
      const s = space(f, "O1", body, [0, 0, 0], kind);
      const o = f.add("IFCOPENINGELEMENT", `${f.guid()},$,'O',$,$,#${f.place(f.storeyPlacements.get("Level 1") ?? null, f.axis3([1000, 1000, 0]))},#${f.body([f.extrude(f.rect(1000, 1000), H)])},$,.OPENING.`);
      f.add("IFCRELVOIDSELEMENT", `${f.guid()},$,$,$,#${s},#${o}`);
      const plan = importIfc(f.text(), opts);
      expect(rooms(plan)).toEqual([]);
      expect(linkedReasons(plan)).toContain("the file cuts openings separately, so the room's net floor area can't be verified");
    }
  });

  it("subtracts two separate shafts but never subtracts their overlap twice", () => {
    const withShafts = (dx: number) => {
      const f = start();
      const shafts = [SHAFT, SHAFT.map(([x, y]): P2 => [x + dx, y + 500])];
      const bottom = shafts.map((h) => [...h].reverse().map(([x, y]): P3 => [x, y, 0]));
      const top = shafts.map((h) => h.map(([x, y]): P3 => [x, y, H]));
      const walls = shafts.flatMap((h) => sideFaces([...h].reverse(), 0, H));
      space(f, "1", brep(f, [...prismFaces(SQ), ...walls], new Map([[0, bottom], [1, top]])));
      return importIfc(f.text(), opts);
    };
    expect(rooms(withShafts(1600)).map((r) => r.areaSqM)).toEqual([10]);
    const overlap = withShafts(500);
    expect(rooms(overlap)).toEqual([]);
    expect(linkedReasons(overlap)).toEqual([expect.stringContaining("holes 1 and 2 overlap")]);
  });
});

describe("a room far out, or wound unevenly, gets the same answer wherever it is", () => {
  it("100 km out, each face writing its corners 0.003 mm apart, it is still the room", () => {
    const jitter = (faces: P3[][]) => faces.map((face, i) => face.map(([x, y, z], j): P3 => [x + ((i + j) % 3 - 1) * 0.003, y - ((i * j) % 3 - 1) * 0.003, z + ((i + 2 * j) % 3 - 1) * 0.003]));
    // The faces' own corners are 100 km out, not just the room's placement: measured from the file's origin, the
    // volume there loses the 0.5 mm tolerance and the room would stay linked.
    const far = (faces: P3[][]) => faces.map((face) => face.map(([x, y, z]): P3 => [x + 100_000_000, y + 100_000_000, z]));
    const f = start();
    space(f, "1", brep(f, far(jitter(prismFaces(SQ)))));
    const plan = importIfc(f.text(), opts);
    expect(linkedReasons(plan)).toEqual([]);
    expect(rooms(plan).map((r) => r.areaSqM)).toEqual([12]);
  });

  it("only its floor wound the wrong way, at z = 0 or above it, stays linked and says so", () => {
    for (const z0 of [0, 1000]) {
      const [, ...rest] = prismFaces(SQ, z0) as [P3[], ...P3[][]];
      const floorUp = SQ.map(([x, y]): P3 => [x, y, z0]);
      for (const got of each([floorUp, ...rest], ["Brep", "Tessellation"])) {
        expect(got).toEqual({ kind: got.kind, areas: [], linked: [`its shape is faces that don't all face the same way (some point into the room)${ROOM_RULE}`] });
      }
    }
  });
});

it("a shaft's hole loops count whichever way the file winds them", () => {
  const walls = sideFaces([...SHAFT].reverse(), 0, H);
  for (const flip of [false, true]) {
    const loop = (z: number, down: boolean) => {
      const pts = (down ? [...SHAFT].reverse() : SHAFT).map(([x, y]): P3 => [x, y, z]);
      return flip ? [...pts].reverse() : pts;
    };
    const f = start();
    space(f, "1", brep(f, [...prismFaces(L), ...walls], new Map([[0, [loop(0, true)]], [1, [loop(H, false)]]])));
    const plan = importIfc(f.text(), opts);
    expect(linkedReasons(plan)).toEqual([]);
    expect(rooms(plan).map((r) => r.areaSqM)).toEqual([13]);
  }
});

it("a face with no IfcFaceOuterBound takes its largest loop as its outline, whichever it lists first", () => {
  const walls = sideFaces([...SHAFT].reverse(), 0, H);
  for (const [holesFirst, flip] of [[false, false], [true, false], [false, true], [true, true]]) {
    // `flip`: each hole wound like its face's outline. Listed first, a hole was taken as the outline and the real one turned.
    const loop = (z: number, down: boolean) => (down !== flip ? [...SHAFT].reverse() : SHAFT).map(([x, y]): P3 => [x, y, z]);
    const f = start();
    space(f, "1", brep(f, [...prismFaces(L), ...walls], new Map([[0, [loop(0, true)]], [1, [loop(H, false)]]]), { plain: true, holesFirst }));
    const plan = importIfc(f.text(), opts);
    expect(linkedReasons(plan)).toEqual([]);
    expect(rooms(plan).map((r) => r.areaSqM)).toEqual([13]);
  }
});

it("an outline marked .F. runs the other way: written so, it is the room; only marked so, it faces into it", () => {
  const f = start();
  space(f, "1", brep(f, prismFaces(SQ), new Map(), { flipped: new Set([0, 3]) }));
  const plan = importIfc(f.text(), opts);
  expect(linkedReasons(plan)).toEqual([]);
  expect(rooms(plan).map((r) => r.areaSqM)).toEqual([12]);
  const g = start();
  space(g, "1", brep(g, prismFaces(SQ), new Map(), { markedOnly: new Set([3]) }));
  expect(linkedReasons(importIfc(g.text(), opts))).toEqual([`its shape is faces that don't all face the same way (some point into the room)${ROOM_RULE}`]);
});
