/**
 * @jest-environment node
 *
 * Duct sound against published worked examples, and what it refuses to say.
 *
 * The examples:
 *  - UFC 3-450-01 (8 Dec 2022) C-11.2: a fan, 60 x 24 duct, branches, lined
 *    duct and four ceiling diffusers serving a classroom.
 *  - UFC 3-450-01 C-4.2, Tables C-5 and C-6: room level from sound power.
 *  - NASA SP-5108 (1981) p. 17: dBA from octave bands.
 *  - engineeringtoolbox.com: an NC rating and a lined plenum chamber.
 * Tolerances are stated case by case. The manual rounds every step to a whole
 * decibel. Its 12 x 16 duct prints 28 dB at 4000 Hz where its own table gives
 * 25.8, so that duct is held to 2.5 dB; every other duct and room step to
 * 1.5 dB or less, and the whole path to 2 dB.
 */
import { CalcRegistry } from "@permitzip/bim-calc";
import type { ModelState } from "@permitzip/bim-kernel";
import { DUCT_ACOUSTIC_CALCS, type DuctAcousticsDetail, type RoomCrosstalkDetail } from "../src/calc/acoustics";
import { sumDb, type BandValues } from "../src/calc/acoustics/bands";
import {
  againstTarget,
  dba,
  rateNoise,
  levelsInRoom,
  linedPerFt,
  noiseCriterion,
  pathAttenuation,
  relativeSpl,
  type DuctPiece,
  type ElbowPiece,
  type PathPiece,
} from "../src/calc/acoustics/engine";
import { LINED_DUCT, REL_SPL } from "../src/calc/acoustics/tables";

const MODEL = { modelId: "m", revision: 0, elements: {}, connections: [], settings: {} } as unknown as ModelState;
const registry = new CalcRegistry();
for (const c of DUCT_ACOUSTIC_CALCS) registry.register(c);
function run<D>(calc: string, inputs: unknown): { readonly detail: D; readonly messages: readonly string[]; readonly value: (key: string) => unknown } {
  const r = registry.run({ calc, inputs, model: MODEL });
  if (!r.ok) throw new Error(r.reason);
  return { detail: r.run.detail as D, messages: r.run.issues.map((i) => i.message), value: (key) => r.run.values.find((v) => v.key === key)?.value };
}

const duct = (widthIn: number, heightIn: number, lengthFt: number, linerIn = 1): DuctPiece => ({ kind: "duct", label: `${widthIn} x ${heightIn}`, size: { widthIn, heightIn }, lengthFt, linerIn });
const elbow = (turnIn: number, more: Partial<ElbowPiece> = {}): ElbowPiece => ({ kind: "elbow", label: `Elbow ${turnIn}`, shape: "rect", turnIn, angleDeg: 90, linerIn: 1, vanes: false, ductLinedBothSides: true, ...more });

function within(actual: BandValues, published: readonly (number | null)[], tolerance: number): void {
  published.forEach((p, b) => {
    if (p === null) return;
    const a = actual[b];
    expect(a).not.toBeNull();
    expect(Math.abs((a ?? Number.NaN) - p)).toBeLessThanOrEqual(tolerance + 1e-9);
  });
}

