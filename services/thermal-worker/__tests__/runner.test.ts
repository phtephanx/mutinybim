// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * Tests for @permitzip/thermal-worker: native "EnergyPlus version 26.1.0"
 * software runner, stateless HTTP server, AWS Lambda handler, and end-to-end
 * compatibility with HttpThermalSolver + parseEnergyPlusSummaryOutput (#306).
 */
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import {
  asElementId,
  asRevision,
  DEFAULT_SETTINGS,
  executeCommand,
  withUpgradePolicy,
  type ModelState,
} from "@permitzip/bim-kernel";
import {
  compileModelToEpJson,
  HttpThermalSolver,
  parseEnergyPlusSummaryOutput,
} from "../../../packages/bim-pack-thermal/src";
import { createLambdaHandler, type LambdaHttpEvent } from "../src/lambda";
import {
  detectEnergyPlusBinary,
  parseEnergyPlusErrLog,
  runEnergyPlusEpJson,
  type ExecFileFn,
} from "../src/runner";
import { createThermalWorkerServer, timingSafeBearerMatch, verifyBearerAuthorization } from "../src/server";

const SAMPLE_ERR_OK = [
  "Program Version,EnergyPlus, Version 26.1.0-6f2e40d102, YMD=2026.07.21 12:00,",
  "   ** Warning ** Weather file location will be used rather than entered (IDF) Location object.",
  "   **   ~~~   ** ..Location object=RICHMOND_VA",
  "   ************* EnergyPlus Completed Successfully-- 1 Warning; 0 Severe Errors; Elapsed Time=00hr 00min  0.25sec",
].join("\n");

const SAMPLE_ERR_FATAL = [
  "Program Version,EnergyPlus, Version 26.1.0-6f2e40d102, YMD=2026.07.21 12:00,",
  "   ** Severe  ** BuildingSurface:Detailed=\"WALL_1\" has fewer than 3 vertices.",
  "   **  Fatal  ** Errors occurred on processing input file. Preceding condition(s) cause termination.",
  "   ************* EnergyPlus Terminated--Fatal Error Detected. 0 Warning; 1 Severe Errors; Elapsed Time=00hr 00min  0.05sec",
].join("\n");

function makeOfficeModel(): ModelState {
  let model: ModelState = {
    modelId: "m-thermal-worker",
    revision: asRevision(0),
    elements: {},
    connections: [],
    settings: DEFAULT_SETTINGS,
  };
  const apply = (cmd: Parameters<typeof executeCommand>[1]): void => {
    const res = withUpgradePolicy(() => true, () => executeCommand(model, cmd));
    if (!res.ok) throw new Error(res.error.message);
    model = res.model;
  };
  apply({ type: "create_level", levelId: asElementId("L1"), name: "Level 1", elevationMm: 0 });
  apply({
    type: "set_site_location",
    location: {
      latitudeDeg: 37.5407,
      longitudeDeg: -77.436,
      elevationMm: 50000,
      timeZoneOffsetHours: -5,
      label: "Richmond, VA",
    },
    climate: { climateZone: "4A", stationId: "KRIC" },
    designConditions: [
      {
        id: "summer-db",
        label: "Summer 0.4% DB",
        season: "summer",
        basis: "cooling_dry_bulb",
        dryBulbC: 35,
        wetBulbC: 24.4,
        dailyRangeC: 11.1,
        month: 7,
        day: 21,
      },
      {
        id: "winter-db",
        label: "Winter 99.6% DB",
        season: "winter",
        basis: "heating_dry_bulb",
        dryBulbC: -10,
        month: 1,
        day: 21,
      },
    ],
  });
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
    size: { thicknessMm: 200, heightMm: 3000 },
  });
  apply({
    type: "place_space_in_walls",
    spaceId: asElementId("sp-101"),
    levelId: asElementId("L1"),
    seed: { x: 4000, y: 2500 },
    number: "101",
    name: "Studio",
  });
  apply({
    type: "create_hosted",
    elementId: asElementId("win-1"),
    kind: "opening",
    openingType: "window",
    hostId: asElementId("w-1"),
    s: 4000,
    side: 1,
    size: { widthMm: 3000, heightMm: 1800 },
    values: { "thermal.u_value": 1.8, "thermal.shgc": 0.4 },
  });
  return model;
}

