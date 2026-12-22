/**
 * @jest-environment node
 *
 * Save as reusable detail: the inverse of `detailAssemblyCommands`.
 * A drawn detail view becomes a definition with stable local coordinates, a
 * definition placed again draws the same content, and anything a definition
 * cannot carry is named and stops the save.
 */
import {
  DEFAULT_SETTINGS,
  asRevision,
  captureDetailAssembly,
  commandSchema,
  detailAssemblyCommands,
  detailAssemblyDefProblems,
  executeCommand,
  type DetailAssemblyDef,
  type DrawingItem,
  type ModelState,
} from "../src";

const emptyModel = (): ModelState => ({ modelId: "capture", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS });

function run(model: ModelState, command: Record<string, unknown> & { readonly type: string }): ModelState {
  const res = executeCommand(model, commandSchema.parse(command));
  if (!res.ok) throw new Error("error" in res ? res.error.message : "command failed");
  return { ...res.model, revision: asRevision(model.revision + 1) };
}

const SOURCE: DetailAssemblyDef = {
  id: "test.step",
  name: "Step",
  discipline: "structure",
  category: "footings",
  defaultScale: 12,
  widthMm: 600,
  heightMm: 500,
  items: [
    { id: "slab", kind: "region", points: [{ x: 0, y: 400 }, { x: 600, y: 400 }, { x: 600, y: 500 }, { x: 0, y: 500 }], fill: { pattern: "concrete", spacingMm: 2.5 }, lineStyle: { weight: "wide" } },
    { id: "wire", kind: "line", points: [{ x: 150, y: 150 }, { x: 150, y: 400 }], lineStyle: { weight: "thin", pattern: "dashed" } },
    { id: "box", kind: "rect", points: [{ x: 100, y: 50 }, { x: 500, y: 150 }] },
    { id: "pl", kind: "polyline", points: [{ x: 0, y: 0 }, { x: 300, y: 0 }, { x: 300, y: 40 }], closed: false },
    { id: "arc", kind: "arc", points: [{ x: 400, y: 300 }, { x: 460, y: 300 }, { x: 400, y: 360 }], ccw: true },
    { id: "circ", kind: "circle", points: [{ x: 500, y: 300 }, { x: 520, y: 300 }] },
    { id: "spl", kind: "spline", points: [{ x: 10, y: 10 }, { x: 40, y: 60 }, { x: 90, y: 20 }] },
    { id: "batt", kind: "batt", points: [{ x: 100, y: 100 }, { x: 500, y: 100 }], batt: { thicknessMm: 50 } },
    { id: "anchor", kind: "component", at: { x: 150, y: 390 }, component: { symbolId: "concrete_anchor", widthMm: 40, heightMm: 100, rotationDeg: 0 } },
    { id: "note", kind: "text_note", at: { x: 520, y: 260 }, width: 50, text: "3 #5 TOP BARS", textSize: 2.5, leaders: [{ to: { x: 480, y: 120 }, arrow: "dot" }, { to: { x: 300, y: 20 }, elbow: { x: 400, y: 200 } }] },
  ],
};

function placed(origin: { x: number; y: number }): ModelState {
  let m = run(emptyModel(), { type: "create_view", viewId: "v1", name: "Drawn", viewType: "detail", props: { scale: 12 } });
  m = run(m, { type: "batch_edits", label: "draw", commands: detailAssemblyCommands(SOURCE, { ownerId: "v1", idPrefix: "d", origin }) });
  return m;
}

const itemsOf = (m: ModelState, view: string): DrawingItem[] => Object.values(m.elements).filter((e): e is DrawingItem => e.kind === "drawing_item" && e.ownerId === view && !e.deleted);

const OPTS = { id: "project:detail_assembly:step", name: "My step", discipline: "structure", category: "footings" } as const;

