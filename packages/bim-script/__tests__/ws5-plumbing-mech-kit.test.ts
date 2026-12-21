/**
 * @jest-environment node
 *
 * End-to-end verification of WS-5 (#209):
 *  - Pack-decoupled `plumbing` & `mechanical` kits in `@permitzip/bim-script`
 *  - Automatic self-clash guard in `self-clash.ts` + `runner.ts`
 *  - Script reference entries + under-slab view / schedule formula guidance
 *  - Worked commercial plumbing examples (`fuel-gas-hybrid-pressure`,
 *    `domestic-water-recirc-pressure-loss`, `commercial-kitchen-dwv-grease`)
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { activeLintRules, DEFAULT_LINT_CONFIG, LintEngine, type Finding } from "@permitzip/bim-lint";
import { SERVER_FEATURES } from "@permitzip/bim-sync";
import {
  builtinPartType,
  DEFAULT_SETTINGS,
  executeCommand,
  runNeighbours,
  withUpgradePolicy,
  type MepSystem,
  type ModelState,
  type PartInstance,
  type PartTypeDefinition,
  type Revision,
  type RunSegment,
} from "@permitzip/bim-kernel";
import {
  applySelfClashGuard,
  building,
  defineScript,
  equipment,
  evaluateSelfClashes,
  kitDeclarations,
  kitExample,
  KIT_EXAMPLE_SOURCES,
  mechanical,
  parts,
  plumbing,
  routes,
  RUNNER_CONTRACT,
  runScript,
  searchReference,
  sliceModel,
  units,
  withSelfClashGuard,
  type ScriptDefinition,
  type ScriptOutput,
  type ScriptRunner,
  type ScriptRunResult,
} from "@permitzip/bim-script";
import fuelGasHybridExample from "../examples/fuel-gas-hybrid-pressure";
import domesticWaterRecircExample from "../examples/domestic-water-recirc-pressure-loss";
import commercialKitchenDwvExample from "../examples/commercial-kitchen-dwv-grease";
import plumbingRiserExample from "../examples/plumbing-riser";

installFirstPartyAddOns();

function emptyModel(modelId = "ws5-test", withL1 = true): ModelState {
  let model: ModelState = {
    modelId,
    revision: 0 as Revision,
    elements: {},
    connections: [],
    settings: DEFAULT_SETTINGS,
  };
  if (withL1) {
    model = withUpgradePolicy(
      () => true,
      () => {
        const res = executeCommand(model, { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
        if (!res.ok) throw new Error(res.error.message);
        return res.model;
      },
    );
  }
  return model;
}

function applyOutput(model: ModelState, output: ScriptOutput): ModelState {
  if (output.kind !== "edits") return model;
  let current = model;
  withUpgradePolicy(
    () => true,
    () => {
      for (const batch of output.batches) {
        for (const cmd of batch.commands) {
          const res = executeCommand(current, cmd);
          if (!res.ok) {
            throw new Error(`Command ${cmd.type} failed: ${res.error.message}`);
          }
          current = res.model;
        }
      }
    },
  );
  return current;
}

function reportValue(output: ScriptOutput, label: string): unknown {
  return output.report?.find((r) => r.label === label)?.value;
}

function commandCount(output: ScriptOutput): number {
  if (output.kind !== "edits") return 0;
  return output.batches.reduce((n, b) => n + b.commands.length, 0);
}

async function execScript(
  model: ModelState,
  script: ScriptDefinition,
  opts?: { readonly failOnSelfClash?: boolean; readonly skipSelfClash?: boolean },
): Promise<{ readonly result: ScriptRunResult; readonly output?: ScriptOutput; readonly model: ModelState }> {
  const slice = sliceModel(model, script.manifest.reads, [], SERVER_FEATURES);
  const rawRunner: ScriptRunner = {
    id: "ws5-in-process",
    limits: RUNNER_CONTRACT,
    async run(req) {
      const t0 = Date.now();
      const output = await runScript(script, {
        slice: req.slice,
        values: req.values,
        scriptHash: req.scriptHash,
      });
      const bytes = Buffer.byteLength(JSON.stringify(output), "utf8");
      return { ok: true, output, bytes, ms: Date.now() - t0, manifest: script.manifest };
    },
  };
  const runner = opts?.skipSelfClash ? rawRunner : withSelfClashGuard(rawRunner);
  const result = await runner.run({
    source: "",
    scriptHash: "sha256:ws5-test",
    values: {},
    slice,
    failOnSelfClash: opts?.failOnSelfClash,
  });
  if (!result.ok) return { result, model };
  const output = result.output as ScriptOutput;
  return { result, output, model: applyOutput(model, output) };
}

describe("WS-5 architecture boundary", () => {
  it("packages/bim-script/src never directly imports plumbing or mechanical packs", () => {
    const srcDir = path.resolve(__dirname, "../src");
    const files = readdirSync(srcDir).filter((f) => f.endsWith(".ts"));
    const offenders: string[] = [];
    for (const file of files) {
      const text = readFileSync(path.join(srcDir, file), "utf8");
      if (/from\s+["']@permitzip\/bim-pack-(plumbing|mechanical)/.test(text)) {
        offenders.push(file);
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe("WS-5 plumbing kit (pack-decoupled)", () => {
  it("configures fuel gas, domestic water flowTest, DHWR, storm, and drainage via plumbing.setSystemDesign", async () => {
    const script = defineScript({
      kind: "layout",
      parameters: {},
      reads: { levels: true },
      run(ctx) {
        routes.along(ctx, {
          level: "L1",
          domain: "pipe",
          size: routes.pipe(units.in(1.25), "black_steel"),
          system: { id: "gas-1", kind: "natural_gas", name: "Fuel Gas" },
          height: units.ft(10),
          points: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(20), y: units.ft(0) }],
        });
        routes.along(ctx, {
          level: "L1",
          domain: "pipe",
          size: routes.pipe(units.in(2), "copper"),
          system: { id: "dcw-1", kind: "domestic_cold_water", name: "Cold Water" },
          height: units.ft(9),
          points: [{ x: units.ft(0), y: units.ft(4) }, { x: units.ft(20), y: units.ft(4) }],
        });
        routes.along(ctx, {
          level: "L1",
          domain: "pipe",
          size: routes.pipe(units.in(0.75), "copper"),
          system: { id: "dhwr-1", kind: "domestic_hot_water_return", name: "DHWR" },
          height: units.ft(8),
          points: [{ x: units.ft(0), y: units.ft(8) }, { x: units.ft(20), y: units.ft(8) }],
        });
        routes.along(ctx, {
          level: "L1",
          domain: "pipe",
          size: routes.pipe(units.in(4), "cast_iron"),
          system: { id: "storm-1", kind: "storm", name: "Storm" },
          height: units.ft(-2),
          slope: { rise: units.in(0.125), per: units.ft(1) },
          flow: "with_points",
          points: [{ x: units.ft(0), y: units.ft(12) }, { x: units.ft(20), y: units.ft(12) }],
        });

        plumbing.setSystemDesign(ctx, "gas-1", {
          fuel: "natural_gas",
          inletPressurePsi: 2,
          allowableDropPsi: 1,
          gasSizing: "longest_length",
          heatingValueBtuPerCf: 1000,
        });
        plumbing.setSystemDesign(ctx, "dcw-1", {
          demandCurve: "ipc_e_valve",
          staticPressurePsi: 68,
          fixedLossesPsi: 14,
          minFixturePressurePsi: 25,
          maxVelocityFps: 8,
          flowTest: {
            staticPsi: 68,
            residualPsi: 54,
            testGpm: 150,
            elevationFt: 0,
            safetyMarginPsi: 5,
            location: "Hydrant #4",
          },
        });
        plumbing.setSystemDesign(ctx, "dhwr-1", {
          maxVelocityFps: 4,
          waterTempF: 130,
          dhwr: {
            deltaTF: 10,
            heatLossBtuPerHrFt: 11.5,
            maxVelocityFps: 4,
            supplyTempF: 140,
            returnTempF: 130,
            pumpGpm: 5,
            pumpHeadFt: 10,
            bufferTankGal: 40,
          },
        });
        plumbing.setSystemDesign(ctx, "storm-1", {
          rainfallInPerHr: 4.5,
          slopes: [{ maxNominalIn: 12, inPerFt: 0.125 }],
        });
      },
    });

    const { result, model } = await execScript(emptyModel(), script);
    expect(result.ok).toBe(true);

    const gas = model.elements["gas-1"] as MepSystem;
    expect(gas.design?.pipe?.gasType).toBe("natural");
    expect(gas.design?.pipe?.inletPressureInWc).toBeCloseTo(2 * 27.6799, 1);
    expect(gas.design?.pipe?.gasSizing).toBe("longest_run");

    const dcw = model.elements["dcw-1"] as MepSystem;
    expect(dcw.design?.pipe?.demandCurve).toBe("ipc_e_valve");
    expect(dcw.design?.pipe?.supplyPressurePsi).toBe(68);
    expect(dcw.design?.pipe?.fixedLossesPsi).toBe(14);
    expect(dcw.design?.pipe?.minFixturePressurePsi).toBe(25);

    const dhwr = model.elements["dhwr-1"] as MepSystem;
    expect(dhwr.design?.pipe?.maxVelocityFps).toBe(4);
    expect(dhwr.design?.pipe?.waterTempF).toBe(130);

    const storm = model.elements["storm-1"] as MepSystem;
    expect(storm.design?.pipe?.rainfallInPerHr).toBe(4.5);
  });

  it("places gas regulators/shutoffs/drip legs, sizes hybrid gas systems, and returns plumbing.gasReport", async () => {
    const script = defineScript({
      kind: "layout",
      parameters: {},
      reads: { levels: true },
      run(ctx) {
        const meterPart = parts.part("Gas meter", { type: "2 psi", category: "pipe_accessory" });
        meterPart.box({ length: units.in(12), width: units.in(8), height: units.in(12) });
        meterPart.connector("front", {
          id: "g",
          label: "Gas Out",
          domain: "pipe",
          systemKind: "natural_gas",
          shape: "round",
          diameter: units.in(1),
          flowDirection: "out",
        });
        ctx.edit({
          type: "save_part_types",
          label: "Gas meter, 2 psi",
          types: [{ typeId: "test.gas.meter.2psi", definition: meterPart.build() }],
        });
        const meter = equipment.place(ctx, {
          level: "L1",
          type: "test.gas.meter.2psi",
          at: { x: units.ft(1), y: units.ft(10) },
          height: units.ft(9.5),
          mark: "GM-1",
        });
        const range = equipment.place(ctx, {
          level: "L1",
          type: "builtin:plumbing-gas-range@1",
          at: { x: units.ft(28), y: units.ft(4) },
          mark: "GR-1",
        });
        const fryer = equipment.place(ctx, {
          level: "L1",
          type: "builtin:plumbing-gas-fryer@1",
          at: { x: units.ft(36), y: units.ft(4) },
          mark: "GF-1",
        });
        const main = routes.along(ctx, {
          level: "L1",
          domain: "pipe",
          size: routes.pipe(units.in(1), "black_steel"),
          system: { id: "gas-1", kind: "natural_gas", name: "Fuel Gas" },
          height: units.ft(10),
          from: routes.atConnector(meter.id, "g"),
          points: [{ x: units.ft(40), y: units.ft(10) }],
        });
        const drop = routes.branch(ctx, {
          trunk: main.segment(1),
          face: "bottom",
          level: "L1",
          domain: "pipe",
          size: routes.pipe(units.in(0.75), "black_steel"),
          system: { id: "gas-1", kind: "natural_gas", name: "Fuel Gas" },
          height: units.ft(10),
          points: [
            { x: units.ft(18), y: units.ft(10), height: units.ft(10) },
            { x: units.ft(18), y: units.ft(10), height: units.ft(4) },
          ],
        });
        routes.connectInto(ctx, {
          from: [
            { elementId: range.id, port: "g" },
            { elementId: fryer.id, port: "g" },
          ],
          into: main.segment(1),
        });

        plumbing.setSystemDesign(ctx, "gas-1", {
          fuel: "natural_gas",
          inletPressurePsi: 2,
          allowableDropPsi: 1,
          gasSizing: "longest_length",
          fixtureTable: [
            { fixture: "Gas range", mbh: 220 },
            { fixture: "Gas fryer", mbh: 120 },
          ],
        });

        const drip = plumbing.placeAccessory(ctx, {
          segment: drop.segment(1),
          at: units.ft(2),
          kind: "drip_leg",
          nippleLength: units.in(4),
        });
        const shutoff = plumbing.placeAccessory(ctx, {
          segment: main.segment(1),
          at: units.ft(4),
          kind: "gas_shutoff",
        });
        const reg = plumbing.placeAccessory(ctx, {
          segment: main.segment(1),
          at: units.ft(14),
          kind: "gas_regulator",
          regulator: { role: "line", outletInWc: 7, dropInWc: 0.5, vent: "vent_limiter" },
        });

        const sized = plumbing.sizeSystem(ctx, { system: "gas-1", apply: true, fuelGasEdition: "2021" });
        const report = plumbing.gasReport(ctx, "gas-1", { fuelGasEdition: "2021" });

        ctx.report("result", {
          shutoff,
          reg,
          drip,
          ok: sized.ok,
          reason: sized.reason,
          issues: sized.issues,
          calcId: sized.calcId,
          applied: sized.applied,
          appliedCount: sized.appliedCount,
          totalMbh: report.totalMbh,
          zoneCount: report.zones.length,
        });
      },
    });

    const { result, output } = await execScript(emptyModel(), script);
    expect(result.ok).toBe(true);
    if (!result.ok || !output) return;
    const summary = reportValue(output, "result") as Record<string, unknown>;
    expect(summary.ok ? "ok" : JSON.stringify({ reason: summary.reason, issues: summary.issues })).toBe("ok");
    expect(summary.calcId).toBe("plumbing.gas_system");
    expect(Number(summary.totalMbh)).toBeGreaterThan(0);
    expect(Number(summary.zoneCount)).toBeGreaterThanOrEqual(2);
    expect(summary.applied).toBe(true);
  });

  it("places RPZ backflow, configures pipe insulation schedule, sizes water, and returns plumbing.waterReport", async () => {
    const script = defineScript({
      kind: "layout",
      parameters: {},
      reads: { levels: true },
      run(ctx) {
        const wc = equipment.place(ctx, {
          level: "L1",
          type: "builtin:plumbing-wc-flushometer@1",
          at: { x: units.ft(22), y: units.ft(4) },
          mark: "WC-1",
        });
        const lav = equipment.place(ctx, {
          level: "L1",
          type: "builtin:plumbing-lavatory@1",
          at: { x: units.ft(30), y: units.ft(4) },
          mark: "L-1",
        });
        const main = routes.along(ctx, {
          level: "L1",
          domain: "pipe",
          size: routes.pipe(units.in(2), "copper"),
          system: { id: "dcw-1", kind: "domestic_cold_water", name: "Cold Water" },
          height: units.ft(10),
          points: [
            { x: units.ft(0), y: units.ft(10) },
            { x: units.ft(34), y: units.ft(10) },
          ],
        });
        routes.connectInto(ctx, {
          from: [
            { elementId: wc.id, port: "cw" },
            { elementId: lav.id, port: "cw" },
          ],
          into: main.segment(1),
        });
        const rpz = plumbing.placeAccessory(ctx, {
          segment: main.segment(1),
          at: units.ft(5),
          kind: "rpz",
          mark: "RPZ-1",
        });
        plumbing.setSystemDesign(ctx, "dcw-1", {
          demandCurve: "ashrae_d",
          staticPressurePsi: 65,
          fixedLossesPsi: 14,
          minFixturePressurePsi: 25,
        });
        const ins = plumbing.setInsulationSchedule(ctx, {
          rows: [
            { systemKinds: ["domestic_cold_water"], belowNominal: units.in(4), thickness: units.in(0.5), material: "fiberglass" },
          ],
          source: "IECC 2021",
          applyToSystems: ["dcw-1"],
        });
        const sized = plumbing.sizeSystem(ctx, { system: "dcw-1", apply: true, plumbingEdition: "2021" });
        const report = plumbing.waterReport(ctx, "dcw-1", {
          plumbingEdition: "2021",
          pressure: {
            supplyPsi: 65,
            backflowLossPsi: 12,
            meterLossPsi: 4,
            criticalFixturePsi: 25,
            developedLength: units.ft(80),
          },
        });
        ctx.report("water", {
          rpzMode: rpz.mode,
          insSaved: ins.saved,
          insUpdated: ins.appliedSystems[0]?.updatedSegments ?? 0,
          sizedOk: sized.ok,
          sizedReason: sized.reason,
          sizedIssues: sized.issues,
          totalWsfu: report.totalWsfu,
          designGpm: report.designGpm,
          availablePsi: report.availablePsi,
        });
      },
    });

    const { result, output, model } = await execScript(emptyModel(), script);
    expect(result.ok).toBe(true);
    if (!result.ok || !output) return;
    const data = reportValue(output, "water") as Record<string, unknown>;
    expect(data.rpzMode).toBe("inline_part");
    expect(data.insSaved).toBe(true);
    expect(Number(data.insUpdated)).toBeGreaterThan(0);
    expect(data.sizedOk).toBe(true);
    expect(Number(data.totalWsfu)).toBeGreaterThan(0);
    expect(Number(data.designGpm)).toBeGreaterThan(0);
    expect(Number(data.availablePsi)).toBeGreaterThan(0);

    const settings = Object.values(model.elements).find(
      (e) => e.kind === "service_catalog" && e.entry.type === "plumbing_settings",
    );
    expect(settings).toBeDefined();
  });

  it("proposes & applies cleanouts, manages vertical stacks, and routes combustion vents", async () => {
    const script = defineScript({
      kind: "layout",
      parameters: {},
      reads: { levels: true },
      run(ctx) {
        routes.along(ctx, {
          level: "L1",
          domain: "pipe",
          size: routes.pipe(units.in(4), "cast_iron"),
          system: { id: "san-1", kind: "sanitary", name: "Sanitary" },
          height: units.ft(-2),
          slope: { rise: units.in(0.125), per: units.ft(1) },
          flow: "with_points",
          points: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(120), y: units.ft(0) }],
        });
        const cleanouts = plumbing.proposeCleanouts(ctx, { system: "san-1", spacing: units.ft(100), apply: true });

        const stack = routes.along(ctx, {
          level: "L1",
          domain: "pipe",
          size: routes.pipe(units.in(4), "cast_iron"),
          system: { id: "san-1", kind: "sanitary", name: "Sanitary" },
          height: units.ft(-1),
          points: [
            { x: units.ft(10), y: units.ft(12), height: units.ft(-1) },
            { x: units.ft(10), y: units.ft(12), height: units.ft(14) },
          ],
        });
        const named = plumbing.manageStack(ctx, {
          action: "name",
          pipeId: stack.segment(1),
          number: "S-1",
          name: "Core Soil Stack",
          serves: "Restrooms",
        });
        plumbing.manageStack(ctx, { action: "checks", baseClearanceDiameters: 10 });

        const wh = equipment.place(ctx, {
          level: "L1",
          type: "builtin:plumbing-water-heater-tank@1",
          at: { x: units.ft(30), y: units.ft(15) },
          mark: "WH-1",
        });
        const vent = plumbing.connectCombustionVent(ctx, {
          equipment: wh,
          level: "L1",
          termination: { x: units.ft(30), y: units.ft(20), height: units.ft(15) },
          exhaust: { diameter: units.in(4), material: "pvc" },
          intake: true,
        });

        ctx.report("dwv", {
          cleanoutSpots: cleanouts.spots.length,
          cleanoutsPlaced: cleanouts.placedIds.length,
          stackIds: named.stackIds,
          exhaustSegment: vent.exhaust.segment(1),
          intakeSegment: vent.intake?.segment(1) ?? null,
        });
      },
    });

    const { result, output } = await execScript(emptyModel(), script);
    expect(result.ok).toBe(true);
    if (!result.ok || !output) return;
    const data = reportValue(output, "dwv") as Record<string, unknown>;
    expect(Number(data.cleanoutSpots)).toBeGreaterThanOrEqual(1);
    expect(Number(data.cleanoutsPlaced)).toBeGreaterThanOrEqual(1);
    expect(Array.isArray(data.stackIds) && data.stackIds.length === 1).toBe(true);
    expect(typeof data.exhaustSegment).toBe("string");
    expect(typeof data.intakeSegment).toBe("string");
  });
});

describe("plumbing.connectCombustionVent intake start (#287)", () => {
  const TANK = "builtin:plumbing-water-heater-tank@1";

  function clearanceFindings(model: ModelState): Finding[] {
    const eng = new LintEngine(activeLintRules());
    eng.build(model, []);
    return eng.check({ config: { ...DEFAULT_LINT_CONFIG, ruleset: "issue" } }).filter((f) => f.rule === "clearance-intrusion");
  }

  function intakeSegments(model: ModelState): RunSegment[] {
    return Object.values(model.elements).filter((e): e is RunSegment => e.kind === "run_segment" && e.systemId === "comb-air-1");
  }

  function heaterOf(model: ModelState): PartInstance {
    const wh = Object.values(model.elements).find((e): e is PartInstance => e.kind === "part" && e.mark === "WH-1");
    if (!wh) throw new Error("WH-1 not placed");
    return wh;
  }

  /** The open (lowest) end of the intake: the start of its first segment. */
  function intakeOpenEnd(model: ModelState): { x: number; y: number; z: number } {
    const segs = intakeSegments(model);
    expect(segs.length).toBeGreaterThan(0);
    const ends = segs.flatMap((s) => [s.start, s.end]);
    return ends.reduce((lo, p) => (p.z < lo.z ? p : lo));
  }

  function ventScript(intake: Parameters<typeof plumbing.connectCombustionVent>[1]["intake"]): ScriptDefinition {
    return defineScript({
      kind: "layout",
      parameters: {},
      reads: { levels: true },
      run(ctx) {
        // The reference example for plumbing.connectCombustionVent.
        const wh = equipment.place(ctx, { level: "L1", type: TANK, at: { x: units.ft(8), y: units.ft(8) }, mark: "WH-1" });
        plumbing.connectCombustionVent(ctx, {
          equipment: wh,
          level: "L1",
          termination: { x: units.ft(8), y: units.ft(14), height: units.ft(14) },
          exhaust: { diameter: units.in(4), material: "pvc" },
          intake,
        });
      },
    });
  }

  it("starts a collar-less intake outside the heater and its clearance zones, toward +X by default", async () => {
    const { result, model } = await execScript(emptyModel("cv-default"), ventScript(true));
    expect(result.ok ? "ok" : result.message).toBe("ok");
    expect(clearanceFindings(model)).toEqual([]);
    const wh = heaterOf(model);
    const open = intakeOpenEnd(model);
    // 30 in. tank: its radius is 381 mm, so the open end must sit further out than that, on the +X side.
    expect(open.x - wh.position.x).toBeGreaterThan(381);
    expect(Math.abs(open.y - wh.position.y)).toBeLessThan(1);
  });

  it("starts the intake on the side of its termination offset, past the +Y service clearance", async () => {
    const { result, model } = await execScript(emptyModel("cv-plus-y"), ventScript({ offset: { x: units.ft(0), y: units.ft(2) } }));
    expect(result.ok ? "ok" : result.message).toBe("ok");
    expect(clearanceFindings(model)).toEqual([]);
    const wh = heaterOf(model);
    const open = intakeOpenEnd(model);
    // Tank radius (15 in.) plus the 24 in. burner service zone on +Y.
    expect(open.y - wh.position.y).toBeGreaterThan(39 * 25.4);
    expect(Math.abs(open.x - wh.position.x)).toBeLessThan(1);
  });

  it("places the open end at intake.start when a script gives one", async () => {
    const start = { x: units.ft(11), y: units.ft(9), height: units.ft(4) };
    const { result, model } = await execScript(emptyModel("cv-start"), ventScript({ start }));
    expect(result.ok ? "ok" : result.message).toBe("ok");
    expect(clearanceFindings(model)).toEqual([]);
    const open = intakeOpenEnd(model);
    expect(open.x).toBeCloseTo(11 * 304.8, 0);
    expect(open.y).toBeCloseTo(9 * 304.8, 0);
    expect(open.z).toBeCloseTo(4 * 304.8, 0);
  });

  it("refuses intake.start on a heater that has an intake collar, and says why", async () => {
    const script = defineScript({
      kind: "layout",
      parameters: {},
      reads: { levels: true },
      run(ctx) {
        const wh = equipment.place(ctx, { level: "L1", type: "builtin:plumbing-water-heater-gas-tankless@1", at: { x: units.ft(8), y: units.ft(8) }, mark: "WH-1" });
        plumbing.connectCombustionVent(ctx, {
          equipment: wh,
          level: "L1",
          termination: { x: units.ft(8), y: units.ft(14), height: units.ft(14) },
          intake: { start: { x: units.ft(11), y: units.ft(9) } },
        });
      },
    });
    await expect(execScript(emptyModel("cv-collar"), script)).rejects.toThrow(/WH-1 has an intake connector "intake".*Remove intake\.start/);
  });

  function ventAt(termination: { x: number; y: number }, intake: Parameters<typeof plumbing.connectCombustionVent>[1]["intake"]): ScriptDefinition {
    return defineScript({
      kind: "layout",
      parameters: {},
      reads: { levels: true },
      run(ctx) {
        const wh = equipment.place(ctx, { level: "L1", type: TANK, at: { x: units.ft(8), y: units.ft(8) }, mark: "WH-1" });
        plumbing.connectCombustionVent(ctx, {
          equipment: wh,
          level: "L1",
          termination: { x: units.ft(termination.x), y: units.ft(termination.y), height: units.ft(14) },
          exhaust: { diameter: units.in(4), material: "pvc" },
          intake,
        });
      },
    });
  }

  it("routes an intake whose termination is just past its start without a leg shorter than the shortest straight piece", async () => {
    // The intake terminates 600 mm south of the tank's centre: the start beside the tank on that side would leave a level run of only ~120 mm.
    const { result, model } = await execScript(emptyModel("cv-short-leg"), ventAt({ x: 8, y: 14 }, { offset: { x: units.ft(0), y: units.mm(-(6 * 304.8 + 600)) } }));
    expect(result.ok ? "ok" : result.message).toBe("ok");
    expect(clearanceFindings(model)).toEqual([]);
    const min = model.settings.minStraightMm;
    for (const s of intakeSegments(model)) expect(Math.hypot(s.end.x - s.start.x, s.end.y - s.start.y, s.end.z - s.start.z)).toBeGreaterThanOrEqual(min - 1e-3);
    const wh = heaterOf(model);
    const open = intakeOpenEnd(model);
    // It starts under its termination and rises straight to it, past the tank on the south.
    expect(wh.position.y - open.y).toBeCloseTo(600, 0);
    expect(Math.abs(open.x - wh.position.x)).toBeLessThan(1);
  });

  it("routes a straight-up roof vent with default intake offset when the intake start would leave an off-axis short leg", async () => {
    // Exhaust terminates directly above the tank heater's flue collar (80 mm south of tank centre),
    // so the default +2 ft intake termination is ~82 mm east and 80 mm south of the beside point (~115 mm < 150 mm).
    const script = defineScript({
      kind: "layout",
      parameters: {},
      reads: { levels: true },
      run(ctx) {
        const wh = equipment.place(ctx, { level: "L1", type: TANK, at: { x: units.ft(8), y: units.ft(8) }, mark: "WH-1" });
        plumbing.connectCombustionVent(ctx, {
          equipment: wh,
          level: "L1",
          termination: { x: units.ft(8), y: units.mm(8 * 304.8 - 80), height: units.ft(14) },
          exhaust: { diameter: units.in(4), material: "pvc" },
          intake: true,
        });
      },
    });
    const { result, model } = await execScript(emptyModel("cv-straight-up"), script);
    expect(result.ok ? "ok" : result.message).toBe("ok");
    expect(clearanceFindings(model)).toEqual([]);
    const min = model.settings.minStraightMm;
    for (const s of intakeSegments(model)) {
      expect(Math.hypot(s.end.x - s.start.x, s.end.y - s.start.y, s.end.z - s.start.z)).toBeGreaterThanOrEqual(min - 1e-3);
    }
  });

  it("keeps the tank's flue collar and the requested roof point when the point is directly above the tank centre", async () => {
    const { result, model } = await execScript(emptyModel("cv-offset-collar"), ventAt({ x: 8, y: 8 }, true));
    expect(result.ok ? "ok" : result.message).toBe("ok");
    const heater = heaterOf(model);
    const flue = Object.values(model.elements).filter((e): e is RunSegment => e.kind === "run_segment" && e.systemId === "flue-1");
    const first = flue.find((e) => e.links.start?.elementId === heater.id);
    const last = flue.find((e) => !e.links.end);
    expect(first?.start.y).toBeCloseTo(8 * 304.8 - 80, 1);
    expect(last?.end).toEqual({ x: 8 * 304.8, y: 8 * 304.8, z: 14 * 304.8 });
    expect(last?.start.x).toBe(last?.end.x);
    expect(last?.start.y).toBe(last?.end.y);
    expect(clearanceFindings(model)).toEqual([]);
  });

  it("snaps a slightly off-line intake termination within 10 mm onto a plumb riser instead of producing a slanted leg", async () => {
    const script = defineScript({
      kind: "layout",
      parameters: {},
      reads: { levels: true },
      run(ctx) {
        const wh = equipment.place(ctx, { level: "L1", type: TANK, at: { x: units.ft(8), y: units.ft(8) }, mark: "WH-1" });
        plumbing.connectCombustionVent(ctx, {
          equipment: wh,
          level: "L1",
          termination: { x: units.mm(8 * 304.8 + 5), y: units.ft(14), height: units.ft(14) },
          exhaust: { diameter: units.in(4), material: "pvc" },
          intake: {
            offset: { x: units.ft(0), y: units.mm(-(6 * 304.8 + 600)) },
          },
        });
      },
    });
    const { result, model } = await execScript(emptyModel("cv-off-line-plumb"), script);
    expect(result.ok ? "ok" : result.message).toBe("ok");
    expect(clearanceFindings(model)).toEqual([]);
    const open = intakeOpenEnd(model);
    expect(open.x).toBeCloseTo(8 * 304.8 + 5, 1);
    expect(open.y).toBeCloseTo(8 * 304.8 - 600, 1);
  });

  it("keeps the intake's level run off the flue's when the intake terminates along the flue's line", async () => {
    const { result, model } = await execScript(emptyModel("cv-inline"), ventAt({ x: 8, y: 14 }, { offset: { x: units.ft(0), y: units.ft(2) } }));
    expect(result.ok ? "ok" : result.message).toBe("ok");
    const level = (systemId: string) =>
      Object.values(model.elements).filter((e): e is RunSegment => e.kind === "run_segment" && e.systemId === systemId && Math.abs(e.end.z - e.start.z) < 1 && Math.hypot(e.end.x - e.start.x, e.end.y - e.start.y) > 1);
    const flue = level("flue-1");
    const intake = level("comb-air-1");
    expect(flue.length).toBeGreaterThan(0);
    expect(intake.length).toBeGreaterThan(0);
    // 4 in. flue and 4 in. intake: their level runs, both along x = 8 ft, sit at least a diameter apart in height.
    for (const f of flue) for (const i of intake) expect(Math.abs(i.start.z - f.start.z)).toBeGreaterThanOrEqual(4 * 25.4);
  });

  it("builds the fuel-gas-hybrid-pressure example with nothing in WH-1's clearances", async () => {
    const { result, model } = await execScript(emptyModel("cv-example", false), fuelGasHybridExample);
    expect(result.ok ? "ok" : result.message).toBe("ok");
    const wh = heaterOf(model);
    expect(clearanceFindings(model).filter((f) => f.elementIds.includes(wh.id))).toEqual([]);
  });

  describe("exhaust on a heater with no flue collar", () => {
    /** A model with WH-1: the built-in tank heater with its flue collar taken off (and, with `topZone: false`, its top clearance too). */
    function collarlessHeaterModel(modelId: string, opts: { readonly topZone: boolean }): ModelState {
      const tank = builtinPartType(TANK)?.definition;
      if (!tank) throw new Error("tank heater missing from the library");
      const partType: PartTypeDefinition = {
        ...tank,
        familyName: "Test collar-less heater",
        connectors: tank.connectors.filter((c) => c.id !== "flue"),
        clearances: (tank.clearances ?? []).filter((z) => opts.topZone || z.face !== "top"),
      };
      expect(partType.connectors.some((c) => /flue|exhaust|vent|intake|combustion/i.test(c.id))).toBe(false);
      let model = emptyModel(modelId);
      withUpgradePolicy(
        () => true,
        () => {
          const res = executeCommand(model, { type: "place_part", partId: "wh-1", typeId: "test:collarless-heater", partType, levelId: "L1", position: { x: 8 * 304.8, y: 8 * 304.8 }, mark: "WH-1" });
          if (!res.ok) throw new Error(res.error.message);
          model = res.model;
        },
      );
      return model;
    }

    function ventOn(spec: Partial<Parameters<typeof plumbing.connectCombustionVent>[1]>): ScriptDefinition {
      return defineScript({
        kind: "layout",
        parameters: {},
        reads: { levels: true, kinds: ["part"] },
        run(ctx) {
          plumbing.connectCombustionVent(ctx, {
            equipment: "wh-1",
            level: "L1",
            termination: { x: units.ft(8), y: units.ft(14), height: units.ft(14) },
            exhaust: { diameter: units.in(4), material: "pvc" },
            ...spec,
          });
        },
      });
    }

    function openEnd(model: ModelState, systemId: string): { x: number; y: number; z: number } {
      const ends = Object.values(model.elements)
        .filter((e): e is RunSegment => e.kind === "run_segment" && e.systemId === systemId)
        .flatMap((s) => [s.start, s.end]);
      expect(ends.length).toBeGreaterThan(0);
      return ends.reduce((lo, p) => (p.z < lo.z ? p : lo));
    }

    // 30 in. tank (radius 381 mm) with a 70 mm burner box on +X and a 50 mm recirculation stub on -X.
    const TANK_TOP_MM = 1828.8;

    it("starts the exhaust beside the heater, toward its termination and past the +Y service clearance, when its top clearance covers the top", async () => {
      const { result, model } = await execScript(collarlessHeaterModel("cv-ex-top", { topZone: true }), ventOn({}));
      expect(result.ok ? "ok" : result.message).toBe("ok");
      expect(clearanceFindings(model)).toEqual([]);
      const wh = heaterOf(model);
      const open = openEnd(model, "flue-1");
      // The termination is 6 ft to +Y: past the tank's radius (15 in.) and the 24 in. burner service zone on +Y.
      expect(open.y - wh.position.y).toBeGreaterThan(39 * 25.4);
      expect(Math.abs(open.x - wh.position.x)).toBeLessThan(1);
      expect(open.z).toBeCloseTo(TANK_TOP_MM, 0);
    });

    it("starts both a collar-less exhaust and intake clear of the heater's clearances, apart from each other", async () => {
      const { result, model } = await execScript(collarlessHeaterModel("cv-ex-both", { topZone: true }), ventOn({ intake: true }));
      expect(result.ok ? "ok" : result.message).toBe("ok");
      expect(clearanceFindings(model)).toEqual([]);
      const wh = heaterOf(model);
      const exhaust = openEnd(model, "flue-1");
      const intake = openEnd(model, "comb-air-1");
      expect(exhaust.y - wh.position.y).toBeGreaterThan(39 * 25.4);
      expect(intake.x - wh.position.x).toBeGreaterThan(381);
    });

    it("starts the exhaust on the side away from the intake's default side when its termination is straight above the heater", async () => {
      const overhead = { x: units.ft(8), y: units.ft(8), height: units.ft(14) };
      const { result, model } = await execScript(collarlessHeaterModel("cv-ex-over", { topZone: true }), ventOn({ termination: overhead }));
      expect(result.ok ? "ok" : result.message).toBe("ok");
      expect(clearanceFindings(model)).toEqual([]);
      const wh = heaterOf(model);
      const exhaust = openEnd(model, "flue-1");
      // An intake would take +X (its default offset); the exhaust takes -X, past the tank and its -X stub (431 mm from the centre).
      expect(wh.position.x - exhaust.x).toBeGreaterThan(431);
      expect(Math.abs(exhaust.y - wh.position.y)).toBeLessThan(1);
    });

    it("routes both open ends with no leg shorter than the shortest straight piece when the termination is straight above", async () => {
      const overhead = { x: units.ft(8), y: units.ft(8), height: units.ft(14) };
      const { result, model } = await execScript(collarlessHeaterModel("cv-ex-over-both", { topZone: true }), ventOn({ termination: overhead, intake: true }));
      expect(result.ok ? "ok" : result.message).toBe("ok");
      expect(clearanceFindings(model)).toEqual([]);
      const min = model.settings.minStraightMm;
      const segs = Object.values(model.elements).filter((e): e is RunSegment => e.kind === "run_segment");
      for (const s of segs) expect(Math.hypot(s.end.x - s.start.x, s.end.y - s.start.y, s.end.z - s.start.z)).toBeGreaterThanOrEqual(min - 1e-3);
      const wh = heaterOf(model);
      expect(openEnd(model, "comb-air-1").x - wh.position.x).toBeGreaterThan(381);
      expect(wh.position.x - openEnd(model, "flue-1").x).toBeGreaterThan(431);
    });

    it("keeps the exhaust on the heater's top centre when no clearance zone covers the top", async () => {
      const { result, model } = await execScript(collarlessHeaterModel("cv-ex-open", { topZone: false }), ventOn({}));
      expect(result.ok ? "ok" : result.message).toBe("ok");
      expect(clearanceFindings(model)).toEqual([]);
      const wh = heaterOf(model);
      const open = openEnd(model, "flue-1");
      expect(open.x).toBeCloseTo(wh.position.x, 0);
      expect(open.y).toBeCloseTo(wh.position.y, 0);
      expect(open.z).toBeCloseTo(TANK_TOP_MM, 0);
    });
  });
});

