/**
 * @jest-environment node
 *
 * `mechanical.unitFlows` (idea 268, "A system's terminal flow checked against
 * its unit"): the terminals' flows summed over the joins out of each unit's
 * source connector, printed beside the unit's scheduled flow. Before this,
 * nothing reported it; it was found by hand.
 */
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { unitFlows } from "../src/kit-unit-flow";
import { buildSheetSceneFor, DEFAULT_SETTINGS, executeCommand, withUpgradePolicy, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { SERVER_FEATURES } from "@permitzip/bim-sync";
import { defineScript, equipment, KIT_EXAMPLE_SOURCES, mechanical, parts, routes, runScript, sliceModel, units, type ScriptDefinition, type ScriptOutput } from "@permitzip/bim-script";
import example from "../examples/unit-terminal-flow";

const ft = units.ft;
const at = (x: number, y: number) => ({ x: ft(x), y: ft(y) });

function emptyModel(): ModelState {
  const m: ModelState = { modelId: "unit-flows", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  return withUpgradePolicy(
    () => true,
    () => {
      const res = executeCommand(m, { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
      if (!res.ok) throw new Error(res.error.message);
      return res.model;
    },
  );
}

async function reports(script: ScriptDefinition): Promise<Record<string, unknown>> {
  const slice = sliceModel(emptyModel(), script.manifest.reads, [], SERVER_FEATURES);
  const output = (await runScript(script, { slice, values: {}, scriptHash: "sha256:unit-flows" })) as ScriptOutput;
  return Object.fromEntries((output.report ?? []).map((r) => [r.label, r.value]));
}

/** HP-1 (2,000 CFM on its outlet) with a trunk, three 500 CFM diffusers and, when `grille`, a fourth terminal with no flow set. */
function heatPump(options: { readonly scheduled?: Record<string, number>; readonly grille?: boolean; readonly point?: number | null; readonly fallback?: boolean; readonly shared?: boolean }): ScriptDefinition {
  return defineScript({
    kind: "route",
    reads: { levels: true },
    parameters: {},
    run(ctx) {
      const hp = parts.part("Heat pump", { type: "2,000 CFM", category: "mechanical_equipment" });
      hp.box({ length: units.in(48), width: units.in(30), height: units.in(24) });
      if (options.fallback) hp.param("cfm", { label: "Design airflow", value: 1800, unit: "cfm" });
      hp.connector("front", { id: "supply", label: "Supply", domain: "duct", systemKind: "supply_air", shape: "rect", width: units.in(16), height: units.in(12), role: "source", ...(options.fallback ? {} : { flow: 2000 }) });
      const grille = parts.part("Sidewall grille", { type: "no flow set", category: "air_terminal" });
      grille.box({ length: units.in(12), width: units.in(12), height: units.in(6) });
      grille.connector("top", { id: "neck", label: "Neck", domain: "duct", systemKind: "supply_air", shape: "round", diameter: units.in(8), role: "load" });
      ctx.edit({ type: "save_part_types", label: "Test types", types: [{ typeId: "test.hp", definition: hp.build() }, { typeId: "test.grille", definition: grille.build() }] });
      const unit = equipment.place(ctx, { level: "L1", type: "test.hp", at: at(2, 10), height: ft(10), mark: "HP-1" });
      const second = options.shared ? equipment.place(ctx, { level: "L1", type: "test.hp", at: at(46, 10), height: ft(10), rotationDeg: 180, mark: "HP-2" }) : null;
      const trunk = routes.along(ctx, { level: "L1", domain: "duct", size: routes.rect(units.in(16), units.in(12)), system: { id: "sa-hp1", kind: "supply_air", name: "HP-1 supply" }, from: unit.connector("supply"), ...(second ? { to: second.connector("supply"), points: [] } : { points: [at(44, 10)] }) });
      const from = [12, 20, 28].map((x, i) => ({ part: equipment.place(ctx, { level: "L1", type: "builtin:supply-diffuser-24@1", at: at(x, 10), height: ft(9), mark: `SD-${i + 1}` }), cfm: 500 }));
      const fourth = options.grille
        ? { part: equipment.place(ctx, { level: "L1", type: "test.grille", at: at(36, 10), height: ft(9), mark: "SG-1" }) }
        : { part: equipment.place(ctx, { level: "L1", type: "builtin:supply-diffuser-24@1", at: at(36, 10), height: ft(9), mark: "SD-4" }), cfm: 500 };
      mechanical.connectDiffusers(ctx, { from: [...from, fourth], into: trunk.segment(1) });
      if (options.point !== undefined) {
        ctx.edit({ type: "create_load_point", points: [{ hostId: trunk.segment(1), port: "end", mark: "Future diffuser", values: options.point === null ? { gpm_fixed: 20 } : { cfm: options.point } }] });
      }
      const flows = mechanical.unitFlows(ctx, { units: ["HP-1"], ...(options.scheduled ? { scheduled: options.scheduled } : {}) });
      ctx.report("row", flows.units[0]);
      ctx.report("summary", flows.summary);
    },
  });
}

describe("mechanical.unitFlows", () => {
  it("reports the real Showcase supply and return separately and updates M-101 when a diffuser changes", async () => {
    const model = createShowcaseDemoModel("unit-flow-showcase");
    const sheet = (m: ModelState) => buildSheetSceneFor(m, "sheet-m101", { projectName: "Flow check" })
      .primitives.flatMap((p) => p.kind === "text" ? [p.text] : []);
    const partialRead = defineScript({
      kind: "route",
      reads: { kinds: ["part", "part_type", "run_segment", "run_fitting", "mep_system", "service_catalog"] },
      parameters: {},
      run(ctx) { mechanical.unitFlows(ctx, { units: ["rtu-1"] }); },
    });
    await expect(runScript(partialRead, {
      slice: sliceModel(model, partialRead.manifest.reads, [], SERVER_FEATURES), values: {}, scriptHash: "sha256:partial-flows",
    })).rejects.toThrow(/load_point.*reads.kinds/);
    const output = await runScript(example, {
      slice: sliceModel(model, example.manifest.reads, [], SERVER_FEATURES), values: {}, scriptHash: "sha256:terminal-flow-showcase",
    });
    expect(output.kind).toBe("edits");
    if (output.kind !== "edits") throw new Error("Expected a read-only report");
    expect(output.batches).toHaveLength(0);
    const rows = Object.fromEntries((output.report ?? []).map((r) => [r.label, r.value]));
    expect(rows.supply_air).toMatchObject({
      scheduledFlow: 2000, connectedFlow: 2000, difference: 0, state: "matches",
      terminals: [320, 320, 170, 170, 120, 120, 260, 100, 420].map((flow, index) => ({ partId: `sd-${index + 1}`, flow })),
    });
    expect(rows.return_air).toMatchObject({
      scheduledFlow: 1700, connectedFlow: 1700, difference: 0, state: "matches",
      terminals: [760, 310, 370, 260].map((flow, index) => ({ partId: `rg-${index + 1}`, flow })),
    });
    expect(sheet(model)).toEqual(expect.arrayContaining(["JOINED SUPPLY", "2000 CFM (matches)", "2,000 CFM"]));
    // Reduce one 170 CFM diffuser by 100 CFM. The return still matches its own schedule.
    const result = withUpgradePolicy(() => true, () => executeCommand(model, { type: "set_parameters", id: "sd-3", scope: "instance", values: { airflow: 70 } }));
    if (!result.ok) throw new Error(result.error.message);
    expect(sheet(result.model)).toContain("1900 CFM (100 short)");
    const after = unitFlows(result.model, { units: ["rtu-1"] });
    expect(after.units.find((row) => row.connector === "supply")).toMatchObject({ difference: -100, connectedFlow: 1900, state: "under" });
    expect(after.units.find((row) => row.connector === "return")).toMatchObject({ difference: 0, connectedFlow: 1700, state: "matches" });
    const partial = { ...model.elements };
    delete partial["sd-1"];
    const row = unitFlows({ ...model, elements: partial }, { units: ["RTU-1"] }).units.find((r) => r.connector === "supply");
    expect(row).toMatchObject({ state: "unknown", difference: null, connectedFlow: 1680 });
    expect(row?.line).toContain("incomplete network");
  }, 120_000);

  it("uses the part demand when the source connector has no flow", async () => {
    const r = await reports(heatPump({ fallback: true }));
    expect(r.row).toMatchObject({ scheduledFlow: 1800, scheduledFrom: "part_value", difference: 200, state: "over" });
  });

  it("withholds comparison on a duct shared by two sources", async () => {
    const r = await reports(heatPump({ shared: true }));
    expect(r.row).toMatchObject({ connectedFlow: 2000, sharedWith: ["HP-2"], state: "unknown", difference: null });
  });

  it("adds a load point on a duct end to the terminal demand", async () => {
    const r = await reports(heatPump({ point: 150 }));
    expect(r.row).toMatchObject({ connectedFlow: 2150, loadPoints: [{ flow: 150 }], difference: 150, state: "over" });
  });

  it("distinguishes zero CFM from a point without airflow", async () => {
    const zero = await reports(heatPump({ point: 0, scheduled: { "HP-1": 0 } }));
    expect(zero.row).toMatchObject({ connectedFlow: 2000, scheduledFlow: 0, loadPoints: [{ flow: 0 }], difference: 2000, state: "over" });
    const missing = await reports(heatPump({ point: null }));
    expect(missing.row).toMatchObject({ connectedFlow: 2000, loadPoints: [{ flow: null }], difference: null, state: "unknown" });
  });

  it("rejects malformed tolerance and schedule values before comparing", () => {
    const model = emptyModel();
    expect(() => unitFlows(model, { tolerance: -1 })).toThrow(/nonnegative/);
    expect(() => unitFlows(model, { scheduled: { "HP-1": NaN } })).toThrow(/finite/);
  });

  it("the worked example: four 500 CFM diffusers sum to HP-1's 2,000 CFM scheduled on its outlet", async () => {
    expect(KIT_EXAMPLE_SOURCES["unit-terminal-flow"]).toBeDefined();
    const r = await reports(example);
    expect(r["HP-1"]).toEqual({ connected: 2000, scheduled: 2000, from: "connector", state: "matches", line: "HP-1 supply air: 2000 CFM from 4 terminals, scheduled 2000 CFM (connector): matches" });
  });

  it("a schedule passed in is used over the unit's own value, and a shortfall is printed in the flow's unit", async () => {
    const r = await reports(heatPump({ scheduled: { "HP-1": 2400 } }));
    const row = r.row as { connectedFlow: number; scheduledFlow: number; scheduledFrom: string; difference: number; state: string; line: string; terminals: { name: string; flow: number }[] };
    expect(row.connectedFlow).toBe(2000);
    expect(row.scheduledFrom).toBe("given");
    expect(row.difference).toBe(-400);
    expect(row.state).toBe("under");
    expect(row.line).toBe("HP-1 supply air: 2000 CFM from 4 terminals, scheduled 2400 CFM (given): 400 CFM short");
    expect(row.terminals.map((t) => t.name)).toEqual(["SD-1", "SD-2", "SD-3", "SD-4"]);
  });

  it("a terminal with no flow is unknown, never zero: the sum is a lower bound and the unit is not compared", async () => {
    const r = await reports(heatPump({ grille: true }));
    const row = r.row as { connectedFlow: number; unknownTerminals: number; difference: number | null; state: string; line: string };
    expect(row.connectedFlow).toBe(1500);
    expect(row.unknownTerminals).toBe(1);
    expect(row.difference).toBeNull();
    expect(row.state).toBe("unknown");
    expect(row.line).toBe("HP-1 supply air: at least 1500 CFM from 4 terminals (1 with no flow set), scheduled 2000 CFM (connector): not compared");
    expect(r.summary).toBe("1 unit outlet: 0 match their scheduled flow, 0 do not, 1 could not be compared.");
  });
});
