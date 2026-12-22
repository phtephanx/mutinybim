/**
 * @jest-environment node
 *
 * The sealed container runner without Docker: every flag that seals the
 * container (no network, read-only, no /dev/shm, nobody, no capabilities, an
 * empty environment, no log, the caps), the check that refuses a container
 * that isn't sealed, and how a run's answer becomes a result, through a
 * stand-in for the docker command. The real container runs in
 * container-sealed.test.ts.
 */
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DEFAULT_SETTINGS } from "@permitzip/bim-kernel";
import { DISCOVERY_CAPS, RUNNER_CONTRACT, SLICE_FORMAT, type ModelSlice } from "@permitzip/bim-script";
import { CONTAINER_PROBE_REPORT_SCHEMA, ContainerScriptRunner, containerArgs, containerMemoryMb, containerProbeProblem, containerStartWords, type ContainerProbeReport } from "@permitzip/bim-script-runner/container";

const EMPTY: ModelSlice = { format: SLICE_FORMAT, version: 1, modelId: "none", revision: 0, reads: {}, selection: [], elements: {}, connections: [], settings: DEFAULT_SETTINGS, features: [] };
const CAPS = { pids: 64, memoryMb: containerMemoryMb(RUNNER_CONTRACT) };
const SEALED: ContainerProbeReport = { interfaces: [], uid: 65534, env: [], wrote: [], mountTable: true, writableMounts: [], reached: false, runner: true, request: true, capEff: "0000000000000000", noNewPrivs: true, seccomp: "2", pidsMax: "64", memoryMax: String(CAPS.memoryMb * 1024 * 1024) };
const REQUEST = { source: "", scriptHash: "sha256:container-test", values: {}, slice: EMPTY };
const IMAGE_ID = `sha256:${"ab".repeat(32)}`;

/** The value after each occurrence of a flag. */
const after = (args: readonly string[], flag: string) => args.flatMap((a, i) => (a === flag ? [args[i + 1]] : []));