describe("WS-5 mechanical kit (pack-decoupled)", () => {
  it("replaces a rated pressure drop with a design drop or a loss coefficient", async () => {
    const script = defineScript({
      kind: "layout",
      parameters: {},
      reads: { levels: true },
      run(ctx) {
        const diffusers = [10, 20].map((x) => equipment.place(ctx, {
          level: "L1",
          type: "builtin:supply-diffuser-24@1",
          at: { x: units.ft(x), y: units.ft(10) },
          height: units.ft(9),
          mark: `SD-${x}`,
        }));
        mechanical.setPressureDrop(ctx, { parts: diffusers, drop: 0.1, atCfm: 300 });
        mechanical.setPressureDrop(ctx, { parts: diffusers[0]!, drop: 0.08 });
        mechanical.setPressureDrop(ctx, { parts: diffusers[1]!, lossCoefficient: 1.5 });
        ctx.report("ids", diffusers.map((d) => d.id));
      },
    });
    const { result, output, model } = await execScript(emptyModel(), script);
    expect(result.ok).toBe(true);
    if (!result.ok || !output) return;
    const [first, second] = reportValue(output, "ids") as [string, string];
    const design = (model.elements[first] as PartInstance).values;
    const coefficient = (model.elements[second] as PartInstance).values;
    expect(design["mechanical.pressure_drop"]).toBe(0.08);
    expect(design["mechanical.pressure_drop_airflow"]).toBeUndefined();
    expect(coefficient["mechanical.loss_coefficient"]).toBe(1.5);
    expect(coefficient["mechanical.pressure_drop"]).toBeUndefined();
    expect(coefficient["mechanical.pressure_drop_airflow"]).toBeUndefined();
  });

  it("sets duct design, connects diffusers with CFM, sizes ducts, inserts dampers & inline fans, and runs airBalance", async () => {
    const script = defineScript({
      kind: "layout",
      parameters: {},
      reads: { levels: true },
      run(ctx) {
        equipment.place(ctx, {
          level: "L1",
          type: "builtin:rtu-5-ton@2",
          at: { x: units.ft(4), y: units.ft(10) },
          mark: "RTU-1",
        });
        const supply = routes.along(ctx, {
          level: "L1",
          domain: "duct",
          size: routes.rect(units.in(12), units.in(10)),
          system: { id: "sa-1", kind: "supply_air", name: "Supply Air" },
          height: units.ft(10.5),
          points: [{ x: units.ft(8), y: units.ft(10) }, { x: units.ft(36), y: units.ft(10) }],
        });
        mechanical.setSystemDesign(ctx, "sa-1", {
          material: "galvanized",
          temperatureF: 55,
          sizing: { frictionInPer100Ft: 0.08, maxVelocityFpm: 1200, maxAspectRatio: 4 },
          insulation: { kind: "wrap", thickness: units.in(2), rValue: 6 },
        });

        const d1 = equipment.place(ctx, {
          level: "L1",
          type: "builtin:supply-diffuser-24@1",
          at: { x: units.ft(18), y: units.ft(10) },
          height: units.ft(9),
          mark: "SD-1",
        });
        const d2 = equipment.place(ctx, {
          level: "L1",
          type: "builtin:supply-diffuser-24@1",
          at: { x: units.ft(28), y: units.ft(10) },
          height: units.ft(9),
          mark: "SD-2",
        });
        const conn = mechanical.connectDiffusers(ctx, {
          from: [
            { part: d1, cfm: 400 },
            { part: d2, cfm: 400 },
          ],
          into: supply.segment(1),
        });

        const standaloneSize = mechanical.sizeDucts(ctx, {
          cfm: 1600,
          shape: "rect",
          holdHeight: units.in(12),
          frictionInPer100Ft: 0.08,
        });
        const appliedSize = mechanical.sizeDucts(ctx, {
          segments: [supply.segment(1)],
          cfm: 1600,
          holdHeight: units.in(12),
          apply: true,
        });

        const fireDamper = mechanical.placeDamper(ctx, {
          segment: supply.segment(1),
          at: units.ft(4),
          kind: "fire",
          mark: "FD-1",
        });

        const exhaust = routes.along(ctx, {
          level: "L1",
          domain: "duct",
          size: routes.round(units.in(10)),
          system: { id: "ea-1", kind: "exhaust_air", name: "Exhaust Air" },
          height: units.ft(10.5),
          points: [{ x: units.ft(8), y: units.ft(22) }, { x: units.ft(32), y: units.ft(22) }],
        });
        const inlineFan = mechanical.placeAccessory(ctx, {
          segment: exhaust.segment(1),
          at: units.ft(12),
          typeId: "builtin:inline-fan-10@1",
          mark: "EF-1",
        });

        const balance = mechanical.airBalance(ctx, { scope: "model" });

        ctx.report("mech", {
          connectedCount: conn.connectedCount,
          standaloneSuggested: standaloneSize.segments[0]?.suggested,
          appliedCount: appliedSize.appliedCount,
          fireDamperId: fireDamper.id,
          inlineFanId: inlineFan.id,
          balanceOk: balance.ok,
        });
      },
    });

    const { result, output, model } = await execScript(emptyModel(), script);
    expect(result.ok).toBe(true);
    if (!result.ok || !output) return;
    const data = reportValue(output, "mech") as Record<string, unknown>;
    expect(data.connectedCount).toBe(2);
    expect(data.standaloneSuggested).toBeDefined();
    expect(data.appliedCount).toBe(1);
    expect(data.balanceOk).toBe(true);

    const sa = model.elements["sa-1"] as MepSystem;
    expect(sa.design?.material).toBe("galvanized");
    expect(sa.design?.sizing?.frictionInPer100Ft).toBe(0.08);

    const fd = model.elements[String(data.fireDamperId)] as PartInstance | undefined;
    expect(fd?.kind).toBe("part");
    expect(fd?.mark).toBe("FD-1");

    const ef = model.elements[String(data.inlineFanId)] as PartInstance | undefined;
    expect(ef?.kind).toBe("part");
    expect(ef?.mark).toBe("EF-1");
  });
});

