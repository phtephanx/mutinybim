/**
 * @jest-environment node
 *
 * Parametric detail components (`kernel.component_form` v1), with a synthetic
 * pack so the kernel's side is proved without any trade: a symbol row is the
 * default form; a placement's options are checked against the pack's row and
 * refused in words; a placement draws its options (strokes and labels) and
 * falls back to the default form when nothing shapes it; and match
 * properties carries the picked item's options, not the old symbol's.
 */
import {
  DEFAULT_SETTINGS,
  asRevision,
  commandSchema,
  executeCommand,
  type DrawingItem,
  type ModelState,
  type Primitive,
  type Symbol2D,
} from "../src";
import { contribute, definePack, PackSet, withPackSet } from "../src/packs";
import { SYMBOL_POINT, symbolOfComponent } from "../src/categories/symbol-registry";
import { COMPONENT_FORM_POINT, componentFormOf, componentFormRowProblems, componentOptionProblems, componentReuseProblem, resolveComponentOptions, shapedComponent, type ComponentFormDef } from "../src/annotation/component-forms";
import { detailComponent, drawDetailItem, detailItemBounds } from "../src/annotation/detailing";
import { planModify } from "../src/annotation/detail-modify";
import { DRAFTING_COMPONENT_OPTIONS_FEATURE } from "../src/annotation/component-forms";
import { withUpgradePolicy } from "../src/schema-version/registry";

const BOX: Symbol2D = {
  id: "acme.tile_row",
  name: "Tile row",
  category: "annotation",
  widthMm: 300,
  heightMm: 100,
  prims: [{ k: "line", pts: [[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]], pen: "wide" }],
};

const FORM: ComponentFormDef = {
  id: "acme.tile_row",
  options: [
    { name: "tiles", label: "Tiles", kind: "count", min: 1, max: 6, default: 3 },
    { name: "edge", label: "Edge", kind: "choice", values: ["plain", "bold"], default: "plain" },
    { name: "gap", label: "Gap", kind: "length", minMm: 5, maxMm: 50, default: 10 },
    { name: "caption", label: "Caption", kind: "text", maxLength: 8, default: "" },
    { name: "marked", label: "Marked", kind: "flag", default: false },
  ],
  size: (o) => ({ widthMm: Number(o.tiles) * 100, heightMm: 100 }),
  draw: (o, s) => {
    const n = Number(o.tiles);
    const pen = o.edge === "bold" ? ("heavy" as const) : ("medium" as const);
    const prims = Array.from({ length: n }, (_, i) => ({ k: "line" as const, pts: [[i / n, 0], [(i + 1) / n - Number(o.gap) / s.widthMm, 0]] as [number, number][], pen }));
    return { prims, ...(o.caption ? { labels: [{ at: [0, 1] as const, text: String(o.caption), sizeMm: 2.5, anchor: "start" as const, below: o.marked === true }] } : {}) };
  },
};

function acmeSet(form = FORM): PackSet {
  const pack = definePack({ id: "acme", name: "Acme", version: "1.0.0", kernel: "^1.0.0" }, [contribute(SYMBOL_POINT, [symbolOfComponent(BOX)]), contribute(COMPONENT_FORM_POINT, [form])]);
  return PackSet.create([pack]);
}