describe("container-runner", () => {
  it("seals the container: no network, read-only, nobody, no capabilities, an empty environment, the caps", () => {
    const args = containerArgs({ image: "mutinybim-script-runner", requestFile: "/work/run-1/request.json", name: "mutinybim-script-1", limits: RUNNER_CONTRACT });
    expect(args.slice(0, 2)).toEqual(["run", "--rm"]);
    expect(after(args, "--network")).toEqual(["none"]);
    expect(args).toContain("--read-only");
    expect(after(args, "--cap-drop")).toEqual(["ALL"]);
    expect(args).not.toContain("--cap-add");
    expect(after(args, "--security-opt")).toEqual(["no-new-privileges"]);
    expect(after(args, "--user")).toEqual(["65534:65534"]);
    expect(args).not.toContain("--privileged");
    // Only this machine's build runs, never one pulled from a registry.
    expect(after(args, "--pull")).toEqual(["never"]);
    // The one writable place, in memory, small and not executable; no /dev/shm.
    expect(after(args, "--tmpfs")).toEqual(["/tmp:rw,noexec,nosuid,nodev,size=16m"]);
    expect(after(args, "--ipc")).toEqual(["none"]);
    // The container's own cgroup files, where the check reads its caps.
    expect(after(args, "--cgroupns")).toEqual(["private"]);
    // The one mount: the request, read-only, and an error (not a new folder) when it is missing.
    expect(after(args, "--mount")).toEqual(["type=bind,source=/work/run-1/request.json,target=/request.json,readonly"]);
    expect(args).not.toContain("-v");
    expect(args).not.toContain("--volume");
    // The daemon keeps no copy of the person's output.
    expect(after(args, "--log-driver")).toEqual(["none"]);
    // Nothing of the host's environment: no -e, no --env-file, and node starts under env -i.
    expect(args.filter((a) => a === "-e" || a.startsWith("--env"))).toEqual([]);
    expect(after(args, "--entrypoint")).toEqual(["/usr/bin/env"]);
    expect(args.slice(-3)).toEqual(["mutinybim-script-runner", "-i", "/usr/local/bin/node"]);
    // The caps: memory for the whole container (no swap), processes, CPU seconds, open files, no core dumps.
    expect(after(args, "--memory")).toEqual(["1536m"]);
    expect(after(args, "--memory-swap")).toEqual(["1536m"]);
    expect(after(args, "--pids-limit")).toEqual(["64"]);
    expect(after(args, "--ulimit")).toEqual(["cpu=45:45", "nofile=256:256", "core=0:0"]);
    expect(after(args, "--name")).toEqual(["mutinybim-script-1"]);
  });

  it("sizes the container to the run's own limits", () => {
    const limits = { memoryMb: 256, wallMs: 5_000, outputBytes: 64 * 1024 };
    expect(containerMemoryMb(limits)).toBe(768);
    const args = containerArgs({ image: "img", requestFile: "/r.json", name: "n", limits, pidsLimit: 32 });
    expect(after(args, "--memory")).toEqual(["768m"]);
    expect(after(args, "--pids-limit")).toEqual(["32"]);
    expect(after(args, "--ulimit")[0]).toBe("cpu=20:20");
  });

  it("refuses options it can't use, in words, without starting anything", async () => {
    expect(await new ContainerScriptRunner({ pidsLimit: -1 }).availability()).toEqual({ ok: false, reason: "the script container's process cap must be a whole number from 1 to 4096 (it is -1)" });
    expect(await new ContainerScriptRunner({ pidsLimit: 1.5 }).availability()).toMatchObject({ ok: false, reason: expect.stringContaining("process cap") });
    expect(await new ContainerScriptRunner({ recheckAfterMs: -1 }).availability()).toMatchObject({ ok: false, reason: expect.stringContaining("checked again") });
    expect(await new ContainerScriptRunner({ pidsLimit: 0 }).run(REQUEST)).toMatchObject({ ok: false, code: "runner_error", message: expect.stringContaining("process cap") });
    expect(await new ContainerScriptRunner({ cliPath: "" }).availability()).toEqual({ ok: false, reason: "the container command is empty: give cliPath as docker, podman or a full path" });
    expect(await new ContainerScriptRunner({ image: " " }).availability()).toMatchObject({ ok: false, reason: expect.stringContaining("image's name is empty") });
    expect(await new ContainerScriptRunner({ limits: { ...RUNNER_CONTRACT, memoryMb: 4096 } }).availability()).toEqual({ ok: false, reason: "the run's limits must be above 0 and no larger than the kit's contract (memoryMb 4096, at most 1024)" });
  });

  it("refuses a container that isn't sealed, and says why in words", () => {
    expect(containerProbeProblem(SEALED, 1000, CAPS)).toBeNull();
    expect(containerProbeProblem(SEALED, null, CAPS)).toBeNull();
    expect(containerProbeProblem({ ...SEALED, reached: true }, 1000, CAPS)).toBe("the script container reached the internet");
    expect(containerProbeProblem({ ...SEALED, interfaces: ["eth0"] }, 1000, CAPS)).toBe("the script container has a network (eth0)");
    expect(containerProbeProblem({ ...SEALED, mountTable: false }, 1000, CAPS)).toContain("couldn't read its mount table");
    expect(containerProbeProblem({ ...SEALED, writableMounts: ["/", "/dev/shm"] }, 1000, CAPS)).toBe("the script container has writable mounts (/, /dev/shm)");
    expect(containerProbeProblem({ ...SEALED, wrote: ["/var/tmp"] }, 1000, CAPS)).toBe("the script container could write to /var/tmp");
    expect(containerProbeProblem({ ...SEALED, env: ["PATH", "HOSTNAME"] }, 1000, CAPS)).toBe("the script container sees settings (PATH, HOSTNAME)");
    expect(containerProbeProblem({ ...SEALED, uid: 0 }, 1000, CAPS)).toBe("the script container runs as a real user (uid 0)");
    expect(containerProbeProblem({ ...SEALED, uid: 1000 }, 1000, CAPS)).toBe("the script container runs as a real user (uid 1000)");
    expect(containerProbeProblem({ ...SEALED, capEff: "00000000a80425fb" }, 1000, CAPS)).toContain("keeps Linux capabilities");
    expect(containerProbeProblem({ ...SEALED, noNewPrivs: false }, 1000, CAPS)).toContain("no-new-privileges");
    expect(containerProbeProblem({ ...SEALED, seccomp: "0" }, 1000, CAPS)).toBe("the script container has no system-call filter (seccomp 0; give the container engine a seccomp profile, and don't run it with seccomp=unconfined)");
    expect(containerProbeProblem({ ...SEALED, seccomp: "" }, 1000, CAPS)).toContain("seccomp not reported");
    expect(containerProbeProblem({ ...SEALED, seccomp: "1" }, 1000, CAPS)).toBeNull();
    expect(containerProbeProblem({ ...SEALED, pidsMax: "max" }, 1000, CAPS)).toBe("the script container has no process cap of 64 (the kernel says max)");
    expect(containerProbeProblem({ ...SEALED, pidsMax: "38150" }, 1000, CAPS)).toContain("no process cap");
    expect(containerProbeProblem({ ...SEALED, memoryMax: "" }, 1000, CAPS)).toBe("the script container has no memory cap of 1536 MB (the kernel says nothing)");
    expect(containerProbeProblem({ ...SEALED, memoryMax: "max" }, 1000, CAPS)).toContain("no memory cap");
    expect(containerProbeProblem({ ...SEALED, runner: false }, 1000, CAPS)).toContain("can't see the runner");
    expect(containerProbeProblem({ ...SEALED, request: false }, 1000, CAPS)).toContain("can't read its request file");
  });

  it("reads the check's line only when it has every field, of the right kind", () => {
    expect(CONTAINER_PROBE_REPORT_SCHEMA.safeParse(SEALED).success).toBe(true);
    expect(CONTAINER_PROBE_REPORT_SCHEMA.safeParse({ ...SEALED, wrote: false }).success).toBe(false);
    expect(CONTAINER_PROBE_REPORT_SCHEMA.safeParse({ ...SEALED, pidsMax: 64 }).success).toBe(false);
    expect(CONTAINER_PROBE_REPORT_SCHEMA.safeParse(Object.fromEntries(Object.entries(SEALED).filter(([field]) => field !== "mountTable"))).success).toBe(false);
    expect(CONTAINER_PROBE_REPORT_SCHEMA.safeParse(null).success).toBe(false);
  });

  it("says what to do when the container can't start", () => {
    expect(containerStartWords("docker", "img", "spawn docker ENOENT")).toContain("docker isn't installed");
    expect(containerStartWords("docker", "img", "the script container exited 125: Unable to find image 'img:latest' locally")).toContain("docker build -f packages/bim-script-runner/Dockerfile -t img .");
    expect(containerStartWords("/usr/bin/podman", "img", "podman image inspect exited 125: Error: img: image not known")).toContain("podman build -f packages/bim-script-runner/Dockerfile -t img .");
    expect(containerStartWords("docker", "img", "the script container exited 1: permission denied while trying to connect to the docker API at unix:///var/run/docker.sock")).toContain("can't reach its daemon");
    expect(containerStartWords("podman", "img", "the script container exited 3: something else")).toBe("the script container didn't start (the script container exited 3: something else)");
  });

  (process.platform === "win32" ? describe.skip : describe)("through a stand-in for docker", () => {
    let dir = "";
    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), "container-runner-"));
    });
    afterEach(() => {
      rmSync(dir, { recursive: true, force: true });
    });

    /** A docker command that gives the image's ID, answers the check with `probe` and a run with `run` (shell). Every call is logged. */
    function fakeCli(run: string, probe = JSON.stringify(SEALED)): string {
      const file = join(dir, "docker");
      const log = join(dir, "calls.log");
      writeFileSync(file, [
        "#!/bin/sh",
        `echo "$1" >> '${log}'`,
        'if [ "$1" = rm ]; then exit 0; fi',
        `if [ "$1" = image ]; then cat '${join(dir, "image-id")}' 2>/dev/null || echo '${IMAGE_ID}'; exit 0; fi`,
        `printf '%s\\n' "$@" > '${join(dir, "last-args")}'`,
        `for a in "$@"; do if [ "$a" = -e ]; then printf '%s\\n' '${probe}'; exit 0; fi; done`,
        run,
        "",
      ].join("\n"));
      chmodSync(file, 0o755);
      return file;
    }
    /** The shell words for the request file's path, read from the --mount argument. */
    const MOUNTED = `"$(printf '%s\\n' "$@" | sed -n 's/^type=bind,source=\\([^,]*\\),.*/\\1/p')"`;
    const calls = () => (existsSync(join(dir, "calls.log")) ? readFileSync(join(dir, "calls.log"), "utf8").trim().split("\n") : []);
    /** Waits for a file the stand-in writes, and says so when it never comes. */
    const waitForFile = async (name: string) => {
      const until = Date.now() + 10_000;
      while (!existsSync(join(dir, name))) {
        if (Date.now() > until) throw new Error(`the stand-in for docker never wrote ${name}`);
        await new Promise((r) => setTimeout(r, 20));
      }
    };
    const waitForRemove = async () => {
      for (let i = 0; i < 160 && !calls().includes("rm"); i++) await new Promise((r) => setTimeout(r, 50));
    };

    it("mounts only the discovery job with lookup limits and accepts a JSON page", async () => {
      const output = JSON.stringify({ result: 1 });
      const line = JSON.stringify({ ok: true, output, bytes: output.length, ms: 3 });
      const runner = new ContainerScriptRunner({ cliPath: fakeCli(`cat ${MOUNTED} > '${join(dir, "seen.json")}'; printf '%s\\n' '${line}'`), workDir: join(dir, "work") });
      const run = { discover: "k => 1", offset: 0, addOns: [] };
      expect(await runner.discover(run)).toEqual(JSON.parse(line));
      expect(JSON.parse(readFileSync(join(dir, "seen.json"), "utf8"))).toEqual({ v: 1, limits: DISCOVERY_CAPS, run });
      expect(calls()).toEqual(["image", "run", "run"]);
    });

    it("a killed container is most often the memory cap, and says it was killed", async () => {
      const runner = new ContainerScriptRunner({ cliPath: fakeCli("exit 137"), workDir: join(dir, "work") });
      expect(await runner.run(REQUEST)).toMatchObject({ ok: false, code: "cap_memory", message: "the script container was killed, most often because the script used more memory than it allows" });
    });

    it("a script process the kernel killed inside the container is the memory cap", async () => {
      const line = JSON.stringify({ ok: false, code: "runner_error", message: "the script process exited SIGKILL before answering", ms: 40 });
      const runner = new ContainerScriptRunner({ cliPath: fakeCli(`printf '%s\\n' '${line}'`), workDir: join(dir, "work") });
      expect(await runner.run(REQUEST)).toEqual({ ok: false, code: "cap_memory", message: "the script used more memory than this container allows", ms: 40 });
    });

    it("runs the image it checked by ID, passes a script's own error through, and leaves nothing in the work folder", async () => {
      const line = JSON.stringify({ ok: false, code: "script_error", message: "Line 3: the duct has no size", ms: 12 });
      const runner = new ContainerScriptRunner({ cliPath: fakeCli(`cat ${MOUNTED} > '${join(dir, "seen.json")}'; printf '%s\\n' '${line}'`), workDir: join(dir, "work") });
      expect(await runner.run(REQUEST)).toEqual({ ok: false, code: "script_error", message: "Line 3: the duct has no size", ms: 12 });
      const seen: unknown = JSON.parse(readFileSync(join(dir, "seen.json"), "utf8"));
      expect(seen).toMatchObject({ v: 1, limits: RUNNER_CONTRACT, run: { scriptHash: "sha256:container-test" } });
      expect(readFileSync(join(dir, "last-args"), "utf8").split("\n")).toContain(IMAGE_ID);
      expect(calls()).toEqual(["image", "run", "run"]);
      expect(readdirSync(join(dir, "work"))).toEqual([]);
    });

    it("says the container is sealed on stderr, never stdout, where a tool server on stdio speaks its protocol", async () => {
      const log = jest.spyOn(console, "log").mockImplementation(() => {});
      const error = jest.spyOn(console, "error").mockImplementation(() => {});
      try {
        expect(await new ContainerScriptRunner({ cliPath: fakeCli("exit 0"), workDir: join(dir, "work") }).availability()).toEqual({ ok: true });
        expect(log).not.toHaveBeenCalled();
        expect(error).toHaveBeenCalledWith(expect.stringContaining("is sealed; scripts run in it"));
      } finally {
        log.mockRestore();
        error.mockRestore();
      }
    });

    it("keeps each request in a folder of its own, even when the work folder is open to others", async () => {
      const work = join(dir, "shared");
      mkdirSync(work, { mode: 0o755 });
      chmodSync(work, 0o755);
      const runner = new ContainerScriptRunner({ cliPath: fakeCli(`printf '%s\\n' ${MOUNTED} > '${join(dir, "mounted")}'; ls -ld "$(dirname ${MOUNTED})" > '${join(dir, "mode")}'; echo nope`), workDir: work });
      await runner.run(REQUEST);
      const folder = dirname(readFileSync(join(dir, "mounted"), "utf8").trim());
      // The runner mounts the resolved path (the system's temporary folder is a symlink on macOS).
      expect(folder.startsWith(`${realpathSync(work)}/mutinybim-script-`)).toBe(true);
      expect(readFileSync(join(dir, "mode"), "utf8")).toMatch(/^drwx------/);
      expect(statSync(work).mode & 0o777).toBe(0o755);
      expect(existsSync(folder)).toBe(false);
    });

    it("keeps working after a temporary-folder cleaner empties the work folder", async () => {
      const line = JSON.stringify({ ok: false, code: "script_error", message: "Line 1: no", ms: 3 });
      const work = join(dir, "work");
      const runner = new ContainerScriptRunner({ cliPath: fakeCli(`printf '%s\\n' '${line}'`), workDir: work });
      expect(await runner.run(REQUEST)).toMatchObject({ code: "script_error" });
      rmSync(work, { recursive: true, force: true });
      expect(await runner.run(REQUEST)).toMatchObject({ code: "script_error" });
    });

    it("a work folder that can't be written is a reason in words, not a crash", async () => {
      writeFileSync(join(dir, "file"), "");
      const runner = new ContainerScriptRunner({ cliPath: fakeCli("exit 0"), workDir: join(dir, "file", "work") });
      expect(await runner.availability()).toEqual({ ok: false, reason: expect.stringContaining(`couldn't be written to the work folder ${join(dir, "file", "work")} (ENOTDIR: not a directory`) });
      expect(await runner.run(REQUEST)).toMatchObject({ ok: false, code: "runner_error", message: expect.stringContaining("ENOTDIR") });
    });

    it("a work folder whose path --mount can't hold is refused in words", async () => {
      const runner = new ContainerScriptRunner({ cliPath: fakeCli("exit 0"), workDir: join(dir, "runs,readonly=false") });
      expect(await runner.availability()).toEqual({ ok: false, reason: expect.stringContaining("reads a comma, a quote or a line break in that path as its own") });
      expect(calls()).toEqual(["image"]);
    });

    it("an answer that isn't a run result is the runner's error", async () => {
      const runner = new ContainerScriptRunner({ cliPath: fakeCli("echo hello"), workDir: join(dir, "work") });
      expect(await runner.run(REQUEST)).toMatchObject({ ok: false, code: "runner_error", message: "the script container's answer isn't a run result" });
    });

    it("an answer past the output cap is cut off and the container removed", async () => {
      const runner = new ContainerScriptRunner({ cliPath: fakeCli("head -c 200000 /dev/zero | tr '\\0' x; exec sleep 5", JSON.stringify({ ...SEALED, memoryMax: String(768 * 1024 * 1024) })), workDir: join(dir, "work"), limits: { memoryMb: 256, wallMs: 5_000, outputBytes: 1024 } });
      expect(await runner.run(REQUEST)).toMatchObject({ ok: false, code: "runner_error", message: "the answer was too large" });
      await waitForRemove();
      expect(calls()).toContain("rm");
    });

    it("a container that answers and then doesn't exit is removed a few seconds later", async () => {
      const line = JSON.stringify({ ok: false, code: "script_error", message: "Line 1: no", ms: 3 });
      const runner = new ContainerScriptRunner({ cliPath: fakeCli(`printf '%s\\n' '${line}'; exec sleep 30`), workDir: join(dir, "work") });
      expect(await runner.run(REQUEST)).toMatchObject({ ok: false, code: "script_error" });
      expect(calls()).not.toContain("rm");
      await waitForRemove();
      // Once: stopping the command after the grace doesn't count as it failing on its own.
      await new Promise((r) => setTimeout(r, 500));
      expect(calls().filter((call) => call === "rm")).toEqual(["rm"]);
    }, 20_000);

    it("a container command that fails after the answer may have left its container running, so it is removed", async () => {
      const line = JSON.stringify({ ok: false, code: "script_error", message: "Line 1: no", ms: 3 });
      const runner = new ContainerScriptRunner({ cliPath: fakeCli(`printf '%s\\n' '${line}'; sleep 0.2; exit 1`), workDir: join(dir, "work") });
      expect(await runner.run(REQUEST)).toMatchObject({ ok: false, code: "script_error" });
      await waitForRemove();
      expect(calls()).toContain("rm");
    });

    it("a request that can't be written as JSON is the runner's error, not a rejected run", async () => {
      const settings = Object.assign({}, DEFAULT_SETTINGS, {
        toJSON: () => {
          throw new Error("this value can't be written");
        },
      });
      const runner = new ContainerScriptRunner({ cliPath: fakeCli("exit 0"), workDir: join(dir, "work") });
      expect(await runner.run({ ...REQUEST, slice: { ...EMPTY, settings } })).toMatchObject({ ok: false, code: "runner_error", message: "the script's request can't be written as JSON (this value can't be written)" });
      expect(calls()).toEqual(["image", "run"]);
    });

    it("a request whose serializing throws something that isn't an error still gets words", async () => {
      const settings = Object.assign({}, DEFAULT_SETTINGS, {
        toJSON: () => {
          throw Object.create(null);
        },
      });
      const runner = new ContainerScriptRunner({ cliPath: fakeCli("exit 0"), workDir: join(dir, "work") });
      expect(await runner.run({ ...REQUEST, slice: { ...EMPTY, settings } })).toMatchObject({ ok: false, code: "runner_error", message: "the script's request can't be written as JSON (something that isn't an error)" });
    });

    it("writes the request readable by the container's user whatever the host's umask", async () => {
      const before = process.umask(0o077);
      try {
        const runner = new ContainerScriptRunner({ cliPath: fakeCli(`ls -l ${MOUNTED} > '${join(dir, "mode")}'; echo nope`), workDir: join(dir, "work") });
        await runner.run(REQUEST);
      } finally {
        process.umask(before);
      }
      expect(readFileSync(join(dir, "mode"), "utf8")).toMatch(/^-rw-r--r--/);
    });

    it("an image removed since it was checked is checked again before the next run", async () => {
      const runner = new ContainerScriptRunner({ cliPath: fakeCli(`echo "Error response from daemon: No such image: ${IMAGE_ID}" >&2; exit 125`), workDir: join(dir, "work") });
      expect(await runner.run(REQUEST)).toMatchObject({ ok: false, code: "runner_error", message: expect.stringContaining("is checked again before the next run") });
      await runner.availability();
      expect(calls()).toEqual(["image", "run", "run", "image", "run"]);
    });

    it.each([
      ["a rebuilt image", `sha256:${"cd".repeat(32)}`],
      ["the same image, restored", IMAGE_ID],
    ])("a run that fails late on the old image doesn't throw away a newer check (%s)", async (_case, newId) => {
      // The first run says it started, then holds until the test writes "finish" (about 15 s at most); both say the old image is gone.
      const held = `if [ ! -e '${join(dir, "started")}' ]; then : > '${join(dir, "started")}'; n=0; until [ -e '${join(dir, "finish")}' ]; do n=$((n+1)); if [ $n -gt 300 ]; then echo "never told to finish" >&2; exit 1; fi; sleep 0.05; done; fi`;
      const runner = new ContainerScriptRunner({ cliPath: fakeCli(`${held}; echo "Error response from daemon: No such image: ${IMAGE_ID}" >&2; exit 125`), workDir: join(dir, "work") });
      expect(await runner.availability()).toEqual({ ok: true });
      const late = runner.run(REQUEST);
      try {
        // Only once the late run holds the old image does the other one start, so which is which never depends on timing.
        await waitForFile("started");
        const early = runner.run(REQUEST);
        expect(await early).toMatchObject({ ok: false, code: "runner_error", message: expect.stringContaining("is gone") });
        writeFileSync(join(dir, "image-id"), `${newId}\n`);
        expect(await runner.availability()).toEqual({ ok: true });
      } finally {
        // Also when a check above fails, so the held run never outlives the test.
        writeFileSync(join(dir, "finish"), "");
        await late;
      }
      expect(await late).toMatchObject({ ok: false, code: "runner_error", message: expect.stringContaining("has been checked again since, and the next run uses that one") });
      await runner.availability();
      expect(calls().filter((call) => call === "image")).toEqual(["image", "image"]);
    });

    it("refuses every run when the container isn't sealed, and checks once", async () => {
      const runner = new ContainerScriptRunner({ cliPath: fakeCli("exit 0", JSON.stringify({ ...SEALED, env: ["PATH"] })), workDir: join(dir, "work") });
      expect(await runner.availability()).toEqual({ ok: false, reason: "the script container sees settings (PATH)" });
      expect(await runner.run(REQUEST)).toMatchObject({ ok: false, code: "runner_error", message: "the script container sees settings (PATH)" });
      expect(calls()).toEqual(["image", "run"]);
    });

    it("a failed check stands for recheckAfterMs, then the container is tried again", async () => {
      const waits = new ContainerScriptRunner({ cliPath: fakeCli("exit 0", "not json"), workDir: join(dir, "work"), recheckAfterMs: 60_000 });
      expect(await waits.availability()).toEqual({ ok: false, reason: "the script container's check printed something unexpected" });
      await waits.availability();
      expect(calls()).toEqual(["image", "run"]);
      const retries = new ContainerScriptRunner({ cliPath: fakeCli("exit 0", "not json"), workDir: join(dir, "work"), recheckAfterMs: 0 });
      await retries.availability();
      await retries.availability();
      expect(calls()).toEqual(["image", "run", "image", "run", "image", "run"]);
    });

    it("an image that isn't built says how to build it", async () => {
      const cli = join(dir, "docker");
      writeFileSync(cli, "#!/bin/sh\necho \"Error response from daemon: No such image: mutinybim-script-runner\" >&2\nexit 1\n");
      chmodSync(cli, 0o755);
      const runner = new ContainerScriptRunner({ cliPath: cli, workDir: join(dir, "work") });
      expect(await runner.availability()).toEqual({ ok: false, reason: expect.stringContaining("docker build -f packages/bim-script-runner/Dockerfile -t mutinybim-script-runner .") });
    });

    it("a container command that can't even be started is a reason in words, not a rejected promise", async () => {
      const notADirectory = join(dir, "file");
      writeFileSync(notADirectory, "");
      expect(await new ContainerScriptRunner({ cliPath: join(notADirectory, "docker"), workDir: join(dir, "work") }).availability()).toMatchObject({ ok: false, reason: expect.stringContaining("ENOTDIR") });
      const runner = new ContainerScriptRunner({ cliPath: fakeCli("exit 0"), image: "mutinybim-script-runner\u0000", workDir: join(dir, "work") });
      expect(await runner.availability()).toMatchObject({ ok: false, reason: expect.stringContaining("couldn't be started") });
      expect(await runner.run(REQUEST)).toMatchObject({ ok: false, code: "runner_error", message: expect.stringContaining("couldn't be started") });
    });

    it("no docker command says so", async () => {
      const runner = new ContainerScriptRunner({ cliPath: join(dir, "no-such-docker"), workDir: join(dir, "work") });
      expect(await runner.availability()).toEqual({ ok: false, reason: expect.stringContaining("isn't installed") });
    });
  });
});