describe("captureDetailAssembly", () => {
  it("reads a drawn detail back into a definition with local coordinates, wherever it sits in the view", () => {
    const a = captureDetailAssembly(placed({ x: 10_000, y: -7_000 }), "v1", OPTS);
    const b = captureDetailAssembly(placed({ x: 0, y: 0 }), "v1", OPTS);
    if (!a.ok || !b.ok) throw new Error("capture refused");
    expect(a.definition).toEqual(b.definition);
    expect(a.definition.items).toHaveLength(SOURCE.items.length);
    expect(a.itemCount).toBe(SOURCE.items.length);
    expect(a.definition.defaultScale).toBe(12);
    expect(detailAssemblyDefProblems(a.definition)).toEqual([]);
    const xs = a.definition.items.flatMap((i) => ("points" in i ? i.points.map((p) => p.x) : "at" in i ? [i.at.x] : []));
    expect(Math.min(...xs)).toBe(0);
  });

  it("keeps geometry, styles, fills, components, notes and leaders exactly: placing the capture draws the same content", () => {
    const first = placed({ x: 250, y: 125 });
    const cap = captureDetailAssembly(first, "v1", OPTS);
    if (!cap.ok) throw new Error(cap.message);
    let again = run(emptyModel(), { type: "create_view", viewId: "v2", name: "Again", viewType: "detail", props: { scale: 12 } });
    again = run(again, { type: "batch_edits", label: "place", commands: detailAssemblyCommands(cap.definition, { ownerId: "v2", idPrefix: "e", origin: { x: 250, y: 125 } }) });
    const strip = (m: ModelState, v: string) => itemsOf(m, v).map(({ id: _i, ownerId: _o, version: _v, authoredRev: _a, ...rest }) => rest).sort((p, q) => JSON.stringify(p).localeCompare(JSON.stringify(q)));
    expect(strip(again, "v2")).toEqual(strip(first, "v1"));
    const note = itemsOf(again, "v2").find((i) => i.shape === "text");
    expect(note?.note?.paragraphs[0]?.runs[0]?.text).toBe("3 #5 TOP BARS");
    expect((note?.note?.leader ? 1 : 0) + (note?.note?.leaders?.length ?? 0)).toBe(2);
  });

  it("keeps a parametric component's option values", () => {
    const def: DetailAssemblyDef = { ...SOURCE, id: "t.opt", items: [{ id: "c", kind: "component", at: { x: 0, y: 0 }, component: { symbolId: "concrete_anchor", widthMm: 40, heightMm: 100, options: { note: "KEEP" } } }] };
    const cmds = detailAssemblyCommands(def, { ownerId: "v1", idPrefix: "o" });
    expect((cmds[0] as { component: { options?: unknown } }).component.options).toEqual({ note: "KEEP" });
  });

  it("saves only the chosen items when asked", () => {
    const m = placed({ x: 0, y: 0 });
    const ids = itemsOf(m, "v1").filter((i) => i.shape === "line").map((i) => i.id);
    const cap = captureDetailAssembly(m, "v1", { ...OPTS, itemIds: ids });
    if (!cap.ok) throw new Error(cap.message);
    expect(cap.definition.items).toHaveLength(1);
  });

  it("refuses, and names the item, when the view holds something a reusable detail cannot carry", () => {
    let m = placed({ x: 0, y: 0 });
    m = run(m, { type: "add_drawing_item", itemId: "dim1", ownerId: "v1", shape: "cloud", points: [{ x: 0, y: 0 }, { x: 100, y: 80 }] });
    const cap = captureDetailAssembly(m, "v1", OPTS);
    expect(cap.ok).toBe(false);
    if (cap.ok) return;
    expect(cap.unsupported.map((u) => u.itemId)).toEqual(["dim1"]);
    expect(cap.unsupported[0]!.reason).toMatch(/revision cloud/);
    expect(cap.message).toMatch(/Nothing was saved/);
  });

  it("refuses an empty view, a deleted item set and a view that is not a detail", () => {
    const m = run(emptyModel(), { type: "create_view", viewId: "e", name: "Empty", viewType: "detail" });
    expect(captureDetailAssembly(m, "e", OPTS).ok).toBe(false);
    expect(captureDetailAssembly(m, "nope", OPTS).ok).toBe(false);
    const plan = run(emptyModel(), { type: "create_view", viewId: "p", name: "3D", viewType: "three_d" });
    const r = captureDetailAssembly(plan, "p", OPTS);
    expect(r.ok).toBe(false);
  });

  it("refuses a partial selection or an invalid scale instead of saving a subset", () => {
    const m = placed({ x: 0, y: 0 });
    expect(captureDetailAssembly(m, "v1", { ...OPTS, itemIds: ["d-wire", "missing"] })).toMatchObject({ ok: false, message: expect.stringContaining("missing") });
    expect(captureDetailAssembly(m, "v1", { ...OPTS, defaultScale: 0 }).ok).toBe(false);
    expect(captureDetailAssembly(m, "v1", { ...OPTS, defaultScale: NaN }).ok).toBe(false);
  });

  it("preserves paper text sizes at a new scale while scaling only model geometry", () => {
    const m = placed({ x: 0, y: 0 });
    const result = captureDetailAssembly(m, "v1", { ...OPTS, defaultScale: 24 });
    if (!result.ok) throw new Error(result.message);
    expect(result.definition.defaultScale).toBe(24);
    const commands = detailAssemblyCommands(result.definition, { ownerId: "v2", idPrefix: "e", scale: 2 });
    expect(commands.find((c) => c.type === "create_text_note")).toMatchObject({
      at: { x: 1040, y: 520 }, width: 50, textSize: 2.5, leaders: [{ to: { x: 960, y: 240 } }, { to: { x: 600, y: 40 }, elbow: { x: 800, y: 400 } }],
    });
  });

  it("ignores deleted items", () => {
    let m = placed({ x: 0, y: 0 });
    const victim = itemsOf(m, "v1").find((i) => i.shape === "line")!;
    m = run(m, { type: "delete_drawing_item", itemId: victim.id });
    const cap = captureDetailAssembly(m, "v1", OPTS);
    if (!cap.ok) throw new Error(cap.message);
    expect(cap.definition.items).toHaveLength(SOURCE.items.length - 1);
  });
});