function makeFakeEnergyPlusExec(behavior: {
  readonly versionOutput?: string;
  readonly unavailable?: boolean;
  readonly onRun?: (args: readonly string[], outDir: string) => Promise<void>;
}): ExecFileFn {
  return async (_file, args) => {
    if (behavior.unavailable) {
      const err = Object.assign(new Error("spawn energyplus ENOENT"), { code: "ENOENT" });
      throw err;
    }
    if (args.includes("--version")) {
      return { stdout: behavior.versionOutput ?? "EnergyPlus, Version 26.1.0-6f2e40d102\n", stderr: "" };
    }
    const outIdx = args.indexOf("--output-directory");
    const outDir = outIdx >= 0 ? args[outIdx + 1] : undefined;
    if (!outDir) throw new Error("Missing --output-directory argument");
    if (behavior.onRun) {
      await behavior.onRun(args, outDir);
    }
    return { stdout: "EnergyPlus Completed Successfully.\n", stderr: "" };
  };
}

describe("detectEnergyPlusBinary & parseEnergyPlusErrLog", () => {
  it("detects an installed EnergyPlus 26.x binary and recommends energyplus_native", async () => {
    const info = await detectEnergyPlusBinary("/usr/local/bin/energyplus", {
      execFileFn: makeFakeEnergyPlusExec({ versionOutput: "EnergyPlus, Version 26.1.0-6f2e40d102\n" }),
    });
    expect(info.available).toBe(true);
    expect(info.binary).toBe("/usr/local/bin/energyplus");
    expect(info.version).toBe("26.1.0");
    expect(info.recommendedEngine).toBe("energyplus_native");
  });

  it("reports unavailable binary and recommends ashrae_design_day_reference fallback", async () => {
    const info = await detectEnergyPlusBinary("/nonexistent/energyplus", {
      execFileFn: makeFakeEnergyPlusExec({ unavailable: true }),
    });
    expect(info.available).toBe(false);
    expect(info.recommendedEngine).toBe("ashrae_design_day_reference");
    expect(info.error).toContain("ENOENT");
  });

  it("parses warnings with continuations, severe errors, fatal errors, and program version from .err", () => {
    const parsedOk = parseEnergyPlusErrLog(SAMPLE_ERR_OK);
    expect(parsedOk.programVersion).toBe("26.1.0");
    expect(parsedOk.warnings).toHaveLength(1);
    expect(parsedOk.warnings[0]).toContain("Weather file location will be used");
    expect(parsedOk.warnings[0]).toContain("..Location object=RICHMOND_VA");
    expect(parsedOk.severeErrors).toEqual([]);
    expect(parsedOk.fatalErrors).toEqual([]);

    const parsedFatal = parseEnergyPlusErrLog(SAMPLE_ERR_FATAL);
    expect(parsedFatal.severeErrors).toHaveLength(1);
    expect(parsedFatal.fatalErrors).toHaveLength(1);
    expect(parsedFatal.fatalErrors[0]).toContain("Errors occurred on processing input file");
  });
});

