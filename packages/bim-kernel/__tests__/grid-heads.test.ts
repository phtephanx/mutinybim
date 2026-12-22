/**
 * @jest-environment node
 *
 * Grid heads jog on their own where bubbles would overlap, and only on the
 * drawing: the grid lines, their names and their ids never change. A head a
 * person places stays put through save, reopen, undo and redo.
 */
import { buildViewScene, canonicalJson, GRID_BUBBLE_RADIUS_MM, gridBubbleEndpoints, layoutGridHeads, toDocumentRecord, VIEW_GRID_HEADS_FEATURE, withGridHeadOffset, type GridHeadInput, type ModelState, type Primitive } from "../src";
import { twoLevels, type Log } from "./a13a-fixtures";

const R = GRID_BUBBLE_RADIUS_MM;
const toPaper = (p: { x: number; y: number }) => ({ x: p.x / 100, y: -p.y / 100 });

/** A vertical grid at model x, clipped the way a plan clips it. */
function head(id: string, label: string, x: number, from = { x, y: 0 }, to = { x, y: 20000 }): GridHeadInput {
  const geo = gridBubbleEndpoints(from, to, 100, { x: -5000, y: -5000 }, { x: 30000, y: 25000 }, toPaper);
  if (!geo) throw new Error("no geometry");
  return { id, label, geo };
}
const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);
const centers = (l: ReturnType<typeof layoutGridHeads>) => [...l.heads.values()].map((h) => h.center);
const clear = (cs: readonly { x: number; y: number }[]) => cs.every((a, i) => cs.every((b, j) => j <= i || dist(a, b) >= 2 * R - 1e-6));

describe("layoutGridHeads", () => {
  it("leaves grids that clear each other straight", () => {
    const l = layoutGridHeads([head("a", "A", 0), head("b", "B", 6000), head("c", "C", 12000)], { auto: true });
    expect([...l.heads.values()].every((h) => h.elbow === null && h.lateral === 0)).toBe(true);
  });

  it("jogs two touching bubbles apart, each by half the missing room", () => {
    const l = layoutGridHeads([head("a", "1", 0), head("b", "2", 400)], { auto: true });
    expect(clear(centers(l))).toBe(true);
    const a = l.heads.get("a:a")!;
    const b = l.heads.get("b:a")!;
    expect(Math.abs(a.lateral)).toBeGreaterThan(0);
    expect(Math.abs(a.lateral)).toBeCloseTo(Math.abs(b.lateral), 6);
    expect(a.lateral * b.lateral).toBeLessThan(0);
    // The smallest displacement that clears: bubbles end a diameter plus the gap apart, no more.
    expect(dist(a.center, b.center)).toBeLessThan(2 * R + 1.2);
  });

  it("spreads three or more neighbours and keeps their order", () => {
    const heads = [head("a", "I.3", 0), head("b", "I.4", 300), head("c", "J", 600), head("d", "K", 900)];
    const l = layoutGridHeads(heads, { auto: true });
    expect(clear(centers(l))).toBe(true);
    const xs = heads.map((h) => l.heads.get(`${h.id}:a`)!.center.x);
    expect([...xs].sort((p, q) => p - q)).toEqual(xs);
  });

  it("makes room for a long label", () => {
    const short = layoutGridHeads([head("a", "1", 0), head("b", "2", 800)], { auto: true });
    const long = layoutGridHeads([head("a", "I.4.12", 0), head("b", "J.12.4", 800)], { auto: true });
    expect(dist(long.heads.get("a:a")!.center, long.heads.get("b:a")!.center)).toBeGreaterThan(dist(short.heads.get("a:a")!.center, short.heads.get("b:a")!.center));
  });

  it("keeps the same line end and the true grid axis", () => {
    const heads = [head("a", "1", 0), head("b", "2", 300)];
    const l = layoutGridHeads(heads, { auto: true });
    heads.forEach((h) => expect(l.heads.get(`${h.id}:a`)!.anchor).toEqual(h.geo.pA));
  });

  it("jogs horizontal grids as well", () => {
    const horiz = (id: string, label: string, y: number) => head(id, label, 0, { x: 0, y }, { x: 20000, y });
    const l = layoutGridHeads([horiz("a", "A", 0), horiz("b", "B", 300), horiz("c", "C", 600)], { auto: true });
    expect(clear(centers(l))).toBe(true);
  });

  it("jogs angled grids along their own way out", () => {
    const angled = (id: string, label: string, dx: number) => head(id, label, 0, { x: dx, y: 0 }, { x: dx + 8000, y: 12000 });
    const l = layoutGridHeads([angled("a", "1", 0), angled("b", "2", 300)], { auto: true });
    expect(clear(centers(l))).toBe(true);
    const h = l.heads.get("a:a")!;
    expect(Math.hypot(h.out.x, h.out.y)).toBeCloseTo(1, 6);
    expect(Math.abs(h.out.x)).toBeGreaterThan(0.1);
  });

  it("is the same every time, whatever order the grids arrive in", () => {
    const heads = [head("a", "1", 0), head("b", "2", 300), head("c", "3", 600)];
    expect(layoutGridHeads(heads, { auto: true })).toEqual(layoutGridHeads([...heads].reverse(), { auto: true }));
  });

  it("prints straight when automatic jogging is off", () => {
    const l = layoutGridHeads([head("a", "1", 0), head("b", "2", 300)], { auto: false });
    expect([...l.heads.values()].every((h) => h.elbow === null)).toBe(true);
  });

  it("reserves the row neighbours jog into even when a pinned head sits farther out", () => {
    const heads = [head("a", "1", 0), head("b", "2", 300), head("c", "3", 600)];
    const layout = layoutGridHeads(heads, { auto: true, manual: { c: { a: 8 } } });
    expect(layout.heads.get("c:a")?.lateral).toBe(8);
    expect(clear(centers(layout))).toBe(true);
  });

  it("keeps a hand-placed head where it was put and moves the others around it", () => {
    const heads = [head("a", "1", 0), head("b", "2", 300), head("c", "3", 600)];
    const l = layoutGridHeads(heads, { auto: true, manual: { b: { a: 0 } } });
    const b = l.heads.get("b:a")!;
    expect(b.manual).toBe(true);
    expect(b.lateral).toBe(0);
    expect(clear(centers(l))).toBe(true);
    const placed = layoutGridHeads(heads, { auto: true, manual: { b: { a: 14 } } }).heads.get("b:a")!;
    expect(placed.lateral).toBe(14);
  });
});

