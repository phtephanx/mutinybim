/** @jest-environment node */
// @mutinybim-bare-kernel — GitHub replays need no model or add-ons.
"use strict";

// Replays the CI runs recorded on main on 21 December 2026 (UTC evening): a lint failure
// after #1882 and #1884, then unit tests after #1907 and #1908, then one more unit test after
// those were fixed. `olderRuns` has a registry
// outage and a job that hit its time limit. Names, results and messages are as GitHub sent them.
const { execFile } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const { promisify } = require("node:util");
const path = require("node:path");
const recorded = require("./fixtures/main-ci-2026-12-21.json");
const mod = require("../main-ci-report.cjs");
const { code, readRun, assess, render, main } = mod.main ? mod : mod.default;

const repo = "permitzip/mutinybim";
const BOT = { login: "github-actions[bot]" };
const byNumber = (n) => [...recorded.runs, ...recorded.olderRuns].find((r) => r.run_number === n);
const copy = (x) => JSON.parse(JSON.stringify(x));

/** GitHub as it looked once `now` had finished, plus an issue tracker that remembers. */
function fakeGitHub({ issues = [], jobs = recorded.jobs, annotations = recorded.annotations, commits = recorded.commits } = {}) {
  const writes = [];
  let runs = [];
  const call = async (method, url, body) => {
    if (method !== "GET") {
      writes.push({ method, url, body });
      if (url === "/issues") issues.unshift({ number: 100 + issues.length, state: "open", user: BOT, ...body });
      if (method !== "PATCH") return {};
      const issue = issues.find((i) => url === `/issues/${i.number}`);
      return copy(Object.assign(issue, body));
    }
    if (url.startsWith("/actions/workflows/ci.yml/runs?branch=main&event=push")) return { workflow_runs: runs };
    if (url.startsWith("/issues?")) {
      const query = new URLSearchParams(url.split("?")[1]);
      const start = (Number(query.get("page")) - 1) * 100;
      return copy(issues.filter((i) => i.state === query.get("state")).slice(start, start + 100));
    }
    let m = url.match(/^\/actions\/runs\/(\d+)\/attempts\/(\d+)\/jobs/);
    if (m) return { jobs: jobs[`${m[1]}/${m[2]}`] || jobs[m[1]] };
    m = url.match(/^\/check-runs\/(\d+)\/annotations/);
    if (m) return annotations[m[1]];
    m = url.match(/^\/compare\/(\w+)\.\.\.(\w+)$/);
    const at = (sha) => commits.findIndex((c) => c.sha === sha);
    const range = commits.slice(at(m[1]) + 1, at(m[2]) + 1);
    return { total_commits: range.length, commits: range };
  };
  const finish = (n, extra = []) => {
    const now = byNumber(n);
    runs = [...extra, ...recorded.runs.filter((r) => r.run_number <= n || r.updated_at <= now.updated_at)].map((r) =>
      r.updated_at <= now.updated_at ? r : { ...r, status: "in_progress", conclusion: null },
    );
    return main({ call, repo, trigger: now });
  };
  return { issues, writes, call, finish, setRuns: (r) => (runs = r) };
}

