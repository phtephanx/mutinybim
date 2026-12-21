/**
 * Two elements meet only while both stand: an element demolished in phase P
 * is gone before P's new work is built, so it never meets work created in P
 * or later. The clash checks (services and structure) skip pairs that never
 * meet: an existing wall demolished for new framing is not a clash.
 */
import { DEFAULT_SETTINGS, asElementId, executeCommand, organizationOf, phaseCoversOverlap, phasesCoexist, withUpgradePolicy, type BimElement, type ModelState, type Revision } from "../src";

function withThreePhases(): ModelState {
  const empty: ModelState = { modelId: "phases-coexist", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  return withUpgradePolicy(() => true, () => {
    const res = executeCommand(empty, { type: "create_phase", phaseId: "phase-later", name: "Later" });
    if (!res.ok) throw new Error(res.error.message);
    return res.model;
  });
}

const el = (id: string, kind: BimElement["kind"], created?: string, demolished?: string): BimElement =>
  ({ id: asElementId(id), kind, ...(created ? { phaseCreated: created } : {}), ...(demolished ? { phaseDemolished: demolished } : {}) }) as unknown as BimElement;

describe("phasesCoexist", () => {
  const org = organizationOf(withThreePhases());

  it("has the phases in order", () => {
    expect(org.phases.map((p) => p.id)).toEqual(["phase-existing", "phase-new", "phase-later"]);
  });

  it.each([
    ["existing wall demolished in New, beam built in New", ["phase-existing", "phase-new"], ["phase-new"], false],
    ["existing wall demolished in New, beam with no phase (New by default)", ["phase-existing", "phase-new"], [], false],
    ["existing wall demolished in New, beam built Later", ["phase-existing", "phase-new"], ["phase-later"], false],
    ["existing wall demolished Later, beam built in New", ["phase-existing", "phase-later"], ["phase-new"], true],
    ["existing wall that stays, beam built in New", ["phase-existing"], ["phase-new"], true],
    ["temporary shoring (built and demolished in New), beam built in New", ["phase-new", "phase-new"], ["phase-new"], true],
    ["temporary shoring in New, beam built Later", ["phase-new", "phase-new"], ["phase-later"], false],
    ["existing wall demolished in New, temporary shoring in New", ["phase-existing", "phase-new"], ["phase-new", "phase-new"], false],
    ["two existing walls, one demolished in New", ["phase-existing", "phase-new"], ["phase-existing"], true],
  ] as const)("%s → %s", (_name, a, b, expected) => {
    const first = el("a", "wall", a[0], a[1]);
    const second = el("b", "beam", b[0], b[1]);
    expect(phasesCoexist(org, first, second)).toBe(expected);
    // The same answer from either side.
    expect(phasesCoexist(org, second, first)).toBe(expected);
  });

  it("content with no phases meets everything", () => {
    expect(phasesCoexist(org, el("lv", "level"), el("w", "wall", "phase-existing", "phase-existing"))).toBe(true);
  });

  it("a phase id the model doesn't have reads as the default (created New, never demolished)", () => {
    expect(phasesCoexist(org, el("a", "wall", "phase-existing", "no-such-phase"), el("b", "beam", "phase-new"))).toBe(true);
  });
});

describe("phaseCoversOverlap", () => {
  const org = organizationOf(withThreePhases());
  const wall = el("wall", "wall", "phase-existing");
  const newRun = el("run", "run_segment");
  const temporary = el("temporary", "run_segment", "phase-new", "phase-new");
  const cut = (from?: string, until?: string) => el("cut", "opening", from, until);

  it("requires coverage from the first shared phase through the last", () => {
    expect(phaseCoversOverlap(org, cut(), wall, newRun)).toBe(true);
    expect(phaseCoversOverlap(org, cut("phase-later"), wall, newRun)).toBe(false);
    expect(phaseCoversOverlap(org, cut("phase-existing", "phase-new"), newRun, wall)).toBe(false);
    expect(phaseCoversOverlap(org, cut("phase-new", "phase-later"), newRun, wall)).toBe(false);
    expect(phaseCoversOverlap(org, cut("phase-new", "phase-later"), temporary, wall)).toBe(true);
  });

  it("requires a single subject to be covered over its entire lifetime", () => {
    expect(phaseCoversOverlap(org, wall, newRun)).toBe(true);
    expect(phaseCoversOverlap(org, cut("phase-new", "phase-later"), newRun)).toBe(false);
    expect(phaseCoversOverlap(org, cut("phase-new", "phase-later"), temporary)).toBe(true);
    expect(phaseCoversOverlap(org, cut("phase-new"), wall)).toBe(false);
  });

  it("handles temporary work and disjoint periods", () => {
    expect(phaseCoversOverlap(org, cut("phase-new", "phase-new"), temporary, wall)).toBe(true);
    expect(phaseCoversOverlap(org, cut("phase-new", "phase-new"), wall, newRun)).toBe(false);
    expect(phaseCoversOverlap(org, cut(), temporary, el("late", "wall", "phase-later"))).toBe(false);
  });
});
