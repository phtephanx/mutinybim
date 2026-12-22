/**
 * @jest-environment node
 *
 * The check after a save runs on a server that has other people to answer. An
 * edit no clash rule reads never indexes the model, linked elements count
 * toward the limit, the rest runs in turns with a time limit, and whatever is
 * left out is said, never passed off as checked.
 */
import { DEFAULT_SETTINGS, executeCommand, type Command, type LinkedSurfaceSource, type ModelState } from "@permitzip/bim-kernel";
import { LintEngine } from "@permitzip/bim-lint";
import { LANDED_FINDINGS_MAX_RECORDS, landedNeedsClashCheck, verifyLanded, verifyLandedInTurns, type VerifyLandedInput } from "../src";

const FT = 304.8;
const empty: ModelState = { modelId: "m", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };

function apply(model: ModelState, ...commands: unknown[]): { model: ModelState; changedIds: string[] } {
  const changedIds: string[] = [];
  let m = model;
  for (const c of commands) {
    const made = executeCommand(m, c as Command);
    if (!made.ok) throw new Error(made.error.message);
    changedIds.push(...made.changedIds, ...made.removedIds);
    m = made.model;
  }
  return { model: m, changedIds };
}

const duct = (idPrefix: string, systemId: string, points: readonly (readonly [number, number])[]) => ({
  type: "route_run", idPrefix, levelId: "l1", domain: "duct", size: { shape: "rect", width: 500, height: 300 }, elevationMm: 9 * FT,
  system: { id: systemId, kind: systemId === "sa" ? "supply_air" : "return_air", name: systemId }, points: points.map(([x, y]) => ({ x: x * FT, y: y * FT })),
});

const base = apply(empty,
  { type: "create_level", levelId: "l1", name: "Level 1", elevationMm: 0 },
  { type: "create_sheet", sheetId: "s1", number: "M-101", name: "Plan" },
  duct("ra", "ra", [[30, 0], [30, 30]]),
).model;

function edit(...commands: unknown[]): VerifyLandedInput {
  const made = apply(base, ...commands);
  return { before: base, after: made.model, preview: { base, after: made.model, changedIds: [...new Set(made.changedIds)] } };
}

const TITLE = { type: "set_sheet_properties", sheetId: "s1", name: "Plan, revised" };
const NOTE = { type: "create_text_note", itemId: "n1", ownerId: "s1", at: { x: 40, y: 40 }, width: 60, textSize: 3, paragraphs: [{ runs: [{ text: "Synthetic" }] }] };
const RENAME = { type: "update_level", levelId: "l1", name: "Ground" };
const CROSSING = duct("sa", "sa", [[10, 10], [50, 10]]);

function linkedOf(count: number): LinkedSurfaceSource[] {
  return [{
    modelId: "ref", label: "Shell", discipline: "architecture",
    elements: Array.from({ length: count }, (_, i) => ({ globalId: `g${i}`, name: `W${i}`, ifcClass: "IFCWALL", kind: "wall", box: [i * 5000, 90_000, 0, i * 5000 + 1000, 90_200, 3000] })),
  } as unknown as LinkedSurfaceSource];
}

afterEach(() => jest.restoreAllMocks());

describe("the check after a save", () => {
  it.each([["a sheet title", TITLE], ["a text note", NOTE]])("indexes no geometry for %s, and says nothing is missing", (_what, command) => {
    const build = jest.spyOn(LintEngine.prototype, "build");
    const input = edit(command);
    expect(landedNeedsClashCheck(input.before, input.after)).toBe(false);
    const verified = verifyLanded({ ...input, linkedNote: "The linked models could not be read." });
    expect(build).not.toHaveBeenCalled();
    expect(verified).toMatchObject({ verdict: "verified", findings: { introduced: [] } });
    expect(verified.findings.note).toBeUndefined();
    expect(verified.summary).toContain("no new findings");
  });

  it("still finds the clash a duct introduces, the same in turns as in one go", async () => {
    const input = edit(TITLE, CROSSING);
    const once = verifyLanded(input);
    expect(once.verdict).toBe("verified with new findings");
    expect(await verifyLandedInTurns(input, { endsAt: Infinity, clashStepMs: Infinity })).toEqual(once);
  });

  it("answers others between its steps, and never does two of the heavy ones in one", async () => {
    const order: string[] = [];
    const build = LintEngine.prototype.build;
    jest.spyOn(LintEngine.prototype, "build").mockImplementation(function (this: LintEngine, ...args) {
      order.push("index");
      return build.apply(this, args);
    });
    let checking = true;
    const other = () => { order.push("other"); if (checking) setTimeout(other, 0); };
    setTimeout(other, 0);
    await verifyLandedInTurns(edit(RENAME), { endsAt: Infinity, clashStepMs: Infinity });
    checking = false;
    const first = order.indexOf("index");
    const last = order.lastIndexOf("index");
    expect(order.filter((o) => o === "index")).toHaveLength(2);
    expect(order.slice(0, first)).toContain("other");
    expect(order.slice(first, last)).toContain("other");
  });

  it("past its time it leaves the findings out and says so, but still compares what landed", async () => {
    const build = jest.spyOn(LintEngine.prototype, "build");
    const input = edit(CROSSING);
    const late = await verifyLandedInTurns(input, { endsAt: 0 });
    expect(build).not.toHaveBeenCalled();
    expect(late.findings).toMatchObject({ introduced: [], already_present: 0, resolved: 0 });
    expect(late.findings.note).toContain("The clash check did not run or finish");
    expect(late.summary).toContain("findings incomplete");
    expect(late.summary).not.toContain("no new findings");
    const wrong = await verifyLandedInTurns({ ...input, preview: { ...input.preview, changedIds: [] } }, { endsAt: 0 });
    expect(wrong.verdict).toBe("mismatch");
  });

  it("a clash check cut short on one side reports neither side", async () => {
    const cut = await verifyLandedInTurns(edit(CROSSING), { endsAt: Infinity, clashStepMs: -1 });
    expect(cut.findings.introduced).toEqual([]);
    expect(cut.findings.note).toContain("The clash check did not finish");
    expect(cut.summary).toContain("findings incomplete");
  });

  it("counts linked elements toward the limit", () => {
    const build = jest.spyOn(LintEngine.prototype, "build");
    const input = edit(CROSSING);
    const big = verifyLanded({ ...input, linked: linkedOf(LANDED_FINDINGS_MAX_RECORDS) });
    expect(build).not.toHaveBeenCalled();
    expect(big.findings.note).toContain("Clashes were not checked");
    expect(big.summary).toContain("findings incomplete");
    expect(verifyLanded({ ...input, linked: linkedOf(10) }).findings.note).toBeUndefined();
  });
});
