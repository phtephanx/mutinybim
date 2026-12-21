import {
  drawnWidth, fittingBody, flexPoints, insulationEnvelope, segmentRings, sizeHeight, sizeWidth, runInsulationSchema, runOuterSize, runSizeSchema,
  type ModelState, type Ring, type RunFitting, type RunPoint, type RunSegment, type RunSize,
} from "@permitzip/bim-kernel";
import { moveExtrusionBox } from "./move-oriented-envelope";
import { type Aabb, type Convex, type P3 } from "@permitzip/bim-lint";

export class MoveEnvelope {
  private readonly lo: Record<keyof P3, number> = { x: Infinity, y: Infinity, z: Infinity };
  private readonly hi: Record<keyof P3, number> = { x: -Infinity, y: -Infinity, z: -Infinity };
  private failed = false;
  constructor(private readonly floorMm: number) {}
  cover(center: RunPoint, radius: number | P3 = 0): void {
    for (const k of ["x", "y", "z"] as const) {
      const c = center[k] + (k === "z" ? this.floorMm : 0);
      const r = typeof radius === "number" ? radius : radius[k];
      if (!Number.isFinite(c) || !Number.isFinite(r) || r < 0) this.failed = true;
      this.lo[k] = Math.min(this.lo[k], c - r);
      this.hi[k] = Math.max(this.hi[k], c + r);
    }
  }
  ring(r: Ring): void {
    // All ring styles lie in the parallelogram c +/- a +/- b; for a round/ellipse the
    // support along a world axis is hypot(a_i,b_i). Oval (stadium) uses the wider box.
    const radius = (k: keyof P3): number => r.shape === "round" ? Math.hypot(r.a[k], r.b[k]) : Math.abs(r.a[k]) + Math.abs(r.b[k]);
    const extent = { x: radius("x"), y: radius("y"), z: radius("z") };
    this.cover(r.center, extent);
    if (r.saddle) {
      // ringPoint projects the rim onto the host cylinder. Its height along
      // the normal is in [0, radius], even between sampled mesh vertices.
      const { normal: n, origin: o, radius: hostRadius } = r.saddle;
      const h = (r.center.x - o.x) * n.x + (r.center.y - o.y) * n.y + (r.center.z - o.z) * n.z;
      const spread = extent.x * Math.abs(n.x) + extent.y * Math.abs(n.y) + extent.z * Math.abs(n.z);
      for (const shift of [-h - spread, hostRadius - h + spread]) {
        this.cover({ x: r.center.x + shift * n.x, y: r.center.y + shift * n.y, z: r.center.z + shift * n.z }, extent);
      }
    }
  }
  result(): Aabb | null {
    if (this.failed || !["x", "y", "z"].every(k => this.lo[k as keyof P3] <= this.hi[k as keyof P3])) return null;
    const min = { ...this.lo }, max = { ...this.hi };
    for (const k of ["x", "y", "z"] as const) {
      // Outward guard includes roundoff and display float conversion. It also creates
      // a usable box for an otherwise planar fitting (a sheet or a cap disc).
      const pad = 1e-5 + Math.max(Math.abs(min[k]), Math.abs(max[k]), 1) * 2 ** -22;
      min[k] -= pad;
      max[k] += pad;
      if (!Number.isFinite(min[k]) || !Number.isFinite(max[k])) return null;
    }
    return { min, max };
  }
}

function outerRadius(size: RunSize): number {
  const w = drawnWidth(size), h = size.shape === "rect" || size.shape === "oval" ? sizeHeight(size) : w;
  if (!(w > 0 && h > 0)) return NaN;
  return size.shape === "rect" || size.shape === "oval" ? Math.hypot(w, h) / 2 : w / 2;
}
type MoveRouteGeometry = { readonly ok: true; readonly wrapMm: number } |
  { readonly ok: false; readonly reason: string };

/** Trust dimensions at the proof boundary, not just at the command parser.
 * Imported/replayed snapshots may hold older or malformed records. A stored
 * zero wrap is equivalent to no wrap; unlike an authoring edit it need not
 * meet the minimum thickness of a physical insulation product.
 */
