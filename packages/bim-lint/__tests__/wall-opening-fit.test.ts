/**
 * A duct through a wall opening made for it is not a hard clash.
 *
 * A typical-unit exterior wall (8 in thick, 12 ft tall) on Level 2 (10 ft up)
 * with a 7 in round opening centred 10.85 ft above the level and a 13 x 9 in
 * louver opening beside it. Outside-air ducts cross the wall at those
 * heights, or end inside it at the louver or wall cap:
 *
 * - a 6 in round duct through the round opening, either way: no clash-hard;
 * - a 12 x 8 in duct through the louver opening: no clash-hard;
 * - a duct too big for its opening, or off its centre: still clash-hard, and
 *   the message says which;
 * - a duct through plain wall: still clash-hard with the wallOpening hint;
 * - the same on a wall turned 0.41° off the grid, whichever end of the duct
 *   stops in the wall;
 * - a packaged unit's wall plenum (a part, not a run) in the louver opening:
 *   no clash; one bigger than the opening: clash-hard, too small.
 */
import { OPENING_SHAPE_KEY, OPENING_SILL_KEY, withUpgradePolicy, type ModelState, type PartTypeDefinition, type RunSize } from "@permitzip/bim-kernel";
import { hullConvex, p3, pointsInBand } from "../src/geometry/convex";
import { lintEdit } from "../src/block";
import { openVoidCrossing } from "../src/rules/packs/coordination";
import { config, engineFor, FT, IN, Model } from "./fixtures";

const OA = { id: "sys-oa", kind: "outside_air", name: "Outside air" } as const;
const ROUND_6: RunSize = { shape: "round", diameter: 6 * IN };
const RECT_12X8: RunSize = { shape: "rect", width: 12 * IN, height: 8 * IN };
const CENTRE = 10.85 * FT;
const ROUND_AT = 5 * FT;
const LOUVER_AT = 12 * FT;
/** The wall's faces are at y = ±4 in. */
const OUTSIDE = 3 * FT;
const INSIDE = -3 * FT;

interface Duct {
  readonly id: string;
  readonly x: number;
  readonly size?: RunSize;
  /** Where it stops: through the wall (default) or inside it, `y` mm from the wall line. */
  readonly endY?: number;
  readonly wrapMm?: number;
  /** Plan skew, mm across the wall's thickness per side. */
  readonly skew?: number;
  /** Drawn from outside in, so its start (not its end) stops in the wall. */
  readonly reversed?: boolean;
  /** Round sleeve diameter for a duct of another size (the opening at ROUND_AT). */
  readonly sleeveIn?: number;
}

interface Plenum {
  readonly across?: number;
  readonly skewDeg?: number;
  readonly along?: number;
  readonly id: string;
  /** Width along the wall, depth across it, height; mm. */
  readonly size: readonly [number, number, number];
  /** A wall cap's hood outside the wall: width, height (mm) and how far into the wall its back stands (mm, 0 = on the face). */
  readonly hood?: { readonly width: number; readonly height: number; readonly into: number };
}

/** The plenum's centre is 1 in. outside the wall line, so the outside face (4 in.) is 3 in. out from it. */
const FACE_FROM_CENTRE = 3 * IN;

const plenumType = (size: Plenum["size"], hood?: Plenum["hood"]): PartTypeDefinition => ({
  familyName: "Packaged unit wall plenum", typeName: `${Math.round(size[0] / IN)}x${Math.round(size[2] / IN)}`, category: "generic",
  typeParams: [], typeValues: {}, instanceParams: [], connectors: [], tagFields: ["mark"],
  geometry: [
    { kind: "box", center: [0, 0, 0], size: [size[0], size[1], size[2]] },
    // A 4 in. deep hood standing out from the wall's outside face.
    ...(hood ? [{ kind: "box" as const, center: [0, FACE_FROM_CENTRE - hood.into + 2 * IN, 0] as [number, number, number], size: [hood.width, 4 * IN, hood.height] as [number, number, number] }] : []),
  ],
  symbol: [{ kind: "rect", center: [0, 0], size: [size[0], size[1]] }],
  source: { kind: "builtin", libraryVersion: "test" },
});