describe("published worked example: UFC 3-450-01 C-11.2, classroom", () => {
  const ROUND: PathPiece = { kind: "data", label: "10 in. round, 3 ft", insertionLossDb: [0, 1, 2, 5, 6, 6, 5, null], source: "Supplier value in the published example" };
  const SPLIT = (b: number, t: number): PathPiece => ({ kind: "branch", label: "Split", branchAreaIn2: b, totalAreaIn2: t });
  // The 60 x 24 main turns between two lengths of 10 ft; the tee over the room counts as a turn too.
  const PATH: readonly PathPiece[] = [
    elbow(24), duct(60, 24, 10), elbow(60), duct(60, 24, 10), SPLIT(2, 12),
    duct(12, 24, 9), SPLIT(1, 2), elbow(24), duct(12, 16, 10), SPLIT(1, 2), elbow(16), ROUND,
    { kind: "end_reflection", label: "Diffuser", size: { diameterIn: 10 }, mounting: "acoustic_ceiling", straightFt: 3 },
  ];
  const FAN = [104, 100, 96, 95, 91, 89, 85, null];
  const DIFFUSER = [null, 43, 37, 35, 40, 40, 23, null];
  const ROOM_FT2 = [450, 600, 450, 500, 600, 600, 600, null];

  it.each([
    ["20 ft of 60 x 24", [duct(60, 24, 10), elbow(24), duct(60, 24, 10)], [3, 4, 7, 18, 32, 30, 30], 1.5],
    ["9 ft of 12 x 24", [duct(12, 24, 9)], [3, 2, 5, 12, 31, 27, 19], 1],
    ["10 ft of 12 x 16", [duct(12, 16, 10)], [4, 3, 7, 16, 41, 41, 28], 2.5],
  ] as const)("%s", (_name, pieces, published, tolerance) => {
    const p = pathAttenuation(pieces);
    within(published.map((_, b) => p.pieces.filter((r) => r.kind === "duct").reduce((sum, r) => sum + (r.db[b] ?? Number.NaN), 0)), published, tolerance);
  });

  it("elbows by the dimension in the plane of the turn", () => {
    const p = pathAttenuation([elbow(24), elbow(60), elbow(24), elbow(16)]);
    within(p.db, [4, 8, 12, 16, 20, 26, 34], 0);
  });

  it("three splits: 8, 3 and 3 dB", () => {
    within(pathAttenuation([SPLIT(2, 12), SPLIT(1, 2), SPLIT(1, 2)]).db, [14, 14, 14, 14, 14, 14, 14, 14], 0.3);
  });

  it("the whole path, held at 50 dB where the duct walls carry the rest", () => {
    // The published end reflection counts a 3 ft drop of 10 in. duct as long enough (3.6 diameters).
    const p = pathAttenuation(PATH);
    within(p.db, [44, 42, 53 - 3, 50, 50, 50, 50], 2);
    expect(p.flankingLimited).toEqual([2, 3, 4, 5, 6]);
    // The supplier gave no 8000 Hz loss for the round leg.
    expect(p.db[7]).toBeNull();
    expect(p.atLeast[7]).toBeNull();
  });

  it("the room level from the fan and one diffuser, then four", () => {
    const at8Ft = ROOM_FT2.map((r) => (r === null ? null : relativeSpl(r, 8)));
    within(at8Ft, [-9, -11, -9, -10, -11, -11, -11], 1.2);
    // The published step takes the fan as nil above 250 Hz, where the duct gives 50 dB or more.
    const fan = levelsInRoom(FAN, pathAttenuation(PATH), at8Ft);
    const diffuser = levelsInRoom(DIFFUSER, null, at8Ft);
    const one = at8Ft.map((_, b) => {
      const parts = [fan.db[b], b === 0 ? null : diffuser.db[b]].filter((v): v is number => typeof v === "number");
      return sumDb(parts);
    });
    within(one, [51, 47], 1.5);
    within(diffuser.db, [null, 32, 28, 25, 29, 29, 12], 1);
    // 6 dB more for four outlets at the same distance.
    const four = levelsInRoom(FAN, pathAttenuation(PATH), at8Ft, 4);
    expect((four.db[1] ?? 0) - (fan.db[1] ?? 0)).toBeCloseTo(6.02, 2);
  });
});

describe("published worked example: UFC 3-450-01 C-4.2, room level from sound power", () => {
  const ROOM = [600, 800, 1200, 1600, 2000, 2000, 2000, 2000];

  it("Table C-6, 20 ft from the source", () => {
    const factors = ROOM.map((r) => relativeSpl(r, 20));
    within(factors, [-12, -13, -15, -16, -17, -17, -17, -17], 1);
    const levels = levelsInRoom([93, 94, 95, 99, 102, 108, 105, 94], null, factors);
    within(levels.db, [81, 81, 80, 83, 85, 91, 88, 77], 1);
  });

  it("Table C-5, at 6 ft and at 20 ft", () => {
    within([350, 400, 450, 480, 500].map((r) => relativeSpl(r, 6)), [-8, -9, -9.5, -9.5, -10], 1);
    within([250, 400, 750, 850, 1200].map((r) => relativeSpl(r, 20)), [-7, -10, -12.5, -13, -15], 1);
  });
});