function model(): ModelState {
  return { modelId: "component-forms", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
}

/** Decide as a model server of this release does: every peer reads component options. */
function run(m: ModelState, command: Record<string, unknown> & { readonly type: string }, peersRead = true): { ok: true; model: ModelState } | { ok: false; message: string } {
  const res = withUpgradePolicy((f) => peersRead && f === DRAFTING_COMPONENT_OPTIONS_FEATURE, () => executeCommand(m, commandSchema.parse(command)));
  if (!res.ok) return { ok: false, message: res.error.message };
  return { ok: true, model: { ...res.model, revision: asRevision(m.revision + 1) } };
}

function withView(): ModelState {
  const r = run(model(), { type: "create_view", viewId: "v1", name: "Detail", viewType: "detail", props: { scale: 10 } });
  if (!r.ok) throw new Error(r.message);
  return r.model;
}

const place = (options?: Record<string, unknown>, itemId = "c1") => ({ type: "add_drawing_item", itemId, ownerId: "v1", shape: "component", points: [{ x: 0, y: 0 }], component: { symbolId: "acme.tile_row", ...(options ? { options } : {}) } });

function draw(item: DrawingItem): Primitive[] {
  const prims: Primitive[] = [];
  drawDetailItem({ toPaper: (p) => ({ x: p.x / 10, y: -p.y / 10 }), scale: 10, prims }, item);
  return prims;
}

describe("kernel.component_form: parametric detail components", () => {
  it("a pack's form is found by its symbol id; the row checks clean; defaults fill every option", () => {
    withPackSet(acmeSet(), () => {
      expect(componentFormOf("acme.tile_row")).toBe(FORM);
      expect(componentFormOf("break_line")).toBeNull();
      expect(componentFormRowProblems([FORM])).toEqual([]);
      expect(resolveComponentOptions(FORM, { tiles: 5, edge: "nope" })).toEqual({ tiles: 5, edge: "plain", gap: 10, caption: "", marked: false });
    });
    expect(componentFormOf("acme.tile_row")).toBeNull();
  });

  it("checks reference defaults when a drawing has no stored options, and honours an explicit empty link", () => {
    const reference = { name: "source", label: "Source", kind: "text", maxLength: 80, default: "model-id", modelReference: true } as const;
    withPackSet(acmeSet({ ...FORM, options: [...FORM.options, reference] }), () => {
      const symbolId = FORM.id;
      expect(componentReuseProblem({ symbolId })).toContain("source model");
      expect(componentReuseProblem({ symbolId, options: { caption: "Keep me" } })).toContain("source model");
      expect(componentReuseProblem({ symbolId, options: { source: "" } })).toBeNull();
      expect(componentReuseProblem({ symbolId, options: { source: "other-id" } })).toContain("source model");
    });
  });

  it("refuses bad options in plain words, naming the option and what it takes", () => {
    withPackSet(acmeSet(), () => {
      expect(componentOptionProblems("acme.tile_row", FORM, { tiles: 2, edge: "bold", gap: 12, caption: "A", marked: true })).toEqual([]);
      expect(componentOptionProblems("acme.tile_row", FORM, { tiles: 9 })).toEqual(['Option "tiles" (Tiles) of "acme.tile_row" can\'t be 9; give a whole number from 1 to 6.']);
      expect(componentOptionProblems("acme.tile_row", FORM, { tiles: 2.5 })[0]).toContain("whole number");
      expect(componentOptionProblems("acme.tile_row", FORM, { edge: "fancy" })[0]).toContain("one of plain, bold");
      // The allowed range prints in the model's display units: millimetres on a metric model, feet and inches otherwise.
      expect(componentOptionProblems("acme.tile_row", FORM, { gap: 1 }, "metric")[0]).toContain("1 mm; give a length from 5 mm to 50 mm");
      expect(componentOptionProblems("acme.tile_row", FORM, { gap: 1 }, "imperial")[0]).not.toMatch(/\d mm/);
      expect(componentOptionProblems("acme.tile_row", FORM, { caption: "much too long" })[0]).toContain("at most 8 characters");
      expect(componentOptionProblems("acme.tile_row", FORM, { marked: "yes" })[0]).toContain("true or false");
      expect(componentOptionProblems("acme.tile_row", FORM, { colour: "red" })).toEqual(['Detail component "acme.tile_row" has no option "colour". Its options: tiles, edge, gap, caption, marked.']);
      expect(componentOptionProblems("break_line", null, { tiles: 2 })).toEqual(['Detail component "break_line" takes no options; leave options out.']);
      expect(componentOptionProblems("break_line", null, undefined)).toEqual([]);
    });
  });

  it("add_drawing_item stores good options and refuses bad ones with the same words; update re-checks", () => {
    withPackSet(acmeSet(), () => {
      const m = withView();
      const bad = run(m, place({ tiles: 0 }));
      expect(bad).toEqual({ ok: false, message: expect.stringContaining('Option "tiles" (Tiles) of "acme.tile_row" can\'t be 0') });
      const none = run(m, { ...place(), component: { symbolId: "break_line", options: { tiles: 2 } } });
      expect(none).toEqual({ ok: false, message: expect.stringContaining("takes no options") });
      const good = run(m, place({ tiles: 4, edge: "bold" }));
      if (!good.ok) throw new Error(good.message);
      const item = good.model.elements.c1 as DrawingItem;
      expect(item.component?.options).toEqual({ tiles: 4, edge: "bold" });
      // A peer from before options is connected: refused in words, nothing stored; no options is still fine.
      expect(run(m, place({ tiles: 4 }), false)).toEqual({ ok: false, message: expect.stringContaining("can't be saved yet") });
      expect(run(m, place(), false).ok).toBe(true);
      const upd = run(good.model, { type: "update_drawing_item", itemId: "c1", component: { symbolId: "acme.tile_row", options: { tiles: 7 } } });
      expect(upd.ok).toBe(false);
    });
  });

  it("draws the placement's options at the size they give; labels are level text on paper", () => {
    withPackSet(acmeSet(), () => {
      const g = run(withView(), place({ tiles: 4, edge: "bold", caption: "T-1", marked: true }));
      if (!g.ok) throw new Error(g.message);
      const prims = draw(g.model.elements.c1 as DrawingItem);
      const lines = prims.filter((p) => p.kind === "line");
      expect(lines).toHaveLength(4);
      expect(lines.every((p) => p.kind === "line" && p.pen === "heavy")).toBe(true);
      // Four tiles at 100 mm: 400 mm wide (40 paper mm at 1:10).
      const xs = lines.flatMap((p) => (p.kind === "line" ? [p.a.x, p.b.x] : []));
      expect(Math.max(...xs)).toBeCloseTo(40 - 1, 6);
      const text = prims.find((p) => p.kind === "text");
      // At (0, 100 mm) → paper (0, -10), hung below by its 2.5 mm cap height.
      expect(text).toMatchObject({ kind: "text", text: "T-1", size: 2.5, anchor: "start", at: { x: 0, y: -10 + 2.5 } });
      const box = detailItemBounds(g.model.elements.c1 as DrawingItem, (p) => ({ x: p.x / 10, y: p.y / 10 }));
      expect(box?.max.x).toBeCloseTo(40, 6);
    });
  });

  it("uses the same display units for shape, label, crop and selection after a unit change", () => {
    const form: ComponentFormDef = {
      ...FORM,
      size: (_o, _given, context) => ({ widthMm: context?.unitSystem === "metric" ? 200 : 300, heightMm: 100 }),
      draw: (_o, _size, context) => ({ prims: BOX.prims, labels: [
        { text: context?.unitSystem ?? "missing", at: [0, 0], sizeMm: 2, anchor: "start" },
      ] }),
    };
    withPackSet(acmeSet(form), () => {
      const placed = run(withView(), place());
      if (!placed.ok) throw new Error(placed.message);
      const item = placed.model.elements.c1 as DrawingItem;
      for (const unitSystem of ["imperial", "metric", "imperial"] as const) {
        const prims: Primitive[] = [];
        drawDetailItem({ prims, scale: 1, toPaper: (p) => p, unitSystem }, item);
        const width = unitSystem === "metric" ? 200 : 300;
        expect(prims.find((p) => p.kind === "text")).toMatchObject({ text: unitSystem });
        expect(prims[0]).toMatchObject({ kind: "line", b: { x: width } });
        expect(detailItemBounds(item, (p) => p, unitSystem)?.max.x).toBe(width);
      }
    });
  });

  it.each([false, true])("rotates only local labels and their hanging offset (mirror %s)", (mirror) => {
    const form: ComponentFormDef = {
      ...FORM,
      draw: () => ({ prims: BOX.prims, labels: [
        { text: "Local", at: [0, 1], sizeMm: 2.5, anchor: "start", below: true, orientation: "along" },
        { text: "Level", at: [0, 1], sizeMm: 2.5, anchor: "start", below: true },
      ] }),
    };
    withPackSet(acmeSet(form), () => {
      const draft = place({ tiles: 3 });
      const placed = run(withView(), { ...draft, component: { ...draft.component, rotationDeg: 90, mirror } });
      if (!placed.ok) throw new Error(placed.message);
      const [local, level] = draw(placed.model.elements.c1 as DrawingItem).filter((p) => p.kind === "text");
      if (!local || !level) throw new Error("Expected both labels");
      expect(local.rotate).toBeCloseTo(-90);
      expect(local.anchor).toBe(mirror ? "end" : "start");
      expect(local.at.x).toBeCloseTo(-7.5);
      expect(local.at.y).toBeCloseTo(mirror ? -30 : 0);
      expect(level.rotate).toBeUndefined();
      expect(level.at.x).toBeCloseTo(-10);
      expect(level.at.y).toBeCloseTo(mirror ? -27.5 : 2.5);
    });
  });

  it.each([0, 90, 180, 270])("keeps a multiline label in reading order at %i degrees, mirrored or not", (rotationDeg) => {
    const form: ComponentFormDef = {
      ...FORM,
      draw: () => ({ prims: BOX.prims, labels: [
        { text: "First", at: [0.5, 0.4], sizeMm: 2, anchor: "middle", orientation: "along", lineOffsetMm: -1.5 },
        { text: "Last", at: [0.5, 0.4], sizeMm: 2, anchor: "middle", orientation: "along", lineOffsetMm: 1.5 },
      ] }),
    };
    withPackSet(acmeSet(form), () => {
      const placed = run(withView(), place());
      if (!placed.ok) throw new Error(placed.message);
      const item = placed.model.elements.c1 as DrawingItem;
      for (const mirror of [false, true]) {
        const rows = draw({ ...item, component: { symbolId: BOX.id, rotationDeg, mirror } }).filter((p) => p.kind === "text");
        const [first, last] = rows;
        if (!first || !last) throw new Error("Expected both lines");
        expect(rows.map(row => row.text)).toEqual(["First", "Last"]);
        const vertical = rotationDeg % 180 === 90;
        expect(first.rotate ?? 0).toBe(vertical ? -90 : 0);
        expect(last.at.x - first.at.x).toBeCloseTo(vertical ? 3 : 0);
        expect(last.at.y - first.at.y).toBeCloseTo(vertical ? 0 : 3);
      }
    });
  });

  it("turns an aligned label with its projected axis, keeping mirrored words upright and on the same side", () => {
    const aligned: ComponentFormDef = {
      ...FORM,
      draw: () => ({ prims: [], labels: [{ at: [0, 1], text: "Tiles", sizeMm: 2.5, anchor: "start", orientation: "along", mask: true }] }),
    };
    withPackSet(acmeSet(aligned), () => {
      const g = run(withView(), place());
      if (!g.ok) throw new Error(g.message);
      const item = g.model.elements.c1 as DrawingItem;
      const label = (rotationDeg: number, mirror = false) => draw({ ...item, component: { symbolId: BOX.id, rotationDeg, mirror } }).find((p) => p.kind === "text");
      expect(label(90)).toMatchObject({ anchor: "start", rotate: -90, mask: true });
      expect(label(90, true)).toMatchObject({ anchor: "end", rotate: -90 });
      expect(label(180)).toMatchObject({ anchor: "end", at: { y: 12.5 } });
      expect(label(270)).toMatchObject({ anchor: "end", rotate: -90, at: { x: 12.5 } });
      expect(label(315, true)).toMatchObject({ anchor: "end", rotate: 45 });
    });
  });

  it("with no form in force (an older host, the pack off) the same item draws the symbol's default form", () => {
    let item: DrawingItem | undefined;
    withPackSet(acmeSet(), () => {
      const g = run(withView(), place({ tiles: 4 }));
      if (!g.ok) throw new Error(g.message);
      item = g.model.elements.c1 as DrawingItem;
    });
    const sym = { ...BOX };
    expect(shapedComponent(sym, item!.component!)).toEqual({ sym, labels: [] });
    expect(detailComponent("acme.tile_row")).toBeUndefined();
  });

  it("a form that throws draws the default form instead of breaking the drawing", () => {
    const broken: ComponentFormDef = { ...FORM, draw: () => { throw new Error("boom"); } };
    const pack = definePack({ id: "acme", name: "Acme", version: "1.0.0", kernel: "^1.0.0" }, [contribute(SYMBOL_POINT, [symbolOfComponent(BOX)]), contribute(COMPONENT_FORM_POINT, [broken])]);
    withPackSet(PackSet.create([pack]), () => {
      const sym = detailComponent("acme.tile_row")!;
      expect(shapedComponent(sym, { options: { tiles: 2 } }).sym.prims).toBe(sym.prims);
    });
  });

  it("match properties swaps the symbol with the picked item's options, never the old symbol's", () => {
    withPackSet(acmeSet(), () => {
      const items: DrawingItem[] = [
        { id: "a", kind: "drawing_item", ownerId: "v1", shape: "component", points: [{ x: 0, y: 0 }], component: { symbolId: "acme.tile_row", options: { tiles: 2 } } } as unknown as DrawingItem,
        { id: "b", kind: "drawing_item", ownerId: "v1", shape: "component", points: [{ x: 0, y: 0 }], component: { symbolId: "break_line", widthMm: 50 } } as unknown as DrawingItem,
        { id: "c", kind: "drawing_item", ownerId: "v1", shape: "component", points: [{ x: 0, y: 0 }], component: { symbolId: "acme.tile_row", widthMm: 70, options: { tiles: 5 } } } as unknown as DrawingItem,
      ];
      const byId = (id: string) => items.find((i) => i.id === id);
      const toB = planModify([items[0]!, items[2]!], { op: "match_type", sourceId: "b" }, "m", byId);
      expect(toB.ok && toB.steps.map((s) => ("component" in s ? s.component : null))).toEqual([{ symbolId: "break_line" }, { symbolId: "break_line", widthMm: 70 }]);
      const toA = planModify([items[2]!], { op: "match_type", sourceId: "a" }, "m", byId);
      expect(toA.ok && toA.steps.map((s) => ("component" in s ? s.component : null))).toEqual([{ symbolId: "acme.tile_row", widthMm: 70, options: { tiles: 2 } }]);
    });
  });
});
