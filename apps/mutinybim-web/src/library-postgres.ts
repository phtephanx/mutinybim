// SPDX-License-Identifier: Apache-2.0
import { z } from "zod";
import { MATERIAL_PATTERNS } from "@permitzip/bim-kernel";
import type { WebRest } from "./db-supabase";
import {
  LIBRARY_SCOPES, LibraryValidationError, filterMaterials, filterVisualAssets,
  type LibraryCatalog, type LibraryViewerContext, type StoredLibraryMaterial, type StoredLibraryVisualAsset,
} from "./library-asset-store";

const text = z.string();
const blob = z.object({
  sha256: text, storageKey: text, contentType: text, sizeBytes: z.int(), uploadedBy: text.nullable(), createdAt: text,
});
const common = z.object({
  id: text, scope: z.enum(LIBRARY_SCOPES), ownerUserId: text.nullable(), teamId: text.nullable(),
  name: text, category: text, tags: z.array(text), license: text, author: text.nullable(),
  metadata: z.record(text, z.unknown()), downloadCount: z.int(), createdAt: text, updatedAt: text,
});
const visual = common.extend({ domain: text, blobSha256: text.nullable(), uri: text });
const material = common.extend({ baseColor: text, pattern: z.enum(MATERIAL_PATTERNS), roughness: z.number(), metalness: z.number() });

function decode(input: unknown) {
  const row = z.record(text, z.unknown()).parse(input);
  return Object.fromEntries(Object.entries(row).map(([key, value]) =>
    [key === "metadata_json" ? "metadata" : key.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase()), value]));
}

/** The personal host has no verified team context. Limit reads at the database
 * and apply the same search semantics as disk before taking the requested limit. */
export function postgresLibrary(db: WebRest): LibraryCatalog {
  const assets = "library_visual_assets", materials = "library_materials";
  async function one<T>(table: string, where: Record<string, string>, schema: z.ZodType<T>) {
    const found = await db.selectOne(table, where);
    return found ? schema.parse(decode(found)) : null;
  }
  async function list<T>(table: string, viewer: LibraryViewerContext | undefined, schema: z.ZodType<T>,
    filter: (items: T[]) => readonly T[], limit = 1000) {
    const result: T[] = [];
    const where: Record<string, string> = {};
    if (viewer) {
      const user = viewer.userId;
      if (user && !/^[a-zA-Z0-9_-]+$/.test(user)) throw new Error("Invalid catalog viewer.");
      where.or = user ? `(scope.eq.community,and(scope.eq.personal,owner_user_id.eq.${user}))` : "(scope.eq.community)";
    }
    for (let offset = 0; result.length < limit;) {
      const rows = await db.selectRows(table, { ...where, order: "updated_at.desc,id", offset: String(offset), limit: "250" });
      if (!rows.length) break;
      result.push(...filter(rows.map(r => schema.parse(decode(r)))));
      offset += rows.length;
      if (rows.length < 250) break;
    }
    return result.slice(0, limit);
  }
  async function save<T extends StoredLibraryVisualAsset | StoredLibraryMaterial>(table: string, schema: z.ZodType<T>,
    entry: T, previous: T | null): Promise<T> {
    const body = Object.fromEntries(Object.entries(entry).filter(([key]) => key !== "downloadCount").map(([key, value]) =>
      [key === "metadata" ? "metadata_json" : key.replace(/[A-Z]/g, c => "_" + c.toLowerCase()), value]));
    // The name too: a rename in the same millisecond leaves updated_at as it was.
    const query = previous ? "?" + new URLSearchParams({ id: "eq." + previous.id, updated_at: "eq." + previous.updatedAt, name: "eq." + previous.name,
      owner_user_id: previous.ownerUserId ? "eq." + previous.ownerUserId : "is.null", scope: "eq." + previous.scope }) : "";
    const { data } = await db.request("/rest/v1/" + table + query, {
      method: previous ? "PATCH" : "POST", body,
      // A row that already exists answers with no rows, so it is reported below like any other change.
      prefer: previous ? "return=representation" : "resolution=ignore-duplicates,return=representation",
    });
    if (!Array.isArray(data) || data.length !== 1) throw new LibraryValidationError("Library entry changed. Reload and retry.", 409);
    return schema.parse(decode(data[0]));
  }
  async function increment(kind: string, id: string) {
    return z.int().nullable().parse(await db.rpc("web_increment_library_download", { p_kind: kind, p_id: id }));
  }
  return {
    getBlob: sha => one("library_blobs", { sha256: "eq." + sha }, blob),
    getBlobByStorageKey: key => one("library_blobs", { storage_key: "eq." + key }, blob),
    getVisualAsset: id => one(assets, { id: "eq." + id }, visual),
    listVisualAssets: f => list<StoredLibraryVisualAsset>(assets, f?.viewer, visual, rows => filterVisualAssets(rows, f), f?.limit),
    saveVisualAsset: (item, previous) => save(assets, visual, item, previous),
    incrementVisualAssetDownload: id => increment("asset", id),
    getMaterial: id => one(materials, { id: "eq." + id }, material),
    listMaterials: f => list<StoredLibraryMaterial>(materials, f?.viewer, material, rows => filterMaterials(rows, f), f?.limit),
    saveMaterial: (item, previous) => save(materials, material, item, previous),
    incrementMaterialDownload: id => increment("material", id),
  };
}
