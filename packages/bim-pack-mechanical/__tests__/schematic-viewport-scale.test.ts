// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * A live schematic isn't drawn to a scale: it prints at its own size. Placing one
 * at 1:8 stored a viewport a eighth of what printed, anchored the printed frame
 * off where it was placed, and labelled it 1 1/2" = 1'-0". The size scripts and
 * the edit warning read must be the frame that prints, at every scale, and an
 * empty schematic must not print a 10 ft x 8 ft frame. Also: two top port tags
 * on one box ("In", "North") must not print as one phrase.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import {
  DEFAULT_SETTINGS,
  DEFAULT_SITE,
  SITE_ID,
  asElementId,
  asRevision,
  buildSheetSceneFor,
  diagramItemsOf,
  executeCommand,
  frameForViewport,
  sheetProof,
  sheetViewportOverhangs,
  storedViewportOverhangs,
  viewportFrameSize,
  withUpgradePolicy,
  type Command,
  type ModelState,
  type Viewport,
  type ViewElement,
} from "@permitzip/bim-kernel";

installFirstPartyAddOns();
const showcase = createShowcaseDemoModel("schematic-viewport-scale");

function run(model: ModelState, commands: readonly Command[]): ModelState {
  let m = model;
  for (const c of commands) {
    const res = withUpgradePolicy(() => true, () => executeCommand(m, c, { actorId: "test" }));
    if (!res.ok) throw new Error(`${c.type}: ${res.error.message}`);
    m = { ...res.model, revision: asRevision(m.revision + 1) };
  }
  return m;
}

function attempt(model: ModelState, command: Command) {
  return withUpgradePolicy(() => true, () => executeCommand(model, command, { actorId: "test" }));
}

const viewport = (m: ModelState, id: string) => m.elements[id] as Viewport;
const view = (m: ModelState, id: string) => m.elements[id] as ViewElement;
/** The view as a schematic of one typical floor's air side (a booster box with two top ports and four registers). */
const schematic = (viewId: string, scope = "A-BT"): Command => ({
  type: "create_view",
  viewId,
  name: `Schematic ${viewId}`,
  viewType: "detail",
  props: { diagram: { kind: "hvac_system_schematic", hints: { systemScope: scope, showControls: false } } },
});
const sheet = (sheetId: string, number: string): Command => ({ type: "create_sheet", sheetId, number, name: "SCHEMATIC SCALE TEST" });

describe("a live schematic on a sheet prints at its own size", () => {
  const base = run(showcase, [schematic("v-fit"), sheet("sh-fit", "T-901")]);
  const printed = viewportFrameSize(base, view(base, "v-fit"), 1);

  it("refuses a drawing scale in words that give the size it prints at", () => {
    expect(printed.x).toBeGreaterThan(100);
    for (const scale of [8, 12]) {
      const res = attempt(base, { type: "place_viewport", viewportId: "vp-fit", sheetId: "sh-fit", viewId: "v-fit", center: { x: 300, y: 200 }, scale });
      expect(res.ok).toBe(false);
      if (res.ok) continue;
      expect(res.error.message).toContain(`can't print at ${scale === 8 ? `1 1/2" = 1'-0"` : `1" = 1'-0"`}`);
      expect(res.error.message).toContain("It prints at its own size");
      expect(res.error.message).toContain("systemScope");
    }
    // The same answer at every scale: what it prints at doesn't depend on a scale it doesn't have.
    expect(viewportFrameSize(base, view(base, "v-fit"), 8)).toEqual(printed);
    expect(viewportFrameSize(base, view(base, "v-fit"), 12)).toEqual(printed);
  });

  it("stores the frame that prints, centred where it was placed, and the edit warning agrees with Print Proof", () => {
    const m = run(base, [{ type: "place_viewport", viewportId: "vp-fit", sheetId: "sh-fit", viewId: "v-fit", center: { x: 300, y: 200 }, scale: 1 }]);
    const vp = viewport(m, "vp-fit");
    expect(vp.scale).toBe(1);
    expect(vp.size).toEqual(printed);
    const frame = frameForViewport(m, vp, view(m, "v-fit"));
    expect(frame.size).toEqual(printed);
    expect(frame.center).toEqual({ x: 300, y: 200 });
    expect(storedViewportOverhangs(m, ["vp-fit"])).toEqual([]);
    expect(sheetViewportOverhangs(m, "sh-fit")).toEqual([]);

    // Moved past the bottom border, the warning an edit gets and Print Proof name the same frame.
    const low = run(m, [{ type: "move_viewport", viewportId: "vp-fit", center: { x: 300, y: 560 } }]);
    const stored = storedViewportOverhangs(low, ["vp-fit"]);
    const proof = sheetProof(low, "sh-fit", {}).findings.filter((f) => f.kind === "viewport_overhang");
    expect(stored).toHaveLength(1);
    expect(proof).toHaveLength(1);
    expect(proof[0]!.message).toBe(stored[0]!.message);
  });

  it("prints a viewport an older placement stored at 1:8 centred where it was placed, with no scale, and a move repairs it", () => {
    const placed = run(base, [{ type: "place_viewport", viewportId: "vp-fit", sheetId: "sh-fit", viewId: "v-fit", center: { x: 300, y: 200 } }]);
    const vp = viewport(placed, "vp-fit");
    // What place_viewport stored before a diagram refused a scale: the size divided by 8.
    const legacy: ModelState = { ...placed, elements: { ...placed.elements, [vp.id]: { ...vp, scale: 8, size: { x: vp.size.x / 8, y: vp.size.y / 8 } } } };
    const frame = frameForViewport(legacy, viewport(legacy, "vp-fit"), view(legacy, "v-fit"));
    expect(frame.size).toEqual(printed);
    expect(frame.center.x).toBeCloseTo(300, 6);
    expect(frame.center.y).toBeCloseTo(200, 6);
    expect(storedViewportOverhangs(legacy, ["vp-fit"])).toEqual([]);
    const texts = buildSheetSceneFor(legacy, "sh-fit", { projectName: "" }).primitives.flatMap((p) => (p.kind === "text" ? [p.text] : []));
    expect(texts).toContain("SCALE: NONE");
    expect(texts.some((t) => t.startsWith("SCALE: ") && t.includes("="))).toBe(false);

    const moved = run(legacy, [{ type: "move_viewport", viewportId: "vp-fit", center: { x: 320, y: 220 } }]);
    expect(viewport(moved, "vp-fit")).toMatchObject({ scale: 1, size: printed, center: { x: 320, y: 220 } });
    expect(frameForViewport(moved, viewport(moved, "vp-fit"), view(moved, "v-fit")).center).toEqual({ x: 320, y: 220 });
  });

  it("keeps a placed plan's scale: a drawing that is to scale still sizes by it", () => {
    const plan = view(showcase, "view-plan-l1");
    const at48 = viewportFrameSize(showcase, plan, 48);
    const at96 = viewportFrameSize(showcase, plan, 96);
    expect(at96.x).toBeCloseTo(at48.x / 2, 0);
    expect(at96.y).toBeCloseTo(at48.y / 2, 0);
  });
});

