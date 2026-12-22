/**
 * @jest-environment node
 *
 * A placed typical detail is one group: its notes travel with its lines,
 * whole-detail edits carry leader tips with the geometry they point at,
 * dimensions round-trip, and editing a placed copy never changes the saved
 * drawing it came from.
 */
import {
  DEFAULT_SETTINGS,
  asRevision,
  captureDetailAssembly,
  commandSchema,
  detailAssemblyCommands,
  dimensionValues,
  expandDetailGroups,
  executeCommand,
  modifyCommand,
  type Command,
  type DetailAssemblyDef,
  type DrawingItem,
  type ModelState,
} from "../src";

const SOURCE: DetailAssemblyDef = {
  id: "firm:detail_assembly:footing",
  name: "Footing",
  discipline: "structure",
  category: "Footings",
  defaultScale: 20,
  widthMm: 1000,
  heightMm: 700,
  items: [
    { id: "pad", kind: "rect", points: [{ x: 0, y: 0 }, { x: 1000, y: 300 }], lineStyle: { weight: "wide" } },
    { id: "bars", kind: "line", points: [{ x: 60, y: 60 }, { x: 940, y: 60 }], lineStyle: { weight: "thin", pattern: "dashed" } },
    { id: "dim", kind: "dimension", points: [{ x: 0, y: 0 }, { x: 1000, y: 0 }], dim: { kind: "linear", direction: "horizontal", offsetMm: 12, prefix: "~", style: { units: "mm", roundTo: 5 } } },
    { id: "note", kind: "text_note", at: { x: 600, y: 700 }, width: 80, text: "#5 EACH WAY", textSize: 3, leaders: [{ to: { x: 900, y: 60 }, arrow: "dot" }, { to: { x: 700, y: 300 }, elbow: { x: 760, y: 500 } }] },
  ],
};

const empty = (): ModelState => ({ modelId: "edit", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS });

function run(model: ModelState, command: Record<string, unknown> & { readonly type: string }): ModelState {
  const res = executeCommand(model, commandSchema.parse(command));
  if (!res.ok) throw new Error("error" in res ? res.error.message : "command failed");
  return { ...res.model, revision: asRevision(model.revision + 1) };
}

function withDetail(def: DetailAssemblyDef = SOURCE, group = "g1", origin = { x: 500, y: 400 }): ModelState {
  let m = run(empty(), { type: "create_view", viewId: "v1", name: "Detail", viewType: "detail", props: { scale: 20 } });
  m = run(m, { type: "batch_edits", label: "place", commands: detailAssemblyCommands(def, { ownerId: "v1", idPrefix: "d", origin, detailGroup: group }) });
  return m;
}

const live = (m: ModelState, owner = "v1"): DrawingItem[] => Object.values(m.elements).filter((e): e is DrawingItem => e.kind === "drawing_item" && e.ownerId === owner && !e.deleted);
const leadersOf = (it: DrawingItem) => [...(it.note?.leader ? [it.note.leader] : []), ...(it.note?.leaders ?? [])];

function edit(m: ModelState, ids: string[], operation: Parameters<typeof modifyCommand>[2]): ModelState {
  const out = modifyCommand(live(m), ids, operation, "v1", "mod");
  if (!out.ok) throw new Error(out.reason);
  return run(m, out.command as unknown as Command & Record<string, unknown>);
}

