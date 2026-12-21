/**
 * @jest-environment node
 *
 * #1253: a short 3" PVC sanitary leg from a floor-mounted water closet's
 * waste, with two turns. A `fittings` pick in a slot the run never fills
 * (`elbow_round` on pipe) was dropped, so the leg check and the placed
 * fitting both kept the default long sweep and the refusal read the same
 * whatever was asked for. A slot is now used or refused by name; on a
 * gravity system `pipe_elbow_90` names one family for the turns it is made
 * for; the leg refusal names the family whose take-out it used and the
 * shorter family (and slot) that leaves room.
 */
import { DEFAULT_SETTINGS, builtinPartType, commandIssueMessage, commandSchema, planCommit, straightPiece, type Command, type ModelState, type RunFitting, type RunSegment, type RunSize } from "../src";
import { fittingSlotWords, routeFittingsWords } from "../src/routing/fitting-choice-words";
import "@permitzip/bim-pack-plumbing";
import "@permitzip/bim-pack-electrical";

const FT = 304.8;
const IN = 25.4;
let n = 0;

function plan(model: ModelState, command: Command) {
  return planCommit(model, [], { idempotencyKey: `wc-1253-${++n}`, baseRevision: model.revision, actor: { id: "priya", name: "Priya", kind: "human" }, command }, () => "2026-12-17T00:00:00.000Z");
}
function commit(model: ModelState, command: Command): ModelState {
  const d = plan(model, command);
  if (!d.ok) throw new Error(`${command.type}: ${d.error.message}`);
  return d.model;
}
function refusal(model: ModelState, command: Command): string {
  const d = plan(model, command);
  if (d.ok) throw new Error(`${command.type} was expected to be refused`);
  return d.error.message;
}

const WC = builtinPartType("builtin:water-closet-floor@1");
const SAN = { id: "sys-san", kind: "sanitary" as const, name: "Sanitary" };
const pvc = (inches: number): RunSize => ({ shape: "pipe", nominalMm: inches * IN, material: "pvc" });

