// SPDX-License-Identifier: Apache-2.0
/**
 * Hosted 3D visual asset and PBR material library store.
 *
 * Keeps content-addressed binary blobs (`.glb` meshes and PBR texture maps) in
 * an `@permitzip/bim-object-store` under `library/blobs/<sha256>.<ext>` while
 * storing catalog metadata behind a pluggable `LibraryAssetRepository` (in-memory
 * for tests, JSON file for local disk-backed servers, or Postgres/Supabase in
 * hosted deployments).
 *
 * Exposes `handleNodeRequest(req, res, opts)` so both the hosted web app and
 * local development servers can mount identical `/api/library/*` endpoints.
 */
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import {
  MATERIAL_PATTERNS,
  MATERIAL_RIPPLES,
  materialRowProblems,
  visualAssetRowProblems,
  type MaterialCutHatch,
  type MaterialDef,
  type MaterialPattern,
  type MaterialSurfaceHatch,
  type MaterialTextureMaps,
  type VisualAssetBoundsMm,
  type VisualAssetCatalogKind,
  type VisualAssetDef,
} from "@permitzip/bim-kernel";
import type { ObjectStore } from "@permitzip/bim-object-store";
import { isObjectKey, parseObjectKey } from "@permitzip/bim-object-store/object-key";
import { valueOrThrow } from "@permitzip/bim-object-store/result";
import { scopedObjectStore } from "@permitzip/bim-object-store/scoped";
import { readAll } from "@permitzip/bim-object-store/streams";

export const LIBRARY_SCOPES = ["personal", "firm", "community"] as const;
export type LibraryScope = (typeof LIBRARY_SCOPES)[number];

/** Maximum accepted size for a binary glTF (`.glb`) upload (16 MiB). */
export const MAX_GLB_UPLOAD_BYTES = 16 * 1024 * 1024;
/** Maximum accepted size for a single PBR texture upload (8 MiB). */
export const MAX_TEXTURE_UPLOAD_BYTES = 8 * 1024 * 1024;

const MAX_JSON_BODY_BYTES = 256 * 1024;
/** Max JSON body size when a blob is uploaded as base64 JSON (~4/3 expansion + metadata). */
const MAX_BASE64_BLOB_JSON_BYTES = Math.ceil((MAX_GLB_UPLOAD_BYTES * 4) / 3) + 64 * 1024;
const BLOB_FOLDER_PREFIX = "library/blobs";
const SHA256_RE = /^[0-9a-f]{64}$/;
const BLOB_FILENAME_RE = /^([0-9a-f]{64})\.(glb|png|jpg|webp)$/i;

export interface StoredLibraryBlob {
  readonly sha256: string;
  readonly storageKey: string;
  readonly contentType: string;
  readonly sizeBytes: number;
  readonly uploadedBy: string | null;
  readonly createdAt: string;
}

export interface StoredLibraryVisualAsset {
  readonly id: string;
  readonly scope: LibraryScope;
  readonly ownerUserId: string | null;
  readonly teamId: string | null;
  readonly name: string;
  readonly domain: string;
  readonly category: string;
  readonly tags: readonly string[];
  readonly license: string;
  readonly author: string | null;
  readonly blobSha256: string | null;
  readonly uri: string;
  readonly metadata: Readonly<Record<string, unknown>>;
  readonly downloadCount: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface StoredLibraryMaterial {
  readonly id: string;
  readonly scope: LibraryScope;
  readonly ownerUserId: string | null;
  readonly teamId: string | null;
  readonly name: string;
  readonly category: string;
  readonly baseColor: string;
  readonly pattern: MaterialPattern;
  readonly roughness: number;
  readonly metalness: number;
  readonly tags: readonly string[];
  readonly license: string;
  readonly author: string | null;
  readonly metadata: Readonly<Record<string, unknown>>;
  readonly downloadCount: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface LibraryViewerContext {
  readonly userId?: string | null;
  readonly teamId?: string | null;
}

export interface LibraryVisualAssetFilter {
  readonly scope?: LibraryScope | readonly LibraryScope[];
  readonly ownerUserId?: string;
  readonly teamId?: string;
  readonly domain?: string;
  readonly category?: string;
  readonly tag?: string;
  readonly query?: string;
  readonly viewer?: LibraryViewerContext;
  readonly limit?: number;
}

export interface LibraryMaterialFilter {
  readonly scope?: LibraryScope | readonly LibraryScope[];
  readonly ownerUserId?: string;
  readonly teamId?: string;
  readonly category?: string;
  readonly pattern?: MaterialPattern;
  readonly tag?: string;
  readonly query?: string;
  readonly viewer?: LibraryViewerContext;
  readonly limit?: number;
}

export interface LibraryAssetRepository {
  blobUsage(userId: string | null): Promise<{ account: number; total: number }>;
  getBlob(sha256: string): Promise<StoredLibraryBlob | null>;
  getBlobByStorageKey(storageKey: string): Promise<StoredLibraryBlob | null>;
  saveBlob(blob: StoredLibraryBlob): Promise<StoredLibraryBlob>;

  getVisualAsset(id: string): Promise<StoredLibraryVisualAsset | null>;
  listVisualAssets(filter?: LibraryVisualAssetFilter): Promise<readonly StoredLibraryVisualAsset[]>;
  saveVisualAsset(asset: StoredLibraryVisualAsset, previous: StoredLibraryVisualAsset | null): Promise<StoredLibraryVisualAsset>;
  incrementVisualAssetDownload(id: string): Promise<number | null>;

  getMaterial(id: string): Promise<StoredLibraryMaterial | null>;
  listMaterials(filter?: LibraryMaterialFilter): Promise<readonly StoredLibraryMaterial[]>;
  saveMaterial(material: StoredLibraryMaterial, previous: StoredLibraryMaterial | null): Promise<StoredLibraryMaterial>;
  incrementMaterialDownload(id: string): Promise<number | null>;
}

export interface LibraryBlobUploadInput {
  readonly bytes: Uint8Array;
  readonly contentType: string;
  readonly filename?: string;
  readonly uploadedBy?: string | null;
}

export interface LibraryBlobUploadResult {
  readonly blob: StoredLibraryBlob;
  readonly url: string;
  readonly deduplicated: boolean;
}

export interface LibraryBlobReadResult {
  readonly bytes: Uint8Array;
  readonly contentType: string;
  readonly sizeBytes: number;
  readonly sha256: string;
  readonly storageKey: string;
}

export interface SaveLibraryVisualAssetInput {
  readonly id?: string;
  readonly scope?: LibraryScope;
  readonly ownerUserId?: string | null;
  readonly teamId?: string | null;
  readonly name: string;
  readonly domain?: string;
  readonly category?: string;
  readonly tags?: readonly string[];
  readonly license?: string;
  readonly author?: string | null;
  readonly blobSha256?: string | null;
  readonly uri?: string;
  readonly metadata?: Readonly<Record<string, unknown>>;
}

export interface SaveLibraryMaterialInput {
  readonly id?: string;
  readonly scope?: LibraryScope;
  readonly ownerUserId?: string | null;
  readonly teamId?: string | null;
  readonly name: string;
  readonly category?: string;
  readonly baseColor?: string;
  /** Alias for `baseColor` matching `MaterialDef.color`. */
  readonly color?: string;
  readonly pattern?: MaterialPattern;
  readonly roughness?: number;
  readonly metalness?: number;
  readonly tags?: readonly string[];
  readonly license?: string;
  readonly author?: string | null;
  readonly metadata?: Readonly<Record<string, unknown>>;
}

export interface LibraryNodeRequestOptions {
  readonly actorUserId: string;
  readonly actorTeamId?: string | null;
  readonly authorizeWrite: (
    req: IncomingMessage,
    scope?: LibraryScope,
  ) => Promise<{ readonly ok: true } | { readonly ok: false; readonly status: number; readonly error: string }>;
  readonly basePath?: string;
}

/** A durable repository can require one transaction for usage and blob publication. */
export type LibraryCatalog = Omit<LibraryAssetRepository, "blobUsage" | "saveBlob">;
export interface LibraryBlobClaims {
  claimBlob(user: string, blob: StoredLibraryBlob, put: () => Promise<void>): Promise<boolean>;
  ownsBlob(user: string, hash: string): Promise<boolean>;
}
export interface LibraryBlobStore {
  get: ObjectStore["get"];
  put(key: string, bytes: Uint8Array, options: { contentType: string; ifAbsent: true }): ReturnType<ObjectStore["put"]>;
}
export type LibraryAssetStoreOptions = {
  readonly store: ObjectStore | { readonly blobs: LibraryBlobStore };
  readonly publicBlobUrlPrefix?: string;
  readonly blobLimits?: { readonly account: number; readonly total: number };
  /** Additional check for a volume shared with other services. */
  readonly hasSpace?: (bytes: number) => Promise<boolean>;
} & (
  | { readonly repo: LibraryAssetRepository; readonly claims?: undefined }
  | { readonly repo: LibraryCatalog; readonly claims: LibraryBlobClaims }
);

export interface LibraryAssetStore {
  uploadBlob(input: LibraryBlobUploadInput): Promise<LibraryBlobUploadResult>;
  readBlob(sha256OrKey: string): Promise<LibraryBlobReadResult | null>;
  listVisualAssets(filter?: LibraryVisualAssetFilter): Promise<readonly StoredLibraryVisualAsset[]>;
  saveVisualAsset(input: SaveLibraryVisualAssetInput): Promise<StoredLibraryVisualAsset>;
  recordVisualAssetDownload(id: string): Promise<number | null>;
  listMaterials(filter?: LibraryMaterialFilter): Promise<readonly StoredLibraryMaterial[]>;
  saveMaterial(input: SaveLibraryMaterialInput): Promise<StoredLibraryMaterial>;
  recordMaterialDownload(id: string): Promise<number | null>;
  handleNodeRequest(req: IncomingMessage, res: ServerResponse, opts: LibraryNodeRequestOptions): Promise<boolean>;
}

export type LibraryBlobValidationResult =
  | { readonly ok: true; readonly normalizedContentType: string }
  | { readonly ok: false; readonly error: string };

/** Request refusal carrying an HTTP status code. */
export class LibraryValidationError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = "LibraryValidationError";
    this.statusCode = statusCode;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isLibraryScope(value: unknown): value is LibraryScope {
  return typeof value === "string" && (LIBRARY_SCOPES as readonly string[]).includes(value);
}

function isMaterialPattern(value: unknown): value is MaterialPattern {
  return typeof value === "string" && (MATERIAL_PATTERNS as readonly string[]).includes(value);
}

function normalizeMimeType(raw: string): string {
  const base = raw.split(";")[0]?.trim().toLowerCase() ?? "";
  if (base === "image/jpg") return "image/jpeg";
  return base;
}

function inferContentTypeFromFilename(filename?: string): string | null {
  if (!filename) return null;
  const lower = filename.trim().toLowerCase();
  if (lower.endsWith(".glb")) return "model/gltf-binary";
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".webp")) return "image/webp";
  return null;
}

