import { positiveInt, queryOptions, UsageError } from "./options";
import { z } from "zod";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { IFC4_ARCHITECTURE_SCHEMA, IFC_SCHEMA, Ifc4ArchitectureRefusal, exportIfc, exportIfc4Architecture } from "@permitzip/bim-ifc";
import { buildSheetSceneFor, canonicalJson, compareSheetNumbers, elementValues, FederationError, payloadDigest, sceneToSvg, type ModelState } from "@permitzip/bim-kernel";
import { compareSharedSiteClashes, RULESETS, type Ruleset } from "@permitzip/bim-lint";
import { extractErrorLineNumber, renderScriptRequests } from "@permitzip/bim-mcp";
import { runExample, runScriptThroughCoreTools, type CoreToolRun } from "@permitzip/bim-mcp/examples";
import { parseArgs as parseMcpArgs, startCli, starterModel, startInMemoryModelServer, type LocalPacksFactory } from "@permitzip/bim-mcp/local";
import { evaluateClashReport, KIT_EXAMPLES, kitExample } from "@permitzip/bim-script";
import { renderSheetPdf } from "@permitzip/bim-sheets";
import { elementKindRefusal, queryElements, summarizeModel, validationIssues } from "@permitzip/bim-sync";
import { DrawingArchiveError, reviewArchivedDrawingPairs } from "./drawing-archive";
import { ModelFileError, modelFileText, modelIdForPath, parseModelFile } from "./model-file";
import { runLocalSourceIntake } from "./source-intake";
import { SourceIntakeError } from "./source-intake-probe";
import { prepareNativeFederation, reviewNativeFederation } from "./federation-review";
import { makeQuantityPackage, makeQuantityPackageSet, QuantityPackageError, readQuantityPackageSelection } from "./quantity-package";
import { runProjectTemplate } from "./project-template";
import { runIssueVariantsCommand } from "./issue-variants";
import { runProjectIntake } from "./project-intake";

/**
 * `mutiny`: work with a model file without the editor, for scripting, CI and
 * agents that have a shell but no MCP. Every command wraps what the kit, the
 * kernel, the IFC package and the local host already do; it adds no
 * capability of its own and no MCP tool.
 *
 * A script runs in a local process with your own permissions, as
 * `mutinybim-script` and `npm run example` do: run only scripts you trust.
 * `run` previews; `--apply` is your own yes, and writes the file.
 */

export interface MutinyIo {
  readBlob?(path: string): Promise<Blob>;
  readFile(path: string): Promise<Uint8Array>;
  /** A file's bytes, or null when there is no such file. */
  readFileIfExists(path: string): Promise<Uint8Array | null>;
  /** Hosts with file aliases can recognize the same object behind different paths. */
  sameFile?(source: string, target: string): Promise<boolean>;
  writeFile(path: string, bytes: Uint8Array): Promise<void>;
  /** Publish complete bytes at a new path only. False if a file already occupies it. */
  writeNewFile?(path: string, bytes: Uint8Array): Promise<boolean>;
  stdout(text: string): void;
  stderr(text: string): void;
  /** The repository the local script runner runs scripts from (its kit and loader). */
  readonly repoRoot: string;
  /** ISO 8601 time for an IFC header; absent: now. */
  now?(): string;
  /** The add-on tool packs for `mutiny mcp` (off unless --packs names them, as in mutinybim-mcp). */
  readonly packsFor?: LocalPacksFactory;
  /** Resolves when `mutiny mcp` should stop (Ctrl+C in the bin). */
  untilStopped?(): Promise<void>;
  /** Cancellation and incremental agent progress. JSON stays on stdout. */
  readonly agentSignal?: AbortSignal;
  agentText?(text: string): void;
  /** The environment `mutiny agent` reads its endpoint file path and keys from (never argv). */
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** Asks the person at the terminal (`mutiny agent --approve ask`); "unavailable" when there is no terminal. */
  ask?(question: string): Promise<"yes" | "no" | "unavailable">;
}