export function moveRouteGeometry(el: RunFitting | RunSegment): MoveRouteGeometry {
  const points = el.kind === "run_segment" ? [el.start,el.end,...(el.flex?.path ?? [])]
    : [el.position,...el.ports.map(p => p.position)];
  if (!points.every(p => Number.isFinite(p?.x) && Number.isFinite(p?.y) && Number.isFinite(p?.z)))
    return {ok:false,reason:"invalid-run-placement"};
  const sections = el.kind === "run_segment" ? [el.size] : el.ports.map(p => p.size);
  if (!sections.every(section => runSizeSchema.safeParse(section).success)) return {ok:false,reason:"invalid-run-section"};

  const ins = el.insulation;
  if (ins === undefined) return {ok:true,wrapMm:0};
  if (!ins || (ins.kind !== "liner" && ins.kind !== "wrap") ||
    !Number.isFinite(ins.thicknessMm) || ins.thicknessMm < 0 ||
    ins.thicknessMm !== 0 && !runInsulationSchema.safeParse(ins).success) return {ok:false,reason:"invalid-run-insulation"};
  return {ok:true,wrapMm:ins.kind === "wrap" ? ins.thicknessMm : 0};
}

/** Candidate-only envelope of the represented route. The drawing loft joins each pair
 * of ring outlines linearly (no extrapolation for smooth, curved, segmented or mitred
 * fittings). Each complete analytic ring is contained, hence so is its entire ruled
 * span to the next ring and every output triangle, not merely sampled vertices.
 * Truly absent geometry without an enclosing authored basis is not empty space. */
export function moveFittingEnvelope(model: ModelState, el: RunFitting): Aabb | null {
  const level = model.elements[el.levelId];
  const valid = moveRouteGeometry(el);
  if (level?.kind !== "level" || !valid.ok) return null;
  const wrap = valid.wrapMm;
  const out = new MoveEnvelope(level.elevationMm);
  const body = fittingBody(model.elements, el);
  const hasTubes = body.tubes.some(t => t.rings.length >= 2);
  const hasPlates = body.plates.some(p => p.kind === "disc" || p.points.length >= 2);
  if (!hasTubes && !hasPlates && el.family !== undefined && el.domain !== "conduit") return null;
  if (hasTubes || hasPlates) {
    for (const tube of body.tubes) for (const r of tube.rings) out.ring(r);
    for (const plate of body.plates) {
      if (plate.kind === "disc") out.ring(plate.ring);
      else for (const p of plate.points) {
        out.cover(p);
        out.cover({ x: p.x + plate.extrude.x, y: p.y + plate.extrude.y, z: p.z + plate.extrude.z });
      }
    }
    if (wrap > 0) {
      const grown = insulationEnvelope(model, el);
      // A declared wrap without a resolved body cannot certify its clearance.
      if (grown.length === 0) return null;
      for (const tube of grown) for (const r of tube.rings) out.ring(r);
    }
  }
  // A port-to-insertion swept section is within both endpoints expanded by its
  // section circumradius, for every orientation. The stock hub is the viewer's
  // explicitly specified box/cylinder at the insertion point (native-geometry
  // runSolids fallback); the max dimension/2 times its 1.12 (1.02 cap) factor.
  // Include both representations when consumers fall back, not a nominal hub alone.
  if (!(hasTubes || hasPlates) || !hasTubes || el.domain === "conduit" || el.family === undefined) {
    const first = el.ports[0]?.size;
    if (!first || wrap > 0 && !hasTubes) return null;
    const factor = el.fittingType === "cap" ? 1.02 : 1.12;
    out.cover(el.position, factor * Math.max(sizeWidth(first), sizeHeight(first)) / 2);
    for (const port of el.ports) {
      if (!port.size) return null;
      const radius = outerRadius(port.size);
      out.cover(el.position, radius);
      out.cover(port.position, radius);
    }
  }
  return out.result();
}

/** Ends and continuous section bounds, accounting for cutback and insulation. Cover
 * also the uncut endpoints because some readers draw the uncut/insulated segment.
 * Flex uses the stored polyline and a round-section enclosure, never a witness. */
