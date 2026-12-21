// SPDX-License-Identifier: Apache-2.0
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { Readable } from "node:stream";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import { z } from "zod";
import { ifcChange, ifcReference, type IfcReference } from "@permitzip/bim-script/model-files";
import { hostedPlans } from "./ifc-plan-backgrounds";
import { fragmentReader, hostedSurfaces } from "./ifc-surfaces";
import type { WebRest } from "./db-supabase";
import type { ManagedFiles } from "./managed-files";
import type { HostedUploads, Upload } from "./uploads";

const row = z.object({ revision: z.int(), data: ifcReference });
const derived = "ifc-derived";
export function placement({ x, y, z, rotationDeg }: IfcReference["adjustment"]) {
  if (!x && !y && !z && !rotationDeg) return null;
  const angle = rotationDeg * Math.PI / 180;
  const c = Math.cos(angle), s = Math.sin(angle);
  return [[c, -s, 0, x], [s, c, 0, y], [0, 0, 1, z], [0, 0, 0, 1]];
}

/** Update file appends a version to the same placed reference. */
export function withIfcVersion(previous: IfcReference | undefined, id: string,
  input: Extract<z.infer<typeof ifcChange>, { action: "link" }>, file: IfcReference["versions"][number]): IfcReference {
  return { ...(previous ?? {
    id, label: input.label, disciplines: input.disciplines ?? [input.discipline], contributor: input.contributor ?? null,
    adjustment: { x: 0, y: 0, z: 0, rotationDeg: 0 }, adjustedAt: null,
  }), currentVersionId: file.id, versions: [file, ...(previous?.versions ?? [])] };
}

/** A durable, unsigned path to the upload, pinned to the version shown in the panel. */
function sourceDownload(model: string, ref: IfcReference) {
  const version = ref.versions.find(v => v.id === ref.currentVersionId);
  if (!version) return {};
  const query = new URLSearchParams({ referenceId: ref.id, versionId: version.id });
  return { sourceIfcDownloadPath: `/api/models/${encodeURIComponent(model)}/uploads/${version.fileId}?download&${query}` };
}