function extensionForContentType(normalizedContentType: string): string {
  switch (normalizedContentType) {
    case "model/gltf-binary":
      return "glb";
    case "image/png":
      return "png";
    case "image/jpeg":
      return "jpg";
    case "image/webp":
      return "webp";
    default:
      throw new LibraryValidationError(`Unsupported library blob content type "${normalizedContentType}".`);
  }
}

function contentTypeForExtension(ext: string): string | null {
  switch (ext.toLowerCase()) {
    case "glb":
      return "model/gltf-binary";
    case "png":
      return "image/png";
    case "jpg":
    case "jpeg":
      return "image/jpeg";
    case "webp":
      return "image/webp";
    default:
      return null;
  }
}

/**
 * Validates binary header magic bytes and size caps for library blob uploads.
 *
 * - `.glb` (`model/gltf-binary`): ASCII `glTF` magic (`0x67 0x6C 0x54 0x46`), <= 16 MiB
 * - PNG (`image/png`): `0x89 0x50 0x4E 0x47`, <= 8 MiB
 * - JPEG (`image/jpeg`): `0xFF 0xD8 0xFF`, <= 8 MiB
 * - WebP (`image/webp`): `RIFF....WEBP`, <= 8 MiB
 */
export function validateLibraryBlobUpload(bytes: Uint8Array, contentType: string): LibraryBlobValidationResult {
  const normalized = normalizeMimeType(contentType);
  if (bytes.byteLength === 0) {
    return { ok: false, error: "Blob upload is empty." };
  }

  if (normalized === "model/gltf-binary") {
    if (bytes.byteLength > MAX_GLB_UPLOAD_BYTES) {
      return {
        ok: false,
        error: `GLB upload exceeds maximum size of ${MAX_GLB_UPLOAD_BYTES} bytes (got ${bytes.byteLength}).`,
      };
    }
    const isGlb =
      bytes.byteLength >= 4 &&
      bytes[0] === 0x67 &&
      bytes[1] === 0x6c &&
      bytes[2] === 0x54 &&
      bytes[3] === 0x46;
    if (!isGlb) {
      return { ok: false, error: "Invalid GLB file: missing ASCII glTF magic header." };
    }
    return { ok: true, normalizedContentType: normalized };
  }

  if (normalized === "image/png") {
    if (bytes.byteLength > MAX_TEXTURE_UPLOAD_BYTES) {
      return {
        ok: false,
        error: `Texture upload exceeds maximum size of ${MAX_TEXTURE_UPLOAD_BYTES} bytes (got ${bytes.byteLength}).`,
      };
    }
    const isPng =
      bytes.byteLength >= 4 &&
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47;
    if (!isPng) {
      return { ok: false, error: "Invalid PNG texture: missing PNG magic header." };
    }
    return { ok: true, normalizedContentType: normalized };
  }

  if (normalized === "image/jpeg") {
    if (bytes.byteLength > MAX_TEXTURE_UPLOAD_BYTES) {
      return {
        ok: false,
        error: `Texture upload exceeds maximum size of ${MAX_TEXTURE_UPLOAD_BYTES} bytes (got ${bytes.byteLength}).`,
      };
    }
    const isJpeg = bytes.byteLength >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    if (!isJpeg) {
      return { ok: false, error: "Invalid JPEG texture: missing JPEG SOI magic header." };
    }
    return { ok: true, normalizedContentType: normalized };
  }

  if (normalized === "image/webp") {
    if (bytes.byteLength > MAX_TEXTURE_UPLOAD_BYTES) {
      return {
        ok: false,
        error: `Texture upload exceeds maximum size of ${MAX_TEXTURE_UPLOAD_BYTES} bytes (got ${bytes.byteLength}).`,
      };
    }
    const isWebp =
      bytes.byteLength >= 12 &&
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50;
    if (!isWebp) {
      return { ok: false, error: "Invalid WebP texture: missing RIFF/WEBP magic header." };
    }
    return { ok: true, normalizedContentType: normalized };
  }

  return {
    ok: false,
    error: `Unsupported library blob content type "${contentType}". Expected model/gltf-binary, image/png, image/jpeg, or image/webp.`,
  };
}

