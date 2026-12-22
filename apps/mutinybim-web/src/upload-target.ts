// SPDX-License-Identifier: Apache-2.0
/** Shared by the storage configuration and the browser's signed PUT reader. */
export function storageAddress(url: URL): boolean {
  return !url.username && !url.password && !url.hash &&
    (url.protocol === "https:" || (url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)));
}

/** Managed content always goes back to the model and reservation that issued it. */
export function managedUploadTarget(model: string, id: string) {
  return {
    id, url: "/api/models/" + encodeURIComponent(model) + "/uploads/" + id + "/content",
    headers: { "content-type": "application/octet-stream", "if-none-match": "*" },
  };
}
