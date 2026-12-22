/**
 * @jest-environment node
 *
 * The plan of a strip footing butted to a pad (`building.buttFooting`). Original limitation (fails at PR head 1a49ac3):
 * the plan drew the strip's whole nominal rectangle, through the pad, while its body, its sections and its takeoff had
 * the part under the pad taken out. Reproduce at 1a49ac3: butt the strip below to the pad and read its plan graphics;
 * the polyline still spans x = 12 to 32 ft (20 ft), not 13 to 32 ft.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, ELEMENTS_CORE_FEATURE, ELEMENTS_CREATE_FEATURE, classSolidsOf, commandSchema, executeCommand, planCommit, planGraphicsContext, planGraphicsOf, withUpgradePolicy, type BimElement, type Changeset, type Command, type ModelState, type PlanGraphic, type Revision } from "@permitzip/bim-kernel";
import { activeClassRegistry } from "@permitzip/bim-kernel/registry";
import { installedFirstPartyPacks, PackSet, runPackLint, withPackSet } from "@permitzip/bim-pack";
import { footingPlanFootprint } from "@permitzip/bim-pack-structural";
import { building, defineScript, runScript, sliceModel, units } from "../src";

withPackSet(PackSet.create([...installedFirstPartyPacks()]), () => installFirstPartyAddOns());

const FT = 304.8;
const actor = { id: "avery", name: "Avery", kind: "human" as const };
type Ctx = Parameters<typeof building.buttFooting>[0];
type Pt = { x: number; y: number };

async function batches(model: ModelState, run: (ctx: Ctx) => void): Promise<Command[]> {
  const script = defineScript({ kind: "layout", reads: { levels: true, kinds: ["component"] }, parameters: {}, run });
  const out = await runScript(script, { slice: sliceModel(model, script.manifest.reads, [], [ELEMENTS_CORE_FEATURE, ELEMENTS_CREATE_FEATURE]), values: {}, scriptHash: "sha256:footings-butt-plan" });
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
const empty = (): ModelState => ({ modelId: "butt-plan", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS });
const p = (x: number, y: number) => ({ x: units.ft(x), y: units.ft(y) });
const comp = (m: ModelState, id: string): Extract<BimElement, { kind: "component" }> => {
  const e = m.elements[id];
  if (e?.kind !== "component") throw new Error(`${id} is not a component`);
  return e;
};
const polyArea = (o: readonly Pt[]) => Math.abs(o.reduce((a, q, i) => a + (q.x * o[(i + 1) % o.length]!.y - o[(i + 1) % o.length]!.x * q.y), 0) / 2);
const setValues = (id: string, values: Record<string, unknown>) => ({ type: "set_element_values", elementIds: [id], values }) as Command;

/** The strip's plan linework: closed outlines and loose edges, in feet. */
function plan(m: ModelState, id: string) {
  const ctx = planGraphicsContext(m, { levelId: "L1", scale: 48, discipline: "structure", detail: "medium", drawing: "view" });
  const g = (planGraphicsOf(comp(m, id), ctx) ?? []) as PlanGraphic[];
  const ft = (q: Pt) => ({ x: q.x / FT, y: q.y / FT });
  const outlines = g.flatMap((x) => (x.form === "polyline" && x.closed ? [x.points.map(ft)] : []));
  const lines = g.flatMap((x) => (x.form === "line" ? [[ft(x.a), ft(x.b)] as const] : []));
  const tags = g.filter((x) => x.form === "tag_place");
  return { g, outlines, lines, tags };
}
const xs = (o: readonly Pt[]) => o.map((q) => q.x);
const ys = (o: readonly Pt[]) => o.map((q) => q.y);
/** The top-level slabs of the strip's body, the 3D the plan has to agree with. */
const topPrismArea = (m: ModelState, id: string) =>
  (classSolidsOf(comp(m, id), { elements: m.elements, floorMm: 0 }, activeClassRegistry()) ?? [])
    .flatMap((x) => (x.shape.form === "prism" ? [x.shape] : []))
    .filter((s, _i, all) => s.z1 >= Math.max(...all.map((t) => t.z1)) - 1e-6)
    .reduce((a, s) => a + polyArea(s.outline), 0) / (FT * FT);

/** A 6 × 6 ft pad 24 in. thick at (10, 10) and a 20 × 2 ft strip 12 in. thick from x = 12 to 32 (its first foot under the pad). */
const base = (extra?: (ctx: Ctx, level: string) => void) =>
  apply(empty(), (ctx) => {
    const level = building.level(ctx, { id: "L1", name: "Level 1", elevation: units.ft(0) });
    building.footing(ctx, { id: "PAD", level, at: p(10, 10), width: units.ft(6), depth: units.ft(6), thickness: units.in(24), baseOffset: units.in(-12), mark: "F1" });
    building.footing(ctx, { id: "STRIP", level, at: p(22, 10), width: units.ft(20), depth: units.ft(2), thickness: units.in(12), baseOffset: units.in(-12), mark: "WF1" });
    extra?.(ctx, level);
  });