describe("detailAssemblyDefProblems", () => {
  it("refuses colliding implicit and normalized ids and unplaceable notes", () => {
    const line = { kind: "line", points: [{ x: 0, y: 0 }, { x: 1, y: 2 }] };
    expect(detailAssemblyDefProblems({ ...SOURCE, items: [line, { ...line, id: "001" }] })[0]).toMatch(/share the id/);
    expect(detailAssemblyDefProblems({ ...SOURCE, items: [{ ...line, id: "a b" }, { ...line, id: "a-b" }] })[0]).toMatch(/share the id/);
    const note = { kind: "text_note", at: { x: 0, y: 0 }, width: 50, text: "Note" };
    for (const bad of [{ height: -1 }, { lineSpacing: 0 }, { textSize: -1 }, { text: " " }]) {
      expect(detailAssemblyDefProblems({ ...SOURCE, items: [{ ...note, ...bad }] }).length).toBeGreaterThan(0);
    }
  });

  it("accepts a good definition and says in words what is wrong with a bad one", () => {
    expect(detailAssemblyDefProblems(SOURCE)).toEqual([]);
    expect(detailAssemblyDefProblems({ ...SOURCE, items: [] })[0]).toMatch(/items/);
    expect(detailAssemblyDefProblems({ ...SOURCE, widthMm: 0 })[0]).toMatch(/widthMm/);
    expect(detailAssemblyDefProblems({ ...SOURCE, items: [{ kind: "wavy", points: [] }] }).length).toBeGreaterThan(0);
    expect(detailAssemblyDefProblems({ ...SOURCE, items: [{ kind: "line", points: [{ x: 0, y: 0 }] }] }).length).toBeGreaterThan(0);
    expect(detailAssemblyDefProblems({ ...SOURCE, items: [{ id: "a", kind: "line", points: [{ x: 0, y: 0 }, { x: 1, y: 1 }] }, { id: "a", kind: "line", points: [{ x: 0, y: 0 }, { x: 1, y: 1 }] }] })[0]).toMatch(/share the id/);
    expect(detailAssemblyDefProblems("nope").length).toBeGreaterThan(0);
    expect(detailAssemblyDefProblems({ ...SOURCE, items: [{ kind: "line", points: [{ x: NaN, y: 0 }, { x: 1, y: 1 }] }] }).length).toBeGreaterThan(0);
  });
});
