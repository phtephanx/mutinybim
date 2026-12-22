import { asCeiling, ceilingHeightAtPoint } from "../ceilings/read";
import { levelOf } from "../fields/providers/level-room";
import { supportsPlacement } from "../materials/registry";
import { slabTopAt } from "../placement/slab-top";
import { defineExtensionPoint } from "../packs/contract";
import { activePackSet } from "../packs/scope";
import type { PackSet } from "../packs/set";
import type { BimElement, Level, Vec2 } from "../types";

/**
 * Surface faces (`kernel.surface_face` v1): the horizontal faces a kind
 * offers to what is under or over it. A slab's top is a floor and its
 * underside the structure over the storey below; a ceiling's underside is a
 * ceiling; an add-on's roof (or deck, canopy, mezzanine) says its own. A
 * wall's top or base bound to a surface (`placement/surface-bind.ts`), the
 * point query of what is under and over a spot (`surfaces-at.ts`) and the
 * edit hook that re-sizes bound elements when a face moves
 * (`placement/surface-follow.ts`) all read these rows, so a pack's kind is
 * reached with no kernel edit.
 */

type Elements = Readonly<Record<string, BimElement>>;

/** What a kind's underside is to what is below it: the structure over a storey, a ceiling, or a roof. Its top is a floor in every case. */
export const SURFACE_FACE_ROLES = ["structure", "ceiling", "roof"] as const;
export type SurfaceFaceRole = (typeof SURFACE_FACE_ROLES)[number];

/** Model elevations of a face pair at a plan point, mm. */
export interface FacePair {
  readonly top: number;
  readonly underside: number;
}

export interface SurfaceFaceRow {
  /** The stored kind (`slab`, an add-on's `zz.roof`). One row per kind. */
  readonly kind: string;
  readonly label: string;
  readonly role: SurfaceFaceRole;
  /** A local support may be named by a binding without defining a floor, roof or room boundary. */
  readonly bindingOnly?: boolean;
  /** Its plan outline (for indexes and for which bound elements a change reaches); null when it has none. */
  footprint(el: BimElement, elements: Elements): readonly Vec2[] | null;
  /**
   * Plan polygons on which both elevations returned by `faceAt` are affine.
   * Together they cover the authored outer footprint without interior overlap.
   * Polygons may extend beyond the footprint and are clipped to it by callers.
   * Omit this capability or return null when the planar regions are unknown.
   */
  planarFacets?(el: BimElement, elements: Elements): readonly (readonly Vec2[])[] | null;
  /**
   * Its top and underside at a plan point, mm above project zero. Faces are
   * planes, so a point outside the footprint reads the plane carried on (a
   * wall's end just past a roof's edge); null when the record can't be read.
   */
  faceAt(el: BimElement, elements: Elements, p: Vec2): FacePair | null;
}

/**
 * Whether a face holds up what stands at `zMm` (within `toleranceMm`, a seated
 * part or rounding): a floor or deck holds what is at or above its top. A roof
 * holds what is set anywhere from its underside up, because a roof's underside
 * is its level's datum (plus its base offset) and equipment placed on that
 * level sits in the roof's thickness: it stands on the roof, it is not under it.
 * `surfacesAt` and the coordination check's placement rules both decide "what is
 * under this part" with it.
 */
export function faceHoldsUp(role: SurfaceFaceRole, face: FacePair, zMm: number, toleranceMm: number): boolean {
  return (role === "roof" ? face.underside : face.top) <= zMm + toleranceMm;
}

/**
 * A faced element's plan outline and the range its faces span (lowest
 * underside, highest top), for an index that grids it by box and reads the
 * exact faces at a point with `faceAt`. Read at the outline's corners and at
 * the corners of its planar facets (a gable's ridge), so the range holds every
 * face height; a facet corner past the footprint can only widen it. Null when
 * the element has no outline or no face.
 */
export function faceExtent(row: SurfaceFaceRow, el: BimElement, elements: Elements): { readonly outline: readonly Vec2[]; readonly underside: number; readonly top: number } | null {
  const outline = row.footprint(el, elements);
  if (!outline || outline.length < 3) return null;
  let underside = Infinity;
  let top = -Infinity;
  const read = (p: Vec2) => {
    const f = row.faceAt(el, elements, p);
    if (!f) return;
    if (f.underside < underside) underside = f.underside;
    if (f.top > top) top = f.top;
  };
  for (const p of outline) read(p);
  for (const facet of row.planarFacets?.(el, elements) ?? []) for (const p of facet) read(p);
  return Number.isFinite(underside) && Number.isFinite(top) ? { outline, underside, top } : null;
}

