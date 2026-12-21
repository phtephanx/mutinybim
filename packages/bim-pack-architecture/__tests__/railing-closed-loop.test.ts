/**
 * @jest-environment node
 *
 * A railing drawn round a deck as one closed loop (its path's last point is its first): one continuous railing with
 * one post at every corner, measured round all four sides, that moves as a whole. Its line placement runs from the
 * first corner to the last different one, so the kernel's "two different points" rule for a line still holds.
 */
import { DEFAULT_SETTINGS, executeCommand, withUpgradePolicy, type Command, type ModelState, type Revision, type Vec2 } from "@permitzip/bim-kernel";
import { PackSet, withPackSet } from "@permitzip/bim-kernel/packs";
import { ARCHITECTURE_PACK, RAILING_KIND, RAILING_KIND_ROW, asRailing, encodeRailingPath, railingClassParts, railingPathClosed, railingSpec } from "../src";

const FT = 304.8;
const packs = PackSet.create([ARCHITECTURE_PACK]);
const deck: Vec2[] = [{ x: 0, y: 0 }, { x: 12 * FT, y: 0 }, { x: 12 * FT, y: 10 * FT }, { x: 0, y: 10 * FT }];
const loop = [...deck, deck[0]!];

const within = (fn: () => void) => withPackSet(packs, () => withUpgradePolicy(() => true, fn));

function step(model: ModelState, command: Command): ModelState {
  const r = executeCommand(model, command);
  if (!r.ok) throw new Error(`${command.type}: ${r.error.message}`);
  return { ...r.model, revision: (model.revision + 1) as Revision };
}

function tryStep(model: ModelState, command: Command): string | null {
  const r = executeCommand(model, command);
  return r.ok ? null : r.error.message;
}

const base = (): ModelState => step({ modelId: "loop", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS }, { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });

const railing = (id: string, path: readonly Vec2[], start: Vec2, end: Vec2): Command => ({
  type: "create_element",
  elementId: id,
  levelId: "L1",
  kind: RAILING_KIND,
  placement: { kind: "line", start, end },
  values: { "architecture.railing_style": "picket", "architecture.post_spacing_mm": Math.round(5 * FT), "architecture.railing_path": encodeRailingPath(path) },
});

/** Square post footprints (44 mm) centred on a point, from the 3D parts. */
function postsAt(parts: ReturnType<typeof railingClassParts>, p: Vec2): number {
  return (parts ?? []).filter((part) => {
    if (part.shape.form !== "prism") return false;
    const xs = part.shape.outline.map((q) => q.x);
    const ys = part.shape.outline.map((q) => q.y);
    const w = Math.max(...xs) - Math.min(...xs);
    const h = Math.max(...ys) - Math.min(...ys);
    const cx = (Math.max(...xs) + Math.min(...xs)) / 2;
    const cy = (Math.max(...ys) + Math.min(...ys)) / 2;
    return Math.abs(w - 44) < 0.01 && Math.abs(h - 44) < 0.01 && Math.hypot(cx - p.x, cy - p.y) < 0.5;
  }).length;
}