describe("a placed detail is one group, notes included", () => {
  it("puts the notes in the group so picking any line picks the whole detail", () => {
    const m = withDetail();
    const items = live(m);
    expect(items).toHaveLength(SOURCE.items.length);
    expect(items.every((i) => i.detailGroup === "g1")).toBe(true);
    const picked = expandDetailGroups(items, ["d-bars"]);
    expect(picked.items.map((i) => i.shape).sort()).toEqual(items.map((i) => i.shape).sort());
  });

  it("moves the whole detail with one pick: notes and leader tips travel with the geometry (the same as placing it elsewhere)", () => {
    const delta = { x: 250, y: -120 };
    const moved = edit(withDetail(), ["d-bars"], { op: "move", delta });
    const placedThere = withDetail(SOURCE, "g1", { x: 500 + delta.x, y: 400 + delta.y });
    const opts = { id: "x", name: "X", discipline: "structure", category: "c" };
    const a = captureDetailAssembly(moved, "v1", opts);
    const b = captureDetailAssembly(placedThere, "v1", opts);
    if (!a.ok || !b.ok) throw new Error("capture refused");
    // The note, its two leaders and the dimension sit exactly where a fresh placement puts them
    // (an edited rectangle becomes its four sides, so the geometry is compared by its extent).
    const annotated = (d: DetailAssemblyDef) => d.items.filter((i) => i.kind === "dimension" || i.kind === "text_note").map(({ id: _id, ...rest }) => rest);
    expect(annotated(a.definition)).toEqual(annotated(b.definition));
    expect([a.definition.widthMm, a.definition.heightMm]).toEqual([b.definition.widthMm, b.definition.heightMm]);
    const note = live(moved).find((i) => i.shape === "text")!;
    expect(leadersOf(note).map((l) => l.to)).toEqual([{ x: 1400 + delta.x, y: 460 + delta.y }, { x: 1200 + delta.x, y: 700 + delta.y }]);
    expect(leadersOf(note)[1]!.elbow).toEqual({ x: 1260 + delta.x, y: 900 + delta.y });
  });

  it("moving a note by itself leaves its leader tips on the drawing", () => {
    const before = live(withDetail()).find((i) => i.shape === "text")!;
    const m = edit(withDetail(), [before.id], { op: "move", delta: { x: 100, y: 0 } });
    // The note is grouped, so one pick takes the group; an ungrouped note alone keeps its tips.
    const ungrouped = withDetail(SOURCE, "");
    const loose = live(ungrouped).find((i) => i.shape === "text")!;
    const m2 = edit(ungrouped, [loose.id], { op: "move", delta: { x: 100, y: 0 } });
    const after = live(m2).find((i) => i.shape === "text")!;
    expect(after.points[0]).toEqual({ x: loose.points[0]!.x + 100, y: loose.points[0]!.y });
    expect(leadersOf(after).map((l) => l.to)).toEqual(leadersOf(loose).map((l) => l.to));
    expect(live(m).find((i) => i.shape === "text")!.points[0]!.x).toBe(before.points[0]!.x + 100);
  });

  it("turns the whole detail: the note keeps its upright box, its leader tips turn with the geometry", () => {
    const center = { x: 0, y: 0 };
    const m = edit(withDetail(), ["d-pad"], { op: "rotate", center, angleDeg: 90 });
    const original = live(withDetail()).find((i) => i.shape === "text")!;
    const note = live(m).find((i) => i.shape === "text")!;
    const turn = (p: { x: number; y: number }) => ({ x: Math.round(-p.y * 1000) / 1000, y: Math.round(p.x * 1000) / 1000 });
    expect(leadersOf(note).map((l) => l.to)).toEqual(leadersOf(original).map((l) => turn(l.to)));
    expect(note.note?.box.rotation).toBe(original.note?.box.rotation);
  });

  it("keeps a 1000 mm dimension through a quarter-turn and a rotated copy; refuses an oblique projection", () => {
    const center = { x: 0, y: 0 };
    for (const copy of [false, true]) {
      const model = edit(withDetail(), ["d-bars"], { op: "rotate", center, angleDeg: 90, copy });
      const turned = live(model).find((it) => it.shape === "dimension" && it.dim?.direction === "vertical");
      if (!turned) throw new Error("Turned dimension was dropped or measured on the wrong axis");
      expect(turned.dim).toMatchObject({ offsetMm: -12, prefix: "~", style: { units: "mm", roundTo: 5 } });
      expect(dimensionValues(model, null, turned)).toEqual([1000]);
      if (copy) expect(turned.detailGroup).not.toBe("g1");
    }
    expect(() => edit(withDetail(), ["d-pad"], { op: "rotate", center, angleDeg: 45 })).toThrow(/horizontal or vertical/);
  });

  it("keeps distinct groups apart through a polar array and ignores duplicate picks and unrelated owners", () => {
    let m = withDetail();
    m = run(m, { type: "batch_edits", commands: detailAssemblyCommands(SOURCE, { ownerId: "v1", idPrefix: "e", detailGroup: "g2", origin: { x: 3000, y: 0 } }) });
    const duplicated = [...live(m), ...live(m).map((i) => ({ ...i, ownerId: "other" as DrawingItem["ownerId"], id: ("other-" + i.id) as DrawingItem["id"] }))];
    expect(expandDetailGroups(duplicated, ["d-bars", "d-bars"]).items).toHaveLength(4);
    const array = edit(m, ["d-bars", "e-bars"], { op: "polar_array", count: 2, center: { x: 0, y: 0 }, angleDeg: 90 });
    const groups = new Set(live(array).map((i) => i.detailGroup));
    expect(groups.size).toBe(4);
    for (const group of groups) {
      expect(live(array).filter((i) => i.detailGroup === group && i.note)).toHaveLength(1);
      expect(live(array).filter((i) => i.detailGroup === group && i.dim)).toHaveLength(1);
    }
  });

  it("copies the whole detail as a new group the original does not follow", () => {
    const m = edit(withDetail(), ["d-pad"], { op: "copy", delta: { x: 3000, y: 0 } });
    const all = live(m);
    const copies = all.filter((i) => !i.id.startsWith("d-"));
    expect(copies.filter((i) => i.shape !== "line")).toHaveLength(2); // the dimension and the note; the pad copies as its four sides
    expect(all.filter((i) => i.id.startsWith("d-"))).toHaveLength(copies.length);
    expect(copies.some((i) => i.shape === "text")).toBe(true);
    const groups = new Set(all.map((i) => i.detailGroup));
    expect(groups.size).toBe(2);
    const copyNote = copies.find((i) => i.shape === "text")!;
    expect(leadersOf(copyNote)[0]!.to).toEqual({ x: 1400 + 3000, y: 460 });
    // Moving the copy leaves the original where it was.
    const moved = edit(m, [copies[0]!.id], { op: "move", delta: { x: 0, y: 500 } });
    const originalPad = live(moved).find((i) => i.id === "d-bars")!;
    expect(originalPad.points).toEqual(live(m).find((i) => i.id === "d-bars")!.points);
  });

  it("does not stretch the touching end of an adjacent copy", () => {
    const pair = edit(withDetail(), ["d-bars"], { op: "copy", delta: { x: 880, y: 0 } });
    const copy = live(pair).find(i => i.shape === "line" && i.detailGroup !== "g1");
    if (!copy) throw new Error("Missing line copy");
    const moved = edit(pair, ["d-bars"], { op: "move", delta: { x: 0, y: 90 } });
    expect(moved.elements[copy.id]).toEqual(copy);
  });

  it("deletes the whole detail with one pick", () => {
    const placed = withDetail();
    const whole = expandDetailGroups(live(placed), ["d-bars"]).items.map((i) => i.id);
    expect(whole).toHaveLength(SOURCE.items.length);
    const m = edit(placed, whole, { op: "delete" });
    expect(live(m)).toHaveLength(0);
    // Deleting one line alone still deletes just that line.
    expect(live(edit(placed, ["d-bars"], { op: "delete" }))).toHaveLength(SOURCE.items.length - 1);
  });
});

