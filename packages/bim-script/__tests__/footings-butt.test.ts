/**
 * @jest-environment node
 *
 * A strip footing linked to the pad it runs into (`building.buttFooting`). Original limitation (fails on main): a strip
 * footing and a pad footing that overlap each count the overlap twice in the takeoff and draw two solids through each
 * other; the only remedy was a destructive join that merges them into one element. Reproduce on main: building.buttFooting
 * does not exist.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, ELEMENTS_CORE_FEATURE, ELEMENTS_CREATE_FEATURE, classSolidsOf, commandSchema, executeCommand, measureElement, planCommit, withUpgradePolicy, type BimElement, type Changeset, type Command, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { activeClassRegistry } from "@permitzip/bim-kernel/registry";
import { installedFirstPartyPacks, PackSet, runPackLint, withPackSet } from "@permitzip/bim-pack";
import { STRUCTURAL_FIELD_PROVIDER } from "@permitzip/bim-pack-structural";
import { building, defineScript, runScript, sliceModel, units } from "../src";

withPackSet(PackSet.create([...installedFirstPartyPacks()]), () => installFirstPartyAddOns());

const FT = 304.8;
const IN = 25.4;
const CUFT_IN = FT * FT * IN; // one sq ft × one inch, mm³
const actor = { id: "avery", name: "Avery", kind: "human" as const };
type Ctx = Parameters<typeof building.buttFooting>[0];

async function batches(model: ModelState, run: (ctx: Ctx) => void): Promise<Command[]> {
  const script = defineScript({ kind: "layout", reads: { levels: true, kinds: ["component"] }, parameters: {}, run });
  const out = await runScript(script, { slice: sliceModel(model, script.manifest.reads, [], [ELEMENTS_CORE_FEATURE, ELEMENTS_CREATE_FEATURE]), values: {}, scriptHash: "sha256:footings-butt" });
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
const empty = (): ModelState => ({ modelId: "butt", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS });
const p = (x: number, y: number) => ({ x: units.ft(x), y: units.ft(y) });
const comp = (m: ModelState, id: string): Extract<BimElement, { kind: "component" }> => {
  const e = m.elements[id];
  if (e?.kind !== "component") throw new Error(`${id} is not a component`);
  return e;
};
const vol = (m: ModelState, id: string) => measureElement(m.elements, comp(m, id))?.values["qto.volume"];
const areaOf = (m: ModelState, id: string) => measureElement(m.elements, comp(m, id))?.values["qto.area"];
const prisms = (m: ModelState, id: string) => (classSolidsOf(comp(m, id), { elements: m.elements, floorMm: 0 }, activeClassRegistry()) ?? []).flatMap((x) => (x.shape.form === "prism" ? [x.shape] : []));
const polyArea = (o: readonly { x: number; y: number }[]) => Math.abs(o.reduce((a, q, i) => a + (q.x * o[(i + 1) % o.length]!.y - o[(i + 1) % o.length]!.x * q.y), 0) / 2);
const setValues = (id: string, values: Record<string, unknown>) => ({ type: "set_element_values", elementIds: [id], values }) as Command;

/** A 6 × 6 ft pad 24 in. thick at (10, 10) and a 20 × 2 ft strip 12 in. thick from x = 12 to 32 (its first foot under the pad). */
const base = (extra?: (ctx: Ctx, level: string) => void) =>
  apply(empty(), (ctx) => {
    const level = building.level(ctx, { id: "L1", name: "Level 1", elevation: units.ft(0) });
    building.footing(ctx, { id: "PAD", level, at: p(10, 10), width: units.ft(6), depth: units.ft(6), thickness: units.in(24), baseOffset: units.in(-12), mark: "F1" });
    building.footing(ctx, { id: "STRIP", level, at: p(22, 10), width: units.ft(20), depth: units.ft(2), thickness: units.in(12), baseOffset: units.in(-12), mark: "WF1" });
    extra?.(ctx, level);
  });
const butt = async (m: ModelState, strip: string, to: string[], tolerance?: ReturnType<typeof units.mm>) => {
  let result: ReturnType<typeof building.buttFooting> | undefined;
  const commands = await batches(m, (ctx) => {
    result = building.buttFooting(ctx, { strip, to, ...(tolerance ? { tolerance } : {}) });
  });
  return { model: applyAll(m, commands), commands, result: result! };
};

