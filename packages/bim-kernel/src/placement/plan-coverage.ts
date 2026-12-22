// SPDX-License-Identifier: Apache-2.0
import { isReadonlyArray } from "../is-readonly-array";
import { measure, type Measure } from "@permitzip/bim-units";
import { areaRingsProblem } from "./area-holes";
import { ringEdges, xAt, type Edge } from "./area-pieces";
import type { AreaPlacement } from "./geometric";

type Footprint = Pick<AreaPlacement, "outline" | "holes">;
type Gap = { firstLeft: Edge; firstRight: Edge; left: Edge; right: Edge; low: number; high: number; l0: number; r0: number; width0: number; width1: number };
type Corner = { readonly x: Measure; readonly y: Measure };
export type PlanAreaCoverage = {
  readonly expectedArea: Measure;
  readonly coveredArea: Measure;
  readonly uncoveredArea: Measure;
  /** Disjoint convex pieces of the uncovered area, in model coordinates. */
  readonly regions: readonly { readonly outline: readonly Corner[]; readonly area: Measure }[];
};

const area = (mm2: number) => measure("area", mm2, "mm2");
const corner = (x: number, y: number): Corner => ({ x: measure("length", x, "mm"), y: measure("length", y, "mm") });
const tooComplex = "Split the target into smaller zones. This check supports 512 corners, 2048 sweep lines and 128 uncovered pieces.";

const crossingToleranceMm = 1e-7;

// Preserve inclusive area boundaries on the writer's micrometre grid.
// An interpolated edge or a finer user coordinate keeps its full precision.
function onGrid(value: number, microns: number): boolean {
  // Adding a model origin can move a grid point by a floating-point step.
  return Number.isSafeInteger(microns) && Math.abs(value - microns / 1000) <= Number.EPSILON * Math.abs(value);
}

function spanMm(high: number, low: number): number {
  const h = Math.round(high * 1000), l = Math.round(low * 1000);
  const span = high - low;
  // At remote origins, distinct sub-grid coordinates can round-trip as
  // micrometres. Preserve the stored span if the difference is resolvable.
  const gridSpan = (h - l) / 1000;
  if (h !== l && onGrid(high, h) && onGrid(low, l) && Number.isSafeInteger(h - l)
    && Math.abs(gridSpan - span) <= crossingToleranceMm) return gridSpan;
  return span;
}

// Subtract the origin before the sweep loses the original decimal cuts.
// For example, 2346.0945 - 1000 would otherwise become 1346.0945000000002.
// Only use a finer scale when both supplied coordinates round-trip exactly.
function localMm(value: number, origin: number): number {
  const span = spanMm(value, origin);
  if (origin === 0 || span !== value - origin || Math.round(span * 1000) / 1000 === span) return span;
  for (let units = 10_000; Number.isSafeInteger(units); units *= 10) {
    const a = Math.round(value * units), b = Math.round(origin * units);
    if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b) || !Number.isSafeInteger(a - b)) break;
    if (a / units !== value || b / units !== origin) continue;
    const local = (a - b) / units;
    return Math.abs(local - span) <= crossingToleranceMm ? local : span;
  }
  return span;
}

// On the writer's grid, x at a sweep line is (dx * y + intercept) / dy
// in micrometres. Delay conversion until after subtracting the two sides:
// the two model coordinates can be metres apart from the sweep origin
// while their difference at a cut is less than a micrometre.
function gridLine(e: Edge) {
  const coordinates = [e.x0, e.y0, e.x1, e.y1];
  const scaled = coordinates.map(v => Math.round(v * 1000));
  if (!scaled.every((v, i) => Number.isSafeInteger(v) && v / 1000 === coordinates[i])) return null;
  const x = BigInt(scaled[0]!), y = BigInt(scaled[1]!);
  const dx = BigInt(scaled[2]!) - x, dy = BigInt(scaled[3]!) - y;
  return { dx, dy, intercept: x * dy - y * dx };
}

function sameGridLine(previous: Edge, next: Edge): boolean | undefined {
  const a = gridLine(previous), b = gridLine(next);
  if (a && b) return a.dx * b.dy === b.dx * a.dy && a.intercept * b.dy === b.intercept * a.dy;
  return undefined;
}

function continues(previous: Edge, next: Edge, y: number, joint: number, interpolated: number): boolean {
  if (previous === next) return true;
  return sameGridLine(previous, next) ?? (xAt(previous, y) === joint && interpolated === joint);
}

type Fraction = { n: bigint; d: bigint };

// A cut through a grid edge can leave a fraction of a micrometre. Keep it
// through the trapezoid calculation and the sum across interrupted gaps.
function cutWidth(left: Edge, right: Edge, at: bigint, scale: bigint, width: number): Fraction | null {
  if (!width) return { n: 0n, d: 1n };
  const l = gridLine(left), r = gridLine(right);
  if (!l || !r) return null;
  const difference = (r.dx * at + r.intercept * scale) * l.dy - (l.dx * at + l.intercept * scale) * r.dy;
  return { n: difference > 0n ? difference : 0n, d: l.dy * r.dy * scale };
}

