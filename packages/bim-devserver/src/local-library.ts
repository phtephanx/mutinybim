/**
 * Local disk-backed `/api/library/*` handler for `bim-devserver`.
 * Stores content-addressed `.glb` and PBR texture blobs (SHA-256) and custom
 * material / visual-asset definitions on disk so localhost authoring survives
 * page reloads with the same REST wire contract as `apps/mutinybim-web`.
 */
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import { z } from "zod";

const MAX_GLB_BYTES = 16 * 1024 * 1024;
const MAX_TEX_BYTES = 8 * 1024 * 1024;

// Older libraries can have just one list and an ID without a display name.
// Keep unknown fields, but don't turn an unrelated object into an empty index.
const savedEntry = z.looseObject({ id: z.string().regex(/\S/), name: z.string().optional() });
const entries = z.array(savedEntry).optional();
const indexSchema = z.looseObject({ assets: entries, materials: entries })
  .refine(index => index.assets !== undefined || index.materials !== undefined)
  .transform(index => ({ ...index, assets: index.assets ?? [], materials: index.materials ?? [] }));
type LocalLibraryIndex = z.infer<typeof indexSchema>;

const definition = savedEntry.extend({ name: z.string() });
const requestBody = z.looseObject({ scope: z.string().optional() });

function readDefinition(raw: Buffer, kind: "asset" | "material") {
  let json: unknown;
  try {
    json = JSON.parse(raw.toString("utf8"));
  } catch {
    return null;
  }
  const body = requestBody.safeParse(json);
  if (!body.success) return null;
  const entry = definition.safeParse(kind in body.data ? body.data[kind] : body.data);
  return entry.success ? { value: entry.data, scope: body.data.scope ?? "personal" } : null;
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(payload);
}

