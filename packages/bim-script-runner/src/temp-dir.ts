/**
 * The local runner's temporary folder: where `LocalScriptRunner` bundles its
 * two files when the caller gives no `outDir`. One folder per runner, never
 * per run: every script process the runner starts reads its bundle from it,
 * so the folder lives exactly as long as the runner, and no longer than the
 * process that owns it.
 *
 * Three removals, each enough on its own in the case it covers:
 *
 * - `dispose()`, and this process's `exit` event (a normal end, an uncaught
 *   error, `process.exit`).
 * - A small watcher process per folder, started with the folder: when the
 *   owner's end of its stdin closes, which the operating system does however
 *   the owner ended (a signal, `SIGKILL`, a crash, a test worker torn down,
 *   Jest's sandboxed `process` that never emits `exit`), it removes the
 *   folder and exits. It runs detached, in its own process group, so the
 *   Ctrl+C that stops a dev server doesn't stop it first.
 * - A sweep when a process starts its first runner: folders named for a
 *   process on this machine that no longer exists, older than an hour, owned
 *   by this account. It is the backstop for a watcher that was itself
 *   killed (the whole machine's processes stopped at once).
 *
 * A folder of a live process is never removed by another process: its name
 * holds this machine's tag and its owner's process id, and the sweep only
 * removes folders whose owner the operating system says is gone.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, mkdtempSync, readdirSync, realpathSync, rmSync } from "node:fs";
import type { Socket } from "node:net";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";

export const RUNNER_TEMP_PREFIX = "mutinybim-script-runner-";
/** A folder whose owner is gone is swept once it is this old (the watcher normally removes it at once). */
export const STALE_RUNNER_DIR_MS = 60 * 60_000;

/** This machine, short: another machine's folders in a shared temporary folder are never judged by this one's process list. */
const HOST_TAG = createHash("sha256").update(hostname()).digest("hex").slice(0, 8);
const OWNED_NAME = /^mutinybim-script-runner-([0-9a-f]{8})-([1-9]\d{0,9})-[A-Za-z0-9]+$/;

/** The start of a runner folder's name for process `pid` on this machine; `mkdtemp` adds six random characters. */
export function runnerTempDirPrefix(pid: number = process.pid): string {
  return `${RUNNER_TEMP_PREFIX}${HOST_TAG}-${pid}-`;
}

/**
 * Removes the folder once its owner's end of stdin closes, then exits.
 * CommonJS for `node -e`; the folder is `process.argv[1]`.
 */
const WATCHER_SOURCE = [
  'const { rmSync } = require("node:fs");',
  "const dir = process.argv[1];",
  "let done = false;",
  "const remove = () => {",
  "  if (done) return;",
  "  done = true;",
  "  try { rmSync(dir, { recursive: true, force: true }); } catch {}",
  "  process.exit(0);",
  "};",
  'process.stdin.on("end", remove).on("close", remove).on("error", remove).resume();',
].join("\n");

/** This process's folders and their watchers. */
const owned = new Map<string, ChildProcess | null>();
let exitHookRegistered = false;
let swept = false;

function startWatcher(dir: string, nodePath: string): ChildProcess | null {
  try {
    const watcher = spawn(nodePath, ["-e", WATCHER_SOURCE, dir], { detached: true, env: {}, stdio: ["pipe", "ignore", "ignore"], windowsHide: true });
    watcher.on("error", (err) => console.error("[script-runner] the temporary folder's watcher didn't start; the folder is removed on exit or by a later runner's sweep", { dir, err }));
    // Writing nothing: a broken pipe means the watcher already went, and it removes the folder as it goes.
    watcher.stdin?.on("error", () => {});
    // The watcher must never keep this process alive.
    watcher.unref();
    (watcher.stdin as Socket | null)?.unref();
    return watcher;
  } catch (err) {
    console.error("[script-runner] the temporary folder's watcher didn't start; the folder is removed on exit or by a later runner's sweep", { dir, err });
    return null;
  }
}

/** A new runner folder for this process, watched until it is removed. */
export function createRunnerTempDir(nodePath: string): string {
  if (!swept) {
    swept = true;
    sweepStaleRunnerDirs();
  }
  const dir = realpathSync(mkdtempSync(join(tmpdir(), runnerTempDirPrefix())));
  owned.set(dir, startWatcher(dir, nodePath));
  if (!exitHookRegistered) {
    exitHookRegistered = true;
    process.once("exit", () => {
      for (const d of [...owned.keys()]) removeRunnerTempDir(d);
    });
  }
  return dir;
}

export function removeRunnerTempDir(dir: string): void {
  const watcher = owned.get(dir);
  owned.delete(dir);
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch (err) {
    console.error("[script-runner] the temporary folder couldn't be removed now; its watcher tries again", { dir, err });
  }
  // The watcher removes whatever is left and exits.
  watcher?.stdin?.end();
}

/** Only "no such process" means gone; anything else (another account's process, an odd id) counts as alive. */
function ownerGone(pid: number): boolean {
  if (pid === process.pid) return false;
  try {
    process.kill(pid, 0);
    return false;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "ESRCH";
  }
}

/**
 * Removes runner folders in `root` left by gone processes on this machine
 * (named by `runnerTempDirPrefix`, owned by this account, unchanged for
 * `STALE_RUNNER_DIR_MS`). Returns the names removed. Folders named any
 * other way are left alone.
 */
export function sweepStaleRunnerDirs(root: string = tmpdir(), now: number = Date.now()): string[] {
  const removed: string[] = [];
  let names: string[];
  try {
    names = readdirSync(root);
  } catch (err) {
    console.error("[script-runner] the temporary folder couldn't be listed for stale runner folders", { root, err });
    return removed;
  }
  const uid = typeof process.getuid === "function" ? process.getuid() : undefined;
  for (const name of names) {
    const match = OWNED_NAME.exec(name);
    if (!match || match[1] !== HOST_TAG || !ownerGone(Number(match[2]))) continue;
    const dir = join(root, name);
    try {
      const stat = lstatSync(dir);
      if (!stat.isDirectory() || (uid !== undefined && stat.uid !== uid) || now - stat.mtimeMs < STALE_RUNNER_DIR_MS) continue;
      rmSync(dir, { recursive: true, force: true });
      removed.push(name);
    } catch (err) {
      console.error("[script-runner] a stale runner folder couldn't be removed", { dir, err });
    }
  }
  return removed;
}
