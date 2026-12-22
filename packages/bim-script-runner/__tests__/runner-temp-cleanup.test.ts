/**
 * @jest-environment node
 *
 * The local runner's temporary folder (`mutinybim-script-runner-*`, its two
 * bundled files) lives exactly as long as the runner's process, however that
 * process ends. Script runs never add folders. A runner starting up removes
 * folders whose owner on this machine is gone, and never one a live process
 * is still running scripts from.
 *
 * It used to go only by an exit hook: a host stopped by a signal (Ctrl+C, a
 * dev server restart, a test worker torn down) never ran it, and inside
 * Jest the hook was registered on the sandbox's copy of `process`, which
 * never emits `exit`. Every such process left a 17 MB folder behind.
 */
import { build } from "esbuild";
import childProcess, { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync } from "node:fs";
import os from "node:os";
import { join, resolve } from "node:path";
import { DEFAULT_SETTINGS } from "@permitzip/bim-kernel";
import { KIT_ENTRIES, SLICE_FORMAT, type ModelSlice } from "@permitzip/bim-script";
import { LocalScriptRunner, RUNNER_TEMP_PREFIX, runnerTempDirPrefix } from "@permitzip/bim-script-runner/local";

const REPO_ROOT = resolve(__dirname, "../../..");
const HOST = resolve(__dirname, "fixtures/runner-host.ts");
const EMPTY: ModelSlice = { format: SLICE_FORMAT, version: 1, modelId: "none", revision: 0, reads: {}, selection: [], elements: {}, connections: [], settings: DEFAULT_SETTINGS, features: [] };
const PART = KIT_ENTRIES.find((e) => e.name === "PartBuilder.connector")?.example ?? "";
const THROWS = 'import { defineScript } from "@permitzip/bim-script";\nexport default defineScript({ kind: "part", reads: {}, parameters: {}, run() { throw new Error("no part here"); } });\n';
const FOREVER = 'import { defineScript } from "@permitzip/bim-script";\nexport default defineScript({ kind: "part", reads: {}, parameters: {}, run() { for (;;) {} } });\n';
const HOUR_MS = 60 * 60_000;

const roots: string[] = [];
function freshRoot(): string {
  const root = mkdtempSync(join(os.tmpdir(), "mutinybim-runner-cleanup-test-"));
  roots.push(root);
  return root;
}
// Compile the test harness once. Each host still creates a real runner, builds
// its own script bundles in its own folder and launches fresh script processes.
let hostFile: string;
beforeAll(async () => {
  hostFile = join(freshRoot(), "runner-host.cjs");
  // The host needs esbuild's installed native executable when it builds the runner.
  const esbuild = require.resolve("esbuild");
  await build({
    entryPoints: [HOST], outfile: hostFile, absWorkingDir: REPO_ROOT,
    bundle: true, platform: "node", format: "cjs", target: "node22", keepNames: true,
    alias: { esbuild }, external: [esbuild],
  });
}, 60_000);

// A timeout or an assertion can leave a host waiting for input. Reap the
// entire pair before the next test starts, even when its partner failed.
const hosts: Host[] = [];
afterEach(async () => {
  await Promise.all(hosts.splice(0).map(({ child, closed }) => {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    return closed;
  }));
});
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

const runnerDirs = (root: string) => readdirSync(root).filter((n) => n.startsWith(RUNNER_TEMP_PREFIX));

/** Polls until `check` holds; the folder is removed by a process that notices its owner is gone, a moment later. */
async function eventually(check: () => boolean, ms = 10_000): Promise<boolean> {
  const until = Date.now() + ms;
  while (!check()) {
    if (Date.now() > until) return false;
    await new Promise((r) => setTimeout(r, 50));
  }
  return true;
}

interface Host {
  readonly child: ChildProcessWithoutNullStreams;
  readonly next: () => Promise<Record<string, unknown>>;
  readonly closed: Promise<{ code: number | null; signal: NodeJS.Signals | null }>;
}