export const USAGE = `usage: mutiny <command> [options]   (add --json to any command for one JSON answer on stdout)

  auth login --model <id> --links              also allow immediate IFC link changes
  files ifc-list | ifc-link <file> [--reference <id>] | ifc-update <id> --patch <json> | ifc-unlink <id>
  auth login --model <id> --files              allow Main file access and proposed edits
  files list --model <id> [--page <n>]         list uploaded sources and media
  files put <path> --model <id>                upload to shared model files
  files get <file-id> --model <id> --out <new path>
  files link <file-id> --model <id> --level <name> [--unit mm | --scale 1:100] [--page 1] [--apply]
  files reload <file-id> --model <id> --underlay <id> --expected <digest> [--unit mm] [--apply]
  auth login [--model <id> [--branch <id> | --member]]  browser sign-in, read only by default
  auth login --native --member --server <origin>  standalone account, use --native on each command
  auth token --model <id> [--branch <id>]       authorize a short-lived token for a pipe
  auth status | auth logout | model list        use --server <origin> for a compatible host
  info | query | check --model <id-or-url>      remote reads and model invariant checks
  run <script> --model <id> (--branch <id> | --main) [--apply]
  export ifc --model <id> --out <file.ifc> [--schema IFC4X3_ADD2|IFC4]
  render sheet <number> --server <origin> --model <id> --out <file.svg | .png | .pdf>

  new <file> [--example <name>] [--force]       make a model file: one empty level, or what an example script builds
  info <file>                                   what the model holds: levels, sheets, element counts, open issues
  query <file> [--kind a,b] [--level <name>] [--ids a,b] [--limit n]
                                                elements with the facts an agent plans an edit from
  federation prepare <plan.json> [--previous <milestone.json>]
                                                print a content-pinned milestone with no model or file changes
  federation compare <retained.json> <current.json> --retained-first <model.json> --retained-second <model.json>
    --current-first <model.json> --current-second <model.json> [--date YYYY-MM-DD] [--mode coordination|planned|observed]
    [--frame retained|current --out <new.glb>]   compare retained 3D milestones from exact sources in milestone order
  run <script.ts | example> --model <file> [--values <json>] [--apply]
                                                check and preview a script on the model; --apply writes the file
  check <file> [--ruleset ${RULESETS.join("|")}] [--strict] [--max n]
                                                model checks and the coordination check; exit 1 when something fails
  site-clashes <first.model.json> <second.model.json> --first-sha256 <sha256:hash> --second-sha256 <sha256:hash>
    --first-ids <id,id,...> --second-ids <id,id,...> --search-mm <n> [--section-z-mm <n>]
                                                inspect selected cross-source clashes in the common saved datum, without model edits
  export ifc <file> --out <file.ifc> [--schema IFC4X3_ADD2|IFC4] [--name <project name>] [--time <iso>]
  score import <file.ifc> [--out <score.json>] [--against <before.json>] [--no-shapes]
                                                how an IFC file comes in, per object: native, redrawn or linked and why, and how
                                                far each native body is from the original (10 mm, 2%); exit 1 when worse than --against
  score compare <before.json> <after.json>      exit 1 when a number got worse
  export quantities <file> --sheet <number | id> --schedule <view id> --revision <n>
                                                --out <file.zip> [--snapshot-sha256 <hash>]
  export quantities <file> --selection <pairs.json> --revision <n> --out <file.zip>
                                                exact sheet/schedule pairs from one saved revision
  render sheet <number | id> --model <file> --out <file.svg | .png | .pdf> [--dpi n]
  source <health | preview | apply | history | verify | undo-preview | undo> <manifest.json>
                                                review exact local source mounts and reversible aliases
  schedule gantt <file.xlsx> --layout <file.json> [--out <review.json>] [--evidence <cells.json>] [--json]
                                                read styled planned bands and cite their workbook cells, without editing a model
  review drawings <retained.model.json> <current.model.json>
    --retained-dxf <file.dxf> --retained-dxf-id <id> --retained-pdf <file.pdf> --retained-pdf-id <id>
    --current-dxf <file.dxf> --current-dxf-id <id> --current-pdf <file.pdf> --current-pdf-id <id>
                                                reopen exact originals and pinned PDF pages without editing or copying any file
  plot-receipt <author.pdf> --expect <review.json> [--out <receipt.json>]
  template help                                 preview a value-free reference template or scaffold a new workspace
  variants help                                prepare two restricted review PDFs from one retained snapshot
  intake help                                   read the project intake board or preview a discipline brief
  mcp <file> [mutinybim-mcp options: --http --port --approve --read-only --no-scripts --runner --packs]
                                                the tool server on this file; each saved change is written to it
  agent "<task>" --model-server ws://host:port/sync --model <id> [--endpoint <ai-endpoint.json>] [--approve ask|checks]
    [--max-steps n]                             an AI works on a running model through the core tools; keys come from
                                                the environment variable the endpoint file names; ask: you approve each edit
  audience-preflight <request.json> [--receipt <digest> --out <new-local-dir>]
  title-block-review <original.pdf> --expect <review.json>
  examples                                      the example scripts \`new --example\` and \`run\` take`;

/** The command was understood and can't be done as asked: the message says why and what to do. */
class Refusal extends Error {}

const BOOLEAN_FLAGS = new Set(["apply", "json", "strict", "force", "links", "files", "member", "main", "native", "no-shapes"]);

export interface Parsed {
  readonly positional: readonly string[];
  readonly named: ReadonlyMap<string, string>;
  readonly on: ReadonlySet<string>;
}

function parseFlags(args: readonly string[]): Parsed {
  const positional: string[] = [];
  const named = new Map<string, string>();
  const on = new Set<string>();
  for (let i = 0; i < args.length; i++) {
    const a = args[i] ?? "";
    if (!a.startsWith("--")) {
      positional.push(a);
      continue;
    }
    const name = a.slice(2);
    if (BOOLEAN_FLAGS.has(name)) {
      on.add(name);
      continue;
    }
    const value = args[i + 1];
    if (value === undefined || value.startsWith("--")) throw new UsageError(`--${name} needs a value.`);
    if (named.has(name) && named.get(name) !== value) throw new UsageError(`Give --${name} a single value.`);
    named.set(name, value);
    i++;
  }
  return { positional, named, on };
}

const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const encode = (text: string) => new TextEncoder().encode(text);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

async function readModel(io: MutinyIo, path: string | undefined): Promise<ModelState> {
  if (!path) throw new UsageError("Name the model file.");
  const bytes = await io.readFileIfExists(path);
  if (!bytes) throw new ModelFileError(`There is no file ${path}. Make one with \`mutiny new ${path}\`.`);
  return parseModelFile(decode(bytes), path);
}

/** Writes the model, keeping the file it replaces as `<file>.bak` (one step back: copy it over the file). */
async function saveModel(io: MutinyIo, path: string, model: ModelState): Promise<string> {
  const before = await io.readFileIfExists(path);
  const backup = `${path}.bak`;
  if (before) await io.writeFile(backup, before);
  await io.writeFile(path, encode(modelFileText(model)));
  return backup;
}

function kindCounts(model: ModelState): Record<string, number> {
  const kinds: Record<string, number> = {};
  for (const el of elementValues(model.elements)) if (!("deleted" in el && el.deleted)) kinds[el.kind] = (kinds[el.kind] ?? 0) + 1;
  return kinds;
}

const countsText = (kinds: Readonly<Record<string, number>>) =>
  Object.entries(kinds)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([k, n]) => `${n} ${k}`)
    .join(", ") || "nothing yet";

function levelsOf(model: ModelState) {
  return elementValues(model.elements)
    .flatMap((el) => (el.kind === "level" ? [{ id: el.id, name: el.name, elevationMm: el.elevationMm }] : []))
    .sort((a, b) => a.elevationMm - b.elevationMm);
}