describe("WS-5 automatic self-clash guard (self-clash.ts + runner.ts)", () => {
  const clashingScript = defineScript({
    kind: "layout",
    parameters: {},
    reads: { levels: true },
    run(ctx) {
      routes.along(ctx, {
        level: "L1",
        domain: "pipe",
        size: routes.pipe(units.in(4), "cast_iron"),
        system: { id: "san-1", kind: "sanitary", name: "Sanitary" },
        height: units.ft(10),
        points: [{ x: units.ft(0), y: units.ft(10) }, { x: units.ft(20), y: units.ft(10) }],
      });
      routes.along(ctx, {
        level: "L1",
        domain: "pipe",
        size: routes.pipe(units.in(4), "copper"),
        system: { id: "dcw-1", kind: "domestic_cold_water", name: "Cold Water" },
        height: units.ft(10),
        points: [{ x: units.ft(10), y: units.ft(0) }, { x: units.ft(10), y: units.ft(20) }],
      });
    },
  });

  const cleanScript = defineScript({
    kind: "layout",
    parameters: {},
    reads: { levels: true },
    run(ctx) {
      routes.along(ctx, {
        level: "L1",
        domain: "pipe",
        size: routes.pipe(units.in(4), "cast_iron"),
        system: { id: "san-1", kind: "sanitary", name: "Sanitary" },
        height: units.ft(8),
        points: [{ x: units.ft(0), y: units.ft(10) }, { x: units.ft(20), y: units.ft(10) }],
      });
      routes.along(ctx, {
        level: "L1",
        domain: "pipe",
        size: routes.pipe(units.in(4), "copper"),
        system: { id: "dcw-1", kind: "domestic_cold_water", name: "Cold Water" },
        height: units.ft(10),
        points: [{ x: units.ft(10), y: units.ft(0) }, { x: units.ft(10), y: units.ft(20) }],
      });
    },
  });

  it("attaches structured selfClashes warnings on dry-run when script-routed pipes cross at the same elevation", async () => {
    const { result } = await execScript(emptyModel(), clashingScript);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.selfClashes).toBeDefined();
    expect(result.selfClashes?.total).toBeGreaterThan(0);
    expect(result.selfClashes?.checkedElementCount).toBeGreaterThanOrEqual(2);
    expect(result.selfClashes?.warnings[0]?.rule).toMatch(/^clash-(hard|self)$/);
    expect(result.selfClashes?.warnings[0]?.message).toBeTruthy();
  });

  it("fails the run with code self_clash when failOnSelfClash is enabled", async () => {
    const { result } = await execScript(emptyModel(), clashingScript, { failOnSelfClash: true });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("self_clash");
    expect(result.selfClashes?.total).toBeGreaterThan(0);
    expect(result.message).toMatch(/self-clash/i);
  });

  it("reports zero selfClashes and passes failOnSelfClash when crossing pipes have vertical clearance", async () => {
    const { result } = await execScript(emptyModel(), cleanScript, { failOnSelfClash: true });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.selfClashes?.total).toBe(0);
    expect(result.selfClashes?.checkedElementCount).toBeGreaterThanOrEqual(2);
  });

  it("skips clash evaluation when a script touches only architectural walls (no runs or parts)", async () => {
    const wallOnly = defineScript({
      kind: "layout",
      parameters: {},
      reads: { levels: true },
      run(ctx) {
        building.wall(ctx, {
          level: "L1",
          height: units.ft(10),
          thickness: units.in(6),
          from: { x: units.ft(0), y: units.ft(0) },
          to: { x: units.ft(20), y: units.ft(0) },
        });
      },
    });
    const { result } = await execScript(emptyModel(), wallOnly, { failOnSelfClash: true });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.selfClashes).toBeUndefined();
  });

  it("supports direct evaluateSelfClashes(before, output) and applySelfClashGuard inspection", async () => {
    const base = emptyModel();
    const { result, output } = await execScript(base, clashingScript, { skipSelfClash: true });
    expect(result.ok).toBe(true);
    if (!result.ok || !output) return;
    expect(result.selfClashes).toBeUndefined();
    const report = evaluateSelfClashes(base, output);
    expect(report.evaluated).toBe(true);
    expect(report.total).toBeGreaterThan(0);
    expect(report.warnings.length).toBe(report.total);

    const guarded = applySelfClashGuard(result, {
      slice: sliceModel(base, clashingScript.manifest.reads, [], SERVER_FEATURES),
      failOnSelfClash: true,
    });
    expect(guarded.ok).toBe(false);
    if (!guarded.ok) expect(guarded.code).toBe("self_clash");
  });
});

