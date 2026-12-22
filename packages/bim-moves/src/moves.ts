import { slideContactInterval } from "./slide-contact";
import type { MoveLink } from "./linked-bounds";
import {
  copyPoint, copyVector, typicalOf, virtualCopyId, PART_MOUNTS, resolvedColumnSpan, resolvedModelBoxes, type TypicalCopy, type TypicalSpec,
  memberSectionOutline, statedBeamDimensions, activeClassRegistry, canonicalJson, classSolidsFace, classSolidsOf, elementTypeValue, elementValues, hostedIds, importedBodyGeometryKey, joinsChangeNothing, kindRowOf, lineJoinsOf, mountedGeometry, mountPoint,
  partBaseMm, partToWorld, runOuterSize, sha256HexOf, wallBodyProfile, type BimElement, type ModelState, type PartInstance, type ResolvedSlider, type Vec3,
} from "@permitzip/bim-kernel";
import { aabbOfPoints, aabbOverlap, boxConvex, p3, type Aabb, type Convex, type P3 } from "@permitzip/bim-lint";
import { moveCeilingEnvelope, moveClassEnvelope, moveStairOuter, moveWallBinding, moveWallEnvelope } from "./move-building-envelope";
import { moveParkedModeledPart } from "./move-parked-part";
import { moveFittingEnvelope, moveRouteGeometry, moveRunEnvelope, moveSlopedDuctOuter } from "./move-run-envelope";
import { classSolidConvexes, elementShape, partPieces, partPrimitives, placedFloor } from "@permitzip/bim-lint";

/** Complete native model, one placed body; displacements from its parked pose in its own frame. */
export interface StraightMove {
  partId: string; kind: "slide" | "unsupported"; localAxis: Vec3; fromMm: number; toMm: number;
}
/** Host-independent order: the basis hash must not depend on the runtime's locale collation. */
const byCodePoint = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
export interface MoveUncertainty {
  readonly obstacleId: string;
  readonly reason: string;
  /** The earliest the obstacle could matter. 0 if no spatial enclosure is known. */
  readonly earliestPossibleMm: number;
  /** The first intersecting span of the enclosure, not a contact interval. */
  readonly possibleSpanMm: readonly [number, number] | null;
}
export interface MovePrefix {
  /** Proof from the requested starting pose up to this travel (exclusive unless `includesLimit`). */
  readonly distanceMm: number;
  readonly includesLimit: boolean;
  readonly limits: readonly { readonly kind: "witness" | "uncertainty"; readonly obstacleId: string }[];
}
export interface MoveAnswer {
  state: "clear" | "blocked" | "not-proven";
  contacts: { obstacleId: string; enterMm: number; exitMm: number }[];
  unresolved: string[];
  unresolvedEvidence: readonly MoveUncertainty[];
  prefix: MovePrefix;
  /** May be null even when contacts exist: an earlier obstacle wasn't resolved. */
  firstContactMm: number | null;
  /** All travel strictly below this distance was checked; not a pose safe to commit. */
  clearBeforeMm: number;
  /** A reference is a certified analysis input, not obstacle geometry. */
  coverage: { id: string; grade: "exact" | "outer" | "unknown" | "reference"; reason: string }[];
  basis: { modelId: string; revision: number; moveKey: string; geometryKey: string; contact: "closed"; toleranceMm: 0 };
}
export function isMoveAnswerCurrent(a: MoveAnswer, b: MoveAnswer): boolean {
  return a.basis.modelId === b.basis.modelId && a.basis.revision === b.basis.revision &&
    a.basis.moveKey === b.basis.moveKey && a.basis.geometryKey === b.basis.geometryKey;
}
type Body = { pieces: readonly Convex[]; grade: "exact" | "outer" | "unknown" | "reference"; reason: string; residency?: unknown };
const unknown = (reason: string, residency?: unknown): Body => ({pieces: [], grade: "unknown", reason, residency});
const finite = (v: P3) => [v.x,v.y,v.z].every(Number.isFinite);
const valid = (c: Convex) => c.points.length >= 4 && c.normals.length >= 3 && c.edges.length >= 3 && [...c.points,...c.normals,...c.edges].every(finite);
function parts(pieces: readonly Convex[], grade: "exact" | "outer", reason: string): Body {
  return pieces.length && pieces.every(valid) ? {pieces, grade, reason} : unknown("invalid-or-empty-solid");
}
function translate(c: Convex, direction: P3, s: number): Convex {
  return {...c, points:c.points.map(p => p3(p.x + s*direction.x, p.y + s*direction.y, p.z + s*direction.z))};
}
function axisOf(part: PartInstance, local: Vec3): P3 | null {
  const [a,b,c] = mountPoint(part.mount,local), n = Math.hypot(a,b,c);
  if (!Number.isFinite(n) || n === 0) return null;
  const xy = partToWorld({position:{x:0,y:0}, rotationDeg:part.rotationDeg},{x:a/n,y:b/n});
  return p3(xy.x,xy.y,c/n);
}
// Explicitly nonphysical records; unknown/new kinds are NOT silently omitted.
const nonphysical = new Set(["level","part_type","element_type","view","view_template","sheet","tag","dimension","viewport",
  "drawing_item","grid","room","space","zone","space_separator","reference_plane","mounting_plane","mep_system","service_link",
  // Typed model metadata: service sizing records/demand anchors, project coordinate datums,
  // records of decisions/lifecycle, and an underlay drawn as a 2-D reference only. No
  // inference from an id, missing body, or class prefix (an electrical panel is a Part).
  "service_catalog","load_point","site","organization","determination","rule","divergence",
  "construction_stage","issued_artifact","submittal","question","drawing_underlay"]);
