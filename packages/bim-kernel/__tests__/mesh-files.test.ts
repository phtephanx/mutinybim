/**
 * @jest-environment node
 *
 * Mesh files (`part-model/mesh-file.ts`): the `mbmesh` layout reads back what it wrote; the checks take one closed,
 * outward solid and say why anything else isn't one; the limits hold at one under, at and one over; a host loads a
 * model's files by digest and refuses a file that doesn't match; and a part whose file isn't loaded says so when
 * drawn, never drawing its box instead.
 */
import {
  MESH_SEVERAL_PIECES,
  MESH_FILE_LIMITS,
  MeshFileBodies,
  PartModelError,
  asElementId,
  checkMesh,
  decodeMeshFile,
  encodeMeshFile,
  faceTriangles,
  loadMeshFiles,
  memoryMeshFileStore,
  meshFileBodies,
  meshFileDigestsOf,
  meshFileId,
  meshFileKey,
  meshFileOf,
  meshFilePartModel,
  meshFileRecord,
  partBodyMeshes,
  partMesh,
  partModelReady,
  unloadedMeshBoundsMm,
  type PartInstance,
  type BimElement,
  type MeshFileInfo,
  type PartTypeDefinition,
} from "../src";
import { twoLevels } from "./a13a-fixtures";

/** A unit cube of side `s` (mm): 8 corners, 12 outward triangles. */
function cube(s = 1000, at: readonly [number, number, number] = [0, 0, 0]): { positions: number[]; indices: number[] } {
  const c = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]];
  return {
    positions: c.flatMap(([x, y, z]) => [x! * s + at[0], y! * s + at[1], z! * s + at[2]]),
    indices: [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7],
  };
}

/** The same cube with every triangle given its own three corners (as a face set often writes them). */
function soup(mesh: { positions: number[]; indices: number[] }): { positions: number[]; indices: number[] } {
  const positions = mesh.indices.flatMap((i) => mesh.positions.slice(i * 3, i * 3 + 3));
  return { positions, indices: positions.map((_, i) => i).slice(0, positions.length / 3) };
}

const checked = (m: { positions: number[]; indices: number[] }) => {
  const r = checkMesh(m.positions, m.indices);
  if (typeof r === "string") throw new Error(r);
  return r;
};

afterEach(() => meshFileBodies.clear());

describe("the mbmesh file", () => {
  it("reads back the corners and triangles it wrote, float64 exactly", () => {
    const positions = [0.1, 1 / 3, Math.PI, 1e-9, -2.5, 123456.789012345, 7, 8, 9];
    const bytes = encodeMeshFile(positions, [0, 1, 2]);
    expect(bytes.byteLength).toBe(16 + 9 * 8 + 3 * 4);
    expect(new TextDecoder().decode(bytes.subarray(0, 8))).toBe("MBMESH01");
    const read = decodeMeshFile(bytes);
    if (typeof read === "string") throw new Error(read);
    expect(Array.from(read.positions)).toEqual(positions);
    expect(Array.from(read.indices)).toEqual([0, 1, 2]);
  });

  it("refuses a file that is cut short, has a wrong header, a corner that isn't a number or a triangle past the corners", () => {
    const good = encodeMeshFile([0, 0, 0, 1, 0, 0, 0, 1, 0], [0, 1, 2]);
    expect(typeof decodeMeshFile(good.subarray(0, good.length - 1))).toBe("string");
    const header = Uint8Array.from(good);
    header[7] = 0x32;
    expect(typeof decodeMeshFile(header)).toBe("string");
    expect(typeof decodeMeshFile(encodeMeshFile([0, 0, NaN, 1, 0, 0, 0, 1, 0], [0, 1, 2]))).toBe("string");
    expect(typeof decodeMeshFile(encodeMeshFile([0, 0, 0, 1, 0, 0, 0, 1, 0], [0, 1, 3]))).toBe("string");
  });

  it("is named by its digest, kept under a key from it, and the same mesh is the same file", () => {
    const a = meshFileOf(checked(cube()));
    const b = meshFileOf(checked(cube()));
    expect(a.info.digest).toMatch(/^sha384:[0-9a-f]{96}$/);
    expect(b.info.digest).toBe(a.info.digest);
    expect(meshFileKey(a.info.digest)).toBe(`mesh-files/sha384-${a.info.digest.slice(7)}.mbmesh`);
    expect(meshFileId(a.info.digest)).toBe(`mesh.sha384.${a.info.digest.slice(7, 55)}`);
    expect(meshFileOf(checked(cube(1001))).info.digest).not.toBe(a.info.digest);
  });
});