function add(a: Fraction, b: Fraction): Fraction {
  return { n: a.n * b.d + b.n * a.d, d: a.d * b.d };
}

function cutArea2(gap: Gap): Fraction | null {
  // An exclusion may cut a grid edge at a finer coordinate. Use the
  // smallest decimal scale that round-trips both cuts without snapping.
  for (let scale = 1; Number.isSafeInteger(scale); scale *= 10) {
    const units = scale * 1000;
    const low = Math.round(gap.low * units), high = Math.round(gap.high * units);
    if (!Number.isSafeInteger(low) || !Number.isSafeInteger(high)) return null;
    if (low / units !== gap.low || high / units !== gap.high) continue;
    const factor = BigInt(scale);
    const a = cutWidth(gap.firstLeft, gap.firstRight, BigInt(low), factor, gap.width0);
    const b = cutWidth(gap.left, gap.right, BigInt(high), factor, gap.width1);
    if (!a || !b) return null;
    const sum = add(a, b);
    return { n: (BigInt(high) - BigInt(low)) * sum.n, d: sum.d * factor };
  }
  return null;
}

function cutMm2({ n, d }: Fraction): number {
  // Divide out whole half-square-micrometres first. Across many gaps a
  // common denominator can exceed Number's range even for a tiny area.
  const whole = n / d, remainder = n % d;
  if (!remainder) return Number(whole) / 2_000_000;
  const shift = BigInt(Math.max(0, d.toString(2).length - 1023));
  return (Number(whole) + Number(remainder >> shift) / Number(d >> shift)) / 2_000_000;
}

// For grid-aligned gaps the trapezoid rule gives an exact integer in
// half-square-micrometre units. Rounding each band to mm² before summing
// can turn a single inclusive boundary into a failure, even with compensation.
function gridArea2(height: number, width0: number, width1: number): number | null {
  const h = Math.round(height * 1000), a = Math.round(width0 * 1000), b = Math.round(width1 * 1000);
  if (h / 1000 !== height || a / 1000 !== width0 || b / 1000 !== width1) return null;
  const twiceArea = h * (a + b);
  return Number.isSafeInteger(twiceArea) ? twiceArea : null;
}

/**
 * Target minus exclusions minus the union of the measured areas. Rings within
 * each footprint obey the writer's simple, disjoint hole rules, so crossing
 * any ring toggles that footprint. Different footprints may freely overlap.
 * Split at edge intersections as well as vertices: inside each horizontal
 * band the order is fixed and every strip has two straight sides.
 */