/** A regular INSCRIBED ring from the analytic drawing is not an outer bound. Move its vertices
 * to the circumscribed ring in the same plane (any circle at this radius is then contained). */
function outerCylinder(p: Convex): Convex {
  const n = p.points.length/2;
  const points: P3[] = [];
  for (let k=0; k<2; k++) {
    const ring = p.points.slice(n*k,n*(k+1));
    const center = p3(0,0,0);
    const sum = ring.reduce((s,q) => p3(s.x+q.x,s.y+q.y,s.z+q.z),center);
    const c = p3(sum.x/n,sum.y/n,sum.z/n), f = (1 + 1e-12)/Math.cos(Math.PI/n);
    for (const q of ring) points.push(p3(c.x+(q.x-c.x)*f,c.y+(q.y-c.y)*f,c.z+(q.z-c.z)*f));
  }
  return {...p,points};
}
/** A beam or column the kernel draws itself. A plain rectangle of a stated size is exactly the drawn solid, so it may
 * witness contact. An outlined section, a hosted cut or a top the viewer trims under a slab only rules contact out. */
function kernelDrawnMember(els: ModelState["elements"], e: Extract<BimElement, {kind:"beam"|"column"}>, byName: (name:string)=>number|null, trimmed=false): Body {
  // A class this build doesn't know may have a body we can't see.
  if(e.classId && !activeClassRegistry().getClass(e.classId)) return unknown("member-class-not-known");
  const s=elementShape(els,e,byName);
  if(!s || s.layer !== undefined) return unknown("world-geometry-not-resolved");
  const exact=!trimmed && !memberSectionOutline(e) && hostedIds(els,e.id).length===0;
  return parts(s.pieces(),exact?"exact":"outer",exact?"plain-rectangular-"+e.kind:"own-section-or-trimmed-"+e.kind);
}
function body(m: ModelState, e: BimElement, byName: (name:string)=>number|null, obstacle:boolean, levels: readonly Extract<BimElement, {kind:"level"}>[]): Body {
  const els=m.elements;
  if (obstacle) {
    const row=kindRowOf(e.kind);
    const evidence=row?.moveObstacle?.(e,els);
    if (evidence?.mode==="unresolved") return unknown(evidence.reason,e);
    if (evidence?.mode==="reference" && !row?.solid && !row?.displaySupplement &&
      !classSolidsFace(e,els,activeClassRegistry())) {
      // Keep the excluded record in the coverage and stability receipt. An
      // explicit reference is not a silent skip of a bodiless physical kind.
      return {pieces:[],grade:"reference",reason:evidence.reason,residency:e};
    }
  }
  if (e.kind === "part") {
    const t=els[e.typeId];
    if (e.planned || t?.kind !== "part_type" || els[e.levelId]?.kind !== "level") return unknown("part-placement-or-type-missing");
    const def=t.definition;
    if (e.curbMm !== undefined && e.curbMm !== 0) return unknown("part-curb-not-bounded");
    if (e.mount !== undefined && !PART_MOUNTS.includes(e.mount)) return unknown("unknown-part-mount");
    const intake = e.intakes || def.connectors?.some(c=>c.intake);
    const boxes = def.model && !intake ? resolvedModelBoxes(def, e.values) : null;
    if ((def.model && !boxes) || intake) {
      const imports = def.model?.features.filter(f=>f.kind==="imported").map(f=>{
        return [f.body.contentHash, importedBodyGeometryKey(f.body,"fine")];
      });
      if (obstacle && def.model && !imports?.length) {
        const envelope=moveParkedModeledPart(m,e,def);
        if (envelope) return parts(envelope,"outer","saved-modeled-rectangular-extrusion-envelope");
      }
      return unknown(imports?.some(x=>!x[1]) ? "unloaded-imported-body" : "unsupported-modeled-or-intake-body", imports);
    }
    const r=boxes ? { prims: mountedGeometry(boxes,e.mount) } : partPrimitives(t,e);
    if ("error" in r || !r.prims.length) return unknown("unresolved-primitives");
    let exact=true;
    const pieces:Convex[]=[];
    const base=partBaseMm(m,e);
    for(const prim of r.prims) {
      // The clash resolver splits notched extrusions. Every piece can limit the slide.
      const resolved=partPieces(e,[prim],base);
      if(!resolved.length) return unknown("invalid-native-primitive");
      if(prim.kind!=="box") exact=false;
      for(const piece of resolved) pieces.push(prim.kind==="cylinder" ? outerCylinder(piece) : piece);
    }
    return parts(pieces,exact?"exact":"outer",exact?"placed-boxes":"circumscribed-or-hulled-primitive");
  }
  if (e.kind==="beam") {
    const z=placedFloor(els,e,byName); if(z.layer!==null) return unknown("beam-level-missing");
    const s=classSolidsOf(e,{elements:els,floorMm:z.floorMm},activeClassRegistry(),"check");
    // No class body: the kernel draws this beam itself, as its own outline or its stated width and depth.
    // The 200 x 400 drawing default is a placeholder and stays unknown.
    if(s===null) {
      if(e.placement?.kind!=="line" || e.placement.lateral!=="center" || !memberSectionOutline(e) && !statedBeamDimensions(els,e))
        return unknown("beam-size-or-placement-not-stated");
      return kernelDrawnMember(els,e,byName);
    }
    if(!s.length || !s.every(p=>p.resolvedSection && p.shape.form==="prisms"))
      return unknown("beam-section-not-certified");
    // Only the envelope is certified in V1; never promote fallback or rounded profiles.
    const p=classSolidConvexes(s);
    return parts(p,"outer","resolved-section-prisms");
  }
  if (e.kind === "run_fitting") {
    const valid = moveRouteGeometry(e);
    if (!valid.ok) return unknown(valid.reason);
    const box = moveFittingEnvelope(m, e);
    return box ? parts([boxConvex(box)], "outer", "fitting-body-and-wrap-envelope") : unknown("fitting-body-not-bounded");
  }
  if (e.kind === "run_segment") {
    if (els[e.levelId]?.kind !== "level") return unknown("run-level-missing");
    const route = moveRouteGeometry(e);
    if (!route.ok) return unknown(route.reason);
    // Only a closed rectangular duct with no cutbacks, bend, differing elevation
    // or alternative open section may witness contact in V1.
    if (e.domain === "duct" && e.size.shape === "rect" && e.size.openWallMm === undefined && !e.flex &&
      !e.links.start && !e.links.end && e.start.z === e.end.z) {
      const outer = runOuterSize(e.size,e.insulation);
      // The legacy lint helper rounds a wrap to 0.001 mm whereas the
      // drawn insulation rings have the raw dimensions. If they differ,
      // the positive proof falls back to the conservative route envelope.
      if (outer.shape === "rect" && outer.width === e.size.width + 2 * route.wrapMm &&
        outer.height === e.size.height + 2 * route.wrapMm) {
        const s = elementShape(els, e, byName);
        return s ? parts(s.pieces(), "exact", "level-rectangular-duct-with-insulation") : unknown("duct-shape-unavailable");
      }
    }
    const narrow=moveSlopedDuctOuter(m,e,route.wrapMm);
    if(narrow&&valid(narrow)) return parts([narrow],"outer","sloped-rectangular-duct-local-envelope");
    const box = moveRunEnvelope(m, e);
    return box ? parts([boxConvex(box)], "outer", "swept-run-and-wrap-envelope") : unknown("run-body-not-bounded");
  }
  const outerBox = (b: Aabb | null, good: string, bad: string) =>
    b ? parts([boxConvex(b)], "outer", good) : unknown(bad);
  if (String(e.kind) === "architecture.stair") {
    const pieces = moveStairOuter(m, e);
    return pieces ? parts(pieces, "outer", "whole-stair-with-guards-and-landings") : unknown("whole-stair-envelope-unavailable");
  }
  if(e.kind==="ceiling") return outerBox(moveCeilingEnvelope(m,e,levels),"ceiling-board-and-soffit-skirt","ceiling-body-not-bounded");
  if(e.kind==="slab" && (e.placement?.kind==="area" && e.placement.slope)) return unknown("sloping-slab");
  if(e.kind==="wall") {
    if (e.classId && e.classId !== "arch.wall") return unknown("wall-class-not-bounded");
    const binding=moveWallBinding(m,e);
    if (binding==="unresolved") return unknown("wall-bound-body-missing-or-stale");
    const joins=lineJoinsOf(els,e.id);
    const profiled=wallBodyProfile(e) || e.endAttachments;
    const curtain=elementTypeValue(els,e,"architecture.wall_function")==="CURTAIN";
    const hosted=hostedIds(els, e.id).length > 0;
    if(binding==="resolved" || e.height<300 || profiled || curtain || hosted || joins && !joinsChangeNothing(joins))
      return outerBox(moveWallEnvelope(m,e),binding==="resolved"?"verified-bound-wall-envelope":"joined-or-profiled-wall-envelope","wall-body-not-bounded");
    if(e.placement && (e.placement.kind!=="line" || e.placement.lateral!=="center") ||
      !(e.height>0 && e.thickness>0)) return unknown("unsupported-wall-placement");
  }
  if (e.kind === "column") {
    const floor = placedFloor(els, e, byName);
    const span = floor.layer === null && resolvedColumnSpan(els, e, floor.floorMm);
    if (!span || (span.topLevelId && span.heightMm < 300)) return unknown("column-span-not-bounded");
    // A legacy concrete column can carry the same outline, cuts and top tie
    // without a class. Resolve both through the same evidence check.
    const drawn = e.classId
      ? classSolidsOf(e,{elements:els,floorMm:floor.floorMm},activeClassRegistry(),"check")===null
      : e.material==="concrete";
    if (drawn) return kernelDrawnMember(els,e,byName,Boolean(span.topLevelId));
  }
  if (e.kind!=="wall" && e.kind!=="slab")
    return outerBox(moveClassEnvelope(m,e),"registered-whole-solid-envelope","unsupported-physical-record:"+e.kind);
  const s=elementShape(els,e,byName);
  if(!s || s.layer !== undefined) return unknown("world-geometry-not-resolved");
  const cut=hostedIds(els, e.id).length > 0;
  return parts(s.pieces(),cut?"outer":"exact",cut?"uncut-host-envelope":e.kind==="slab"?"flat-slab-with-authored-holes":"plain-wall");
}

