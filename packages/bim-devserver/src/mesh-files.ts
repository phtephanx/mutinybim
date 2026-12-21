/**
 * The model's mesh files on this computer (`part-model/mesh-file.ts` in the kernel): kept in a folder beside the
 * linked IFC files, one file per digest, and served to the editor by digest. The server's own process loads each one
 * it keeps, so its exports and drawings have them too.
 *
 *   GET /api/local/mesh-files/<sha384:hex>   the file (immutable: it is named by its content)
 */
import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { CONTENT_DIGEST_RE, encodeMeshFile, meshFileBodies, meshFileKey, type MeshFileStore } from "@permitzip/bim-kernel";

export const MESH_FILES_ROUTE = "/api/local/mesh-files/";

export interface LocalMeshFiles extends MeshFileStore {
  /** Answers `GET /api/local/mesh-files/<digest>`; false for any other request. */
  handle(req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean>;
}

export function localMeshFiles(dir: string): LocalMeshFiles {
  const where = (digest: string) => path.join(dir, meshFileKey(digest));
  const get = async (digest: string): Promise<Uint8Array | null> => {
    if (!CONTENT_DIGEST_RE.test(digest)) return null;
    try {
      return new Uint8Array(await readFile(where(digest)));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
    }
    // One this process loaded without storing it (the Showcase's, made in memory): the same bytes, written again.
    const loaded = meshFileBodies.exactMesh(digest);
    return loaded ? encodeMeshFile(loaded.positions, loaded.indices) : null;
  };
  return {
    get,
    async put(digest, bytes) {
      const file = where(digest);
      const there = await stat(file).then(() => true, () => false);
      if (!there) {
        await mkdir(path.dirname(file), { recursive: true });
        // Written whole, then named: a reader never sees half a file.
        const part = `${file}.${randomUUID()}.part`;
        await writeFile(part, bytes);
        await rename(part, file);
      }
      // This process draws and exports from it too.
      if (!meshFileBodies.has(digest)) {
        const why = meshFileBodies.add(digest, bytes);
        if (why) console.error("[bim-devserver/mesh-files] a stored mesh file couldn't be loaded", { digest, why });
      }
    },
    async handle(req, res, url) {
      if (!url.pathname.startsWith(MESH_FILES_ROUTE)) return false;
      if (req.method !== "GET" && req.method !== "HEAD") {
        res.writeHead(405, { allow: "GET, HEAD" }).end();
        return true;
      }
      let digest: string;
      try {
        digest = decodeURIComponent(url.pathname.slice(MESH_FILES_ROUTE.length));
      } catch {
        // Broken %-escapes: a bad request, not a server fault.
        res.writeHead(400, { "content-type": "text/plain", "cache-control": "no-store" }).end("This isn't a mesh file name.");
        return true;
      }
      const bytes = CONTENT_DIGEST_RE.test(digest) ? await get(digest) : null;
      if (!bytes) {
        res.writeHead(404, { "content-type": "text/plain", "cache-control": "no-store" }).end("No mesh file with this digest is kept here.");
        return true;
      }
      res.writeHead(200, { "content-type": "application/octet-stream", "content-length": String(bytes.length), "cache-control": "private, max-age=31536000, immutable", "x-content-type-options": "nosniff" });
      res.end(req.method === "HEAD" ? undefined : bytes);
      return true;
    },
  };
}