describe("WS-5 reference entries & error hints", () => {
  it("exposes plumbing & mechanical kits, under-slab viewBottom/viewDepth guidance, and schedule formula guidance", () => {
    const dts = kitDeclarations();
    expect(dts).toContain("PlumbingSystemDesignSpec");
    expect(dts).toContain("MechanicalSystemDesignSpec");
    expect(dts).toContain("setSystemDesign(");
    expect(dts).toContain("connectCombustionVent(");
    expect(dts).toContain("placeDamper(");

    const plumbHits = searchReference("plumbing.setSystemDesign");
    expect(plumbHits.some((e) => e.kind === "function" && e.name === "plumbing.setSystemDesign")).toBe(true);
    expect(searchReference("plumbing.sizeSystem").some((e) => e.kind === "function" && e.name === "plumbing.sizeSystem")).toBe(true);
    expect(searchReference("combustion vent").some((e) => e.kind === "function" && e.name === "plumbing.connectCombustionVent")).toBe(true);

    const mechHits = searchReference("mechanical.setSystemDesign");
    expect(mechHits.some((e) => e.kind === "function" && e.name === "mechanical.setSystemDesign")).toBe(true);
    expect(searchReference("mechanical.sizeDucts").some((e) => e.kind === "function" && e.name === "mechanical.sizeDucts")).toBe(true);
    expect(searchReference("fire damper").some((e) => e.kind === "function" && e.name === "mechanical.placeDamper")).toBe(true);

    const underSlabHits = searchReference("under-slab");
    expect(underSlabHits.some((r) => r.kind === "recipe" && /viewBottom.*viewDepth/i.test(r.name))).toBe(true);
    expect(underSlabHits.some((e) => e.kind === "function" && e.name === "documents.planView" && /viewDepthMm >= 0/i.test(e.summary))).toBe(true);

    for (const term of ["Fahrenheit", "round temperature"]) {
      expect(searchReference(term).some((hit) => hit.kind === "recipe" && hit.name.startsWith("Schedule column and formula syntax"))).toBe(true);
    }
    const schedHits = searchReference("schedule formula");
    expect(schedHits.some((r) => r.kind === "recipe" && /schedule/i.test(r.name))).toBe(true);
    expect(schedHits.some((e) => e.kind === "function" && e.name === "documents.schedule" && /curly braces/i.test(e.summary))).toBe(true);
  });
});

