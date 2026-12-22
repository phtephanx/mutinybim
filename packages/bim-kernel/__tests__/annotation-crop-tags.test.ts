/**
 * @jest-environment node
 *
 * Verifies annotation-crop clipping on cropped plan views:
 * 1. When `annotationCrop: true` is active with `annotationCropOffsetMm`, a boxed tag with leader
 *    inside the annotation crop margin keeps its text, box outline, and leader lines unclipped
 *    (no `clipId` shearing at the model crop boundary), while model linework stays clipped.
 * 2. Tags outside `annotationCropOffsetMm` are omitted when `annotationCrop: true`.
 * 3. When `annotationCrop: false`, explicit tags and notes outside the model crop box are not
 *    cropped away and keep their boxes/leaders unclipped.
 */
import {
  DEFAULT_SETTINGS,
  buildSheetSceneFor,
  explainPlanVisibility,
  planCommit,
  type Command,
  type CommandRequest,
  type ModelState,
} from "../src";

const FT = 304.8;

let seq = 0;
function commit(head: ModelState, command: Command): ModelState {
  seq += 1;
  const req: CommandRequest = {
    idempotencyKey: `annot-crop-${seq}-key`,
    baseRevision: head.revision,
    actor: { id: "a", name: "Agent", kind: "agent" },
    command,
  };
  const d = planCommit(head, [], req, () => "2026-12-09T00:00:00.000Z");
  if (!d.ok) throw new Error(`${command.type} refused: ${d.error.message}`);
  return d.model;
}

function seedModel(): ModelState {
  let m: ModelState = {
    modelId: "annot-crop-test",
    revision: 0 as ModelState["revision"],
    elements: {},
    connections: [],
    settings: DEFAULT_SETTINGS,
  };
  m = commit(m, { type: "create_level", levelId: "lvl-1", name: "Level 1", elevationMm: 0 });
  m = commit(m, {
    type: "save_part_types",
    types: [
      {
        typeId: "pt-eq",
        definition: {
          familyName: "Equipment",
          typeName: "Unit",
          category: "mechanical_equipment",
          typeParams: [],
          typeValues: {},
          instanceParams: [],
          tagFields: [],
          source: { kind: "builtin", libraryVersion: "1" },
          connectors: [],
          geometry: [{ kind: "box", center: [0, 0, 1200], size: [600, 600, 600] }],
          symbol: [{ kind: "rect", center: [0, 0], size: [600, 600] }],
        },
      },
    ],
  });
  // Place equipment inside crop [0..10 ft, 0..10 ft] and another straddling the crop edge so clipRegions is emitted.
  m = commit(m, {
    type: "place_part",
    partId: "eq-edge",
    typeId: "pt-eq",
    levelId: "lvl-1",
    position: { x: 10 * FT, y: 2 * FT },
    offsetMm: 0,
    mark: "EQ-EDGE",
  });
  m = commit(m, {
    type: "place_part",
    partId: "eq-1",
    typeId: "pt-eq",
    levelId: "lvl-1",
    position: { x: 8 * FT, y: 5 * FT },
    offsetMm: 0,
    mark: "EQ-1",
  });
  m = commit(m, {
    type: "create_tag_style",
    styleId: "ts-box",
    name: "Boxed Mark",
    lines: ["{mark}"],
    box: "box",
  });
  m = commit(m, {
    type: "create_view",
    viewId: "v-plan",
    name: "Plan",
    viewType: "floor_plan",
    crop: { min: { x: 0, y: 0 }, max: { x: 10 * FT, y: 10 * FT } },
    props: {
      level: "Level 1",
      scale: 48,
      cropView: true,
      annotationCrop: true,
      annotationCropOffsetMm: 15,
      cropPolygon: [
        { x: 0, y: 0 },
        { x: 10 * FT, y: 0 },
        { x: 10 * FT, y: 10 * FT },
        { x: 0, y: 10 * FT },
      ],
    },
  });
  m = commit(m, { type: "create_sheet", sheetId: "s-1", number: "M-101", name: "PLAN" });
  m = commit(m, {
    type: "place_viewport",
    viewportId: "vp-1",
    sheetId: "s-1",
    viewId: "v-plan",
    center: { x: 300, y: 200 },
    scale: 48,
  });
  return m;
}

