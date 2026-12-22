/**
 * @jest-environment node
 *
 * Idea 52: required plumbing fixtures from the occupant load. A synthetic station with a load of 20 and one water
 * closet, read against a synthetic table the person supplies that needs two: one finding. The kit ships no code
 * table; every number in the table is the test's own, and the result names where it came from.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, executeCommand, withUpgradePolicy, type Command, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { defineScript, equipment, plumbing, runScript, sliceModel, units, type RequiredFixturesResult, type RequiredFixturesSpec } from "@permitzip/bim-script";
import { SERVER_FEATURES } from "@permitzip/bim-sync";
import { LINE, officeWithLoads } from "../../bim-kernel/__tests__/a13b-split-fixtures";

installFirstPartyAddOns();

function station(commands: readonly Command[] = []): ModelState {
  let model: ModelState = { modelId: "station-0", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  withUpgradePolicy(
    () => true,
    () => {
      for (const c of [{ type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 } as Command, ...commands]) {
        const r = executeCommand(model, c);
        if (!r.ok) throw new Error(r.error.message);
        model = r.model;
      }
    },
  );
  return model;
}

/** A synthetic table: from 0 occupants one WC and one lavatory, from 16 two WCs. Not from any code. */
const TABLE: RequiredFixturesSpec["table"] = {
  source: "Synthetic test table (not a code table)",
  rows: [
    { fromOccupants: 0, required: { wc: 1, lavatory: 1 } },
    { fromOccupants: 16, required: { wc: 2, lavatory: 1 } },
  ],
};

async function check(model: ModelState, spec: RequiredFixturesSpec, place = true): Promise<RequiredFixturesResult> {
  let got: RequiredFixturesResult | null = null;
  const def = defineScript({
    kind: "layout",
    reads: { all: true },
    parameters: {},
    run(ctx) {
      if (place) {
        equipment.place(ctx, { level: "L1", type: "builtin:plumbing-wc-flush-tank@1", at: { x: units.ft(2), y: units.ft(2) }, mark: "WC-1" });
        equipment.place(ctx, { level: "L1", type: "builtin:plumbing-lavatory@1", at: { x: units.ft(6), y: units.ft(2) }, mark: "L-1" });
      }
      got = plumbing.requiredFixtures(ctx, spec);
      ctx.label("fixture count");
    },
  });
  await runScript(def, { slice: sliceModel(model, def.manifest.reads, [], SERVER_FEATURES), values: {}, scriptHash: "sha256:idea-52" });
  if (!got) throw new Error("the script did not run the read");
  return got;
}

