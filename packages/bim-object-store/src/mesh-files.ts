import type { ObjectStore } from "./object-store";

/**
 * A model's mesh files in an object store, by digest (the kernel's `MeshFileStore`: `@permitzip/bim-kernel`
 * `part-model/mesh-file.ts`). Each file is kept under `mesh-files/<alg>-<hex>.mbmesh`, written once (`ifAbsent`): a
 * file is named by its content, so one already there is the same file. A hosted model passes its own scoped store,
 * so its files stay with it.
 *
 * The store keeps bytes, not digests: a reader checks what it gets against the digest before drawing it.
 */

/** sha256, sha384 or sha512 with its hex: the content digests a mesh file may be named by. */
const DIGEST = /^(sha256|sha384|sha512):([0-9a-f]{64}|[0-9a-f]{96}|[0-9a-f]{128})$/;
/** A mesh file is at most this big (the kernel's `MESH_FILE_LIMITS`: 500,000 corners and 300,000 triangles). */
export const MESH_FILE_MAX_BYTES = 16 + 500_000 * 24 + 300_000 * 12;

export function meshFileObjectKey(digest: string): string {
  const m = DIGEST.exec(digest);
  if (!m) throw new Error(`not a content digest: ${digest}`);
  return `mesh-files/${m[1]}-${m[2]}.mbmesh`;
}

export interface ObjectStoreMeshFiles {
  get(digest: string): Promise<Uint8Array | null>;
  put(digest: string, bytes: Uint8Array): Promise<void>;
}

export function objectStoreMeshFiles(store: ObjectStore): ObjectStoreMeshFiles {
  return {
    async get(digest) {
      const read = await store.getBytes(meshFileObjectKey(digest), { maxBytes: MESH_FILE_MAX_BYTES });
      if (!read.ok) throw read.error;
      return read.value;
    },
    async put(digest, bytes) {
      if (bytes.length > MESH_FILE_MAX_BYTES) throw new Error(`a mesh file is at most ${MESH_FILE_MAX_BYTES} bytes`);
      const wrote = await store.put(meshFileObjectKey(digest), bytes, { ifAbsent: true, contentType: "application/octet-stream" });
      if (!wrote.ok) throw wrote.error;
    },
  };
}
