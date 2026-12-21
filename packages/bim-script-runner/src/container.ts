/**
 * Scripts in a sealed container: the runner's two bundled files, baked into
 * the image `packages/bim-script-runner/Dockerfile` builds, started in a
 * fresh container for each run. Any machine with Docker can host other
 * people's scripts this way.
 *
 * The container:
 * - No network: `--network none` leaves only the loopback interface.
 * - Nothing of the host's: a read-only root file system holding Node and the
 *   runner (root-owned, read-only), a small /tmp in memory, no /dev/shm, and
 *   the one request file, mounted read-only. Docker still mounts its own
 *   /etc/hostname, /etc/hosts and /etc/resolv.conf, read-only, and a
 *   /dev/mqueue private to the container. The image is pinned by its ID when
 *   it is checked and never pulled.
 * - Nobody: user 65534, every capability dropped, no new privileges, and an
 *   empty environment (`env -i`; Docker sets PATH, HOSTNAME and HOME
 *   otherwise). Docker keeps no log of what it prints.
 * - Limits: the runner's own caps (1 GB of JavaScript memory, 30 s, 2 MB of
 *   output), a memory cap on the whole container a little over the script's,
 *   a cap on processes, CPU seconds and open files, and no core dumps.
 * - Inside it the runner adds Node's permission model (no file writes, no
 *   child processes, no workers, no addons) and runs the script in a context
 *   holding only the kit.
 *
 * Before the first run the container is tried once (`availability`): if it
 * has a network, reaches the internet, can write anywhere but /tmp, sees a
 * setting, runs as root, keeps privileges or runs without its process and
 * memory caps, scripts are refused rather than run unsealed.
 */
import { spawn, type ChildProcess, type StdioOptions } from "node:child_process";
import { randomUUID } from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { Socket } from "node:net";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { z } from "zod";
import { modelStatePackSet } from "@permitzip/bim-kernel/packs";
import { RUNNER_CONTRACT, sliceAsModel, type DiscoveryRequest, type RunnerLimits, type ScriptRunRequest, type ScriptRunResult, type ScriptRunner } from "@permitzip/bim-script";
import { SCRIPT_CHILD_FILE, SCRIPT_RUNNER_FILE } from "./protocol";
import { requestFileFor, RUNNER_RESULT_SCHEMA, toDiscoveryResult, toScriptRunResult } from "./result";