/** Transform the resolved body, including off-centre features and reflected
 * normals. Replacing only the part yaw loses handedness and hosted geometry. */
function copiedBody(source: Body, spec: TypicalSpec, copy: TypicalCopy): Body {
  if (!source.pieces.length) return source;
  const point = (p: P3) => ({ ...copyPoint(spec, copy, p), z: p.z });
  const vector = (p: P3) => ({ ...copyVector(copy, p), z: p.z });
  const pieces = source.pieces.map(c => ({
    points: c.points.map(point), normals: c.normals.map(vector), edges: c.edges.map(vector),
  }));
  return pieces.every(valid) ? { ...source, pieces } : unknown("invalid-typical-transform");
}

/** Recompute from the current snapshot. Candidate discovery deliberately starts with the record
 * set, not the lint index: that index drops bodiless records, slabs, and some linked kinds. */
/** `links` is required: pass `linkedMoveBounds(sources, complete)`. `[]` attests a complete
 * native-only model with no linked models at all; an unknown inventory is `linkedMoveBounds([])`. */
export function checkStraightMove(model: ModelState, spec: StraightMove, links: readonly MoveLink[]): MoveAnswer {
  return checkTravel(model, spec, links, model.elements[spec.partId]);
}

/** Only the moving instance is projected. All stationary copies and indexes
 * continue to use the saved model, including when parked at the other end. */