export function planAreaCoverage(target: Footprint, exclusions: readonly Footprint[], measured: readonly Footprint[]): PlanAreaCoverage | string {
  const edges: Edge[] = [];
  // A remote model origin can make the interpolation tolerance wider than
  // a real gap. Validate and sweep in a common frame near the target.
  const origin = target?.outline?.[0] ?? { x: 0, y: 0 };
  const local = (ring: Footprint["outline"]) => ring.map(p => ({ x: localMm(p.x, origin.x), y: localMm(p.y, origin.y) }));
  const modelCorner = (x: number, y: number) => corner(x + origin.x, y + origin.y);
  const shapes = [target, ...exclusions, ...measured];
  let corners = 0;
  for (const [i, shape] of shapes.entries()) {
    if (!isReadonlyArray(shape?.outline) || (shape.holes !== undefined && !isReadonlyArray(shape.holes))) return "Supply a polygon with readable holes.";
    if ((shape.holes?.length ?? 0) > 512) return tooComplex;
    for (const ring of [shape.outline, ...(shape.holes ?? [])]) {
      if (!isReadonlyArray(ring)) return "Supply a closed polygon for each hole.";
      corners += ring.length;
      if (corners > 512) return tooComplex;
      for (const p of ring) if (!Number.isFinite(p?.x) || !Number.isFinite(p?.y)) return "Each corner needs two finite coordinates.";
    }
    const outline = local(shape.outline);
    const holes = shape.holes?.map(local);
    const problem = areaRingsProblem(outline, holes);
    if (problem) {
      const name = i === 0 ? "target" : i <= exclusions.length ? `exclusion ${i}` : `measured area ${i - exclusions.length}`;
      return `Check the ${name}. Its ${problem}.`;
    }
    // Keep even shallow edges. A drawing's sliver suppression would change the proof.
    ringEdges(outline, i, edges, 0);
    for (const hole of holes ?? []) ringEdges(hole, i, edges, 0);
  }

  const lines = new Set(edges.flatMap(e => [e.y0, e.y1]));
  for (let i = 0; i < edges.length; i++) {
    const a = edges[i]!;
    for (let j = 0; j < i; j++) {
      const b = edges[j]!;
      if (a.ring === b.ring) continue;
      const low = Math.max(a.y0, b.y0), high = Math.min(a.y1, b.y1);
      if (low >= high) continue;
      const d0 = xAt(a, low) - xAt(b, low), d1 = xAt(a, high) - xAt(b, high);
      if (d0 * d1 < 0) lines.add(low + (high - low) * (d0 / (d0 - d1)));
      if (lines.size > 2048) return tooComplex;
    }
  }

  const ys = [...lines].sort((a, b) => a - b);
  const gaps: Gap[] = [];
  let previous = new Map<number, Gap>();
  let covered = 0;
  const inside = new Set<number>();
  for (let i = 1; i < ys.length; i++) {
    const low = ys[i - 1]!, high = ys[i]!;
    const current = new Map<number, Gap>();
    const active = edges.filter(e => e.y0 <= low && high <= e.y1);
    for (const e of active) e.mid = (xAt(e, low) + xAt(e, high)) / 2;
    active.sort((a, b) => a.mid - b.mid);
    let excluded = 0;
    for (const [j, left] of active.entries()) {
      const id = left.ring;
      const added = !inside.has(id);
      if (added) inside.add(id);
      else inside.delete(id);
      if (id > 0 && id <= exclusions.length) excluded += added ? 1 : -1;
      const right = active[j + 1];
      if (!right || !inside.has(0) || excluded) continue;
      const l0 = xAt(left, low), r0 = xAt(right, low);
      const l1 = xAt(left, high), r1 = xAt(right, high);
      if (l0 - r0 > crossingToleranceMm || l1 - r1 > crossingToleranceMm) return "The polygon crossings could not be resolved.";
      // The same straight side may have extra collinear vertices in one ring.
      // Discard only interpolation noise, independently of the caller's area tolerance.
      const noise = 8 * Number.EPSILON * Math.max(1, Math.abs(l0), Math.abs(r0), Math.abs(l1), Math.abs(r1));
      const width0 = r0 - l0 > noise ? spanMm(r0, l0) : 0;
      const width1 = r1 - l1 > noise ? spanMm(r1, l1) : 0;
      const height = spanMm(high, low);
      const mm2 = height * (width0 + width1) / 2;
      if (!Number.isFinite(mm2)) return "The polygon coordinates are outside the supported range.";
      if (mm2 === 0) continue;
      // The target is active and no exclusions are active. Any other owner covers this strip once.
      if (inside.size > 1) {
        covered += mm2;
      } else {
        // A collinear vertex or coincident edge can change the edge object.
        // Integrate a gap once from its endpoints only if both sides meet
        // and continue straight across the joint, without rounding a bend.
        let below = previous.get(l0);
        // Coincident sides may interpolate the same joint to different
        // floating-point keys. Only an identical grid line can recover it.
        if (!below) {
          for (const other of previous.values()) {
            if (sameGridLine(other.left, left)) {
              below = other;
              break;
            }
          }
        }
        const t = below ? (low - below.low) / (high - below.low) : 0;
        if (below &&
          continues(below.left, left, low, l0, below.l0 + (l1 - below.l0) * t) &&
          continues(below.right, right, low, r0, below.r0 + (r1 - below.r0) * t)) {
          below.left = left;
          below.right = right;
          below.high = high;
          below.width1 = width1;
          current.set(l1, below);
        } else {
          if (gaps.length >= 128) return tooComplex;
          const gap = { firstLeft: left, firstRight: right, left, right, low, high, l0, r0, width0, width1 };
          gaps.push(gap);
          current.set(l1, gap);
        }
      }
    }
    if (inside.size) return "The polygon boundary does not close.";
    previous = current;
  }

  const regions: PlanAreaCoverage["regions"][number][] = [];
  let uncovered = 0, compensation = 0, gridTotal2 = 0;
  let cuts: Fraction = { n: 0n, d: 1n };
  for (const gap of gaps) {
    const { left, right, low, high, l0, r0, width0, width1 } = gap;
    const height = spanMm(high, low);
    const exact = gridArea2(height, width0, width1);
    const cut = exact === null ? cutArea2(gap) : null;
    const mm2 = cut ? cutMm2(cut) : height * (width0 + width1) / 2;
    if (!Number.isFinite(mm2)) return "The polygon coordinates are outside the supported range.";
    const outline = [modelCorner(l0, low)];
    if (width0 > 0) outline.push(modelCorner(r0, low));
    outline.push(modelCorner(xAt(right, high), high));
    if (width1 > 0) outline.push(modelCorner(xAt(left, high), high));
    regions.push({ outline, area: area(mm2) });
    if (cut) {
      cuts = add(cuts, cut);
      continue;
    }
    if (exact !== null && Number.isSafeInteger(gridTotal2 + exact)) {
      gridTotal2 += exact;
      continue;
    }
    // Compensate the remaining terms without snapping interpolated coordinates.
    const adjusted = mm2 - compensation;
    const next = uncovered + adjusted;
    compensation = (next - uncovered) - adjusted;
    uncovered = next;
  }
  uncovered += cutMm2(add(cuts, { n: BigInt(gridTotal2), d: 1n }));
  const expected = covered + uncovered;
  if (!Number.isFinite(expected) || expected <= 0) return "Supply a target with positive area after exclusions.";
  return { expectedArea: area(expected), coveredArea: area(covered), uncoveredArea: area(uncovered), regions };
}
