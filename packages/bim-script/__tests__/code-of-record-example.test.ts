/** @jest-environment node */

import { DEFAULT_SETTINGS, GRAPH_DETERMINATIONS_FEATURE, asRevision, codeOfRecordDecision, executeCommand, withUpgradePolicy, type ModelState } from "@permitzip/bim-kernel";
import { PackSet } from "@permitzip/bim-kernel/packs";
import { installedFirstPartyPacks } from "@permitzip/bim-pack";
import example from "../examples/code-of-record-edition";
import { runScript, sliceModel } from "../src";

const packs = PackSet.create([...installedFirstPartyPacks()]);
const empty: ModelState = { modelId: "code-example", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };

async function run(model: ModelState, features: readonly string[] = [GRAPH_DETERMINATIONS_FEATURE]) {
  const output = await runScript(example, {
    slice: sliceModel(model, example.manifest.reads, [], features), values: {}, scriptHash: "sha256:code-example", packs,
  });
  if (output.kind !== "edits") throw new Error(output.kind);
  return output;
}

it("still refuses to record decisions on a model server without that capability", async () => {
  await expect(run(empty, [])).rejects.toThrow("Decisions can't be recorded yet");
});

it("reads a newly recorded NEC edition immediately and refuses the unsupported UPC", async () => {
  const output = await run(empty);
  expect(output.report).toMatchObject([
    { label: "Electrical", value: { ran: "NEC 2023" } },
    { label: "Plumbing", value: { refused: expect.stringContaining("UPC") } },
  ]);
});

it("keeps existing project codes and reports the actual edition and the refusal", async () => {
  let model = empty;
  for (const [discipline, instrument, edition] of [["electrical", "NEC", "2020"], ["plumbing", "IBC", "2021"]] as const) {
    const decision = codeOfRecordDecision({ discipline, instrument, edition });
    const result = withUpgradePolicy(() => true, () => executeCommand(model, {
      type: "record_determination", determinationId: discipline, subject: { kind: "model" },
      ...decision, inputs: [...decision.inputs], reasoning: "Existing project code", decidedBy: "Test", confidence: "high",
    }));
    if (!result.ok) throw new Error(result.error.message);
    model = result.model;
  }
  const output = await run(model);
  expect(output.batches).toHaveLength(0);
  expect(output.label).not.toContain("2023");
  expect(output.report).toMatchObject([
    { label: "Electrical", value: { ran: "NEC 2020" } },
    { label: "Plumbing", value: { refused: expect.stringContaining("IBC") } },
  ]);
});
