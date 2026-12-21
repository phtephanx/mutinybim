// SPDX-License-Identifier: Apache-2.0
import { createHash, randomUUID } from "node:crypto";
import { AwsClient } from "aws4fetch";
import { XMLParser, XMLValidator } from "fast-xml-parser";
import { z } from "zod";
import type { ObjectInfo, ObjectPage, ObjectStore, SignReadUrlOptions } from "@permitzip/bim-object-store";
import { ObjectStoreUnavailable, ObjectTooLarge, type ObjectStoreError, type ObjectStoreOperation } from "@permitzip/bim-object-store/errors";
import { isObjectKey, parseObjectKey } from "@permitzip/bim-object-store/object-key";
import { MAX_PAGE } from "@permitzip/bim-object-store/paging";
import { err, ok, type Result } from "@permitzip/bim-object-store/result";
import { scopedObjectStore } from "@permitzip/bim-object-store/scoped";
import { concat, discard, readAll } from "@permitzip/bim-object-store/streams";
import type { BucketSettings } from "./config";

const xml = new XMLParser({
  removeNSPrefix: true, parseTagValue: false, trimValues: false,
  isArray: (name) => name === "Contents" || name === "CommonPrefixes",
});
const count = z.string().regex(/^\d+$/).transform(Number).pipe(z.int());
const listing = z.object({
  IsTruncated: z.enum(["true", "false"]),
  NextContinuationToken: z.string().optional(),
  KeyCount: count.optional(),
  Contents: z.array(z.object({ Key: z.string(), LastModified: z.iso.datetime({ offset: true }), Size: count })).default([]),
  CommonPrefixes: z.array(z.object({ Prefix: z.string() })).default([]),
});

function parsePage(text: string, prefix: string, limit: number, recursive: boolean, cursor?: string): ObjectPage {
  // Never treat a partial page as the end of a backfill or deletion.
  if (/<!DOCTYPE|<!ENTITY/i.test(text) || XMLValidator.validate(text) !== true) throw new Error("Invalid XML");
  const { ListBucketResult: page } = z.object({ ListBucketResult: listing }).parse(xml.parse(text));
  const size = page.Contents.length + page.CommonPrefixes.length;
  const nextCursor = page.IsTruncated === "true" ? page.NextContinuationToken : undefined;
  if (size > limit || (page.KeyCount !== undefined && page.KeyCount !== size) ||
      (page.IsTruncated === "true" && (!nextCursor?.trim() || nextCursor === cursor)) ||
      (recursive && page.CommonPrefixes.length)) throw new Error("Incomplete listing");

  function decode(encoded: string) {
    const key = decodeURIComponent(encoded.replace(/\+/g, "%20"));
    if (!key.startsWith(prefix)) throw new Error("Unexpected prefix");
    return key;
  }
  const objects = page.Contents.flatMap(({ Key, Size, LastModified }) => {
    const key = decode(Key);
    if (!isObjectKey(key)) return []; // S3 also lists folder markers.
    const name = key.slice(prefix.length);
    if (!recursive && name.includes("/")) throw new Error("Unexpected nested key");
    return [{ key, name, sizeBytes: Size, modifiedAt: new Date(LastModified).toISOString() }];
  });
  const folders = page.CommonPrefixes.map(({ Prefix }) => {
    const folder = decode(Prefix);
    const name = folder.slice(prefix.length, -1);
    if (!folder.endsWith("/") || name.includes("/")) throw new Error("Invalid folder");
    return name;
  }).filter(isObjectKey);
  return { objects, folders, nextCursor };
}

function info(key: string, { headers }: Response): ObjectInfo {
  return {
    key, sizeBytes: count.parse(headers.get("content-length")),
    modifiedAt: new Date(headers.get("last-modified") ?? "").toISOString(),
    contentType: headers.get("content-type") ?? undefined,
  };
}

