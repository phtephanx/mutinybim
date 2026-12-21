/**
 * @jest-environment node
 *
 * A level beam or an upright column whose section is one closed outline (an I, H, L or angle) comes in with that
 * outline as its own section (`sectionOutline`, #923), placed around the file's own line or point, so a section drawn
 * off-centre, top-aligned, turned or mirrored lands where the file has it, in any unit and far from the origin. A
 * catalogue section name is kept only when the outline is that section's size. An outline it can't keep stays linked
 * with a true reason. Synthetic STEP only.
 *
 * Fails on the old code: every such member stayed linked ("its section isn't a rectangle" / "isn't a solid rectangle
 * or circle").
 */
import { beamSectionMesh, columnSectionPlan, measureElement, memberSectionOutline, sectionProperties, uprightSectionMesh, type Beam, type BimElement, type Column } from "@permitzip/bim-kernel";
import { importIfc } from "../src";
import { hostModel, IfcText } from "./i9-fixtures";

const opts = { model: hostModel(), referenceId: "ref", sourceKey: "v1", sourceId: "ver-1", label: "Steel", disciplines: ["structure"] };

type P2 = readonly [number, number];

/** A steel angle 150 x 100 x 10, drawn from its heel (top-left corner) as Revit draws one: not centred on its line. */
const ANGLE: readonly P2[] = [[0, 0], [100, 0], [100, -10], [10, -10], [10, -150], [0, -150]];
const ANGLE_AREA = 100 * 10 + 10 * 140;
/** An H in plan, 250 across x and 260 across y, drawn 50 mm off its point in x. */
const H: readonly P2[] = [
  [-75, -130], [175, -130], [175, -115], [55, -115], [55, 115], [175, 115], [175, 130], [-75, 130], [-75, 115], [45, 115], [45, -115], [-75, -115],
];
const H_AREA = 2 * 250 * 15 + 10 * 230;

function start(units: "mm" | "ft" = "mm"): IfcText {
  const f = IfcText.start(units);
  f.storey("Level 1", 0);
  return f;
}

function linkedReasons(plan: ReturnType<typeof importIfc>): string[] {
  return plan.report.classes.flatMap((c) => c.linked.flatMap((l) => Array<string>(l.count).fill(l.reason))).sort();
}

/** A beam along `dir` in plan from `at`, its section's x to the beam's left and y up, extruded `length`. */
function beam(f: IfcText, name: string, at: readonly [number, number, number], section: readonly P2[], length: number, dir: P2 = [1, 0], rest: { objectType?: string } = {}): number {
  const shape = f.body([f.extrude(f.polygon(section), length, f.axis3([0, 0, 0], [1, 0, 0], [0, 1, 0]))]);
  return f.product("Level 1", "IFCBEAM", name, at, shape, ".BEAM.", { axis: [dir[0], dir[1], 0], ...rest });
}

const beams = (plan: ReturnType<typeof importIfc>) => plan.records.filter((r): r is Beam => r.kind === "beam");
const columns = (plan: ReturnType<typeof importIfc>) => plan.records.filter((r): r is Column => r.kind === "column");

/** The member's weight as the takeoff reads it, kg; undefined when it has none. */
const weightOf = (plan: ReturnType<typeof importIfc>, el: Beam | Column): number | undefined => {
  const elements: Record<string, BimElement> = { ...opts.model.elements };
  for (const r of plan.records) elements[r.id] = r;
  return measureElement(elements, el)?.values["qto.mass"];
};

/** Every corner of the member's body as the model draws it (its own outline), on a level at 0. */
function drawnCorners(el: Beam | Column): { x: number; y: number; z: number }[] {
  let p: readonly number[] = [];
  if (el.kind === "beam") p = beamSectionMesh(el, 0)?.positionsMm ?? [];
  else {
    const base = el.placement?.kind === "point" ? (el.placement.offsetMm ?? 0) : 0;
    const plan = columnSectionPlan(el);
    p = plan ? (uprightSectionMesh(plan, base, base + (el.height ?? 0))?.positionsMm ?? []) : [];
  }
  const out: { x: number; y: number; z: number }[] = [];
  for (let i = 0; i < p.length; i += 3) out.push({ x: p[i]!, y: p[i + 1]!, z: p[i + 2]! });
  return out;
}

/** True when every one of `want` is within 1 mm of one of `got`. */
const landsOn = (got: readonly { x: number; y: number; z: number }[], want: readonly { x: number; y: number; z: number }[]) =>
  want.every((w) => got.some((g) => Math.hypot(g.x - w.x, g.y - w.y, g.z - w.z) <= 1));

