import { z } from "zod";
import { ELEMENT_ID_MAX_LENGTH } from "../ids";
import type { ViewElement } from "../types";

/**
 * What a saved 3D view's annotation stores, and when a view can take it.
 * Resolving an anchor against the model is in `view3d-anchors.ts`; this file
 * has no geometry so the note and dimension schemas can read it.
 */

/**
 * A point in the model that a 3D view's annotation is tied to.
 *
 * Without `elementId`: world millimetres. With it: a point on that element,
 * as fractions of its body box (0..1 along its length, width and height; 0.5
 * each is its centre), so the point rides the element when it moves, turns or
 * changes size. See `elementBodyBox`.
 */
export interface Anchor3d {
  readonly point: { readonly x: number; readonly y: number; readonly z: number };
  readonly elementId?: string;
}

export const anchor3dPointSchema = z.object({ x: z.number().finite(), y: z.number().finite(), z: z.number().finite() }).strict();
export const anchor3dSchema = z.object({ point: anchor3dPointSchema, elementId: z.string().min(1).max(ELEMENT_ID_MAX_LENGTH).optional() }).strict();

/** Model axes a 3D dimension can measure along: east, north, up. */
export const AXES_3D = ["x", "y", "z"] as const;
export type Axis3d = (typeof AXES_3D)[number];

/** Whether a view is a saved 3D view that prints its own camera (the kind that can own annotation). */
export function isCamera3dView(view: ViewElement | null | undefined): view is ViewElement {
  return view?.viewType === "three_d" && view.props?.camera3d !== undefined;
}

/**
 * Why a 3D view cannot take a note, tag or dimension right now, in words that
 * say what to do; null when it can (or when it is not a 3D view).
 */
export function view3dAnnotationProblem(view: ViewElement): string | null {
  if (view.viewType !== "three_d") return null;
  if (view.props?.workingFor) return `"${view.name}" is someone's working 3D view, which follows them as they look around. Duplicate it to make a saved 3D view, lock that, then annotate it.`;
  if (!view.props?.camera3d) return `"${view.name}" has no saved camera, so there is nothing to hold notes in place. Save a camera for it, lock it, then annotate it.`;
  if (!view.props.locked) return `"${view.name}" is not locked. Lock the view first: that freezes its camera, projection and crop box, so the notes, tags and dimensions you add stay beside what they describe.`;
  return null;
}

/** Why a 3D view cannot take a dimension; null when it can. */
export function view3dDimensionProblem(view: ViewElement): string | null {
  if (view.props?.projection !== "orthographic") {
    return `"${view.name}" is a perspective view, where things shrink with distance, so no one length on paper is true. Unlock it, switch it to orthographic (parallel) projection, lock it again, then dimension it.`;
  }
  return null;
}

/** What to say when a dimension runs too nearly at the viewer to read. */
export function unmeasurableWords(viewName: string): string {
  return `In "${viewName}" this dimension runs almost straight at the viewer, so its two ends print on top of each other. Dimension along an edge the view shows at an angle, or put this dimension in a plan or a section.`;
}

/**
 * What to say when someone changes what a locked 3D view looks at. `what` is
 * the thing being changed ("camera", "crop box", "projection").
 */
export function lockedViewWords(viewName: string, what: string, annotations: number): string {
  const holds = annotations > 0 ? `it holds ${annotations} ${annotations === 1 ? "note, tag or dimension" : "notes, tags or dimensions"} placed for this exact picture` : "its picture is frozen so it can take notes, tags and dimensions";
  return `"${viewName}" is locked, so its ${what} can't change: ${holds}. Unlock the view to change it. After that, leaders, tags and dimensions tied to the model follow the new picture; text placed in the picture stays where it was put, so check it.`;
}
