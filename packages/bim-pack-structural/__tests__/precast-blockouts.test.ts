/**
 * @jest-environment node
 *
 * Blockouts in precast beams (`struct.blockouts`): a rectangular cut down
 * through the section from one side face over part of the member's length,
 * as a double tee's flange is blocked out round a column that rises through
 * the joint between two tees. The cut comes out of the one body every reader
 * uses: the closed mesh (3D, sections, IFC), its convex pieces (clash and
 * clearance), the plan outline and the takeoff.
 *
 * Hand check, 12DT34 (in.): 1,011 in² (flange 144 × 4 = 576, each stem
 * 217.5). A 20 in. long, 10 in. deep blockout from the flange edge cuts only
 * the 4 in. flange (the stem's outer face is 72 - 36 - 4.375 = 31.6 in. in):
 * 4 × 10 × 20 = 800 in³ less concrete.
 */
import { measureElement, type BimElement, type ConvexLoft } from "@permitzip/bim-kernel";
import { to } from "@permitzip/bim-units";
import { twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";
import {
  BLOCKOUTS_KEY,
  blockedOutSweep,
  blockoutsProblem,
  convexSections,
  encodeBlockouts,
  parseBlockouts,
  PRECAST_BEAM_BODY,
  PRECAST_BEAM_PLAN_GRAPHICS,
  precastSectionById,
  profileProperties,
  readBlockouts,
  type Blockout,
  type PrecastSection,
} from "../src";

const IN = 25.4;
const FT = 304.8;
const IN3 = IN * IN * IN;

const dt = precastSectionById("12DT34")!;
const flangeCut = (alongFt: number, side: "left" | "right" = "right"): Blockout => ({ alongMm: alongFt * FT, side, lengthMm: 20 * IN, depthMm: 10 * IN });

/** A 12DT34 from (0, 0) north `spanFt`, top at 10 ft, with these blockouts stored on it. */
function tee(blockouts: readonly Blockout[] | string | null, spanFt = 40, endRiseIn = 0): BimElement {
  const end = { x: 0, y: spanFt * FT };
  const value = typeof blockouts === "string" ? blockouts : blockouts ? encodeBlockouts(blockouts) : undefined;
  return {
    id: "dt", kind: "beam", sectionName: "", start: { x: 0, y: 0 }, end,
    placement: { kind: "line", levelId: "L2", start: { x: 0, y: 0 }, end, startOffsetMm: 0, endOffsetMm: endRiseIn * IN },
    classId: "struct.beam_precast", values: { "struct.section": "12DT34", ...(value !== undefined ? { [BLOCKOUTS_KEY]: value } : {}) },
  } as unknown as BimElement;
}

function body(el: BimElement) {
  const parts = PRECAST_BEAM_BODY.solids(el, { elements: { [el.id]: el }, floorMm: 10 * FT })!;
  const shape = parts[0]!.shape;
  if (shape.form !== "mesh") throw new Error("a precast beam is a mesh");
  return shape;
}

/** Signed volume of a triangle mesh (divergence theorem), mm³: the enclosed volume when it is closed and faces out. */
function meshVolume(positions: readonly number[], indices: readonly number[]): number {
  let v = 0;
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [indices[t]!, indices[t + 1]!, indices[t + 2]!].map((i) => [positions[3 * i]!, positions[3 * i + 1]!, positions[3 * i + 2]!] as const);
    v += (a![0] * (b![1] * c![2] - b![2] * c![1]) - a![1] * (b![0] * c![2] - b![2] * c![0]) + a![2] * (b![0] * c![1] - b![1] * c![0])) / 6;
  }
  return v;
}

/** Every edge, by its corners' positions, is used once in each direction: the mesh is closed and its faces agree. */
function edgeBalance(positions: readonly number[], indices: readonly number[]): readonly string[] {
  const key = (i: number) => [0, 1, 2].map((k) => Math.round(positions[3 * i + k]! * 1e6) / 1e6).join(",");
  const count = new Map<string, number>();
  for (let t = 0; t < indices.length; t += 3) {
    for (let k = 0; k < 3; k++) {
      const a = key(indices[t + k]!);
      const b = key(indices[t + ((k + 1) % 3)]!);
      if (a === b) continue;
      count.set(`${a}>${b}`, (count.get(`${a}>${b}`) ?? 0) + 1);
    }
  }
  const odd: string[] = [];
  for (const [edge, n] of count) {
    const [a, b] = edge.split(">");
    if (n !== 1 || count.get(`${b}>${a}`) !== 1) odd.push(edge);
  }
  return odd;
}