describe("WS-5 worked commercial plumbing examples", () => {
  it("registers all three worked examples in KIT_EXAMPLE_SOURCES and kitExample()", () => {
    for (const name of [
      "fuel-gas-hybrid-pressure",
      "domestic-water-recirc-pressure-loss",
      "commercial-kitchen-dwv-grease",
    ]) {
      expect(KIT_EXAMPLE_SOURCES[name]).toBeTruthy();
      expect(kitExample(name)?.source).toBe(KIT_EXAMPLE_SOURCES[name]);
    }
  });

  it("runs fuel-gas-hybrid-pressure end-to-end with zero self-clashes", async () => {
    const { result, output, model } = await execScript(emptyModel("ex-gas", false), fuelGasHybridExample, {
      failOnSelfClash: true,
    });
    expect(result.ok ? "ok" : result.message).toBe("ok");
    if (!result.ok || !output) return;
    expect(result.selfClashes?.total ?? 0).toBe(0);
    expect(commandCount(output)).toBeGreaterThan(15);
    const gasSegs = Object.values(model.elements).filter(
      (e): e is RunSegment => e.kind === "run_segment" && e.systemId === "gas-1",
    );
    expect(gasSegs.length).toBeGreaterThanOrEqual(4);
  });

  it("runs domestic-water-recirc-pressure-loss end-to-end with zero self-clashes", async () => {
    const { result, output, model } = await execScript(emptyModel("ex-water", false), domesticWaterRecircExample, {
      failOnSelfClash: true,
    });
    expect(result.ok ? "ok" : result.message).toBe("ok");
    if (!result.ok || !output) return;
    expect(result.selfClashes?.total ?? 0).toBe(0);
    expect(commandCount(output)).toBeGreaterThan(20);
    const dcw = model.elements["dcw-1"] as MepSystem | undefined;
    const dhwr = model.elements["dhwr-1"] as MepSystem | undefined;
    expect(dcw?.kind).toBe("mep_system");
    expect(dhwr?.kind).toBe("mep_system");
  });

  it("runs commercial-kitchen-dwv-grease end-to-end with zero self-clashes", async () => {
    const { result, output, model } = await execScript(emptyModel("ex-dwv", false), commercialKitchenDwvExample, {
      failOnSelfClash: true,
    });
    expect(result.ok ? "ok" : result.message).toBe("ok");
    if (!result.ok || !output) return;
    expect(result.selfClashes?.total ?? 0).toBe(0);
    expect(commandCount(output)).toBeGreaterThan(20);
    const san = model.elements["san-1"] as MepSystem | undefined;
    const gw = model.elements["gw-1"] as MepSystem | undefined;
    expect(san?.kind).toBe("mep_system");
    expect(gw?.kind).toBe("mep_system");
  });
});

