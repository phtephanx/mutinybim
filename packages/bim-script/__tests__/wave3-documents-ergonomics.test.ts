/**
 * @jest-environment node
 *
 * Wave 3 Script Ergonomics tests (`@permitzip/bim-script`):
 * 1. `documents.inspectSheet` and `documents.sheets` return normalized sheet metadata.
 * 2. `documents.tagStyles` lists both built-in and saved project `tag_style` elements.
 * 3. `documents.setDiagram` and `documents.setView(..., { diagramHints })` update live diagram hints in place,
 *    and plumbing water-riser compact/maxWidthMm hints fit wide risers inside `maxWidthMm` without changing default width.
 * 4. `documents.scheduleFields(ctx)` returns non-empty fields for `mep.pipe`, `mep.riser`, and `mep.load_point`
 *    even when called with no arguments, and `documents.scheduleRows` returns formatted imperial `display` values
 *    and optional `{ units: "display" }` numbers (never raw meters for `len_ft`).
 */
import {
  DEFAULT_SETTINGS,
  GLOBAL_PARTITION,
  asElementId,
  asRevision,
  type DiagramNode,
  type ModelState,
  type OrganizationElement,
} from "@permitzip/bim-kernel";
import { layoutWaterRiser } from "../../bim-pack-plumbing/src/diagrams/water-riser-layout";
import { SERVER_FEATURES } from "@permitzip/bim-sync";
import { defineScript, documents, routes, runScript, sliceModel, units } from "../src";

function baseModel(): ModelState {
  return {
    modelId: "wave3-script-ergonomics",
    revision: asRevision(0),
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
    },
    connections: [],
    settings: DEFAULT_SETTINGS,
  };
}

async function execReport<T>(model: ModelState, body: (ctx: Parameters<Parameters<typeof defineScript>[0]["run"]>[0]) => T): Promise<T> {
  const script = defineScript({
    kind: "layout",
    reads: { all: true },
    parameters: {},
    run(ctx) {
      ctx.report("out", body(ctx));
    },
  });
  const slice = sliceModel(model, script.manifest.reads, [], [...SERVER_FEATURES, "*"]);
  const out = await runScript(script, { slice, values: {}, scriptHash: "sha256:wave3-docs" });
  const entry = ((out as { report?: ReadonlyArray<{ label: string; value: unknown }> }).report ?? []).find((r) => r.label === "out");
  return entry?.value as T;
}