function startHost(root: string, mode: "exit" | "throw" | "wait"): Host {
  // Load as a module so the bundled supervisor does not run its CLI entry point.
  const child = spawn(process.execPath, ["-e", "require(process.argv[1])", hostFile, mode], {
    cwd: REPO_ROOT, env: { ...process.env, TMPDIR: root }, stdio: ["pipe", "pipe", "pipe"],
  });
  const lines: Record<string, unknown>[] = [];
  const waiting: ((line: Record<string, unknown>) => void)[] = [];
  let stderr = "";
  let pending = "";
  child.stderr.setEncoding("utf8").on("data", (c: string) => (stderr += c));
  child.stdout.setEncoding("utf8").on("data", (c: string) => {
    pending += c;
    for (let nl = pending.indexOf("\n"); nl >= 0; nl = pending.indexOf("\n")) {
      const line = JSON.parse(pending.slice(0, nl)) as Record<string, unknown>;
      pending = pending.slice(nl + 1);
      const w = waiting.shift();
      if (w) w(line);
      else lines.push(line);
    }
  });
  const closed = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((r) => child.on("close", (code, signal) => r({ code, signal })));
  const next = () => {
    const line = lines.shift();
    if (line) return Promise.resolve(line);
    return Promise.race([
      new Promise<Record<string, unknown>>((r) => waiting.push(r)),
      closed.then(({ code, signal }) => Promise.reject(new Error(`the host ended (${code ?? signal}) before answering: ${stderr.slice(-2000)}`))),
    ]);
  };
  const host = { child, next, closed };
  hosts.push(host);
  return host;
}

