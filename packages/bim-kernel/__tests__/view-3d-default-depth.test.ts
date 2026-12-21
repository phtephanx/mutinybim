/**
 * @jest-environment node
 *
 * The default 3D crop box reaches the model's real geometry: a pool basin set
 * into a slab below the lowest level, or anything taller than a storey above
 * the top one, is inside it with a foot to spare. A model whose solids all fit
 * the level-based box keeps that box exactly. Every place that makes a
 * default box (create_3d_view, create_view three_d, a legacy view's box, fit
 * to the model) agrees, and the box is read once per revision. Slabs and walls
 * have bodies through the Architecture add-on, as in the editor.
 *
 * Fails on the previous code: the box stopped a foot below Level 1 and a
 * storey above Level 2 whatever the model held, so the basin was cut away.
 */
import { ARCHITECTURE_PACK } from "@permitzip/bim-pack-architecture";
import {
  boxAabb,
  commandSchema,
  executeCommand,
  insideBox,
  isKind,
  modelAabb,
  viewCropBox3d,
  withUpgradePolicy,
  type Aabb3,
  type CropBox3d,
  type ModelState,
  type Vec2,
} from "../src";
import { PackSet, withPackSet } from "../src/packs";
import { twoLevels, type Log } from "./a13a-fixtures";

const ARCH = PackSet.create([ARCHITECTURE_PACK]);
const arch = (fn: () => void) => () => withPackSet(ARCH, fn);

const FT = 304.8;
const IN = 25.4;
/** Level 2 (the top level) is at 4 m; the default box goes a 14 ft storey above it. */
const TODAY_TOP = 4000 + 14 * FT;
const TODAY_BOTTOM = -FT;

const rect = (x0: number, y0: number, x1: number, y1: number): Vec2[] => [
  { x: x0 * FT, y: y0 * FT },
  { x: x1 * FT, y: y0 * FT },
  { x: x1 * FT, y: y1 * FT },
  { x: x0 * FT, y: y1 * FT },
];

/** A deck slab (6 in. at Level 1, a hole for the pool) and a wall on each level: nothing reaches past the level-based box. */
function deck(id = "default-depth"): Log {
  const m = twoLevels(id);
  m.ok({ type: "create_element", elementId: "deck", kind: "slab", levelId: "L1", placement: { kind: "area", outline: rect(0, 0, 36, 28), holes: [rect(6, 8, 30, 20)] }, size: { thicknessMm: Math.round(6 * IN) } });
  m.ok({ type: "create_element", elementId: "wall-1", kind: "wall", levelId: "L1", placement: { kind: "line", start: { x: 0, y: 30 * FT }, end: { x: 36 * FT, y: 30 * FT } }, size: { heightMm: 3600, thicknessMm: 200 } });
  m.ok({ type: "create_element", elementId: "wall-2", kind: "wall", levelId: "L2", placement: { kind: "line", start: { x: 0, y: 30 * FT }, end: { x: 36 * FT, y: 30 * FT } }, size: { heightMm: 3600, thicknessMm: 200 } });
  return m;
}

/** The pool floor: its top 5 ft below Level 1, 8 in. thick. */
const POOL_FLOOR_BOTTOM = -(5 * FT + 8 * IN);
const poolFloor = { type: "create_element", elementId: "pool-floor", kind: "slab", levelId: "L1", placement: { kind: "area", outline: rect(6, 8, 30, 20) }, baseOffsetMm: -5 * FT, size: { thicknessMm: 8 * IN } } as const;
/** A basin wall from the pool floor up to the deck's underside. */
const basinWall = { type: "create_element", elementId: "pool-wall-s", kind: "wall", levelId: "L1", placement: { kind: "line", start: { x: 6 * FT, y: 8 * FT }, end: { x: 30 * FT, y: 8 * FT } }, baseOffsetMm: -5 * FT, size: { heightMm: 5 * FT - 6 * IN, thicknessMm: 8 * IN } } as const;

const heights = (box: CropBox3d): [number, number] => {
  const b = boxAabb(box);
  return [b.min.z, b.max.z];
};

function view3d(model: ModelState, id: string) {
  const v = model.elements[id];
  if (!v || !isKind(v, "view")) throw new Error(`${id} is not a view`);
  const box = v.props?.cropBox3d;
  if (!box) throw new Error(`${id} has no 3D box`);
  return { view: v, box };
}

function expectZ(bounds: Aabb3 | [number, number], lo: number, hi: number) {
  const [a, b] = Array.isArray(bounds) ? bounds : [bounds.min.z, bounds.max.z];
  expect(a).toBeCloseTo(lo, 2);
  expect(b).toBeCloseTo(hi, 2);
}