describe("plumbing.requiredFixtures (idea 52)", () => {
  it("a load of 20 with one WC, against a table needing two: one finding, the table's source repeated", async () => {
    const r = await check(station(), { occupantLoad: 20, occupantLoadSource: "Synthetic code analysis, sheet G-001", table: TABLE });
    expect(r.status).toBe("short");
    expect(r.row).toBe(16);
    expect(r.groups).toEqual([
      { group: "wc", required: 2, modelled: 1, designators: ["WC-FT", "WC-FV"], status: "short" },
      { group: "lavatory", required: 1, modelled: 1, designators: ["LAV", "HS"], status: "meets" },
    ]);
    expect(r.findings).toEqual(["2 wc required for an occupant load of 20 (table: Synthetic test table (not a code table)); 1 modelled, 1 short."]);
    expect(r.occupantLoadSource).toBe("Synthetic code analysis, sheet G-001");
  });

  it("near miss: a load of 15 reads the first row and meets it", async () => {
    const r = await check(station(), { occupantLoad: 15, occupantLoadSource: "Synthetic", table: TABLE });
    expect(r.status).toBe("meets");
    expect(r.row).toBe(0);
    expect(r.findings).toEqual([]);
  });

  it("a group no connection type is mapped to is unknown, not zero", async () => {
    const r = await check(station(), { occupantLoad: 20, occupantLoadSource: "Synthetic", table: { source: "Synthetic", rows: [{ fromOccupants: 0, required: { shower: 1 } }] } });
    expect(r.status).toBe("unknown");
    expect(r.groups).toEqual([{ group: "shower", required: 1, modelled: null, designators: [], status: "unknown" }]);
    expect(r.findings[0]).toMatch(/No fixture connection type counts as shower/);
  });

  it("the load from spaces is unknown while a space has no occupants stated", async () => {
    const r = await check(station(), { occupantLoad: "spaces", table: TABLE });
    expect(r.occupantLoad).toBeNull();
    expect(r.status).toBe("unknown");
  });

  it("uses the occupied sub-rooms of a split room and refuses a partial occupant load", async () => {
    const m = officeWithLoads("fixture-count-split");
    m.ok({ type: "edit_space", spaceId: "s-101", occupants: 1 });
    m.ok({ type: "split_space", spaceId: "s-101", line: LINE, typedLoadsTo: "101A" });
    m.ok({ type: "edit_space", spaceId: "s-101-A", occupants: 8 });
    const spec = { occupantLoad: "spaces", table: TABLE } as const;
    expect(await check(m.head, spec)).toMatchObject({ occupantLoad: null, status: "unknown" });
    m.ok({ type: "edit_space", spaceId: "s-101-B", occupants: 8 });
    expect(await check(m.head, spec)).toMatchObject({ occupantLoad: 16, row: 16, status: "short" });
  });

  it("counts a fixture only once when its designator is repeated", async () => {
    const result = await check(station(), { occupantLoad: 20, occupantLoadSource: "example", table: TABLE, groups: { wc: ["wc-ft", " WC-FT "] } });
    expect(result.groups[0]).toMatchObject({ modelled: 1, designators: ["WC-FT"], status: "short" });
  });

  it("counts the replacement without its predecessor or future work in the active phase", async () => {
    const model = station([
      { type: "create_phase", phaseId: "later", name: "Later", after: "phase-new" },
      { type: "create_space", spaces: [
        { spaceId: "room", name: "Room", number: "101", occupants: 20 },
        { spaceId: "future", name: "Expansion", number: "102", occupants: 30 },
      ] },
      { type: "set_element_phases", ids: ["future"], phaseCreated: "later" },
    ]);
    const def = defineScript({
      kind: "layout", reads: { all: true }, parameters: {},
      run(ctx) {
        const ids = ["old", "new", "later"].map((mark, i) => equipment.place(ctx, {
          level: "L1", type: "builtin:plumbing-wc-flush-tank@1", at: { x: units.ft(4 * i), y: units.ft(2) }, mark,
        }).id);
        ctx.edit({ type: "set_element_phases", ids: [ids[0]!], phaseCreated: "phase-existing", phaseDemolished: "phase-new" });
        ctx.edit({ type: "set_element_phases", ids: [ids[2]!], phaseCreated: "later" });
        const result = plumbing.requiredFixtures(ctx, { occupantLoad: "spaces", table: TABLE });
        expect(result).toMatchObject({ phaseId: "phase-new", occupantLoad: 20, status: "short" });
        expect(result.groups[0]).toMatchObject({ group: "wc", required: 2, modelled: 1, status: "short" });
        ctx.label("fixture phases");
      },
    });
    await runScript(def, { slice: sliceModel(model, def.manifest.reads, [], SERVER_FEATURES), values: {}, scriptHash: "sha256:fixture-phases" });
  });

  it("rejects empty or ambiguous table rows", async () => {
    const base = { occupantLoad: 20, occupantLoadSource: "example" };
    await expect(check(station(), { ...base, table: { source: "example", rows: [] } })).rejects.toThrow(/no rows/);
    await expect(check(station(), { ...base, table: { source: "example", rows: [{ fromOccupants: 0, required: {} }] } })).rejects.toThrow(/named fixture group/);
    await expect(check(station(), { ...base, table: { source: "example", rows: [...TABLE.rows, ...TABLE.rows] } })).rejects.toThrow(/one row per/);
  });

  it("refuses a table with no source, and a stated load with no source", async () => {
    await expect(check(station(), { occupantLoad: 20, occupantLoadSource: "x", table: { source: "", rows: TABLE.rows } })).rejects.toThrow(/where the fixture table comes from/);
    await expect(check(station(), { occupantLoad: 20, table: TABLE })).rejects.toThrow(/where the occupant load comes from/);
  });
});
