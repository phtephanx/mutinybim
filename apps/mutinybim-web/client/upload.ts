// SPDX-License-Identifier: Apache-2.0
/** Shared by the Files page, sheet pictures and render exports. Never pass the
 * storage URL into model data, telemetry or user-visible errors. */
export async function uploadFile(model: string, file: File, signal: AbortSignal, progress?: (percent: number) => void): Promise<string> {
  const base = "/api/models/" + encodeURIComponent(model) + "/uploads";
  async function post(path: string, body?: unknown) {
    const res = await fetch(base + path, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}),
    });
    const result = await res.json().catch(() => null);
    if (!res.ok || !result) throw new Error(result?.error ?? "The upload could not be saved. Try again.");
    return result;
  }
  signal.throwIfAborted();
  const { id, url, headers } = await post("", { name: file.name, size: file.size });
  try {
    signal.throwIfAborted();
    await new Promise<void>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      const abort = () => xhr.abort();
      xhr.open("PUT", url);
      for (const [key, value] of Object.entries<string>(headers)) xhr.setRequestHeader(key, value);
      xhr.upload.onprogress = e => { if (e.lengthComputable) progress?.(Math.round(100 * e.loaded / e.total)); };
      xhr.onload = () => xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error("Storage refused the upload."));
      xhr.onerror = () => reject(new Error("Could not reach storage. Check the connection and try again."));
      xhr.onabort = () => reject(new DOMException("Upload cancelled.", "AbortError"));
      xhr.onloadend = () => signal.removeEventListener("abort", abort);
      signal.addEventListener("abort", abort, { once: true });
      xhr.send(file);
    });
    signal.throwIfAborted();
    await post("/" + id + "/commit");
    return id;
  } catch (error) {
    // Cancelling is conditional on the row still being pending, even after a lost commit reply.
    await post("/" + id + "/cancel").catch(() => undefined);
    throw error;
  }
}