describe("published worked examples: dBA, NC and a plenum", () => {
  it("NASA SP-5108 p. 17: 87 dBA", () => {
    // Seven bands are given there; the eighth is entered as silence.
    expect(dba([65, 75, 77, 80, 83, 81, 79, -40])).toBeCloseTo(87, 0);
  });

  it("Engineering ToolBox: NC-57, set at 500 Hz", () => {
    const nc = noiseCriterion([40, 50, 55, 60, 50, 55, 45, 45]);
    expect(nc?.value).toBeCloseTo(57, 1);
    expect(nc?.bandHz).toBe(500);
  });

  it("Engineering ToolBox: a lined chamber takes 17.3 dB off", () => {
    // Its text says 0.25 m2 for the outlet; its arithmetic uses 0.3 m2, which is what gives 17.3.
    const side = (Math.sqrt(0.3) / 0.3048) * 12;
    const p = pathAttenuation([{
      kind: "plenum", label: "Chamber", outletAreaFt2: 0.3 / 0.3048 ** 2, outletLongestIn: side, distanceFt: 2 / 0.3048, angleDeg: 45,
      surfaces: [{ name: "Lining", areaFt2: 16 / 0.3048 ** 2, absorption: [0.65, 0.65, 0.65, 0.65, 0.65, 0.65, 0.65, 0.65] }],
    }]);
    expect(p.db[4]).toBeCloseTo(17.3, 0);
  });
});

describe("the published tables as entered", () => {
  it("take less off as the lined duct gets wider or bigger", () => {
    for (const { rows } of LINED_DUCT) {
      for (let i = 1; i < rows.length; i++) rows[i]?.perFt.forEach((v, b) => expect(v).toBeLessThanOrEqual(rows[i - 1]?.perFt[b] ?? 0));
    }
    const squares = LINED_DUCT.map((r) => r.rows[0]);
    for (let i = 1; i < squares.length; i++) squares[i]?.perFt.slice(0, 5).forEach((v, b) => expect(v).toBeLessThanOrEqual(squares[i - 1]?.perFt[b] ?? 0));
  });

  it("make a room quieter with more absorption and with distance", () => {
    REL_SPL.forEach(([, row], i) => {
      row.forEach((v, d) => {
        if (d > 0) expect(v).toBeLessThanOrEqual(row[d - 1] ?? 0);
        if (i > 0) expect(v).toBeLessThanOrEqual(REL_SPL[i - 1]?.[1][d] ?? 0);
      });
    });
  });

  it("answer nothing outside their sizes", () => {
    expect(linedPerFt(12, 24)?.perFt[3]).toBeCloseTo(1.23, 6);
    expect(linedPerFt(3, 6)).toBeNull();
    expect(linedPerFt(12, 40)).toBeNull();
    expect(linedPerFt(50, 60)).toBeNull();
    expect(relativeSpl(90, 10)).toBeNull();
    expect(relativeSpl(500, 100)).toBeNull();
  });
});

