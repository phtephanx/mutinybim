/**
 * @jest-environment node
 *
 * Wave 3 Kernel tests:
 * 1. `findImpactedSheets` reads `sheet.props.discipline` and `sheet.props.sortOrder`.
 * 2. `set_view_properties` supports `props.diagramHints` merging in place on live diagram views.
 * 3. Schedule length units: imperial decimal-feet columns (`unit: "ft"`) print feet (`2.00 ft`, `12.00 ft`),
 *    never raw meters (`0.61`, `3.66`), default imperial prints feet-inches, and metric prints mm.
 * 4. Native kernel fields on `mep.pipe`, `mep.riser`, and `mep.load_point` evaluate non-null in schedules.
 */
import {
  DEFAULT_SETTINGS,
  GLOBAL_PARTITION,
  asElementId,
  asRevision,
  evaluateScheduleV2,
  executeCommand,
  fieldProviderRegistry,
  findImpactedSheets,
  scheduleV2Paper,
  type Command,
  type ModelState,
  type ScheduleDefinitionV2,
} from "../src";
import { normalizeScheduleDefinitionV2, openScheduleWithFallback } from "../src/schedules/engine";

function emptyModel(unitSystem: "imperial" | "metric" = "imperial"): ModelState {
  return {
    modelId: "wave3-test",
    revision: asRevision(0),
    elements: {},
    connections: [],
    settings: { ...DEFAULT_SETTINGS, unitSystem },
  };
}

function run(model: ModelState, ...commands: Command[]): ModelState {
  let cur = model;
  for (const cmd of commands) {
    const res = executeCommand(cur, cmd);
    if (!res.ok) throw new Error(`${cmd.type} failed: ${res.error.message}`);
    cur = { ...res.model, revision: asRevision(cur.revision + 1) };
  }
  return cur;
}