describe("Wave 3 documents ergonomics: sheets, tagStyles, live diagram hints, and schedule units/fields", () => {
  it("inspectSheet and sheets normalize sheet.props and viewportCount", async () => {
    const res = await execReport(baseModel(), (ctx) => {
      const plan = documents.planView(ctx, { name: "L1 Plan", level: "Level 1", scale: 48 });
      const s2 = documents.sheet(ctx, { number: "P-201", name: "RISER DIAGRAMS", discipline: "plumbing", group: "Diagrams", sortOrder: 20, fields: { drawn_by: "M.B." } });
      const s1 = documents.sheet(ctx, { number: "P-101", name: "LEVEL 1 PLUMBING PLAN", discipline: "plumbing", group: "Plans", sortOrder: 10, fields: { scale: "1/4\" = 1'-0\"" } });
      documents.place(ctx, s1, plan, { x: units.in(6), y: units.in(6) });
      return {
        byId: documents.inspectSheet(ctx, s1),
        byNumber: documents.inspectSheet(ctx, "P-201"),
        all: documents.sheets(ctx),
        s1,
        s2,
      };
    });

    expect(res.byId.id).toBe(res.s1);
    expect(res.byId.number).toBe("P-101");
    expect(res.byId.title).toBe("LEVEL 1 PLUMBING PLAN");
    expect(res.byId.discipline).toBe("plumbing");
    expect(res.byId.group).toBe("Plans");
    expect(res.byId.sortOrder).toBe(10);
    expect(res.byId.viewportCount).toBe(1);
    expect(res.byId.fields.scale).toBe("1/4\" = 1'-0\"");

    expect(res.byNumber.id).toBe(res.s2);
    expect(res.byNumber.viewportCount).toBe(0);
    expect(res.all.map((s) => s.number)).toEqual(["P-101", "P-201"]);
  });

  it("offers drawing-set order without rewriting a report’s explicit sheet order", async () => {
    const result = await execReport(baseModel(), (ctx) => {
      documents.sheet(ctx, { number: "S-10", name: "Details", sortOrder: 1 });
      documents.sheet(ctx, { number: "S-9", name: "Plan", sortOrder: 2 });
      documents.sheet(ctx, { number: "G-001", name: "Cover" });
      documents.sheet(ctx, { number: "S-001", name: "Notes", sortOrder: 12000 });
      const numbered = documents.sheets(ctx, { order: "number" });
      return {
        numbered: numbered.map(s => s.number),
        report: documents.sheets(ctx).map(s => [s.number, s.sortOrder]),
      };
    });
    expect(result.numbered).toEqual(["G-001", "S-001", "S-9", "S-10"]);
    expect(result.report).toEqual([["S-10", 1], ["S-9", 2], ["S-001", 12000], ["G-001", null]]);
  });

  it("tagStyles lists built-in styles and saved project tag_style elements", async () => {
    const legacyProjectTagStyle: OrganizationElement = {
      id: asElementId("ts-legacy-proj"),
      kind: "organization",
      version: 1,
      authoredRev: {},
      partition: GLOBAL_PARTITION,
      entry: {
        type: "tag_style",
        name: "Legacy Saved Pipe Tag",
        lines: ["{pipe.size} {pipe.system_code}"],
        textSizeMm: 2.4,
        leader: true,
        box: "none",
        defaultFor: [],
        order: 999,
      },
    };
    const m: ModelState = {
      ...baseModel(),
      elements: { ...baseModel().elements, [legacyProjectTagStyle.id]: legacyProjectTagStyle },
    };

    const styles = await execReport(m, (ctx) => {
      documents.tagStyle(ctx, { name: "Project Custom Tag", lines: ["{mark}"], appliesTo: ["pipe"] });
      return documents.tagStyles(ctx);
    });

    expect(styles.some((s) => s.builtIn === true)).toBe(true);
    expect(styles.some((s) => s.name === "Project Custom Tag" && s.builtIn === false)).toBe(true);
    expect(styles.some((s) => s.id === "ts-legacy-proj" && s.name === "Legacy Saved Pipe Tag" && s.builtIn === false)).toBe(true);
  });

  it("setDiagram and setView(diagramHints) update live diagram hints in place, and compact+maxWidthMm fit wide water risers", async () => {
    const m: ModelState = {
      ...baseModel(),
      elements: {
        ...baseModel().elements,
        "v-riser": {
          id: asElementId("v-riser"),
          kind: "view",
          version: 1,
          authoredRev: {},
          partition: GLOBAL_PARTITION,
          name: "Domestic Water Riser",
          viewType: "detail",
          cropMin: { x: 0, y: 0 },
          cropMax: { x: 1000, y: 1000 },
          props: {
            diagram: {
              kind: "plumbing_riser",
              hints: { labels: { equipment: ["size", "load"] } },
            },
          },
        },
      },
    };

    const result = await execReport(m, (ctx) => {
      const r1 = documents.setDiagram(ctx, "Domestic Water Riser", {
        name: "Domestic Water Riser (Sheet Fit)",
        discipline: "plumbing",
        browserGroup: "Riser Diagrams",
        sortOrder: 5,
        hints: { compact: true, maxWidthMm: 760 },
      });
      documents.setView(ctx, r1.viewId, { diagramHints: { maxWidthMm: 720 } });
      const r2 = documents.setDiagram(ctx, r1.viewId, {});
      return { r1, r2 };
    });

    expect(result.r1.name).toBe("Domestic Water Riser (Sheet Fit)");
    expect(result.r1.hints.compact).toBe(true);
    expect(result.r1.hints.maxWidthMm).toBe(760);
    expect(result.r1.hints.labels).toEqual({ equipment: ["size", "load"] });
    expect(result.r2.hints.compact).toBe(true);
    expect(result.r2.hints.maxWidthMm).toBe(720);
    expect(result.r2.hints.labels).toEqual({ equipment: ["size", "load"] });

    // Build a dense 64-fixture water riser and verify default stays wide while compact+maxWidthMm fits within 760 mm.
    const children: DiagramNode[] = Array.from({ length: 64 }, (_, idx) => ({
      id: `fx-${idx}`,
      elementId: asElementId(`fx-${idx}`),
      kind: "fixture",
      labelKind: "equipment",
      role: "terminal" as const,
      name: `LAV-${idx + 1}`,
      lines: [{ text: `LAV-${idx + 1}` }, { text: "1/2\" CW" }],
      service: "domestic_cold_water",
      levelId: idx % 2 === 0 ? "L1" : "L2",
      feed: { linkId: asElementId(`link-${idx}`), label: "1/2\"", load: "2 WSFU", device: "", service: "domestic_cold_water" },
      children: [],
    }));
    const root: DiagramNode = {
      id: "src-cw",
      elementId: asElementId("src-cw"),
      kind: "service",
      labelKind: "equipment",
      role: "source",
      name: "CITY WATER MAIN",
      lines: [{ text: "2\" CW SERVICE" }, { text: "CITY WATER MAIN" }],
      service: "domestic_cold_water",
      levelId: "L1",
      children,
    };
    const levels = [
      { id: "L1", name: "Level 1", elevationMm: 0 },
      { id: "L2", name: "Level 2", elevationMm: 3657.6 },
    ];
    const wide = layoutWaterRiser([root], levels, {});
    const fitted = layoutWaterRiser([root], levels, { compact: true, maxWidthMm: 760 });
    const wideW = wide.extent.max.x - wide.extent.min.x;
    const fittedW = fitted.extent.max.x - fitted.extent.min.x;
    expect(wideW).toBeGreaterThan(760);
    expect(fittedW).toBeLessThanOrEqual(760.5);
    expect(fittedW).toBeLessThan(wideW);
  });

  it("scheduleFields lists fields without arguments and scheduleRows formats imperial length units cleanly", async () => {
    const out = await execReport(baseModel(), (ctx) => {
      routes.along(ctx, {
        level: "Level 1",
        domain: "pipe",
        size: routes.pipe(units.in(2), "copper"),
        system: { id: "sys-cw", kind: "domestic_cold_water", name: "DCW-1" },
        height: units.ft(9),
        points: [
          { x: units.ft(0), y: units.ft(0) },
          { x: units.ft(2), y: units.ft(0) },
          { x: units.ft(2), y: units.ft(12) },
        ],
      });

      const allClasses = documents.scheduleFields(ctx);
      const singleClass = documents.scheduleFields(ctx, "mep.pipe");

      const schedId = documents.schedule(ctx, {
        name: "Pipe Takeoff",
        classes: ["mep.pipe"],
        columns: [
          "system",
          "size",
          "material",
          { id: "len_ft", kind: "field", path: "length", heading: "LEN (FT)", unit: "ft", total: true },
        ],
        sort: ["length"],
        totals: true,
      });

      const rowsSi = documents.scheduleRows(ctx, schedId);
      const rowsDisplay = documents.scheduleRows(ctx, schedId, { units: "display" });

      return {
        pipeCount: allClasses.find((c) => c.id === "mep.pipe")?.fields.length ?? 0,
        riserCount: allClasses.find((c) => c.id === "mep.riser")?.fields.length ?? 0,
        loadPointCount: allClasses.find((c) => c.id === "mep.load_point")?.fields.length ?? 0,
        singleClassCount: singleClass[0]?.fields.length ?? 0,
        rowsSi,
        rowsDisplay,
      };
    });

    expect(out.pipeCount).toBeGreaterThan(5);
    expect(out.riserCount).toBeGreaterThan(5);
    expect(out.loadPointCount).toBeGreaterThan(5);
    expect(out.singleClassCount).toBe(out.pipeCount);

    expect(out.rowsSi.columns.find((c) => c.id === "len_ft")?.unit).toBe("ft");
    expect(out.rowsSi.rows.map((r) => r.display.len_ft)).toEqual(["2.00 ft", "12.00 ft"]);
    expect(out.rowsSi.displayTotals.len_ft).toBe("14.00 ft");
    expect(out.rowsSi.rows.every((r) => r.cells.system === "DCW-1")).toBe(true);

    expect(Number(out.rowsDisplay.rows[0]?.cells.len_ft)).toBeCloseTo(2, 4);
    expect(Number(out.rowsDisplay.rows[1]?.cells.len_ft)).toBeCloseTo(12, 4);
    expect(Number(out.rowsDisplay.totals.len_ft)).toBeCloseTo(14, 4);
  });
});