describe("what is withheld, and why", () => {
  const why = (piece: PathPiece, before: readonly PathPiece[] = []) => {
    const p = pathAttenuation([...before, piece]);
    const last = p.pieces[p.pieces.length - 1];
    if (!last) throw new Error("no piece");
    return { db: last.db, words: last.withheld.join(" ") };
  };
  const nothing = [null, null, null, null, null, null, null, null];

  it.each([
    ["a 2 in. liner", duct(12, 12, 5, 2), /1 in\. liner; this one is 2"/],
    ["a size off the table", duct(12, 60, 5), /outside the lined duct table/],
    ["fast air", { ...duct(12, 12, 5), velocityFpm: 2400 }, /under 2,000 fpm; this duct runs at 2,400 fpm/],
    ["round duct", { kind: "duct", label: "Round", size: { diameterIn: 10 }, lengthFt: 5, linerIn: 0 }, /rectangular duct only/],
    ["flex", { ...duct(12, 12, 5, 0), flex: true }, /Flexible duct/],
    ["a 45° elbow", elbow(12, { angleDeg: 45 }), /90° turns; this one turns 45°/],
    ["a bare square elbow", elbow(12, { linerIn: 0 }), /no vanes/],
    ["a lined elbow in bare duct", elbow(12, { ductLinedBothSides: false }), /both sides of the elbow/],
    ["a part whose turn isn't known", elbow(12, { turnIn: null }), /plane of the turn/],
    ["an element that couldn't be read", { kind: "unread", label: "x", why: "No element x" }, /No element x/],
  ] as const)("%s", (_name, piece, words) => {
    const r = why(piece as PathPiece);
    expect(r.db).toEqual(nothing);
    expect(r.words).toMatch(words);
  });

  it("end reflection behind a short or flexible connection", () => {
    const end: PathPiece = { kind: "end_reflection", label: "Grille", size: { widthIn: 12, heightIn: 12 }, mounting: "acoustic_ceiling" };
    expect(why(end, [duct(12, 12, 2)]).words).toMatch(/3'-0" here, and there is 2'-0"/);
    expect(why(end, [{ ...duct(12, 12, 8, 0), flex: true }]).words).toMatch(/flexible duct/);
    expect(why(end, [duct(12, 12, 2), duct(12, 12, 2)]).db[0]).toBe(14);
  });

  it("counts only uninterrupted duct serving the outlet for end reflection", () => {
    const end: PathPiece = { kind: "end_reflection", label: "Outlet", size: { widthIn: 12, heightIn: 12 }, mounting: "hard_surface" };
    const trunk = duct(12, 12, 8, 0);
    const branch: PathPiece = { kind: "branch", label: "Tee", branchAreaIn2: 144, totalAreaIn2: 288 };
    expect(why(end, [trunk, branch, duct(12, 12, 1, 0)]).db).toEqual(nothing);
    expect(why(end, [trunk, branch, duct(12, 12, 3, 0)]).db[0]).toBe(13);
    expect(why(end, [trunk, end]).db).toEqual(nothing);
    expect(why(end, [duct(24, 18, 10, 0), duct(12, 12, 1, 0)]).db).toEqual(nothing);
    expect(why({ ...end, straightFt: 10 }, [duct(12, 12, 1, 0)]).db).toEqual(nothing);
  });

  // A short lined boot: a 20 x 20 clear throat that turns into a shallower leg open to the ceiling space.
  it.each([
    [6, 5, 12],
    [12, 6, 16],
    [16, 6, 20],
  ])("a short lined elbow from 20 x 20 to 20 x %i, open at the end", (outlet, rise, leg) => {
    const open: PathPiece = { kind: "end_reflection", label: "Open end", size: { widthIn: 20, heightIn: outlet }, mounting: "acoustic_ceiling" };
    const p = pathAttenuation([duct(20, 20, rise / 12), elbow(20, { ductLinedBothSides: undefined }), duct(20, outlet, leg / 12), open]);
    expect(p.db).toEqual(nothing);
    expect(p.pieces[1]?.withheld.join(" ")).toMatch(/changes size, 20" x 20" to 20" x \d+" clear/);
    expect(p.pieces[3]?.withheld.join(" ")).toMatch(/at least 3 diameters of straight duct/);
  });

  it("an elbow with too little lined duct beside it, even if both sides are lined", () => {
    const at = (rise: number, more: Partial<ElbowPiece> = {}) => pathAttenuation([duct(20, 20, rise), elbow(20, { ductLinedBothSides: undefined, ...more }), duct(20, 20, 4)]).pieces[1];
    expect(at(0.5)?.db).toEqual(nothing);
    expect(at(0.5)?.withheld.join(" ")).toMatch(/only 6" of it, less than the 20" clear width/);
    expect(at(20 / 12)?.db[4]).toBe(4);
    expect(at(0.5, { ductLinedBothSides: true })?.db).toEqual(nothing);
    expect(pathAttenuation([elbow(20)]).db[4]).toBe(4);
    const fast = { ...duct(20, 20, 4), velocityFpm: 2000 };
    expect(pathAttenuation([fast, elbow(20)]).pieces[1]?.db).toEqual(nothing);
  });

  it("8000 Hz in lined duct, with only the sheet metal counted toward the limit", () => {
    const p = pathAttenuation([duct(12, 12, 10)]);
    expect(p.db[7]).toBeNull();
    expect(p.atLeast[7]).toBeCloseTo(1, 6);
  });

  it("the high bands past 10 ft of one straight run, until it turns", () => {
    const straight = pathAttenuation([duct(12, 12, 6), duct(12, 12, 6)]);
    const turned = pathAttenuation([duct(12, 12, 6), elbow(12), duct(12, 12, 6)]);
    const at2k = (p: ReturnType<typeof pathAttenuation>) => p.pieces.filter((r) => r.kind === "duct").reduce((sum, r) => sum + (r.db[5] ?? 0), 0);
    expect(at2k(straight)).toBeCloseTo(10 * 4.52 + 12 * 0.1, 6);
    expect(at2k(turned)).toBeCloseTo(12 * 4.52 + 12 * 0.1, 6);
    expect(straight.pieces[1]?.notes[0]).toMatch(/count 4'-0" of 6'-0"/);
  });

  it("a plenum below the frequency its opening can take", () => {
    const p = pathAttenuation([{ kind: "plenum", label: "Plenum", outletAreaFt2: 1, outletLongestIn: 12, distanceFt: 10, angleDeg: 80,
      surfaces: [{ name: "Tile backs", areaFt2: 400, absorption: [null, 0.4, 0.5, 0.6, 0.7, 0.7, 0.7, null] }] }]);
    expect(p.db.slice(0, 4)).toEqual([null, null, null, null]);
    expect(p.db[4]).toBeGreaterThan(20);
    expect(p.pieces[0]?.withheld.join(" ")).toMatch(/63, 125, 250 and 500 Hz: the wavelength/);
  });
});

describe("mech.duct_acoustics", () => {
  const RETURN = [
    { kind: "duct", clear_width_in: 12, clear_height_in: 12, length_ft: 2, liner_in: 1 },
    { kind: "elbow", turn_dimension_in: 12, liner_in: 1 },
    { kind: "duct", clear_width_in: 12, clear_height_in: 12, length_ft: 3, liner_in: 1 },
  ];
  const ROOM = { distance_ft: 6, room_constant_ft2: [300, 350, 400, 450, 500, 500, 500, 450] };
  const UNIT = { name: "Unit", source: "Catalog page in this test, 1,000 cfm", power_db: [70, 68, 64, 60, 55, 50, 45, 40], path: RETURN };

  it("gives a path's attenuation alone, as an estimate", () => {
    const r = run<DuctAcousticsDetail>("mech.duct_acoustics", { path: RETURN });
    expect(r.detail.room).toBeNull();
    // By hand: 5 ft of 12 x 12 at the table's dB per ft, its sheet metal (perimeter over area 0.33: 0, 0.3, 0.1), and the elbow.
    // At 125 Hz, 5 x 0.22 + 5 x 0.3 + 1 = 3.6; at 500 Hz, 5 x 1.64 + 5 x 0.1 + 3 = 11.7.
    expect(r.detail.path?.attenuationDb).toEqual([0.4, 3.6, 5.5, 11.7, 26.9, 29.1, 21.9, null]);
    expect(r.messages).toContain("Engineering estimate from published tables. Not a measurement and not a rating.");
    expect(r.value("attenuation_500")).toBe(11.7);
    expect(r.value("attenuation_8000")).toBeNull();
  });

  it("rates the room when the one withheld band can't change the NC, and limits the dBA", () => {
    const r = run<DuctAcousticsDetail>("mech.duct_acoustics", { sources: [UNIT], room: ROOM, target: { nc: 40, source: "Project noise criteria" } });
    expect(r.detail.room?.levelDb[7]).toBeNull();
    // Set at 125 Hz: 68 - 3.6 of duct - about 8 for 350 ft2 at 6 ft = 56.3 dB, which falls between NC-40 (56) and NC-45 (60).
    expect(r.detail.room?.nc).toBe(41);
    expect(r.detail.room?.governingHz).toBe(125);
    expect(r.detail.room?.dba).toBeNull();
    expect(r.detail.room?.dbaAtMost).toBeGreaterThan(40);
    expect(r.detail.room?.target?.verdict).toBe("over");
    expect(r.messages.join("\n")).toMatch(/dBA withheld: it needs all eight bands. It is at most/);
  });

  it("never settles a rating when the maker left a band out", () => {
    const r = run<DuctAcousticsDetail>("mech.duct_acoustics", {
      sources: [{ ...UNIT, power_db: [null, 50, 46, 42, 40, 35, 30, null] }], room: ROOM, target: { nc: 40, source: "Project noise criteria" },
    });
    expect(r.detail.room?.nc).toBeNull();
    expect(r.detail.room?.text).toMatch(/^At least NC-\d+: 63 and 8000 Hz not known$/);
    expect(r.detail.room?.target?.verdict).toBe("not_proven");
    expect(r.messages.join("\n")).toMatch(/no sound power given at 63 and 8000 Hz/);
  });

  it("evaluates noise targets before rounding the displayed result", () => {
    const levels = (at1k: number) => {
      const db = [-50, -50, -50, -50, at1k, -50, -50, -50];
      return { db, atMost: db, atLeast: db };
    };
    const precise = levels(36.01);
    expect(againstTarget({ nc: 35 }, rateNoise(precise), precise)).toBe("over");
    expect(againstTarget({ dba: 36 }, rateNoise(precise), precise)).toBe("over");
    expect(againstTarget({ nc: 35 }, rateNoise(levels(36)), levels(36))).toBe("met");
  });

  it("never turns a missing manufacturer loss into a passing upper bound, even past the flanking limit", () => {
    const data = (loss: number | null) => ({
      kind: "data", label: "Silencer", source: "Catalog", insertion_loss_db: [0, 0, 0, 0, loss, 0, 0, 0],
    });
    const estimate = (path: unknown[], power: number) => run<DuctAcousticsDetail>("mech.duct_acoustics", {
      sources: [{ ...UNIT, path, power_db: [0, 0, 0, 0, power, 0, 0, 0] }],
      room: { distance_ft: 5, room_constant_ft2: Array(8).fill(300) }, target: { dba: 35, source: "Brief" },
    }).detail.room;
    for (const [path, power] of [[[data(null)], 40], [[data(55), data(null)], 90]] as const) {
      const r = estimate([...path], power);
      expect(r?.target?.verdict).toBe("not_proven");
      expect(r?.levelDb[4]).toBeNull();
      expect(r?.atMostDb[4]).toBeNull();
      expect(r?.dbaAtMost).toBeNull();
    }
    expect(estimate([data(-5)], 40)?.target?.verdict).toBe("over");
    expect(estimate([data(55), data(-10)], 90)?.target?.verdict).toBe("over");
    expect(estimate([data(0)], 40)?.target?.verdict).toBe("met");
  });

  it("rejects counting a single outlet twice", () => {
    const outlet = { kind: "end_reflection", clear_width_in: 12, clear_height_in: 12, mounting: "hard_surface", straight_before_ft: 3 };
    expect(registry.run({ calc: "mech.duct_acoustics", inputs: { path: [outlet, outlet] }, model: MODEL }).ok).toBe(false);
  });

  it("needs the source of a sound power, and a source for a room", () => {
    const { source: _source, ...unsourced } = UNIT;
    expect(registry.run({ calc: "mech.duct_acoustics", inputs: { sources: [unsourced] }, model: MODEL }).ok).toBe(false);
    expect(registry.run({ calc: "mech.duct_acoustics", inputs: { path: RETURN, room: ROOM }, model: MODEL }).ok).toBe(false);
    expect(registry.run({ calc: "mech.duct_acoustics", inputs: {}, model: MODEL }).ok).toBe(false);
  });
});

describe("mech.room_crosstalk", () => {
  const LEVEL = [60, 60, 60, 60, 60, 60, 60, 60];
  const TO = { name: "Office B", distance_ft: 20, room_constant_ft2: [500, 500, 500, 500, 500, 500, 500, 500] };

  it("agrees with Equation C-4 for a bare hole, far from it", () => {
    // C-4 with no transmission loss, without its 1/4 for the direct sound beside the wall.
    const r = run<RoomCrosstalkDetail>("mech.room_crosstalk", { from: { name: "A", level_db: LEVEL, source: "Test level", opening_ft2: 4 }, path: [], to: TO });
    const expected = 60 + 10 * Math.log10(4 / 500);
    expect(Math.abs((r.detail.levelDb[3] ?? 0) - expected)).toBeLessThan(1);
  });

  it("adds a partition by its transmission loss and keeps ratings apart", () => {
    const base = { from: { name: "A", level_db: LEVEL, source: "Test level", opening_ft2: 1 }, path: [{ kind: "data", label: "Silencer", insertion_loss_db: [5, 10, 20, 30, 35, 35, 30, 20], source: "Test data" }], to: TO };
    const alone = run<RoomCrosstalkDetail>("mech.room_crosstalk", base);
    const both = run<RoomCrosstalkDetail>("mech.room_crosstalk", {
      ...base,
      partition: { area_ft2: 100, transmission_loss_db: [15, 20, 30, 40, 45, 45, 45, 45], source: "Test report", stc: 42 },
      ceiling: { cac: 35, source: "Tile data sheet" },
    });
    expect(both.detail.speechDifferenceDb ?? 0).toBeLessThan(alone.detail.speechDifferenceDb ?? 0);
    expect(both.messages.join("\n")).toMatch(/CAC 35 \(Tile data sheet\) is recorded and not combined/);
    expect(both.messages.join("\n")).toMatch(/not an STC/);
    expect(alone.messages.join("\n")).toMatch(/Only the path through the openings/);
    // No result carries an STC for the duct path.
    const run1 = registry.run({ calc: "mech.room_crosstalk", inputs: base, model: MODEL });
    expect(run1.ok && run1.run.values.some((v) => /stc/i.test(v.key + v.label))).toBe(false);
  });

  it("does not assume zero transmission loss for unreported partition bands", () => {
    const r = run<RoomCrosstalkDetail>("mech.room_crosstalk", {
      from: { name: "A", level_db: LEVEL, source: "Test level", opening_ft2: 1 }, path: [], to: TO,
      partition: { area_ft2: 100, transmission_loss_db: [15, 20, 30, 40, null, 45, 45, 45], source: "Test report" },
    });
    expect(r.detail.differenceAtLeastDb[4]).toBeNull();
    expect(r.detail.speechDifferenceAtLeastDb).toBeNull();
    expect(r.messages.join(" ")).toMatch(/partition.*1000 Hz/i);
  });

  it("withholds the speech band difference when one of its bands is unknown", () => {
    const r = run<RoomCrosstalkDetail>("mech.room_crosstalk", { from: { name: "A", level_db: LEVEL, source: "Test level", opening_ft2: 1 }, path: [{ kind: "data", label: "Silencer", insertion_loss_db: [5, 10, 20, 30, 35, null, 30, 20], source: "Test data" }], to: TO });
    expect(r.detail.speechDifferenceDb).toBeNull();
    expect(r.detail.differenceAtLeastDb[4]).toBeGreaterThan(20);
    expect(r.detail.differenceAtLeastDb[5]).toBeNull();
    expect(r.detail.speechDifferenceAtLeastDb).toBeNull();
    expect(r.messages.join("\n")).toMatch(/speech band difference is withheld/);
  });
});