/** The image's tag when it is built as the README says. */
export const DEFAULT_SCRIPT_RUNNER_IMAGE = "mutinybim-script-runner";
/** Where the image keeps the runner's two files. */
export const CONTAINER_RUNNER_DIR = "/runner";
/** Where the run's request file is mounted, read-only. */
export const CONTAINER_REQUEST = "/request.json";
/** Node in the official node images. */
export const CONTAINER_NODE = "/usr/local/bin/node";
const NOBODY = "65534:65534";
/** The container's memory over the script's own cap: the supervisor, the child's code and buffers. */
const MEMORY_HEADROOM_MB = 512;
/** Processes and threads in the container: the supervisor and the child use about 25. */
const DEFAULT_PIDS_LIMIT = 64;
const MAX_PIDS_LIMIT = 4096;
const PROBE_WAIT_MS = 30_000;
const DEFAULT_RECHECK_AFTER_MS = 5 * 60_000;
/** Starting a container takes longer than starting a process. */
const START_ALLOWANCE_MS = 20_000;
/** After the answer, the container has this long to exit on its own before it is removed. */
const EXIT_GRACE_MS = 5_000;
/** How long `docker rm -f` may take before it is given up on (and said so). */
const REMOVE_WAIT_MS = 15_000;
/** Characters `--mount` reads as its own (it is a list of comma-separated fields). */
const MOUNT_UNSAFE = /[,"\n]/;

/** Whether scripts can run in the container, and if not, why, in words. */
export type ContainerRunnerAvailability = { readonly ok: true } | { readonly ok: false; readonly reason: string };

/** How a host sets the runner up. Every field has a default. */
export interface ContainerScriptRunnerOptions {
  /** The image built from packages/bim-script-runner/Dockerfile (default `mutinybim-script-runner`). */
  readonly image?: string;
  /** The container command: `docker` (default) or `podman`, on PATH or as a path. */
  readonly cliPath?: string;
  /** Each run's request goes in a private folder made inside this one and removed after the run (default: the system's temporary folder). */
  readonly workDir?: string;
  /** The run's caps, no larger than the kit's `RUNNER_CONTRACT` (default: the contract). */
  readonly limits?: RunnerLimits;
  /** Processes and threads one container may hold: a whole number from 1 to 4096 (default 64). */
  readonly pidsLimit?: number;
  /** How long a failed check stands before the container is tried again (default 5 minutes). */
  readonly recheckAfterMs?: number;
}

/** The options a runner works with, once checked. */
interface RunnerSettings {
  readonly image: string;
  readonly cli: string;
  readonly workBase: string;
  readonly pidsLimit: number;
  readonly recheckAfterMs: number;
}

/** The options with their defaults filled in, or why they can't be used. */
type SettingsResult = { readonly ok: true; readonly settings: RunnerSettings } | { readonly ok: false; readonly reason: string };

/** Checks the host's options and fills in the defaults. */
function settingsFrom(options: ContainerScriptRunnerOptions, limits: RunnerLimits): SettingsResult {
  const cli = options.cliPath ?? "docker";
  if (cli.trim() === "") return { ok: false, reason: "the container command is empty: give cliPath as docker, podman or a full path" };
  const image = options.image ?? DEFAULT_SCRIPT_RUNNER_IMAGE;
  if (image.trim() === "") return { ok: false, reason: "the script runner image's name is empty" };
  const over = (["memoryMb", "wallMs", "outputBytes"] as const).filter((cap) => !(limits[cap] > 0 && limits[cap] <= RUNNER_CONTRACT[cap]));
  if (over.length > 0) return { ok: false, reason: `the run's limits must be above 0 and no larger than the kit's contract (${over.map((cap) => `${cap} ${limits[cap]}, at most ${RUNNER_CONTRACT[cap]}`).join("; ")})` };
  const pidsLimit = options.pidsLimit ?? DEFAULT_PIDS_LIMIT;
  if (!Number.isInteger(pidsLimit) || pidsLimit < 1 || pidsLimit > MAX_PIDS_LIMIT) return { ok: false, reason: `the script container's process cap must be a whole number from 1 to ${MAX_PIDS_LIMIT} (it is ${pidsLimit})` };
  const recheckAfterMs = options.recheckAfterMs ?? DEFAULT_RECHECK_AFTER_MS;
  if (!Number.isFinite(recheckAfterMs) || recheckAfterMs < 0) return { ok: false, reason: `the wait before the script container is checked again must be 0 ms or more (it is ${recheckAfterMs})` };
  return { ok: true, settings: { image, cli, workBase: options.workDir ? resolve(options.workDir) : tmpdir(), pidsLimit, recheckAfterMs } };
}

/** The whole container's memory cap in MB: the script's cap plus room for the supervisor. */
export function containerMemoryMb(limits: RunnerLimits): number {
  return limits.memoryMb + MEMORY_HEADROOM_MB;
}

/**
 * The container, as arguments to `docker` (or `podman`) up to the image's
 * command: append the node arguments. Exported so a test holds every flag:
 * a container that loses one of them (the network, the read-only root, the
 * empty environment, nobody's user) fails it.
 */
export function containerArgs(input: { readonly image: string; readonly requestFile: string; readonly name: string; readonly limits: RunnerLimits; readonly pidsLimit?: number }): string[] {
  const memory = `${containerMemoryMb(input.limits)}m`;
  // CPU seconds: a little over the wall-clock cap, for the supervisor (as the hosted box's prlimit).
  const cpu = Math.ceil(input.limits.wallMs / 1000) + 15;
  return [
    "run",
    "--rm",
    "--name", input.name,
    "--pull", "never",
    "--network", "none",
    "--read-only",
    "--tmpfs", "/tmp:rw,noexec,nosuid,nodev,size=16m",
    // No /dev/shm (Docker otherwise mounts a writable 64 MB one) and a private IPC namespace.
    "--ipc", "none",
    // The container's own cgroup files, which the check reads its caps from, whatever the daemon's default.
    "--cgroupns", "private",
    "--cap-drop", "ALL",
    "--security-opt", "no-new-privileges",
    "--user", NOBODY,
    "--memory", memory,
    "--memory-swap", memory,
    "--pids-limit", String(input.pidsLimit ?? DEFAULT_PIDS_LIMIT),
    "--ulimit", `cpu=${cpu}:${cpu}`,
    "--ulimit", "nofile=256:256",
    "--ulimit", "core=0:0",
    "--hostname", "script",
    "--workdir", "/",
    // What the script prints is the person's model output; the daemon keeps none of it.
    "--log-driver", "none",
    // --mount fails when the file is missing, where -v would make a root-owned folder in its place.
    "--mount", `type=bind,source=${input.requestFile},target=${CONTAINER_REQUEST},readonly`,
    "--entrypoint", "/usr/bin/env",
    input.image,
    "-i",
    CONTAINER_NODE,
  ];
}

/**
 * What the container is tried with: it must have no network and no setting,
 * write nowhere but /tmp (the root and the request mounted read-only, no
 * other writable mount, no folder nobody can write to), run as nobody
 * without privileges, run under its process and memory caps, and see the
 * runner and its request.
 */
export const CONTAINER_PROBE_SOURCE = [
  "const os = require('node:os'), fs = require('node:fs'), net = require('node:net');",
  "const read = (...files) => { for (const f of files) { try { return fs.readFileSync(f, 'utf8').trim(); } catch {} } return ''; };",
  "const table = read('/proc/self/mounts');",
  "const mounts = table.split('\\n').filter(Boolean).map((l) => { const [, target = '', , opts = ''] = l.split(' '); return { target: target.replace(/\\\\(\\d{3})/g, (_, o) => String.fromCharCode(parseInt(o, 8))), rw: opts.split(',').includes('rw') }; });",
  "const skip = (t) => t === '/tmp' || t === '/dev' || t === '/dev/pts' || t === '/dev/mqueue' || t === '/proc' || t.startsWith('/proc/') || t === '/sys' || t.startsWith('/sys/');",
  "const writableMounts = mounts.filter((m) => m.rw && !skip(m.target)).map((m) => m.target);",
  "const places = [...new Set(['/', '/usr', '/runner', '/etc', '/home', '/run', '/var/tmp', '/dev', '/dev/shm', ...mounts.map((m) => m.target).filter((t) => !skip(t))])];",
  "const wrote = places.filter((p) => { try { fs.writeFileSync(p === '/request.json' ? p : (p === '/' ? '' : p) + '/.probe', '1'); return true; } catch { return false; } });",
  "const status = read('/proc/self/status');",
  "let request = false; try { request = fs.readFileSync('/request.json', 'utf8') === '{}'; } catch {}",
  `const runner = ['${SCRIPT_RUNNER_FILE}', '${SCRIPT_CHILD_FILE}'].every((f) => fs.existsSync('${CONTAINER_RUNNER_DIR}/' + f));`,
  "const pidsMax = read('/sys/fs/cgroup/pids.max', '/sys/fs/cgroup/pids/pids.max'), memoryMax = read('/sys/fs/cgroup/memory.max', '/sys/fs/cgroup/memory/memory.limit_in_bytes');",
  "const report = (reached) => process.stdout.write(JSON.stringify({ interfaces: Object.keys(os.networkInterfaces()).filter((n) => n !== 'lo'), uid: process.getuid(), env: Object.keys(process.env), wrote, mountTable: mounts.length > 0, writableMounts, reached, runner, request, capEff: (/^CapEff:\\s*([0-9a-f]+)/m.exec(status) || [])[1] || '', noNewPrivs: /^NoNewPrivs:\\s*1/m.test(status), seccomp: (/^Seccomp:\\s*(\\d+)/m.exec(status) || [])[1] || '', pidsMax, memoryMax }) + '\\n');",
  "const s = net.connect({ host: '1.1.1.1', port: 53, timeout: 3000 });",
  "s.on('connect', () => { s.destroy(); report(true); }); s.on('error', () => report(false)); s.on('timeout', () => { s.destroy(); report(false); });",
].join(" ");

/** The check's one line, as the host reads it back. */
export const CONTAINER_PROBE_REPORT_SCHEMA = z.object({
  /** Network interfaces other than loopback. */
  interfaces: z.array(z.string()),
  uid: z.number().int(),
  /** The names of the environment variables the container sees. */
  env: z.array(z.string()),
  /** Places the check could write a file (it tries the usual folders and every mount but /tmp). */
  wrote: z.array(z.string()),
  /** Whether the check could read the mount table at all. */
  mountTable: z.boolean(),
  /** Mounts other than /tmp, /dev, /proc and /sys that aren't read-only (the root and the request among them). */
  writableMounts: z.array(z.string()),
  /** Whether a connection to 1.1.1.1 got through. */
  reached: z.boolean(),
  /** Whether the runner's two files are in the image. */
  runner: z.boolean(),
  /** Whether the request file could be read. */
  request: z.boolean(),
  /** The effective capabilities, as /proc/self/status gives them (hex). */
  capEff: z.string(),
  noNewPrivs: z.boolean(),
  /** The system-call filter mode, as /proc/self/status gives it: "2" a filter (Docker's default profile), "0" none, "" not reported. */
  seccomp: z.string(),
  /** The container's cgroup limits as the kernel holds them ("max", or "" when there is none). */
  pidsMax: z.string(),
  memoryMax: z.string(),
});

/** What the check found in the container. */
export type ContainerProbeReport = z.infer<typeof CONTAINER_PROBE_REPORT_SCHEMA>;

/** The caps the container was started with, which the check holds the kernel's numbers to. */
export interface ContainerCaps {
  /** `--pids-limit`. */
  readonly pids: number;
  /** `--memory`, in MB. */
  readonly memoryMb: number;
}

/** Why a probe's report isn't sealed, or null when it is. `hostUid`: the user running the container command. */
export function containerProbeProblem(report: ContainerProbeReport, hostUid: number | null, caps: ContainerCaps): string | null {
  if (report.reached) return "the script container reached the internet";
  if (report.interfaces.length > 0) return `the script container has a network (${report.interfaces.join(", ")})`;
  if (!report.mountTable) return "the script container's check couldn't read its mount table, so it can't tell what is writable";
  if (report.writableMounts.length > 0) return `the script container has writable mounts (${report.writableMounts.join(", ")})`;
  if (report.wrote.length > 0) return `the script container could write to ${report.wrote.join(", ")}`;
  if (report.env.length > 0) return `the script container sees settings (${report.env.join(", ")})`;
  if (report.uid === 0 || report.uid === hostUid) return `the script container runs as a real user (uid ${report.uid})`;
  if (!/^0+$/.test(report.capEff)) return `the script container keeps Linux capabilities (${report.capEff || "unknown"})`;
  if (!report.noNewPrivs) return "the script container can gain privileges (no-new-privileges is off)";
  if (report.seccomp !== "1" && report.seccomp !== "2")
    return `the script container has no system-call filter (seccomp ${report.seccomp || "not reported"}; give the container engine a seccomp profile, and don't run it with seccomp=unconfined)`;
  if (!/^\d+$/.test(report.pidsMax) || Number(report.pidsMax) > caps.pids) return `the script container has no process cap of ${caps.pids} (the kernel says ${report.pidsMax || "nothing"})`;
  if (!/^\d+$/.test(report.memoryMax) || Number(report.memoryMax) > caps.memoryMb * 1024 * 1024) return `the script container has no memory cap of ${caps.memoryMb} MB (the kernel says ${report.memoryMax || "nothing"})`;
  if (!report.runner) return `the script container can't see the runner (${CONTAINER_RUNNER_DIR}/${SCRIPT_RUNNER_FILE})`;
  if (!report.request) return "the script container can't read its request file (it is mounted read-only from the work folder; check that the folder is on a disk the container engine can mount)";
  return null;
}

/** Docker's and Podman's words for an image that isn't there. */
const NO_IMAGE = /No such image|Unable to find image|image not known|pull access denied/i;

/** Words for a container command that failed before the container said anything. */
export function containerStartWords(cli: string, image: string, message: string): string {
  if (/ENOENT/.test(message)) return `${cli} isn't installed or isn't on PATH (${message})`;
  if (NO_IMAGE.test(message)) return `the script runner image isn't built (${image}): build it from the checkout with ${basename(cli)} build -f packages/bim-script-runner/Dockerfile -t ${image} .`;
  if (/permission denied|Cannot connect to the Docker daemon|Is the docker daemon running|connect: no such file/i.test(message)) return `${cli} can't reach its daemon from this account (${message.slice(0, 300)})`;
  return `the script container didn't start (${message.slice(0, 300)})`;
}

/** What a container printed: its first line, or why there wasn't one. */
type Answer = { readonly kind: "line"; readonly line: string } | { readonly kind: "none"; readonly message: string; readonly code: number | null };

/** A request written for one run: the private folder holding it, or why it couldn't be written. */
type RequestFile = { readonly ok: true; readonly folder: string; readonly file: string } | { readonly ok: false; readonly reason: string };

/**
 * A thrown value's own words: an error's message, or a thrown string. Errors
 * from Node's fs fail `instanceof Error` across realms (as under Jest), and
 * `String()` itself throws on some values, so anything else gets fixed words.
 */
const THROWN_WORDS = z.union([z.object({ message: z.string() }).transform((thrown) => thrown.message), z.string()]);
const UNREADABLE_THROW = "something that isn't an error";

/**
 * Starts the container command, or says why it couldn't. `spawn` reports
 * some failures on the child's error event (EMFILE, ENOENT) and throws others
 * at once (ENOTDIR, a NUL byte in an argument); this gives the thrown ones
 * words too, so no caller rejects or ends the host's process.
 */
function startCommand(cli: string, args: readonly string[], stdio: StdioOptions): { readonly ok: true; readonly child: ChildProcess } | { readonly ok: false; readonly message: string } {
  try {
    return { ok: true, child: spawn(cli, args, { stdio }) };
  } catch (caught) {
    return { ok: false, message: `${basename(cli)} couldn't be started (${THROWN_WORDS.safeParse(caught).data ?? UNREADABLE_THROW})` };
  }
}

/** Docker's and Podman's words for a container that is already gone. */
const ALREADY_GONE = /No such container|no container with (name|ID)|is already in progress/i;

/**
 * Runs each script in a fresh sealed container (see the top of this file).
 * Check `availability()` before offering scripts; `run()` refuses in words
 * when the container isn't sealed.
 */
export class ContainerScriptRunner implements ScriptRunner {
  /** The runner's id in results and logs. */
  readonly id = "container";
  /** The caps each run gets. */
  readonly limits: RunnerLimits;
  private readonly settings: SettingsResult;
  /** The image's ID when the check passed: every run starts that image, not whatever the tag names later. */
  private imageId: string | null = null;
  private probed: { readonly at: number; readonly answer: ContainerRunnerAvailability } | null = null;
  private probing: Promise<ContainerRunnerAvailability> | null = null;

  /** Takes the host's options; options it can't use become the reason `availability()` gives. */
  constructor(options: ContainerScriptRunnerOptions = {}) {
    this.limits = options.limits ?? RUNNER_CONTRACT;
    this.settings = settingsFrom(options, this.limits);
  }

  /** Whether scripts can run here, tried once (and again after `recheckAfterMs` when it failed). */
  availability(): Promise<ContainerRunnerAvailability> {
    if (!this.settings.ok) return Promise.resolve({ ok: false, reason: this.settings.reason });
    const { image, recheckAfterMs } = this.settings.settings;
    const cached = this.probed;
    if (cached && (cached.answer.ok || Date.now() - cached.at < recheckAfterMs)) return Promise.resolve(cached.answer);
    this.probing ??= this.probe(this.settings.settings)
      .then((answer) => {
        this.probed = { at: Date.now(), answer };
        if (!answer.ok) console.error("[script-runner] scripts are off: the script container can't be used", { image, reason: answer.reason });
        // stderr: a tool server on stdio uses stdout for its protocol.
        else console.error(`[script-runner] the script container (${image}, ${this.imageId}) is sealed; scripts run in it`);
        return answer;
      })
      .finally(() => {
        this.probing = null;
      });
    return this.probing;
  }

  private async probe(settings: RunnerSettings): Promise<ContainerRunnerAvailability> {
    this.imageId = null;
    const inspected = await this.cliOutput(settings.cli, ["image", "inspect", "--format", "{{.Id}}", settings.image]);
    if (!inspected.ok) return { ok: false, reason: containerStartWords(settings.cli, settings.image, inspected.message) };
    const id = inspected.out.trim().split("\n")[0] ?? "";
    if (!/^(sha256:)?[0-9a-f]{12,}$/.test(id)) return { ok: false, reason: containerStartWords(settings.cli, settings.image, `the image's ID is ${JSON.stringify(id.slice(0, 80))}`) };
    const request = this.writeRequest(settings, () => "{}");
    if (!request.ok) return { ok: false, reason: request.reason };
    try {
      const answer = await this.container(settings, id, request.file, ["-e", CONTAINER_PROBE_SOURCE], PROBE_WAIT_MS);
      if (answer.kind !== "line") return { ok: false, reason: containerStartWords(settings.cli, settings.image, answer.message) };
      let parsed: unknown;
      try {
        parsed = JSON.parse(answer.line);
      } catch (err) {
        console.error("[script-runner] the script container's check printed something that isn't JSON", { err });
        return { ok: false, reason: "the script container's check printed something unexpected" };
      }
      const report = CONTAINER_PROBE_REPORT_SCHEMA.safeParse(parsed);
      if (!report.success) return { ok: false, reason: "the script container's check printed something unexpected" };
      const problem = containerProbeProblem(report.data, process.getuid?.() ?? null, { pids: settings.pidsLimit, memoryMb: containerMemoryMb(this.limits) });
      if (problem) return { ok: false, reason: problem };
      this.imageId = id;
      return { ok: true };
    } finally {
      this.removeRequest(request.folder);
    }
  }

  /**
   * Writes one run's request in a folder of its own inside the work folder:
   * this account's alone (0700, whatever the work folder's mode), made fresh
   * for each run, so a temporary-folder cleaner can't take it away between
   * runs. The file is readable by others (0644) because the container's
   * user, 65534, reads it through its own mount, which doesn't pass through
   * the folder.
   */
  private writeRequest(settings: RunnerSettings, serialize: () => string): RequestFile {
    let content: string;
    try {
      content = serialize();
    } catch (caught) {
      return { ok: false, reason: `the script's request can't be written as JSON (${THROWN_WORDS.safeParse(caught).data ?? UNREADABLE_THROW})` };
    }
    let folder: string | null = null;
    try {
      mkdirSync(settings.workBase, { recursive: true });
      folder = realpathSync(mkdtempSync(join(settings.workBase, "mutinybim-script-")));
      const file = join(folder, "request.json");
      if (MOUNT_UNSAFE.test(file)) {
        this.removeRequest(folder);
        return { ok: false, reason: `the script's request can't be mounted from ${folder}: the container engine reads a comma, a quote or a line break in that path as its own; use a work folder whose path has none` };
      }
      writeFileSync(file, content, { mode: 0o644 });
      // The mode given to writeFileSync passes through the umask; a host with umask 077 would leave the file unreadable to the container.
      chmodSync(file, 0o644);
      return { ok: true, folder, file };
    } catch (caught) {
      if (folder) this.removeRequest(folder);
      return { ok: false, reason: `the script's request couldn't be written to the work folder ${settings.workBase} (${THROWN_WORDS.safeParse(caught).data ?? UNREADABLE_THROW})` };
    }
  }

  private removeRequest(folder: string): void {
    try {
      rmSync(folder, { recursive: true, force: true });
    } catch (err) {
      console.error("[script-runner] a request folder couldn't be removed", { folder, err });
    }
  }

  /** Runs the container command once and collects what it prints (a short command: `image inspect`). */
  private cliOutput(cli: string, args: readonly string[]): Promise<{ readonly ok: true; readonly out: string } | { readonly ok: false; readonly message: string }> {
    return new Promise((resolve) => {
      const started = startCommand(cli, args, ["ignore", "pipe", "pipe"]);
      if (!started.ok) return resolve({ ok: false, message: started.message });
      const { child } = started;
      let out = "";
      let err = "";
      const timer = setTimeout(() => child.kill("SIGKILL"), PROBE_WAIT_MS);
      // First, and stdio only when it exists: a spawn that fails (no such command, out of file descriptors) has none, and reports here.
      child.on("error", (e) => {
        clearTimeout(timer);
        resolve({ ok: false, message: e.message });
      });
      child.stdout?.setEncoding("utf8");
      child.stdout?.on("data", (chunk: string) => {
        if (out.length < 4096) out += chunk;
      });
      child.stderr?.setEncoding("utf8");
      child.stderr?.on("data", (chunk: string) => {
        if (err.length < 4096) err += chunk;
      });
      child.on("close", (code, signal) => {
        clearTimeout(timer);
        resolve(code === 0 ? { ok: true, out } : { ok: false, message: `${basename(cli)} ${args.slice(0, 2).join(" ")} exited ${code ?? signal}${err ? `: ${err.trim().slice(0, 300)}` : ""}` });
      });
    });
  }

  /**
   * Removes a container by name, running or not (`rm -f` also takes one
   * that was created and never started). Says so when that fails for a
   * reason other than it being gone already, or takes too long; never keeps
   * the host's process alive.
   */
  private remove(cli: string, name: string): void {
    const started = startCommand(cli, ["rm", "-f", name], ["ignore", "ignore", "pipe"]);
    if (!started.ok) {
      console.error("[script-runner] a script container couldn't be removed", { name, err: started.message });
      return;
    }
    const rm = started.child;
    let err = "";
    const timer = setTimeout(() => {
      rm.kill("SIGKILL");
      console.error("[script-runner] a script container couldn't be removed in time", { name, waitedMs: REMOVE_WAIT_MS });
    }, REMOVE_WAIT_MS).unref();
    rm.on("error", (e) => {
      clearTimeout(timer);
      console.error("[script-runner] a script container couldn't be removed", { name, err: e.message });
    });
    rm.unref();
    // The pipe holds the host's process open as well as the process does.
    if (rm.stderr instanceof Socket) rm.stderr.unref();
    rm.stderr?.setEncoding("utf8");
    rm.stderr?.on("data", (chunk: string) => {
      if (err.length < 1024) err += chunk;
    });
    rm.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0 && !ALREADY_GONE.test(err)) console.error("[script-runner] a script container couldn't be removed", { name, code, err: err.trim().slice(0, 300) });
    });
  }

  /** Runs node in a fresh container with these arguments; the first line it prints, or why there wasn't one. */
  private container(settings: RunnerSettings, image: string, requestFile: string, nodeArgs: readonly string[], waitMs: number, limits = this.limits): Promise<Answer> {
    const name = `mutinybim-script-${randomUUID()}`;
    const args = [...containerArgs({ image, requestFile, name, limits, pidsLimit: settings.pidsLimit }), ...nodeArgs];
    // The supervisor prints one line; anything much bigger is not a result.
    const maxAnswer = limits.outputBytes + 64 * 1024;
    return new Promise((resolve) => {
      // The container command's own environment (DOCKER_HOST, its config); the container gets none of it.
      const started = startCommand(settings.cli, args, ["ignore", "pipe", "pipe"]);
      if (!started.ok) return resolve({ kind: "none", message: started.message, code: null });
      const { child } = started;
      let out = "";
      let err = "";
      let settled = false;
      let answered = false;
      let closed = false;
      let halted = false;
      let grace: ReturnType<typeof setTimeout> | undefined;
      const halt = () => {
        halted = true;
        child.kill("SIGKILL");
        // Killing the command leaves its container running; remove it by name.
        this.remove(settings.cli, name);
      };
      const done = (answer: Answer) => {
        if (settled) return;
        settled = true;
        answered = answer.kind === "line";
        clearTimeout(timer);
        if (!closed) {
          // An answer: the container ends on its own; remove it if it hasn't shortly after. No answer: remove it now.
          if (answered) grace = setTimeout(halt, EXIT_GRACE_MS).unref();
          else halt();
        }
        resolve(answer);
      };
      const timer = setTimeout(() => done({ kind: "none", message: `no answer within ${Math.round(waitMs / 1000)} s`, code: null }), waitMs);
      // First, and stdio only when it exists: a spawn that fails (no such command, out of file descriptors) has none, and reports here.
      child.on("error", (e) => {
        closed = true;
        done({ kind: "none", message: e.message, code: null });
      });
      child.stdout?.setEncoding("utf8");
      child.stdout?.on("data", (chunk: string) => {
        if (settled) return;
        out += chunk;
        if (out.length > maxAnswer) return done({ kind: "none", message: "the answer was too large", code: null });
        const nl = out.indexOf("\n");
        if (nl >= 0) done({ kind: "line", line: out.slice(0, nl) });
      });
      child.stderr?.setEncoding("utf8");
      child.stderr?.on("data", (chunk: string) => {
        if (err.length < 4096) err += chunk.slice(0, 4096 - err.length);
      });
      child.on("close", (code, signal) => {
        closed = true;
        clearTimeout(grace);
        // The command ended oddly after the answer (killed from outside, or the daemon failed): it may have left its container running.
        if (answered && !halted && code !== 0) this.remove(settings.cli, name);
        done({ kind: "none", message: `the script container exited ${code ?? signal}${err ? `: ${err.trim().slice(0, 300)}` : ""}`, code });
      });
    });
  }

  /** Runs one script in a fresh container; refused in words when the container isn't sealed. */
  run(request: ScriptRunRequest): Promise<ScriptRunResult> {
    return this.runJob(request);
  }

  discover(request: DiscoveryRequest): Promise<ScriptRunResult> {
    return this.runJob(request);
  }

  private async runJob(request: ScriptRunRequest | DiscoveryRequest): Promise<ScriptRunResult> {
    const started = performance.now();
    const ms = () => Math.round(performance.now() - started);
    const ready = await this.availability();
    if (!ready.ok) return { ok: false, code: "runner_error", message: ready.reason, ms: ms() };
    if (!this.settings.ok || !this.imageId) return { ok: false, code: "runner_error", message: "the script container hasn't been checked", ms: ms() };
    const { settings } = this.settings;
    const imageId = this.imageId;
    // The check this run went by: a late failure resets only that one, never a newer check another run has made since.
    const checked = this.probed;
    const file = requestFileFor(request, this.limits);
    const written = this.writeRequest(settings, () => JSON.stringify(file));
    if (!written.ok) return { ok: false, code: "runner_error", message: written.reason, ms: ms() };
    try {
      const answer = await this.container(settings, imageId, written.file, [`${CONTAINER_RUNNER_DIR}/${SCRIPT_RUNNER_FILE}`, CONTAINER_REQUEST], file.limits.wallMs + START_ALLOWANCE_MS, file.limits);
      if (answer.kind !== "line") {
        // 137: the supervisor was killed (128 + SIGKILL). Most often the kernel, for the container's memory cap; `docker kill` and a daemon restart
        // exit the same way, and telling them apart would take another call to the daemon.
        if (answer.code === 137) return { ok: false, code: "cap_memory", message: "the script container was killed, most often because the script used more memory than it allows", ms: ms() };
        // 125: the container command itself failed. The image checked was removed (a rebuild, then a prune): check the tag again before the next run,
        // unless another run has already checked a newer one.
        if (answer.code === 125 && NO_IMAGE.test(answer.message)) {
          const current = this.probed === checked;
          if (current) {
            this.probed = null;
            this.imageId = null;
          }
          const next = current ? `the image ${settings.image} is checked again before the next run` : "the image has been checked again since, and the next run uses that one";
          return { ok: false, code: "runner_error", message: `the script runner image this run started (${imageId}) is gone; ${next}`, ms: ms() };
        }
        return { ok: false, code: "runner_error", message: answer.message, ms: ms() };
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(answer.line);
      } catch (err) {
        console.error("[script-runner] the script container printed something that isn't JSON", { err });
        return { ok: false, code: "runner_error", message: "the script container's answer isn't a run result", ms: ms() };
      }
      const line = RUNNER_RESULT_SCHEMA.safeParse(parsed);
      if (!line.success) return { ok: false, code: "runner_error", message: "the script container's answer isn't a run result", ms: ms() };
      // The supervisor reports its child's out-of-memory kill as an exit by SIGKILL.
      if (!line.data.ok && line.data.code === "runner_error" && /exited SIGKILL/.test(line.data.message)) return { ok: false, code: "cap_memory", message: "the script used more memory than this container allows", ms: line.data.ms };
      if ("discover" in request) return toDiscoveryResult(line.data);
      return toScriptRunResult(line.data, ms, modelStatePackSet(sliceAsModel(request.slice)));
    } finally {
      this.removeRequest(written.folder);
    }
  }
}