describe("runEnergyPlusEpJson (#306)", () => {
  it("writes in.epJSON to an isolated temp dir, parses eplustbl.json + eplusout.err, and cleans up", async () => {
    let capturedDir = "";
    let capturedArgs: readonly string[] = [];
    let capturedEpJsonText = "";

    const execFileFn = makeFakeEnergyPlusExec({
      onRun: async (args, outDir) => {
        capturedDir = outDir;
        capturedArgs = args;
        capturedEpJsonText = await readFile(join(outDir, "in.epJSON"), "utf8");
        expect(existsSync(outDir)).toBe(true);
        await writeFile(
          join(outDir, "eplustbl.json"),
          JSON.stringify({
            HVACSizingSummary: {
              ZoneSensibleCooling: {
                "SP-101": {
                  calculated_design_load_w: 3100,
                  user_design_load_w: 3565,
                  latent_load_w: 635,
                  user_design_air_flow_m3s: 0.24,
                  design_day_name: "summer-db",
                },
              },
              ZoneSensibleHeating: {
                "SP-101": {
                  calculated_design_load_w: 2800,
                  user_design_load_w: 3500,
                  user_design_air_flow_m3s: 0.19,
                  design_day_name: "winter-db",
                },
              },
            },
          }),
          "utf8",
        );
        await writeFile(join(outDir, "eplusout.err"), SAMPLE_ERR_OK, "utf8");
      },
    });

    const result = await runEnergyPlusEpJson(
      { epJson: { Version: { "Version 1": { version_identifier: "26.1" } } } },
      { execFileFn },
    );

    expect(result.ok).toBe(true);
    expect(result.status).toBe("succeeded");
    expect(result.engine).toBe("energyplus_native");
    expect(result.engineVersion).toBe("26.1.0");
    expect(result.exitCode).toBe(0);
    expect(result.durationMs).toBeGreaterThanOrEqual(0);
    expect(result.warnings).toHaveLength(1);
    expect(result.errText).toContain("EnergyPlus Completed Successfully");
    expect(result.summaryJson).toBeDefined();

    expect(capturedArgs).toContain("--design-day");
    expect(capturedArgs).toContain("--output-prefix");
    expect(capturedArgs).toContain("eplus");
    expect(JSON.parse(capturedEpJsonText)).toEqual({
      Version: { "Version 1": { version_identifier: "26.1" } },
    });
    // Temp directory MUST be removed in finally
    expect(capturedDir.length).toBeGreaterThan(0);
    expect(existsSync(capturedDir)).toBe(false);
  });

  describe("report variables (eplusout.eso)", () => {
    const ESO = "Program Version,EnergyPlus\nEnd of Data Dictionary\nEnd of Data\n";
    const WITH_VARIABLES = {
      Version: { "Version 1": { version_identifier: "26.1" } },
      "Output:Variable": { "IdealLoadsReport 1": { key_value: "*", variable_name: "Zone Ideal Loads Supply Air Latent Cooling Rate", reporting_frequency: "Timestep" } },
    };
    const run = (epJson: Record<string, unknown>, files: Readonly<Record<string, string>>, maxEsoBytes?: number) =>
      runEnergyPlusEpJson(
        { epJson },
        {
          ...(maxEsoBytes !== undefined ? { maxEsoBytes } : {}),
          execFileFn: makeFakeEnergyPlusExec({
            onRun: async (_args, outDir) => {
              await writeFile(join(outDir, "eplustbl.csv"), "Zone Sensible Cooling\n", "utf8");
              await writeFile(join(outDir, "eplusout.err"), SAMPLE_ERR_OK, "utf8");
              for (const [name, text] of Object.entries(files)) await writeFile(join(outDir, name), text, "utf8");
            },
          }),
        },
      );

    it("returns the time series when the document asked for report variables", async () => {
      const result = await run(WITH_VARIABLES, { "eplusout.eso": ESO });
      expect(result.ok).toBe(true);
      expect(result.variablesEso).toBe(ESO);
      expect(result.warnings).toHaveLength(1);
    });

    it("leaves the file out when the document asked for none", async () => {
      const result = await run({ Version: { "Version 1": { version_identifier: "26.1" } } }, { "eplusout.eso": ESO });
      expect(result.ok).toBe(true);
      expect(result).not.toHaveProperty("variablesEso");
      expect(result.warnings).toHaveLength(1);
    });

    it("leaves an oversized file out and says the coil loads are not returned", async () => {
      const result = await run(WITH_VARIABLES, { "eplusout.eso": ESO }, 8);
      expect(result.ok).toBe(true);
      expect(result).not.toHaveProperty("variablesEso");
      expect(result.warnings.join(" ")).toMatch(/over the 8-byte limit \(THERMAL_WORKER_MAX_ESO_BYTES\).*coil and outdoor-air loads are not returned/);
    });

    it("says so when EnergyPlus wrote no time series at all", async () => {
      const result = await run(WITH_VARIABLES, {});
      expect(result.ok).toBe(true);
      expect(result).not.toHaveProperty("variablesEso");
      expect(result.warnings.join(" ")).toMatch(/wrote no eplusout.eso/);
    });
  });

  it("writes in.epw and passes -w when weather file text is supplied", async () => {
    let sawWeatherArg = false;
    let capturedEpw = "";
    let capturedDir = "";

    const execFileFn = makeFakeEnergyPlusExec({
      onRun: async (args, outDir) => {
        capturedDir = outDir;
        const wIdx = args.indexOf("-w");
        sawWeatherArg = wIdx >= 0 && args[wIdx + 1] === join(outDir, "in.epw");
        expect(args).not.toContain("--design-day");
        capturedEpw = await readFile(join(outDir, "in.epw"), "utf8");
        await writeFile(join(outDir, "eplustbl.json"), JSON.stringify({ spaces: [] }), "utf8");
      },
    });

    const result = await runEnergyPlusEpJson(
      {
        epJson: { Version: { "Version 1": { version_identifier: "26.1" } } },
        epw: "LOCATION,Richmond,VA,USA,TMY3,724010,37.50,-77.33,-5.0,50.0\n",
      },
      { execFileFn },
    );

    expect(result.ok).toBe(true);
    expect(sawWeatherArg).toBe(true);
    expect(capturedEpw).toContain("LOCATION,Richmond,VA");
    expect(existsSync(capturedDir)).toBe(false);
  });

  it("handles non-zero exit + fatal .err diagnostics and still removes temp dir", async () => {
    let capturedDir = "";

    const execFileFn = makeFakeEnergyPlusExec({
      onRun: async (_args, outDir) => {
        capturedDir = outDir;
        await writeFile(join(outDir, "eplusout.err"), SAMPLE_ERR_FATAL, "utf8");
        const err = Object.assign(new Error("Command failed with exit code 1"), {
          code: 1,
          stderr: "EnergyPlus fatal error",
        });
        throw err;
      },
    });

    const result = await runEnergyPlusEpJson(
      { epJson: { Version: { "Version 1": { version_identifier: "26.1" } } } },
      { execFileFn },
    );

    expect(result.ok).toBe(false);
    expect(result.status).toBe("failed");
    expect(result.code).toBe("simulation_failed");
    expect(result.exitCode).toBe(1);
    expect(result.errText).toContain("Fatal Error Detected");
    expect(result.error).toContain("Errors occurred on processing input file");
    expect(result.warnings.some((w) => w.includes("Severe:"))).toBe(true);
    expect(existsSync(capturedDir)).toBe(false);
  });

  it("classifies subprocess timeouts and unavailable binaries cleanly", async () => {
    const unavailable = await runEnergyPlusEpJson(
      { epJson: { Version: { "Version 1": { version_identifier: "26.1" } } } },
      { execFileFn: makeFakeEnergyPlusExec({ unavailable: true }) },
    );
    expect(unavailable.ok).toBe(false);
    expect(unavailable.code).toBe("energyplus_unavailable");

    let capturedDir = "";
    const timedOut = await runEnergyPlusEpJson(
      { epJson: { Version: { "Version 1": { version_identifier: "26.1" } } } },
      {
        execFileFn: makeFakeEnergyPlusExec({
          onRun: async (_args, outDir) => {
            capturedDir = outDir;
            const err = Object.assign(new Error("ETIMEDOUT"), { killed: true, signal: "SIGTERM" });
            throw err;
          },
        }),
      },
    );
    expect(timedOut.ok).toBe(false);
    expect(timedOut.code).toBe("timeout");
    expect(existsSync(capturedDir)).toBe(false);
  });

  it("rejects malformed requests without spawning EnergyPlus", async () => {
    const res = await runEnergyPlusEpJson(
      { epJson: null as unknown as Record<string, unknown> },
      { execFileFn: makeFakeEnergyPlusExec({ unavailable: true }) },
    );
    expect(res.ok).toBe(false);
    expect(res.code).toBe("invalid_request");
  });
});

