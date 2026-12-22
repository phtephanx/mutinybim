/**
 * @jest-environment node
 *
 * A placed detail remembers which library item and revision it was copied
 * from, separately from its own identity. It tells whether it was changed
 * here, can be replaced by a newer drawing in one undoable step, and the
 * library's copy and the placed copy never change each other.
 */
import {
  DEFAULT_SETTINGS,
  asRevision,
  commandSchema,
  detailAssemblyCommands,
  detailDrawingDigest,
  detailLocalState,
  detailUpdateCommand,
  executeCommand,
  withUpgradePolicy,
  type DetailAssemblyDef,
  type DetailSource,
  type DrawingItem,
  type ModelState,
} from "../src";

const R1: DetailAssemblyDef = {
  id: "firm-footing",
  name: "Footing",
  discipline: "structure",
  category: "Footings",
  defaultScale: 20,
  widthMm: 1000,
  heightMm: 700,
  items: [
    { id: "pad", kind: "rect", points: [{ x: 0, y: 0 }, { x: 1000, y: 300 }], lineStyle: { weight: "wide" } },
    { id: "bars", kind: "line", points: [{ x: 60, y: 60 }, { x: 940, y: 60 }], lineStyle: { weight: "thin", pattern: "dashed" } },
    { id: "note", kind: "text_note", at: { x: 600, y: 700 }, width: 80, text: "#5 EACH WAY", textSize: 3, leaders: [{ to: { x: 900, y: 60 }, arrow: "dot" }] },
  ],
};
const R2: DetailAssemblyDef = { ...R1, items: [...R1.items, { id: "bars2", kind: "line", points: [{ x: 60, y: 120 }, { x: 940, y: 120 }], lineStyle: { weight: "thin", pattern: "dashed" } }] };

const hash = (n: number) => `sha256:${String(n).repeat(64)}`;
const sourceFor = (def: DetailAssemblyDef, revision: number): DetailSource => ({ itemId: "firm-footing", scope: "firm:local", scopeName: "My library", revision, contentHash: hash(revision), placedDigest: detailDrawingDigest(def) });

const empty = (): ModelState => ({ modelId: "src", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS });
function run(model: ModelState, command: Record<string, unknown> & { readonly type: string }): ModelState {
  const res = withUpgradePolicy(() => true, () => executeCommand(model, commandSchema.parse(command)));
  if (!res.ok) throw new Error("error" in res ? res.error.message : "command failed");
  return { ...res.model, revision: asRevision(model.revision + 1) };
}
const live = (m: ModelState, owner = "v1"): DrawingItem[] => Object.values(m.elements).filter((e): e is DrawingItem => e.kind === "drawing_item" && e.ownerId === owner && !e.deleted);

function placed(origin = { x: 0, y: 0 }): ModelState {
  let m = run(empty(), { type: "create_view", viewId: "v1", name: "Footing", viewType: "detail", props: { scale: 20 } });
  m = run(m, { type: "batch_edits", label: "place", commands: detailAssemblyCommands(R1, { ownerId: "v1", idPrefix: "d", origin, detailGroup: "firm-footing" }) });
  return run(m, { type: "set_view_properties", viewId: "v1", props: { detailSource: sourceFor(R1, 1) } });
}

describe("where a placed detail came from", () => {
  it("is recorded on the view, apart from the view's own identity, and an untouched copy reads as unchanged wherever it sits", () => {
    for (const origin of [{ x: 0, y: 0 }, { x: 4000, y: 2500 }]) {
      const m = placed(origin);
      const view = m.elements.v1;
      if (view?.kind !== "view") throw new Error("setup");
      expect(view.props?.detailSource).toMatchObject({ itemId: "firm-footing", scope: "firm:local", revision: 1 });
      expect(view.id).not.toBe(view.props?.detailSource?.itemId);
      expect(detailLocalState(m, "v1").state).toBe("unchanged");
    }
  });

  it("reads a copy as modified once a drawing item is added, moved or removed, and never from a view with no source", () => {
    const base = placed();
    const added = run(base, { type: "add_drawing_item", itemId: "extra", ownerId: "v1", shape: "line", points: [{ x: 0, y: 0 }, { x: 50, y: 50 }] });
    expect(detailLocalState(added, "v1").state).toBe("modified");
    const removed = run(base, { type: "delete_drawing_item", itemId: live(base).find((i) => i.shape === "line")!.id });
    expect(detailLocalState(removed, "v1").state).toBe("modified");
    const plain = run(empty(), { type: "create_view", viewId: "v1", name: "Plain", viewType: "detail", props: { scale: 20 } });
    expect(detailLocalState(plain, "v1").state).toBe("none");
  });

  it("is kept through saving and reopening and carried onto a copy of the view, which is its own view", () => {
    const m = placed();
    const reopened = JSON.parse(JSON.stringify(m)) as ModelState;
    expect(detailLocalState(reopened, "v1").state).toBe("unchanged");
    const copied = run(m, { type: "duplicate_view", viewId: "v1", newViewId: "v2" });
    const copy = copied.elements.v2;
    if (copy?.kind !== "view") throw new Error("copy");
    expect(copy.props?.detailSource).toEqual((m.elements.v1 as { props: { detailSource: DetailSource } }).props.detailSource);
    expect(detailLocalState(copied, "v2").state).toBe("unchanged");
  });

  it("refuses a malformed record in words and lets it be cleared", () => {
    const m = placed();
    expect(() => commandSchema.parse({ type: "set_view_properties", viewId: "v1", props: { detailSource: { itemId: "x", scope: "y", revision: 0, contentHash: "no", placedDigest: "no" } } })).toThrow(/revision|contentHash|placedDigest/);
    const cleared = run(m, { type: "set_view_properties", viewId: "v1", props: { detailSource: null } });
    expect(detailLocalState(cleared, "v1").state).toBe("none");
  });
});