/** Projects a stored visual asset record into the kernel `VisualAssetDef` contract. */
export function toVisualAssetDef(asset: StoredLibraryVisualAsset): VisualAssetDef {
  const meta = asset.metadata;
  const format = meta.format === "glb" || meta.format === "gltf" ? meta.format : undefined;
  const catalogKind = typeof meta.catalogKind === "string" ? (meta.catalogKind as VisualAssetCatalogKind) : undefined;
  const description = typeof meta.description === "string" ? meta.description : undefined;
  const scale = typeof meta.scale === "number" ? meta.scale : undefined;
  const rotationDeg = typeof meta.rotationDeg === "number" ? meta.rotationDeg : undefined;
  const offsetMm = Array.isArray(meta.offsetMm)
    ? (meta.offsetMm as unknown as readonly [number, number, number])
    : undefined;
  const boundsMm = isRecord(meta.boundsMm) ? (meta.boundsMm as unknown as VisualAssetBoundsMm) : undefined;
  const previewColor = typeof meta.previewColor === "string" ? meta.previewColor : undefined;
  const thumbnailUri = typeof meta.thumbnailUri === "string" ? meta.thumbnailUri : undefined;
  const materialIds = Array.isArray(meta.materialIds)
    ? meta.materialIds.filter((x): x is string => typeof x === "string")
    : undefined;
  const featured = typeof meta.featured === "boolean" ? meta.featured : undefined;

  return {
    id: asset.id,
    name: asset.name,
    domain: asset.domain,
    category: asset.category,
    ...(catalogKind !== undefined ? { catalogKind } : {}),
    ...(description !== undefined ? { description } : {}),
    tags: asset.tags,
    uri: asset.uri,
    ...(format !== undefined ? { format } : {}),
    ...(scale !== undefined ? { scale } : {}),
    ...(offsetMm !== undefined ? { offsetMm } : {}),
    ...(rotationDeg !== undefined ? { rotationDeg } : {}),
    ...(boundsMm !== undefined ? { boundsMm } : {}),
    ...(previewColor !== undefined ? { previewColor } : {}),
    ...(thumbnailUri !== undefined ? { thumbnailUri } : {}),
    ...(materialIds !== undefined ? { materialIds } : {}),
    ...(featured !== undefined ? { featured } : {}),
    license: asset.license,
    ...(asset.author !== null ? { author: asset.author } : {}),
    source: asset.scope,
    downloadCount: asset.downloadCount,
  };
}

/** Projects a stored material record into the kernel `MaterialDef` contract. */
export function toMaterialDef(material: StoredLibraryMaterial): MaterialDef {
  const meta = material.metadata;
  const num = (key: string): number | undefined => (typeof meta[key] === "number" ? (meta[key] as number) : undefined);
  const str = (key: string): string | undefined => (typeof meta[key] === "string" ? (meta[key] as string) : undefined);
  const ripples = MATERIAL_RIPPLES.find((r) => r === meta.ripples);
  const planCutFill =
    typeof meta.planCutFill === "string" || typeof meta.planCutFill === "number" ? meta.planCutFill : undefined;
  const planCutHatch = typeof meta.planCutHatch === "string" ? (meta.planCutHatch as MaterialCutHatch) : undefined;
  const surfaceHatch = typeof meta.surfaceHatch === "string" ? (meta.surfaceHatch as MaterialSurfaceHatch) : undefined;
  const textures = isRecord(meta.textures) ? (meta.textures as unknown as MaterialTextureMaps) : undefined;

  return {
    id: material.id,
    name: material.name,
    category: material.category,
    color: material.baseColor,
    roughness: material.roughness,
    metalness: material.metalness,
    pattern: material.pattern,
    ...(ripples !== undefined ? { ripples } : {}),
    ...(typeof meta.supportsPlacement === "boolean" ? { supportsPlacement: meta.supportsPlacement } : {}),
    ...(typeof meta.planarReflection === "boolean" ? { planarReflection: meta.planarReflection } : {}),
    ...(num("planarReflectionOpacity") !== undefined ? { planarReflectionOpacity: num("planarReflectionOpacity") } : {}),
    ...(meta.displayColorOnly === true ? { displayColorOnly: true as const } : {}),
    ...(num("opacity") !== undefined ? { opacity: num("opacity") } : {}),
    ...(planCutFill !== undefined ? { planCutFill } : {}),
    ...(planCutHatch !== undefined ? { planCutHatch } : {}),
    ...(surfaceHatch !== undefined ? { surfaceHatch } : {}),
    ...(num("thermalConductivityWPerMK") !== undefined
      ? { thermalConductivityWPerMK: num("thermalConductivityWPerMK") }
      : {}),
    ...(num("densityKgPerM3") !== undefined ? { densityKgPerM3: num("densityKgPerM3") } : {}),
    ...(num("specificHeatJPerKgK") !== undefined ? { specificHeatJPerKgK: num("specificHeatJPerKgK") } : {}),
    ...(num("shgc") !== undefined ? { shgc: num("shgc") } : {}),
    ...(num("reflectance") !== undefined ? { reflectance: num("reflectance") } : {}),
    ...(num("solarReflectance") !== undefined ? { solarReflectance: num("solarReflectance") } : {}),
    ...(num("thermalEmittance") !== undefined ? { thermalEmittance: num("thermalEmittance") } : {}),
    ...(num("visibleTransmittance") !== undefined ? { visibleTransmittance: num("visibleTransmittance") } : {}),
    ...(num("clearcoat") !== undefined ? { clearcoat: num("clearcoat") } : {}),
    ...(num("clearcoatRoughness") !== undefined ? { clearcoatRoughness: num("clearcoatRoughness") } : {}),
    ...(num("ior") !== undefined ? { ior: num("ior") } : {}),
    ...(num("transmission") !== undefined ? { transmission: num("transmission") } : {}),
    ...(num("sheen") !== undefined ? { sheen: num("sheen") } : {}),
    ...(str("sheenColor") !== undefined ? { sheenColor: str("sheenColor") } : {}),
    ...(str("emissive") !== undefined ? { emissive: str("emissive") } : {}),
    ...(num("emissiveIntensity") !== undefined ? { emissiveIntensity: num("emissiveIntensity") } : {}),
    ...(textures !== undefined ? { textures } : {}),
  };
}

/** A row as the API lists it: what is stored, plus the definition the editor draws from it (`color`, `format`, `textures`, …). */
const visualAssetView = (asset: StoredLibraryVisualAsset) => ({ ...asset, ...toVisualAssetDef(asset) });
const materialView = (material: StoredLibraryMaterial) => ({ ...material, ...toMaterialDef(material) });

/** Fields a row has a column for, or that the server decides. The rest of a definition goes in `metadata`. */
const ROW_FIELDS = new Set([
  "id", "scope", "ownerUserId", "teamId", "name", "category", "tags", "license", "author", "metadata", "downloadCount", "createdAt", "updatedAt",
  "domain", "blobSha256", "uri", "source", "baseColor", "color", "pattern", "roughness", "metalness",
]);

/**
 * The definition in a `{ scope, material }` or `{ scope, asset }` body, which
 * the editor's Library panel sends and the dev server also takes, as the
 * fields of the flat form. Null for a flat body: "Save to my library" sends
 * both, and its fields at the top count.
 */
function wrappedDefinition(body: Record<string, unknown>, kind: "asset" | "material"): Record<string, unknown> | null {
  const definition = body[kind];
  if (body.name !== undefined || !isRecord(definition)) return null;
  const extra = Object.entries(definition).filter(([key]) => !ROW_FIELDS.has(key));
  return {
    ...definition,
    // A row read back holds both names for its color. `color` is the definition's own.
    baseColor: definition.color ?? definition.baseColor,
    blobSha256: body.blobSha256 ?? definition.blobSha256,
    metadata: { ...(isRecord(definition.metadata) ? definition.metadata : {}), ...Object.fromEntries(extra) },
  };
}

function normalizeTags(tags?: readonly string[]): readonly string[] {
  if (!tags || tags.length === 0) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags) {
    if (typeof raw !== "string") continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

function matchesScopeFilter(
  itemScope: LibraryScope,
  scopeFilter: LibraryScope | readonly LibraryScope[] | undefined,
): boolean {
  if (!scopeFilter) return true;
  if (typeof scopeFilter === "string") return itemScope === scopeFilter;
  return scopeFilter.length === 0 || scopeFilter.includes(itemScope);
}

function matchesViewer(
  item: { readonly scope: LibraryScope; readonly ownerUserId: string | null; readonly teamId: string | null },
  viewer: LibraryViewerContext | undefined,
): boolean {
  if (!viewer) return true;
  if (item.scope === "community") return true;
  if (item.scope === "firm") {
    return !!viewer.teamId && item.teamId === viewer.teamId;
  }
  return viewer.userId != null && item.ownerUserId === viewer.userId;
}

export function filterVisualAssets(
  items: Iterable<StoredLibraryVisualAsset>,
  filter?: LibraryVisualAssetFilter,
): readonly StoredLibraryVisualAsset[] {
  const domainNeedle = filter?.domain?.trim().toLowerCase();
  const categoryNeedle = filter?.category?.trim().toLowerCase();
  const tagNeedle = filter?.tag?.trim().toLowerCase();
  const queryNeedle = filter?.query?.trim().toLowerCase();
  const out: StoredLibraryVisualAsset[] = [];

  for (const item of items) {
    if (!matchesScopeFilter(item.scope, filter?.scope)) continue;
    if (!matchesViewer(item, filter?.viewer)) continue;
    if (filter?.ownerUserId !== undefined && item.ownerUserId !== filter.ownerUserId) continue;
    if (filter?.teamId !== undefined && item.teamId !== filter.teamId) continue;
    if (domainNeedle && item.domain.toLowerCase() !== domainNeedle) continue;
    if (categoryNeedle && item.category.toLowerCase() !== categoryNeedle) continue;
    if (tagNeedle && !item.tags.some((t) => t.toLowerCase() === tagNeedle)) continue;
    if (queryNeedle) {
      const haystack = `${item.id} ${item.name} ${item.domain} ${item.category} ${item.tags.join(" ")} ${item.author ?? ""}`.toLowerCase();
      if (!haystack.includes(queryNeedle)) continue;
    }
    out.push(item);
  }

  out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));
  if (filter?.limit !== undefined && filter.limit >= 0) {
    return out.slice(0, filter.limit);
  }
  return out;
}

