/**
 * @jest-environment node
 *
 * Showcase P-107 (#1253): a water closet's 3" PVC waste on a closet bend.
 * WC-1A's 16 in. level leg is refused on the system's long sweeps and routes
 * with a closet bend named for the drop-to-level turn; WC-1B shows the 22 in.
 * leg two long sweeps need.
 */
import { planCommit, storedViewportOverhangs, validateModel, type Command, type ModelState, type RunFitting } from "@permitzip/bim-kernel";
import { createShowcaseDemoModel } from "../src/seed";
import { CLOSET_BEND_GROUP, CLOSET_BEND_LEG_IN, CLOSET_BEND_RUN, CLOSET_BEND_RUN_LONG, CLOSET_BEND_SHEET, CLOSET_BEND_SYSTEM, CLOSET_BEND_VIEW, CLOSET_BEND_VIEWPORT, CLOSET_BEND_WC } from "../src/seed/showcase-closet-bend";

describe("Showcase P-107: a water closet's waste on a closet bend (#1253)", () => {
  let m: ModelState;
  beforeAll(() => {
    m = createShowcaseDemoModel();
  });
  const elbowsOf = (prefix: string): string[] =>
    Object.values(m.elements)
      .filter((el): el is RunFitting => el.kind === "run_fitting" && el.id.startsWith(`${prefix}-f`) && el.fittingType === "elbow")
      .map((f) => f.family ?? "")
      .sort();

  it("WC-1A turns down into a closet bend; its level turns keep the long sweep", () => {
    expect(elbowsOf(CLOSET_BEND_RUN)).toEqual(["dwv.closet_bend", "dwv.quarter_bend_long_sweep", "dwv.quarter_bend_long_sweep"]);
    const first = Object.values(m.elements).find((el) => el.kind === "run_segment" && el.id === `${CLOSET_BEND_RUN}-s1`);
    expect(first?.kind === "run_segment" && first.links.start?.elementId).toBe(CLOSET_BEND_WC);
  });

  it("WC-1B is on the system's long sweeps", () => {
    expect(elbowsOf(CLOSET_BEND_RUN_LONG)).toEqual(["dwv.quarter_bend_long_sweep", "dwv.quarter_bend_long_sweep", "dwv.quarter_bend_long_sweep"]);
  });

  it("the same 16 in. leg on the long sweeps is refused, naming the family and the shorter one that fits", () => {
    const run = m.elements[`${CLOSET_BEND_RUN}-s1`];
    if (run?.kind !== "run_segment") throw new Error("WC-1A waste");
    const retry: Command = {
      type: "route_run", idPrefix: "p107-retry", levelId: "L1", domain: "pipe", size: run.size, elevationMm: Math.round(-2 * 304.8),
      system: { id: CLOSET_BEND_SYSTEM, kind: "sanitary", name: "Closet bend demo" },
      from: { kind: "part", partId: "p107-wc-1b", connectorId: "waste" },
      points: [{ x: 315_000 + Math.round(7 * 304.8) - 150, y: 250_000 - Math.round(CLOSET_BEND_LEG_IN * 25.4) }, { x: 315_000 + Math.round(11 * 304.8), y: 250_000 - Math.round(CLOSET_BEND_LEG_IN * 25.4) }],
    };
    // WC-1B's waste is taken: route the retry on a copy without it.
    const without: ModelState = { ...m, elements: Object.fromEntries(Object.entries(m.elements).filter(([id]) => !id.startsWith(`${CLOSET_BEND_RUN_LONG}-`))) };
    const p1b = without.elements["p107-wc-1b"];
    const freed: ModelState = p1b?.kind === "part" ? { ...without, elements: { ...without.elements, "p107-wc-1b": { ...p1b, links: {} } } } : without;
    const d = planCommit(freed, [], { idempotencyKey: "p107-retry", baseRevision: freed.revision, actor: { id: "priya", name: "Priya", kind: "human" }, command: retry }, () => "2026-12-17T00:00:00.000Z");
    expect(d.ok).toBe(false);
    if (d.ok) return;
    expect(d.error.message).toBe(
      `Leg 2 is 1'-4" long, but the two elbows there need 1'-8 13/16" (1/4 bend, long sweep). Move the point or pick a shorter fitting: fittings: { drain_turn_vh: { family: "dwv.quarter_bend_short_sweep" } } (1/4 bend, short sweep) leaves room.`,
    );
  });

  it("is on sheet P-107 in its own view, inside the drawing area and hidden everywhere else", () => {
    expect(m.elements[CLOSET_BEND_SHEET]).toMatchObject({ kind: "sheet", number: "P-107" });
    expect(m.elements[CLOSET_BEND_VIEWPORT]).toMatchObject({ kind: "viewport", sheetId: CLOSET_BEND_SHEET, viewId: CLOSET_BEND_VIEW });
    expect(storedViewportOverhangs(m, [CLOSET_BEND_VIEWPORT, `${CLOSET_BEND_VIEWPORT}-wc-1a`])).toEqual([]);
    for (const id of ["view-plumb-riser-dwv", "view-plumb-iso"]) {
      const view = m.elements[id];
      expect(view?.kind === "view" && view.props?.diagram?.hints?.hidden).toContain(CLOSET_BEND_SYSTEM);
    }
    const pieces = Object.values(m.elements).filter((el) => (el.kind === "run_segment" || el.kind === "run_fitting") && el.systemId === CLOSET_BEND_SYSTEM);
    expect(pieces.length).toBeGreaterThanOrEqual(8);
    for (const el of pieces) expect("groupId" in el && el.groupId).toBe(CLOSET_BEND_GROUP);
  });

  it("leaves no finding on its own pieces", () => {
    const ids = new Set(Object.values(m.elements).filter((el) => el.id.startsWith("p107-")).map((el) => el.id as string));
    expect(validateModel(m).filter((issue) => issue.elementIds.some((id) => ids.has(id)))).toEqual([]);
  });
});
