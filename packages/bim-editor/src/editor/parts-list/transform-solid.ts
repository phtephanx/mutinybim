import {
  localBounds, orientedExtrusionFrame, pointInPolygon, resolveConnectors, resolveGeometry,
  type Dim, type PartConnector, type PartTypeDefinition as Definition,
} from '@permitzip/bim-kernel'
import { shifted } from './catalog-resize'

type Solid = ReturnType<typeof resolveGeometry>[number]
type Vector = [number, number, number]
type Position = [Dim, Dim, Dim]
const axes = [0, 1, 2] as const

// Signed distance to the nearest face, positive inside. Profile cutbacks and
// the empty corners of a cylinder's bounding box must not acquire a port.
export function solidDepth(s: Solid, p: readonly [number, number, number]) {
  if (s.kind === 'box') return Math.min(...axes.map(i => s.size[i] / 2 - Math.abs(p[i] - s.center[i])))
  if (s.kind === 'cylinder') {
    const k = { x: 0, y: 1, z: 2 }[s.axis] as 0 | 1 | 2
    const radial = Math.hypot(...axes.map(i => i === k ? 0 : p[i] - s.center[i]))
    return Math.min(s.radius - radial, s.height / 2 - Math.abs(p[k] - s.center[k]))
  }
  // A lying extrusion (a part stood on its side, or a solid pushed along its own direction) is a prism along x of its
  // own frame: its section in (y, z). The point is read in that frame first.
  if (s.kind === 'lying_extrusion') {
    const section = s.section.map((q) => ({ x: q.y, y: q.z }))
    const f = s.frame
    const own = (v: readonly [number, number, number]) => p[0] * v[0] + p[1] * v[1] + p[2] * v[2]
    const [t, a, b] = f ? [own(f.x), own(f.y), own(f.z)] : [p[0], p[1], p[2]]
    return prismDepth(section, s.x, s.length, [a, b, t])
  }
  return prismDepth(s.profile, s.z, s.height, p)
}

function prismDepth(profile: readonly { x: number; y: number }[], z0: number, height: number, p: readonly [number, number, number]) {
  const [x, y, z] = p
  let near = Infinity
  for (const [i, a] of profile.entries()) {
    const b = profile[(i + 1) % profile.length]!
    const dx = b.x - a.x, dy = b.y - a.y
    const length2 = dx * dx + dy * dy
    if (!length2) continue
    const t = Math.min(1, Math.max(0, ((x - a.x) * dx + (y - a.y) * dy) / length2))
    near = Math.min(near, Math.hypot(x - a.x - t * dx, y - a.y - t * dy))
  }
  return Math.min(z - z0, z0 + height - z, pointInPolygon({ x, y }, profile) ? near : -near)
}

// There is no stored owner id for a port. Only carry an anchor when its
// outward ray exits exactly one solid here. A shared or buried point stays put.
function attached(geometry: Solid[], index: number, port: ReturnType<typeof resolveConnectors>[number]) {
  const at = port.position
  const d = port.direction
  const length = Math.hypot(...d)
  const eps = 0.01 // mm, covers rounding of face picks without jumping a gap
  const solid = geometry[index]!
  if (length < 1e-9 || Math.abs(solidDepth(solid, at)) > eps) return false
  if (geometry.some((g, i) => i !== index && solidDepth(g, at) >= -eps)) return false
  const along = (t: number): Vector => [at[0] + d[0]*t, at[1] + d[1]*t, at[2] + d[2]*t]
  const step = 3 * eps / length
  return solidDepth(solid, along(-step)) > 0 && solidDepth(solid, along(step)) < 0
}

function movement(def: Definition, index: number, next: Definition['geometry'][number], change: (c: PartConnector) => PartConnector): Partial<Definition> {
  const geometry = def.geometry.slice()
  geometry[index] = next
  if (!def.connectors.length) return { geometry }
  const solids = resolveGeometry(def)
  const ports = resolveConnectors(def)
  const connectors = def.connectors.map((c, i) => attached(solids, index, ports[i]!) ? change(c) : c)
  return { geometry, connectors }
}