/**
 * Minimal Node `http.request`-backed `fetch` shim for Jest's VM sandbox
 * (which omits global `fetch`), exercising real TCP HTTP against localhost.
 */
async function nodeHttpFetch(url: string | URL | Request, init?: RequestInit): Promise<Response> {
  const target = new URL(typeof url === "string" ? url : url instanceof URL ? url.href : url.url);
  const method = (init?.method ?? "GET").toUpperCase();
  const headers: Record<string, string> = {};
  if (init?.headers) {
    if (Array.isArray(init.headers)) {
      for (const [k, v] of init.headers) headers[k] = v;
    } else if (typeof (init.headers as Headers).forEach === "function") {
      (init.headers as Headers).forEach((v, k) => {
        headers[k] = v;
      });
    } else {
      Object.assign(headers, init.headers as Record<string, string>);
    }
  }
  const bodyStr = typeof init?.body === "string" ? init.body : undefined;
  if (bodyStr !== undefined && !("content-length" in headers) && !("Content-Length" in headers)) {
    headers["content-length"] = String(Buffer.byteLength(bodyStr, "utf8"));
  }

  return new Promise<Response>((resolve, reject) => {
    const req = httpRequest(
      {
        hostname: target.hostname,
        port: target.port,
        path: `${target.pathname}${target.search}`,
        method,
        headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          const status = res.statusCode ?? 0;
          resolve({
            ok: status >= 200 && status < 300,
            status,
            text: async () => text,
            json: async () => JSON.parse(text) as unknown,
          } as unknown as Response);
        });
      },
    );
    req.on("error", reject);
    if (bodyStr !== undefined) req.write(bodyStr);
    req.end();
  });
}

