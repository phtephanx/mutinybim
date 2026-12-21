/**
 * @jest-environment node
 *
 * Comprehensive tests for the shared `SheetTableGraphics` contract across all
 * four sheet table families:
 * 1. Keynotes (Plan Reference Notes) structured vector table rendering
 * 2. Schedules (V1, V2 list, and Form schedules) with full backwards-compatibility
 * 3. Live Legends with `graphics` overrides and legacy field preservation
 * 4. Structured calc/tabular blocks (`renderStructuredTablePrimitives` & `expandStructuredTableBlocks`)
 * 5. Command schema validation (`add_field_block`, `edit_field_block`, `create_view`, `set_view_properties`)
 */
import "../../bim-calc/src";
import {
  asElementId,
  asRevision,
  buildSheetSceneFor,
  builtinFormTemplate,
  cleanSheetTableGraphics,
  commandSchema,
  DEFAULT_SETTINGS,
  drawFormTable,
  drawScheduleTable,
  layoutScheduleTable,
  executeCommand,
  expandStructuredTableBlocks,
  fieldBlockTextBlock,
  formTable,
  parseStructuredBlockTable,
  renderKeynotesBlockPrimitives,
  renderLegendBlockPrimitives,
  renderStructuredTablePrimitives,
  sceneToSvg,
  scheduleTable,
  scheduleV2Paper,
  type Command,
  type DrawingItem,
  type FormScheduleDefinition,
  type KeynoteBadgeShape,
  type KeynotesTableSpec,
  type LegendTableSpec,
  type ModelState,
  type PartTypeDefinition,
  type Primitive,
  type ScheduleDefinition,
  type ScheduleDefinitionV2,
  type SheetTableGraphics,
} from "../src";
import { referenceBuilding } from "./fixtures/electrical-building";

