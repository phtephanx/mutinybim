/**
 * @jest-environment node
 *
 * A recorded electrical code that clearly isn't the NEC never runs on NEC
 * tables and is never called NEC (#1512). NEC names and states with a
 * matching adoption on file keep the result and the run
 * key they had.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { builtinCalcRegistry, type RunRequest } from "../src";

installFirstPartyAddOns();
const registry = builtinCalcRegistry();
const INPUTS = { circuit: "feeder", system: "3ph_4w", voltage_v: 480, continuous_load_a: 100, length_ft: 250 };
const run = (request: Omit<RunRequest, "calc" | "inputs">) => registry.run({ calc: "nec.size_circuit", inputs: INPUTS, ...request });
const adopted = (codeName: string, edition: string) => ({ projectAdoption: { codeName, edition, status: "confirmed" as const } });

describe("a recorded code that isn't the NEC", () => {
  it.each([
    ["I.S. 10101", "2020", "I.S. 10101 2020"],
    ["I.S. 10101:2020", "2020", "I.S. 10101:2020"],
    ["CEC", "2024", "CEC 2024"],
    ["CEC 2024", "2024", "CEC 2024"],
    ["Canadian Electrical Code", "2024", "Canadian Electrical Code 2024"],
    ["CSA C22.1", "24", "CSA C22.1 24"],
    ["CSA C22.1:24", "24", "CSA C22.1:24"],
    ["Ontario Electrical Safety Code (CSA C22.1 24)", "24", "Ontario Electrical Safety Code (CSA C22.1 24)"],
    ["BS 7671", "2018+A4:2026", "BS 7671 2018+A4:2026"],
    ["IEC 60364", "2023", "IEC 60364 2023"],
    ["AS/NZS 3000", "2023", "AS/NZS 3000 2023"],
  ])("%s %s is refused by its own name", (codeName, edition, words) => {
    const r = run(adopted(codeName, edition));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.reason).toContain(`This project's electrical code is ${words}. MutinyBIM has no tables for it`);
    expect(r.reason).not.toMatch(/\(NEC |NEC (2018|2024)/);
  });

  it("does not fall through to the place's NEC adoption", () => {
    const r = run({ ...adopted("CSA C22.1", "24"), state: "VA" });
    expect(!r.ok && r.reason).toContain("This project's electrical code is CSA C22.1 24.");
  });

  it("is told by the recorded instrument when the name doesn't say", () => {
    const r = run({ projectAdoption: { codeName: "National wiring rules 2020", edition: "2020", status: "confirmed", instrument: "I.S. 10101" } });
    expect(!r.ok && r.reason).toContain("This project's electrical code is National wiring rules 2020 (I.S. 10101). MutinyBIM has no tables for it");
  });

  it("still runs under an edition somebody asks for", () => {
    const asked = run({ ...adopted("I.S. 10101", "2020"), necEdition: "2023" });
    const plain = run({ necEdition: "2023" });
    if (!asked.ok || !plain.ok) throw new Error("an explicit edition must run");
    expect(asked.run).toEqual(plain.run);
  });
});

describe("a verified NEC basis", () => {
  it.each([
    ["NEC", "2020", "2020", "NEC 2020"],
    ["NEC", "2023", "2023", "NEC 2023"],
    ["NFPA 70", "2023", "2023", "NFPA 70 2023"],
    // The Code Study's own name for the code may carry its year: say it once.
    ["NFPA 70 (NEC) 2023", "2023", "2023", "NFPA 70 (NEC) 2023"],
    // The year must stand alone. A local ordinance number is not the edition.
    ["NEC (Ordinance 12023)", "2023", "2023", "NEC (Ordinance 12023) 2023"],
    ["National Electrical Code", "2020", "2020", "National Electrical Code 2020"],
    ["Virginia Electrical Code", "2020 NEC", "2020", "Virginia Electrical Code 2020 NEC"],
    ["Maryland Electrical Code", "2020", "2020", "Maryland Electrical Code 2020"],
    ["DC Electrical Code", "2020", "2020", "DC Electrical Code 2020"],
  ] as const)("%s %s runs under NEC %s with the same run key", (codeName, edition, year, words) => {
    const r = run(adopted(codeName, edition));
    const asked = run({ necEdition: year });
    if (!r.ok || !asked.ok) throw new Error(r.ok ? "asked" : r.reason);
    expect(r.run.code).toEqual(asked.run.code);
    expect(r.run.values).toEqual(asked.run.values);
    expect(r.run.runKey).toBe(asked.run.runKey);
    expect(r.run.steps[0]?.detail).toBe(`The project's Code Study lists ${words}`);
    expect(r.run.citations.find((c) => c.clause === "adoption")?.text).toBe(`${words}: NEC ${year} (this project's Code Study, confirmed)`);
  });

  it.each([
    ["CEC", "CA/CA-ON"], ["CEC", "US/US-CA"], ["CEC", undefined],
    ["Massachusetts Electrical Code", "US/US-MA"], ["Virginia Electrical Code", "US-VA"],
    ["Chicago Electrical Code", undefined], ["Oregon Electrical Specialty Code (OESC)", undefined],
    ["2023", undefined], ["ELECTRICAL", undefined],
  ] as const)("asks for the base edition for %s with jurisdiction %s", (name, place) => {
    const r = run({ ...adopted(name, "2023"), ...(place ? { jurisdiction: place } : {}) });
    expect(!r.ok && r.reason).toContain("Verify the adopted base code");
    const explicit = run({ ...adopted(name, "2023"), necEdition: "2023" });
    expect(explicit.ok).toBe(true);
  });

  it.each(["CEC 2023", "Massachusetts Electrical Code 2023", "California Electrical Code (CEC)"])("respects the explicit NEC instrument for %s", (codeName) => {
    const r = run({ projectAdoption: { codeName, edition: "2023", status: "confirmed", instrument: "NEC" } });
    const asked = run({ necEdition: "2023" });
    if (!r.ok || !asked.ok) throw new Error("an explicit NEC instrument must run");
    expect(r.run.values).toEqual(asked.run.values);
    expect(r.run.runKey).toBe(asked.run.runKey);
  });

  it("an NEC edition the pack doesn't hold keeps its own words", () => {
    const r = run(adopted("NEC", "2017"));
    expect(!r.ok && r.reason).toMatch(/^This project's electrical code is NEC 2017 \(NEC 2017\); the NEC pack covers 2020 and 2023/);
  });

  it("Virginia by place is unchanged", () => {
    const r = run({ state: "VA" });
    const asked = run({ necEdition: "2020" });
    if (!r.ok || !asked.ok) throw new Error("must run");
    expect(r.run.runKey).toBe(asked.run.runKey);
  });

  it.each([["UPC", "UPC"], ["Uniform Plumbing Code", "UPC"], ["Local code", "UPC"]])("never infers IPC from %s by publication year", (codeName, instrument) => {
    const input = { calc: "plumbing.size_drain", inputs: { role: "stack", dfu: 10 }, projectAdoptions: { plumbing: { codeName, instrument, edition: "2021", status: "confirmed" as const } } };
    const r = registry.run(input);
    expect(!r.ok && r.reason).toContain("no UPC tables");
    const asked = registry.run({ ...input, plumbingEdition: "2021" });
    expect(asked.ok && asked.run.code?.family).toBe("ipc");
  });
});
