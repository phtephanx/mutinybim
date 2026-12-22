/**
 * @jest-environment node
 *
 * MutinyBench rerun of 2026-12-10, request RJ-03 ("add a 3rd lav on level 2
 * ... tie its waste into the L2 branch"), on the plumbing-riser model. The
 * agent's script read only `levels: true` and named the Level 2 branch:
 *
 * - `routes.connectInto(..., into: "<branch id>")` was refused "There is no
 *   straight run <id> to connect into": the run exists, the slice didn't
 *   carry it. #340 fixed this class for other steps; connect-into now refuses
 *   a missing run as not found, by id, so the runner names it and says what
 *   to add to `reads`.
 * - `into: "nearest"` was refused "No run of the same system is within
 *   100'-0" ... on its level", with no word that the script read no runs.
 * - The agent then blamed the model: bim_query_elements and bim_inspect_network
 *   showed the branch as "Level 1|Z1|plumbing" at "-1 ft". The branch is a
 *   Level 2 run hung under Level 2's floor; its area files it under the storey
 *   it sits in. A run's facts now name its own level.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, asRevision, executeCommand, gatedRecordFeatures, withUpgradePolicy, type BimElement, type Command, type ModelState } from "@permitzip/bim-kernel";
import { PROTOCOL_FEATURES, inspectNetwork, queryElements } from "@permitzip/bim-sync";
import { defineScript, equipment, routes, runScript, scriptRefusalOf, searchReference, sliceModel, units, type ScriptDefinition, type ScriptOutput } from "@permitzip/bim-script";
import plumbingRiser from "../examples/plumbing-riser";

installFirstPartyAddOns();

const FEATURES = [...new Set([...Object.values(PROTOCOL_FEATURES), ...gatedRecordFeatures()])];

function commit(model: ModelState, batches: readonly Command[]): ModelState {
  let cur = model;
  for (const cmd of batches) {
    const res = withUpgradePolicy(
      () => true,
      () => executeCommand(cur, cmd),
    );
    if (!res.ok) throw new Error(`${cmd.type} failed: ${res.error.message}`);
    cur = res.model;
  }
  return cur;
}

function run(model: ModelState, def: ScriptDefinition): Promise<ScriptOutput> {
  return withUpgradePolicy(
    () => true,
    () => runScript(def, { slice: sliceModel(model, def.manifest.reads, [], FEATURES), values: {}, scriptHash: "sha256:connect-into-read-scope" }),
  );
}

let riser: ModelState;
beforeAll(async () => {
  const empty: ModelState = { modelId: "plumbing-riser", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const out = await run(empty, plumbingRiser);
  if (out.kind !== "edits") throw new Error(`expected edits, got ${out.kind}`);
  riser = commit(empty, out.batches);
});

const levelId = (name: string) => Object.values(riser.elements).find((e) => e.kind === "level" && e.name === name)?.id ?? "";
/** The Level 2 sanitary branch: the 3 in. run the Level 2 fixtures' wastes drain into. */
function l2Branch(): Extract<BimElement, { kind: "run_segment" }> {
  const l2 = levelId("Level 2");
  const found = Object.values(riser.elements).find((e): e is Extract<BimElement, { kind: "run_segment" }> => e.kind === "run_segment" && e.systemId === "san-1" && e.levelId === l2 && e.branches.length === 4);
  if (!found) throw new Error("no Level 2 branch");
  return found;
}

/** RJ-03's script, as the agent sent it: reads only levels, places L-2C and ties its waste in. */
const rj03 = (into: string, reads: ScriptDefinition["manifest"]["reads"] = { levels: true }) =>
  defineScript({
    kind: "route",
    reads,
    parameters: {},
    run(ctx) {
      const lav = equipment.place(ctx, { level: levelId("Level 2"), type: "builtin:plumbing-lavatory@1", at: { x: units.ft(10), y: units.ft(4) }, mark: "L-2C" });
      routes.connectInto(ctx, { from: [{ elementId: lav.id, port: "w" }], into });
    },
  });

/** The words a refused run stops with. */
function refusal(out: Promise<ScriptOutput>): Promise<string> {
  return out.then(
    (o) => `no refusal (${o.kind})`,
    (e: unknown) => (e as Error).message,
  );
}

