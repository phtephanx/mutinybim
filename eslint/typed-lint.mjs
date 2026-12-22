// Runs the type-aware rules in .oxlintrc.json and compares the findings with
// the allowances in typed-lint-suppressions.json, by file and rule.
//
//   node eslint/typed-lint.mjs           fail on new findings and on stale allowances
//   node eslint/typed-lint.mjs --prune   lower the allowances to what is left
//
// check-suppressions.mjs compares the allowances with the PR base.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { ESLint } from "eslint";
import ts from "typescript";
import { parseSuppressionCounts } from "./suppression-counts.mjs";

const BASELINE = "typed-lint-suppressions.json";
const CANARY = "eslint/typed-lint-canary/canary.ts";
// Modules or type packages that did not resolve. Their values turn into `any`.
// `npm run typecheck` reports every other compiler error.
const LOST_TYPES = new Set(["TS2307", "TS2688", "TS7016"]);

const args = process.argv.slice(2);
const prune = args[0] === "--prune";
const config = JSON.parse(readFileSync(".oxlintrc.json", "utf8"));
const rules = Object.keys(config.rules);
const allowances = existsSync(BASELINE) ? parseSuppressionCounts(BASELINE, readFileSync(BASELINE, "utf8")) : {};

function stop(message) {
  console.error(message);
  process.exit(1);
}

if (args.length > (prune ? 1 : 0)) stop(`Unknown option ${args.join(" ")}. The only option is --prune.`);

/** Production files: the ones where eslint.config.mjs bans explicit `any`. */
async function productFiles() {
  const eslint = new ESLint();
  const listed = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "packages", "services", "apps"], { encoding: "utf8", maxBuffer: 2 ** 28 });
  const files = [];
  for (const file of new Set(listed.split("\0"))) {
    if (!/\.[cm]?tsx?$/.test(file) || !existsSync(file)) continue;
    const config = await eslint.calculateConfigForFile(file);
    if (config?.rules?.["@typescript-eslint/no-explicit-any"]?.[0] === 2) files.push(file);
  }
  return files;
}

// What `strict` turns on. packages/tsconfig.json says why alwaysStrict is left out.
const strictFlags = ts.optionDeclarations.filter(({ name, strictFlag }) => strictFlag && name !== "alwaysStrict").map(({ name }) => name);

/** Files whose nearest tsconfig.json leaves them out or isn't strict. The root one only sets JSX for tsx. */
function filesWithoutProject(files) {
  const host = { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} };
  const members = new Map();
  return files.filter((file) => {
    const path = ts.findConfigFile(dirname(resolve(file)), ts.sys.fileExists);
    if (!path) return true;
    if (!members.has(path)) {
      const { options = {}, fileNames } = ts.getParsedCommandLineOfConfigFile(path, {}, host) ?? {};
      const strict = strictFlags.length > 0 && strictFlags.every((flag) => options[flag] ?? options.strict);
      members.set(path, new Set(strict ? fileNames : []));
    }
    return !members.get(path).has(resolve(file));
  });
}

function oxlint(...args) {
  // A config inside a package could turn the rules off for its files.
  const run = spawnSync(process.execPath, ["node_modules/oxlint/bin/oxlint", "--config=.oxlintrc.json", "--disable-nested-config", ...args], { encoding: "utf8", maxBuffer: 2 ** 28 });
  return { ...run, text: `${run.stdout ?? ""}${run.stderr ?? ""}${run.error ?? ""}`.trim() };
}

const list = (items) => items.slice(0, 10).map((item) => `\n    ${item}`).join("") + (items.length > 10 ? `\n    and ${items.length - 10} more` : "");

const files = await productFiles();
// packages/<name>/src, services/<name>/src, apps/<name>/{client,src}
const folders = [...new Set(files.map((file) => file.split("/").slice(0, 3).join("/")))];
const run = oxlint("--type-check", "--format=json", ...folders, CANARY);
let report;
try {
  report = JSON.parse(run.stdout);
} catch {
  stop(`Type-aware lint did not finish, so nothing was checked. Run npm ci, then try again. Oxlint said:\n${run.text || `(nothing, exit ${run.status ?? run.signal})`}`);
}

const found = {};
const canary = new Set();
const lostTypes = [];
const unexpected = [];
for (const { code, filename, message, help, labels } of report.diagnostics) {
  const name = /^typescript\((.+)\)$/.exec(code)?.[1];
  const rule = `@typescript-eslint/${name}`;
  const { line = 1, column = 1 } = labels?.[0]?.span ?? {};
  const text = [message, help].filter(Boolean).join(" ").replace(/\s+/g, " ");
  if (rules.includes(rule)) {
    if (filename === CANARY) canary.add(rule);
    else ((found[filename] ??= {})[rule] ??= []).push({ line, column, text });
  } else if (LOST_TYPES.has(name)) lostTypes.push(`${filename}:${line} ${text}`);
  else if (!/^TS\d+$/.test(name)) unexpected.push(`${filename}:${line} ${text}`);
}

