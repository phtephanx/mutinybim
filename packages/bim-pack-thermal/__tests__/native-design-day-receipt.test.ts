// SPDX-License-Identifier: Apache-2.0

/** @jest-environment node */
import { createHash } from "node:crypto";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { DEFAULT_SETTINGS, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { compileModelToEpJson, HttpThermalSolver, nativeDesignDayReceipt, thermalDesignDayBasis, type ThermalDesignDayBasis } from "../src";

const BUILD = "26.1.0-6f2e40d102";
const OUTPUT_HEADER = ",,Calculated Design Load [W],User Design Load [W],Calculated Design Air Flow [m3/s],User Design Air Flow [m3/s],Design Day Name";
const SUCCESS_LOG = "Program Version,EnergyPlus, Version " + BUILD + ", YMD=2026.01.01 00:00,\n"
  + "   ************* EnergyPlus Completed Successfully-- 2 Warning; 0 Severe Errors; Elapsed Time=00hr 00min  0.16sec\n";
const tabular = (basis: ThermalDesignDayBasis) => [
  "Zone Sensible Cooling", "", OUTPUT_HEADER,
  ...basis.expectedZones.map(({ zoneName }, i) => "," + zoneName.toUpperCase() + "," + (150 + i) + ",180,0.008,0.009,\"Synthetic Summer, noon\""),
  "", "Zone Sensible Heating", "", OUTPUT_HEADER,
  ...basis.expectedZones.map(({ zoneName }) => "," + zoneName.toUpperCase() + ",0,0,0,0,Synthetic Winter"),
  "",
].join("\r\n");

let model: ModelState;
let basis: ThermalDesignDayBasis;
beforeAll(() => {
  installFirstPartyAddOns();
  model = createShowcaseDemoModel("native-solver-readback-test");
  basis = thermalDesignDayBasis(model);
});

const output = (changes: Partial<Parameters<typeof nativeDesignDayReceipt>[1]> = {}) => ({
  inputDigest: basis.epJsonDigest, runMode: "design_day" as const, errText: SUCCESS_LOG, engineVersion: "26.1.0",
  tabularCsv: tabular(basis), ...changes,
});

it("reports exact authored SI basis and the agreed epJSON bytes without dispatching", () => {
  const { jsonText } = compileModelToEpJson(model);
  expect(basis.modelRevision).toBe(model.revision);
  expect(basis.epJsonDigest).toBe("sha256:" + createHash("sha256").update(jsonText).digest("hex"));
  expect(basis.designDays).toEqual(expect.arrayContaining([expect.objectContaining({ source: "authored",
    dryBulb: { kind: "temperature", unit: "degC", value: expect.any(Number) } })]));
  expect(basis.expectedZones.length).toBeGreaterThan(1);
  expect(basis.schemaErrors).toEqual([]);
});

it("compares the native build with the version in the compiled document", () => {
  const compiled = compileModelToEpJson(model, { version: "26.2" });
  const other = thermalDesignDayBasis(model, compiled);
  expect(other.epJsonVersion).toBe("26.2");
  const run = output({ inputDigest: compiled.digest });
  expect(nativeDesignDayReceipt(other, run).state).toBe("unresolved");
  expect(nativeDesignDayReceipt(other, {
    ...run, engineVersion: "26.2.0", errText: SUCCESS_LOG.replace("26.1.0", "26.2.0"),
  }).state).toBe("read_back");
});

it("marks defaults and no zones as missing on a model with no authored inputs", () => {
  const blank = { modelId: "blank", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const blankBasis = thermalDesignDayBasis(blank);
  expect(blankBasis.siteLocation).toBe("compiler_default");
  expect(blankBasis.missingFacts).toEqual(expect.arrayContaining([
    { fact: "site_location" }, { fact: "site_design_conditions" }, { fact: "thermal_zones" },
  ]));
  expect(nativeDesignDayReceipt(blankBasis, output()).state).toBe("unresolved");
});

it("binds complete native tables with exact units, keeping real zero distinct from a missing cell", () => {
  const receipt = nativeDesignDayReceipt(basis, output());
  if (receipt.state !== "read_back") throw new Error(JSON.stringify(receipt.problems));
  expect(receipt.engineBuild).toBe(BUILD);
  expect(receipt.zones.map(({ spaceId }) => spaceId)).toEqual(basis.expectedZones.map(({ spaceId }) => spaceId));
  expect(receipt.zones[0]).toMatchObject({
    cooling: { calculatedSensible: { kind: "thermal_power", unit: "W", value: 150 }, userSensible: { value: 180 }, calculatedAirflow: { value: 0.008 },
      userAirflow: { kind: "flow_air", unit: "m3/s", value: 0.009 }, designDayName: "Synthetic Summer, noon" },
    heating: { calculatedSensible: { value: 0 }, userSensible: { value: 0 } },
  });
  expect(receipt.zones[0]?.cooling).not.toHaveProperty("latentW");
  expect(nativeDesignDayReceipt(basis, output())).toEqual(receipt);
  const laterRevision = nativeDesignDayReceipt({ ...basis, modelRevision: basis.modelRevision + 1 }, output());
  if (laterRevision.state !== "read_back") throw new Error("The new snapshot has identical solver inputs.");
  expect(laterRevision.normalizedDigest).not.toBe(receipt.normalizedDigest);
});

it.each([
  ["missing table", (csv: string) => csv.replace("Zone Sensible Heating", "No heating report")],
  ["wrong units", (csv: string) => csv.replace("Calculated Design Load [W]", "Calculated Design Load [kW]")],
  ["missing value", (csv: string) => csv.replace(",150,180,", ",,180,")],
  ["duplicate zone", (csv: string) => csv.replace(",150,180,0.008,0.009,\"Synthetic Summer, noon\"", ",150,180,0.008,0.009,test\r\n," + basis.expectedZones[0]!.zoneName + ",150,180,0.008,0.009,test")],
  ["unknown zone", (csv: string) => csv.replace(basis.expectedZones[0]!.zoneName.toUpperCase(), "OTHER_ZONE")],
])("keeps %s unresolved even with a successful engine exit", (_name, change) => {
  expect(nativeDesignDayReceipt(basis, output({ tabularCsv: change(tabular(basis)) })).state).toBe("unresolved");
});

it("does not make an attestation from a different input, annual weather, or a run with severe errors", () => {
  for (const mismatch of [{ inputDigest: "sha256:different" }, { runMode: "weather_file" as const },
    { errText: SUCCESS_LOG.replace("0 Severe", "1 Severe") }, { engineVersion: "26.2.0" }]) {
    expect(nativeDesignDayReceipt(basis, output(mismatch)).state).toBe("unresolved");
  }
});

it("adds native evidence to the established HTTP solver without changing its writeback contract", async () => {
  const fetched: typeof fetch = async (_url, init) => {
    const posted = JSON.parse(String(init?.body)) as { epJson: Record<string, unknown> };
    const exactDigest = "sha256:" + createHash("sha256").update(JSON.stringify(posted.epJson, null, 2) + "\n").digest("hex");
    return { ok: true, json: async () => ({ status: "succeeded", engine: "energyplus_native", ...output({ inputDigest: exactDigest }) }) } as Response;
  };
  const solver = new HttpThermalSolver({ endpoint: "http://localhost:8090", fetchFn: fetched });
  const result = await solver.solve({ model });
  expect(result.diagnostics).toEqual([]);
  expect(result.nativeDesignDayReceipt?.state).toBe("read_back");
  const annual = await solver.solve({ model, epwText: "synthetic weather" });
  expect(annual.nativeDesignDayReceipt).toBeUndefined();
});

it("applies the requested ACH to the actual worker document, fingerprint and receipt without changing ventilation", async () => {
  const documents: Record<string, unknown>[] = [];
  const fetched: typeof fetch = async (_url, init) => {
    const { epJson } = JSON.parse(String(init?.body));
    documents.push(epJson);
    const inputDigest = "sha256:" + createHash("sha256").update(JSON.stringify(epJson, null, 2) + "\n").digest("hex");
    return { ok: true, json: async () => ({ status: "succeeded", engine: "energyplus_native", ...output({ inputDigest }) }) } as Response;
  };
  const solver = new HttpThermalSolver({ endpoint: "http://localhost:8090", fetchFn: fetched });
  const baseline = await solver.solve({ model });
  const sealed = await solver.solve({ model, infiltrationAch: 0 });
  const trial = await solver.solve({ model, infiltrationAch: 0.62 });
  const infiltration = "ZoneInfiltration:DesignFlowRate";
  expect(documents[0]![infiltration]).toBeDefined();
  expect(documents[1]![infiltration]).toBeUndefined();
  expect(documents[1]!["DesignSpecification:OutdoorAir"]).toEqual(documents[0]!["DesignSpecification:OutdoorAir"]);
  const rates = Object.values(documents[2]![infiltration] as Record<string, { air_changes_per_hour: number }>);
  expect(rates.length).toBeGreaterThan(0);
  expect(rates.every((row) => row.air_changes_per_hour === 0.62)).toBe(true);
  expect(new Set([baseline, sealed, trial].map((r) => r.inputFingerprint)).size).toBe(3);
  const compiled = compileModelToEpJson(model, { infiltrationAch: 0 });
  expect(compiled.epJson).toEqual(documents[1]!);
  expect(sealed.nativeDesignDayReceipt?.state).toBe("read_back");
  const testBasis = thermalDesignDayBasis(model, compiled);
  expect(testBasis.zones.every((z) => z.infiltration.value === 0 && z.sources.infiltration === "run_override")).toBe(true);
  expect(thermalDesignDayBasis(model)).toEqual(basis);
});

it.each([-1, 51, NaN, Infinity])("rejects invalid ACH %p before compiling", (infiltrationAch) => {
  expect(() => compileModelToEpJson(model, { infiltrationAch })).toThrow(/infiltrationAch/);
});
