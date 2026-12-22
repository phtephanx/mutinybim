/**
 * @jest-environment node
 */
// SPDX-License-Identifier: Apache-2.0
import { agentAiClient, createAgentRunState, runAgent, type AgentTools } from "../src";
import { RECORDED_ENDPOINT, ROUTES, recordedReplies, resolveSecret, type Turn } from "./recorded";

const args = { model_id: "local" };
const apply = { tool: "bim_apply_output", args };
const preview = { tool: "bim_run_script", args };

async function run(turns: Turn[], outcome: Record<string, unknown>) {
  const replies = recordedReplies(turns);
  const state = createAgentRunState();
  const ai = agentAiClient({ endpoints: [RECORDED_ENDPOINT], router: { routes: ROUTES }, fetch: replies.fetch, resolveSecret }, state);
  const tools: AgentTools = {
    async list() {
      return [preview.tool, apply.tool, "bim_save_part_type"].map((name) => ({ name, description: name, inputSchema: { type: "object" } }));
    },
    async call(name) {
      const body = name === preview.tool ? { status: "previewed", apply_with: apply } : outcome;
      return { body, text: JSON.stringify(body), isError: false };
    },
    async close() {},
  };
  const result = await runAgent({ task: "Report the outcome", modelId: args.model_id, ai, tools, state, plan: false });
  expect(replies.sent).toHaveLength(turns.length);
  return result;
}

it("distinguishes a saved model still rendering files from a pending approval", async () => {
  const rendered = await run([preview, apply, { text: "Model saved." }], { status: "pending", waiting_for: "rendering" });
  expect(rendered.applies).toEqual([expect.objectContaining({ landed: true, status: "pending" })]);
  expect(rendered.message).toContain("File rendering is still pending");
  const waiting = await run([preview, apply, { text: "Waiting for approval." }], { status: "pending", waiting_for: "approval" });
  expect(waiting.applies[0]?.landed).toBe(false);
  expect(waiting.message).toContain("unconfirmed");
  expect(waiting.message).not.toContain("nothing was saved");
});

it("accepts a firm library receipt or a read-only revision without spending another model call", async () => {
  const text = "Saved the part type to the firm library.";
  expect((await run([{ tool: "bim_save_part_type", args: {} }, { text }], { status: "saved" })).message).toBe(text);
  const read = "Nothing was saved; the model remains at Rev 1.";
  expect((await run([{ text: read }], {})).message).toBe(read);
});

it("keeps earlier library and unconfirmed save receipts after three cut-off replies", async () => {
  const cut = { ...apply, finish: "length" };
  const library = await run([{ tool: "bim_save_part_type", args: {} }, cut, cut, cut], { status: "saved" });
  expect(library.message).toContain("Firm library: 1 of 1 requests confirmed in full");
  expect(library.applies).toEqual([]);
  const pending = await run([preview, apply, cut, cut, cut], { status: "pending", waiting_for: "approval" });
  expect(pending.applies).toHaveLength(1);
  expect(pending.message).toContain("unconfirmed");
  expect(pending.message).not.toContain("Nothing landed");
});

it("keeps an internal read request out of a terminal summary correction", async () => {
  const result = await run([{ text: "Added Level 2." }, { text: "read r1 12000" }], {});
  expect(result.message).toBe("Recorded outcome: no apply was made, so nothing was saved.");
  expect(result.toolCalls).toEqual([]);
});

it("corrects an unsupported model claim without losing the confirmed library save", async () => {
  const text = "Saved the part type to the firm library and added Level 2.";
  const result = await run([{ tool: "bim_save_part_type", args: {} }, { text }, { text }], { status: "saved" });
  expect(result.applies).toEqual([]);
  expect(result.toolCalls.map((call) => call.name)).toEqual(["bim_save_part_type"]);
  expect(result.message).toContain("no model apply was made");
  expect(result.message).toContain("Firm library: 1 of 1 requests confirmed in full");
  expect(result.message).not.toContain("Level 2");
});