describe("checkMesh: one closed solid, wound outward", () => {
  it("measures a cube: volume, area, box", () => {
    const m = checked(cube());
    expect(m.volumeMm3).toBeCloseTo(1e9, 3);
    expect(m.areaMm2).toBeCloseTo(6e6, 3);
    expect(m.turned).toBe(0);
  });

  it("merges corners given once per triangle (nothing moves)", () => {
    const m = checked(soup(cube()));
    expect(m.merged).toBe(36 - 8);
    expect(m.positions.length / 3).toBe(8);
    expect(m.volumeMm3).toBeCloseTo(1e9, 3);
  });

  it("an open mesh: a face missing", () => {
    const c = cube();
    expect(checkMesh(c.positions, c.indices.slice(3))).toBe("it isn't closed: 3 edges border only one triangle");
  });

  it("a non-manifold mesh: two cubes sharing one edge", () => {
    const a = cube();
    const b = cube(1000, [1000, 1000, 0]);
    // b's corner 0 is a's corner 2 and b's corner 4 is a's corner 6: the edge 2–6 is shared by four triangles.
    expect(checkMesh([...a.positions, ...b.positions], [...a.indices, ...b.indices.map((i) => i + 8)])).toBe("it isn't one solid surface: 1 edge is shared by three or more triangles");
  });

  it("triangles with no area (two corners in one place) are left out, and the rest still checked", () => {
    const c = cube();
    const m = checked({ positions: c.positions, indices: [...c.indices, 0, 0, 1] });
    expect(m.collapsed).toBe(1);
    expect(m.indices.length).toBe(36);
    expect(checkMesh(c.positions, [0, 0, 1])).toBe("it has no triangles with an area");
  });

  it("a few triangles wound against the rest are turned; a mesh all inside out is turned whole", () => {
    const c = cube();
    const one = [...c.indices];
    [one[1], one[2]] = [one[2]!, one[1]!];
    expect(checked({ positions: c.positions, indices: one }).turned).toBe(1);
    const inside = c.indices.map((_, i, all) => all[i - (i % 3) + [0, 2, 1][i % 3]!]!);
    const m = checked({ positions: c.positions, indices: inside });
    expect(m.turned).toBe(12);
    expect(m.volumeMm3).toBeCloseTo(1e9, 3);
  });

  it("any mesh of more than one piece is refused: hollows, solids side by side, touching, half outside, edge-aligned", () => {
    type Shape = { positions: number[]; indices: number[] };
    const inward = (c: Shape): Shape => ({ positions: c.positions, indices: c.indices.map((_, i, all) => all[i - (i % 3) + [0, 2, 1][i % 3]!]!) });
    const join = (...shapes: Shape[]): Shape => {
      const positions: number[] = [];
      const indices: number[] = [];
      for (const sh of shapes) {
        const off = positions.length / 3;
        positions.push(...sh.positions);
        indices.push(...sh.indices.map((k) => k + off));
      }
      return { positions, indices };
    };
    /** A tetrahedron with its corner 0 exactly at `p`. */
    const tetra = ([x, y, z]: readonly number[], size: number): Shape => ({
      positions: [x!, y!, z!, x! + size, y!, z!, x!, y! + size, z!, x!, y!, z! + size],
      indices: [0, 2, 1, 0, 1, 3, 1, 2, 3, 0, 3, 2],
    });
    const several = (sh: Shape) => checkMesh(sh.positions, sh.indices);
    const big = cube(1000);
    // A hollow, wound inward or with the whole given inside out; two hollows.
    expect(several(join(cube(3000), inward(cube(1000, [1000, 1000, 1000]))))).toBe(MESH_SEVERAL_PIECES);
    expect(several(join(inward(cube(3000)), cube(1000, [1000, 1000, 1000])))).toBe(MESH_SEVERAL_PIECES);
    expect(several(join(big, inward(cube(200, [100, 100, 100])), inward(cube(200, [600, 600, 600]))))).toBe(MESH_SEVERAL_PIECES);
    // Two solids side by side; a loose cube wound inward beside one; a hollow given outward (overlapping solids).
    expect(several(join(big, cube(500, [2000, 0, 0])))).toBe(MESH_SEVERAL_PIECES);
    expect(several(join(big, inward(cube(500, [2000, 0, 0]))))).toBe(MESH_SEVERAL_PIECES);
    expect(several(join(big, cube(500, [250, 250, 250])))).toBe(MESH_SEVERAL_PIECES);
    // Two solids touching at one corner.
    expect(several(join(big, cube(500, [1000, 1000, 1000])))).toBe(MESH_SEVERAL_PIECES);
    // Q2: an inward piece face-on-face with the shell, and one with a corner on the shell's edge.
    expect(several(join(big, inward(cube(500, [0, 250, 250]))))).toBe(MESH_SEVERAL_PIECES);
    expect(several(join(big, inward(tetra([0, 0, 500], 200))))).toBe(MESH_SEVERAL_PIECES);
    // Q4: an inward piece half outside the shell, its corner 0 inside.
    expect(several(join(big, inward(tetra([900, 900, 900], 400))))).toBe(MESH_SEVERAL_PIECES);
    // Q7: an inward tetrahedron outside the cube, placed so a ray from its corner 0 along the old test's direction runs
    // exactly through a face diagonal, an edge or the corner of the cube. None may pass.
    const d = [0.5773502691896258 + 1e-3, 0.6180339887498949, 0.5310681335950587];
    const targets: number[][] = [[0, 0, 0]];
    for (let k = 1; k < 40; k++) {
      const t = (1000 * k) / 40;
      targets.push([t, t, 0], [t, 0, 0], [0, t, 0], [0, 0, t], [t, 0, t], [0, t, t]);
    }
    let tried = 0;
    for (const target of targets) {
      for (const back of [1, 7, 100, 333.3]) {
        const p = target.map((v, i) => v - back * d[i]!);
        if (p.every((v) => v >= 0)) continue;
        tried++;
        expect(several(join(big, inward(tetra(p, 0.5))))).toBe(MESH_SEVERAL_PIECES);
      }
    }
    expect(tried).toBeGreaterThan(900);
  });

  it("a face given twice, back to back, encloses nothing", () => {
    const tri = [0, 0, 0, 1000, 0, 0, 0, 1000, 0];
    expect(checkMesh(tri, [0, 1, 2, 0, 2, 1])).toBe("part of it encloses next to no volume: a face given twice, back to back, or a piece too thin or too small beside the rest to measure");
  });

  it("a sliver a billionth of a millimetre thick says why in words that fit it", () => {
    const sliver = [0, 0, 0, 1000, 0, 0, 0, 1000, 0, 300, 300, 1e-9];
    expect(checkMesh(sliver, [0, 2, 1, 0, 1, 3, 1, 2, 3, 2, 0, 3])).toContain("too thin or too small beside the rest");
  });

  it("one triangle is open", () => {
    expect(checkMesh([0, 0, 0, 1000, 0, 0, 0, 1000, 0], [0, 1, 2])).toBe("it isn't closed: 3 edges border only one triangle");
  });

  it("the extent limit: at it passes, one millimetre over it is refused", () => {
    const at = MESH_FILE_LIMITS.extentMm;
    const long = (x: number) => {
      const c = cube();
      return { positions: c.positions.map((v, i) => (i % 3 === 0 ? (v / 1000) * x : v)), indices: c.indices };
    };
    expect(typeof checkMesh(long(at).positions, long(at).indices)).not.toBe("string");
    expect(checkMesh(long(at + 1).positions, long(at + 1).indices)).toBe(`it is 300 m across, more than a part may be (300 m)`);
  });

  it("the triangle limit: at it the count passes, one over is refused before anything is read", () => {
    const over = MESH_FILE_LIMITS.triangles + 1;
    expect(checkMesh([0, 0, 0], new Uint32Array(over * 3))).toBe(`it has ${over} triangles, more than the ${MESH_FILE_LIMITS.triangles} a mesh file holds`);
    // At the limit the count is let through, and what follows is checked (here: every triangle collapses).
    expect(checkMesh([0, 0, 0], new Uint32Array(MESH_FILE_LIMITS.triangles * 3))).toBe("it has no triangles with an area");
  });

  it("the corner limit: one over is refused", () => {
    const n = MESH_FILE_LIMITS.vertices + 1;
    const positions = new Float64Array(n * 3).map((_, i) => (i % 3 === 0 ? Math.floor(i / 3) : i % 3));
    // Every corner in its own place, each named once: 166,667 triangles, under the triangle limit.
    const used = new Uint32Array(Math.ceil(n / 3) * 3).map((_, i) => Math.min(i, n - 1));
    expect(checkMesh(positions, used)).toBe(`it has ${n} corners, more than the ${MESH_FILE_LIMITS.vertices} a mesh file holds`);
  });
});