function withCloset(): ModelState {
  if (!WC) throw new Error("starter library");
  let m: ModelState = { modelId: "wc-1253", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  m = commit(m, { type: "create_level", levelId: "lvl-1", name: "Level 1", elevationMm: 0 });
  return commit(m, { type: "place_part", partId: "wc", typeId: WC.id, partType: WC.definition, levelId: "lvl-1", position: { x: 0, y: 10 * FT }, offsetMm: 0, mark: "WC-1A" });
}

/** Down out of the closet's waste to 2 ft below the floor, `legIn` level, then a turn and 5 ft on. */
function closetLeg(legIn: number, fittings?: Record<string, { family: string }>): Command {
  return {
    type: "route_run",
    idPrefix: "wc-leg",
    levelId: "lvl-1",
    domain: "pipe",
    size: pvc(3),
    elevationMm: -2 * FT,
    system: SAN,
    from: { kind: "part", partId: "wc", connectorId: "waste" },
    points: [{ x: -150, y: 10 * FT - legIn * IN }, { x: -150 + 5 * FT, y: 10 * FT - legIn * IN }],
    ...(fittings ? { fittings } : {}),
  } as Command;
}

const elbows = (m: ModelState): RunFitting[] => Object.values(m.elements).filter((e): e is RunFitting => e.kind === "run_fitting" && e.id.startsWith("wc-leg"));
const seg = (m: ModelState, id: string): RunSegment => {
  const el = m.elements[id];
  if (el?.kind !== "run_segment") throw new Error(`${id} is not a segment`);
  return el;
};

describe("#1253 a closet bend shortens the leg under a water closet", () => {
  const m = withCloset();

  it("a 16\" leg is refused with two long sweeps, naming the family and the shorter one that fits", () => {
    expect(refusal(m, closetLeg(16))).toBe(
      `Leg 2 is 1'-4" long, but the two elbows there need 1'-8 13/16" (1/4 bend, long sweep). Move the point or pick a shorter fitting: fittings: { drain_turn_vh: { family: "dwv.quarter_bend_short_sweep" } } (1/4 bend, short sweep) leaves room.`,
    );
  });

  it("the suggested family and slot route it", () => {
    const done = commit(m, closetLeg(16, { drain_turn_vh: { family: "dwv.quarter_bend_short_sweep" } }));
    expect(elbows(done).map((f) => f.family).sort()).toEqual(["dwv.quarter_bend_long_sweep", "dwv.quarter_bend_short_sweep"]);
  });

  it("a closet bend under the outlet routes the leg, by its slot or by pipe_elbow_90; the level turn keeps the long sweep", () => {
    const picks: Record<string, { family: string }>[] = [{ drain_turn_vh: { family: "dwv.closet_bend" } }, { pipe_elbow_90: { family: "dwv.closet_bend" } }];
    for (const fittings of picks) {
      const done = commit(m, closetLeg(16, fittings));
      const families = elbows(done).map((f) => f.family);
      expect(families.sort()).toEqual(["dwv.closet_bend", "dwv.quarter_bend_long_sweep"]);
      // The leg check and the placed fitting read the same take-out: the level leg's straight pipe is what's left between them.
      const leg = Object.values(done.elements).find((e): e is RunSegment => e.kind === "run_segment" && e.id.startsWith("wc-leg") && Math.abs(e.start.z - e.end.z) < 0.2 * FT && Math.abs(e.end.y - e.start.y) > 10 * IN);
      if (!leg) throw new Error("level leg");
      const piece = straightPiece(done.elements, seg(done, leg.id));
      expect(piece.lengthMm).toBeGreaterThan(0);
      expect(piece.cutStart + piece.cutEnd).toBeLessThan(14 * IN);
    }
  });

  it("the leg check uses the named family's take-out, and names it, when it still doesn't fit", () => {
    expect(refusal(m, closetLeg(13, { drain_turn_vh: { family: "dwv.closet_bend" } }))).toBe(
      `Leg 2 is 1'-1" long, but the two elbows there need 1'-1 15/16" (Closet bend and 1/4 bend, long sweep). Move the point or pick a shorter fitting.`,
    );
  });

  it("a slot the run never fills is refused by name with the slots it takes, never dropped", () => {
    for (const family of ["dwv.closet_bend", "dwv.quarter_bend_short_sweep"]) {
      expect(refusal(m, closetLeg(16, { elbow_round: { family } }))).toBe(
        "fittings.elbow_round isn't a slot a pipe run on this system fills, so it would change nothing. Its fittings take: drain_turn_hv, drain_turn_vh, drain_turn_hh, drain_turn_45, drain_branch_hv, drain_branch_hh, pipe_reducer, pipe_cap (pipe_elbow_90 and pipe_elbow_45 name one family for every 90° or 45° turn)",
      );
    }
  });

  it("elbow_pipe is refused naming the keys fittings takes", () => {
    const raw = { type: "batch_edits", commands: [{ ...closetLeg(16), fittings: { elbow_pipe: { family: "dwv.closet_bend" } } }] };
    const parsed = commandSchema.safeParse(raw);
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    const message = commandIssueMessage(parsed.error, raw);
    expect(message).toMatch(/^route_run doesn't take elbow_pipe \(at commands\.0\.fittings\), so nothing was sent rather than dropping it\. fittings takes: elbow_rect, /);
    expect(message).toContain("pipe_elbow_90");
    expect(message).toContain("drain_turn_vh");
  });
});

describe("#1253 controls on the sibling paths", () => {
  const m = withCloset();

  it("pressure pipe takes pipe_elbow_90 and refuses a gravity turn slot", () => {
    const water = { id: "sys-cw", kind: "domestic_cold_water" as const, name: "Cold water" };
    const run = (fittings: Record<string, { family: string }>): Command => ({ type: "route_run", idPrefix: "cw", levelId: "lvl-1", domain: "pipe", size: { shape: "pipe", nominalMm: 1 * IN, material: "copper" }, elevationMm: 9 * FT, system: water, points: [{ x: 20 * FT, y: 0 }, { x: 30 * FT, y: 0 }, { x: 30 * FT, y: 10 * FT }], fittings } as Command);
    const done = commit(m, run({ pipe_elbow_90: { family: "pipe.water.elbow_90_lr" } }));
    expect(Object.values(done.elements).filter((e): e is RunFitting => e.kind === "run_fitting" && e.id.startsWith("cw")).map((f) => f.family)).toEqual(["pipe.water.elbow_90_lr"]);
    expect(refusal(m, run({ drain_turn_vh: { family: "dwv.closet_bend" } }))).toMatch(/^fittings\.drain_turn_vh isn't a slot a pipe run fills, so it would change nothing\. Its fittings take: pipe_elbow_90, pipe_elbow_45, pipe_tee, pipe_reducer, pipe_cap$/);
  });

  it("conduit still takes elbow_round and refuses a pipe slot", () => {
    const power = { id: "sys-p", kind: "power" as const, name: "Power" };
    const run = (fittings: Record<string, { family: string; params?: Record<string, string> }>): Command => ({ type: "route_run", idPrefix: "emt", levelId: "lvl-1", domain: "conduit", size: { shape: "conduit", tradeSizeMm: 0.75 * IN, conduitType: "emt" }, elevationMm: 10 * FT, system: power, points: [{ x: 40 * FT, y: 0 }, { x: 50 * FT, y: 0 }, { x: 50 * FT, y: 10 * FT }], fittings } as Command);
    const done = commit(m, run({ elbow_round: { family: "conduit.bend", params: { method: "one_shot" } } }));
    expect(Object.values(done.elements).some((e) => e.kind === "run_fitting" && e.id.startsWith("emt") && e.family === "conduit.bend")).toBe(true);
    expect(refusal(m, run({ pipe_elbow_90: { family: "conduit.bend" } }))).toMatch(/^fittings\.pipe_elbow_90 isn't a slot a run that isn't pipe fills/);
  });
});

it("quotes extension keys consistently in single and grouped fitting suggestions", () => {
  const choice = { slot: "alternate-turn", family: "example.turn", params: { "angle-deg": 45, mode: "short" } };
  const slot = '"alternate-turn": { family: "example.turn", params: { "angle-deg": 45, mode: "short" } }';
  expect(fittingSlotWords(choice)).toBe(slot);
  expect(routeFittingsWords([choice])).toBe(`fittings: { ${slot} }`);
  expect(fittingSlotWords({ slot: "__proto__", family: "example" })).toBe('["__proto__"]: { family: "example" }');
});