function checkTravel(model: ModelState, spec: StraightMove, links: readonly MoveLink[], movers: BimElement | undefined): MoveAnswer {
  const obstacleBodies: [string, Body][]=[];
  const native = elementValues(model.elements).sort((a,b)=>byCodePoint(a.id,b.id));
  // Multiple levels can share a display name. Never choose one by insertion order.
  const levels = native.filter(e => e.kind === "level");
  const elevations = new Map<string, number | null>();
  for (const level of levels) elevations.set(level.name, elevations.has(level.name) ? null : level.elevationMm);
  const byName = (name: string) => elevations.get(name) ?? null;
  const read = (e:BimElement, obstacle:boolean):Body => { try { return body(model,e,byName,obstacle,levels); } catch { return unknown("geometry-unavailable"); } };
  const moving = movers?.kind==="part" ? read(movers,false) : unknown("missing-moving-part");
  for (const e of native) {
    if (nonphysical.has(e.kind)) continue;
    const typical = typicalOf(model.elements, e);
    if (e.id === spec.partId && !typical?.spec.copies.length) continue;
    const original = read(e, true);
    if (e.id !== spec.partId) obstacleBodies.push([e.id, original]);
    if (!typical) continue;
    for (const copy of typical.spec.copies) {
      const id = virtualCopyId(typical.groupId, { mark: copy.mark, copy }, e.id);
      obstacleBodies.push([id, copiedBody(original, typical.spec, copy)]);
    }
  }
  for(const l of links) {
    if (l.emptySource && !l.bound) continue; // Still included in the basis below.
    const b=l.bound;
    const ok=b && finite(b.min) && finite(b.max) && b.max.x>b.min.x && b.max.y>b.min.y && b.max.z>b.min.z;
    obstacleBodies.push([l.id,ok?parts([boxConvex(b)],"outer","host-world-outer-bound"):unknown("no-trusted-link-bound")]);
  }
  const hash=(v:unknown)=>sha256HexOf(canonicalJson(v));
  const basis:MoveAnswer["basis"]={modelId:model.modelId, revision:Number(model.revision),moveKey:hash(spec),
    geometryKey:hash([moving,obstacleBodies,links]),contact:"closed",toleranceMm:0};
  // Receipt notes for what is drawn but never swept. Coverage only: they are not geometry, so
  // they stay out of geometryKey (a render asset must not expire a travel answer).
  const note=(id:string,reason:string)=>{
    const e=model.elements[id], t=e?.kind==="part" ? model.elements[e.typeId] : undefined;
    return t?.kind==="part_type" && t.definition.visualAsset ? reason+"; render-asset-not-swept" : reason;
  };
  const massing=native.filter(e=>e.kind==="site" && e.visualContext?.surroundingMassing?.length)
    .map(e=>({id:e.id+"/context-massing",grade:"reference" as const,reason:"site-context-massing-not-swept"}));
  const coverage:MoveAnswer["coverage"]=[{id:spec.partId,grade:moving.grade,reason:note(spec.partId,moving.reason)}];
  const fail=(reason:string):MoveAnswer=>({state:"not-proven",contacts:[],unresolved:[spec.partId],
    unresolvedEvidence:[{obstacleId:spec.partId,reason,earliestPossibleMm:0,possibleSpanMm:null}],
    prefix:{distanceMm:0,includesLimit:false,limits:[{kind:"uncertainty",obstacleId:spec.partId}]},firstContactMm:null,clearBeforeMm:0,
    coverage:[...coverage,{id:spec.partId, grade:"unknown",reason}],basis});
  if(spec.kind!=="slide") return fail("unsupported-path");
  const dir=movers?.kind==="part" ? axisOf(movers,spec.localAxis) : null;
  const length=Math.abs(spec.toMm-spec.fromMm);
  if(!dir || !finite(dir) || !Number.isFinite(length) || moving.grade==="unknown") return fail("invalid-or-unresolved-move");
  const delta=spec.toMm>=spec.fromMm?dir:p3(-dir.x,-dir.y,-dir.z);
  const start=moving.pieces.map(c=>translate(c,dir,spec.fromMm));
  // A swept AABB only excludes distant convex pairs. It cannot suppress
  // unknown records or turn an enclosing box into a contact.
  const swept = aabbOfPoints(start.flatMap(c => [...c.points, ...translate(c, delta, length).points]));
  const contacts:MoveAnswer["contacts"]=[], unresolved:string[]=[];
  const unresolvedEvidence:MoveUncertainty[]=[];
  for(const [id,o] of obstacleBodies) {
    coverage.push({id,grade:o.grade,reason:note(id,o.reason)});
    if (o.grade === "reference") continue;
    if (o.grade === "unknown") {
      unresolved.push(id);
      unresolvedEvidence.push({obstacleId:id,reason:o.reason,earliestPossibleMm:0,possibleSpanMm:null});
      continue;
    }
    const spans:[number,number][]=[];
    for (const b of o.pieces) {
      const box = aabbOfPoints(b.points);
      if (!aabbOverlap(box, swept)) continue;
      for (const a of start) {
        const span = slideContactInterval(a, b, delta, length);
        if (span) spans.push(span);
      }
    }
    const span=spans.sort((a,b)=>a[0]-b[0])[0];
    if(!span) continue;
    if(o.grade!=="exact" || moving.grade!=="exact"){
      unresolved.push(id);
      unresolvedEvidence.push({obstacleId:id,reason:o.grade!=="exact"?o.reason:"moving-body-is-outer",
        earliestPossibleMm:span[0],possibleSpanMm:span});
      continue;
    }
    const merged:[number,number][]=[];
    for(const [lo,hi] of spans){
      const last=merged.at(-1);
      if(last && lo<=last[1]) last[1]=Math.max(last[1],hi); else merged.push([lo,hi]);
    }
    for(const [enterMm,exitMm] of merged) contacts.push({obstacleId:id,enterMm,exitMm});
  }
  contacts.sort((a,b)=>a.enterMm-b.enterMm || byCodePoint(a.obstacleId,b.obstacleId));
  const first=contacts[0]?.enterMm;
  unresolvedEvidence.sort((a,b)=>a.earliestPossibleMm-b.earliestPossibleMm || byCodePoint(a.obstacleId,b.obstacleId));
  const uncertainty=unresolvedEvidence[0]?.earliestPossibleMm ?? Infinity;
  const distanceMm=Math.min(first??length,uncertainty);
  const witnessIds=[...new Set(contacts.filter(c=>c.enterMm===distanceMm).map(c=>c.obstacleId))];
  const uncertaintyIds=[...new Set(unresolvedEvidence.filter(o=>o.earliestPossibleMm===distanceMm).map(o=>o.obstacleId))];
  const limits:MovePrefix["limits"]=[
    ...witnessIds.map(obstacleId=>({kind:"witness" as const,obstacleId})),
    ...uncertaintyIds.map(obstacleId=>({kind:"uncertainty" as const,obstacleId})),
  ];
  return {state:first!==undefined?"blocked":unresolved.length?"not-proven":"clear",contacts,unresolved,unresolvedEvidence,
    prefix:{distanceMm,includesLimit:limits.length===0,limits},
    firstContactMm:first!==undefined && first<=uncertainty?first:null,clearBeforeMm:distanceMm,coverage:[...coverage,...massing],basis};
}


/** Same hypothetical named trajectory for the editor and script, no writes.
 * Callers must supply the linked coverage facts, including the unknown row
 * when they cannot attest that inventory. */
export function checkResolvedSliderTravel(model: ModelState, result: ResolvedSlider, links: readonly MoveLink[]): MoveAnswer {
  const [x,y,z] = result.from.childOriginMm;
  const { partId } = result.relation.child;
  const child = model.elements[partId];
  const projected = child?.kind !== "part" ? child : {
    ...child, position: { x, y }, offsetMm: z - result.childLevelElevationMm, rotationDeg: result.from.yawDeg,
  };
  return checkTravel(model, { partId, kind: "slide", localAxis: result.childAxis,
    fromMm: 0, toMm: result.to.travelMm - result.from.travelMm }, links, projected);
}
