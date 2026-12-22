/**
 * @jest-environment node
 *
 * Demand profiles beyond electrical (#1098): any measure in, any measure
 * out; ranked, curve, larger-of and formula rules; facts with units; and the
 * layered registry a firm library and a project register into.
 *
 * Every figure here is made up for the test. None is a code value.
 */
import { DemandProfileError, evaluateDemandProfile, overrideDemandProfile, validateDemandProfile, type DemandProfile, type DemandProfileLoad, type DemandRule } from "../src/demand/profile";
import { createDemandProfileRegistry, type DerivedDemandProfile } from "../src/demand/registry";

const cite = [{ source: "design_criteria" as const, code: "Test criteria", edition: null, clause: "made-up figure" }];
const load = (cls: string, value: number, quantity = 1, label?: string): DemandProfileLoad => ({ class: cls, value, quantity, ...(label ? { label } : {}) });
const rowOf = (r: ReturnType<typeof evaluateDemandProfile>, key: string) => r.rows.find((x) => x.key === key)!;

const power = (rule: DemandRule, extra: Partial<DemandProfile> = {}): DemandProfile => ({
  schema: 2,
  id: "test.power",
  label: "Test power profile",
  version: "1",
  verification: { status: "firm", note: "A test fixture." },
  loadUnit: { kind: "power_apparent", unit: "VA" },
  continuous: { factor: 1, classes: [] },
  lines: [{ key: "a", label: "A", classes: ["a"], rule, cite }],
  unlisted: { rule: "refuse", key: "unlisted", label: "Unlisted", cite },
  ...extra,
});

/** Fixture units in, flow out: one curve over everything below the node. */
const water: DemandProfile = {
  schema: 2,
  id: "test.water",
  label: "Test water supply demand",
  version: "1",
  verification: { status: "firm", note: "A test fixture; the curve is made up." },
  loadUnit: { kind: "fixture_units_supply", unit: "WSFU" },
  demandUnit: { kind: "flow_liquid", unit: "gpm" },
  continuous: { factor: 1, classes: [] },
  lines: [{ key: "supply", label: "Water supply", classes: ["flush_tank", "lavatory", "sink"], rule: { kind: "curve", by: "total", between: "linear", beyond: "extend", points: [{ at: 1, value: 3 }, { at: 10, value: 8 }, { at: 50, value: 28 }] }, cite }],
  unlisted: { rule: "refuse", key: "unlisted", label: "Unlisted", cite },
};

