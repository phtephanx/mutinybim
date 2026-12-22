import { clipSegmentToPolygon, pointInPolygon } from "./polygon-clip";
import { planProjector, projectSolidFaces, projectSolid, sectionProjector, type ProjPoint } from "./projection";
import { elementSolid, planPointsOf } from "./solids";
import { ownFloor, viewFloor } from "./view-visibility";
import { ceilingSectionCuts, slabSectionCuts } from "./section-cuts";
import { perp, scale, sub, unit } from "../geometry";
import { planRings } from "../placement/plan-rings";
import { effectiveCrop } from "../crop";
import { clipSegment } from "../reference";
import { viewContentItems } from "../commands/views";
import type { BimElement, ModelState, Vec2, ViewElement } from "../types";

/** Clip model geometry to the view window. A short visible stretch can be far from a run's midpoint. */
export function elementInCrop(model: ModelState, view: ViewElement): (el: BimElement) => boolean | null {
  const vertical = view.viewType === "section" || view.viewType === "elevation";
  const cut = vertical ? view.props?.section : undefined;
  if (vertical && !cut) return () => false;
  const projector = cut && sectionProjector(cut.start, cut.end, cut.direction, cut.depthMm);
  const floor = viewFloor(model, view);
  const plan = planProjector(view.viewType === "ceiling_plan");
  const look = cut ? scale(perp(unit(sub(cut.end, cut.start))), cut.direction) : null;
  const { min, max } = effectiveCrop(model, view, viewContentItems(model, view));
  const polygon = view.props?.cropView !== false ? view.props?.cropPolygon : undefined;
  const segment = (a: Vec2, b: Vec2) => {
    const clipped = clipSegment(a, b, min, max);
    return !!clipped && (!polygon || clipSegmentToPolygon(clipped[0], clipped[1], polygon).length > 0);
  };
  const edges = (points: readonly Vec2[]) => points.some((a, i) => segment(a, points[(i + 1) % points.length] ?? a));
  const corner = polygon?.[0] ?? min;
  const outline = (points: readonly Vec2[]) => edges(points) || pointInPolygon(corner, points);
  const xy = (p: ProjPoint) => ({ x: p.u, y: p.v });
  return (el) => {
    const z = ownFloor(model, el, floor);
    if (!projector || !cut) {
      const rings = planRings(el);
      if (rings) {
        return edges(rings.outline) || rings.holes.some(edges)
          || (pointInPolygon(corner, rings.outline) && !rings.holes.some(hole => pointInPolygon(corner, hole)));
      }
      const points = planPointsOf(el);
      if (outline(points)) return true;
      // A crop can intersect a solid without crossing its axis.
      const body = elementSolid(model, el, z);
      // No footprint to test: let each consumer retain its policy for non-geometric records.
      if (!body) return points.length ? false : null;
      return projectSolidFaces(body, plan).some(face => outline(face.poly.map(xy)));
    }
    if (el.kind === "slab") return slabSectionCuts(el, cut, z).some(outline);
    if (el.kind === "ceiling") return ceilingSectionCuts(model, view, el, look).some(({ a, b }) => segment(a, b));
    const solid = elementSolid(model, el, z);
    if (!solid) return false;
    // Projection clips at the actual cut and far plane before the paper window.
    const projected = projectSolid(solid, projector);
    return projected.edges.some(e => segment(xy(e.a), xy(e.b)))
      || projected.centerline.some(e => segment(xy(e.a), xy(e.b)))
      || projected.cuts.some(poly => outline(poly.map(xy)))
      || projected.cutFills.some(poly => outline(poly.map(xy)))
      || projected.faces.some(face => outline(face.poly.map(xy)));
  };
}
