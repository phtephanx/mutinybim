#!/usr/bin/env node
// Says so in one GitHub issue when CI fails on main, and closes it when CI passes again.
// Run by .github/workflows/main-ci-report.yml after each CI run on main.
//
//   GITHUB_TOKEN=$(gh auth token) GITHUB_REPOSITORY=permitzip/mutinybim \
//     node .github/scripts/main-ci-report.cjs --dry-run     # print what it would do
//
// It keeps no state: each time, it works the whole report out from the recent CI
// runs on main, so a skipped or repeated run of this script changes nothing.
//
// Publish only job links, source locations and commit references. Test names,
// diagnostic text and commit messages can include private data, even as inline code.
// Node built-ins only.
"use strict";

const { createHash } = require("node:crypto");
const fs = require("node:fs");

// The first line of an issue: the newest run it reports on, and a hash of each failure it lists.
const MARKER = /^<!-- mutinybim:main-ci run=(\d+) keys=([\w,]*) report=([0-9a-f]{12}) -->\r?\n/;
const BOT = "github-actions[bot]";
// These jobs only repeat the results of the others.
const ROLLUPS = new Set(["Unit tests", "CI summary"]);
// Steps that prepare the runner. When one fails, no check has run yet.
const SETUP_STEP = /^(Set up job|Initialize containers|Run actions\/|Post |Stop containers|Complete job|Upload )/;
// Steps that download things. They count as a failed check, unless the download itself failed.
const DOWNLOAD_STEP = /^(Install|Docker build|gitleaks)\b/;
const DOWNLOAD_ERROR =
  /failed to do request|(unexpected status|returned error|npm error)[^\n]*\b(429|5\d\d)\b|\b(ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|E429|E5\d\d)\b|TLS handshake|i\/o timeout|connection reset|could not resolve host|toomanyrequests|could not download the base image/i;
// GitHub keeps this many error annotations for a step and drops the rest.
const ANNOTATION_LIMIT = 10;
const MAX_PAGES = 10;
const MAX_FAILURES = 50;
const MAX_COMMITS = 20;

