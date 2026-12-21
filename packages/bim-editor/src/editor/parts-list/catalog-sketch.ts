import {
  localBounds, partTypeDefinitionSchema, partTypeIssues, resolveDim, resolveGeometry,
  type Dim, type PartModel, type PartTypeDefinition, type Sketch,
} from '@permitzip/bim-kernel'
import { newElementId } from '../placement'
import { sumDimensions } from './transform-solid'

export type BodyTool = 'sweep' | 'loft' | 'transition' | 'pattern' | 'mirror' | 'import'
export type CatalogSketchAction = 'cut' | 'revolve' | 'extrude' | BodyTool | 'motion' | 'symbol'

function combine(a: Dim, b: Dim, factor: number): Dim {
  return sumDimensions([[a, 1], [b, factor]])
}

/** Continue on a new model ID without changing the pinned type or any placement.
 * Each primitive gets its own profile and extrusion, in authored order.
 * Check the resulting solid extents against the source before switching editors.
 */
export function catalogSketchCopy(def: PartTypeDefinition): PartTypeDefinition | string {
  if (def.model || !def.geometry.length || def.source.kind === 'script' || ('boundingBoxGeometry' in def.source && def.source.boundingBoxGeometry)) {
    return 'Only parts with editable solid geometry can become sketches.'
  }
  if (def.geometry.some((g) => g.kind === 'oriented_extrusion')) return 'A solid pushed along its own direction can\'t become a sketch yet.'
  try {
    const model: PartModel = {
      id: newElementId('part'), sketches: [], features: [], referencePlanes: [],
      types: [{ name: def.typeName, values: { ...def.typeValues } }],
      planDisplay: def.symbol.length ? 'both' : 'model',
    }
    for (const [i, g] of def.geometry.entries()) {
      if (g.kind === 'oriented_extrusion') continue
      const n = i + 1
      const name = (g.kind === 'box' ? 'Box ' : g.kind === 'cylinder' ? 'Cylinder ' : 'Profile ') + n
      const sketch: Sketch = {
        id: 'sketch' + n, name: name + ' outline', plane: 'base', points: [], entities: [], constraints: [],
      }
      const point = (u: Dim, v: Dim) => {
        const id = 'p' + (sketch.points.length + 1)
        sketch.points.push({ id, u: resolveDim(def, {}, u), v: resolveDim(def, {}, v) })
        if (typeof u !== 'number' || typeof v !== 'number') {
          sketch.constraints.push({ kind: 'fix', point: id, ...(typeof u !== 'number' && { u }), ...(typeof v !== 'number' && { v }) })
        }
        return id
      }
      let start: Dim, end: Dim
      if (g.kind === 'extrusion') {
        const points = g.profile.map(([u, v]) => point(u, v))
        sketch.entities.push({ kind: 'polyline', id: 'outline', points, closed: true })
        start = g.z
        end = combine(g.z, g.height, 1)
      } else if (g.kind === 'box') {
        const corner = (ix: number, iy: number) => point(combine(g.center[0], g.size[0], ix), combine(g.center[1], g.size[1], iy))
        sketch.entities.push({ kind: 'rectangle', id: 'outline', corners: [
          corner(-0.5, -0.5), corner(0.5, -0.5), corner(0.5, 0.5), corner(-0.5, 0.5),
        ] })
        // One plane per driven edge (opposite corners define a rectangle).
        // Use fixed expressions if we would exceed the reference-plane limit.
        if (sketch.constraints.length && model.referencePlanes.length <= 96) {
          sketch.constraints = []
          for (const axis of [0, 1] as const) {
            for (const side of [-0.5, 0.5]) {
              const offset = combine(g.center[axis], g.size[axis], side)
              if (typeof offset === 'number') continue
              const id = 'plane' + (model.referencePlanes.length + 1)
              const edge = (axis ? 'Y' : 'X') + (side < 0 ? ' min' : ' max')
              model.referencePlanes.push({ id, name: name + ' · ' + edge, axis: axis ? 'y' : 'x', offset })
              sketch.constraints.push({ kind: 'on_plane', point: side < 0 ? 'p1' : 'p3', plane: id })
            }
          }
        }
        start = combine(g.center[2], g.size[2], -0.5)
        end = combine(g.center[2], g.size[2], 0.5)
      } else {
        const [x, y, z] = g.center
        // The Y sketch frame's normal is -Y, so negate its signed station.
        const station = g.axis === 'x' ? x : g.axis === 'y' ? combine(0, y, -1) : z
        sketch.plane = g.axis === 'x' ? 'center_lr' : g.axis === 'y' ? 'center_fb' : 'base'
        const center = point(g.axis === 'x' ? y : x, g.axis === 'z' ? y : z)
        sketch.entities.push({ kind: 'circle', id: 'outline', center, radius: g.radius })
        start = combine(station, g.height, -0.5)
        end = combine(station, g.height, 0.5)
      }
      model.sketches.push(sketch)
      model.features.push({
        id: 'solid' + n, sketch: sketch.id, kind: 'extrude', name, operation: 'join', start, end,
        ...(g.material && { material: g.material }),
      })
    }
    const copy = partTypeDefinitionSchema.safeParse({ ...def, geometry: [], model })
    if (!copy.success) return 'A shape or dimension exceeds the sketch editor limits. Keep editing this copy here.'
    const issue = partTypeIssues(copy.data)[0]
    if (issue) return issue.message
    const source = resolveGeometry(def)
    const converted = resolveGeometry(copy.data)
    for (const [i, solid] of source.entries()) {
      const a = localBounds([solid])
      const b = localBounds([converted[i]!])
      if ([...a.min, ...a.max].some((x, k) => Math.abs(x - [...b.min, ...b.max][k]!) > 0.001)) {
        return 'Shape ' + (i + 1) + ' changed size when converted. Keep editing this copy here.'
      }
    }
    return copy.data
  } catch (error) {
    return error instanceof Error ? error.message : 'This part could not be converted to sketches.'
  }
}
