import {
  isPartModel3, mountedGeometry, PART_MOUNTS, partBaseMm, resolveDim, resolvePartModel, type ModelState,
  type PartInstance, type PartTypeDefinition, type ResolvedPrimitive, type Vec3,
} from "@permitzip/bim-kernel";
import type { Convex } from "@permitzip/bim-lint";
import { partPieces } from "@permitzip/bim-lint";

/**
 * The complete, saved pose of a native rectangular assembly (FD-1's track
 * and leaves). Reuses the same pose resolver, including its fixed body, as
 * partBodyMeshes. This is neither a travel envelope nor a clash witness.
 *
 * Restrict the source profiles, not just the resolved program: curves also
 * appear there as straight chords. A right rectangular extrusion is bounded
 * by its two end rectangles; rigid body poses carry their entire convex
 * hull. The resolver bounds that hull via the corners of its drawn box,
 * including both raw and Float32-rounded placements. The same feature
 * boxes are used by the viewer before the native geometry provider loads.
 */
export function moveParkedModeledPart(m: ModelState, part: PartInstance, def: PartTypeDefinition): readonly Convex[] | null {
  const model=def.model;
  if (!model || !isPartModel3(model) || !model.features.length || !model.bodies.length ||
    def.geometry.length || part.host!==undefined || part.planned!==undefined || part.planeId!==undefined ||
    part.mount!==undefined && !PART_MOUNTS.includes(part.mount) ||
    part.intakes || def.connectors.some(c=>c.intake) || part.curbMm!==undefined && part.curbMm!==0) return null;

  const base=partBaseMm(m,part);
  if (![part.position.x,part.position.y,part.rotationDeg,base].every(Number.isFinite)) return null;
  const featureIds=new Set<string>();
  for(const feature of model.features){
    if(feature.kind!=="extrude" || feature.operation!=="join" || feature.visibility || featureIds.has(feature.id)) return null;
    const profile=model.profiles.find(p=>p.id===feature.profile);
    if(!profile || profile.holes?.length || profile.outer.edges.length!==1) return null;
    const sketch=model.sketches.find(s=>s.id===profile.sketch);
    if(sketch?.entities.find(e=>e.id===profile.outer.edges[0])?.kind!=="rectangle") return null;
    featureIds.add(feature.id);
  }

  const pose=resolvePartModel(model,d=>resolveDim(def,part.values,d),{detail:"fine"});
  if(pose.issues.length || pose.unloaded?.length || !pose.bodies || pose.featureBounds.length!==featureIds.size) return null;
  const covered=new Set<string>();
  let scale=Math.max(1,Math.abs(part.position.x),Math.abs(part.position.y),Math.abs(base));
  const include=(vs:readonly number[])=>{
    for(const v of vs) scale=Math.max(scale,Math.abs(v));
  };
  for(const body of pose.bodies){
    include(body.transform);
    for(const step of body.program.steps){
      const op=step.op;
      if(!featureIds.has(step.id) || covered.has(step.id) || step.operation!=="join" || step.transform ||
        op.kind!=="extrude" || !(op.end-op.start>1e-6) || op.loops.length!==1 || op.loops[0]?.length!==4) return null;
      include([...op.frame.origin,op.start,op.end]);
      const loop=op.loops[0];
      // Reject a collapsed or crossed legacy rectangle even if it managed to
      // resolve. The mesh backend cannot turn it into the authored extrusion.
      let winding = 0;
      for (const [i, a] of loop.entries()) {
        const b = loop[(i+1)%4], c = loop[(i+2)%4];
        if (!a || !b || !c) return null;
        const turn = (b[0]-a[0])*(c[1]-b[1]) - (b[1]-a[1])*(c[0]-b[0]);
        if (!Number.isFinite(turn) || Math.abs(turn)<=1e-6 || (winding && Math.sign(turn)!==winding)) return null;
        winding = Math.sign(turn);
      }
      for(const p of loop) include(p);
      covered.add(step.id);
    }
  }
  if(covered.size!==featureIds.size) return null;
  // Covers conversion of the posed native Float32 buffer into scene metres
  // (again Float32), world relocation and projection roundoff. Include source
  // dimensions and body translations: large terms can cancel in final world
  // positions but still contribute to rounding before placement.
  for(const b of pose.featureBounds) { include(b.min); include(b.max); }
  const pad=1e-5+scale*2**-18;
  if(!Number.isFinite(pad)) return null;
  const boundsIds=new Set<string>();
  const boxes:ResolvedPrimitive[]=[];
  for(const b of pose.featureBounds){
    if(!covered.has(b.id) || boundsIds.has(b.id)) return null;
    boundsIds.add(b.id);
    const [x,y,z]=b.min;
    const dx=b.max[0]-x,dy=b.max[1]-y,dz=b.max[2]-z;
    if (!(dx>1e-6 && dy>1e-6 && dz>1e-6)) return null;
    const center:Vec3=[x+dx/2,y+dy/2,z+dz/2];
    const size:Vec3=[dx+2*pad,dy+2*pad,dz+2*pad];
    if(!center.every(Number.isFinite) || !size.every(Number.isFinite)) return null;
    boxes.push({kind:"box",center,size});
  }
  const pieces=partPieces(part,mountedGeometry(boxes,part.mount),base);
  return pieces.length===boxes.length ? pieces : null;
}