describe("connect-into from a script that didn't read the run (MutinyBench RJ-03)", () => {
  it("a run id outside the reads is named, with what to add to reads, never 'there is no run'", async () => {
    const branch = l2Branch();
    const message = await refusal(run(riser, rj03(branch.id)));
    expect(message).toContain(`${branch.id} isn't in what this script reads`);
    expect(message).toContain(`Add "${branch.id}" to reads.ids`);
    expect(message).not.toMatch(/There is no (straight )?run/);
  });

  it("nearest, with no runs read, says the script reads no runs and what to add", async () => {
    const message = await refusal(run(riser, rj03("nearest")));
    expect(message).toMatch(/No run of the same system/);
    expect(message).toContain(`add "run_segment" to reads.kinds, or the run's id to reads.ids`);
  });

  it("the same script reading the branch ties L-2C's waste into it (the model was never wrong)", async () => {
    const branch = l2Branch();
    const out = await run(riser, rj03(branch.id, { levels: true, ids: [branch.id] }));
    if (out.kind !== "edits") throw new Error(`expected edits, got ${out.kind}`);
    const after = commit(riser, out.batches);
    const lav = Object.values(after.elements).find((e): e is Extract<BimElement, { kind: "part" }> => e.kind === "part" && e.mark === "L-2C");
    expect(lav?.levelId).toBe(levelId("Level 2"));
    expect(lav?.links?.w).toBeDefined();
  });

  it("a run that really isn't on the model is still refused, by id, as not found", async () => {
    const out = withUpgradePolicy(
      () => true,
      () => runScript(rj03("run-nope", { all: true }), { slice: sliceModel(riser, { all: true }, [], FEATURES), values: {}, scriptHash: "sha256:connect-into-read-scope" }),
    );
    expect(await refusal(out)).toMatch(/There is no run run-nope on the model to connect into/);
  });

  it("a nonexistent run is not blamed on reads when the script already read every run_segment", async () => {
    const message = await refusal(run(riser, rj03("run-nope", { levels: true, kinds: ["run_segment"] })));
    expect(message).toMatch(/There is no run run-nope on the model to connect into/);
    expect(message).not.toMatch(/Add "run-nope" to reads\.ids/);
  });
});

describe("connect-into refusals and opt-in repair hints (H31)", () => {
  const thrown = (out: Promise<ScriptOutput>): Promise<unknown> => out.then(
    (o) => { throw new Error(`no refusal (${o.kind})`); },
    (e: unknown) => e,
  );

  it("a run id outside the reads gets add_to_reads for that id", async () => {
    const branch = l2Branch();
    const refused = scriptRefusalOf(await thrown(run(riser, rj03(branch.id))), { repairHint: true });
    expect(refused?.kernel_code).toBe("element_not_found");
    expect(refused?.repair_hint).toMatchObject({ action: "add_to_reads", element_ids: [branch.id] });
  });

  it("a run outside the declared reads gives the same advice when the levels happen to be the entire model", async () => {
    const branch = l2Branch();
    const levelsOnly = { ...riser, connections: [], elements: Object.fromEntries(Object.entries(riser.elements).filter(([, el]) => el.kind === "level")) };
    expect(sliceModel(levelsOnly, { levels: true }, [], FEATURES).complete).toBe(true);
    const hint = async (model: ModelState) => scriptRefusalOf(await thrown(run(model, rj03(branch.id))), { repairHint: true })?.repair_hint;
    expect(await hint(levelsOnly)).toEqual(await hint(riser));
  });

  it("a nonexistent run, with every run_segment read, gets check_id and no reads advice", async () => {
    const refused = scriptRefusalOf(await thrown(run(riser, rj03("run-nope", { levels: true, kinds: ["run_segment"] }))), { repairHint: true });
    expect(refused?.kernel_code).toBe("element_not_found");
    expect(refused?.repair_hint).toMatchObject({ action: "check_id", element_ids: ["run-nope"] });
  });

  it("nearest with no run in range is not a not-found refusal, so it gets no hint", async () => {
    const refused = scriptRefusalOf(await thrown(run(riser, rj03("nearest"))), { repairHint: true });
    expect(refused?.kernel_code).not.toBe("element_not_found");
    expect(refused?.repair_hint).toBeUndefined();
  });
});

describe("a run's facts name its own level (MutinyBench RJ-03)", () => {
  it("the Level 2 branch, filed under Level 1's storey, reads as a Level 2 run with heights from Level 2's floor", () => {
    const branch = l2Branch();
    const row = queryElements(riser, { ids: [branch.id] }).rows[0];
    expect(row?.area).toBe("Level 1|Z1|plumbing");
    expect(row?.facts.level).toBe("Level 2");
    expect(row?.facts.level_note).toMatch(/heights are from Level 2's floor; its area says Level 1/);
    const inspected = inspectNetwork(riser, branch.id);
    expect(inspected?.element.facts.level).toBe("Level 2");
    // A fitting on that branch says the same.
    const wye = inspected?.connectedTo.find((c) => c.kind === "run_fitting");
    expect(wye?.facts.level).toBe("Level 2");
  });

  it("a run on its own storey has no note", () => {
    const l1 = levelId("Level 1");
    const drain = Object.values(riser.elements).find((e) => e.kind === "run_segment" && e.levelId === l1 && e.partition?.level === "Level 1");
    const row = queryElements(riser, { ids: [drain?.id ?? ""] }).rows[0];
    expect(row?.facts.level).toBe("Level 1");
    expect(row?.facts.level_note).toBeUndefined();
  });
});

test("a level to level search finds the named riser connection", () => {
  expect(searchReference("level to level").map(hit => hit.name)).toContain("routes.connectInto");
});
