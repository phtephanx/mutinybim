import type { TriangleMesh } from "@permitzip/bim-geometry";
import type { DetailLevel } from "./schema";
import type { ImportedBodyRef } from "./schema-2";

/**
 * Imported bodies (a vendor's glTF or OBJ) reach the kernel through the host,
 * by content hash: the browser, worker or model server reads the stored file
 * once (bim-geometry `readBody`, sanitized and capped), decimates it for
 * coarse and medium drawings, and registers a source here. The kernel never
 * opens a file. A part whose body isn't loaded says so; it is never drawn as
 * an empty shape.
 */
export interface ImportedBodySource {
  /** The body in the part's frame (millimetres, z up) for one detail level, or null when the host hasn't loaded it. */
  body(ref: ImportedBodyRef, detail: DetailLevel): TriangleMesh | null;
}

let source: ImportedBodySource | null = null;
let epoch = 0;

/** Changes whenever the bodies a host has loaded change (a source set, a fallback added or gone, a file loaded): a drawing cached before is stale. */
export function importedBodiesEpoch(): number {
  return epoch;
}

/** Say that the loaded bodies changed (a source loaded another file). */
export function importedBodiesChanged(): void {
  epoch++;
}

export function setImportedBodySource(next: ImportedBodySource | null): void {
  source = next;
  epoch++;
}

// Secondary sources can provide a verified local preview without replacing
// the model host. A host that has loaded an asset always takes precedence.
const fallbacks = new Set<ImportedBodySource>();

export function addImportedBodyFallback(fallback: ImportedBodySource): () => void {
  fallbacks.add(fallback);
  epoch++;
  return () => { fallbacks.delete(fallback); epoch++; };
}

export function effectiveImportedBody(ref: ImportedBodyRef, detail: DetailLevel): TriangleMesh | null {
  return importedBody(ref, detail) ?? (detail === "fine" ? null : importedBody(ref, "fine"));
}

const geometryKeys = new WeakMap<TriangleMesh, number>();
let nextGeometryKey = 1;

/** The geometry actually selected at this detail, including a fallback or replacement. */
export function importedBodyGeometryKey(ref: ImportedBodyRef, detail: DetailLevel): number {
  const mesh = effectiveImportedBody(ref, detail);
  if (!mesh) return 0;
  let key = geometryKeys.get(mesh);
  if (key === undefined) {
    key = nextGeometryKey++;
    geometryKeys.set(mesh, key);
  }
  return key;
}

export function importedBody(ref: ImportedBodyRef, detail: DetailLevel): TriangleMesh | null {
  const primary = source?.body(ref, detail);
  if (primary || fallbacks.size === 0) return primary ?? null;
  if (detail !== "fine" && source?.body(ref, "fine")) return null;
  for (const fallback of fallbacks) {
    const mesh = fallback.body(ref, detail);
    if (mesh) return mesh;
  }
  return null;
}

/** A source over bodies already read, keyed by content hash (hosts and tests). */
export class ImportedBodyStore implements ImportedBodySource {
  private readonly bodies = new Map<string, Partial<Record<DetailLevel, TriangleMesh>> & { fine: TriangleMesh }>();

  /** Keep a body; `coarse` / `medium` default to the fine one. */
  put(contentHash: string, levels: Partial<Record<DetailLevel, TriangleMesh>> & { fine: TriangleMesh }): void {
    this.bodies.set(contentHash, levels);
  }

  has(contentHash: string): boolean {
    return this.bodies.has(contentHash);
  }

  body(ref: ImportedBodyRef, detail: DetailLevel): TriangleMesh | null {
    const b = this.bodies.get(ref.contentHash);
    if (!b) return null;
    return b[detail] ?? (detail === "coarse" ? b.medium : undefined) ?? b.fine;
  }
}