describe("a member whose section is one closed outline", () => {
  it("a steel angle drawn from its heel comes in with that outline, where the file has it", () => {
    const f = start();
    beam(f, "L1", [0, 0, 3000], ANGLE, 6000);
    const plan = importIfc(f.text(), opts);
    expect(linkedReasons(plan)).toEqual([]);
    const [b] = beams(plan);
    expect([b!.start, b!.end, b!.widthMm, b!.depthMm]).toEqual([{ x: 0, y: 0 }, { x: 6000, y: 0 }, 100, 150]);
    // The heel is the line: the outline stays off-centre, its top on the line, 3000 up.
    expect(b!.placement).toMatchObject({ startOffsetMm: 3000, endOffsetMm: 3000, vertical: "top" });
    expect(sectionProperties(b!.sectionOutline!).areaMm2).toBeCloseTo(ANGLE_AREA, 6);
    expect(memberSectionOutline(b!)).not.toBeNull();
    // Drawn back: the angle's toe is 100 mm to the line's left (+y), its leg 150 down.
    expect(landsOn(drawnCorners(b!), [{ x: 0, y: 0, z: 3000 }, { x: 0, y: 100, z: 3000 }, { x: 6000, y: 10, z: 2850 }, { x: 6000, y: 0, z: 2850 }])).toBe(true);
  });

  it.each([
    ["centred on its axis", 75],
    ["drawn wholly below its axis", -50],
  ] as const)("a profile whose top isn't on its axis (%s) comes in where the file has it, its top on the line", (_, top) => {
    const f = start();
    beam(f, "L1", [0, 0, 3000], ANGLE.map(([x, y]) => [x, y + top] as const), 6000);
    const plan = importIfc(f.text(), opts);
    expect(linkedReasons(plan)).toEqual([]);
    const [b] = beams(plan);
    // The stored outline's top is at y = 0 and the line is the file's top, wherever the file's profile put it.
    expect(Math.max(...b!.sectionOutline!.map((q) => q.y))).toBe(0);
    expect(b!.placement).toMatchObject({ startOffsetMm: 3000 + top, endOffsetMm: 3000 + top, vertical: "top" });
    expect(landsOn(drawnCorners(b!), [{ x: 0, y: 0, z: 3000 + top }, { x: 0, y: 100, z: 3000 + top }, { x: 6000, y: 10, z: 2850 + top }, { x: 6000, y: 0, z: 2850 + top }])).toBe(true);
  });

  it("a mirrored angle comes in mirrored", () => {
    const f = start();
    beam(f, "L1", [0, 0, 3000], ANGLE.map(([x, y]) => [-x, y] as const), 6000);
    const plan = importIfc(f.text(), opts);
    const [b] = beams(plan);
    expect(linkedReasons(plan)).toEqual([]);
    expect(landsOn(drawnCorners(b!), [{ x: 0, y: -100, z: 3000 }, { x: 6000, y: -10, z: 2850 }])).toBe(true);
  });

  it("a beam in feet, turned 30° and a kilometre from the origin, lands on the file's corners", () => {
    const k = 1 / 304.8;
    const f = start("ft");
    const a = (30 * Math.PI) / 180;
    beam(f, "far", [1_000_000 * k, 2_000_000 * k, 3000 * k], ANGLE.map(([x, y]) => [x * k, y * k] as const), 6000 * k, [Math.cos(a), Math.sin(a)]);
    const plan = importIfc(f.text(), opts);
    expect(linkedReasons(plan)).toEqual([]);
    const [b] = beams(plan);
    expect(b!.widthMm).toBeCloseTo(100, 1);
    expect(b!.depthMm).toBeCloseTo(150, 1);
    const left = { x: -Math.sin(a), y: Math.cos(a) };
    const toe = { x: 1_000_000 + 100 * left.x, y: 2_000_000 + 100 * left.y, z: 3000 };
    expect(landsOn(drawnCorners(b!), [{ x: 1_000_000, y: 2_000_000, z: 3000 }, toe])).toBe(true);
  });

  it("an H column drawn off its point and turned keeps its place", () => {
    const f = start();
    const a = (30 * Math.PI) / 180;
    f.product("Level 1", "IFCCOLUMN", "C1", [4000, 5000, 0], f.body([f.extrude(f.polygon(H), 3200)]), ".COLUMN.", { axis: [Math.cos(a), Math.sin(a), 0] });
    const plan = importIfc(f.text(), opts);
    expect(linkedReasons(plan)).toEqual([]);
    const [c] = columns(plan);
    expect(c!.position).toEqual({ x: 4000, y: 5000 });
    expect(c!.size).toEqual({ x: 250, y: 260 });
    expect(c!.placement).toMatchObject({ rotationDeg: 30 });
    expect(sectionProperties(c!.sectionOutline!).areaMm2).toBeCloseTo(H_AREA, 6);
    // The H's far flange tip (175, 130) in the file, turned 30° about the column's point.
    const tip = { x: 4000 + 175 * Math.cos(a) - 130 * Math.sin(a), y: 5000 + 175 * Math.sin(a) + 130 * Math.cos(a), z: 3200 };
    expect(landsOn(drawnCorners(c!), [tip])).toBe(true);
  });

  it("keeps a catalogue name only when the outline is that section's size; the outline is drawn either way", () => {
    const f = start();
    // W12X26: 12.2 in deep, 6.49 in wide, web 0.23 in, flanges 0.38 in.
    const [d, b, tw, tf] = [12.2 * 25.4, 6.49 * 25.4, 0.23 * 25.4, 0.38 * 25.4];
    const i = (bw: number, dd: number): P2[] => [
      [-bw / 2, 0], [-bw / 2, -tf], [-tw / 2, -tf], [-tw / 2, -dd + tf], [-bw / 2, -dd + tf], [-bw / 2, -dd],
      [bw / 2, -dd], [bw / 2, -dd + tf], [tw / 2, -dd + tf], [tw / 2, -tf], [bw / 2, -tf], [bw / 2, 0],
    ];
    const steel = (name: string, y: number, section: readonly P2[]) => {
      const id = beam(f, name, [0, y, 3000], section, 6000, [1, 0], { objectType: "W12X26" });
      f.pset("MutinyBIM_Element", [id], { Class: "struct.beam_steel" });
    };
    steel("true W12X26", 0, i(b, d));
    steel("a 300 deep I called W12X26", 2000, i(200, 300));
    const plan = importIfc(f.text(), opts);
    expect(linkedReasons(plan)).toEqual([]);
    const named = beams(plan).find((x) => x.start.y === 0)!;
    const mislabelled = beams(plan).find((x) => x.start.y === 2000)!;
    expect(named.classId).toBe("struct.beam_steel");
    expect(named.values?.["struct.section"]).toBe("W12X26");
    expect(mislabelled.values?.["struct.section"]).toBeUndefined();
    // W12X26 is 26 lb/ft: about 232 kg over 6 m. The mislabelled I has no catalogue section, so no weight.
    expect(weightOf(plan, named)).toBeCloseTo(232, 0);
    expect(mislabelled.sectionName).toBe("200×300");
    expect(weightOf(plan, mislabelled)).toBeUndefined();
    expect([mislabelled.widthMm, mislabelled.depthMm]).toEqual([200, 300]);
    expect(memberSectionOutline(mislabelled)).not.toBeNull();
  });

  it("drops a catalogue name, and its weight, when only the box matches: a block, a channel, a cross or a Z of W12X26's size", () => {
    const f = start();
    const [d, b, tw, tf] = [12.2 * 25.4, 6.49 * 25.4, 0.23 * 25.4, 0.38 * 25.4];
    const steel = (name: string, y: number, section: readonly P2[]) => {
      const id = beam(f, name, [0, y, 3000], section, 6000, [1, 0], { objectType: "W12X26" });
      f.pset("MutinyBIM_Element", [id], { Class: "struct.beam_steel" });
    };
    // Seven corners, nearly solid: the box is W12X26's, the area ten times it.
    steel("block", 0, [[-b / 2, 0], [b / 2, 0], [b / 2, -d], [-b / 2, -d], [-b / 2, -d / 2 - 1], [-b / 2 + 1, -d / 2], [-b / 2, -d / 2 + 1]]);
    // A channel with W12X26's box and about its area: its web is at one side, not in the middle.
    const web = (4935 - 2 * b * tf) / (d - 2 * tf);
    steel("channel", 2000, [[-b / 2, 0], [b / 2, 0], [b / 2, -tf], [-b / 2 + web, -tf], [-b / 2 + web, -d + tf], [b / 2, -d + tf], [b / 2, -d], [-b / 2, -d]]);
    // A cross, and a Z, each with W12X26's box, about its area and its centre: only their stiffness differs.
    const bar = 10;
    const stem = (4935 - b * bar) / (d - bar);
    steel("cross", 4000, [
      [-stem / 2, 0], [-stem / 2, -d / 2 + bar / 2], [-b / 2, -d / 2 + bar / 2], [-b / 2, -d / 2 - bar / 2], [-stem / 2, -d / 2 - bar / 2], [-stem / 2, -d],
      [stem / 2, -d], [stem / 2, -d / 2 - bar / 2], [b / 2, -d / 2 - bar / 2], [b / 2, -d / 2 + bar / 2], [stem / 2, -d / 2 + bar / 2], [stem / 2, 0],
    ]);
    const zw = (4935 - tf * b) / (d - tf);
    steel("z", 6000, [[-b / 2, 0], [zw / 2, 0], [zw / 2, -d + tf], [b / 2, -d + tf], [b / 2, -d], [-zw / 2, -d], [-zw / 2, -tf], [-b / 2, -tf]]);
    // A steel column named W12X26 with a solid block of its size.
    const col = f.product("Level 1", "IFCCOLUMN", "block column", [0, 8000, 0], f.body([f.extrude(f.polygon([[-b / 2, -d / 2], [b / 2, -d / 2], [b / 2, d / 2], [-b / 2, d / 2], [-b / 2, 1], [-b / 2 + 1, 0], [-b / 2, -1]]), 3000)]), ".COLUMN.", { objectType: "W12X26" });
    f.pset("MutinyBIM_Element", [col], { Class: "struct.column_steel" });
    void tw;
    const plan = importIfc(f.text(), opts);
    expect(linkedReasons(plan)).toEqual([]);
    for (const y of [0, 2000, 4000, 6000]) {
      const m = beams(plan).find((x) => x.start.y === y)!;
      expect(m.values?.["struct.section"]).toBeUndefined();
      expect(memberSectionOutline(m)).not.toBeNull();
      // The name is gone everywhere it is read, so no catalogue weight is given to the wrong shape.
      expect(m.sectionName).toBe(`${Math.round(m.widthMm!)}×${Math.round(m.depthMm!)}`);
      expect(weightOf(plan, m)).toBeUndefined();
    }
    const [c] = columns(plan);
    expect(c!.classId).toBe("struct.column_steel");
    expect(c!.values?.["struct.section"]).toBeUndefined();
    expect(memberSectionOutline(c!)).not.toBeNull();
    expect(weightOf(plan, c!)).toBeUndefined();
  });
});