describe("runner temporary folders", () => {
  // Two endings a test, so two hosts at a time: each loads the whole kit and starts script processes of its own. All six at once peaked at about 8 GB, two at 3 GB.
  it.each([
    ["exit", "throw"],
    ["SIGTERM", "SIGINT"],
    ["SIGHUP", "SIGKILL"],
  ] as const)("a host process leaves no runner folder when it ends by %s or %s, after scripts that succeed, throw and time out", async (...endings) => {
    const outcomes = await Promise.all(endings.map(async (ending) => {
      const root = freshRoot();
      const host = startHost(root, ending === "exit" || ending === "throw" ? ending : "wait");
      const first = await host.next();
      expect(first.codes).toEqual(["ok", "script_error", "cap_time"]);
      // One runner, one folder, however many scripts it ran.
      expect(runnerDirs(root)).toHaveLength(1);
      if (ending.startsWith("SIG")) host.child.kill(ending as NodeJS.Signals);
      else host.child.stdin.write("end\n");
      const ended = await host.closed;
      await eventually(() => runnerDirs(root).length === 0);
      return [ending, { ended: ended.signal ?? ended.code, left: runnerDirs(root) }] as const;
    }));
    // Each host ended the way it was told to (the runner swallows no signal), and left nothing.
    expect(Object.fromEntries(outcomes)).toEqual(Object.fromEntries(endings.map((e) => [e, { ended: e === "exit" ? 0 : e === "throw" ? 1 : e, left: [] }])));
  }, 60_000);

  it("runs that succeed, throw, time out or have their script process killed add no folder; dispose() removes the one", async () => {
    const root = freshRoot();
    const tmpdir = jest.spyOn(os, "tmpdir").mockReturnValue(root);
    const spawned = jest.spyOn(childProcess, "spawn");
    const runner = new LocalScriptRunner({ repoRoot: REPO_ROOT, limits: { memoryMb: 512, wallMs: 3_000, outputBytes: 2 * 1024 * 1024 } });
    const run = (source: string, hash: string) => runner.run({ source, scriptHash: `sha256:${hash}`, values: {}, slice: EMPTY });
    try {
      expect(runnerDirs(root)).toHaveLength(0);
      expect(await runner.availability()).toEqual({ ok: true });
      expect(runnerDirs(root)).toHaveLength(1);

      expect(await run(PART, "cleanup-ok")).toMatchObject({ ok: true });
      expect(runnerDirs(root)).toHaveLength(1);
      expect(await run(THROWS, "cleanup-throws")).toMatchObject({ ok: false, code: "script_error" });
      expect(runnerDirs(root)).toHaveLength(1);
      expect(await run(FOREVER, "cleanup-forever")).toMatchObject({ ok: false, code: "cap_time" });
      expect(runnerDirs(root)).toHaveLength(1);

      // The script's own process killed from outside, mid-run.
      const before = spawned.mock.results.length;
      const killedRun = run(FOREVER, "cleanup-killed");
      const scriptChild = () => spawned.mock.results.slice(before).map((r) => r.value as childProcess.ChildProcess).find((c) => c.spawnargs.some((a) => a.endsWith("script-child.cjs")));
      expect(await eventually(() => scriptChild() !== undefined)).toBe(true);
      scriptChild()!.kill("SIGKILL");
      expect(await killedRun).toMatchObject({ ok: false, code: "runner_error" });
      expect(runnerDirs(root)).toHaveLength(1);

      expect(await runner.discover({ discover: 'k => k.signature("ctx.edit")', offset: 0, addOns: [] })).toMatchObject({ ok: true });
      expect(runnerDirs(root)).toHaveLength(1);

      runner.dispose();
      expect(runnerDirs(root)).toHaveLength(0);
      // Nothing started from the folder outlives dispose(): script processes, the discovery standby, anything watching the folder.
      const fromFolder = spawned.mock.results.map((r) => r.value as childProcess.ChildProcess).filter((c) => c.spawnargs.some((a) => a.includes(root)));
      expect(fromFolder.length).toBeGreaterThanOrEqual(6);
      expect(await eventually(() => fromFolder.every((c) => c.exitCode !== null || c.signalCode !== null))).toBe(true);
    } finally {
      runner.dispose();
      spawned.mockRestore();
      tmpdir.mockRestore();
    }
  }, 120_000);

  it("a starting runner removes folders of gone owners on this machine, never one a live process is running scripts from", async () => {
    const root = freshRoot();
    const live = startHost(root, "wait");
    expect((await live.next()).codes).toEqual(["ok", "script_error", "cap_time"]);
    const [liveDir] = runnerDirs(root);
    expect(liveDir).toBeDefined();
    // Age alone never condemns a folder: the live one looks two hours old.
    const old = new Date(Date.now() - 2 * HOUR_MS);
    utimesSync(join(root, liveDir!), old, old);

    const gone = spawn(process.execPath, ["-e", ""]);
    const gonePid = await new Promise<number>((r) => gone.on("close", () => r(gone.pid!)));
    const plant = (name: string, mtime: Date) => {
      mkdirSync(join(root, name, "lib"), { recursive: true });
      utimesSync(join(root, name), mtime, mtime);
      return name;
    };
    const stale = plant(`${runnerTempDirPrefix(gonePid)}Stale1`, old);
    const fresh = plant(`${runnerTempDirPrefix(gonePid)}Fresh1`, new Date());
    const otherMachine = plant(`${RUNNER_TEMP_PREFIX}${runnerTempDirPrefix(gonePid).slice(RUNNER_TEMP_PREFIX.length).replace(/^[0-9a-f]{8}/, (tag) => (tag === "ffffffff" ? "eeeeeeee" : "ffffffff"))}Other1`, old);
    const unnamed = plant(`${RUNNER_TEMP_PREFIX}Legacy`, old);

    const starting = startHost(root, "exit");
    expect((await starting.next()).codes).toEqual(["ok", "script_error", "cap_time"]);
    starting.child.stdin.write("end\n");
    expect(await starting.closed).toEqual({ code: 0, signal: null });
    await eventually(() => !runnerDirs(root).some((n) => ![liveDir, fresh, otherMachine, unnamed, stale].includes(n)));
    expect(runnerDirs(root).sort()).toEqual([liveDir, fresh, otherMachine, unnamed].sort());

    // The live host still runs scripts from its folder.
    live.child.stdin.write("again\n");
    expect(await live.next()).toEqual({ again: "ok" });
    live.child.kill("SIGKILL");
    await live.closed;
    expect(await eventually(() => !existsSync(join(root, liveDir!)))).toBe(true);
  }, 120_000);
});
