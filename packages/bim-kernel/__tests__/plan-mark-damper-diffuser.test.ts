/**
 * @jest-environment node
 *
 * A volume damper sits on the branch a foot or two up from the diffuser it
 * serves, so the two parts' marks crowd into the same few spots beside them.
 * Neither prints on the other: a mark with no clear spot beside its part
 * moves further off on a leader, and an automatic mark keeps off a placed
 * tag (a diffuser tagged by Tag all, its damper left with its mark).
 * Fails before: in a small room the second mark settled on the first, and
 * an automatic mark never saw the view's placed tags.
 */
import {
  DEFAULT_SETTINGS,
  PartLabelIndex,
  buildViewScene,
  drawPartSymbol,
  executeCommand,
  paperTextWidth,
  paperToModel,
  planAutoPartMarks,
  type Command,
  type ModelState,
  type PartInstance,
  type PartTypeDefinition,
  type Primitive,
  type Vec2,
} from "../src";

const IN = 25.4;
/** 1/8" = 1'-0": model mm per paper mm. */
const SCALE = 96;

const partType = (familyName: string, category: PartTypeDefinition["category"], size: [number, number, number], symbol: PartTypeDefinition["symbol"]): PartTypeDefinition => ({
  familyName,
  typeName: "test",
  category,
  typeParams: [],
  typeValues: {},
  instanceParams: [],
  connectors: [],
  geometry: [{ kind: "box", center: [0, 0, 0], size }],
  symbol,
  tagFields: ["mark"],
  source: { kind: "builtin", libraryVersion: "test" },
});
/** A 2'x2' ceiling diffuser. */
const DIFFUSER = partType("Ceiling diffuser", "air_terminal", [600, 600, 200], [{ kind: "rect", center: [0, 0], size: [600, 600] }]);
/** An 8" round volume damper, 6" long, drawn as a box with a blade across it. */
const DAMPER = partType("Volume damper", "duct_accessory", [150, 8 * IN, 8 * IN], [
  { kind: "rect", center: [0, 0], size: [150, 8 * IN] },
  { kind: "line", from: [-75, -4 * IN], to: [75, 4 * IN] },
]);

function apply(model: ModelState, commands: readonly Command[]): ModelState {
  let m = model;
  for (const command of commands) {
    const res = executeCommand(m, command);
    if (!res.ok) throw new Error(`${command.type}: ${res.error.message}`);
    m = { ...res.model, revision: (m.revision + 1) as ModelState["revision"] };
  }
  return m;
}

