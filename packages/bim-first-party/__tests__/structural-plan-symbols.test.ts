/**
 * @jest-environment node
 *
 * Structural plan symbols placed as drawing items: they place on a plan view and
 * a detail view with no model element behind them, move, turn, change their
 * note, delete and undo (redo re-sends the command), survive save and reopen,
 * print their words on the sheet, and Showcase S-525 holds a slab-linked
 * and a manual composite-deck symbol, a bare deck and a two-leader note.
 */
import { buildSheetSceneFor, canonicalJson, captureDetailAssembly, detailAssemblyCommands, detailAssemblyDefProblems, detailAssemblyPreview, detailComponent, shapedComponent, sceneToSvg, sheetProof, type DrawingItem, type ModelState } from "@permitzip/bim-kernel";
import { REBAR_MARK_LENGTH, DECK_BARE_SYMBOL, DECK_COMPOSITE_SYMBOL, NEGATIVE_MOMENT_SYMBOL, planNoteOf, planSymbolLinkState } from "@permitzip/bim-pack-structural";
import { createShowcaseDemoModel, showcaseInUnits } from "../src/seed/showcase";
import { PLAN_SYMBOLS_SHEET, PLAN_SYMBOL_IDS, PLAN_SYMBOL_SLABS } from "../src/seed/showcase-plan-symbols";
import { installFirstPartyAddOns } from "../src";
import { Log, twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";

installFirstPartyAddOns();

const item = (m: { head: ModelState }, id: string): DrawingItem | undefined => m.head.elements[id] as unknown as DrawingItem | undefined;

function withViews(): Log {
  const m = twoLevels("plan-symbols");
  m.ok({ type: "create_view", viewId: "plan", name: "Roof plan", viewType: "floor_plan", props: { level: "Level 1", scale: 48, discipline: "structure" } });
  m.ok({ type: "create_view", viewId: "dtl", name: "Deck detail", viewType: "detail", props: { scale: 24, discipline: "structure" } });
  return m;
}
const place = (id: string, symbolId: string, owner = "plan", options: Record<string, string | number | boolean> = {}) => ({ type: "add_drawing_item", itemId: id, ownerId: owner, shape: "component", points: [{ x: 1000, y: 2000 }], component: { symbolId, options: { viewScale: owner === "plan" ? 48 : 24, ...options } } }) as never;

it("keeps links to this model out of reusable details, preserving manual text and rejecting stale inline definitions", () => {
  const m = withViews();
  const opts = { id: "deck", name: "Deck", discipline: "structure", category: "Framing" };
  const options = { linkedSlab: "original-slab", note: "VERIFY DECK" };
  m.ok(place("linked", DECK_COMPOSITE_SYMBOL, "dtl", options));
  m.ok(place("manual", DECK_COMPOSITE_SYMBOL, "dtl", { ...options, linkedSlab: "" }));
  expect(captureDetailAssembly(m.head, "dtl", opts)).toMatchObject({
    ok: false, unsupported: [{ itemId: "linked", reason: expect.stringContaining("source model") }],
  });
  const manual = captureDetailAssembly(m.head, "dtl", { ...opts, itemIds: ["manual"] });
  if (!manual.ok) throw new Error(manual.message);
  const target = { ownerId: "other-detail", idPrefix: "copy" };
  expect(detailAssemblyCommands(manual.definition, target)).toMatchObject([{ component: { options: { note: "VERIFY DECK" } } }]);
  expect(detailAssemblyDefProblems(manual.definition)).toEqual([]);
  expect(detailAssemblyPreview(manual.definition)).toMatchObject({ ok: true, svg: expect.stringContaining("VERIFY") });
  const component = { symbolId: DECK_COMPOSITE_SYMBOL, options };
  for (const spec of [
    { kind: "component", at: { x: 0, y: 0 }, component },
    { kind: "repeat", points: [{ x: 0, y: 0 }, { x: 40, y: 0 }], component },
  ] as const) {
    const linked = { ...manual.definition, items: [spec] };
    expect(detailAssemblyDefProblems(linked)).toEqual([expect.stringMatching(/items\.0\.component: .*source model/)]);
    expect(detailAssemblyPreview(linked)).toMatchObject({ ok: false, message: expect.stringContaining("source model") });
    expect(() => detailAssemblyCommands(linked, target)).toThrow(/source model/);
  }
});

describe.each([DECK_BARE_SYMBOL, DECK_COMPOSITE_SYMBOL, NEGATIVE_MOMENT_SYMBOL])("%s as a drawing item", (symbolId) => {
  it("places on a plan view and on a detail view, adding no model element", () => {
    const m = withViews();
    const before = Object.values(m.head.elements).filter((e) => !["drawing_item", "view"].includes(e.kind)).length;
    m.ok(place("a", symbolId, "plan", { note: "TEST NOTE" }));
    m.ok(place("b", symbolId, "dtl", { note: "TEST NOTE" }));
    expect(item(m, "a")).toMatchObject({ shape: "component", component: { symbolId, options: { note: "TEST NOTE" } } });
    expect(item(m, "b")?.ownerId).toBe("dtl");
    expect(Object.values(m.head.elements).filter((e) => !["drawing_item", "view"].includes(e.kind)).length).toBe(before);
  });

  it("moves, turns and re-words, each one Undo from its previous state, and redo re-sends", () => {
    const m = withViews();
    m.ok(place("a", symbolId, "plan", { note: "ONE" }));
    const moved = m.ok({ type: "update_drawing_item", itemId: "a", points: [{ x: 4000, y: 3000 }] });
    const turned = m.ok({ type: "update_drawing_item", itemId: "a", component: { symbolId, rotationDeg: 90, options: { viewScale: 48, note: "TWO" } } });
    expect(item(m, "a")?.component).toMatchObject({ rotationDeg: 90, options: { note: "TWO" } });
    m.ok({ type: "undo", revision: turned.revision });
    expect(item(m, "a")?.component).toMatchObject({ options: { note: "ONE" } });
    m.ok({ type: "undo", revision: moved.revision });
    expect(item(m, "a")?.points).toEqual([{ x: 1000, y: 2000 }]);
    m.ok({ type: "update_drawing_item", itemId: "a", points: [{ x: 4000, y: 3000 }] });
    expect(item(m, "a")?.points).toEqual([{ x: 4000, y: 3000 }]);
  });

  it("deletes as a tombstone and Undo restores it exactly; save and reopen keep the note", () => {
    const m = withViews();
    m.ok(place("a", symbolId, "plan", { note: "KEEP ME\nSECOND LINE" }));
    const content = () => canonicalJson({ ...item(m, "a"), version: 0, authoredRev: {} });
    const kept = content();
    const del = m.ok({ type: "delete_drawing_item", itemId: "a" });
    expect(item(m, "a")).toMatchObject({ deleted: true });
    m.ok({ type: "undo", revision: del.revision });
    expect(content()).toBe(kept);
    const reopened = JSON.parse(canonicalJson(m.head.elements)) as Record<string, DrawingItem>;
    expect(reopened["a"]?.component?.options?.["note"]).toBe("KEEP ME\nSECOND LINE");
  });

  it("refuses an option it does not take, in words", () => {
    const m = withViews();
    expect(m.refused(place("a", symbolId, "plan", { notAnOption: "x" }))).toMatch(/notAnOption/);
  });
});

describe("Showcase S-525", () => {
  const model = createShowcaseDemoModel("showcase-s525");
  const opt = (id: string, key: string) => (model.elements[id] as unknown as DrawingItem).component?.options?.[key];

  it("draws the negative-moment note with four top-bar marks at each of its two leader tips", () => {
    const item = model.elements[PLAN_SYMBOL_IDS.negative] as unknown as DrawingItem;
    const shaped = shapedComponent(detailComponent(NEGATIVE_MOMENT_SYMBOL)!, { options: item.component?.options });
    const w = shaped.sym.widthMm;
    const marks = shaped.sym.prims.filter((p) => p.k === "line" && p.pts.length === 2 && p.pts[0]![1] === p.pts[1]![1] && Math.abs(Math.abs(p.pts[1]![0] - p.pts[0]![0]) * w - REBAR_MARK_LENGTH * 48) < 1);
    expect(marks).toHaveLength(8);
  });

  it("holds the four symbols, two composite variants among them", () => {
    expect((model.elements[PLAN_SYMBOL_IDS.bare] as unknown as DrawingItem).component?.symbolId).toBe(DECK_BARE_SYMBOL);
    expect((model.elements[PLAN_SYMBOL_IDS.negative] as unknown as DrawingItem).component?.symbolId).toBe(NEGATIVE_MOMENT_SYMBOL);
    expect(opt(PLAN_SYMBOL_IDS.linked, "notePos")).toBe("right");
    expect(opt(PLAN_SYMBOL_IDS.manual, "notePos")).toBe("above");
    expect(opt(PLAN_SYMBOL_IDS.negative, "twoLeaders")).not.toBe(false);
  });

  it("states the linked slab's own elevation, and the manual symbol has no link", () => {
    const note = planNoteOf((model.elements[PLAN_SYMBOL_IDS.linked] as unknown as DrawingItem).component?.options);
    expect(opt(PLAN_SYMBOL_IDS.linked, "linkedSlab")).toBe(PLAN_SYMBOL_SLABS.linked);
    expect(planSymbolLinkState(model.elements, note, PLAN_SYMBOL_SLABS.linked, "imperial").state).toBe("current");
    expect(opt(PLAN_SYMBOL_IDS.manual, "linkedSlab")).toBeUndefined();
  });

  it("reports the linked symbol stale when its slab moves, leaving a manual one alone", () => {
    const slab = model.elements[PLAN_SYMBOL_SLABS.linked] as unknown as { placement: { kind: "area"; levelId: string; outline: unknown[]; offsetMm: number; vertical: "top" } };
    const moved = { ...model, elements: { ...model.elements, [PLAN_SYMBOL_SLABS.linked]: { ...slab, placement: { ...slab.placement, offsetMm: slab.placement.offsetMm + 25.4 * 6 } } } } as unknown as ModelState;
    const note = planNoteOf((model.elements[PLAN_SYMBOL_IDS.linked] as unknown as DrawingItem).component?.options);
    expect(planSymbolLinkState(moved.elements, note, PLAN_SYMBOL_SLABS.linked, "imperial").state).toBe("stale");
    expect(planNoteOf((model.elements[PLAN_SYMBOL_IDS.manual] as unknown as DrawingItem).component?.options)).toContain("TOSC EL = 114'-0\"");
  });

  it.each(["imperial", "metric"] as const)("prints cleanly in %s with both leader tips centered on the top-bar marks", (units) => {
    const m = showcaseInUnits(model, units);
    const opts = { projectName: "Showcase" };
    expect(sheetProof(m, PLAN_SYMBOLS_SHEET, opts).findings).toEqual([]);
    const { primitives } = buildSheetSceneFor(m, PLAN_SYMBOLS_SHEET, opts);
    const centers = primitives.flatMap((p) =>
      p.kind === "line" && p.pen === "medium" && Math.abs(p.a.y - p.b.y) < 0.01
        && Math.abs(Math.abs(p.a.x - p.b.x) - REBAR_MARK_LENGTH) < 0.01
        ? [{ x: (p.a.x + p.b.x) / 2, y: p.a.y }] : []);
    expect(centers).toHaveLength(8);
    const hits = centers.filter((c) => primitives.some((p) => {
      if (p.kind !== "fill" || p.grey !== 0 || p.points.length !== 3) return false;
      const tip = p.points[2];
      return tip !== undefined && Math.hypot(tip.x - c.x, tip.y - c.y) < 0.01;
    }));
    expect(hits).toHaveLength(2);
    if (units === "metric") {
      const words = primitives.flatMap(p => p.kind === "text" ? [p.text] : []).join(" ").replace(/\s+/g, " ");
      expect(words).toContain("TOSC EL = 3 658 mm");
      expect(words).toContain("TOSC EL = 34 747 mm");
    }
  });

  it("prints the notes, and the TOSC and reference words, on the sheet", () => {
    const svg = sceneToSvg(buildSheetSceneFor(model, PLAN_SYMBOLS_SHEET, { projectName: "Showcase" }));
    const words = svg.replace(/<[^>]+>/g, "|").replace(/&#39;|&apos;/g, "'").replace(/&quot;|&#34;/g, '"').replace(/\u00a0/g, " ");
    for (const text of ["DECK AND REINFORCEMENT PLAN SYMBOLS", `TOSC EL = 12'-0"`, "1.5WR 22 GA TYPE", "6x6 W2.9xW2.9 WWF", "EXCEPT WHERE LONGER", "FROM TOSC OVER EVERY"]) expect(words).toContain(text);
  });
});
