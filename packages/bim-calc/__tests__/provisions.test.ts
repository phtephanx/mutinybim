// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * The provision engine on a trade it knows nothing about: a made-up lighting
 * code, with its own vocabulary, tables, exceptions and amendments.
 */
import { compileProvisionSet, evaluateProvisions, parseProvisionSet, resolveProvisionSet, type CompiledProvisionSet, type ProvisionSetInput, type ProvisionSubject, type ProvisionVocabulary, type StoredProvisionSet } from "../src";

const ROOMS: ProvisionVocabulary = {
  id: "lighting.room",
  item: "room",
  facts: [
    { name: "room.area", label: "area", type: "quantity", unit: "ft2", ask: "the room's area" },
    { name: "room.lighting_power", label: "lighting power", type: "quantity", unit: "W", ask: "the connected lighting power" },
    { name: "room.use", label: "use", type: "text", ask: "the room's use" },
    { name: "room.occupancy_sensor", label: "occupancy sensor", type: "boolean", ask: "whether it has an occupancy sensor" },
    { name: "project.stories", label: "stories", type: "quantity" },
  ],
  relations: [{ name: "windows", row: "window", ask: "the room's windows", fields: [{ name: "area", label: "area", type: "quantity", unit: "ft2" }] }],
};

const CODE = {
  schema: 1, id: "lights-1", label: "Made-up lighting code", instrument: "MLC", edition: "1",
  parameters: [{ name: "sensor_below", value: 300, unit: "ft2" }, { name: "big_window", value: 40, unit: "ft2" }],
  tables: [{ name: "density", label: "The density table", key: { match: "exact" }, columns: [{ name: "limit", unit: "W/ft2" }], rows: [["office", 0.8], ["corridor", 0.5], ["storage", null], ["plant", "none"]] }],
  derived: [
    { name: "limit", cell: { table: "density", row: "{room.use}", column: "limit" } },
    { name: "daylit", label: "windows over 40 ft²", any: { in: "windows", when: "{window.area} > {param.big_window}" } },
    { name: "power", sum: { of: "{room.lighting_power}" } },
    { name: "without_sensor", sum: { of: "{room.lighting_power}", when: "not {room.occupancy_sensor}" } },
  ],
  exceptions: [{ id: "sensor:always_on", label: "Lights needed around the clock", releases: ["sensor"] }],
  provisions: [
    { id: "density", label: "Lighting power", section: "1", cases: [{ when: "{none.limit}", then: "not_required", reason: "No limit for {room.use}." }, { when: "{derived.limit} > 0 W/ft2", then: "required", reason: "At most {derived.limit}." }, { then: "not_required" }], provided: "{room.lighting_power} <= {derived.limit} * {room.area}" },
    { id: "sensor", label: "Occupancy sensor", section: "2", warn: true, cases: [{ when: "{room.area} >= {param.sensor_below}", then: "not_required", reason: "{param.sensor_below} and up." }, { then: "required", reason: "Under {param.sensor_below}." }], provided: "{room.occupancy_sensor}" },
    { id: "daylight", label: "Daylight control", section: "3", cases: [{ when: "{derived.daylit}", then: "required" }, { then: "not_required" }] },
  ],
  overall: [{ id: "total", label: "Without sensors", section: "4", cases: [{ then: "required" }], provided: [{ when: "{most.without_sensor} <= 0.5 * {least.power}", then: "yes" }, { when: "{least.without_sensor} > 0.5 * {most.power}", then: "no" }, { then: "unknown" }] }],
} as const satisfies ProvisionSetInput;

const parse = (raw: unknown): StoredProvisionSet => {
  const p = parseProvisionSet(raw);
  if (!p.ok) throw new Error(p.problems.join("; "));
  return p.set;
};
function compile(raw: unknown, ...others: unknown[]): CompiledProvisionSet {
  const all = others.map(parse);
  const resolved = resolveProvisionSet(parse(raw), (id) => all.find((s) => s.id === id) ?? null);
  if (!resolved.ok) throw new Error(resolved.problem);
  const made = compileProvisionSet(resolved.resolved, ROOMS);
  if (!made.ok) throw new Error(made.problems.join("; "));
  return made.compiled;
}
const room = (facts: Record<string, string | number | boolean>, more: Partial<ProvisionSubject> = {}): ProvisionSubject => ({ values: Object.fromEntries(Object.entries(facts).map(([k, value]) => [`room.${k}`, { value }])), related: { windows: [] }, ...more });
const run = (set: CompiledProvisionSet, ...rooms: ProvisionSubject[]) => evaluateProvisions(set, rooms.map((subject, i) => ({ label: `R${i + 1}`, subject })), { values: {} });
const says = (set: CompiledProvisionSet, subject: ProvisionSubject) => Object.fromEntries(run(set, subject).items[0]!.results.map((r) => [r.id, `${r.requirement}/${r.provided}`]));
const one = (set: CompiledProvisionSet, id: string, subject: ProvisionSubject) => run(set, subject).items[0]!.results.find((r) => r.id === id)!;

