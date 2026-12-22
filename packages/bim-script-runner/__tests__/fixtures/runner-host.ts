/**
 * A host process that owns one `LocalScriptRunner` (runner-temp-cleanup
 * test). It runs a script that succeeds, one that throws and one stopped at
 * the time cap, prints one JSON line, then ends as `argv[2]` says:
 *
 * - `exit`: on its first stdin line, lets the process end on its own,
 *   without dispose().
 * - `throw`: on its first stdin line, an uncaught error ends it.
 * - `wait`: stays up until it is signalled; each line on stdin runs the
 *   succeeding script again and prints its code.
 *
 * Its temporary folder is wherever TMPDIR points.
 */
import { DEFAULT_SETTINGS } from "@permitzip/bim-kernel";
import { KIT_ENTRIES, SLICE_FORMAT, type ModelSlice } from "@permitzip/bim-script";
import { createInterface } from "node:readline";
import { LocalScriptRunner } from "../../src/local";

// The test launches this fixture from its checkout, regardless of the bundle location.
const REPO_ROOT = process.cwd();
const EMPTY: ModelSlice = { format: SLICE_FORMAT, version: 1, modelId: "none", revision: 0, reads: {}, selection: [], elements: {}, connections: [], settings: DEFAULT_SETTINGS, features: [] };
const PART = KIT_ENTRIES.find((e) => e.name === "PartBuilder.connector")?.example ?? "";
const THROWS = 'import { defineScript } from "@permitzip/bim-script";\nexport default defineScript({ kind: "part", reads: {}, parameters: {}, run() { throw new Error("no part here"); } });\n';
const FOREVER = 'import { defineScript } from "@permitzip/bim-script";\nexport default defineScript({ kind: "part", reads: {}, parameters: {}, run() { for (;;) {} } });\n';

async function main(mode: string): Promise<void> {
  const runner = new LocalScriptRunner({ repoRoot: REPO_ROOT, limits: { memoryMb: 512, wallMs: 1_500, outputBytes: 2 * 1024 * 1024 } });
  const run = async (source: string, hash: string) => {
    const result = await runner.run({ source, scriptHash: `sha256:${hash}`, values: {}, slice: EMPTY });
    return result.ok ? "ok" : result.code;
  };
  const codes = [await run(PART, "host-ok"), await run(THROWS, "host-throws"), await run(FOREVER, "host-forever")];
  process.stdout.write(`${JSON.stringify({ pid: process.pid, codes })}\n`);
  const lines = createInterface({ input: process.stdin });
  if (mode === "wait") {
    setInterval(() => {}, 60_000);
    let n = 0;
    lines.on("line", () => {
      void run(PART, `host-again-${++n}`).then((code) => process.stdout.write(`${JSON.stringify({ again: code })}\n`));
    });
    return;
  }
  // `exit` and `throw` end on the first line, so the test sees the folder while the host is up.
  lines.once("line", () => {
    lines.close();
    process.stdin.destroy();
    if (mode === "throw") {
      setImmediate(() => {
        throw new Error("the host stopped with an uncaught error");
      });
    }
  });
}

void main(process.argv[2] ?? "exit").catch((err: unknown) => {
  console.error("[runner-host] failed", err);
  process.exitCode = 1;
});