export function moveSolid(def: Definition, index: number, delta: Vector): Partial<Definition> {
  const g = def.geometry[index]
  if (!g || def.model || !delta.every(Number.isFinite) || !delta.some(Boolean)) return {}
  const translate = ([x, y, z]: Position): Position => [shifted(x, delta[0]), shifted(y, delta[1]), shifted(z, delta[2])]
  const moveConnector = (c: PartConnector) => ({ ...c, position: translate(c.position) })
  if (g.kind === 'oriented_extrusion') {
    // Its outline and start are measured in its own frame: the move, read along that frame's axes.
    const f = orientedExtrusionFrame(g.axis)
    if (!f) return movement(def, index, { ...g, z: shifted(g.z, delta[2]), profile: g.profile.map(([x, y]) => [shifted(x, delta[0]), shifted(y, delta[1])]) }, moveConnector)
    const along = (v: readonly [number, number, number]) => delta[0] * v[0] + delta[1] * v[1] + delta[2] * v[2]
    const [a, b, t] = [along(f.y), along(f.z), along(f.x)]
    return movement(def, index, { ...g, z: shifted(g.z, t), profile: g.profile.map(([x, y]) => [shifted(x, a), shifted(y, b)]) }, moveConnector)
  }
  return movement(def, index, g.kind === 'extrusion' ? {
    ...g, z: shifted(g.z, delta[2]),
    profile: g.profile.map(([x, y]) => [shifted(x, delta[0]), shifted(y, delta[1])]),
  } : { ...g, center: translate(g.center) }, moveConnector)
}

// Keep a single linear driver editable, including negative scale. Use the
// kernel's formula language only when rotation combines different drivers.
export function sumDimensions(terms: [Dim, number][]): Dim {
  let offset = 0
  const coefficients = new Map<string, number>()
  const expressions: string[] = []
  for (const [dim, factor] of terms) {
    if (typeof dim === 'number') offset += dim * factor
    else if ('param' in dim) {
      offset += (dim.add ?? 0) * factor
      coefficients.set(dim.param, (coefficients.get(dim.param) ?? 0) + (dim.scale ?? 1) * factor)
    } else expressions.push('(' + dim.formula + ') * ' + factor)
  }
  const active = [...coefficients].filter(([, k]) => Math.abs(k) > 1e-12)
  if (!expressions.length && !active.length) return offset
  if (!expressions.length && active.length === 1) {
    const [param, scale] = active[0]!
    return { param, ...(scale === 1 ? {} : { scale }), ...(offset ? { add: offset } : {}) }
  }
  for (const [param, scale] of active) expressions.push(param + ' * ' + scale)
  if (offset) expressions.push(String(offset))
  return { formula: expressions.join(' + ') }
}

export function turnSolid(def: Definition, index: number, clockwise: boolean): Partial<Definition> {
  const g = def.geometry[index]
  // A solid pushed along its own direction isn't turned here: its outline would have to be read in a turned frame.
  if (!g || def.model || g.kind === 'oriented_extrusion') return {}
  const sign = clockwise ? 1 : -1
  let cx: Dim, cy: Dim
  if (g.kind === 'extrusion') {
    const b = localBounds(resolveGeometry({ ...def, geometry: [g] }))
    cx = (b.min[0] + b.max[0]) / 2
    cy = (b.min[1] + b.max[1]) / 2
  } else [cx, cy] = g.center
  const turn = (x: Dim, y: Dim): [Dim, Dim] => [
    sumDimensions([[cx, 1], [y, sign], [cy, -sign]]),
    sumDimensions([[cy, 1], [x, -sign], [cx, sign]]),
  ]
  const vector = ([x, y, z]: Vector): Vector => [sign * y || 0, -sign * x || 0, z]
  const next: typeof g = g.kind === 'extrusion' ? { ...g, profile: g.profile.map(([x, y]) => turn(x, y)) }
    : g.kind === 'box' ? { ...g, size: [g.size[1], g.size[0], g.size[2]] }
    : { ...g, axis: g.axis === 'x' ? 'y' : g.axis === 'y' ? 'x' : 'z' }
  return movement(def, index, next, c => ({
    ...c,
    position: [...turn(c.position[0], c.position[1]), c.position[2]],
    direction: vector(c.direction),
    ...(c.widthAxis && { widthAxis: vector(c.widthAxis) }),
  }))
}
