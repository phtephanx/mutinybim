import {
  BoxGeometry, CylinderGeometry, ExtrudeGeometry, Shape, Vector3, Vector2, Mesh,
  MeshLambertMaterial, LineBasicMaterial, LineSegments, EdgesGeometry, Raycaster,
  OrthographicCamera, BufferGeometry, Float32BufferAttribute,
} from 'three'
import { localBounds, lyingMesh, materialOf, resolveGeometry, type PartTypeDefinition, type ResolvedPrimitive } from '@permitzip/bim-kernel'
import type { Point, Hit } from './catalog-surface'

/** Exactly the same geometry in thumbnails, the viewport and the face picker. */
export function solidGeometry(p: ResolvedPrimitive): BufferGeometry {
  if (p.kind === 'extrusion') {
    const profile = new Shape()
    p.profile.forEach(({x,y}, i) => i ? profile.lineTo(x,y) : profile.moveTo(x,y))
    return new ExtrudeGeometry(profile, { depth:p.height, bevelEnabled:false }).translate(0,0,p.z)
  }
  if (p.kind === 'box') return new BoxGeometry(...p.size).translate(...p.center)
  if (p.kind === 'lying_extrusion') {
    const mesh = lyingMesh(p)
    const g = new BufferGeometry()
    g.setAttribute('position', new Float32BufferAttribute(Array.from(mesh.positions), 3))
    g.setIndex(Array.from(mesh.indices))
    g.computeVertexNormals()
    return g
  }
  const g = new CylinderGeometry(p.radius,p.radius,p.height,48)
  if (p.axis === 'z') g.rotateX(Math.PI/2)
  if (p.axis === 'x') g.rotateZ(-Math.PI/2)
  return g.translate(...p.center)
}

export type Size = { width: number; height: number }
export type CameraPose = { yaw: number; pitch: number; target: Point; span: number }
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo,n))
export function homePose(def: PartTypeDefinition, index?: number): CameraPose {
  const shapes = resolveGeometry(def)
  const { min,max } = localBounds(index == null ? shapes : [shapes[index]!])
  const center = min.map((v,i) => (v+max[i]!)/2) as Point
  const [x,y,z] = max.map((v,i) => v-min[i]!) as Point
  return {
    target:center, yaw:0.56+(def.hosting==='wall_face' ? Math.PI : 0),
    pitch:def.hosting==='ceiling' ? -Math.PI/6 : Math.PI/6,
    span:Math.max(1,Math.hypot(x,y,z)*1.14),
  }
}
export function viewCamera({yaw, pitch, target, span}: CameraPose, size: Size) {
  const w = Math.max(1,size.width), h = Math.max(1,size.height)
  const mmPerPixel = span / Math.min(w,h*1.24)
  const cam = new OrthographicCamera(-w*mmPerPixel/2,w*mmPerPixel/2,h*mmPerPixel/2,-h*mmPerPixel/2,0.01,span*40 + 200000)
  cam.up.set(0,0,1)
  cam.position.set(Math.sin(yaw)*Math.cos(pitch),-Math.cos(yaw)*Math.cos(pitch),Math.sin(pitch))
    .multiplyScalar(cam.far/2).add(new Vector3(...target))
  cam.lookAt(...target)
  cam.updateMatrixWorld()
  const project = (point: Readonly<Point>): [number, number] => {
    const p = new Vector3(...point).project(cam)
    return [(p.x+1)*w/2,(1-p.y)*h/2]
  }
  const ray = (x:number,y:number) => {
    const picker = new Raycaster()
    picker.setFromCamera(new Vector2(2*x/w-1,1-2*y/h),cam)
    return picker
  }
  function pick(meshes: Mesh[], x: number,y: number): Hit | null {
    const result = ray(x,y).intersectObjects(meshes,false)[0]
    if (!result?.face) return null
    return { index:meshes.indexOf(result.object as Mesh), position:result.point.toArray(), direction:result.face.normal.toArray() }
  }
  const pan = (x:number,y:number): Point => new Vector3(-x*mmPerPixel,y*mmPerPixel,0).applyQuaternion(cam.quaternion).add(new Vector3(...target)).toArray()
  return {cam,project,pick,pan,ray,mmPerPixel}
}
export function orbit(pose: CameraPose, dx: number, dy: number): CameraPose {
  return { ...pose, yaw:pose.yaw-dx*0.009, pitch:clamp(pose.pitch+dy*0.009,-1.568,1.568) }
}
export function zoomAt(pose: CameraPose,size: Size, factor: number,x = size.width/2,y = size.height/2): CameraPose {
  const span = clamp(pose.span*factor,2,1e6)
  const delta = span / pose.span - 1
  return { ...pose,span,target:viewCamera(pose,size).pan((x-size.width/2)*delta,(y-size.height/2)*delta) }
}

export function catalogObjects(definition: PartTypeDefinition) {
  const edges = new LineBasicMaterial({color:0x344557, transparent:true, opacity:0.68})
  const caps: {index:number;center:Point;axis:number;side:number}[] = []
  const objects = resolveGeometry(definition).map((p,index) => {
    if (p.kind === 'cylinder') {
      const axis = {x:0,y:1,z:2}[p.axis] as 0|1|2
      for (const side of [-1,1]) {
        const center: Point = [...p.center]
        center[axis] += p.height*side/2
        caps.push({index,center,axis,side})
      }
    }
    const geometry = solidGeometry(p)
    const swatch = materialOf(p.material ?? String(definition.typeValues.material_id ?? ''))
    const material = new MeshLambertMaterial({ color:swatch?.color ?? '#c2ced6', flatShading:true, polygonOffset:true, polygonOffsetUnits:1, polygonOffsetFactor:1 })
    const mesh = new Mesh(geometry,material)
    const lines = new LineSegments(new EdgesGeometry(geometry,20),edges)
    mesh.add(lines)
    return { mesh,lines,base:material.color.clone() }
  })
  return {
    caps, objects, meshes:objects.map(o => o.mesh),
    dispose() {
      for (const {mesh,lines} of objects) {
        mesh.geometry.dispose()
        mesh.material.dispose()
        lines.geometry.dispose()
      }
      edges.dispose()
    },
  }
}

// A fitting may be only a few pixels tall. A nearby cap is eligible only
// when its center is actually visible from this camera, never through a wall.
export function fittingHit(model: ReturnType<typeof catalogObjects>, camera: ReturnType<typeof viewCamera>, x:number,y:number, radius:number) {
  let best: Hit | null = null
  for (const cap of model.caps) {
    if (!radius) break
    const [cx,cy] = camera.project(cap.center)
    const distance = Math.hypot(x-cx,y-cy)
    if (distance >= radius) continue
    const hit = camera.pick(model.meshes,cx,cy)
    if (hit?.index !== cap.index || hit.direction[cap.axis]!*cap.side < 0.999) continue
    radius = distance
    best = {...hit,position:cap.center}
  }
  return best ?? camera.pick(model.meshes,x,y)
}