const butt = async (m: ModelState, strip: string, to: string[]) =>
  applyAll(m, await batches(m, (ctx) => {
    building.buttFooting(ctx, { strip, to });
  }));

describe("plan of a strip footing butted to a pad", () => {
  it("draws the strip without the part under the pad (the fix: before it, the whole 20 ft rectangle)", async () => {
    const m0 = await base();
    // Unbutted: the full rectangle, x = 12 to 32.
    const before = plan(m0, "STRIP");
    expect(before.outlines).toHaveLength(1);
    expect(Math.min(...xs(before.outlines[0]!))).toBeCloseTo(12, 3);
    const m = await butt(m0, "STRIP", ["PAD"]);
    const after = plan(m, "STRIP");
    expect(after.outlines).toHaveLength(1);
    expect(after.lines).toEqual([]);
    expect(Math.min(...xs(after.outlines[0]!))).toBeCloseTo(13, 3);
    expect(Math.max(...xs(after.outlines[0]!))).toBeCloseTo(32, 3);
    expect(polyArea(after.outlines[0]!)).toBeCloseTo(38, 3);
    // The same area as the body's top slab, the source the takeoff counts.
    expect(polyArea(after.outlines[0]!)).toBeCloseTo(topPrismArea(m, "STRIP"), 3);
    // The pad is drawn as before, and the strip keeps its label.
    expect(plan(m, "PAD").outlines[0]).toEqual(plan(m0, "PAD").outlines[0]);
    expect(after.tags).toHaveLength(1);
  });

  it("follows a move and a resize of the pad with no edit to the strip", async () => {
    const m = await butt(await base(), "STRIP", ["PAD"]);
    // The pad moves 0.5 ft east: its edge is now at x = 13.5.
    const moved = applyAll(m, [{ type: "move_elements", ids: ["PAD"], delta: { x: 0.5 * FT, y: 0 } } as Command]);
    expect(Math.min(...xs(plan(moved, "STRIP").outlines[0]!))).toBeCloseTo(13.5, 3);
    // The pad's outline becomes 8 × 6 ft about its centre (edge at x = 14).
    const [hx, hy] = [4 * FT, 3 * FT];
    const wider = applyAll(m, [setValues("PAD", { "struct.footing_outline": JSON.stringify([[-hx, -hy], [hx, -hy], [hx, hy], [-hx, hy]]) })]);
    expect(Math.min(...xs(plan(wider, "STRIP").outlines[0]!))).toBeCloseTo(14, 3);
  });

  it("draws the strip whole again when the pad is deleted or the strip released, and follows undo and redo", async () => {
    const m0 = await base();
    const m = await butt(m0, "STRIP", ["PAD"]);
    const gone = applyAll(m, [{ type: "delete_elements", ids: ["PAD"], policy: "disconnect" } as Command]);
    expect(Math.min(...xs(plan(gone, "STRIP").outlines[0]!))).toBeCloseTo(12, 3);
    const set = PackSet.create([...installedFirstPartyPacks()]);
    expect(runPackLint(gone, set).filter((f) => f.rule === "struct.footing_butt_inactive")).toHaveLength(1);
    const released = applyAll(m, await batches(m, (ctx) => {
      building.unbuttFooting(ctx, { strip: "STRIP" });
    }));
    expect(plan(released, "STRIP").outlines).toEqual(plan(m0, "STRIP").outlines);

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
    expect(Math.min(...xs(plan(head, "STRIP").outlines[0]!))).toBeCloseTo(13, 3);
    const undo = planned(head, { type: "undo", revision: history[0]!.revision }, history, "u");
    history.push(undo.changeset);
    expect(Math.min(...xs(plan(undo.model, "STRIP").outlines[0]!))).toBeCloseTo(12, 3);
    const redo = planned(undo.model, { type: "undo", revision: undo.changeset.revision }, history, "r");
    expect(Math.min(...xs(plan(redo.model, "STRIP").outlines[0]!))).toBeCloseTo(13, 3);
  });

  it("draws one outline with no seam where a strip runs through a pad, and the pad's notch where it lands in a corner", async () => {
    // A strip from x = 4 to 16 at y = 10 crosses the pad (x = 7 to 13) end to end: two pieces, one each side.
    const through = await butt(await base((ctx, level) => {
      building.footing(ctx, { id: "CROSS", level, at: p(10, 10), width: units.ft(12), depth: units.ft(2), thickness: units.in(12), baseOffset: units.in(-12), mark: "WF7" });
    }), "CROSS", ["PAD"]);
    const cross = plan(through, "CROSS");
    expect(cross.outlines).toHaveLength(2);
    expect(cross.outlines.map(polyArea).reduce((a, b) => a + b, 0)).toBeCloseTo(12, 3);
    // An L: a 4 ft wide strip whose corner overlaps the pad's corner, so what is left is one L-shaped piece.
    const corner = await butt(await base((ctx, level) => {
      building.footing(ctx, { id: "WIDE", level, at: p(14, 14), width: units.ft(4), depth: units.ft(4), thickness: units.in(12), baseOffset: units.in(-12), mark: "WF8" });
    }), "WIDE", ["PAD"]);
    const l = plan(corner, "WIDE");
    expect(l.outlines).toHaveLength(1);
    expect(l.lines).toEqual([]);
    // 16 sq ft less the 1 × 1 ft corner under the pad, as one six-cornered outline.
    expect(polyArea(l.outlines[0]!)).toBeCloseTo(15, 3);
    expect(l.outlines[0]!.length).toBe(6);
    expect(polyArea(l.outlines[0]!)).toBeCloseTo(topPrismArea(corner, "WIDE"), 3);
  });

  it("draws the edges, and no seams, of a strip that surrounds a pad (a hole one outline can't carry)", async () => {
    // A 10 × 10 ft footing centred on the pad (x, y = 5 to 15): the pad sits wholly inside it, a hole one outline can't carry.
    const m = await butt(await base((ctx, level) => {
      building.footing(ctx, { id: "RING", level, at: p(10, 10), width: units.ft(10), depth: units.ft(10), thickness: units.in(12), baseOffset: units.in(-12), mark: "WF9" });
    }), "RING", ["PAD"]);
    const ring = plan(m, "RING");
    expect(ring.outlines).toEqual([]);
    const len = (s: readonly [Pt, Pt]) => Math.hypot(s[1].x - s[0].x, s[1].y - s[0].y);
    // Its 40 ft outer edge and the 24 ft edge it shares with the pad, and no seam across the band between them.
    const ring2 = (q: Pt) => Math.max(Math.abs(q.x - 10), Math.abs(q.y - 10));
    const outer = ring.lines.filter((s) => s.every((q) => Math.abs(ring2(q) - 5) < 1e-3));
    const inner = ring.lines.filter((s) => s.every((q) => Math.abs(ring2(q) - 3) < 1e-3));
    expect(outer.length + inner.length).toBe(ring.lines.length);
    expect(outer.reduce((a, s) => a + len(s), 0)).toBeCloseTo(40, 3);
    expect(inner.reduce((a, s) => a + len(s), 0)).toBeCloseTo(24, 3);
    expect(ring.tags).toHaveLength(1);
    const fp = footingPlanFootprint(m.elements, comp(m, "RING"))!;
    expect(fp.outlines).toEqual([]);
  });

  it("draws the full outline of a link it can't trim (a non-convex pad) and lints why, never a misleading partial", async () => {
    const m = await butt(await base(), "STRIP", ["PAD"]);
    // The pad becomes an L (a 6 × 6 ft square less its 3 × 3 ft north-west quarter): trimming takes convex members only.
    const h = 3 * FT;
    const ell = applyAll(m, [setValues("PAD", { "struct.footing_outline": JSON.stringify([[-h, -h], [h, -h], [h, h], [0, h], [0, 0], [-h, 0]]) })]);
    const set = PackSet.create([...installedFirstPartyPacks()]);
    expect(runPackLint(ell, set).filter((f) => f.rule === "struct.footing_butt_inactive")).toHaveLength(1);
    const drawn = plan(ell, "STRIP");
    expect(drawn.outlines).toHaveLength(1);
    expect(Math.min(...xs(drawn.outlines[0]!))).toBeCloseTo(12, 3);
    expect(polyArea(drawn.outlines[0]!)).toBeCloseTo(40, 3);
  });

  it("draws nothing of a strip that lies wholly under its pad, as its body and takeoff have nothing", async () => {
    const m = await butt(await base((ctx, level) => {
      building.footing(ctx, { id: "INNER", level, at: p(10, 10), width: units.ft(2), depth: units.ft(1), thickness: units.in(12), baseOffset: units.in(-12), mark: "WF5" });
    }), "INNER", ["PAD"]);
    expect(plan(m, "INNER").g).toEqual([]);
    expect(ys(plan(m, "PAD").outlines[0]!).length).toBe(4);
  });
});
