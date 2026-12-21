/**
 * @jest-environment node
 *
 * A project whose recorded electrical code clearly isn't the NEC (#1512): the
 * reads, the printed panel schedule and the conduit check all name that code,
 * say MutinyBIM has no tables for it, and keep connected loads only.
 */
import { GLOBAL_PARTITION, asElementId, builtinFormTemplate, codeOfRecordDecision, evaluateFormSchedule, type DeterminationElement, type ModelState } from "@permitzip/bim-kernel";
import { ruleTable } from "../src/fields/rule-sets";
import { electricalEngineFor, CONNECTED_LOAD_ONLY, ELECTRICAL_SCRIPT_READS, ElectricalLoadEngine, conduitFillReader } from "../src";
import { referenceBuilding } from "../../bim-kernel/__tests__/fixtures/electrical-building";

const base = referenceBuilding().head;

function determination(id: string, value: Partial<DeterminationElement["determination"]> & { key: string; value: string }): DeterminationElement {
  return {
    id: asElementId(id), kind: "determination", version: 1, authoredRev: {}, partition: GLOBAL_PARTITION,
    determination: { subject: { kind: "model" }, reasoning: "Fixture", decidedBy: "Test", confidence: "high", status: "recorded", inputs: [], ...value },
  };
}
const withRecords = (...records: DeterminationElement[]): ModelState => ({ ...base, elements: { ...base.elements, ...Object.fromEntries(records.map((r) => [r.id, r])) } });
const recorded = (instrument: string, edition: string, adoptedAs?: string) =>
  withRecords(determination("code", codeOfRecordDecision({ discipline: "electrical", instrument, edition, ...(adoptedAs ? { adoptedAs } : {}) })));

interface Loads {
  readonly refused?: string;
  readonly connectedVa: number;
  readonly demand: { readonly demandVa: number; readonly lines: readonly { readonly basis: string }[]; readonly notes: readonly string[] };
  readonly rules: { readonly id: string; readonly label: string; readonly placeholder: boolean };
  readonly codeNote?: string;
}
function read<T>(id: string, model: ModelState, input: unknown): T {
  const def = ELECTRICAL_SCRIPT_READS.find((r) => r.id === id);
  if (!def) throw new Error(`no read ${id}`);
  return def.run(model, input) as T;
}
const footer = (model: ModelState, rules?: string) => evaluateFormSchedule(model, { kind: "panel", elementId: "l1", template: builtinFormTemplate("panel"), ...(rules ? { rules } : {}) }).footer;

const CODES: readonly (readonly [string, string, string])[] = [
  ["I.S. 10101", "2020", "I.S. 10101 2020"],
  ["CEC", "2024", "CEC 2024"],
  ["CSA C22.1", "24", "CSA C22.1 24"],
  ["BS 7671", "2018+A4:2026", "BS 7671 2018+A4:2026"],
];

describe.each(CODES)("recorded electrical code %s %s", (instrument, edition, words) => {
  const model = recorded(instrument, edition);
  const says = `This project's electrical code is ${words}. MutinyBIM has no tables for it.`;
  const connected = new ElectricalLoadEngine(CONNECTED_LOAD_ONLY).report(base, "l1");

  it("electrical.loads keeps the connected loads and says why", () => {
    const loads = read<Loads>("electrical.loads", model, { panel: "L1" });
    expect(loads.refused).toBeUndefined();
    expect(loads.rules).toEqual({ id: "connected-only", label: `Connected loads only. ${says}`, placeholder: true });
    expect(loads.connectedVa).toBe(connected?.connectedVa);
    expect(loads.demand.demandVa).toBe(loads.connectedVa);
    expect(loads.demand.notes).toEqual([`${says} These are connected loads, not a code calculation.`]);
    expect(JSON.stringify(loads)).not.toMatch(/no code edition|NEC 20/i);
  });

  it("electrical.check says the same", () => {
    expect(read<{ rules: unknown }>("electrical.check", model, {}).rules).toEqual({ id: "connected-only", label: `Connected loads only. ${says}`, placeholder: true });
  });

  it("feeder sizing and a demand method are refused by the recorded name", () => {
    expect(read<{ refused: string }>("electrical.feeder_proposal", model, { panel: "L1" }).refused).toContain(says);
    expect(read<{ refused: string }>("electrical.loads", model, { panel: "L1", occupancy: "dwelling" }).refused).toContain(says);
  });

  it("the printed schedule says the same", () => {
    expect(footer(model)).toBe(`Connected loads only. ${says}`);
  });

  it("an NEC edition somebody asks for still runs, with a note that it isn't the recorded code", () => {
    const asked = read<Loads>("electrical.loads", model, { panel: "L1", nec_edition: "2020" });
    const plain = read<Loads>("electrical.loads", base, { panel: "L1", nec_edition: "2020" });
    expect(asked.rules).toEqual(plain.rules);
    expect(asked.demand.demandVa).toBe(plain.demand.demandVa);
    expect(asked.demand.lines).toEqual(plain.demand.lines);
    const note = instrument === "CEC"
      ? `This project's recorded code is ${words}. Verify the NEC basis and local amendments before using these results.`
      : `This project's electrical code is ${words}, not the NEC.`;
    expect(asked.codeNote).toBe(`NEC 2020 was asked for. ${note}`);
    expect(footer(model, "nec-2020")).toBe(`${footer(base, "nec-2020")}. ${note}`);
  });

  it("conduit fill names the recorded code", () => {
    const fill = conduitFillReader(withConduit(model))("conduit-s1");
    expect(fill).toMatchObject({ status: "unverified", edition: null, reason: says });
  });
});