export function filterMaterials(
  items: Iterable<StoredLibraryMaterial>,
  filter?: LibraryMaterialFilter,
): readonly StoredLibraryMaterial[] {
  const categoryNeedle = filter?.category?.trim().toLowerCase();
  const tagNeedle = filter?.tag?.trim().toLowerCase();
  const queryNeedle = filter?.query?.trim().toLowerCase();
  const out: StoredLibraryMaterial[] = [];

  for (const item of items) {
    if (!matchesScopeFilter(item.scope, filter?.scope)) continue;
    if (!matchesViewer(item, filter?.viewer)) continue;
    if (filter?.ownerUserId !== undefined && item.ownerUserId !== filter.ownerUserId) continue;
    if (filter?.teamId !== undefined && item.teamId !== filter.teamId) continue;
    if (categoryNeedle && item.category.toLowerCase() !== categoryNeedle) continue;
    if (filter?.pattern !== undefined && item.pattern !== filter.pattern) continue;
    if (tagNeedle && !item.tags.some((t) => t.toLowerCase() === tagNeedle)) continue;
    if (queryNeedle) {
      const haystack = `${item.id} ${item.name} ${item.category} ${item.pattern} ${item.tags.join(" ")} ${item.author ?? ""}`.toLowerCase();
      if (!haystack.includes(queryNeedle)) continue;
    }
    out.push(item);
  }

  out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));
  if (filter?.limit !== undefined && filter.limit >= 0) {
    return out.slice(0, filter.limit);
  }
  return out;
}

interface RepositorySnapshot {
  readonly version: 1;
  readonly blobs: readonly StoredLibraryBlob[];
  readonly visualAssets: readonly StoredLibraryVisualAsset[];
  readonly materials: readonly StoredLibraryMaterial[];
}

// Compare the exact immutable snapshot read by the caller, including a
// missing row for creates. No await between comparison and replacement.
function replaceRow<T extends StoredLibraryVisualAsset | StoredLibraryMaterial>(
  rows: Map<string, T>, row: T, previous: T | null,
): void {
  if ((rows.get(row.id) ?? null) !== previous) {
    throw new LibraryValidationError("Library entry changed. Reload and try again.", 409);
  }
  if (previous && (row.ownerUserId !== previous.ownerUserId || row.scope !== previous.scope ||
      (row.scope === "firm" && row.teamId !== previous.teamId))) {
    throw new LibraryValidationError("Cannot change library ownership or scope.", 403);
  }
  rows.set(row.id, row);
}

// Include a minimum charge for small files, their inodes and index entries.
const blobCharge = (bytes: number) => Math.max(bytes, 64 * 1024);

class MemoryState {
  private totalBytes = 0;
  private readonly userBytes = new Map<string | null, number>();

  blobUsage(userId: string | null) {
    return { account: this.userBytes.get(userId) ?? 0, total: this.totalBytes };
  }

  indexBlob(blob: StoredLibraryBlob): void {
    const charge = blobCharge(blob.sizeBytes);
    this.userBytes.set(blob.uploadedBy, this.blobUsage(blob.uploadedBy).account + charge);
    this.totalBytes += charge;
    this.blobs.set(blob.sha256, blob);
    this.blobsByKey.set(blob.storageKey, blob);
  }

  readonly blobs = new Map<string, StoredLibraryBlob>();
  readonly blobsByKey = new Map<string, StoredLibraryBlob>();
  readonly visualAssets = new Map<string, StoredLibraryVisualAsset>();
  readonly materials = new Map<string, StoredLibraryMaterial>();

  load(snapshot: RepositorySnapshot): void {
    this.totalBytes = 0;
    this.userBytes.clear();
    this.blobs.clear();
    this.blobsByKey.clear();
    this.visualAssets.clear();
    this.materials.clear();
    for (const blob of snapshot.blobs) {
      this.indexBlob(blob);
    }
    for (const asset of snapshot.visualAssets) {
      this.visualAssets.set(asset.id, asset);
    }
    for (const material of snapshot.materials) {
      this.materials.set(material.id, material);
    }
  }

  snapshot(): RepositorySnapshot {
    return {
      version: 1,
      blobs: [...this.blobs.values()],
      visualAssets: [...this.visualAssets.values()],
      materials: [...this.materials.values()],
    };
  }
}

/** Creates an in-memory library metadata repository (ideal for tests and ephemeral runs). */
export function createInMemoryLibraryAssetRepository(): LibraryAssetRepository {
  const state = new MemoryState();
  return {
    async blobUsage(userId) {
      return state.blobUsage(userId);
    },
    async getBlob(sha256) {
      return state.blobs.get(sha256.toLowerCase()) ?? null;
    },
    async getBlobByStorageKey(storageKey) {
      return state.blobsByKey.get(storageKey) ?? null;
    },
    async saveBlob(blob) {
      const existing = state.blobs.get(blob.sha256);
      if (existing) return existing;
      state.indexBlob(blob);
      return blob;
    },
    async getVisualAsset(id) {
      return state.visualAssets.get(id) ?? null;
    },
    async listVisualAssets(filter) {
      return filterVisualAssets(state.visualAssets.values(), filter);
    },
    async saveVisualAsset(asset, previous) {
      replaceRow(state.visualAssets, asset, previous);
      return asset;
    },
    async incrementVisualAssetDownload(id) {
      const existing = state.visualAssets.get(id);
      if (!existing) return null;
      const nextCount = existing.downloadCount + 1;
      state.visualAssets.set(id, {
        ...existing,
        downloadCount: nextCount,
        updatedAt: new Date().toISOString(),
      });
      return nextCount;
    },
    async getMaterial(id) {
      return state.materials.get(id) ?? null;
    },
    async listMaterials(filter) {
      return filterMaterials(state.materials.values(), filter);
    },
    async saveMaterial(material, previous) {
      replaceRow(state.materials, material, previous);
      return material;
    },
    async incrementMaterialDownload(id) {
      const existing = state.materials.get(id);
      if (!existing) return null;
      const nextCount = existing.downloadCount + 1;
      state.materials.set(id, {
        ...existing,
        downloadCount: nextCount,
        updatedAt: new Date().toISOString(),
      });
      return nextCount;
    },
  };
}

function isEnoent(err: unknown): boolean {
  return typeof err === "object" && err !== null && "code" in err && err.code === "ENOENT";
}

function parseRepositorySnapshot(raw: unknown): RepositorySnapshot {
  if (!isRecord(raw)) {
    return { version: 1, blobs: [], visualAssets: [], materials: [] };
  }
  const blobs = Array.isArray(raw.blobs) ? (raw.blobs as StoredLibraryBlob[]) : [];
  const visualAssets = Array.isArray(raw.visualAssets) ? (raw.visualAssets as StoredLibraryVisualAsset[]) : [];
  const materials = Array.isArray(raw.materials) ? (raw.materials as StoredLibraryMaterial[]) : [];
  return { version: 1, blobs, visualAssets, materials };
}

/**
 * Creates a JSON-file-backed library metadata repository that persists blobs,
 * visual assets, materials, and download counters across server restarts without
 * requiring Postgres. Writes are serialized and atomically renamed into place.
 */
