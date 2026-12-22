/**
 * @jest-environment node
 *
 * Reusable typical details in project and firm libraries, through the
 * existing FileLibraryProvider (no second store): save, find, collisions,
 * invalid drawings, reload, and reuse in another project through the firm.
 */
import { fieldProviderRegistry, type DetailAssemblyDef } from "@permitzip/bim-kernel";
import { bimFormulaEngine, bimUnitsCatalog } from "../bim-formula";
import { builtinLibrarySource } from "../builtin/aec";
import { buildDetailAssemblyItem, detailAssemblyOf, mergeDetailEntries, newDetailItemId, storageLibraryFileSystem, type LibraryStorage } from "../detail-assembly-library";
import { FileLibraryProvider, type FileLibrarySource } from "../file-provider";
import { detailAssemblyItemSchema, type DetailAssemblyItem } from "../items/sheet-items";
import { makeItem } from "../schema";

class MemoryStorage implements LibraryStorage {
  private readonly data = new Map<string, string>();
  get length(): number { return this.data.size; }
  getItem(key: string): string | null { return this.data.get(key) ?? null; }
  setItem(key: string, value: string): void { this.data.set(key, value); }
  key(index: number): string | null { return [...this.data.keys()][index] ?? null; }
}

const DRAWING: DetailAssemblyDef = {
  id: "x", name: "x", discipline: "structure", category: "footings", widthMm: 600, heightMm: 400, defaultScale: 12,
  items: [
    { id: "a", kind: "line", points: [{ x: 0, y: 0 }, { x: 600, y: 0 }], lineStyle: { weight: "wide" } },
    { id: "b", kind: "text_note", at: { x: 10, y: 300 }, width: 50, text: "3 #5 TOP", leaders: [{ to: { x: 300, y: 0 } }] },
  ],
};

const sources = (project: string): FileLibrarySource[] => [
  { scope: { id: `project:${project}`, kind: "project", name: `Project ${project}` }, kind: "folder", path: `project/${project}` },
  { scope: { id: "firm:local", kind: "firm", name: "My firm" }, kind: "folder", path: "firm" },
  builtinLibrarySource(),
];
const providerOver = (storage: LibraryStorage, project: string) =>
  new FileLibraryProvider({ sources: sources(project), env: { formula: bimFormulaEngine, units: bimUnitsCatalog, registry: fieldProviderRegistry() }, fs: storageLibraryFileSystem(storage) });

const itemIn = (scopeKind: "project" | "firm", name: string, taken: ReadonlySet<string> = new Set()): DetailAssemblyItem =>
  buildDetailAssemblyItem({ id: newDetailItemId({ kind: scopeKind }, name, taken), name, discipline: "structure", category: "footings", definition: DRAWING, defaultScale: 12 });

describe("saving a detail into a library", () => {
  it("builds a valid revision-1 item that carries the drawing and refuses a drawing the sheet cannot draw", () => {
    const item = itemIn("firm", "Grade beam step");
    expect(detailAssemblyItemSchema.safeParse(item).success).toBe(true);
    expect(item.id).toBe("firm:detail_assembly:grade-beam-step");
    expect(item.revision).toBe(1);
    expect((item.definition as { id: string }).id).toBe(item.id);
    expect(() => buildDetailAssemblyItem({ id: "firm:detail_assembly:bad", name: "Bad", discipline: "structure", category: "x", definition: { ...DRAWING, items: [] } })).toThrow(/not valid/);
    expect(detailAssemblyItemSchema.safeParse({ ...item, definition: { ...(item.definition as object), widthMm: -1 } }).success).toBe(false);
  });

  it("picks a new id when a name is taken, and the provider refuses to overwrite the existing item", async () => {
    const storage = new MemoryStorage();
    const p = await providerOver(storage, "A").load().then(() => providerOver(storage, "A"));
    await p.load();
    const first = itemIn("project", "Step");
    expect((await p.publish("project:A", makeItem("detail_assembly", first), 0)).ok).toBe(true);
    expect(newDetailItemId({ kind: "project" }, "Step", new Set([first.id]))).toBe("project:detail_assembly:step-2");
    const clash = await p.publish("project:A", makeItem("detail_assembly", { ...first, name: "Different" }), 0);
    expect(clash.ok).toBe(false);
    if (!clash.ok) expect(clash.code).toBe("conflict");
    const stored = await p.get(first.id);
    expect(stored.body).toMatchObject({ name: "Step", revision: 1 });
  });

  it("refuses a stale file write instead of erasing a detail added by another provider", async () => {
    const storage = new MemoryStorage();
    const first = providerOver(storage, "A");
    const stale = providerOver(storage, "A");
    await Promise.all([first.load(), stale.load()]);
    const saved = itemIn("project", "One");
    expect((await first.publish("project:A", makeItem("detail_assembly", saved), 0)).ok).toBe(true);
    await expect(stale.publish("project:A", makeItem("detail_assembly", itemIn("project", "Two")), 0)).rejects.toThrow(/library changed/);
    const fresh = providerOver(storage, "A");
    expect((await fresh.list("project:A")).map((i) => i.id)).toEqual([saved.id]);
  });

  it("refuses an invalid drawing at publish, naming what is wrong", async () => {
    const p = providerOver(new MemoryStorage(), "A");
    await p.load();
    const bad = { ...itemIn("project", "Bad"), definition: { ...DRAWING, id: "project:detail_assembly:bad", items: [{ kind: "line", points: [{ x: 0, y: 0 }] }] } as Record<string, unknown> };
    const res = await p.publish("project:A", makeItem("detail_assembly", bad as DetailAssemblyItem), 0);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.message).toMatch(/isn't valid|not valid/i);
  });
});

