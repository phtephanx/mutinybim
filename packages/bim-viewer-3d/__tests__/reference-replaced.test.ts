/**
 * @jest-environment node
 *
 * A linked element the open model has converted is hidden in the linked
 * model, so nothing shows twice; when unsure, the linked copy stays, because
 * showing something twice is a smaller mistake than something vanishing.
 */
import * as THREE from "three";
import type { BimElement, ModelState } from "@permitzip/bim-kernel";
import { replacedGlobalIds, replacedItems, type ReplacedBySource } from "../src/reference-replaced";
import { ModelViewer3D } from "../src/viewer";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";
import { elementSolids } from "../src/native-geometry";

installFirstPartyAddOns();

const wall = (id: string, provenance?: Record<string, unknown>, deleted = false) => ({ id, kind: "wall", version: 0, authoredRev: {}, ...(provenance ? { provenance } : {}), ...(deleted ? { deleted: true } : {}) });
const modelOf = (...elements: ReturnType<typeof wall>[]) => ({ elements: Object.fromEntries(elements.map((e) => [e.id, e])) }) as unknown as ModelState;
const bySource = (rows: Record<string, string[]>): ReplacedBySource => new Map(Object.entries(rows).map(([s, ids]) => [s, new Map([[null, new Set(ids)]])]));
const sorted = (m: ReplacedBySource) => Object.fromEntries([...m].map(([s, refs]) => [s, [...refs.values()].flatMap((ids) => [...ids]).sort()]));

describe("which linked elements the model has converted", () => {
  it("is every element with a body that remembers the GlobalId and linked version it came from", () => {
    const model = modelOf(
      wall("imp.a", { ifcGlobalId: "A", source: "v1" }),
      wall("imp.b", { ifcGlobalId: "B", source: "v2" }),
      wall("own"),
      // Stamped by hand with a GlobalId only, not converted from a linked version.
      wall("hand", { ifcGlobalId: "H" }),
      wall("gone", { ifcGlobalId: "G", source: "v1" }, true),
      // A footing with no thickness, or a wall a window fills: nothing to draw.
      wall("imp.flat", { ifcGlobalId: "F", source: "v1" }),
    );
    expect(sorted(replacedGlobalIds(model, (el: BimElement) => el.id !== "imp.flat"))).toEqual({ v1: ["A"], v2: ["B"] });
  });

  it("is empty for a model with nothing converted", () => {
    expect(replacedGlobalIds(modelOf(wall("own")), () => true).size).toBe(0);
  });
});

const target = (key: string, guids: Record<string, number>, versionIds?: string[]) => ({
  key,
  referenceId: key,
  ...(versionIds ? { versionIds } : {}),
  lookup: async (ids: string[]) => new Map(ids.flatMap((g) => (guids[g] === undefined ? [] : [[g, guids[g]!] as const]))),
});

describe("which link a converted element hides in", () => {
  it("the link that lists its version, not another copy of the same house", async () => {
    const a = target("A", { W: 1 }, ["va1", "va2"]);
    const b = target("B", { W: 9 }, ["vb1"]);
    const out = await replacedItems(bySource({ va1: ["W"] }), [a, b]);
    expect(Object.fromEntries(out)).toEqual({ A: [1] });
  });

  it("an older version of the link still matches it", async () => {
    const out = await replacedItems(bySource({ va1: ["W"] }), [target("A", { W: 1 }, ["va2", "va1"])]);
    expect(Object.fromEntries(out)).toEqual({ A: [1] });
  });

  it("when a link is unloaded, another copy with the same GlobalId cannot stand in for it", async () => {
    const v1 = wall("w", { source: "v1", ifcReferenceId: "A", ifcGlobalId: "W" });
    const wanted = replacedGlobalIds(modelOf(v1), () => true);
    const a = target("A", { W: 1 });
    const b = target("B", { W: 2 });
    expect((await replacedItems(wanted, [b])).size).toBe(0);
    expect(Object.fromEntries(await replacedItems(wanted, [a, b]))).toEqual({ A: [1] });
    expect((await replacedItems(wanted, [target("A", { W: 1 }, ["other"])])).size).toBe(0);
  });

  it("keeps old records visible when neither link identity nor version history is available", async () => {
    const out = await replacedItems(bySource({ v: ["W"] }), [target("A", { W: 1 })]);
    expect(out.size).toBe(0);
  });

  it("two links sharing one version: the copy stays in both", async () => {
    const out = await replacedItems(bySource({ v: ["W"] }), [target("A", { W: 1 }, ["v"]), target("B", { W: 2 }, ["v"])]);
    expect(out.size).toBe(0);
  });
});

