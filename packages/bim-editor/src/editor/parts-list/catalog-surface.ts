import {
  localBounds, pointInPolygon, resolveDim, resolveGeometry,
  type Dim, type PartConnector, type PartTypeDefinition as Definition, type ResolvedPrimitive,
} from '@permitzip/bim-kernel'
import { axes, type Axis } from './catalog-dimensions'
import { solidDepth, sumDimensions } from './transform-solid'

export type Point = [number, number, number]
export type Hit = { index: number; position: Point; direction: Point }
type Pair = [number, number]
type Location = { position: PartConnector['position']; direction: Point }
type Face = {
  name: string
  labels: [string, string]
  size: Pair
  at: Pair
  center: Pair
  wrap?: boolean
  boundary?: Pair
  locate: (u: number, v: number) => Location | null
}
const from = ['From back', 'From right', 'From bottom'] as const
const names = [['Back', 'Front'], ['Right', 'Left'], ['Bottom', 'Top']] as const
const tau = Math.PI * 2
const clamp = (n: number, max: number) => Math.max(0, Math.min(max, n))
const rounded = (x: number) => +x.toFixed(10)

// Preserve shape bindings instead of flattening the hit to raw coordinates.
function sum(a: Dim, b: Dim, k: number): Dim {
  if (!k) return a
  const value = sumDimensions([[a, 1], [b, k]])
  return typeof value === 'number' ? rounded(value) : value
}

function mix(a: Dim, b: Dim, t: number): Dim {
  if (t === 0) return a
  if (t === 1) return b
  const value = sumDimensions([[a, 1 - t], [b, t]])
  return typeof value === 'number' ? rounded(value) : value
}

function extrusionFace(def: Definition, hit: Hit, body: Extract<ResolvedPrimitive, {kind: 'extrusion'}>): Face | null {
  const solid = def.geometry[hit.index]
  if (solid?.kind !== 'extrusion' || body.profile.length < 3) return null
  const [x, y, z] = hit.position
  const edges = body.profile.map((a, i) => {
    const j = (i + 1) % body.profile.length
    const b = body.profile[j]!
    const dx = b.x - a.x, dy = b.y - a.y
    const length = Math.hypot(dx, dy)
    const u = clamp(((x - a.x) * dx + (y - a.y) * dy) / length, length)
    const distance = Math.hypot(x - a.x - dx * u / length, y - a.y - dy * u / length)
    return { i, j, a, b, dx, dy, length, u, distance }
  }).filter(e => e.length > 1e-8)
  if (!edges.length) return null
  if (Math.abs(hit.direction[2]) < 0.5) {
    const winding = Math.sign(edges.reduce((area, e) => area + e.a.x * e.b.y - e.b.x * e.a.y, 0))
    // At a vertex both edges are equally close. Prefer the picked face.
    const edge = edges.filter(e => (e.dy * hit.direction[0] - e.dx * hit.direction[1]) * winding > 0.999 * e.length)
      .sort((a, b) => a.distance - b.distance)[0]
    if (!edge) return null
    const { i, j, length, u, dx, dy } = edge
    const a = solid.profile[i]!, b = solid.profile[j]!
    return {
      name: 'Side ' + (i + 1), labels: ['Along edge', 'From bottom'],
      at: [u, z - body.z], size: [length, body.height], center: [length / 2, body.height / 2],
      locate: (s, t) => ({
        position: [mix(a[0], b[0], s / length), mix(a[1], b[1], s / length), sum(solid.z, solid.height, t / body.height)],
        direction: [winding * dy / length, -winding * dx / length, 0],
      }),
    }
  }
  const rim = edges.reduce((a,b) => a.distance < b.distance ? a : b)
  const top = hit.direction[2] > 0
  const { min, max } = localBounds([body])
  const w = max[0] - min[0], h = max[1] - min[1]
  const at = (k: 'x' | 'y', value: number) => solid.profile[body.profile.findIndex(p => p[k] === value)]![k === 'x' ? 0 : 1]
  return {
    name: top ? 'Top' : 'Bottom', labels: [from[0], from[1]],
    boundary: [rim.a.x + rim.dx * rim.u / rim.length - min[0], rim.a.y + rim.dy * rim.u / rim.length - min[1]],
    at: [x - min[0], y - min[1]], size: [w, h], center: [w / 2, h / 2],
    locate: (s, t) => {
      // An overall bounding rectangle can span a recess. Never move a
      // connection into free space when snapping or editing its offsets.
      const x = s + min[0], y = t + min[1]
      return pointInPolygon({ x, y }, body.profile, 1e-6) ? {
        position: [mix(at('x', min[0]), at('x', max[0]), s / w), mix(at('y', min[1]), at('y', max[1]), t / h), sum(solid.z, solid.height, top ? 1 : 0)],
        direction: [0, 0, top ? 1 : -1],
      } : null
    },
  }
}