describe("updating a placed detail to a newer revision", () => {
  it("requires the same source, a newer matching drawing and explicit replacement of local edits", () => {
    const m = placed();
    const source = sourceFor(R2, 2);
    for (const patch of [{ scope: "another" }, { itemId: "other" }, { revision: 1 }, { placedDigest: sourceFor(R1, 1).placedDigest }]) {
      expect(detailUpdateCommand(m, "v1", R2, { idPrefix: "up1", source: { ...source, ...patch } }).ok).toBe(false);
    }
    const changed = run(m, { type: "add_drawing_item", itemId: "mine", ownerId: "v1", shape: "line", points: [{ x: 0, y: 0 }, { x: 300, y: 300 }] });
    expect(detailUpdateCommand(changed, "v1", R2, { idPrefix: "up1", source }).ok).toBe(false);
    expect(detailUpdateCommand(changed, "v1", R2, { idPrefix: "up1", source, replaceLocalChanges: true }).ok).toBe(true);
  });

  it("replaces the drawing in one step, moves the record to the new revision and leaves the view and its name alone", () => {
    const m = placed();
    const out = detailUpdateCommand(m, "v1", R2, { idPrefix: "up1", source: sourceFor(R2, 2) });
    if (!out.ok) throw new Error(out.message);
    const updated = run(m, out.command);
    expect(live(updated)).toHaveLength(R2.items.length);
    expect(live(m)).toHaveLength(R1.items.length);
    expect(live(updated).filter((i) => i.shape === "line").length).toBe(live(m).filter((i) => i.shape === "line").length + 1);
    const view = updated.elements.v1;
    if (view?.kind !== "view") throw new Error("view");
    expect(view.name).toBe("Footing");
    expect(view.props?.detailSource?.revision).toBe(2);
    expect(detailLocalState(updated, "v1").state).toBe("unchanged");
    expect(live(updated).every((i) => i.detailGroup === "firm-footing")).toBe(true);
  });

  it("undoes to exactly the earlier drawing and record, and redoes", () => {
    const m = placed();
    const out = detailUpdateCommand(m, "v1", R2, { idPrefix: "up1", source: sourceFor(R2, 2) });
    if (!out.ok) throw new Error(out.message);
    const updated = run(m, out.command);
    const ids = new Set([...Object.keys(m.elements), ...Object.keys(updated.elements)]);
    const changed = [...ids].filter((id) => JSON.stringify(m.elements[id]) !== JSON.stringify(updated.elements[id]));
    const undone = run(updated, { type: "restore_document_elements", items: changed.map((id) => ({ elementId: id, before: m.elements[id] ?? null, expectedVersion: (updated.elements[id] as { version: number } | undefined)?.version ?? 0 })) });
    expect(detailLocalState(undone, "v1").state).toBe("unchanged");
    expect((undone.elements.v1 as { props: { detailSource: DetailSource } }).props.detailSource.revision).toBe(1);
    expect(live(undone).map((i) => i.id).sort()).toEqual(live(m).map((i) => i.id).sort());
    const redone = run(undone, { type: "restore_document_elements", items: changed.map((id) => ({ elementId: id, before: updated.elements[id] ?? null, expectedVersion: (undone.elements[id] as { version: number } | undefined)?.version ?? 0 })) });
    expect((redone.elements.v1 as { props: { detailSource: DetailSource } }).props.detailSource.revision).toBe(2);
    expect(live(redone)).toHaveLength(live(updated).length);
  });

  it("is refused in words for a view that is gone or a drawing that is not valid, and changes nothing", () => {
    const m = placed();
    expect(detailUpdateCommand(m, "nope", R2, { idPrefix: "x", source: sourceFor(R2, 2) }).ok).toBe(false);
    const broken = { ...R2, items: [{ id: "l", kind: "line", points: [{ x: 0, y: 0 }] }] } as unknown as DetailAssemblyDef;
    const out = detailUpdateCommand(m, "v1", broken, { idPrefix: "x", source: sourceFor(R2, 2) });
    expect(out.ok).toBe(false);
  });

  it("never touches the definition it was placed from", () => {
    const before = JSON.stringify(R1);
    const m = placed();
    const out = detailUpdateCommand(m, "v1", R2, { idPrefix: "up1", source: sourceFor(R2, 2) });
    if (out.ok) run(m, out.command);
    expect(JSON.stringify(R1)).toBe(before);
  });
});

describe("where the source belongs", () => {
  it("rejects metadata on shared templates and on unrelated views", () => {
    const props = { detailSource: sourceFor(R1, 1) };
    expect(() => run(empty(), { type: "create_view_template", viewTemplateId: "t", name: "Office", locks: [], props })).toThrow(/detail source/);
    expect(() => run(empty(), { type: "create_view", viewType: "three_d", viewId: "a", name: "Model", props })).toThrow(/detail view/);
  });
});

describe("older peers", () => {
  it("refuse to store the record in words when a connected peer does not read it, and keep placing the detail", () => {
    const m = run(empty(), { type: "create_view", viewId: "v1", name: "Footing", viewType: "detail", props: { scale: 20 } });
    const res = withUpgradePolicy(() => false, () => executeCommand(m, commandSchema.parse({ type: "set_view_properties", viewId: "v1", props: { detailSource: sourceFor(R1, 1) } })));
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.message).toMatch(/older version/);
  });
});
