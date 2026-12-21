import {
  anchor3dInView,
  anchor3dOnElement,
  pointInView3d,
  view3dAnnotationProblem,
  type Anchor3d,
  type ModelState,
  type Vec2,
  type ViewElement,
} from "@permitzip/bim-kernel";
import { measure, measureIn, type Measure } from "@permitzip/bim-units";
import { ScriptRunError } from "./context";

/**
 * What a note, tag or dimension on a locked saved 3D view points at: a place
 * in the model, found again through the view's camera each time it prints.
 * Shared by `documents.tag`, `documents.dimension`, `documents.pointIn3dView`
 * and `drafting.note`.
 */

/** A point in the model: east, north and height. */
export interface ModelPoint3 {
  readonly x: Measure;
  readonly y: Measure;
  readonly z: Measure;
}

/** A named place on an element's body: its middle, the middle of its top, or the middle of its underside. */
export type BodySpot = "center" | "top" | "bottom";

/**
 * A place in the model for a 3D view's annotation: a free point, or a point
 * on an element (`at` absent: the middle of its body). A point on an element
 * rides it when it moves, turns or changes size.
 */
export type Model3dTarget = ModelPoint3 | { readonly element: string; readonly at?: ModelPoint3 | BodySpot };

const SPOTS: Readonly<Record<BodySpot, { x: number; y: number; z: number }>> = {
  center: { x: 0.5, y: 0.5, z: 0.5 },
  top: { x: 0.5, y: 0.5, z: 1 },
  bottom: { x: 0.5, y: 0.5, z: 0 },
};

const lengthMm = (m: Measure, what: string): number => {
  if (m?.kind !== "length") throw new ScriptRunError(`${what} is a length (units.ft(…), units.in(…), units.mm(…)); got ${m === undefined ? "nothing" : `a ${String(m.kind)}`}.`);
  return Math.round(measureIn(m, "mm") * 1000) / 1000;
};

/** Whether a point names a model point (it has a height) rather than a place in the picture. */
export function isModel3dTarget(target: unknown): target is Model3dTarget {
  return typeof target === "object" && target !== null && ("element" in target || "z" in target);
}

/**
 * The saved 3D view a script is annotating, or a refusal in the kernel's own
 * words (not locked, no saved camera, someone's working view) with the call
 * that fixes it.
 */
export function view3dForAnnotation(view: ViewElement, caller: string): ViewElement {
  const problem = view3dAnnotationProblem(view);
  if (problem) throw new ScriptRunError(`${caller}: ${problem}${view.props?.camera3d && !view.props.workingFor ? ` From a script: documents.setView(ctx, "${view.id}", { locked: true }).` : ""}`);
  return view;
}

/** A target as the model stores it, and where it is in the view's picture now (millimetres right of and above the camera's target). */
export function resolveModel3dTarget(model: ModelState, view: ViewElement, target: Model3dTarget, what: string): { readonly anchor: Anchor3d; readonly at: Vec2 } {
  let anchor: Anchor3d;
  if ("element" in target) {
    const el = model.elements[target.element];
    if (!el || ("deleted" in el && el.deleted)) throw new ScriptRunError(`${what}: no element "${target.element}" in what the script reads (give its id, and add its kind to reads.kinds).`);
    if (target.at === undefined || typeof target.at === "string") {
      const spot = SPOTS[target.at ?? "center"];
      if (!spot) throw new ScriptRunError(`${what}: "${String(target.at)}" is not a place on an element. Use "center", "top", "bottom", or a model point { x, y, z }.`);
      anchor = { elementId: el.id, point: spot };
    } else {
      const world = { x: lengthMm(target.at.x, `${what} x`), y: lengthMm(target.at.y, `${what} y`), z: lengthMm(target.at.z, `${what} z`) };
      const on = anchor3dOnElement(model, el.id, world);
      if (!on) throw new ScriptRunError(`${what}: "${target.element}" has no body a 3D view draws, so nothing can point at it there.`);
      anchor = on;
    }
  } else {
    anchor = { point: { x: lengthMm(target.x, `${what} x`), y: lengthMm(target.y, `${what} y`), z: lengthMm(target.z, `${what} z`) } };
  }
  const at = anchor.elementId ? anchor3dInView(model, view, anchor) : pointInView3d(view, anchor.point);
  if (!at) throw new ScriptRunError(`${what}: "${"element" in target ? target.element : "that point"}" has no body a 3D view draws, so nothing can point at it there.`);
  return { anchor, at: { x: Math.round(at.x * 1000) / 1000, y: Math.round(at.y * 1000) / 1000 } };
}

/** A picture-frame point as the lengths a script passes on (`at`, an elbow). */
export function pictureMeasures(at: Vec2): { readonly x: Measure; readonly y: Measure } {
  return { x: measure("length", at.x, "mm"), y: measure("length", at.y, "mm") };
}
