/**
 * @jest-environment node
 * @mutinybim-bare-kernel
 */
// SPDX-License-Identifier: Apache-2.0
//
// bim-agent is layer 6, beside bim-mcp: it reaches bim-ai and bim-mcp only through their public exports (and the MCP
// SDK client), it adds no MCP tool, and nothing below it imports it. This guard needs no reserved file.

import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "../../..");
const IMPORT_RE = /(?:^|\n)\s*(?:import|export)\s+(?:[^;]*?\s+from\s+)?["']([^"']+)["']|\b(?:import|require)\(\s*["']([^"']+)["']\s*\)/g;
const ALLOWED = new Set([
  "@permitzip/bim-ai", "@permitzip/bim-mcp", "@permitzip/bim-mcp/local", "@permitzip/bim-mcp/examples",
  "@modelcontextprotocol/sdk/client/index.js", "@modelcontextprotocol/sdk/inMemory.js",
]);

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "__tests__" || name === "node_modules") continue;
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) sourceFiles(full, out);
    else if (/\.tsx?$/.test(name)) out.push(full);
  }
  return out;
}

const importsOf = (file: string) => [...readFileSync(file, "utf8").matchAll(IMPORT_RE)].map((m) => m[1] ?? m[2] ?? "");

describe("bim-agent layer guard", () => {
  it("imports bim-ai and bim-mcp only through their public entry points", () => {
    const own = sourceFiles(path.join(ROOT, "packages/bim-agent/src"));
    expect(own.length).toBeGreaterThan(4);
    const offenders = own.flatMap((file) => importsOf(file)
      .filter((spec) => !spec.startsWith("./") && !ALLOWED.has(spec))
      .map((spec) => `${path.relative(ROOT, file)} imports ${spec}`));
    expect(offenders).toEqual([]);
  });

  it("registers no MCP tool", () => {
    const own = sourceFiles(path.join(ROOT, "packages/bim-agent/src"));
    const registering = own.filter((file) => /\.(registerTool|tool)\(\s*["'`]/.test(readFileSync(file, "utf8")));
    expect(registering).toEqual([]);
  });

  it("is imported by nothing below layer 6", () => {
    const lower = ["packages/bim-kernel/src", "packages/bim-sync/src", "packages/bim-ai/src", "packages/bim-mcp/src", "packages/bim-script/src", "services/bim-authority/src"]
      .map((d) => path.join(ROOT, d));
    const offenders = lower.flatMap((dir) => sourceFiles(dir)).flatMap((file) => importsOf(file)
      .filter((spec) => /^@permitzip\/bim-agent(\/|$)/.test(spec) || /(^|\/)bim-agent\/src(\/|$)/.test(spec))
      .map((spec) => `${path.relative(ROOT, file)} imports ${spec}`));
    expect(offenders).toEqual([]);
  });

  it("declares bim-ai and bim-mcp as peers and is Apache-2.0", () => {
    const pkg = JSON.parse(readFileSync(path.join(ROOT, "packages/bim-agent/package.json"), "utf8")) as Record<string, Record<string, string>>;
    expect(pkg.dependencies ?? {}).toEqual({});
    expect(Object.keys(pkg.peerDependencies ?? {}).sort()).toEqual(["@modelcontextprotocol/sdk", "@permitzip/bim-ai", "@permitzip/bim-mcp"]);
    expect(pkg.license).toBe("Apache-2.0");
  });
});