describe("a code for another trade, as data alone", () => {
  const set = compile(CODE);

  it("answers on both sides of its limits, in any unit a script writes", () => {
    expect(says(set, room({ use: "office", area: 100, lighting_power: 80, occupancy_sensor: true }))).toEqual({ density: "required/yes", sensor: "required/yes", daylight: "not_required/unknown" });
    expect(says(set, room({ use: "office", area: 100, lighting_power: 80.1, occupancy_sensor: false }))).toMatchObject({ density: "required/no", sensor: "required/no" });
    expect([299.9, 300].map((area) => one(set, "sensor", room({ area })).requirement)).toEqual(["required", "not_required"]);
    const metric = compile({ ...CODE, parameters: [{ name: "sensor_below", value: 27.870912, unit: "m2" }, CODE.parameters[1]] });
    expect([299.9, 300].map((area) => one(metric, "sensor", room({ area })).requirement)).toEqual(["required", "not_required"]);
  });

  it("never passes what isn't stated, and asks for it", () => {
    expect(one(set, "sensor", room({}))).toMatchObject({ requirement: "unknown", reason: "State the room's area." });
    expect(one(set, "sensor", room({ area: 100 }))).toMatchObject({ requirement: "required", provided: "unknown", reason: expect.stringContaining("To confirm it, state whether it has an occupancy sensor.") });
    expect(one(set, "daylight", room({}, { related: { windows: null } }))).toMatchObject({ requirement: "unknown", reason: "State the room's windows." });
    const windows = (...areas: (number | null)[]) => one(set, "daylight", room({}, { related: { windows: areas.map((area, i) => ({ label: `W${i + 1}`, values: { area } })) } })).requirement;
    expect([windows(40), windows(40, 41), windows(41, null), windows(40, null)]).toEqual(["not_required", "required", "required", "unknown"]);
  });

  it("tells a cell the code leaves out from one nobody filled in, and from a key it doesn't have", () => {
    expect(one(set, "density", room({ use: "plant" }))).toMatchObject({ requirement: "not_required", reason: "No limit for plant." });
    for (const use of ["storage", "kitchen"]) expect(one(set, "density", room({ use }))).toMatchObject({ requirement: "unknown", reason: `The density table has no value for ${use}.` });
  });

  it("settles an answer when every case still possible agrees", () => {
    const two = compile({ ...CODE, provisions: [{ id: "x", label: "X", section: "9", cases: [{ when: '{room.use} = "office"', then: "required", reason: "An office." }, { when: "{room.area} > 10 ft2", then: "required", reason: "Over 10 ft²." }, { then: "not_required" }] }], exceptions: [], overall: [] });
    expect(one(two, "x", room({ area: 11 }))).toMatchObject({ requirement: "required", reason: expect.stringContaining("An office. Or: Over 10 ft².") });
    expect(one(two, "x", room({ area: 9 })).requirement).toBe("unknown");
  });

  it("bounds a total by what is stated, and names what would settle it", () => {
    const lit = (lighting_power: number, occupancy_sensor?: boolean) => room({ lighting_power, ...(occupancy_sensor === undefined ? {} : { occupancy_sensor }) });
    const total = (...rooms: ProvisionSubject[]) => run(set, ...rooms).overall[0]!;
    expect(total(lit(50, false), lit(50, true)).provided).toBe("yes");
    expect(total(lit(51, false), lit(49, true)).provided).toBe("no");
    expect(total(lit(90, true), lit(10)).provided).toBe("yes");
    expect(total(lit(40, true), lit(60))).toMatchObject({ provided: "unknown", reason: expect.stringContaining("R2 (occupancy sensor)") });
  });

  it("releases a provision only for an exception it lists", () => {
    const report = run(set, room({ area: 100 }, { claims: ["sensor:always_on", "sensor:other"] })).items[0]!;
    expect(report.results.find((r) => r.id === "sensor")).toMatchObject({ requirement: "not_required", reason: "Exception claimed: Lights needed around the clock. Confirm it applies." });
    expect(report.strayClaims).toEqual(["sensor:other"]);
  });

  it("answers only the warnings when asked", () => {
    const report = evaluateProvisions(set, [{ label: "R", subject: room({ area: 100 }) }], { values: {} }, { warnOnly: true });
    expect([report.items[0]!.results.map((r) => r.id), report.overall]).toEqual([["sensor"], []]);
  });
});