describe("End-to-end HTTP server + HttpThermalSolver + parseEnergyPlusSummaryOutput", () => {
  it("runs HttpThermalSolver against createThermalWorkerServer with eplustbl.json output", async () => {
    const model = makeOfficeModel();
    const compiled = compileModelToEpJson(model);
    const zoneName = compiled.spaceToZoneName.get(asElementId("sp-101"))!;

    const execFileFn = makeFakeEnergyPlusExec({
      onRun: async (_args, outDir) => {
        const written = JSON.parse(await readFile(join(outDir, "in.epJSON"), "utf8")) as Record<string, unknown>;
        expect(written.Zone).toBeDefined();
        await writeFile(
          join(outDir, "eplustbl.json"),
          JSON.stringify({
            HVACSizingSummary: {
              ZoneSensibleCooling: {
                [zoneName]: {
                  calculated_design_load_w: 3000,
                  user_design_load_w: 3450,
                  latent_load_w: 650,
                  user_design_air_flow_m3s: 0.25,
                  design_day_name: "summer-db",
                },
              },
              ZoneSensibleHeating: {
                [zoneName]: {
                  calculated_design_load_w: 2500,
                  user_design_load_w: 3125,
                  user_design_air_flow_m3s: 0.18,
                  design_day_name: "winter-db",
                },
              },
            },
          }),
          "utf8",
        );
        await writeFile(join(outDir, "eplusout.err"), SAMPLE_ERR_OK, "utf8");
      },
    });

    const server = createThermalWorkerServer({ execFileFn, apiKey: "test-secret" });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      // Health check
      const healthRes = await nodeHttpFetch(`${baseUrl}/health`);
      expect(healthRes.status).toBe(200);
      const healthJson = (await healthRes.json()) as Record<string, unknown>;
      expect(healthJson).toEqual({
        ok: true,
        service: "thermal-worker",
        energyPlusAvailable: true,
        energyPlusVersion: "26.1.0",
        engine: "energyplus_native",
      });

      // Missing API key returns 401
      const unauthRes = await nodeHttpFetch(`${baseUrl}/v1/run`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ epJson: {} }),
      });
      expect(unauthRes.status).toBe(401);

      // End-to-end HttpThermalSolver run
      const solver = new HttpThermalSolver({
        endpoint: baseUrl,
        apiKey: "test-secret",
        fetchFn: nodeHttpFetch,
      });
      const solveRes = await solver.solve({ model });
      expect(solveRes.status).toBe("succeeded");
      expect(solveRes.engineVersion).toBe("26.1.0");
      expect(solveRes.spaces).toHaveLength(1);
      expect(solveRes.spaces[0]?.spaceId).toBe(asElementId("sp-101"));
      expect(solveRes.spaces[0]?.coolingSensibleW).toBe(3450);
      expect(solveRes.spaces[0]?.coolingLatentW).toBe(650);
      expect(solveRes.spaces[0]?.coolingTotalW).toBe(4100);
      expect(solveRes.spaces[0]?.heatingTotalW).toBe(3125);
      expect(solveRes.spaces[0]?.supplyAirflowM3PerS).toBe(0.25);
      expect(solveRes.warnings.some((w) => w.includes("Weather file location"))).toBe(true);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("supports eplustbl.csv-only EnergyPlus output through parseEnergyPlusSummaryOutput", async () => {
    const model = makeOfficeModel();
    const compiled = compileModelToEpJson(model);
    const zoneName = compiled.spaceToZoneName.get(asElementId("sp-101"))!;

    const csvOutput = [
      "REPORT:,HVAC Sizing Summary",
      "Zone Sensible Cooling",
      ",Zone,Calculated Design Load [W],User Design Load [W],Calculated Design Air Flow [m3/s],User Design Air Flow [m3/s]",
      `,${zoneName},2900.0,3335.0,0.20,0.23`,
      ",Total,2900.0,3335.0,0.20,0.23",
      "",
      "Zone Sensible Heating",
      ",Zone,Calculated Design Load [W],User Design Load [W],Calculated Design Air Flow [m3/s],User Design Air Flow [m3/s]",
      `,${zoneName},2400.0,3000.0,0.16,0.18`,
      ",Total,2400.0,3000.0,0.16,0.18",
    ].join("\n");

    const runRes = await runEnergyPlusEpJson(
      { epJson: compiled.epJson },
      {
        execFileFn: makeFakeEnergyPlusExec({
          onRun: async (_args, outDir) => {
            await writeFile(join(outDir, "eplustbl.csv"), csvOutput, "utf8");
            await writeFile(join(outDir, "eplusout.err"), SAMPLE_ERR_OK, "utf8");
          },
        }),
      },
    );

    expect(runRes.ok).toBe(true);
    expect(runRes.summaryJson).toBeUndefined();
    expect(runRes.tabularCsv).toContain("Zone Sensible Cooling");

    const parsed = parseEnergyPlusSummaryOutput(compiled, runRes.summaryJson, runRes.tabularCsv);
    expect(parsed.spaces).toHaveLength(1);
    expect(parsed.spaces[0]?.coolingSensibleW).toBe(2900);
    expect(parsed.spaces[0]?.heatingTotalW).toBe(2400);
    expect(parsed.spaces[0]?.supplyAirflowM3PerS).toBe(0.2);
  });

  it("returns 400 on malformed JSON, 413 on oversized body, and 503 when EnergyPlus is unavailable", async () => {
    const server = createThermalWorkerServer({
      execFileFn: makeFakeEnergyPlusExec({ unavailable: true }),
      maxBodyBytes: 256,
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      const badJson = await nodeHttpFetch(`${baseUrl}/v1/run`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{not valid json",
      });
      expect(badJson.status).toBe(400);

      const tooLarge = await nodeHttpFetch(`${baseUrl}/v1/run`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ epJson: { pad: "x".repeat(400) } }),
      });
      expect(tooLarge.status).toBe(413);

      const unavailable = await nodeHttpFetch(`${baseUrl}/v1/run`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ epJson: { Version: {} } }),
      });
      expect(unavailable.status).toBe(503);
      const body = (await unavailable.json()) as Record<string, unknown>;
      expect(body.code).toBe("energyplus_unavailable");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