describe("persistence and reuse", () => {
  it("is found again after reload, and a firm detail is reusable in another project while a project detail is not", async () => {
    const storage = new MemoryStorage();
    const a = providerOver(storage, "A");
    await a.load();
    const proj = itemIn("project", "Only here");
    const firm = itemIn("firm", "Firm standard step");
    expect((await a.publish("project:A", makeItem("detail_assembly", proj), 0)).ok).toBe(true);
    expect((await a.publish("firm:local", makeItem("detail_assembly", firm), 0)).ok).toBe(true);

    const reopenedA = providerOver(storage, "A");
    await reopenedA.load();
    expect((await reopenedA.list("project:A", { type: "detail_assembly" })).map((s) => s.id)).toEqual([proj.id]);
    expect((await reopenedA.list("firm:local", { type: "detail_assembly" })).map((s) => s.id)).toEqual([firm.id]);

    const b = providerOver(storage, "B");
    await b.load();
    expect((await b.list("project:B", { type: "detail_assembly" }))).toEqual([]);
    expect((await b.list("firm:local", { type: "detail_assembly" })).map((s) => s.id)).toEqual([firm.id]);
    const got = await b.get(firm.id);
    expect(got.scope).toBe("firm:local");
    expect(detailAssemblyOf(got.body as DetailAssemblyItem, () => undefined)?.items).toHaveLength(2);
    await expect(b.get(proj.id)).rejects.toThrow();
  });
});

describe("mergeDetailEntries", () => {
  const registered = new Map<string, DetailAssemblyDef>([["mech.takeoff", { ...DRAWING, id: "mech.takeoff", name: "Takeoff", discipline: "mechanical", category: "duct_fittings" }]]);
  const lookup = (id: string) => registered.get(id);
  const project = { id: "project:A", kind: "project" as const, name: "A" };
  const firmScope = { id: "firm:local", kind: "firm" as const, name: "Firm" };

  it("lists each detail once, the higher source winning, and hides a pack assembly an item already stands for", () => {
    const same = itemIn("firm", "Same");
    const wrapper: DetailAssemblyItem = { id: "firm:detail_assembly:takeoff", revision: 2, key: "firm:detail_assembly:takeoff", name: "Firm takeoff", assemblyId: "mech.takeoff" };
    const { entries, skipped } = mergeDetailEntries(
      [{ scope: firmScope, items: [same, wrapper] }, { scope: project, items: [{ ...same, name: "Same, project copy" }] }],
      [...registered.values()],
      lookup,
    );
    expect(entries.filter((e) => e.id === same.id)).toHaveLength(1);
    expect(entries.find((e) => e.id === same.id)?.source.kind).toBe("project");
    expect(entries.find((e) => e.id === same.id)?.name).toBe("Same, project copy");
    expect(entries.some((e) => e.id === "assembly:mech.takeoff")).toBe(false);
    expect(entries.find((e) => e.id === wrapper.id)?.assembly.id).toBe("mech.takeoff");
    expect(skipped).toEqual([]);
  });

  it("keeps a pack assembly with no item, skips a deprecated item, and reports an item whose assembly is gone", () => {
    const dep = { ...itemIn("firm", "Old"), deprecated: true };
    const ghost: DetailAssemblyItem = { id: "firm:detail_assembly:ghost", revision: 1, key: "firm:detail_assembly:ghost", name: "Ghost", assemblyId: "nope.nothing" };
    const { entries, skipped } = mergeDetailEntries([{ scope: firmScope, items: [dep, ghost] }], [...registered.values()], lookup);
    expect(entries.map((e) => e.id)).toEqual(["assembly:mech.takeoff"]);
    expect(skipped.map((s) => s.id)).toEqual(["firm:detail_assembly:ghost"]);
    expect(skipped[0]!.reason).toMatch(/no add-on/);
  });
});