describe("an outline that can't be kept stays linked, in words", () => {
  it("a sloped beam", () => {
    const f = start();
    const shape = f.body([f.extrude(f.polygon(ANGLE), 6000, f.axis3([0, 0, 0], [0.995, 0, 0.0998], [0, 1, 0]))]);
    f.product("Level 1", "IFCBEAM", "sloped", [0, 0, 3000], shape, ".BEAM.");
    expect(linkedReasons(importIfc(f.text(), opts))).toEqual(["it slopes"]);
  });

  it("a beam whose ends aren't square to its length", () => {
    const f = start();
    const shape = f.body([f.extrude(f.polygon(ANGLE), 6000, f.axis3([0, 0, 0], [1, 0, 0], [0, 1, 0]), [0.3, 0, 1])]);
    f.product("Level 1", "IFCBEAM", "skewed", [0, 0, 3000], shape, ".BEAM.");
    expect(linkedReasons(importIfc(f.text(), opts))).toEqual([expect.stringMatching(/square|straight piece/)]);
  });

  it("a section that touches itself: a hole cut in through a slit", () => {
    const f = start();
    const keyhole = [[0, 0], [200, 0], [200, -200], [100, -200], [100, -150], [150, -150], [150, -50], [50, -50], [50, -150], [100, -150], [100, -200], [0, -200]] as const;
    beam(f, "keyhole", [0, 0, 3000], keyhole, 6000);
    expect(linkedReasons(importIfc(f.text(), opts))).toEqual([expect.stringMatching(/^its section can't be kept: it touches itself/)]);
  });

  it("a section that crosses itself, and one with too many corners", () => {
    const f = start();
    beam(f, "bow", [0, 0, 3000], [[0, 0], [100, -100], [100, 0], [0, -100]], 6000);
    const many = Array.from({ length: 300 }, (_, i) => [80 * Math.cos((i * 2 * Math.PI) / 300), 80 * Math.sin((i * 2 * Math.PI) / 300) - 80] as const);
    // Not a circle to the reader: a lumpy outline of 300 corners.
    beam(f, "many", [0, 2000, 3000], many.map(([x, y], i) => [x * (i % 2 ? 1 : 0.9), y] as const), 6000);
    expect(linkedReasons(importIfc(f.text(), opts))).toEqual([
      "its section can't be kept: it crosses itself",
      "its section has 300 corners, and a section here has at most 256",
    ]);
  });
});