describe("the breakages on main on 21 December", () => {
  it("reports the lint failure with the merges since the last pass, then closes when main passes", async () => {
    const gh = fakeGitHub();
    expect(await gh.finish(6728)).toMatchObject({ action: "open", title: "main is failing: Lint and boundary checks" });
    const { body } = gh.issues[0];
    expect(body).toContain("Not failing on [b35d10128]");
    expect(body).toContain("among these 6 merges:");
    expect(body).toContain("(#1882)`");
    expect(body).toContain("(#1884)`");
    expect(body).toContain("See the linked job for failure details.");
    expect(body).not.toContain("There are suppressions left that do not occur anymore.");

    expect((await gh.finish(6764)).action).toBe("close");
    expect(gh.issues).toHaveLength(1);
    expect(gh.issues[0].state).toBe("closed");
    expect(gh.writes.at(-1).body.body).toContain("CI passed on `main` again: [run 6764]");
  });

  it("reports both unit-test breakages once, and keeps the first range when the next run fails too", async () => {
    const gh = fakeGitHub();
    await gh.finish(6809);
    const first = gh.issues[0].body;
    expect(gh.issues[0].title).toBe("main is failing: Unit tests");
    expect(first).toContain("among these 7 merges:");
    expect(first).toContain("(#1907)`");
    expect(first).toContain("(#1908)`");
    expect(first).not.toContain("(#1893)");
    expect(first).toContain("`packages/bim-mcp/__tests__/agent-branch-close.test.ts:278`");
    expect(first).not.toContain("branches.close through the core MCP tools");
    expect(first).toContain("`packages/bim-editor/__tests__/hvac-heatmap.test.ts:71`");

    // room-labels-stay-clear moved from shard 1 to shard 2 here; it is still the same failure.
    expect((await gh.finish(6843)).action).toBe("update");
    expect(gh.issues).toHaveLength(1);
    expect(gh.issues[0].body).toContain("Latest result: [run 6843]");
    expect(gh.issues[0].body.match(/^### .*/gm)).toEqual(["### 9 failures, first seen in run 6809"]);
    expect(gh.issues[0].body).toContain("among these 7 merges:");
  });

  it("drops the fixed tests and names the merges behind the new failure", async () => {
    const gh = fakeGitHub();
    for (const n of [6809, 6843, 6866]) await gh.finish(n);
    expect(gh.issues).toHaveLength(1);
    const { body } = gh.issues[0];
    expect(body.match(/^### .*/gm)).toEqual(["### 1 failure, first seen in run 6866"]);
    expect(body).toContain("Not failing on [d1d00be16]");
    expect(body).toContain("among these 3 merges:");
    expect(body).toContain("(#1930)`");
    expect(body).toContain("`apps/mutinybim-web/__tests__/assistant-scripts.test.ts:1438`");
    expect(body).not.toContain("a fresh transport reads a pending branch creation");
  });

  it("changes nothing for a cancelled run or a repeat", async () => {
    const gh = fakeGitHub();
    await gh.finish(6809);
    const writes = gh.writes.length;
    expect((await gh.finish(6809)).action).toBe("none");
    expect((await gh.finish(6852)).action).toBe("none");
    expect(gh.writes).toHaveLength(writes);
  });

  it("writes nothing in a dry run", async () => {
    const gh = fakeGitHub();
    gh.setRuns(recorded.runs);
    expect((await main({ call: gh.call, repo, dryRun: true })).action).toBe("open");
    expect(gh.writes).toEqual([]);
  });
});

describe("which issue it touches", () => {
  it("leaves an issue closed when someone closed it and nothing new fails", async () => {
    const gh = fakeGitHub();
    await gh.finish(6809);
    gh.issues[0].state = "closed";
    const writes = gh.writes.length;
    // Run 6843 has the same 9 failures, one of them in another shard.
    expect(await gh.finish(6843)).toEqual({ action: "none", why: "#100 was closed by hand, and nothing new fails." });
    expect(gh.writes).toHaveLength(writes);
  });

  it("opens a new issue when something fails that the closed one didn't list", async () => {
    const gh = fakeGitHub();
    await gh.finish(6809);
    gh.issues[0].state = "closed";
    expect((await gh.finish(6866)).action).toBe("open");
    expect(gh.issues.map((i) => [i.number, i.state])).toEqual([[101, "open"], [100, "closed"]]);
    expect(gh.issues[0].body).toContain("`apps/mutinybim-web/__tests__/assistant-scripts.test.ts:1438`");
    gh.issues[0].state = "closed";
    expect((await gh.finish(6866)).action).toBe("none");
  });

  it("opens a new issue when known failures are joined by a new one", async () => {
    const annotations = copy(recorded.annotations);
    const shard = recorded.jobs[byNumber(6843).id].find((j) => j.name === "Unit tests (1/4)");
    annotations[shard.id].push({ annotation_level: "failure", title: "Jest: new", path: "new.test.ts", start_line: 1, message: "a new failure" });
    const gh = fakeGitHub({ annotations });
    await gh.finish(6809);
    gh.issues[0].state = "closed";
    expect((await gh.finish(6843)).action).toBe("open");
    expect(gh.issues[0].body).toContain("`new.test.ts:1`");
  });

  it("reports the same failure again when main passed since someone closed the issue", async () => {
    const gh = fakeGitHub({ jobs: { ...recorded.jobs, [byNumber(6809).id]: recorded.jobs[byNumber(6728).id] } });
    await gh.finish(6728);
    gh.issues[0].state = "closed";
    await gh.finish(6764);
    expect(await gh.finish(6809)).toMatchObject({ action: "open", title: "main is failing: Lint and boundary checks" });
  });

  it("neither reopens nor silences a new failure when someone closes the issue during an update", async () => {
    const gh = fakeGitHub();
    await gh.finish(6809);
    const seen = gh.issues[0].body;
    gh.setRuns(recorded.runs);
    const call = async (method, ...rest) => {
      if (method === "PATCH") gh.issues.find((i) => i.number === 100).state = "closed";
      return gh.call(method, ...rest);
    };
    expect((await main({ call, repo })).action).toBe("open");
    expect(gh.issues.map((i) => [i.number, i.state])).toEqual([[101, "open"], [100, "closed"]]);
    expect(gh.issues[0].body).toContain("`apps/mutinybim-web/__tests__/assistant-scripts.test.ts:1438`");
    expect(gh.issues[1].body).toBe(seen);
  });

  it.each(["open", "closed"])("keeps one %s issue while the pass before it is run again", async (state) => {
    const gh = fakeGitHub();
    await gh.finish(6809);
    gh.issues[0].state = state;
    const again = { ...byNumber(6764), run_attempt: 2 };
    const others = recorded.runs.filter((r) => r.run_number <= 6843 && r.id !== again.id);
    gh.setRuns([...others, { ...again, status: "queued", conclusion: null }]);
    await main({ call: gh.call, repo, trigger: byNumber(6843) });
    gh.setRuns([...others, again]);
    await main({ call: gh.call, repo, trigger: again });
    expect(gh.issues.map((i) => i.state)).toEqual([state]);
    expect(gh.issues[0].body).toContain("among these 7 merges:");
  });

  it("does not close on an older pass after GitHub's list missed the latest failure once", async () => {
    const gh = fakeGitHub();
    await gh.finish(6809);
    await gh.finish(6843);
    gh.setRuns(recorded.runs.filter((r) => r.run_number <= 6809));
    await main({ call: gh.call, repo });
    await main({ call: gh.call, repo, trigger: { ...byNumber(6809), conclusion: "success", run_attempt: 2 } });
    expect(gh.issues.map((i) => i.state)).toEqual(["open"]);
  });

  it.each(["open", "closed"])("does not go back to older results while the newest run is run again (%s issue)", async (state) => {
    const gh = fakeGitHub();
    for (const n of [6809, 6843, 6866]) await gh.finish(n);
    gh.issues[0].state = state;
    const before = copy(gh.issues);
    gh.setRuns(recorded.runs.map((r) => (r.run_number === 6866 ? { ...r, run_attempt: 2, status: "queued", conclusion: null } : r)));
    expect((await main({ call: gh.call, repo, trigger: { ...byNumber(6843), run_attempt: 2 } })).action).toBe("none");
    expect(gh.issues).toEqual(before);
  });

  it("drops the fixed failures, but stays open, when the next run stops early", async () => {
    // Run 4670: every test passed, and a Docker image download failed.
    const gh = fakeGitHub({ jobs: { ...recorded.jobs, [byNumber(6866).id]: recorded.jobs[byNumber(4670).id] } });
    await gh.finish(6843);
    expect((await gh.finish(6866)).action).toBe("update");
    expect(gh.issues).toHaveLength(1);
    expect(gh.issues[0]).toMatchObject({ state: "open", title: "main is waiting for a full CI pass" });
    expect(gh.issues[0].body).toContain("Everything reported here passes now");
    expect(gh.issues[0].body).toContain("the result is unknown: [`Script runner container (Docker build, sealed run)`]");
    expect(gh.issues[0].body).not.toContain("hvac-heatmap");
  });

  it("keeps the failures when a rerun stops before it reaches those tests", async () => {
    const { id } = byNumber(6809);
    const stopped = copy(recorded.jobs[id]).map((j) =>
      j.conclusion === "failure" && j.name.includes("/") ? { ...j, id: `${j.id}`, steps: [{ name: "Initialize containers", conclusion: "failure" }] } : j,
    );
    const annotations = { ...recorded.annotations };
    for (const j of stopped) annotations[j.id] ||= [];
    const gh = fakeGitHub({ jobs: { ...recorded.jobs, [`${id}/2`]: stopped }, annotations });
    await gh.finish(6809);
    const { keys } = gh.issues[0].body.match(/keys=(?<keys>\S+)/).groups;
    await main({ call: gh.call, repo, trigger: { ...byNumber(6809), run_attempt: 2 } });
    expect(gh.issues).toHaveLength(1);
    expect(gh.issues[0].title).toBe("main is failing: Unit tests");
    expect(gh.issues[0].body).toContain(`keys=${keys} `);
    expect(gh.issues[0].body).toContain("### 9 failures, first seen in run 6809");
    expect(gh.issues[0].body).toContain("among these 7 merges:");
    expect(gh.issues[0].body).toContain("the result is unknown: [`Unit tests (2/4)`]");
  });

  it("closes when the failed run itself passes on a rerun, but not when an older one does", async () => {
    const gh = fakeGitHub();
    await gh.finish(6809);
    await gh.finish(6843);
    const rerun = (n) => ({ ...byNumber(n), conclusion: "success", run_attempt: 2 });
    expect((await main({ call: gh.call, repo, trigger: rerun(6809) })).action).toBe("update");
    expect((await main({ call: gh.call, repo, trigger: rerun(6843) })).action).toBe("close");
  });

  it("does not take its own closing for a person's when a passed run is run again and fails", async () => {
    const gh = fakeGitHub();
    await gh.finish(6728);
    await gh.finish(6764);
    const failed = byNumber(6728);
    gh.setRuns(recorded.runs.filter((r) => r.run_number <= 6728));
    expect((await main({ call: gh.call, repo, trigger: failed })).action).toBe("open");
  });

  it("opens a new issue for the next breakage", async () => {
    const gh = fakeGitHub();
    for (const n of [6728, 6764, 6809]) await gh.finish(n);
    expect(gh.issues.map((i) => i.state)).toEqual(["open", "closed"]);
  });

  it("closes the old issue and opens a new one when it missed the pass in between", async () => {
    const gh = fakeGitHub();
    await gh.finish(6728);
    await gh.finish(6809);
    expect(gh.issues.map((i) => [i.state, i.title])).toEqual([
      ["open", "main is failing: Unit tests"],
      ["closed", "main is failing: Lint and boundary checks"],
    ]);
  });

  it("does not close the issue when GitHub has no jobs for the latest failure yet", async () => {
    const gh = fakeGitHub({ jobs: { ...recorded.jobs, [byNumber(6843).id]: [] } });
    await gh.finish(6809);
    await gh.finish(6843);
    expect(gh.issues.map((i) => i.state)).toEqual(["open"]);
    expect(gh.issues[0].body).toContain("### 9 failures, first seen in run 6809");
  });

  it("believes a failed rerun over an old pass in the list", async () => {
    const gh = fakeGitHub();
    const failed = byNumber(6728);
    gh.setRuns(recorded.runs.filter((r) => r.run_number <= 6728).map((r) => (r.id === failed.id ? { ...r, conclusion: "success" } : r)));
    expect((await main({ call: gh.call, repo, trigger: { ...failed, run_attempt: 2 } })).action).toBe("open");
  });

  it("goes back past the first page to find the last pass", async () => {
    const gh = fakeGitHub();
    const filler = Array.from({ length: 100 }, (_, i) => ({ ...byNumber(6852), id: i, run_number: 7000 + i }));
    const call = (method, url, body) => (/&page=1$/.test(url) ? { workflow_runs: filler } : gh.call(method, url, body));
    gh.setRuns(recorded.runs.filter((r) => r.run_number <= 6809));
    expect((await main({ call, repo })).body).toContain("among these 7 merges:");
  });

  it("reads past the first page when an old run passes again", async () => {
    const gh = fakeGitHub();
    const filler = Array.from({ length: 100 }, (_, i) => ({ ...byNumber(6852), id: i, run_number: 7000 + i }));
    const call = (method, url, body) => (/&page=1$/.test(url) ? { workflow_runs: filler } : gh.call(method, url, body));
    gh.setRuns(recorded.runs.filter((r) => r.run_number <= 6809));
    expect((await main({ call, repo, trigger: byNumber(6712) })).action).toBe("open");
  });

  it("keeps the failures of a shard that is missing from GitHub's reply", async () => {
    const id = byNumber(6843).id;
    const gh = fakeGitHub({ jobs: { ...recorded.jobs, [id]: recorded.jobs[id].filter((j) => j.name !== "Unit tests (2/4)") } });
    await gh.finish(6809);
    await gh.finish(6843);
    expect(gh.issues[0].body).toContain("### 9 failures, first seen in run 6809");
  });

  it("leaves other people's issues alone, even with the marker in them", async () => {
    const theirs = { number: 7, state: "open", title: "hi", body: "<!-- mutinybim:main-ci run=50925858476 keys= -->", user: { login: "someone" } };
    const gh = fakeGitHub({ issues: [copy(theirs)] });
    await gh.finish(6728);
    await gh.finish(6764);
    expect(gh.issues.find((i) => i.number === 7)).toEqual(theirs);
  });

  it("finds its report beyond page one and ignores PRs and other Actions issues", async () => {
    const gh = fakeGitHub();
    await gh.finish(6728);
    const others = Array.from({ length: 100 }, (_, i) => ({
      ...gh.issues[0], number: i + 500, body: "<!-- mutinybim:main-ci run=50925858476 keys= -->",
    }));
    others.push({ ...gh.issues[0], number: 700, pull_request: {} });
    gh.issues.unshift(...copy(others));
    expect((await gh.finish(6728)).action).toBe("none");
    expect((await gh.finish(6764)).action).toBe("close");
    expect(gh.issues.slice(0, -1)).toEqual(others);
    expect(gh.issues.at(-1).state).toBe("closed");
    expect(gh.writes.map((w) => w.url)).toEqual(["/issues", "/issues/100", "/issues/100/comments"]);
  });

  it("posts just one recovery comment after a failed close and retry", async () => {
    const gh = fakeGitHub();
    await gh.finish(6728);
    gh.setRuns(recorded.runs.filter((r) => r.run_number <= 6764));
    const call = (method, ...args) => {
      if (method === "PATCH") throw new Error("GitHub unavailable");
      return gh.call(method, ...args);
    };
    await expect(main({ call, repo })).rejects.toThrow("GitHub unavailable");
    expect(gh.writes).toHaveLength(1);
    expect((await gh.finish(6764)).action).toBe("close");
    expect(gh.writes.filter((w) => w.url.endsWith("/comments"))).toHaveLength(1);
  });

  it("does not overwrite an edited report or post a duplicate", async () => {
    const gh = fakeGitHub();
    await gh.finish(6809);
    gh.issues[0].body += "\nA maintainer's note";
    await expect(gh.finish(6843)).rejects.toThrow("edited");
    expect(gh.writes).toHaveLength(1);
  });

  it("ignores a fork's branch that is also called main", async () => {
    const gh = fakeGitHub();
    const run = byNumber(6728);
    for (const trigger of [{ ...run, event: "pull_request" }, { ...run, head_repository: { full_name: "someone/mutinybim" } }]) {
      expect(await main({ call: gh.call, repo, trigger })).toEqual({ action: "none", why: "Not a push to this repository's main." });
    }
  });
});

describe("a run that could not finish is not a broken main", () => {
  const read = (n) => readRun(byNumber(n), recorded.jobs[byNumber(n).id], recorded.annotations);

  it("stays quiet about a failed image download, and names no merge when it happens twice in a row", async () => {
    const once = await assess([byNumber(4670), byNumber(4633)], () => read(4670));
    expect(once).toMatchObject({ groups: [], stuck: [], stopped: [{ family: "Script runner container (Docker build, sealed run)" }] });
    const again = { ...byNumber(4670), id: 1, run_number: 4671 };
    const twice = await assess([again, byNumber(4670), byNumber(4633)], (run) => ({ ...read(4670), run }));
    expect(twice).toMatchObject({ groups: [], stuck: [{}], stopped: [] });
    const { title, body } = render(twice, () => null, "https://github.com/x/y");
    expect(title).toBe("main is failing: Script runner container (Docker build, sealed run)");
    expect(body).toContain("so no merge is named");
    expect(body).not.toContain("likely cause");
  });

  it("reports the failed shard and says the shard that hit its time limit is unknown", async () => {
    const report = await assess([byNumber(5494)], () => read(5494));
    expect(report.groups.flatMap((g) => g.failures.map((f) => f.job))).toEqual(["Unit tests (2/3)"]);
    expect(report.stopped.map((s) => s.job)).toEqual(["Unit tests (1/3)"]);
  });

  const job = (name, step, conclusion = "failure") => ({ id: name, name, conclusion, html_url: "u", steps: [{ name: step, conclusion }] });
  const run = { id: 1, run_number: 1, status: "completed", conclusion: "failure", html_url: "u", head_sha: "a" };
  const note = (message) => [{ annotation_level: "failure", title: "Install", path: ".github", message }];

  it("tells a broken lockfile from a failed download", () => {
    const install = (message) => readRun(run, [job("Lint", "Install")], { Lint: note(message) });
    expect(install("npm error code EUSAGE").failures).toHaveLength(1);
    expect(install("npm error code ECONNRESET").stopped).toHaveLength(1);
    expect(install("npm error 503 Service Unavailable - GET https://registry.npmjs.org/x\nnpm error code E503").stopped).toHaveLength(1);
  });

  it("does not add up different shards that stopped once each", async () => {
    const runs = [2, 1].map((n) => ({ ...run, id: n, run_number: n }));
    const stop = (r, shard) => readRun(r, [job(`Unit tests (${shard}/4)`, "Jest", "cancelled")], {});
    expect((await assess(runs, (r) => stop(r, r.id))).stuck).toEqual([]);
    expect((await assess(runs, (r) => stop(r, 1))).stuck).toHaveLength(1);
    // Two attempts at one run are not two runs.
    expect((await assess([{ ...run, run_attempt: 2 }], (r) => stop(r, 1))).stuck).toEqual([]);
  });

  it("names the merges before a run, not none, when a test fails only on its rerun", async () => {
    const runs = [{ ...run, id: 2, run_number: 2, run_attempt: 2 }, { ...run, id: 1, conclusion: "success" }];
    const attempts = { 1: [job("Lint", "Install"), job("Docs", "Check", "success")], 2: [job("Docs", "Check")] };
    const { groups } = await assess(runs, (r, n) => readRun(r, attempts[n], {}));
    expect(groups.map((g) => [g.good.id, g.first.id])).toContainEqual([1, 2]);
    expect(groups.flatMap((g) => g.failures.map((f) => f.family))).toContain("Docs");
    expect(groups.every((g) => g.good.id !== g.first.id)).toBe(true);
  });

  it("tells a missing base image from a registry that is down", () => {
    const build = (message) => readRun(run, [job("Docker", "Docker build (not pushed)")], { Docker: note(message) });
    expect(build("ERROR: failed to resolve source metadata for docker.io/library/node:99: not found").failures).toHaveLength(1);
    expect(build("ERROR: failed to resolve source metadata: unexpected status from HEAD request to https://x: 503 Service Unavailable").stopped).toHaveLength(1);
  });

  it("keeps a failure listed while later runs never reach that test", async () => {
    const jest = (id, annotations) => [[job(id, "Jest"), ...[2, 3, 4].map((n) => job(`Unit tests (${n}/4)`, "Jest", "success"))], { [id]: annotations }];
    const failed = (n) => ({ annotation_level: "failure", title: "Jest", path: "a.test.ts", start_line: 1, message: `test ${n}` });
    const runs = [2, 1].map((n) => ({ ...run, id: n, run_number: n }));
    const broken = readRun(runs[1], ...jest("Unit tests (1/4)", [failed("A")]));
    const names = async (later) => (await assess(runs, (r) => (r.id === 2 ? later : broken))).groups.flatMap((g) => g.failures.map((f) => f.text));
    const timedOut = readRun(runs[0], [job("Lint", "ESLint"), job("Unit tests (2/4)", "Jest", "cancelled")], {});
    const full = Array.from({ length: 10 }, (_, i) => failed(i));
    expect(await names(timedOut)).toEqual(["ESLint failed", "test A"]);
    expect(await names(readRun(runs[0], ...jest("Unit tests (1/4)", full)))).toContain("test A");
    expect(await names(readRun(runs[0], ...jest("Unit tests (1/4)", [])))).toContain("test A");
    expect(await names(readRun(runs[0], ...jest("Unit tests (1/4)", [failed("B")])))).toEqual(["test B"]);
    const unloaded = { ...failed("SyntaxError"), title: "Jest: suite failed to run" };
    expect(await names(readRun(runs[0], ...jest("Unit tests (1/4)", [unloaded])))).toContain("test A");
  });

  it.each([
    ["hit its time limit", job("Unit tests (2/4)", "Jest", "cancelled")],
    ["lost its runner", { ...job("Unit tests (2/4)", "Jest"), steps: [] }],
  ])("does not take a run as proof that a test passed when one of its shards %s", async (_, unfinished) => {
    const test = (id) => ({ [id]: [{ annotation_level: "failure", title: "Jest: t", path: "a.test.ts", start_line: 1, message: "t" }] });
    const runs = [3, 2, 1].map((n) => ({ ...run, id: n, run_number: n, conclusion: n === 1 ? "success" : "failure" }));
    const results = {
      3: readRun(runs[0], [job("Unit tests (1/4)", "Jest")], test("Unit tests (1/4)")),
      2: readRun(runs[1], [...[1, 3, 4].map((n) => job(`Unit tests (${n}/4)`, "Jest", "success")), unfinished], {}),
    };
    const report = await assess(runs, (r) => results[r.id]);
    expect(report.groups).toHaveLength(1);
    expect(report.groups[0].good.id).toBe(1);
  });
});

describe("untrusted text", () => {
  it("stays inside one piece of inline code", () => {
    expect(code("`@keneek` <img src=x>\n# heading")).toBe("`'@keneek' <img src=x>`");
    expect(code("a\u202Eb\u0000c\td")).toBe("`abc d`");
    expect(code("")).toBe("`(no text)`");
    expect(code("x".repeat(500))).toHaveLength(202);
  });

  it("keeps diagnostics, test names, commit titles and local paths out of public issues", async () => {
    const { annotations, commits } = copy(recorded);
    for (const a of Object.values(annotations).flat()) {
      if (!a.title) continue;
      Object.assign(a, { title: "Jest: private value", message: "private value\nDetails", path: "/home/private/client.test.ts" });
    }
    for (const c of commits) c.commit.message = "private value (#999)";
    const gh = fakeGitHub({ annotations, commits });
    await gh.finish(6809);
    const { title, body } = gh.issues[0];
    expect(body + title).not.toMatch(/private|Details|client.test/);
    expect(body).toContain("(#999)");
    expect(body).toContain("/job/");
    expect(body).toContain("first seen in run 6809");
  });

  it("cannot mention, link or break out from a test name, a file name or a commit title", async () => {
    const evil = "`@keneek` closes #1 [x](https://evil.example) <!-- x -->";
    const { annotations, commits } = copy(recorded);
    for (const a of Object.values(annotations).flat()) if (a.title) Object.assign(a, { message: `${evil}\n@keneek`, path: evil });
    for (const c of commits) c.commit.message = `${evil}\n\n@keneek`;
    const gh = fakeGitHub({ annotations, commits });
    await gh.finish(6809);
    const outside = gh.issues[0].body.replace(/`[^`\n]*`/g, "");
    expect(gh.issues[0].body).not.toMatch(/@|evil|closes #1|<!-- x/);
    expect(outside).not.toMatch(/@|evil|closes #1|<!-- x/);
  });
});

it("previews locally and writes only for the authorized workflow without logging diagnostics", async () => {
  // The runner obeys commands it finds in the log, such as "##[...]", even inside a commit title.
  const commits = copy(recorded.commits).map((c) => ({ ...c, commit: { message: "##[add-mask]main" } }));
  const gh = fakeGitHub({ commits });
  gh.setRuns(recorded.runs.filter((r) => r.run_number <= 6809));
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    res.end(JSON.stringify(await gh.call(req.method, req.url.replace(`/repos/${repo}`, ""), body && JSON.parse(body))));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "main-ci-"));
  try {
    const env = { GITHUB_TOKEN: "t", GITHUB_REPOSITORY: repo, GITHUB_API_URL: `http://127.0.0.1:${server.address().port}` };
    const run = (...args) => promisify(execFile)(process.execPath, [path.join(__dirname, "../main-ci-report.cjs"), ...args], { env });
    const denied = () => expect(run("--publish")).rejects.toMatchObject({ stderr: expect.stringContaining("--dry-run") });
    expect((await run()).stdout).toContain("Issue action: open.");
    await denied();
    Object.assign(env, {
      GITHUB_ACTIONS: "true", GITHUB_EVENT_NAME: "workflow_run",
      GITHUB_EVENT_PATH: path.join(dir, "event.json"), GITHUB_STEP_SUMMARY: path.join(dir, "summary.md"),
    });
    const event = (overrides) => fs.writeFileSync(env.GITHUB_EVENT_PATH, JSON.stringify({
      action: "completed", repository: { full_name: repo },
      workflow_run: { ...byNumber(6809), path: ".github/workflows/ci.yml", name: "CI", ...overrides },
    }));
    for (const override of [{ status: "in_progress" }, { event: "pull_request" }, { head_repository: null }, { path: ".github/workflows/other.yml" }]) {
      event(override);
      await denied();
    }
    event({});
    await run("--publish", "--dry-run");
    expect(gh.writes).toHaveLength(0);
    const { stdout, stderr } = await run("--publish");
    expect(gh.writes).toHaveLength(1);
    expect(stdout + stderr).toBe("Issue action: open. \n");
    expect(gh.issues[0].body).not.toContain("##[add-mask]main");
    expect(fs.readFileSync(path.join(dir, "summary.md"), "utf8")).toContain(gh.issues[0].body);
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true });
  }
});

it("knows the job names and setup steps ci.yml uses", () => {
  const ci = fs.readFileSync(path.join(__dirname, "../../workflows/ci.yml"), "utf8");
  expect(ci).toMatch(/^name: CI$/m);
  for (const line of ["name: Unit tests\n", "name: CI summary\n", "name: Unit tests (${{ matrix.shard }}/10)", "- name: Install\n", "- name: \"Docker build: download the base image\"\n", "- name: Docker build (not pushed)", "- name: gitleaks\n"]) expect(ci).toContain(line);
});