/** The model checks an editor runs (lint, "issue" ruleset): their errors. */
function checkErrors(model: ModelState): string[] {
  const engine = new LintEngine(activeLintRules());
  engine.build(model);
  return engine
    .check({ config: { ...DEFAULT_LINT_CONFIG, ruleset: "issue" } })
    .filter((f) => f.severity === "error")
    .map((f) => `${f.rule}: ${f.message}`);
}

/** Reads the example's own calcs on the model it built, as a person would after it ran. */
const readCalcs = defineScript({
  kind: "layout",
  parameters: {},
  reads: { levels: true, kinds: ["run_segment", "run_fitting", "part", "part_type", "mep_system", "vertical_run", "service_link", "service_catalog"], calc: ["plumbing.gas_system", "plumbing.size_system", "plumbing.pipe_system"] },
  run(ctx) {
    const systems = new Set(ctx.model.ofKind("mep_system").map((s) => String(s.id)));
    if (systems.has("gas-1")) ctx.report("gas-1", { findings: plumbing.gasReport(ctx, "gas-1", { fuelGasEdition: "2021" }).findings });
    for (const id of ["dcw-1", "dhw-1", "dhwr-1"]) {
      if (!systems.has(id)) continue;
      const report = plumbing.waterReport(ctx, id, { plumbingEdition: "2021" });
      const sized = plumbing.sizeSystem(ctx, { system: id, apply: false, plumbingEdition: "2021" });
      ctx.report(id, { issues: report.issues, sized: sized.changes.length });
    }
    ctx.report("systems", [...systems].sort());
    ctx.label("Read the example's calcs");
  },
});