/** A diffuser at the origin and a damper `upstreamMm` up its branch (the branch runs north, so the damper turns 90°). */
function pair(upstreamMm: number): ModelState {
  const empty: ModelState = { modelId: "damper-diffuser", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  return apply(empty, [
    { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 },
    { type: "save_part_types", label: "Diffuser and damper", types: [{ typeId: "t-sd", definition: DIFFUSER }, { typeId: "t-vd", definition: DAMPER }] },
    { type: "place_part", partId: "sd", typeId: "t-sd", levelId: "L1", position: { x: 0, y: 0 }, offsetMm: 2700, mark: "SD-1" },
    { type: "place_part", partId: "vd", typeId: "t-vd", levelId: "L1", position: { x: 0, y: upstreamMm }, rotationDeg: 90, offsetMm: 2700, mark: "VD-1" },
  ]);
}

type Box = { readonly min: Vec2; readonly max: Vec2 };
const overlap = (a: Box, b: Box) => a.min.x < b.max.x && b.min.x < a.max.x && a.min.y < b.max.y && b.min.y < a.max.y;

/** Draw both parts' marks as a plan does, in `order`, around walls `roomHalfMm` either side of the diffuser. */
function drawMarks(model: ModelState, order: readonly string[], roomHalfMm: number) {
  const taken = new PartLabelIndex(SCALE);
  // The walls of a small room, as the plan seeds them: their boxes plus 0.6 mm of paper.
  const r = roomHalfMm;
  const half = 60 + 0.6 * SCALE;
  for (const [a, b] of [[{ x: -r, y: -r }, { x: r, y: -r }], [{ x: r, y: -r }, { x: r, y: r }], [{ x: r, y: r }, { x: -r, y: r }], [{ x: -r, y: r }, { x: -r, y: -r }]] as const)
    taken.add({ min: { x: Math.min(a.x, b.x) - half, y: Math.min(a.y, b.y) - half }, max: { x: Math.max(a.x, b.x) + half, y: Math.max(a.y, b.y) + half } });
  const marks = new Map<string, { at: Vec2; size: number; box: Box }>();
  const lines = new Map<string, Array<[Vec2, Vec2]>>();
  for (const id of order) {
    const part = model.elements[id] as PartInstance;
    const own: Array<[Vec2, Vec2]> = [];
    lines.set(id, own);
    drawPartSymbol(model, part, (a, b) => own.push([a, b]), (at, text, size) => {
      if (text !== part.mark) return;
      // Printed on its baseline, centred: the box its letters cover, in model mm (y up).
      const w = paperTextWidth(text, size) * SCALE;
      marks.set(id, { at, size, box: { min: { x: at.x - w / 2, y: at.y }, max: { x: at.x + w / 2, y: at.y + size * SCALE } } });
    }, null, "medium", { scale: SCALE, takenBoxes: taken });
  }
  return { marks, lines };
}

describe("a volume damper's mark and its diffuser's mark", () => {
  it.each([300, 450, 600])("never overlap with the damper %i mm up the branch, whichever prints first", (upstream) => {
    const model = pair(upstream);
    for (const roomHalf of [1200, 3000]) {
      for (const order of [["sd", "vd"], ["vd", "sd"]]) {
        const { marks } = drawMarks(model, order, roomHalf);
        const sd = marks.get("sd");
        const vd = marks.get("vd");
        expect(sd && vd).toBeTruthy();
        expect(overlap(sd!.box, vd!.box)).toBe(false);
      }
    }
  });

  it("a mark moved off its part, in a small room, draws a leader back to it", () => {
    // 8'x8' room, diffuser drawn first: it takes the spot between the two, every spot beside the damper is taken.
    const model = pair(450);
    const { marks, lines } = drawMarks(model, ["sd", "vd"], 1200);
    const vd = marks.get("vd")!;
    const damper = model.elements.vd as PartInstance;
    // Further from the damper than any spot beside it.
    expect(Math.hypot(vd.at.x - damper.position.x, vd.at.y - damper.position.y)).toBeGreaterThan(8 * SCALE);
    // The damper's own linework: its box (4), its blade (1) and the leader, which ends at its symbol.
    const own = lines.get("vd")!;
    expect(own).toHaveLength(6);
    const [from, to] = own[5]!;
    const symbolHalf = { x: 4 * IN, y: 75 };
    expect(Math.abs(to.x - damper.position.x)).toBeLessThanOrEqual(symbolHalf.x + 1);
    expect(Math.abs(to.y - damper.position.y)).toBeLessThanOrEqual(symbolHalf.y + 1);
    // The nearest clear head above the damper used to strike through SD-1.
    // A clear alternative can connect entirely below the diffuser's text.
    expect(Math.max(from.y, to.y)).toBeLessThan(marks.get("sd")!.box.min.y);
    expect(Math.hypot(from.x - vd.at.x, from.y - vd.at.y)).toBeLessThan(Math.hypot(to.x - vd.at.x, to.y - vd.at.y));
  });

  it("does not pull a mark into the plan when its part is beyond the crop", () => {
    const model = apply(pair(600), [
      { type: "create_view", viewId: "plan", name: "Plan", viewType: "floor_plan", crop: { min: { x: -2500, y: -2500 }, max: { x: 2500, y: 340 } }, props: { level: "Level 1", discipline: "mechanical", scale: SCALE } },
    ]);
    const { frame, scene } = buildViewScene(model, "plan");
    const view = model.elements.plan;
    if (view?.kind !== "view") throw new Error("missing view");
    expect(scene.primitives.some((p) => p.kind === "text" && p.text === "SD-1")).toBe(true);
    expect(scene.primitives.some((p) => p.kind === "text" && p.text === "VD-1")).toBe(false);
    expect(planAutoPartMarks(model, view, frame).some((hit) => hit.partId === "vd")).toBe(false);
  });

  it.each([[600, 2500], [300, 600]])("keeps the damper mark clear of the diffuser tag at %i mm, inside the %i mm crop", (upstream, top) => {
    let model = pair(upstream);
    model = apply(model, [
      { type: "create_view", viewId: "plan", name: "Plan", viewType: "floor_plan", crop: { min: { x: -2500, y: -2500 }, max: { x: 2500, y: top } }, props: { level: "Level 1", discipline: "mechanical", scale: SCALE } },
    ]);
    // Where the damper's mark prints with no tag on the plan.
    const marks = (m: ModelState) => buildViewScene(m, "plan").scene.primitives.filter((p): p is Extract<Primitive, { kind: "text" }> => p.kind === "text");
    const before = marks(model).find((p) => p.text === "VD-1");
    expect(before).toBeDefined();
    const head = paperToModel(buildViewScene(model, "plan").frame, { x: before!.at.x, y: before!.at.y - before!.size / 2 });
    // Tag the diffuser right there, as a person or Tag all might.
    model = apply(model, [{ type: "add_drawing_item", itemId: "tag-sd", ownerId: "plan", shape: "tag", points: [head], tag: { elementId: "sd", template: "mark", leader: true } }]);
    const printed = marks(model);
    const box = (p: Extract<Primitive, { kind: "text" }>) => {
      const w = paperTextWidth(p.text, p.size);
      const left = p.anchor === "start" ? p.at.x : p.anchor === "end" ? p.at.x - w : p.at.x - w / 2;
      return { min: { x: left, y: p.at.y - p.size }, max: { x: left + w, y: p.at.y } };
    };
    const tag = printed.filter((p) => p.text === "SD-1");
    const mark = printed.filter((p) => p.text === "VD-1");
    expect(tag).toHaveLength(1);
    expect(mark).toHaveLength(1);
    expect(overlap(box(tag[0]!), box(mark[0]!))).toBe(false);
    // Selection and printing must agree even when the first clear head would be cropped out.
    const view = model.elements.plan;
    if (view?.kind !== "view") throw new Error("missing view");
    const hit = planAutoPartMarks(model, view, buildViewScene(model, "plan").frame).find((h) => h.partId === "vd");
    expect(hit?.at.x).toBeCloseTo(mark[0]!.at.x);
    expect(hit?.at.y).toBeCloseTo(mark[0]!.at.y - mark[0]!.size * 0.35);
  });

  it("a mark keeps off a space's printed name and number", () => {
    let model = pair(600);
    model = apply(model, [
      { type: "create_view", viewId: "plan", name: "Plan", viewType: "floor_plan", crop: { min: { x: -4000, y: -4000 }, max: { x: 4000, y: 4000 } }, props: { level: "Level 1", discipline: "mechanical", scale: SCALE } },
    ]);
    const texts = (m: ModelState) => buildViewScene(m, "plan").scene.primitives.filter((p): p is Extract<Primitive, { kind: "text" }> => p.kind === "text");
    const before = texts(model).find((p) => p.text === "VD-1")!;
    const at = paperToModel(buildViewScene(model, "plan").frame, { x: before.at.x, y: before.at.y - before.size / 2 });
    // A space (on every level's partition, "*") whose name prints where the damper's mark went.
    const half = { x: 1400, y: 1200 };
    model = apply(model, [{ type: "create_space", spaces: [{ spaceId: "sp-1", levelId: "L1", number: "141", name: "STORAGE", outline: [{ x: at.x - half.x, y: at.y - half.y }, { x: at.x + half.x, y: at.y - half.y }, { x: at.x + half.x, y: at.y + half.y }, { x: at.x - half.x, y: at.y + half.y }] }] }]);
    expect(model.elements["sp-1"]?.kind).toBe("space");
    const printed = texts(model);
    const box = (p: Extract<Primitive, { kind: "text" }>) => {
      const w = paperTextWidth(p.text, p.size);
      const left = p.anchor === "start" ? p.at.x : p.anchor === "end" ? p.at.x - w : p.at.x - w / 2;
      return { min: { x: left, y: p.at.y - p.size }, max: { x: left + w, y: p.at.y } };
    };
    const words = printed.filter((p) => p.text === "STORAGE" || p.text === "141");
    expect(words.length).toBeGreaterThan(0);
    for (const id of ["VD-1", "SD-1"]) {
      const mark = printed.filter((p) => p.text === id);
      expect(mark).toHaveLength(1);
      for (const w of words) expect([id, w.text, overlap(box(mark[0]!), box(w))]).toEqual([id, w.text, false]);
    }
  });
});
