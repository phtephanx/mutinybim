// SPDX-License-Identifier: Apache-2.0
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { ObjectRange, ObjectStore } from "@permitzip/bim-object-store";
import { valueOrThrow } from "@permitzip/bim-object-store/result";
import type { PersonalBuckets } from "./personal-buckets";
import type { ManagedFiles } from "./managed-files";
import type { WebRest } from "./db-supabase";
import type { StoredLibraryBlob } from "./library-asset-store";

export const categories = { ifc: "IFC files", drawing: "CAD & PDF drawings", media: "Flythroughs & audio", asset: "3D assets & images" };
const formats = {
  ifc: "ifc", dwg: "drawing", dxf: "drawing", pdf: "drawing",
  webm: "media", mp4: "media", ogg: "media", mp3: "media",
  exr: "asset", png: "asset", jpg: "asset", jpeg: "asset", webp: "asset", glb: "asset",
} as const;
const playable = new Map([["webm", "video/webm"], ["mp4", "video/mp4"], ["ogg", "audio/ogg"], ["mp3", "audio/mpeg"]]);
const extension = (name: string) => name.split(".").at(-1)?.toLowerCase() ?? "";
export const mediaType = (name: string) => playable.get(extension(name));
export const acceptUploads = Object.keys(formats).map(ext => "." + ext).join(",");
const bytes = z.number().int().nonnegative();
const categoryNames = ["ifc", "drawing", "media", "asset"] as const;
const usage = z.object({ quota: bytes.positive(), used: bytes, reserved: bytes, categories: z.partialRecord(z.enum(categoryNames), bytes) });
export type Usage = z.infer<typeof usage> & { destination?: string | null };
const row = z.object({
  id: z.uuid(), model_id: z.string(), size_bytes: bytes.positive(), name: z.string(),
  category: z.enum(categoryNames), storage_backend_id: z.string(), committed: z.boolean(),
});
export type Upload = z.infer<typeof row>;
export const uploadInput = z.object({
  name: z.string().trim().min(1).max(200).regex(/^[^/\\\x00-\x1f\x7f]+\.[a-z0-9]+$/i),
  size: bytes.positive().max(512 * 1024 ** 2),
}).transform(({ name, size }) => {
  const ext = extension(name);
  const category = Object.entries(formats).find(([key]) => key === ext)?.[1];
  return { name, size, category };
}).refine(({ category, size }) => category && (category !== "ifc" || size <= 150 * 1024 ** 2));

/** A malformed, multiple or unsatisfiable range gets a 416, never the whole object. */
export function byteRange(header: string, total: number): ObjectRange | null {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!match || (!match[1] && !match[2])) return null;
  const a = Number(match[1]), b = Number(match[2]);
  if (![a, b, total].every(Number.isSafeInteger)) return null;
  const start = match[1] ? a : Math.max(0, total - b);
  const end = match[1] && match[2] ? Math.min(b, total - 1) : total - 1;
  return start <= end ? { start, end, total } : null;
}

export type UploadBackend = {
  readonly id: string;
  readonly origin?: string;
} & ({ store: ObjectStore; managed?: never } | { managed: ManagedFiles; store?: never });
export type HostedUploads = ReturnType<typeof createUploads>;