describe("#277 / #271: the worked examples pass their own checks", () => {
  it("names the undersized pipe in sizeSystem issues", async () => {
    const { model } = await execScript(emptyModel("size-issue-ids", false), domesticWaterRecircExample, { skipSelfClash: true });
    const main = Object.values(model.elements)
      .filter((e): e is RunSegment => e.kind === "run_segment" && e.systemId === "dhw-1" && e.size.shape === "pipe" && Math.abs(e.size.nominalMm - 19.05) < 0.5)
      .sort((a, b) => a.id.localeCompare(b.id))[0];
    if (!main) throw new Error("Missing hot-water main");
    const necked = applyOutput(model, {
      kind: "edits",
      batches: [{ label: "Neck the hot-water main", commands: [{
        type: "set_pipe_sizes", idPrefix: "neck", systemId: "dhw-1", sizes: [{ segmentId: main.id, nominalIn: 0.5 }],
      }] }],
    } as unknown as ScriptOutput);
    const read = defineScript({
      kind: "layout",
      parameters: {},
      reads: { calc: ["plumbing.size_system"] },
      run(ctx) {
        ctx.report("issues", plumbing.sizeSystem(ctx, { system: "dhw-1", plumbingEdition: "2021" }).issues);
      },
    });
    const { output } = await execScript(necked, read, { skipSelfClash: true });
    expect(reportValue(output!, "issues")).toContainEqual(expect.objectContaining({ elementIds: [main.id] }));
  });

  it("names the pipes on a gas zone's own sizing issues in sizeSystem issues", async () => {
    const { model } = await execScript(emptyModel("gas-issue-ids", false), fuelGasHybridExample, { skipSelfClash: true });
    const read = defineScript({
      kind: "layout",
      parameters: {},
      reads: { levels: true, kinds: ["run_segment", "run_fitting", "part", "part_type", "mep_system"], calc: ["plumbing.gas_system"] },
      run(ctx) {
        ctx.report("issues", plumbing.sizeSystem(ctx, { system: "gas-1", fuelGasEdition: "2021" }).issues);
      },
    });
    const { output } = await execScript(model, read, { skipSelfClash: true });
    const issues = reportValue(output!, "issues") as { message: string; elementIds: readonly string[] }[];
    // The zone from the meter has no table bundled for its pressure, so its pipes are sized by the equation.
    const equation = issues.filter((i) => /sized by the equation only/.test(i.message));
    expect(equation).not.toEqual([]);
    const gasPipes = new Set(Object.values(model.elements).filter((e) => e.kind === "run_segment" && e.systemId === "gas-1").map((e) => String(e.id)));
    for (const i of equation) {
      expect(i.elementIds.length).toBeGreaterThan(0);
      for (const id of i.elementIds) expect(gasPipes.has(id)).toBe(true);
    }
    expect(issues.filter((i) => i.elementIds.length === 0)).toEqual([]);
  });

  it("preserves exact 2 psi / 1 psi drop and 1.5 psi high-pressure classification through kit-to-calc round-trip", async () => {
    // Regression: kit-plumbing converted psi with 27.68 while gas-zones / IFGC read back with 27.7,
    // turning 2 psi into 1.999 psi (missing Table 402.4(28)) and 1.5 psi into low pressure (< 41.55 in. w.c.).
    const makeMeter = (ctx: Parameters<typeof building.level>[0]) => {
      const mp = parts.part("Gas meter", { type: "2 psi Commercial", category: "pipe_accessory" });
      mp.box({ length: units.in(14), width: units.in(10), height: units.in(12) });
      mp.connector("front", { id: "g", label: "Gas Outlet", domain: "pipe", systemKind: "natural_gas", shape: "round", diameter: units.in(1.25), flowDirection: "out" });
      ctx.edit({ type: "save_part_types", label: "Gas meter", types: [{ typeId: "test.gas.meter.2psi", definition: mp.build() }] });
      return "test.gas.meter.2psi";
    };
    const buildPropane2Psi = defineScript({
      kind: "layout",
      parameters: {},
      reads: { levels: true, kinds: ["run_segment", "run_fitting", "part", "part_type", "mep_system"], calc: ["plumbing.gas_system"] },
      run(ctx) {
        const L1 = building.level(ctx, { name: "Level 1", elevation: units.ft(0), id: "L1" });
        const sys = { id: "pg-2", kind: "natural_gas" as const, name: "Propane 2 PSI" };
        const meterType = makeMeter(ctx);
        const meter = equipment.place(ctx, { level: L1, type: meterType, at: { x: units.ft(0), y: units.ft(0) }, height: units.ft(8), mark: "GM-1" });
        const range = equipment.place(ctx, { level: L1, type: "builtin:plumbing-gas-range@1", at: { x: units.ft(14), y: units.ft(4) }, mark: "GR-1" });
        const main = routes.along(ctx, { level: L1, domain: "pipe", size: routes.pipe(units.in(1), "black_steel"), system: sys, height: units.ft(8.5), from: routes.atConnector(meter.id, "g"), points: [{ x: units.ft(20), y: units.ft(0) }] });
        routes.connectInto(ctx, { from: [{ elementId: range.id, port: "g" }], into: main.segment(1) });
        plumbing.setSystemDesign(ctx, "pg-2", { fuel: "propane", inletPressurePsi: 2, allowableDropPsi: 1, gasSizing: "longest_length", fixtureTable: [{ fixture: "Gas range", mbh: 220 }] });
      },
    });
    const { model: m2 } = await execScript(emptyModel("gas-2psi-roundtrip", false), buildPropane2Psi, { skipSelfClash: true });
    const size2 = defineScript({
      kind: "layout",
      parameters: {},
      reads: { levels: true, kinds: ["run_segment", "run_fitting", "part", "part_type", "mep_system"], calc: ["plumbing.gas_system"] },
      run(ctx) {
        const res = plumbing.sizeSystem(ctx, { system: "pg-2", fuelGasEdition: "2021" });
        const raw = res.raw as { readonly ok: boolean; readonly run?: { readonly detail?: unknown } };
        ctx.report("sizing", raw.ok ? (raw.run?.detail ?? null) : null);
      },
    });
    const r2 = await execScript(m2, size2, { skipSelfClash: true });
    const sizing2 = reportValue(r2.output!, "sizing") as { zones: readonly { inlet: string; allowableDrop: string; highPressure: boolean; table: string | null }[] };
    expect(sizing2.zones[0]).toMatchObject({ inlet: "2 psi", allowableDrop: "1 psi", highPressure: true });
    expect(sizing2.zones[0]?.table).toContain("402.4(27)");

    // 1.5 psi via Measure (`units.of("pressure", 1.5, "psi")`) must classify as high pressure (IFGC 402.4 Eq. 4-2).
    const build15Psi = defineScript({
      kind: "layout",
      parameters: {},
      reads: { levels: true, kinds: ["run_segment", "run_fitting", "part", "part_type", "mep_system"], calc: ["plumbing.gas_system"] },
      run(ctx) {
        const L1 = building.level(ctx, { name: "Level 1", elevation: units.ft(0), id: "L1" });
        const sys = { id: "ng-15", kind: "natural_gas" as const, name: "Natural Gas 1.5 PSI" };
        const meterType = makeMeter(ctx);
        const meter = equipment.place(ctx, { level: L1, type: meterType, at: { x: units.ft(0), y: units.ft(0) }, height: units.ft(8), mark: "GM-1" });
        const range = equipment.place(ctx, { level: L1, type: "builtin:plumbing-gas-range@1", at: { x: units.ft(14), y: units.ft(4) }, mark: "GR-1" });
        const main = routes.along(ctx, { level: L1, domain: "pipe", size: routes.pipe(units.in(1), "black_steel"), system: sys, height: units.ft(8.5), from: routes.atConnector(meter.id, "g"), points: [{ x: units.ft(20), y: units.ft(0) }] });
        routes.connectInto(ctx, { from: [{ elementId: range.id, port: "g" }], into: main.segment(1) });
        plumbing.setSystemDesign(ctx, "ng-15", {
          fuel: "natural_gas",
          inletPressure: units.of("pressure", 1.5, "psi"),
          allowableDrop: units.of("pressure", 0.5, "psi"),
          gasSizing: "longest_length",
          fixtureTable: [{ fixture: "Gas range", mbh: 220 }],
        });
      },
    });
    const { model: m15 } = await execScript(emptyModel("gas-15psi-roundtrip", false), build15Psi, { skipSelfClash: true });
    const size15 = defineScript({
      kind: "layout",
      parameters: {},
      reads: { levels: true, kinds: ["run_segment", "run_fitting", "part", "part_type", "mep_system"], calc: ["plumbing.gas_system"] },
      run(ctx) {
        const res = plumbing.sizeSystem(ctx, { system: "ng-15", fuelGasEdition: "2021" });
        const raw = res.raw as { readonly ok: boolean; readonly run?: { readonly detail?: unknown } };
        ctx.report("sizing", raw.ok ? (raw.run?.detail ?? null) : null);
      },
    });
    const r15 = await execScript(m15, size15, { skipSelfClash: true });
    const sizing15 = reportValue(r15.output!, "sizing") as { zones: readonly { inlet: string; highPressure: boolean }[] };
    expect(sizing15.zones[0]).toMatchObject({ inlet: "1.5 psi", highPressure: true });
  });

  it("fuel-gas-hybrid-pressure: every appliance is downstream of the line regulator, and the model has no check errors", async () => {
    const { output, model } = await execScript(emptyModel("ex-gas-own", false), fuelGasHybridExample, { skipSelfClash: true });
    expect((output?.report ?? []).filter((r) => /not all connected/.test(r.label))).toEqual([]);
    const read = await execScript(model, readCalcs, { skipSelfClash: true });
    const gas = reportValue(read.output!, "gas-1") as { findings: { severity: string; message: string }[] };
    expect(gas.findings.filter((f) => f.severity === "error").map((f) => f.message)).toEqual([]);
    expect(checkErrors(model)).toEqual([]);
  });

  it("domestic-water-recirc-pressure-loss: the heater feeds the hot water main and takes the return, no pipe is over its velocity limit, and the model has no check errors", async () => {
    const { output, model } = await execScript(emptyModel("ex-water-own", false), domesticWaterRecircExample, { skipSelfClash: true });
    expect((output?.report ?? []).filter((r) => /not all connected/.test(r.label))).toEqual([]);
    const wh = Object.values(model.elements).find((e): e is PartInstance => e.kind === "part" && e.mark === "WH-1");
    // Each of the heater's water connectors has a pipe or fitting on it.
    for (const port of ["cw", "hw", "hwr"]) expect({ port, joined: runNeighbours(model.elements, `${wh?.id}#${port}`).length > 0 }).toEqual({ port, joined: true });
    const read = await execScript(model, readCalcs, { skipSelfClash: true });
    for (const id of ["dcw-1", "dhw-1", "dhwr-1"]) {
      const sys = reportValue(read.output!, id) as { issues: { severity: string; message: string }[] };
      expect({ id, issues: sys.issues.filter((i) => /No water source|over the .* limit/.test(i.message)).map((i) => i.message) }).toEqual({ id, issues: [] });
      expect(sys.issues.filter((i) => i.severity === "error")).toEqual([]);
    }
    expect(checkErrors(model)).toEqual([]);
  });

  it("domestic-water-recirc-pressure-loss: the report and the sizer agree on the branches (the sizer changes nothing, and the report finds no pipe too fast)", async () => {
    const { model } = await execScript(emptyModel("ex-water-agree", false), domesticWaterRecircExample, { skipSelfClash: true });
    const read = await execScript(model, readCalcs, { skipSelfClash: true });
    const dhw = reportValue(read.output!, "dhw-1") as { issues: { message: string }[]; sized: number };
    expect(dhw.sized).toBe(0);
    expect(dhw.issues.filter((i) => /go up a size/.test(i.message))).toEqual([]);
  });

  it("domestic-water-recirc-pressure-loss: waterReport's issues name their elements, and a pipe really over 5 ft/s is flagged with its id where the sizer goes up a size", async () => {
    const readHot = defineScript({
      kind: "layout",
      parameters: {},
      reads: { levels: true, kinds: ["run_segment", "run_fitting", "part", "part_type", "mep_system"], calc: ["plumbing.size_system", "plumbing.pipe_system"] },
      run(ctx) {
        const report = plumbing.waterReport(ctx, "dhw-1", { plumbingEdition: "2021" });
        ctx.report("issues", report.issues);
        ctx.report("proposals", report.proposals.map((p) => ({ segmentId: p.segmentId, change: p.change })));
        ctx.label("Read the hot water report");
      },
    });
    type Issue = { severity: string; message: string; elementIds?: readonly string[] };
    const { model } = await execScript(emptyModel("ex-water-ids", false), domesticWaterRecircExample, { skipSelfClash: true });
    const before = await execScript(model, readHot, { skipSelfClash: true });
    const issuesBefore = reportValue(before.output!, "issues") as Issue[];
    // As built, no hot pipe is over its limit, and every issue the report does give carries its ids.
    expect(issuesBefore.filter((i) => /ft\/s/.test(i.message))).toEqual([]);
    for (const i of issuesBefore) expect(Array.isArray(i.elementIds)).toBe(true);

    // Neck the hot main's first pipe from 3/4" to 1/2": 5.7 gpm through it runs well over 5 ft/s.
    const main = Object.values(model.elements)
      .filter((e): e is RunSegment => e.kind === "run_segment" && e.systemId === "dhw-1" && e.size.shape === "pipe" && Math.abs(e.size.nominalMm - 19.05) < 0.5)
      .sort((a, b) => String(a.id).localeCompare(String(b.id)))[0];
    expect(main).toBeDefined();
    const necked = applyOutput(model, { kind: "edits", batches: [{ label: "neck", commands: [{ type: "set_pipe_sizes", idPrefix: "neck", systemId: "dhw-1", sizes: [{ segmentId: main!.id, nominalIn: 0.5 }] }] }] } as unknown as ScriptOutput);
    const after = await execScript(necked, readHot, { skipSelfClash: true });
    const fast = (reportValue(after.output!, "issues") as Issue[]).filter((i) => /ft\/s, over the 5 ft\/s limit/.test(i.message));
    expect(fast.map((i) => i.elementIds)).toContainEqual([main!.id]);
    for (const i of fast) {
      const id = i.elementIds?.[0];
      expect(id).toBeDefined();
      // The sizer agrees: every pipe the report flags as too fast is one it would make bigger.
      expect((reportValue(after.output!, "proposals") as { segmentId: string; change: string }[]).find((p) => p.segmentId === id)?.change).toBe("up");
    }
  });

  it("plumbing-riser: every fixture is vented, the stack check reads the 3\" stack (not a lavatory's tail), and the model has no check errors", async () => {
    const { output, model } = await execScript(emptyModel("ex-riser-own", false), plumbingRiserExample, { skipSelfClash: true });
    expect((output?.report ?? []).filter((r) => /not all connected/.test(r.label))).toEqual([]);
    const errors = checkErrors(model);
    expect(errors.filter((e) => /stack-vent-check/.test(e))).toEqual([]);
    expect(errors).toEqual([]);
  });

  it("commercial-kitchen-dwv-grease: every fixture's trap is vented, the floor sinks and floor drain too, and the model has no check errors", async () => {
    const { output, model } = await execScript(emptyModel("ex-kitchen-own", false), commercialKitchenDwvExample, { skipSelfClash: true });
    expect((output?.report ?? []).filter((r) => /not all connected/.test(r.label))).toEqual([]);
    const fixtures = Object.values(model.elements).filter((e): e is PartInstance => e.kind === "part" && /^(WC|L|SK|FS|MS|FD)-/.test(e.mark));
    expect(fixtures.map((f) => f.mark).sort()).toEqual(["FD-CW1", "FS-CW1", "FS-G1", "L-1", "MS-1", "SK-3", "WC-1", "WC-2"]);
    // Each fixture's vent connector has a vent pipe or fitting on it.
    for (const f of fixtures) {
      const onVent = runNeighbours(model.elements, `${f.id}#v`).some((nb) => {
        const el = model.elements[nb];
        return (el?.kind === "run_segment" || el?.kind === "run_fitting") && el.systemId === "vent-1";
      });
      expect({ fixture: f.mark, vented: onVent }).toEqual({ fixture: f.mark, vented: true });
    }
    const errors = checkErrors(model);
    expect(errors.filter((e) => /unvented-fixture-trap/.test(e))).toEqual([]);
    expect(errors).toEqual([]);
  });
});