/** The model with one EMT segment an existing circuit runs through. */
function withConduit(model: ModelState): ModelState {
  const link = Object.values(model.elements).find((e) => e.kind === "service_link" && e.trade === "electrical" && e.role === "branch");
  if (link?.kind !== "service_link") throw new Error("the fixture has a branch circuit");
  const segment = {
    id: asElementId("conduit-s1"), kind: "run_segment", version: 1, authoredRev: {}, partition: link.partition, domain: "conduit",
    size: { shape: "conduit", conduitType: "emt", tradeSizeMm: 12.7 }, start: { x: 0, y: 0, z: 0 }, end: { x: 3000, y: 0, z: 0 }, links: {},
  } as unknown as ModelState["elements"][string];
  return { ...model, elements: { ...model.elements, [segment.id]: segment, [link.id]: { ...link, realizedBy: [segment.id] } } };
}

describe("what the recorded code is read from", () => {
  it("the place's NEC adoption doesn't stand in for a recorded code that isn't the NEC", () => {
    const code = determination("code", codeOfRecordDecision({ discipline: "electrical", instrument: "CSA C22.1", edition: "24" }));
    const model = withRecords(code, determination("where", { key: "jurisdiction", value: "US-VA" }));
    expect(read<Loads>("electrical.loads", model, { panel: "L1" }).rules.label).toContain("CSA C22.1 24");
  });

  it("the adopting name and the instrument are both kept", () => {
    const model = recorded("CSA C22.1", "24", "Ontario Electrical Safety Code");
    expect(read<Loads>("electrical.loads", model, { panel: "L1" }).rules.label).toContain("This project's electrical code is Ontario Electrical Safety Code (CSA C22.1 24).");
  });

  it("a recorded instrument counts when the decision's own text doesn't name the standard", () => {
    const model = withRecords(determination("code", { key: "code_of_record.electrical", value: "National wiring rules 2020", edition: "2020", inputs: [{ key: "instrument", value: "I.S. 10101" }] }));
    expect(read<Loads>("electrical.loads", model, { panel: "L1" }).rules.label).toContain("National wiring rules 2020 (I.S. 10101)");
  });

  it("correcting the record brings the NEC back", () => {
    expect(read<Loads>("electrical.loads", recorded("NEC", "2023"), { panel: "L1" }).rules.id).toBe("nec-2023");
    expect(read<Loads>("electrical.loads", recorded("I.S. 10101", "2020"), { panel: "L1" }).rules.id).toBe("connected-only");
  });
});

describe("what stays as it was", () => {
  it("with no code recorded the words are the old ones", () => {
    expect(footer(base)).toBe("Connected loads only: no code edition chosen for demand factors");
    expect(read<Loads>("electrical.loads", base, { panel: "L1" }).rules.label).toBe("Connected load only (no code edition chosen)");
  });

  it.each([["NEC", "2020"], ["NEC", "2023"], ["NFPA 70 (NEC)", "2023"], ["Virginia Electrical Code", "2020"]])("%s %s runs under the NEC with no note", (instrument, edition) => {
    const model = recorded(instrument, edition);
    expect(read<Loads>("electrical.loads", model, { panel: "L1" })).toEqual(read<Loads>("electrical.loads", base, { panel: "L1", nec_edition: edition }));
    expect(footer(model, `nec-${edition}`)).toBe(footer(base, `nec-${edition}`));
  });

  it("an NEC edition with no tables is still refused", () => {
    expect(read<Loads>("electrical.loads", recorded("NEC", "2017"), { panel: "L1" }).refused).toMatch(/NEC 2017\); the NEC pack covers 2020 and 2023/);
  });
});

it.each(["CEC", "Massachusetts Electrical Code"])("keeps %s on connected loads until the NEC basis is given", (name) => {
  const model = recorded(name, "2023");
  expect(read<Loads>("electrical.loads", model, { panel: "L1" }).rules.id).toBe("connected-only");
  expect(read<Loads>("electrical.loads", model, { panel: "L1", nec_edition: "2023" }).codeNote).toContain("Verify the NEC basis");
});

it("labels a reasoned demand override on a project whose code has no tables", () => {
  const model = recorded("I.S. 10101", "2020");
  const panel = model.elements["l1"];
  if (panel?.kind !== "part") throw new Error("missing panel");
  const values = { ...panel.values, "electrical.demand_profile": "nec-2023", "electrical.demand_profile_reason": "Compare the proposed fit-out" };
  const changed = { ...model, elements: { ...model.elements, l1: { ...panel, values } } };
  const loads = read<Loads>("electrical.loads", changed, { panel: "L1" });
  expect(loads.connectedVa).toBe(12240);
  expect(loads.demand.demandVa).toBe(11928);
  expect(loads.codeNote).toMatch(/Advisory comparison.*NEC 2023.*I.S. 10101/);
  const review = read<{ rules: { label: string }; items: { says: string }[] }>("electrical.check", changed, { panel: "L1" });
  expect(review.rules.label).toMatch(/^Default/);
  expect(review.items.some((item) => /Advisory comparison.*NEC 2023.*Compare the proposed fit-out.*I.S. 10101/.test(item.says))).toBe(true);
  expect(footer(changed)).toMatch(/Advisory comparison.*NEC 2023.*Compare the proposed fit-out.*I.S. 10101/);
});

it("shares engines by rule identity without retaining project labels as permanent keys", () => {
  const engine = electricalEngineFor("nec-2023");
  for (let i = 0; i < 130; i++) {
    const model = recorded("BS 7671", String(1800 + i));
    const current = electricalEngineFor(null, model);
    expect(current.rules.label).toContain(`BS 7671 ${1800 + i}`);
    expect(electricalEngineFor(null, model)).toBe(current);
    expect(ruleTable().engines.get(current.rules)).toBe(current);
  }
  expect(electricalEngineFor("nec-2023")).toBe(engine);
});
