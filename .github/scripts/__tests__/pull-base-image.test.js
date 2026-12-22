/** @jest-environment node */
// pull-base-image.sh against a stand-in for Docker that answers each download from a list.
"use strict";
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { readRun } = require("../main-ci-report.cjs").default;

const REPO = path.join(__dirname, "../../..");
const NAME = `node:22-slim@sha256:${"a".repeat(64)}`;
const ECR = `public.ecr.aws/docker/library/${NAME}`;
const HUB = `docker.io/library/${NAME}`;
// What Docker 28 and 29 print.
const LIMITED = "Error response from daemon: toomanyrequests: Rate exceeded";
const LIMITED_29 = "Error response from daemon: error from registry: failed to resolve reference: unexpected status from GET request to https://public.ecr.aws/v2/x: 429 Too Many Requests";
const LIMITED_29_SHORT = "Error response from daemon: error from registry: Rate exceeded";
const DATA_LIMIT = "Error response from daemon: error from registry: Data limit exceeded";
const DOWN = 'Error response from daemon: Get "https://registry-1.docker.io/v2/": dial tcp 127.0.0.1:443: connect: connection refused';
const MISSING = `Error response from daemon: manifest for ${HUB} not found: manifest unknown: manifest unknown`;

/** Runs the script inside ci-report.cjs, as CI does. `answers`: one per download, "ok" or an error. The last one repeats. */
function download(answers, dockerfile = `FROM ${ECR} AS build\nRUN true\nFROM ${ECR}\n`) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pull-base-image-"));
  try {
    const file = (name, text, mode) => fs.writeFileSync(path.join(dir, name), text, { mode });
    file("Dockerfile", dockerfile);
    file("calls", "");
    file("waits", "");
    answers.forEach((a, i) => file(`answer-${i + 1}`, a));
    file("docker", `#!/usr/bin/env bash
cd "${dir}"; echo "\${@: -1}" >> calls
n=$(grep -c . calls); [ "$n" -le ${answers.length} ] || n=${answers.length}
[ "$(cat "answer-$n")" = hang ] && exit 124
[ "$(cat "answer-$n")" = ok ] || { cat "answer-$n" >&2; exit 1; }
`, 0o755);
    file("sleep", `#!/bin/sh\necho "$1" >> "${dir}/waits"\n`, 0o755);
    file("timeout", '#!/bin/sh\nshift\nexec "$@"\n', 0o755);
    const r = spawnSync("node", [".github/scripts/ci-report.cjs", "run", "--kind", "lines", "--name", "Download the base image", "--",
      "bash", ".github/scripts/pull-base-image.sh", path.join(dir, "Dockerfile")], {
      cwd: REPO, encoding: "utf8",
      env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, GITHUB_ENV: path.join(dir, "env"), CI_ARTIFACTS: dir, GITHUB_STEP_SUMMARY: path.join(dir, "summary.md") },
    });
    const read = (name) => (fs.existsSync(path.join(dir, name)) ? fs.readFileSync(path.join(dir, name), "utf8").trim() : null);
    const messages = r.stdout.split("\n").filter((l) => l.startsWith("::error")).map((l) => l.replace(/^::error .*?::/, ""));
    // How the report on main reads this step.
    const step = "Docker build: download the base image";
    const report = readRun({}, [{ id: 1, name: "Docker", conclusion: "failure", steps: [{ name: step, conclusion: "failure" }] }],
      { 1: messages.map((message) => ({ annotation_level: "failure", title: "Docker", path: ".github", message })) });
    return { ok: r.status === 0, calls: read("calls").split("\n").filter(Boolean), waits: read("waits").split("\n").filter(Boolean), env: read("env"), messages, report };
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
}

describe("downloading the base image", () => {
  it("downloads once, and builds from it as before, when the registry answers", () => {
    expect(download(["ok"])).toMatchObject({ ok: true, calls: [ECR], waits: [], env: "BASE_IMAGE_ARGS=" });
  });

  it.each([LIMITED, LIMITED_29, LIMITED_29_SHORT, DATA_LIMIT, "Error response from daemon: received unexpected HTTP status: 503 Service Unavailable", "Error response from daemon: dial tcp 1.2.3.4:443: connect: connection timed out", "hang"])("gets the same digest from Docker Hub when public.ecr.aws is busy: %s", (busy) => {
    expect(download([busy, "ok"])).toMatchObject({ ok: true, calls: [ECR, HUB], waits: [], env: `BASE_IMAGE_ARGS= --build-context ${ECR}=docker-image://${HUB}`, messages: [] });
  });

  it("waits, then tries again, when both are busy", () => {
    expect(download([LIMITED, DOWN, "ok"])).toMatchObject({ ok: true, calls: [ECR, HUB, ECR], waits: ["15"], env: "BASE_IMAGE_ARGS=" });
  });

  it("gives up with a message that blames the download, not the pull request", () => {
    const r = download([LIMITED, DOWN]);
    expect(r).toMatchObject({ ok: false, waits: ["15", "30", "60"], env: null });
    expect(r.calls).toHaveLength(8);
    expect(r.messages.join()).toContain("This is a download problem, not a problem with your change.");
    expect(r.report).toMatchObject({ failures: [], stopped: [{ job: "Docker" }] });
  });

  it.each([
    [[MISSING], 1],
    [[LIMITED, MISSING], 2],
    [["Error response from daemon: unexpected commit digest"], 1],
    [["Error response from daemon: no space left on device"], 1],
    [["Error response from daemon: data limit exceeded"], 1],
    [["Error response from daemon: error from registry: Metadata limit exceeded"], 1],
    [[DATA_LIMIT + " while validating digest"], 1],
  ])("stops at once on any other error: %j", (answers, calls) => {
    const r = download(answers);
    expect(r).toMatchObject({ ok: false, waits: [], env: null });
    expect(r.calls).toHaveLength(calls);
    expect(r.report.stopped).toEqual([]);
    expect(r.report.failures).not.toEqual([]);
  });

  it("leaves an image with no digest to the build, because Docker Hub could hold a different one", () => {
    expect(download(["ok"], "FROM public.ecr.aws/docker/library/node:22-slim\n")).toMatchObject({ ok: true, calls: [], env: "BASE_IMAGE_ARGS=" });
  });

  it("covers every Dockerfile ci.yml builds, right before its only build", () => {
    const ci = fs.readFileSync(path.join(REPO, ".github/workflows/ci.yml"), "utf8");
    const builds = [...ci.matchAll(/docker build .*-f (\S+)/g)].map((m) => m[1]);
    expect(builds).toHaveLength(2);
    for (const file of builds) {
      expect(ci).toMatch(new RegExp(`- name: "Docker build: download the base image"\\n +run: .*pull-base-image\\.sh ${file}\\n +- name: Docker build \\(not pushed\\)\\n +run: .* -- docker build \\$BASE_IMAGE_ARGS .*-f ${file} `));
      const from = fs.readFileSync(path.join(REPO, file), "utf8").match(/^FROM .*/gm);
      for (const line of from) expect(line).toMatch(/^FROM public\.ecr\.aws\/docker\/library\/\S+@sha256:[0-9a-f]{64}( AS \w+)?$/);
    }
  });
});
