/**
 * @jest-environment node
 *
 * An import on a branch with somewhere to keep mesh files: a product shaped by a free-form mesh lands as a part
 * whose shape is a mesh file, and the file is stored before any record names it. A store that fails stops the import
 * with its branch closed and nothing landed. With no store, the product stays linked saying why.
 */
import { MESH_FILE_KIND, memoryMeshFileStore, meshFileInfoOf, type Actor, type MeshFileStore } from "@permitzip/bim-kernel";
import { InMemoryBranchHost } from "@permitzip/bim-sync";
import { readIfcSource } from "@permitzip/bim-ifc";
import { IfcText, hostModel } from "../../../../packages/bim-ifc/__tests__/i9-fixtures";
import { landImportOnBranch, type ImportLandDeps } from "../import";

const rao: Actor = { id: "user-rao", name: "J. Rao", kind: "human" };

/** Two proxies sharing one pyramid (a triangulated face set) and a wall. */
function pyramids(): string {
  const t = IfcText.start("mm");
  t.storey("Level 1", 0);
  t.wall("Level 1", "Wall", [0, 5000], 6000, 200, 3000);
  const list = t.add("IFCCARTESIANPOINTLIST3D", "((0.,0.,0.),(1000.,0.,0.),(1000.,800.,0.),(0.,800.,0.),(500.,400.,1200.)),$");
  const set = t.add("IFCTRIANGULATEDFACESET", `#${list},$,.T.,((1,3,2),(1,4,3),(1,2,5),(2,3,5),(3,4,5),(4,1,5)),$`);
  const body = t.body([set], "Body", "Tessellation");
  for (const [x, tag] of [[0, "A"], [3000, "B"]] as const) {
    const p = t.place(t.storeyPlacements.get("Level 1") ?? null, t.axis3([x, 0, 0]));
    const id = t.add("IFCBUILDINGELEMENTPROXY", `${t.guid()},$,'Pyramid',$,$,#${p},#${body},'${tag}',$`);
    const s = t.storeys.get("Level 1");
    if (s) t.contained.set(s, [...(t.contained.get(s) ?? []), id]);
  }
  return t.text();
}

/** The pyramids plus a third proxy of another shape (a tetrahedron), so the import names two mesh files. */
function twoShapes(): string {
  const t = IfcText.start("mm");
  t.storey("Level 1", 0);
  const pyramid = t.add("IFCCARTESIANPOINTLIST3D", "((0.,0.,0.),(1000.,0.,0.),(1000.,800.,0.),(0.,800.,0.),(500.,400.,1200.)),$");
  const pyramidSet = t.add("IFCTRIANGULATEDFACESET", `#${pyramid},$,.T.,((1,3,2),(1,4,3),(1,2,5),(2,3,5),(3,4,5),(4,1,5)),$`);
  const tetra = t.add("IFCCARTESIANPOINTLIST3D", "((0.,0.,0.),(900.,0.,0.),(0.,700.,0.),(0.,0.,500.)),$");
  const tetraSet = t.add("IFCTRIANGULATEDFACESET", `#${tetra},$,.T.,((1,3,2),(1,2,4),(2,3,4),(3,1,4)),$`);
  for (const [x, tag, set] of [[0, "A", pyramidSet], [3000, "B", pyramidSet], [6000, "C", tetraSet]] as const) {
    const body = t.body([set], "Body", "Tessellation");
    const p = t.place(t.storeyPlacements.get("Level 1") ?? null, t.axis3([x, 0, 0]));
    const id = t.add("IFCBUILDINGELEMENTPROXY", `${t.guid()},$,'Shape',$,$,#${p},#${body},'${tag}',$`);
    const s = t.storeys.get("Level 1");
    if (s) t.contained.set(s, [...(t.contained.get(s) ?? []), id]);
  }
  return t.text();
}

