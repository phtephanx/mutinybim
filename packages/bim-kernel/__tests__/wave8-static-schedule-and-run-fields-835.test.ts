/**
 * @jest-environment node
 *
 * Wave 8 (#835.1): verifies static custom table schedule source (Zod schema,
 * engine evaluation, paper layout, vector primitives, and `schedulePaperCellBoxes`),
 * generalized run fields (`system`, `size`, `length`, `insulation`,
 * `insulation_thickness`, `insulation_material`) across pipe/duct/conduit, and
 * `mep.system` base schedule fields (`name`, `system_kind`, `domain`).
 */
import {
  DEFAULT_SETTINGS,
  asElementId,
  asRevision,
  drawScheduleV2,
  evaluateScheduleV2,
  fieldProviderRegistry,
  normalizeScheduleDefinitionV2,
  schedulePaperCellBoxes,
  scheduleV2Paper,
  staticScheduleSourceSchema,
  type BimElement,
  type Level,
  type MepSystem,
  type ModelState,
  type Primitive,
  type RunSegment,
  type ScheduleDefinitionV2,
} from "../src";
import {
  buildRowSet,
  openSchedule,
  openScheduleWithFallback,
  validateScheduleDefinition,
} from "../src/schedules/engine";
import {
  openSchedule as openScheduleDirect,
  openScheduleWithFallback as openScheduleWithFallbackDirect,
  validateScheduleDefinition as validateScheduleDefinitionDirect,
} from "../src/schedules/engine/session";

const IN = 25.4;
const FT = 304.8;

function emptyModel(): ModelState {
  return {
    modelId: "wave8-static-835",
    revision: asRevision(1),
    elements: {},
    connections: [],
    settings: { ...DEFAULT_SETTINGS, unitSystem: "imperial" },
  };
}

function makeLevel(id: string, name: string, elevationMm: number): Level {
  return { id: asElementId(id), version: 1, authoredRev: {}, kind: "level", name, elevationMm };
}

function makeSystem(id: string, name: string, systemKind: MepSystem["systemKind"], domain: MepSystem["domain"]): MepSystem {
  return { id: asElementId(id), version: 1, authoredRev: {}, kind: "mep_system", name, systemKind, domain };
}

