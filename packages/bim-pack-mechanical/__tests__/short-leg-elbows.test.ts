/**
 * @jest-environment node
 *
 * A duct leg too short for its elbows is refused, naming a shorter elbow that
 * leaves room. That suggestion used to be an unvaned mitred elbow whenever the
 * system's radius or gored elbow didn't fit, because each family was tried at
 * its defaults only: a smooth round elbow at r/D 1.5 never fits where a gored
 * one at r/D 1.5 doesn't. Agents and people followed it, and short legs on a
 * multifamily typical-unit model came out as hard, unvaned mitred 90s.
 *
 * Now each family is also tried at its add-on's tighter steps (round smooth
 * r/D 1, 0.75; gored r/D 1; rectangular radius r/W 0.75), rectangular duct
 * then takes turning vanes, and the unvaned mitred elbow is a last resort:
 * named only when nothing else fits, with why, and a route or swap that makes
 * one says so in its result.
 */
import { DEFAULT_SETTINGS, executeCommand, fittingFamilyRowProblems, lastResortFittingWords, planCommit, type Command, type ModelState, type RunFitting, type RunSize } from "@permitzip/bim-kernel";
import { installFirstPartyPacks } from "@permitzip/bim-kernel/packs";
import { MECHANICAL_PACK } from "../src";
import { DUCT_FITTING_FAMILY_ROWS } from "../src/routing/duct-families";

const FT = 304.8;
const IN = 25.4;
let n = 0;

function plan(model: ModelState, command: Command) {
  return planCommit(model, [], { idempotencyKey: `short-leg-${++n}`, baseRevision: model.revision, actor: { id: "priya", name: "Priya", kind: "human" }, command }, () => "2026-12-17T00:00:00.000Z");
}
function commit(model: ModelState, command: Command) {
  const d = plan(model, command);
  if (!d.ok) throw new Error(`${command.type}: ${d.error.message}`);
  return d;
}
/** What the result says (`summary`), from the same command executed on its own. */
function summaryOf(model: ModelState, command: Command): readonly string[] {
  const r = executeCommand(model, command);
  if (!r.ok) throw new Error(`${command.type}: ${r.error.message}`);
  return r.summary ?? [];
}
function refusal(model: ModelState, command: Command): string {
  const d = plan(model, command);
  if (d.ok) throw new Error(`${command.type} was expected to be refused`);
  return d.error.message;
}

const ROUND10: RunSize = { shape: "round", diameter: 10 * IN };
const RECT14X10: RunSize = { shape: "rect", width: 14 * IN, height: 10 * IN };
const OA = { id: "sys-oa", kind: "outside_air", name: "Outside Air" } as const;
const SA = { id: "sys-sa", kind: "supply_air", name: "Supply Air" } as const;

