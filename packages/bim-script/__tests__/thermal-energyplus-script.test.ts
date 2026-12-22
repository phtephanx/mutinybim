// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * Unit tests for script-first EnergyPlus 26.1 compilation, epJSON export target,
 * `thermal.runEnergyPlus`, and `bim-mcp` `createAnalysisRunner` /
 * `createEnergyPlusAnalysisHandler` (permitzip/mutinybim#852).
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import {
  DEFAULT_SETTINGS,
  DEFAULT_SITE,
  SITE_ID,
  asElementId,
  asRevision,
  executeCommand,
  withUpgradePolicy,
  type Command,
  type ModelState,
  type SiteElement,
} from "@permitzip/bim-kernel";
import { exportTo } from "@permitzip/bim-kernel/formats";
import {
  ENERGYPLUS_NATIVE_ENGINE,
  createAnalysisRunner,
  createDefaultThermalAnalysisRunner,
  createEnergyPlusAnalysisHandler,
  exportScriptRequests,
  type AnalysisEngineHandler,
} from "@permitzip/bim-mcp";
import { EPJSON_EXPORT_TARGET, registerEpJsonExportTarget, resolveBuiltInWeatherStation } from "@permitzip/bim-pack-thermal";
import { ScriptRunError, defineScript, runScript, searchReference, sliceModel, thermal, type CompileEpJsonResult } from "../src";

beforeAll(() => {
  installFirstPartyAddOns();
  registerEpJsonExportTarget();
});

function buildSampleOfficeModel(trueNorthDeg = 30): ModelState {
  const site: SiteElement = {
    ...DEFAULT_SITE,
    id: asElementId(SITE_ID),
    version: 1,
    authoredRev: {},
    trueNorthDeg,
    location: {
      latitudeDeg: 37.54,
      longitudeDeg: -77.43,
      elevationMm: 50_000,
      timeZoneOffsetHours: -5,
      label: "demo-site",
    },
    climate: {
      climateZone: "4A",
      stationId: "DEMO-SITE",
      stationName: "Demo Site Weather Station",
    },
  };

  let model: ModelState = {
    modelId: "sample-office",
    revision: asRevision(0),
    elements: { [site.id]: site },
    connections: [],
    settings: DEFAULT_SETTINGS,
  };

  const apply = (cmd: Command) => {
    const res = withUpgradePolicy(() => true, () => executeCommand(model, cmd));
    if (!res.ok) throw new Error(res.error.message);
    model = res.model;
  };

  apply({ type: "create_level", levelId: asElementId("L1"), name: "Level 1", elevationMm: 0 });
  apply({ type: "create_level", levelId: asElementId("L2"), name: "Level 2", elevationMm: 3600 });
  apply({
    type: "create_elements",
    idPrefix: "w",
    levelId: asElementId("L1"),
    kind: "wall",
    points: [
      { x: 0, y: 0 },
      { x: 8000, y: 0 },
      { x: 8000, y: 5000 },
      { x: 0, y: 5000 },
    ],
    closed: true,
    size: { thicknessMm: 250, heightMm: 3600 },
  });
  apply({
    type: "place_space_in_walls",
    spaceId: asElementId("sp-101"),
    levelId: asElementId("L1"),
    seed: { x: 4000, y: 2500 },
    number: "101",
    name: "Sample Office",
  });
  apply({
    type: "create_hosted",
    elementId: asElementId("win-101"),
    kind: "opening",
    openingType: "window",
    hostId: asElementId("w-1"),
    s: 4000,
    side: 1,
    size: { widthMm: 2400, heightMm: 1600 },
    values: { "architecture.thermal_transmittance": 1.98, "architecture.shgc": 0.34 },
  });

  return model;
}

describe("thermal.compileEpJson weather diagnostics (#1422)", () => {
  const berlin = { location: { label: "Berlin", latitudeDeg: 52.52, longitudeDeg: 13.405 } };
  const asset = { climate: { weatherAssetRef: "tmyx:4C:seattle", climateZone: "4A" } };
  const missingAsset = { climate: { weatherAssetRef: "unknown.epw", climateZone: "4C" } };
  const denver = { "Default Site": { latitude: 39.7392, longitude: -104.9903 } };
  const newYork = { "New York, NY": { latitude: 40.78, longitude: -73.88 } };
  const seattle = { "Seattle, WA": { latitude: 47.45, longitude: -122.31 } };
  const chicago = { "Chicago, IL": { latitude: 41.98, longitude: -87.9 } };

  it("substitutes only whole climate-zone codes after looking up actual station IDs", () => {
    for (const ref of ["2024-berlin.epw", "722999", "4A.epw", "5B-alt", "zone:5Bath", "8C"]) {
      expect(resolveBuiltInWeatherStation(ref)).toBeNull();
    }
    expect(resolveBuiltInWeatherStation("722020")).toMatchObject({ station: { city: "Miami" }, exact: true });
    expect(resolveBuiltInWeatherStation("climate:4c")).toMatchObject({ station: { city: "Seattle" }, exact: true });
    expect(resolveBuiltInWeatherStation("zone:5B")).toMatchObject({ station: { city: "Chicago" }, exact: false });
    expect(resolveBuiltInWeatherStation("7")).toMatchObject({ station: { city: "Minneapolis" }, exact: false });
  });

  it("sends the station reported by the script to the worker and honors explicit weather files", async () => {
    const base = buildSampleOfficeModel();
    const id = asElementId(SITE_ID);
    const site: SiteElement = {
      ...DEFAULT_SITE, id, version: 1, authoredRev: {},
      location: { label: "Seattle", latitudeDeg: 47.6, longitudeDeg: -122.33 },
      climate: { weatherAssetRef: "2024-berlin.epw" },
    };
    const model = { ...base, elements: { ...base.elements, [id]: site } };
    const script = defineScript({
      kind: "layout", reads: { all: true }, parameters: {},
      run(ctx) {
        const r = thermal.compileEpJson(ctx, { annual: true, includeEpJson: true });
        ctx.report("Weather", { location: r.epJson?.["Site:Location"], warning: r.warnings[0] });
      },
    });
    const out = await runScript(script, {
      slice: sliceModel(model, script.manifest.reads), values: {}, scriptHash: "weather-parity",
    });
    expect(out).toMatchObject({ kind: "edits", report: [{ value: { location: seattle } }] });
    if (out.kind !== "edits") return;
    const { warning } = out.report?.[0]?.value as { warning: string };
    const sent: { epJson: Record<string, unknown>; epw?: string }[] = [];
    const ids: (string | null)[] = [];
    const handler = createEnergyPlusAnalysisHandler({
      workerUrl: "https://thermal-worker.example.test",
      fetchImpl: async (_url, init) => {
        ids.push(new Headers(init?.headers).get("x-weather-id"));
        sent.push(JSON.parse(String(init?.body)));
        return Response.json({ engineVersion: "26.1.0", summaryJson: { spaces: [] } });
      },
    });
    const simulate = (options: Record<string, unknown>) => handler.execute({
      extra: {}, projectId: "weather", model, dryRun: true,
      request: { engine: ENERGYPLUS_NATIVE_ENGINE, options },
    });
    const result = await simulate({ annual: true });
    expect(sent[0]?.epJson["Site:Location"]).toMatchObject(seattle);
    expect(sent[0]?.epw).toMatch(/^LOCATION,Seattle,/);
    expect(result.summary?.syntheticWeatherRef).toBe("tmyx:4C:seattle");
    expect(result.warnings).toContain(warning);

    const selected = await simulate({ annual: { weatherRef: "4A" } });
    expect(sent[1]?.epJson["Site:Location"]).toMatchObject(newYork);
    expect(selected.warnings?.join(" ")).toContain("annual.weatherRef");

    const supplied = sent[1]?.epw;
    if (!supplied) throw new Error("Expected a complete weather file");
    const inline = await simulate({ annual: true, epwText: supplied, weatherId: "custom" });
    expect(sent[2]?.epw).toBe(supplied);
    expect(ids[2]).toBe("custom");
    expect(inline.summary?.syntheticWeatherRef).toBeUndefined();
    expect(inline.warnings?.join(" ") ?? "").not.toMatch(/synthesized starter/);

    const remote = await simulate({ annual: true, weatherId: "2024-project.epw" });
    expect(ids[3]).toBe("2024-project.epw");
    expect(sent[3]?.epw).toBeUndefined();
    expect(remote.summary?.syntheticWeatherRef).toBeUndefined();
    expect(remote.warnings?.join(" ") ?? "").not.toMatch(/synthesized starter/);
    await expect(simulate({ annual: { weatherRef: "722999" } })).rejects.toThrow(/unknown built-in/i);
    expect(sent).toHaveLength(4);
  });

  it.each([
    { name: "standard without a site", site: null, annual: false, location: denver, source: "default Site:Location" },
    { name: "annual without a site", site: null, annual: true, location: newYork, source: "default" },
    { name: "coordinates alone", site: berlin, annual: true, location: newYork, source: "default" },
    { name: "nearby coordinates", site: { location: { label: "Downtown Seattle", latitudeDeg: 47.6, longitudeDeg: -122.33 } }, annual: true, location: seattle, source: "nearest reference station" },
    { name: "explicit station", site: null, annual: { weatherRef: "4C" }, location: seattle, source: "annual.weatherRef" },
    { name: "configured zone", site: { climate: { climateZone: "4A" } }, annual: true, location: newYork, source: "site climate" },
    { name: "asset before zone", site: asset, annual: true, location: seattle, source: "site climate" },
    { name: "explicit override", site: asset, annual: { weatherRef: "4A" }, location: newYork, source: "annual.weatherRef" },
    { name: "unresolved site asset", site: missingAsset, annual: true, location: seattle, source: "site climate" },
    { name: "zone without its own station", site: { climate: { climateZone: "5B" } }, annual: true, location: chicago, source: "site climate", substituted: "5B" },
    { name: "asset name with a leading digit", site: { climate: { weatherAssetRef: "2024-berlin.epw" } }, annual: true, location: newYork, source: "default" },
    { name: "explicit zone without its own station", site: null, annual: { weatherRef: "4B" }, location: newYork, source: "annual.weatherRef", substituted: "4B" },
  ])("reports the emitted location for $name", async ({ site, annual, location, source, substituted }) => {
    const model = buildSampleOfficeModel();
    const oneWarning = site === berlin;
    const elements = { ...model.elements };
    const id = asElementId(SITE_ID);
    if (site) elements[id] = { ...DEFAULT_SITE, id, version: 1, authoredRev: {}, ...site };
    else delete elements[id];
    const script = defineScript({
      kind: "layout", reads: { all: true }, parameters: {},
      run(ctx) {
        const r = thermal.compileEpJson(ctx, { annual, includeEpJson: true, ...(oneWarning ? { maxWarnings: 1 } : {}) });
        ctx.report("Weather", { valid: r.summary.valid, location: r.epJson?.["Site:Location"], warnings: r.warnings });
      },
    });
    const out = await runScript(script, {
      slice: sliceModel({ ...model, elements }, script.manifest.reads), values: {}, scriptHash: "weather-diagnostics",
    });
    expect(out).toMatchObject({ kind: "edits", steps: 0, report: [{ value: { valid: true, location } }] });
    if (out.kind !== "edits") return;
    const { warnings } = out.report?.[0]?.value as { warnings: string[] };
    if (oneWarning) {
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain("additional warning(s) omitted");
    }
    const warning = warnings.find((w) => w.includes("Site:Location"));
    expect(warning).toContain(source);
    if (annual) {
      expect(warning).toMatch(/synthesized starter weather/i);
      expect(warning).toContain(Object.keys(location)[0]);
      expect(warnings.join(" ")).not.toMatch(/39\.7392|-104\.9903|Denver/);
      if (source !== "default") expect(warning).not.toMatch(/default|fallback/i);
      if (site === missingAsset) expect(warning).toContain("asset could not be matched");
      if (site === asset && annual === true) expect(warning).toContain("configured zone (4A)");
      if (substituted) expect(warning).toContain(`"${substituted}" matches no built-in station exactly`);
      else expect(warning).not.toMatch(/substituted/i);
    } else {
      expect(warning).toContain("39.7392, -104.9903");
    }
  });
});

describe("Script-first EnergyPlus 26.1 runner and epJSON export (#852)", () => {
  it.each(["interzone wall", "interzone walls"])("finds the EnergyPlus compiler first for %s", query => {
    expect(searchReference(query)[0]).toMatchObject({ kind: "function", name: "thermal.compileEpJson" });
  });

  it("thermal.compileEpJson compiles synchronously in-script with report-safe summary, assemblies, and true north", async () => {
    const model = buildSampleOfficeModel(30);
    let capturedFull: CompileEpJsonResult | undefined;
    let capturedCompact: CompileEpJsonResult | undefined;

    const script = defineScript({
      kind: "layout",
      reads: { all: true },
      parameters: {},
      run(ctx) {
        const compiled = thermal.compileEpJson(ctx);
        capturedFull = compiled;
        const compact = thermal.compileEpJson(ctx, { includeEpJson: false, maxAssemblies: 2 });
        capturedCompact = compact;
        ctx.report("Sample Office epJSON", {
          summary: compact.summary,
          buildingNorthAxisDeg: compact.buildingNorthAxisDeg,
          assemblyCount: Object.keys(compact.surfaceThermalAssemblies).length,
        });
      },
    });

    const out = await runScript(script, {
      slice: sliceModel(model, script.manifest.reads),
      values: {},
      scriptHash: "test-compile-epjson",
    });

    expect(out.kind).toBe("edits");
    if (out.kind !== "edits") return;
    expect(out.steps).toBe(0);
    expect(out.report).toHaveLength(1);

    expect(capturedFull).toBeDefined();
    expect(capturedFull?.epJson).toBeDefined();
    expect(capturedFull?.summary.valid).toBe(true);
    expect(capturedFull?.summary.validationErrors).toEqual([]);
    expect(capturedFull?.summary.counts.zones).toBeGreaterThanOrEqual(1);
    expect(capturedFull?.summary.counts.surfaces).toBeGreaterThanOrEqual(4);
    expect(capturedFull?.summary.counts.fenestrations).toBeGreaterThanOrEqual(1);
    expect(capturedFull?.buildingNorthAxisDeg).toBe(330);
    expect(Object.keys(capturedFull?.surfaceThermalAssemblies ?? {}).length).toBeGreaterThanOrEqual(4);

    expect(capturedCompact?.epJson).toBeUndefined();
    expect(Object.keys(capturedCompact?.surfaceThermalAssemblies ?? {}).length).toBeLessThanOrEqual(2);
    expect(capturedCompact?.summary.truncatedAssemblies).toBe(true);
  });

  it("thermal.exportEpJson queues epjson export requests and EXPORT_TARGET_POINT writes deterministic epJSON bytes", async () => {
    const model = buildSampleOfficeModel(15);

    const script = defineScript({
      kind: "layout",
      reads: { all: true },
      parameters: {},
      run(ctx) {
        thermal.exportEpJson(ctx, {
          label: "Sample Office EnergyPlus Export",
          fileName: "sample-office",
          indoorRelativeHumidity: 0.45,
        });
        thermal.exportEpJson(ctx, {
          level: "Level 1",
          fileName: "sample-office-l1.epjson",
        });
      },
    });

    const out = await runScript(script, {
      slice: sliceModel(model, script.manifest.reads),
      values: {},
      scriptHash: "test-export-epjson",
    });

    expect(out.kind).toBe("edits");
    if (out.kind !== "edits") return;
    expect(out.steps).toBe(0);
    expect(out.exports).toHaveLength(2);
    expect(out.exports?.[0]).toEqual({
      target: "epjson",
      scope: { kind: "model" },
      label: "Sample Office EnergyPlus Export",
      fileName: "sample-office.epjson",
      indoorRelativeHumidity: 0.45,
    });
    expect(out.exports?.[1]).toEqual({
      target: "epjson",
      scope: { kind: "level", levelId: "L1" },
      label: "Level 1 (EPJSON)",
      fileName: "sample-office-l1.epjson",
    });

    const humiditySchedules: number[] = [];
    await exportScriptRequests(model, out.exports ?? [], {
      persist: async ({ bytes }) => {
        const doc = JSON.parse(new TextDecoder().decode(bytes));
        humiditySchedules.push(doc["Schedule:Constant"].IndoorDesignRh_Dehumidify.hourly_value);
      },
    });
    expect(humiditySchedules).toEqual([45, 50]);

    expect(EPJSON_EXPORT_TARGET.id).toBe("epjson");
    const options = { indoorRelativeHumidity: out.exports?.[0]?.indoorRelativeHumidity };
    const first = exportTo("epjson", {
      options,
      model,
      project: { id: "demo-site", name: "Sample Office" },
      timeStamp: "2026-01-01T00:00:00.000Z",
      scope: { kind: "model" },
      fileName: "sample-office.epjson",
    });
    const second = exportTo("epjson", {
      options,
      model,
      project: { id: "demo-site", name: "Sample Office" },
      timeStamp: "2026-01-01T00:00:00.000Z",
      scope: { kind: "model" },
      fileName: "sample-office.epjson",
    });

    expect(first.row.mediaType).toBe("application/json");
    expect(first.row.fileName).toBe("sample-office.epjson");
    expect(first.row.digest).toBe(second.row.digest);

    const parsed = JSON.parse(new TextDecoder().decode(first.bytes)) as Record<string, Record<string, unknown>>;
    expect(parsed.Version).toBeDefined();
    expect(parsed.Zone).toBeDefined();
    expect(parsed["BuildingSurface:Detailed"]).toBeDefined();
    expect(parsed["Schedule:Constant"]?.IndoorDesignRh_Dehumidify).toMatchObject({ hourly_value: 45 });
  });

  it("thermal.runEnergyPlus queues energyplus_native ctx.analyze requests and validates runPeriod", async () => {
    const model = buildSampleOfficeModel(0);

    const script = defineScript({
      kind: "layout",
      reads: { all: true },
      parameters: {},
      run(ctx) {
        thermal.runEnergyPlus(ctx, {
          label: "Annual Sample Office Run",
          weatherId: "demo-site-tmy3",
          designDayOnly: false,
          runPeriod: { beginMonth: 1, beginDay: 1, endMonth: 12, endDay: 31 },
          writeback: true,
        });
      },
    });

    const out = await runScript(script, {
      slice: sliceModel(model, script.manifest.reads),
      values: {},
      scriptHash: "test-run-energyplus",
    });

    expect(out.kind).toBe("edits");
    if (out.kind !== "edits") return;
    expect(out.steps).toBe(0);
    expect(out.analyses).toHaveLength(1);
    expect(out.analyses?.[0]).toEqual({
      engine: ENERGYPLUS_NATIVE_ENGINE,
      label: "Annual Sample Office Run",
      writeback: true,
      options: {
        designDayOnly: false,
        writeback: true,
        weatherId: "demo-site-tmy3",
        runPeriod: { beginMonth: 1, beginDay: 1, endMonth: 12, endDay: 31 },
      },
    });

    const invalidScript = defineScript({
      kind: "layout",
      reads: { all: true },
      parameters: {},
      run(ctx) {
        thermal.runEnergyPlus(ctx, {
          runPeriod: { beginMonth: 13, beginDay: 1, endMonth: 12, endDay: 31 },
        });
      },
    });

    await expect(
      runScript(invalidScript, {
        slice: sliceModel(model, invalidScript.manifest.reads),
        values: {},
        scriptHash: "test-invalid-run-period",
      }),
    ).rejects.toThrow(ScriptRunError);
  });

  it("createAnalysisRunner dispatches to mocked EnergyPlus worker with Bearer auth and emits energyplus_native writeback commands", async () => {
    const model = buildSampleOfficeModel(20);
    const seenRequests: Array<{ url: string; auth: string | null; weatherId: string | null; body: Record<string, unknown> }> = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const rawHeaders = (init?.headers ?? {}) as Record<string, string>;
      const headerMap = new Map(Object.entries(rawHeaders).map(([k, v]) => [k.toLowerCase(), v]));
      const body = JSON.parse(typeof init?.body === "string" ? init.body : "{}") as Record<string, unknown>;
      seenRequests.push({
        url,
        auth: headerMap.get("authorization") ?? null,
        weatherId: headerMap.get("x-weather-id") ?? null,
        body,
      });

      const payload = {
        engineVersion: "26.1.0",
        summaryJson: {
          spaces: [
            {
              spaceId: "sp-101",
              coolingSensibleW: 4200,
              coolingLatentW: 800,
              coolingTotalW: 5000,
              heatingTotalW: 3100,
              supplyAirflowM3PerS: 0.32,
              outdoorAirM3PerS: 0.05,
              // A worker says what its loads cover; without this they are read as the room's own load and not written.
              loadBasis: "coil_with_ventilation",
            },
          ],
        },
      };
      return {
        ok: true,
        status: 200,
        json: async () => payload,
        text: async () => JSON.stringify(payload),
      } as unknown as Response;
    };

    const runner = createAnalysisRunner([
      createEnergyPlusAnalysisHandler({
        workerUrl: "https://thermal-worker.example.test",
        workerApiKey: "cnsa-demo-secret",
        fetchImpl: mockFetch,
      }),
    ]);

    const requests = [
      {
        engine: ENERGYPLUS_NATIVE_ENGINE,
        label: "Design Day Writeback",
        options: { weatherId: "demo-site-tmy3", designDayOnly: true, writeback: true },
        writeback: true,
      },
    ];

    // dryRun: true must not return or execute writebackCommands
    const dryResults = await runner({
      extra: {},
      projectId: "demo-site",
      modelId: model.modelId,
      model,
      requests,
      dryRun: true,
    });
    expect(dryResults).toHaveLength(1);
    expect(dryResults[0]?.status).toBe("completed");
    expect(dryResults[0]?.summary?.calculationMethod).toBe("energyplus_native");
    expect(dryResults[0]?.writebackCommands).toBeUndefined();

    // dryRun: false returns deterministic writebackCommands tagged with energyplus_native
    const liveResults = await runner({
      extra: {},
      projectId: "demo-site",
      modelId: model.modelId,
      model,
      requests,
      dryRun: false,
    });

    expect(seenRequests.length).toBe(2);
    expect(seenRequests[0]?.url).toBe("https://thermal-worker.example.test/v1/run");
    expect(seenRequests[0]?.auth).toBe("Bearer cnsa-demo-secret");
    expect(seenRequests[0]?.weatherId).toBe("demo-site-tmy3");
    expect(seenRequests[0]?.body.epJson).toBeDefined();

    const live = liveResults[0];
    expect(live?.status).toBe("completed");
    expect(live?.summary?.calculationMethod).toBe("energyplus_native");
    expect(live?.writebackCommands?.length).toBeGreaterThan(0);

    // Apply emitted writeback commands to verify they are valid kernel commands
    let updated = model;
    for (const cmd of live?.writebackCommands ?? []) {
      const applied = withUpgradePolicy(() => true, () => executeCommand(updated, cmd));
      expect(applied.ok).toBe(true);
      if (applied.ok) updated = applied.model;
    }

    const lp = updated.elements[asElementId("lp:thermal:sp-101")];
    expect(lp?.kind).toBe("load_point");
    if (lp?.kind === "load_point") {
      expect(lp.basis).toBe("calc");
      expect(lp.source?.ref).toContain("thermal:energyplus_native:");
    }

    // Verify optional writebackExecutor is invoked only when !dryRun && writeback
    const executorCalls: number[] = [];
    const runnerWithExecutor = createAnalysisRunner([
      createEnergyPlusAnalysisHandler({
        workerUrl: "https://thermal-worker.example.test",
        fetchImpl: mockFetch,
        writebackExecutor: async ({ commands }) => {
          executorCalls.push(commands.length);
          return { writtenBackCount: commands.length, writtenBackRevision: 4 };
        },
      }),
    ]);

    const execRes = await runnerWithExecutor({
      extra: {},
      projectId: "demo-site",
      modelId: model.modelId,
      model,
      requests,
      dryRun: false,
    });
    expect(executorCalls).toEqual([1]);
    expect(execRes[0]?.writtenBackCount).toBe(1);
    expect(execRes[0]?.writtenBackRevision).toBe(4);
  });

  describe("what a native run's summary says about its loads", () => {
    // The worker's answer for the document it was sent: EnergyPlus 26.1 sizing tables, and optionally the coil rates.
    const workerFetch = (withCoilRates: boolean, seen: Record<string, unknown>[] = []): typeof fetch => async (_input, init) => {
      const body = JSON.parse(typeof init?.body === "string" ? init.body : "{}") as { epJson: Record<string, Record<string, unknown>> };
      seen.push(body.epJson);
      const zoneNames = Object.keys(body.epJson.Zone ?? {});
      const day = Object.keys(body.epJson["SizingPeriod:DesignDay"] ?? {})[0] ?? "DAY";
      const header = ",,Calculated Design Load [W],User Design Load [W],Calculated Design Air Flow [m3/s],User Design Air Flow [m3/s],Design Day Name,Minimum Outdoor Air Flow Rate [m3/s]";
      const table = (title: string, load: number) => [title, "", header, ...zoneNames.map((z) => `,${z.toUpperCase()},${load.toFixed(2)},${(load * 1.15).toFixed(2)},0.320,0.368,${day.toUpperCase()},0.050`), ""];
      const variables = ["Supply Air Sensible Cooling Rate", "Supply Air Latent Cooling Rate", "Outdoor Air Sensible Cooling Rate", "Outdoor Air Latent Cooling Rate", "Outdoor Air Standard Density Volume Flow Rate", "Supply Air Total Heating Rate"];
      const values = [4650, 2110, 450, 1480, 0.05, 3900];
      const eso = [
        "Program Version,EnergyPlus, Version 26.1.0-6f2e40d102",
        ...zoneNames.flatMap((z, zi) => variables.map((v, vi) => `${100 + zi * 10 + vi},1,IDEALLOADS_${z.toUpperCase()},Zone Ideal Loads ${v} [${vi === 4 ? "m3/s" : "W"}] !TimeStep`)),
        "End of Data Dictionary",
        `1,${day.toUpperCase()},  37.54, -77.43,  -5.00,  50.00`,
        "2,1, 7,21, 0,15, 0.00,15.00,SummerDesignDay",
        ...zoneNames.flatMap((_z, zi) => values.map((value, vi) => `${100 + zi * 10 + vi},${value}`)),
        "End of Data",
      ].join("\n");
      const payload = {
        engineVersion: "26.1.0",
        tabularCsv: [...table("Zone Sensible Cooling", 4200), ...table("Zone Sensible Heating", 3100)].join("\n"),
        ...(withCoilRates ? { variablesEso: eso } : {}),
      };
      return { ok: true, status: 200, json: async () => payload, text: async () => JSON.stringify(payload) } as unknown as Response;
    };
    const run = async (withCoilRates: boolean, options: Record<string, unknown> = {}) => {
      const model = buildSampleOfficeModel(20);
      const executorCalls: number[] = [];
      const seen: Record<string, unknown>[] = [];
      const runner = createAnalysisRunner([
        createEnergyPlusAnalysisHandler({
          workerUrl: "https://thermal-worker.example.test",
          fetchImpl: workerFetch(withCoilRates, seen),
          writebackExecutor: async ({ commands }) => {
            executorCalls.push(commands.length);
            return { writtenBackCount: commands.length };
          },
        }),
      ]);
      const [result] = await runner({
        extra: {}, projectId: "demo-site", modelId: model.modelId, model, dryRun: false,
        requests: [{ engine: ENERGYPLUS_NATIVE_ENGINE, options: { designDayOnly: true, hvacMode: "ideal_loads", writeback: true, ...options }, writeback: true }],
      });
      return { result, executorCalls, seen };
    };
    type SpaceRow = Record<string, unknown> & { unavailable?: Record<string, string> };

    it("reports the latent load as unknown, with the reason, when the worker returns sizing tables only", async () => {
      const { result, executorCalls } = await run(false);
      expect(result?.status).toBe("completed");
      const space = (result?.summary?.spaces as SpaceRow[])[0]!;
      expect(space).toMatchObject({ spaceId: "sp-101", loadBasis: "zone", coolingSensibleW: 4200, coolingLatentW: null, coolingTotalW: null, outdoorAirM3PerS: 0.05 });
      // Never the old share of the sensible load.
      expect(space.coolingLatentW).not.toBe(840);
      expect(space.unavailable?.coolingLatentW).toMatch(/no latent load and no outdoor-air load/);
      expect(result?.summary).toMatchObject({
        loadBasis: "zone", totals: { coolingLatentW: null, coolingTotalW: null },
        proposedWritebackCommandCount: 0, writebackSkipped: [{ spaceId: "sp-101", reason: expect.stringMatching(/no latent load/) }],
      });
      // Nothing is written over the space's load record.
      expect(executorCalls).toEqual([]);
      expect(result?.writebackCommands ?? []).toEqual([]);
      expect(result?.warnings?.join(" ")).toMatch(/not written back/);
    });

    it("reports coil loads with outdoor air when the worker returns the ideal-loads rates, and writes them back", async () => {
      const { result, executorCalls, seen } = await run(true, { indoorRelativeHumidity: 0.45 });
      const space = (result?.summary?.spaces as SpaceRow[])[0]!;
      expect(space).toMatchObject({ peakCoolingAt: "07/21 14:15", peakHeatingAt: "07/21 14:15" });
      expect(result?.summary?.sizingNote).toMatch(/individual space peaks/);
      expect(space).toMatchObject({ spaceId: "sp-101", loadBasis: "coil_with_ventilation", coolingSensibleW: 4650, coolingLatentW: 2110, coolingTotalW: 6760, heatingTotalW: 3900, outdoorAirM3PerS: 0.05 });
      expect(space.unavailable).toBeUndefined();
      expect(result?.summary).toMatchObject({ loadBasis: "coil_with_ventilation", totals: { coolingLatentW: 2110, coolingTotalW: 6760 }, proposedWritebackCommandCount: 1, writebackSkipped: [] });
      expect(executorCalls).toEqual([1]);
      // The document sent to the worker asks for the rates and holds the room at the run's design humidity.
      const sent = seen[0] as Record<string, Record<string, Record<string, unknown>>>;
      expect(Object.keys(sent["Output:Variable"] ?? {})).toHaveLength(6);
      expect(sent["Schedule:Constant"]?.IndoorDesignRh_Dehumidify).toMatchObject({ hourly_value: 45 });
    });

    it("refuses an indoor humidity that is not a fraction", async () => {
      const { result } = await run(true, { indoorRelativeHumidity: 50 });
      expect(result).toMatchObject({ status: "failed", error: expect.stringMatching(/fraction between 0 and 1/) });
    });

    it("thermal.compileEpJson reports each zone's design outdoor air and what a native run returns", async () => {
      const model = buildSampleOfficeModel(0);
      let designDay: CompileEpJsonResult | undefined;
      let detailed: CompileEpJsonResult | undefined;
      const script = defineScript({
        kind: "layout", reads: { all: true }, parameters: {},
        run(ctx) {
          designDay = thermal.compileEpJson(ctx, { includeEpJson: false });
          detailed = thermal.compileEpJson(ctx, { includeEpJson: false, runWeatherFilePeriod: true });
          ctx.report("Native load basis", { designDay: designDay.summary.nativeLoadBasis, weatherFile: detailed.summary.nativeLoadBasis });
        },
      });
      await runScript(script, { slice: sliceModel(model, script.manifest.reads), values: {}, scriptHash: "test-load-basis" });
      expect(designDay?.summary).toMatchObject({ nativeLoadBasis: "coil_with_ventilation", indoorRelativeHumidity: 0.5 });
      expect(designDay?.summary.designOutdoorAir).toHaveLength(designDay!.summary.counts.zones);
      const total = designDay!.summary.designOutdoorAir.reduce((sum, row) => sum + row.m3PerS, 0);
      expect(designDay?.summary.designOutdoorAirM3PerS).toBeCloseTo(total, 6);
      for (const row of designDay!.summary.designOutdoorAir) expect(["ventilation_calc", "authored", "space_use", "load_point", "ashrae_default"]).toContain(row.source);
      expect(detailed?.summary.nativeLoadBasis).toBe("zone");
    });

    it("finds the load basis from a plain question", () => {
      expect(searchReference("latent load from energyplus").slice(0, 3).map((hit) => hit.name)).toContain("thermal.runEnergyPlus");
      expect(searchReference("outdoor air in the energy model").slice(0, 3).map((hit) => hit.name)).toContain("thermal.compileEpJson");
    });
  });

  it("fails closed when no EnergyPlus worker is configured or when an unregistered engine is requested", async () => {
    const model = buildSampleOfficeModel(0);

    const unconfigured = createDefaultThermalAnalysisRunner({ workerUrl: "" });
    const failed = await unconfigured({
      extra: {},
      projectId: "demo-site",
      modelId: model.modelId,
      model,
      requests: [{ engine: ENERGYPLUS_NATIVE_ENGINE, label: "Unconfigured Run", writeback: true }],
      dryRun: false,
    });

    expect(failed).toHaveLength(1);
    expect(failed[0]?.status).toBe("failed");
    expect(failed[0]?.error).toMatch(/MUTINYBIM_THERMAL_WORKER_URL/i);
    expect(failed[0]?.writebackCommands).toBeUndefined();

    const customHandler: AnalysisEngineHandler = {
      engine: "sample_custom_engine",
      async execute({ request }) {
        return {
          engine: request.engine,
          status: "completed",
          summary: { ok: true },
        };
      },
    };
    const registryRunner = createAnalysisRunner([customHandler]);

    const mixed = await registryRunner({
      extra: {},
      projectId: "demo-site",
      modelId: model.modelId,
      model,
      requests: [
        { engine: "sample_custom_engine" },
        { engine: "unregistered_cfd_v1" },
      ],
      dryRun: false,
    });

    expect(mixed[0]?.status).toBe("completed");
    expect(mixed[1]?.status).toBe("failed");
    expect(mixed[1]?.error).toContain("unregistered_cfd_v1");
  });
});
