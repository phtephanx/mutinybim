import type { BimElement } from "@permitzip/bim-kernel";
import { growAabb, sharedCentre, type P3 } from "../../geometry/convex";
import { levelElevation } from "../../shapes";
import { clip, feet } from "../format";
import type { RuleDef } from "../registry";

type Run = Extract<BimElement, { kind: "run_segment" }>;
const delta = (a: P3, b: P3) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const dot = (a: P3, b: P3) => a.x * b.x + a.y * b.y + a.z * b.z;
const length = (a: P3) => Math.hypot(a.x, a.y, a.z);

/** Project the other run onto this run's 3D centreline, in either direction.
 * Test separation at both ends of the common interval, including sloping and vertical runs. */
function commonLength(a: Run, b: Run, levelDeltaMm: number): number {
  const d = delta(a.end, a.start), e = delta(b.end, b.start);
  const size = length(d);
  if (!size || !length(e)) return 0;
  const u = { x: d.x / size, y: d.y / size, z: d.z / size };
  const projection = dot(u, e);
  if (Math.abs(projection) < length(e) * Math.cos(2 * Math.PI / 180)) return 0;
  // Endpoints are stored relative to their own levels. Direction is translation invariant.
  const offset = delta(b.start, a.start);
  offset.z += levelDeltaMm;
  const start = dot(u, offset), end = start + projection;
  const lo = Math.max(0, Math.min(start, end)), hi = Math.min(size, Math.max(start, end));
  if (hi - lo < 100 - 1e-6) return 0;
  for (const t of [lo, hi]) {
    const s = (t - start) / projection;
    if (Math.hypot(offset.x + e.x * s - u.x * t, offset.y + e.y * s - u.y * t, offset.z + e.z * s - u.z * t) > 150 + 1e-6) return 0;
  }
  return hi - lo;
}

export const DUPLICATE_PIPE_RULE: RuleDef = {
  id: "duplicate-run", version: 1, pack: "coordination", severity: "warning",
  title: "Nearly parallel same-service pipes share at least 100 mm within 150 mm",
  scope: "element", kinds: ["run_segment"], reads: ["mep_system"],
  run(ctx, el) {
    if (el.kind !== "run_segment" || el.domain !== "pipe" || el.flex) return;
    const body = ctx.body(el.id), service = ctx.model.elements[el.systemId];
    if (!body || service?.kind !== "mep_system") return;
    for (const other of ctx.bodiesNear(growAabb(body.box, 150))) {
      if (!other.elementId || other.elementId === el.id || body.layer !== other.layer) continue;
      const run = ctx.model.elements[other.elementId];
      if (run?.kind !== "run_segment" || run.domain !== "pipe" || run.flex) continue;
      if (!ctx.coexists(el.id, run.id)) continue;
      const system = ctx.model.elements[run.systemId];
      if (system?.kind !== "mep_system" || service.systemKind !== system.systemKind) continue;
      const [a, b] = el.id < run.id ? [el, run] : [run, el];
      const overlap = commonLength(a, b, levelElevation(ctx.model.elements, b.levelId) - levelElevation(ctx.model.elements, a.levelId));
      if (!overlap) continue;
      const c = sharedCentre(body.box, other.box);
      ctx.emit({
        rule: "duplicate-run", severity: "warning", elementIds: [a.id, b.id],
        at: { level: ctx.levelNameOf(a), x_ft: feet(c.x), y_ft: feet(c.y), z_ft: feet(c.z) },
        message: clip(`${service.systemKind} pipes ${a.id} and ${b.id} overlap for ${Math.round(overlap)} mm within 150 mm. Check for double counting.`),
      });
    }
  },
};

/** Proximity is a review list, not a clash. Keep it out of the automatic warnings. */
export const NEARBY_FAMILY_RULE: RuleDef = {
  id: "nearby-family", version: 1, pack: "coordination", severity: "info",
  title: "Two parts of one family are less than 1 m apart on one level",
  scope: "element", kinds: ["part"], reads: ["part_type"],
  run(ctx, el) {
    if (el.kind !== "part" || el.planned !== undefined) return;
    const body = ctx.body(el.id), type = ctx.model.elements[el.typeId];
    if (!body || type?.kind !== "part_type") return;
    for (const other of ctx.bodiesNear(growAabb(body.box, 1000))) {
      if (!other.elementId || other.elementId === el.id || body.layer !== other.layer) continue;
      const part = ctx.model.elements[other.elementId];
      if (part?.kind !== "part" || part.planned !== undefined || part.levelId !== el.levelId) continue;
      if (!ctx.coexists(el.id, part.id)) continue;
      const peer = ctx.model.elements[part.typeId];
      if (peer?.kind !== "part_type" || peer.definition.familyName !== type.definition.familyName) continue;
      const distance = Math.hypot(el.position.x - part.position.x, el.position.y - part.position.y, (el.offsetMm ?? 0) - (part.offsetMm ?? 0));
      if (distance >= 1000) continue;
      const c = sharedCentre(body.box, other.box);
      ctx.emit({
        rule: "nearby-family", severity: "info", elementIds: [el.id, part.id].sort(),
        at: { level: ctx.levelNameOf(el), x_ft: feet(c.x), y_ft: feet(c.y), z_ft: feet(c.z) },
        message: clip(`Two ${type.definition.familyName} parts are ${Math.round(distance)} mm apart. Check their placements.`),
      });
    }
  },
};