describe("a profile in any measure", () => {
  it("turns fixture units into a flow on a curve, at every level from its own total", () => {
    const branch = [load("flush_tank", 2.5, 2), load("lavatory", 1, 5)];
    const r = evaluateDemandProfile(water, { loads: branch });
    expect(r.loadUnit.unit).toBe("WSFU");
    expect(r.demandUnit.unit).toBe("gpm");
    expect(r.connected).toBe(10);
    expect(r.demand).toBe(8);
    expect(rowOf(r, "supply").basis).toBe("10 WSFU on the curve: 8 gpm");
    // A different measure has no factor to print.
    expect(rowOf(r, "supply").factor).toBe(0);
    // Two branches meet: 20 WSFU reads 13 gpm on the curve, not 8 + 8.
    expect(evaluateDemandProfile(water, { loads: [...branch, ...branch] }).demand).toBeCloseTo(13, 9);
    // Past the last point the last slope carries on: 28 + (60 - 50) x 0.5.
    expect(evaluateDemandProfile(water, { loads: [load("sink", 2, 30)] }).demand).toBeCloseTo(33, 9);
    // At or below the first point, the first value.
    expect(evaluateDemandProfile(water, { loads: [load("lavatory", 0.5)] }).demand).toBe(3);
  });

  it("refuses rules that would hand back fixture units as a flow", () => {
    const wrong: DemandProfile = { ...water, lines: [{ ...water.lines[0]!, rule: { kind: "factor", factor: 0.5 } } as DemandProfile["lines"][number]], unlisted: { ...water.unlisted, rule: "full" } };
    const problems = validateDemandProfile(wrong);
    expect(problems).toContain("supply: a factor rule gives a load in WSFU, but this profile's calculated load is in gpm. Use a curve, value_by_count or formula rule.");
    expect(problems).toContain("unlisted: classes with no rule can't be counted at 100% when the calculated load is in gpm; refuse them instead");
  });

  it("refuses a unit that doesn't measure the kind it is given for", () => {
    expect(validateDemandProfile({ ...water, demandUnit: { kind: "flow_liquid", unit: "VA" } })).toContain("the demand unit: VA is not a unit of flow_liquid");
  });

  it("reads a curve by the next point up, by the last point passed, and stops where it is told to", () => {
    const points = [{ at: 5, value: 100 }, { at: 10, value: 150 }, { at: 20, value: 200 }];
    const at = (between: "linear" | "next" | "previous", units: number, beyond?: "hold" | "refuse") =>
      evaluateDemandProfile(power({ kind: "curve", by: "units", between, points, ...(beyond ? { beyond } : {}) }), { loads: [load("a", 1_000, units)] }).demand;
    expect(at("linear", 7)).toBeCloseTo(120, 9);
    expect(at("next", 7)).toBe(150);
    expect(at("previous", 7)).toBe(100);
    expect(at("next", 10)).toBe(150);
    expect(at("linear", 25, "hold")).toBe(200);
    expect(() => at("linear", 25)).toThrow("has a curve that stops at 20 units; this node has 25 units");
    expect(validateDemandProfile(power({ kind: "curve", by: "units", between: "next", beyond: "extend", points }))).toEqual(["a: only a straight-line curve can carry on past its last point"]);
    expect(validateDemandProfile(power({ kind: "curve", by: "units", between: "next", points: [points[1]!, points[0]!] }))).toEqual(["a: curve points run from the smallest up, each above the one before"]);
  });
});