describe("dimensions in a saved detail", () => {
  const opts = { id: "x", name: "X", discipline: "structure", category: "c" };

  it("round-trips: points, offset, direction, prefix and units come back exactly", () => {
    const cap = captureDetailAssembly(withDetail(), "v1", opts);
    if (!cap.ok) throw new Error(cap.message);
    const dim = cap.definition.items.find((i) => i.kind === "dimension");
    expect(dim).toMatchObject({ kind: "dimension", points: [{ x: 0, y: 0 }, { x: 1000, y: 0 }], dim: { kind: "linear", direction: "horizontal", offsetMm: 12, prefix: "~", style: { units: "mm", roundTo: 5 } } });
    expect(cap.notices).toEqual([]);
    const again = withDetail(cap.definition, "g2", { x: 0, y: 0 });
    const item = live(again).find((i) => i.shape === "dimension")!;
    expect(item.dim).toMatchObject({ kind: "linear", offsetMm: 12, prefix: "~" });
    expect(item.points).toEqual([{ x: 0, y: 0 }, { x: 1000, y: 0 }]);
  });

  it("saves a dimension that followed another item as fixed measurements, and says so", () => {
    let m = withDetail();
    const dimItem = live(m).find((i) => i.shape === "dimension")!;
    m = run(m, { type: "update_drawing_item", itemId: dimItem.id, dim: { ...dimItem.dim!, refs: [{ elementId: "d-pad", anchor: "start" }, null] } });
    const cap = captureDetailAssembly(m, "v1", opts);
    if (!cap.ok) throw new Error(cap.message);
    expect(cap.notices.join(" ")).toMatch(/fixed measurements/);
    const saved = cap.definition.items.find((i) => i.kind === "dimension");
    expect(saved && "dim" in saved && saved.dim).not.toHaveProperty("refs");
  });

  it("freezes the current referenced endpoint and refuses a lost endpoint", () => {
    let m = withDetail();
    const dim = live(m).find((i) => i.shape === "dimension")?.dim;
    if (!dim) throw new Error("Missing dimension");
    m = run(m, { type: "update_drawing_item", itemId: "d-dim", dim: { ...dim, refs: [{ elementId: "d-bars", anchor: "start" }, null] } });
    const capture = captureDetailAssembly(m, "v1", opts);
    if (!capture.ok) throw new Error(capture.message);
    expect(capture.definition.items.find((i) => i.kind === "dimension")).toMatchObject({ points: [{ x: 60, y: 60 }, { x: 1000, y: 0 }] });
    m = run(m, { type: "delete_drawing_item", itemId: "d-bars" });
    expect(captureDetailAssembly(m, "v1", opts)).toMatchObject({ ok: false, unsupported: [{ itemId: "d-dim" }] });
  });

  it("will not draw a measurement that would read wrong: fixed text when scaled, a horizontal dimension when turned", () => {
    const text: DetailAssemblyDef = { ...SOURCE, items: [{ id: "d", kind: "dimension", points: [{ x: 0, y: 0 }, { x: 100, y: 0 }], dim: { kind: "linear", offsetMm: 8, textOverride: "TYP." }, }] };
    expect(() => detailAssemblyCommands(text, { ownerId: "v1", idPrefix: "a", scale: 2 })).toThrow(/fixed text/);
    expect(() => detailAssemblyCommands(SOURCE, { ownerId: "v1", idPrefix: "a", rotationDeg: 45 })).toThrow(/horizontal or vertical/);
    expect(() => detailAssemblyCommands(text, { ownerId: "v1", idPrefix: "a" })).not.toThrow();
  });
});

