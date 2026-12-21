#!/usr/bin/env node
// mutiny: work with a MutinyBIM model file without the editor (run `mutiny help`).
// Scripts run in a local process with your own permissions, as mutinybim-script
// and `npm run example` run them: run only scripts you trust. Nothing here is a
// sealed runner for other people's scripts.
import { randomUUID } from "node:crypto";
import { openAsBlob } from "node:fs";
import { link, mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { register } from "tsx/esm/api";

register();

const repoRoot = fileURLToPath(new URL("../../..", import.meta.url));
const { runMutiny } = await import(new URL("../src/cli.ts", import.meta.url).href);
// The add-on tool families are on the `mutiny mcp` server but off unless --packs names them, as in mutinybim-mcp.
const packs = await import(new URL("../../bim-mcp-packs/src/local.ts", import.meta.url).href).catch(() => null);
const packsFor = packs?.localToolPacks ? (host, dir) => [packs.localToolPacks(host, dir)] : undefined;

const io = {
  repoRoot,
  packsFor,
  readBlob: openAsBlob,
  readFile: async (file) => new Uint8Array(await readFile(file)),
  readFileIfExists: async (file) => {
    try {
      return new Uint8Array(await readFile(file));
    } catch (err) {
      if (err && (err.code === "ENOENT" || err.code === "EISDIR")) return null;
      throw err;
    }
  },
  sameFile: async (source, target) => {
    const input = await stat(source, { bigint: true });
    try {
      const output = await stat(target, { bigint: true });
      return input.dev === output.dev && input.ino === output.ino;
    } catch (err) {
      if (err?.code === "ENOENT") return false;
      throw err;
    }
  },
  writeFile: async (file, bytes) => {
    const dir = path.dirname(path.resolve(file));
    await mkdir(dir, { recursive: true });
    const temp = path.join(dir, `.${randomUUID()}.tmp`);
    try {
      await writeFile(temp, bytes, { flag: "wx", flush: true });
      await rename(temp, file);
    } finally {
      await rm(temp, { force: true });
    }
  },
  writeNewFile: async (file, bytes) => {
    const dest = path.resolve(file);
    const dir = path.dirname(dest);
    await mkdir(dir, { recursive: true });
    const temp = path.join(dir, `.${randomUUID()}.tmp`);
    try {
      await writeFile(temp, bytes, { flag: "wx", flush: true });
      await link(temp, dest);
      return true;
    } catch (err) {
      if (err?.code === "EEXIST") return false;
      throw err;
    } finally {
      await rm(temp, { force: true });
    }
  },
  stdout: (text) => process.stdout.write(`${text}\n`),
  stderr: (text) => process.stderr.write(`${text}\n`),
  untilStopped: () =>
    new Promise((resolve) => {
      process.once("SIGINT", resolve);
      process.once("SIGTERM", resolve);
    }),
};

process.exitCode = await runMutiny(process.argv.slice(2), io);
// The tool server and the script runner leave handles open; the command is done.
// Wait for both pipes to flush before exiting, including a large JSON answer.
await Promise.all([process.stdout, process.stderr].map((stream) =>
  new Promise((resolve, reject) => stream.write("", (err) => err ? reject(err) : resolve())),
));
process.exit(process.exitCode);
