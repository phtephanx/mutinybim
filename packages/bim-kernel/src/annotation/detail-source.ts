import { z } from "zod";

/**
 * Where a placed typical detail came from, kept on the detail view that holds it.
 *
 * The placed detail is its own thing: it has its own view id and its drawing
 * is a copy, so editing it never changes the library item and publishing a
 * new library revision never changes it. `DetailSource` only records which
 * library revision the copy was made from, so a newer one can be offered and
 * a locally changed copy is never replaced without being asked. It says
 * nothing about whether the source was reviewed or approved: the library
 * items carry no such status, and none is implied here.
 */

/** Peers that store `ViewProps.detailSource`. */
export const DETAIL_SOURCE_FEATURE = "drafting:detail_source";

export interface DetailSource {
  /** The library item the copy was made from. This is the source's identity, separate from the placed view's own id. */
  readonly itemId: string;
  /** The scope it was placed from, e.g. `firm:local`, `project:7301`, `builtin`. */
  readonly scope: string;
  /** The scope as a person read it when placed ("My library (this computer)"). */
  readonly scopeName?: string;
  /** The item's revision at placement. */
  readonly revision: number;
  /** The item's content hash at placement (`sha256:<hex>`). */
  readonly contentHash: string;
  /** Digest of the drawing as placed (`detailDrawingDigest`), to tell later whether this copy was changed. */
  readonly placedDigest: string;
}

export const detailSourceSchema = z
  .object({
    itemId: z.string().min(1).max(200),
    scope: z.string().min(1).max(200),
    scopeName: z.string().min(1).max(200).optional(),
    revision: z.number().int().min(1),
    contentHash: z.string().regex(/^[a-z0-9]+:[0-9a-f]{16,256}$/),
    placedDigest: z.string().regex(/^[a-z0-9]+:[0-9a-f]{16,256}$/),
  })
  .strict();

export type DetailLocalState =
  /** No library source recorded on this view. */
  | { readonly state: "none" }
  /** The drawing is as it was placed. */
  | { readonly state: "unchanged"; readonly source: DetailSource }
  /** The drawing was changed here since it was placed. */
  | { readonly state: "modified"; readonly source: DetailSource };
