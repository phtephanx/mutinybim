/**
 * @jest-environment node
 *
 * An eccentric reducer keeps one side flat, so the duct beyond it sits off the
 * centreline of the duct before it. Before this change the reducer's body
 * was drawn with its small end shifted, but both its ports and the duct
 * beyond stayed on the old common centreline, so the drawn body's small end
 * sat off the duct it joins. These cases hold the joint closed through
 * swap_fitting, route_run, resize_stretch and resize_run, and hold the
 * validation, the body and the included angle to the same shifted shape.
 */
import {
  DEFAULT_SETTINGS,
  applyChangeset,
  builtinPartType,
  canonicalJson,
  executeCommand,
  fittingBody,
  planCommit,
  resolveFitting,
  segmentRings,
  straightPiece,
  transitionSeat,
  transitionShape,
  validateModel,
  type Changeset,
  type Command,
  type CommandRequest,
  type ModelState,
  type RunFitting,
  type RunPoint,
  type RunSegment,
  type RunSize,
} from "../src";

const FT = 304.8;
const IN = 25.4;
const NOW = () => "2026-12-20T00:00:00.000Z";
const SA = { id: "sys-sa", kind: "supply_air" as const, name: "Supply Air 1" };
const rect = (w: number, h: number): RunSize => ({ shape: "rect", width: w * IN, height: h * IN });
const ECC = "duct.transition.eccentric";
const CONC = "duct.transition.concentric";

const BRANCH: RunSize = { shape: "round", diameter: 8 * IN };

const DIFFUSER = builtinPartType("builtin:supply-diffuser-24@1");
if (!DIFFUSER) throw new Error("the starter library has no supply diffuser");

