// SPDX-License-Identifier: Apache-2.0
/**
 * The script machine: the hosted app's sealed script runs on processors of
 * their own, so a heavy script never slows the editor or other people's
 * work on the app's machine (README "Script machine"). It runs the same
 * sealed box as the app (`ScriptSandbox`: no network, an empty file system
 * and environment, nobody's user, 1 GB, 30 s, 2 MB), from the same image,
 * and keeps nothing: no volume, no database, no models. It reads only the
 * script and the model slice the app sends with each run.
 *
 *   node --import tsx apps/mutinybim-web/src/script-server.ts
 *
 * Settings: `scriptMachineOptionsFromEnv` in @permitzip/bim-mcp/script-machine
 * (MUTINYBIM_SCRIPT_SECRET, _SECRET_PREVIOUS, _HOST, _PORT, _RUNS, _QUEUE, _RUNNER).
 */
import os from "node:os";
import path from "node:path";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { scriptMachineOptionsFromEnv, startScriptMachine } from "@permitzip/bim-mcp/script-machine";
import { DEFAULT_RUNNER_DIR, ScriptSandbox } from "./script-sandbox";

const log = (line: string) => console.log(`[mutinybim-scripts] ${line}`);

let options: ReturnType<typeof scriptMachineOptionsFromEnv>;
try {
  options = scriptMachineOptionsFromEnv(process.env);
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
}

// The kernel carries no trade: the run's output is read back with the first-party add-ons, as on the app's machine.
installFirstPartyAddOns();
const maxRunning = options.maxRunning ?? 2;
// Turns are kept by the machine's own queue (MUTINYBIM_SCRIPT_RUNS, _QUEUE); the box runs each one as it comes.
const sandbox = new ScriptSandbox({ runnerDir: options.runnerDir ?? DEFAULT_RUNNER_DIR, workDir: path.join(os.tmpdir(), "mutinybim-script-requests"), maxRunning });
const ready = await sandbox.availability();
if (!ready.ok) log(`the script box isn't sealed here (${ready.reason}); every run is refused in those words`);
const started = await startScriptMachine({ ...options, box: { run: (request) => sandbox.runHere(request) }, log });
log(`running scripts at ${options.host}:${new URL(started.url).port}: ${maxRunning} at once, ${options.maxQueued ?? maxRunning} waiting${options.build ? `, build ${options.build.slice(0, 12)}` : ""}`);

let stopping = false;
const stop = (signal: string) => {
  if (stopping) return;
  stopping = true;
  log(`${signal}: stopping; runs in progress end with nothing saved`);
  void started.close().then(() => process.exit(0));
};
process.on("SIGINT", () => stop("SIGINT"));
process.on("SIGTERM", () => stop("SIGTERM"));