describe("the default 3D crop box reaches the model's geometry", () => {
  test("control: a model whose solids fit the level-based box keeps today's box", arch(() => {
    const m = deck();
    expectZ(modelAabb(m.head), TODAY_BOTTOM, TODAY_TOP);
    m.ok({ type: "create_3d_view", viewId: "v-3d", name: "3D" });
    expectZ(heights(view3d(m.head, "v-3d").box), TODAY_BOTTOM, TODAY_TOP);
  }));

  test("a pool basin below the lowest level is inside the default box, a foot clear of its floor", arch(() => {
    const m = deck("default-depth-basin");
    m.ok(poolFloor);
    m.ok(basinWall);
    // What the old box (a foot below Level 1) cut away.
    expect(POOL_FLOOR_BOTTOM).toBeLessThan(TODAY_BOTTOM);
    m.ok({ type: "create_3d_view", viewId: "v-3d", name: "3D" });
    const { box } = view3d(m.head, "v-3d");
    expectZ(heights(box), POOL_FLOOR_BOTTOM - FT, TODAY_TOP);
    for (const corner of rect(6, 8, 30, 20)) expect(insideBox(box, { ...corner, z: POOL_FLOOR_BOTTOM })).toBe(true);
    // The camera looks at the whole box, basin included.
    expect(view3d(m.head, "v-3d").view.props?.camera3d?.target.z).toBeCloseTo(box.center.z, 3);
  }));

  test("every default box agrees: create_view three_d, a legacy view's box, fit to the model", arch(() => {
    const m = deck("default-depth-agree");
    m.ok(poolFloor);
    const expected: [number, number] = [POOL_FLOOR_BOTTOM - FT, TODAY_TOP];
    m.ok({ type: "create_view", viewId: "v-made", name: "3D made", viewType: "three_d", crop: { min: { x: 0, y: 0 }, max: { x: 36 * FT, y: 28 * FT } } });
    expectZ(heights(view3d(m.head, "v-made").box), ...expected);
    const legacy = viewCropBox3d(m.head, { viewType: "three_d", cropMin: { x: 0, y: 0 }, cropMax: { x: 36 * FT, y: 28 * FT }, props: {} });
    if (!legacy) throw new Error("no legacy box");
    expectZ(heights(legacy), ...expected);
    m.ok({ type: "create_3d_view", viewId: "v-fit", name: "3D fit", cropBox: { center: { x: 0, y: 0, z: 2000 }, halfSize: { x: 1000, y: 1000, z: 1000 }, rotationDeg: 0 } });
    m.ok({ type: "set_3d_crop_box", viewId: "v-fit", fit: "model" });
    expectZ(heights(view3d(m.head, "v-fit").box), ...expected);
    // Fit to the basin itself: from below its floor up to the next level.
    m.ok({ type: "create_3d_view", viewId: "v-pool", name: "Pool", fit: { elementIds: ["pool-floor"] } });
    const [lo, hi] = heights(view3d(m.head, "v-pool").box);
    expect(lo).toBeLessThanOrEqual(POOL_FLOOR_BOTTOM);
    expect(hi).toBeGreaterThanOrEqual(0);
  }));

  test("a body taller than a storey above the top level is inside the box too", arch(() => {
    const m = deck("default-depth-mast");
    m.ok({ type: "create_element", elementId: "mast", kind: "wall", levelId: "L2", placement: { kind: "line", start: { x: 40 * FT, y: 0 }, end: { x: 41 * FT, y: 0 } }, size: { heightMm: 30 * FT, thicknessMm: 300 } });
    expectZ(modelAabb(m.head), TODAY_BOTTOM, 4000 + 31 * FT);
  }));

  test("read once per revision: the same revision answers the same box; an edit, a pending edit and a moved level are measured again", arch(() => {
    const m = deck("default-depth-cache");
    const first = modelAabb(m.head);
    expect(modelAabb(m.head)).toBe(first);
    // A pending (uncommitted) edit is measured on its own content.
    const pending = withUpgradePolicy(() => true, () => executeCommand(m.head, commandSchema.parse(poolFloor)));
    if (!pending.ok) throw new Error(pending.error.message);
    expectZ(modelAabb(pending.model), POOL_FLOOR_BOTTOM - FT, TODAY_TOP);
    expectZ(modelAabb(m.head), TODAY_BOTTOM, TODAY_TOP);
    m.ok(poolFloor);
    expectZ(modelAabb(m.head), POOL_FLOOR_BOTTOM - FT, TODAY_TOP);
    // Level 1 moved down 2 ft: the basin goes with it.
    m.ok({ type: "update_level", levelId: "L1", elevationMm: -2 * FT });
    expectZ(modelAabb(m.head), POOL_FLOOR_BOTTOM - 2 * FT - FT, TODAY_TOP);
    m.ok({ type: "update_level", levelId: "L1", elevationMm: 0 });
    // The basin removed: back to the level-based box.
    m.ok({ type: "delete_elements", ids: ["pool-floor"], policy: "refuse" });
    expectZ(modelAabb(m.head), TODAY_BOTTOM, TODAY_TOP);
  }));
});
