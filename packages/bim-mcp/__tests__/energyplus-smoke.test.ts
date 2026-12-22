/**
 * @jest-environment node
 *
 * EnergyPlus smoke run: the hvac-zone-map example (a ducted split heat pump
 * serving two rooms as one air loop, a PTAC with electric heat, a heat-pump
 * VPAK) compiles to epJSON that EnergyPlus 26.1 reads, sizes and simulates on
 * its design days with no severe error.
 *
 * The full Showcase export runs too: its windows include one that crosses a
 * room line (written once per room) and one cut to fit under a ceiling, which
 * EnergyPlus refuses unless each fits inside its base surface.
 *
 * A design-day run of the Showcase on ideal-loads systems returns coil loads
 * with outdoor air: the latent load and outdoor-air flow are read from
 * EnergyPlus, and each zone draws the governing ventilation rate written for it.
 *
 * The rtu-real-performance example's rooftop unit runs from its published
 * capacity tables: the coil load EnergyPlus reports is compared with the table
 * at the same entering air, with two stages, short of capacity, and with the
 * reheat coil holding a humidity setpoint.
 *
 * The return-plenum example's rooms return through a ceiling plenum: the unit's
 * return air is warmer than with the same rooms in duct, and the heat picked up
 * is reported.
 *
 * Needs the EnergyPlus binary: `MUTINYBIM_ENERGYPLUS_BIN`, else `energyplus`
 * on the PATH; skipped otherwise. CI's EnergyPlus job installs 26.1.0 and sets
 * MUTINYBIM_ENERGYPLUS=required, so there a missing binary fails instead of
 * skipping.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { RECORDED_UNITS, createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { analysisResultOf, analysisResultStatus, executeCommand, withUpgradePolicy, type AnalysisResultElement, type ModelState } from "@permitzip/bim-kernel";
import { RETURN_AIR_PATH_PARAM, UNIT_AIR_ANALYSIS, readUnitAirStates, unitAirPath, unitAirStatesCommands, type ThermalSolveResult, compileModelToEpJson, coolingCapacityAt, parseEnergyPlusSummaryOutput, planThermalLoadWriteback, sumThermalSpaceLoads, type HvacSystemResult } from "@permitzip/bim-pack-thermal";
import { unitEnergyReport } from "@permitzip/bim-pack-mechanical";
import { convert } from "@permitzip/bim-units";
import { KIT_EXAMPLE_SOURCES, RUNNER_CONTRACT } from "@permitzip/bim-script";
import { LocalScriptRunner } from "@permitzip/bim-script-runner/local";
import { runExample } from "../src/examples";

const REPO_ROOT = resolve(__dirname, "../../..");
const REQUIRED = process.env.MUTINYBIM_ENERGYPLUS === "required";
const BIN = process.env.MUTINYBIM_ENERGYPLUS_BIN || "energyplus";
const version = spawnSync(BIN, ["--version"], { encoding: "utf8" });
const ready = version.status === 0 && /EnergyPlus, Version 26\.1/.test(version.stdout);

describe("energyplus-smoke", () => {
  (REQUIRED && !ready ? it : it.skip)("EnergyPlus 26.1 was required here, but the binary isn't there", () => {
    throw new Error(`MUTINYBIM_ENERGYPLUS=required, but ${BIN} --version did not report EnergyPlus 26.1 (${version.error?.message ?? version.stdout ?? ""})`);
  });

  const live = ready ? describe : describe.skip;
  live("with EnergyPlus 26.1", () => {
    // Made here, not at registration, so a run without EnergyPlus starts no runner.
    let runner: LocalScriptRunner | undefined;
    let dir = "";
    beforeAll(() => {
      installFirstPartyAddOns();
      runner = new LocalScriptRunner({ repoRoot: REPO_ROOT, limits: RUNNER_CONTRACT });
      dir = mkdtempSync(join(tmpdir(), "energyplus-smoke-"));
    });
    afterAll(() => {
      runner?.dispose();
      rmSync(dir, { recursive: true, force: true });
    });

    it("simulates the hvac-zone-map example's air loop, PTAC and PTHP with no severe error", async () => {
      const { model } = await runExample(KIT_EXAMPLE_SOURCES["hvac-zone-map"] ?? "", { repoRoot: REPO_ROOT, modelId: "hvac-zone-map", ...(runner ? { runner } : {}) });
      const compiled = compileModelToEpJson(model, { hvacMode: "auto" });
      const objects = compiled.epJson as Record<string, Record<string, unknown> | undefined>;
      expect(Object.keys(objects["AirLoopHVAC:UnitarySystem"] ?? {})).toHaveLength(1);
      expect(Object.keys(objects["ZoneHVAC:PackagedTerminalAirConditioner"] ?? {})).toHaveLength(1);
      expect(Object.keys(objects["ZoneHVAC:PackagedTerminalHeatPump"] ?? {})).toHaveLength(1);
      const input = join(dir, "in.epJSON");
      writeFileSync(input, compiled.jsonText);
      const run = spawnSync(BIN, ["-d", join(dir, "out"), input], { encoding: "utf8", timeout: 300_000 });
      const err = readFileSync(join(dir, "out", "eplusout.err"), "utf8");
      const severe = err.split("\n").filter((l) => /\*\* (Severe|\s*Fatal)/.test(l));
      expect({ status: run.status, severe }).toEqual({ status: 0, severe: [] });
      expect(err).toMatch(/EnergyPlus Completed Successfully-- \d+ Warning; 0 Severe Errors/);
      // The unitary system and both packaged terminal units were read and sized.
      const eio = readFileSync(join(dir, "out", "eplusout.eio"), "utf8");
      expect(eio).toMatch(/AirLoopHVAC:UnitarySystem, AHU_AHU-1_UNITARYSYSTEM/i);
      expect(eio).toMatch(/ZoneHVAC:PackagedTerminalAirConditioner, PTAC_PTAC-1/i);
      expect(eio).toMatch(/ZoneHVAC:PackagedTerminalHeatPump, PTHP_VPAK-1/i);
    }, 600_000);

    const withDrawThroughFan = (model: ModelState, typeId: string): ModelState => {
      const type = model.elements[typeId];
      if (type?.kind !== "part_type") throw new Error("Missing packaged unit type");
      const sections = ["mixing_box", "cooling_coil", "heating_coil", "fan"].map((role, order) => ({ id: `s${order}`, name: `Section ${order + 1}`, role, order, params: {} }));
      return { ...model, elements: { ...model.elements, [type.id]: { ...type, definition: { ...type.definition, sections } } } };
    };

    it("simulates the same air handler with its fan after the coils, as its sections show it", async () => {
      const { model } = await runExample(KIT_EXAMPLE_SOURCES["hvac-zone-map"] ?? "", { repoRoot: REPO_ROOT, modelId: "hvac-draw-through", ...(runner ? { runner } : {}) });
      const ahu = Object.values(model.elements).find((e) => e.kind === "part" && e.mark === "AHU-1");
      const type = ahu?.kind === "part" ? model.elements[ahu.typeId] : undefined;
      if (type?.kind !== "part_type") throw new Error("the example has no AHU-1");
      const sectioned = withDrawThroughFan(model, type.id);
      const compiled = compileModelToEpJson(sectioned, { hvacMode: "auto" });
      const [unitary] = Object.values((compiled.epJson as Record<string, Record<string, Record<string, unknown>>>)["AirLoopHVAC:UnitarySystem"] ?? {});
      expect(unitary?.fan_placement).toBe("DrawThrough");
      const input = join(dir, "draw-through.epJSON");
      writeFileSync(input, compiled.jsonText);
      const out = join(dir, "draw-through-out");
      const run = spawnSync(BIN, ["-d", out, input], { encoding: "utf8", timeout: 300_000 });
      const err = readFileSync(join(out, "eplusout.err"), "utf8");
      const severe = err.split("\n").filter((l) => /\*\* (Severe|\s*Fatal)/.test(l));
      expect({ status: run.status, severe }).toEqual({ status: 0, severe: [] });
      expect(err).toMatch(/EnergyPlus Completed Successfully-- \d+ Warning; 0 Severe Errors/);
    }, 600_000);

    it("simulates the full Showcase export with no severe error, every window inside its base surface", () => {
      const compiled = compileModelToEpJson(createShowcaseDemoModel("energyplus-smoke-showcase"), { hvacMode: "auto" });
      // The window across the 219A / 219B room line is written once per room, and reported.
      const split = compiled.openingFits.filter((f) => f.elementId === "win-dh-noc-e1");
      expect(split.map((f) => f.split)).toEqual([true, true]);
      const input = join(dir, "showcase.epJSON");
      writeFileSync(input, compiled.jsonText);
      const out = join(dir, "showcase-out");
      const run = spawnSync(BIN, ["-d", out, input], { encoding: "utf8", timeout: 300_000 });
      const err = readFileSync(join(out, "eplusout.err"), "utf8");
      const severe = err.split("\n").filter((l) => /\*\* (Severe|\s*Fatal)/.test(l));
      expect({ status: run.status, severe }).toEqual({ status: 0, severe: [] });
      expect(err).not.toMatch(/not fully enclosed|entered zone volumes differ/i);
      expect(err).toMatch(/EnergyPlus Completed Successfully-- \d+ Warning; 0 Severe Errors/);
    }, 600_000);

    it("matches the Showcase's recorded unit air states to a fresh run", () => {
      const model = createShowcaseDemoModel("energyplus-smoke-recorded");
      const compiled = compileModelToEpJson(model, { hvacMode: "auto" });
      const input = join(dir, "recorded.epJSON");
      writeFileSync(input, compiled.jsonText);
      const out = join(dir, "recorded-out");
      const run = spawnSync(BIN, ["--design-day", "-d", out, input], { encoding: "utf8", timeout: 300_000 });
      expect(run.status).toBe(0);
      const states = readUnitAirStates(compiled.hvacReport, readFileSync(join(out, "eplusout.eso"), "utf8"));
      const fresh = RECORDED_UNITS.flatMap((mark) => states.filter((u) => u.equipmentMark === mark));
      expect(fresh.map((u) => u.equipmentMark)).toEqual(RECORDED_UNITS);
      if (process.env.RECORD_SHOWCASE_ENERGY === "1") {
        const units = fresh.map((u) => ({ ...u, values: u.values.map((v) => (v.value === null ? v : { ...v, value: Number(v.value.toPrecision(5)) })) }));
        const list = (items: readonly unknown[]): string => `[\n${items.map((x) => `        ${JSON.stringify(x)},\n`).join("")}      ]`;
        const body = units.map(({ values, parts, ...rest }) => `    {\n      ...${JSON.stringify(rest)},\n      parts: ${list(parts)},\n      values: ${list(values)},\n    },\n`).join("");
        writeFileSync(
          join(REPO_ROOT, "packages/bim-first-party/src/seed/showcase-unit-energy.recorded.ts"),
          `// SPDX-License-Identifier: Apache-2.0\n// Recorded from a real EnergyPlus run of the Showcase by the energyplus-smoke test. Don't edit it by hand.\nexport const RECORDED_UNIT_ENERGY = {\n  engineVersion: "26.1.0",\n  ranAt: "${new Date().toISOString()}",\n  units: [\n${body}  ],\n};\n`,
        );
        return;
      }
      for (const unit of fresh) {
        const saved = analysisResultOf(model.elements, unit.equipmentId, UNIT_AIR_ANALYSIS)!;
        expect(analysisResultStatus(model, saved)).toBe("current");
        expect(saved.parts).toEqual(unit.parts);
        expect(saved.values.map((v) => [v.mode, v.key, v.quantity, v.reason])).toEqual(unit.values.map((v) => [v.mode, v.key, v.quantity, v.reason]));
        const off = unit.values.filter((v, i) => {
          const was = saved.values[i]?.value;
          if (v.value === null || typeof was !== "number") return v.value !== was;
          return Math.abs(v.value - was) > (v.unit === "degC" ? 0.5 : Math.max(Math.abs(v.value) * 0.05, 1e-4));
        });
        expect(off).toEqual([]);
      }
    }, 600_000);

    it("holds minimum outdoor air on a humid 76 °F day above the unit's economizer limit", async () => {
      const { model } = await runExample(KIT_EXAMPLE_SOURCES["rtu-real-performance"] ?? "", { repoRoot: REPO_ROOT, modelId: "economizer-limit", ...(runner ? { runner } : {}) });
      const rtu = Object.values(model.elements).find((e) => e.kind === "part" && e.mark === "RTU-C1");
      const type = rtu?.kind === "part" ? model.elements[rtu.typeId] : undefined;
      if (type?.kind !== "part_type") throw new Error("the example has no RTU-C1");
      /** Outdoor airflow at a stated design condition, as a multiple of the unit's minimum. */
      const testDay = (name: string, limits: Record<string, number>, db = 24.8, wb = 23.6, range = 1) => {
        const typeValues = { ...type.definition.typeValues, economizer: true, ...limits };
        const compiled = compileModelToEpJson({ ...model, elements: { ...model.elements, [type.id]: { ...type, definition: { ...type.definition, typeValues } } } }, { hvacMode: "auto" });
        const epJson = structuredClone(compiled.epJson) as Record<string, Record<string, Record<string, unknown>>>;
        const [controller] = Object.values(epJson["Controller:OutdoorAir"]!);
        const days = epJson["SizingPeriod:DesignDay"]!;
        const [summer] = Object.values(days).filter((d) => d.day_type === "SummerDesignDay");
        epJson["SizingPeriod:DesignDay"] = { ...days, ECONOMIZER_DAY: { ...summer, maximum_dry_bulb_temperature: db, daily_dry_bulb_temperature_range: range, humidity_condition_type: "WetBulb", wetbulb_or_dewpoint_at_maximum_dry_bulb: wb } };
        const watch = { mass: "System Node Mass Flow Rate", temp: "System Node Temperature", rh: "System Node Relative Humidity" };
        epJson["Output:Variable"] = Object.fromEntries(Object.values(watch).map((variable_name, i) => [`Watch ${i}`, { key_value: controller!.actuator_node_name, variable_name, reporting_frequency: "Hourly" }]));
        const input = join(dir, `${name}.epJSON`);
        writeFileSync(input, JSON.stringify(epJson));
        const out = join(dir, `${name}-out`);
        const run = spawnSync(BIN, ["-d", out, input], { encoding: "utf8", timeout: 300_000 });
        expect({ status: run.status, severe: readFileSync(join(out, "eplusout.err"), "utf8").split("\n").filter((l) => /\*\* (Severe|\s*Fatal)/.test(l)) }).toEqual({ status: 0, severe: [] });
        const lines = readFileSync(join(out, "eplusout.eso"), "utf8").split("\n");
        const id = (variable: string) => lines.find((l) => l.includes(`,${variable} [`))!.split(",")[0];
        const day = lines.slice(lines.findIndex((l) => /^1,ECONOMIZER_DAY,/i.test(l)));
        const series = (variable: string) => {
          const key = `${id(variable)},`;
          const end = day.findIndex((l, i) => i > 0 && l.startsWith("1,"));
          return (end > 0 ? day.slice(0, end) : day).filter((l) => l.startsWith(key)).map((l) => Number(l.split(",")[1]));
        };
        const minimumKgS = (controller!.minimum_outdoor_air_flow_rate as number) * 1.2;
        const [mass, temp, rh] = [series(watch.mass), series(watch.temp), series(watch.rh)];
        return mass.map((kgS, i) => ({ timesMinimum: kgS / minimumKgS, tempC: temp[i]!, rh: rh[i]! })).filter((h) => h.timesMinimum > 0.01);
      };
      // Without a limit the export compares dry bulb only: cooler than the return air, so the damper opens on wet air.
      const unlimited = testDay("economizer-no-limit", {});
      const open = unlimited.filter((h) => h.tempC > convert(74, "degF", "degC") && h.rh > 80 && h.timesMinimum > 1.5);
      expect(open.length).toBeGreaterThan(0);
      for (const [name, limits] of [["dry-bulb", { economizer_high_limit_f: 70 }], ["enthalpy", { economizer_high_limit_btu_lb: 28 }]] as const) {
        const limited = testDay(`economizer-${name}-limit`, limits);
        expect(limited.length).toBeGreaterThan(0);
        expect(Math.max(...limited.map((h) => h.timesMinimum))).toBeLessThan(1.05);
      }
      // Outdoor enthalpy below the cutoff is insufficient when the air is warmer than the return.
      const hot = testDay("economizer-hot-dry", { economizer_high_limit_btu_lb: 28 }, 29, 14, 0);
      expect(hot.length).toBeGreaterThan(0);
      expect(Math.min(...hot.map((h) => h.tempC))).toBeGreaterThan(28);
      expect(Math.max(...hot.map((h) => h.timesMinimum))).toBeLessThan(1.05);
      const cool = testDay("economizer-cool-dry", { economizer_high_limit_btu_lb: 28 }, 20, 13, 0);
      expect(cool.some((h) => h.timesMinimum > 1.5)).toBe(true);
    }, 600_000);

    describe("a rooftop unit with published capacity tables", () => {
      let example: ModelState;
      beforeAll(async () => {
        example = (await runExample(KIT_EXAMPLE_SOURCES["rtu-real-performance"] ?? "", { repoRoot: REPO_ROOT, modelId: "rtu-real-performance", ...(runner ? { runner } : {}) })).model;
      }, 600_000);

      type Curves = Record<string, { values?: number[] }>;
      /** The example with its unit's capacity tables or placed values changed. */
      const variant = (curves: (c: Curves) => Curves, values: Record<string, unknown> = {}): ModelState => ({
        ...example,
        elements: Object.fromEntries(
          Object.entries(example.elements).map(([id, el]) => {
            if (el.kind === "part_type" && el.definition.curves) return [id, { ...el, definition: { ...el.definition, curves: curves(structuredClone(el.definition.curves) as Curves) } }];
            if (el.kind === "part" && el.mark === "RTU-C1") return [id, { ...el, values: { ...el.values, ...values } }];
            return [id, el];
          }),
        ) as ModelState["elements"],
      });
      const coolingOnly = (c: Curves): Curves => Object.fromEntries(Object.entries(c).filter(([k]) => k.startsWith("cooling_")));
      const simulate = (name: string, model: ModelState): { system: HvacSystemResult; compiled: ReturnType<typeof compileModelToEpJson> } => {
        const compiled = compileModelToEpJson(model, { hvacMode: "auto" });
        const input = join(dir, `${name}.epJSON`);
        writeFileSync(input, compiled.jsonText);
        const out = join(dir, `${name}-out`);
        const run = spawnSync(BIN, ["--design-day", "-d", out, input], { encoding: "utf8", timeout: 300_000 });
        const err = readFileSync(join(out, "eplusout.err"), "utf8");
        expect({ status: run.status, severe: err.split("\n").filter((l) => /\*\* (Severe|\s*Fatal)/.test(l)) }).toEqual({ status: 0, severe: [] });
        expect(err).not.toMatch(/Coil control failed|Maximum iterations/);
        const parsed = parseEnergyPlusSummaryOutput(compiled, undefined, readFileSync(join(out, "eplustbl.csv"), "utf8"), readFileSync(join(out, "eplusout.eso"), "utf8"));
        expect(parsed.hvacSystems).toHaveLength(1);
        return { system: parsed.hvacSystems![0]!, compiled };
      };
      const table = (compiled: ReturnType<typeof compileModelToEpJson>) => compiled.hvacReport[0]!.coolingTables!.stages[1]!;

      it("reports the actual coil inlet on a draw-through unit with published performance tables", () => {
        const model = variant(coolingOnly);
        const part = Object.values(model.elements).find((e) => e.kind === "part" && e.mark === "RTU-C1");
        if (part?.kind !== "part") throw new Error("Missing RTU-C1");
        const { system, compiled } = simulate("rtu-draw-through", withDrawThroughFan(model, part.typeId));
        const nodes = compiled.hvacReport[0]?.nodes;
        expect(nodes?.coilEntering).toBe(nodes?.mixedAir);
        expect(system.unavailable).toEqual([]);
        expect(system.cooling?.states.coilEntering).toBeDefined();
        expect(system.cooling?.states.coilEntering).toEqual(system.cooling?.states.mixedAir);
      }, 600_000);

      it("runs both stages, and a short unit flat out at its published capacity", () => {
        const { system, compiled } = simulate("rtu-stages", variant(coolingOnly));
        expect(Object.keys((compiled.epJson as Record<string, object>)["Coil:Cooling:DX:CurveFit:Speed"]!)).toHaveLength(2);
        expect(system.dehumidification).toBeNull();
        expect(system.unavailable).toEqual([]);
        expect(system.cooling!.loadFraction!).toBeLessThan(1);
        // 250 cfm of outdoor air is delivered.
        expect(convert(system.cooling!.states.outdoorAir!.airflowM3PerS, "m3/s", "cfm")).toBeCloseTo(250, 0);

        // 0.55 of the capacity can't hold the rooms: stage 2 runs all hour, so its load is its capacity.
        const short = simulate("rtu-short", variant((c) => Object.fromEntries(Object.entries(coolingOnly(c)).map(([k, v]) => [k, v.values ? { ...v, values: v.values.map((x) => x * 0.55) } : v]))));
        const cooling = short.system.cooling!;
        expect(cooling).toMatchObject({ stage: 2, stageFraction: 1, runtimeFraction: 1 });
        expect(short.system.zones.some((z) => z.coolingUnmetHours! > 0)).toBe(true);
        const fit = short.compiled.hvacTopology!.equipment.find((e) => e.equipmentMark === "RTU-C1")!.coolingTable!.stages.find((f) => f.stage === 2)!;
        if (cooling.available) {
          expect(Math.abs(cooling.loadFraction! - 1) * 100).toBeLessThan(fit.residual.totalMaxPct + 1);
          expect(Math.abs(cooling.coilSensibleW / cooling.available.grossSensibleW - 1) * 100).toBeLessThan(fit.residual.sensibleMaxPct + 1);
        } else throw new Error(JSON.stringify(short.system.unavailable));
      }, 600_000);

      it("dries the rooms with the reheat coil, by the humidity setpoint it is given", () => {
        const at = (rh: number) => simulate(`rtu-reheat-${rh}`, variant((c) => c, { dehumidification_setpoint_rh_pct: rh }));
        const loose = at(70);
        const tight = at(55);
        const reheatHours = (s: HvacSystemResult) => (s.dehumidification!.hours.subcooling ?? 0) + (s.dehumidification!.hours.hot_gas_reheat ?? 0);
        expect(reheatHours(tight.system)).toBeGreaterThan(reheatHours(loose.system));
        expect(Math.max(...tight.system.zones.map((z) => z.maxRelativeHumidityPct!))).toBeLessThan(Math.max(...loose.system.zones.map((z) => z.maxRelativeHumidityPct!)));
        // One summer design day: no more than 24 compressor hours, though EnergyPlus leaves the runtime set after the coil stops.
        expect(Object.values(tight.system.dehumidification!.hours).reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(24);

        // At the peak the coil is the published normal and reheat capacity in the share EnergyPlus reports.
        const { cooling, dehumidification } = tight.system;
        const { mode, share } = dehumidification!.atPeak!;
        expect(mode).not.toBe("cooling");
        const on = cooling!.states.coilEntering!;
        const entering = { airflowCfm: 2000, edbF: convert(on.dryBulbC, "degC", "degF"), ewbF: convert(on.wetBulbC, "degC", "degF"), odbF: convert(cooling!.outdoorDryBulbC!, "degC", "degF") };
        const stage = table(tight.compiled);
        const normal = coolingCapacityAt(stage, entering);
        const dry = coolingCapacityAt(stage.modes[mode as "subcooling" | "hot_gas_reheat"]!, entering);
        if (!normal.ok || !dry.ok) throw new Error(JSON.stringify([normal, dry]));
        const blendedW = convert(normal.grossTotalBtuh * (1 - share) + dry.grossTotalBtuh * share, "Btu/h", "W");
        expect(Math.abs(cooling!.coilTotalW / (blendedW * cooling!.runtimeFraction) - 1)).toBeLessThan(0.03);
        expect(Math.abs(cooling!.available!.grossTotalW / blendedW - 1)).toBeLessThan(0.001);
        // What the simulation leaves out is in the summary.
        const limits = tight.compiled.hvacTopology!.equipment.find((e) => e.equipmentMark === "RTU-C1")!.coolingTable!.dehumidification!.limits.join(" ");
        expect(limits).toMatch(/runs at stage 2 only/);
        expect(limits).toMatch(/only while the control zone calls for cooling/);
      }, 600_000);

      it.each(["blow_through", "draw_through"] as const)("saves a %s unit's air states, out of date after a change and current after a new run", (fan) => {
        const path = unitAirPath({ fan, economizer: true, relief: "barometric", filterMerv: 13, reheat: "hot_gas", heat: "electric", smokeDetectors: ["supply", "return"] });
        // A loose humidity setpoint, so that normal cooling runs alone for part of the design day.
        const base = variant((c) => c, { dehumidification_setpoint_rh_pct: 70 });
        const unit = Object.values(base.elements).find((e) => e.kind === "part" && e.mark === "RTU-C1")!;
        const typeId = unit.kind === "part" ? unit.typeId : undefined;
        const retype = (m: ModelState, change: (d: Record<string, unknown>) => object): ModelState => {
          const type = m.elements[typeId!]!;
          if (type.kind !== "part_type") throw new Error("no unit type");
          return { ...m, revision: m.revision + 1, elements: { ...m.elements, [typeId!]: { ...type, definition: { ...type.definition, ...change(type.definition as unknown as Record<string, unknown>) } } } } as ModelState;
        };
        const model = retype(base, () => path);
        /** Simulates the model and saves the unit's result in it, as the script runner does. */
        const runAndSave = (name: string, m: ModelState): { model: ModelState; saved: AnalysisResultElement } => {
          const { compiled } = simulate(name, m);
          const eso = readFileSync(join(dir, `${name}-out`, "eplusout.eso"), "utf8");
          const solved = { status: "succeeded", engineVersion: "26.1.0", watchedElementIds: compiled.watchedElementIds, unitAirStates: readUnitAirStates(compiled.hvacReport, eso) } as unknown as ThermalSolveResult;
          const [command] = unitAirStatesCommands(m, solved, { ranAt: "2026-01-15T12:00:00.000Z" });
          const done = withUpgradePolicy(() => true, () => executeCommand(m, command!));
          if (!done.ok) throw new Error(done.error.message);
          return { model: done.model, saved: analysisResultOf(done.model.elements, unit.id, UNIT_AIR_ANALYSIS)! };
        };
        const first = runAndSave(`rtu-states-${fan}`, model);
        const value = (r: AnalysisResultElement, mode: string, key: string, quantity: string) => {
          const v = r.values.find((x) => x.mode === mode && x.key === key && x.quantity === quantity);
          if (typeof v?.value !== "number") throw new Error(`${mode} ${key} ${quantity}: ${v?.reason ?? "not in the result"}`);
          return v.value;
        };
        expect(analysisResultStatus(first.model, first.saved)).toBe("current");
        // The air warms across the fan and cools across the coil, in the order the unit has them.
        const [fanEntering, coilEntering] = fan === "blow_through" ? ["mixing_box", "supply_fan"] : ["cooling_coil", "mixing_box"];
        const db = (key: string) => value(first.saved, "cooling", key, "dry_bulb");
        expect(db("supply_fan")).toBeGreaterThan(db(fanEntering!));
        expect(db("cooling_coil")).toBeLessThan(db(coilEntering!) - 3);
        // Air side and coil side agree: airflow, enthalpy change and coil load are from different EnergyPlus reports.
        const flow = value(first.saved, "cooling", "cooling_coil", "airflow");
        const sensible = flow * 1.2 * 1006 * (db(coilEntering!) - db("cooling_coil"));
        expect(Math.abs(sensible / value(first.saved, "cooling", "cooling_coil", "coil_sensible") - 1)).toBeLessThan(0.08);
        for (const v of first.saved.values) expect(v.value !== null || !!v.reason).toBe(true);

        // A smaller coil: the saved result, and the sheet that prints it, are out of date until the model is run again.
        const sheet = (m: ModelState) => {
          const type = m.elements[typeId!]!;
          if (unit.kind !== "part" || type.kind !== "part_type") throw new Error("no unit");
          return unitEnergyReport(m.elements, unit, type.definition);
        };
        expect(sheet(first.model).status).toBe("current");
        const changed = retype(first.model, (d) => ({ curves: Object.fromEntries(Object.entries(d.curves as Curves).map(([k, v]) => [k, v.values ? { ...v, values: v.values.map((x) => x * 0.8) } : v])) }));
        expect(sheet(changed).status).toBe("out_of_date");
        expect(analysisResultStatus(changed, first.saved)).toBe("out_of_date");
        const second = runAndSave(`rtu-states-${fan}-changed`, changed);
        expect(analysisResultStatus(second.model, second.saved)).toBe("current");
        expect(second.saved.values).not.toEqual(first.saved.values);
        expect(sheet(second.model)).toMatchObject({ status: "current" });
        expect(sheet(second.model).groups).not.toEqual(sheet(first.model).groups);
        expect(second.saved.parts).toEqual(first.saved.parts);
      }, 900_000);

      it("leaves the reheat modes out when no humidity setpoint is stated, and says so", () => {
        const model = variant((c) => c, { dehumidification_setpoint_rh_pct: undefined });
        const compiled = compileModelToEpJson(model, { hvacMode: "auto" });
        expect((compiled.epJson as Record<string, unknown>)["ZoneControl:Humidistat"]).toBeUndefined();
        expect(compiled.warnings.join(" ")).toMatch(/RTU-C1: subcooling reheat and hot gas reheat left out of the simulation because no humidity setpoint is stated/);
        const stated = compileModelToEpJson(model, { hvacMode: "auto", indoorRelativeHumidity: 0.6 });
        expect(stated.hvacReport[0]!.dehumidification).toEqual({ setpointRhPct: 60, modes: ["subcooling", "hot_gas_reheat"] });
      });
    });

    it("returns the return-plenum example's air through the plenum, and reports the heat it picks up", async () => {
      const { model } = await runExample(KIT_EXAMPLE_SOURCES["return-plenum"] ?? "", { repoRoot: REPO_ROOT, modelId: "return-plenum", ...(runner ? { runner } : {}) });
      const simulate = (name: string, m: ModelState): HvacSystemResult => {
        const compiled = compileModelToEpJson(m, { hvacMode: "auto" });
        const input = join(dir, `${name}.epJSON`);
        writeFileSync(input, compiled.jsonText);
        const out = join(dir, `${name}-out`);
        const run = spawnSync(BIN, ["--design-day", "-d", out, input], { encoding: "utf8", timeout: 300_000 });
        const err = readFileSync(join(out, "eplusout.err"), "utf8");
        expect({ status: run.status, severe: err.split("\n").filter((l) => /\*\* (Severe|\s*Fatal)/.test(l)) }).toEqual({ status: 0, severe: [] });
        expect(err).not.toMatch(/not fully enclosed|entered zone volumes differ/i);
        const systems = parseEnergyPlusSummaryOutput(compiled, undefined, readFileSync(join(out, "eplustbl.csv"), "utf8"), readFileSync(join(out, "eplusout.eso"), "utf8")).hvacSystems;
        expect(systems).toHaveLength(1);
        return systems![0]!;
      };
      const through = simulate("plenum", model);
      const [plenum] = through.returnPlenums;
      // The file room returns in duct, so two of the three rooms go through it.
      expect(plenum?.roomZoneNames).toHaveLength(2);
      expect(plenum!.heatPickupW!).toBeGreaterThan(500);
      expect(plenum!.leavingDryBulbC!).toBeGreaterThan(plenum!.roomsDryBulbC! + 0.5);
      // Every room in duct: the plenum still sits there, but no air passes through it.
      const ducted: ModelState = { ...model, elements: Object.fromEntries(Object.entries(model.elements).map(([id, el]) => [id, el.kind === "space" ? { ...el, values: { ...el.values, [RETURN_AIR_PATH_PARAM]: "ducted" } } : el])) as ModelState["elements"] };
      const inDuct = simulate("ducted", ducted);
      expect(inDuct.returnPlenums).toEqual([]);
      expect(through.cooling!.states.returnAir!.dryBulbC).toBeGreaterThan(inDuct.cooling!.states.returnAir!.dryBulbC);
    }, 600_000);

    it("returns coil loads with outdoor air and a solved latent load for a design-day ideal-loads run", () => {
      const model = createShowcaseDemoModel("energyplus-smoke-coil-loads");
      const compiled = compileModelToEpJson(model);
      expect(compiled.coilLoadReport).toBe(true);
      const input = join(dir, "coil.epJSON");
      writeFileSync(input, compiled.jsonText);
      const out = join(dir, "coil-out");
      // The thermal worker's call: design days only.
      const run = spawnSync(BIN, ["--design-day", "-d", out, input], { encoding: "utf8", timeout: 300_000 });
      const err = readFileSync(join(out, "eplusout.err"), "utf8");
      const severe = err.split("\n").filter((l) => /\*\* (Severe|\s*Fatal)/.test(l));
      expect({ status: run.status, severe }).toEqual({ status: 0, severe: [] });

      const csv = readFileSync(join(out, "eplustbl.csv"), "utf8");
      const tablesOnly = parseEnergyPlusSummaryOutput(compiled, undefined, csv);
      const parsed = parseEnergyPlusSummaryOutput(compiled, undefined, csv, readFileSync(join(out, "eplusout.eso"), "utf8"));
      expect(parsed.warnings).toEqual([]);
      // One result per room; the return plenum on M-309 is a zone but no room.
      expect(parsed.spaces).toHaveLength(compiled.spaceToZoneName.size);
      const roomSensible = new Map(tablesOnly.spaces.map((s) => [s.spaceId, s]));
      for (const space of parsed.spaces) {
        expect(space.loadBasis).toBe("coil_with_ventilation");
        expect(space.unavailable).toBeUndefined();
        expect(space.coolingLatentW).toBeGreaterThan(0);
        expect(space.coolingTotalW).toBeCloseTo(space.coolingSensibleW + space.coolingLatentW!, 1);
        // The zone draws the outdoor air written for it (standard-density flow, so a few percent off at altitude).
        const written = compiled.designOutdoorAir.get(space.spaceId)!.m3PerS;
        expect(Math.abs(space.outdoorAirM3PerS! - written)).toBeLessThanOrEqual(written * 0.1 + 1e-4);
        // The coil load holds the outdoor-air load the room-only table leaves out.
        const room = roomSensible.get(space.spaceId)!;
        expect(room).toMatchObject({ loadBasis: "zone", coolingLatentW: null, coolingTotalW: null });
        if (written > 0) expect(space.heatingTotalW).toBeGreaterThan(room.heatingTotalW);
      }
      // Solved at the design humidity, room by room: not one fixed share of the sensible load
      // (the old 20 %, or the 3/7 of a constant sensible heat ratio of 0.7).
      const ratios = parsed.spaces.map((s) => s.coolingLatentW! / s.coolingSensibleW);
      expect(Math.max(...ratios) - Math.min(...ratios)).toBeGreaterThan(0.5);
      const totals = sumThermalSpaceLoads(parsed.spaces);
      expect(totals.loadBasis).toBe("coil_with_ventilation");
      expect(totals.outdoorAirM3PerS).toBeGreaterThan(0);
      // Room-only results are refused; coil-side results are written.
      const result = { engine: "energyplus_native", engineVersion: "26.1.0", status: "succeeded" as const, inputFingerprint: "sha256:smoke", watchedElementIds: [], warnings: [], diagnostics: [], durationMs: 0 };
      expect(planThermalLoadWriteback(model, { ...result, spaces: tablesOnly.spaces, totals: sumThermalSpaceLoads(tablesOnly.spaces) }).commands).toEqual([]);
      const plan = planThermalLoadWriteback(model, { ...result, spaces: parsed.spaces, totals });
      expect(plan.skipped).toEqual([]);
      expect(plan.commands.length).toBeGreaterThan(0);
    }, 600_000);
  });
});