function sheetsOf(model: ModelState) {
  return elementValues(model.elements)
    .flatMap((el) => (el.kind === "sheet" && !el.deleted ? [{ id: el.id, number: el.number, title: el.title }] : []))
    .sort(compareSheetNumbers);
}

function exampleNames(): string {
  return KIT_EXAMPLES.map((e) => e.name).join(", ");
}

export type Out = (json: unknown, text?: string) => void;

// ---------------------------------------------------------------- commands

async function cmdNew(io: MutinyIo, p: Parsed, out: Out): Promise<number> {
  const file = p.positional[0];
  if (!file) throw new UsageError("mutiny new <file> [--example <name>]");
  if (!p.on.has("force") && (await io.readFileIfExists(file))) throw new Refusal(`${file} is already there. Give --force to replace it, or another name.`);
  const modelId = modelIdForPath(file);
  const exampleName = p.named.get("example");
  let model: ModelState;
  let made: string;
  if (exampleName) {
    const example = kitExample(exampleName);
    if (!example) throw new Refusal(`There is no example "${exampleName}". Examples: ${exampleNames()}.`);
    const run = await runExample(example.source, { repoRoot: io.repoRoot, modelId });
    model = run.model;
    made = `${run.label || example.title} (${plural(run.steps, "edit")})`;
  } else {
    model = starterModel(modelId);
    made = "one level, Level 1, to start from";
  }
  await io.writeFile(file, encode(modelFileText(model)));
  const kinds = kindCounts(model);
  out({ status: "made", file, modelId, revision: model.revision, countsByKind: kinds }, `Made ${file} (model ${modelId}): ${made}.\n  it holds: ${countsText(kinds)}`);
  return 0;
}

