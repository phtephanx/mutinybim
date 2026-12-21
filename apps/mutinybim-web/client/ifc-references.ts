// SPDX-License-Identifier: Apache-2.0
import { toast } from "sonner";
import type { EditorLinkedModelsPort, EditorReferenceInfo, EditorReferencesPort } from "@permitzip/bim-editor-host";
import { uploadFile } from "./upload";

export function hostedReferences(model: string, writable: boolean) {
  const base = "/api/models/" + encodeURIComponent(model) + "/uploads/ifc";
  const valid = (url: string) => url.startsWith(base + "/") && /^[a-f0-9-]{36}$/.test(url.slice(base.length + 1));
  const canWrite = () => writable && !new URLSearchParams(location.search).has("branch");
  const mainOnly = () => Response.json({ error: "Manage shared IFC references on Main." }, { status: 403 });
  const post = (body: unknown) => !canWrite() ? Promise.resolve(mainOnly()) : fetch(base, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  });
  // Staging lives only in this dialog. No provisional reference is visible to collaborators.
  const staged = new Map<string, { request: object; fileId?: string }>();
  const linkedModels: EditorLinkedModelsPort = {
    async list(_, { signal }) {
      const result = await fetch(base, { signal, cache: "no-store" });
      if (canWrite() || !result.ok) return result;
      return Response.json({ ...await result.json(), canEdit: false });
    },
    async startUpload({ request }) {
      if (!canWrite() || !request || typeof request !== "object") return mainOnly();
      const versionId = crypto.randomUUID();
      staged.set(versionId, { request });
      return Response.json({ versionId, referenceId: "referenceId" in request && typeof request.referenceId === "string" ? request.referenceId : versionId, sourcePath: versionId });
    },
    async putFile({ sourcePath, file }, progress) {
      const pending = staged.get(sourcePath);
      if (!canWrite() || !pending || !(file instanceof File)) throw new Error("Choose the IFC again.");
      const controller = new AbortController();
      const done = uploadFile(model, file, controller.signal, percent => progress(percent / 100))
        .then(id => { pending.fileId = id; })
        .catch(error => { staged.delete(sourcePath); throw error; });
      return { done, cancel: () => controller.abort() };
    },
    async convert({ versionId }) {
      const item = staged.get(versionId);
      staged.delete(versionId);
      if (!item?.fileId) return Response.json({ error: "Choose the IFC again." }, { status: 409 });
      return post({ ...item.request, fileId: item.fileId, action: "link" });
    },
    update: ({ referenceId, patch }) => post({ action: "update", referenceId, patch }),
    unlink: ({ referenceId }) => post({ action: "unlink", referenceId }),
  };
  const references: EditorReferencesPort = {
    bytes: async ({ url }, options) => valid(url) ? fetch(url, { signal: options?.signal, cache: "no-store" }) : new Response(null, { status: 404 }),
    read: async () => Response.json({ available: false }),
  };
  return {
    linkedModels, references,
    async sessionReferences(_project: string, signal?: AbortSignal): Promise<EditorReferenceInfo[]> {
      try {
        const response = await fetch(base + "?session", { signal, cache: "no-store" });
        if (!response.ok) throw new Error("Missing references");
        return (await response.json() as EditorReferenceInfo[]).filter(ref => valid(ref.url));
      } catch {
        signal?.throwIfAborted();
        toast.warning("Linked models are unavailable. Reload before coordinating against them.");
        return [];
      }
    },
  };
}