describe("Wave 3 kernel: sheet-impact metadata, diagramHints, schedule units, and MEP class fields", () => {
  it("findImpactedSheets reads discipline and sortOrder from sheet.props", () => {
    let m = emptyModel("imperial");
    m = run(
      m,
      { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 },
      { type: "create_view", viewId: "v-plan-1", name: "Level 1 Plan A", viewType: "floor_plan", props: { level: "Level 1", scale: 48 } },
      { type: "create_view", viewId: "v-plan-2", name: "Level 1 Plan B", viewType: "floor_plan", props: { level: "Level 1", scale: 48 } },
      { type: "create_sheet", sheetId: "sh-2", number: "P-201", name: "SECOND SHEET", discipline: "plumbing", group: "Plans", sortOrder: 5 },
      { type: "create_sheet", sheetId: "sh-1", number: "P-101", name: "FIRST SHEET", discipline: "plumbing", group: "Plans", sortOrder: 20 },
      { type: "place_viewport", viewportId: "vp-1", sheetId: "sh-1", viewId: "v-plan-1", center: { x: 100, y: 100 } },
      { type: "place_viewport", viewportId: "vp-2", sheetId: "sh-2", viewId: "v-plan-2", center: { x: 100, y: 100 } },
    );

    const after = run(
      m,
      { type: "set_view_properties", viewId: "v-plan-1", props: { scale: 96 } },
      { type: "set_view_properties", viewId: "v-plan-2", props: { scale: 96 } },
    );

    const impacted = findImpactedSheets(m, after);
    expect(impacted.length).toBe(2);
    // sortOrder: 5 on P-201 sorts ahead of sortOrder: 20 on P-101 (proving sheet.props.sortOrder is read)
    expect(impacted[0]!.number).toBe("P-201");
    expect(impacted[0]!.discipline).toBe("plumbing");
    expect(impacted[1]!.number).toBe("P-101");
    expect(impacted[1]!.discipline).toBe("plumbing");
    expect(findImpactedSheets(m, after, undefined, { sheetId: "sh-1" })).toEqual([impacted[1]]);
    expect(findImpactedSheets(m, after, undefined, { sheetId: "missing" })).toEqual([]);
  });

  it("set_view_properties merges diagramHints in place and refuses non-diagram views", () => {
    let m = emptyModel("imperial");
    m = run(
      m,
      { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 },
      { type: "create_view", viewId: "v-plan", name: "L1 Plan", viewType: "floor_plan", props: { level: "Level 1" } },
      {
        type: "create_view",
        viewId: "v-diag",
        name: "Water Riser",
        viewType: "detail",
        props: {
          diagram: {
            kind: "plumbing_riser",
            hints: { labels: { equipment: ["size", "load"] }, compact: false },
          },
        },
      },
    );

    const refused = executeCommand(m, {
      type: "set_view_properties",
      viewId: "v-plan",
      props: { diagramHints: { compact: true, maxWidthMm: 760 } },
    });
    expect(refused.ok).toBe(false);

    const updated = run(m, {
      type: "set_view_properties",
      viewId: "v-diag",
      props: { diagramHints: { compact: true, maxWidthMm: 760 } },
    });
    const view = updated.elements["v-diag"];
    expect(view?.kind).toBe("view");
    if (view?.kind === "view") {
      expect(view.props?.diagram?.kind).toBe("plumbing_riser");
      expect(view.props?.diagram?.hints?.compact).toBe(true);
      expect(view.props?.diagram?.hints?.maxWidthMm).toBe(760);
      expect(view.props?.diagram?.hints?.labels).toEqual({ equipment: ["size", "load"] });
    }
  });

  it("formats imperial decimal-feet length columns in feet (never raw meters) and honors metric settings", () => {
    const pipeRun = (id: string, lengthFt: number) => ({
      id: asElementId(id),
      kind: "run_segment" as const,
      version: 1,
      authoredRev: {},
      partition: GLOBAL_PARTITION,
      domain: "pipe" as const,
      systemId: asElementId("sys-cw"),
      levelId: asElementId("L1"),
      start: { x: 0, y: 0, z: 2700 },
      end: { x: lengthFt * 304.8, y: 0, z: 2700 },
      size: { shape: "pipe" as const, nominalMm: 50.8, material: "copper" as const, spec: "type_l" as const },
      links: {},
      branches: [],
      flow: 0,
    });

    const imperialModel: ModelState = {
      ...emptyModel("imperial"),
      elements: {
        L1: {
          id: asElementId("L1"),
          kind: "level",
          version: 1,
          authoredRev: {},
          partition: GLOBAL_PARTITION,
          name: "Level 1",
          elevationMm: 0,
        },
        "sys-cw": {
          id: asElementId("sys-cw"),
          kind: "mep_system",
          version: 1,
          authoredRev: {},
          partition: GLOBAL_PARTITION,
          name: "DCW-1",
          systemKind: "domestic_cold_water",
          domain: "pipe",
        },
        "p-1": pipeRun("p-1", 2),
        "p-2": pipeRun("p-2", 12),
      },
    };

    const def = normalizeScheduleDefinitionV2({
      name: "Pipe Length Check",
      source: { kind: "classes", classes: ["mep.pipe"], includeSubclasses: true },
      columns: [
        { id: "sys", kind: "field", path: "system", heading: "SYSTEM" },
        { id: "len_default", kind: "field", path: "length", heading: "LENGTH" },
        { id: "len_ft", kind: "field", path: "length", heading: "LEN (FT)", unit: "ft", total: true },
        { id: "len_ft_1dp", kind: "field", path: "length", heading: "LEN 1DP", unit: "ft", precision: { kind: "decimals", digits: 1 } },
      ],
      filters: [],
      sort: [{ path: "length", direction: "asc" }],
      groups: [],
      grandTotals: true,
      itemize: true,
      presentation: { kind: "list" },
      display: { textSizeMm: 2.38, emptyText: "NONE" },
    }) as ScheduleDefinitionV2;

    const rows = openScheduleWithFallback(imperialModel, def, { viewId: "v-sched", revision: 0 }).rows();
    const evalImp = evaluateScheduleV2(rows, def, imperialModel.settings.unitSystem);
    expect(evalImp.rows[0]).toEqual(["DCW-1", "2'-0\"", "2.00 ft", "2.0 ft"]);
    expect(evalImp.rows[1]).toEqual(["DCW-1", "12'-0\"", "12.00 ft", "12.0 ft"]);
    // Grand total row prints 14.00 ft (never raw meters 4.27)
    expect(evalImp.rows[2]?.[2]).toBe("14.00 ft");

    const paper = scheduleV2Paper(imperialModel, def);
    expect(paper.kind).toBe("list");

    const metricModel: ModelState = { ...imperialModel, settings: { ...imperialModel.settings, unitSystem: "metric" } };
    const evalMetric = evaluateScheduleV2(rows, def, metricModel.settings.unitSystem);
    expect(evalMetric.rows[0]?.[1]).toBe("610 mm");
    expect(evalMetric.rows[1]?.[1]).toBe("3 658 mm");
  });

  it("evaluates non-null kernel fields for mep.pipe, mep.riser, and mep.load_point", () => {
    const reg = fieldProviderRegistry();
    expect(reg.fieldsFor("mep.pipe").map((f) => f.path)).toEqual(
      expect.arrayContaining(["system", "size", "material", "length", "insulation", "family", "type_name"]),
    );
    expect(reg.fieldsFor("mep.riser").map((f) => f.path)).toEqual(
      expect.arrayContaining(["mark", "riser_id", "service", "size", "levels", "level_range", "piece_count", "family"]),
    );
    expect(reg.fieldsFor("mep.load_point").map((f) => f.path)).toEqual(
      expect.arrayContaining(["mark", "service", "connection_type", "note", "schematic", "load.stage", "load.status"]),
    );

    const model: ModelState = {
      ...emptyModel("imperial"),
      elements: {
        L1: {
          id: asElementId("L1"),
          kind: "level",
          version: 1,
          authoredRev: {},
          partition: GLOBAL_PARTITION,
          name: "Level 1",
          elevationMm: 0,
        },
        L2: {
          id: asElementId("L2"),
          kind: "level",
          version: 1,
          authoredRev: {},
          partition: GLOBAL_PARTITION,
          name: "Level 2",
          elevationMm: 3657.6,
        },
        "sys-cw": {
          id: asElementId("sys-cw"),
          kind: "mep_system",
          version: 1,
          authoredRev: {},
          partition: GLOBAL_PARTITION,
          name: "DCW-1",
          systemKind: "domestic_cold_water",
          domain: "pipe",
        },
        "p-1": {
          id: asElementId("p-1"),
          kind: "run_segment",
          version: 1,
          authoredRev: {},
          partition: GLOBAL_PARTITION,
          domain: "pipe",
          systemId: asElementId("sys-cw"),
          levelId: asElementId("L1"),
          start: { x: 0, y: 0, z: 2700 },
          end: { x: 3048, y: 0, z: 2700 },
          size: { shape: "pipe", nominalMm: 50.8, material: "copper", spec: "type_l" },
          links: {},
          branches: [],
          flow: 0,
          insulation: { kind: "wrap", thicknessMm: 25.4, material: "fiberglass" },
        },
        "r-1": {
          id: asElementId("r-1"),
          kind: "riser_segment",
          version: 1,
          authoredRev: {},
          partition: { level: "Level 1", zone: "main", discipline: "plumbing" },
          riserId: "CW-R1",
          service: "water",
          position: { x: 0, y: 0 },
          profile: { shape: "round", diameter: 50.8 },
        },
        "lp-1": {
          id: asElementId("lp-1"),
          kind: "load_point",
          version: 1,
          authoredRev: {},
          partition: GLOBAL_PARTITION,
          mark: "K-1",
          service: "cold_water",
          connectionType: "SINK-3C",
          note: "3-compartment sink",
          schematic: true,
          values: { wsfu_cold: 3 },
          anchor: { kind: "point", levelId: asElementId("L1"), position: { x: 1000, y: 1000 } },
        },
      },
    };

    const pipeDef = normalizeScheduleDefinitionV2({
      name: "Pipes",
      source: { kind: "classes", classes: ["mep.pipe"], includeSubclasses: true },
      columns: [
        { id: "family", kind: "field", path: "family" },
        { id: "system", kind: "field", path: "system" },
        { id: "size", kind: "field", path: "size" },
        { id: "material", kind: "field", path: "material" },
        { id: "insulation", kind: "field", path: "insulation" },
      ],
      filters: [],
      sort: [],
      groups: [],
      grandTotals: false,
      itemize: true,
      presentation: { kind: "list" },
      display: { textSizeMm: 2.38, emptyText: "NONE" },
    }) as ScheduleDefinitionV2;
    const pipeEval = evaluateScheduleV2(openScheduleWithFallback(model, pipeDef, { viewId: "v-p", revision: 0 }).rows(), pipeDef, "imperial");
    expect(pipeEval.rows[0]?.[0]).toBe("Pipe");
    expect(pipeEval.rows[0]?.[1]).toBe("DCW-1");
    expect(pipeEval.rows[0]?.[2]).toContain("2");
    expect(pipeEval.rows[0]?.[3]).toBeTruthy();
    expect(pipeEval.rows[0]?.[4]).toBeTruthy();

    const riserDef = normalizeScheduleDefinitionV2({
      name: "Risers",
      source: { kind: "classes", classes: ["mep.riser"], includeSubclasses: true },
      columns: [
        { id: "mark", kind: "field", path: "mark" },
        { id: "family", kind: "field", path: "family" },
        { id: "riser_id", kind: "field", path: "riser_id" },
        { id: "service", kind: "field", path: "service" },
        { id: "piece_count", kind: "field", path: "piece_count" },
      ],
      filters: [],
      sort: [],
      groups: [],
      grandTotals: false,
      itemize: true,
      presentation: { kind: "list" },
      display: { textSizeMm: 2.38, emptyText: "NONE" },
    }) as ScheduleDefinitionV2;
    const riserEval = evaluateScheduleV2(openScheduleWithFallback(model, riserDef, { viewId: "v-r", revision: 0 }).rows(), riserDef, "imperial");
    expect(riserEval.rows[0]?.[0]).toBe("CW-R1");
    expect(riserEval.rows[0]?.[1]).toBe("Riser");
    expect(riserEval.rows[0]?.[2]).toBe("CW-R1");
    expect(riserEval.rows[0]?.[3]).toBeTruthy();
    expect(riserEval.rows[0]?.[4]).toBe("1 ea");

    const loadDef = normalizeScheduleDefinitionV2({
      name: "Loads",
      source: { kind: "classes", classes: ["mep.load_point"], includeSubclasses: true },
      columns: [
        { id: "mark", kind: "field", path: "mark" },
        { id: "service", kind: "field", path: "service" },
        { id: "connection_type", kind: "field", path: "connection_type" },
        { id: "note", kind: "field", path: "note" },
        { id: "schematic", kind: "field", path: "schematic" },
        { id: "stage", kind: "field", path: "load.stage" },
      ],
      filters: [],
      sort: [],
      groups: [],
      grandTotals: false,
      itemize: true,
      presentation: { kind: "list" },
      display: { textSizeMm: 2.38, emptyText: "NONE" },
    }) as ScheduleDefinitionV2;
    const loadEval = evaluateScheduleV2(openScheduleWithFallback(model, loadDef, { viewId: "v-l", revision: 0 }).rows(), loadDef, "imperial");
    expect(loadEval.rows[0]?.[0]).toBe("K-1");
    expect(loadEval.rows[0]?.[1]).toBe("cold_water");
    expect(loadEval.rows[0]?.[2]).toBe("SINK-3C");
    expect(loadEval.rows[0]?.[3]).toBe("3-compartment sink");
    expect(loadEval.rows[0]?.[4]).toBe("YES");
    expect(loadEval.rows[0]?.[5]).toBeTruthy();
  });
});