export function ifcReferences(db: WebRest, uploads: HostedUploads, fragments: ManagedFiles) {
  let busy = false;
  async function list(model: string) {
    const rows = await db.selectRows("web_ifc_references", { model_id: "eq." + model, order: "id" });
    return row.array().parse(rows).map(r => ({ ...r.data, referenceRevision: r.revision }));
  }
  async function convert(model: string, fileId: string, allowed: () => Promise<boolean>) {
    const item = await uploads.find(model, fileId);
    if (busy || !item || item.category !== "ifc" || item.size_bytes > 150 * 1024 ** 2) return null;
    busy = true;
    try {
      const folder = await mkdtemp(join(tmpdir(), "mutiny-ifc-"));
      try {
        const source = await uploads.open(item);
        if (!source) return null;
        const input = join(folder, "source.ifc"), output = join(folder, "model.frag");
        await pipeline(Readable.fromWeb(source.body as NodeReadableStream<Uint8Array>), createWriteStream(input, { flags: "wx" }));
        if ((await stat(input)).size !== item.size_bytes || !await allowed()) return null;
        // Reuse the standalone converter, never its single-user HTTP server.
        const worker = createRequire(join(process.cwd(), "package.json")).resolve("@permitzip/bim-devserver/src/linked-convert.ts");
        await promisify(execFile)(process.execPath, ["--max-old-space-size=2048", "--import", "tsx", worker, input, output], {
          timeout: 600000, killSignal: "SIGKILL", maxBuffer: 65536, env: { PATH: process.env.PATH, TMPDIR: folder },
        });
        const size = (await stat(output)).size;
        if (!size || size > 512 * 1024 ** 2 || !await allowed()) return null;
        const id = randomUUID();
        // Aborted or competing writes are reaped. Publication consumes the cleanup row atomically.
        await db.request("/rest/v1/storage_cleanup", { method: "POST", body: {
          id, storage_backend_id: derived, after_time: new Date(Date.now() + 3600000).toISOString(),
        } });
        if (!await fragments.put(id, size, createReadStream(output), allowed)) return null;
        return { id, fileId, fragBytes: size, originalFileName: item.name, bytes: item.size_bytes, createdAt: new Date().toISOString() };
      } finally {
        await rm(folder, { recursive: true, force: true });
      }
    } finally { busy = false; }
  }
  return {
    // Unloaded and incomplete links still count. A malformed response cannot prove absence.
    async registrationEmpty(model: string) {
      const query = new URLSearchParams({ model_id: "eq." + model, select: "id", limit: "1" });
      const { data } = await db.request(`/rest/v1/web_ifc_references?${query}`);
      return Array.isArray(data) && data.length === 0;
    },
    plans: hostedPlans(list, uploads, placement),
    surfaces: hostedSurfaces(list, fragmentReader(fragments)),
    async panel(model: string, canEdit: boolean) {
      return { canEdit, revitModel: null, autodeskExport: null, docsImports: [],
        references: (await list(model)).map(r => ({
          ...r, ...sourceDownload(model, r), discipline: r.disciplines[0], source: "ifc_upload", isProjectModel: false, docsItem: null,
          versions: r.versions.map(v => ({
            ...v, status: "ready", source: "ifc_upload", error: null, placementBasis: "file_origin", reviewState: "accepted",
            alignment: "automatic", alignmentNote: null, alignmentRemedy: null, readyAt: v.createdAt,
          })),
        })),
      };
    },
    async isCurrentSource(model: string, item: Upload, query: URLSearchParams) {
      const reference = z.tuple([z.uuid()]).safeParse(query.getAll("referenceId"));
      const version = z.tuple([z.uuid()]).safeParse(query.getAll("versionId"));
      if (!reference.success || !version.success || item.category !== "ifc" || item.model_id !== model || !item.committed) return false;
      const stored = await db.selectOne("web_ifc_references", { model_id: "eq." + model, id: "eq." + reference.data[0] });
      if (!stored) return false;
      const ref = row.parse(stored).data;
      return ref.id === reference.data[0] && ref.currentVersionId === version.data[0]
        && ref.versions.some(v => v.id === ref.currentVersionId && v.fileId === item.id && v.bytes === item.size_bytes);
    },
    async session(model: string) {
      return (await list(model)).flatMap(r => {
        const version = r.versions.find(v => v.id === r.currentVersionId);
        return version ? [{ id: r.id, label: r.label, discipline: r.disciplines[0] === "mep" ? "mep" : "architecture",
          bytes: version.fragBytes, url: "/api/models/" + model + "/uploads/ifc/" + version.id,
          ifcPlacement: placement(r.adjustment), source: "linked" }] : [];
      });
    },
    async open(model: string, id: string) {
      const version = (await list(model)).flatMap(r => r.versions).find(v => v.id === id);
      return version ? fragments.open(id, version.fragBytes) : null;
    },
    async change(model: string, user: string, name: string, body: unknown, allowed: () => Promise<boolean>,
      expected?: Pick<IfcReference, "id" | "currentVersionId" | "adjustment"> & { referenceRevision: number }) {
      const parsed = ifcChange.safeParse(body);
      if (!parsed.success) return null;
      const input = parsed.data;
      const existing = input.referenceId ? await db.selectOne("web_ifc_references", {
        model_id: "eq." + model, id: "eq." + input.referenceId,
      }) : null;
      if (input.referenceId && !existing) return null;
      const previous = existing ? row.parse(existing) : null;
      const id = input.referenceId ?? randomUUID();
      // The normal save compares p_revision atomically. Also pin what a person
      // saw before approval, including changes made while the prompt was open.
      if (expected && (input.action !== "update" || !previous || id !== expected.id || previous.data.id !== id ||
        previous.revision !== expected.referenceRevision || previous.data.currentVersionId !== expected.currentVersionId ||
        JSON.stringify(previous.data.adjustment) !== JSON.stringify(expected.adjustment))) return null;
      let data: IfcReference | null = null;
      let version: string | null = null;
      if (input.action === "link") {
        const versions = previous?.data.versions ?? [];
        if (versions.length >= 50) return null;
        const file = await convert(model, input.fileId, allowed);
        if (!file) return null;
        version = file.id;
        const suppliedBy = { name, organization: input.suppliedByName || null };
        data = withIfcVersion(previous?.data, id, input, { ...file, number: versions.length + 1, suppliedBy });
      } else if (input.action === "update") {
        if (!previous) return null;
        const { currentVersionId, adjustment } = input.patch;
        if (currentVersionId && !previous.data.versions.some(v => v.id === currentVersionId)) return null;
        data = { ...previous.data, ...input.patch, adjustedAt: adjustment ? new Date().toISOString() : previous.data.adjustedAt };
      }
      if (!await allowed()) return null;
      const saved = await db.rpc("web_save_ifc", { p_user: user, p_model: model, p_id: id, p_revision: previous?.revision ?? 0,
        p_data: data, p_version: version });
      return saved === true ? { ok: true, referenceId: id, versionId: data?.currentVersionId ?? null } : null;
    },
    async reap() {
      const expired = z.uuid().array().parse(await db.rpc("web_reap_uploads", { p_backend: derived }));
      for (const id of expired) {
        await fragments.remove(id);
        await db.request("/rest/v1/storage_cleanup?id=eq." + id, { method: "DELETE" });
      }
    },
  };
}
