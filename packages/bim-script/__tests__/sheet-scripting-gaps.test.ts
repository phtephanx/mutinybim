/**
 * @jest-environment node
 *
 * Sheet scripting gaps that agents hit on a live sheet set:
 *
 * 1. `documents.inspectSheet` / `documents.sheets` reported the built-in
 *    `arch_d_mutinybim` for a sheet that prints with a custom (library)
 *    title block, because every sheet still stores a built-in one beside it.
 * 2. No kit helper moved a placed viewport or changed a static table's rows;
 *    scripts sent raw `move_viewport` / `set_view_properties` commands, and
 *    `documents.editScheduleCells` on a static table failed with words about
 *    "the schedule definition".
 * 3. Name limits and Print Proof's whole-model reads failed only in the run;
 *    bim_check_output now warns before it.
 */
import { DEFAULT_SETTINGS, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { PROTOCOL_FEATURES } from "@permitzip/bim-sync";
import {
  KIT_ENTRIES,
  defineScript,
  documents,
  kitUseWarnings,
  readsWarnings,
  runScript,
  sliceModel,
  units,
  type ScheduleRows,
  type SheetLayoutInspection,
  type SheetSummary,
} from "../src";

const ALL_FEATURES: readonly string[] = Object.values(PROTOCOL_FEATURES);

function baseModel(): ModelState {
  return {
    modelId: "sheet-scripting-gaps",
    revision: 0 as Revision,
    elements: {
      L1: { id: "L1" as ModelState["elements"][string]["id"], version: 1, authoredRev: {}, kind: "level", name: "Level 1", elevationMm: 0 },
    },
    connections: [],
    settings: DEFAULT_SETTINGS,
  };
}

async function run(body: Parameters<typeof defineScript>[0]["run"]): Promise<string> {
  const script = defineScript({ kind: "layout", reads: { levels: true }, parameters: {}, run: body });
  try {
    const out = await runScript(script, { slice: sliceModel(baseModel(), script.manifest.reads, [], ALL_FEATURES), values: {}, scriptHash: "sha256:sheet-gaps" });
    return out.kind;
  } catch (e) {
    return (e as Error).message;
  }
}

const source = (reads: string, body: string) =>
  ['import { defineScript, documents, drafting } from "@permitzip/bim-script";', `export default defineScript({ kind: "layout", reads: ${reads}, parameters: {}, run(ctx) {`, body, "} });", ""].join("\n");

describe("documents.inspectSheet reports the title block a sheet prints with", () => {
  it("a custom title block's name, not the built-in one the sheet still stores; built-in sheets stay as they were", async () => {
    let custom: SheetSummary | null = null;
    let builtIn: SheetSummary | null = null;
    let listed: readonly SheetSummary[] = [];
    expect(
      await run((ctx) => {
        const tb = documents.titleBlockDefinition({ orientation: "bottom", stripHeight: units.mm(55), slots: [{ kind: "graphic", texts: [{ field: "sheet_number", x: 10, y: 34, capMm: 10 }] }] });
        documents.sheet(ctx, { number: "G-090", name: "Custom strip", titleBlockRow: tb });
        documents.sheet(ctx, { number: "G-091", name: "Built in", titleBlock: "ansi_b_mutinybim" });
        custom = documents.inspectSheet(ctx, "G-090");
        builtIn = documents.inspectSheet(ctx, "G-091");
        listed = documents.sheets(ctx);
      }),
    ).toBe("edits");
    const c = custom as SheetSummary | null;
    const b = builtIn as SheetSummary | null;
    expect(c?.titleBlock).not.toBe("arch_d_mutinybim");
    expect(c?.titleBlock).toMatch(/Title Block$/);
    expect(c?.titleBlockSource).toBe("library");
    expect(c?.titleBlockRow?.id).toMatch(/^script:title_block:/);
    expect(b).toMatchObject({ titleBlock: "ansi_b_mutinybim", titleBlockSource: "built_in", titleBlockRow: null });
    expect(b?.paperMm.x).toBeCloseTo(431.8, 1);
    expect(b?.paperMm.y).toBeCloseTo(279.4, 1);
    expect(listed.find((s) => s.number === "G-090")?.titleBlock).toBe(c?.titleBlock);
  });
});

describe("documents.moveViewport", () => {
  it("moves a placed viewport to a new centre or by an offset, in the place frame (top-left, y down)", async () => {
    let layout: SheetLayoutInspection | null = null;
    const got: { by?: { x: number; y: number }; to?: { x: number; y: number }; vp?: string } = {};
    expect(
      await run((ctx) => {
        const sheet = documents.sheet(ctx, { number: "A-190", name: "Moves" });
        const plan = documents.planView(ctx, { level: "Level 1", name: "Key plan", scale: 96, crop: { from: { x: units.mm(0), y: units.mm(0) }, to: { x: units.mm(9600), y: units.mm(4800) } } });
        got.vp = documents.place(ctx, sheet, plan, { x: units.mm(300), y: units.mm(200) }, 96, "none");
        got.by = documents.moveViewport(ctx, got.vp, { by: { x: units.mm(-50), y: units.mm(40) } });
        got.to = documents.moveViewport(ctx, got.vp, { x: units.mm(320), y: units.in(10) });
        layout = documents.inspectSheetLayout(ctx, sheet);
      }),
    ).toBe("edits");
    expect(got.by).toEqual({ x: 250, y: 240 });
    expect(got.to).toEqual({ x: 320, y: 254 });
    const box = (layout as SheetLayoutInspection | null)?.items.find((i) => i.id === got.vp)?.box;
    expect((box?.xMm ?? 0) + (box?.widthMm ?? 0) / 2).toBeCloseTo(320, 1);
    expect((box?.yMm ?? 0) + (box?.heightMm ?? 0) / 2).toBeCloseTo(254, 1);
  });

  it("refuses an id that isn't a placed viewport, in words", async () => {
    expect(await run((ctx) => void documents.moveViewport(ctx, "L1", { x: units.mm(10), y: units.mm(10) }))).toMatch(/isn't a placed viewport/);
  });
});

describe("documents.editStaticTable", () => {
  const columns = [
    { key: "item", label: "PARAMETER", widthMm: 50 },
    { key: "value", label: "BASIS", widthMm: 70 },
  ];

  it("updates cells by row match or index, removes and adds rows, in one edit", async () => {
    let rows: ScheduleRows | null = null;
    let result: unknown = null;
    expect(
      await run((ctx) => {
        const tbl = documents.staticTable(ctx, { name: "DESIGN CRITERIA", columns, rows: [{ item: "Climate Zone", value: "4A" }, { item: "Energy Code", value: "IECC 2018" }, { item: "Draft", value: "remove me" }] });
        result = documents.editStaticTable(ctx, tbl, {
          update: [{ row: { item: "Energy Code" }, values: { value: "IECC 2021" } }, { row: 0, values: { value: "5A" } }],
          remove: [2],
          add: [{ item: "Occupancy", value: "B" }],
          at: 1,
        });
        rows = documents.scheduleRows(ctx, tbl);
      }),
    ).toBe("edits");
    expect(result).toEqual({ viewId: expect.any(String), rows: 3, updated: 2, removed: 1, added: 1 });
    const r = rows as ScheduleRows | null;
    expect(r?.rows.map((row) => Object.values(row.cells))).toEqual([
      ["Climate Zone", "5A"],
      ["Occupancy", "B"],
      ["Energy Code", "IECC 2021"],
    ]);
  });

  it("counts each original row once when two selectors name it, with removal taking precedence", async () => {
    let result: unknown;
    expect(
      await run((ctx) => {
        const tbl = documents.staticTable(ctx, { name: "ROOMS", columns, rows: [{ item: "Office" }, { item: "Draft" }] });
        result = documents.editStaticTable(ctx, tbl, {
          update: [
            { row: 0, values: { item: "Office 101" } },
            { row: { item: "Office" }, values: { value: "A" } },
            { row: 1, values: { value: "temporary" } },
          ],
          remove: [1, { item: "Draft" }],
        });
      }),
    ).toBe("edits");
    expect(result).toEqual({ viewId: expect.any(String), rows: 1, updated: 1, removed: 1, added: 0 });
  });

  it("keeps a stored cell a script doesn't write, such as a length label, when it edits other cells", async () => {
    const label = { kind: "length", mm: 1828.8, prefix: "", suffix: " CLR", units: "imperial" };
    let kept: unknown = null;
    expect(
      await run((ctx) => {
        const tbl = documents.staticTable(ctx, { name: "CLEARANCES", columns, rows: [{ item: "Panel", value: "x" }, { item: "Draft", value: "y" }] });
        const view = ctx.model.get(tbl);
        if (view.kind !== "view" || view.props?.scheduleV2?.source.kind !== "static") throw new Error("no static table");
        const def = view.props.scheduleV2;
        const source = def.source as Extract<typeof def.source, { kind: "static" }>;
        ctx.edit({ type: "set_view_properties", viewId: tbl, props: { scheduleV2: { ...def, source: { ...source, rows: [{ item: "Panel", value: label }, source.rows[1]!] } } } } as never);
        documents.editStaticTable(ctx, tbl, { update: [{ row: { item: "Draft" }, values: { value: "z" } }] });
        const after = ctx.model.get(tbl);
        kept = after.kind === "view" && after.props?.scheduleV2?.source.kind === "static" ? (after.props.scheduleV2.source as { rows: unknown }).rows : null;
      }),
    ).toBe("edits");
    expect(kept).toEqual([{ item: "Panel", value: label }, { item: "Draft", value: "z" }]);
  });

  it("refuses unknown columns, ambiguous matches and non-static schedules in words; editScheduleCells on a static table names it", async () => {
    const table = (body: (ctx: Parameters<Parameters<typeof defineScript>[0]["run"]>[0], tbl: string) => void) =>
      run((ctx) => body(ctx, documents.staticTable(ctx, { name: "T", columns, rows: [{ item: "A", value: "x" }, { item: "B", value: "x" }] })));
    expect(await table((ctx, tbl) => void documents.editStaticTable(ctx, tbl, { update: [{ row: 0, values: { basis: "y" } }] }))).toMatch(/has no column "basis"\. Its columns: item, value/);
    expect(await table((ctx, tbl) => void documents.editStaticTable(ctx, tbl, { remove: [{ value: "x" }] }))).toMatch(/2 rows \(0, 1\)/);
    expect(await table((ctx, tbl) => void documents.editStaticTable(ctx, tbl, { remove: [5] }))).toMatch(/rows 0 to 1, not row 5/);
    expect(await table((ctx, tbl) => void documents.editScheduleCells(ctx, tbl, [{ row: "0", column: "value", value: "z" }]))).toMatch(/is a static table: .*documents\.editStaticTable/);
  });

  it("says the 200 mm column limit, in the model's units with the widthMm it takes, and the 120-character name limit in words before the kernel refuses", async () => {
    expect(await run((ctx) => void documents.staticTable(ctx, { name: "WIDE", columns: [{ key: "a", label: "A", widthMm: 260 }], rows: [] }))).toBe('Static table "WIDE" column "a" is 10 1/4" wide (widthMm: 260); a column is 5/16" to 7 7/8" (widthMm 8 to 200). For a wider column, split it in two or use a sheet note (drafting.note).');
    expect(await run((ctx) => void documents.staticTable(ctx, { name: "N".repeat(121), columns, rows: [] }))).toMatch(/121 characters; the most is 120/);
    expect(await run((ctx) => void documents.planView(ctx, { level: "Level 1", name: "P".repeat(130) }))).toMatch(/View name .* 130 characters; the most is 120/);
    expect(KIT_ENTRIES.find((e) => e.name === "documents.staticTable")?.summary).toContain("8 to 200 mm");
  });
});

describe("bim_check_output warns about sheet limits before a run", () => {
  it("Print Proof without reads: { all: true }, once per call, and nothing when the reads are whole", () => {
    const body = '  documents.proofSheet(ctx, "A-101");\n  documents.proofSheet(ctx, "A-102");';
    const partial = readsWarnings(source('{ kinds: ["sheet"] }', body), { kinds: ["sheet"] });
    expect(partial).toHaveLength(1);
    expect(partial[0]).toMatchObject({ line: 3, rule: "reads" });
    expect(partial[0]?.message).toContain("documents.proofSheet");
    expect(partial[0]?.message).toContain("reads: { all: true }");
    expect(readsWarnings(source("{ all: true }", body), { all: true })).toEqual([]);
  });

  it("literal names too long for a view, a static table, a sheet or a raw command, and leaves short and computed names alone", () => {
    const long = "X".repeat(121);
    const warnings = kitUseWarnings(
      source(
        "{ levels: true }",
        [
          `  documents.planView(ctx, { level: "L1", name: "${long}" });`,
          `  documents.staticTable(ctx, { name: '${long}', columns: [], rows: [] });`,
          `  documents.sheet(ctx, { number: "${"9".repeat(41)}", name: "${"S".repeat(201)}" });`,
          `  ctx.edit({ type: "create_view", viewId: "v", viewType: "drafting", name: "${long}" });`,
          '  documents.planView(ctx, { level: "L1", name: "Level 1 - Plan" });',
          `  documents.sheet(ctx, { number: "A-1", name: "${"S".repeat(150)}" });`,
          `  documents.planView(ctx, { level: "L1", name: "x".repeat(200) });`,
          `  // documents.planView(ctx, { level: "L1", name: "${long}" });`,
          `  drafting.note(ctx, { view: "s", at: { x: 0, y: 0 }, text: "${long}" });`,
        ].join("\n"),
      ),
    );
    expect(warnings.map((w) => w.line)).toEqual([3, 4, 5, 5, 6]);
    expect(warnings[0]?.message).toContain("documents.planView a view name of 121 characters; the most is 120");
    expect(warnings[2]?.message).toContain("sheet number of 41 characters; the most is 40");
    expect(warnings[3]?.message).toContain("sheet name of 201 characters; the most is 200");
    expect(warnings[4]?.message).toContain("the create_view command a view name");
  });
});