describe("annotation-crop clipping on cropped plan views", () => {
  it("keeps boxed tag borders and leaders unclipped inside annotationCropOffsetMm while clipping model geometry", () => {
    let m = seedModel();
    // At scale 48, 10 mm on paper = 480 mm in model space (inside 15 mm annotation crop margin past x = 10 ft).
    m = commit(m, {
      type: "add_drawing_item",
      itemId: "tag-in-margin",
      ownerId: "v-plan",
      shape: "tag",
      points: [{ x: 10 * FT + 480, y: 5 * FT }],
      tag: { elementId: "eq-1", template: "fields", leader: true, styleId: "ts-box" },
    });
    // At scale 48, 30 mm on paper = 1440 mm in model space (outside 15 mm annotation crop margin).
    m = commit(m, {
      type: "add_drawing_item",
      itemId: "tag-far-out",
      ownerId: "v-plan",
      shape: "tag",
      points: [{ x: 10 * FT + 1440, y: 8 * FT }],
      tag: { elementId: "eq-1", template: "fields", leader: true, styleId: "ts-box" },
    });

    const scene = buildSheetSceneFor(m, "s-1", { projectName: "Test" });
    expect(scene.clipRegions && Object.keys(scene.clipRegions).length).toBeGreaterThan(0);

    // Model linework (wall) has clipId applied.
    const clippedLines = scene.primitives.filter((p) => p.kind === "line" && p.clipId !== undefined);
    expect(clippedLines.length).toBeGreaterThan(0);

    // Exactly one EQ-1 tag text appears (the one inside the 15 mm annotation margin; the far-out tag was cropped).
    const tagTexts = scene.primitives.filter((p) => p.kind === "text" && p.text === "EQ-1");
    expect(tagTexts.length).toBe(1);
    expect(tagTexts[0]!.clipId).toBeUndefined();

    const report = explainPlanVisibility(m, "v-plan")!;
    expect(report.tags.find(t => t.itemId === "tag-in-margin")).toMatchObject({ hostDrawn: true, drawn: true });
    expect(report.tags.find(t => t.itemId === "tag-far-out")).toMatchObject({ hostDrawn: true, drawn: false });
    expect(report.findings.some(f => f.code === "tags_on_hidden_elements")).toBe(false);

    // The boxed tag's outline lines and leader sit past the model crop right edge and have NO clipId.
    const vpClip = Object.values(scene.clipRegions!)[0]!;
    const unclippedMarginLines = scene.primitives.filter(
      (p) => p.kind === "line" && p.clipId === undefined && (p.a.x > vpClip.max.x || p.b.x > vpClip.max.x),
    );
    expect(unclippedMarginLines.length).toBeGreaterThanOrEqual(4);
  });

  it("keeps the tag independent of a cropped-out host and honors the placed tag switch", () => {
    let m = commit(seedModel(), {
      type: "place_part",
      partId: "eq-out",
      typeId: "pt-eq",
      levelId: "lvl-1",
      position: { x: 20 * FT, y: 5 * FT },
      offsetMm: 0,
      mark: "EQ-OUT",
    });
    m = commit(m, {
      type: "add_drawing_item",
      itemId: "tag-in",
      ownerId: "v-plan",
      shape: "tag",
      points: [{ x: 2 * FT, y: 5 * FT }],
      tag: { elementId: "eq-out", template: "fields", leader: false, styleId: "ts-box" },
    });
    const printed = (state: ModelState) => buildSheetSceneFor(state, "s-1", { projectName: "Test" }).primitives
      .filter(p => p.kind === "text" && p.text === "EQ-OUT").length;
    expect(printed(m)).toBe(1);
    expect(explainPlanVisibility(m, "v-plan")!.tags[0]).toMatchObject({ hostDrawn: false, drawn: true });
    const hidden = commit(m, { type: "set_view_properties", viewId: "v-plan", props: { hiddenCategories: ["explicit_tags"] } });
    expect(printed(hidden)).toBe(0);
    expect(explainPlanVisibility(hidden, "v-plan")!.tags[0]).toMatchObject({ hostDrawn: false, drawn: false });
  });

  it("does not crop explicit tags when annotationCrop is explicitly false", () => {
    let m = seedModel();
    m = commit(m, {
      type: "set_view_properties",
      viewId: "v-plan",
      props: { annotationCrop: false },
    });
    m = commit(m, {
      type: "add_drawing_item",
      itemId: "tag-far-out",
      ownerId: "v-plan",
      shape: "tag",
      points: [{ x: 10 * FT + 1440, y: 8 * FT }],
      tag: { elementId: "eq-1", template: "fields", leader: true, styleId: "ts-box" },
    });

    const scene = buildSheetSceneFor(m, "s-1", { projectName: "Test" });
    const tagTexts = scene.primitives.filter((p) => p.kind === "text" && p.text === "EQ-1");
    expect(tagTexts.length).toBe(1);
    expect(explainPlanVisibility(m, "v-plan")!.tags[0]).toMatchObject({ hostDrawn: true, drawn: true });
    expect(tagTexts[0]!.clipId).toBeUndefined();
  });
});