describe("routes.connectInto: a source that can't join is named in the preview", () => {
  it("connects the ones that fit and reports the one left out, with the kernel's reason", async () => {
    const script = defineScript({
      kind: "route",
      parameters: {},
      reads: { levels: true },
      run(ctx) {
        const L1 = building.level(ctx, { name: "Level 1", elevation: units.ft(0) });
        const lav = equipment.place(ctx, { level: L1, type: "builtin:plumbing-lavatory@1", at: { x: units.ft(20), y: units.ft(3) }, mark: "L-1" });
        const wh = equipment.place(ctx, { level: L1, type: "builtin:plumbing-water-heater-tank@1", at: { x: units.ft(6), y: units.ft(20) }, mark: "WH-1" });
        const main = routes.along(ctx, { level: L1, domain: "pipe", size: routes.pipe(units.in(1), "copper"), system: { id: "dhw-1", kind: "domestic_hot_water", name: "Domestic Hot Water" }, height: units.ft(9.67), points: [{ x: units.ft(8), y: units.ft(14) }, { x: units.ft(30), y: units.ft(14) }] });
        // WH-1's hot water outlet is west of where the main starts: it can't tee in square.
        routes.connectInto(ctx, { from: [{ elementId: wh.id, port: "hw" }, { elementId: lav.id, port: "hw" }], into: main.segment(1) });
        ctx.label("Hot water main");
      },
    });
    const { output } = await execScript(emptyModel("partial-into", false), script, { skipSelfClash: true });
    const note = output?.report?.find((r) => /not all connected/.test(r.label));
    expect(note?.label).toMatch(/^Step \d+ \(connect_into\): not all connected$/);
    expect(String(note?.value)).toMatch(/^Connected 1 of 2; 1 not connected\. WH-1's hot water can't join/);
  });
});