describe("static custom table schedules and paper cell boxes (#835.1)", () => {
  it("validates static source schema and rejects empty columns or invalid values", () => {
    const valid = staticScheduleSourceSchema.safeParse({
      kind: "static",
      columns: [
        { key: "code", label: "CODE", align: "center", widthMm: 22 },
        { key: "description", label: "DESCRIPTION", align: "left", widthMm: 80 },
        { key: "qty", label: "QTY", align: "right", widthMm: 20 },
      ],
      rows: [
        { code: "A1", description: "Vibration isolator spring", qty: 4 },
        { code: "A2", description: "Flexible connector", qty: 2 },
      ],
    });
    expect(valid.success).toBe(true);

    const emptyCols = staticScheduleSourceSchema.safeParse({
      kind: "static",
      columns: [],
      rows: [],
    });
    expect(emptyCols.success).toBe(false);
  });

  it("renders a measured label in model units and leaves typed words alone", () => {
    const model = emptyModel();
    const label = { kind: "length" as const, mm: 304.8, prefix: "Rise ", suffix: " above", units: "imperial" as const };
    const source = { kind: "static" as const, columns: [{ key: "h", label: "Height" }], rows: [{ h: label }, { h: "12 inches" }] };
    expect(staticScheduleSourceSchema.safeParse(source).success).toBe(true);
    expect(staticScheduleSourceSchema.safeParse({ ...source, rows: [{ h: { ...label, mm: Infinity } }] }).success).toBe(false);
    const def: ScheduleDefinitionV2 = {
      name: "Opening heights", source, columns: [{ id: "h", kind: "field", path: "h" }],
      filters: [], sort: [], groups: [], grandTotals: false, itemize: true,
      presentation: { kind: "list" }, display: { textSizeMm: 2.5, emptyText: "NONE" },
    };
    const ctx = { viewId: "heights", revision: 1 };
    for (const open of [openSchedule, openScheduleWithFallback, openScheduleWithFallbackDirect]) {
      const metric = { ...model, settings: { ...model.settings, unitSystem: "metric" as const } };
      expect(open(metric, def, ctx).rows().values.get("h")?.values).toEqual(["Rise 305 mm above", "12 inches"]);
      expect(open(model, def, ctx).rows().values.get("h")?.values).toEqual(["Rise 1'-0\" above", "12 inches"]);
    }
  });

  it("combines matching static rows only within each hidden group and prints its actual subtotal", () => {
    const def: ScheduleDefinitionV2 = {
      name: "Quantities by floor",
      source: {
        kind: "static",
        columns: [{ key: "floor", label: "Floor" }, { key: "qty", label: "Quantity" }],
        rows: [{ floor: "A", qty: 10 }, { floor: "B", qty: 10 }, { floor: "A", qty: 10 }],
      },
      columns: [{ id: "qty", kind: "field", path: "qty", total: true }],
      filters: [],
      sort: [],
      groups: [{ path: "floor", header: true, footer: true, totals: true }],
      grandTotals: true,
      itemize: false,
      presentation: { kind: "list" },
      display: { textSizeMm: 2.5, emptyText: "NONE" },
    };
    const rows = buildRowSet(emptyModel(), def, { viewId: "floors", revision: 1 });
    expect(rows.rowElementIds).toEqual([["static:0", "static:2"], ["static:1"]]);
    expect(rows.groups?.map((g) => [g.label, g.totals?.qty?.value])).toEqual([["Floor: A", 20], ["Floor: B", 10]]);
    expect(rows.totals?.get("qty")?.value).toBe(30);
    const paper = evaluateScheduleV2(rows, def);
    expect(paper.rows.filter((_, i) => paper.rowStyles?.[i] === "group")).toEqual([["FLOOR: A"], ["FLOOR: B"]]);
  });

  it("keeps static groups contiguous when a secondary sort is listed before the group direction", () => {
    const def: ScheduleDefinitionV2 = {
      name: "Floors",
      source: {
        kind: "static",
        columns: [{ key: "floor", label: "Floor" }, { key: "qty", label: "Quantity" }],
        rows: [{ floor: "A", qty: 10 }, { floor: "B", qty: 20 }, { floor: "A", qty: 30 }],
      },
      columns: [{ id: "qty", kind: "field", path: "qty" }],
      filters: [],
      sort: [{ path: "qty", direction: "asc" }, { path: "floor", direction: "desc" }],
      groups: [{ path: "floor", header: true, footer: false, totals: false }],
      grandTotals: false,
      itemize: true,
      presentation: { kind: "list" },
      display: { textSizeMm: 2.5, emptyText: "NONE" },
    };
    const rows = buildRowSet(emptyModel(), def, { viewId: "floors", revision: 1 });
    expect(rows.rowKeys).toEqual(["static:1", "static:0", "static:2"]);
    expect(rows.groups?.map((g) => [g.label, g.count])).toEqual([["Floor: B", 1], ["Floor: A", 2]]);
  });

  it("anchors printed static cells by source key after hiding and reordering columns", () => {
    const def: ScheduleDefinitionV2 = {
      name: "Alignment",
      source: {
        kind: "static",
        columns: [
          { key: "end", label: "Cost", align: "right", widthMm: 25 },
          { key: "empty", label: "Hidden", align: "left" },
          { key: "start", label: "Item", align: "left", widthMm: 40 },
          { key: "tag", label: "Mark", widthMm: 30 },
        ],
        rows: [{ start: "Door", end: "$75", tag: "D-01" }],
      },
      columns: [
        { id: "a", kind: "field", path: "start" },
        { id: "b", kind: "field", path: "empty", hideWhenEmpty: true },
        { id: "c", kind: "field", path: "tag" },
        { id: "d", kind: "field", path: "end" },
      ],
      filters: [], sort: [], groups: [], grandTotals: false, itemize: true,
      presentation: { kind: "list" },
      display: { textSizeMm: 2.5, emptyText: "NONE", graphics: { cellPaddingMm: 2 } },
    };
    const paper = scheduleV2Paper(emptyModel(), def);
    const prims: Primitive[] = [];
    drawScheduleV2(prims, paper, { x: 10, y: 25 });
    // Three printed columns span [10, 50], [50, 80] and [80, 105] mm.
    const cell = (text: string) => prims.find((p) => p.kind === "text" && p.text === text);
    expect(cell("Door")).toMatchObject({ anchor: "start", at: { x: 12 } });
    expect(cell("D-01")).toMatchObject({ anchor: "middle", at: { x: 65 } });
    expect(cell("$75")).toMatchObject({ anchor: "end", at: { x: 103 } });
  });

  it("evaluates static schedules through engine, paper layout, vector draw, and schedulePaperCellBoxes", () => {
    const raw = {
      name: "Project Abbreviations & Quantities",
      source: {
        kind: "static" as const,
        columns: [
          { key: "group", label: "GROUP", align: "left" as const, widthMm: 28 },
          { key: "abbr", label: "ABBR", align: "center" as const, widthMm: 22 },
          { key: "meaning", label: "MEANING", align: "left" as const, widthMm: 65 },
          { key: "count_val", label: "UNITS", align: "right" as const, widthMm: 20 },
          { key: "active", label: "ACTIVE", align: "center" as const, widthMm: 18 },
        ],
        rows: [
          { group: "General", abbr: "AFF", meaning: "Above Finished Floor", count_val: 10, active: true },
          { group: "General", abbr: "NIC", meaning: "Not In Contract", count_val: 5, active: false },
          { group: "Systems", abbr: "TYP", meaning: "Typical", count_val: 15, active: true },
        ],
      },
      columns: [
        { id: "abbr", kind: "field" as const, path: "abbr" },
        { id: "meaning", kind: "field" as const, path: "meaning" },
        { id: "count_val", kind: "field" as const, path: "count_val", total: true },
        { id: "active", kind: "field" as const, path: "active" },
      ],
      filters: [{ path: "count_val", op: "greater_than" as const, value: "4" }],
      sort: [{ path: "abbr", direction: "asc" as const }],
      groups: [{ path: "group", header: true, footer: false, totals: false }],
      grandTotals: true,
      itemize: true,
      presentation: { kind: "list" as const },
      display: { textSizeMm: 2.5, emptyText: "NONE" },
    };

    const def = normalizeScheduleDefinitionV2(raw) as ScheduleDefinitionV2;
    const model = emptyModel();
    expect(validateScheduleDefinition(model, def, { viewId: "v-static", revision: 1 })).toEqual([]);
    expect(validateScheduleDefinitionDirect(model, def, { viewId: "v-static", revision: 1 })).toEqual([]);

    const session = openSchedule(model, def, { viewId: "v-static", revision: 1 });
    const rowSet = session.rows();
    expect(rowSet.rowCount).toBe(3);
    expect(rowSet.rowKeys).toEqual(["static:0", "static:1", "static:2"]);
    expect(rowSet.totals?.get("count_val")?.value).toBe(30);

    // Static columns are explicitly read-only so grid & sheet inline editors show locked feedback cleanly.
    for (const col of rowSet.columns) {
      expect(col.writer).toBeNull();
      expect(col.lockedReason).toBe("Static table cells are edited on the schedule definition.");
    }

    // Direct imports from session.ts delegate static schedules identically to engine/index.ts.
    const directRows = openScheduleDirect(model, def, { viewId: "v-static", revision: 1 }).rows();
    const directFallbackRows = openScheduleWithFallbackDirect(model, def, { viewId: "v-static", revision: 1 }).rows();
    expect(directRows.rowKeys).toEqual(rowSet.rowKeys);
    expect(directFallbackRows.rowKeys).toEqual(rowSet.rowKeys);
    expect(directRows.columns.every((c) => c.writer === null && Boolean(c.lockedReason))).toBe(true);

    // Windowing and revision advance work cleanly on static sessions.
    const win = session.window(1, 2);
    expect(win.rowCount).toBe(2);
    expect(win.window).toEqual({ offset: 1, totalRows: 3 });
    const patch = session.apply({ model, revision: 2, changedIds: [] });
    expect(patch.toRevision).toBe(2);
    expect(patch.upserts).toEqual([]);

    // Paper layout & SVG/PDF primitive emission share the unified schedule path.
    const paper = scheduleV2Paper(model, def);
    expect(paper.kind).toBe("list");
    if (paper.kind !== "list") throw new Error("expected list paper");
    expect(paper.table.evaluated.headings).toEqual(["ABBR", "MEANING", "UNITS", "ACTIVE"]);

    const prims: Primitive[] = [];
    const origin = { x: 25, y: 40 };
    drawScheduleV2(prims, paper, origin);
    const allText = prims.filter((p) => p.kind === "text").map((p) => p.text).join(" ");
    expect(allText).toContain("AFF");
    expect(allText).toContain("GRAND");
    expect(allText).toContain("TOTAL");

    // Cell boxes match exact rendered row/column geometry and skip group/total rows.
    const boxes = schedulePaperCellBoxes(paper, origin);
    expect(boxes).toHaveLength(3 * 4);
    const firstBox = boxes[0]!;
    expect(firstBox.rowIndex).toBe(0);
    expect(firstBox.colIndex).toBe(0);
    expect(firstBox.columnId).toBe("abbr");
    expect(firstBox.xMm).toBeCloseTo(origin.x, 6);
    // Row 0 in evaluated.rows is the "General" group header, so data row 0 sits right below it.
    const expectedFirstY = origin.y + paper.table.titleHeight + paper.table.headingHeight + (paper.table.rowHeights[0] ?? paper.table.rowHeight);
    expect(firstBox.yMm).toBeCloseTo(expectedFirstY, 6);
    expect(firstBox.widthMm).toBeCloseTo(paper.table.columnWidths[0]!, 6);
    expect(firstBox.heightMm).toBeCloseTo(paper.table.rowHeights[1]!, 6);

    // Omitting top-level `columns` on a static schedule synthesizes columns from `source.columns`.
    const synthesized = normalizeScheduleDefinitionV2({
      name: "Auto Columns",
      source: {
        kind: "static",
        columns: [
          { key: "item", label: "ITEM", widthMm: 30 },
          { key: "note", label: "NOTE", widthMm: 50 },
        ],
        rows: [{ item: "1", note: "Check field clearance" }],
      },
      filters: [],
      sort: [],
      groups: [],
      grandTotals: false,
      itemize: true,
      presentation: { kind: "list" },
      display: { textSizeMm: 2.5, emptyText: "NONE" },
    }) as ScheduleDefinitionV2;
    const autoRows = buildRowSet(model, synthesized, { viewId: "v-auto", revision: 1 });
    expect(autoRows.columns.map((c) => c.heading)).toEqual(["ITEM", "NOTE"]);
    expect(autoRows.rowCount).toBe(1);
  });
});