describe("faceTriangles: a planar face of loops cut into triangles wound to it", () => {
  it("a square with a square hole", () => {
    const tris = faceTriangles([
      [{ x: 0, y: 0, z: 0 }, { x: 10, y: 0, z: 0 }, { x: 10, y: 10, z: 0 }, { x: 0, y: 10, z: 0 }],
      [{ x: 3, y: 3, z: 0 }, { x: 3, y: 7, z: 0 }, { x: 7, y: 7, z: 0 }, { x: 7, y: 3, z: 0 }],
    ]);
    expect(tris).not.toBeNull();
    let area = 0;
    for (let i = 0; i < tris!.length; i += 9) {
      const [ax, ay, , bx, by, , cx, cy] = tris!.slice(i, i + 9);
      area += ((bx! - ax!) * (cy! - ay!) - (by! - ay!) * (cx! - ax!)) / 2;
    }
    expect(area).toBeCloseTo(100 - 16, 9);
  });
});

describe("loading a model's mesh files", () => {
  const info = (): { info: MeshFileInfo; bytes: Uint8Array } => meshFileOf(checked(cube()));
  const typeOf = (i: MeshFileInfo): PartTypeDefinition => ({ typeName: "Thing", familyName: "Mesh", category: "generic_model", geometry: [], symbol: [], connectors: [], parameters: [], source: { kind: "ifc" }, model: meshFilePartModel(i) } as unknown as PartTypeDefinition);
  const elements = (i: MeshFileInfo): Record<string, BimElement> => {
    const record = meshFileRecord(i);
    return { [record.id]: record };
  };

  it("bounds an unloaded mesh at its placed angle and world height only with matching metadata", () => {
    const { info: i, bytes } = info();
    const m = twoLevels("mesh-bounds").head;
    const part: PartInstance = { id: asElementId("box"), typeId: asElementId("cube"), kind: "part", levelId: asElementId("L2"),
      position: { x: 2000, y: 3000 }, rotationDeg: 90, offsetMm: -3500, mark: "M", values: {}, version: 1, authoredRev: {} };
    const type: BimElement = { id: part.typeId, kind: "part_type", definition: typeOf(i), version: 1, authoredRev: {} };
    const model = { ...m, elements: { ...m.elements, ...elements(i), cube: type, box: part } };
    const span = unloadedMeshBoundsMm(model, part);
    expect(span?.min.x).toBeCloseTo(1000, 2);
    expect(span?.max.y).toBeCloseTo(4000, 2);
    expect(span?.min.z).toBeCloseTo(500, 2);
    expect(span?.max.z).toBeCloseTo(1500, 2);
    // A malformed remote record cannot be used to rule out a nearby obstacle.
    for (const max of [[1000, 1000], [1000, 1000, 0], [1000, Infinity, 1000], [1000, 1000, 1000, 1000]]) {
      const record = { ...meshFileRecord(i), mesh: { ...i, bounds: { ...i.bounds, max } } };
      expect(unloadedMeshBoundsMm({ ...model, elements: { ...model.elements, [record.id]: record } }, part)).toBeNull();
    }
    const other = meshFileRecord(meshFileOf(checked(cube(500))).info);
    expect(unloadedMeshBoundsMm({ ...model, elements: { ...model.elements, [meshFileId(i.digest)]: other } }, part)).toBeNull();
    expect(meshFileBodies.add(i.digest, bytes)).toBeNull();
    expect(unloadedMeshBoundsMm(model, part)).toBeNull();
  });

  it("loads each file the model names from the store, checked against its digest", async () => {
    const { info: i, bytes } = info();
    const store = memoryMeshFileStore();
    await store.put(i.digest, bytes);
    const bodies = new MeshFileBodies();
    expect(meshFileDigestsOf(elements(i))).toEqual([i.digest]);
    expect(await loadMeshFiles(elements(i), store, bodies)).toEqual({ loaded: 1, missing: [] });
    expect(bodies.mesh(i.digest)?.triangleCount).toBe(12);
    // Loaded once: a second load asks the store for nothing.
    expect(await loadMeshFiles(elements(i), { get: async () => { throw new Error("asked again"); } }, bodies)).toEqual({ loaded: 0, missing: [] });
    bodies.clear();
  });

  it("a file the store hasn't got, can't read, or that doesn't match its digest is reported missing", async () => {
    const { info: i, bytes } = info();
    const bodies = new MeshFileBodies();
    expect((await loadMeshFiles(elements(i), memoryMeshFileStore(), bodies)).missing).toEqual([{ digest: i.digest, why: "the store has no file with this digest" }]);
    expect((await loadMeshFiles(elements(i), { get: async () => { throw new Error("offline"); } }, bodies)).missing).toEqual([{ digest: i.digest, why: "it couldn't be read (offline)" }]);
    const damaged = Uint8Array.from(bytes);
    damaged[20] = (damaged[20] ?? 0) ^ 1;
    expect((await loadMeshFiles(elements(i), { get: async () => damaged }, bodies)).missing).toEqual([{ digest: i.digest, why: "the file doesn't match its digest" }]);
    expect(bodies.has(i.digest)).toBe(false);
  });

  it("a part whose file isn't loaded says so when drawn, never drawing its box; loaded, it draws the file's triangles without the engine", () => {
    const { info: i, bytes } = info();
    const def = typeOf(i);
    expect(partModelReady(def)).toBe(true);
    expect(() => partMesh(def)).toThrow(PartModelError);
    expect(() => partMesh(def)).toThrow(/mesh file \(sha384:.*\) isn't loaded here/);
    expect(meshFileBodies.add(i.digest, bytes)).toBeNull();
    const mesh = partMesh(def);
    expect(mesh.triangleCount).toBe(12);
    expect(partBodyMeshes(def)).toHaveLength(1);
  });
});

describe("size and speed", () => {
  /** A closed sphere of `n` segments and `m` rings: 2n(m − 1) triangles. */
  function sphere(n: number, m: number, r = 500): { positions: number[]; indices: number[] } {
    const positions = [0, 0, r, 0, 0, -r];
    for (let j = 1; j < m; j++) {
      const phi = (Math.PI * j) / m;
      for (let i = 0; i < n; i++) {
        const t = (2 * Math.PI * i) / n;
        positions.push(r * Math.sin(phi) * Math.cos(t), r * Math.sin(phi) * Math.sin(t), r * Math.cos(phi));
      }
    }
    const at = (j: number, i: number) => 2 + (j - 1) * n + (i % n);
    const indices: number[] = [];
    for (let i = 0; i < n; i++) {
      indices.push(0, at(1, i), at(1, i + 1));
      indices.push(1, at(m - 1, i + 1), at(m - 1, i));
      for (let j = 1; j < m - 1; j++) indices.push(at(j, i), at(j + 1, i), at(j + 1, i + 1), at(j, i), at(j + 1, i + 1), at(j, i + 1));
    }
    return { positions, indices };
  }

  it("a 100,000-triangle mesh: the file is 16 + 24 per corner + 12 per triangle bytes, its record under 1 KB, checked and loaded in seconds", () => {
    const s = sphere(500, 101);
    const t0 = performance.now();
    const m = checked(s);
    const t1 = performance.now();
    const { bytes, info } = meshFileOf(m);
    const t2 = performance.now();
    const bodies = new MeshFileBodies();
    expect(bodies.add(info.digest, bytes)).toBeNull();
    const t3 = performance.now();
    expect(info.triangles).toBe(100_000);
    expect(info.vertices).toBe(2 + 100 * 500);
    expect(bytes.byteLength).toBe(16 + 24 * info.vertices + 12 * info.triangles);
    expect(JSON.stringify(meshFileRecord(info)).length).toBeLessThan(1024);
    // Generous bounds for a shared CI machine; the console line gives the measured times.
    expect(t1 - t0).toBeLessThan(10_000);
    expect(t3 - t2).toBeLessThan(10_000);
    console.log(`mesh file: ${info.triangles} triangles, ${bytes.byteLength} bytes, record ${JSON.stringify(meshFileRecord(info)).length} bytes; check ${Math.round(t1 - t0)} ms, encode+digest ${Math.round(t2 - t1)} ms, load ${Math.round(t3 - t2)} ms`);
    bodies.clear();
  });
});
