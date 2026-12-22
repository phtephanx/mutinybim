interface PlanPoint {
  readonly easting: number;
  readonly northing: number;
}

interface FaceCorners {
  readonly a: number;
  readonly b: number;
  readonly c: number;
}

/**
 * Refuse repeated positive-area footprints, independent of elevation, point
 * IDs, and winding. Both callers have validated point references. Exact XY
 * equality is deliberate: nearby triangles or shared edges are not duplicates.
 */
export function duplicateTinFootprint(
  points: readonly PlanPoint[],
  faces: readonly FaceCorners[],
  sourceFaceNumbers?: readonly number[],
): string | null {
  const firstByFootprint = new Map<string, number>();
  for (const [index, face] of faces.entries()) {
    const pa = points[face.a];
    const pb = points[face.b];
    const pc = points[face.c];
    if (!pa || !pb || !pc) continue;
    const corners: [PlanPoint, PlanPoint, PlanPoint] = [pa, pb, pc];
    corners.sort((a, b) => a.easting - b.easting || a.northing - b.northing);
    const [a, b, c] = corners;
    const twiceArea = (b.easting - a.easting) * (c.northing - a.northing)
      - (c.easting - a.easting) * (b.northing - a.northing);
    if (!(Math.abs(twiceArea) > 0)) continue;
    const key = corners.map((p) => `${p.easting},${p.northing}`).join(";");
    const first = firstByFootprint.get(key);
    if (first !== undefined) {
      const firstNumber = sourceFaceNumbers?.[first] ?? first + 1;
      const duplicateNumber = sourceFaceNumbers?.[index] ?? index + 1;
      return `faces ${firstNumber} and ${duplicateNumber} cover the same triangle in plan. Check the source TIN and keep one correct face.`;
    }
    firstByFootprint.set(key, index);
  }
  return null;
}
