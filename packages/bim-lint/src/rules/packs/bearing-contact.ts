// SPDX-License-Identifier: Apache-2.0
import { integrityPortsOf, isBearingPort, type BimElement } from "@permitzip/bim-kernel";
import { distance, type P3, type PairMeasure } from "../../geometry/convex";
import type { BodyRecord } from "../../index-state";
import type { RuleContext } from "../registry";

/** A real matched seat needs opposing, reciprocal ports on the solid contact.
 * A port in air, a gap, or a penetration elsewhere on the pair still reports. */
export function bearingContact(ctx: RuleContext, el: BimElement, seat: BodyRecord, measure: PairMeasure, epsilonMm: number): boolean {
  if (el.kind !== "part" || !seat.elementId || !el.links) return false;
  const other = ctx.model.elements[seat.elementId];
  if (other?.kind !== "part" || !Object.values(el.links).some(r => r.elementId === other.id)) return false;
  if (measure.kind === "gap" ? measure.gapMm > 1 : measure.depthMm > epsilonMm) return false;
  const body = ctx.body(el.id);
  if (!body) return false;
  const mate = integrityPortsOf(ctx.model.elements, other);
  return integrityPortsOf(ctx.model.elements, el).some(a => {
    if (a.link?.elementId !== other.id || !isBearingPort(a)) return false;
    const b = mate.find(p => p.ref.port === a.link?.port);
    if (!b || b.link?.elementId !== el.id || b.link.port !== a.ref.port || b.systemKind !== a.systemKind || !isBearingPort(b)) return false;
    if (Math.abs(a.direction.z) < 0.999 || a.direction.z * b.direction.z > -0.999) return false;
    const p = a.absolute, q = b.absolute;
    if (Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z) > 1) return false;
    // Require the indexed exterior face AND material at the seat, never the bounds alone.
    const onFace = (part: BodyRecord, point: P3, normal: number): boolean =>
      Math.abs((normal > 0 ? part.box.max.z : part.box.min.z) - point.z) <= epsilonMm &&
      part.pieces().some(piece => distance(piece, { points: [point], normals: [], edges: [] }) <= epsilonMm);
    return onFace(body, p, a.direction.z) && onFace(seat, q, b.direction.z);
  });
}
