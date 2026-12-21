/**
 * @jest-environment node
 *
 * 4D playback in the live model: with a playback date, work whose
 * construction stage is planned to start later is not drawn, work under way
 * draws halftone, and work due by then draws as usual. Elements in no dated
 * stage are not narrowed. The open view's own switches still apply. Without
 * a date nothing changes.
 *
 * Fails on the old viewer: the live model ignored the date and drew every
 * stage's work on every day.
 *
 * Stages linked to a phase: the live model is drawn at the phase of the
 * latest stage started by the date, so work in a later phase than the view's
 * can appear as its stage starts, and work removed in a later phase still
 * shows while its earlier stage runs. Fails on the first playback build: the
 * view's own phase hid every stage in a later phase, so playback changed
 * nothing on screen while the bar counted hidden work (seen in the Showcase).
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import type { BimElement, ModelState, ViewElement } from "@permitzip/bim-kernel";
import { twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";
import { liveDisplayOf } from "../src/live-display";

installFirstPartyAddOns();

function model(): ModelState {
  const m = twoLevels("live-4d");
  const wall = (id: string, y: number) => m.ok({ type: "create_element", elementId: id, kind: "wall", levelId: "L1", size: { thicknessMm: 200 }, placement: { kind: "line", start: { x: 0, y }, end: { x: 6000, y } } });
  wall("w-shell", 0);
  wall("w-enclosure", 3000);
  wall("w-unstaged", 6000);
  m.ok({ type: "add_construction_stage", stageId: "st-shell", name: "Shell", plannedStart: "2027-03-01", plannedFinish: "2027-04-15" });
  m.ok({ type: "add_construction_stage", stageId: "st-enclosure", name: "Enclosure", plannedStart: "2027-04-15", plannedFinish: "2027-06-01" });
  m.ok({ type: "set_construction_stage", elementIds: ["w-shell"], stageId: "st-shell" });
  m.ok({ type: "set_construction_stage", elementIds: ["w-enclosure"], stageId: "st-enclosure" });
  return m.head as ModelState;
}

function el(m: ModelState, id: string): BimElement {
  const found = m.elements[id];
  if (!found) throw new Error(`no ${id}`);
  return found;
}

/** Phased like the Showcase: site work in an early phase (removed in New construction), a later phase after it. */
function phased(): ModelState {
  const m = twoLevels("live-4d-phased");
  const wall = (id: string, y: number) => m.ok({ type: "create_element", elementId: id, kind: "wall", levelId: "L1", size: { thicknessMm: 200 }, placement: { kind: "line", start: { x: 0, y }, end: { x: 6000, y } } });
  m.ok({ type: "create_phase", phaseId: "ph-site", name: "Site work", after: "phase-existing" });
  m.ok({ type: "create_phase", phaseId: "ph-later", name: "Later building", after: "phase-new" });
  wall("w-fence", 0);
  wall("w-unstaged", 3000);
  wall("w-later", 6000);
  m.ok({ type: "set_element_phases", ids: ["w-fence"], phaseCreated: "ph-site", phaseDemolished: "phase-new" });
  m.ok({ type: "set_element_phases", ids: ["w-unstaged"], phaseCreated: "phase-new" });
  m.ok({ type: "set_element_phases", ids: ["w-later"], phaseCreated: "ph-later" });
  m.ok({ type: "add_construction_stage", stageId: "st-site", name: "Site", phaseId: "ph-site", plannedStart: "2027-01-04", plannedFinish: "2027-02-26" });
  m.ok({ type: "add_construction_stage", stageId: "st-later", name: "Later", phaseId: "ph-later", plannedStart: "2027-05-03", plannedFinish: "2027-08-27" });
  m.ok({ type: "set_construction_stage", elementIds: ["w-fence"], stageId: "st-site" });
  m.ok({ type: "set_construction_stage", elementIds: ["w-later"], stageId: "st-later" });
  return m.head as ModelState;
}

const SHOW = { visible: true, halftone: false, dashed: false };
const TONE = { visible: true, halftone: true, dashed: false };
const HIDE = { visible: false, halftone: false, dashed: false };