let counter = 0;
class Model {
  head: ModelState;
  readonly log: Changeset[] = [];
  readonly summaries: string[][] = [];
  constructor() {
    this.head = { modelId: "ecc", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
    this.ok({ type: "create_level", levelId: "lvl-1", name: "Level 1", elevationMm: 0 });
  }
  submit(command: Command) {
    counter += 1;
    const req: CommandRequest = { idempotencyKey: `ecc-${counter}`, baseRevision: this.head.revision, actor: { id: "avery", name: "Avery", kind: "human" }, command, clientSessionId: "tab" };
    const decision = planCommit(this.head, [], req, NOW, this.log);
    if (decision.ok) {
      expect(canonicalJson(applyChangeset(this.head, decision.changeset))).toBe(canonicalJson(decision.model));
      this.head = decision.model;
      this.log.push(decision.changeset);
    }
    return decision;
  }
  ok(command: Command): string[] {
    const predicted = executeCommand(this.head, command);
    const d = this.submit(command);
    if (!d.ok) throw new Error(`expected ${command.type} to commit: ${d.error.message}`);
    const summary = predicted.ok ? [...(predicted.summary ?? [])] : [];
    this.summaries.push(summary);
    return summary;
  }
  refused(command: Command): string {
    const before = canonicalJson(this.head);
    const d = this.submit(command);
    if (d.ok) throw new Error(`expected ${command.type} to be refused`);
    expect(canonicalJson(this.head)).toBe(before);
    return d.error.message;
  }
  seg(id: string): RunSegment {
    const el = this.head.elements[id];
    if (el?.kind !== "run_segment") throw new Error(`${id} is ${el?.kind ?? "missing"}`);
    return el;
  }
  fit(id: string): RunFitting {
    const el = this.head.elements[id];
    if (el?.kind !== "run_fitting") throw new Error(`${id} is ${el?.kind ?? "missing"}`);
    return el;
  }
  fittings(type: RunFitting["fittingType"]): RunFitting[] {
    return Object.values(this.head.elements).filter((el): el is RunFitting => el.kind === "run_fitting" && el.fittingType === type);
  }
  /** How far the drawn reducer's far ring sits from the start of the straight duct it joins (0: the joint is closed). */
  jointGap(fittingId: string): number {
    const f = this.fit(fittingId);
    const body = fittingBody(this.head.elements, f);
    const ring = body.tubes[0]?.rings.at(-1);
    const seat = transitionSeat(this.head.elements, f);
    const link = seat?.far.link;
    const next = link ? this.head.elements[link.elementId] : undefined;
    if (!ring || !link || next?.kind !== "run_segment") throw new Error("the reducer joins no straight duct");
    const rings = segmentRings(this.head.elements, next);
    const face = link.port === "start" ? rings.start : rings.end;
    return Math.hypot(ring.center.x - face.center.x, ring.center.y - face.center.y, ring.center.z - face.center.z);
  }
}

/** A level 30x16 trunk east at 10 ft for 20 ft, continued from its end at 28x16 for another 20 ft: one concentric reducer `b-f1`. */
function steppedTrunk(extra: Partial<Extract<Command, { type: "route_run" }>> = {}): Model {
  const m = new Model();
  m.ok({ type: "route_run", idPrefix: "a", levelId: "lvl-1", domain: "duct", size: rect(30, 16), elevationMm: 10 * FT, system: SA, points: [{ x: 0, y: 0 }, { x: 20 * FT, y: 0 }] });
  m.ok({ type: "route_run", idPrefix: "b", levelId: "lvl-1", domain: "duct", size: rect(28, 16), elevationMm: 10 * FT, system: SA, from: { kind: "run_end", elementId: "a-s1", port: "end" }, points: [{ x: 40 * FT, y: 0 }], ...extra });
  return m;
}

const near = (a: RunPoint, b: RunPoint) => {
  expect(a.x).toBeCloseTo(b.x, 2);
  expect(a.y).toBeCloseTo(b.y, 2);
  expect(a.z).toBeCloseTo(b.z, 2);
};

describe("swap_fitting to an eccentric reducer moves the run beyond it onto the shifted centreline", () => {
  it("the reproduction: flat left on a 30x16 to 28x16 step puts the 28x16 duct 1 in. to the left, and the joint is closed", () => {
    const m = steppedTrunk();
    expect(m.fit("b-f1").family).toBe(CONC);
    expect(m.jointGap("b-f1")).toBeCloseTo(0, 3);
    const summary = m.ok({ type: "swap_fitting", fittingId: "b-f1", family: ECC, params: { flat: "left" } });
    // Travelling east, left is north (+y).
    near(m.seg("b-s1").start, { x: 20 * FT, y: 1 * IN, z: 10 * FT });
    near(m.seg("b-s1").end, { x: 40 * FT, y: 1 * IN, z: 10 * FT });
    near(m.seg("a-s1").end, { x: 20 * FT, y: 0, z: 10 * FT });
    const f = m.fit("b-f1");
    near(f.ports[0]!.position, { x: 20 * FT, y: 0, z: 10 * FT });
    near(f.ports[1]!.position, { x: 20 * FT, y: 1 * IN, z: 10 * FT });
    expect(m.jointGap("b-f1")).toBeCloseTo(0, 3);
    // The left faces line up: 15 in. off the trunk's centre on both sides of the reducer.
    expect(m.seg("b-s1").start.y + 14 * IN).toBeCloseTo(15 * IN, 3);
    expect(validateModel(m.head)).toEqual([]);
    expect(summary.join(" ")).toMatch(/Now a Eccentric transition; it joins the same runs on both sides .*keeps its left side flat: its 28"x16" end and what is connected beyond it moved 0'-1" sideways/);
  });

  it("flat right goes the other way, a change of flat side moves by the difference, and back to concentric returns the run", () => {
    const m = steppedTrunk();
    m.ok({ type: "swap_fitting", fittingId: "b-f1", family: ECC, params: { flat: "right" } });
    expect(m.seg("b-s1").start.y).toBeCloseTo(-1 * IN, 3);
    m.ok({ type: "swap_fitting", fittingId: "b-f1", family: ECC, params: { flat: "left" } });
    expect(m.seg("b-s1").start.y).toBeCloseTo(1 * IN, 3);
    expect(m.seg("b-s1").end.y).toBeCloseTo(1 * IN, 3);
    const summary = m.ok({ type: "swap_fitting", fittingId: "b-f1", family: CONC });
    near(m.seg("b-s1").start, { x: 20 * FT, y: 0, z: 10 * FT });
    near(m.seg("b-s1").end, { x: 40 * FT, y: 0, z: 10 * FT });
    expect(summary.join(" ")).toMatch(/has both ends on one centreline: its 28"x16" end and what is connected beyond it moved 0'-1" sideways/);
    expect(m.jointGap("b-f1")).toBeCloseTo(0, 3);
    expect(validateModel(m.head)).toEqual([]);
  });

  it("flat top and bottom move the run up and down when the heights differ, and not at all when only the width does", () => {
    const m = new Model();
    m.ok({ type: "route_run", idPrefix: "a", levelId: "lvl-1", domain: "duct", size: rect(30, 16), elevationMm: 10 * FT, system: SA, points: [{ x: 0, y: 0 }, { x: 20 * FT, y: 0 }] });
    m.ok({ type: "route_run", idPrefix: "b", levelId: "lvl-1", domain: "duct", size: rect(24, 12), elevationMm: 10 * FT, system: SA, from: { kind: "run_end", elementId: "a-s1", port: "end" }, points: [{ x: 40 * FT, y: 0 }] });
    const summary = m.ok({ type: "swap_fitting", fittingId: "b-f1", family: ECC, params: { flat: "top" } });
    // 16 in. down to 12 in. high with the top held: the centre rises 2 in.
    expect(m.seg("b-s1").start.z).toBeCloseTo(10 * FT + 2 * IN, 3);
    expect(m.seg("b-s1").end.z).toBeCloseTo(10 * FT + 2 * IN, 3);
    expect(m.seg("b-s1").start.y).toBeCloseTo(0, 3);
    expect(m.seg("b-s1").start.z + 6 * IN).toBeCloseTo(m.seg("a-s1").end.z + 8 * IN, 3);
    expect(summary.join(" ")).toMatch(/keeps its top side flat: .* moved 0'-2" up/);
    expect(m.jointGap("b-f1")).toBeCloseTo(0, 3);
    m.ok({ type: "swap_fitting", fittingId: "b-f1", family: ECC, params: { flat: "bottom" } });
    expect(m.seg("b-s1").start.z).toBeCloseTo(10 * FT - 2 * IN, 3);
    expect(m.jointGap("b-f1")).toBeCloseTo(0, 3);
    expect(validateModel(m.head)).toEqual([]);

    // Same height both sides: a flat top is where it already was.
    const same = steppedTrunk();
    const words = same.ok({ type: "swap_fitting", fittingId: "b-f1", family: ECC, params: { flat: "top" } });
    near(same.seg("b-s1").start, { x: 20 * FT, y: 0, z: 10 * FT });
    expect(words.join(" ")).toMatch(/its connections are unchanged/);
  });

  it("left and right are read along the reducer from the duct that stays to the duct that moves, whichever way the run was drawn", () => {
    const m = new Model();
    // Drawn west: travelling west, left is south (-y).
    m.ok({ type: "route_run", idPrefix: "a", levelId: "lvl-1", domain: "duct", size: rect(30, 16), elevationMm: 10 * FT, system: SA, points: [{ x: 40 * FT, y: 0 }, { x: 20 * FT, y: 0 }] });
    m.ok({ type: "route_run", idPrefix: "b", levelId: "lvl-1", domain: "duct", size: rect(28, 16), elevationMm: 10 * FT, system: SA, from: { kind: "run_end", elementId: "a-s1", port: "end" }, points: [{ x: 0, y: 0 }] });
    m.ok({ type: "swap_fitting", fittingId: "b-f1", family: ECC, params: { flat: "left" } });
    expect(m.seg("b-s1").start.y).toBeCloseTo(-1 * IN, 3);
    expect(m.seg("b-s1").end.y).toBeCloseTo(-1 * IN, 3);
    expect(m.jointGap("b-f1")).toBeCloseTo(0, 3);
    expect(validateModel(m.head)).toEqual([]);
  });
});

/** The stepped trunk with two taps on the 28x16 piece (one to a diffuser 6 ft north, one open 5 ft south) and an elbow north at its end. */
function trunkWithTaps(second: RunSize = rect(28, 16)): Model {
  const m = new Model();
  m.ok({ type: "place_part", partId: "sd-n", typeId: DIFFUSER!.id, partType: DIFFUSER!.definition, levelId: "lvl-1", position: { x: 30 * FT, y: 6 * FT }, offsetMm: 8 * FT, mark: "SD-1" });
  m.ok({ type: "route_run", idPrefix: "a", levelId: "lvl-1", domain: "duct", size: rect(30, 16), elevationMm: 10 * FT, system: SA, points: [{ x: 0, y: 0 }, { x: 20 * FT, y: 0 }] });
  m.ok({ type: "route_run", idPrefix: "b", levelId: "lvl-1", domain: "duct", size: second, elevationMm: 10 * FT, system: SA, from: { kind: "run_end", elementId: "a-s1", port: "end" }, points: [{ x: 40 * FT, y: 0 }, { x: 40 * FT, y: 12 * FT }] });
  m.ok({ type: "route_run", idPrefix: "n", levelId: "lvl-1", domain: "duct", size: BRANCH, elevationMm: 10 * FT, system: SA, from: { kind: "run_branch", segmentId: "b-s1" }, points: [{ x: 30 * FT, y: 0 }, { x: 30 * FT, y: 6 * FT }], to: { kind: "part", partId: "sd-n", connectorId: "neck" } });
  m.ok({ type: "route_run", idPrefix: "s", levelId: "lvl-1", domain: "duct", size: BRANCH, elevationMm: 10 * FT, system: SA, from: { kind: "run_branch", segmentId: "b-s1" }, points: [{ x: 34 * FT, y: 0 }, { x: 34 * FT, y: -5 * FT }] });
  expect(validateModel(m.head)).toEqual([]);
  return m;
}

const reducerOf = (m: Model): RunFitting => {
  const [reducer] = m.fittings("transition");
  if (!reducer) throw new Error("no reducer");
  return reducer;
};

const tapOf = (m: Model, prefix: string): RunFitting => {
  const tap = m.fittings("tap").find((f) => f.id.startsWith(`${prefix}-`));
  if (!tap) throw new Error(`no tap ${prefix}`);
  return tap;
};

describe("everything beyond the reducer follows, as offset_run without a length moves it", () => {
  it("flat left: taps stay on the trunk's faces, a branch to a diffuser re-solves by its own length, an elbow and the leg past it follow", () => {
    const m = trunkWithTaps();
    const before = { north: tapOf(m, "n"), south: tapOf(m, "s"), diffuser: m.head.elements["sd-n"], northEnd: m.seg("n-s1").end, southEnd: m.seg("s-s1").end, legEnd: m.seg("b-s2").end };
    m.ok({ type: "swap_fitting", fittingId: reducerOf(m).id, family: ECC, params: { flat: "left" } });
    expect(m.seg("b-s1").start.y).toBeCloseTo(1 * IN, 3);
    expect(m.seg("b-s1").end.y).toBeCloseTo(1 * IN, 3);
    // Both taps ride the trunk: same place along it, 1 in. north with its faces.
    for (const [was, prefix] of [[before.north, "n"], [before.south, "s"]] as const) {
      const now = tapOf(m, prefix);
      expect(now.host?.s).toBeCloseTo(was.host?.s ?? NaN, 3);
      expect(now.ports[0]!.position.y - was.ports[0]!.position.y).toBeCloseTo(1 * IN, 3);
      expect(now.ports[0]!.position.x).toBeCloseTo(was.ports[0]!.position.x, 3);
    }
    // The branch to the diffuser gave up 1 in. of its length; the diffuser and the drop into it did not move.
    expect(m.head.elements["sd-n"]).toBe(before.diffuser);
    near(m.seg("n-s1").end, before.northEnd);
    expect(m.seg("n-s1").start.y).toBeCloseTo(tapOf(m, "n").ports[0]!.position.y, 3);
    // The open branch south got 1 in. longer; its open end stayed.
    near(m.seg("s-s1").end, before.southEnd);
    // The elbow at the end moved with the trunk and the leg north of it took up the inch.
    near(m.fittings("elbow").find((f) => f.id.startsWith("b-"))!.position, { x: 40 * FT, y: 1 * IN, z: 10 * FT });
    near(m.seg("b-s2").start, { x: 40 * FT, y: 1 * IN, z: 10 * FT });
    near(m.seg("b-s2").end, before.legEnd);
    expect(m.jointGap(reducerOf(m).id)).toBeCloseTo(0, 3);
    expect(validateModel(m.head)).toEqual([]);
  });

  it("flat top: the trunk, its taps and its branches rise together and the drop into the diffuser gets longer", () => {
    const m = trunkWithTaps(rect(28, 12));
    const drop = m.seg("n-s2");
    const diffuser = m.head.elements["sd-n"];
    m.ok({ type: "swap_fitting", fittingId: reducerOf(m).id, family: ECC, params: { flat: "top" } });
    const up = 10 * FT + 2 * IN;
    for (const id of ["b-s1", "b-s2", "n-s1", "s-s1"]) {
      expect(m.seg(id).start.z).toBeCloseTo(up, 3);
      expect(m.seg(id).end.z).toBeCloseTo(up, 3);
    }
    expect(m.seg("n-s2").start.z).toBeCloseTo(up, 3);
    near(m.seg("n-s2").end, drop.end);
    expect(m.head.elements["sd-n"]).toBe(diffuser);
    // Top of duct is one elevation through the reducer.
    expect(m.seg("b-s1").start.z + 6 * IN).toBeCloseTo(m.seg("a-s1").end.z + 8 * IN, 3);
    expect(m.jointGap(reducerOf(m).id)).toBeCloseTo(0, 3);
    expect(validateModel(m.head)).toEqual([]);
  });

  it("refuses, naming the part that can't follow, when the run beyond ends on a fixed part square to the move; nothing changes", () => {
    const m = new Model();
    m.ok({ type: "place_part", partId: "sd-e", typeId: DIFFUSER!.id, partType: DIFFUSER!.definition, levelId: "lvl-1", position: { x: 40 * FT, y: 0 }, offsetMm: 8 * FT, mark: "SD-9" });
    m.ok({ type: "route_run", idPrefix: "a", levelId: "lvl-1", domain: "duct", size: { shape: "round", diameter: 12 * IN }, elevationMm: 10 * FT, system: SA, points: [{ x: 0, y: 0 }, { x: 20 * FT, y: 0 }] });
    // On from the end at 8 in. round, east and down into the diffuser's neck.
    m.ok({ type: "route_run", idPrefix: "b", levelId: "lvl-1", domain: "duct", size: BRANCH, elevationMm: 10 * FT, system: SA, from: { kind: "run_end", elementId: "a-s1", port: "end" }, points: [], to: { kind: "part", partId: "sd-e", connectorId: "neck" } });
    const [reducer] = m.fittings("transition");
    if (!reducer) throw new Error("no reducer");
    const why = m.refused({ type: "swap_fitting", fittingId: reducer.id, family: ECC, params: { flat: "left" } });
    expect(why).toMatch(/keeps its left side flat, which puts the 8"Ø run beyond it 0'-2" sideways, and that run can't follow\. .*SD-9.* is connected and stays where it is/);
    // Up or down the drop into the diffuser takes it up, as it does for offset_run.
    m.ok({ type: "swap_fitting", fittingId: reducer.id, family: ECC, params: { flat: "top" } });
    expect(m.jointGap(reducer.id)).toBeCloseTo(0, 3);
    expect(validateModel(m.head)).toEqual([]);
  });

  it("on a riser the four sides are the riser section's own: flat left moves the riser beyond along its width", () => {
    const m = new Model();
    m.ok({ type: "route_run", idPrefix: "r", levelId: "lvl-1", domain: "duct", size: rect(20, 12), elevationMm: 10 * FT, system: SA, riseStyle: "vertical", points: [{ x: 0, y: 0 }, { x: 10 * FT, y: 0 }, { x: 10 * FT, y: 0, elevationMm: 20 * FT }] });
    const top = m.seg("r-s2");
    expect(top.end.z).toBeCloseTo(20 * FT, 3);
    m.ok({ type: "route_run", idPrefix: "u", levelId: "lvl-1", domain: "duct", size: rect(16, 12), elevationMm: 30 * FT, system: SA, from: { kind: "run_end", elementId: "r-s2", port: "end" }, points: [] });
    const [reducer] = m.fittings("transition");
    if (!reducer) throw new Error("no reducer");
    expect(m.jointGap(reducer.id)).toBeCloseTo(0, 3);
    const summary = m.ok({ type: "swap_fitting", fittingId: reducer.id, family: ECC, params: { flat: "left" } });
    // The level leg ran east, so the riser's width lies north-south: the 16 in. riser moves 2 in. along it.
    const above = m.seg("u-s1");
    expect(Math.abs(above.start.y)).toBeCloseTo(2 * IN, 3);
    expect(above.end.y).toBeCloseTo(above.start.y, 3);
    expect(above.start.x).toBeCloseTo(10 * FT, 3);
    expect(summary.join(" ")).toMatch(/moved 0'-2" sideways/);
    expect(m.jointGap(reducer.id)).toBeCloseTo(0, 3);
    expect(validateModel(m.head)).toEqual([]);
  });
});

describe("a route that makes the reducer puts the new run on the shifted centreline", () => {
  const FLAT_LEFT = { transition: { family: ECC, params: { flat: "left" } } };

  it("continuing from a run end at a new size with the eccentric family asked for: drawn straight on, the run lands 1 in. left", () => {
    const m = steppedTrunk({ fittings: FLAT_LEFT });
    const f = m.fit("b-f1");
    expect(f.family).toBe(ECC);
    near(m.seg("b-s1").start, { x: 20 * FT, y: 1 * IN, z: 10 * FT });
    near(m.seg("b-s1").end, { x: 40 * FT, y: 1 * IN, z: 10 * FT });
    near(f.ports[0]!.position, { x: 20 * FT, y: 0, z: 10 * FT });
    expect(m.jointGap("b-f1")).toBeCloseTo(0, 3);
    expect(m.summaries.at(-1)?.join(" ")).toMatch(/keeps its left side flat: its 28"x16" end and what is connected beyond it moved 0'-1" sideways/);
    expect(validateModel(m.head)).toEqual([]);
  });

  it("points drawn on the shifted centreline are taken as drawn, not shifted again", () => {
    const m = new Model();
    m.ok({ type: "route_run", idPrefix: "a", levelId: "lvl-1", domain: "duct", size: rect(30, 16), elevationMm: 10 * FT, system: SA, points: [{ x: 0, y: 0 }, { x: 20 * FT, y: 0 }] });
    m.ok({ type: "route_run", idPrefix: "b", levelId: "lvl-1", domain: "duct", size: rect(28, 16), elevationMm: 10 * FT, system: SA, fittings: FLAT_LEFT, from: { kind: "run_end", elementId: "a-s1", port: "end" }, points: [{ x: 40 * FT, y: 1 * IN }] });
    near(m.seg("b-s1").start, { x: 20 * FT, y: 1 * IN, z: 10 * FT });
    near(m.seg("b-s1").end, { x: 40 * FT, y: 1 * IN, z: 10 * FT });
    near(m.fit("b-f1").ports[0]!.position, { x: 20 * FT, y: 0, z: 10 * FT });
    expect(m.summaries.at(-1) ?? []).toEqual([]);
    expect(m.jointGap("b-f1")).toBeCloseTo(0, 3);
    expect(validateModel(m.head)).toEqual([]);

    // Flat top, drawn at the height the flat top puts it: 16 in. to 12 in. high is 2 in. up.
    m.ok({ type: "route_run", idPrefix: "c", levelId: "lvl-1", domain: "duct", size: rect(28, 12), elevationMm: 10 * FT + 2 * IN, system: SA, fittings: { transition: { family: ECC, params: { flat: "top" } } }, from: { kind: "run_end", elementId: "b-s1", port: "end" }, points: [{ x: 60 * FT, y: 1 * IN }] });
    near(m.seg("c-s1").start, { x: 40 * FT, y: 1 * IN, z: 10 * FT + 2 * IN });
    near(m.seg("c-s1").end, { x: 60 * FT, y: 1 * IN, z: 10 * FT + 2 * IN });
    expect(m.jointGap("c-f1")).toBeCloseTo(0, 3);
    expect(validateModel(m.head)).toEqual([]);
  });

  it("the system's default eccentric transition does the same without naming it on the route", () => {
    const m = new Model();
    m.ok({ type: "route_run", idPrefix: "a", levelId: "lvl-1", domain: "duct", size: rect(30, 16), elevationMm: 10 * FT, system: SA, points: [{ x: 0, y: 0 }, { x: 20 * FT, y: 0 }] });
    m.ok({ type: "set_system_design", systemId: SA.id, fittingDefaults: { transition: { family: ECC, params: { flat: "top" } } } });
    m.ok({ type: "route_run", idPrefix: "b", levelId: "lvl-1", domain: "duct", size: rect(24, 12), elevationMm: 10 * FT, system: SA, from: { kind: "run_end", elementId: "a-s1", port: "end" }, points: [{ x: 40 * FT, y: 0 }] });
    expect(m.fit("b-f1").family).toBe(ECC);
    near(m.seg("b-s1").start, { x: 20 * FT, y: 0, z: 10 * FT + 2 * IN });
    near(m.seg("b-s1").end, { x: 40 * FT, y: 0, z: 10 * FT + 2 * IN });
    expect(m.jointGap("b-f1")).toBeCloseTo(0, 3);
    expect(validateModel(m.head)).toEqual([]);
  });

  it("a route with turns past the reducer keeps its shape: the leg along the shift gives up the inch", () => {
    const m = new Model();
    m.ok({ type: "route_run", idPrefix: "a", levelId: "lvl-1", domain: "duct", size: rect(30, 16), elevationMm: 10 * FT, system: SA, points: [{ x: 0, y: 0 }, { x: 20 * FT, y: 0 }] });
    m.ok({ type: "route_run", idPrefix: "b", levelId: "lvl-1", domain: "duct", size: rect(28, 16), elevationMm: 10 * FT, system: SA, fittings: FLAT_LEFT, from: { kind: "run_end", elementId: "a-s1", port: "end" }, points: [{ x: 40 * FT, y: 0 }, { x: 40 * FT, y: 12 * FT }] });
    near(m.seg("b-s1").end, { x: 40 * FT, y: 1 * IN, z: 10 * FT });
    near(m.seg("b-s2").start, { x: 40 * FT, y: 1 * IN, z: 10 * FT });
    near(m.seg("b-s2").end, { x: 40 * FT, y: 12 * FT, z: 10 * FT });
    expect(m.jointGap(reducerOf(m).id)).toBeCloseTo(0, 3);
    expect(validateModel(m.head)).toEqual([]);
  });
});

describe("a resize that places or changes an eccentric reducer moves the piece beyond it", () => {
  const trunk = (): Model => {
    const m = new Model();
    m.ok({ type: "route_run", idPrefix: "t", levelId: "lvl-1", domain: "duct", size: rect(30, 16), elevationMm: 10 * FT, system: SA, points: [{ x: 0, y: 0 }, { x: 60 * FT, y: 0 }] });
    return m;
  };
  const flat = (side: string) => ({ family: ECC, params: { flat: side } });

  it("from a point to the end, flat top: the resized piece rises so the top of duct is one elevation", () => {
    const m = trunk();
    const summary = m.ok({ type: "resize_stretch", idPrefix: "rs", segmentIds: ["t-s1"], fromMm: 20 * FT, size: rect(24, 12), transition: flat("top") });
    const [reducer] = m.fittings("transition");
    if (!reducer) throw new Error("no reducer");
    const tail = m.seg("rs-s1");
    expect(tail.start.z).toBeCloseTo(10 * FT + 2 * IN, 3);
    expect(tail.end.z).toBeCloseTo(10 * FT + 2 * IN, 3);
    expect(m.seg("t-s1").end.z).toBeCloseTo(10 * FT, 3);
    expect(m.jointGap(reducer.id)).toBeCloseTo(0, 3);
    expect(summary.join(" ")).toMatch(/keeps its top side flat: its 24"x12" end and what is connected beyond it moved 0'-2" up/);
    expect(validateModel(m.head)).toEqual([]);
  });

  it("a stretch in the middle, flat top at both ends: it rises once and the duct either side stays", () => {
    const m = trunk();
    m.ok({ type: "resize_stretch", idPrefix: "rs", segmentIds: ["t-s1"], fromMm: 20 * FT, toMm: 40 * FT, size: rect(24, 12), transition: flat("top") });
    const reducers = m.fittings("transition");
    expect(reducers).toHaveLength(2);
    const segments = Object.values(m.head.elements).filter((el): el is RunSegment => el.kind === "run_segment");
    const middle = segments.find((s) => s.size.shape === "rect" && s.size.height === 12 * IN);
    if (!middle) throw new Error("no resized piece");
    expect(middle.start.z).toBeCloseTo(10 * FT + 2 * IN, 3);
    expect(middle.end.z).toBeCloseTo(10 * FT + 2 * IN, 3);
    for (const s of segments.filter((x) => x !== middle)) {
      expect(s.start.z).toBeCloseTo(10 * FT, 3);
      expect(s.end.z).toBeCloseTo(10 * FT, 3);
    }
    for (const r of reducers) expect(m.jointGap(r.id)).toBeCloseTo(0, 3);
    expect(validateModel(m.head)).toEqual([]);
  });

  it("a stretch in the middle, flat left at both ends: each is read looking into the stretch, so the duct past it steps over twice", () => {
    const m = trunk();
    m.ok({ type: "resize_stretch", idPrefix: "rs", segmentIds: ["t-s1"], fromMm: 20 * FT, toMm: 40 * FT, size: rect(26, 16), transition: flat("left") });
    const segments = Object.values(m.head.elements).filter((el): el is RunSegment => el.kind === "run_segment").sort((a, b) => a.start.x - b.start.x);
    // Looking east into the stretch, left is north; looking west into it from the far end, left is south.
    expect(segments.map((s) => Math.round((s.start.y / IN) * 1000) / 1000)).toEqual([0, 2, 4]);
    for (const r of m.fittings("transition")) expect(m.jointGap(r.id)).toBeCloseTo(0, 3);
    expect(validateModel(m.head)).toEqual([]);
  });

  it("resizing the duct beyond an eccentric reducer changes its shift, and making both sides equal takes it out and brings the run back in line", () => {
    const m = steppedTrunk();
    m.ok({ type: "swap_fitting", fittingId: "b-f1", family: ECC, params: { flat: "left" } });
    const first = m.ok({ type: "resize_run", segmentId: "b-s1", profile: rect(24, 16) });
    expect(m.seg("b-s1").start.y).toBeCloseTo(3 * IN, 3);
    expect(m.seg("b-s1").end.y).toBeCloseTo(3 * IN, 3);
    expect(first.join(" ")).toMatch(/keeps its left side flat: its 24"x16" end and what is connected beyond it moved 0'-2" sideways/);
    expect(m.jointGap("b-f1")).toBeCloseTo(0, 3);
    expect(validateModel(m.head)).toEqual([]);
    const back = m.ok({ type: "resize_stretch", idPrefix: "eq", segmentIds: ["b-s1"], size: rect(30, 16) });
    expect(m.fittings("transition")).toHaveLength(0);
    near(m.seg("b-s1").start, { x: 20 * FT, y: 0, z: 10 * FT });
    near(m.seg("b-s1").end, { x: 40 * FT, y: 0, z: 10 * FT });
    expect(back.join(" ")).toMatch(/Removed 1 transition no longer needed/);
    expect(validateModel(m.head)).toEqual([]);
  });
});

describe("validation and what describes the reducer agree on the shifted body", () => {
  /** The stepped trunk as a model saved before this change had it: eccentric, both ducts still on one centreline. */
  const unseated = (): Model => {
    const m = steppedTrunk();
    const f = m.fit("b-f1");
    m.head = { ...m.head, elements: { ...m.head.elements, [f.id]: { ...f, family: ECC, params: { flat: "left", wall_angle_deg: 30 } } } };
    return m;
  };

  it("flags an eccentric reducer whose far duct is not on its shifted centre, and the same type swapped again puts it there", () => {
    const m = unseated();
    expect(m.jointGap("b-f1")).toBeCloseTo(1 * IN, 3);
    const issues = validateModel(m.head);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ code: "disconnected", elementIds: ["b-f1"] });
    expect(issues[0]?.message).toMatch(/keeps its left side flat, so its 28"x16" end sits 1" off the 30"x16" centreline, but the run joined there is 1" away from that\. Swap it to the same type again/);
    m.ok({ type: "swap_fitting", fittingId: "b-f1", family: ECC, params: { flat: "left" } });
    expect(m.seg("b-s1").start.y).toBeCloseTo(1 * IN, 3);
    expect(m.jointGap("b-f1")).toBeCloseTo(0, 3);
    expect(validateModel(m.head)).toEqual([]);
    // Seated now: the same type again is refused as before.
    expect(m.refused({ type: "swap_fitting", fittingId: "b-f1", family: ECC, params: { flat: "left" } })).toMatch(/is already a Eccentric transition with those settings/);
  });

  it("the drawn body, the straight duct's cut-back and the ports meet at the shifted joint", () => {
    const m = steppedTrunk({ fittings: { transition: { family: ECC, params: { flat: "left" } } } });
    const f = m.fit("b-f1");
    const body = fittingBody(m.head.elements, f);
    const [r0, r1] = body.tubes[0]?.rings ?? [];
    if (!r0 || !r1) throw new Error("no body");
    // Left faces in one line: centre + half width, on the left (north) of travel east.
    expect(r0.center.y + 15 * IN).toBeCloseTo(r1.center.y + 14 * IN, 3);
    // The far connector face is the far ring; the straight duct beyond starts there.
    near(body.faces.b!.center, r1.center);
    const piece = straightPiece(m.head.elements, m.seg("b-s1"));
    near(piece.start, r1.center);
    expect(piece.cutStart).toBeCloseTo(body.lengthMm ?? NaN, 3);
  });

  it("pressure loss reads the included angle of the same body: one wall slopes across the flat pair, two across the other", () => {
    const system = { systemKind: "supply_air" as const, domain: "duct" as const };
    const of = (family: string, params: Record<string, string | number>, from: RunSize, to: RunSize) => {
      const rf = resolveFitting(system, { fittingType: "transition", family, params, ports: [], domain: "duct" });
      if (!rf) throw new Error("unresolved");
      return transitionShape(from, to, rf);
    };
    expect(of(CONC, { wall_angle_deg: 30 }, rect(30, 16), rect(28, 16)).includedAngleDeg).toBeCloseTo(60, 6);
    // Only the width changes and the left side is flat: the right wall alone slopes, at the wall angle.
    expect(of(ECC, { flat: "left", wall_angle_deg: 30 }, rect(30, 16), rect(28, 16)).includedAngleDeg).toBeCloseTo(30, 3);
    // A 1/2 inch change needs the 50 mm minimum length. Its slope is atan(12.7 / 50).
    const short = of(ECC, { flat: "left", wall_angle_deg: 30 }, rect(30, 16), rect(29.5, 16));
    expect(short.lengthMm).toBe(50);
    expect(short.includedAngleDeg).toBeCloseTo(Math.atan(12.7 / 50) * 180 / Math.PI, 3);
    // Flat top, but the width change governs the length: both side walls slope at the wall angle.
    expect(of(ECC, { flat: "top", wall_angle_deg: 30 }, rect(30, 16), rect(18, 14)).includedAngleDeg).toBeCloseTo(60, 3);
    // Flat top and the height change governs: the bottom wall alone, at the wall angle.
    expect(of(ECC, { flat: "top", wall_angle_deg: 30 }, rect(30, 16), rect(30, 12)).includedAngleDeg).toBeCloseTo(30, 3);
  });
});