describe("a schematic with nothing to draw yet", () => {
  const empty: ModelState = {
    modelId: "empty-schematic",
    revision: asRevision(0),
    elements: { [SITE_ID]: { ...DEFAULT_SITE, id: asElementId(SITE_ID), version: 1, authoredRev: {} } },
    connections: [],
    settings: DEFAULT_SETTINGS,
  };

  it("prints a 4 in x 2 in frame, not a 10 ft x 8 ft one", () => {
    const m = run(empty, [schematic("v-empty", "all"), sheet("sh-empty", "T-902"), { type: "place_viewport", viewportId: "vp-empty", sheetId: "sh-empty", viewId: "v-empty", center: { x: 200, y: 150 } }]);
    expect(diagramItemsOf(m.elements, view(m, "v-empty"), "imperial")).toEqual([]);
    expect(viewportFrameSize(m, view(m, "v-empty"), 1)).toEqual({ x: 101.6, y: 50.8 });
    expect(viewport(m, "vp-empty").size).toEqual({ x: 101.6, y: 50.8 });
    expect(sheetProof(m, "sh-empty", {}).findings.filter((f) => f.kind === "viewport_overhang")).toEqual([]);
  });
});

describe("hvac_system_schematic port tags", () => {
  it("prints a box's two top port tags apart, not as one phrase, and the sheet proofs clean", () => {
    const m = run(showcase, [schematic("v-tags"), sheet("sh-tags", "T-903"), { type: "place_viewport", viewportId: "vp-tags", sheetId: "sh-tags", viewId: "v-tags", center: { x: 250, y: 200 } }]);
    const items = diagramItemsOf(m.elements, view(m, "v-tags"), "imperial");
    const tag = (text: string) => items.find((i) => i.shape === "text" && i.note?.paragraphs[0]?.runs[0]?.text === text);
    const inTag = tag("In");
    const northTag = tag("North");
    expect(inTag && northTag).toBeTruthy();
    // Same row; "In" ends left of its stub and "North" starts right of its own, with clear paper between.
    expect(inTag!.points[0]!.y).toBe(northTag!.points[0]!.y);
    const inRight = inTag!.points[0]!.x + (inTag!.note!.box.width ?? 0);
    expect(northTag!.points[0]!.x - inRight).toBeGreaterThan(5);
    const proof = sheetProof(m, "sh-tags", {});
    expect(proof.findings.filter((f) => f.kind === "collision" || f.kind === "tight")).toEqual([]);
  });

  it("leaves Showcase M-202's schematics as they print", () => {
    const proof = sheetProof(showcase, "sheet-m202", { projectName: "MutinyBIM Showcase" });
    expect(proof.findings).toEqual([]);
    // The air-side view includes the DDC, room sensor, RTU-1's wired points and four return branches.
    const vp = viewport(showcase, "vp-diag-hvac-system");
    expect(vp.size).toEqual({ x: 514.9, y: 494.972 });
    expect(vp.size).toEqual(frameForViewport(showcase, vp, view(showcase, vp.viewId)).size);
  });
});

describe("Showcase M-213", () => {
  it("places two typical-floor schematics from the size they print at, inside the border, with a clean proof", () => {
    for (const [vpId, viewId] of [["vp-m213-unit-a-schematic", "view-m213-unit-a-schematic"], ["vp-m213-unit-b-schematic", "view-m213-unit-b-schematic"]] as const) {
      const vp = viewport(showcase, vpId);
      expect(vp.scale).toBe(1);
      expect(vp.size).toEqual(frameForViewport(showcase, vp, view(showcase, viewId)).size);
    }
    expect(sheetProof(showcase, "sheet-m213-schematic-fit", { projectName: "MutinyBIM Showcase" }).findings).toEqual([]);
  });
});