describe("ranked, larger-of and counts from a fact", () => {
  it("ranks units by size without expanding large groups", () => {
    const rule: DemandRule = { kind: "ranked", ranks: [{ units: 1, factor: 1 }, { units: 2, factor: 0.8 }, { units: null, factor: 0.5 }] };
    const r = evaluateDemandProfile(power(rule), { loads: [load("a", 2_000, 100_000), load("a", 9_000), load("a", 5_000, 2)] });
    // 9 kVA at 100%, the two 5 kVA at 80%, then 100,000 x 2 kVA at 50%.
    expect(r.demand).toBeCloseTo(9_000 + 8_000 + 100_000_000, 3);
    expect(rowOf(r, "a").basis).toBe("largest at 100%, next 2 at 80%, the rest at 50%");
    expect(evaluateDemandProfile(power(rule), { loads: [load("a", 4_000)] }).demand).toBe(4_000);
    expect(validateDemandProfile(power({ kind: "ranked", ranks: [{ units: 1, factor: 1 }] }))).toEqual(["a: the last rank must take the rest (units: null), so every unit has a factor"]);
  });

  it("takes the larger or the smaller of several rules on the same loads", () => {
    const table: DemandRule = { kind: "value_by_count", rows: [{ minUnits: 1, base: 8_000 }] };
    const larger = power({ kind: "larger_of", rules: [{ kind: "factor", factor: 0.5 }, table] });
    expect(evaluateDemandProfile(larger, { loads: [load("a", 12_000)] }).demand).toBe(8_000);
    const big = evaluateDemandProfile(larger, { loads: [load("a", 12_000, 3)] });
    expect(big.demand).toBe(18_000);
    expect(rowOf(big, "a").basis).toBe("50% (the larger of 2 rules)");
    expect(evaluateDemandProfile(power({ kind: "smaller_of", rules: [{ kind: "factor", factor: 0.5 }, table] }), { loads: [load("a", 12_000, 3)] }).demand).toBe(8_000);
    expect(validateDemandProfile(power({ kind: "larger_of", rules: [{ kind: "full" }] }))).toEqual(["a: larger_of needs at least two rules"]);
    expect(validateDemandProfile(power({ kind: "larger_of", rules: [{ kind: "full" }, { kind: "factor", factor: 2 }] }))).toEqual(["a, rule 2: the factor must be between 0 and 1"]);
  });

  it("refuses rules nested too deep before walking them", () => {
    let rule: DemandRule = { kind: "full" };
    for (let i = 0; i < 6; i++) rule = { kind: "larger_of", rules: [rule, { kind: "full" }] };
    expect(validateDemandProfile(power(rule))).toEqual(["a: rules nest more than 4 deep"]);
  });

  it("counts units from a declared fact, and says so when the node doesn't give it", () => {
    const profile = power({ kind: "by_count", rows: [{ minUnits: 10, factor: 0.5 }, { minUnits: 1, factor: 1 }] }, {
      facts: [{ name: "dwelling_units", label: "Dwelling units served", kind: "count", unit: "ea" }],
      lines: [{ key: "a", label: "A", classes: ["a"], unitsFact: "dwelling_units", rule: { kind: "by_count", rows: [{ minUnits: 10, factor: 0.5 }, { minUnits: 1, factor: 1 }] }, cite }],
    });
    // One modelled feeder load standing for 12 dwelling units.
    const r = evaluateDemandProfile(profile, { loads: [load("a", 60_000)], facts: { dwelling_units: 12, storeys: 3 } });
    expect(r.demand).toBe(30_000);
    expect(rowOf(r, "a").units).toBe(12);
    expect(r.facts).toEqual([{ name: "dwelling_units", label: "Dwelling units served", value: 12, unit: "ea", given: true }]);
    const without = evaluateDemandProfile(profile, { loads: [load("a", 60_000)] });
    expect(without.demand).toBe(60_000);
    expect(without.notes).toEqual(["A: dwelling_units was not given, so the 1 modelled unit were counted instead."]);
    expect(() => evaluateDemandProfile(profile, { loads: [], facts: { dwelling_units: -1 } })).toThrow("Dwelling units served (dwelling_units) must be zero or more ea");
  });

  it("refuses area as a count for a line or fixed load", () => {
    const profile = power({ kind: "full" }, {
      facts: [{ name: "area", label: "Area", kind: "area", unit: "m2" }],
      lines: [{ key: "a", label: "A", classes: ["a"], unitsFact: "area", rule: { kind: "full" }, cite }],
      fixedLoads: [{ key: "f", label: "F", class: "a", quantityFact: "area", value: 500, cite }],
    });
    expect(validateDemandProfile(profile)).toEqual(["a needs a count for area", "f needs a count for area"]);
  });

  it.each([0.5, 1.5, -1, Number.MAX_SAFE_INTEGER + 1])("refuses a modelled quantity of %p before counting loads", (quantity) => {
    const evaluate = (n: number) => evaluateDemandProfile(water, { loads: [load("sink", 2.5, n)] });
    expect(evaluate(0).connected).toBe(0);
    expect(evaluate(2).connected).toBe(5);
    expect(() => evaluate(quantity)).toThrow(/whole count/);
  });

  it("refuses fractional count facts and defaults", () => {
    const beds = { name: "beds", label: "Beds", kind: "count", unit: "ea" } as const;
    const profile = power({ kind: "full" }, { facts: [beds] });
    expect(() => evaluateDemandProfile(profile, { loads: [], facts: { beds: 2.5 } })).toThrow(/whole count/);
    expect(validateDemandProfile({ ...profile, facts: [{ ...beds, default: 2.5 }] })).toEqual(["the default for beds must be a whole count"]);
  });

  it.each([undefined, [null], [{ line: "a", rule: { kind: "full" } }], [{ line: "a", reason: "adjust", by: 2, rule: { kind: "full" } }]].map((overrides) => ({ overrides })))(
    "refuses malformed override metadata with a demand error %#", ({ overrides }) => {
      const change = { id: "project.x", label: "X", version: "1", overrides };
      expect(() => overrideDemandProfile(power({ kind: "full" }), change as unknown as Parameters<typeof overrideDemandProfile>[1])).toThrow(DemandProfileError);
    },
  );

  it("refuses a rule that reads a fact the profile doesn't declare", () => {
    const profile = power({ kind: "full" }, { lines: [{ key: "a", label: "A", classes: ["a"], unitsFact: "beds", rule: { kind: "full" }, cite }], fixedLoads: [{ key: "f", class: "a", label: "F", value: 100, quantityFact: "rooms", cite }] });
    expect(validateDemandProfile(profile)).toEqual(["a reads the fact beds, which the profile doesn't declare", "f reads the fact rooms, which the profile doesn't declare"]);
  });
});