/** The wall's line turns this far off the plan grid (the real wall was 0.41°); its openings and runs turn with it. */
function unit(ducts: readonly Duct[], openings = true, opts: { readonly turnDeg?: number; readonly plenums?: readonly Plenum[] } = {}): ModelState {
  const turn = ((opts.turnDeg ?? 0) * Math.PI) / 180;
  const u = { x: Math.cos(turn), y: Math.sin(turn) };
  // A point `along` the wall line and `across` it (+ is outside), in plan; ducts run square to the plan grid.
  const on = (along: number, across = 0) => ({ x: Math.round(along * u.x - across * u.y), y: Math.round(along * u.y + across * u.x) });
  return withUpgradePolicy(() => true, () => {
    const m = new Model();
    m.ok({ type: "create_level", levelId: "lvl-2", name: "Level 2", elevationMm: 10 * FT });
    m.ok({ type: "create_element", elementId: "w", kind: "wall", levelId: "lvl-2", size: { thicknessMm: 8 * IN, heightMm: 12 * FT }, placement: { kind: "line", start: { x: 0, y: 0 }, end: on(30 * FT) } });
    if (openings) {
      const sleeve = (ducts.find((d) => d.sleeveIn)?.sleeveIn ?? 7) * IN;
      m.ok({ type: "create_hosted", elementId: "oa-bore", kind: "opening", openingType: "opening", mark: "OA-1", hostId: "w", s: ROUND_AT, side: 1, size: { widthMm: sleeve, heightMm: sleeve }, values: { [OPENING_SILL_KEY]: CENTRE - sleeve / 2, [OPENING_SHAPE_KEY]: "round" } });
      m.ok({ type: "create_hosted", elementId: "louver", kind: "opening", openingType: "opening", mark: "L-1", hostId: "w", s: LOUVER_AT, side: 1, size: { widthMm: 13 * IN, heightMm: 9 * IN }, values: { [OPENING_SILL_KEY]: CENTRE - 4.5 * IN } });
    }
    for (const d of ducts) {
      const skew = d.skew ?? 0;
      // Square to the plan grid, so on a turned wall the duct crosses it 0.41° off square.
      const at = on(d.x);
      const ends = [{ x: at.x - skew, y: at.y + INSIDE }, { x: at.x + skew, y: at.y + (d.endY ?? OUTSIDE) }];
      m.ok({ type: "route_run", idPrefix: d.id, levelId: "lvl-2", domain: "duct", size: d.size ?? ROUND_6, elevationMm: CENTRE, system: OA as never,
        ...(d.wrapMm ? { insulation: { kind: "wrap" as const, thicknessMm: d.wrapMm } } : {}),
        points: d.reversed ? [...ends].reverse() : ends });
    }
    for (const [i, p] of (opts.plenums ?? []).entries()) {
      m.ok({ type: "place_part", partId: p.id, typeId: `plenum-${i}`, partType: plenumType(p.size, p.hood), levelId: "lvl-2", position: on(p.along ?? LOUVER_AT, p.across ?? IN), rotationDeg: (opts.turnDeg ?? 0) + (p.skewDeg ?? 0), offsetMm: CENTRE, mark: `PL-${i + 1}` });
    }
    return m.head;
  });
}

function findings(model: ModelState, prefix: string) {
  return engineFor(model)
    .check({ config: config({ ruleset: "issue" }) })
    .filter((f) => f.elementIds.some((id) => id.startsWith(prefix)))
    .filter((f) => f.rule.startsWith("clash-") || f.rule === "penetration")
    .map((f) => ({ rule: f.rule, elementIds: f.elementIds, message: f.message, hint: f.fix?.hint ?? "" }));
}

