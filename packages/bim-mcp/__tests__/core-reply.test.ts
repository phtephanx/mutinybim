/** @jest-environment node */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { callCore } from "../src/examples";

test("the example runner refuses malformed text blocks and reads only the first reply", async () => {
  const client = new Client({ name: "example", version: "1" });
  const reply = jest.spyOn(client, "callTool");
  const success = { type: "text" as const, text: '  {"status":"ok","extra":2}' };
  reply.mockResolvedValueOnce({ toolResult: {}, content: [{ type: "text", text: 42 }, success] });
  await expect(callCore(client, "bim_check_output", {})).resolves.toMatchObject({ status: "refused" });
  reply.mockResolvedValueOnce({ content: [success] });
  await expect(callCore(client, "bim_check_output", {})).resolves.toEqual({ status: "ok", extra: 2 });
  reply.mockResolvedValueOnce({ content: [{ type: "text", text: "Check the model." }] });
  await expect(callCore(client, "bim_check_output", {})).resolves.toEqual({ status: "refused", message: "Check the model." });
});

test("empty or errored replies cannot report success", async () => {
  const client = new Client({ name: "example", version: "1" });
  const reply = jest.spyOn(client, "callTool");
  reply.mockResolvedValueOnce({ content: [] });
  reply.mockResolvedValueOnce({ isError: true, content: [{ type: "text", text: '{"status":"ok"}' }] });
  const refused = { status: "refused", message: "bim_check_output refused. Check your model, options and access." };
  await expect(callCore(client, "bim_check_output", {})).resolves.toEqual(refused);
  await expect(callCore(client, "bim_check_output", {})).resolves.toEqual(refused);
});

test("truncated JSON cannot start a preview or expose a partial reply", async () => {
  const client = new Client({ name: "example", version: "1" });
  const reply = jest.spyOn(client, "callTool").mockResolvedValueOnce({ content: [{ type: "text", text: ' {"status": "ok", "partial":' }] });
  await expect(callCore(client, "bim_check_output", {})).resolves.toEqual({
    status: "refused", message: "bim_check_output returned an unreadable reply.",
  });
  expect(reply).toHaveBeenCalledTimes(1);
});