describe("formula rules", () => {
  const facts = [{ name: "floor_area", label: "Floor area", kind: "area", unit: "ft2", default: 1_000 }, { name: "beds", label: "Beds", kind: "count", unit: "ea" }] as const;

  it("works a formula on the line's totals, with the worked expression as the basis", () => {
    const r = evaluateDemandProfile(power({ kind: "formula", expression: "max({total} * 0.4, {largest} + 1 kVA)" }), { loads: [load("a", 6_000), load("a", 2_000, 2)] });
    expect(r.demand).toBeCloseTo(7_000, 6);
    expect(rowOf(r, "a").basis).toBe("max(10,000 VA × 0.4, 6,000 VA + 1 kVA) = 7,000 VA");
  });

  it("reads declared facts in their own units, defaults included", () => {
    const profile = power({ kind: "formula", expression: "{total} * 0.5 + {fact.floor_area} * 2 VA/ft2" }, { facts });
    expect(evaluateDemandProfile(profile, { loads: [load("a", 10_000)], facts: { floor_area: 2_500 } }).demand).toBeCloseTo(10_000, 6);
    const byDefault = evaluateDemandProfile(profile, { loads: [load("a", 10_000)] });
    expect(byDefault.demand).toBeCloseTo(7_000, 6);
    expect(byDefault.facts).toEqual([{ name: "floor_area", label: "Floor area", value: 1_000, unit: "ft2", given: false }]);
  });

  it("names the fact a node has to give", () => {
    const profile = power({ kind: "formula", expression: "{total} * 0.5 + {fact.beds} * 100 VA" }, { facts });
    expect(() => evaluateDemandProfile(profile, { loads: [load("a", 10_000)] })).toThrow("a of Test power profile needs beds, which this node doesn't give. Set it on the node, or give the fact a default in the profile.");
    expect(evaluateDemandProfile(profile, { loads: [load("a", 10_000)], facts: { beds: 20 } }).demand).toBeCloseTo(7_000, 6);
  });

  it("looks a factor up in a table the profile carries, and walks the loads one group at a time", () => {
    const profile = power({ kind: "formula", expression: "sum(loads, {value} * {count}) * lookup(diversity, {units})" }, {
      tables: [{ name: "diversity", label: "Diversity by number of units", key: { kind: "count", unit: "ea" }, value: { kind: "ratio", unit: "1" }, match: "floor", rows: [{ key: 1, value: 1 }, { key: 4, value: 0.75 }, { key: 10, value: 0.6 }], cite }],
    });
    expect(evaluateDemandProfile(profile, { loads: [load("a", 1_000, 3)] }).demand).toBeCloseTo(3_000, 6);
    expect(evaluateDemandProfile(profile, { loads: [load("a", 1_000, 5)] }).demand).toBeCloseTo(3_750, 6);
    expect(evaluateDemandProfile(profile, { loads: [load("a", 1_000, 5), load("a", 500, 10)] }).demand).toBeCloseTo(6_000, 6);
  });

  it("refuses a formula whose units don't come out as the calculated load, when the profile is validated", () => {
    const [problem, ...rest] = validateDemandProfile(power({ kind: "formula", expression: "{units} * 2" }));
    expect(rest).toEqual([]);
    expect(problem).toMatch(/^a: the formula "\{units\} \* 2" can't be used: /);
    expect(validateDemandProfile(power({ kind: "formula", expression: "{total} + {fact.nope}" }))[0]).toMatch(/can't be used/);
    expect(validateDemandProfile(power({ kind: "formula", expression: "{total} *" }))[0]).toMatch(/can't be used/);
    expect(() => evaluateDemandProfile(power({ kind: "formula", expression: "{units} * 2" }), { loads: [] })).toThrow(DemandProfileError);
  });

  it("gives a flow by formula, and refuses one that would hand fixture units back as a flow", () => {
    const line = (expression: string): DemandProfile => ({ ...water, lines: [{ key: "supply", label: "Water supply", classes: ["lavatory"], rule: { kind: "formula", expression }, cite }] });
    const r = evaluateDemandProfile(line("{units} * 0.5 gpm + 2 gpm"), { loads: [load("lavatory", 1, 10)] });
    expect(r.demand).toBeCloseTo(7, 6);
    expect(rowOf(r, "supply").basis).toBe("10 ea × 0.5 gpm + 2 gpm = 7 gpm");
    expect(validateDemandProfile(line("{total} * 0.5"))[0]).toMatch(/can't be used: .*liquid flow \(gpm\)/);
  });

  it("survives a JSON round trip", () => {
    const profile = power({ kind: "formula", expression: "{total} * 0.5" });
    const stored = JSON.parse(JSON.stringify(profile)) as DemandProfile;
    expect(evaluateDemandProfile(stored, { loads: [load("a", 100)] })).toEqual(evaluateDemandProfile(profile, { loads: [load("a", 100)] }));
  });
});

describe("the layered registry", () => {
  const builtin = power({ kind: "factor", factor: 0.5 }, { id: "code.standard", label: "Code standard" });
  const firm: DerivedDemandProfile = { id: "firm.standard", label: "Firm standard", version: "3", base: "code.standard", overrides: [{ line: "a", rule: { kind: "factor", factor: 0.8 }, reason: "Firm policy for labs", by: "A. Engineer, PE" }] };

  it("resolves a derived profile through its base, whichever was added first", () => {
    const registry = createDemandProfileRegistry();
    registry.add("firm", "firm-library", firm);
    registry.add("builtin", "test-pack", builtin);
    const resolved = registry.resolve("firm.standard");
    expect(evaluateDemandProfile(resolved, { loads: [load("a", 1_000)] }).demand).toBe(800);
    expect(resolved.verification.status).toBe("firm");
    expect(registry.resolve("firm.standard")).toBe(resolved);
    expect(registry.list().map((e) => `${e.layer}:${e.id}`)).toEqual(["builtin:code.standard", "firm:firm.standard"]);
    expect(registry.list({ kind: "flow_liquid" })).toEqual([]);
    expect(registry.problems()).toEqual([]);
  });

  it("lets the project's profile hide the firm's and the pack's under the same id, and says which it hides", () => {
    const registry = createDemandProfileRegistry();
    registry.add("builtin", "test-pack", builtin);
    registry.add("project", "model-1", { ...builtin, version: "project", lines: [{ key: "a", label: "A", classes: ["a"], rule: { kind: "full" }, cite }] });
    expect(registry.entry("code.standard")).toMatchObject({ layer: "project", owner: "model-1", shadows: "builtin" });
    expect(evaluateDemandProfile(registry.resolve("code.standard"), { loads: [load("a", 1_000)] }).demand).toBe(1_000);
    expect(registry.list()).toHaveLength(1);
    expect(registry.remove("project", "code.standard")).toBe(true);
    expect(evaluateDemandProfile(registry.resolve("code.standard"), { loads: [load("a", 1_000)] }).demand).toBe(500);
  });

  it("refuses in plain words: an unknown id, a missing base, a circle, a profile that can't be evaluated", () => {
    const registry = createDemandProfileRegistry();
    expect(() => registry.resolve("nope")).toThrow("There is no demand profile nope. No profiles are registered.");
    expect(registry.find("nope")).toBeNull();
    registry.add("firm", "firm-library", firm);
    expect(() => registry.resolve("firm.standard")).toThrow("There is no demand profile code.standard (the base of firm.standard). Known profiles: firm.standard.");
    registry.add("firm", "firm-library", { ...firm, id: "code.standard", base: "firm.standard" });
    expect(() => registry.resolve("firm.standard")).toThrow("are each based on the next, in a circle");
    registry.add("project", "model-1", power({ kind: "factor", factor: 7 }, { id: "bad" }));
    expect(registry.problems().map((p) => p.id).sort()).toEqual(["bad", "code.standard", "firm.standard"]);
    expect(() => registry.add("project", "model-1", { ...builtin, id: " " })).toThrow("needs an id");
  });
});

describe("overriding an adder", () => {
  it("changes a largest-unit adder's factor with a reason, and refuses a rule there", () => {
    const base = power({ kind: "full" }, { lines: [{ key: "a", label: "A", classes: ["a"], rule: { kind: "full" }, cite }, { kind: "largest_adder", key: "largest", label: "Largest", classes: ["a"], factor: 0.25, cite }] });
    const change = { id: "project.x", label: "X", version: "1" };
    const out = overrideDemandProfile(base, { ...change, overrides: [{ line: "largest", factor: 0.5, reason: "Owner standard" }] });
    expect(evaluateDemandProfile(out, { loads: [load("a", 1_000)] }).demand).toBe(1_500);
    expect(() => overrideDemandProfile(base, { ...change, overrides: [{ line: "a", factor: 0.5, reason: "x" }] })).toThrow("give the override a rule, not a factor");
  });
});

it("inherits an inventory hold without dropping flow evidence or bypassing unit checks (#1330)", () => {
  const inventory = { ...water, inventoryOnly: true };
  const profile = overrideDemandProfile(inventory, { id: "survey", label: "Survey", version: "1", overrides: [], inventoryOnly: false });
  const inputs = { loads: [load("sink", 2, 5)] };
  expect(evaluateDemandProfile(profile, inputs)).toMatchObject({
    connected: 10, demand: 8, demandUnit: { unit: "gpm" }, sizing: null,
    sizingHold: { code: "inventory_only", profile: "survey" },
  });
  expect(evaluateDemandProfile(water, inputs).sizing).toBe(8);
  expect(validateDemandProfile({ ...inventory, demandUnit: { kind: "flow_liquid", unit: "VA" } })).toContain("the demand unit: VA is not a unit of flow_liquid");
  expect(validateDemandProfile({ ...inventory, inventoryOnly: "true" as never }).join(" ")).toContain("inventoryOnly");
});

it("reports an excessively deep override even in a very wide rule list", () => {
  let nested: DemandRule = { kind: "full" };
  for (let i = 0; i < 5; i++) nested = { kind: "larger_of", rules: [nested, { kind: "full" }] };
  const rules = Array<DemandRule>(150_000).fill({ kind: "full" });
  rules[0] = nested;
  expect(() => overrideDemandProfile(power({ kind: "full" }), {
    id: "wide", label: "Wide", version: "1",
    overrides: [{ line: "a", rule: { kind: "larger_of", rules }, reason: "Test criteria" }],
  })).toThrow(/rules nest more than 4 deep/);
});
