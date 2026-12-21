/**
 * @jest-environment node
 *
 * Notes, tags and dimensions on a saved 3D view.
 *
 * A locked saved 3D view owns annotation the way a plan or a section does.
 * The text is placed in the camera's picture; what it points at is a point in
 * the model, found again through the camera each time the view prints. So it
 * prints with the view on any sheet at any scale, follows its element, and a
 * dimension reads the true model distance, never the length on paper.
 */
import {
  VIEW_3D_ANNOTATIONS_FEATURE,
  annotation3dState,
  bodyEdgeAnchors,
  bodyEdgeDimension,
  bodyInView,
  bodySeenAt,
  buildSheetSceneFor,
  dimensionLabels,
  dimensionValues,
  elementBodyBox,
  frameForViewport,
  isKind,
  pointInView3d,
  seenBodyPoints,
  type DrawingItem,
  type ModelState,
  type Primitive,
  type View3dCamera,
  type ViewElement,
} from "../src";
import { createDemoModel } from "@permitzip/bim-pack-mechanical/seed";
import { commit, tryCommit, FT } from "./c7c-fixtures";

type Raw = { readonly type: string } & Record<string, unknown>;

/** From the south-west and above, at the demo trunk (0..40 ft east, 24 x 12 in, centred 9 ft up). */
const SW: View3dCamera = { eye: { x: -40 * FT, y: -60 * FT, z: 69 * FT }, target: { x: 20 * FT, y: 0, z: 9 * FT }, up: { x: 0, y: 0, z: 1 }, fovDeg: 45, orthoHeightMm: 30000 };
const TOP: View3dCamera = { eye: { x: 20 * FT, y: 0, z: 200 * FT }, target: { x: 20 * FT, y: 0, z: 9 * FT }, up: { x: 0, y: 1, z: 0 }, fovDeg: 45, orthoHeightMm: 30000 };
const BOX = { center: { x: 20 * FT, y: 0, z: 7 * FT }, halfSize: { x: 25 * FT, y: 8 * FT, z: 7 * FT }, rotationDeg: 0 };
const TRUNK = "seg-trunk";
const LENGTH = [
  { elementId: TRUNK, point: { x: 0, y: 0.5, z: 0.5 } },
  { elementId: TRUNK, point: { x: 1, y: 0.5, z: 0.5 } },
];

function base(camera: View3dCamera = SW, projection: "orthographic" | "perspective" = "orthographic"): ModelState {
  let m = createDemoModel();
  m = commit(m, { type: "create_level", levelId: "lvl-1", name: "Level 1", elevationMm: 0 });
  m = commit(m, { type: "create_sheet", sheetId: "s-1", number: "M-501", name: "Details" });
  return commit(m, { type: "create_3d_view", viewId: "v-3d", name: "Trunk detail", camera, cropBox: BOX, projection });
}

const lock = (m: ModelState): ModelState => commit(m, { type: "set_view_properties", viewId: "v-3d", props: { locked: true } });
const view = (m: ModelState): ViewElement => {
  const v = m.elements["v-3d"];
  if (!v || !isKind(v, "view")) throw new Error("no view");
  return v;
};
const item = (m: ModelState, id: string): DrawingItem => {
  const el = m.elements[id];
  if (!el || el.kind !== "drawing_item") throw new Error(`no item ${id}`);
  return el;
};
const refusal = (m: ModelState, command: Raw, policy?: (f: string) => boolean): string => {
  const r = tryCommit(m, command, policy);
  if (r.ok) throw new Error(`${command.type} was not refused`);
  return r.message;
};

/** Where a point on the trunk is in the view's picture now. */
function onTrunk(m: ModelState, f: { x: number; y: number; z: number }) {
  const box = elementBodyBox(m, TRUNK);
  if (!box) throw new Error("no body");
  const w = { x: box.origin.x + box.ax.x * f.x + box.ay.x * f.y, y: box.origin.y + box.ax.y * f.x + box.ay.y * f.y, z: box.origin.z + box.az.z * f.z };
  const at = pointInView3d(view(m), w);
  if (!at) throw new Error("no camera");
  return at;
}

