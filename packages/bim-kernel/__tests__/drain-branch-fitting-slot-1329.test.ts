/**
 * @jest-environment node
 *
 * #1329: on a gravity run a `fittings.pipe_tee` pick was accepted and then filled
 * nothing, because a drain branch is chosen by its angle and flow. The script got
 * no refusal and no note, and the route went ahead with its own drainage fitting.
 * The pick is now refused by name, and the 45° wye a drain branch picks on its own
 * is untouched.
 */
import { DEFAULT_SETTINGS, builtinPartType, planCommit, type Command, type ModelState, type RunFitting, type RunSize } from "../src";
import "@permitzip/bim-pack-plumbing";

const FT = 304.8;
const IN = 25.4;
let n = 0;

function plan(model: ModelState, command: Command) {
  return planCommit(model, [], { idempotencyKey: `tee-1329-${++n}`, baseRevision: model.revision, actor: { id: "sam", name: "Sam", kind: "human" }, command }, () => "2026-12-18T00:00:00.000Z");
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
  let m: ModelState = { modelId: "tee-1329", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  m = commit(m, { type: "create_level", levelId: "lvl-1", name: "Level 1", elevationMm: 0 });
  return commit(m, { type: "place_part", partId: "wc", typeId: WC.id, partType: WC.definition, levelId: "lvl-1", position: { x: 0, y: 10 * FT }, offsetMm: 0, mark: "WC-1A" });
}

/** A 3" PVC sanitary leg down out of the closet's waste, then a turn and 5 ft on. */
function closetLeg(legIn = 24, fittings?: Record<string, { family: string }>): Command {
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

const legFittings = (m: ModelState): RunFitting[] =>
  Object.values(m.elements).filter((e): e is RunFitting => e.kind === "run_fitting" && e.id.startsWith("wc-leg"));

describe("#1329 a pipe tee on a drain branch", () => {
  it("is refused by name, pointing at the drainage branch slots", () => {
    const message = refusal(withCloset(), closetLeg(24, { pipe_tee: { family: "dwv.tee" } }));
    expect(message).toMatch(/^fittings\.pipe_tee is a pressure-pipe slot/);
    expect(message).toMatch(/drain_branch_hv or fittings\.drain_branch_hh/);
    expect(message).toMatch(/branch angle and flow direction/);
  });

  it("still routes the leg with its own drainage fitting when no tee is named", () => {
    const model = commit(withCloset(), closetLeg(24));
    const placed = legFittings(model);
    expect(placed.length).toBeGreaterThan(0);
    expect(placed.every((f) => f.fittingType === "elbow")).toBe(true);
  });
});

describe("#1329 the issue's own repro, a branch off a sloped trunk", () => {
  /** A 4" PVC sanitary trunk falling east at 1/4 in. per ft. */
  function slopedTrunk(): ModelState {
    let m: ModelState = { modelId: "tee-1329-trunk", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
    m = commit(m, { type: "create_level", levelId: "lvl-1", name: "Level 1", elevationMm: 0 });
    return commit(m, { type: "route_run", idPrefix: "trunk", levelId: "lvl-1", domain: "pipe", size: pvc(4), elevationMm: -300, system: SAN, slopeInPerFt: 0.25, points: [{ x: 0, y: 0 }, { x: 20 * FT, y: 0 }] } as Command);
  }
  /** A 2" branch leaving that trunk to the north. */
  function branch(fittings?: Record<string, { family: string }>): Command {
    return {
      type: "route_run",
      idPrefix: "branch",
      levelId: "lvl-1",
      domain: "pipe",
      size: pvc(2),
      system: SAN,
      from: { kind: "run_branch", segmentId: "trunk-s1" },
      points: [{ x: 8 * FT, y: 0 }, { x: 8 * FT, y: 6 * FT }],
      ...(fittings ? { fittings } : {}),
    } as Command;
  }

  it("refuses a pipe_tee pick on the branch, with the drainage slots named", () => {
    const message = refusal(slopedTrunk(), branch({ pipe_tee: { family: "dwv.tee" } }));
    expect(message).toMatch(/^fittings\.pipe_tee is a pressure-pipe slot/);
    expect(message).toMatch(/drain_branch_hv or fittings\.drain_branch_hh/);
  });

  it("still gives the branch its own drainage wye when no tee is named", () => {
    const model = commit(slopedTrunk(), branch());
    const placed = Object.values(model.elements).filter((e): e is RunFitting => e.kind === "run_fitting" && e.id.startsWith("branch"));
    expect(placed.length).toBeGreaterThan(0);
    const wye = placed.find((f) => f.fittingType === "wye");
    expect(wye).toBeTruthy();
    expect(wye?.family).toBe("dwv.combo_wye_eighth");
  });

  it("selects the 45° wye for a branch heading upstream at 45°", () => {
    const run = branch();
    if (run.type !== "route_run") throw new Error("expected route_run");
    const model = commit(slopedTrunk(), {
      ...run,
      from: { kind: "run_branch", segmentId: "trunk-s1", angleDeg: 45 },
      points: [{ x: 8 * FT, y: 0 }, { x: 2 * FT, y: 6 * FT }],
    });
    const wye = Object.values(model.elements).find((e): e is RunFitting => e.kind === "run_fitting" && e.id.startsWith("branch") && e.fittingType === "wye");
    expect(wye?.family).toBe("dwv.wye");
  });
});