/** Verify write-once support before serving requests. The app only sees its own prefix. */
export async function openBucket(settings: BucketSettings, prefix = "assistant-files", verify: boolean | "personal" = true): Promise<Result<ObjectStore, ObjectStoreError>> {
  const folder = parseObjectKey(prefix);
  if (!folder.ok) return folder;
  const { endpoint, bucket, pathStyle, region, accessKeyId, secretAccessKey } = settings;
  const aws = new AwsClient({ service: "s3", region, accessKeyId, secretAccessKey, retries: 0 });
  const base = new URL(endpoint);
  if (!pathStyle) base.hostname = `${bucket}.${base.hostname}`;
  base.pathname = base.pathname.replace(/\/+$/, "") + (pathStyle ? `/${bucket}/` : "/");

  function urlOf(key: string, query?: Record<string, string>) {
    const url = new URL(base);
    url.pathname += key.split("/").map(encodeURIComponent).join("/");
    if (query) url.search = new URLSearchParams(query).toString();
    return url;
  }

  // scopedObjectStore validates every caller key. Keep provider and parser details private.
  async function run<T>(operation: ObjectStoreOperation, key: string, work: () => Promise<T>) {
    try { return ok(await work()); }
    catch (cause) {
      const detail = cause instanceof Response ? `the bucket answered ${cause.status}` : "the bucket request or response was invalid";
      return err(new ObjectStoreUnavailable(operation, key, "s3", detail));
    }
  }

  async function request(url: URL, init: RequestInit, allowed: number[] = []) {
    const response = await aws.fetch(url, { ...init, redirect: "error", signal: init.method === "GET" ? undefined : AbortSignal.timeout(120_000) });
    if (response.ok) return response;
    await response.body?.cancel();
    if (!allowed.includes(response.status)) throw response;
    return response;
  }
  async function head(key: string) {
    const response = await request(urlOf(key), { method: "HEAD" }, [404]);
    return response.ok ? info(key, response) : null;
  }
  async function remove(key: string) {
    await request(urlOf(key), { method: "DELETE" }, [404]);
  }
  async function page(folder: string, recursive: boolean, limit: number, cursor?: string) {
    const prefix = folder ? `${folder}/` : "";
    const url = urlOf("", { "list-type": "2", "encoding-type": "url", prefix, "max-keys": String(limit) });
    if (!recursive) url.searchParams.set("delimiter", "/");
    if (cursor !== undefined) url.searchParams.set("continuation-token", cursor);
    const response = await request(url, { method: "GET" });
    return parsePage(await response.text(), prefix, limit, recursive, cursor);
  }

  function signReadUrl(key: string, options: SignReadUrlOptions) {
    return run("signReadUrl", key, async () => {
      const seconds = options.expiresInSeconds;
      if (!Number.isSafeInteger(seconds) || seconds < 1 || seconds > 604800) throw new RangeError("Invalid expiry");
      const name = options.downloadName?.replace(/[^a-zA-Z0-9._ -]/g, "").replace(/^[. -]+/, "").trim().slice(0, 170);
      const url = urlOf(key, {
        "X-Amz-Expires": String(seconds),
        "response-content-disposition": name ? `attachment; filename="${name}"` : "attachment",
        "response-cache-control": "private, no-store",
      });
      if (options.contentType) url.searchParams.set("response-content-type", options.contentType);
      return (await aws.sign(url, { method: "GET", aws: { signQuery: true } })).url;
    });
  }

  const store: ObjectStore = {
    head: (key) => run("head", key, () => head(key)),
    get: (key) => run("get", key, async () => {
      const response = await request(urlOf(key), { method: "GET" }, [404]);
      if (!response.ok) return null;
      if (!response.body) throw new Error("Missing object body");
      try { return { info: info(key, response), body: response.body }; }
      catch (error) { await discard(response.body); throw error; }
    }),
    getRange: (key, { start, end, total }) => run("get", key, async () => {
      if (![start, end, total].every(Number.isSafeInteger) || start < 0 || end < start || end >= total) {
        throw new RangeError("Invalid byte range");
      }
      const response = await request(urlOf(key), { method: "GET", headers: { range: `bytes=${start}-${end}` } }, [404]);
      if (!response.ok) return null;
      if (!response.body) throw new Error("Missing object body");
      try {
        const metadata = info(key, response);
        if (response.status !== 206 || response.headers.get("content-range") !== `bytes ${start}-${end}/${total}` ||
            metadata.sizeBytes !== end - start + 1 || response.headers.has("content-encoding")) {
          throw new Error("Unexpected partial response");
        }
        return { info: metadata, body: response.body };
      } catch (error) { await discard(response.body); throw error; }
    }),
    signPutUrl: (key, sizeBytes, seconds) => run("put", key, async () => {
      if (!Number.isSafeInteger(sizeBytes) || sizeBytes <= 0 || !Number.isSafeInteger(seconds) || seconds < 1 || seconds > 900) {
        throw new RangeError("Invalid upload limits");
      }
      // Browsers set Content-Length from the Blob. Sign it too, so a reservation
      // cannot be used to PUT more bytes, change type, or overwrite a ready file.
      const headers = { "content-type": "application/octet-stream", "if-none-match": "*" };
      const signed = await aws.sign(urlOf(key, { "X-Amz-Expires": String(seconds) }), {
        method: "PUT", headers: { ...headers, "content-length": String(sizeBytes) },
        aws: { signQuery: true, allHeaders: true },
      });
      return { url: signed.url, headers };
    }),
    async getBytes(key, { maxBytes = Infinity } = {}) {
      const result = await store.get(key);
      if (!result.ok) return result;
      if (!result.value) return ok(null);
      const { info, body } = result.value;
      if (info.sizeBytes > maxBytes) {
        await discard(body);
        return err(new ObjectTooLarge(key, info.sizeBytes, maxBytes));
      }
      const reader = body.getReader();
      const chunks: Uint8Array[] = [];
      let size = 0;
      try {
        while (size <= maxBytes) {
          const next = await reader.read();
          if (next.done) return ok(concat(chunks, size));
          size += next.value.byteLength;
          chunks.push(next.value);
        }
        await reader.cancel();
        return err(new ObjectTooLarge(key, size, maxBytes));
      } catch { return err(new ObjectStoreUnavailable("get", key, "s3", "the download was interrupted")); }
    },
    async put(key, body, { contentType = "application/octet-stream", ifAbsent = false } = {}) {
      const result = await run("put", key, async () => {
        // Only streams need a preflight so a retry can leave the source unread.
        if (ifAbsent && !(body instanceof Uint8Array) && await head(key)) return { existed: true };
        const bytes = body instanceof Uint8Array ? body : await readAll(body);
        const headers = {
          "content-type": contentType,
          "x-amz-content-sha256": createHash("sha256").update(bytes).digest("hex"),
          ...(ifAbsent ? { "if-none-match": "*" } : {}),
        };
        const payload = bytes.buffer instanceof ArrayBuffer
          ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength) : new Uint8Array(bytes);
        const response = await request(urlOf(key), { method: "PUT", headers, body: payload }, ifAbsent ? [409, 412] : []);
        if (response.status === 409 && !await head(key)) throw response;
        return { existed: !response.ok };
      });
      if (!result.ok || result.value.existed) await discard(body);
      return result;
    },
    list: (folder, { limit = MAX_PAGE, cursor } = {}) => run("list", folder, () =>
      page(folder, false, Number.isFinite(limit) ? Math.max(1, Math.min(MAX_PAGE, Math.floor(limit))) : MAX_PAGE, cursor)),
    delete: (key) => run("delete", key, () => remove(key)),
    deletePrefix: (folder) => run("deletePrefix", folder, async () => {
      let cursor: string | undefined;
      do {
        const { objects, nextCursor } = await page(folder, true, MAX_PAGE, cursor);
        for (let i = 0; i < objects.length; i += 8) {
          await Promise.all(objects.slice(i, i + 8).map(({ key }) => remove(key)));
        }
        cursor = nextCursor;
      } while (cursor);
    }),
    ...(settings.downloads === "signed" ? { signReadUrl } : {}),
  };

  const files = scopedObjectStore(store, folder.value);
  if (!verify) return ok(files);
  const probe = `.write-check-${randomUUID()}`;
  const first = await files.put(probe, Uint8Array.of(1), { ifAbsent: true });
  if (!first.ok) return first;
  if (first.value.existed) return err(new ObjectStoreUnavailable("put", probe, "s3", "the check key already exists"));
  const retry = await files.put(probe, Uint8Array.of(2), { ifAbsent: true });
  let readable = true;
  if (verify === "personal") {
    const info = await files.head(probe);
    const slice = await files.getRange!(probe, { start: 0, end: 0, total: 1 });
    readable = info.ok && info.value?.sizeBytes === 1 && slice.ok && !!slice.value &&
      (await new Response(slice.value.body).bytes())[0] === 1;
  }
  const cleanup = await files.delete(probe);
  if (!readable) return err(new ObjectStoreUnavailable("get", probe, "s3", "read and range support required"));
  if (!cleanup.ok) return cleanup;
  if (!retry.ok) return retry;
  if (!retry.value.existed) return err(new ObjectStoreUnavailable("put", probe, "s3", "the bucket must enforce If-None-Match: *"));
  return ok(files);
}