async function readBodyBytes(req: IncomingMessage, maxBytes: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = typeof chunk === "string" ? Buffer.from(chunk) : Buffer.from(chunk as Uint8Array);
    total += buf.byteLength;
    if (total > maxBytes) {
      throw new Error(`Upload exceeds ${Math.round(maxBytes / (1024 * 1024))} MB limit.`);
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

function isGlbHeader(buf: Buffer): boolean {
  return buf.byteLength >= 4 && buf[0] === 0x67 && buf[1] === 0x6c && buf[2] === 0x54 && buf[3] === 0x46;
}

function isImageHeader(buf: Buffer, mime: string): boolean {
  if (mime === "image/png") {
    return buf.byteLength >= 4 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  }
  if (mime === "image/jpeg" || mime === "image/jpg") {
    return buf.byteLength >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (mime === "image/webp") {
    return (
      buf.byteLength >= 12 &&
      buf.subarray(0, 4).toString("ascii") === "RIFF" &&
      buf.subarray(8, 12).toString("ascii") === "WEBP"
    );
  }
  return false;
}

function extForMime(mime: string): string | null {
  if (mime === "model/gltf-binary") return "glb";
  if (mime === "image/png") return "png";
  if (mime === "image/jpeg" || mime === "image/jpg") return "jpg";
  if (mime === "image/webp") return "webp";
  return null;
}

function mimeForExt(ext: string): string {
  switch (ext.toLowerCase()) {
    case ".glb":
      return "model/gltf-binary";
    case ".png":
      return "image/png";
    case ".jpg":
    case ".jpeg":
      return "image/jpeg";
    case ".webp":
      return "image/webp";
    default:
      return "application/octet-stream";
  }
}

export function createLocalLibraryHandler(rootDir: string) {
  const blobsDir = path.join(rootDir, "blobs");
  const indexPath = path.join(rootDir, "index.json");

  async function readIndex(): Promise<LocalLibraryIndex> {
    let raw: string;
    try {
      raw = await readFile(indexPath, "utf8");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return { assets: [], materials: [] };
      throw err;
    }
    return indexSchema.parse(JSON.parse(raw));
  }

  /**
   * The saved library, or null after answering why it can't be read. Never an
   * empty library for a damaged file: the next save would overwrite it.
   */
  async function openIndex(res: ServerResponse): Promise<LocalLibraryIndex | null> {
    try {
      return await readIndex();
    } catch (err) {
      console.error("[local-library] the saved library couldn't be read", { file: indexPath, err });
      sendJson(res, 500, { error: `The saved library at ${indexPath} can't be read, so nothing was changed. Repair that file, or move it aside to start a new library.` });
      return null;
    }
  }

  async function saveIndex(index: LocalLibraryIndex): Promise<void> {
    await mkdir(rootDir, { recursive: true });
    await writeFile(indexPath, JSON.stringify(index, null, 2), "utf8");
  }

  return async function handleLocalLibrary(
    req: IncomingMessage,
    res: ServerResponse,
    url: URL,
  ): Promise<boolean> {
    if (!url.pathname.startsWith("/api/library/")) return false;
    const method = req.method ?? "GET";

    if (method === "GET" && url.pathname === "/api/library/assets") {
      const idx = await openIndex(res);
      if (!idx) return true;
      sendJson(res, 200, { assets: idx.assets });
      return true;
    }

    if (method === "POST" && url.pathname === "/api/library/assets") {
      try {
        const raw = await readBodyBytes(req, 2 * 1024 * 1024);
        const body = readDefinition(raw, "asset");
        if (!body) {
          sendJson(res, 400, { error: "Send a visual asset as JSON with a nonblank ID and a name." });
          return true;
        }
        const idx = await openIndex(res);
        if (!idx) return true;
        const asset = body.value;
        idx.assets = [asset, ...idx.assets.filter((a) => a.id !== asset.id)];
        await saveIndex(idx);
        sendJson(res, 201, { asset, scope: body.scope });
        return true;
      } catch (err) {
        sendJson(res, 400, { error: err instanceof Error ? err.message : "Invalid asset payload." });
        return true;
      }
    }

    if (method === "GET" && url.pathname === "/api/library/materials") {
      const idx = await openIndex(res);
      if (!idx) return true;
      sendJson(res, 200, { materials: idx.materials });
      return true;
    }

    if (method === "POST" && url.pathname === "/api/library/materials") {
      try {
        const raw = await readBodyBytes(req, 4 * 1024 * 1024);
        const body = readDefinition(raw, "material");
        if (!body) {
          sendJson(res, 400, { error: "Send a material as JSON with a nonblank ID and a name." });
          return true;
        }
        const idx = await openIndex(res);
        if (!idx) return true;
        const material = body.value;
        idx.materials = [material, ...idx.materials.filter((m) => m.id !== material.id)];
        await saveIndex(idx);
        sendJson(res, 201, { material, scope: body.scope });
        return true;
      } catch (err) {
        sendJson(res, 400, { error: err instanceof Error ? err.message : "Invalid material payload." });
        return true;
      }
    }

    if (method === "POST" && url.pathname === "/api/library/blobs") {
      try {
        const rawMime = String(req.headers["content-type"] ?? "model/gltf-binary").split(";")[0]!.trim().toLowerCase();
        const ext = extForMime(rawMime);
        if (!ext) {
          sendJson(res, 415, { error: `Unsupported content type: ${rawMime}` });
          return true;
        }
        const maxBytes = ext === "glb" ? MAX_GLB_BYTES : MAX_TEX_BYTES;
        const bytes = await readBodyBytes(req, maxBytes);
        const valid = ext === "glb" ? isGlbHeader(bytes) : isImageHeader(bytes, rawMime);
        if (!valid) {
          sendJson(res, 400, { error: `Invalid ${ext.toUpperCase()} binary header.` });
          return true;
        }
        const sha256 = createHash("sha256").update(bytes).digest("hex");
        const filename = `${sha256}.${ext}`;
        await mkdir(blobsDir, { recursive: true });
        await writeFile(path.join(blobsDir, filename), bytes);
        sendJson(res, 201, {
          key: filename,
          sha256,
          byteSize: bytes.byteLength,
          contentType: rawMime === "image/jpg" ? "image/jpeg" : rawMime,
          url: `/api/library/blobs/${filename}`,
        });
        return true;
      } catch (err) {
        sendJson(res, 400, { error: err instanceof Error ? err.message : "Blob upload failed." });
        return true;
      }
    }

    if (method === "GET" && url.pathname.startsWith("/api/library/blobs/")) {
      const name = path.basename(url.pathname.slice("/api/library/blobs/".length));
      if (!/^[0-9a-f]{64}\.(glb|png|jpg|webp)$/i.test(name)) {
        sendJson(res, 404, { error: "Blob not found." });
        return true;
      }
      try {
        const bytes = await readFile(path.join(blobsDir, name));
        res.writeHead(200, {
          "content-type": mimeForExt(path.extname(name)),
          "cache-control": "public, max-age=31536000, immutable",
        });
        res.end(bytes);
        return true;
      } catch {
        sendJson(res, 404, { error: "Blob not found." });
        return true;
      }
    }

    sendJson(res, 404, { error: "Library endpoint not found." });
    return true;
  };
}