export function moveRunEnvelope(model: ModelState, el: RunSegment): Aabb | null {
  const level = model.elements[el.levelId];
  const valid = moveRouteGeometry(el);
  if (level?.kind !== "level" || !valid.ok) return null;
  const wrap = valid.wrapMm;
  if (el.flex) {
    if (el.domain !== "duct" || el.size.shape !== "round" || !(el.size.diameter > 0)) return null;
    // flexRings uses only these stored vertices and the circular section. Both
    // production lofts and the IFC flex insulation spans stay between rings.
    const out = new MoveEnvelope(level.elevationMm);
    for (const center of flexPoints(el)) out.cover(center, el.size.diameter / 2 + wrap);
    return out.result();
  }
  const rings = segmentRings(model.elements, el);
  if (!(rings.lengthMm > 0)) return null;
  const out = new MoveEnvelope(level.elevationMm);
  const expand = (ring: Ring, at: RunPoint): Ring => {
    const grow = (v: RunPoint): RunPoint => {
      const len = Math.hypot(v.x, v.y, v.z);
      const f = len > 0 ? (len + wrap) / len : NaN;
      return { x: v.x * f, y: v.y * f, z: v.z * f };
    };
    return { ...ring, center: at, a: grow(ring.a), b: grow(ring.b) };
  };
  if (el.domain === "duct" && (el.size.shape === "rect" || el.size.shape === "round") &&
    Math.hypot(el.end.x - el.start.x, el.end.y - el.start.y) > 0.05 * Math.hypot(el.end.z - el.start.z, el.end.x - el.start.x, el.end.y - el.start.y)) {
    // Non-plumb rectangular/round duct uses the same transverse frame in the loft and the rigid swept body.
    for (const r of [rings.start, rings.end, expand(rings.start, el.start), expand(rings.end, el.end)]) out.ring(r);
  } else {
    // Different reader orientation or oval simplification: bound even the widest
    // orientation and the circle some renderers use for a non-rectangular shape.
    const r = outerRadius(el.size) + Math.SQRT2 * wrap;
    for (const at of [el.start, el.end, rings.start.center, rings.end.center]) out.cover(at, r);
  }
  for (const tube of insulationEnvelope(model, el)) for (const ring of tube.rings) out.ring(ring);
  return out.result();
}

/** A closed, straight, uncut sloped rectangular duct. Each cross section
 * is a parallelogram in the section plane; the full body is the affine loft
 * between its sections. Include unrounded wrap (viewer skin) and rounded
 * wrap (other readers), whichever projects the larger transverse extents.
 * The shallow viewer box uses the same longitudinal/pitch frame. No linked
 * cuts, risers, flex, open sections or curved fittings are certified here.
 */
export function moveSlopedDuctOuter(model:ModelState,el:RunSegment,wrapMm:number):Convex|null {
  if(el.domain!=="duct"||el.size.shape!=="rect"||el.size.openWallMm!==undefined||el.flex||
    el.links.start||el.links.end) return null;
  const floor=model.elements[el.levelId];
  if(floor?.kind!=="level") return null;
  const axis={x:el.end.x-el.start.x,y:el.end.y-el.start.y,z:el.end.z-el.start.z};
  const plan=Math.hypot(axis.x,axis.y);
  if(!(Math.abs(axis.z)>1e-6&&plan>0.01&&plan>0.05*Math.hypot(plan,axis.z))) return null;
  const section=segmentRings(model.elements,el);
  if(!(section.lengthMm>0)) return null;
  const rounded=runOuterSize(el.size,el.insulation);
  if(rounded.shape!=="rect") return null;
  const width=Math.max(el.size.width+2*wrapMm,rounded.width)/2;
  const height=Math.max(el.size.height+2*wrapMm,rounded.height)/2;
  const points:P3[]=[];
  for(const r of [section.start,section.end]){
    const a=width/Math.hypot(r.a.x,r.a.y,r.a.z), b=height/Math.hypot(r.b.x,r.b.y,r.b.z);
    for(const i of [-1,1]) for(const j of [-1,1]) points.push({
      x:r.center.x+i*a*r.a.x+j*b*r.b.x,
      y:r.center.y+i*a*r.a.y+j*b*r.b.y,
      z:floor.elevationMm+r.center.z+i*a*r.a.z+j*b*r.b.z,
    });
  }
  return moveExtrusionBox(points,axis);
}
