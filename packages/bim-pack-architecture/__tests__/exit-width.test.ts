/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { measure, measureIn } from "@permitzip/bim-units";
import { evaluateExitWidth, type ExitWidthSpec } from "../src";

const mm = (value: number) => measure("length", value, "mm");
const reading = (value: number) => ({ value: mm(value), verified: true, source: "Synthetic survey" });
const criteria = {
  source: "Synthetic worksheet 69", maxCreditShare: 0.5, maxRise: mm(175), minRun: mm(270),
  qualifyingStairPerPerson: mm(7), otherStairPerPerson: mm(9), levelPerPerson: mm(5.5),
};
const stair = { id: "A", kind: "stair" as const, minimum: mm(1050), rise: reading(175), run: reading(270), clearWidth: reading(1130) };
const level = { id: "B", kind: "level" as const, minimum: mm(900), clearWidth: reading(980) };
const spec: ExitWidthSpec = {
  criteria, exits: [stair, level],
  scenarios: [{ name: "Day", occupants: 160, assigned: { A: 80, B: 80 } }, { name: "Event", occupants: 320, assigned: { A: 170, B: 150 } }],
};
const first = (exit: ExitWidthSpec["exits"][number]) => evaluateExitWidth({ ...spec, exits: [exit, level] }).scenarios[0]!.rows[0]!;

it("uses the inclusive stair thresholds, checks minimum separately and caps each exit by its scenario share", () => {
  const [day, event] = evaluateExitWidth(spec).scenarios;
  // 80 people × 7 mm/person = 560 mm. The minimum controls physical width, not the credit.
  expect(day?.rows[0]).toMatchObject({ factor: "qualifying stair", demand: mm(560), required: mm(1050), credited: mm(560), status: "met" });
  expect(day?.rows[1]).toMatchObject({ factor: "level", demand: mm(440), required: mm(900), credited: mm(440) });
  expect(day?.status).toBe("met");
  expect(event?.rows[0]).toMatchObject({ demand: mm(1190), cap: mm(1120), credited: mm(1120), status: "shortfall" });
  expect(event?.status).toBe("shortfall");
  expect(first({ ...stair, rise: reading(176) }).factor).toBe("other stair");
  expect(first({ ...stair, run: reading(269) }).perPerson).toEqual(mm(9));
  expect(first({ ...stair, clearWidth: reading(1049) })).toMatchObject({ credited: mm(0), status: "shortfall" });
  expect(measureIn(first({ ...stair, clearWidth: { ...reading(0), value: measure("length", 4, "ft") } }).credited!, "mm")).toBeCloseTo(560);
});

it("leaves missing or unverified inputs unknown and does not award nominal width", () => {
  for (const exit of [
    { ...stair, rise: { ...reading(175), verified: false } },
    { ...stair, run: { ...reading(270), source: "" } },
    { id: "A", kind: "stair" as const, minimum: mm(1050) },
  ]) {
    expect(first(exit)).toMatchObject({ factor: "unknown", demand: null, required: null, credited: null, status: "unknown", message: expect.stringContaining("credited width unknown") });
  }
  expect(first({ ...stair, clearWidth: { ...reading(1130), verified: false } })).toMatchObject({ required: mm(1050), credited: null, status: "unknown" });
});

it("refuses duplicate exits, bad allocations, units and unsupported criteria", () => {
  expect(() => evaluateExitWidth({ ...spec, exits: [stair, stair] })).toThrow("distinct");
  expect(() => evaluateExitWidth({ ...spec, scenarios: [{ name: "Day", occupants: 160, assigned: { A: 80, B: 79 } }] })).toThrow("exactly 160");
  expect(() => evaluateExitWidth({ ...spec, criteria: { ...criteria, source: " " } })).toThrow("source");
  expect(() => evaluateExitWidth({ ...spec, criteria: { ...criteria, maxCreditShare: 1.1 } })).toThrow("maxCreditShare");
  expect(() => first({ ...stair, minimum: measure("area", 1, "m2") })).toThrow("length");
});