/** Locations are resolved from trusted records. A change of default affects new files only. */
export function createUploads(db: WebRest, current: UploadBackend, previous: readonly UploadBackend[] = [], personal?: PersonalBuckets) {
  const stores = new Map([current, ...previous].map(b => [b.id, b]));
  if (current.id.startsWith("personal-") || (current.store && (!current.store.signPutUrl || !current.store.getRange)) || stores.size !== previous.length + 1) {
    throw new Error("Uploads require distinct backends, direct PUT and byte ranges.");
  }
  async function backend(id: string): Promise<UploadBackend> {
    if (personal && id.startsWith("personal-")) return { id, store: await personal.store(id.slice(9)) };
    const store = stores.get(id);
    if (!store) throw new Error("The original upload backend is unavailable.");
    return store;
  }
  async function reserve(user: string, model: string | null, name: string, size: number, category: string, blob?: string, backendId = current.id) {
    const id = randomUUID();
    const result = await db.rpc("web_reserve_upload", {
      p_id: id, p_user: user, p_model: model, p_backend: backendId,
      p_name: name, p_size: size, p_category: category, p_blob: blob ?? null,
    });
    return { id, result };
  }
  async function commit(user: string, id: string, backendId: string, size: number, blob?: StoredLibraryBlob) {
    return (await db.rpc("web_commit_upload", {
      p_id: id, p_user: user, p_backend: backendId, p_size: size, p_blob: blob ?? null,
    })) === true;
  }
  return {
    origin: current.origin,
    personal,
    async usage(user: string): Promise<Usage> {
      const [stats, bucket] = await Promise.all([db.rpc("web_upload_usage", { p_user: user }), personal?.active(user)]);
      return { ...usage.parse(stats), destination: personal ? bucket?.label ?? null : undefined };
    },
    async list(model: string, page = 0) {
      return row.array().parse(await db.selectRows("storage_uploads", {
        model_id: "eq." + model, committed: "is.true", order: "created_at.desc,id", limit: "101", offset: String(page * 100),
      }));
    },
    async find(model: string, id: string, uploader?: string) {
      const item = await db.selectOne("storage_uploads", { id: "eq." + id, model_id: "eq." + model,
        ...(uploader ? { user_id: "eq." + uploader } : { committed: "is.true" }) });
      return item ? row.parse(item) : null;
    },
    async start(user: string, model: string, input: z.infer<typeof uploadInput>) {
      if (!input.category) return null;
      const bucket = await personal?.active(user);
      const selected = bucket ? await backend("personal-" + bucket.id) : current;
      const { id, result } = await reserve(user, model, input.name, input.size, input.category, undefined, selected.id);
      if (result !== "reserved") return result === "full" ? "full" : null;
      if (selected.managed) return {
        id, url: "/api/models/" + model + "/uploads/" + id + "/content",
        headers: { "content-type": "application/octet-stream", "if-none-match": "*" },
      };
      const target = valueOrThrow(await selected.store.signPutUrl!(id, input.size, 900));
      return { id, ...target };
    },
    async receive(user: string, model: string, id: string, size: number, body: AsyncIterable<Uint8Array>, authorized: () => Promise<boolean>) {
      const lookup = () => db.selectOne("storage_uploads", {
        id: "eq." + id, model_id: "eq." + model, user_id: "eq." + user,
        committed: "is.false", cancelled: "is.false", expires_at: "gt.now",
      });
      const pending = await lookup();
      if (!pending) return false;
      const item = row.parse(pending);
      const { managed } = await backend(item.storage_backend_id);
      if (!managed || size !== item.size_bytes) return false;
      return managed.put(id, size, body, async () => !!await lookup() && await authorized());
    },
    async finish(user: string, item: Upload, authorized: () => Promise<boolean>) {
      const { store, managed } = await backend(item.storage_backend_id);
      const complete = managed ? await managed.complete(item.id, item.size_bytes)
        : valueOrThrow(await store.head(item.id))?.sizeBytes === item.size_bytes;
      if (!complete || !await authorized()) return false;
      return commit(user, item.id, item.storage_backend_id, item.size_bytes);
    },
    async open(item: Upload, range?: ObjectRange) {
      const { store, managed } = await backend(item.storage_backend_id);
      if (managed) return managed.open(item.id, item.size_bytes, range);
      const read = range ? await store.getRange?.(item.id, range) : await store.get(item.id);
      const object = read && valueOrThrow(read);
      if (!object) return null;
      if (object.info.sizeBytes === (range ? range.end - range.start + 1 : item.size_bytes)) return object;
      await object.body.cancel();
      return null;
    },
    async cancel(user: string, model: string, id: string) {
      // A cancelled browser PUT can still complete. Hold its charge until the
      // signed URL has expired and disallow publication immediately.
      await db.request("/rest/v1/storage_uploads?" + new URLSearchParams({
        id: "eq." + id, model_id: "eq." + model, user_id: "eq." + user, committed: "is.false",
      }), { method: "PATCH", body: { cancelled: true } });
    },
    async claimBlob(user: string, blob: StoredLibraryBlob, put: () => Promise<void>) {
      const { result, id } = await reserve(user, null, blob.sha256, blob.sizeBytes, "asset", blob.sha256);
      if (result === "owned") return true;
      if (result !== "reserved") return false;
      await put();
      return commit(user, id, current.id, blob.sizeBytes, blob);
    },
    async ownsBlob(user: string, hash: string) {
      return !!await db.selectOne("storage_uploads", { user_id: "eq." + user, blob_sha256: "eq." + hash, committed: "is.true" });
    },
    async reap() {
      for (const [backendId, { store, managed }] of stores) {
        const ids = z.uuid().array().parse(await db.rpc("web_reap_uploads", { p_backend: backendId }));
        for (const id of ids) {
          if (managed) await managed.remove(id);
          else valueOrThrow(await store.delete(id));
          await db.request("/rest/v1/storage_cleanup?id=eq." + id, { method: "DELETE" });
        }
      }
      if (!personal) return;
      await personal.rotate();
      const pending = z.object({ id: z.uuid(), storage_backend_id: z.string() }).array().parse(
        await db.selectRows("storage_cleanup", { storage_backend_id: "like.personal-*", after_time: "lte.now", limit: "20" }));
      for (const item of pending) {
        try {
          const { store } = await backend(item.storage_backend_id);
          if (store) valueOrThrow(await store.delete(item.id));
          await db.request("/rest/v1/storage_cleanup?id=eq." + item.id, { method: "DELETE" });
        } catch {
          await db.request("/rest/v1/storage_cleanup?id=eq." + item.id, {
            method: "PATCH", body: { after_time: new Date(Date.now() + 3600000).toISOString() },
          });
        }
      }
    },
  };
}