describe("a run through a wall opening made for it", () => {
  it("a 6 in round duct through a 7 in round opening is a penetration, not a hard clash", () => {
    const got = findings(unit([{ id: "oa", x: ROUND_AT }]), "oa");
    expect(got.filter((f) => f.rule === "clash-hard")).toEqual([]);
    expect(got.filter((f) => f.rule === "penetration").map((f) => f.message)).toEqual([expect.stringMatching(/passes through wall .* at opening OA-1/)]);
  });

  it("a duct that ends inside the wall at the opening (a louver or wall cap) is not a hard clash", () => {
    // Before: the crossing had to reach both faces, so this reported `passes 0'-5 13/16" into wall`.
    const model = unit([{ id: "oa", x: ROUND_AT, endY: 3 * IN }]);
    const got = findings(model, "oa");
    expect(got.filter((f) => f.rule === "clash-hard")).toEqual([]);
    expect(got.filter((f) => f.rule === "penetration")).toHaveLength(1);
    const wall = model.elements["w"]!;
    const run = Object.values(model.elements).find((e) => e.kind === "run_segment")!;
    expect(openVoidCrossing(model, run, wall, 10 * FT)?.void.elementId).toBe("oa-bore");
  });

  it("a 12 x 8 in duct through a 13 x 9 in louver opening is not a hard clash, through the wall or ending in it", () => {
    for (const endY of [undefined, 2 * IN]) {
      const got = findings(unit([{ id: "ra", x: LOUVER_AT, size: RECT_12X8, ...(endY !== undefined ? { endY } : {}) }]), "ra");
      expect(got.filter((f) => f.rule === "clash-hard")).toEqual([]);
      expect(got.filter((f) => f.rule === "penetration").map((f) => f.message)).toEqual([expect.stringMatching(/at opening L-1/)]);
    }
  });

  it("an opening too small for the duct and its insulation is still a hard clash, and says so", () => {
    // 6 in duct + 1 in wrap = 8 in outside: it does not fit a 7 in opening.
    const got = findings(unit([{ id: "big", x: ROUND_AT, wrapMm: IN }]), "big");
    const hard = got.filter((f) => f.rule === "clash-hard");
    expect(hard).toHaveLength(1);
    expect(hard[0]!.message).toMatch(/opening OA-1 is too small for it \(needs 0'-8" x 0'-8" clear\)/);
    expect(hard[0]!.hint).toMatch(/^enlarge opening OA-1 to at least 0'-8" x 0'-8"/);
    expect(got.filter((f) => f.rule === "penetration")).toEqual([]);
  });

  it("an opening off the duct's centre is still a hard clash, and says how far off", () => {
    const got = findings(unit([{ id: "off", x: ROUND_AT + 2 * IN, endY: 3 * IN }]), "off");
    const hard = got.filter((f) => f.rule === "clash-hard");
    expect(hard).toHaveLength(1);
    expect(hard[0]!.message).toMatch(/opening OA-1 is off-centre, 0'-2" from its axis/);
    expect(hard[0]!.hint).toMatch(/^re-centre opening OA-1/);
  });

  it("a duct that ends in the wall at 45 degrees and breaks the jamb is still a hard clash", () => {
    const got = findings(unit([{ id: "skew", x: ROUND_AT, skew: 3 * FT, endY: 3 * IN }]), "skew");
    expect(got.filter((f) => f.rule === "clash-hard")).toHaveLength(1);
    expect(got.filter((f) => f.rule === "penetration")).toEqual([]);
  });

  it("a duct through a wall with no opening is a hard clash as before", () => {
    for (const endY of [undefined, 3 * IN]) {
      const got = findings(unit([{ id: "plain", x: ROUND_AT, ...(endY !== undefined ? { endY } : {}) }], false), "plain");
      const hard = got.filter((f) => f.rule === "clash-hard");
      expect(hard).toHaveLength(1);
      expect(hard[0]!.message).toMatch(/passes .* into wall Wall$/);
      expect(hard[0]!.hint).toMatch(/^if it is meant to pass, add a wall opening there \(building\.wallOpening\)/);
    }
  });
  it("a duct whose open end stops inside the wall passes, whichever end of it stops there", () => {
    for (const d of [
      { id: "oa", x: ROUND_AT, endY: 3 * IN },
      { id: "oa", x: ROUND_AT, endY: -2 * IN, reversed: true },
      { id: "oa", x: ROUND_AT, endY: 0, size: { shape: "round", diameter: 4 * IN } as RunSize, sleeveIn: 5 },
    ] as const) {
      const got = findings(unit([d]), "oa");
      expect(got.filter((f) => f.rule === "clash-hard")).toEqual([]);
      expect(got.filter((f) => f.rule === "penetration")).toHaveLength(1);
    }
  });

  it("on a wall turned 0.41° off the grid, ducts square to the grid pass their openings, through the wall or ending in it", () => {
    for (const d of [
      { id: "oa", x: ROUND_AT },
      { id: "oa", x: ROUND_AT, endY: 3 * IN },
      { id: "oa", x: ROUND_AT, endY: 3 * IN, reversed: true },
      { id: "oa", x: ROUND_AT, endY: 1 * IN, size: { shape: "round", diameter: 4 * IN } as RunSize, sleeveIn: 5 },
      { id: "oa", x: LOUVER_AT, size: RECT_12X8 },
      { id: "oa", x: LOUVER_AT, endY: 2 * IN, size: RECT_12X8 },
    ] as const) {
      const got = findings(unit([d], true, { turnDeg: 0.41 }), "oa");
      expect(got.filter((f) => f.rule === "clash-hard")).toEqual([]);
      expect(got.filter((f) => f.rule === "penetration")).toHaveLength(1);
    }
    // And still finds the plain wall beside them.
    expect(findings(unit([{ id: "plain", x: 20 * FT, endY: 3 * IN }], true, { turnDeg: 0.41 }), "plain").filter((f) => f.rule === "clash-hard")).toHaveLength(1);
  });

  it("a packaged unit's wall plenum (a part) inside the louver opening is not a clash with the wall", () => {
    for (const turnDeg of [0, 0.41]) {
      const got = findings(unit([], true, { turnDeg, plenums: [{ id: "plenum", size: [12 * IN, 10 * IN, 8 * IN] }] }), "plenum");
      expect(got.filter((f) => f.elementIds.includes("w"))).toEqual([]);
      // Control: the same plenum in a wall with no opening is a hard clash.
      const solid = findings(unit([], false, { turnDeg, plenums: [{ id: "plenum", size: [12 * IN, 10 * IN, 8 * IN] }] }), "plenum");
      expect(solid.filter((f) => f.rule === "clash-hard" && f.elementIds.includes("w"))).toHaveLength(1);
    }
  });

  it("a wall cap's sleeve in its opening is not a clash; its hood outside the wall face is not measured against the opening", () => {
    // A 12 x 8 in. sleeve through the 13 x 9 in. louver opening, under an 18 x 14 in. hood on the outside face.
    for (const turnDeg of [0, 0.41]) {
      const capped = findings(unit([], true, { turnDeg, plenums: [{ id: "plenum", size: [12 * IN, 10 * IN, 8 * IN], hood: { width: 18 * IN, height: 14 * IN, into: 0 } }] }), "plenum");
      expect(capped.filter((f) => f.elementIds.includes("w"))).toEqual([]);
    }
    // Control: a hood whose back stands 1 in. into the wall must fit the opening too, and doesn't.
    const sunk = findings(unit([], true, { plenums: [{ id: "plenum", size: [12 * IN, 10 * IN, 8 * IN], hood: { width: 18 * IN, height: 14 * IN, into: 1 * IN } }] }), "plenum");
    const hard = sunk.filter((f) => f.rule === "clash-hard" && f.elementIds.includes("w"));
    expect(hard).toHaveLength(1);
    expect(hard[0]!.message).toMatch(/opening L-1 is too small for it/);
  });

  it("measures a skewed sleeve at both faces, not at its free ends", () => {
    // Half of the opening is 6.5 in. At the further face, the 6 in.
    // sleeve reaches 3 / cos(30°) + 5 tan(30°) = 6.35 in. from centre.
    // A 7 in. sleeve reaches 6.93 in., crossing the jamb.
    for (const skewDeg of [-30, 30]) {
      const check = (width: number) => findings(unit([], true, { turnDeg: 21, plenums: [
        { id: "plenum", skewDeg, size: [width * IN, 30 * IN, 8 * IN] },
      ] }), "plenum").filter((f) => f.elementIds.includes("w")).map((f) => f.rule);
      expect(check(6)).toEqual([]);
      expect(check(7)).toEqual(["clash-hard"]);
    }
  });

  it("keeps the end inside the wall when the sleeve only partly enters it", () => {
    // The axis meets the wall centreline on the opening centre. At the
    // outside face the corner reaches 3 / cos(30°) + 4 tan(30°) = 5.77 in.
    const check = (shift: number) => findings(unit([], true, { plenums: [
      { id: "plenum", across: 9 * IN, along: LOUVER_AT - 9 * IN / Math.sqrt(3) - shift, skewDeg: 30, size: [6 * IN, 20 * IN, 8 * IN] },
    ] }), "plenum").filter((f) => f.elementIds.includes("w")).map((f) => f.rule);
    expect(check(0)).toEqual([]);
    expect(check(IN)).toEqual(["clash-hard"]);
  });

  it("cuts the true edges of an indexed mesh even when no vertex lies inside the wall", () => {
    // A flared tetrahedron. The near and far faces cut its sloping edge
    // 30% and 70% of the way from (-100, -100) to (100, 100).
    const mesh = hullConvex([p3(-100, -100, 0), p3(100, 100, 0), p3(-100, -100, 100), p3(-80, -100, 0)],
      [0, 1, 2, 0, 2, 3, 0, 3, 1, 1, 3, 2]);
    const section = pointsInBand(mesh, (p) => p.y, 40, 0.5);
    expect(Math.min(...section.map((p) => p.x))).toBeCloseTo(-40);
    expect(Math.max(...section.map((p) => p.x))).toBeCloseTo(46);
    expect(Math.max(...section.map((p) => p.z))).toBeCloseTo(70);
    expect(pointsInBand(mesh, (p) => p.y + 140, 40, 0.5)).toEqual([]);
  });

  it("a wall plenum bigger than its louver opening is still a hard clash, and says the opening is too small", () => {
    const got = findings(unit([], true, { plenums: [{ id: "plenum", size: [16 * IN, 10 * IN, 8 * IN] }] }), "plenum");
    const hard = got.filter((f) => f.rule === "clash-hard" && f.elementIds.includes("w"));
    expect(hard).toHaveLength(1);
    expect(hard[0]!.message).toMatch(/opening L-1 is too small for it \(needs 1'-4" x 0'-8" clear\)/);
  });
});

describe("host opening lifecycle and profile", () => {
  const run = () => unit([{ id: "run", x: ROUND_AT, endY: 2 * IN }]);
  const part = () => unit([], true, { plenums: [{ id: "plenum", size: [12 * IN, 10 * IN, 8 * IN] }] });

  it.each([
    ["future", "phase-later", undefined],
    ["gone", "phase-existing", "phase-new"],
    ["removed while occupied", "phase-new", "phase-later"],
  ] as const)("does not clear a run end or a plenum with a cut that is %s", (_, phaseCreated, phaseDemolished) => {
    for (const [state, opening, subject] of [[run(), "oa-bore", "run"], [part(), "louver", "plenum"]] as const) {
      const m = new Model(false);
      m.head = state;
      m.ok({ type: "create_phase", phaseId: "phase-later", name: "Later" });
      m.ok({ type: "set_element_phases", ids: [opening], phaseCreated, ...(phaseDemolished ? { phaseDemolished } : {}) });
      expect(findings(m.head, subject).filter((f) => f.elementIds.includes("w")).map((f) => f.rule)).toEqual(["clash-hard"]);
    }
  });

  it("a centred square in a round bore must clear the corners, for both runs and parts", () => {
    const square = unit([{ id: "run", x: ROUND_AT, endY: 2 * IN, size: { shape: "rect", width: 6 * IN, height: 6 * IN } }]);
    const plenum = unit([], true, { plenums: [{ id: "plenum", along: ROUND_AT, size: [6 * IN, 10 * IN, 6 * IN] }] });
    for (const [model, id] of [[square, "run"], [plenum, "plenum"]] as const) {
      const hard = findings(model, id).filter((f) => f.rule === "clash-hard");
      expect(hard).toHaveLength(1);
      expect(hard[0]!.message).toContain("does not clear its profile even when centred");
      expect(hard[0]!.hint).toContain("reshape");
    }
  });

  it("uses 0.5 mm slack at each jamb for both open ends and parts", () => {
    // Routes and parts round their stations to whole mm. The hosted
    // opening keeps its 3657.6 mm station. Measure the worse jamb.
    const offset = Math.abs(Math.round(LOUVER_AT) - LOUVER_AT);
    for (const [overhang, clipped] of [[0.49, false], [0.50, false], [0.51, true]] as const) {
      const width = 13 * IN + 2 * (overhang - offset);
      const duct = unit([{ id: "run", x: LOUVER_AT, endY: 0, size: { shape: "rect", width, height: 8 * IN } }]);
      const plenum = unit([], true, { plenums: [{ id: "plenum", size: [width, 10 * IN, 8 * IN] }] });
      for (const [model, id] of [[duct, "run"], [plenum, "plenum"]] as const) {
        expect(findings(model, id).some((f) => f.rule === "clash-hard")).toBe(clipped);
      }
    }
  });
});

describe("an edit to the opening alone", () => {
  it("cutting the openings rechecks the ducts through them, and deleting them brings the clashes back", () => {
    const ducts = [{ id: "oa", x: ROUND_AT }, { id: "ex", x: LOUVER_AT, size: RECT_12X8 }];
    const uncut = unit(ducts, false);
    const cut = { ...unit(ducts, true), revision: uncut.revision + 1 } as ModelState;
    const options = { config: config({ ruleset: "issue" }), onlyRules: ["clash-hard"] };
    const engine = engineFor(uncut);
    const hard = engine.check(options).filter((f) => f.elementIds.includes("w"));
    expect(hard).toHaveLength(2);
    // Only the openings change: neither has a solid of its own, but each void is the edit's box.
    const openings = ["oa-bore", "louver"];
    const cutting = lintEdit(engine, { budgetMs: 5_000, before: uncut, after: cut, changedIds: openings, options });
    expect(cutting.status).toBe("ok");
    expect([...cutting.resolved].sort()).toEqual(hard.map((f) => f.id).sort());
    expect(cutting.new).toEqual([]);
    const filling = lintEdit(engine, { budgetMs: 5_000, before: cut, after: { ...uncut, revision: cut.revision + 1 } as ModelState, changedIds: openings, options });
    expect(filling.new.map((f) => f.rule)).toEqual(["clash-hard", "clash-hard"]);
  });
});