it("treats equal lengths and exact assignments at a fractional share as inclusive without forgiving real deficits", () => {
  const clearWidth = { ...reading(1130), value: measure("length", 1.13, "m") };
  expect(first({ ...stair, minimum: mm(1130), clearWidth })).toMatchObject({ status: "met", credited: mm(560) });
  expect(first({ ...stair, minimum: mm(1130), clearWidth: reading(1129.99999) }).status).toBe("shortfall");
  const atDemand = evaluateExitWidth({
    criteria: { ...criteria, maxRise: measure("length", 0.175, "m"), minRun: mm(285), qualifyingStairPerPerson: mm(11.3) },
    exits: [{ ...stair, run: { ...reading(285), value: measure("length", 0.285, "m") }, clearWidth }, level],
    scenarios: [{ name: "Exact width", occupants: 200, assigned: { A: 100, B: 100 } }],
  }).scenarios[0]!;
  expect(atDemand.rows[0]).toMatchObject({ factor: "qualifying stair", status: "met" });
  const atThird = evaluateExitWidth({
    criteria: { ...criteria, qualifyingStairPerPerson: mm(7.62), maxCreditShare: 1 / 3 },
    exits: [stair, level, { ...level, id: "C" }],
    scenarios: [{ name: "Equal thirds", occupants: 360, assigned: { A: 120, B: 120, C: 120 } }],
  }).scenarios[0]!;
  expect(atThird.rows[0]?.status).toBe("met");
  expect(atThird.status).toBe("met");
});

it("retains conclusive minimum and allocation shortfalls when another measurement is unverified", () => {
  const unverifiedRise = { ...reading(175), verified: false };
  const physical = evaluateExitWidth({ ...spec, exits: [{ ...stair, rise: unverifiedRise, clearWidth: reading(800) }, level] }).scenarios[0]!;
  expect(physical.rows[0]).toMatchObject({ demand: null, cap: null, credited: mm(0), status: "shortfall", message: expect.stringContaining("minimum") });
  expect(physical.status).toBe("shortfall");
  const heavy = evaluateExitWidth({
    ...spec, exits: [{ ...stair, rise: unverifiedRise }, level],
    scenarios: [{ name: "Heavy", occupants: 400, assigned: { A: 200, B: 200 } }],
  }).scenarios[0]!;
  expect(heavy.rows[0]).toMatchObject({ demand: null, credited: null, status: "shortfall", message: expect.stringContaining("assigned demand") });
  const clearWidth = { ...reading(1130), verified: false };
  for (const rise of [stair.rise, unverifiedRise]) {
    const [day, event] = evaluateExitWidth({ ...spec, exits: [{ ...stair, rise, clearWidth }, level] }).scenarios;
    expect(day?.status).toBe("unknown");
    expect(event?.rows[0]).toMatchObject({ credited: null, status: "shortfall", message: expect.stringContaining("share") });
    expect(event?.status).toBe("shortfall");
  }
});

it("keeps a proven stair demand shortfall when only the disqualifying measurement is verified", () => {
  const compare = (exit: ExitWidthSpec["exits"][number], people: number) => evaluateExitWidth({
    criteria, exits: [exit, level],
    scenarios: [{ name: "Equal split", occupants: 2 * people, assigned: { A: people, B: people } }],
  }).scenarios[0];
  for (const exit of [
    { ...stair, rise: reading(176), run: undefined },
    { ...stair, rise: { ...reading(175), verified: false }, run: reading(269) },
  ]) {
    // 150 × 9 = 1350 mm exceeds 1130 mm. Missing evidence still forbids credit.
    const result = compare(exit, 150);
    expect(result?.status).toBe("shortfall");
    expect(result?.rows[0]).toMatchObject({
      status: "shortfall", message: expect.stringContaining("assigned demand"), credited: null, factor: "unknown",
    });
    expect(compare(exit, 125)?.rows[0]).toMatchObject({ status: "unknown", credited: null });
  }
  // Neither threshold is violated at equality. The 7 mm/person rate remains possible.
  expect(compare({ ...stair, run: undefined }, 150)?.status).toBe("unknown");
  expect(compare({ ...stair, rise: undefined }, 150)?.status).toBe("unknown");
  expect(compare(stair, 150)?.status).toBe("met");
});
