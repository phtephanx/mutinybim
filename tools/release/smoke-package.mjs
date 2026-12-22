#!/usr/bin/env node
// Verify the published file layout from tarballs rather than workspace links.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { ROOT, requiredPackageDirs } from "./packages.mjs";

const npmCli = process.env.npm_execpath;
if (!npmCli) throw new Error("Run npm run release:smoke-package.");
const tempRoot = fs.realpathSync(tmpdir());
const dir = fs.mkdtempSync(path.join(tempRoot, "mutiny-package-smoke-"));
const env = { ...process.env };
for (const name of Object.keys(env)) {
  if (/^(node_auth_token|npm_token|node_options|node_path|tsx_tsconfig_path)$/i.test(name)) delete env[name];
}
function npm(args, cwd = dir) {
  try {
    return execFileSync(process.execPath, [npmCli, ...args], {
      cwd,
      env,
      encoding: "utf8",
      timeout: 240_000,
      stdio: ["ignore", "pipe", "inherit"],
      maxBuffer: 8 * 1024 * 1024,
    });
  } catch (error) {
    throw new Error(`The isolated npm ${args[0]} step failed (${error.code ?? error.status}). See npm's message above.`);
  }
}

try {
  const tarDir = path.join(dir, "packs");
  fs.mkdirSync(tarDir);
  const folders = requiredPackageDirs(["@permitzip/bim-cli"]);
  const out = npm(["pack", ...folders.map((folder) => `./${folder}`), "--ignore-scripts", "--json", "--pack-destination", tarDir], ROOT);
  const packed = JSON.parse(out);
  const packs = Array.isArray(packed) ? packed : Object.values(packed);
  assert.equal(packs.length, folders.length, "Every selected workspace must produce one tarball.");
  const fingerprints = packs.map(({ name, version, filename }) => ({
    name, version, sha256: createHash("sha256").update(fs.readFileSync(path.join(tarDir, filename))).digest("hex"),
  })).sort((a, b) => a.name.localeCompare(b.name));
  fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "mutiny-package-smoke", private: true, type: "module" }));
  fs.writeFileSync(path.join(dir, "empty.npmrc"), "");
  npm(["install", "--ignore-scripts", "--no-audit", "--no-fund", "--prefer-online", "--fetch-retries", "1",
    "--registry", "https://registry.npmjs.org", "--userconfig", path.join(dir, "empty.npmrc"), "--globalconfig", path.join(dir, "empty-global.npmrc"),
    ...packs.map((pack) => path.join(tarDir, pack.filename))]);

  // A command that builds the runner catches missing dynamic imports even
  // when the install, help text and empty model all work.
  const cliDir = path.join(dir, "node_modules", "@permitzip", "bim-cli");
  assert.equal(fs.lstatSync(cliDir).isSymbolicLink(), false, "The CLI must not be a workspace link.");
  const cli = JSON.parse(fs.readFileSync(path.join(cliDir, "package.json"), "utf8"));
  const example = JSON.parse(execFileSync(process.execPath, [
    path.resolve(cliDir, cli.bin.mutiny), "new", "office.json", "--example", "small-office", "--json",
  ], { cwd: dir, env, encoding: "utf8", timeout: 80_000, stdio: ["ignore", "pipe", "inherit"] }));
  assert.equal(example.status, "made");
  assert.ok(example.countsByKind.wall > 0, "The installed CLI must create the example walls.");

  const packageDir = path.join(dir, "node_modules", "@permitzip", "bim-mcp");
  assert.equal(fs.lstatSync(packageDir).isSymbolicLink(), false, "The package must not be a workspace link.");
  const installed = JSON.parse(fs.readFileSync(path.join(packageDir, "package.json"), "utf8"));
  const entrypoint = path.resolve(packageDir, installed.bin["mutinybim-mcp"]);
  const smoke = path.join(dir, "prove.mjs");
  fs.copyFileSync(new URL("./smoke-package-probe.mjs", import.meta.url), smoke);
  const proof = execFileSync(process.execPath, [smoke, entrypoint], {
    cwd: dir, env, encoding: "utf8", timeout: 80_000, stdio: ["ignore", "pipe", "inherit"],
  });
  console.log(JSON.stringify({ node: process.versions.node, package: installed.name, version: installed.version, tarballs: packs.length, fingerprints, example, ...JSON.parse(proof) }, null, 2));
} finally {
  // Only remove this run's unique directory, never the source tree or user files.
  assert.equal(path.dirname(dir), tempRoot);
  assert.ok(path.basename(dir).startsWith("mutiny-package-smoke-"));
  fs.rmSync(dir, { recursive: true, force: true });
}