/** The level an element stands on: its own level id, its placement's, else the one its partition names. */
export function elementLevel(elements: Elements, el: BimElement): Level | null {
  const p = "placement" in el ? el.placement : undefined;
  const placed = p && typeof p === "object" && "levelId" in p && typeof p.levelId === "string" ? elements[p.levelId] : undefined;
  if (placed?.kind === "level") return placed;
  return levelOf(elements, el);
}

const SLAB_FACE_ROW: SurfaceFaceRow = {
  kind: "slab",
  label: "Floor",
  role: "structure",
  footprint: (el) => (el.kind === "slab" && el.outline.length >= 3 ? el.outline : null),
  faceAt(el, elements, p) {
    if (el.kind !== "slab" || !supportsPlacement({ elements }, el)) return null;
    const level = elementLevel(elements, el);
    if (!level) return null;
    // A slab's top is its level's floor raised by its offset, on a sloped floor (a ramp) the one plane at this point; its thickness hangs plumb below.
    const top = level.elevationMm + slabTopAt(el, p);
    return { top, underside: top - el.thickness };
  },
};

const CEILING_FACE_ROW: SurfaceFaceRow = {
  kind: "ceiling",
  label: "Ceiling",
  role: "ceiling",
  footprint: (el) => {
    const c = asCeiling(el);
    return c && c.outline.length >= 3 ? c.outline : null;
  },
  faceAt(el, elements, p) {
    const c = asCeiling(el);
    const level = c ? elements[c.levelId] : undefined;
    if (!c || level?.kind !== "level") return null;
    const z = level.elevationMm + ceilingHeightAtPoint(c, p);
    return { top: z, underside: z };
  },
};

export const KERNEL_SURFACE_FACE_ROWS: readonly SurfaceFaceRow[] = [SLAB_FACE_ROW, CEILING_FACE_ROW];

export const SURFACE_FACE_POINT = defineExtensionPoint<SurfaceFaceRow>({
  id: "kernel.surface_face",
  version: 1,
  label: "Surface faces",
  idOf: (row) => row.kind,
  builtins: () => KERNEL_SURFACE_FACE_ROWS,
});

/** Problems with surface face rows (pack conformance), in words. */
export function surfaceFaceRowProblems(rows: readonly SurfaceFaceRow[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (seen.has(row.kind)) out.push(`surface face ${row.kind} is declared twice`);
    seen.add(row.kind);
    if (row.label.trim().length === 0) out.push(`surface face ${row.kind} has no label`);
    if (!(SURFACE_FACE_ROLES as readonly string[]).includes(row.role)) out.push(`surface face ${row.kind}: unknown role ${String(row.role)}`);
    for (const face of ["footprint", "faceAt"] as const) if (typeof row[face] !== "function") out.push(`surface face ${row.kind}: ${face} must be a function`);
    if (row.bindingOnly !== undefined && typeof row.bindingOnly !== "boolean") out.push(`surface face ${row.kind}: bindingOnly must be a boolean`);
    if (row.planarFacets !== undefined && typeof row.planarFacets !== "function") out.push(`surface face ${row.kind}: planarFacets must be a function`);
  }
  return out;
}

const tableOf = (set: PackSet): ReadonlyMap<string, SurfaceFaceRow> => new Map(set.items(SURFACE_FACE_POINT).map((r) => [r.kind, r] as const));

/** Named hosts include local supports excluded from automatic surface searches. */
export function bindingFaceRow(kind: string, set: PackSet = activePackSet()): SurfaceFaceRow | null {
  return set.memo("kernel.surface_face#table", tableOf).get(kind) ?? null;
}

/** Include explicit hosts when following edits to a named support. */
export function bindingFaceKinds(set: PackSet = activePackSet()): readonly string[] {
  return [...set.memo("kernel.surface_face#table", tableOf).keys()];
}

/** Faces discoverable by position, including the ones defining the building footprint. */
export function surfaceFaceRow(kind: string, set: PackSet = activePackSet()): SurfaceFaceRow | null {
  const row = bindingFaceRow(kind, set);
  return row?.bindingOnly ? null : row;
}

export function surfaceFaceKinds(set: PackSet = activePackSet()): readonly string[] {
  return bindingFaceKinds(set).filter((kind) => !bindingFaceRow(kind, set)?.bindingOnly);
}