function surface(def: Definition, hit: Hit, body: ResolvedPrimitive): Face | null {
  if (body.kind === 'extrusion') return extrusionFace(def, hit, body)
  // Only a placed part stood on its side has one; a type's own solids never do.
  if (body.kind === 'lying_extrusion') return null
  const solid = def.geometry[hit.index]
  if (!solid || solid.kind === 'extrusion' || solid.kind === 'oriented_extrusion') return null
  const { direction, position } = hit
  const axis = body.kind === 'cylinder' ? 'xyz'.indexOf(body.axis) as Axis :
    axes.reduce((a, b) => Math.abs(direction[a]) > Math.abs(direction[b]) ? a : b)
  const u = axis === 0 ? 1 : 0
  const v = axis === 2 ? 1 : 2
  const x = position[u] - body.center[u], y = position[v] - body.center[v]
  if (body.kind === 'cylinder' && solid.kind === 'cylinder' && Math.abs(direction[axis]) < 0.5) {
    // The ray hits a faceted display mesh. Reproject to the true radius.
    if (Math.hypot(x, y) < 1e-9) return null
    const start = ((Math.atan2(y, x) + tau) % tau) * body.radius
    return {
      name: 'Curved wall', labels: ['Around from ' + names[u][1].toLowerCase(), from[axis]], wrap: true,
      at: [start, position[axis] - body.center[axis] + body.height / 2],
      center: [start, body.height / 2], size: [tau * body.radius, body.height],
      locate: (s, t) => {
        const angle = s / body.radius
        const normal: Point = [0, 0, 0]
        normal[u] = rounded(Math.cos(angle))
        normal[v] = rounded(Math.sin(angle))
        const p: PartConnector['position'] = [...solid.center]
        p[axis] = sum(solid.center[axis], solid.height, t / body.height - 0.5)
        p[u] = sum(solid.center[u], solid.radius, normal[u])
        p[v] = sum(solid.center[v], solid.radius, normal[v])
        return { position: p, direction: normal }
      },
    }
  }
  const positive = direction[axis] > 0
  const w = body.kind === 'box' ? body.size[u] : body.radius * 2
  const h = body.kind === 'box' ? body.size[v] : body.radius * 2
  const radius = Math.hypot(x, y)
  const normal: Point = [0, 0, 0]
  normal[axis] = positive ? 1 : -1
  return {
    name: names[axis][positive ? 1 : 0], labels: [from[u], from[v]],
    boundary: body.kind === 'cylinder' && radius ? [w / 2 + body.radius * x / radius, h / 2 + body.radius * y / radius] : undefined,
    at: [x + w / 2, y + h / 2], center: [w / 2, h / 2], size: [w, h],
    locate: (s, t) => {
      if (body.kind === 'cylinder' && Math.hypot(s - w / 2, t - h / 2) > body.radius + 1e-6) return null
      const p: PartConnector['position'] = [...solid.center]
      p[axis] = sum(solid.center[axis], solid.kind === 'box' ? solid.size[axis] : solid.height, normal[axis] / 2)
      p[u] = solid.kind === 'box' ? sum(solid.center[u], solid.size[u], s / w - 0.5) : sum(solid.center[u], solid.radius, 2 * s / w - 1)
      p[v] = solid.kind === 'box' ? sum(solid.center[v], solid.size[v], t / h - 0.5) : sum(solid.center[v], solid.radius, 2 * t / h - 1)
      return { position: p, direction: normal }
    },
  }
}