describe("parts imported into a single element", () => {
  it("uses only the recorded parts in a newer link and leaves new landings and replacement products visible", async () => {
    const stair = wall("aggregate", { source: "v1", ifcGlobalId: "STAIR", ifcPartGlobalIds: ["FLIGHT", "MID"] });
    const wanted = replacedGlobalIds(modelOf(stair), () => true);
    const before = target("A", { STAIR: 10, FLIGHT: 11, MID: 12, RAIL: 13, TOP: 14 }, ["v1"]);
    const after = target("A", { STAIR: 10, NEW: 11, MID: 12, RAIL: 13, TOP: 14, ADDED: 15 }, ["v1", "v2"]);
    expect((await replacedItems(wanted, [before])).get("A")).toEqual([10, 11, 12]);
    expect((await replacedItems(wanted, [after])).get("A")).toEqual([10, 12]);
    expect(replacedGlobalIds(modelOf(stair), () => false).size).toBe(0);
  });

  it("a railing in a stair that came in by itself hides by its own id, once, and one still linked stays drawn", async () => {
    const stair = wall("stair", { source: "v1", ifcGlobalId: "STAIR", ifcPartGlobalIds: ["FLIGHT"] });
    // A railing converts as a part of its own; the stair records only the flights it was built from.
    const rail = wall("rail", { source: "v1", ifcGlobalId: "RAIL" });
    const link = target("A", { STAIR: 10, FLIGHT: 11, RAIL: 12, OTHER_RAIL: 13 }, ["v1"]);
    expect((await replacedItems(replacedGlobalIds(modelOf(stair, rail), () => true), [link])).get("A")).toEqual([10, 11, 12]);
    // The stair stayed linked: only the railing hides, and the stair and its flight show.
    expect((await replacedItems(replacedGlobalIds(modelOf(rail), () => true), [link])).get("A")).toEqual([12]);
    // The railing stayed linked: it shows with the stair hidden round it.
    expect((await replacedItems(replacedGlobalIds(modelOf(stair), () => true), [link])).get("A")).toEqual([10, 11]);
  });

  it("never guesses which parts belong to an older or malformed aggregate", () => {
    for (const ifcPartGlobalIds of [undefined, null, ["PART", 42], "PART"]) {
      const el = wall("old", { source: "v1", ifcGlobalId: "WHOLE", ifcPartGlobalIds });
      expect(sorted(replacedGlobalIds(modelOf(el), () => true))).toEqual({ v1: ["WHOLE"] });
    }
  });
});

type Call = readonly [string, ...unknown[]];

/** A Fragments model that knows some GlobalIds, and records what the viewer hides. */
function fakeModel(guids: Record<string, number>, categoryIds: Record<string, number[]> = {}) {
  const calls: Call[] = [];
  const model = {
    object: new THREE.Group(),
    getLocalIdsByGuids: async (ids: string[]) => ids.map((g) => guids[g] ?? null),
    setVisible: async (ids: number[] | undefined, v: boolean) => void calls.push(["setVisible", ids, v]),
    resetVisible: async () => void calls.push(["resetVisible"]),
    getItemsOfCategories: async (res: RegExp[]) => {
      const out: Record<string, number[]> = {};
      for (const [cat, ids] of Object.entries(categoryIds)) if (res.some((r) => r.test(cat))) out[cat] = ids;
      return out;
    },
  };
  return { model, calls };
}

interface ViewerInternals {
  setReplacedReferenceItems: ModelViewer3D["setReplacedReferenceItems"];
  planCategoriesOf(entry: unknown, visible: boolean): Promise<void>;
  convertedHasBody(el: { id: string }, view: ModelState, levels: ReadonlySet<string> | null, hostedIn: () => ReadonlyMap<string, readonly object[]>): boolean;
}

/** The real viewer methods over fake Fragments models. Like other viewer tests, it skips the constructor, so the hiding's own fields start unset. */
function viewerWith(entries: Record<string, { model: ReturnType<typeof fakeModel>["model"]; versionIds?: string[] }>) {
  const viewer: object = Object.create(ModelViewer3D.prototype);
  const references = new Map(Object.entries(entries).map(([id, { model, versionIds }]) => [id, { model, info: { id, label: id, discipline: "architecture", loadMs: 0, levels: [] }, hiddenIds: [], toneHiddenIds: [], categoryIds: new Map(), ...(versionIds ? { versionIds } : {}) }]));
  let updates = 0;
  Object.assign(viewer, {
    references,
    isolatedLevel: null,
    mode: "3d",
    referencesBoxCache: null,
    fragments: { update: async () => void updates++ },
    invalidateShadows: () => undefined,
  });
  return { viewer: viewer as ViewerInternals, references, updates: () => updates };
}

