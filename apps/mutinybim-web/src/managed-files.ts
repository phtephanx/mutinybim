// SPDX-License-Identifier: Apache-2.0
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { ok } from "@permitzip/bim-object-store/result";
import type { ObjectRange, StoredObject } from "@permitzip/bim-object-store";
import type { SupabaseStoreOptions } from "./db-supabase";

// The REST API has create-only POST semantics even on providers whose S3
// compatibility layer ignores conditional PUT. Bound both memory and transfer
// size independently of the project's single-object limit.
export const PART_BYTES = 6 * 1024 ** 2;
const privateBucket = z.looseObject({ public: z.literal(false) });
const bucket = "mutinybim-files";
const root = "/object/" + bucket + "/";
const part = (id: string, index: number) => "uploads/" + id + "/" + index;

export type ManagedFiles = ReturnType<typeof managedFiles>;
export function managedFiles(options: SupabaseStoreOptions) {
  const base = options.url.replace(/\/$/, "") + "/storage/v1";
  const headers = {
    apikey: options.secretKey,
    ...(options.secretKey.startsWith("sb_secret_") ? {} : { authorization: "Bearer " + options.secretKey }),
  };
  async function request(path: string, method = "GET", data?: Uint8Array | object) {
    const binary = data instanceof Uint8Array;
    return (options.fetchImpl ?? fetch)(base + path, {
      method, redirect: "error", signal: AbortSignal.timeout(90000),
      headers: { ...headers, ...(data ? { "content-type": binary ? "application/octet-stream" : "application/json" } : {}),
        ...(binary ? { "x-upsert": "false" } : {}) },
      body: binary ? Uint8Array.from(data) : data ? JSON.stringify(data) : undefined,
    });
  }
  async function write(key: string, bytes: Uint8Array) {
    const response = await request(root + key, "POST", bytes);
    await response.body?.cancel();
    return response.ok;
  }
  async function read(key: string) {
    const response = await request(root + key);
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error("The stored file is unavailable.");
    }
    return new Uint8Array(await response.arrayBuffer());
  }
  async function remove(id: string) {
    const prefixes = Array.from({ length: Math.ceil(512 * 1024 ** 2 / PART_BYTES) }, (_, n) => part(id, n));
    const result = await request("/object/" + bucket, "DELETE", { prefixes: [...prefixes, part(id, -1)] });
    await result.body?.cancel();
    if (!result.ok) throw new Error("Storage cleanup will be retried.");
  }
  let ready: Promise<void> | undefined;
  async function verify() {
    const path = "/bucket/" + bucket;
    let response = await request(path);
    if (!response.ok) {
      await response.body?.cancel();
      const created = await request("/bucket", "POST", { name: bucket, id: bucket, public: false });
      await created.body?.cancel();
      response = await request(path);
    }
    if (!response.ok || !privateBucket.safeParse(await response.json()).success) throw new Error("A private upload bucket is required.");
    const id = randomUUID();
    try {
      if (!await write(part(id, 0), Uint8Array.of(1)) || await write(part(id, 0), Uint8Array.of(2)) ||
          (await read(part(id, 0)))[0] !== 1) throw new Error("Create-only storage is required.");
    } finally { await remove(id); }
  }
  function ensure() { return ready ??= verify().catch(error => { ready = undefined; throw error; }); }
  return {
    ensure, remove,
    // The library validates and bounds assets at 16 MiB before hashing them.
    // Content-addressed keys can be safely retried across separate owners.
    blobs: {
      async put(key: string, data: Uint8Array) {
        await ensure();
        const hash = createHash("sha256").update(data).digest("hex");
        if (!key.startsWith(hash + ".")) throw new Error("Unexpected library key.");
        const path = "library/" + key;
        const existed = !await write(path, data);
        if (existed && createHash("sha256").update(await read(path)).digest("hex") !== hash)
          throw new Error("Inconsistent library object.");
        return ok({ existed });
      },
      async get(key: string) {
        const response = await request(root + "library/" + key);
        if (!response.ok || !response.body) {
          await response.body?.cancel();
          return ok(null);
        }
        return ok({ body: response.body, info: {
          key, sizeBytes: Number(response.headers.get("content-length")),
          modifiedAt: response.headers.get("last-modified") ?? new Date(0).toISOString(),
        } });
      },
    },
    async put(id: string, size: number, input: AsyncIterable<Uint8Array>, allowed: () => Promise<boolean>) {
      await ensure();
      let count = 0, n = 0, offset = 0;
      const buffer = new Uint8Array(Math.min(size, PART_BYTES));
      for await (const bytes of input) {
        count += bytes.length;
        if (count > size) return false;
        for (let cursor = 0; cursor < bytes.length;) {
          const take = Math.min(buffer.length - offset, bytes.length - cursor);
          buffer.set(bytes.subarray(cursor, cursor + take), offset);
          offset += take;
          cursor += take;
          if (offset === buffer.length) {
            if (!await allowed() || !await write(part(id, n++), buffer)) return false;
            offset = 0;
          }
        }
      }
      if (count !== size || !await allowed()) return false;
      if (offset && !await write(part(id, n), buffer.subarray(0, offset))) return false;
      // No completion marker for partial writes. Concurrent writers compete on
      // part zero, so a second request can never contribute later parts.
      return write(part(id, -1), new TextEncoder().encode(String(size)));
    },
    async complete(id: string, size: number) {
      const marker = await request(root + part(id, -1));
      if (!marker.ok) {
        await marker.body?.cancel();
        return false;
      }
      return await marker.text() === String(size);
    },
    async open(id: string, size: number, range?: ObjectRange): Promise<StoredObject> {
      const start = range?.start ?? 0, end = range?.end ?? size - 1;
      let index = Math.floor(start / PART_BYTES);
      const next = async () => {
        const base = index * PART_BYTES;
        const bytes = await read(part(id, index++));
        if (bytes.length !== Math.min(PART_BYTES, size - base)) throw new Error("Incomplete storage part.");
        return bytes.subarray(Math.max(0, start - base), Math.min(bytes.length, end - base + 1));
      };
      const first = await next();
      return {
        info: { key: id, sizeBytes: end - start + 1, modifiedAt: new Date(0).toISOString() },
        body: new ReadableStream({
          start(controller) { controller.enqueue(first); },
          async pull(controller) {
            if (index * PART_BYTES > end) controller.close();
            else controller.enqueue(await next());
          },
        }),
      };
    },
  };
}
