// SPDX-License-Identifier: Apache-2.0
/**
 * The render machine: presentation renders on a computer of their own, so a
 * large render never slows the editor or other people's scripts on the app's
 * machine (README "Render machine"). It runs the same render job as the app,
 * from the same image, and keeps nothing: no volume, no database, no models.
 *
 *   node --import tsx apps/mutinybim-web/src/render-server.ts
 *
 * Settings: `renderServiceOptionsFromEnv` in @permitzip/bim-mcp/render-service
 * (MUTINYBIM_RENDER_SECRET, _HOST, _PORT, _JOBS, _QUEUE, _THREADS).
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { loadSolidEngine, renderServiceOptionsFromEnv, startRenderService } from "@permitzip/bim-mcp/render-service";

const log = (line: string) => console.log(`[mutinybim-render] ${line}`);

let options: ReturnType<typeof renderServiceOptionsFromEnv>;
try {
  options = renderServiceOptionsFromEnv(process.env);
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
}

// The kernel carries no trade: duct, pipe and wire geometry come from the first-party add-ons, as on the app's machine.
installFirstPartyAddOns();
const started = await startRenderService({ ...options, log });
const { threads } = started.service.stats();
log(`rendering at ${options.host}:${new URL(started.url).port}: ${options.maxRunning ?? 2} at once, ${options.maxQueued ?? options.maxRunning ?? 2} waiting, ${threads} thread(s) each${options.build ? `, build ${options.build.slice(0, 12)}` : ""}`);
// Modeled parts are traced from their solids. Each render job awaits the engine itself; loading it now overlaps the first job's upload.
const engineAt = Date.now();
loadSolidEngine().then(
  () => log(`solid geometry engine loaded in ${Date.now() - engineAt} ms`),
  (err: unknown) => log(`the solid geometry engine didn't load (${err instanceof Error ? err.message : String(err)}); each render tries again and says so if it can't`),
);

let stopping = false;
const stop = (signal: string) => {
  if (stopping) return;
  stopping = true;
  log(`${signal}: stopping; renders in progress end with nothing saved`);
  void started.close().then(() => process.exit(0));
};
process.on("SIGINT", () => stop("SIGINT"));
process.on("SIGTERM", () => stop("SIGTERM"));
