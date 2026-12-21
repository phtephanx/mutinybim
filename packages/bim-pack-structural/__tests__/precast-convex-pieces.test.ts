/**
 * @jest-environment node
 *
 * A precast beam's body carries its section as convex pieces, for clash and
 * clearance checks: a double tee's flange and each tapered stem, an inverted
 * tee's web and ledge band. They fill the section exactly once, so the
 * troughs between and beside the stems stay open (a hull or a box would fill
 * them). Hand check, 12DT34 (in.): flange 144 × 4 = 576; each stem 30 deep,
 * 5.75 at the bottom to 8.75 under the flange, 30 × 7.25 = 217.5; 1,011 in all.
 */
import type { BimElement, ConvexLoft } from "@permitzip/bim-kernel";
import { to } from "@permitzip/bim-units";
import { convexSections, PRECAST_BEAM_BODY, precastSectionById, profileProperties, sweptConvexPieces } from "../src";

const IN = 25.4;
const FT = 304.8;

const area = (pts: readonly { readonly x: number; readonly y: number }[]) => profileProperties(pts).areaMm2 / (IN * IN);

describe("precast beam sections as convex pieces", () => {
  it("splits a 12DT34 into its flange and two stems, which add up to the section", () => {
    const sec = precastSectionById("12DT34")!;
    const pieces = convexSections(sec.profile);
    expect(pieces).toHaveLength(3);
    const areas = pieces.map(area).sort((a, b) => a - b);
    expect(areas[0]).toBeCloseTo(217.5, 6);
    expect(areas[1]).toBeCloseTo(217.5, 6);
    expect(areas[2]).toBeCloseTo(576, 6);
    expect(areas.reduce((a, b) => a + b, 0)).toBeCloseTo(to(sec.area, "in2"), 6);
    // Each stem is its own piece: nothing spans the trough between them.
    const stems = pieces.filter((p) => Math.min(...p.map((q) => q.y)) < -4 * IN - 1e-6);
    expect(stems).toHaveLength(2);
    for (const stem of stems) {
      const xs = stem.map((q) => q.x / IN);
      expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(8.75, 6);
      expect(Math.abs((Math.max(...xs) + Math.min(...xs)) / 2)).toBeCloseTo(36, 6);
    }
    // Worked out once per outline.
    expect(convexSections(sec.profile)).toBe(pieces);
  });

  it("covers a field-topped tee, a cut-down tee and an inverted tee once each", () => {
    for (const id of ["12DT34+3", "15DT34", "IT32/20", "L32/20", "RB36/24"]) {
      const sec = precastSectionById(id)!;
      const total = convexSections(sec.profile).map(area).reduce((a, b) => a + b, 0);
      expect(total).toBeCloseTo(to(sec.area, "in2"), 5);
    }
  });

  it("puts the pieces on the precast body, swept with the member (a sloped tee included)", () => {
    const beam = {
      id: "dt", kind: "beam", sectionName: "", start: { x: 0, y: 0 }, end: { x: 0, y: 40 * FT },
      placement: { kind: "line", levelId: "L2", start: { x: 0, y: 0 }, end: { x: 0, y: 40 * FT }, startOffsetMm: 0, endOffsetMm: 12 * IN },
      classId: "struct.beam_precast", values: { "struct.section": "12DT34" },
    } as unknown as BimElement;
    const parts = PRECAST_BEAM_BODY.solids(beam, { elements: { dt: beam }, floorMm: 10 * FT })!;
    const shape = parts[0]!.shape;
    if (shape.form !== "mesh") throw new Error("a precast beam is a mesh");
    const convex: readonly ConvexLoft[] = shape.convex ?? [];
    expect(convex).toHaveLength(3);
    for (const piece of convex) {
      expect(piece.r0.every((q) => Math.abs(q.y) < 1e-9)).toBe(true);
      expect(piece.r1.every((q) => Math.abs(q.y - 40 * FT) < 1e-9)).toBe(true);
      // The end is 12 in. higher: each point rises with the member.
      piece.r0.forEach((q, i) => expect(piece.r1[i]!.z - q.z).toBeCloseTo(12 * IN, 9));
    }
    // The member's top at its start is the level, its bottom 34 in. under it.
    const zs = convex.flatMap((p) => p.r0.map((q) => q.z));
    expect(Math.max(...zs)).toBeCloseTo(10 * FT, 9);
    expect(Math.min(...zs)).toBeCloseTo(10 * FT - 34 * IN, 9);
    expect(sweptConvexPieces([], { x: 0, y: 0 }, { x: 1, y: 0 }, 0, 0)).toEqual([]);
  });
});
