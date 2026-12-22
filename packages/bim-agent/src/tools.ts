// SPDX-License-Identifier: Apache-2.0
//
// The agent's hands: the existing core tools, reached as an MCP client. In process, the core server is built on the
// host's BimToolHost and linked with an in-memory transport, so every call goes through the same tool code, approval
// gate and model server an outside assistant would reach. This package adds no tool.

import { isObject } from "./record";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { ToolSpec } from "@permitzip/bim-ai";
import { CORE_TOOLS, CORE_TOOL_BUDGET, createBimToolServer, LOCAL_SCHEMAS, PACK_CONTROL_TOOL, type BimToolHost } from "@permitzip/bim-mcp";

/** The tools an agent run drives, in the order it uses them. */
export const AGENT_TOOLS = Object.freeze({
  reference: "bim_script_reference",
  check: "bim_check_output",
  run: "bim_run_script",
  apply: "bim_apply_output",
} as const);

export interface ToolAnswer {
  /** The tool's JSON answer, or `{ message }` when it answered in words. */
  readonly body: Record<string, unknown>;
  /** The answer as the tool wrote it, for the model. */
  readonly text: string;
  readonly isError: boolean;
}

export interface AgentTools {
  /** The tools offered to the model (the core pack, without the legacy pack switch). */
  list(): Promise<readonly ToolSpec[]>;
  /** One call. `meta` goes in the request's `_meta`, where the host's decisions see it as `extra._meta`. */
  call(name: string, args: Record<string, unknown>, meta?: Record<string, unknown>, signal?: AbortSignal): Promise<ToolAnswer>;
  close(): Promise<void>;
}

function answerOf(result: unknown): ToolAnswer {
  const r = result as { content?: { type?: string; text?: string }[]; isError?: boolean; structuredContent?: unknown };
  const text = (r.content ?? []).map((c) => (c.type === "text" || c.text !== undefined ? c.text ?? "" : "")).join("\n");
  let body: Record<string, unknown> = { message: text };
  if (isObject(r.structuredContent)) body = r.structuredContent;
  else if (text.trimStart().startsWith("{")) {
    try {
      const parsed: unknown = JSON.parse(text);
      if (isObject(parsed)) body = parsed;
    } catch { /* words, not JSON */ }
  }
  return { body, text, isError: r.isError === true };
}

/**
 * The tools of a connected MCP client. The legacy pack switch (`bim_enable_pack`) is never offered: an agent run works
 * through the core pack only, and more than CORE_TOOL_BUDGET tools is refused.
 */
export function mcpClientTools(client: Client, onClose?: () => Promise<void>): AgentTools {
  let specs: ToolSpec[] | undefined;
  return {
    async list() {
      if (specs) return specs;
      const listed = await client.listTools();
      if (listed.nextCursor !== undefined) throw new Error("An agent needs the entire core pack on one page.");
      if (listed.tools.length > CORE_TOOL_BUDGET) {
        throw new Error(`This tool server lists ${listed.tools.length} tools; an agent run takes the core pack only (at most ${CORE_TOOL_BUDGET}). Start it without --packs.`);
      }
      specs = listed.tools.filter((t) => t.name !== PACK_CONTROL_TOOL && CORE_TOOLS.includes(t.name)).map((t) => ({
        name: t.name,
        description: t.description ?? t.title ?? t.name,
        inputSchema: (t.inputSchema ?? { type: "object" }) as Record<string, unknown>,
      }));
      return specs;
    },
    async call(name, args, meta, signal) {
      const result = await client.callTool({ name, arguments: args, ...(meta ? { _meta: meta } : {}) }, undefined, signal ? { signal } : undefined);
      return answerOf(result);
    },
    async close() {
      await client.close();
      await onClose?.();
    },
  };
}

/** The core tools on `host`, in this process: the server and the client are linked by an in-memory transport. */
export async function inProcessCoreTools(host: BimToolHost, options: { readonly runsWhere: string; readonly instructions?: string }): Promise<AgentTools> {
  const server = createBimToolServer({ host, schemas: LOCAL_SCHEMAS, runsWhere: options.runsWhere, ...(options.instructions ? { instructions: options.instructions } : {}) });
  const client = new Client({ name: "mutinybim-agent", version: "0.2.0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(b), client.connect(a)]);
  return mcpClientTools(client, async () => { await server.close(); });
}