async function cmdInfo(io: MutinyIo, p: Parsed, out: Out): Promise<number> {
  const file = p.positional[0];
  const model = await readModel(io, file);
  const summary = summarizeModel(model);
  const levels = levelsOf(model);
  const sheets = sheetsOf(model);
  const lines = [
    `${file}: model ${summary.modelId}, revision ${summary.revision}, ${plural(summary.elementCount, "element")}`,
    `  levels: ${levels.map((l) => `${l.name} (${Math.round(l.elevationMm)} mm)`).join(", ") || "none"}`,
    `  sheets: ${sheets.map((s) => `${s.number} ${s.title}`).join(", ") || "none"}`,
    `  holds: ${countsText(kindCounts(model))}`,
    ...(summary.routedSystems.length > 0 ? [`  routed systems: ${summary.routedSystems.map((s) => `${s.name} (${s.system})`).join(", ")}`] : []),
    `  open issues: ${summary.openIssues}${summary.openIssues > 0 ? ` (see them with \`mutiny check ${file}\`)` : ""}`,
  ];
  out({ file, ...summary, levels, sheets }, lines.join("\n"));
  return 0;
}

async function cmdQuery(io: MutinyIo, p: Parsed, out: Out): Promise<number> {
  const options = queryOptions(p.named);
  const model = await readModel(io, p.positional[0]);
  const unknownKinds = options.kinds ? elementKindRefusal(model, options.kinds) : null;
  if (unknownKinds) throw new Refusal(unknownKinds);
  const result = queryElements(model, options);
  const rows = result.rows.map((r) => `  ${r.id}  ${r.kind}  ${r.area}  ${Object.entries(r.facts).map(([k, v]) => `${k}=${String(v)}`).join(" ")}`);
  out(result, [`${plural(result.total, "element")} match; showing ${result.rows.length}.`, ...rows].join("\n"));
  return 0;
}

async function readScript(io: MutinyIo, p: Parsed) {
  const target = p.positional[0];
  if (!target || !p.named.has("model")) throw new UsageError("mutiny run <script.ts | example> --model <file or id> [--values <json>] [--apply]");
  const bytes = await io.readFileIfExists(target);
  const source = bytes ? decode(bytes) : kitExample(target)?.source;
  if (!source) throw new Refusal(`There is no script file ${target}, and no example by that name. Examples: ${exampleNames()}.`);
  const raw = p.named.get("values");
  try {
    const values = raw === undefined ? undefined : z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).parse(JSON.parse(raw));
    return { source, values, apply: p.on.has("apply") };
  } catch {
    throw new UsageError(`--values is a JSON object of strings, numbers or booleans, e.g. '{"floors": 2}'.`);
  }
}

/** The local host and its script store close before this output is read.
 * Keep kit advice, but point session-specific lookups at the user's source. */
function localStage(body: CoreToolRun["checked"], target: string): CoreToolRun["checked"] {
  const { script_id: id, fix_hint: _hint, fix_with: _fix, retry_with: _retry, next, ...rest } = body;
  if (body.status === "ok" || body.status === "previewed" || body.status === "reported" || typeof next !== "string") return rest;
  if (typeof id !== "string" || !next.includes(JSON.stringify(id))) return { ...rest, next };
  const line = typeof body.message === "string" ? extractErrorLineNumber(body.message) : null;
  return { ...rest, next: `Inspect ${JSON.stringify(target)}${line ? ` at line ${line}` : ""}.` };
}

/** "\n    next: …" when an answer names the one step that fixes it (the kit's `next` convention). */
function nextLine(value: unknown): string {
  const next = typeof value === "object" && value !== null ? (value as { next?: unknown }).next : undefined;
  return typeof next === "string" && next.length > 0 ? `\n    next: ${next}` : "";
}

/** What a stage said, in words: its message, or its findings, each with its `next` step when it has one. */
function stageMessage(run: CoreToolRun): string {
  if (run.stage === "bim_check_output") {
    const findings = Array.isArray(run.checked.findings) ? run.checked.findings : [];
    if (findings.length === 0) return `${String(run.checked.message ?? JSON.stringify(run.checked))}${nextLine(run.checked)}`;
    return findings.map((f) => `${typeof f === "object" && f !== null && "message" in f ? String((f as { message: unknown }).message) : JSON.stringify(f)}${nextLine(f)}`).join("\n  ");
  }
  const body = run.stage === "bim_run_script" ? run.preview : run.applied;
  return `${String(body?.message ?? JSON.stringify(body))}${nextLine(body)}`;
}

/** A preview's counts: " (creates 1, edits 0, deletes 0)". */
function changesText(changes: unknown): string {
  if (typeof changes !== "object" || changes === null) return "";
  const parts = Object.entries(changes).filter(([, v]) => typeof v === "number").map(([k, v]) => `${k} ${String(v)}`);
  return parts.length > 0 ? ` (${parts.join(", ")})` : "";
}

/** A preview's quantity changes, one line each ("+20 ft of walls"). */
function quantitiesText(checks: unknown): string {
  if (!Array.isArray(checks)) return "";
  const lines = checks.flatMap((c: unknown) => (typeof c === "object" && c !== null && Array.isArray((c as { quantity_changes?: unknown }).quantity_changes) ? (c as { quantity_changes: unknown[] }).quantity_changes.map(String) : []));
  return lines.map((l) => `\n  ${l}`).join("");
}

async function cmdRun(io: MutinyIo, p: Parsed, out: Out): Promise<number> {
  const { source, values, apply } = await readScript(io, p);
  const file = p.named.get("model") ?? "";
  const model = await readModel(io, file);
  const result = await runScriptThroughCoreTools(model, source, { repoRoot: io.repoRoot, apply, values, acceptReports: true });
  const target = p.positional[0] ?? "the local script";
  const run = {
    ...result,
    checked: localStage(result.checked, target),
    preview: result.preview && localStage(result.preview, target),
    applied: result.applied && localStage(result.applied, target),
  };
  // apply_with tells an MCP caller which tool to call. Locally --apply is that step.
  const { apply_with: _applyWith, ...preview } = run.preview ?? {};
  if (preview.kind === "part_types" && preview.status === "previewed") {
    const message = "This script creates library parts. Open Library → New part → Script to review and save them. The model file is unchanged.";
    out({ ...preview, status: apply ? "refused" : "previewed", file, message, nothing_changed: true }, message);
    return apply ? 1 : 0;
  }
  if (!run.ok) {
    if (run.applied?.status === "pending" || run.applied?.apply_pending === true) {
      const message = `The apply is unconfirmed. No changes were written to ${file}.`;
      out({ status: "pending", stage: run.stage, applied: run.applied, file, message }, message);
      return 1;
    }
    const stage = { bim_check_output: "The check found problems", bim_run_script: "The script didn't preview", bim_apply_output: "The apply didn't save", bim_save_part_type: "The library save failed" }[run.stage];
    out({ status: "failed", stage: run.stage, checked: run.checked, preview: run.preview ? preview : null, applied: run.applied, file, nothing_changed: true }, `${stage}; ${file} is unchanged.\n  ${stageMessage(run)}`);
    return 1;
  }
  if (preview.status === "reported") {
    out({ ...preview, file, nothing_changed: true }, `${JSON.stringify(preview.report, null, 2)}\nNothing was saved.`);
    return 0;
  }
  const head = `${String(preview.label ?? "The script")}: ${plural(Number(preview.steps ?? 0), "edit")}${changesText(preview.changes)}${quantitiesText(preview.checks)}`;
  if (!apply) {
    out({ ...preview, status: "previewed", file, nothing_changed: true }, `${head}\nNothing was saved. Run it again with --apply to write ${file} (one step: the file before is kept as ${file}.bak).`);
    return 0;
  }
  const backup = await saveModel(io, file, run.model);
  out(
    { ...preview, status: "saved", file, backup, revision: run.model.revision },
    `${head}\nSaved ${file} (revision ${model.revision} → ${run.model.revision}). To undo, copy ${backup} back over it.\n  it holds: ${countsText(kindCounts(run.model))}`,
  );
  return 0;
}

async function cmdFederation(io: MutinyIo, p: Parsed, out: Out): Promise<number> {
  const [action, oldPath, nextPath] = p.positional;
  if ([...p.on].some((flag) => flag !== "json")) throw new UsageError("Federation never edits the input models.");
  if (action === "prepare" && oldPath && p.positional.length === 2) {
    if ([...p.named.keys()].some((flag) => flag !== "previous")) throw new UsageError("Milestone preparation accepts only --previous.");
    const result = await prepareNativeFederation(io, oldPath, p.named.get("previous"));
    out(result, JSON.stringify(result, null, 2));
    return 0;
  }
  if (action !== "compare" || !oldPath || !nextPath || p.positional.length !== 3) {
    throw new UsageError("Use mutiny federation prepare or mutiny federation compare.");
  }
  const flags = ["retained-first", "retained-second", "current-first", "current-second", "date", "mode", "frame", "out"];
  for (const flag of p.named.keys()) if (!flags.includes(flag)) throw new UsageError(`--${flag} is not a federation comparison option.`);
  const a = p.named.get("retained-first"), b = p.named.get("retained-second");
  const c = p.named.get("current-first"), d = p.named.get("current-second");
  if (!a || !b || !c || !d) throw new UsageError("Name all four original snapshots in the same order as the sources in their milestones.");
  const mode = p.named.get("mode") ?? "coordination";
  if (mode !== "coordination" && mode !== "planned" && mode !== "observed") throw new UsageError("Choose coordination, planned or observed mode.");
  const frame = p.named.get("frame"), target = p.named.get("out"), date = p.named.get("date");
  if ((frame || target) && (!target || (frame !== "retained" && frame !== "current"))) {
    throw new UsageError("To write a GLB, give both --frame retained|current and --out <new.glb>.");
  }
  const result = await reviewNativeFederation(io, {
    retainedMilestone: oldPath, currentMilestone: nextPath, retainedModels: [a, b], currentModels: [c, d], mode,
    ...(date && { date }), ...(target && (frame === "retained" || frame === "current") && { output: { frame, path: target } }),
  });
  out(result, `Verified both pinned disciplines at ${result.retained.date} and ${result.current.date} in ${result.frameId}. Use --json to read members and their separate planned and observed states.`);
  return 0;
}

async function cmdCheck(io: MutinyIo, p: Parsed, out: Out): Promise<number> {
  const file = p.positional[0];
  const model = await readModel(io, file);
  const ruleset = (p.named.get("ruleset") ?? "coordination") as Ruleset;
  if (!(RULESETS as readonly string[]).includes(ruleset)) throw new UsageError(`--ruleset is ${RULESETS.join(", ")}; not ${ruleset}.`);
  const max = positiveInt(p.named.get("max"), "max", 50);
  const strict = p.on.has("strict");
  const model_checks = validationIssues(model, max);
  const coordination = evaluateClashReport(model, { ruleset, detail: "compact", maxFindings: Math.min(100, max) });
  const failing = model_checks.total + coordination.by_severity.error + (strict ? coordination.by_severity.warning : 0);
  const ok = failing === 0;
  const lines = [
    `Model checks: ${plural(model_checks.total, "open issue")}`,
    ...model_checks.issues.map((i) => `  [${i.code}] ${i.message}`),
    `Coordination (${ruleset}): ${plural(coordination.by_severity.error, "error")}, ${plural(coordination.by_severity.warning, "warning")}, ${coordination.by_severity.info} info`,
    ...(coordination.findings ?? []).map((f) => ("rule" in f ? `  ${f.severity} [${f.rule}] ${f.message}` : "")),
    ok
      ? `PASS: ${file} has no open issues and no coordination errors${strict ? " or warnings" : ""}.`
      : `FAIL: ${plural(failing, "problem")} to fix in ${file}${strict ? " (--strict counts warnings)" : ""}.`,
  ];
  out({ status: ok ? "pass" : "fail", file, ruleset, strict, model_checks, coordination }, lines.join("\n"));
  return ok ? 0 : 1;
}

async function cmdSiteClashes(io: MutinyIo, p: Parsed, out: Out): Promise<number> {
  const [first, second] = p.positional;
  const flags = ["first-sha256", "second-sha256", "first-ids", "second-ids", "search-mm"];
  if (!first || !second || p.positional.length !== 2 || flags.some((key) => !p.named.get(key)) ||
    [...p.named.keys()].some((key) => !flags.includes(key) && key !== "section-z-mm") || [...p.on].some((flag) => flag !== "json")) {
    throw new UsageError("Use mutiny site-clashes with two saved models, their source hashes, both sets of element IDs, and a search distance in millimetres.");
  }
  async function reopen(path: string, label: "first" | "second") {
    const bytes = await io.readFileIfExists(path);
    if (!bytes) throw new Refusal(`The selected ${label} model is unavailable.`);
    const digest = payloadDigest(bytes);
    if (digest !== p.named.get(`${label}-sha256`)) throw new Refusal(`The ${label} model bytes do not match the selected source hash.`);
    return { digest, model: parseModelFile(decode(bytes), path), ids: p.named.get(`${label}-ids`)!.split(",").map((id) => id.trim()) };
  }
  const [a, b] = await Promise.all([reopen(first, "first"), reopen(second, "second")]);
  try {
    const section = p.named.get("section-z-mm");
    const result = compareSharedSiteClashes(a.model, b.model, a.ids, b.ids, Number(p.named.get("search-mm")),
      section === undefined ? undefined : Number(section));
    out({ ...result, first: { ...result.first, sha256: a.digest }, second: { ...result.second, sha256: b.digest } },
      `Found ${plural(result.candidates.length, "candidate")} in the selected shared-site evidence. ${result.pairs.unavailable} unavailable pairs. This is not a clearance check.`);
    return 0;
  } catch (error) {
    throw new Refusal(error instanceof Error ? error.message : String(error));
  }
}

async function cmdReview(io: MutinyIo, p: Parsed, out: Out): Promise<number> {
  const [kind, retained, current] = p.positional;
  if (kind !== "drawings" || !retained || !current || p.positional.length !== 3 || [...p.on].some((flag) => flag !== "json")) {
    throw new UsageError("Use mutiny review drawings <retained.model.json> <current.model.json> with both original file pairs and underlay ids.");
  }
  const flags = ["retained-dxf", "retained-dxf-id", "retained-pdf", "retained-pdf-id", "current-dxf", "current-dxf-id", "current-pdf", "current-pdf-id"];
  for (const flag of p.named.keys()) if (!flags.includes(flag)) throw new UsageError(`--${flag} is not a drawing review option.`);
  for (const flag of flags) if (!p.named.get(flag)?.trim()) throw new UsageError(`--${flag} is required for drawing review.`);
  async function bytes(path: string) {
    const data = await io.readFileIfExists(path);
    if (!data) throw new Refusal(`The selected archive file is unavailable: ${path}`);
    return data;
  }
  async function openPair(modelPath: string, label: "retained" | "current") {
    const [modelBytes, dxf, pdf] = await Promise.all([
      bytes(modelPath), bytes(p.named.get(`${label}-dxf`)!), bytes(p.named.get(`${label}-pdf`)!),
    ]);
    return {
      modelPath, modelBytes,
      dxf: { underlayId: p.named.get(`${label}-dxf-id`)!, bytes: dxf },
      pdf: { underlayId: p.named.get(`${label}-pdf-id`)!, bytes: pdf },
    };
  }
  const [before, after] = await Promise.all([openPair(retained, "retained"), openPair(current, "current")]);
  const receipt = await reviewArchivedDrawingPairs(before, after);
  out(receipt, `Verified four original files and both pinned PDF pages for ${receipt.modelId} revisions ${receipt.retained.modelRevision} and ${receipt.current.modelRevision}. Receipt ${receipt.digest}.`);
  return 0;
}

function checkLocalExport(p: Parsed, options: readonly string[]): void {
  if (p.positional.length !== 2) throw new UsageError("Give one local model file to export.");
  for (const key of [...p.named.keys(), ...p.on]) {
    if (key !== "json" && key !== "out" && !options.includes(key)) throw new UsageError(`Unsupported export option --${key} for ${p.positional[0]}.`);
  }
}

async function cmdExport(io: MutinyIo, p: Parsed, out: Out, remote?: ModelState): Promise<number> {
  const [format, file] = p.positional;
  if (format === "quantities") {
    checkLocalExport(p, ["sheet", "schedule", "selection", "revision", "snapshot-sha256"]);
    const sheet = p.named.get("sheet");
    const viewId = p.named.get("schedule");
    const selection = p.named.get("selection");
    const target = p.named.get("out");
    const revision = p.named.get("revision") ?? "";
    const snapshotSha256 = p.named.get("snapshot-sha256");
    if (!file || (selection !== undefined ? !selection.trim() || sheet !== undefined || viewId !== undefined : !sheet || !viewId) ||
        !target || !/\.zip$/i.test(target) || !/^\d+$/.test(revision) ||
        !Number.isSafeInteger(Number(revision)) || (snapshotSha256 !== undefined && !/^[0-9a-f]{64}$/.test(snapshotSha256))) {
      throw new UsageError("mutiny export quantities <file> (--sheet <number | id> --schedule <view id> | --selection <pairs.json>) --revision <n> --out <file.zip> [--snapshot-sha256 <hash>]");
    }
    if (!io.writeNewFile) throw new Refusal("This host cannot write a new package without replacing an existing file.");
    if (await io.readFileIfExists(target)) throw new Refusal(`${target} is already there. Choose another filename.`);
    const model = await readModel(io, file);
    const snapshot = { revision: Number(revision), ...(snapshotSha256 === undefined ? {} : { snapshotSha256 }) };
    const picked = selection ? readQuantityPackageSelection(await io.readFile(selection)) : undefined;
    const packed = picked ? await makeQuantityPackageSet(model, { ...snapshot, selections: picked }) :
      await makeQuantityPackage(model, { ...snapshot, sheet: sheet!, viewId: viewId! });
    if (!await io.writeNewFile(target, packed.bytes)) throw new Refusal(`${target} is already there. Choose another filename.`);
    out({ status: "written", file: target, receipt: packed.receipt }, picked
      ? `Wrote ${target}: ${plural(picked.length, "sheet/schedule pair")} from revision ${model.revision}.`
      : `Wrote ${target}: quantity workbook, drawing and report for ${sheet}, revision ${model.revision}.`);
    return 0;
  }
  if (format !== "ifc") throw new UsageError("mutiny export ifc <file> --out <file.ifc>, or mutiny export quantities.");
  if (!remote) checkLocalExport(p, ["schema", "name", "time"]);
  const target = p.named.get("out");
  if (!target) throw new UsageError("Give --out <file.ifc>.");
  const schema = p.named.get("schema")?.toUpperCase() ?? IFC_SCHEMA;
  if (schema !== IFC_SCHEMA && schema !== IFC4_ARCHITECTURE_SCHEMA) throw new UsageError("--schema takes IFC4X3_ADD2 or IFC4 (bounded walls and hosted openings).");
  const model = remote ?? await readModel(io, file);
  if (!remote && file && (resolve(file) === resolve(target) || await io.sameFile?.(file, target))) {
    throw new Refusal("The IFC output would replace the input model. Choose another filename.");
  }
  const fileName = target.split(/[\\/]/).pop() ?? target;
  const writeIfc = schema === IFC4_ARCHITECTURE_SCHEMA ? exportIfc4Architecture : exportIfc;
  const result = writeIfc({ model, project: { id: model.modelId, name: p.named.get("name") ?? model.modelId }, timeStamp: p.named.get("time") ?? (io.now ? io.now() : new Date().toISOString()), fileName });
  await io.writeFile(target, result.bytes);
  const c = result.report.counts;
  const warnings = result.report.warnings;
  out(
    { status: "written", file: target, bytes: result.bytes.length, report: result.report },
    [`Wrote ${target}: ${c.elements} elements on ${plural(c.storeys, "storey")}, ${plural(c.spaces, "space")}, ${plural(c.zones, "zone")}, ${plural(c.systems, "system")}.`, ...(warnings.length > 0 ? [`  ${plural(warnings.length, "thing")} to look at:`, ...warnings.slice(0, 20).map((w) => `    ${w}`)] : []), ...(result.report.notes ?? []).map((n) => `  ${n}`)].join("\n"),
  );
  return 0;
}

async function cmdRender(io: MutinyIo, p: Parsed, out: Out, remote?: ModelState): Promise<number> {
  const [what, which] = p.positional;
  const file = p.named.get("model");
  const target = p.named.get("out");
  if (what !== "sheet" || !file || !target) throw new UsageError("mutiny render sheet <number | id> --model <file> --out <file.svg | .png | .pdf>");
  const model = remote ?? await readModel(io, file);
  const sheets = sheetsOf(model);
  const want = (which ?? "").toLowerCase();
  const sheet = sheets.find((s) => s.id.toLowerCase() === want) ?? sheets.find((s) => s.number.toLowerCase() === want);
  if (!sheet) throw new Refusal(sheets.length > 0 ? `${file} has no sheet ${which ?? "(none named)"}. Its sheets: ${sheets.map((s) => `${s.number} (${s.title})`).join(", ")}.` : `${file} has no sheets yet.`);
  const ext = (target.match(/\.([a-z]+)$/i)?.[1] ?? "").toLowerCase();
  const scene = () => buildSheetSceneFor(model, sheet.id, { projectName: model.modelId, projectNumber: "", firmName: "" });
  let bytes: Uint8Array;
  if (ext === "svg") bytes = encode(sceneToSvg(scene()));
  else if (ext === "png") {
    const dpi = positiveInt(p.named.get("dpi"), "dpi", 150);
    const [image] = await renderScriptRequests(model, [{ kind: "sheet", targetId: sheet.id, label: sheet.number, dpi, maxPx: 8000 }]);
    if (!image) throw new Error(`Sheet ${sheet.number} didn't render.`);
    bytes = image.png;
  } else if (ext === "pdf") {
    const snapshotSha256 = createHash("sha256").update(canonicalJson(model)).digest("hex");
    bytes = (await renderSheetPdf(scene(), { title: `${sheet.number} ${sheet.title}`, modelRevision: model.revision, snapshotSha256, renderer: "mutiny" })).bytes;
  } else throw new UsageError(`--out ends in .svg, .png or .pdf; not ${target}.`);
  await io.writeFile(target, bytes);
  out({ status: "written", file: target, sheet, bytes: bytes.length }, `Wrote ${target}: sheet ${sheet.number} ${sheet.title}.`);
  return 0;
}

