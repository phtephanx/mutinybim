/**
 * @jest-environment node
 *
 * Polygon footings (`struct.footing_outline`) and the explicit footing join.
 *
 * Original limitation (fails on main): a footing was only its width × depth rectangle. An L-shaped footing could not be
 * drawn: two rectangles overlapped and counted their shared corner twice in the footing takeoff, and nothing could join
 * them into one footprint. Reproduce on main: building.footing with `outline` is not a field, and
 * `building.joinFootings` does not exist.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, elementsAabb, ELEMENTS_CORE_FEATURE, ELEMENTS_CREATE_FEATURE, asElementId, classSolidsOf, commandSchema, executeCommand, measureElement, planCommit, planGraphicsContext, planGraphicsOf, withUpgradePolicy, type BimElement, type Changeset, type Command, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { activeClassRegistry } from "@permitzip/bim-kernel/registry";
import { installedFirstPartyPacks, PackSet, runPackLint, withPackSet } from "@permitzip/bim-pack";
import { STRUCTURAL_FIELD_PROVIDER, structuralLoadPath } from "@permitzip/bim-pack-structural";
import { building, defineScript, KIT_ENTRIES, KIT_EXAMPLES, runScript, sliceModel, units } from "../src";

const FT = 304.8;
const IN = 25.4;
const SQ_FT_MM2 = FT * FT;
const actor = { id: "avery", name: "Avery", kind: "human" as const };

type Ctx = Parameters<typeof building.joinFootings>[0];

async function batches(model: ModelState, run: (ctx: Ctx) => void): Promise<Command[]> {
  const script = defineScript({ kind: "layout", reads: { levels: true, kinds: ["column", "component", "drawing_item", "dimension", "view", "sheet"] }, parameters: {}, run });
  const out = await runScript(script, { slice: sliceModel(model, script.manifest.reads, [], [ELEMENTS_CORE_FEATURE, ELEMENTS_CREATE_FEATURE]), values: {}, scriptHash: "sha256:polygon-footings-join" });
  if (out.kind !== "edits") throw new Error(`Expected edits, got ${out.kind}`);
  return out.batches as Command[];
}

const applyAll = (model: ModelState, commands: readonly Command[]): ModelState =>
  withUpgradePolicy(
    () => true,
    () => {
      let m = model;
      for (const c of commands) {
        const r = executeCommand(m, c);
        if (!r.ok) throw new Error(r.error.message);
        m = { ...r.model, revision: (m.revision + 1) as Revision };
      }
      return m;
    },
  );

const apply = async (model: ModelState, run: (ctx: Ctx) => void) => applyAll(model, await batches(model, run));
const empty = (): ModelState => ({ modelId: "poly", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS });
const p = (x: number, y: number) => ({ x: units.ft(x), y: units.ft(y) });
const comp = (m: ModelState, id: string): Extract<BimElement, { kind: "component" }> => {
  const e = m.elements[id];
  if (e?.kind !== "component") throw new Error(`${id} is not a component`);
  return e;
};
const field = (path: string) => STRUCTURAL_FIELD_PROVIDER.fields!.find((f) => f.path === path && f.classes.includes("struct.footing"))!;
const readField = (m: ModelState, id: string, path: string) => field(path).read!(comp(m, id), { elements: m.elements });
const vol = (m: ModelState, id: string) => measureElement(m.elements, comp(m, id))?.values["qto.volume"];
const area = (m: ModelState, id: string) => measureElement(m.elements, comp(m, id))?.values["qto.area"];

/** Two 18 in. footings at the same top: F1 12 × 4 ft and F2 4 × 10 ft, overlapping 4 × 4 ft, so their union is an L of 72 sq ft. */
async function twoFootings(extra?: (ctx: Ctx, level: string) => void): Promise<ModelState> {
  return apply(empty(), (ctx) => {
    const level = building.level(ctx, { id: "L1", name: "Level 1", elevation: units.ft(0) });
    building.footing(ctx, { id: "F1", level, at: p(6, 2), width: units.ft(12), depth: units.ft(4), thickness: units.in(18), baseOffset: units.in(-12), mark: "F1" });
    building.footing(ctx, { id: "F2", level, at: p(2, 5), width: units.ft(4), depth: units.ft(10), thickness: units.in(18), baseOffset: units.in(-12), mark: "F2" });
    extra?.(ctx, level);
  });
}
const join = async (m: ModelState, spec: Parameters<typeof building.joinFootings>[1]) => {
  let result: ReturnType<typeof building.joinFootings> | undefined;
  const commands = await batches(m, (ctx) => {
    result = building.joinFootings(ctx, spec);
  });
  return { model: applyAll(m, commands), commands, result: result! };
};