describe("AWS Lambda Container Image handler (lambda.ts)", () => {
  it("handles GET /health and POST /v1/run (plain and base64-encoded Function URL events)", async () => {
    const lambdaHandler = createLambdaHandler({
      execFileFn: makeFakeEnergyPlusExec({
        onRun: async (_args, outDir) => {
          await writeFile(
            join(outDir, "eplustbl.json"),
            JSON.stringify({
              spaces: [
                {
                  spaceId: "sp-101",
                  zoneName: "sp-101",
                  coolingSensibleW: 3200,
                  coolingLatentW: 800,
                  coolingTotalW: 4000,
                  heatingTotalW: 3100,
                  supplyAirflowM3PerS: 0.22,
                },
              ],
            }),
            "utf8",
          );
          await writeFile(join(outDir, "eplusout.err"), SAMPLE_ERR_OK, "utf8");
        },
      }),
    });

    const healthEvent: LambdaHttpEvent = {
      version: "2.0",
      rawPath: "/health",
      requestContext: { http: { method: "GET", path: "/health" } },
    };
    const healthRes = await lambdaHandler(healthEvent);
    expect(healthRes.statusCode).toBe(200);
    expect(JSON.parse(healthRes.body)).toEqual({
      ok: true,
      service: "thermal-worker",
      energyPlusAvailable: true,
      energyPlusVersion: "26.1.0",
      engine: "energyplus_native",
    });

    const payloadJson = JSON.stringify({
      epJson: { Version: { "Version 1": { version_identifier: "26.1" } } },
    });

    const runEvent: LambdaHttpEvent = {
      version: "2.0",
      rawPath: "/v1/run",
      requestContext: { http: { method: "POST", path: "/v1/run" } },
      body: payloadJson,
    };
    const runRes = await lambdaHandler(runEvent);
    expect(runRes.statusCode).toBe(200);
    const parsedRun = JSON.parse(runRes.body) as Record<string, unknown>;
    expect(parsedRun.ok).toBe(true);
    expect(parsedRun.engineVersion).toBe("26.1.0");
    expect(parsedRun.summaryJson).toBeDefined();

    // Base64-encoded body with API Gateway stage prefix
    const b64Event: LambdaHttpEvent = {
      version: "2.0",
      rawPath: "/prod/v1/run",
      requestContext: { stage: "prod", http: { method: "POST", path: "/prod/v1/run" } },
      body: Buffer.from(payloadJson, "utf8").toString("base64"),
      isBase64Encoded: true,
    };
    const b64Res = await lambdaHandler(b64Event);
    expect(b64Res.statusCode).toBe(200);
    expect((JSON.parse(b64Res.body) as Record<string, unknown>).ok).toBe(true);
  });

  it("returns 400 on invalid JSON, 503 when EnergyPlus is unavailable, and 404 on unknown routes", async () => {
    const lambdaHandler = createLambdaHandler({
      execFileFn: makeFakeEnergyPlusExec({ unavailable: true }),
    });

    const badJson = await lambdaHandler({
      rawPath: "/v1/run",
      requestContext: { http: { method: "POST" } },
      body: "{bad",
    });
    expect(badJson.statusCode).toBe(400);

    const unavailable = await lambdaHandler({
      rawPath: "/v1/run",
      requestContext: { http: { method: "POST" } },
      body: JSON.stringify({ epJson: { Version: {} } }),
    });
    expect(unavailable.statusCode).toBe(503);

    const notFound = await lambdaHandler({
      rawPath: "/unknown",
      requestContext: { http: { method: "GET" } },
    });
    expect(notFound.statusCode).toBe(404);
  });

  it("enforces CNSA 2.0 SHA-512 constant-time Bearer auth with dual-key rotation grace and fail-closed requireAuth", async () => {
    expect(timingSafeBearerMatch("k-current-384bit", "k-current-384bit")).toBe(true);
    expect(timingSafeBearerMatch("k-current-384bit", "k-wrong")).toBe(false);
    expect(timingSafeBearerMatch("", "k-current-384bit")).toBe(false);

    // Fail-closed when requireAuth=true and no keys exist
    expect(verifyBearerAuthorization("Bearer anything", [], true)).toBe(false);
    expect(verifyBearerAuthorization(undefined, [], true)).toBe(false);
    // Open when requireAuth=false and no keys exist (local dev)
    expect(verifyBearerAuthorization(undefined, [], false)).toBe(true);

    // Dual-key rotation grace accepts both current and previous keys
    expect(verifyBearerAuthorization("Bearer new-key", ["new-key", "old-key"], true)).toBe(true);
    expect(verifyBearerAuthorization("Bearer old-key", ["new-key", "old-key"], true)).toBe(true);
    expect(verifyBearerAuthorization("Bearer wrong-key", ["new-key", "old-key"], true)).toBe(false);

    // HTTP server with dynamic resolveApiKeys + requireAuth=true
    let keys: string[] = [];
    let shouldFailProvider = false;
    const server = createThermalWorkerServer({
      execFileFn: makeFakeEnergyPlusExec({ unavailable: true }),
      requireAuth: true,
      resolveApiKeys: async () => {
        if (shouldFailProvider) throw new Error("secret store unreachable");
        return keys;
      },
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      const body = JSON.stringify({ epJson: { Version: {} } });
      // Empty key set fails closed with 401
      const emptyRes = await nodeHttpFetch(`${baseUrl}/v1/run`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: "Bearer any-key" },
        body,
      });
      expect(emptyRes.status).toBe(401);

      // Provider error fails closed with 503
      shouldFailProvider = true;
      const errRes = await nodeHttpFetch(`${baseUrl}/v1/run`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: "Bearer any-key" },
        body,
      });
      expect(errRes.status).toBe(503);

      // Rotate to [newKey, oldKey]: both pass auth (reaching 503 energyplus_unavailable rather than 401)
      shouldFailProvider = false;
      keys = ["new-rotated-key", "previous-grace-key"];
      for (const token of keys) {
        const okRes = await nodeHttpFetch(`${baseUrl}/v1/run`, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
          body,
        });
        expect(okRes.status).toBe(503);
        const parsed = (await okRes.json()) as { code?: string };
        expect(parsed.code).toBe("energyplus_unavailable");
      }

      const badRes = await nodeHttpFetch(`${baseUrl}/v1/run`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: "Bearer retired-key" },
        body,
      });
      expect(badRes.status).toBe(401);

      // GET /health remains unauthenticated for container readiness probes
      const healthRes = await nodeHttpFetch(`${baseUrl}/health`);
      expect(healthRes.status).toBe(200);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }

    // Lambda handler enforces the exact same dual-key + fail-closed contract
    const guardedLambda = createLambdaHandler({
      execFileFn: makeFakeEnergyPlusExec({ unavailable: true }),
      requireAuth: true,
      apiKey: "lambda-current",
      previousApiKey: "lambda-previous",
    });
    const ev = (authorization?: string): LambdaHttpEvent => ({
      rawPath: "/v1/run",
      requestContext: { http: { method: "POST" } },
      headers: authorization ? { authorization } : {},
      body: JSON.stringify({ epJson: { Version: {} } }),
    });
    expect((await guardedLambda(ev())).statusCode).toBe(401);
    expect((await guardedLambda(ev("Bearer wrong"))).statusCode).toBe(401);
    expect((await guardedLambda(ev("Bearer lambda-previous"))).statusCode).toBe(503);
    expect((await guardedLambda(ev("Bearer lambda-current"))).statusCode).toBe(503);
  });
});