describe("amendments", () => {
  const LOCAL = { schema: 1, id: "lights-local", label: "Local", base: "lights-1", changes: [{ change: "parameter", name: "sensor_below", value: 400, unit: "ft2", reason: "Local limit" }] };

  it("change the answers they touch, carry their reason, and stack", () => {
    const set = compile(LOCAL, CODE);
    expect(one(set, "sensor", room({ area: 350 }))).toMatchObject({ requirement: "required", amendments: ["Local limit"] });
    expect(one(set, "daylight", room({})).amendments).toEqual([]);
    const next = compile({ ...LOCAL, id: "lights-firm", base: "lights-local", changes: [{ change: "rows", table: "density", rows: [["office", 0.6]], reason: "Firm target" }] }, LOCAL, CODE);
    expect(next.chain).toEqual(["lights-firm", "lights-local", "lights-1"]);
    expect(says(next, room({ use: "office", area: 100, lighting_power: 70 })).density).toBe("required/no");
    expect(says(next, room({ use: "corridor", area: 100, lighting_power: 50 })).density).toBe("required/yes");
  });

  it("are named on an answer that only follows a changed one", () => {
    const follows = { ...CODE, provisions: [...CODE.provisions, { id: "sign", label: "Sign", section: "5", cases: [{ when: '{result.sensor} = "required"', then: "required" }, { then: "not_required" }] }] };
    const set = compile(LOCAL, follows);
    expect(one(set, "sign", room({ area: 350 }))).toMatchObject({ requirement: "required", amendments: ["Local limit"] });
  });

  it.each<[string, unknown, RegExp]>([
    ["no reason", { ...LOCAL, changes: [{ change: "remove_provision", id: "sensor" }] }, /reason/],
    ["a base that isn't here", { ...LOCAL, base: "gone" }, /based on gone, which isn't here/],
    ["itself as its base", { ...LOCAL, base: "lights-local" }, /in a circle/],
    ["a parameter that isn't there", { ...LOCAL, changes: [{ change: "parameter", name: "sensor_bellow", value: 1, reason: "x" }] }, /no parameter sensor_bellow/],
    ["the wrong unit", { ...LOCAL, changes: [{ change: "parameter", name: "sensor_below", value: 400, unit: "W", reason: "x" }] }, /provision sensor/],
  ])("refuses %s", (_, set, words) => {
    expect(() => compile(set, CODE, set)).toThrow(words);
  });
});

describe("a set that could mislead is refused, in words", () => {
  const provision = (p: object) => ({ ...CODE, provisions: [{ id: "p", label: "P", section: "1", cases: [{ then: "required" }], ...p }], exceptions: [], overall: [] });
  it.each<[string, unknown, RegExp]>([
    ["a name it can't read", provision({ provided: "{room.colour} = 1" }), /provision p.*room\.colour/],
    ["units that don't compare", provision({ provided: "{room.area} > 5 W" }), /provision p/],
    ["a function that skips missing values", provision({ provided: "max({room.area}, {param.sensor_below}) > 5 ft2" }), /leaves out a value nobody stated/],
    ["no last answer", provision({ cases: [{ when: "{room.area} > 5 ft2", then: "required" }] }), /the last case needs no `when`/],
    ["a case after the last", provision({ cases: [{ then: "required" }, { then: "not_required" }] }), /are never read/],
    ["an exception that makes a rule easier when nothing is stated", provision({ cases: [{ when: "{room.area} > 5 ft2", then: "required", must_show: true }, { then: "not_required" }] }), /must_show/],
    ["one room's value in a total", { ...CODE, overall: [{ id: "t", label: "T", section: "1", cases: [{ when: "{room.area} > 5 ft2", then: "required" }, { then: "not_required" }] }] }, /about one item/],
    ["values that wait on each other", { ...CODE, derived: [{ name: "a", value: "{derived.b}" }, { name: "b", value: "{derived.a}" }] }, /in a circle/],
    ["a field it doesn't have", { ...CODE, notes: "x" }, /notes/i],
  ])("%s", (_, set, words) => {
    expect(() => compile(set)).toThrow(words);
  });
});