describe("the viewer hides the linked copy of a converted element", () => {
  it("hides it and its parts in the link it came from, and shows them again when the model no longer has it", async () => {
    const products = { STAIR: 10, FLIGHT: 11, MID: 12, RAIL: 13, NEW_LANDING: 14, W: 5 };
    const arch = fakeModel(products);
    const copy = fakeModel(products);
    const { viewer, updates } = viewerWith({ arch: { model: arch.model, versionIds: ["v1"] }, copy: { model: copy.model, versionIds: ["v9"] } });
    await viewer.setReplacedReferenceItems(bySource({ v1: ["STAIR", "FLIGHT", "MID", "W", "Z"] }));
    expect(arch.calls).toEqual([["resetVisible"], ["setVisible", [5, 10, 11, 12], false]]);
    // The second copy of the house is left whole.
    expect(copy.calls).toEqual([]);
    expect(updates()).toBe(1);

    arch.calls.length = 0;
    await viewer.setReplacedReferenceItems(bySource({ v1: ["W"] }));
    expect(arch.calls).toEqual([["resetVisible"], ["setVisible", [5], false]]);

    // Main: nothing converted, the whole linked model shows.
    arch.calls.length = 0;
    await viewer.setReplacedReferenceItems(new Map());
    expect(arch.calls).toEqual([["resetVisible"]]);
  });

  it("does nothing while the set is the same", async () => {
    const arch = fakeModel({ A: 11 });
    const { viewer, updates } = viewerWith({ arch: { model: arch.model, versionIds: ["v"] } });
    await viewer.setReplacedReferenceItems(bySource({ v: ["A"] }));
    arch.calls.length = 0;
    await viewer.setReplacedReferenceItems(bySource({ v: ["A"] }));
    expect(arch.calls).toEqual([]);
    expect(updates()).toBe(1);
  });

  it("a quick run of models ends with the last one applied", async () => {
    const arch = fakeModel({ A: 11, B: 12 });
    const { viewer, references } = viewerWith({ arch: { model: arch.model, versionIds: ["v"] } });
    void viewer.setReplacedReferenceItems(bySource({ v: ["A"] }));
    void viewer.setReplacedReferenceItems(bySource({ v: ["A", "B"] }));
    await viewer.setReplacedReferenceItems(bySource({ v: ["B"] }));
    expect((references.get("arch") as { replacedIds?: number[] }).replacedIds).toEqual([12]);
    expect(arch.calls.at(-1)).toEqual(["setVisible", [12], false]);
  });

  it("leaving the plan brings slabs back, but not a converted one", async () => {
    const arch = fakeModel({ S: 40 }, { IFCSLAB: [40, 41] });
    const { viewer, references } = viewerWith({ arch: { model: arch.model, versionIds: ["v"] } });
    await viewer.setReplacedReferenceItems(bySource({ v: ["S"] }));
    arch.calls.length = 0;
    await viewer.planCategoriesOf(references.get("arch"), true);
    expect(arch.calls).toEqual([["setVisible", [40, 41], true], ["setVisible", [40], false]]);
  });

  it("a body is what the viewer draws, whatever the view hides", () => {
    const { viewer } = viewerWith({});
    Object.assign(viewer, { solidsById: new Map([["imp.wall", [{}]]]) });
    const view = modelOf();
    const none = () => new Map();
    expect(viewer.convertedHasBody({ id: "imp.wall" }, view, null, none)).toBe(true);
    expect(viewer.convertedHasBody({ id: "imp.footing" }, view, null, none)).toBe(false);
  });

  it("off the shown levels, a door that fills a wall takes its body away", () => {
    const m = twoLevels("hide");
    m.ok({ type: "create_element", elementId: "w", kind: "wall", levelId: "L1", size: { thicknessMm: 200, heightMm: 3000 }, placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 1200, y: 0 } } });
    const bare = m.head as ModelState;
    const wallRecord = bare.elements["w"] as unknown as { id: string };
    m.ok({ type: "create_hosted", elementId: "o", kind: "opening", openingType: "door", mark: "1", hostId: "w", s: 600, side: 1, size: { widthMm: 1200, heightMm: 3000 } });
    const filled = m.head as ModelState;
    // The wall's own record is unchanged by the door; only what is in it changes.
    expect(filled.elements["w"]).toBe(wallRecord);
    expect(elementSolids(filled.elements["w"]!, undefined, filled)).toHaveLength(0);

    const { viewer } = viewerWith({});
    Object.assign(viewer, { solidsById: new Map() });
    const otherLevel = new Set(["L2"]);
    const hosted = (view: ModelState) => () => new Map([["w", Object.values(view.elements).filter((e) => e.kind === "opening")]]);
    expect(viewer.convertedHasBody(wallRecord, bare, otherLevel, hosted(bare))).toBe(true);
    expect(viewer.convertedHasBody(wallRecord, filled, otherLevel, hosted(filled))).toBe(false);
  });
});