describe("live 4D playback: the 3D model follows the planned date", () => {
  it("hides work not yet started and tones work under way", () => {
    const m = model();
    const resolve = liveDisplayOf(m, { plannedDate: "2027-03-10" }, null);
    expect(resolve?.(el(m, "w-shell"))).toEqual(TONE);
    expect(resolve?.(el(m, "w-enclosure"))).toEqual(HIDE);
    expect(resolve?.(el(m, "w-unstaged"))).toEqual(SHOW);
  });

  it("draws everything due by the date as usual", () => {
    const m = model();
    const resolve = liveDisplayOf(m, { plannedDate: "2027-06-01" }, null);
    for (const id of ["w-shell", "w-enclosure", "w-unstaged"]) expect(resolve?.(el(m, id))).toEqual(SHOW);
  });

  it("before the first start, only unstaged work shows", () => {
    const m = model();
    const resolve = liveDisplayOf(m, { plannedDate: "2027-01-01" }, null);
    expect(["w-shell", "w-enclosure", "w-unstaged"].map((id) => resolve?.(el(m, id)).visible)).toEqual([false, false, true]);
  });

  it("the open view's switches still hide a category on the playback date", () => {
    const m = model();
    const view: Pick<ViewElement, "props"> = { props: { hiddenCategories: ["walls"] } };
    expect(liveDisplayOf(m, { plannedDate: "2027-06-01" }, view)?.(el(m, "w-shell")).visible).toBe(false);
  });

  it("without a date, or with a date that is not a day, nothing is narrowed", () => {
    const m = model();
    expect(liveDisplayOf(m, null, null)).toBeNull();
    const notADay = liveDisplayOf(m, { plannedDate: "soon" }, null);
    for (const id of ["w-shell", "w-enclosure", "w-unstaged"]) expect(notADay?.(el(m, id))).toEqual(SHOW);
  });

  it("keeps the view phase unless opted in and restores it when playback ends", () => {
    const m = phased();
    const before = JSON.stringify(m);
    const later = el(m, "w-later");
    const day = { plannedDate: "2027-06-01" };
    expect(liveDisplayOf(m, day, null)?.(later).visible).toBe(false);
    expect(liveDisplayOf(m, { ...day, followPlannedPhase: true }, null)?.(later)).toEqual(TONE);
    for (const plannedDate of [undefined, "", "2027-02-29"]) {
      expect(liveDisplayOf(m, { plannedDate, followPlannedPhase: true }, null)?.(later).visible).toBe(false);
    }
    expect(JSON.stringify(m)).toBe(before);
  });

  it("work in a later phase than the view's appears as its stage starts", () => {
    const m = phased();
    // The view shows New construction (the active phase): without playback the later wall is not built yet.
    expect(liveDisplayOf(m, {}, null)?.(el(m, "w-later")).visible).toBe(false);
    const under = liveDisplayOf(m, { followPlannedPhase: true, plannedDate: "2027-06-01" }, null);
    expect(under?.(el(m, "w-later"))).toEqual(TONE);
    // Earlier work still shows, drawn as the phase filter draws existing work.
    expect(under?.(el(m, "w-unstaged")).visible).toBe(true);
    expect(liveDisplayOf(m, { followPlannedPhase: true, plannedDate: "2027-08-27" }, null)?.(el(m, "w-later"))).toEqual(SHOW);
  });

  it("work removed in a later phase shows while its earlier stage runs", () => {
    const m = phased();
    const early = liveDisplayOf(m, { followPlannedPhase: true, plannedDate: "2027-01-11" }, null);
    expect(early?.(el(m, "w-fence"))).toEqual(TONE);
    // New construction work has not started on that day.
    expect(early?.(el(m, "w-unstaged")).visible).toBe(false);
    expect(early?.(el(m, "w-later")).visible).toBe(false);
    // Once the later stage is under way, the site wall is gone, as its phases say.
    expect(liveDisplayOf(m, { followPlannedPhase: true, plannedDate: "2027-06-01" }, null)?.(el(m, "w-fence")).visible).toBe(false);
  });
});
