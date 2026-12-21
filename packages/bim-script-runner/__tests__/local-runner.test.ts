/**
 * @jest-environment node
 *
 * The open local script runner: a part script runs in a fresh capped
 * process and its output comes back re-parsed; a script that never ends is
 * stopped at the wall-clock cap (and says which cap), not left running.
 */
import childProcess from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import os from "node:os";
import { join, resolve } from "node:path";
import { KIT_ENTRIES } from "@permitzip/bim-script";
import { DEFAULT_SETTINGS } from "@permitzip/bim-kernel";
import { SLICE_FORMAT, type ModelSlice } from "@permitzip/bim-script";
import { LocalScriptRunner } from "@permitzip/bim-script-runner/local";
import { NEVER_FINISHED_WORDS, UNAWAITED_WORDS } from "../src/protocol";

const REPO_ROOT = resolve(__dirname, "../../..");
const PART = KIT_ENTRIES.find((e) => e.name === "PartBuilder.connector")?.example ?? "";
const EMPTY: ModelSlice = { format: SLICE_FORMAT, version: 1, modelId: "none", revision: 0, reads: {}, selection: [], elements: {}, connections: [], settings: DEFAULT_SETTINGS, features: [] };

describe("local-runner", () => {
  const runner = new LocalScriptRunner({ repoRoot: REPO_ROOT, limits: { memoryMb: 512, wallMs: 3_000, outputBytes: 2 * 1024 * 1024 } });

  it("is available on this Node", async () => {
    expect(await runner.availability()).toEqual({ ok: true });
  }, 120_000);

  it("starts no standby until the first discovery, then claims and replaces it", async () => {
    await runner.availability();
    const spawn = jest.spyOn(childProcess, "spawn");
    try {
      expect(spawn).not.toHaveBeenCalled();
      const request = { discover: 'k => k.signature("ctx.edit")', offset: 0, addOns: [] };
      for (let i = 1; i <= 2; i++) {
        expect(await runner.discover(request)).toMatchObject({ ok: true, output: expect.stringContaining("result") });
        expect(spawn).toHaveBeenCalledTimes(i + 1);
        expect(spawn.mock.results[i - 1]?.value.killed).toBe(true);
        expect(spawn.mock.results[i]?.value.killed).toBe(false);
      }
      expect(new Set(spawn.mock.results.map(r => r.value.pid)).size).toBe(3);
    } finally {
      spawn.mockRestore();
      runner.dispose();
    }
  }, 120_000);

  it("runs a part script and returns its checked output", async () => {
    expect(PART).toContain("defineScript");
    const result = await runner.run({ source: PART, scriptHash: "sha256:local-runner-test", values: {}, slice: EMPTY });
    expect(result).toMatchObject({ ok: true });
    expect(result.ok && (result.output as { kind: string }).kind).toBe("part_types");
  }, 120_000);

  it("stops a script that never ends at the wall-clock cap", async () => {
    const forever = 'import { defineScript } from "@permitzip/bim-script";\nexport default defineScript({ kind: "part", reads: {}, parameters: {}, run() { for (;;) {} } });\n';
    const result = await runner.run({ source: forever, scriptHash: "sha256:forever", values: {}, slice: EMPTY });
    expect(result).toMatchObject({ ok: false, code: "cap_time" });
  }, 120_000);

  // Both used to end the script process with no answer, which a host could only report as a fault of the script machine.
  it("a script waiting on something that never finishes is the script's error, in words", async () => {
    const waits = 'import { defineScript } from "@permitzip/bim-script";\nexport default defineScript({ kind: "part", reads: {}, parameters: {}, async run() { await new Promise(() => {}); } });\n';
    const result = await runner.run({ source: waits, scriptHash: "sha256:waits", values: {}, slice: EMPTY });
    expect(result).toMatchObject({ ok: false, code: "script_error", message: NEVER_FINISHED_WORDS });
  }, 120_000);

  it("an async call the script didn't await that throws is the script's error, and says to await it", async () => {
    const unawaited = [
      'import { defineScript } from "@permitzip/bim-script";',
      'export default defineScript({ kind: "part", reads: {}, parameters: {}, async run() {',
      '  void Promise.reject(new Error("the part has no connector"));',
      "  await new Promise(() => {});",
      "} });",
      "",
    ].join("\n");
    const result = await runner.run({ source: unawaited, scriptHash: "sha256:unawaited", values: {}, slice: EMPTY });
    expect(result).toMatchObject({ ok: false, code: "script_error" });
    expect(!result.ok && result.message).toContain("the part has no connector");
    expect(!result.ok && result.message).toContain(UNAWAITED_WORDS);
  }, 120_000);

  afterAll(() => {
    runner.dispose();
  });

  it("removes its temporary bundle directory on dispose(), while leaving a caller-supplied outDir intact", async () => {
    // Other workers create runner bundles concurrently. Give this test its own
    // real temporary root so it observes only directories this runner creates.
    const root = mkdtempSync(join(os.tmpdir(), "mutinybim-dispose-test-"));
    const tmpdir = jest.spyOn(os, "tmpdir").mockReturnValue(root);
    const tempRunner = new LocalScriptRunner({ repoRoot: REPO_ROOT, limits: { memoryMb: 512, wallMs: 3_000, outputBytes: 2 * 1024 * 1024 } });
    try {
      expect(await tempRunner.availability()).toEqual({ ok: true });
      const created = readdirSync(root).filter((n) => n.startsWith("mutinybim-script-runner-"));
      expect(created).toHaveLength(1);
      tempRunner.dispose();
      expect(existsSync(join(root, created[0]!))).toBe(false);
    } finally {
      tmpdir.mockRestore();
      tempRunner.dispose();
      rmSync(root, { recursive: true, force: true });
    }

    const callerDir = mkdtempSync(join(os.tmpdir(), "mutinybim-caller-outdir-"));
    try {
      const explicitRunner = new LocalScriptRunner({ repoRoot: REPO_ROOT, outDir: callerDir, limits: { memoryMb: 512, wallMs: 3_000, outputBytes: 2 * 1024 * 1024 } });
      expect(await explicitRunner.availability()).toEqual({ ok: true });
      explicitRunner.dispose();
      expect(existsSync(callerDir)).toBe(true);
    } finally {
      rmSync(callerDir, { recursive: true, force: true });
    }
  }, 120_000);
});