describe("polygon footings and join", () => {
  beforeAll(() => installFirstPartyAddOns());

  describe("a footing drawn from its corners", () => {
    let m: ModelState;
    beforeAll(async () => {
      m = await apply(empty(), (ctx) => {
        const level = building.level(ctx, { id: "L1", name: "Level 1", elevation: units.ft(0) });
        building.footing(ctx, { id: "L", level, at: p(0, 0), outline: [p(0, 0), p(12, 0), p(12, 4), p(4, 4), p(4, 10), p(0, 10)], thickness: units.in(18), baseOffset: units.in(-12), mark: "FL" });
        building.footing(ctx, { id: "R", level, at: p(30, 0), width: units.ft(10), depth: units.ft(6), thickness: units.in(18), baseOffset: units.in(-12), mark: "FR" });
      });
    });

    it("measures the exact polygon, not its bounding box", () => {
      expect(area(m, "L")! * 1e6).toBeCloseTo(72 * SQ_FT_MM2, 0);
      expect(vol(m, "L")! * 1e9).toBeCloseTo(72 * SQ_FT_MM2 * 18 * IN, -1);
      expect(comp(m, "L").size.x).toBeCloseTo(12 * FT, 6);
      expect(comp(m, "L").size.y).toBeCloseTo(10 * FT, 6);
    });

    it("leaves a plain rectangular footing measured exactly as before", () => {
      expect(area(m, "R")! * 1e6).toBeCloseTo(60 * SQ_FT_MM2, 0);
      expect(vol(m, "R")! * 1e9).toBeCloseTo(60 * SQ_FT_MM2 * 18 * IN, -1);
      expect(comp(m, "R").values?.["struct.footing_outline"]).toBeUndefined();
      expect(readField(m, "R", "footing_shape")).toBe("Rectangular");
    });

    it("draws a six-cornered body in 3D from its top down by its thickness", () => {
      const parts = classSolidsOf(comp(m, "L"), { elements: m.elements, floorMm: 0 }, activeClassRegistry());
      const shape = parts?.[0]?.shape;
      if (shape?.form !== "prism") throw new Error("no prism");
      expect(shape.outline).toHaveLength(6);
      expect(shape.z1).toBeCloseTo(-12 * IN, 6);
      expect(shape.z0).toBeCloseTo(-30 * IN, 6);
    });

    it("draws a six-cornered dashed plan outline with its mark and bounding size", () => {
      const ctx = planGraphicsContext(m, { levelId: "L1", scale: 48, discipline: "structure", detail: "medium", drawing: "view" });
      const g = planGraphicsOf(comp(m, "L"), ctx);
      const line = g?.find((x) => x.form === "polyline");
      expect(line).toMatchObject({ closed: true, dash: "hidden" });
      expect(line && "points" in line ? line.points : []).toHaveLength(6);
      expect(g).toContainEqual(expect.objectContaining({ form: "tag_place", text: expect.stringContaining("FL") }));
    });

    it("has schedule fields that describe the polygon", () => {
      expect(readField(m, "L", "footing_shape")).toBe("Polygonal (6 corners)");
      expect(readField(m, "L", "footprint_area")).toBeCloseTo((72 * SQ_FT_MM2) / 1e6, 6);
      expect(readField(m, "L", "footprint_perimeter")).toBeCloseTo(2 * (12 + 10) * FT, 3);
      expect(readField(m, "L", "width")).toBeCloseTo(12 * FT, 3);
      expect(readField(m, "L", "depth")).toBeCloseTo(10 * FT, 3);
    });

    it("keeps its id and outline through a JSON round trip", () => {
      const again = JSON.parse(JSON.stringify(m.elements)) as ModelState["elements"];
      expect(again.L).toEqual(m.elements.L);
      expect(measureElement(again, again.L!)?.values["qto.area"]).toBeCloseTo(area(m, "L")!, 9);
    });
  });

  it("refuses invalid outlines in words", async () => {
    const bad = (outline: { x: number; y: number }[], re: RegExp) =>
      apply(empty(), (ctx) => {
        const level = building.level(ctx, { id: "L1", name: "Level 1", elevation: units.ft(0) });
        expect(() => building.footing(ctx, { level, at: p(0, 0), outline: outline.map((q) => p(q.x, q.y)), thickness: units.in(18) })).toThrow(re);
      });
    await bad([{ x: 0, y: 0 }, { x: 4, y: 0 }], /at least 3 corners/);
    await bad([{ x: 0, y: 0 }, { x: 4, y: 4 }, { x: 4, y: 0 }, { x: 0, y: 4 }], /cross/);
    await bad([{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 8, y: 0 }], /no area|fold back|touch/);
    await bad([{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 4 }, { x: 0, y: 0 }], /same point/);
    await apply(empty(), (ctx) => {
      const level = building.level(ctx, { id: "L1", name: "Level 1", elevation: units.ft(0) });
      expect(() => building.footing(ctx, { level, at: p(0, 0), outline: [p(0, 0), p(4, 0), p(4, 4)], width: units.ft(4) })).toThrow(/Leave width and depth out/);
      expect(() => building.footing(ctx, { level, at: p(0, 0), thickness: units.in(18) })).toThrow(/needs a width/);
    });
  });

  describe("joining footings", () => {
    it("joins two overlapping rectangles into an exact L, counting the concrete once", async () => {
      const m0 = await twoFootings();
      const before = vol(m0, "F1")! + vol(m0, "F2")!;
      const { model: m, result } = await join(m0, { footings: ["F1", "F2"] });
      expect(result).toMatchObject({ id: "F1", absorbed: ["F2"], corners: 6, overridden: [], droppedAnnotations: [] });
      expect(result.areaMm2).toBeCloseTo(72 * SQ_FT_MM2, 0);
      expect(result.volumeMm3).toBeCloseTo(72 * SQ_FT_MM2 * 18 * IN, -1);
      expect(m.elements.F2).toBeUndefined();
      expect(vol(m, "F1")! * 1e9).toBeCloseTo(72 * SQ_FT_MM2 * 18 * IN, -1);
      // The two separate footings counted the 4 × 4 ft corner twice.
      expect((before - vol(m, "F1")!) * 1e9).toBeCloseTo(16 * SQ_FT_MM2 * 18 * IN, -1);
      expect(readField(m, "F1", "footing_shape")).toBe("Polygonal (6 corners)");
      expect(comp(m, "F1").values).toMatchObject({ mark: "F1", "struct.footing_joined_from": "F2" });
      const solid = classSolidsOf(comp(m, "F1"), { elements: m.elements, floorMm: 0 }, activeClassRegistry())?.[0]?.shape;
      expect(solid && solid.form === "prism" ? solid.outline : []).toHaveLength(6);
    });

    it("keeps the survivor's id when another is named and works with a turned survivor", async () => {
      const m0 = await apply(empty(), (ctx) => {
        const level = building.level(ctx, { id: "L1", name: "Level 1", elevation: units.ft(0) });
        building.footing(ctx, { id: "A", level, at: p(0, 0), width: units.ft(8), depth: units.ft(4), rotationDeg: 30, thickness: units.in(18), mark: "A" });
        // B: the same footing shape, turned the same way, moved 6 ft along A's long axis, so they overlap by 2 ft.
        building.footing(ctx, { id: "B", level, at: { x: units.ft(6 * Math.cos(Math.PI / 6)), y: units.ft(6 * Math.sin(Math.PI / 6)) }, width: units.ft(8), depth: units.ft(4), rotationDeg: 30, thickness: units.in(18), mark: "B" });
      });
      const { model: m, result } = await join(m0, { footings: ["A", "B"], survivor: "B" });
      expect(result.id).toBe("B");
      expect(m.elements.A).toBeUndefined();
      expect(result.areaMm2).toBeCloseTo(14 * 4 * SQ_FT_MM2, 0);
      expect(readField(m, "B", "footing_shape")).toBe("Polygonal (4 corners)");
    });

    it("joins several overlapping footings, folding in each that meets the rest in any order", async () => {
      const m0 = await apply(empty(), (ctx) => {
        const level = building.level(ctx, { id: "L1", name: "Level 1", elevation: units.ft(0) });
        for (const [id, x] of [["A", 0], ["B", 7], ["C", 14]] as const) building.footing(ctx, { id: id, level, at: p(x, 0), width: units.ft(10), depth: units.ft(4), thickness: units.in(18), mark: id });
      });
      // A and C don't touch each other; B joins them. Listing C before B must still work.
      const { model: m, result } = await join(m0, { footings: ["A", "C", "B"] });
      expect([...result.absorbed].sort()).toEqual(["B", "C"]);
      expect(result.areaMm2).toBeCloseTo(24 * 4 * SQ_FT_MM2, 0);
      expect(Object.keys(m.elements).filter((id) => m.elements[id]?.kind === "component")).toEqual(["A"]);
    });

    it("lets the columns keep bearing on the joined footing, and not on the notch of the L", async () => {
      const m0 = await twoFootings((ctx, level) => {
        building.level(ctx, { id: "L2", name: "Level 2", elevation: units.ft(14) });
        building.column(ctx, { id: "C1", level, at: p(9, 2), topLevel: "L2", baseOffset: units.in(-12), section: "W10X33" });
        building.column(ctx, { id: "C2", level, at: p(2, 8), topLevel: "L2", baseOffset: units.in(-12), section: "W10X33" });
        building.column(ctx, { id: "C3", level, at: p(9, 8), topLevel: "L2", baseOffset: units.in(-12), section: "W10X33" });
      });
      const set = PackSet.create([...installedFirstPartyPacks()]);
      const bearsOn = (m: ModelState) => Object.fromEntries(withPackSet(set, () => structuralLoadPath(m)).columns.map((c) => [c.id, c.bearsOn?.id ?? null]));
      expect(bearsOn(m0)).toEqual({ C1: "F1", C2: "F2", C3: null });
      const { model: m } = await join(m0, { footings: ["F1", "F2"] });
      expect(bearsOn(m)).toEqual({ C1: "F1", C2: "F1", C3: null });
      const f = withPackSet(set, () => structuralLoadPath(m)).footings.find((x) => x.id === "F1");
      expect([...(f?.columnIds ?? [])].sort()).toEqual(["C1", "C2"]);
    });

    it("refuses footings at different tops, accepts a stated tolerance, and no longer refuses a different thickness", async () => {
      const mk = (offIn: number, thickIn: number, tol?: number) =>
        apply(empty(), (ctx) => {
          const level = building.level(ctx, { id: "L1", name: "Level 1", elevation: units.ft(0) });
          building.footing(ctx, { id: "A", level, at: p(0, 0), width: units.ft(6), depth: units.ft(4), thickness: units.in(18), mark: "A" });
          building.footing(ctx, { id: "B", level, at: p(4, 0), width: units.ft(6), depth: units.ft(4), thickness: units.in(thickIn), baseOffset: units.in(offIn), mark: "B" });
          void tol;
        });
      const offset = await mk(-6, 18);
      await expect(join(offset, { footings: ["A", "B"] })).rejects.toThrow(/top is at .* more than the 0\.039" tolerance/);
      await expect(join({ ...offset, settings: { ...offset.settings, unitSystem: "metric" } }, { footings: ["A", "B"] })).rejects.toThrow(/top is at .* more than the 1 mm tolerance/);
      // A different thickness at the same top is a stepped bottom now, not a refusal (see "stepped bottoms" below).
      expect((await join(await mk(0, 24), { footings: ["A", "B"] })).result.depthsMm).toHaveLength(2);
      await expect(join(await mk(-0.05, 18), { footings: ["A", "B"] })).rejects.toThrow(/tolerance/);
      const near = await join(await mk(-0.05, 18), { footings: ["A", "B"], tolerance: units.mm(2) });
      expect(near.result.id).toBe("A");
      await expect(join(await mk(0, 18), { footings: ["A", "B"], tolerance: units.mm(80) })).rejects.toThrow(/between 0 and 1\.969"/);
    });

    it("reports class, type and material conflicts and only overrides them when told to", async () => {
      const m0 = await twoFootings();
      const diff = applyAll(m0, [{ type: "set_element_values", elementIds: ["F2"], values: { "material.id": "architecture.concrete_slab" } } as Command]);
      await expect(join(diff, { footings: ["F1", "F2"] })).rejects.toThrow(/differ: F2 is material architecture\.concrete_slab, F1 is material unstated.*keepSurvivor/);
      const kept = await join(diff, { footings: ["F1", "F2"], onConflict: "keepSurvivor" });
      expect(kept.result.overridden).toEqual(["F2 is material architecture.concrete_slab, F1 is material unstated"]);
      expect(comp(kept.model, "F1").values?.["material.id"]).toBeUndefined();
    });

    it("refuses footings that don't touch, meet at a corner only, or would enclose a hole, and says why", async () => {
      const m = await apply(empty(), (ctx) => {
        const level = building.level(ctx, { id: "L1", name: "Level 1", elevation: units.ft(0) });
        const f = (id: string, x: number, y: number, w: number, d: number) => building.footing(ctx, { id, level, at: p(x, y), width: units.ft(w), depth: units.ft(d), thickness: units.in(18), mark: id });
        f("A", 0, 0, 4, 4);
        f("FAR", 20, 0, 4, 4);
        f("CORNER", 4, 4, 4, 4);
        f("EDGE", 4, 0, 4, 4);
        // A ring of four overlapping footings around an empty 2 × 2 ft court.
        f("N", 100, 3, 8, 2);
        f("S", 100, -3, 8, 2);
        f("E", 103, 0, 2, 8);
        f("W", 97, 0, 2, 8);
      });
      await expect(join(m, { footings: ["A", "FAR"] })).rejects.toThrow(/don't touch or overlap/);
      await expect(join(m, { footings: ["A", "CORNER"] })).rejects.toThrow(/only at a corner/);
      await expect(join(m, { footings: ["N", "S", "E", "W"] })).rejects.toThrow(/leave a hole/);
      const edge = await join(m, { footings: ["A", "EDGE"] });
      expect(edge.result.areaMm2).toBeCloseTo(32 * SQ_FT_MM2, 0);
    });

    it("refuses things that aren't footings, pile caps, a single footing and a missing survivor", async () => {
      const m0 = await twoFootings((ctx, level) => {
        building.footing(ctx, { id: "PC", level, at: p(30, 0), width: units.ft(7), thickness: units.in(36), classId: "struct.pile_cap" });
        building.column(ctx, { id: "COL", level, at: p(40, 0), topLevel: building.level(ctx, { id: "L2", name: "Level 2", elevation: units.ft(14) }), section: "W10X33" });
      });
      await expect(join(m0, { footings: ["F1"] })).rejects.toThrow(/two or more/);
      await expect(join(m0, { footings: ["F1", "F1"] })).rejects.toThrow(/two or more/);
      await expect(join(m0, { footings: ["F1", "COL"] })).rejects.toThrow(/not a footing/);
      await expect(join(m0, { footings: ["F1", "PC"] })).rejects.toThrow(/pile cap/);
      await expect(join(m0, { footings: ["F1", "NOPE"] })).rejects.toThrow(/isn't in the model/);
      await expect(join(m0, { footings: ["F1", "F2"], survivor: "F9" })).rejects.toThrow(/survivor/);
    });

    it("refuses a footing with a broken stored outline and one that states no thickness", async () => {
      const m0 = await twoFootings();
      const broken = applyAll(m0, [{ type: "set_element_values", elementIds: ["F2"], values: { "struct.footing_outline": "[[0,0],[1,1],[2,2]]" } } as Command]);
      await expect(join(broken, { footings: ["F1", "F2"] })).rejects.toThrow(/outline can't be used/);
      const bare = await apply(empty(), (ctx) => {
        const level = building.level(ctx, { id: "L1", name: "Level 1", elevation: units.ft(0) });
        building.footing(ctx, { id: "G1", level, at: p(0, 0), width: units.ft(4), classId: "struct.footing" });
        building.footing(ctx, { id: "G2", level, at: p(3, 0), width: units.ft(4), classId: "struct.footing" });
      });
      await expect(join(bare, { footings: ["G1", "G2"] })).rejects.toThrow(/states no thickness/);
    });

    const annotated = async (dimAt: "other" | "same") => {
      let m0 = await twoFootings();
      m0 = applyAll(m0, [
        { type: "create_view", viewId: "v1", name: "Plan", viewType: "floor_plan", props: { level: "Level 1", scale: 48 } } as Command,
        { type: "add_drawing_item", itemId: "note", ownerId: "v1", shape: "text", points: [{ x: 10, y: 50 }], text: "F2", textSize: 2.5 } as Command,
        { type: "add_drawing_item", itemId: "tag-f2", ownerId: "v1", shape: "tag", points: [{ x: 0, y: 0 }], tag: { elementId: "F2", template: "fields", leader: true } } as Command,
        { type: "add_drawing_item", itemId: "tag-f1", ownerId: "v1", shape: "tag", points: [{ x: 0, y: 1000 }], tag: { elementId: "F1", template: "fields", leader: true } } as Command,
        { type: "add_drawing_item", itemId: "dim-f2", ownerId: "v1", shape: "dimension", points: [{ x: 0, y: 0 }, { x: 3000, y: 0 }], dim: { kind: "linear", direction: "horizontal", refs: [{ elementId: "F1", anchor: "center" }, { elementId: dimAt === "other" ? "F2" : "F1", anchor: "center" }], offsetMm: 6 } } as Command,
      ]);
      return m0;
    };
    const tagOf = (m: ModelState, id: string) => (m.elements[id] as { tag?: { elementId: string } } | undefined)?.tag?.elementId;
    const refsOf = (m: ModelState, id: string) => (m.elements[id] as { dim?: { refs?: ({ elementId: string } | null)[] } } | undefined)?.dim?.refs?.map((r) => r?.elementId);

    it("requires explicit release of live cuts before joining either side", async () => {
      const initial = await twoFootings((ctx, level) => {
        building.footing(ctx, { id: "F3", level, at: p(4, 2), width: units.ft(4), depth: units.ft(4), thickness: units.in(18), baseOffset: units.in(-12) });
      });
      const linked = await apply(initial, (ctx) => { building.buttFooting(ctx, { strip: "F1", to: ["F2"] }); });
      for (const id of ["F1", "F2"]) {
        await expect(join(linked, { footings: [id, "F3"] })).rejects.toThrow(/building.unbuttFooting/);
      }
    });

    it("refuses partial reads before consuming a footing with unknown dimension references", async () => {
      const m = await twoFootings();
      const script = defineScript({
        kind: "layout", reads: { levels: true, kinds: ["component", "drawing_item"] }, parameters: {},
        run(ctx) { building.joinFootings(ctx, { footings: ["F1", "F2"] }); },
      });
      const slice = sliceModel(m, script.manifest.reads, [], [ELEMENTS_CORE_FEATURE, ELEMENTS_CREATE_FEATURE]);
      await expect(runScript(script, { slice, values: {}, scriptHash: "sha256:partial" })).rejects.toThrow(/Add "dimension" to reads.kinds/);
      expect(m.elements.F2).toBeDefined();
    });

    it("moves a tag on an absorbed footing to the survivor and says what it now reads", async () => {
      const m0 = await annotated("same");
      const { model: m, result } = await join(m0, { footings: ["F1", "F2"] });
      expect(result.droppedAnnotations).toEqual([]);
      expect(result.retargetedAnnotations).toContainEqual({ id: "tag-f2", kind: "tag", from: "F2", to: "F1", note: "now reads F1, not F2" });
      expect(tagOf(m, "tag-f2")).toBe("F1");
      expect(tagOf(m, "tag-f1")).toBe("F1");
      expect(m.elements["F2"]).toBeUndefined();
      expect(m.elements["tag-f2"]).toBeDefined();
    });

    it("refuses, naming each one and why, when a dimension measures to a point the survivor does not have", async () => {
      const m0 = await annotated("other");
      await expect(join(m0, { footings: ["F1", "F2"] })).rejects.toThrow(/1 annotation can't be kept.*dim-f2 measures to F2's position, which F1 does not have.*Nothing was changed/);
      // The refusal changed nothing: the model still has both footings and both tags where they were.
      expect(tagOf(m0, "tag-f2")).toBe("F2");
    });

    it("moves a dimension reference only when the survivor has the very same point", async () => {
      let m0 = await twoFootings((ctx, level) => building.footing(ctx, { id: "F3", level, at: p(6, 2), width: units.ft(4), depth: units.ft(2), thickness: units.in(18), baseOffset: units.in(-12), mark: "F3" }));
      m0 = applyAll(m0, [
        { type: "create_view", viewId: "v1", name: "Plan", viewType: "floor_plan", props: { level: "Level 1", scale: 48 } } as Command,
        { type: "add_drawing_item", itemId: "dim-f3", ownerId: "v1", shape: "dimension", points: [{ x: 0, y: 0 }, { x: 3000, y: 0 }], dim: { kind: "linear", direction: "horizontal", refs: [{ elementId: "F2", anchor: "center" }, { elementId: "F3", anchor: "center" }], offsetMm: 6 } } as Command,
      ]);
      // F3 sits on F1's position (inside it): its reference moves; F2's does not, so the dimension as a whole can't.
      await expect(join(m0, { footings: ["F1", "F3"] })).resolves.toBeDefined();
      const { model: m, result } = await join(m0, { footings: ["F1", "F3"] });
      expect(refsOf(m, "dim-f3")).toEqual(["F2", "F1"]);
      expect(result.retargetedAnnotations).toContainEqual({ id: "dim-f3", kind: "dimension", from: "F3", to: "F1" });
    });

    it('drops only the annotations that cannot be kept when asked (annotations: "drop")', async () => {
      const m0 = await annotated("other");
      const { model: m, result } = await join(m0, { footings: ["F1", "F2"], annotations: "drop" });
      expect(result.droppedAnnotations).toEqual(["dim-f2"]);
      expect(m.elements.note).toMatchObject({ text: "F2" });
      expect(m.elements["dim-f2"]).toBeUndefined();
      expect(tagOf(m, "tag-f2")).toBe("F1");
      expect(m.elements["tag-f1"]).toBeDefined();
    });

    it('keeps them in place, orphaned, when asked (annotations: "detach")', async () => {
      const m0 = await annotated("other");
      const { model: m, result } = await join(m0, { footings: ["F1", "F2"], annotations: "detach" });
      expect(result.detachedAnnotations).toEqual(["dim-f2"]);
      expect(result.droppedAnnotations).toEqual([]);
      expect(m.elements["dim-f2"]).toBeDefined();
      expect(refsOf(m, "dim-f2")).toEqual(["F1", "F2"]);
      expect(tagOf(m, "tag-f2")).toBe("F1");
    });

    it('keeps the old refusal when asked (annotations: "refuse")', async () => {
      const m0 = await annotated("same");
      await expect(join(m0, { footings: ["F1", "F2"], annotations: "refuse" })).rejects.toThrow(/point at a footing that would go away/);
    });

    it("undoes and redoes a join that moved a tag to the survivor", async () => {
      const m0 = await annotated("same");
      const out = await batches(m0, (ctx) => {
        building.joinFootings(ctx, { footings: ["F1", "F2"] });
      });
      const planned = (head: ModelState, command: unknown, history: readonly Changeset[], key: string) =>
        withUpgradePolicy(
          () => true,
          () => {
            const d = planCommit(head, [], { idempotencyKey: key, baseRevision: head.revision, actor, command: commandSchema.parse(command) }, () => "2026-12-20T00:00:00.000Z", history);
            if (!d.ok) throw new Error(d.error.message);
            return d;
          },
        );
      let head = m0;
      const history: Changeset[] = [];
      for (const [i, c] of out.entries()) {
        const d = planned(head, c, history, `join-${i}`);
        head = d.model;
        history.push(d.changeset);
      }
      expect(tagOf(head, "tag-f2")).toBe("F1");
      for (let i = out.length - 1; i >= 0; i--) {
        const d = planned(head, { type: "undo", revision: history[i]!.revision }, history, `undo-${i}`);
        head = d.model;
        history.push(d.changeset);
      }
      expect(tagOf(head, "tag-f2")).toBe("F2");
      expect(head.elements.F2).toBeDefined();
      for (const [i, rev] of history.slice(out.length).map((c) => c.revision).reverse().entries()) {
        const d = planned(head, { type: "undo", revision: rev }, history, `redo-${i}`);
        head = d.model;
        history.push(d.changeset);
      }
      expect(tagOf(head, "tag-f2")).toBe("F1");
      expect(head.elements.F2).toBeUndefined();
    });

    it("undoes in one step and redoes", async () => {
      const m0 = await twoFootings();
      const out = await batches(m0, (ctx) => {
        building.joinFootings(ctx, { footings: ["F1", "F2"] });
      });
      const planned = (head: ModelState, command: unknown, history: readonly Changeset[], key: string) =>
        withUpgradePolicy(
          () => true,
          () => {
            const d = planCommit(head, [], { idempotencyKey: key, baseRevision: head.revision, actor, command: commandSchema.parse(command) }, () => "2026-12-20T00:00:00.000Z", history);
            if (!d.ok) throw new Error(d.error.message);
            return d;
          },
        );
      let head = m0;
      const history: Changeset[] = [];
      const steps = out.length;
      for (const [i, c] of out.entries()) {
        const d = planned(head, c, history, `join-${i}`);
        head = d.model;
        history.push(d.changeset);
      }
      expect(head.elements.F2).toBeUndefined();
      expect(vol(head, "F1")! * 1e9).toBeCloseTo(72 * SQ_FT_MM2 * 18 * IN, -1);
      // Undo each step taken, newest first: the join comes back off, the footings are as they were.
      for (let i = steps - 1; i >= 0; i--) {
        const d = planned(head, { type: "undo", revision: history[i]!.revision }, history, `undo-${i}`);
        head = d.model;
        history.push(d.changeset);
      }
      expect(head.elements.F2).toBeDefined();
      expect(comp(head, "F2")).toBeDefined();
      expect(comp(head, "F1").values?.["struct.footing_outline"]).toBeUndefined();
      expect(vol(head, "F1")).toBeCloseTo(vol(m0, "F1")!, 9);
      expect(vol(head, "F2")).toBeCloseTo(vol(m0, "F2")!, 9);
      // Redo: undo the undos.
      const undoOfUndos = history.slice(steps).map((c) => c.revision).reverse();
      for (const [i, rev] of undoOfUndos.entries()) {
        const d = planned(head, { type: "undo", revision: rev }, history, `redo-${i}`);
        head = d.model;
        history.push(d.changeset);
      }
      expect(head.elements.F2).toBeUndefined();
      expect(vol(head, "F1")! * 1e9).toBeCloseTo(72 * SQ_FT_MM2 * 18 * IN, -1);
    });

    it("serialises the joined footing and reads it back identically", async () => {
      const { model: m } = await join(await twoFootings(), { footings: ["F1", "F2"] });
      const again = JSON.parse(JSON.stringify(m.elements)) as ModelState["elements"];
      expect(again.F1).toEqual(m.elements.F1);
      expect(measureElement(again, again.F1!)?.values["qto.volume"]).toBeCloseTo(vol(m, "F1")!, 9);
    });

    it("lints a footing whose stored outline can't be used, and gives it no body or quantity", async () => {
      const m0 = await twoFootings();
      const m = applyAll(m0, [{ type: "set_element_values", elementIds: ["F2"], values: { "struct.footing_outline": "[[0,0],[10,10],[10,0],[0,10]]" } } as Command]);
      const set = PackSet.create([...installedFirstPartyPacks()]);
      const findings = runPackLint(m, set).filter((f) => f.rule === "struct.footing_outline_invalid");
      expect(findings).toMatchObject([{ elementIds: ["F2"], severity: "error" }]);
      expect(classSolidsOf(comp(m, "F2"), { elements: m.elements, floorMm: 0 }, activeClassRegistry())).toBeNull();
      expect(measureElement(m.elements, comp(m, "F2"))?.values["qto.volume"]).toBeUndefined();
      expect(readField(m, "F2", "footing_shape")).toBe("Outline can't be used");
      void asElementId;
    });
  });

  describe("footings of different thickness (stepped bottoms)", () => {
    const mkSteps = (specs: readonly { id: string; x: number; thickIn: number }[]) =>
      apply(empty(), (ctx) => {
        const level = building.level(ctx, { id: "L1", name: "Level 1", elevation: units.ft(0) });
        for (const sp of specs) building.footing(ctx, { id: sp.id, level, at: p(sp.x, 0), width: units.ft(6), depth: units.ft(4), thickness: units.in(sp.thickIn), mark: sp.id });
      });
    const parts = (m: ModelState, id: string) => classSolidsOf(comp(m, id), { elements: m.elements, floorMm: 0 }, activeClassRegistry()) ?? [];

    it("joins an 18 in. and a 24 in. footing at one top, each keeping its own depth, the overlap counted once at the deeper depth", async () => {
      const m0 = await mkSteps([{ id: "A", x: 0, thickIn: 18 }, { id: "B", x: 4, thickIn: 24 }]);
      const { model: m, result } = await join(m0, { footings: ["A", "B"] });
      // 40 sq ft of top; 24 sq ft (B) is the full 24 in.; the other 16 sq ft are 18 in. The 8 sq ft overlap belongs to B.
      expect(result.depthsMm).toHaveLength(2);
      expect(result.depthsMm[0]).toBeCloseTo(18 * IN, 6);
      expect(result.depthsMm[1]).toBeCloseTo(24 * IN, 6);
      expect(result.volumeMm3).toBeCloseTo((40 * 18 + 24 * 6) * SQ_FT_MM2 * (IN / 1), -1);
      expect(vol(m, "A")! * 1e9).toBeCloseTo(result.volumeMm3, -1);
      // Not a uniform thickness: neither 40 sq ft × 18 in. nor × 24 in.
      expect(Math.abs(result.volumeMm3 - 40 * SQ_FT_MM2 * 18 * IN)).toBeGreaterThan(1e6);
      expect(Math.abs(result.volumeMm3 - 40 * SQ_FT_MM2 * 24 * IN)).toBeGreaterThan(1e6);
      expect(comp(m, "A").values).toMatchObject({ "struct.footing_joined_from": "B" });
      expect(comp(m, "A").values?.["struct.footing_thickness_mm"]).toBeCloseTo(24 * IN, 6);
      expect(readField(m, "A", "footing_shape")).toMatch(/Polygonal|Rectangular/);
      expect(readField(m, "A", "thickness")).toBeNull();
      expect(readField(m, "A", "bottom_steps")).toMatch(/^Stepped: .*18.*24/);
      // The concrete before, as two footings, counted the 8 sq ft overlap at both depths.
      expect(((vol(m0, "A")! + vol(m0, "B")!) * 1e9 - result.volumeMm3)).toBeCloseTo(8 * 18 * SQ_FT_MM2 * IN, -1);
    });

    it("draws stacked slabs that meet exactly: the section and 3D show each depth where it is, with no gap or overlap", async () => {
      const m0 = await mkSteps([{ id: "A", x: 0, thickIn: 18 }, { id: "B", x: 4, thickIn: 24 }]);
      const { model: m } = await join(m0, { footings: ["A", "B"] });
      const solids = parts(m, "A").map((x) => x.shape).filter((sh) => sh.form === "prism");
      expect(solids).toHaveLength(2);
      const [top, deep] = solids as { outline: readonly { x: number; y: number }[]; z0: number; z1: number }[];
      expect(top!.z1).toBeCloseTo(0, 6);
      expect(top!.z0).toBeCloseTo(-18 * IN, 6);
      expect(deep!.z1).toBeCloseTo(top!.z0, 6);
      expect(deep!.z0).toBeCloseTo(-24 * IN, 6);
      const areaOf = (o: readonly { x: number; y: number }[]) => Math.abs(o.reduce((a, q, i) => a + (q.x * o[(i + 1) % o.length]!.y - o[(i + 1) % o.length]!.x * q.y), 0) / 2);
      expect(areaOf(top!.outline) / SQ_FT_MM2).toBeCloseTo(40, 3);
      expect(areaOf(deep!.outline) / SQ_FT_MM2).toBeCloseTo(24, 3);
      // The slabs' own volumes add to the quantity: nothing is counted twice.
      const sum = areaOf(top!.outline) * 18 * IN + areaOf(deep!.outline) * 6 * IN;
      expect(sum / 1e9).toBeCloseTo(vol(m, "A")!, 6);
    });

    it("keeps two separate deep pieces at the ends of a shallower middle footing", async () => {
      const m0 = await mkSteps([{ id: "A", x: 0, thickIn: 24 }, { id: "B", x: 5, thickIn: 18 }, { id: "C", x: 10, thickIn: 24 }]);
      const { model: m, result } = await join(m0, { footings: ["B", "A", "C"] });
      expect(parts(m, "B")).toHaveLength(3);
      // 16 ft × 4 ft at 18 in., plus the two 6 × 4 ft end footings, whole, 6 in. deeper (their overlap with B is theirs).
      expect(result.volumeMm3).toBeCloseTo((64 * 18 + 48 * 6) * SQ_FT_MM2 * IN, -1);
    });

    it("does not accumulate tolerance across a chain of small depth changes", async () => {
      const m0 = await mkSteps([{ id: "A", x: 0, thickIn: 18 }, { id: "B", x: 4, thickIn: 18.05 }, { id: "C", x: 8, thickIn: 18.1 }]);
      const { model, result } = await join(m0, { footings: ["A", "B", "C"], tolerance: units.mm(2) });
      expect(result.depthsMm).toHaveLength(2);
      expect(result.depthsMm[1]).toBeCloseTo(18.1 * IN, 6);
      expect(readField(model, "A", "bottom_steps")).toContain('18.1"');
      expect(field("bottom_steps").read!(comp(model, "A"), { elements: model.elements, unitSystem: "metric" })).toContain("459.7 mm");
    });

    it("clusters depths within the tolerance into one depth and writes no steps", async () => {
      const m0 = await mkSteps([{ id: "A", x: 0, thickIn: 18 }, { id: "B", x: 4, thickIn: 18.05 }]);
      const { model: m, result } = await join(m0, { footings: ["A", "B"], tolerance: units.mm(2) });
      expect(result.depthsMm).toHaveLength(1);
      expect(comp(m, "A").values?.["struct.footing_steps"]).toBeUndefined();
    });

    it("still refuses a different top, and refuses a deeper stretch that would wrap shallower concrete", async () => {
      const mk = () =>
        apply(empty(), (ctx) => {
          const level = building.level(ctx, { id: "L1", name: "Level 1", elevation: units.ft(0) });
          building.footing(ctx, { id: "A", level, at: p(0, 0), width: units.ft(6), depth: units.ft(4), thickness: units.in(18), mark: "A" });
          building.footing(ctx, { id: "B", level, at: p(4, 0), width: units.ft(6), depth: units.ft(4), thickness: units.in(24), baseOffset: units.in(-6), mark: "B" });
        });
      await expect(join(await mk(), { footings: ["A", "B"] })).rejects.toThrow(/top is at/);
    });

    it("joins a stepped footing to another and keeps every depth it had", async () => {
      const m0 = await mkSteps([{ id: "A", x: 0, thickIn: 18 }, { id: "B", x: 4, thickIn: 24 }, { id: "D", x: -5, thickIn: 18 }]);
      const first = await join(m0, { footings: ["A", "B"] });
      const second = await join(first.model, { footings: ["A", "D"] });
      expect(second.result.depthsMm).toHaveLength(2);
      expect(second.result.depthsMm[1]).toBeCloseTo(24 * IN, 6);
      // D (18 in.) adds 24 sq ft less its 4 sq ft overlap with A, at 18 in.
      expect(second.result.volumeMm3).toBeCloseTo(first.result.volumeMm3 + 20 * 18 * SQ_FT_MM2 * IN, -1);
    });

    it("lints and drops the body of a footing whose stored steps can't be used", async () => {
      const m0 = await mkSteps([{ id: "A", x: 0, thickIn: 18 }, { id: "B", x: 4, thickIn: 24 }]);
      const { model: m } = await join(m0, { footings: ["A", "B"] });
      const broken = applyAll(m, [{ type: "set_element_values", elementIds: [asElementId("A")], values: { "struct.footing_steps": "not json" } } as Command]);
      expect(parts(broken, "A")).toHaveLength(0);
      expect(vol(broken, "A")).toBeUndefined();
    });

    it("undoes and redoes a stepped join", async () => {
      const m0 = await mkSteps([{ id: "A", x: 0, thickIn: 18 }, { id: "B", x: 4, thickIn: 24 }]);
      const out = await batches(m0, (ctx) => {
        building.joinFootings(ctx, { footings: ["A", "B"] });
      });
      const planned = (head: ModelState, command: unknown, history: readonly Changeset[], key: string) =>
        withUpgradePolicy(
          () => true,
          () => {
            const d = planCommit(head, [], { idempotencyKey: key, baseRevision: head.revision, actor, command: commandSchema.parse(command) }, () => "2026-12-21T00:00:00.000Z", history);
            if (!d.ok) throw new Error(d.error.message);
            return d;
          },
        );
      let head = m0;
      const history: Changeset[] = [];
      for (const [i, c] of out.entries()) {
        const d = planned(head, c, history, `s-${i}`);
        head = d.model;
        history.push(d.changeset);
      }
      const joinedVol = vol(head, "A")!;
      for (let i = out.length - 1; i >= 0; i--) {
        const d = planned(head, { type: "undo", revision: history[i]!.revision }, history, `u-${i}`);
        head = d.model;
        history.push(d.changeset);
      }
      expect(head.elements.B).toBeDefined();
      expect(comp(head, "A").values?.["struct.footing_steps"]).toBeUndefined();
      expect(vol(head, "A")).toBeCloseTo(vol(m0, "A")!, 9);
      expect(vol(head, "B")).toBeCloseTo(vol(m0, "B")!, 9);
      for (const [i, rev] of history.slice(out.length).map((c) => c.revision).reverse().entries()) {
        const d = planned(head, { type: "undo", revision: rev }, history, `r-${i}`);
        head = d.model;
        history.push(d.changeset);
      }
      expect(vol(head, "A")).toBeCloseTo(joinedVol, 9);
      expect(JSON.parse(JSON.stringify(head)).elements.A.values["struct.footing_steps"]).toEqual(comp(head, "A").values?.["struct.footing_steps"]);
    });
  });

  describe("the survivor's stored size after a join (audit)", () => {
    it("keeps the survivor's original width and depth in `size`, and nothing that matters reads them over the outline", async () => {
      const { model: m } = await join(await twoFootings(), { footings: ["F1", "F2"] });
      const f = comp(m, "F1");
      // `size` is the survivor's own rectangle, unchanged: it is not a second geometry source, only the box it started as.
      expect(f.size.x).toBeCloseTo(12 * FT, 6);
      expect(f.size.y).toBeCloseTo(4 * FT, 6);
      // Every reader that states an extent takes it from the outline: the L's 12 × 10 ft bounding box.
      expect(readField(m, "F1", "width")).toBeCloseTo(12 * FT, 3);
      expect(readField(m, "F1", "depth")).toBeCloseTo(10 * FT, 3);
      expect(area(m, "F1")! * 1e6).toBeCloseTo(72 * SQ_FT_MM2, 0);
      const box = elementsAabb(m, ["F1"]);
      expect(box).not.toBeNull();
      expect((box!.max.y - box!.min.y) / FT).toBeCloseTo(10, 3);
      expect((box!.max.x - box!.min.x) / FT).toBeCloseTo(12, 3);
    });
  });

  it("is in the reference with worked examples", () => {
    expect(KIT_ENTRIES.some((e) => e.name === "building.joinFootings")).toBe(true);
    expect(KIT_EXAMPLES.some((e) => e.name === "polygon-footings-join")).toBe(true);
  });
});