describe("generalized run fields and mep.system schedule fields (#835.1)", () => {
  it("exposes system, size, length, insulation, insulation_thickness, and insulation_material on pipe, duct, and conduit", () => {
    const reg = fieldProviderRegistry();
    for (const cls of ["mep.pipe", "mep.duct", "mep.conduit"] as const) {
      const paths = reg.fieldsFor(cls).map((f) => f.path);
      expect(paths).toEqual(
        expect.arrayContaining(["system", "size", "length", "insulation", "insulation_thickness", "insulation_material"]),
      );
    }

    const lvl = makeLevel("lvl-1", "Level 1", 0);
    const sysDuct = makeSystem("sys-sa", "SA-1", "supply_air", "duct");
    const sysCond = makeSystem("sys-pwr", "PWR-1", "power", "conduit");
    const sysPipe = makeSystem("sys-cw", "CW-1", "domestic_cold_water", "pipe");

    const ductSeg: RunSegment = {
      id: asElementId("d-1"),
      version: 1,
      authoredRev: {},
      kind: "run_segment",
      domain: "duct",
      systemId: sysDuct.id,
      levelId: lvl.id,
      start: { x: 0, y: 0, z: 3000 },
      end: { x: 10 * FT, y: 0, z: 3000 },
      size: { shape: "rect", width: 16 * IN, height: 10 * IN },
      links: {},
      branches: [],
      flow: 800,
      insulation: { kind: "wrap", thicknessMm: 2 * IN, material: "fiberglass blanket" },
    };
    const conduitSeg: RunSegment = {
      id: asElementId("c-1"),
      version: 1,
      authoredRev: {},
      kind: "run_segment",
      domain: "conduit",
      systemId: sysCond.id,
      levelId: lvl.id,
      start: { x: 0, y: 2000, z: 3000 },
      end: { x: 8 * FT, y: 2000, z: 3000 },
      size: { shape: "conduit", tradeSizeMm: 1 * IN, conduitType: "emt" },
      links: {},
      branches: [],
      flow: 0,
      insulation: { kind: "wrap", thicknessMm: 1 * IN, material: "fire wrap" },
    };

    const elements: Record<string, BimElement> = {
      [lvl.id]: lvl,
      [sysDuct.id]: sysDuct,
      [sysCond.id]: sysCond,
      [sysPipe.id]: sysPipe,
      [ductSeg.id]: ductSeg,
      [conduitSeg.id]: conduitSeg,
    };
    const model: ModelState = { ...emptyModel(), elements };

    const runDef: ScheduleDefinitionV2 = {
      name: "Duct & Conduit Insulation Schedule",
      source: { kind: "classes", classes: ["mep.duct", "mep.conduit"], includeSubclasses: true },
      columns: [
        { id: "system", kind: "field", path: "system" },
        { id: "size", kind: "field", path: "size" },
        { id: "insulation", kind: "field", path: "insulation" },
        { id: "ins_thick", kind: "field", path: "insulation_thickness", unit: "in" },
        { id: "ins_mat", kind: "field", path: "insulation_material" },
      ],
      filters: [],
      sort: [{ path: "system", direction: "asc" }],
      groups: [],
      grandTotals: false,
      itemize: true,
      presentation: { kind: "list" },
      display: { textSizeMm: 2.5, emptyText: "NONE" },
    };
    const runRows = openScheduleWithFallback(model, runDef, { viewId: "v-runs", revision: 1 }).rows();
    const runEval = evaluateScheduleV2(runRows, runDef, "imperial");
    expect(runEval.rows).toHaveLength(2);
    expect(runEval.rows[0]?.[0]).toBe("PWR-1");
    expect(runEval.rows[0]?.[3]).toContain("1");
    expect(runEval.rows[0]?.[4]).toBe("fire wrap");
    expect(runEval.rows[1]?.[0]).toBe("SA-1");
    expect(runEval.rows[1]?.[3]).toContain("2");
    expect(runEval.rows[1]?.[4]).toBe("fiberglass blanket");

    // `mep.system` schedule rows with name, system_kind, domain, and count.
    expect(reg.fieldsFor("mep.system").map((f) => f.path)).toEqual(
      expect.arrayContaining(["name", "system_kind", "domain", "count"]),
    );
    const sysDef: ScheduleDefinitionV2 = {
      name: "Building Systems Schedule",
      source: { kind: "classes", classes: ["mep.system"], includeSubclasses: true },
      columns: [
        { id: "name", kind: "field", path: "name" },
        { id: "system_kind", kind: "field", path: "system_kind" },
        { id: "domain", kind: "field", path: "domain" },
      ],
      filters: [],
      sort: [{ path: "name", direction: "asc" }],
      groups: [],
      grandTotals: false,
      itemize: true,
      presentation: { kind: "list" },
      display: { textSizeMm: 2.5, emptyText: "NONE" },
    };
    const sysRows = openScheduleWithFallback(model, sysDef, { viewId: "v-sys", revision: 1 }).rows();
    const sysEval = evaluateScheduleV2(sysRows, sysDef, "imperial");
    expect(sysEval.rows).toEqual([
      ["CW-1", "domestic_cold_water", "pipe"],
      ["PWR-1", "power", "conduit"],
      ["SA-1", "supply_air", "duct"],
    ]);
  });
});
