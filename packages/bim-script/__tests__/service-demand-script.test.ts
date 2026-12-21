/**
 * @jest-environment node
 *
 * `plumbing.serviceDemand` from a script: the unit mix read from the model's
 * spaces (source shown per row), each unit's fixture units from the project's
 * typical-unit load template, and the "Utility demand summary" static table
 * placed on a sheet. Numbers worked by hand in the comments.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, planCommit, withUpgradePolicy, type Command, type ModelState } from "@permitzip/bim-kernel";
import { building, defineScript, documents, plumbing, runScript, sliceModel, units, type ServiceDemandReport } from "../src";

beforeAll(() => {
  installFirstPartyAddOns();
});

let seq = 0;
function commit(model: ModelState, command: Command): ModelState {
  const d = withUpgradePolicy(() => true, () =>
    planCommit(model, [], { idempotencyKey: `svc-demand-${++seq}`, baseRevision: model.revision, actor: { id: "avery", name: "Avery", kind: "human" }, command }, () => "2026-12-17T00:00:00.000Z"),
  );
  if (!d.ok) throw new Error(`${command.type} failed: ${d.error.message}`);
  return d.model;
}

const ft = units.ft;
const box = (x: number, y: number, w: number, h: number) => [
  { x: ft(x), y: ft(y) },
  { x: ft(x + w), y: ft(y) },
  { x: ft(x + w), y: ft(y + h) },
  { x: ft(x), y: ft(y + h) },
];

describe("plumbing.serviceDemand in a script", () => {
  it("reads the unit mix from spaces, fixture units from load templates, and places the summary table", async () => {
    let model: ModelState = { modelId: "svc-demand", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
    model = commit(model, { type: "create_level", levelId: "lvl-1", name: "Level 1", elevationMm: 0 });

    // Set up the model: two templates and the spaces.
    const setup = defineScript({
      kind: "layout",
      reads: { all: true },
      run(ctx) {
        building.loadTemplate(ctx, {
          key: "UNIT-1BR",
          name: "1-Bedroom Typical Unit",
          items: [
            { label: "Water closet", service: "cold_water", values: { wsfu_cold: 2.2, wsfu_total: 2.2 } },
            { label: "Lavatory", service: "cold_water", values: { wsfu_cold: 0.7, wsfu_total: 1.0 } },
            { label: "Lavatory hot", service: "hot_water", values: { wsfu_hot: 0.7 } },
            { label: "Kitchen sink", service: "cold_water", values: { wsfu_cold: 1.5, wsfu_total: 2.0 } },
          ],
        });
        building.loadTemplate(ctx, {
          key: "UNIT-2BR",
          name: "2-Bedroom Typical Unit",
          items: [
            { label: "Water closet", count: 2, service: "cold_water", values: { wsfu_cold: 2.2, wsfu_total: 2.2 } },
            { label: "Lavatory", count: 2, service: "cold_water", values: { wsfu_cold: 0.7, wsfu_total: 1.0 } },
            { label: "Kitchen sink", service: "cold_water", values: { wsfu_cold: 1.5, wsfu_total: 2.0 } },
          ],
        });
        building.space(ctx, { level: "Level 1", number: "101", name: "Unit 1BR", outline: box(0, 0, 25, 30), id: "sp-101" });
        building.space(ctx, { level: "Level 1", number: "102", name: "Unit 1BR", outline: box(25, 0, 25, 30), id: "sp-102" });
        building.space(ctx, { level: "Level 1", number: "103", name: "Unit 2BR", outline: box(50, 0, 30, 30), id: "sp-103" });
        building.space(ctx, { level: "Level 1", number: "110", name: "Pool", outline: box(0, 40, 40, 20), occupants: 20, id: "sp-pool" });
        building.space(ctx, { level: "Level 1", number: "111", name: "Corridor", outline: box(0, 30, 80, 10), id: "sp-corr" });
        documents.sheet(ctx, { number: "P-900", name: "UTILITY DEMAND" });
      },
    });
    const built = await runScript(setup, { slice: sliceModel(model, { all: true }), values: {}, scriptHash: "sha256:svc-setup" });
    if (built.kind !== "edits") throw new Error(`setup: ${JSON.stringify(built)}`);
    for (const cmd of built.batches) model = commit(model, cmd);
    const sheetId = Object.values(model.elements).find((e) => e.kind === "sheet")?.id;
    if (!sheetId) throw new Error("no sheet");

    let report: ServiceDemandReport | null = null;
    let subset: ServiceDemandReport | null = null;
    const script = defineScript({
      kind: "layout",
      reads: { calc: ["plumbing.service_demand"], kinds: ["sheet"] },
      run(ctx) {
        subset = plumbing.serviceDemand(ctx, { spaceIds: ["sp-103", "sp-103"] });
        report = plumbing.serviceDemand(ctx, {
          amenities: [{ kind: "pool", persons: 20, fixtures: { HB: 1 } }],
          table: { sheet: sheetId, at: { x: units.mm(200), y: units.mm(150) } },
        });
      },
    });
    const out = await runScript(script, { slice: sliceModel(model, { calc: ["plumbing.service_demand"], kinds: ["sheet"] }), values: {}, scriptHash: "sha256:svc-run" });
    if (out.kind !== "edits") throw new Error(`run: ${JSON.stringify(out)}`);
    expect(subset).toMatchObject({ dwellingUnits: 1, bedrooms: 2, sewer: { averageGpd: 300 }, rows: [{ spaceIds: ["sp-103"] }] });
    const r = report as ServiceDemandReport | null;
    if (!r) throw new Error("no report");

    // Two 1BR spaces and one 2BR space; the corridor is neither.
    expect(r.rows.map((row) => [row.label, row.count, row.source, row.wsfuEach, row.wsfuSource])).toEqual([
      ["1BR unit", 2, "model: 2 spaces", 5.2, "project load template UNIT-1BR (1-Bedroom Typical Unit)"],
      ["2BR unit", 1, "model: 1 space", 8.4, "project load template UNIT-2BR (2-Bedroom Typical Unit)"],
      // The given pool wins over the model's pool space (no double count).
      ["Pool", 1, "given", 2.5, expect.stringMatching(/^fixtures: 1 HB × 2\.5/)],
    ]);
    expect(r.rows[0]?.spaceIds).toEqual(["sp-101", "sp-102"]);
    // 2 × 5.2 + 8.4 + 2.5 = 21.3 WSFU on Curve C: 20 → 12.0, 25 → 13.5: 12.0 + 1.3 / 5 × 1.5 = 12.39 gpm.
    expect(r.water.totalWsfu).toBe(21.3);
    expect(r.water.peakGpm).toBe(12.4);
    // 5/8 in. carries 20 gpm.
    expect(r.water.meter?.size).toBe('5/8"');
    // Sewer: (2 × 1 + 2) bedrooms × 150 + 20 swimmers × 10 = 800 gpd; P = 10.7, Harmon bounded to 4.0.
    expect(r.sewer.averageGpd).toBe(800);
    expect(r.sewer.peakFactor).toBe(4);
    expect(r.sewer.peakGpd).toBe(3200);
    expect(r.ok).toBe(true);

    // The summary table: a static schedule on the sheet, with the preliminary note and every basis cited.
    const commands = out.batches.flatMap((b) => b.commands) as readonly Command[];
    const view = commands.find((c): c is Extract<Command, { type: "create_view" }> => c.type === "create_view");
    expect(view?.viewId).toBe(r.tableViewId);
    const def = (view?.props as { scheduleV2?: { name: string; source: { kind: string; rows: Array<Record<string, unknown>> }; footerNotes?: string[] } }).scheduleV2;
    expect(def?.name).toBe("UTILITY DEMAND SUMMARY (P-900)");
    expect(def?.source.kind).toBe("static");
    expect(def?.source.rows[0]).toEqual(expect.objectContaining({ item: "1BR unit", qty: "2 units", source: "model: 2 spaces", wsfu: "10.4", sewer: "300" }));
    expect(def?.footerNotes?.[0]).toMatch(/^PRELIMINARY, FOR COORDINATION ONLY/);
    expect(def?.footerNotes).toEqual(expect.arrayContaining([expect.stringMatching(/^Basis: 12VAC5-610-670 Table 5\.1/)]));
    expect(commands.find((c) => c.type === "place_viewport")).toEqual(expect.objectContaining({ sheetId, viewId: r.tableViewId }));
  });
});