function empty(): ModelState {
  const m: ModelState = { modelId: "short-leg", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  return commit(m, { type: "create_level", levelId: "lvl-1", name: "Level 1", elevationMm: 0 }).model;
}

/** East 10 ft, a level jog north of `legIn`, then east 10 ft: two 90° elbows on a `legIn` leg. */
function jog(size: RunSize, legIn: number, fittings?: Record<string, { family: string; params?: Record<string, number | string> }>): Command {
  return {
    type: "route_run",
    idPrefix: "r",
    levelId: "lvl-1",
    domain: "duct",
    size,
    elevationMm: 9 * FT,
    system: size.shape === "round" ? OA : SA,
    points: [{ x: 0, y: 0 }, { x: 10 * FT, y: 0 }, { x: 10 * FT, y: legIn * IN }, { x: 20 * FT, y: legIn * IN }],
    ...(fittings ? { fittings } : {}),
  } as Command;
}

const elbows = (m: ModelState): RunFitting[] => Object.values(m.elements).filter((e): e is RunFitting => e.kind === "run_fitting" && e.fittingType === "elbow");
const LAST_RESORT = /but only as a last resort: an unvaned mitred elbow can have high pressure loss at 90°/;

describe("a short duct leg suggests the gentlest elbow that fits, an unvaned mitred elbow last", () => {
  let m: ModelState;
  beforeAll(() => {
    installFirstPartyPacks([MECHANICAL_PACK]);
    m = empty();
  });

  it("every duct row's short-leg steps and last-resort words pass conformance, and a bad step is named", () => {
    expect(fittingFamilyRowProblems(DUCT_FITTING_FAMILY_ROWS)).toEqual([]);
    const smooth = DUCT_FITTING_FAMILY_ROWS.find((r) => r.family.id === "duct.elbow.round_smooth");
    if (!smooth) throw new Error("round smooth elbow row");
    expect(fittingFamilyRowProblems([{ ...smooth, shortLegSteps: [{ r_over_w: 0.2 }, { radius: 1 }], lastResort: " " }])).toEqual([
      "fitting family duct.elbow.round_smooth: short-leg step r_over_w = 0.2 is outside what the family takes",
      "fitting family duct.elbow.round_smooth: short-leg step names radius, which the family doesn't have",
      "fitting family duct.elbow.round_smooth: its last-resort reason is empty",
    ]);
  });

  it("only suggests steps with parameter values a route override would accept", () => {
    const gored = DUCT_FITTING_FAMILY_ROWS.find((r) => r.family.id === "duct.elbow.gored");
    if (!gored) throw new Error("gored elbow row");
    expect(fittingFamilyRowProblems([{ ...gored, shortLegSteps: [{ r_over_w: NaN }, { gores: 3 }] }])).toEqual([
      "fitting family duct.elbow.gored: short-leg step r_over_w = NaN is outside what the family takes",
      "fitting family duct.elbow.gored: short-leg step gores = 3 is outside what the family takes",
    ]);
    expect(fittingFamilyRowProblems([{ ...gored, shortLegSteps: [{ gores: "3" }] }])).toEqual([]);
  });

  it("a longer override can go back to the same family's default before trying tighter steps", () => {
    const family = "duct.elbow.radius";
    const oversized = jog(RECT14X10, 29, { elbow_rect: { family, params: { r_over_w: 1.5 } } });
    expect(refusal(m, oversized)).toContain(`fittings: { elbow_rect: { family: "duct.elbow.radius" } } (Smooth radius elbow) leaves room.`);
    const retried = commit(m, jog(RECT14X10, 29, { elbow_rect: { family } }));
    expect(elbows(retried.model).map((f) => f.params?.r_over_w)).toEqual([1, 1]);
  });

  it("round: a 24 in. leg on two r/D 1.5 gored elbows names a smooth elbow at r/D 1, not a mitred one, and that route fits", () => {
    expect(refusal(m, jog(ROUND10, 24))).toBe(
      `Leg 2 is 2'-0" long, but the two elbows there need 2'-6" (Gored round elbow). Move the point or pick a shorter fitting: fittings: { elbow_round: { family: "duct.elbow.round_smooth", params: { r_over_w: 1 } } } (Smooth round elbow) leaves room.`,
    );
    const smooth = jog(ROUND10, 24, { elbow_round: { family: "duct.elbow.round_smooth", params: { r_over_w: 1 } } });
    expect(elbows(commit(m, smooth).model).map((f) => [f.family, f.params?.r_over_w])).toEqual([["duct.elbow.round_smooth", 1], ["duct.elbow.round_smooth", 1]]);
    expect(summaryOf(m, smooth)).toEqual([]);
  });

  it("round: a 16 in. leg steps down to r/D 0.75", () => {
    expect(refusal(m, jog(ROUND10, 16))).toContain(`fittings: { elbow_round: { family: "duct.elbow.round_smooth", params: { r_over_w: 0.75 } } } (Smooth round elbow) leaves room.`);
    commit(m, jog(ROUND10, 16, { elbow_round: { family: "duct.elbow.round_smooth", params: { r_over_w: 0.75 } } }));
  });

  it("round: only when even r/D 0.75 doesn't fit is the unvaned mitred elbow named, as a last resort with why", () => {
    const words = refusal(m, jog(ROUND10, 12));
    expect(words).toContain(`fittings: { elbow_round: { family: "duct.elbow.mitred" } } (Mitred elbow, no vanes) leaves room, but only as a last resort`);
    expect(words).toMatch(LAST_RESORT);
  });

  it("a route that makes the last resort says so in its result, never silently", () => {
    const mitred = jog(ROUND10, 12, { elbow_round: { family: "duct.elbow.mitred" } });
    const ids = elbows(commit(m, mitred).model).map((f) => f.id).sort();
    expect(ids).toHaveLength(2);
    expect(summaryOf(m, mitred).join(" ")).toMatch(new RegExp(`^Warning: ${ids[0]} and ${ids[1]} are Mitred elbow, no vanes, a last resort: an unvaned mitred elbow`));
  });

  it("rectangular: a 24 in. leg takes the radius elbow at r/W 0.75, a 20 in. leg turning vanes, never plain mitred", () => {
    expect(refusal(m, jog(RECT14X10, 24))).toContain(`fittings: { elbow_rect: { family: "duct.elbow.radius", params: { r_over_w: 0.75 } } } (Smooth radius elbow) leaves room.`);
    const vanes = refusal(m, jog(RECT14X10, 20));
    expect(vanes).toContain(`fittings: { elbow_rect: { family: "duct.elbow.mitred_vanes" } } (Mitred elbow with turning vanes) leaves room.`);
    expect(vanes).not.toMatch(/last resort/);
    const vaned = jog(RECT14X10, 20, { elbow_rect: { family: "duct.elbow.mitred_vanes" } });
    expect(elbows(commit(m, vaned).model).map((f) => f.family)).toEqual(["duct.elbow.mitred_vanes", "duct.elbow.mitred_vanes"]);
    expect(summaryOf(m, vaned)).toEqual([]);
  });

  it("a route's elbow parameter the family doesn't have (r_over_d) or outside its limits is refused in words, never ignored", () => {
    expect(refusal(m, jog(ROUND10, 24, { elbow_round: { family: "duct.elbow.round_smooth", params: { r_over_d: 1 } } }))).toBe(
      "fittings.elbow_round: Smooth round elbow has no parameter r_over_d. Smooth round elbow takes r_over_w (Centreline radius / diameter (r/D))",
    );
    expect(refusal(m, jog(ROUND10, 24, { elbow_round: { family: "duct.elbow.round_smooth", params: { r_over_w: 0.4 } } }))).toBe(
      "fittings.elbow_round: Centreline radius / diameter (r/D) has to be between 0.5 and 3. Smooth round elbow takes r_over_w (Centreline radius / diameter (r/D))",
    );
    // A loop over r/D values now sees each one: r_over_w 0.75 fits a 16 in. leg that r_over_w 1 doesn't.
    expect(refusal(m, jog(ROUND10, 16, { elbow_round: { family: "duct.elbow.round_smooth", params: { r_over_w: 1 } } }))).toMatch(/^Leg 2 is 1'-4" long, but the two elbows there need 1'-8" \(Smooth round elbow\)/);
    commit(m, jog(ROUND10, 16, { elbow_round: { family: "duct.elbow.round_smooth", params: { r_over_w: 0.75 } } }));
  });

  it("swap_fitting to an unvaned mitred elbow warns; to a smooth elbow it doesn't", () => {
    const routed = commit(m, jog(ROUND10, 36)).model;
    const [first] = elbows(routed).map((f) => f.id).sort();
    if (!first) throw new Error("elbow");
    const toMitred: Command = { type: "swap_fitting", fittingId: first, family: "duct.elbow.mitred" };
    expect(summaryOf(routed, toMitred).at(-1)).toMatch(new RegExp(`^Warning: ${first} is Mitred elbow, no vanes, a last resort`));
    expect(summaryOf(routed, { type: "swap_fitting", fittingId: first, family: "duct.elbow.round_smooth", params: { r_over_w: 1 } }).join(" ")).not.toMatch(/Warning/);
    // An elbow that already was one is no new warning.
    const mitred = commit(routed, toMitred).model;
    expect(lastResortFittingWords(mitred.elements, mitred.elements, [first])).toEqual([]);
  });
});