export function createJsonFileLibraryAssetRepository(filePath: string): LibraryAssetRepository {
  const resolved = path.resolve(filePath);
  const state = new MemoryState();
  let loadPromise: Promise<void> | null = null;
  let writeQueue: Promise<void> = Promise.resolve();

  function ensureLoaded(): Promise<void> {
    if (!loadPromise) {
      loadPromise = (async () => {
        try {
          const text = await readFile(resolved, "utf8");
          const parsed: unknown = JSON.parse(text);
          state.load(parseRepositorySnapshot(parsed));
        } catch (err) {
          if (!isEnoent(err)) throw err;
        }
      })();
    }
    return loadPromise;
  }

  function persist(): Promise<void> {
    const task = writeQueue.then(async () => {
      const dir = path.dirname(resolved);
      await mkdir(dir, { recursive: true });
      const tmp = path.join(dir, `.${path.basename(resolved)}.${randomUUID()}.tmp`);
      const serialized = `${JSON.stringify(state.snapshot(), null, 2)}\n`;
      await writeFile(tmp, serialized, "utf8");
      await rename(tmp, resolved);
    });
    writeQueue = task.catch(() => undefined);
    return task;
  }

  return {
    async blobUsage(userId) {
      await ensureLoaded();
      return state.blobUsage(userId);
    },
    async getBlob(sha256) {
      await ensureLoaded();
      return state.blobs.get(sha256.toLowerCase()) ?? null;
    },
    async getBlobByStorageKey(storageKey) {
      await ensureLoaded();
      return state.blobsByKey.get(storageKey) ?? null;
    },
    async saveBlob(blob) {
      await ensureLoaded();
      const existing = state.blobs.get(blob.sha256);
      if (existing) return existing;
      state.indexBlob(blob);
      await persist();
      return blob;
    },
    async getVisualAsset(id) {
      await ensureLoaded();
      return state.visualAssets.get(id) ?? null;
    },
    async listVisualAssets(filter) {
      await ensureLoaded();
      return filterVisualAssets(state.visualAssets.values(), filter);
    },
    async saveVisualAsset(asset, previous) {
      await ensureLoaded();
      replaceRow(state.visualAssets, asset, previous);
      await persist();
      return asset;
    },
    async incrementVisualAssetDownload(id) {
      await ensureLoaded();
      const existing = state.visualAssets.get(id);
      if (!existing) return null;
      const nextCount = existing.downloadCount + 1;
      state.visualAssets.set(id, {
        ...existing,
        downloadCount: nextCount,
        updatedAt: new Date().toISOString(),
      });
      await persist();
      return nextCount;
    },
    async getMaterial(id) {
      await ensureLoaded();
      return state.materials.get(id) ?? null;
    },
    async listMaterials(filter) {
      await ensureLoaded();
      return filterMaterials(state.materials.values(), filter);
    },
    async saveMaterial(material, previous) {
      await ensureLoaded();
      replaceRow(state.materials, material, previous);
      await persist();
      return material;
    },
    async incrementMaterialDownload(id) {
      await ensureLoaded();
      const existing = state.materials.get(id);
      if (!existing) return null;
      const nextCount = existing.downloadCount + 1;
      state.materials.set(id, {
        ...existing,
        downloadCount: nextCount,
        updatedAt: new Date().toISOString(),
      });
      await persist();
      return nextCount;
    },
  };
}

function safeDecode(segment: string): string | null {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

async function readRequestBytes(req: IncomingMessage, maxBytes: number): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = typeof chunk === "string" ? new TextEncoder().encode(chunk) : new Uint8Array(chunk as Uint8Array);
    total += buf.byteLength;
    if (total > maxBytes) {
      throw new LibraryValidationError(`Request body exceeds maximum allowed size of ${maxBytes} bytes.`, 413);
    }
    chunks.push(buf);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

async function readJsonBody(req: IncomingMessage, maxBytes = MAX_JSON_BODY_BYTES): Promise<Record<string, unknown>> {
  const bytes = await readRequestBytes(req, maxBytes);
  if (bytes.byteLength === 0) {
    throw new LibraryValidationError("Expected a JSON request body.");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new LibraryValidationError("Invalid JSON request body.");
  }
  if (!isRecord(parsed)) {
    throw new LibraryValidationError("JSON request body must be an object.");
  }
  return parsed;
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = Buffer.from(JSON.stringify(payload), "utf8");
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": String(body.byteLength),
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  res.end(body);
}

function parseScopesParam(raw: string | null): LibraryScope | readonly LibraryScope[] | undefined {
  if (!raw || raw.trim() === "") return undefined;
  const parts = raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length === 0) return undefined;
  const valid: LibraryScope[] = [];
  for (const part of parts) {
    if (!isLibraryScope(part)) {
      throw new LibraryValidationError(`Invalid scope "${part}". Expected personal, firm, or community.`);
    }
    valid.push(part);
  }
  return valid.length === 1 ? valid[0] : valid;
}

function parseLimitParam(raw: string | null): number | undefined {
  if (!raw || raw.trim() === "") return undefined;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0 || n > 1000) {
    throw new LibraryValidationError(`Invalid limit "${raw}". Expected an integer between 0 and 1000.`);
  }
  return n;
}

/**
 * Creates a hosted/local library asset & material store backed by an
 * `ObjectStore` (content-addressed under `library/blobs/<sha256>.<ext>`) and a
 * `LibraryAssetRepository`.
 */