function depsFor(host: InMemoryBranchHost, meshFiles?: Pick<MeshFileStore, "put">): ImportLandDeps {
  return {
    createBranch: (input) => host.registry.create({ baseModelId: "site-1", ...input }),
    closeBranch: async (id) => void (await host.registry.close(id)),
    openBranch: async (id) => {
      const served = await host.open(id);
      if (!served) throw new Error(`branch ${id} not served`);
      return served.sequencer;
    },
    ...(meshFiles ? { meshFiles } : {}),
  };
}

const source = () => readIfcSource(pyramids(), { sourceId: "mesh-1", label: "Meshes", disciplines: ["architecture"] });

describe("landing an import with mesh files", () => {
  it("stores the one shared file before the records land, and lands two parts naming it", async () => {
    const host = await InMemoryBranchHost.start({ ...hostModel(), modelId: "site-1" });
    const store = memoryMeshFileStore();
    const order: string[] = [];
    const watched: Pick<MeshFileStore, "put"> = { put: async (digest, bytes) => { order.push(`put ${digest.slice(0, 10)}`); await store.put(digest, bytes); } };
    const main = await host.main.store.head();
    const deps = depsFor(host, watched);
    const logged: ImportLandDeps = {
      ...deps,
      openBranch: async (id) => {
        const seq = await deps.openBranch(id);
        return { ...seq, head: seq.head.bind(seq), submit: (...args: Parameters<typeof seq.submit>) => { order.push("submit"); return seq.submit(...args); } };
      },
    };
    const result = await landImportOnBranch(logged, { main, source: source(), referenceId: "ref", sourceKey: "v1", branchName: "Proposal", actor: rao });
    if (result.status !== "done") throw new Error(`expected done, got ${result.status}: ${JSON.stringify(result.report.classes)}`);
    expect(order[0]).toMatch(/^put sha384:/);
    expect(order.filter((o) => o.startsWith("put"))).toHaveLength(1);
    expect(order.slice(1).every((o) => o === "submit")).toBe(true);
    const head = await (await host.open(result.branch.modelId))?.store.head();
    const elements = Object.values(head?.elements ?? {});
    const records = elements.filter((e) => String(e.kind) === MESH_FILE_KIND);
    expect(records).toHaveLength(1);
    const digest = meshFileInfoOf(records[0])?.digest ?? "";
    expect(store.files.has(digest)).toBe(true);
    expect(elements.filter((e) => e.kind === "part")).toHaveLength(2);
    expect(result.report.stayLinked).toBe(0);
  });

  it("a store that fails stops the import: branch closed, nothing landed", async () => {
    const host = await InMemoryBranchHost.start({ ...hostModel(), modelId: "site-1" });
    const main = await host.main.store.head();
    const failing: Pick<MeshFileStore, "put"> = { put: async () => { throw new Error("disk full"); } };
    await expect(landImportOnBranch(depsFor(host, failing), { main, source: source(), referenceId: "ref", sourceKey: "v1", branchName: "Proposal", actor: rao }))
      .rejects.toThrow("A mesh file couldn't be stored (disk full), so nothing was imported");
    expect((await host.registry.list(main.modelId)).map((b) => b.state)).toEqual(["closed"]);
    expect((await host.main.store.head()).elements).toEqual(main.elements);
  });

  it("a store that fails after the first of two files: nothing lands, and the stray file is harmless", async () => {
    const host = await InMemoryBranchHost.start({ ...hostModel(), modelId: "site-1" });
    const main = await host.main.store.head();
    const store = memoryMeshFileStore();
    let puts = 0;
    let submits = 0;
    const halfway: Pick<MeshFileStore, "put"> = { put: async (digest, bytes) => { if (++puts === 2) throw new Error("disk full"); await store.put(digest, bytes); } };
    const deps = depsFor(host, halfway);
    const counted: ImportLandDeps = { ...deps, openBranch: async (id) => { const seq = await deps.openBranch(id); return { ...seq, head: seq.head.bind(seq), submit: (...a: Parameters<typeof seq.submit>) => { submits++; return seq.submit(...a); } }; } };
    const twice = readIfcSource(twoShapes(), { sourceId: "mesh-2", label: "Meshes", disciplines: ["architecture"] });
    await expect(landImportOnBranch(counted, { main, source: twice, referenceId: "ref", sourceKey: "v1", branchName: "Proposal", actor: rao }))
      .rejects.toThrow("A mesh file couldn't be stored (disk full), so nothing was imported");
    // One file was written; no record was submitted, so nothing names it. The branch is closed and Main is unchanged.
    expect(store.files.size).toBe(1);
    expect(submits).toBe(0);
    expect((await host.registry.list(main.modelId)).map((b) => b.state)).toEqual(["closed"]);
    expect((await host.main.store.head()).elements).toEqual(main.elements);
    // The stray file is named by its content: importing again writes the same file over itself and lands both shapes.
    const strayDigest = [...store.files.keys()][0];
    const again = await landImportOnBranch(depsFor(host, store), { main, source: twice, referenceId: "ref", sourceKey: "v1", branchName: "Proposal again", actor: rao });
    if (again.status !== "done") throw new Error(`expected done, got ${again.status}`);
    const head = await (await host.open(again.branch.modelId))?.store.head();
    const named = Object.values(head?.elements ?? {}).filter((e) => String(e.kind) === MESH_FILE_KIND).map((e) => meshFileInfoOf(e)?.digest);
    expect(named).toHaveLength(2);
    expect(named).toContain(strayDigest);
    expect(store.files.size).toBe(2);
  });

  it("a landing refused after the files are stored: every record that landed names a stored file", async () => {
    const host = await InMemoryBranchHost.start({ ...hostModel(), modelId: "site-1" });
    const main = await host.main.store.head();
    const store = memoryMeshFileStore();
    const deps = depsFor(host, store);
    let branchId = "";
    let submits = 0;
    const refusing: ImportLandDeps = {
      ...deps,
      openBranch: async (id) => {
        branchId = id;
        const seq = await deps.openBranch(id);
        return {
          ...seq, head: seq.head.bind(seq),
          submit: (...a: Parameters<typeof seq.submit>) => ++submits < 3 ? seq.submit(...a)
            : Promise.resolve({ status: "rejected", error: { code: "conflict", message: "The server is going down.", elementIds: [] } } as Awaited<ReturnType<typeof seq.submit>>),
        };
      },
    };
    const twice = readIfcSource(twoShapes(), { sourceId: "mesh-2", label: "Meshes", disciplines: ["architecture"] });
    await expect(landImportOnBranch(refusing, { main, source: twice, referenceId: "ref", sourceKey: "v1", branchName: "Proposal", actor: rao, chunkSize: 1 }))
      .rejects.toThrow("The model server refused part of this import");
    const head = await (await host.open(branchId))?.store.head();
    const landed = Object.values(head?.elements ?? {});
    expect(landed.filter((e) => String(e.kind) === MESH_FILE_KIND).length).toBeGreaterThan(0);
    for (const e of landed.filter((e) => String(e.kind) === MESH_FILE_KIND)) expect(store.files.has(meshFileInfoOf(e)?.digest ?? "")).toBe(true);
    expect((await host.registry.list(main.modelId)).map((b) => b.state)).toEqual(["closed"]);
    expect((await host.main.store.head()).elements).toEqual(main.elements);
  });

  it("with no store, the meshes stay linked as before and the rest lands", async () => {
    const host = await InMemoryBranchHost.start({ ...hostModel(), modelId: "site-1" });
    const main = await host.main.store.head();
    const result = await landImportOnBranch(depsFor(host), { main, source: source(), referenceId: "ref", sourceKey: "v1", branchName: "Proposal", actor: rao });
    expect(result.status).toBe("done");
    expect(result.report.stayLinked).toBe(2);
    expect(result.report.classes.flatMap((c) => c.linked.map((l) => l.reason))).toContain("its shape is a mesh, and a generic model here can only be a box, upright prism or cylinder");
  });
});