describe("a closed railing loop", () => {
  it("is one continuous railing round all sides, with one post at each corner", () => {
    within(() => {
      const m = step(base(), railing("fence", loop, deck[0]!, deck[3]!));
      const el = m.elements["fence"]!;
      const rec = asRailing(el)!;
      expect(rec.start).toEqual(deck[0]);
      expect(rec.end).toEqual(deck[3]); // the last different corner, not the closing point
      const spec = railingSpec(rec, m.elements);
      expect(spec.closed).toBe(true);
      expect(spec.path).toHaveLength(5);
      expect(spec.lengthMm).toBeCloseTo(44 * FT, 6); // 12 + 10 + 12 + 10 ft
      // 4 corners + intermediate posts at ≤ 5 ft: 12 ft sides take 2 each, 10 ft sides 1 each.
      expect(spec.postCount).toBe(4 + 2 + 1 + 2 + 1);

      const parts = railingClassParts(el, { elements: m.elements, floorMm: 0 });
      for (const corner of deck) expect(postsAt(parts, corner)).toBe(1);
      // The closing side (west, back to the first corner) is drawn: a top rail along x = 0.
      const westRail = (parts ?? []).some((p) => p.shape.form === "prism" && p.shape.outline.every((q) => Math.abs(q.x) < 60) && Math.max(...p.shape.outline.map((q) => q.y)) > 9 * FT);
      expect(westRail).toBe(true);

      const plan = RAILING_KIND_ROW.planGraphics!(el, { elements: m.elements, scale: 48, levelId: "L1", detail: "medium", drawing: "view", lookingUp: false, connectedTo: () => null }) ?? [];
      const cornerMarks = plan.filter((g) => g.form === "polyline" && g.pen === "medium" && g.points.length === 4 && Math.max(...g.points.map((q) => q.x)) - Math.min(...g.points.map((q) => q.x)) === 68);
      expect(cornerMarks).toHaveLength(4);
    });
  });

  it("counts every drawn post when a span exceeds spacing by less than one millimetre", () => {
    within(() => {
      const corners = [{ x: 0, y: 0 }, { x: 1524.1, y: 0 }, { x: 1524.1, y: 1524 }, { x: 0, y: 1524 }];
      const path = [...corners, corners[0]!];
      const m = step(base(), railing("edge", path, corners[0]!, corners[3]!));
      const el = m.elements.edge!;
      const parts = railingClassParts(el, { elements: m.elements, floorMm: 0 });
      expect(postsAt(parts, { x: 762.05, y: 0 })).toBe(1);
      expect(postsAt(parts, { x: 762.05, y: 1524 })).toBe(1);
      expect(railingSpec(asRailing(el)!, m.elements).postCount).toBe(6);
    });
  });

  it("uses the stored tenth-millimetre grid and refuses crossed or retraced loops", () => {
    within(() => {
      expect(railingPathClosed([...deck, { x: 0.04, y: 0 }])).toBe(true);
      expect(railingPathClosed([...deck, { x: 0.1, y: 0 }])).toBe(false);
      const crossed = [deck[0]!, deck[2]!, deck[1]!, deck[3]!, deck[0]!];
      expect(tryStep(base(), railing("crossed", crossed, deck[0]!, deck[3]!))).toMatch(/no area|crosses/);
      const repeated = [deck[0]!, deck[1]!, deck[2]!, deck[1]!, deck[0]!];
      expect(tryStep(base(), railing("back", repeated, deck[0]!, deck[1]!))).toMatch(/no area|crosses/);
    });
  });

  it("moves as a whole, keeping its closing point on its first corner", () => {
    within(() => {
      let m = step(base(), railing("fence", loop, deck[0]!, deck[3]!));
      const d = { x: 1000, y: -500 };
      m = step(m, { type: "set_element_placement", elementId: "fence", placement: { kind: "line", levelId: "L1", start: { x: deck[0]!.x + d.x, y: deck[0]!.y + d.y }, end: { x: deck[3]!.x + d.x, y: deck[3]!.y + d.y }, startOffsetMm: 0, endOffsetMm: 0, lateral: "center", vertical: "bottom" } });
      const spec = railingSpec(asRailing(m.elements["fence"]!)!, m.elements);
      expect(spec.closed).toBe(true);
      expect(spec.path).toEqual(loop.map((p) => ({ x: Math.round((p.x + d.x) * 10) / 10, y: Math.round((p.y + d.y) * 10) / 10 })));
      expect(spec.lengthMm).toBeCloseTo(44 * FT, 0);
    });
  });

  it("refuses a loop of fewer than three different corners, and a line that starts and ends at the same point", () => {
    within(() => {
      const m = base();
      const sliver = [deck[0]!, deck[1]!, deck[0]!, deck[0]!];
      expect(railingPathClosed(sliver)).toBe(true);
      expect(tryStep(m, railing("sliver", sliver, deck[0]!, deck[1]!))).toMatch(/at least 3 different corners/);
      // The kernel's line rule still stands: a line placement needs two different points.
      expect(tryStep(m, railing("same", loop, deck[0]!, deck[0]!))).toMatch(/start and end at the same point/);
    });
  });

  it("leaves an open polyline as it was: no closing side, a post at each end", () => {
    within(() => {
      const open = [deck[0]!, deck[1]!, deck[2]!, deck[3]!];
      const m = step(base(), railing("open", open, deck[0]!, deck[3]!));
      const spec = railingSpec(asRailing(m.elements["open"]!)!, m.elements);
      expect(spec.closed).toBe(false);
      expect(spec.lengthMm).toBeCloseTo(34 * FT, 6);
      expect(spec.postCount).toBe(4 + 2 + 1 + 2);
    });
  });
});
