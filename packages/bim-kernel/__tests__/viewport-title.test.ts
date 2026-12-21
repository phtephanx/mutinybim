/**
 * @jest-environment node
 *
 * A sheet viewport prints a whole title type. Absent means the usual title
 * (number, name, scale, and the underline). `none` prints no title. An older
 * peer that does not advertise `documents:viewport_title` still accepts a
 * title move.
 */
import {
  DEFAULT_SETTINGS,
  VIEWPORT_TITLE_FEATURE,
  buildSheetSceneFor,
  executeCommand,
  frameForViewport,
  layoutSheet,
  sheetDrawingArea,
  sheetViewportOverhangs,
  viewTitleBubbleCenter,
  toDocumentRecord,
  viewportHasTitle,
  viewportTitleLayout,
  withUpgradePolicy,
  type Command,
  type ModelState,
  type Revision,
  type Viewport,
  type ViewportTitle,
} from "../src";

function run(cmds: readonly Command[], allow: (feature: string) => boolean): ModelState {
  return withUpgradePolicy(allow, () => {
    let m: ModelState = { modelId: "vp-title", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
    for (const cmd of cmds) {
      const r = executeCommand(m, cmd);
      if (!r.ok) throw new Error(`${cmd.type} failed: ${r.error.message}`);
      m = { ...r.model, revision: (m.revision + 1) as Revision };
    }
    return m;
  });
}

const placed: Command[] = [
  { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 },
  { type: "create_view", viewId: "v-1", name: "Level 1 Plan", viewType: "floor_plan", props: { level: "Level 1", scale: 48 } },
  { type: "create_sheet", sheetId: "sh-1", number: "A-101", name: "Floor Plan" },
  { type: "place_viewport", viewportId: "vp-1", sheetId: "sh-1", viewId: "v-1", center: { x: 300, y: 250 } },
];

function sheetTexts(model: ModelState, sheetId = "sh-1"): string[] {
  return buildSheetSceneFor(model, sheetId, { projectName: "P" }).primitives.flatMap((p) => (p.kind === "text" ? [p.text] : []));
}

function wideLines(model: ModelState, sheetId = "sh-1"): number {
  return buildSheetSceneFor(model, sheetId, { projectName: "P" }).primitives.filter((p) => p.kind === "line" && p.pen === "wide").length;
}

function withTitle(title: ViewportTitle): ModelState {
  return run([...placed, { type: "set_viewport_title", viewportId: "vp-1", title }], () => true);
}

describe("viewport title types", () => {
  const base = run(placed, () => true);
  const usualLines = wideLines(base);

  it("keeps the title and its pick area inside the sheet when a fitted plan's empty margin extends past the left edge", () => {
    const model = run([
      placed[0]!,
      {
        type: "add_architecture", levelId: "L1", openings: [], rooms: [], casework: [],
        walls: [{ wallId: "w", start: { x: 0, y: 0 }, end: { x: 15000, y: 4800 }, heightMm: 3000, thicknessMm: 150 }],
      },
      { type: "create_view", viewId: "v-1", name: "Assembly plan", viewType: "floor_plan", props: { level: "Level 1", scale: 24 } },
      placed[2]!,
      { type: "place_viewport", viewportId: "vp-1", sheetId: "sh-1", viewId: "v-1", center: { x: 400, y: 250 } },
    ], () => true);
    const vp = model.elements["vp-1"];
    const sheet = model.elements["sh-1"];
    const view = model.elements["v-1"];
    if (vp?.kind !== "viewport" || view?.kind !== "view" || sheet?.kind !== "sheet") throw new Error("Missing placed view");
    const frame = frameForViewport(model, vp, view);
    const left = frame.center.x - frame.size.x / 2;
    // A 625 mm wall fits. The extra 127 mm on both ends of the fitted crop does not.
    expect(left).toBeCloseTo(-39.5);
    expect(sheetViewportOverhangs(model, sheet.id)).toHaveLength(1);
    const layout = viewportTitleLayout(frame, vp, view.name, false);
    const edge = sheetDrawingArea(sheet).min.x;
    expect(layout.left).toBeCloseTo(edge);
    expect(layout.titleOffsetMm).toEqual({ x: edge - left, y: 0 });
    expect(layout.hitRect.x).toBeGreaterThan(12.7);
    expect(viewTitleBubbleCenter(frame)).toEqual(viewportTitleLayout(frame, vp, view.name, true).bubbleCenter);
    const scene = buildSheetSceneFor(model, sheet.id, { projectName: "P" });
    expect(scene.primitives).toContainEqual(expect.objectContaining({
      kind: "text", text: "1  ASSEMBLY PLAN", at: { x: layout.textX, y: layout.titleY },
    }));
    expect(layout.northArrowCenter.x).toBeCloseTo(layout.ruleEndX + 14);
    expect(scene.primitives.some(p => p.kind === "text" && p.text === "N" && p.at.x === layout.northArrowCenter.x)).toBe(true);

    // Explicit offsets stay relative to the actual frame, including after a manual move.
    const moved = viewportTitleLayout(frame, { titleOffsetMm: { x: 100, y: -9 }, northArrowOffsetMm: { x: 3, y: 5 } }, view.name, false);
    expect(moved.titleOffsetMm).toEqual({ x: 100, y: -9 });
    expect(moved.left).toBeCloseTo(left + 100);
    expect(moved.titleY).toBeCloseTo(layout.titleY - 9);
    expect(moved.northArrowCenter.x).toBeCloseTo(moved.ruleEndX + 14 + 3);
    expect(moved.northArrowCenter.y).toBeCloseTo(moved.titleY + 7 + 5);
    expect(viewportTitleLayout(frame, { titleOffsetMm: { x: 0, y: 0 } }, view.name, false).left).toBeCloseTo(left);
  });

  it("prints the usual title until one is chosen", () => {
    const open = sheetTexts(base);
    expect(open.some((t) => t.includes("LEVEL 1 PLAN"))).toBe(true);
    expect(open.some((t) => t.startsWith("SCALE:"))).toBe(true);
    expect(open).toContain("1  LEVEL 1 PLAN");

    const noScale = sheetTexts(withTitle("no_scale"));
    expect(noScale.some((t) => t.includes("LEVEL 1 PLAN"))).toBe(true);
    expect(noScale.some((t) => t.startsWith("SCALE:"))).toBe(false);
    expect(wideLines(withTitle("no_scale"))).toBe(usualLines);

    const noLine = sheetTexts(withTitle("no_line"));
    expect(noLine).toContain("1  LEVEL 1 PLAN");
    expect(noLine.some((t) => t.startsWith("SCALE:"))).toBe(true);
    expect(wideLines(withTitle("no_line"))).toBe(usualLines - 1);

    const numberOnly = sheetTexts(withTitle("number_only"));
    expect(numberOnly.some((t) => t.includes("LEVEL 1 PLAN"))).toBe(false);
    expect(numberOnly.some((t) => t.startsWith("SCALE:"))).toBe(false);
    expect(numberOnly).toContain("1");
    expect(wideLines(withTitle("number_only"))).toBe(usualLines);

    const none = withTitle("none");
    const vp = none.elements["vp-1"];
    if (vp?.kind !== "viewport") throw new Error("expected viewport");
    expect(vp.title).toBe("none");
    expect(viewportHasTitle(vp.title)).toBe(false);
    expect(toDocumentRecord(vp)).toMatchObject({ title: "none" });
    const hidden = sheetTexts(none);
    expect(hidden.some((t) => t.includes("LEVEL 1 PLAN"))).toBe(false);
    expect(hidden.some((t) => t.startsWith("SCALE:"))).toBe(false);
    expect(hidden).not.toContain("1");
    expect(hidden).not.toContain("1  LEVEL 1 PLAN");
    expect(wideLines(none)).toBe(usualLines - 1);
  });

  it("supports title on place_viewport, restores it on undo, and refuses on older peers", () => {
    const placedNone = run(
      [
        { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 },
        { type: "create_view", viewId: "v-1", name: "Level 1 Plan", viewType: "floor_plan", props: { level: "Level 1", scale: 48 } },
        { type: "create_sheet", sheetId: "sh-1", number: "A-101", name: "Floor Plan" },
        { type: "place_viewport", viewportId: "vp-1", sheetId: "sh-1", viewId: "v-1", center: { x: 300, y: 250 }, title: "none" },
      ],
      () => true,
    );
    const vp0 = placedNone.elements["vp-1"] as Viewport;
    expect(vp0.title).toBe("none");
    const beforeRecord = toDocumentRecord(vp0);
    expect(beforeRecord).toMatchObject({ kind: "viewport", title: "none" });

    const changed = withUpgradePolicy(
      () => true,
      () => executeCommand(placedNone, { type: "set_viewport_title", viewportId: "vp-1", title: "no_scale" }),
    );
    expect(changed.ok).toBe(true);
    if (!changed.ok) return;
    const vp1 = changed.model.elements["vp-1"] as Viewport;
    expect(vp1.title).toBe("no_scale");

    const undone = withUpgradePolicy(
      () => true,
      () =>
        executeCommand(changed.model, {
          type: "restore_document_elements",
          items: [{ elementId: "vp-1", before: beforeRecord, expectedVersion: vp1.version }],
        }),
    );
    expect(undone.ok).toBe(true);
    if (!undone.ok) return;
    expect((undone.model.elements["vp-1"] as Viewport).title).toBe("none");

    const placeRefused = withUpgradePolicy(
      () => false,
      () =>
        executeCommand(
          run(placed.slice(0, 3), () => true),
          { type: "place_viewport", viewportId: "vp-1", sheetId: "sh-1", viewId: "v-1", center: { x: 300, y: 250 }, title: "none" },
        ),
    );
    expect(placeRefused.ok).toBe(false);
    if (!placeRefused.ok) expect(placeRefused.error.message).toMatch(/Viewport titles/);
  });

  it("refuses a title type on an older peer and still moves the title", () => {
    const refused = withUpgradePolicy(
      () => false,
      () => executeCommand(base, { type: "set_viewport_title", viewportId: "vp-1", title: "none" }),
    );
    expect(refused.ok).toBe(false);
    if (refused.ok) return;
    expect(refused.error.message).toMatch(/Viewport titles/);

    const moved = withUpgradePolicy(
      (feature) => feature !== VIEWPORT_TITLE_FEATURE,
      () => executeCommand(base, { type: "set_viewport_title", viewportId: "vp-1", titleOffsetMm: { x: 10, y: 4 } }),
    );
    expect(moved.ok).toBe(true);
    if (!moved.ok) return;
    const vp = moved.model.elements["vp-1"];
    if (vp?.kind !== "viewport") throw new Error("expected viewport");
    expect(vp.titleOffsetMm).toEqual({ x: 10, y: 4 });
    expect(vp.title).toBeUndefined();
  });

  it("handles back-referenced viewports consistently in both drawing and viewportTitleLayout", () => {
    const longName = "Enlarged Restroom Core Mechanical and Plumbing Floor Plan";
    const m0 = run(
      [
        { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 },
        { type: "create_view", viewId: "v-parent", name: "Level 1 Overall", viewType: "floor_plan", props: { level: "Level 1", scale: 96 } },
        { type: "create_view", viewId: "v-enlarged", name: longName, viewType: "floor_plan", props: { level: "Level 1", scale: 24 } },
        { type: "create_sheet", sheetId: "sh-1", number: "A-101", name: "Overall" },
        { type: "create_sheet", sheetId: "sh-2", number: "A-401", name: "Enlarged" },
        { type: "place_viewport", viewportId: "vp-parent", sheetId: "sh-1", viewId: "v-parent", center: { x: 300, y: 250 } },
        { type: "place_viewport", viewportId: "vp-enlarged", sheetId: "sh-2", viewId: "v-enlarged", center: { x: 300, y: 250 } },
        {
          type: "add_drawing_item",
          itemId: "callout-1",
          ownerId: "v-parent",
          shape: "callout",
          points: [
            { x: 0, y: 0 },
            { x: 3000, y: 3000 },
            { x: 3500, y: 3500 },
          ],
          callout: { viewId: "v-enlarged" },
        },
      ],
      () => true,
    );

    const vpWithLine = m0.elements["vp-enlarged"] as Viewport;
    const viewEnlarged = m0.elements["v-enlarged"];
    if (viewEnlarged?.kind !== "view") throw new Error("expected view");
    const frame = frameForViewport(m0, vpWithLine, viewEnlarged);
    const fullLayout = viewportTitleLayout(frame, vpWithLine, longName, true);

    const rNum = withUpgradePolicy(() => true, () => executeCommand(m0, { type: "set_viewport_title", viewportId: "vp-enlarged", title: "number_only" }));
    if (!rNum.ok) throw new Error(rNum.error.message);
    const vpNum = rNum.model.elements["vp-enlarged"] as Viewport;
    const numLayout = viewportTitleLayout(frame, vpNum, longName, true);
    // Single source of truth: viewportTitleLayout drops the hidden long view name from ruleEndX.
    expect(numLayout.ruleEndX).toBeLessThan(fullLayout.ruleEndX);
    // And the drawn wide title underline matches viewportTitleLayout exactly.
    const drawnRule = buildSheetSceneFor(rNum.model, "sh-2", { projectName: "P" }).primitives.find(
      (p) => p.kind === "line" && p.pen === "wide" && Math.abs(p.a.y - numLayout.ruleY) < 0.01,
    );
    expect(drawnRule).toBeDefined();
    if (drawnRule?.kind === "line") {
      expect(drawnRule.a.x).toBeCloseTo(numLayout.ruleStartX, 3);
      expect(drawnRule.b.x).toBeCloseTo(numLayout.ruleEndX, 3);
    }
    const numTexts = sheetTexts(rNum.model, "sh-2");
    expect(numTexts).toContain("1");
    expect(numTexts).toContain("A-101");
    expect(numTexts.some((t) => t.includes("ENLARGED RESTROOM"))).toBe(false);

    const rNone = withUpgradePolicy(() => true, () => executeCommand(m0, { type: "set_viewport_title", viewportId: "vp-enlarged", title: "none" }));
    if (!rNone.ok) throw new Error(rNone.error.message);
    const noneTexts = sheetTexts(rNone.model, "sh-2");
    expect(noneTexts).not.toContain("A-101");
    expect(noneTexts.some((t) => t.includes("ENLARGED RESTROOM"))).toBe(false);
    expect(noneTexts.some((t) => t.startsWith("SCALE:"))).toBe(false);
  });

  it("reserves no title band in layoutSheet when a viewport has title: none", () => {
    // ANSI B drawing area height = 279.4 - 25.4 - 12 = 242 mm.
    // A 232 mm tall frame fits at scale 48 with no title (232 <= 242),
    // but exceeds 242 mm once the 16 mm title band is added (232 + 16 = 248 > 242).
    const baseModel = run(
      [
        { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 },
        {
          type: "create_view",
          viewId: "v-tall",
          name: "Tall Plan",
          viewType: "floor_plan",
          crop: { min: { x: 0, y: 0 }, max: { x: 200 * 48, y: 232 * 48 } },
          props: { level: "Level 1", scale: 48, cropView: true },
        },
        { type: "create_sheet", sheetId: "sh-b", number: "A-101", name: "Small Sheet", titleBlock: "ansi_b_mutinybim" },
        { type: "place_viewport", viewportId: "vp-tall", sheetId: "sh-b", viewId: "v-tall", center: { x: 180, y: 140 }, scale: 48 },
      ],
      () => true,
    );

    const withTitleLayout = layoutSheet(baseModel, "sh-b", { mode: "pack", fitScales: true });
    expect(withTitleLayout.moves[0]?.scale).toBe(64);

    const noTitleRes = withUpgradePolicy(
      () => true,
      () => executeCommand(baseModel, { type: "set_viewport_title", viewportId: "vp-tall", title: "none" }),
    );
    if (!noTitleRes.ok) throw new Error(noTitleRes.error.message);

    const noTitleLayout = layoutSheet(noTitleRes.model, "sh-b", { mode: "pack", fitScales: true });
    expect(noTitleLayout.moves[0]?.scale).toBeUndefined();
    expect(noTitleLayout.unplaced).toEqual([]);
  });
});
