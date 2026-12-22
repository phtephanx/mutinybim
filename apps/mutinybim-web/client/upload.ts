// SPDX-License-Identifier: Apache-2.0
import { readAnswer } from "@permitzip/bim-editor/contracts/read-answer";
// Keep the standalone Files page small and avoid probing for dynamic code under its CSP.
import * as z from "zod/mini";
import { managedUploadTarget, storageAddress } from "../src/upload-target";

function uploadTarget(model: string) {
  return z.looseObject({
    id: z.uuid(), url: z.string(), headers: z.record(z.string(), z.string()),
  }).check(z.refine(({ id, url, headers }) => {
    try {
      const fields = new Headers(headers);
      if (url.startsWith("/")) {
        const expected = managedUploadTarget(model, id);
        return url === expected.url && Object.entries(expected.headers).every(([k, v]) => fields.get(k) === v);
      }
      // The signature covers the original address. Check it without rewriting it.
      return /^https?:\/\//i.test(url) && storageAddress(new URL(url));
    } catch {
      return false;
    }
  }));
}
const cancelled = z.looseObject({ cancelled: z.literal(true) });

/** Shared by the Files page, sheet pictures and render exports. Never pass the
 * storage URL into model data, telemetry or user-visible errors. */
export async function uploadFile(model: string, file: File, signal: AbortSignal, progress?: (percent: number) => void): Promise<string> {
  const base = "/api/models/" + encodeURIComponent(model) + "/uploads";
  function post(path: string, body?: unknown) {
    return fetch(base + path, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}),
    });
  }
  signal.throwIfAborted();
  const { id, url, headers } = await readAnswer(post("", { name: file.name, size: file.size }), uploadTarget(model), "start the upload");
  try {
    signal.throwIfAborted();
    await new Promise<void>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      const abort = () => xhr.abort();
      xhr.open("PUT", url);
      for (const [key, value] of Object.entries(headers)) xhr.setRequestHeader(key, value);
      xhr.upload.onprogress = e => { if (e.lengthComputable) progress?.(Math.round(100 * e.loaded / e.total)); };
      xhr.onload = () => xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error("Storage refused the upload."));
      xhr.onerror = () => reject(new Error("Could not reach storage. Check the connection and try again."));
      xhr.onabort = () => reject(new DOMException("Upload cancelled.", "AbortError"));
      xhr.onloadend = () => signal.removeEventListener("abort", abort);
      signal.addEventListener("abort", abort, { once: true });
      xhr.send(file);
    });
    signal.throwIfAborted();
    await readAnswer(post("/" + id + "/commit"), z.looseObject({ id: z.literal(id) }), "save the upload");
    return id;
  } catch (error) {
    // Cancelling is conditional on the row still being pending, even after a lost commit reply.
    await readAnswer(post("/" + id + "/cancel"), cancelled, "cancel the upload").catch(() => undefined);
    throw error;
  }
}