/** A convex loft's volume when its two rings are the same section swept straight with plumb ends: section area × plan length. */
const loftVolume = (p: ConvexLoft) => {
  const n = { x: p.r1[0]!.x - p.r0[0]!.x, y: p.r1[0]!.y - p.r0[0]!.y };
  const len = Math.hypot(n.x, n.y);
  // The section in (across, up): the ring's offset across the member and its height.
  const ux = n.x / len;
  const uy = n.y / len;
  const section = p.r0.map((q) => ({ x: -uy * (q.x - p.r0[0]!.x) + ux * (q.y - p.r0[0]!.y), y: q.z }));
  return profileProperties(section).areaMm2 * len;
};

describe("precast beam blockouts", () => {
  it("takes the blockout out of the closed mesh: its volume drops by the blockout's 800 in³", () => {
    const whole = body(tee(null));
    const cut = body(tee([flangeCut(30)]));
    const full = to(dt.area, "mm2") * 40 * FT;
    expect(meshVolume(whole.positionsMm, whole.indices)).toBeCloseTo(full, -3);
    expect(meshVolume(cut.positionsMm, cut.indices) / IN3).toBeCloseTo(full / IN3 - 800, 3);
    expect(edgeBalance(cut.positionsMm, cut.indices)).toEqual([]);
  });

  it("keeps a closed mesh with blockouts on both sides, at an end, through a stem and on a sloped tee", () => {
    const stemNotch: Blockout = { alongMm: 12 * FT, side: "left", lengthMm: 24 * IN, depthMm: 34 * IN };
    const lists: readonly (readonly Blockout[])[] = [
      [flangeCut(30), flangeCut(30.5, "left")],
      [{ alongMm: 10 * IN, side: "right", lengthMm: 20 * IN, depthMm: 10 * IN }],
      [stemNotch, flangeCut(12.5, "right"), flangeCut(39, "left")],
    ];
    for (const list of lists) {
      for (const rise of [0, 12]) {
        const el = tee(list, 40, rise);
        const shape = body(el);
        expect(edgeBalance(shape.positionsMm, shape.indices)).toEqual([]);
        // The pieces fill the same body: their volumes add up to the mesh's.
        const pieces = (shape.convex ?? []).reduce((s, p) => s + loftVolume(p), 0);
        expect(pieces / IN3).toBeCloseTo(meshVolume(shape.positionsMm, shape.indices) / IN3, 2);
      }
    }
    // The stem notch: 34 in. in from the left flange edge reaches 2.4 in. into the left stem (its outer face 31.6 in. in).
    const notched = body(tee([stemNotch]));
    const removedIn3 = (to(dt.area, "mm2") * 40 * FT - meshVolume(notched.positionsMm, notched.indices)) / IN3;
    expect(removedIn3).toBeGreaterThan(4 * 34 * 24);
  });

  it("leaves the blockout out of the clash pieces: a column through it meets no concrete", () => {
    const shape = body(tee([flangeCut(30)]));
    // The blockout: 30 ft ± 10 in. along, the last 10 in. of the 72 in. half flange on the right (x > 62 in. east of the line).
    const s0 = 30 * FT - 10 * IN;
    const s1 = 30 * FT + 10 * IN;
    for (const piece of shape.convex ?? []) {
      const ys = [...piece.r0, ...piece.r1].map((q) => q.y);
      const xs = [...piece.r0, ...piece.r1].map((q) => q.x);
      const crossesStretch = Math.min(...ys) < s1 - 1e-6 && Math.max(...ys) > s0 + 1e-6;
      // Looking north, the right side is east (+x).
      if (crossesStretch) expect(Math.max(...xs)).toBeLessThanOrEqual(62 * IN + 1e-6);
    }
    // Outside the blockout the flange still reaches the full 72 in.
    expect(Math.max(...(shape.convex ?? []).flatMap((p) => p.r0.map((q) => q.x)))).toBeCloseTo(72 * IN, 6);
  });

  it("measures what is left: the takeoff volume and weight drop by the blockouts", () => {
    const m = twoLevels("blockouts");
    const placement = { kind: "line", start: { x: 0, y: 0 }, end: { x: 0, y: 40 * FT } };
    m.ok({ type: "create_element", elementId: "dt-a", levelId: "L2", kind: "beam", classId: "struct.beam_precast", label: "12DT34", placement, values: { "struct.section": "12DT34" } });
    m.ok({ type: "create_element", elementId: "dt-b", levelId: "L2", kind: "beam", classId: "struct.beam_precast", label: "12DT34", placement, values: { "struct.section": "12DT34", [BLOCKOUTS_KEY]: encodeBlockouts([flangeCut(10), flangeCut(30, "left")]) } });
    const { elements } = m.head;
    const whole = measureElement(elements, elements["dt-a"]!)!.values;
    const cut = measureElement(elements, elements["dt-b"]!)!.values;
    expect(((whole["qto.volume"]! - cut["qto.volume"]!) * 1e9) / IN3).toBeCloseTo(1600, 3);
    expect(cut["qto.mass"]! / whole["qto.mass"]!).toBeCloseTo(cut["qto.volume"]! / whole["qto.volume"]!, 9);
  });

  it("notches the plan outline and stops nothing else", () => {
    const el = tee([flangeCut(30)]);
    const ctx = { elements: { dt: el }, detail: "fine", scale: 48, unitSystem: "imperial" } as unknown as Parameters<typeof PRECAST_BEAM_PLAN_GRAPHICS.planGraphics>[1];
    const graphics = PRECAST_BEAM_PLAN_GRAPHICS.planGraphics(el, ctx)!;
    const outline = graphics.find((g) => g.form === "polyline");
    if (outline?.form !== "polyline") throw new Error("no outline");
    // A rectangle with one notch: eight corners, two of them 10 in. in from the east edge.
    expect(outline.points).toHaveLength(8);
    expect(outline.points.filter((p) => Math.abs(p.x - 62 * IN) < 1e-6).map((p) => p.y / FT).sort((a, b) => a - b)).toEqual([30 - 10 / 12, 30 + 10 / 12].map((v) => expect.closeTo(v, 9)));
    // Each stem's two hidden faces still run the whole tee: the blockout stops in the flange.
    const hidden = graphics.filter((g) => g.form === "line" && g.dash === "hidden");
    expect(hidden).toHaveLength(4);
    const whole = PRECAST_BEAM_PLAN_GRAPHICS.planGraphics(tee(null), ctx)!;
    const wholeOutline = whole.find((g) => g.form === "polyline");
    if (wholeOutline?.form !== "polyline") throw new Error("no outline");
    expect(wholeOutline.points).toHaveLength(4);
  });

  it("breaks a stem's hidden line where a blockout cuts into the stem", () => {
    const el = tee([{ alongMm: 20 * FT, side: "left", lengthMm: 24 * IN, depthMm: 34 * IN }]);
    const ctx = { elements: { dt: el }, detail: "fine", scale: 48, unitSystem: "imperial" } as unknown as Parameters<typeof PRECAST_BEAM_PLAN_GRAPHICS.planGraphics>[1];
    const hidden = PRECAST_BEAM_PLAN_GRAPHICS.planGraphics(el, ctx)!.filter((g) => g.form === "line" && g.dash === "hidden");
    // The left stem's outer bottom face (38.9 in. left of the line, 33.1 in. in from the edge) is cut over the blockout's 24 in.
    expect(hidden).toHaveLength(5);
  });

  it("refuses, in words, a blockout outside the member, through a stem, through the member or doubled up", () => {
    const L = 40 * FT;
    const problem = (list: readonly Blockout[], sec: PrecastSection = dt) => blockoutsProblem(sec, L, list, "imperial", "DT-A");
    expect(problem([flangeCut(30)])).toBeNull();
    expect(problem([flangeCut(39.5)])).toMatch(/^Blockout 1 falls outside DT-A: it runs from .* along it, and DT-A is 40'-0" long\.$/);
    expect(problem([{ ...flangeCut(10), alongMm: -1 }])).toMatch(/falls outside DT-A/);
    // The left stem's outer face is 31.6 in. in from the left edge and its inner face 40.4 in. in (at the top): 40 in. leaves some stem.
    expect(problem([{ ...flangeCut(10, "left"), depthMm: 40 * IN }])).toBeNull();
    expect(problem([{ ...flangeCut(10, "left"), depthMm: 41 * IN }])).toMatch(/^Blockout 1 would cut 12DT34's left stem away entirely: make it less than 3'-4 3\/8" deep\.$/);
    expect(problem([{ ...flangeCut(10), depthMm: 41 * IN }])).toMatch(/right stem away entirely/);
    expect(problem([{ ...flangeCut(10), depthMm: 144 * IN }])).toMatch(/as deep as DT-A is wide \(12'-0"\): it would cut it through/);
    expect(problem([flangeCut(10), { ...flangeCut(10), alongMm: 10 * FT + 10 * IN }])).toMatch(/^Blockouts 1 and 2 overlap on the right side of DT-A: make them one blockout\.$/);
    expect(problem(Array.from({ length: 7 }, (_, i) => flangeCut(2 + 5 * i)))).toMatch(/at most 6 blockouts/);
    expect(problem([{ ...flangeCut(10), lengthMm: 0 }])).toMatch(/more than zero/);
    // An inverted tee's ledge can be blocked out; its web can't be cut away, nor the member cut through from both sides.
    const it = precastSectionById("IT32/20")!;
    expect(problem([{ alongMm: 10 * FT, side: "left", lengthMm: 24 * IN, depthMm: 6 * IN }], it)).toBeNull();
    expect(problem([{ alongMm: 10 * FT, side: "left", lengthMm: 24 * IN, depthMm: 26 * IN }], it)).toMatch(/would cut IT32\/20's web away entirely/);
    expect(problem([{ alongMm: 10 * FT, side: "left", lengthMm: 24 * IN, depthMm: 18 * IN }, { alongMm: 10 * FT, side: "right", lengthMm: 24 * IN, depthMm: 14 * IN }], it)).toMatch(/^Blockouts 2 and 1 together cut DT-A through/);
    // Two that each keep part of the web, one straight after the other, would leave nothing joining the two halves.
    expect(problem([{ alongMm: 10 * FT, side: "left", lengthMm: 24 * IN, depthMm: 15 * IN }, { alongMm: 10 * FT + 24 * IN, side: "right", lengthMm: 24 * IN, depthMm: 18 * IN }], it)).toMatch(/together cut DT-A through/);
    expect(blockoutsProblem(precastSectionById("PC24X24")!, L, [flangeCut(10)])).toMatch(/only a precast beam takes blockouts/);
  });

  it("reads back only a list that still fits: a member shortened past its blockout is whole again", () => {
    const stored = encodeBlockouts([flangeCut(30)]);
    expect(stored).toBe('[{"along":9144,"side":"right","length":508,"depth":254}]');
    expect(parseBlockouts(stored)).toEqual([flangeCut(30)]);
    expect(readBlockouts(stored, dt, 40 * FT)).toEqual([flangeCut(30)]);
    expect(readBlockouts(stored, dt, 25 * FT)).toBeNull();
    for (const bad of ["", "{}", "[1]", '[{"along":1,"side":"up","length":1,"depth":1}]', "not json", "[]"]) expect(readBlockouts(bad, dt, 40 * FT)).toBeNull();
    // The shortened tee is drawn whole.
    const short = body(tee(stored, 25));
    expect(meshVolume(short.positionsMm, short.indices)).toBeCloseTo(to(dt.area, "mm2") * 25 * FT, -3);
    expect(short.convex).toHaveLength(3);
  });

  it("works on any x-monotone section and cuts nothing when the list is empty", () => {
    const shape = blockedOutSweep(dt.profile, convexSections(dt.profile), [], { x: 0, y: 0 }, { x: 0, y: 10 * FT }, 0, 0)!;
    expect(meshVolume(shape.positionsMm, shape.indices)).toBeCloseTo(to(dt.area, "mm2") * 10 * FT, -3);
    expect(shape.convex).toHaveLength(3);
    for (const id of ["IT42/24", "L32/20", "RB36/24", "SP72/8", "12DT30+3"]) {
      const sec = precastSectionById(id)!;
      const cut = blockedOutSweep(sec.profile, convexSections(sec.profile), [{ alongMm: 5 * FT, side: "left", lengthMm: 18 * IN, depthMm: 3 * IN }], { x: 0, y: 0 }, { x: 10 * FT, y: 0 }, 0, 0)!;
      expect(edgeBalance(cut.positionsMm, cut.indices)).toEqual([]);
      expect(meshVolume(cut.positionsMm, cut.indices)).toBeLessThan(to(sec.area, "mm2") * 10 * FT);
    }
  });
});

it("keeps cuts flush with both ends when stored and read back", () => {
  const list: Blockout[] = [50.004, 19949.996].map(alongMm => ({
    alongMm, side: "right", lengthMm: 100.008, depthMm: 150.001,
  }));
  expect(blockoutsProblem(dt, 20000, list)).toBeNull();
  expect(readBlockouts(encodeBlockouts(list), dt, 20000)).toEqual(list);
  expect(blockoutsProblem(dt, 19999, list)).toMatch(/falls outside/);
});

it("refuses overlong text before the model loses any blockouts", () => {
  const list: Blockout[] = Array.from({ length: 6 }, (_, i) => ({
    alongMm: 10001.453 + 1100 * i, side: "right", lengthMm: 1000.581, depthMm: 100.473,
  }));
  expect(blockoutsProblem(dt, 20000, list)).toMatch(/400 characters/);
  expect(blockoutsProblem(dt, 20000, list.slice(1))).toBeNull();
});
