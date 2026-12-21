/**
 * @jest-environment node
 * @mutinybim-bare-kernel
 */
// SPDX-License-Identifier: Apache-2.0
//
// bim-ai is layer 1: it imports no @permitzip package, no Node built-in in its source (it runs in the browser), and
// has no runtime dependency. The kernel, sync and authority never import it. This guard needs no reserved file.

import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "../../..");
const IMPORT_RE = /(?:^|\n)\s*(?:import|export)\s+(?:[^;]*?\s+from\s+)?["']([^"']+)["']|\b(?:import|require)\(\s*["']([^"']+)["']\s*\)/g;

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

describe("bim-ai layer guard", () => {
  const own = sourceFiles(path.join(ROOT, "packages/bim-ai/src"));

  it("imports only its own relative files: no @permitzip package, no Node built-in, no dependency", () => {
    expect(own.length).toBeGreaterThan(5);
    const offenders = own.flatMap((file) => importsOf(file).filter((spec) => !spec.startsWith("./") && !spec.startsWith("../"))
      .map((spec) => `${path.relative(ROOT, file)} imports ${spec}`));
    expect(offenders).toEqual([]);
  });

  it("declares no runtime dependency", () => {
    const pkg = JSON.parse(readFileSync(path.join(ROOT, "packages/bim-ai/package.json"), "utf8")) as Record<string, unknown>;
    expect(pkg.dependencies ?? {}).toEqual({});
    expect(pkg.peerDependencies ?? {}).toEqual({});
    expect(pkg.license).toBe("Apache-2.0");
  });

  it("is imported by neither the kernel, sync nor the authority", () => {
    const lower = ["packages/bim-kernel/src", "packages/bim-sync/src", "services/bim-authority/src"].map((d) => path.join(ROOT, d));
    const offenders = lower.flatMap((dir) => sourceFiles(dir)).flatMap((file) => importsOf(file)
      .filter((spec) => /^@permitzip\/bim-ai(\/|$)/.test(spec) || /(^|\/)bim-ai\/src(\/|$)/.test(spec))
      .map((spec) => `${path.relative(ROOT, file)} imports ${spec}`));
    expect(offenders).toEqual([]);
  });
});