describe("editing a placed copy never changes the saved drawing", () => {
  it("saves a modified copy as a different drawing and leaves the source as it was", () => {
    const source = JSON.parse(JSON.stringify(SOURCE)) as DetailAssemblyDef;
    const placed = withDetail(source);
    const edited = edit(placed, ["d-bars"], { op: "move", delta: { x: 40, y: 40 } });
    const edited2 = run(edited, { type: "add_drawing_item", itemId: "extra", ownerId: "v1", shape: "line", points: [{ x: 0, y: 0 }, { x: 200, y: 200 }], detailGroup: "g1" });
    const opts = { id: "firm:detail_assembly:footing-2", name: "Footing (modified)", discipline: "structure", category: "Footings" };
    const original = captureDetailAssembly(placed, "v1", opts);
    const modified = captureDetailAssembly(edited2, "v1", opts);
    if (!original.ok || !modified.ok) throw new Error("capture refused");
    // The edited pad became its four sides and one line was added; the saved drawing is a different one.
    expect(modified.definition.items.length).toBeGreaterThan(original.definition.items.length);
    expect(modified.definition.items.some((i) => i.kind === "line" && i.points[1]?.x === 200)).toBe(true);
    expect(source).toEqual(SOURCE);
  });
});

describe("undo, redo and reopening a placed detail", () => {
  it("undoes a whole-detail move (notes and leaders back where they were) and redoes it", () => {
    const placed = withDetail();
    const out = modifyCommand(live(placed), ["d-bars"], { op: "move", delta: { x: 300, y: 100 } }, "v1", "mv");
    if (!out.ok) throw new Error(out.reason);
    const moved = run(placed, out.command as never);
    const everything = (m: ModelState) => Object.values(m.elements).filter((e): e is DrawingItem => e.kind === "drawing_item");
    const was = (id: string) => everything(placed).find((o) => o.id === id);
    const touched = everything(moved).filter((i) => JSON.stringify(i) !== JSON.stringify(was(i.id)));
    expect(touched.length).toBeGreaterThanOrEqual(SOURCE.items.length);
    const undone = run(moved, {
      type: "restore_document_elements",
      items: touched.map((i) => ({ elementId: i.id, before: was(i.id) ?? null, expectedVersion: i.version })),
    });
    const look = (i: DrawingItem) => JSON.stringify({ shape: i.shape, points: i.points, note: i.note, detailGroup: i.detailGroup, dim: i.dim, lineStyle: i.lineStyle });
    expect(live(undone).map((i) => i.id).sort()).toEqual(live(placed).map((i) => i.id).sort());
    for (const original of live(placed)) expect(look(live(undone).find((i) => i.id === original.id)!)).toBe(look(original));
    // Redo puts each item back as the edit left it (restore again, from the edit's own result).
    const redone = run(undone, {
      type: "restore_document_elements",
      items: touched.map((i) => ({ elementId: i.id, before: i, expectedVersion: (undone.elements[i.id] as DrawingItem).version })),
    });
    const note = live(redone).find((i) => i.shape === "text")!;
    expect(leadersOf(note)[0]!.to).toEqual({ x: 1400 + 300, y: 460 + 100 });
  });

  it("keeps the group, the notes and their leaders through saving and reopening the model", () => {
    const placed = withDetail();
    const reopened = JSON.parse(JSON.stringify(placed)) as ModelState;
    const note = live(reopened).find((i) => i.shape === "text")!;
    expect(note.detailGroup).toBe("g1");
    expect(leadersOf(note)).toHaveLength(2);
    const moved = edit(reopened, ["d-bars"], { op: "move", delta: { x: 10, y: 0 } });
    expect(leadersOf(live(moved).find((i) => i.shape === "text")!)[0]!.to.x).toBe(1410);
  });
});
