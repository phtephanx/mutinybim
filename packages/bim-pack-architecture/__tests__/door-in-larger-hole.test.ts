/**
 * @jest-environment node
 *
 * A door or window whose hole reaches past it (`OPENING_CUT_KEYS`) draws at its own size, in plan and in 3D, in a
 * frame that fills the rest of the hole beside it and above it; a reach below is left open (the floor's build-up runs
 * through a doorway). With no such values the drawing is exactly as before.
 *
 * Fails before this change: the plan drew the door's own width over a wider gap in the wall, and the 3D body filled
 * the whole hole, so the leaf grew with the hole.
 */
import { DEFAULT_SETTINGS, executeCommand, OPENING_CUT_KEYS, withUpgradePolicy, type ClassSolidPart, type Command, type ModelState, type PlanGraphic, type Revision } from "@permitzip/bim-kernel";
import { PackSet, withPackSet } from "@permitzip/bim-kernel/packs";
import { ARCHITECTURE_FIELD_PROVIDER, ARCHITECTURE_PACK, DOOR_BODY, DOOR_PLAN_GRAPHICS, WINDOW_BODY, WINDOW_PLAN_GRAPHICS } from "../src";

const CUT = OPENING_CUT_KEYS;
type Poly = Extract<PlanGraphic, { form: "polyline" }>;

function model(openingType: "door" | "window", values: Record<string, number> = {}, typeSill?: number): ModelState {
  let cur: ModelState = { modelId: "door-hole", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const commands: Command[] = [
    { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 },
    { type: "create_element", elementId: "w", kind: "wall", levelId: "L1", size: { thicknessMm: 200, heightMm: 3000 }, placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 6000, y: 0 } } },
    { type: "create_hosted", elementId: "d", kind: "opening", openingType, mark: "D1", ...(typeSill === undefined ? {} : { typeId: "t" }), hostId: "w", s: 3000, side: 1, size: { widthMm: 900, heightMm: openingType === "door" ? 2100 : 1200 }, values: { ...(openingType === "window" && typeSill === undefined ? { "opening.sill_mm": 900 } : {}), ...values } },
  ];
  if (typeSill !== undefined) commands.splice(2, 0, { type: "create_element_type", typeId: "t", forKinds: ["opening"], name: "Raised", values: { "opening.sill_mm": typeSill } });
  return withPackSet(PackSet.create([ARCHITECTURE_PACK]), () => withUpgradePolicy(() => true, () => {
    for (const command of commands) {
      const res = executeCommand(cur, command);
      if (!res.ok) throw new Error(`${command.type} failed: ${res.error.message}`);
      cur = { ...res.model, revision: (cur.revision + 1) as Revision };
    }
    return cur;
  }));
}

const ctx = (m: ModelState) => ({ elements: m.elements, scale: 100, levelId: "L1", detail: "medium" as const, drawing: "view" as const, lookingUp: false, connectedTo: () => null });
const plan = (m: ModelState, row = DOOR_PLAN_GRAPHICS) => row.planGraphics(m.elements.d!, ctx(m)) ?? [];
const solids = (m: ModelState, row = DOOR_BODY) => row.solids(m.elements.d!, { elements: m.elements, floorMm: 0 }) ?? [];

/** The box around some solids: along the wall (x, the wall runs on y = 0) and up. */
function extent(parts: readonly ClassSolidPart[]): number[] {
  const xs = parts.flatMap((p) => (p.shape.form === "prism" ? p.shape.outline.map((q) => q.x) : []));
  const zs = parts.flatMap((p) => (p.shape.form === "prism" ? [p.shape.z0, p.shape.z1] : []));
  return [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)].map((v) => Math.round(v * 10) / 10);
}

/** Parts that aren't the frame: what moves (the leaf) or the glass. */
const leaf = (parts: readonly ClassSolidPart[], frame: number) => parts.slice(frame);

describe("a door in a hole larger than itself", () => {
  it("Properties and schedules report the door and window sills and heads, even when the wall cut is larger", () => {
    const heights = ({ elements }: ModelState) => ["sill", "head"].map((path) =>
      ARCHITECTURE_FIELD_PROVIDER.fields?.find((f) => f.path === path)?.read?.(elements.d!, { elements }));
    expect(heights(model("door", { [CUT.above]: 90 }))).toEqual([0, 2100]);
    const reach = { [CUT.below]: 80, [CUT.above]: 90 };
    expect(heights(model("window", reach, 830))).toEqual([830, 2030]);
    expect(heights(model("window", { ...reach, "opening.sill_mm": 950 }, 830))).toEqual([950, 2150]);
  });

  it("3D: the frame fills the hole beside and above the door, the leaf is the door's own, and nothing fills the reach below", () => {
    const own = solids(model("door"));
    const holed = solids(model("door", { [CUT.start]: 40, [CUT.end]: 60, [CUT.above]: 90 }));
    expect(extent(own)).toEqual([2550, 3450, 0, 2100]);
    // Jambs and head: the first three parts.
    expect(extent(holed.slice(0, 3))).toEqual([2510, 3510, 0, 2190]);
    expect(extent(leaf(holed, 3))).toEqual(extent(leaf(own, 3)));
    expect(holed).toHaveLength(own.length);
    // A door on a 90 mm finished floor, its hole down to the wall's base: nothing is drawn under it.
    const raised = solids(model("door", { "opening.sill_mm": 90, [CUT.below]: 90 }));
    expect(extent(raised)).toEqual([2550, 3450, 90, 2190]);
  });

  it("3D with no hole values: exactly as before", () => {
    expect(JSON.stringify(solids(model("door", {})))).toBe(JSON.stringify(solids(model("door"))));
  });

  it("plan: the white mask and the jambs span the hole; the swing is the door's own", () => {
    const own = plan(model("door"));
    const holed = plan(model("door", { [CUT.start]: 40, [CUT.end]: 60 }));
    const xs = (g: PlanGraphic) => (g.form === "polyline" ? (g as Poly).points.map((p) => Math.round(p.x * 10) / 10) : []);
    const span = (g: PlanGraphic) => [Math.min(...xs(g)), Math.max(...xs(g))];
    expect(span(own[0]!)).toEqual([2550, 3450]);
    expect(span(holed[0]!)).toEqual([2510, 3510]);
    expect(span(holed[1]!)[0]).toBe(2510);
    expect(span(holed[2]!)[1]).toBe(3510);
    // Everything after the jambs (the leaf, its arc, the tag) is unchanged.
    expect(JSON.stringify(holed.slice(3))).toBe(JSON.stringify(own.slice(3)));
  });

  it("a window: the sill and frame span the hole, the sash and glass are the window's own", () => {
    const own = solids(model("window"), WINDOW_BODY);
    const holed = solids(model("window", { [CUT.start]: 25, [CUT.end]: 25 }), WINDOW_BODY);
    expect(extent(holed.slice(0, 4))).toEqual([2525, 3475, 900, 2100]);
    expect(extent(holed.slice(4))).toEqual(extent(own.slice(4)));
    const lines = plan(model("window", { [CUT.start]: 25, [CUT.end]: 25 }), WINDOW_PLAN_GRAPHICS).filter((g) => g.form === "line").slice(0, 2);
    expect(lines.map((l) => (l.form === "line" ? [Math.round(Math.min(l.a.x, l.b.x)), Math.round(Math.max(l.a.x, l.b.x))] : null))).toEqual([[2525, 3475], [2525, 3475]]);
  });
});