function put(def: Definition, port: PartConnector, face: Face, at: Pair, guide: string, bodies: ResolvedPrimitive[], owner: number) {
  if (at.some((n, i) => !Number.isFinite(n) || n < -1e-6 || n > face.size[i]! + 1e-6)) return null
  const location = face.locate(...at)
  if (!location) return null
  const { direction, position: dims } = location
  if (dims.some(d => typeof d === 'object' && 'formula' in d && d.formula.length > 400)) return null
  const coordinate = (d: Dim) => rounded(resolveDim(def, {}, d))
  const position: Point = [coordinate(dims[0]), coordinate(dims[1]), coordinate(dims[2])]
  if (!position.every(Number.isFinite)) return null
  // A centered snap can otherwise land under a smaller fitting sitting on
  // the cabinet. Check just outside the face, including flush obstructions.
  const probe: Point = [position[0] + 0.01 * direction[0], position[1] + 0.01 * direction[1], position[2] + 0.01 * direction[2]]
  if (bodies.some((body, i) => i !== owner && solidDepth(body, probe) > 1e-6)) return null
  const [x, y] = direction
  const len = Math.hypot(x, y)
  const widthAxis: Point = len > 1e-7 ? [-y / len || 0, x / len || 0, 0] : [0, 1, 0]
  const preserve = port.widthAxis && direction.every((v, i) => Math.abs(v - port.direction[i]!) < 1e-6) &&
    Math.abs(direction.reduce((sum, n, i) => sum + n * port.widthAxis![i]!, 0)) < 1e-6
  const connector: PartConnector = { ...port, ...location, widthAxis: port.shape === 'rect' ? preserve ? port.widthAxis : widthAxis : undefined }
  return { connector, position, direction, label: face.name + (guide ? ' · ' + guide : '') }
}

export function placeOnSurface(def: Definition, port: PartConnector, hit: Hit, snapMm: number, toleranceMm: number) {
  const solid = def.geometry[hit.index]
  if (def.model || !solid || ![...hit.position, ...hit.direction].every(Number.isFinite) || !Math.hypot(...hit.direction)) return null
  try {
    const bodies = resolveGeometry(def)
    const face = surface(def, hit, bodies[hit.index]!)
    if (!face || face.size.some(n => !(n > 0))) return null
    const at: Pair = [clamp(face.at[0], face.size[0]), clamp(face.at[1], face.size[1])]
    const candidate = (offsets: Pair, label: string) => put(def, port, face, offsets, label, bodies, hit.index)
    const free = () => candidate(at, '')
    if (!(snapMm > 0)) return free()
    const near = (i: 0 | 1) => Math.abs(at[i] - face.center[i]) <= toleranceMm
    if (!face.wrap && near(0) && near(1)) {
      const center = candidate(face.center, 'Center')
      if (center) return center
    }
    if (face.boundary && Math.hypot(at[0] - face.boundary[0], at[1] - face.boundary[1]) <= toleranceMm) {
      const edge = candidate(face.boundary, 'Edge')
      if (edge) return edge
    }
    let guide = 'Grid'
    const snap = (i: 0 | 1) => {
      const d = at[i], length = face.size[i]
      if (face.wrap && i === 0) {
        const side = length / 4 * Math.round(4 * d / length)
        if (Math.abs(side - d) <= toleranceMm) { guide = 'Quadrant'; return side }
      } else if (near(i)) { guide = 'Centerline'; return face.center[i] }
      if (Math.min(d, length - d) <= toleranceMm) { guide = 'Edge'; return d < length / 2 ? 0 : length }
      return clamp(Math.round(d / snapMm) * snapMm, length)
    }
    return candidate([snap(0), snap(1)], guide) ?? free()
  } catch {
    // The user may still be typing a formula or an incomplete size.
    return null
  }
}

/** Infer the face from a saved port without adding transient IDs to the
 * model. Prefer a smaller fitting when two coplanar faces overlap. */
export function connectorFace(def: Definition, index: number) {
  const port = def.connectors[index]
  if (def.model || !port) return null
  try {
    const position: Point = [resolveDim(def, {}, port.position[0]), resolveDim(def, {}, port.position[1]), resolveDim(def, {}, port.position[2])]
    const [x, y, z] = port.direction
    const length = Math.hypot(x, y, z)
    if (!length) return null
    const direction: Point = [x / length, y / length, z / length]
    const bodies = resolveGeometry(def)
    const matches = bodies.flatMap((body, i) => {
      const face = surface(def, { index: i, direction, position }, body)
      if (!face) return []
      const p = put(def, port, face, face.at, '', bodies, i)
      if (!p || p.position.some((v, i) => Math.abs(v - position[i]!) > 0.01) || p.direction.some((v, i) => Math.abs(v - direction[i]!) > 0.001)) return []
      return [{ ...face, index: i, move: (at: Pair) => put(def, port, face, at, '', bodies, i)?.connector }]
    })
    return matches.sort((a, b) => a.size[0] * a.size[1] - b.size[0] * b.size[1])[0] ?? null
  } catch {
    return null
  }
}
