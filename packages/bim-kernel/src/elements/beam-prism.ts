import { perp, sub } from "../geometry";
import { convexPrismMesh } from "../drawing/prism-mesh";
import type { ConvexLoft, KindSolidContext, KindSolidShape } from "../registry/kind-row-faces";
import type { Beam } from "../types";
import { rolledLineSection } from "../placement/geometric-math";
import { beamDimensions } from "./read";

type PrismBlock = Extract<KindSolidShape, { form: "prisms" }>["blocks"][number];

/** Before roll, rectangular beams have plumb ends. Their depth is measured vertically,
 * even when both faces slope between different placement offsets. */
export function rectangularBeamPrism(beam: Beam, { elements, floorMm }: KindSolidContext): PrismBlock | null {
  const d = sub(beam.end, beam.start);
  const len = Math.hypot(d.x, d.y);
  if (len < 1e-6) return null;
  const u = { x: d.x / len, y: d.y / len };
  const n = perp(u);
  const { widthMm, depthMm: depth } = beamDimensions(elements, beam);
  const halfW = widthMm / 2;
  const p = beam.placement?.kind === "line" ? beam.placement : null;
  const startOff = p?.startOffsetMm ?? 0;
  const endOff = p?.endOffsetMm ?? 0;
  const vAlign = p?.vertical ?? "top";
  const zShift = vAlign === "bottom" ? depth : vAlign === "center" ? depth / 2 : 0;
  const zTopStart = floorMm + startOff + zShift;
  const dz = endOff - startOff;
  const tilt = Math.abs(dz) > 1e-6 ? { at: beam.start, rise: { x: (dz / len) * u.x, y: (dz / len) * u.y } } : undefined;
  const outline = [
    { x: beam.start.x + n.x * halfW, y: beam.start.y + n.y * halfW },
    { x: beam.end.x + n.x * halfW, y: beam.end.y + n.y * halfW },
    { x: beam.end.x - n.x * halfW, y: beam.end.y - n.y * halfW },
    { x: beam.start.x - n.x * halfW, y: beam.start.y - n.y * halfW },
  ];
  return { outline, z0: zTopStart - depth, z1: zTopStart, ...(tilt ? { tilt0: tilt, tilt1: tilt } : {}) };
}

/**
 * Rotate the original plumb-ended solid about the placement line, including
 * its rise. A tilted end ring cannot in general be a vertical prism. Use one
 * convex loft for the whole rectangle so penetration is measured across the
 * complete face, without seams between triangles.
 */
export function rolledBeamLoft(beam: Beam, ctx: KindSolidContext): ConvexLoft | null {
  const p = beam.placement;
  if (p?.kind !== "line" || p.rollDeg === undefined || p.rollDeg % 360 === 0) return null;
  const { widthMm, depthMm } = beamDimensions(ctx.elements, beam);
  const frame = rolledLineSection({ ...p, start: beam.start, end: beam.end }, widthMm, depthMm);
  if (!frame) return null;
  const { across, up, centre } = frame;
  const dx = beam.end.x - beam.start.x, dy = beam.end.y - beam.start.y;
  const dz = p.endOffsetMm - p.startOffsetMm;
  const corner = (x: number, y: number) => ({
    x: beam.start.x + across.x * x + up.x * y,
    y: beam.start.y + across.y * x + up.y * y,
    z: ctx.floorMm + p.startOffsetMm + across.z * x + up.z * y,
  });
  const right = centre.x - widthMm / 2, left = centre.x + widthMm / 2;
  const bottom = centre.y - depthMm / 2, top = centre.y + depthMm / 2;
  const r0 = [corner(right, bottom), corner(left, bottom), corner(left, top), corner(right, top)];
  return { r0, r1: r0.map(({ x, y, z }) => ({ x: x + dx, y: y + dy, z: z + dz })) };
}

/** The same rings as a closed mesh for sections, 3D and scene export. */
export function rolledBeamMesh(beam: Beam, ctx: KindSolidContext) {
  const loft = rolledBeamLoft(beam, ctx);
  if (!loft) return null;
  const tuples = (ring: ConvexLoft["r0"]) => ring.map(({ x, y, z }) => [x, y, z] as const);
  const mesh = convexPrismMesh([tuples(loft.r0), tuples(loft.r1)]);
  return { positionsMm: Array.from(mesh.positions), indices: Array.from(mesh.indices), convex: [loft] as const };
}
