import { z } from "zod";
import { beamTopZ, clipSegment, lengthText, type Beam, type BimElement, type ModelState, type Vec2 } from "@permitzip/bim-kernel";
import { camberInchesText } from "./tag-fields";

/**
 * Structural annotation, the view side: how a framing plan prints its beam keys and where its reference
 * top-of-steel (TOS) elevations are.
 *
 * A view keeps one record under `ViewProps.structuralAnnotation`:
 * - `notation`: "compact" prints the owner's compact beam key; absent or "legacy" keeps the older label.
 * - `references`: reference TOS elevations. A reference is a datum (a level plus an offset, or one stated
 *   elevation), a marker position and, optionally, the region of the plan it governs. Nothing here is a beam's
 *   own elevation: a beam's relative offset is always worked out from its actual top of steel and the reference
 *   that applies to it, so editing either one updates the drawing and no offset is stored.
 *
 * Known zero and unknown are different things here: a beam exactly at its reference has a known offset of 0 that
 * prints nothing; a beam with no applicable reference has an unknown offset that also prints nothing, and
 * `tosOffsetFor` says which.
 */

export const STRUCTURAL_ANNOTATION_HINTS_KEY = "structuralAnnotation";

export const TOS_MAX_REFERENCES = 24;

const finite = z.number().finite();
const point = z.object({ x: finite, y: finite }).strict();

export const tosRegionSchema = z.object({ minX: finite, minY: finite, maxX: finite, maxY: finite }).strict().refine((r) => r.maxX > r.minX && r.maxY > r.minY, { message: "a region needs a positive width and height" });

export const tosReferenceSchema = z
  .object({
    /** Stable id a beam can name (`struct.tos_reference`) to pick this reference explicitly. */
    id: z.string().regex(/^[A-Za-z0-9_.-]{1,40}$/, "ids use letters, digits, . _ -"),
    /** Where the marker sits on the plan, model mm. */
    at: point,
    /** The datum: a level and the offset from its floor, mm. The elevation is then read from the model, so it follows the level. */
    levelId: z.string().min(1).max(80).optional(),
    offsetMm: finite.optional(),
    /** Or one stated elevation, mm, for a reference that belongs to no level. */
    elevationMm: finite.optional(),
    /** The part of the plan it governs. Absent: the whole plan. */
    region: tosRegionSchema.optional(),
    /** A name for the region, printed nowhere; it helps a person choose between references. */
    label: z.string().max(60).optional(),
  })
  .strict()
  .refine((r) => (r.levelId !== undefined) !== (r.elevationMm !== undefined), { message: "give a level (with an optional offset) or one stated elevation, not both" })
  .refine((r) => r.levelId !== undefined || r.offsetMm === undefined, { message: "an offset needs a level" });

export const structuralAnnotationViewSchema = z
  .object({
    notation: z.enum(["compact", "legacy"]).optional(),
    references: z.array(tosReferenceSchema).max(TOS_MAX_REFERENCES).optional(),
  })
  .strict()
  .refine((v) => new Set((v.references ?? []).map((r) => r.id)).size === (v.references ?? []).length, { message: "reference ids must be unique" });

export type TosReference = z.infer<typeof tosReferenceSchema>;
export type StructuralAnnotationViewProps = z.infer<typeof structuralAnnotationViewSchema>;

declare module "@permitzip/bim-kernel" {
  interface ViewGraphicsHints {
    /** Structural annotation: the compact beam key and the reference top-of-steel elevations of a framing plan. */
    readonly structuralAnnotation?: StructuralAnnotationViewProps;
  }
}

/** The record a view stores, or null when it has none or it is not valid. */
export function structuralAnnotationOf(hints: unknown): StructuralAnnotationViewProps | null {
  if (typeof hints !== "object" || hints === null) return null;
  const parsed = structuralAnnotationViewSchema.safeParse(hints);
  return parsed.success ? parsed.data : null;
}

// ── Elevations ──────────────────────────────────────────────────────────────

type Elements = Readonly<Record<string, BimElement>>;

/** A reference's elevation, mm, read from its level when it has one. Null when its level is gone: never zero. */
export function referenceElevationMm(elements: Elements, ref: TosReference): number | null {
  if (ref.elevationMm !== undefined) return ref.elevationMm;
  const level = ref.levelId !== undefined ? elements[ref.levelId] : undefined;
  if (level?.kind !== "level") return null;
  return level.elevationMm + (ref.offsetMm ?? 0);
}

/** One tolerance for "the same elevation": a sixteenth of an inch. */
export const TOS_TOLERANCE_MM = 25.4 / 16 / 2;

/**
 * A beam's actual top of steel, mm: its level's floor plus its placement offset and justification.
 * Null when it has no line placement, no level, or its two ends sit at different heights (a sloped beam has no
 * single offset).
 */
