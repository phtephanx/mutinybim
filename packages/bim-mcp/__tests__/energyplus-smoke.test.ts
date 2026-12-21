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
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { compileModelToEpJson, parseEnergyPlusSummaryOutput, planThermalLoadWriteback, sumThermalSpaceLoads } from "@permitzip/bim-pack-thermal";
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
      expect(err).toMatch(/EnergyPlus Completed Successfully-- \d+ Warning; 0 Severe Errors/);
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
      expect(parsed.spaces).toHaveLength(compiled.counts.zones);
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