const NOTE = (at: { x: number; y: number }, to: { x: number; y: number }): Raw => ({
  type: "create_text_note",
  itemId: "n-1",
  ownerId: "v-3d",
  at,
  width: 40,
  paragraphs: [{ runs: [{ text: "SEAL ALL JOINTS" }] }],
  leaders: [{ to, anchor: { elementId: TRUNK, point: { x: 0.25, y: 0.5, z: 1 } } }],
});
const TAG = (at: { x: number; y: number }): Raw => ({ type: "add_drawing_item", itemId: "t-1", ownerId: "v-3d", shape: "tag", points: [at], tag: { elementId: TRUNK, template: "fields", fields: ["mark"], leader: true } });
const DIM = (m: ModelState, extra: Record<string, unknown> = {}): Raw => ({
  type: "add_drawing_item",
  itemId: "d-1",
  ownerId: "v-3d",
  shape: "dimension",
  points: [onTrunk(m, LENGTH[0]!.point), onTrunk(m, LENGTH[1]!.point)],
  dim: { kind: "aligned", offsetMm: -10, anchors3d: LENGTH, ...extra },
});

/** The trunk tagged, noted and dimensioned along its length, in a locked isometric. */
function annotated(): ModelState {
  let m = lock(base());
  const mid = onTrunk(m, { x: 0.5, y: 0.5, z: 0.5 });
  m = commit(m, TAG({ x: mid.x + 1500, y: mid.y + 2500 }));
  m = commit(m, NOTE({ x: mid.x - 4000, y: mid.y + 3500 }, onTrunk(m, { x: 0.25, y: 0.5, z: 1 })));
  return commit(m, DIM(m));
}

function placed(m: ModelState, scale: number, center = { x: 400, y: 300 }): ModelState {
  return commit(m, { type: "place_viewport", viewportId: "vp-1", sheetId: "s-1", viewId: "v-3d", center, scale });
}

/** What the view's own annotation printed on the sheet. */
function printed(m: ModelState) {
  const scene = buildSheetSceneFor(m, "s-1", { projectName: "Test" });
  const texts = scene.primitives.filter((p): p is Extract<Primitive, { kind: "text" }> => p.kind === "text").map((p) => p.text);
  const notes = (scene.textBlocks ?? []).map((b) => b.itemId);
  const dimLines = scene.primitives.filter((p): p is Extract<Primitive, { kind: "line" }> => p.kind === "line" && (p as { noteId?: string }).noteId === "d-1");
  const leaders = scene.primitives.filter((p) => (p as { noteId?: string }).noteId === "n-1");
  return { scene, texts, notes, dimLines, leaders };
}

describe("before: a saved 3D view took no annotation", () => {
  test("an unlocked 3D view refuses notes, tags and dimensions, and says to lock it", () => {
    const m = base();
    for (const command of [NOTE({ x: 0, y: 0 }, { x: 100, y: 100 }), TAG({ x: 0, y: 0 }), DIM(m)]) {
      expect(refusal(m, command)).toBe('"Trunk detail" is not locked. Lock the view first: that freezes its camera, projection and crop box, so the notes, tags and dimensions you add stay beside what they describe.');
    }
  });
});

