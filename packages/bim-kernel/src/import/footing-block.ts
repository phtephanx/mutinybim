import { signedPolygonArea } from "../placement/area-pieces";
import { outlineProblem, OUTLINE_MAX_VERTICES, samePlanBoundary } from "../placement/outline-union";
import { boxFromEvidence, matchesPartBox, type EvidenceBox } from "./box-evidence";
import type { ImportPoint, ImportProduct } from "./types";

/**
 * A footing comes in as one level block: its plan size, its turn, its top and
 * its depth. Drawn here, that block is its body, so a footing whose own shape
 * is anything else (stepped, sloped, notched, round, cut by openings) would
 * come in the wrong size. It converts only when every face of the file's shape
 * is a face of that block (the same face-by-face proof a generic box takes);
 * otherwise it stays linked and the reason says why.
 */

/** The class option naming the field a footing's depth is written to, in millimetres (`ifc.import.options`). */
export const DEPTH_FIELD_OPTION = "depthField";

/** Under a millimetre top to bottom: a footing drawn flat, with nothing to stand on. */
const FLAT_MM = 1;

/** Why a footing doesn't convert, in words; null when it has a block. */
export type FootingBlock = { readonly block: EvidenceBox } | { readonly reason: string };

/** The footing's block from its own shape, proven against every face of it. `depthMm` is the file's height top to bottom. */
export function footingBlock(p: ImportProduct, depthMm: number, upright: (p: ImportProduct) => number | null): FootingBlock {
  if (!(depthMm >= FLAT_MM)) return { reason: "it has no depth in the file, so it has no body to draw" };
  if ((p.openings ?? 0) > 0) return { reason: "the file cuts openings in it separately, and a footing here is one solid block" };
  // The file's own turn chooses among the four a block allows, so copies placed alike come in alike.
  const found = boxFromEvidence(p.geometry, upright(p) ?? 0);
  if (found === "tilted") return { reason: "it is a block tilted out of level, and a footing here is level" };
  if (!found || !matchesPartBox(p.geometry, found.origin, found.rotationDeg, found.size)) {
    return { reason: p.geometry.unread ? `its shape is ${p.geometry.unread}, and a footing here is one level rectangular block` : "its shape isn't one level rectangular block the importer can verify, so drawn as one it would come in the wrong size" };
  }
  return { block: found };
}

/** The class option naming the property (`"<property set>.<property name>"`) in which a footing states its own polygon outline. */
export const OUTLINE_PROPERTY_OPTION = "outlineProperty";

/** How far a stated corner may be from the file's drawn corner, mm: rounding in the file, not a different shape. */
const OUTLINE_MATCH_MM = 0.5;
/** Also bound the area difference caused by per-corner rounding (at least 1 mm²). */
const OUTLINE_AREA_FRACTION = 1e-4;

/** A footing whose polygon outline the file states and its drawn shape proves: its own frame, outline in that frame, depth and bottom. */
export interface FootingOutlineBlock {
  /** The footing's own frame: where its position is, mm, and the turn about the vertical, degrees. */
  readonly origin: ImportPoint;
  readonly rotationDeg: number;
  /** Corners in that frame, mm, in the order the file states them. */
  readonly outline: readonly { readonly x: number; readonly y: number }[];
  readonly bottomZ: number;
  readonly depthMm: number;
}
export type FootingOutlineRead = { readonly block: FootingOutlineBlock } | { readonly reason: string };

/**
 * A footing that states its own polygon outline, accepted only when the file's drawn shape reproduces it. The statement
 * alone is not trusted and the shape alone is not trusted: a footing from another tool has no statement and stays
 * linked however L-shaped it is, and a statement that disagrees with the drawn body (an edited property, a different
 * solid) is refused with that reason. The shape must be one upright extruded polygon with no holes, cuts or openings.
 */
export function statedOutlineBlock(p: ImportProduct, stated: unknown, upright: (p: ImportProduct) => number | null): FootingOutlineRead {
  let parsed: unknown;
  try {
    parsed = typeof stated === "string" ? JSON.parse(stated) : stated;
  } catch {
    return { reason: "the outline it states is not valid JSON" };
  }
  if (!Array.isArray(parsed) || parsed.length < 3 || parsed.length > OUTLINE_MAX_VERTICES || !parsed.every((c) => Array.isArray(c) && c.length === 2 && Number.isFinite(c[0]) && Number.isFinite(c[1]))) {
    return { reason: "the outline it states is not a list of 3 to 200 [x, y] corners" };
  }
  const want = (parsed as [number, number][]).map(([x, y]) => ({ x, y }));
  const problem = outlineProblem(want);
  if (problem) return { reason: `the outline it states is invalid: ${problem}` };
  if (p.features?.length) return { reason: "its separate cuts or projections cannot be kept as one plain polygon" };
  const g = p.geometry;
  if (g.unread) return { reason: `its shape is ${g.unread}, and a footing with a stated outline is one upright extruded polygon` };
  if ((p.openings ?? 0) > 0) return { reason: "the file cuts openings in it separately, and a footing here is one solid" };
  if (g.extrusions.length !== 1 || g.pieces?.length) return { reason: "its body is not one extruded polygon, so the outline it states can't be checked against it" };
  const x = g.extrusions[0] as (typeof g.extrusions)[number];
  if (x.circle || x.holes?.length || x.topCuts?.length || x.footCuts?.length || x.outerBound) return { reason: "its extruded shape has holes, cuts or only an outer bound, and a footing with a stated outline is one plain polygon" };
  if (Math.abs(x.along.x) > 0.01 || Math.abs(x.along.y) > 0.01) return { reason: "its extrusion leans out of level, and a footing here is level" };
  const turn = upright(p);
  if (turn === null || !p.placement) return { reason: "it is not upright in a placement the importer can read" };
  const depthMm = Math.abs(x.along.z);
  if (!(depthMm >= FLAT_MM)) return { reason: "it has no depth in the file, so it has no body to draw" };
  const first = x.base[0];
  const last = x.base[x.base.length - 1];
  if (!first || !last) return { reason: "its drawn outline has no corners" };
  const base = x.base.length > 1 && Math.hypot(first.x - last.x, first.y - last.y) < 1e-6 ? x.base.slice(0, -1) : x.base;
  if (base.length !== want.length) return { reason: `its drawn outline has ${base.length} corners and the outline it states has ${want.length}` };
  const baseZ = first.z;
  if (base.some((b) => Math.abs(b.z - baseZ) > 0.01)) return { reason: "its outline is not flat, and a footing here is level" };
  const o = p.placement.origin;
  const r = (turn * Math.PI) / 180;
  const local = base.map((b) => ({ x: (b.x - o.x) * Math.cos(-r) - (b.y - o.y) * Math.sin(-r), y: (b.x - o.x) * Math.sin(-r) + (b.y - o.y) * Math.cos(-r) }));
  if (outlineProblem(local) || !samePlanBoundary(want, local, OUTLINE_MATCH_MM)) {
    return { reason: "the outline's corners or their order differ, so the statement and the body disagree" };
  }
  const drawn = Math.abs(signedPolygonArea(local));
  const said = Math.abs(signedPolygonArea(want));
  if (Math.abs(drawn - said) > Math.max(1, OUTLINE_AREA_FRACTION * drawn)) return { reason: "the areas differ beyond rounding, so the statement and the body disagree" };
  return { block: { origin: { x: o.x, y: o.y, z: baseZ }, rotationDeg: ((turn % 360) + 360) % 360, outline: want, bottomZ: Math.min(baseZ, baseZ + x.along.z), depthMm } };
}
