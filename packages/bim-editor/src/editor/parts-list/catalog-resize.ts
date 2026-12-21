import { localBounds, resolveGeometry, type Dim, type PartTypeDefinition as Definition } from '@permitzip/bim-kernel'
import { driveDimension } from './catalog-dimensions'

type Axis = 0 | 1 | 2
type Side = -1 | 1
type Vector = [Dim, Dim, Dim]
const round = (n: number) => +n.toFixed(6)

// Keep formula references intact. Combine repeated nudges so the expression
// does not grow a fresh pair of parentheses for every pointer gesture.
export function shifted(d: Dim, by: number): Dim {
  if (!by) return d
  if (typeof d === 'number') return round(d + by)
  if ('param' in d) return { ...d, add: round((d.add ?? 0) + by) }
  const prior = /^\((.*)\) ([+-]) (\d+(?:\.\d+)?)$/.exec(d.formula)
  const delta = round(by + (prior ? Number(prior[2]! + prior[3]!) : 0))
  const source = prior?.[1] ?? d.formula
  return { formula: '(' + source + ')' + (delta ? (delta > 0 ? ' + ' : ' - ') + Math.abs(delta) : '') }
}

function offset(v: Vector, axis: Axis, by: number): Vector {
  const next: Vector = [...v]
  next[axis] = shifted(next[axis], by)
  return next
}

/**
 * Positive growth pushes the picked face out. A linked length keeps its
 * authored constraints. Otherwise anchor the opposite face and move the
 * center by half of the change. No definition or input array is mutated.
 */
export function resizeCatalog(def: Definition, index: number, axis: Axis, side: Side, growthMm: number): Partial<Definition> {
  const original = def.geometry[index]
  // A solid pushed along its own direction (a rail brought in from a file) has no face square to an axis to pull.
  if (!original || original.kind === 'oriented_extrusion' || !Number.isFinite(growthMm) || growthMm === 0) return {}
  const solid = resolveGeometry({ ...def, geometry: [original] })[0]!
  const { min, max } = localBounds([solid])
  const extent = max[axis] - min[axis]
  if (extent <= 0) return {}
  const growth = Math.max(growthMm, Math.min(0.1, extent) - extent)
  if (!growth) return {}
  const driven = driveDimension(def, index, axis, growth)
  if (driven) return driven

  const geometry = def.geometry.slice()
  if (original.kind === 'extrusion') {
    if (axis === 2) {
      geometry[index] = {
        ...original, height: shifted(original.height, growth),
        z: side < 0 ? shifted(original.z, -growth) : original.z,
      }
    } else if (solid.kind === 'extrusion') {
      // Affine stretch keeps the proportions of sloping and recessed edges.
      const anchor = side > 0 ? min[axis] : max[axis]
      const field = axis === 0 ? 'x' : 'y'
      geometry[index] = {
        ...original,
        profile: original.profile.map((vertex, i) => {
          const point: [Dim, Dim] = [...vertex]
          point[axis] = shifted(vertex[axis], growth * (solid.profile[i]![field] - anchor) / extent)
          return point
        }),
      }
    }
  } else {
    const center = offset(original.center, axis, side * growth / 2)
    if (original.kind === 'box') {
      geometry[index] = { ...original, center, size: offset(original.size, axis, growth) }
    } else if (original.axis === 'xyz'[axis]) {
      geometry[index] = { ...original, center, height: shifted(original.height, growth) }
    } else {
      geometry[index] = { ...original, center, radius: shifted(original.radius, growth / 2) }
    }
  }
  return { geometry }
}