const problems = [];
// The canary proves the top-level rules only.
const partial = ["extends", "overrides"].filter((key) => config[key]?.length);
const orphans = filesWithoutProject(files);
const silent = rules.filter((rule) => !canary.has(rule));
const disabled = files.filter((file) => /\/[/*]\s*oxlint-disable/.test(readFileSync(file, "utf8")));
if (partial.length) problems.push(`Remove ${partial.join(" and ")} from .oxlintrc.json. List every rule under "rules", so it applies to all production files.`);
if (rules.length === 0) problems.push("No rules are listed in .oxlintrc.json. Put them back.");
if (files.length === 0) problems.push("No production files were found. Check the file globs in eslint.config.mjs.");
if (unexpected.length) problems.push(`Oxlint could not read these files:${list(unexpected)}`);
if (lostTypes.length) problems.push(`Some imports have no types. Run npm ci, and npm ci --prefix services/bim-authority. If an import is wrong, fix it:${list(lostTypes)}`);
if (orphans.length) problems.push(`These files are in no strict TypeScript project. Name a package bim-*, or give a new service or app its own tsconfig.json (copy services/thermal-worker/tsconfig.json):${list(orphans)}`);
if (silent.length) problems.push(`These rules reported nothing in ${CANARY}. For a new rule, add an example it rejects. Otherwise keep "respectEslintDisableDirectives": false in .oxlintrc.json. If it is there, tsgolint did not run: run npm ci.${list(silent)}`);
const expected = new Set(files);
const linted = new Set(oxlint("--debug=files", ...folders).stdout.split("\n").filter(Boolean));
const skipped = files.filter((file) => !linted.has(file));
const extras = [...linted].filter((file) => !expected.has(file));
if (skipped.length || extras.length || report.number_of_files !== files.length + 1) problems.push(`Oxlint must check the same ${files.length} production files as ESLint, and it checked ${report.number_of_files - 1}. Match ignorePatterns in .oxlintrc.json to eslint.config.mjs.${skipped.length ? ` Skipped:${list(skipped)}` : ""}${extras.length ? ` Extra:${list(extras)}` : ""}`);
if (disabled.length) problems.push(`Remove the oxlint-disable comments and fix the types they hide:${list(disabled)}`);
if (problems.length) stop(`${problems.map((problem) => `- ${problem}`).join("\n\n")}\n\nType-aware lint is incomplete, so its counts can't be trusted. Fix the problem above first. ${BASELINE} was not compared or changed.`);

const next = {};
const stale = [];
let extra = 0;
let unsafe = false;
let promise = false;
for (const file of [...new Set([...Object.keys(allowances), ...Object.keys(found)])].sort()) {
  const lines = [];
  for (const rule of [...new Set([...Object.keys(allowances[file] ?? {}), ...Object.keys(found[file] ?? {})])].sort()) {
    const findings = found[file]?.[rule] ?? [];
    const allowed = allowances[file]?.[rule]?.count ?? 0;
    const count = Math.min(findings.length, allowed);
    if (count) (next[file] ??= {})[rule] = { count };
    if (findings.length < allowed) stale.push(`${file}: ${rule} allows ${allowed}, ${findings.length} left`);
    if (findings.length <= count) continue;
    extra += findings.length - count;
    promise ||= rule.endsWith("-promises");
    unsafe ||= rule.includes("/no-unsafe-");
    // ESLint's own layout, so ci-report.cjs can annotate the pull request.
    for (const { line, column, text } of findings) lines.push(`  ${line}:${column}  error  ${text}  ${rule}`);
    lines.push(`  ${findings.length} found, ${allowed} allowed for ${rule}`);
  }
  if (lines.length) console.error(`${resolve(file)}\n${lines.join("\n")}\n`);
}

if (prune) writeFileSync(BASELINE, `${JSON.stringify(next, null, 2)}\n`);
if (extra) {
  console.error(`${extra} new type-aware lint finding${extra === 1 ? "" : "s"}. Allowances are counts, so a listed file shows its older findings too. Yours are on the lines you changed.`);
  if (promise) console.error(`
Await the operation or catch the rejection and show what went wrong.
For a click handler, try () => { save().catch(showError); }.
Use \`void\` only if the operation already handles its own errors. It does not catch a rejection.`);
  if (unsafe) console.error(`
A value became \`any\`, so TypeScript no longer checks what you do with it. Fix the place where the type is lost:
  - JSON.parse or response.json(): keep the result \`unknown\` and check its shape.
  - new Map(), new Set() or []: give it type arguments.
  - Array.isArray() on a readonly array: it narrows to any[]. Keep using a variable with the declared type.`);
  console.error(`
Then run npm run lint:types again. CI rejects a higher count in ${BASELINE} and oxlint-disable comments.`);
  process.exitCode = 1;
}
if (stale.length && !prune) {
  // The command goes last: ci-report.cjs shows the last line on the pull request.
  console.error(`Fewer findings than ${BASELINE} allows:${list(stale)}\nRun npm run lint:types -- --prune and commit the lower counts.`);
  process.exitCode = 1;
}
if (!process.exitCode) {
  const total = Object.values(next).flatMap(Object.values).reduce((sum, { count }) => sum + count, 0);
  console.log(`Type-aware lint: ${files.length} files, no new findings, ${total} still allowed in ${BASELINE}.`);
}