export function beamTosMm(elements: Elements, beam: Beam): number | null {
  const p = beam.placement?.kind === "line" ? beam.placement : null;
  if (!p) return null;
  const level = elements[p.levelId];
  if (level?.kind !== "level") return null;
  const depth = typeof beam.depthMm === "number" && Number.isFinite(beam.depthMm) ? beam.depthMm : 0;
  const z = beamTopZ(beam, level.elevationMm, depth);
  return Math.abs(z.start - z.end) <= TOS_TOLERANCE_MM ? z.start : null;
}

const inRegion = (r: NonNullable<TosReference["region"]>, p: Vec2): boolean => p.x >= r.minX && p.x <= r.maxX && p.y >= r.minY && p.y <= r.maxY;

export type TosReferenceChoice =
  | { readonly kind: "ok"; readonly reference: TosReference; readonly how: "named" | "region" | "plan" }
  | { readonly kind: "none" }
  | { readonly kind: "ambiguous"; readonly candidates: readonly TosReference[] }
  | { readonly kind: "unknown_named"; readonly name: string };

/**
 * Which reference governs a beam, or why none does. Never a guess:
 * - A beam that names a reference (`struct.tos_reference`) uses it, or is "unknown_named" if it is not on this plan.
 * - A beam wholly inside one region uses that region's reference.
 * - A beam touching a region without lying wholly in one (it crosses a boundary), or in two regions, is ambiguous.
 * - A beam outside every region uses the plan's one region-less reference; two of them are ambiguous.
 */
export function tosReferenceFor(refs: readonly TosReference[], beam: Beam): TosReferenceChoice {
  const named = (beam as { readonly values?: Readonly<Record<string, unknown>> }).values?.["struct.tos_reference"];
  if (typeof named === "string" && named.trim() !== "") {
    const hit = refs.find((r) => r.id === named.trim());
    return hit ? { kind: "ok", reference: hit, how: "named" } : { kind: "unknown_named", name: named.trim() };
  }
  // The line may pass through a region with both endpoints outside it.
  const touched = refs.filter(({ region: r }) => r && clipSegment(beam.start, beam.end, { x: r.minX, y: r.minY }, { x: r.maxX, y: r.maxY }));
  const [only] = touched;
  if (touched.length === 1 && only?.region && inRegion(only.region, beam.start) && inRegion(only.region, beam.end)) {
    return { kind: "ok", reference: only, how: "region" };
  }
  if (touched.length > 0) return { kind: "ambiguous", candidates: touched };
  const global = refs.filter((r) => r.region === undefined);
  if (global.length === 1 && global[0]) return { kind: "ok", reference: global[0], how: "plan" };
  if (global.length > 1) return { kind: "ambiguous", candidates: global };
  return { kind: "none" };
}

export type TosOffset =
  | { readonly kind: "offset"; readonly mm: number }
  | { readonly kind: "unknown"; readonly why: "no_reference" | "ambiguous_reference" | "unknown_named_reference" | "reference_unresolved" | "beam_elevation_unknown" };

/** A beam's offset from its governing reference, mm (negative: below it). Unknown is not zero. */
export function tosOffsetFor(elements: Elements, refs: readonly TosReference[], beam: Beam): TosOffset {
  const choice = tosReferenceFor(refs, beam);
  if (choice.kind === "none") return { kind: "unknown", why: "no_reference" };
  if (choice.kind === "ambiguous") return { kind: "unknown", why: "ambiguous_reference" };
  if (choice.kind === "unknown_named") return { kind: "unknown", why: "unknown_named_reference" };
  const ref = referenceElevationMm(elements, choice.reference);
  if (ref === null) return { kind: "unknown", why: "reference_unresolved" };
  const tos = beamTosMm(elements, beam);
  if (tos === null) return { kind: "unknown", why: "beam_elevation_unknown" };
  return { kind: "offset", mm: tos - ref };
}

/**
 * The offset as a drawing prints it, `-6"`, `+3 1/2"`, `-1'-3"` (metric: `-150`), or null when it is zero to a
 * sixteenth of an inch (nothing prints) or unknown.
 */
export function relativeOffsetText(offset: TosOffset, unitSystem: "imperial" | "metric"): string | null {
  if (offset.kind !== "offset") return null;
  if (Math.abs(offset.mm) < TOS_TOLERANCE_MM) return null;
  const sign = offset.mm < 0 ? "-" : "+";
  if (unitSystem === "metric") return `${sign}${Math.round(Math.abs(offset.mm))}`;
  const inches = Math.abs(offset.mm) / 25.4;
  if (inches < 12) return `${sign}${camberInchesText(inches)}"`;
  const feet = Math.floor(inches / 12);
  const rest = inches - feet * 12;
  const restText = camberInchesText(rest);
  return `${sign}${feet}'-${restText}"`;
}

/** A reference's elevation as the marker prints it (`115'-0"`), or null when the reference can't be resolved. */
export function referenceElevationText(model: Pick<ModelState, "elements">, ref: TosReference, unitSystem: "imperial" | "metric"): string | null {
  const mm = referenceElevationMm(model.elements, ref);
  if (mm === null) return null;
  return lengthText(mm, unitSystem);
}
