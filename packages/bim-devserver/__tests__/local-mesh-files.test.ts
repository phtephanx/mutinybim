/**
 * @jest-environment node
 */
/**
 * The dev server's mesh files: kept in a folder by digest, loaded into this process as they are stored, and served
 * to the editor by digest. A name that isn't a digest, or a digest it doesn't keep, is a 404, never another file.
 */
import { createServer, type Server } from "node:http";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { MeshFileBodies, checkMesh, loadMeshFiles, meshFileBodies, meshFileOf, meshFileRecord, type BimElement } from "@permitzip/bim-kernel";
import { MESH_FILES_ROUTE, localMeshFiles } from "../src/mesh-files";

function tetra(size = 1000): { bytes: Uint8Array; digest: string; record: BimElement } {
  const m = checkMesh([0, 0, 0, size, 0, 0, 0, size, 0, 0, 0, size], [0, 2, 1, 0, 1, 3, 1, 2, 3, 0, 3, 2]);
  if (typeof m === "string") throw new Error(m);
  const { bytes, info } = meshFileOf(m);
  return { bytes, digest: info.digest, record: meshFileRecord(info) };
}

let dir: string;
let server: Server;
let base: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "mesh-files-"));
});
afterEach(async () => {
  meshFileBodies.clear();
  await new Promise<void>((done) => (server ? server.close(() => done()) : done()));
  await rm(dir, { recursive: true, force: true });
});

async function serve(files: ReturnType<typeof localMeshFiles>): Promise<void> {
  server = createServer((req, res) => {
    void files.handle(req, res, new URL(req.url ?? "/", "http://localhost")).then((done) => {
      if (!done) res.writeHead(418).end();
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", () => done()));
  const address = server.address();
  base = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;
}

describe("localMeshFiles", () => {
  it("stores a file whole under its digest, loads it here, and serves it back unchanged", async () => {
    const files = localMeshFiles(dir);
    const { bytes, digest } = tetra();
    await files.put(digest, bytes);
    expect(meshFileBodies.has(digest)).toBe(true);
    const kept = await readdir(path.join(dir, "mesh-files"));
    expect(kept).toEqual([`${digest.replace(":", "-")}.mbmesh`]);
    await serve(files);
    const res = await fetch(`${base}${MESH_FILES_ROUTE}${digest}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("immutable");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(bytes);
  });

  it("serves a file this process loaded without storing it (the Showcase's), the same bytes", async () => {
    const { bytes, digest } = tetra();
    expect(meshFileBodies.add(digest, bytes)).toBeNull();
    const files = localMeshFiles(dir);
    expect(await files.get(digest)).toEqual(bytes);
  });

  it("a fresh client loads every file the model names over the route, checked against its digest; a file whose bytes don't match counts as missing", async () => {
    const files = localMeshFiles(dir);
    const good = tetra(1000);
    const other = tetra(2000);
    const absent = tetra(3000);
    await files.put(good.digest, good.bytes);
    // A damaged copy: the folder holds the good file's bytes under the other file's digest.
    await mkdir(path.join(dir, "mesh-files"), { recursive: true });
    await writeFile(path.join(dir, "mesh-files", `${other.digest.replace(":", "-")}.mbmesh`), good.bytes);
    meshFileBodies.clear();
    await serve(files);
    // The client: its own bodies, nothing shared with the server process, reading only through the route.
    const client = new MeshFileBodies();
    const overHttp = {
      get: async (digest: string) => {
        const res = await fetch(`${base}${MESH_FILES_ROUTE}${encodeURIComponent(digest)}`);
        return res.status === 404 ? null : new Uint8Array(await res.arrayBuffer());
      },
    };
    const elements = Object.fromEntries([good, other, absent].map((t) => [t.record.id, t.record]));
    const result = await loadMeshFiles(elements, overHttp, client);
    expect(result.loaded).toBe(1);
    expect(client.has(good.digest)).toBe(true);
    expect(client.has(other.digest)).toBe(false);
    expect(client.has(absent.digest)).toBe(false);
    expect(result.missing.map((m) => m.digest).sort()).toEqual([other.digest, absent.digest].sort());
    expect(result.missing.find((m) => m.digest === absent.digest)?.why).toBe("the store has no file with this digest");
    expect(result.missing.find((m) => m.digest === other.digest)?.why).toMatch(/digest/);
  });

  it("answers 404 for a digest it doesn't keep or a name that isn't a digest, 400 for a name that isn't even text, and 405 for a write", async () => {
    const files = localMeshFiles(dir);
    await serve(files);
    expect((await fetch(`${base}${MESH_FILES_ROUTE}sha384:${"0".repeat(96)}`)).status).toBe(404);
    expect((await fetch(`${base}${MESH_FILES_ROUTE}..%2F..%2Fetc%2Fpasswd`)).status).toBe(404);
    expect((await fetch(`${base}${MESH_FILES_ROUTE}%E0%A4%A`)).status).toBe(400);
    expect((await fetch(`${base}${MESH_FILES_ROUTE}sha384:${"0".repeat(96)}`, { method: "PUT", body: "x" })).status).toBe(405);
    expect((await fetch(`${base}/api/other`)).status).toBe(418);
  });
});
