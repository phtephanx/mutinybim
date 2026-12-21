/**
 * @jest-environment node
 */
// SPDX-License-Identifier: Apache-2.0
/**
 * A model's mesh files in an object store: kept under `mesh-files/<alg>-<hex>.mbmesh`, written once, read back
 * whole, and refused past the largest file a mesh may be. The adapter keeps bytes; the reader checks the digest.
 */
import { memoryObjectStore } from "../src/memory";
import { MESH_FILE_MAX_BYTES, meshFileObjectKey, objectStoreMeshFiles } from "../src/mesh-files";

const digest = `sha384:${"ab".repeat(48)}`;

describe("objectStoreMeshFiles", () => {
  it("keeps a file under its digest's key, once, and reads it back", async () => {
    const store = memoryObjectStore();
    const files = objectStoreMeshFiles(store);
    expect(meshFileObjectKey(digest)).toBe(`mesh-files/sha384-${"ab".repeat(48)}.mbmesh`);
    expect(await files.get(digest)).toBeNull();
    await files.put(digest, Uint8Array.of(1, 2, 3));
    // Named by its content: a second put of the same name keeps the first.
    await files.put(digest, Uint8Array.of(9));
    expect(Array.from((await files.get(digest)) ?? [])).toEqual([1, 2, 3]);
  });

  it("refuses a name that isn't a content digest, and a file past the largest a mesh may be", async () => {
    const files = objectStoreMeshFiles(memoryObjectStore());
    expect(() => meshFileObjectKey("md5:abc")).toThrow("not a content digest");
    expect(() => meshFileObjectKey("sha384:../../etc")).toThrow("not a content digest");
    await expect(files.put(digest, new Uint8Array(MESH_FILE_MAX_BYTES + 1))).rejects.toThrow("a mesh file is at most");
    await files.put(digest, new Uint8Array(MESH_FILE_MAX_BYTES));
    expect((await files.get(digest))?.length).toBe(MESH_FILE_MAX_BYTES);
  });
});