function plan(spacingMm: number, scale: number): Log {
  const m = twoLevels("grid-heads");
  const labels = ["I.3", "I.4", "J", "K"];
  labels.forEach((label, i) => m.ok({ type: "create_element", elementId: `g${i}`, kind: "grid", levelId: "L1", label, placement: { kind: "line", start: { x: i * spacingMm, y: 0 }, end: { x: i * spacingMm, y: 12000 } } }));
  m.ok({ type: "create_view", viewId: "plan", name: "Level 1 Plan", viewType: "floor_plan", props: { level: "Level 1", scale } });
  return m;
}

const bubbles = (m: ModelState) => buildViewScene(m, "plan").scene.primitives.filter((p): p is Extract<Primitive, { kind: "circle" }> => p.kind === "circle" && Math.abs(p.r - R) < 1e-6);
const gridsOf = (m: ModelState) => ["g0", "g1", "g2", "g3"].map((id) => m.elements[id]);

describe("grid heads on a plan", () => {
  it("lets older peers change scale and undo it without writing grid head settings", () => {
    const m = plan(500, 96);
    const peerWithoutGridHeads = (feature: string) => feature !== VIEW_GRID_HEADS_FEATURE;
    const edit = m.ok({ type: "set_view_properties", viewId: "plan", props: { scale: 48 } }, peerWithoutGridHeads);
    const view = m.head.elements.plan;
    expect(view?.kind === "view" && view.props?.gridHeads).toEqual({ auto: true });
    m.ok({ type: "undo", revision: edit.revision }, peerWithoutGridHeads);
    expect(m.refused({ type: "set_view_properties", viewId: "plan", props: { gridHeads: null } }, peerWithoutGridHeads)).toMatch(/older version/);
    expect(m.refused({ type: "duplicate_view", viewId: "plan", newViewId: "copy" }, peerWithoutGridHeads)).toMatch(/older version/);
    const before = toDocumentRecord(m.head.elements.plan!);
    const changed = m.ok({ type: "set_view_properties", viewId: "plan", props: { gridHeads: { auto: false } } });
    const restore = { type: "restore_document_elements", items: [{ elementId: "plan", before, expectedVersion: m.head.elements.plan!.version }] };
    expect(m.refused(restore, peerWithoutGridHeads)).toMatch(/older version/);
    expect(m.refused({ type: "undo", revision: changed.revision }, peerWithoutGridHeads)).toMatch(/older version/);
  });

  it("keeps unmarked stored plans straight until explicitly opted in, then restores them on undo", () => {
    const m = plan(500, 96);
    const peerWithoutGridHeads = (feature: string) => feature !== VIEW_GRID_HEADS_FEATURE;
    const create = { type: "create_view", viewId: "old", name: "Old plan", viewType: "floor_plan", props: { level: "Level 1", scale: 96 } };
    m.ok(create, peerWithoutGridHeads);
    const old = m.head.elements.old;
    if (old?.kind !== "view") throw new Error("Missing plan");
    expect(old.props?.gridHeads).toBeUndefined();
    const heads = () => buildViewScene(m.head, "old").scene.primitives.flatMap((p) => p.kind === "circle" ? [p.at] : []);
    const original = heads();
    expect(original.length).toBe(8);
    expect(clear(original)).toBe(false);
    const optIn = { type: "set_view_properties", viewId: "old", props: { gridHeads: { auto: true } } };
    expect(m.refused(optIn, peerWithoutGridHeads)).toMatch(/older version/);
    const saved = m.ok(optIn);
    expect(clear(heads())).toBe(true);
    m.ok({ type: "undo", revision: saved.revision });
    expect(heads()).toEqual(original);
    const ceiling = { ...create, viewId: "rcp", name: "New ceiling", viewType: "ceiling_plan" };
    m.ok(ceiling);
    const rcp = m.head.elements.rcp;
    expect(rcp?.kind === "view" && rcp.props?.gridHeads).toEqual({ auto: true });
  });

  it("separates crowded bubbles and leaves the grids where they are", () => {
    const m = plan(500, 96);
    const before = canonicalJson(gridsOf(m.head));
    const circles = bubbles(m.head);
    expect(circles.length).toBe(8);
    expect(clear(circles.map((c) => c.at))).toBe(true);
    expect(canonicalJson(gridsOf(m.head))).toBe(before);
    gridsOf(m.head).forEach((g, i) => {
      if (g?.kind !== "grid") throw new Error("grid");
      expect([g.label, g.start.x, g.end.x]).toEqual([["I.3", "I.4", "J", "K"][i], i * 500, i * 500]);
    });
  });

  it("draws a slanted leader and a stub for each jogged head", () => {
    const m = plan(500, 96);
    const lines = buildViewScene(m.head, "plan").scene.primitives.filter((p) => p.kind === "line" && !p.dash);
    const slanted = lines.filter((p) => p.kind === "line" && Math.abs(p.a.x - p.b.x) > 0.5 && Math.abs(p.a.y - p.b.y) > 0.5);
    expect(slanted.length).toBeGreaterThanOrEqual(6);
  });

  it("jogs by plan scale: the same grids clear at a larger scale and jog at a smaller one", () => {
    const wide = plan(1500, 96);
    expect(bubbles(wide.head).length).toBe(8);
    const slanted = (m: ModelState) => buildViewScene(m, "plan").scene.primitives.filter((p) => p.kind === "line" && !p.dash && Math.abs(p.a.x - p.b.x) > 0.5 && Math.abs(p.a.y - p.b.y) > 0.5).length;
    expect(slanted(wide.head)).toBe(0);
    wide.ok({ type: "set_view_properties", viewId: "plan", props: { scale: 400 } });
    expect(slanted(wide.head)).toBeGreaterThan(0);
    expect(clear(bubbles(wide.head).map((c) => c.at))).toBe(true);
  });

  it("changes only the view that asks for it", () => {
    const m = plan(500, 96);
    m.ok({ type: "create_view", viewId: "plan2", name: "Other", viewType: "floor_plan", props: { level: "Level 1", scale: 96, gridHeads: { auto: false } } });
    const a = buildViewScene(m.head, "plan").scene.primitives.filter((p) => p.kind === "circle");
    const b = buildViewScene(m.head, "plan2").scene.primitives.filter((p) => p.kind === "circle");
    expect(clear(a.map((c) => (c as { at: { x: number; y: number } }).at))).toBe(true);
    expect(clear(b.map((c) => (c as { at: { x: number; y: number } }).at))).toBe(false);
  });

  it("keeps a hand-placed head through save, reopen, undo and redo", () => {
    const m = plan(500, 96);
    const auto = bubbles(m.head).map((c) => c.at);
    const set = m.ok({ type: "set_view_properties", viewId: "plan", props: { gridHeads: { manual: { g1: { a: 20 } } } } });
    const manual = bubbles(m.head).map((c) => c.at);
    expect(canonicalJson(manual)).not.toBe(canonicalJson(auto));
    const reopened = JSON.parse(canonicalJson(m.head)) as ModelState;
    expect(canonicalJson(bubbles(reopened).map((c) => c.at))).toBe(canonicalJson(manual));
    const undone = m.ok({ type: "undo", revision: set.revision });
    expect(canonicalJson(bubbles(m.head).map((c) => c.at))).toBe(canonicalJson(auto));
    m.ok({ type: "undo", revision: undone.revision });
    expect(canonicalJson(bubbles(m.head).map((c) => c.at))).toBe(canonicalJson(manual));
  });

  it("restores automatic positioning when the manual placement is cleared", () => {
    const m = plan(500, 96);
    const auto = canonicalJson(bubbles(m.head).map((c) => c.at));
    m.ok({ type: "set_view_properties", viewId: "plan", props: { gridHeads: { manual: { g1: { a: 20 } } } } });
    m.ok({ type: "set_view_properties", viewId: "plan", props: { gridHeads: null } });
    expect(canonicalJson(bubbles(m.head).map((c) => c.at))).toBe(auto);
    const view = m.head.elements.plan;
    expect(view?.kind === "view" && view.props?.gridHeads).toEqual({ auto: true });
  });

  it("follows a grid rename: the placement belongs to the id, not the name", () => {
    const m = plan(500, 96);
    m.ok({ type: "set_view_properties", viewId: "plan", props: { gridHeads: { manual: { g1: { a: 20 } } } } });
    const g1 = m.head.elements.g1;
    if (g1?.kind !== "grid") throw new Error("grid");
    const renamed: ModelState = { ...m.head, elements: { ...m.head.elements, g1: { ...g1, label: "I.5" } } };
    const texts = buildViewScene(renamed, "plan").scene.primitives.flatMap((p) => (p.kind === "text" ? [p.text] : []));
    expect(texts).toContain("I.5");
    expect(texts).not.toContain("I.4");
    expect(canonicalJson(bubbles(renamed).map((c) => c.at))).toBe(canonicalJson(bubbles(m.head).map((c) => c.at)));
  });

  it("refuses an offset beyond the sheet edge", () => {
    const m = plan(500, 96);
    expect(m.refused({ type: "set_view_properties", viewId: "plan", props: { gridHeads: { manual: { g1: { a: 500 } } } } })).toMatch(/60|at most|less/i);
  });
});