function makeEmptyModel(modelId: string): ModelState {
  return { modelId, revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
}

function run(model: ModelState, ...cmds: Array<Record<string, unknown> & { type: string }>): ModelState {
  let cur = model;
  for (const raw of cmds) {
    const res = executeCommand(cur, commandSchema.parse(raw) as Command);
    if (!res.ok) throw new Error(`Command ${raw.type} failed: ${res.error.message}`);
    cur = { ...res.model, revision: asRevision(cur.revision + 1) };
  }
  return cur;
}

function makePartTypeDef(overrides: Partial<PartTypeDefinition> & { familyName: string; typeName: string }): PartTypeDefinition {
  return {
    category: "mechanical_equipment",
    typeParams: [{ name: "type_mark", label: "Type Mark", kind: "text" }],
    instanceParams: [],
    typeValues: {},
    tagFields: [],
    source: { kind: "builtin", libraryVersion: "1.0.0" },
    geometry: [{ kind: "box", center: [0, 0, 400], size: [600, 600, 800] }],
    symbol: [
      { kind: "rect", center: [0, 0], size: [600, 600], pen: "medium", fill: "mask" },
      { kind: "line", from: [-300, -300], to: [300, 300], pen: "thin" },
    ],
    connectors: [],
    ...overrides,
  };
}

function hasOuterRect(prims: readonly Primitive[], w: number, h: number, noteId?: string): boolean {
  return prims.some(
    (p) =>
      p.kind === "rect" &&
      (noteId === undefined || p.noteId === noteId) &&
      Math.abs(p.size.x - w) < 0.2 &&
      Math.abs(p.size.y - h) < 0.2,
  );
}

function findText(prims: readonly Primitive[], text: string): Extract<Primitive, { kind: "text" }> | undefined {
  return prims.find((p): p is Extract<Primitive, { kind: "text" }> => p.kind === "text" && p.text === text);
}

const SAMPLE_KEYNOTE_TABLE = {
  id: "test:keynote_table:mech",
  revision: 1,
  name: "Mechanical Plan Reference Notes",
  keynotes: [
    { key: "M1", text: "Provide manual balancing damper at branch takeoff; balance diffuser to scheduled CFM.", group: "Air Distribution" },
    { key: "M2", text: "Center return grille in ceiling tile grid and coordinate with reflected ceiling plan.", group: "Air Distribution" },
    { key: "M3", text: "Mount rooftop unit on 14 in. insulated curb with vibration isolation rails and condensate trap.", group: "Equipment" },
    { key: "M4", text: "Seal all ductwork transverse joints and seams per SMACNA Class A pressure rating.", group: "Equipment" },
    { key: "M9", text: "Unused keynote that must never appear on sheet M-101.", group: "Unused" },
  ],
};

function makeKeynoteModel(): ModelState {
  let m = makeEmptyModel("m-keynotes-graphics");
  m = run(
    m,
    { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 },
    {
      type: "save_part_types",
      label: "Test HVAC types",
      types: [
        { typeId: "test:diffuser@1", definition: makePartTypeDef({ familyName: "Supply Diffuser", typeName: "24x24 Diffuser", category: "air_terminal" }) },
        { typeId: "test:rtu@1", definition: makePartTypeDef({ familyName: "Rooftop Unit", typeName: "10 Ton RTU", category: "mechanical_equipment" }) },
      ],
    },
    { type: "place_part", partId: "p1", typeId: "test:diffuser@1", levelId: "L1", position: { x: 2000, y: 2000 }, mark: "SD-1", values: { keynote: "M1" } },
    { type: "place_part", partId: "p2", typeId: "test:diffuser@1", levelId: "L1", position: { x: 4000, y: 2000 }, mark: "RG-1", values: { keynote: "M2" } },
    { type: "place_part", partId: "p3", typeId: "test:rtu@1", levelId: "L1", position: { x: 6000, y: 2000 }, mark: "RTU-1", values: { keynote: "M3" } },
    { type: "place_part", partId: "p4", typeId: "test:rtu@1", levelId: "L1", position: { x: 8000, y: 2000 }, mark: "RTU-2", values: { keynote: "M4" } },
    { type: "create_view", viewId: "v1", name: "L1 Mechanical Plan", viewType: "floor_plan", crop: { min: { x: 0, y: 0 }, max: { x: 10000, y: 6000 } }, props: { level: "Level 1", scale: 48 } },
    { type: "create_sheet", sheetId: "s1", number: "M-101", name: "MECHANICAL PLAN" },
    { type: "place_viewport", viewportId: "vp1", sheetId: "s1", viewId: "v1", center: { x: 220, y: 200 } },
  );
  return m;
}

describe("SheetTableGraphics: Keynotes structured table rendering", () => {
  it("renders bordered table via buildSheetSceneFor & sceneToSvg with itemBounds and excludes unused keys", () => {
    const m = run(makeKeynoteModel(), {
      type: "add_field_block",
      itemId: "kn1",
      sheetId: "s1",
      at: { x: 460, y: 80 },
      textSize: 2.0,
      block: {
        template: "PLAN REFERENCE NOTES (KEYNOTES)",
        title: "PLAN REFERENCE NOTES (KEYNOTES)",
        table: {
          kind: "keynotes",
          sheetId: "s1",
          keyBadge: "box",
          showGroups: true,
          showColumnHeaders: true,
          graphics: {
            border: "box",
            rowDivider: "hairline",
            columnDivider: "hairline",
            headerFill: "light",
            zebraStripe: true,
            titleAlign: "left",
            maxWidthMm: 165,
          },
          table: SAMPLE_KEYNOTE_TABLE,
        },
      },
    });

    const scene = buildSheetSceneFor(m, "s1", { projectName: "Graphics Test" });
    const bounds = scene.itemBounds?.["kn1"];
    expect(bounds).toBeDefined();
    expect(bounds!.x).toBe(460);
    expect(bounds!.y).toBe(80);
    expect(bounds!.w).toBeCloseTo(165, 1);
    expect(bounds!.h).toBeGreaterThan(35);

    const knPrims = scene.primitives.filter((p) => p.noteId === "kn1");
    expect(hasOuterRect(knPrims, bounds!.w, bounds!.h, "kn1")).toBe(true);

    const texts = knPrims.filter((p): p is Extract<Primitive, { kind: "text" }> => p.kind === "text");
    expect(texts.some((t) => t.text === "PLAN REFERENCE NOTES (KEYNOTES)" && t.anchor === "start")).toBe(true);
    expect(texts.some((t) => t.text === "KEY")).toBe(true);
    expect(texts.some((t) => t.text === "DESCRIPTION")).toBe(true);
    expect(texts.some((t) => t.text === "AIR DISTRIBUTION")).toBe(true);
    expect(texts.some((t) => t.text === "EQUIPMENT")).toBe(true);
    expect(texts.some((t) => t.text === "M1")).toBe(true);
    expect(texts.some((t) => t.text === "M4")).toBe(true);
    expect(texts.some((t) => t.text === "M9")).toBe(false);

    // Light header fills (0.9 title, 0.95 column header) and zebra fills (0.975)
    const fills = knPrims.filter((p): p is Extract<Primitive, { kind: "fill" }> => p.kind === "fill");
    expect(fills.some((f) => f.grey === 0.9)).toBe(true);
    expect(fills.some((f) => f.grey === 0.95)).toBe(true);
    expect(fills.some((f) => f.grey === 0.975)).toBe(true);

    const svg = sceneToSvg(scene);
    expect(svg).toContain("<svg");
    expect(svg).toContain("PLAN REFERENCE NOTES (KEYNOTES)");
    expect(svg).toContain("Provide manual balancing damper");
    expect(svg).not.toContain("Unused keynote");
  });

  it("supports all border modes (box, header_only, none)", () => {
    const base = makeKeynoteModel();
    const renderBorder = (border: SheetTableGraphics["border"], rowDivider: SheetTableGraphics["rowDivider"] = "hairline") => {
      const m = run(base, {
        type: "add_field_block",
        itemId: "kn1",
        sheetId: "s1",
        at: { x: 460, y: 80 },
        block: {
          template: "KEYNOTES",
          title: "KEYNOTES",
          table: {
            kind: "keynotes",
            sheetId: "s1",
            keyBadge: "plain",
            graphics: { border, rowDivider, maxWidthMm: 150 },
            table: SAMPLE_KEYNOTE_TABLE,
          },
        },
      });
      const scene = buildSheetSceneFor(m, "s1", { projectName: "Test" });
      const prims = scene.primitives.filter((p) => p.noteId === "kn1");
      const box = scene.itemBounds!["kn1"]!;
      return { prims, box };
    };

    const boxed = renderBorder("box");
    expect(hasOuterRect(boxed.prims, boxed.box.w, boxed.box.h, "kn1")).toBe(true);

    const hdrOnly = renderBorder("header_only");
    expect(hdrOnly.prims.filter((p) => p.kind === "rect")).toHaveLength(0);
    const mediumHoriz = hdrOnly.prims.filter(
      (p) => p.kind === "line" && p.pen === "medium" && Math.abs(p.a.y - p.b.y) < 0.01 && Math.abs(p.b.x - p.a.x - hdrOnly.box.w) < 0.2,
    );
    expect(mediumHoriz.length).toBeGreaterThanOrEqual(2);

    const borderless = renderBorder("none", "none");
    expect(borderless.prims.filter((p) => p.kind === "rect")).toHaveLength(0);
    const anyHoriz = borderless.prims.filter((p) => p.kind === "line" && Math.abs(p.a.y - p.b.y) < 0.01);
    expect(anyHoriz).toHaveLength(0);
  });

  it("renders all four keyBadge shapes (box, hex, circle, plain)", () => {
    const base = makeKeynoteModel();
    const renderBadge = (keyBadge: KeynoteBadgeShape) => {
      const m = run(base, {
        type: "add_field_block",
        itemId: "kn1",
        sheetId: "s1",
        at: { x: 460, y: 80 },
        block: {
          template: "KEYNOTES",
          title: "KEYNOTES",
          table: {
            kind: "keynotes",
            sheetId: "s1",
            keyBadge,
            graphics: { border: "none", rowDivider: "none", columnDivider: "none", maxWidthMm: 160 },
            table: SAMPLE_KEYNOTE_TABLE,
          },
        },
      });
      const scene = buildSheetSceneFor(m, "s1", { projectName: "Test" });
      return scene.primitives.filter((p) => p.noteId === "kn1");
    };

    const boxPrims = renderBadge("box");
    expect(boxPrims.filter((p) => p.kind === "rect")).toHaveLength(4);
    expect(boxPrims.filter((p) => p.kind === "circle")).toHaveLength(0);

    const circlePrims = renderBadge("circle");
    expect(circlePrims.filter((p) => p.kind === "circle")).toHaveLength(4);
    expect(circlePrims.filter((p) => p.kind === "rect")).toHaveLength(0);

    const hexPrims = renderBadge("hex");
    // 6 polygon edges per badge × 4 keynote items = 24 thin lines
    expect(hexPrims.filter((p) => p.kind === "line" && p.pen === "thin")).toHaveLength(24);
    expect(hexPrims.filter((p) => p.kind === "rect")).toHaveLength(0);

    const plainPrims = renderBadge("plain");
    expect(plainPrims.filter((p) => p.kind === "rect")).toHaveLength(0);
    expect(plainPrims.filter((p) => p.kind === "circle")).toHaveLength(0);
    expect(plainPrims.filter((p) => p.kind === "line")).toHaveLength(0);
    expect(plainPrims.filter((p) => p.kind === "text" && ["M1", "M2", "M3", "M4"].includes(p.text))).toHaveLength(4);
  });

  it("toggles showColumnHeaders, showGroups, headerFill (none/light/solid), titleAlign, 2-column layout, and word wrapping", () => {
    const m = makeKeynoteModel();
    const item: DrawingItem = {
      version: 0,
      authoredRev: {},
      id: asElementId("kn-direct"),
      kind: "drawing_item",
      ownerId: asElementId("s1"),
      shape: "field_block",
      points: [{ x: 40, y: 40 }],
      textSize: 2.0,
      block: { template: "PLAN NOTES", title: "PLAN NOTES" },
    };
    const makeSpec = (over: Partial<KeynotesTableSpec>): KeynotesTableSpec => ({
      kind: "keynotes",
      sheetId: asElementId("s1"),
      table: SAMPLE_KEYNOTE_TABLE,
      ...over,
    });

    // Toggle headers & groups off
    const minimal = renderKeynotesBlockPrimitives(m, item, makeSpec({ showColumnHeaders: false, showGroups: false, graphics: { headerFill: "none", titleAlign: "center" } }));
    const minTexts = minimal.primitives.filter((p): p is Extract<Primitive, { kind: "text" }> => p.kind === "text");
    expect(minTexts.some((t) => t.text === "KEY" || t.text === "DESCRIPTION")).toBe(false);
    expect(minTexts.some((t) => t.text === "AIR DISTRIBUTION" || t.text === "EQUIPMENT")).toBe(false);
    expect(minTexts.find((t) => t.text === "PLAN NOTES")?.anchor).toBe("middle");
    // headerFill: "none" => only white backing card fill (grey === 1)
    expect(minimal.primitives.filter((p) => p.kind === "fill" && p.grey < 1)).toHaveLength(0);

    // Solid header fill
    const solid = renderKeynotesBlockPrimitives(m, item, makeSpec({ graphics: { headerFill: "solid", zebraStripe: false } }));
    const solidFills = solid.primitives.filter((p): p is Extract<Primitive, { kind: "fill" }> => p.kind === "fill");
    expect(solidFills.some((f) => f.grey === 0.8)).toBe(true);
    expect(solidFills.some((f) => f.grey === 0.87)).toBe(true);
    expect(solidFills.some((f) => f.grey === 0.975)).toBe(false);

    // 2-column layout emits two KEY / DESCRIPTION header pairs and a center divider
    const twoCol = renderKeynotesBlockPrimitives(m, item, makeSpec({ graphics: { columns: 2, maxWidthMm: 300 } }));
    expect(twoCol.widthMm).toBeCloseTo(300, 1);
    const twoColTexts = twoCol.primitives.filter((p): p is Extract<Primitive, { kind: "text" }> => p.kind === "text");
    expect(twoColTexts.filter((t) => t.text === "KEY")).toHaveLength(2);
    expect(twoColTexts.filter((t) => t.text === "DESCRIPTION")).toHaveLength(2);
    const centerDiv = twoCol.primitives.some(
      (p) => p.kind === "line" && Math.abs(p.a.x - (40 + 150)) < 0.2 && Math.abs(p.b.x - (40 + 150)) < 0.2 && p.b.y > p.a.y + 10,
    );
    expect(centerDiv).toBe(true);

    // Narrow maxWidthMm wraps long descriptions cleanly into more lines & taller box
    const narrow = renderKeynotesBlockPrimitives(m, item, makeSpec({ graphics: { maxWidthMm: 85 } }));
    const wide = renderKeynotesBlockPrimitives(m, item, makeSpec({ graphics: { maxWidthMm: 220 } }));
    expect(narrow.widthMm).toBeLessThanOrEqual(85.01);
    expect(narrow.heightMm).toBeGreaterThan(wide.heightMm);
    expect(narrow.primitives.filter((p) => p.kind === "text").length).toBeGreaterThan(
      wide.primitives.filter((p) => p.kind === "text").length,
    );
  });

  it("renders frozen snapshot text inside the structured keynote table layout", () => {
    const m = run(makeKeynoteModel(), {
      type: "add_field_block",
      itemId: "kn1",
      sheetId: "s1",
      at: { x: 460, y: 80 },
      block: {
        template: "KEYNOTES",
        title: "ISSUED KEYNOTES",
        table: {
          kind: "keynotes",
          sheetId: "s1",
          keyBadge: "circle",
          graphics: { border: "box", headerFill: "light", maxWidthMm: 160 },
          table: SAMPLE_KEYNOTE_TABLE,
        },
      },
    });

    const scene = buildSheetSceneFor(m, "s1", {
      projectName: "Snapshot Test",
      frozenBlocks: {
        kn1: {
          text: "AIR DISTRIBUTION\nM1  Frozen issued keynote wording for Rev 1.",
          unresolved: [],
          dependsOn: [],
        },
      },
    });
    const prims = scene.primitives.filter((p) => p.noteId === "kn1");
    expect(prims.filter((p) => p.kind === "circle")).toHaveLength(1);
    expect(scene.itemBounds?.["kn1"]).toBeDefined();
    const svg = sceneToSvg(scene);
    expect(svg).toContain("Frozen issued keynote wording for Rev 1.");
    expect(svg).not.toContain("Provide manual balancing damper");
  });
});

describe("SheetTableGraphics: Schedules (V1, V2 list, and Form) + backwards compatibility", () => {
  it.each(["box", "header_only", "none"] as const)("paints the %s schedule frame above every body tint", (border) => {
    const rows = [["North"], ["A"], ["B"], ["South"], ["C"], ["D"]];
    const table = layoutScheduleTable(
      {
        title: "Storage",
        headings: ["Bay"],
        rows,
        rowStyles: ["group", "item", "item", "group", "item", "item"],
        elementIds: rows.map(() => []),
      },
      { graphics: { border, zebraStripe: true, headerFill: "light" } },
    );
    const prims: Primitive[] = [];
    drawScheduleTable(prims, table, { x: 10, y: 20 });
    const fills = prims.filter((p) => p.kind === "fill");
    expect(fills).toHaveLength(6); // Title, heading, two group bands and two striped rows.
    const frame = prims.filter((p) => (p.kind === "rect" || p.kind === "line") && p.pen === "wide");
    expect(frame.map((p) => p.kind)).toEqual(border === "none" ? [] : border === "box" ? ["rect"] : ["line", "line"]);
    for (const stroke of frame) expect(prims.indexOf(stroke)).toBeGreaterThan(prims.indexOf(fills[fills.length - 1]!));
  });

  it("V1 schedule preserves exact defaults when graphics is omitted and honors all graphics overrides", () => {
    const m = makeKeynoteModel();
    const baseDef: ScheduleDefinition = {
      category: "mechanical_equipment",
      title: "MECHANICAL EQUIPMENT SCHEDULE",
      columns: [{ field: "mark" }, { field: "type_name" }, { field: "level" }],
    };

    const legacyTable = scheduleTable(m, baseDef);
    const legacyPrims: Primitive[] = [];
    drawScheduleTable(legacyPrims, legacyTable, { x: 20, y: 20 });
    expect(legacyPrims.filter((p) => p.kind === "fill")).toHaveLength(0);
    expect(findText(legacyPrims, "MECHANICAL EQUIPMENT SCHEDULE")?.anchor).toBe("middle");
    expect(legacyPrims.some((p) => p.kind === "rect" && p.pen === "wide")).toBe(true);

    const styledTable = scheduleTable(m, {
      ...baseDef,
      graphics: {
        border: "header_only",
        rowDivider: "solid",
        columnDivider: "none",
        headerFill: "solid",
        zebraStripe: true,
        titleAlign: "left",
        textSizeMm: 3.0,
        maxWidthMm: 95,
        cellPaddingMm: 3.2,
      },
    });
    expect(styledTable.textSize).toBe(3.0);
    expect(styledTable.size.x).toBeLessThanOrEqual(95.01);
    expect(styledTable.rowHeight).toBeGreaterThan(legacyTable.rowHeight);

    const styledPrims: Primitive[] = [];
    drawScheduleTable(styledPrims, styledTable, { x: 20, y: 20 });
    expect(styledPrims.filter((p) => p.kind === "rect")).toHaveLength(0);
    expect(findText(styledPrims, "MECHANICAL EQUIPMENT SCHEDULE")?.anchor).toBe("start");
    const fills = styledPrims.filter((p): p is Extract<Primitive, { kind: "fill" }> => p.kind === "fill");
    expect(fills.some((f) => f.grey === 0.8)).toBe(true);
    expect(fills.some((f) => f.grey === 0.87)).toBe(true);
    expect(fills.some((f) => f.grey === 0.975)).toBe(true);
    // columnDivider: "none" => no vertical lines at all
    const verticalLines = styledPrims.filter((p) => p.kind === "line" && Math.abs(p.a.x - p.b.x) < 0.01);
    expect(verticalLines).toHaveLength(0);
    // rowDivider: "solid" => body row dividers use medium pen (no thin lines)
    expect(styledPrims.some((p) => p.kind === "line" && p.pen === "thin")).toBe(false);
  });

  it("V2 list schedule honors display.graphics on paper and inside buildSheetSceneFor", () => {
    const baseDef: ScheduleDefinitionV2 = {
      name: "EQUIPMENT SCHEDULE V2",
      source: { kind: "classes", classes: ["mep.mechanical_equipment"], includeSubclasses: true },
      columns: [
        { id: "mark", kind: "field", path: "mark", heading: "MARK" },
        { id: "type_name", kind: "field", path: "type_name", heading: "TYPE" },
      ],
      filters: [],
      sort: [{ path: "mark", direction: "asc" }],
      groups: [],
      grandTotals: false,
      itemize: true,
      presentation: { kind: "list" },
      display: { textSizeMm: 2.4, emptyText: "NONE" },
    };

    const m = makeKeynoteModel();
    const legacyPaper = scheduleV2Paper(m, baseDef);
    expect(legacyPaper.kind).toBe("list");
    const legacyPrims: Primitive[] = [];
    if (legacyPaper.kind === "list") drawScheduleTable(legacyPrims, legacyPaper.table, { x: 10, y: 10 });
    expect(legacyPrims.filter((p) => p.kind === "fill")).toHaveLength(0);
    expect(findText(legacyPrims, "EQUIPMENT SCHEDULE V2")?.anchor).toBe("middle");

    const styledDef: ScheduleDefinitionV2 = {
      ...baseDef,
      display: {
        ...baseDef.display,
        graphics: {
          border: "box",
          rowDivider: "none",
          columnDivider: "solid",
          headerFill: "light",
          zebraStripe: true,
          titleAlign: "left",
        },
      },
    };
    const styledPaper = scheduleV2Paper(m, styledDef);
    expect(styledPaper.kind).toBe("list");
    const styledPrims: Primitive[] = [];
    if (styledPaper.kind === "list") drawScheduleTable(styledPrims, styledPaper.table, { x: 10, y: 10 });
    expect(findText(styledPrims, "EQUIPMENT SCHEDULE V2")?.anchor).toBe("start");
    expect(styledPrims.some((p) => p.kind === "fill" && p.grey === 0.9)).toBe(true);
    expect(styledPrims.some((p) => p.kind === "fill" && p.grey === 0.95)).toBe(true);
    expect(styledPrims.some((p) => p.kind === "fill" && p.grey === 0.975)).toBe(true);
    // columnDivider: "solid" emits medium vertical lines; rowDivider: "none" emits no thin row lines
    expect(styledPrims.some((p) => p.kind === "line" && p.pen === "medium" && Math.abs(p.a.x - p.b.x) < 0.01)).toBe(true);
    expect(styledPrims.some((p) => p.kind === "line" && p.pen === "thin")).toBe(false);

    // End-to-end sheet rendering via create_view + place_viewport
    const mSheet = run(
      m,
      { type: "create_view", viewId: "v-sched", name: "Equipment Schedule V2", viewType: "schedule", props: { scheduleV2: styledDef } },
      { type: "place_viewport", viewportId: "vp-sched", sheetId: "s1", viewId: "v-sched", center: { x: 520, y: 200 } },
    );
    const scene = buildSheetSceneFor(mSheet, "s1", { projectName: "Test" });
    expect(scene.primitives.some((p) => p.kind === "fill" && p.grey === 0.9)).toBe(true);
    expect(sceneToSvg(scene)).toContain("EQUIPMENT SCHEDULE V2");
  });

  it("Form schedule preserves legacy defaults when graphics is omitted and honors shared graphics overrides", () => {
    const b = referenceBuilding();
    const baseDef: FormScheduleDefinition = {
      kind: "panel",
      elementId: asElementId("l1"),
      template: builtinFormTemplate("panel"),
      rules: "nec-2023",
    };

    const legacyFt = formTable(b.head, baseDef);
    const legacyPrims: Primitive[] = [];
    drawFormTable(legacyPrims, legacyFt, { x: 20, y: 20 });
    expect(legacyPrims.filter((p) => p.kind === "fill")).toHaveLength(0);
    expect(findText(legacyPrims, "PANEL L1")?.anchor).toBe("middle");
    expect(legacyPrims.some((p) => p.kind === "rect" && p.pen === "wide")).toBe(true);

    const styledFt = formTable(b.head, {
      ...baseDef,
      graphics: {
        border: "header_only",
        rowDivider: "solid",
        columnDivider: "none",
        headerFill: "light",
        zebraStripe: true,
        titleAlign: "left",
        textSizeMm: 2.4,
        maxWidthMm: 160,
        cellPaddingMm: 2.5,
      },
    });
    expect(styledFt.textSize).toBe(2.4);
    expect(styledFt.size.x).toBeLessThanOrEqual(160.01);

    const styledPrims: Primitive[] = [];
    drawFormTable(styledPrims, styledFt, { x: 20, y: 20 });
    expect(styledPrims.filter((p) => p.kind === "rect")).toHaveLength(0);
    expect(findText(styledPrims, "PANEL L1")?.anchor).toBe("start");
    expect(styledPrims.some((p) => p.kind === "fill" && p.grey === 0.9)).toBe(true);
    expect(styledPrims.some((p) => p.kind === "fill" && p.grey === 0.95)).toBe(true);
    expect(styledPrims.some((p) => p.kind === "fill" && p.grey === 0.975)).toBe(true);
  });
});

describe("SheetTableGraphics: Legends", () => {
  function makeLegendModel(): ModelState {
    let m = makeEmptyModel("m-legend-graphics");
    m = run(
      m,
      { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 },
      {
        type: "save_part_types",
        label: "Legend Parts",
        types: [
          { typeId: "test:valve@1", definition: makePartTypeDef({ familyName: "Ball Valve", typeName: "2 in. Ball Valve", category: "plumbing_fixture" }) },
          { typeId: "test:pump@1", definition: makePartTypeDef({ familyName: "Circ Pump", typeName: "Inline Pump", category: "plumbing_fixture" }) },
        ],
      },
      { type: "place_part", partId: "pv1", typeId: "test:valve@1", levelId: "L1", position: { x: 1000, y: 1000 }, mark: "BV-1" },
      { type: "place_part", partId: "pp1", typeId: "test:pump@1", levelId: "L1", position: { x: 2000, y: 1000 }, mark: "P-1" },
      {
        type: "route_run",
        idPrefix: "cw",
        levelId: "L1",
        domain: "pipe",
        size: { shape: "pipe", nominalMm: 25, material: "copper" },
        elevationMm: 2500,
        system: { id: "sys-cw", kind: "domestic_cold_water", name: "Domestic Cold Water" },
        points: [{ x: 0, y: 0 }, { x: 4000, y: 0 }],
      },
      {
        type: "route_run",
        idPrefix: "hw",
        levelId: "L1",
        domain: "pipe",
        size: { shape: "pipe", nominalMm: 25, material: "copper" },
        elevationMm: 2500,
        system: { id: "sys-hw", kind: "domestic_hot_water", name: "Domestic Hot Water" },
        points: [{ x: 0, y: 1000 }, { x: 4000, y: 1000 }],
      },
      { type: "create_sheet", sheetId: "s1", number: "P-001", name: "PLUMBING LEGEND" },
    );
    return m;
  }

  it("honors graphics overrides while preserving legacy lineSeparator and columns", () => {
    const m = makeLegendModel();
    const item: DrawingItem = {
      version: 0,
      authoredRev: {},
      id: asElementId("leg-1"),
      kind: "drawing_item",
      ownerId: asElementId("s1"),
      shape: "field_block",
      points: [{ x: 40, y: 40 }],
      textSize: 1.9,
      block: { template: "PLUMBING LEGEND", title: "PLUMBING LEGEND" },
    };

    // Legacy spec without graphics: columns: 1 + lineSeparator: "solid"
    const legacySpec: LegendTableSpec = { kind: "legend", columns: 1, lineSeparator: "solid" };
    const legacy = renderLegendBlockPrimitives(m, item, legacySpec);
    expect(legacy.widthMm).toBeCloseTo(175, 1);
    expect(hasOuterRect(legacy.primitives, legacy.widthMm, legacy.heightMm, "leg-1")).toBe(true);
    expect(findText(legacy.primitives, "PLUMBING LEGEND")?.anchor).toBe("start");
    expect(legacy.primitives.some((p) => p.kind === "fill" && p.grey === 0.985)).toBe(true);

    // Graphics overrides: border: "none", headerFill: "solid", zebraStripe: false, titleAlign: "center", columns: 1 overrides legacy columns: 2
    const styledSpec: LegendTableSpec = {
      kind: "legend",
      columns: 2,
      graphics: {
        border: "none",
        headerFill: "solid",
        zebraStripe: false,
        titleAlign: "center",
        columns: 1,
        maxWidthMm: 150,
      },
    };
    const styled = renderLegendBlockPrimitives(m, item, styledSpec);
    expect(styled.widthMm).toBeCloseTo(150, 1);
    expect(hasOuterRect(styled.primitives, styled.widthMm, styled.heightMm, "leg-1")).toBe(false);
    expect(findText(styled.primitives, "PLUMBING LEGEND")?.anchor).toBe("middle");
    expect(styled.primitives.some((p) => p.kind === "fill" && p.grey === 0.8)).toBe(true);
    expect(styled.primitives.some((p) => p.kind === "fill" && p.grey === 0.87)).toBe(true);
    expect(styled.primitives.some((p) => p.kind === "fill" && p.grey === 0.985)).toBe(false);
  });
});

describe("SheetTableGraphics: Structured calc/tabular blocks", () => {
  const RAW_TABLE = [
    "Line | Value | Unit | How",
    "Supply pressure | 65 | psi | hydrant test",
    "Static loss | 12.4 | psi | elevation",
    "Friction loss | 8.6 | psi | Hazen-Williams",
    "Residual pressure | 44.0 | psi | supply - losses",
  ].join("\n");

  it("renderStructuredTablePrimitives honors border, dividers, headerFill, zebraStripe, titleAlign, and maxWidthMm", () => {
    const parsed = parseStructuredBlockTable(RAW_TABLE, "WATER PRESSURE CALCULATION")!;
    expect(parsed).not.toBeNull();

    const defaultRes = renderStructuredTablePrimitives(parsed, { x: 30, y: 30 }, { itemId: "calc-1" });
    expect(hasOuterRect(defaultRes.primitives, defaultRes.widthMm, defaultRes.heightMm, "calc-1")).toBe(true);
    expect(findText(defaultRes.primitives, "WATER PRESSURE CALCULATION")?.anchor).toBe("start");
    expect(defaultRes.primitives.some((p) => p.kind === "fill" && p.grey === 0.985)).toBe(true);

    const styledRes = renderStructuredTablePrimitives(parsed, { x: 30, y: 30 }, {
      itemId: "calc-1",
      graphics: {
        border: "header_only",
        rowDivider: "solid",
        columnDivider: "none",
        headerFill: "solid",
        zebraStripe: false,
        titleAlign: "center",
        maxWidthMm: 125,
      },
    });
    expect(styledRes.widthMm).toBeLessThanOrEqual(125.01);
    expect(styledRes.primitives.filter((p) => p.kind === "rect")).toHaveLength(0);
    expect(findText(styledRes.primitives, "WATER PRESSURE CALCULATION")?.anchor).toBe("middle");
    expect(styledRes.primitives.some((p) => p.kind === "fill" && p.grey === 0.8)).toBe(true);
    expect(styledRes.primitives.some((p) => p.kind === "fill" && p.grey === 0.87)).toBe(true);
    expect(styledRes.primitives.some((p) => p.kind === "fill" && p.grey === 0.985)).toBe(false);
    // columnDivider: "none" => no vertical lines; rowDivider: "solid" => no thin horizontal lines
    expect(styledRes.primitives.filter((p) => p.kind === "line" && Math.abs(p.a.x - p.b.x) < 0.01)).toHaveLength(0);
    expect(styledRes.primitives.filter((p) => p.kind === "line" && p.pen === "thin")).toHaveLength(0);
  });

  it("keeps each calc header word whole in a narrow block, taking the room from Line and How", () => {
    const parsed = parseStructuredBlockTable(RAW_TABLE, "WATER PRESSURE CALCULATION")!;
    const headerTexts = (prims: readonly Primitive[]) =>
      prims.filter((p): p is Extract<Primitive, { kind: "text" }> => p.kind === "text").map((p) => p.text);
    // 85 mm is the narrowest a block placed against a neighbour can be; 13% of it cannot hold VALUE at 1.85 mm with 0.9 mm padding.
    const narrow = renderStructuredTablePrimitives(parsed, { x: 30, y: 30 }, { itemId: "calc-1", graphics: { maxWidthMm: 85, textSizeMm: 1.85, cellPaddingMm: 0.9 } });
    const texts = headerTexts(narrow.primitives);
    expect(texts).toContain("VALUE");
    expect(texts).not.toContain("VALU");
    expect(texts).toContain("UNIT");
    expect(narrow.widthMm).toBeLessThanOrEqual(85.01);
    // A wide block keeps the standard Line / Value / Unit / How shares.
    const wide = renderStructuredTablePrimitives(parsed, { x: 30, y: 30 }, { itemId: "calc-1", graphics: { maxWidthMm: 175 } });
    const xs = (prims: readonly Primitive[], label: string) => prims.find((p) => p.kind === "text" && p.text === label);
    const valueAt = xs(wide.primitives, "VALUE");
    expect(valueAt?.kind === "text" ? valueAt.at.x : NaN).toBeGreaterThan(30 + 175 * 0.34);
    expect(valueAt?.kind === "text" ? valueAt.at.x : NaN).toBeLessThan(30 + 175 * 0.47);
  });

  it("expandStructuredTableBlocks applies graphicsByItemId and buildSheetSceneFor forwards FieldBlockSpec.graphics", () => {
    const m = run(
      makeEmptyModel("m-calc-graphics"),
      { type: "create_sheet", sheetId: "s1", number: "P-101", name: "WATER CALCS" },
      {
        type: "add_field_block",
        itemId: "blk-1",
        sheetId: "s1",
        at: { x: 50, y: 60 },
        textSize: 1.9,
        block: {
          title: "WATER PRESSURE CALCULATION",
          template: RAW_TABLE,
          graphics: {
            border: "none",
            headerFill: "solid",
            zebraStripe: false,
            titleAlign: "center",
            maxWidthMm: 130,
          },
        },
      },
    );

    const scene = buildSheetSceneFor(m, "s1", { projectName: "Test" });
    expect(scene.textBlocks ?? []).toHaveLength(0);
    const bounds = scene.itemBounds?.["blk-1"];
    expect(bounds).toBeDefined();
    expect(bounds!.w).toBeLessThanOrEqual(130.01);
    const prims = scene.primitives.filter((p) => p.noteId === "blk-1");
    expect(prims.filter((p) => p.kind === "rect")).toHaveLength(0);
    expect(findText(prims, "WATER PRESSURE CALCULATION")?.anchor).toBe("middle");
    expect(prims.some((p) => p.kind === "fill" && p.grey === 0.8)).toBe(true);
    expect(prims.some((p) => p.kind === "fill" && p.grey === 0.985)).toBe(false);

    // Direct expandStructuredTableBlocks call with graphicsByItemId on a genuine unexpanded fieldBlockTextBlock
    const mPlain = run(
      makeEmptyModel("m-calc-direct"),
      { type: "create_sheet", sheetId: "s1", number: "P-101", name: "WATER CALCS" },
      { type: "add_field_block", itemId: "blk-2", sheetId: "s1", at: { x: 50, y: 60 }, block: { title: "WATER PRESSURE CALCULATION", template: RAW_TABLE } },
    );
    const blkEl = mPlain.elements["blk-2"];
    expect(blkEl?.kind).toBe("drawing_item");
    const rawBlock = blkEl?.kind === "drawing_item" ? fieldBlockTextBlock(mPlain, blkEl) : null;
    expect(rawBlock).not.toBeNull();
    const baseScene = buildSheetSceneFor(mPlain, "s1", { projectName: "Test" });
    const unexpandedScene = {
      ...baseScene,
      primitives: [],
      textBlocks: [rawBlock!],
      itemBounds: undefined,
    };
    const expanded = expandStructuredTableBlocks(unexpandedScene, {
      graphicsByItemId: {
        "blk-2": { border: "header_only", headerFill: "none", zebraStripe: false, titleAlign: "center", maxWidthMm: 120 },
      },
    });
    expect(expanded.itemBounds?.["blk-2"]?.w).toBeLessThanOrEqual(120.01);
    expect(expanded.primitives.filter((p) => p.kind === "rect" && p.noteId === "blk-2")).toHaveLength(0);
    expect(expanded.primitives.filter((p) => p.kind === "fill" && p.noteId === "blk-2" && p.grey < 1)).toHaveLength(0);
    expect(findText(expanded.primitives, "WATER PRESSURE CALCULATION")?.anchor).toBe("middle");
  });
});

describe("SheetTableGraphics: cleanSheetTableGraphics & Command validation", () => {
  it("cleanSheetTableGraphics drops undefined fields and returns undefined when empty", () => {
    expect(cleanSheetTableGraphics(undefined)).toBeUndefined();
    expect(cleanSheetTableGraphics(null)).toBeUndefined();
    expect(cleanSheetTableGraphics({})).toBeUndefined();
    expect(cleanSheetTableGraphics({ border: "box", zebraStripe: undefined })).toEqual({ border: "box" });
  });

  it("accepts valid SheetTableGraphics on add_field_block, edit_field_block, create_view, and set_view_properties", () => {
    const validGraphics: SheetTableGraphics = {
      border: "box",
      rowDivider: "hairline",
      columnDivider: "solid",
      headerFill: "light",
      zebraStripe: true,
      titleAlign: "left",
      textSizeMm: 2.2,
      maxWidthMm: 170,
      columns: 2,
      cellPaddingMm: 1.8,
    };

    expect(
      commandSchema.safeParse({
        type: "add_field_block",
        itemId: "b1",
        sheetId: "s1",
        at: { x: 40, y: 40 },
        block: { template: "Notes", graphics: validGraphics },
      }).success,
    ).toBe(true);

    expect(
      commandSchema.safeParse({
        type: "add_field_block",
        itemId: "kn1",
        sheetId: "s1",
        at: { x: 40, y: 40 },
        block: {
          template: "Keynotes",
          table: { kind: "keynotes", sheetId: "s1", keyBadge: "hex", showGroups: false, showColumnHeaders: true, graphics: validGraphics, table: SAMPLE_KEYNOTE_TABLE },
        },
      }).success,
    ).toBe(true);

    expect(
      commandSchema.safeParse({
        type: "edit_field_block",
        itemId: "b1",
        graphics: null,
      }).success,
    ).toBe(true);

    expect(
      commandSchema.safeParse({
        type: "create_view",
        viewId: "v-s1",
        name: "V1 Equip",
        viewType: "schedule",
        props: {
          schedule: { category: "mechanical_equipment", columns: [{ field: "mark" }], graphics: validGraphics },
        },
      }).success,
    ).toBe(true);

    expect(
      commandSchema.safeParse({
        type: "create_view",
        viewId: "v-s2",
        name: "V2 Equip",
        viewType: "schedule",
        props: {
          scheduleV2: {
            name: "V2 Equip",
            source: { kind: "classes", classes: ["mep.mechanical_equipment"], includeSubclasses: true },
            columns: [{ id: "mark", kind: "field", path: "mark" }],
            filters: [],
            sort: [],
            groups: [],
            grandTotals: false,
            itemize: true,
            presentation: { kind: "list" },
            display: { textSizeMm: 2.4, emptyText: "NONE", graphics: validGraphics },
          },
        },
      }).success,
    ).toBe(true);

    expect(
      commandSchema.safeParse({
        type: "set_view_properties",
        viewId: "v-form",
        props: {
          formSchedule: {
            kind: "panel",
            elementId: "l1",
            template: builtinFormTemplate("panel"),
            graphics: validGraphics,
          },
        },
      }).success,
    ).toBe(true);
  });

  it("rejects invalid SheetTableGraphics and KeynoteBadgeShape values cleanly", () => {
    const invalidCases: Record<string, unknown>[] = [
      { border: "dashed" },
      { rowDivider: "dotted" },
      { columnDivider: "double" },
      { headerFill: "dark" },
      { titleAlign: "right" },
      { textSizeMm: 0.5 },
      { textSizeMm: 9.0 },
      { maxWidthMm: 20 },
      { maxWidthMm: 1200 },
      { columns: 3 },
      { cellPaddingMm: 0.1 },
      { cellPaddingMm: 9 },
      { unknownProp: true },
    ];
    for (const bad of invalidCases) {
      const parsed = commandSchema.safeParse({
        type: "add_field_block",
        itemId: "b1",
        sheetId: "s1",
        at: { x: 40, y: 40 },
        block: { template: "Notes", graphics: bad },
      });
      expect(parsed.success).toBe(false);
    }

    const badBadge = commandSchema.safeParse({
      type: "add_field_block",
      itemId: "kn1",
      sheetId: "s1",
      at: { x: 40, y: 40 },
      block: {
        template: "Keynotes",
        table: { kind: "keynotes", sheetId: "s1", keyBadge: "triangle", table: SAMPLE_KEYNOTE_TABLE },
      },
    });
    expect(badBadge.success).toBe(false);
  });

  it("executeCommand updates and resets block.graphics via edit_field_block", () => {
    let m = run(
      makeEmptyModel("m-edit-graphics"),
      { type: "create_sheet", sheetId: "s1", number: "M-101", name: "PLAN" },
      {
        type: "add_field_block",
        itemId: "b1",
        sheetId: "s1",
        at: { x: 40, y: 40 },
        block: { template: "Note", graphics: { border: "box", zebraStripe: true } },
      },
    );
    const created = m.elements["b1"];
    expect(created?.kind === "drawing_item" && created.block?.graphics).toEqual({ border: "box", zebraStripe: true });

    m = run(m, { type: "edit_field_block", itemId: "b1", graphics: { border: "header_only", headerFill: "solid" } });
    const updated = m.elements["b1"];
    expect(updated?.kind === "drawing_item" && updated.block?.graphics).toEqual({ border: "header_only", headerFill: "solid" });

    m = run(m, { type: "edit_field_block", itemId: "b1", graphics: null });
    const cleared = m.elements["b1"];
    expect(cleared?.kind === "drawing_item" && cleared.block?.graphics).toBeUndefined();
  });
});
