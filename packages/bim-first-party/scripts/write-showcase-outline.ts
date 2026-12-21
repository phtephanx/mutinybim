/**
 * Writes the Showcase starter outline (src/seed/showcase-outline.generated.ts)
 * from a real build of createShowcaseDemoModel(). Run it after a change adds,
 * renames or removes a Showcase level or sheet.
 *   npm run showcase:outline          write the file
 *   npm run showcase:outline -- --check   exit 1 when the file is stale
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createShowcaseDemoModel } from "../src/seed/showcase";
import { showcaseOutlineSource, starterOutlineOf } from "../src/seed/starter-outline";

const target = fileURLToPath(new URL("../src/seed/showcase-outline.generated.ts", import.meta.url));
const started = performance.now();
const text = showcaseOutlineSource(starterOutlineOf(createShowcaseDemoModel()));
const builtMs = Math.round(performance.now() - started);
const current = (() => { try { return readFileSync(target, "utf8").replace(/\r\n/g, "\n"); } catch { return undefined; } })();
if (process.argv.includes("--check")) {
  if (current !== text) {
    process.stderr.write("The Showcase starter outline is stale. Run `npm run showcase:outline` and commit the result.\n");
    process.exit(1);
  }
  process.stdout.write(`Showcase starter outline is current (built in ${builtMs} ms)\n`);
} else if (current === text) {
  process.stdout.write(`Showcase starter outline unchanged (built in ${builtMs} ms)\n`);
} else {
  writeFileSync(target, text);
  process.stdout.write(`wrote ${target} (built in ${builtMs} ms)\n`);
}