export function createLibraryAssetStore(opts: LibraryAssetStoreOptions): LibraryAssetStore {
  const blobFolderKey = valueOrThrow(parseObjectKey(BLOB_FOLDER_PREFIX));
  const blobStore: LibraryBlobStore = "blobs" in opts.store ? opts.store.blobs : scopedObjectStore(opts.store, blobFolderKey);
  const blobUrlPrefix = (opts.publicBlobUrlPrefix ?? "/api/library/blobs").replace(/\/+$/, "");

  const urlForStorageKey = (storageKey: string): string => {
    const fileName = storageKey.startsWith(`${BLOB_FOLDER_PREFIX}/`)
      ? storageKey.slice(BLOB_FOLDER_PREFIX.length + 1)
      : path.posix.basename(storageKey);
    return `${blobUrlPrefix}/${fileName}`;
  };

  // The JSON store has a single writer. Serialize admission through persistence
  // so competing uploads cannot both spend the last available bytes.
  const limits = opts.blobLimits ?? { account: 128 * 1024 ** 2, total: 1024 ** 3 };
  let uploads = Promise.resolve();
  let receiving = 0;
  function uploadBlob(input: LibraryBlobUploadInput): Promise<LibraryBlobUploadResult> {
    const result = uploads.then(() => storeBlob(input));
    uploads = result.then(() => undefined, () => undefined);
    return result;
  }

  async function storeBlob(input: LibraryBlobUploadInput): Promise<LibraryBlobUploadResult> {
    const rawContentType = input.contentType?.trim() || inferContentTypeFromFilename(input.filename) || "";
    const validation = validateLibraryBlobUpload(input.bytes, rawContentType);
    if (!validation.ok) {
      const status = validation.error.includes("exceeds maximum size") ? 413 : 400;
      throw new LibraryValidationError(validation.error, status);
    }

    const sha256 = createHash("sha256").update(input.bytes).digest("hex");
    const ext = extensionForContentType(validation.normalizedContentType);
    const relativeKey = `${sha256}.${ext}`;
    const storageKey = `${BLOB_FOLDER_PREFIX}/${relativeKey}`;

    if (opts.claims) {
      const uploadedBy = input.uploadedBy;
      if (!uploadedBy) throw new LibraryValidationError("Sign in to upload.", 403);
      const blob = { sha256, storageKey, uploadedBy, sizeBytes: input.bytes.byteLength,
        createdAt: new Date().toISOString(), contentType: validation.normalizedContentType };
      const accepted = await opts.claims.claimBlob(uploadedBy, blob, async () => {
        valueOrThrow(await blobStore.put(relativeKey, input.bytes, { contentType: blob.contentType, ifAbsent: true }));
      });
      if (!accepted) throw new LibraryValidationError("Not enough space or this upload is still pending.", 409);
      // Never return another uploader's identity, timestamp or deduplication status.
      return { blob, url: urlForStorageKey(storageKey), deduplicated: false };
    }
    const existing = await opts.repo.getBlob(sha256);
    if (existing) {
      return {
        blob: existing,
        url: urlForStorageKey(existing.storageKey),
        deduplicated: true,
      };
    }

    const charge = blobCharge(input.bytes.byteLength);
    const usage = await opts.repo.blobUsage(input.uploadedBy ?? null);
    if (usage.account + charge > limits.account) {
      throw new LibraryValidationError("Account library storage limit reached.", 413);
    }
    if (usage.total + charge > limits.total || (opts.hasSpace && !await opts.hasSpace(charge))) {
      throw new LibraryValidationError("Library storage is full.", 507);
    }

    const putResult = valueOrThrow(
      await blobStore.put(relativeKey, input.bytes, {
        contentType: validation.normalizedContentType,
        ifAbsent: true,
      }),
    );

    const saved = await opts.repo.saveBlob({
      sha256,
      storageKey,
      contentType: validation.normalizedContentType,
      sizeBytes: input.bytes.byteLength,
      uploadedBy: input.uploadedBy ?? null,
      createdAt: new Date().toISOString(),
    });

    return {
      blob: saved,
      url: urlForStorageKey(saved.storageKey),
      deduplicated: putResult.existed,
    };
  }

  async function readBlob(sha256OrKey: string): Promise<LibraryBlobReadResult | null> {
    const trimmed = sha256OrKey.trim();
    if (!trimmed) return null;

    const lower = trimmed.toLowerCase();
    if (SHA256_RE.test(lower)) {
      const record = await opts.repo.getBlob(lower);
      if (record) {
        const relKey = record.storageKey.startsWith(`${BLOB_FOLDER_PREFIX}/`)
          ? record.storageKey.slice(BLOB_FOLDER_PREFIX.length + 1)
          : record.storageKey;
        if (!isObjectKey(relKey) || relKey.includes("/")) return null;
        const stored = valueOrThrow(await blobStore.get(relKey));
        if (!stored) return null;
        const bytes = await readAll(stored.body);
        return {
          bytes,
          contentType: record.contentType,
          sizeBytes: bytes.byteLength,
          sha256: record.sha256,
          storageKey: record.storageKey,
        };
      }
      // Fallback probe when bytes were written directly to ObjectStore without a repo row.
      for (const ext of ["glb", "png", "jpg", "webp"] as const) {
        const relKey = `${lower}.${ext}`;
        const stored = valueOrThrow(await blobStore.get(relKey));
        if (!stored) continue;
        const bytes = await readAll(stored.body);
        return {
          bytes,
          contentType: stored.info.contentType ?? contentTypeForExtension(ext) ?? "application/octet-stream",
          sizeBytes: bytes.byteLength,
          sha256: lower,
          storageKey: `${BLOB_FOLDER_PREFIX}/${relKey}`,
        };
      }
      return null;
    }

    const relKey = trimmed.startsWith(`${BLOB_FOLDER_PREFIX}/`)
      ? trimmed.slice(BLOB_FOLDER_PREFIX.length + 1)
      : trimmed;
    if (!isObjectKey(relKey) || relKey.includes("/")) return null;
    const match = BLOB_FILENAME_RE.exec(relKey);
    if (!match?.[1] || !match[2]) return null;

    const sha256 = match[1].toLowerCase();
    const ext = match[2].toLowerCase();
    const canonicalRelKey = `${sha256}.${ext}`;
    const storageKey = `${BLOB_FOLDER_PREFIX}/${canonicalRelKey}`;

    const stored = valueOrThrow(await blobStore.get(canonicalRelKey));
    if (!stored) return null;
    const bytes = await readAll(stored.body);
    const record = (await opts.repo.getBlobByStorageKey(storageKey)) ?? (await opts.repo.getBlob(sha256));
    const contentType =
      record?.contentType ?? stored.info.contentType ?? contentTypeForExtension(ext) ?? "application/octet-stream";

    return {
      bytes,
      contentType,
      sizeBytes: bytes.byteLength,
      sha256,
      storageKey,
    };
  }

  async function listVisualAssets(filter?: LibraryVisualAssetFilter): Promise<readonly StoredLibraryVisualAsset[]> {
    return opts.repo.listVisualAssets(filter);
  }

  // Trusted imports may assign stable IDs. HTTP creates always generate one, and
  // a "put" makes the row or replaces the person's own of the same name.
  type SaveMode = "internal" | "create" | "update" | "put";
  function checkSave(
    mode: SaveMode,
    existing: StoredLibraryVisualAsset | StoredLibraryMaterial | null,
    input: SaveLibraryVisualAssetInput | SaveLibraryMaterialInput,
  ): void {
    if (mode === "create" && existing) throw new LibraryValidationError("Library ID conflict.", 409);
    if (mode === "put" && !existing) return;
    if ((mode === "update" || mode === "put") && (!existing || existing.ownerUserId !== input.ownerUserId ||
      existing.scope !== input.scope || (existing.scope === "firm" && existing.teamId !== input.teamId))) {
      // Missing and inaccessible IDs are indistinguishable.
      throw new LibraryValidationError("Library entry not found.", 404);
    }
    if (mode === "put" && existing?.name !== input.name.trim()) {
      throw new LibraryValidationError("Library entry changed. Reload and try again.", 409);
    }
  }

  async function saveVisualAsset(input: SaveLibraryVisualAssetInput, mode: SaveMode = "internal"): Promise<StoredLibraryVisualAsset> {
    const scope = input.scope ?? "personal";
    if (!isLibraryScope(scope)) {
      throw new LibraryValidationError(`Invalid scope "${String(input.scope)}". Expected personal, firm, or community.`);
    }
    const name = typeof input.name === "string" ? input.name.trim() : "";
    if (!name) {
      throw new LibraryValidationError("Visual asset name is required.");
    }

    const id = input.id?.trim() || `asset-${randomUUID()}`;
    const existing = await opts.repo.getVisualAsset(id);
    checkSave(mode, existing, input);
    const domain = input.domain?.trim() || "general";
    const category = input.category?.trim() || "general";
    const license = input.license?.trim() || "Apache-2.0";
    const author = input.author?.trim() ? input.author.trim() : null;
    const blobSha256 = input.blobSha256?.trim() ? input.blobSha256.trim().toLowerCase() : null;
    if (blobSha256 !== null && !SHA256_RE.test(blobSha256)) {
      throw new LibraryValidationError("blobSha256 must be a 64-character lowercase hex SHA-256 digest.");
    }

    if (blobSha256 && opts.claims && (!input.ownerUserId || !await opts.claims.ownsBlob(input.ownerUserId, blobSha256))) {
      throw new LibraryValidationError("Blob not found.", 404);
    }
    let uri = input.uri?.trim() ?? "";
    if (!uri && blobSha256) {
      const blob = await opts.repo.getBlob(blobSha256);
      if (blob) uri = urlForStorageKey(blob.storageKey);
    }
    if (!uri) {
      throw new LibraryValidationError("Visual asset uri is required (or provide a stored blobSha256).");
    }

    const now = new Date().toISOString();
    const record: StoredLibraryVisualAsset = {
      id,
      scope,
      ownerUserId: input.ownerUserId ?? existing?.ownerUserId ?? null,
      teamId: scope === "firm" ? input.teamId ?? existing?.teamId ?? null : null,
      name,
      domain,
      category,
      tags: normalizeTags(input.tags),
      license,
      author,
      blobSha256,
      uri,
      metadata: input.metadata ? { ...input.metadata } : {},
      downloadCount: existing?.downloadCount ?? 0,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };

    const problems = visualAssetRowProblems([toVisualAssetDef(record)]);
    if (problems.length > 0) {
      throw new LibraryValidationError(problems[0]!);
    }

    return opts.repo.saveVisualAsset(record, existing);
  }

  async function recordVisualAssetDownload(id: string): Promise<number | null> {
    const trimmed = id.trim();
    if (!trimmed) return null;
    return opts.repo.incrementVisualAssetDownload(trimmed);
  }

  async function listMaterials(filter?: LibraryMaterialFilter): Promise<readonly StoredLibraryMaterial[]> {
    return opts.repo.listMaterials(filter);
  }

  async function saveMaterial(input: SaveLibraryMaterialInput, mode: SaveMode = "internal"): Promise<StoredLibraryMaterial> {
    const scope = input.scope ?? "personal";
    if (!isLibraryScope(scope)) {
      throw new LibraryValidationError(`Invalid scope "${String(input.scope)}". Expected personal, firm, or community.`);
    }
    const name = typeof input.name === "string" ? input.name.trim() : "";
    if (!name) {
      throw new LibraryValidationError("Material name is required.");
    }

    const baseColor = (input.baseColor ?? input.color ?? "").trim();
    const pattern = input.pattern ?? "solid";
    if (!isMaterialPattern(pattern)) {
      throw new LibraryValidationError(`Unknown material pattern "${String(input.pattern)}".`);
    }
    const roughness = input.roughness ?? 0.8;
    const metalness = input.metalness ?? 0;

    const id = input.id?.trim() || `mat-${randomUUID()}`;
    const existing = await opts.repo.getMaterial(id);
    checkSave(mode, existing, input);
    const category = input.category?.trim() || "general";
    const license = input.license?.trim() || "Apache-2.0";
    const author = input.author?.trim() ? input.author.trim() : null;
    const now = new Date().toISOString();

    const record: StoredLibraryMaterial = {
      id,
      scope,
      ownerUserId: input.ownerUserId ?? existing?.ownerUserId ?? null,
      teamId: scope === "firm" ? input.teamId ?? existing?.teamId ?? null : null,
      name,
      category,
      baseColor,
      pattern,
      roughness,
      metalness,
      tags: normalizeTags(input.tags),
      license,
      author,
      metadata: input.metadata ? { ...input.metadata } : {},
      downloadCount: existing?.downloadCount ?? 0,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };

    const problems = materialRowProblems([toMaterialDef(record)]);
    if (problems.length > 0) {
      throw new LibraryValidationError(problems[0]!);
    }

    return opts.repo.saveMaterial(record, existing);
  }

  async function recordMaterialDownload(id: string): Promise<number | null> {
    const trimmed = id.trim();
    if (!trimmed) return null;
    return opts.repo.incrementMaterialDownload(trimmed);
  }

  async function handleNodeRequest(
    req: IncomingMessage,
    res: ServerResponse,
    reqOpts: LibraryNodeRequestOptions,
  ): Promise<boolean> {
    const basePath = (reqOpts?.basePath ?? "/api/library").replace(/\/+$/, "");
    const rawUrl = req.url ?? "/";
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(rawUrl, "http://localhost");
    } catch {
      return false;
    }

    const pathname = parsedUrl.pathname;
    if (pathname !== basePath && !pathname.startsWith(`${basePath}/`)) {
      return false;
    }

    const subPath = pathname.slice(basePath.length);
    const method = (req.method ?? "GET").toUpperCase();
    if (!reqOpts?.actorUserId?.trim()) {
      sendJson(res, 401, { error: "Sign in to use the library." });
      return true;
    }
    const actor = reqOpts.actorUserId;
    const viewer = { userId: actor, teamId: reqOpts.actorTeamId ?? null };

    async function authorize(scope?: LibraryScope): Promise<void> {
      if (!reqOpts.authorizeWrite) throw new LibraryValidationError("Library writes are disabled.", 403);
      const auth = await reqOpts.authorizeWrite(req, scope);
      if (!auth.ok) throw new LibraryValidationError(auth.error, auth.status);
    }

    interface Identity { id?: string; scope: LibraryScope; ownerUserId: string; teamId: string | null }

    async function catalogWrite(body: Record<string, unknown>): Promise<Identity> {
      const scope = body.scope === undefined ? "personal" : body.scope;
      if (!isLibraryScope(scope)) throw new LibraryValidationError("Invalid library scope.");
      await authorize(scope);
      const teamId = scope === "firm" ? viewer.teamId : null;
      if ((scope === "firm" && !teamId?.trim()) ||
          (body.teamId !== undefined && body.teamId !== teamId) ||
          (body.ownerUserId !== undefined && body.ownerUserId !== actor)) {
        throw new LibraryValidationError("Invalid library owner or team.", 403);
      }
      if (body.id !== undefined && (typeof body.id !== "string" || !body.id.trim())) {
        throw new LibraryValidationError("Invalid library ID.");
      }
      return { id: body.id?.trim(), scope, ownerUserId: actor, teamId };
    }

    /**
     * Save a wrapped definition so that sending it again updates the same row.
     * The panel makes its IDs from names, so two people's "Oak" are both
     * `custom.oak`, and every name without a Latin letter is `custom.material`.
     * Row IDs are shared by all accounts, so the row gets one made from the
     * account and the name too. The panel's ID never picks a row by itself: to
     * change a row, send its ID at the top of the body.
     */
    async function putDefinition<T>(
      prefix: "asset" | "mat",
      definition: Record<string, unknown>,
      identity: Identity,
      find: (id: string) => Promise<StoredLibraryVisualAsset | StoredLibraryMaterial | null>,
      save: (id: string) => Promise<T>,
    ): Promise<T> {
      const { scope, ownerUserId, teamId } = identity;
      const sent = typeof definition.id === "string" ? definition.id.trim() : "";
      if (!sent) throw new LibraryValidationError("Invalid library ID.");
      const name = typeof definition.name === "string" ? definition.name.trim() : "";
      const saveRow = async (): Promise<T> => {
        for (let n = 0; ; n++) {
          const id = `${prefix}-${createHash("sha256").update(JSON.stringify([ownerUserId, scope, teamId, sent, name, n])).digest("hex")}`;
          const taken = await find(id);
          // A row renamed since then is another item now, so leave it alone.
          if (!taken || taken.name === name) return save(id);
        }
      };
      try {
        return await saveRow();
      } catch (err) {
        // A browser can send one save twice at the same moment. The later one then finds a row it didn't expect, as does one that meets a rename.
        if (!(err instanceof LibraryValidationError) || err.statusCode !== 409) throw err;
        return saveRow();
      }
    }

    try {
      // POST /api/library/blobs
      if (subPath === "/blobs") {
        if (method !== "POST") {
          sendJson(res, 405, { error: "Method not allowed." });
          return true;
        }
        await authorize();
        // Bound simultaneous request buffers, including base64 bodies.
        if (receiving >= 4) throw new LibraryValidationError("Library uploads are busy.", 429);
        receiving++;
        try {
          const headerType = typeof req.headers["content-type"] === "string" ? req.headers["content-type"] : "";
          const normalizedHeader = normalizeMimeType(headerType);
          let bytes: Uint8Array;
          let contentType: string;
          let filename: string | undefined;

          if (normalizedHeader === "application/json") {
            const body = await readJsonBody(req, MAX_BASE64_BLOB_JSON_BYTES);
            if (typeof body.dataBase64 !== "string" || body.dataBase64.trim() === "") {
              throw new LibraryValidationError("JSON blob upload requires a non-empty dataBase64 string.");
            }
            bytes = new Uint8Array(Buffer.from(body.dataBase64, "base64"));
            contentType = typeof body.contentType === "string" ? body.contentType : "";
            filename = typeof body.filename === "string" ? body.filename : undefined;
          } else {
            bytes = await readRequestBytes(req, MAX_GLB_UPLOAD_BYTES + 1);
            contentType = headerType;
            const xFile = req.headers["x-filename"];
            filename =
              typeof xFile === "string" && xFile.trim() !== ""
                ? xFile.trim()
                : parsedUrl.searchParams.get("filename") ?? undefined;
          }

          const uploaded = await uploadBlob({
            bytes,
            contentType,
            filename,
            uploadedBy: actor,
          });
          // The dev server gives the hash here too, and the Library panel reads it from here.
          sendJson(res, uploaded.deduplicated ? 200 : 201, { ...uploaded, sha256: uploaded.blob.sha256 });
        } finally {
          receiving--;
        }
        return true;
      }

      // GET / HEAD /api/library/blobs/:key
      if (subPath.startsWith("/blobs/")) {
        const rawSegment = subPath.slice("/blobs/".length);
        if (!rawSegment || rawSegment.includes("/")) {
          sendJson(res, 404, { error: "Blob not found." });
          return true;
        }
        if (method !== "GET" && method !== "HEAD") {
          sendJson(res, 405, { error: "Method not allowed." });
          return true;
        }
        const decoded = safeDecode(rawSegment);
        if (!decoded) {
          sendJson(res, 400, { error: "Invalid blob key." });
          return true;
        }
        if (opts.claims) {
          const hash = SHA256_RE.test(decoded) ? decoded : BLOB_FILENAME_RE.exec(decoded)?.[1];
          if (!hash || !await opts.claims.ownsBlob(actor, hash)) {
            sendJson(res, 404, { error: "Blob not found." });
            return true;
          }
        }
        const blob = await readBlob(decoded);
        if (!blob) {
          sendJson(res, 404, { error: "Blob not found." });
          return true;
        }
        res.writeHead(200, {
          "content-type": blob.contentType,
          "content-length": String(blob.sizeBytes),
          "cache-control": opts.claims ? "private, no-store" : "public, max-age=31536000, immutable",
          etag: `"${blob.sha256}"`,
          "x-content-type-options": "nosniff",
        });
        if (method === "HEAD") {
          res.end();
        } else {
          res.end(Buffer.from(blob.bytes.buffer, blob.bytes.byteOffset, blob.bytes.byteLength));
        }
        return true;
      }

      // GET / POST /api/library/assets
      if (subPath === "/assets") {
        if (method === "GET") {
          const sp = parsedUrl.searchParams;
          const assets = await listVisualAssets({
            scope: parseScopesParam(sp.get("scope")),
            domain: sp.get("domain") ?? undefined,
            category: sp.get("category") ?? undefined,
            tag: sp.get("tag") ?? undefined,
            query: sp.get("query") ?? sp.get("q") ?? undefined,
            ownerUserId: sp.get("ownerUserId") ?? undefined,
            teamId: sp.get("teamId") ?? undefined,
            limit: parseLimitParam(sp.get("limit")),
            viewer,
          });
          sendJson(res, 200, { assets: assets.map(visualAssetView) });
          return true;
        }
        if (method === "POST") {
          const body = await readJsonBody(req);
          const identity = await catalogWrite(body);
          const definition = wrappedDefinition(body, "asset");
          const fields = definition ?? body;
          const input = {
            ...identity,
            name: typeof fields.name === "string" ? fields.name : "",
            domain: typeof fields.domain === "string" ? fields.domain : undefined,
            category: typeof fields.category === "string" ? fields.category : undefined,
            tags: Array.isArray(fields.tags) ? fields.tags.filter((x): x is string => typeof x === "string") : undefined,
            license: typeof fields.license === "string" ? fields.license : undefined,
            author: typeof fields.author === "string" ? fields.author : null,
            blobSha256: typeof fields.blobSha256 === "string" ? fields.blobSha256 : null,
            uri: typeof fields.uri === "string" ? fields.uri : undefined,
            metadata: isRecord(fields.metadata) ? fields.metadata : undefined,
          };
          const asset = definition && !identity.id
            ? await putDefinition("asset", definition, identity, (id) => opts.repo.getVisualAsset(id), (id) => saveVisualAsset({ ...input, id }, "put"))
            : await saveVisualAsset(input, identity.id ? "update" : "create");
          sendJson(res, identity.id ? 200 : 201, { asset: visualAssetView(asset) });
          return true;
        }
        sendJson(res, 405, { error: "Method not allowed." });
        return true;
      }

      // POST /api/library/assets/:id/download
      const assetDownloadMatch = /^\/assets\/([^/]+)\/download$/.exec(subPath);
      if (assetDownloadMatch?.[1]) {
        if (method !== "POST") {
          sendJson(res, 405, { error: "Method not allowed." });
          return true;
        }
        const id = safeDecode(assetDownloadMatch[1]);
        if (!id) {
          sendJson(res, 400, { error: "Invalid asset id." });
          return true;
        }
        await authorize();
        const entry = await opts.repo.getVisualAsset(id.trim());
        const downloadCount = entry && matchesViewer(entry, viewer) ? await recordVisualAssetDownload(entry.id) : null;
        if (downloadCount === null) {
          sendJson(res, 404, { error: "Visual asset not found." });
          return true;
        }
        sendJson(res, 200, { id, downloadCount });
        return true;
      }

      // GET / POST /api/library/materials
      if (subPath === "/materials") {
        if (method === "GET") {
          const sp = parsedUrl.searchParams;
          const rawPattern = sp.get("pattern");
          let pattern: MaterialPattern | undefined;
          if (rawPattern !== null && rawPattern.trim() !== "") {
            if (!isMaterialPattern(rawPattern.trim())) {
              throw new LibraryValidationError(`Unknown material pattern "${rawPattern}".`);
            }
            pattern = rawPattern.trim() as MaterialPattern;
          }
          const materials = await listMaterials({
            scope: parseScopesParam(sp.get("scope")),
            category: sp.get("category") ?? undefined,
            pattern,
            tag: sp.get("tag") ?? undefined,
            query: sp.get("query") ?? sp.get("q") ?? undefined,
            ownerUserId: sp.get("ownerUserId") ?? undefined,
            teamId: sp.get("teamId") ?? undefined,
            limit: parseLimitParam(sp.get("limit")),
            viewer,
          });
          sendJson(res, 200, { materials: materials.map(materialView) });
          return true;
        }
        if (method === "POST") {
          const body = await readJsonBody(req);
          const identity = await catalogWrite(body);
          const definition = wrappedDefinition(body, "material");
          const fields = definition ?? body;
          const input = {
            ...identity,
            name: typeof fields.name === "string" ? fields.name : "",
            category: typeof fields.category === "string" ? fields.category : undefined,
            baseColor: typeof fields.baseColor === "string" ? fields.baseColor : undefined,
            color: typeof fields.color === "string" ? fields.color : undefined,
            pattern: typeof fields.pattern === "string" ? (fields.pattern as MaterialPattern) : undefined,
            roughness: typeof fields.roughness === "number" ? fields.roughness : undefined,
            metalness: typeof fields.metalness === "number" ? fields.metalness : undefined,
            tags: Array.isArray(fields.tags) ? fields.tags.filter((x): x is string => typeof x === "string") : undefined,
            license: typeof fields.license === "string" ? fields.license : undefined,
            author: typeof fields.author === "string" ? fields.author : null,
            metadata: isRecord(fields.metadata) ? fields.metadata : undefined,
          };
          const material = definition && !identity.id
            ? await putDefinition("mat", definition, identity, (id) => opts.repo.getMaterial(id), (id) => saveMaterial({ ...input, id }, "put"))
            : await saveMaterial(input, identity.id ? "update" : "create");
          sendJson(res, identity.id ? 200 : 201, { material: materialView(material) });
          return true;
        }
        sendJson(res, 405, { error: "Method not allowed." });
        return true;
      }

      // POST /api/library/materials/:id/download
      const materialDownloadMatch = /^\/materials\/([^/]+)\/download$/.exec(subPath);
      if (materialDownloadMatch?.[1]) {
        if (method !== "POST") {
          sendJson(res, 405, { error: "Method not allowed." });
          return true;
        }
        const id = safeDecode(materialDownloadMatch[1]);
        if (!id) {
          sendJson(res, 400, { error: "Invalid material id." });
          return true;
        }
        await authorize();
        const entry = await opts.repo.getMaterial(id.trim());
        const downloadCount = entry && matchesViewer(entry, viewer) ? await recordMaterialDownload(entry.id) : null;
        if (downloadCount === null) {
          sendJson(res, 404, { error: "Material not found." });
          return true;
        }
        sendJson(res, 200, { id, downloadCount });
        return true;
      }

      return false;
    } catch (err) {
      if (err instanceof LibraryValidationError) {
        sendJson(res, err.statusCode, { error: err.message });
        return true;
      }
      throw err;
    }
  }

  return {
    uploadBlob,
    readBlob,
    listVisualAssets,
    saveVisualAsset,
    recordVisualAssetDownload,
    listMaterials,
    saveMaterial,
    recordMaterialDownload,
    handleNodeRequest,
  };
}
