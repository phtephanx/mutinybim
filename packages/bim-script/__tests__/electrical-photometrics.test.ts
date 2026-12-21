/**
 * @jest-environment node
 *
 * End-to-end verification of `@permitzip/bim-script`'s `electrical` photometric
 * & emergency egress helpers (`setLuminaireIes`, `runPhotometrics`,
 * `runEgressLightingCheck`, `enablePhotometricOverlay`).
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { SERVER_FEATURES } from "@permitzip/bim-sync";
import { DEFAULT_SETTINGS, executeCommand, withUpgradePolicy, type ModelState, type Revision, type ViewElement } from "@permitzip/bim-kernel";
import {
  building,
  defineScript,
  documents,
  electrical,
  equipment,
  runScript,
  sliceModel,
  units,
} from "@permitzip/bim-script";

installFirstPartyAddOns();

const CUSTOM_TROFFER_IES = `IESNA:LM-63-2002
[TEST] SCRIPT-CUSTOM-IES-001
[MANUFAC] PermitZIP Custom Optics
[LUMCAT] PZ-CUSTOM-4500
[LUMINAIRE] Custom 2x4 High-Output Volumetric Troffer
[LAMP] Integral LED 4500lm 32W
[MORE] High-efficacy custom photometric web payload exceeding 400 characters to exercise PARTS_LONG_TEXT_VALUES_FEATURE
TILT=NONE
1 4500 1.0 10 3 1 1 2.0 4.0 0.25
1.0 1.0 32.0
0 10 20 30 40 50 60 70 80 90
0 45 90
1550 1520 1420 1260 1050 810 550 280 70 0
1550 1525 1435 1285 1080 845 585 305 80 0
1550 1530 1450 1310 1110 880 620 330 90 0
`;

describe("@permitzip/bim-script electrical photometrics & egress kit", () => {
  it("sets custom IES profiles (inline >400 chars & catalog), runs normal + egress checks, and enables plan overlays", async () => {
    expect(CUSTOM_TROFFER_IES.length).toBeGreaterThan(400);

    let base: ModelState = {
      modelId: "script-photometrics",
      revision: 0 as Revision,
      elements: {},
      connections: [],
      settings: DEFAULT_SETTINGS,
    };
    base = withUpgradePolicy(
      () => true,
      () => {
        const res = executeCommand(base, { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
        if (!res.ok) throw new Error(res.error.message);
        return res.model;
      },
    );

    const script = defineScript({
      kind: "layout",
      reads: { levels: true },
      parameters: {},
      run(ctx) {
        building.walls(ctx, {
          level: "L1",
          points: [
            { x: units.ft(0), y: units.ft(0) },
            { x: units.ft(28), y: units.ft(0) },
            { x: units.ft(28), y: units.ft(8) },
            { x: units.ft(0), y: units.ft(8) },
          ],
          closed: true,
          thickness: units.in(6),
          height: units.ft(10),
        });
        building.room(ctx, {
          level: "L1",
          number: "100",
          name: "Egress Corridor",
          outline: [
            { x: units.ft(0), y: units.ft(0) },
            { x: units.ft(28), y: units.ft(0) },
            { x: units.ft(28), y: units.ft(8) },
            { x: units.ft(0), y: units.ft(8) },
          ],
        });
        const f1 = equipment.place(ctx, {
          level: "L1",
          type: "builtin:troffer-2x4-led-em@1",
          at: { x: units.ft(7), y: units.ft(4) },
          height: units.ft(9),
          mark: "EM-1",
        });
        const f2 = equipment.place(ctx, {
          level: "L1",
          type: "builtin:troffer-2x4-led-em@1",
          at: { x: units.ft(21), y: units.ft(4) },
          height: units.ft(9),
          mark: "EM-2",
        });

        const inferred = electrical.runPhotometrics<{ run: { values: readonly { key: string; value: unknown }[] } }>(ctx, {
          calculationMode: "detailed",
          workplaneHeight: units.in(0),
        });
        ctx.report("inferred_status", inferred.run.values.find((v) => v.key === "status")?.value);

        // Attach inline IES (>400 chars) on f1, and catalog-backed IES on f2
        electrical.setLuminaireIes(ctx, f1, {
          iesText: CUSTOM_TROFFER_IES,
          emergencyMode: "battery_pack",
          emergencyLumens: 1400,
          egressFixture: true,
          lld: 0.9,
          ldd: 0.92,
        });
        electrical.setLuminaireIes(ctx, f2, {
          iesText: CUSTOM_TROFFER_IES,
          saveAsProfile: "Custom-4500-Troffer",
          emergencyMode: "battery_pack",
          emergencyLumens: 1400,
          egressFixture: true,
        });

        const normal = electrical.runPhotometrics<{ ok: boolean; run: { values: readonly { key: string; value: unknown }[] } }>(ctx, {
          gridSpacing: units.ft(2),
          workplaneHeight: units.in(0),
        });
        const advisory = electrical.runEgressLightingCheck<{ run: { values: readonly { key: string; value: unknown }[] } }>(ctx, {});
        ctx.report("advisory_status", advisory.run.values.find((v) => v.key === "status")?.value);
        ctx.report("advisory_end", advisory.run.values.find((v) => v.key === "end_90min_avg_fc")?.value);
        electrical.setLuminaireIes(ctx, [f1, f2], { emergencyRuntimeMin: 90, emergencyEndFactor: 0.6 });
        const egress = electrical.runEgressLightingCheck<{ ok: boolean; run: { values: readonly { key: string; value: unknown }[] } }>(ctx, {
          gridSpacing: units.ft(2),
        });

        const plan = documents.planView(ctx, { level: "L1", name: "Level 1 - Egress Lighting", scale: 48 });
        electrical.enablePhotometricOverlay(ctx, plan, {
          mode: "egress",
          showContours: true,
          showGridValues: true,
          gridSpacing: units.ft(2),
        });

        ctx.report("normal_ok", normal.ok);
        ctx.report("normal_status", normal.run.values.find((v) => v.key === "status")?.value);
        ctx.report("egress_ok", egress.ok);
        ctx.report("egress_status", egress.run.values.find((v) => v.key === "status")?.value);
      },
    });

    const out = await runScript(script, {
      slice: sliceModel(base, script.manifest.reads, [], SERVER_FEATURES),
      values: {},
      scriptHash: "sha256:phot-script-seed",
    });

    expect(out.kind).toBe("edits");
    expect(out.report?.find((r) => r.label === "inferred_status")?.value).toBe("NOT CHECKED");
    expect(out.report?.find((r) => r.label === "normal_ok")?.value).toBe(true);
    expect(out.report?.find((r) => r.label === "normal_status")?.value).toBe("PASS");
    expect(out.report?.find((r) => r.label === "advisory_status")?.value).toBe("NOT CHECKED");
    expect(out.report?.find((r) => r.label === "advisory_end")?.value).toBeNull();
    expect(out.report?.find((r) => r.label === "egress_ok")?.value).toBe(true);
    expect(out.report?.find((r) => r.label === "egress_status")?.value).toBe("PASS");

    // Apply produced commands onto the real model and inspect resulting view & catalog record
    let after = base;
    withUpgradePolicy(
      () => true,
      () => {
        if (out.kind !== "edits") return;
        for (const batch of out.batches) {
          for (const cmd of batch.commands) {
            const res = executeCommand(after, cmd);
            if (!res.ok) throw new Error(res.error.message);
            after = res.model;
          }
        }
      },
    );

    const view = Object.values(after.elements).find((e): e is ViewElement => e.kind === "view" && e.name === "Level 1 - Egress Lighting");
    expect(view?.props?.photometrics?.photometricsMode).toBe("egress");
    expect(view?.props?.photometrics?.showContours).toBe(true);
    expect(view?.props?.photometrics?.showGridValues).toBe(true);

    const cat = Object.values(after.elements).find((e) => e.kind === "service_catalog" && e.entry.type === "photometric_profile");
    expect(cat).toBeDefined();
  });

  it("exposes radiosity, daylighting, Radiance export, calculationMode, and viewport north-arrow helpers in generated script declarations and reference", async () => {
    const { kitDeclarations, searchReference } = await import("../src");
    const dts = kitDeclarations();
    expect(dts).toContain('export type PhotometricsCalculationMode = "simplified" | "detailed" | "surfaces";');
    expect(dts).toContain('export type RadiosityMethod = "patch_radiosity" | "cavity";');
    expect(dts).toContain('export type DaylightSkyModel = "cie_overcast" | "cie_clear" | "cie_intermediate";');
    expect(dts.includes('exitDoors?: "designated" | readonly string[]')).toBe(true);
    const egress = searchReference("exitDoors").find((hit) => hit.name === "electrical.runEgressLightingCheck");
    expect(egress && "options" in egress ? egress.options : []).toContain("exitDoors");
    expect(dts).toContain("runDaylightAnalysis<T = unknown>(");
    expect(dts).toContain("exportRadiance<T = unknown>(");
    expect(dts).toContain("calculationMode?: PhotometricsCalculationMode;");
    expect(dts).toContain("includeFurnitureOcclusion?: boolean;");
    expect(dts).toContain("setViewportNorthArrow(");
    expect(dts).toContain("northArrowOffset?: { x: Measure; y: Measure }");

    const refPhot = searchReference("photometrics");
    expect(refPhot.some((h) => h.kind === "recipe" && h.name.toLowerCase().includes("photometrics"))).toBe(true);
    const refRad = searchReference("radiance");
    expect(refRad.some((h) => h.kind === "function" && h.name === "electrical.exportRadiance")).toBe(true);
  });

  it("reads only authored exit flags and refuses an unreadable designation", async () => {
    const run = (flag: boolean | string) => {
      const model: ModelState = { modelId: "exit-test", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
      const script = defineScript({
        kind: "layout", parameters: {}, reads: { levels: true, kinds: ["opening"], calc: ["electrical.photometrics_egress"] },
        run(ctx) {
          const level = building.level(ctx, { name: "Level 1", elevation: units.ft(0) });
          const corners = [[0, 0], [40, 0], [40, 8], [0, 8]].map(([x, y]) => ({ x: units.ft(x!), y: units.ft(y!) }));
          const walls = building.walls(ctx, { level, points: corners, closed: true, thickness: units.in(6), height: units.ft(10) });
          building.room(ctx, { level, name: "Corridor", number: "100", outline: corners });
          const exit = building.door(ctx, { wall: walls.element(1), along: units.ft(8), width: units.in(36), mark: "D1" });
          const other = building.door(ctx, { wall: walls.element(1), along: units.ft(30), width: units.in(36), mark: "D2" });
          ctx.edit({ type: "set_element_values", elementIds: [exit], values: { "openings.egress_door": true } });
          ctx.edit({ type: "set_element_values", elementIds: [other], values: { "openings.egress_door": flag } });
          const check = electrical.runEgressLightingCheck<{ run: { detail: { coverage: { exitDoors: { sampled: string[] } } } } }>(ctx, { exitDoors: "designated" });
          ctx.report("Only D1", { sampled: check.run.detail.coverage.exitDoors.sampled, exit });
        },
      });
      return runScript(script, { slice: sliceModel(model, script.manifest.reads, [], SERVER_FEATURES), values: {}, scriptHash: "sha256:egress-selection" });
    };
    const out = await run(false);
    const report = out.report?.[0]?.value as { sampled: string[]; exit: string };
    expect(report.sampled).toEqual([report.exit]);
    await expect(run("yes")).rejects.toThrow(/Designated exit/);
  });

  it("executes electrical.runDaylightAnalysis and electrical.exportRadiance cleanly inside a script", async () => {
    let base: ModelState = {
      modelId: "script-daylight-rad",
      revision: 0 as Revision,
      elements: {},
      connections: [],
      settings: DEFAULT_SETTINGS,
    };
    base = withUpgradePolicy(
      () => true,
      () => {
        const res = executeCommand(base, { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
        if (!res.ok) throw new Error(res.error.message);
        return res.model;
      },
    );
    const script = defineScript({
      kind: "layout",
      reads: { levels: true },
      parameters: {},
      run(ctx) {
        building.room(ctx, {
          level: "L1",
          number: "101",
          name: "Studio",
          outline: [
            { x: units.ft(0), y: units.ft(0) },
            { x: units.ft(20), y: units.ft(0) },
            { x: units.ft(20), y: units.ft(14) },
            { x: units.ft(0), y: units.ft(14) },
          ],
        });
        const f1 = equipment.place(ctx, {
          level: "L1",
          type: "builtin:troffer-2x4-led@1",
          at: { x: units.ft(10), y: units.ft(7) },
          height: units.ft(9),
          mark: "F1",
        });
        electrical.setLuminaireIes(ctx, f1, { profile: "troffer_2x4_led" });
        const daylight = electrical.runDaylightAnalysis<{ ok: boolean; run: { values: readonly { key: string; value: unknown }[] } }>(ctx, {
          skyModel: "cie_overcast",
          outdoorHorizontalFc: 1000,
          gridSpacing: units.ft(4),
        });
        const rad = electrical.exportRadiance<{ summary: { luminaireCount: number; iesFileCount: number; sensorCount: number } }>(ctx, {
          skyModel: "cie_clear",
          sunAzimuthDeg: 180,
          sunElevationDeg: 45,
        });
        ctx.report("daylight_ok", daylight.ok);
        ctx.report("daylight_df", daylight.run.values.find((v) => v.key === "overall_daylight_factor_pct")?.value);
        ctx.report("rad_summary", rad.summary);
      },
    });

    const out = await runScript(script, {
      slice: sliceModel(base, script.manifest.reads, [], SERVER_FEATURES),
      values: {},
      scriptHash: "sha256:daylight-rad-seed",
    });

    expect(out.kind).toBe("edits");
    expect(out.report?.find((r) => r.label === "daylight_ok")?.value).toBe(true);
    expect(typeof out.report?.find((r) => r.label === "daylight_df")?.value).toBe("number");
    const radSum = out.report?.find((r) => r.label === "rad_summary")?.value as { luminaireCount: number; iesFileCount: number; sensorCount: number };
    expect(radSum.luminaireCount).toBe(1);
    expect(radSum.iesFileCount).toBe(1);
    expect(radSum.sensorCount).toBeGreaterThan(10);
  });
});
