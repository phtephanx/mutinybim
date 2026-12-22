import { tiltedZ, type Tilt, type Vec2 } from "@permitzip/bim-kernel";
import { loftConvex, p3, type Convex, type P3 } from "@permitzip/bim-lint";

const add = (a:P3,b:P3):P3 => p3(a.x+b.x,a.y+b.y,a.z+b.z);
const sub = (a:P3,b:P3):P3 => p3(a.x-b.x,a.y-b.y,a.z-b.z);
const mul = (a:P3,k:number):P3 => p3(a.x*k,a.y*k,a.z*k);
const dot = (a:P3,b:P3):number => a.x*b.x+a.y*b.y+a.z*b.z;
const cross = (a:P3,b:P3):P3 => p3(a.y*b.z-a.z*b.y,a.z*b.x-a.x*b.z,a.x*b.y-a.y*b.x);
const finite = (p:P3):boolean => Number.isFinite(p.x)&&Number.isFinite(p.y)&&Number.isFinite(p.z);
const norm = (p:P3):P3|null => {
  const n=Math.hypot(p.x,p.y,p.z);
  return n>1e-8&&Number.isFinite(n)?mul(p,1/n):null;
};

/** Relate outward padding to the entire rendered body: viewer vertex buffers
 * are Float32 relative to each mesh's centre, not to each contributing prism. */
export function moveEnvelopePad(points:readonly P3[]):number {
  let size=1;
  for(const p of points) size=Math.max(size,Math.abs(p.x),Math.abs(p.y),Math.abs(p.z));
  return 1e-5+size*2**-21;
}

/** Convex local-axis box of a complete convex generator set, not a mesh
 * sample. E.g. a closed rectangular straight loft is contained by the hull
 * of the eight analytic corners of its end sections. */
export function moveExtrusionBox(points:readonly P3[], along:P3):Convex|null {
  const origin=points[0];
  if(!origin||points.length<8||points.some(p=>!finite(p))) return null;
  const u=norm(along), v=norm(p3(-along.y,along.x,0));
  if(!u||!v) return null;
  const w=norm(cross(u,v));
  if(!w) return null;
  const pad=moveEnvelopePad(points);
  const range=(n:P3):readonly [number,number]=>{
    const projection=points.map(p=>dot(sub(p,origin),n));
    return [Math.min(...projection)-pad,Math.max(...projection)+pad];
  };
  const [a,b]=range(u), [c,d]=range(v), [e,f]=range(w);
  if(![a,b,c,d,e,f].every(Number.isFinite)||!(b>a&&d>c&&f>e)) return null;
  const xy = [[a,c],[b,c],[b,d],[a,d]] as const;
  const ring=(z:number)=>xy.map(([x,y])=>add(origin,add(mul(u,x),add(mul(v,y),mul(w,z)))));
  const from=ring(e), to=ring(f);
  return [...from,...to].every(finite)?loftConvex(from,to):null;
}

export interface MovePrism {
  readonly outline:readonly Vec2[];
  readonly z0:number;
  readonly z1:number;
  readonly tilt0?:Tilt;
  readonly tilt1?:Tilt;
}

export function movePrismCorners(b:MovePrism):readonly P3[] {
  return b.outline.flatMap(q=>[
    p3(q.x,q.y,tiltedZ(b.z0,b.tilt0,q)),p3(q.x,q.y,tiltedZ(b.z1,b.tilt1,q)),
  ]);
}

/** A horizontal local bounding rectangle between the two actual affine
 * end planes, rather than a world box from the lowest corner to the highest.
 * Four vertical sides plus these two planes form a convex prism, even when
 * the source plan ring isn't rectangular. Inverted or degenerate planes must
 * instead use the general enclosing world box.
 */
export function moveTiltedPrism(b:MovePrism,pad:number):Convex|null {
  const corner=b.outline[0];
  if (!corner||b.outline.length<3||movePrismCorners(b).some(p=>!finite(p))||
    !(b.z1>b.z0&&pad>0&&Number.isFinite(pad))) return null;
  let n:P3|null=null, maxSpan=0;
  for(let i=0;i<b.outline.length;i++){
    const a=b.outline[i], q=b.outline[(i+1)%b.outline.length];
    if(!a || !q) return null;
    const d=p3(q.x-a.x,q.y-a.y,0), length=Math.hypot(d.x,d.y);
    if(length>maxSpan){maxSpan=length; n=norm(d);}
  }
  if(!n) return null;
  const u=n, v=p3(-u.y,u.x,0);
  const projected=b.outline.map(p=>p3(p.x-corner.x,p.y-corner.y,0));
  const us=projected.map(p=>dot(p,u)), vs=projected.map(p=>dot(p,v));
  const [loU,hiU,loV,hiV]=[Math.min(...us),Math.max(...us),Math.min(...vs),Math.max(...vs)];
  if(!(hiU-loU>1e-7&&hiV-loV>1e-7)) return null;
  const xy=[[loU-pad,loV-pad],[hiU+pad,loV-pad],[hiU+pad,hiV+pad],[loU-pad,hiV+pad]] as const;
  const drift=(t:Tilt|undefined)=>pad*(1+Math.abs(t?.rise.x??0)+Math.abs(t?.rise.y??0));
  const ring=(z:number,t:Tilt|undefined,sign:number)=>xy.map(([a,c])=>{
    const q=add(p3(corner.x,corner.y,0),add(mul(u,a),mul(v,c)));
    return p3(q.x,q.y,tiltedZ(z,t,q)+sign*drift(t));
  });
  const lower=ring(b.z0,b.tilt0,-1), upper=ring(b.z1,b.tilt1,1);
  if(![...lower,...upper].every(finite)||lower.some((q,i)=>!upper[i] || !(q.z<upper[i].z))) return null;
  const convex=loftConvex(lower,upper);
  return convex.normals.length>=3&&convex.edges.length>=3?convex:null;
}
