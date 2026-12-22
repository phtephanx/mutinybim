import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

/** Forward unwrapped SDK methods with the real server as their receiver. */
export function serverMember(server: McpServer, key: string | symbol, receiver: unknown): unknown {
  const value: unknown = Reflect.get(server, key, receiver);
  return typeof value === "function" ? value.bind(server) : value;
}