describe("strip footing butted to a pad", () => {
  it("takes the part under the pad out of the strip: counted once, each footing keeps its identity and schedule row", async () => {
    const m0 = await base();
    expect(vol(m0, "STRIP")! * 1e9).toBeCloseTo(40 * 12 * CUFT_IN / (FT * FT * IN) * FT * FT * IN, -1);
    const { model: m, result } = await butt(m0, "STRIP", ["PAD"]);
    // The strip's 1 ft × 2 ft end under the pad (2 sq ft) is the pad's: 38 sq ft × 12 in.
    expect(result.volumeMm3).toBeCloseTo(38 * 12 * CUFT_IN, -1);
    expect(vol(m, "STRIP")! * 1e9).toBeCloseTo(38 * 12 * CUFT_IN, -1);
    expect(areaOf(m, "STRIP")! * 1e6).toBeCloseTo(38 * FT * FT, 0);
    // The pad is untouched: all of its 36 sq ft × 24 in.
    expect(vol(m, "PAD")! * 1e9).toBeCloseTo(36 * 24 * CUFT_IN, -1);
    // Both are still separate footings with their own ids, marks and rows; nothing was deleted or retyped.
    expect(Object.keys(m.elements).sort()).toEqual(Object.keys(m0.elements).sort());
    expect(comp(m, "STRIP").values?.mark).toBe("WF1");
    expect(comp(m, "PAD").values?.mark).toBe("F1");
    expect(comp(m, "STRIP").classId).toBe(comp(m0, "STRIP").classId);
    // The concrete in the ground is the pad plus the strip beyond it, with no overlap.
    expect((vol(m, "STRIP")! + vol(m, "PAD")!) * 1e9).toBeCloseTo((38 * 12 + 36 * 24) * CUFT_IN, -1);
  });

  it("draws the strip without the part under the pad, so no solid passes through another", async () => {
    const { model: m } = await butt(await base(), "STRIP", ["PAD"]);
    const slabs = prisms(m, "STRIP");
    expect(slabs).toHaveLength(1);
    expect(polyArea(slabs[0]!.outline) / (FT * FT)).toBeCloseTo(38, 3);
    expect(slabs[0]!.z1 - slabs[0]!.z0).toBeCloseTo(12 * IN, 6);
    const xs = slabs[0]!.outline.map((q) => q.x / FT);
    expect(Math.min(...xs)).toBeCloseTo(13, 3);
    expect(Math.max(...xs)).toBeCloseTo(32, 3);
  });

  it("keeps the part of a deeper strip that lies below the pad's bottom", async () => {
    const m0 = await apply(empty(), (ctx) => {
      const level = building.level(ctx, { id: "L1", name: "Level 1", elevation: units.ft(0) });
      building.footing(ctx, { id: "PAD", level, at: p(10, 10), width: units.ft(6), depth: units.ft(6), thickness: units.in(24), baseOffset: units.in(-12), mark: "F1" });
      building.footing(ctx, { id: "DEEP", level, at: p(-1, 10), width: units.ft(20), depth: units.ft(2), thickness: units.in(30), baseOffset: units.in(-12), mark: "WF3" });
    });
    const { model: m } = await butt(m0, "DEEP", ["PAD"]);
    // The strip spans x = -11 to 9; its 2 ft × 2 ft end under the pad (x = 7 to 9) is 4 sq ft: 36 sq ft × 30 in. plus 4 sq ft × 6 in. below the pad.
    expect(vol(m, "DEEP")! * 1e9).toBeCloseTo((36 * 30 + 4 * 6) * CUFT_IN, -1);
    const slabs = prisms(m, "DEEP");
    expect(slabs).toHaveLength(2);
    const under = slabs.find((s) => Math.abs(s.z1 - -12 * IN - -24 * IN) < 1e-6 || s.z1 < -12 * IN - 1)!;
    expect(under.z1).toBeCloseTo(-12 * IN - 24 * IN, 6);
    expect(under.z0).toBeCloseTo(-12 * IN - 30 * IN, 6);
  });

  it("follows an edit to the pad with no other edit: a thinner pad leaves more of the strip's depth", async () => {
    const { model: m } = await butt(await base(), "STRIP", ["PAD"]);
    expect(vol(m, "STRIP")! * 1e9).toBeCloseTo(38 * 12 * CUFT_IN, -1);
    // The pad becomes 6 in. thick: the strip's 12 in. is deeper than it, so 6 in. of the 2 sq ft under the pad is the strip's again.
    const thinner = applyAll(m, [setValues("PAD", { "struct.footing_thickness_mm": 6 * IN })]);
    expect(vol(thinner, "STRIP")! * 1e9).toBeCloseTo((38 * 12 + 2 * 6) * CUFT_IN, -1);
    expect(prisms(thinner, "STRIP")).toHaveLength(2);
  });

  it("handles a T, an L (two strips on one pad), a turned pad and a strip that lands wholly under a pad", async () => {
    const m0 = await base((ctx, level) => {
      building.footing(ctx, { id: "NORTH", level, at: p(10, 22), width: units.ft(2), depth: units.ft(20), thickness: units.in(12), baseOffset: units.in(-12), mark: "WF2" });
      // A diamond pad (a square turned 45°, 4 ft from centre to corner), by its corners, at (60, 10), and a strip running east from its middle.
      building.footing(ctx, { id: "DIA", level, at: p(60, 10), outline: [p(4, 0), p(0, 4), p(-4, 0), p(0, -4)], thickness: units.in(24), baseOffset: units.in(-12), mark: "F2" });
      building.footing(ctx, { id: "DSTRIP", level, at: p(65, 10), width: units.ft(10), depth: units.ft(2), thickness: units.in(12), baseOffset: units.in(-12), mark: "WF4" });
      // A 1 ft strip lying wholly inside the first pad.
      building.footing(ctx, { id: "INNER", level, at: p(10, 10), width: units.ft(2), depth: units.ft(1), thickness: units.in(12), baseOffset: units.in(-12), mark: "WF5" });
    });
    let m = (await butt(m0, "STRIP", ["PAD"])).model;
    m = (await butt(m, "NORTH", ["PAD"])).model;
    expect(vol(m, "NORTH")! * 1e9).toBeCloseTo(38 * 12 * CUFT_IN, -1);
    // The two strips don't overlap each other at the pad (one comes from the east, one from the north), so each loses its own 2 sq ft.
    m = (await butt(m, "DSTRIP", ["DIA"])).model;
    // Strip x = 60 to 70, y = -1..1 about the diamond's centre; the diamond covers x = 60..64 - |y| there: ∫(4 - |y|) dy over -1..1 = 7 sq ft.
    expect(vol(m, "DSTRIP")! * 1e9).toBeCloseTo((20 - 7) * 12 * CUFT_IN, -1);
    m = (await butt(m, "INNER", ["PAD"])).model;
    expect(vol(m, "INNER")! * 1e9).toBeCloseTo(0, -1);
    expect(prisms(m, "INNER")).toHaveLength(0);
  });

  it("is reversible: releasing a strip draws and counts it whole again, and undo and redo restore the link", async () => {
    const m0 = await base();
    const out = await batches(m0, (ctx) => {
      building.buttFooting(ctx, { strip: "STRIP", to: ["PAD"] });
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
      const d = planned(head, c, history, `b-${i}`);
      head = d.model;
      history.push(d.changeset);
    }
    expect(vol(head, "STRIP")! * 1e9).toBeCloseTo(38 * 12 * CUFT_IN, -1);
    const undo = planned(head, { type: "undo", revision: history[0]!.revision }, history, "u");
    history.push(undo.changeset);
    expect(vol(undo.model, "STRIP")! * 1e9).toBeCloseTo(40 * 12 * CUFT_IN, -1);
    expect(comp(undo.model, "STRIP").values?.["struct.footing_butts_to"]).toBeUndefined();
    const redo = planned(undo.model, { type: "undo", revision: undo.changeset.revision }, history, "r");
    expect(vol(redo.model, "STRIP")! * 1e9).toBeCloseTo(38 * 12 * CUFT_IN, -1);
    // And the explicit release.
    const released = applyAll(head, await batches(head, (ctx) => {
      expect(building.unbuttFooting(ctx, { strip: "STRIP" })).toMatchObject({ released: ["PAD"], pads: [] });
    }));
    expect(vol(released, "STRIP")! * 1e9).toBeCloseTo(40 * 12 * CUFT_IN, -1);
    expect(comp(released, "STRIP").values?.["struct.footing_butts_to"]).toBeUndefined();
  });

  it("refuses what it can't state truthfully, naming why, and changes nothing", async () => {
    const lifted = await base((ctx, level) => {
      building.footing(ctx, { id: "HIGH", level, at: p(10, 30), width: units.ft(6), depth: units.ft(6), thickness: units.in(24), baseOffset: units.in(-6), mark: "F9" });
    });
    await expect(butt(lifted, "STRIP", ["HIGH"])).rejects.toThrow(/top is .* from the strip's|more than the 1 mm tolerance/);
    const m = await base();
    await expect(butt(m, "STRIP", ["STRIP"])).rejects.toThrow(/can't butt to itself/);
    await expect(butt(m, "STRIP", ["nope"])).rejects.toThrow(/isn't in the model/);
    await expect(butt(m, "STRIP", [])).rejects.toThrow(/name the pad/);
    const apart = await base((ctx, level) => {
      building.footing(ctx, { id: "FAR", level, at: p(100, 100), width: units.ft(6), depth: units.ft(6), thickness: units.in(24), baseOffset: units.in(-12), mark: "F8" });
    });
    await expect(butt(apart, "STRIP", ["FAR"])).rejects.toThrow(/doesn't overlap/);
    // No chains: a pad that itself butts, or a strip that is another's pad.
    const linked = (await butt(m, "STRIP", ["PAD"])).model;
    await expect(butt(linked, "PAD", ["STRIP"])).rejects.toThrow(/already the footing .* butts to|one level/);
    const withThird = await apply(linked, (ctx) => {
      building.footing(ctx, { id: "OTHER", level: "L1", at: p(40, 10), width: units.ft(6), depth: units.ft(2), thickness: units.in(12), baseOffset: units.in(-12), mark: "WF6" });
    });
    await expect(butt(withThird, "OTHER", ["STRIP"])).rejects.toThrow(/butts to other footings itself/);
  });

  it("leaves a link whose pad is deleted in place, draws the strip whole, and lints why", async () => {
    const { model: m } = await butt(await base(), "STRIP", ["PAD"]);
    const gone = applyAll(m, [{ type: "delete_elements", ids: ["PAD"], policy: "disconnect" } as Command]);
    expect(vol(gone, "STRIP")! * 1e9).toBeCloseTo(40 * 12 * CUFT_IN, -1);
    expect(prisms(gone, "STRIP")).toHaveLength(1);
    expect(comp(gone, "STRIP").values?.["struct.footing_butts_to"]).toBeDefined();
    const set = PackSet.create([...installedFirstPartyPacks()]);
    const findings = runPackLint(gone, set).filter((f) => f.rule === "struct.footing_butt_inactive");
    expect(findings).toMatchObject([{ elementIds: ["STRIP"], severity: "warning" }]);
    expect(findings[0]!.message).toMatch(/no longer exists/);
    // A healthy link raises nothing.
    expect(runPackLint(m, set).filter((f) => f.rule === "struct.footing_butt_inactive")).toEqual([]);
  });

  it("serialises and reads back identically, and lists the link in the schedule field", async () => {
    const { model: m } = await butt(await base(), "STRIP", ["PAD"]);
    const back = JSON.parse(JSON.stringify(m)) as ModelState;
    expect(comp(back, "STRIP").values?.["struct.footing_butts_to"]).toBe(comp(m, "STRIP").values?.["struct.footing_butts_to"]);
    expect(vol(back, "STRIP")).toBe(vol(m, "STRIP"));
    const field = STRUCTURAL_FIELD_PROVIDER.fields!.find((f) => f.path === "butts_to" && f.classes.includes("struct.footing"))!;
    expect(field.read!(comp(m, "STRIP"), { elements: m.elements })).toBe("F1");
    expect(field.read!(comp(m, "PAD"), { elements: m.elements })).toBe("");
  });
});
