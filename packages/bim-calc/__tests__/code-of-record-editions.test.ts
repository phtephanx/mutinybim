/**
 * @jest-environment node
 *
 * The Codes form's edition lists and its "no tables" notice come from
 * `supportedCodeOfRecordEditions` and `codeOfRecordCalcBasis`. Each listed
 * edition must resolve when saved and read back the way `ctx.calc` reads it,
 * and the form's answer must agree with that calculation path for any code.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, codeOfRecordDecision, executeCommand, readActiveCodeAdoptions, withUpgradePolicy, type CodeOfRecord, type ModelState, type Revision } from "@permitzip/bim-kernel";
import {
  CALC_CODE_OF_RECORD_DISCIPLINES,
  IFGC_EDITIONS,
  IPC_EDITIONS,
  NEC_EDITIONS,
  builtinCalcRegistry,
  codeOfRecordCalcBasis,
  supportedCodeOfRecordEditionOf,
  supportedCodeOfRecordEditions,
  type RunRequest,
} from "../src";

installFirstPartyAddOns();
const registry = builtinCalcRegistry();

const CALC_FOR: Readonly<Record<string, string>> = { electrical: "nec.size_circuit", plumbing: "plumbing.pressure_report", fuel_gas: "plumbing.size_gas" };

/** Records the code as the Codes form saves it, then reads it back and asks the calc's resolver, as `ctx.calc` does. */
function calcResolves(code: CodeOfRecord, place: string | null): boolean {
  let model: ModelState = { modelId: "code-of-record-editions", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const record = (command: Parameters<typeof executeCommand>[1]) => {
    const result = withUpgradePolicy(() => true, () => executeCommand(model, command));
    if (!result.ok) throw new Error(result.error.message);
    model = result.model;
  };
  if (place) record({ type: "record_determination", determinationId: "det-place", subject: { kind: "model" }, key: "jurisdiction", value: place, reasoning: "Where the project is.", decidedBy: "test", confidence: "high" });
  const decision = codeOfRecordDecision(code);
  record({ type: "record_determination", determinationId: "det-code", subject: { kind: "model" }, ...decision, inputs: [...decision.inputs], reasoning: "test", decidedBy: "test", confidence: "high" });
  // The same reading and request shape as ctx.calc (packages/bim-script/src/context.ts).
  const adoptions = readActiveCodeAdoptions(model, { electrical: "Electrical", plumbing: "IPC", fuel_gas: "IFGC" });
  const toAdoption = (a: (typeof adoptions.byDomain)[string] | undefined) => (a ? { codeName: a.codeName, edition: a.edition, status: a.status, ...(a.instrument ? { instrument: a.instrument } : {}) } : undefined);
  const electrical = adoptions.byDomain.electrical;
  const plumbing = toAdoption(adoptions.byDomain.plumbing);
  const fuelGas = toAdoption(adoptions.byDomain.fuel_gas);
  const request: Omit<RunRequest, "calc" | "inputs"> = {
    ...(adoptions.jurisdiction ? { jurisdiction: adoptions.jurisdiction } : {}),
    ...(electrical ? { projectAdoption: { ...toAdoption(electrical)!, ...(adoptions.jurisdiction ? { jurisdiction: adoptions.jurisdiction } : {}) } } : {}),
    ...(plumbing || fuelGas ? { projectAdoptions: { ...(plumbing ? { plumbing } : {}), ...(fuelGas ? { fuel_gas: fuelGas } : {}) } } : {}),
  };
  const calc = CALC_FOR[code.discipline];
  if (!calc) throw new Error(`no calc for ${code.discipline}`);
  return registry.resolvesCode(calc, request);
}

describe("supported code-of-record editions", () => {
  it("lists exactly the bundled editions, in the words the resolvers recognise", () => {
    expect(CALC_CODE_OF_RECORD_DISCIPLINES).toEqual(["electrical", "plumbing", "fuel_gas"]);
    expect(supportedCodeOfRecordEditions("electrical").map((o) => o.label)).toEqual(NEC_EDITIONS.map((y) => `NFPA 70 (NEC) ${y}`));
    expect(supportedCodeOfRecordEditions("plumbing").map((o) => o.label)).toEqual(IPC_EDITIONS.map((y) => `IPC ${y}`));
    expect(supportedCodeOfRecordEditions("fuel_gas").map((o) => o.label)).toEqual(IFGC_EDITIONS.map((y) => `IFGC ${y}`));
    for (const discipline of ["building", "structural", "fire", "energy", "mechanical"]) {
      expect(supportedCodeOfRecordEditions(discipline)).toEqual([]);
      expect(codeOfRecordCalcBasis({ discipline, instrument: "IBC", edition: "2021" }, "US-VA")).toBeNull();
    }
  });

  const options = CALC_CODE_OF_RECORD_DISCIPLINES.flatMap((d) => supportedCodeOfRecordEditions(d));
  it.each(options.flatMap((o) => [null, "US-VA", "US-MD", "SE"].map((place) => [o.label, o.discipline, place, o] as const)))("%s (%s) at %s resolves when saved and read back like ctx.calc", (_label, discipline, place, option) => {
    const code = { discipline, instrument: option.instrument, edition: option.edition };
    expect(calcResolves(code, place)).toBe(true);
    expect(codeOfRecordCalcBasis(code, place)).toEqual({ runs: true, family: option.family, edition: option.edition, tables: expect.any(String) });
    expect(supportedCodeOfRecordEditionOf(code)).toEqual(option);
  });

  it.each([
    // [discipline, instrument, edition, adoptedAs, place, runs]
    ["electrical", "IBC", "2021", undefined, "US-VA", false],
    ["electrical", "NEC", "2017", undefined, "US-VA", false],
    ["electrical", "CSA C22.1", "24", undefined, null, false],
    ["electrical", "NFPA 70 (NEC)", "2023", "Canadian Electrical Code 2024", null, false],
    ["electrical", "NEC", "2023", undefined, null, true],
    ["electrical", "NFPA 70", "2020", "Virginia Electrical Code 2020", "US-VA", true],
    ["electrical", "Virginia Electrical Code", "2020", undefined, "US-VA", true],
    ["plumbing", "UPC", "2021", undefined, "US-VA", false],
    ["plumbing", "IPC", "2018", undefined, "US-VA", false],
    ["plumbing", "IPC", "2021", "Virginia Plumbing Code 2021", "US-VA", true],
    ["plumbing", "IPC", "current", undefined, null, false],
    ["plumbing", "IPC", "current", undefined, "US-VA", true],
    ["fuel_gas", "IFGC", "2024", undefined, "US-VA", false],
  ] as const)("%s %s %s (adopted as %s) at %s: the form and ctx.calc agree", (discipline, instrument, edition, adoptedAs, place, runs) => {
    const code = { discipline, instrument, edition, ...(adoptedAs ? { adoptedAs } : {}) };
    expect(calcResolves(code, place)).toBe(runs);
    expect(codeOfRecordCalcBasis(code, place)?.runs).toBe(runs);
  });

  it.each([
    ["plumbing", "IBC", "2021", undefined],
    ["plumbing", "Municipal Plumbing Code", "2021", undefined],
    ["plumbing", "IFGC", "2021", undefined],
    ["plumbing", "IPC", "2021", "UPC 2021"],
    ["plumbing", "IPC", "2021", "Virginia Plumbing Code 2018"],
    ["fuel_gas", "NFPA 54", "2021", undefined],
    ["fuel_gas", "IPC", "2021", undefined],
    ["fuel_gas", "IFGC", "2021", "NFPA 54"],
    ["fuel_gas", "Unlisted standard", "current", undefined],
  ] as const)("%s %s %s cannot borrow unrelated tables from a matching year or the project state", (discipline, instrument, edition, adoptedAs) => {
    const code = { discipline, instrument, edition, ...(adoptedAs ? { adoptedAs } : {}) };
    expect(calcResolves(code, "US-VA")).toBe(false);
    expect(codeOfRecordCalcBasis(code, "US-VA")?.runs).toBe(false);
  });

  it.each([
    ["plumbing", "International Plumbing Code", "US-MD"],
    ["plumbing", "Maryland Plumbing Code", "US-MD"],
    ["plumbing", "VPC", "US-VA"],
    ["fuel_gas", "Virginia Fuel Gas Code", "US-VA"],
    ["fuel_gas", "International Fuel Gas Code", "US-VA"],
  ] as const)("recognises %s %s at %s", (discipline, instrument, place) => {
    expect(calcResolves({ discipline, instrument, edition: "2021" }, place)).toBe(true);
  });

  it.each([
    ["fuel_gas", "Virginia Fuel Gas Code (VFGC)", null, true],
    ["fuel_gas", "Virginia Fuel Gas Code (VFGC)", "US-VA", true],
    ["fuel_gas", "International Fuel Gas Code (IFGC)", "US-VA", true],
    ["plumbing", "Virginia Plumbing Code (VPC)", "US-VA", true],
    ["plumbing", "International Plumbing Code (IPC)", null, true],
    ["plumbing", "Maryland Plumbing Code (MPC)", "US-MD", true],
    ["plumbing", " Virginia  Plumbing code (vpc) ", "US-VA", true],
    ["plumbing", "Virginia Plumbing Code (MPC)", null, false],
    ["plumbing", "Virginia Plumbing Code (VPC)", "US-MD", false],
    ["plumbing", "Virginia Plumbing Code (IPC)", "US-VA", false],
    ["plumbing", "Municipal Plumbing Code (IPC)", "US-VA", false],
    ["plumbing", "International Plumbing Code (IFGC)", "US-VA", false],
    ["fuel_gas", "Virginia Fuel Gas Code (VFGC) 2018", "US-VA", false],
    ["fuel_gas", "Virginia Fuel Gas Code (IFGC)", "US-VA", false],
    ["fuel_gas", "International Fuel Gas Code (IFGC) (NFPA 54)", null, false],
  ] as const)("pairs the exact %s title and abbreviation %s at %s", (discipline, instrument, place, runs) => {
    const code = { discipline, instrument, edition: "2021" };
    const legacy = { codeName: instrument, edition: "2021", status: "confirmed" as const };
    const calc = discipline === "plumbing" ? "plumbing.size_drain" : "plumbing.size_gas";
    expect(registry.resolvesCode(calc, { ...(place ? { jurisdiction: place } : {}), projectAdoptions: { [discipline]: legacy } })).toBe(runs);
    expect(calcResolves(code, place)).toBe(runs);
    expect(codeOfRecordCalcBasis(code, place)?.runs).toBe(runs);
  });

  it("requires the adopting title and the named instrument to agree", () => {
    const code = { discipline: "fuel_gas", instrument: "International Fuel Gas Code (IFGC)", edition: "2021" };
    for (const [adoptedAs, runs] of [["Virginia Fuel Gas Code (VFGC)", true], ["Virginia Fuel Gas Code (MPC)", false]] as const) {
      expect(calcResolves({ ...code, adoptedAs }, "US-VA")).toBe(runs);
      expect(codeOfRecordCalcBasis({ ...code, adoptedAs }, "US-VA")?.runs).toBe(runs);
    }
  });

  it("still allows explicit comparisons without treating an unrelated project code as an adoption", () => {
    const project = { codeName: "IBC 2021", edition: "2021", status: "confirmed" as const };
    for (const [calc, discipline, family] of [["plumbing.size_drain", "plumbing", "ipc"], ["plumbing.size_gas", "fuel_gas", "ifgc"]] as const) {
      const args = { projectAdoptions: { [discipline]: project }, state: "VA" };
      expect(registry.resolvesCode(calc, args)).toBe(false);
      expect(registry.resolvesCode(calc, { ...args, editions: { [family]: "2021" } })).toBe(true);
    }
  });

  it.each(["", "current"])("uses the project location for a recognised family with edition '%s' only where an adoption exists", (edition) => {
    const ipc = { discipline: "plumbing", instrument: "IPC", edition };
    const ifgc = { discipline: "fuel_gas", instrument: "IFGC", edition };
    for (const code of [ipc, ifgc]) {
      expect(codeOfRecordCalcBasis(code, "US-VA")).toMatchObject({ runs: true, edition: "2021", fromPlace: true });
      expect(codeOfRecordCalcBasis(code, null)?.runs).toBe(false);
      expect(codeOfRecordCalcBasis(code, "SE")?.runs).toBe(false);
      expect(codeOfRecordCalcBasis({ ...code, instrument: "IBC" }, "US-VA")?.runs).toBe(false);
    }
    expect(codeOfRecordCalcBasis(ifgc, "US-MD")?.runs).toBe(false);
    expect(codeOfRecordCalcBasis(ipc, "US-MD")).toMatchObject({ runs: true, family: "ipc", fromPlace: true });
    const project = { codeName: "IPC", edition, status: "confirmed" as const };
    const options = { state: "VA", projectAdoptions: { plumbing: project } };
    expect(registry.resolvesCode("plumbing.size_drain", options)).toBe(true);
    expect(registry.resolvesCode("plumbing.size_drain", { ...options, projectAdoptions: { plumbing: { ...project, instrument: "IBC" } } })).toBe(false);
  });

  it("matches a recorded code to a listed edition only by its exact instrument and edition", () => {
    expect(supportedCodeOfRecordEditionOf({ discipline: "electrical", instrument: "NFPA 70 (NEC)", edition: "2023" })?.label).toBe("NFPA 70 (NEC) 2023");
    expect(supportedCodeOfRecordEditionOf({ discipline: "electrical", instrument: "NEC", edition: "2023" })).toBeNull();
    expect(supportedCodeOfRecordEditionOf({ discipline: "plumbing", instrument: "UPC", edition: "2021" })).toBeNull();
    expect(supportedCodeOfRecordEditionOf({ discipline: "building", instrument: "IBC", edition: "2021" })).toBeNull();
  });
});
