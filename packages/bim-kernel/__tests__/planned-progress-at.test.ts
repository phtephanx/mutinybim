/**
 * @jest-environment node
 *
 * 4D playback reads the planned dates of construction stages: on a chosen
 * day each dated stage is not started, in progress or due to be complete,
 * and its elements follow. A milestone sits on its start date. A stage
 * without both dates never hides anything. Planned dates are never read as
 * site progress: `percentComplete` changes nothing.
 *
 * Fails on the old code: there was no planned-progress read.
 */
import { asElementId, type BimElement, plannedPhaseAt, plannedProgressAt, plannedProgressCountsAt, plannedStageDates, plannedStateResolver, type ModelState } from "../src";
import { commit, threeOffices } from "./q7-fixtures";

function staged(): ModelState {
  let m = threeOffices();
  m = commit(m, { type: "add_construction_stage", stageId: "st-a", name: "Stage A", plannedStart: "2027-01-04", plannedFinish: "2027-03-26", percentComplete: 90 });
  m = commit(m, { type: "add_construction_stage", stageId: "st-b", name: "Stage B", plannedStart: "2027-03-26", plannedFinish: "2027-06-30" });
  m = commit(m, { type: "add_construction_stage", stageId: "ms-c", name: "Dry-in", kind: "milestone", plannedStart: "2027-07-01" });
  m = commit(m, { type: "add_construction_stage", stageId: "st-x", name: "Undated" });
  m = commit(m, { type: "set_construction_stage", elementIds: ["W-11", "W-12"], stageId: "st-a" });
  m = commit(m, { type: "set_construction_stage", elementIds: ["W-13"], stageId: "st-b" });
  m = commit(m, { type: "set_construction_stage", elementIds: ["W-14"], stageId: "st-x" });
  return m;
}

const states = (m: ModelState, date: string) => Object.fromEntries(plannedProgressAt(m.elements, date).stages.map((s) => [s.id, s.state]));

describe("planned progress at a date (4D playback)", () => {
  it("lists every planned start and finish once, sorted, leaving undated stages out", () => {
    expect(plannedStageDates(staged().elements)).toEqual(["2027-01-04", "2027-03-26", "2027-06-30", "2027-07-01"]);
  });

  it("steps each stage from not started to in progress to complete", () => {
    const m = staged();
    expect(states(m, "2026-12-31")).toEqual({ "st-a": "not-started", "st-b": "not-started", "ms-c": "not-started" });
    expect(states(m, "2027-01-04")).toEqual({ "st-a": "in-progress", "st-b": "not-started", "ms-c": "not-started" });
    expect(states(m, "2027-03-26")).toEqual({ "st-a": "complete", "st-b": "in-progress", "ms-c": "not-started" });
    expect(states(m, "2027-07-01")).toEqual({ "st-a": "complete", "st-b": "complete", "ms-c": "complete" });
  });

  it("names the elements in each state and the stages it cannot place in time", () => {
    const p = plannedProgressAt(staged().elements, "2027-02-01");
    expect(p.elementIds).toEqual({ "not-started": ["W-13"], "in-progress": ["W-11", "W-12"], complete: [] });
    expect(plannedProgressCountsAt(staged().elements, p.date)).toEqual({
      counts: { "not-started": 2, "in-progress": 1, complete: 0 },
      pendingElements: p.elementIds["not-started"].length,
      undatedStages: p.undatedStageIds.length,
    });
    expect(p.undatedStageIds).toEqual(["st-x"]);
    expect(p.stages.find((s) => s.id === "st-a")?.elementIds).toEqual(["W-11", "W-12"]);
  });

  it("collects a 250k-member stage in order without exceeding the function argument limit", () => {
    const m = staged();
    const wall = m.elements["W-11"]!;
    const elements: Record<string, BimElement> = { "st-a": m.elements["st-a"]! };
    for (let i = 249999; i >= 0; i--) {
      const id = asElementId(String(i).padStart(6, "0"));
      elements[id] = { ...wall, id };
    }
    expect(plannedProgressCountsAt(elements, "2026-12-31").pendingElements).toBe(250000);
    const frame = plannedProgressAt(elements, "2027-02-01");
    const ids = frame.elementIds["in-progress"];
    expect(ids).toHaveLength(250000);
    expect([ids[0], ids.at(-1)]).toEqual(["000000", "249999"]);
  });

  it("resolves an element to its stage's state; an unstaged or undated element is not narrowed", () => {
    const m = staged();
    const at = plannedStateResolver(m.elements, "2027-02-01");
    expect(at(m.elements["W-11"]!)).toBe("in-progress");
    expect(at(m.elements["W-13"]!)).toBe("not-started");
    expect(at(m.elements["W-14"]!)).toBeNull();
    expect(at(m.elements["W-15"]!)).toBeNull();
  });

  it("refuses a day that is not a real calendar date, in plain words", () => {
    expect(() => plannedProgressAt(staged().elements, "2027-02-30")).toThrow(/not a date\. Write it as YYYY-MM-DD/);
  });

  it("draws playback at the phase of the latest stage started, else the earliest linked phase", () => {
    // No stage names a phase: the view keeps its own.
    expect(plannedPhaseAt(staged(), "2027-02-01")).toBeNull();
    let m = staged();
    m = commit(m, { type: "create_phase", phaseId: "ph-site", name: "Site work", after: "phase-existing" });
    m = commit(m, { type: "create_phase", phaseId: "ph-later", name: "Later building", after: "phase-new" });
    m = commit(m, { type: "edit_construction_stage", stageId: "st-a", phaseId: "ph-site" });
    m = commit(m, { type: "edit_construction_stage", stageId: "st-b", phaseId: "ph-later" });
    // The undated stage's phase never counts.
    m = commit(m, { type: "edit_construction_stage", stageId: "st-x", phaseId: "phase-existing" });
    expect(plannedPhaseAt(m, "2026-12-01")).toEqual({ id: "ph-site", name: "Site work" });
    expect(plannedPhaseAt(m, "2027-02-01")).toEqual({ id: "ph-site", name: "Site work" });
    expect(plannedPhaseAt(m, "2027-04-01")).toEqual({ id: "ph-later", name: "Later building" });
  });
});