describe("withGridHeadOffset (the Shift-drag grip)", () => {
  it("places one head, keeps the others, and clamps to the limit", () => {
    const a = withGridHeadOffset(undefined, "g1", "a", 6.04);
    expect(a).toEqual({ auto: false, manual: { g1: { a: 6 } } });
    const b = withGridHeadOffset(a ?? undefined, "g1", "b", 500);
    expect(b).toEqual({ auto: false, manual: { g1: { a: 6, b: 60 } } });
    const c = withGridHeadOffset(b ?? undefined, "g2", "a", -3);
    expect(c?.manual).toEqual({ g1: { a: 6, b: 60 }, g2: { a: -3 } });
  });

  it("keeps an older plan straight when clearing a hand placement", () => {
    const placed = withGridHeadOffset(undefined, "g1", "a", 6);
    expect(withGridHeadOffset(placed ?? undefined, "g1", "a", null)).toEqual({ auto: false });
    const two = withGridHeadOffset(withGridHeadOffset(undefined, "g1", "a", 6) ?? undefined, "g1", "b", 4);
    expect(withGridHeadOffset(two ?? undefined, "g1", "a", null)).toEqual({ auto: false, manual: { g1: { b: 4 } } });
  });

  it("keeps automatic jogging switched off when a head is placed", () => {
    expect(withGridHeadOffset({ auto: false }, "g1", "a", 5)).toEqual({ auto: false, manual: { g1: { a: 5 } } });
    expect(withGridHeadOffset({ auto: false, manual: { g1: { a: 5 } } }, "g1", "a", null)).toEqual({ auto: false });
  });

  it("never changes the settings it was given", () => {
    const before = { manual: { g1: { a: 5 } } };
    const frozen = JSON.stringify(before);
    withGridHeadOffset(before, "g1", "b", 3);
    expect(JSON.stringify(before)).toBe(frozen);
  });
});