async function cmdMcp(io: MutinyIo, rest: readonly string[]): Promise<number> {
  const [file, ...flags] = rest;
  if (!file || file.startsWith("--")) throw new UsageError("mutiny mcp <file> [--http [--port 3333]] [--approve ask|auto] [--read-only] [--no-scripts] [--runner local|container] [--packs <family,…>]");
  if (flags.includes("--model") || flags.includes("--model-server")) throw new UsageError("mutiny mcp serves the one model in its file; --model and --model-server are mutinybim-mcp's.");
  const options = parseMcpArgs(flags);
  if ("error" in options) throw new UsageError(options.error.replace(/usage: mutinybim-mcp.*/s, "").trim());
  const model = await readModel(io, file);
  let backedUp = false;
  let writing: Promise<void> = Promise.resolve();
  const server = startInMemoryModelServer({
    seededModelsOnly: true,
    readSavedFile: () => readModel(io, file),
    onCommit: (head) => {
      const saved = (async () => {
        if (!backedUp) {
          const before = await io.readFileIfExists(file);
          if (before) await io.writeFile(`${file}.bak`, before);
          backedUp = true;
        }
        await io.writeFile(file, encode(modelFileText(head)));
        io.stderr(`[mutiny] saved ${file} at revision ${head.revision}`);
      })();
      // The sequencer sees a failed write and may retry. Shutdown only waits for I/O.
      writing = saved.catch(() => {});
      return saved;
    },
  });
  await server.seed(model);
  const started = await startCli({ ...options, models: [model.modelId] }, io.repoRoot, io.packsFor, { server, where: `the model file ${file} (each saved change is written to it; the file as it was is kept as ${file}.bak)` });
  io.stderr(`[mutiny] serving ${file} (model ${model.modelId})${started.url ? ` at ${started.url}` : " on stdio"}. Stop with Ctrl+C.`);
  try {
    await (io.untilStopped ? io.untilStopped() : new Promise<void>(() => {}));
  } finally {
    await started.close();
    await writing;
  }
  return 0;
}

