#!/usr/bin/env node
// npm run example -- <name | path/to/script.ts> [--showcase] [--out <dir>]
//
// Runs an example script (packages/bim-script/examples/<name>.ts, or any
// script file) through the core tools: check, run, then apply any edits.
// Examples start with an empty model, or use the demo with --showcase.
// Saves edited models to <out>/<name>.model.json (default
// ./mutinybim-examples) and prints what it built. Reports are printed to the
// console. The script runs in a local process with your permissions: run only
// scripts you trust.
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { register } from "tsx/esm/api";

register();

const repoRoot = fileURLToPath(new URL("../../..", import.meta.url));
const examplesDir = fileURLToPath(new URL("../../bim-script/examples", import.meta.url));
const args = process.argv.slice(2);
const outAt = args.indexOf("--out");
const outDir = path.resolve(outAt >= 0 ? (args[outAt + 1] ?? "mutinybim-examples") : "mutinybim-examples");
const target = args.find((a, i) => !a.startsWith("--") && !(i > 0 && args[i - 1] === "--out"));
const names = (await readdir(examplesDir)).filter((f) => f.endsWith(".ts")).map((f) => f.slice(0, -3)).sort();

if (!target) {
  process.stderr.write(`usage: npm run example -- <name> [--showcase] [--out <dir>]\nexamples: ${names.join(", ")}\n`);
  process.exit(2);
}
const file = names.includes(target) ? path.join(examplesDir, `${target}.ts`) : path.resolve(target);
const name = path.basename(file).replace(/\.ts$/, "");
let source;
try {
  source = await readFile(file, "utf8");
} catch {
  process.stderr.write(`No example "${target}". Examples: ${names.join(", ")}, or give a path to a script file.\n`);
  process.exit(2);
}

const { runExample } = await import(new URL("../src/examples.ts", import.meta.url).href);
try {
  const started = Date.now();
  const showcase = args.includes("--showcase");
  const run = await runExample(source, { repoRoot, modelId: showcase ? "showcase-demo" : name, start: showcase ? "showcase" : "empty" });
  const elapsed = ((Date.now() - started) / 1000).toFixed(1);
  if (run.savedPartIds) {
    process.stdout.write(`${name} saved ${run.savedPartIds.join(", ")} in a temporary library (${elapsed} s). No project changes.\n`);
  } else if (run.steps > 0) {
    await mkdir(outDir, { recursive: true });
    const saved = path.join(outDir, `${name}.model.json`);
    await writeFile(saved, `${JSON.stringify(run.model, null, 2)}\n`);
    const kinds = Object.entries(run.kinds).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${n} ${k}`).join(", ");
    process.stdout.write(`${name}: ${run.label}\n  ${run.steps} edits, applied in one approval (${elapsed} s)\n  the model now has: ${kinds}\n  saved: ${saved}\n`);
  }
  for (const file of run.exported ?? []) {
    process.stdout.write(`  exported ${file.target} "${file.label}": ${file.mime}, ${file.sizeBytes} bytes${file.filePath ? ` at ${file.filePath}` : ""}\n`);
    if (typeof file.metadata?.summary === "string") process.stdout.write(`    ${file.metadata.summary}\n`);
    // What the writer left out of the file, by kind, and why (metadata.skipped).
    for (const s of Array.isArray(file.metadata?.skipped) ? file.metadata.skipped : []) {
      process.stdout.write(`    left out: ${s.count} ${s.label} (${s.kind}): ${s.reason}\n`);
    }
  }
  if (run.report) {
    process.stdout.write(`${name}: report (${elapsed} s)\n${JSON.stringify(run.report, null, 2)}\n`);
  }
} catch (err) {
  process.stderr.write(`${name} didn't run: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
}