describe("locking a saved 3D view", () => {
  test("only saved 3D views lock, and only where every peer reads the lock", () => {
    let m = base();
    m = commit(m, { type: "create_view", viewId: "plan", name: "Plan", viewType: "floor_plan", props: { level: "Level 1" }, crop: { min: { x: 0, y: 0 }, max: { x: 10000, y: 10000 } } });
    expect(refusal(m, { type: "set_view_properties", viewId: "plan", props: { locked: true } })).toBe("Only saved 3D views lock. A plan, section or detail already holds its notes in place.");
    expect(refusal(m, { type: "set_view_properties", viewId: "v-3d", props: { locked: true } }, (f) => f !== VIEW_3D_ANNOTATIONS_FEATURE)).toMatch(/Locking a 3D view can't be saved yet: the model server this model is open on is an older version/);
    expect(view(lock(m)).props?.locked).toBe(true);
  });

  test("a locked view's camera, projection and crop box are refused, in words that say to unlock", () => {
    const m = annotated();
    const words = (what: string) => `"Trunk detail" is locked, so its ${what} can't change: it holds 3 notes, tags or dimensions placed for this exact picture. Unlock the view to change it. After that, leaders, tags and dimensions tied to the model follow the new picture; text placed in the picture stays where it was put, so check it.`;
    expect(refusal(m, { type: "set_3d_view_camera", viewId: "v-3d", camera: TOP })).toBe(words("camera"));
    expect(refusal(m, { type: "set_3d_crop_box", viewId: "v-3d", box: { ...BOX, halfSize: { x: 10 * FT, y: 8 * FT, z: 7 * FT } } })).toBe(words("crop box"));
    expect(refusal(m, { type: "set_3d_crop_box", viewId: "v-3d", enabled: false })).toBe(words("crop box"));
    expect(refusal(m, { type: "set_view_crop", viewId: "v-3d", crop: { min: { x: 0, y: -1000 }, max: { x: 5000, y: 1000 } } })).toBe(words("crop box"));
    expect(refusal(m, { type: "set_view_properties", viewId: "v-3d", props: { projection: "perspective" } })).toBe(words("projection"));
  });

  test("what does not move the picture stays free: the crop outline, the scale, and unlocking", () => {
    let m = annotated();
    m = commit(m, { type: "set_3d_crop_box", viewId: "v-3d", show: false });
    m = commit(m, { type: "set_view_properties", viewId: "v-3d", props: { scale: 24 } });
    expect(view(m).props?.scale).toBe(24);
    // Unlocked, the camera turns; the annotation stays the view's own.
    m = commit(m, { type: "set_view_properties", viewId: "v-3d", props: { locked: false } });
    m = commit(m, { type: "set_3d_view_camera", viewId: "v-3d", camera: { ...SW, eye: { x: 80 * FT, y: -60 * FT, z: 69 * FT } } });
    expect(item(m, "t-1").ownerId).toBe("v-3d");
    // The tag's leader and the dimension follow the model through the new camera.
    expect(dimensionValues(m, view(m), item(m, "d-1"))[0]).toBeCloseTo(40 * FT, 3);
  });
});

describe("what a locked 3D view takes", () => {
  test("notes, tags and dimensions; not linework", () => {
    const m = annotated();
    expect([item(m, "t-1").shape, item(m, "n-1").shape, item(m, "d-1").shape]).toEqual(["tag", "text", "dimension"]);
    expect(refusal(m, { type: "add_drawing_item", itemId: "l-1", ownerId: "v-3d", shape: "line", points: [{ x: 0, y: 0 }, { x: 1000, y: 0 }] })).toBe("Lines and shapes go on a sheet, a detail view, a plan or a section. A locked 3D view takes notes, tags and dimensions.");
  });

  test("an older model server refuses them rather than dropping them", () => {
    const m = lock(base());
    const older = (f: string) => f !== VIEW_3D_ANNOTATIONS_FEATURE;
    expect(refusal(m, TAG({ x: 0, y: 0 }), older)).toMatch(/Notes, tags and dimensions on a 3D view can't be saved yet/);
    expect(refusal(m, NOTE({ x: 0, y: 0 }, { x: 100, y: 100 }), older)).toMatch(/Notes on a 3D view can't be saved yet/);
  });

  test("model points are refused in a plan, where a dimension follows the drawing", () => {
    let m = base();
    m = commit(m, { type: "create_view", viewId: "plan", name: "Plan", viewType: "floor_plan", props: { level: "Level 1" }, crop: { min: { x: 0, y: -5000 }, max: { x: 15000, y: 5000 } } });
    expect(refusal(m, { ...DIM(m), ownerId: "plan" })).toBe("Only a dimension or tag on a locked 3D view is tied to points in the model. In a plan or a section, give it points on the drawing or elements to follow.");
  });

  test("its annotation does not copy to another drawing", () => {
    const m = annotated();
    expect(refusal(m, { type: "copy_drawing_items", itemIds: ["t-1"], toOwnerId: "s-1", idPrefix: "c" })).toMatch(/placed for its camera, so they don't copy to another drawing/);
  });
});

describe("dimensions read the model, not the paper", () => {
  test("along an edge of an isometric: the true length, though it prints foreshortened", () => {
    const m = annotated();
    const d = item(m, "d-1");
    expect(dimensionValues(m, view(m), d)[0]).toBeCloseTo(40 * FT, 3);
    expect(dimensionLabels(m, view(m), d)).toEqual([`40'-0"`]);
    // On paper the same edge is shorter: the camera looks along it at an angle.
    const [a, b] = [onTrunk(m, LENGTH[0]!.point), onTrunk(m, LENGTH[1]!.point)];
    const onPaper = Math.hypot(b.x - a.x, b.y - a.y);
    expect(onPaper).toBeLessThan(40 * FT * 0.95);
    expect(onPaper).toBeGreaterThan(40 * FT * 0.5);
  });

  test("along one model axis between two points that are not in line", () => {
    const m = lock(base());
    // From the trunk's west end to a free point 10 ft east and 8 ft north of it: 10 ft along x.
    const from = { elementId: TRUNK, point: { x: 0, y: 0.5, z: 0.5 } };
    const to = { point: { x: 10 * FT, y: 8 * FT, z: 9 * FT } };
    const next = commit(m, { type: "add_drawing_item", itemId: "d-x", ownerId: "v-3d", shape: "dimension", points: [{ x: 0, y: 0 }, { x: 1000, y: 1000 }], dim: { kind: "aligned", offsetMm: -10, anchors3d: [from, to], axis3d: "x" } });
    expect(dimensionValues(next, view(next), item(next, "d-x"))[0]).toBeCloseTo(10 * FT, 3);
  });

  test("the body's edge to dimension along is found on the element, on the outline of what the view draws", () => {
    const m = lock(base());
    const edge = bodyEdgeAnchors(m, view(m), TRUNK, "length");
    expect(edge?.from.elementId).toBe(TRUNK);
    expect([edge?.from.point.x, edge?.to.point.x]).toEqual([0, 1]);
    // Seen from above the lowest edge in the picture is the bottom one on the near (south) side.
    expect([edge?.from.point.y, edge?.from.point.z]).toEqual([0, 0]);
    const height = bodyEdgeAnchors(m, view(m), TRUNK, "height");
    const up = commit(m, { type: "add_drawing_item", itemId: "d-h", ownerId: "v-3d", shape: "dimension", points: [{ x: 0, y: 0 }, { x: 0, y: 300 }], dim: { kind: "aligned", offsetMm: 10, anchors3d: [height!.from, height!.to] } });
    expect(dimensionLabels(up, view(up), item(up, "d-h"))).toEqual([`1'-0"`]);
  });

  test("refused on a perspective view, in words", () => {
    const m = lock(base(SW, "perspective"));
    expect(refusal(m, DIM(m))).toBe('"Trunk detail" is a perspective view, where things shrink with distance, so no one length on paper is true. Unlock it, switch it to orthographic (parallel) projection, lock it again, then dimension it.');
    // A note or a tag claims no length, so a perspective view takes them.
    expect(tryCommit(m, TAG({ x: 0, y: 0 })).ok).toBe(true);
  });

  test("refused along a direction the view looks straight down", () => {
    const m = lock(base(TOP));
    const height = [
      { elementId: TRUNK, point: { x: 0.5, y: 0.5, z: 0 } },
      { elementId: TRUNK, point: { x: 0.5, y: 0.5, z: 1 } },
    ];
    expect(refusal(m, { type: "add_drawing_item", itemId: "d-z", ownerId: "v-3d", shape: "dimension", points: [{ x: 0, y: 0 }, { x: 0, y: 300 }], dim: { kind: "aligned", offsetMm: 10, anchors3d: height } })).toBe(
      'In "Trunk detail" this dimension runs almost straight at the viewer, so its two ends print on top of each other. Dimension along an edge the view shows at an angle, or put this dimension in a plan or a section.',
    );
  });

  test("paper points, chains and angles are refused: they would measure the picture", () => {
    const m = lock(base());
    expect(refusal(m, { type: "add_drawing_item", itemId: "d-p", ownerId: "v-3d", shape: "dimension", points: [{ x: 0, y: 0 }, { x: 1000, y: 0 }], dim: { kind: "aligned", offsetMm: 10 } })).toMatch(/needs the two model points it measures between: paper points would measure the picture/);
    expect(refusal(m, DIM(m, { kind: "linear", direction: "horizontal" }))).toMatch(/measures the true distance between two points in the model, one at a time/);
  });
});

describe("printing with the view", () => {
  test("the annotation prints wherever the view is placed, black on white, and survives re-placing at another scale", () => {
    let m = placed(annotated(), 48);
    const at48 = printed(m);
    expect(at48.texts).toContain(`40'-0"`);
    expect(at48.notes).toContain("n-1");
    expect(at48.leaders.length).toBeGreaterThan(0);
    // Nothing the annotation drew carries a colour: paper stays black on white.
    for (const p of [...at48.dimLines, ...at48.leaders]) expect((p as { color?: string }).color).toBeUndefined();

    // The dimension line's ends sit where the trunk's ends print, offset 10 mm on paper.
    const vp = m.elements["vp-1"];
    if (!vp || vp.kind !== "viewport") throw new Error("no viewport");
    const frame = frameForViewport(m, vp, view(m));
    const long = [...at48.dimLines].sort((p, q) => Math.hypot(q.b.x - q.a.x, q.b.y - q.a.y) - Math.hypot(p.b.x - p.a.x, p.b.y - p.a.y))[0]!;
    const [a, b] = [onTrunk(m, LENGTH[0]!.point), onTrunk(m, LENGTH[1]!.point)];
    expect(Math.hypot(long.b.x - long.a.x, long.b.y - long.a.y)).toBeCloseTo(Math.hypot(b.x - a.x, b.y - a.y) / frame.scale, 3);

    // Take it off the sheet and put it back at half the size, somewhere else.
    m = commit(m, { type: "remove_viewport", viewportId: "vp-1" });
    expect(item(m, "t-1").ownerId).toBe("v-3d");
    m = commit(m, { type: "place_viewport", viewportId: "vp-2", sheetId: "s-1", viewId: "v-3d", center: { x: 250, y: 200 }, scale: 96 });
    const at96 = printed(m);
    expect(at96.texts).toContain(`40'-0"`);
    expect(at96.notes).toContain("n-1");
    const long96 = [...at96.dimLines].sort((p, q) => Math.hypot(q.b.x - q.a.x, q.b.y - q.a.y) - Math.hypot(p.b.x - p.a.x, p.b.y - p.a.y))[0]!;
    // Half the scale: the dimension line is half as long on paper, the words the same.
    expect(Math.hypot(long96.b.x - long96.a.x, long96.b.y - long96.a.y)).toBeCloseTo(Math.hypot(long.b.x - long.a.x, long.b.y - long.a.y) / 2, 3);
    const tagSize = (scene: typeof at48.scene) => scene.primitives.find((p): p is Extract<Primitive, { kind: "text" }> => p.kind === "text" && p.text === `40'-0"`)?.size;
    expect(tagSize(at96.scene)).toBe(tagSize(at48.scene));
  });

  test("the note's leader ends on the model point it is tied to, wherever that is now", () => {
    const m = placed(annotated(), 48);
    const vp = m.elements["vp-1"];
    if (!vp || vp.kind !== "viewport") throw new Error("no viewport");
    const frame = frameForViewport(m, vp, view(m));
    const target = onTrunk(m, { x: 0.25, y: 0.5, z: 1 });
    const { leaders } = printed(m);
    const ends = leaders.flatMap((p) => (p.kind === "line" ? [p.a, p.b] : []));
    // Paper distance from each end to where the tied point prints; one of them is on it.
    const paper = { x: frame.center.x + (target.x - frame.modelCenter.x) / frame.scale, y: frame.center.y - (target.y - frame.modelCenter.y) / frame.scale };
    expect(Math.min(...ends.map((e) => Math.hypot(e.x - paper.x, e.y - paper.y)))).toBeLessThan(0.01);
  });

  test("text placed outside the view's window is left off: the view prints nothing beyond its viewport", () => {
    let m = annotated();
    // The window is the crop box seen from the camera; 9 m above the target is past its top edge.
    m = commit(m, { type: "create_text_note", itemId: "n-out", ownerId: "v-3d", at: { x: 0, y: 9000 }, width: 30, paragraphs: [{ runs: [{ text: "OFF THE VIEW" }] }] });
    expect(printed(placed(m, 48)).notes).toEqual(["n-1"]);
  });

  test("hidden with its element, and gone with it, and said so", () => {
    let m = placed(annotated(), 48);
    const shows = (hidden: readonly string[]) => (el: { id: string }) => !hidden.includes(el.id);
    expect(annotation3dState(m, view(m), item(m, "t-1"), shows([])).state).toBe("ok");

    // Hidden in the view: its tag, note and dimension leave the print.
    m = commit(m, { type: "set_view_properties", viewId: "v-3d", props: { hiddenElementIds: [TRUNK] } });
    const hidden = printed(m);
    expect(hidden.texts).not.toContain(`40'-0"`);
    expect(hidden.notes).not.toContain("n-1");
    expect(annotation3dState(m, view(m), item(m, "d-1"), shows([TRUNK]))).toEqual({ state: "hidden", elementIds: [TRUNK] });

    // Shown again they come back.
    m = commit(m, { type: "set_view_properties", viewId: "v-3d", props: { hiddenElementIds: [] } });
    expect(printed(m).texts).toContain(`40'-0"`);

    // A wall, noted and dimensioned, then deleted: both are orphaned and leave the print.
    m = commit(m, { type: "create_elements", idPrefix: "w", kind: "wall", levelId: "lvl-1", points: [{ x: 5 * FT, y: 6 * FT }, { x: 15 * FT, y: 6 * FT }], size: { thicknessMm: 200, heightMm: 3000 } });
    const wall = Object.values(m.elements).find((el) => el.kind === "wall")?.id;
    if (!wall) throw new Error("no wall");
    const ends = [
      { elementId: wall, point: { x: 0, y: 0.5, z: 1 } },
      { elementId: wall, point: { x: 1, y: 0.5, z: 1 } },
    ];
    m = commit(m, { type: "create_text_note", itemId: "n-w", ownerId: "v-3d", at: { x: 0, y: 4500 }, width: 30, paragraphs: [{ runs: [{ text: "NEW WALL" }] }], leaders: [{ to: { x: 0, y: 0 }, anchor: { elementId: wall, point: { x: 0.5, y: 0.5, z: 1 } } }] });
    m = commit(m, { type: "add_drawing_item", itemId: "d-w", ownerId: "v-3d", shape: "dimension", points: [{ x: 0, y: 0 }, { x: 1000, y: 0 }], dim: { kind: "aligned", offsetMm: 8, anchors3d: ends } });
    expect(dimensionLabels(m, view(m), item(m, "d-w"))).toEqual([`10'-0"`]);
    expect(printed(m).notes).toContain("n-w");
    expect(printed(m).texts).toContain(`10'-0"`);
    m = commit(m, { type: "delete_elements", ids: [wall], policy: "refuse" });
    const gone = printed(m);
    expect(gone.texts).not.toContain(`10'-0"`);
    expect(gone.notes).not.toContain("n-w");
    expect(gone.notes).toContain("n-1");
    expect(annotation3dState(m, view(m), item(m, "n-w"), shows([]))).toEqual({ state: "orphaned", elementIds: [wall] });
    expect(annotation3dState(m, view(m), item(m, "d-w"), shows([]))).toEqual({ state: "orphaned", elementIds: [wall] });
  });
});

describe("what the camera sees of a body", () => {
  /** A 10 ft wall with a 4 ft wall of the same height 2 ft in front of its middle, seen from the south-west and above. */
  function twoWalls() {
    let m = lock(base());
    const wall = (idPrefix: string, x0: number, x1: number, y: number) => {
      m = commit(m, { type: "create_elements", idPrefix, kind: "wall", levelId: "lvl-1", points: [{ x: x0 * FT, y: y * FT }, { x: x1 * FT, y: y * FT }], size: { thicknessMm: 200, heightMm: 3000 } });
    };
    wall("back", 5, 15, 6);
    wall("front", 8, 12, 4);
    const at = (y: number) => {
      const el = Object.values(m.elements).find((e) => e.kind === "wall" && "start" in e && Math.abs(e.start.y - y * FT) < 1);
      const body = el ? bodyInView(m, view(m), el.id) : null;
      if (!body) throw new Error("no wall body");
      return body;
    };
    return { m, back: at(6), front: at(4) };
  }

  test("a place behind another body is hidden; with nothing in front of it, it is seen", () => {
    const { m, back, front } = twoWalls();
    // The middle of the back wall's south face, half way up: the front wall stands across the line of sight.
    const middle = pointInView3d(view(m), { x: 10 * FT, y: 6 * FT - 100, z: 1500 })!;
    expect(bodySeenAt(view(m), back, middle, [front])).toBe(false);
    expect(bodySeenAt(view(m), back, middle, [])).toBe(true);
    // Its top is above the front wall's, so the camera, looking down, sees it.
    const top = pointInView3d(view(m), { x: 10 * FT, y: 6 * FT, z: 3000 })!;
    expect(bodySeenAt(view(m), back, top, [front])).toBe(true);
  });

  test("the places a leader may land on leave out the hidden middle and keep the open ends and the top", () => {
    const { m, back, front } = twoWalls();
    const seen = seenBodyPoints(view(m), back, [front]).map((s) => s.point);
    // The south face is the box's y = 0 side; x runs along the wall, z up.
    expect(seen).not.toContainEqual({ x: 0.5, y: 0, z: 0.5 });
    expect(seen).toContainEqual({ x: 0.25, y: 0, z: 0.75 });
    expect(seen).toContainEqual({ x: 0.5, y: 0.5, z: 1 });
    // Nothing in front: every sample on the three faces turned to the camera.
    expect(seenBodyPoints(view(m), back, [])).toHaveLength(27);
  });
});

describe("a dimension along a body's edge", () => {
  test("is offset away from the body, reads the true length, and its text runs along the slanted line", () => {
    let m = lock(base());
    const edge = bodyEdgeDimension(m, view(m), TRUNK, "length", 12);
    if (!edge) throw new Error("no edge");
    expect(Math.abs(edge.offsetMm)).toBe(12);
    m = commit(m, { type: "add_drawing_item", itemId: "d-1", ownerId: "v-3d", shape: "dimension", points: edge.points, dim: { kind: "aligned", offsetMm: edge.offsetMm, anchors3d: edge.anchors3d } });
    expect(dimensionLabels(m, view(m), item(m, "d-1"))).toEqual([`40'-0"`]);
    m = placed(m, 48);
    const { scene, dimLines } = printed(m);
    const text = scene.primitives.find((p): p is Extract<Primitive, { kind: "text" }> => p.kind === "text" && p.text === `40'-0"`);
    // From the south-west an east-west edge climbs to the right on paper: the text turns with it, read from the bottom.
    expect(text?.rotate).toBeLessThan(-5);
    expect(text?.rotate).toBeGreaterThan(-85);
    // The dimension line is farther from the body's centre than the edge it measures.
    const centre = pointInView3d(view(m), { x: 20 * FT, y: 0, z: 9 * FT })!;
    const vp = m.elements["vp-1"];
    if (!vp || vp.kind !== "viewport") throw new Error("no viewport");
    const frame = frameForViewport(m, vp, view(m));
    const paper = (q: { x: number; y: number }) => ({ x: frame.center.x + (q.x - frame.modelCenter.x) / frame.scale, y: frame.center.y - (q.y - frame.modelCenter.y) / frame.scale });
    const far = (q: { x: number; y: number }) => Math.hypot(q.x - paper(centre).x, q.y - paper(centre).y);
    const line = dimLines.reduce((a, b) => (Math.hypot(a.b.x - a.a.x, a.b.y - a.a.y) > Math.hypot(b.b.x - b.a.x, b.b.y - b.a.y) ? a : b));
    const mid = (a: { x: number; y: number }, b: { x: number; y: number }) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
    expect(far(mid(line.a, line.b))).toBeGreaterThan(far(mid(paper(edge.points[0]), paper(edge.points[1]))) + 10);
  });
});