/** Untrusted text as one line of inline code. */
function code(text, max = 200) {
  const line = String(text ?? "").split(/\r?\n/, 1)[0].replace(/\s+/g, " ").replace(/\p{C}/gu, "").replace(/`/g, "'").trim();
  const chars = [...line];
  return `\`${(chars.length > max ? `${chars.slice(0, max - 1).join("")}…` : line) || "(no text)"}\``;
}
const short = (sha) => String(sha).slice(0, 9);
const hash = (key) => createHash("sha256").update(key).digest("hex").slice(0, 12);

// ------------------------------------------------------------------ one run

/**
 * What one failed run says: `failures` are checks that ran and failed, `stopped` are jobs
 * that never finished their check (time limit, lost runner, failed setup or download).
 */
function readRun(run, jobs, annotationsByJob) {
  const failures = [];
  const stopped = [];
  // Step results by job family, so a test can be followed when it moves to another shard.
  const steps = [];
  for (const job of jobs) {
    if (ROLLUPS.has(job.name) || job.conclusion === "skipped") continue;
    const [, family, shards] = job.name.match(/^(.*?)(?: \(\d+\/(\d+)\))?$/);
    const notes = (annotationsByJob[job.id] || []).filter((a) => a.annotation_level === "failure" && a.title);
    const capped = notes.length >= ANNOTATION_LIMIT;
    // A step that failed without naming every file says nothing about the tests it doesn't mention.
    const partial = capped || !notes.some((a) => a.path !== ".github");
    for (const s of job.steps || []) steps.push({ family, step: s.name, conclusion: s.conclusion, partial, shards: Number(shards || 1) });
    if (job.conclusion === "success") continue;

    const step = (job.steps || []).find((s) => s.conclusion === "failure");
    const base = { family, job: job.name, url: job.html_url, step: step && step.name };
    const download = step && DOWNLOAD_STEP.test(step.name) && notes.some((a) => DOWNLOAD_ERROR.test(a.message));
    if (!step || SETUP_STEP.test(step.name) || download) {
      stopped.push({ ...base, key: `${job.name}|stopped` });
      continue;
    }
    if (!notes.length) failures.push({ ...base, key: `${family}|${step.name}`, text: `${step.name} failed` });
    for (const a of notes) {
      const file = a.path && a.path !== ".github" ? a.path : null;
      const text = String(a.message).split(/\r?\n/, 1)[0];
      failures.push({ ...base, key: file ? `${family}|${file}|${text}` : `${family}|${step.name}`, file, line: a.start_line, text, capped, unread: a.title === "Jest: suite failed to run" });
    }
  }
  // Failed, but no job says why: GitHub could not start or finish the run.
  if (!failures.length && !stopped.length) stopped.push({ family: "CI", job: "CI", url: run.html_url, key: "CI|stopped" });
  return { run, failures, stopped, steps };
}

/** Does this run show that the failed check passes? A run that stopped early shows nothing. */
function clears(result, failure) {
  if (result.failures.some((f) => f.key === failure.key)) return false;
  if (result.stopped.some((f) => f.family === failure.family)) return false;
  // The test file didn't load, so none of its tests ran.
  if (result.failures.some((f) => f.unread && f.file === failure.file)) return false;
  const same = result.steps.filter((s) => s.family === failure.family && s.step === failure.step);
  return same.length > 0 && same.length >= same[0].shards && same.every((s) => s.conclusion === "success" || (s.conclusion === "failure" && !s.partial));
}

// ------------------------------------------------------------------ all runs

const isFinished = (r) => r.status === "completed" && ["success", "failure", "timed_out", "startup_failure"].includes(r.conclusion);

/**
 * `runs`: CI runs on main. `load(run, attempt)` returns readRun() of a failed one.
 * `groups` are the failures no later run has cleared, by the runs they started between.
 * `stuck` jobs could not finish twice in a row, `stopped` jobs only in the latest run.
 */
async function assess(runs, load) {
  // A cancelled run says nothing about main: usually a newer merge took its place in the queue.
  const finished = runs.filter(isFinished).sort((a, b) => b.run_number - a.run_number);
  const passAt = finished.findIndex((r) => r.conclusion === "success");
  const lastPass = finished[passAt];
  const results = [];
  for (const run of passAt < 0 ? finished : finished.slice(0, passAt)) {
    // A rerun hides the attempts before it, and may have stopped before it reached what they found.
    for (let attempt = run.run_attempt || 1; attempt >= 1; attempt--) results.push(await load(run, attempt));
  }

  const seen = new Set();
  const groups = new Map();
  for (const [i, result] of results.entries()) {
    for (const f of result.failures) {
      if (seen.has(f.key) || results.slice(0, i).some((newer) => clears(newer, f))) continue;
      seen.add(f.key);
      let first = result.run;
      let good = lastPass;
      for (const older of results.slice(i + 1)) {
        if (older.failures.some((x) => x.key === f.key)) first = older.run;
        else if (older.run.id !== first.id && clears(older, f)) {
          good = older.run;
          break;
        }
      }
      const id = `${good ? good.id : ""}-${first.id}`;
      if (!groups.has(id)) groups.set(id, { good, first, failures: [] });
      groups.get(id).failures.push(f);
    }
  }
  const latest = results[0];
  const before = results.find((r) => r.run.id !== latest.run.id);
  const twice = (s) => before && before.stopped.some((b) => b.job === s.job);
  return {
    run: latest && latest.run,
    lastPass,
    groups: [...groups.values()].sort((a, b) => b.first.run_number - a.first.run_number),
    stuck: latest ? latest.stopped.filter(twice) : [],
    stopped: latest ? latest.stopped.filter((s) => !twice(s)) : [],
  };
}

// ------------------------------------------------------------------ the issue

const fingerprint = (id, title, body) => hash(`${id}\n${title}\n${body}`);
const runLink = (r) => `[run ${r.run_number}](${r.html_url})`;

function render(report, commitsOf, repoUrl) {
  const commitLink = (sha) => `[${short(sha)}](${repoUrl}/commit/${sha})`;
  const jobLinks = (jobs) => jobs.map((s) => `[${code(s.job)}](${s.url})`).join(", ");
  const all = [...report.groups.flatMap((g) => g.failures), ...report.stuck];
  const keys = [...new Set(all.map((f) => hash(f.key)))].sort();
  const families = [...new Set(all.map((f) => f.family))];
  const md = [
    all.length
      ? "**CI is failing on `main`.** If your pull request fails the same way, your change probably isn't the cause."
      : "**Everything reported here passes now, but CI on `main` hasn't fully passed yet.** The latest run stopped early.",
    "",
    `Latest result: ${runLink(report.run)} on ${commitLink(report.run.head_sha)}.`,
  ];
  let left = MAX_FAILURES;
  for (const g of report.groups) {
    const n = g.failures.length;
    md.push("", `### ${n} failure${n === 1 ? "" : "s"}, first seen in run ${g.first.run_number}`, "");
    const { commits, total } = commitsOf(g);
    if (!g.good) md.push(`First seen on ${commitLink(g.first.head_sha)}. No earlier passing run was found, so the merge is unknown.`);
    else {
      const passed = `Not failing on ${commitLink(g.good.head_sha)} (${runLink(g.good)}), failing on ${commitLink(g.first.head_sha)} (${runLink(g.first)}).`;
      md.push(`${passed} ${total === 1 ? "Unless a test is flaky, the likely cause is this merge:" : `Unless a test is flaky, the likely cause is among these ${total} merges:`}`, "");
      for (const c of commits.slice(-MAX_COMMITS)) {
        const pr = c.commit.message.split(/\r?\n/, 1)[0].match(/\(#\d+\)$/);
        md.push(`- ${commitLink(c.sha)}${pr ? ` ${code(pr[0])}` : ""}`);
      }
      if (total > MAX_COMMITS) md.push(`- [and ${total - MAX_COMMITS} more](${repoUrl}/compare/${g.good.head_sha}...${g.first.head_sha})`);
    }
    const jobs = new Map();
    for (const f of g.failures) jobs.set(f.job, [...(jobs.get(f.job) || []), f]);
    for (const [job, list] of [...jobs].sort(([a], [b]) => a.localeCompare(b))) {
      if (left <= 0) break;
      md.push("", `**[${code(job)}](${list[0].url})**`, "");
      const sorted = [...list].sort((a, b) => String(a.file).localeCompare(String(b.file)) || a.line - b.line);
      for (const f of sorted.slice(0, left)) {
        // Do not repeat free-form error output, test names or absolute paths in public.
        const file = f.file && f.file.length <= 180 && /^(?:[\w-][\w.-]*\/)*[\w-][\w.-]*\.[cm]?[jt]sx?$/.test(f.file);
        const line = Number.isSafeInteger(f.line) && f.line > 0 ? `:${f.line}` : "";
        md.push(file ? `- ${code(f.file + line)}` : "- See the linked job for failure details.");
      }
      if (list.some((f) => f.capped)) md.push("- There may be more. GitHub keeps the first 10, and the job has the full list.");
      left -= sorted.length;
    }
  }
  if (left < 0) md.push("", `Only the first ${MAX_FAILURES} failures are listed. ${runLink(report.run)} has the rest.`);
  if (report.stuck.length) {
    md.push("", "### Could not finish twice in a row", "", `${jobLinks(report.stuck)}. This can be a time limit, a runner or a download problem, so no merge is named.`);
  }
  if (report.stopped.length) md.push("", `Stopped before finishing in the latest run, so the result is unknown: ${jobLinks(report.stopped)}.`);
  md.push("", "---", "This issue updates after each CI run on `main` and closes when one passes.");
  let body = md.join("\n");
  // GitHub's limit is 65,536 characters. Every line stands alone, so cut at one.
  if (body.length > 60000) body = body.slice(0, 60000).replace(/\n[^\n]*$/, "");
  const title = all.length ? `main is failing: ${families.join(", ")}` : "main is waiting for a full CI pass";
  const heading = title.slice(0, 200);
  const id = `run=${report.run.id} keys=${keys.join(",")}`;
  const marker = `<!-- mutinybim:main-ci ${id} report=${fingerprint(id, heading, body)} -->`;
  return { title: heading, body: `${marker}\n${body}`, keys };
}

// ------------------------------------------------------------------ GitHub

function client({ token, repo, fetch = globalThis.fetch, apiUrl = "https://api.github.com" }) {
  return async function call(method, path, body) {
    for (let attempt = 1; ; attempt++) {
      const res = await fetch(`${apiUrl}/repos/${repo}${path}`, {
        method,
        headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "main-ci-report" },
        body: body && JSON.stringify(body),
      });
      if (res.ok) return res.json();
      if (method !== "GET" || res.status < 500 || attempt === 3) throw new Error(`${method} ${path}: ${res.status}`);
      await new Promise((resolve) => setTimeout(resolve, 2000 * attempt));
    }
  };
}

// Other workflows share the Actions login. Match this report's entire generated
// content, not just its prefix. This detects edits, it is not authentication.
async function findReports(call, lastPass) {
  const issues = [];
  for (const state of ["open", "closed"]) {
    const since = state === "closed" && lastPass?.created_at ? `&since=${encodeURIComponent(lastPass.created_at)}` : "";
    for (let page = 1; ; page++) {
      if (page > MAX_PAGES) throw new Error("Incomplete issue history. Leaving issues unchanged.");
      const listed = await call("GET", `/issues?creator=${encodeURIComponent(BOT)}&state=${state}&page=${page}&per_page=100${since}`);
      for (const item of listed) {
        if (item.user?.login !== BOT || item.pull_request || item.state !== state) continue;
        const match = MARKER.exec(item.body);
        if (!match) continue;
        const [, run, keys, digest] = match;
        const content = item.body.slice(match[0].length).replace(/\r\n/g, "\n");
        if (digest !== fingerprint(`run=${run} keys=${keys}`, item.title, content)) {
          if (state === "open") throw new Error("A CI report was edited. Leaving issues unchanged.");
          continue;
        }
        issues.push({ ...item, run: Number(run), keys: keys.split(",") });
      }
      if (listed.length < 100) break;
    }
  }
  return issues;
}

const mainPush = (r, repo) => r?.event === "push" && r.head_branch === "main" && r.head_repository?.full_name === repo;

/** Read the runs, then open, update or close the issue. Returns what it did. */
async function main({ call, repo, serverUrl = "https://github.com", trigger, dryRun = false }) {
  const repoUrl = `${serverUrl}/${repo}`;
  if (trigger && !mainPush(trigger, repo)) {
    return { action: "none", why: "Not a push to this repository's main." };
  }
  // Most runs are cancelled, so go back until one passed.
  const runs = trigger ? [trigger] : [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const { workflow_runs: listed } = await call("GET", `/actions/workflows/ci.yml/runs?branch=main&event=push&per_page=100&page=${page}`);
    for (const r of listed) {
      const at = runs.findIndex((x) => x.id === r.id);
      if (at < 0) runs.push(r);
      // The list can lag behind the event that started this, or be ahead of it.
      else if (isFinished(r) && r.run_attempt >= runs[at].run_attempt) runs[at] = r;
    }
    const passed = new Set(runs.filter((r) => isFinished(r) && r.conclusion === "success").map((r) => r.id));
    if (listed.length < 100 || listed.some((r) => passed.has(r.id))) break;
  }

  const report = await assess(runs, async (run, attempt) => {
    const { jobs } = await call("GET", `/actions/runs/${run.id}/attempts/${attempt}/jobs?per_page=100`);
    const notes = {};
    for (const job of jobs) {
      if (job.conclusion === "failure" && !ROLLUPS.has(job.name)) notes[job.id] = await call("GET", `/check-runs/${job.id}/annotations?per_page=100`);
    }
    return readRun(run, jobs, notes);
  });
  const issues = await findReports(call, report.lastPass);
  const write = async (method, path, body) => (dryRun ? {} : call(method, path, body));

  // An issue closes only when the newest run it reports on, or a later one, has passed. Changing
  // its marker shows that this script closed it, not a person.
  const { lastPass } = report;
  const over = issues.filter((i) => i.state === "open" && lastPass && lastPass.id >= i.run);
  for (const issue of over) {
    const comment = `CI passed on \`main\` again: ${runLink(lastPass)} on [${short(lastPass.head_sha)}](${repoUrl}/commit/${lastPass.head_sha}).`;
    // If the close fails, a retry must not post a second success comment.
    await write("PATCH", `/issues/${issue.number}`, { state: "closed", state_reason: "completed", body: issue.body.replace("main-ci run=", "main-ci-passed run=") });
    await write("POST", `/issues/${issue.number}/comments`, { body: comment });
  }
  // The issues main has not passed since. The closed ones were closed by a person.
  const current = issues.filter((i) => !(lastPass && lastPass.id >= i.run));
  const issue = current.find((i) => i.state === "open");
  const quiet = (why) => ({ action: over.length ? "close" : "none", why });
  if (!report.run) return quiet("Nothing is known to fail on main.");
  // The list can lag, and a run being rerun has no result. Wait instead of going back in time.
  if (current.some((i) => i.run > report.run.id)) return quiet("An issue already covers a newer run.");
  if (!report.groups.length && !report.stuck.length && !issue) return quiet(`Run ${report.run.run_number} has no clear result.`);

  const ranges = new Map();
  for (const g of report.groups) {
    if (!g.good) ranges.set(g, { commits: [], total: 0 });
    else {
      const cmp = await call("GET", `/compare/${g.good.head_sha}...${g.first.head_sha}`);
      ranges.set(g, { commits: cmp.commits, total: cmp.total_commits });
    }
  }
  const { title, body, keys } = render(report, (g) => ranges.get(g), repoUrl);
  if (issue) {
    if (issue.title === title && issue.body === body) return { action: "none", why: `#${issue.number} is up to date.` };
    const now = await write("PATCH", `/issues/${issue.number}`, { title, body });
    if (now.state !== "closed") return { action: "update", title, body };
    // Someone closed it just before this update. Put back what they saw, and treat it as closed.
    await write("PATCH", `/issues/${issue.number}`, { title: issue.title, body: issue.body });
    issue.state = "closed";
  }
  // Someone who closed the issue before main passed knows about the failures in it. Speak up only about others.
  const closed = current.filter((i) => i.state === "closed");
  if (closed.length && keys.every((k) => closed.some((i) => i.keys.includes(k)))) {
    return { action: "none", why: `#${closed[0].number} was closed by hand, and nothing new fails.` };
  }
  await write("POST", "/issues", { title, body });
  return { action: "open", title, body };
}

if (require.main === module) {
  const { GITHUB_TOKEN: token, GITHUB_REPOSITORY: repo = "permitzip/mutinybim", GITHUB_EVENT_PATH: event, GITHUB_STEP_SUMMARY: summary } = process.env;
  const payload = event ? JSON.parse(fs.readFileSync(event, "utf8")) : {};
  const trigger = payload.workflow_run;
  const dryRun = !process.argv.includes("--publish") || process.argv.includes("--dry-run");
  // A local token may belong to a maintainer. Only the designated workflow can opt in.
  if (!dryRun && !(process.env.GITHUB_ACTIONS === "true" && process.env.GITHUB_EVENT_NAME === "workflow_run"
    && process.env.GITHUB_REPOSITORY && payload.repository?.full_name === repo && payload.action === "completed"
    && mainPush(trigger, repo) && trigger.name === "CI" && trigger.path === ".github/workflows/ci.yml" && isFinished(trigger))) {
    console.error("Publishing requires a completed CI push to this repository's main. Use --dry-run locally.");
    process.exit(1);
  }
  main({ call: client({ token, repo, apiUrl: process.env.GITHUB_API_URL }), repo, serverUrl: process.env.GITHUB_SERVER_URL, trigger, dryRun })
    .then((done) => {
      console.log(`Issue action: ${done.action}. ${done.why || ""}`);
      // Never print the report in Actions: the runner reads commands such as "##[...]" from the log.
      if (dryRun && !process.env.GITHUB_ACTIONS && done.body) console.log(`\n${done.title}\n\n${done.body}`);
      else if (summary) fs.appendFileSync(summary, `Issue action: ${done.action}. ${done.why || ""}\n\n${done.body || ""}\n`);
    })
    .catch((err) => {
      console.error(err);
      process.exitCode = 1;
    });
}

module.exports = { code, readRun, assess, render, main };