function cmdExamples(out: Out): number {
  out(
    KIT_EXAMPLES.map(({ name, title, builds, topics }) => ({ name, title, builds, topics })),
    [...KIT_EXAMPLES.map((e) => `  ${e.name.padEnd(36)} ${e.builds}`), "", "Make a model from one: mutiny new office.model.json --example small-office"].join("\n"),
  );
  return 0;
}

/** Runs one `mutiny` command; resolves with the exit code (0 done, 1 failed or found problems, 2 not understood). */
export async function runMutiny(argv: readonly string[], io: MutinyIo): Promise<number> {
  const [command, ...rest] = argv;
  if (!command || command === "help" || command === "--help" || command === "-h") {
    (command ? io.stdout : io.stderr)(USAGE);
    return command ? 0 : 2;
  }
  try {
    if (command === "schedule") {
      if (rest[0] !== "gantt") throw new UsageError("Use mutiny schedule gantt.");
      return await (await import("./styled-gantt")).runStyledGanttCommand(rest.slice(1), io);
    }
    // The kernel carries no trade: duct, pipe and wire are first-party add-ons, installed before any model is read.
    installFirstPartyAddOns();
    if (command === "mcp") return await cmdMcp(io, rest);
    if (command === "agent") {
      const { AgentRefusal, AgentUsageError, runAgentCommand } = await import("./agent-command");
      try {
        return await runAgentCommand(rest, io);
      } catch (err) {
        if (err instanceof AgentUsageError) throw new UsageError(err.message);
        if (err instanceof AgentRefusal) throw new Refusal(err.message);
        throw err;
      }
    }
    if (command === "template") return await runProjectTemplate(rest, io);
    if (command === "variants") return await runIssueVariantsCommand(rest, io);
    if (command === "intake") return await runProjectIntake(rest, io);
    const parsed = parseFlags(rest);
    const json = parsed.on.has("json");
    const out: Out = (body, text) => io.stdout(json || text === undefined ? JSON.stringify(body, null, 2) : text);
    if (command === "auth" || command === "files" || command === "model" ||
        (["info", "query", "check", "export"].includes(command) && parsed.named.has("model")) ||
        parsed.named.has("server") || parsed.named.has("branch") || parsed.on.has("main") || parsed.on.has("native") || parsed.on.has("member")) {
      if (!["auth", "files", "model", "info", "query", "check", "run", "render", "export"].includes(command)) throw new UsageError("Unsupported remote command.");
      try {
        const result = await (await import("./remote")).runRemote(command, parsed, io, out, () => readScript(io, parsed));
        if (typeof result === "object" && "modelId" in result) {
          return command === "export" ? await cmdExport(io, parsed, out, result) : await cmdRender(io, parsed, out, result);
        }
        if (typeof result === "number") return result;
        io.stderr(result.message);
        return result.kind === "usage" ? 2 : 1;
      } catch (error) {
        if (error instanceof Refusal || error instanceof UsageError) throw error;
        // Never print raw network or validation errors. They may include credentials.
        const { name, code } = (error ?? {}) as NodeJS.ErrnoException;
        if (name === "TimeoutError") io.stderr("The server request timed out. Check the connection and try again.");
        else if (error instanceof Ifc4ArchitectureRefusal) io.stderr("The snapshot does not fit the bounded IFC4 profile. No file was written. Use IFC4X3_ADD2 for the full model.");
        else if (error instanceof z.ZodError) io.stderr("Unexpected response. Check that the server and CLI versions are compatible.");
        else if (name === "SyntaxError") io.stderr("Could not parse the input or server response.");
        else if (code && ["ENOSPC", "EACCES", "ENOENT", "EROFS", "EISDIR"].includes(code)) io.stderr(`File operation failed (${code}). Check the path, permissions and free space.`);
        else io.stderr("Remote command failed. Check the server, your login and the output path.");
        return 1;
      }
    }
    switch (command) {
      case "source": {
        const [action, manifest, ...extra] = parsed.positional;
        const allowed = action === "apply" ? ["approve-digest"] : action === "undo" ? ["receipt", "approve-digest"]
          : action === "undo-preview" ? ["receipt"] : action === "verify" ? ["alias"] : [];
        if (!action || !manifest || extra.length || !["health", "preview", "apply", "history", "verify", "undo-preview", "undo"].includes(action)) {
          throw new UsageError("mutiny source <health | preview | apply | history | verify | undo-preview | undo> <manifest.json>");
        }
        if ([...parsed.named.keys()].some((flag) => !allowed.includes(flag)) || [...parsed.on].some((flag) => flag !== "json")) {
          throw new UsageError("This source command has an unknown option. Use --approve-digest for apply or undo, --receipt for undo actions, or --alias for verify.");
        }
        const result = await runLocalSourceIntake(action, manifest, parsed.named);
        out(result, JSON.stringify(result, null, 2));
        return "status" in result && (result.status === "stale" || result.status === "not-checked") ? 1 : 0;
      }
      case "federation":
        try {
          return await cmdFederation(io, parsed, out);
        } catch (error) {
          if (error instanceof FederationError) throw new Refusal(error.message);
          throw error;
        }
      case "site-clashes":
        return await cmdSiteClashes(io, parsed, out);
      case "new":
        return await cmdNew(io, parsed, out);
      case "info":
        return await cmdInfo(io, parsed, out);
      case "query":
        return await cmdQuery(io, parsed, out);
      case "run":
        return await cmdRun(io, parsed, out);
      case "check":
        return await cmdCheck(io, parsed, out);
      case "export":
        return await cmdExport(io, parsed, out);
      case "render":
        return await cmdRender(io, parsed, out);
      case "review":
        return await cmdReview(io, parsed, out);
      case "plot-receipt": {
        const [file] = parsed.positional, expectation = parsed.named.get("expect");
        const dest = parsed.named.get("out");
        if (!file || parsed.positional.length !== 1 || !expectation) throw new UsageError("Use mutiny plot-receipt <author.pdf> --expect <review.json> [--out <receipt.json>].");
        if (dest && !dest.toLowerCase().endsWith(".json")) throw new UsageError("Write the receipt to a new .json file, separate from the author PDF.");
        if (dest && await io.readFileIfExists(dest) !== null) throw new Refusal("Choose a new receipt filename. Existing files are not overwritten.");
        const { drawings } = await import("@permitzip/bim-mcp-packs");
        const receipt = await drawings.inspectReceivedPlot(await io.readFile(file), JSON.parse(decode(await io.readFile(expectation))));
        const result = JSON.stringify(receipt, null, 2) + "\n";
        if (dest) await io.writeFile(dest, encode(result));
        out(receipt, result);
        return receipt.assessment.status === "matches_selected_controls" ? 0 : 1;
      }
      case "audience-preflight": {
        const [request] = parsed.positional;
        const { runAudiencePreflight, AUDIENCE_PREFLIGHT_USAGE } = await import("./audience-preflight");
        if (!request || parsed.positional.length !== 1) throw new UsageError(`Use mutiny ${AUDIENCE_PREFLIGHT_USAGE}.`);
        const result = await runAudiencePreflight(request, parsed.named.get("out"), parsed.named.get("receipt"));
        out(result, JSON.stringify(result, null, 2));
        return result.status === "reviewable" ? 0 : 1;
      }
      case "title-block-review": {
        const [original] = parsed.positional, selection = parsed.named.get("expect");
        if (!original || parsed.positional.length !== 1 || !selection) throw new UsageError("Use mutiny title-block-review <original.pdf> --expect <review.json>.");
        const { runTitleBlockReview } = await import("./title-block-review");
        const result = await runTitleBlockReview(original, selection);
        out(result, JSON.stringify(result, null, 2));
        return result.status === "matches_reviewed_fields" ? 0 : 1;
      }
      case "score":
        return await (await import("./import-score")).runScoreCommand(io, parsed, out);
      case "examples":
        return cmdExamples(out);
      default:
        throw new UsageError(`There is no command "${command}".`);
    }
  } catch (err) {
    if (err instanceof UsageError) {
      io.stderr(`${err.message}\n\n${USAGE}`);
      return 2;
    }
    if (command === "source" && !(err instanceof SourceIntakeError)) {
      io.stderr("The private source intake store could not be read or written. Check the local directory and preview again.");
      return 1;
    }
    if (!(err instanceof ModelFileError) && !(err instanceof Refusal) && !(err instanceof QuantityPackageError) && !(err instanceof DrawingArchiveError) && !(err instanceof SourceIntakeError) && !(err instanceof Ifc4ArchitectureRefusal)) console.error("[mutiny] command failed", { command, err });
    io.stderr(err instanceof Error ? err.message : String(err));
    return 1;
  }
}
