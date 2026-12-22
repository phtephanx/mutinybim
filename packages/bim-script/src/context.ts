import type { CalcDomain, RunRequest, RunResult } from "@permitzip/bim-calc";
import {
  GRAPH_DETERMINATIONS_FEATURE,
  MAX_STORYBOOK_LIMIT,
  STORYBOOK_CHANGE_NOTE_KEY,
  acceptGhostsCommand,
  commandIssueMessage,
  commandSchema,
  decisionImpactsFor,
  partsOfChangedTypes,
  partTravelContact,
  type PartTravelContact,
  dependsOn,
  describedRecordWords,
  directTouchedIdsOf,
  lastResortFittingWords,
  liveSheetById,
  elementsOfKind,
  executeCommand,
  isEditBatchCommand,
  linkedDetailImpacts,
  missingInputsOf,
  modelSetupHostPacks,
  proposersFor,
  recordsDescribing,
  readActiveCodeAdoptions,
  runProposer,
  storybookIndex,
  why,
  withoutPrivateNote,
  withUpgradePolicy,
  type BimElement,
  type Command,
  type CommandError,
  type DecisionImpactSummary,
  type DependsOnAnswer,
  type GhostPlacement,
  type InputRef,
  type ModelState,
  type NodeRef,
  type PackCommand,
  type PartTypeDefinition,
  type ProposedEdit,
  type ProposerAnswer,
  type ProposerRequest,
  type RankedAnswer,
  type StorybookEntry,
  type StorybookIndex,
  type StorybookIndexOptions,
} from "@permitzip/bim-kernel";
import { FIRST_PARTY_PACK_IDS, PACK_READ_POINT, activePackSet, firstPartyPackName, withPackSet, type PackSet } from "@permitzip/bim-kernel/packs";
import { scriptSourceIssues, type ScriptKind, type ScriptValue } from "@permitzip/bim-library";
import { activeLintRules, ruleSettingsEntryProblem } from "@permitzip/bim-lint";
import { CalcModelKey } from "./calc-model-key";
import { applyConsequences, type ApplyConsequences } from "./consequences";
import type { ScriptDefinition } from "./define";
import { deterministicId, seededRandom, type RunSeed } from "./determinism";
import {
  MAX_SCRIPT_ANALYSES,
  MAX_SCRIPT_EXPORTS,
  pdfExportIssue,
  MAX_SCRIPT_RENDERS,
  MAX_SCRIPT_REPORT_BYTES,
  MAX_SCRIPT_REPORTS,
  chunkEdits,
  jsonBytes,
  stepRefusal,
  type EditStep,
  type ScriptAnalysisRequest,
  type ScriptBranchAction,
  type ScriptDecisionImpact,
  type ScriptDetailImpact,
  type ScriptExportRequest,
  type ScriptOutput,
  type ScriptRenderRequest,
  type ScriptReport,
} from "./output";
import type { WorkNotes } from "./provenance";
import { markScriptRefusal } from "./refusal";
import { presentationRenderSchema, renderExportIssue } from "./render-job";
import { ScriptReadError, calcReadIssue, scriptCalcs, sliceAsModel, sliceHoldsAll, sliceReader, type ModelSlice, type ScriptAddOn, type SliceReader } from "./slice";
import { ScriptBuildError, bindWorking, onCompleteWorking, reportKeys } from "./working";

export { ScriptBuildError };

/** A calculation a script can run (`ctx.calcs()`). */
export interface ScriptCalcInfo {
  readonly id: string;
  readonly title: string;
  readonly domain: CalcDomain;
  readonly summary: string;
  /** It reads the model (it is run on the script's working copy). */
  readonly readsModel: boolean;
}

/** One calculation run from a script: the calc and its inputs, and an edition when the job names one. The model is the script's working copy. */
export type ScriptCalcRequest = Omit<RunRequest, "model" | "modelKey" | "projectAdoption" | "projectAdoptions"> & CodeEditionFieldNames;

/**
 * The code-edition fields under the names a calc's own refusal gives
 * ("give plumbing_edition: \"2021\""): accepted beside `necEdition`,
 * `plumbingEdition` and `fuelGasEdition`, so the parameter a message asks for
 * is one that works. The camel-case name wins when both are given.
 */
export interface CodeEditionFieldNames {
  readonly nec_edition?: RunRequest["necEdition"];
  readonly plumbing_edition?: string;
  readonly fuel_gas_edition?: string;
}

/** A calc request with the edition fields under their one registry spelling (`CodeEditionFieldNames` read, then dropped). */
export function withCodeEditionNames<T extends CodeEditionFieldNames & Pick<RunRequest, "necEdition" | "plumbingEdition" | "fuelGasEdition">>(request: T): Omit<T, keyof CodeEditionFieldNames> {
  const { nec_edition, plumbing_edition, fuel_gas_edition, ...rest } = request;
  const nec = rest.necEdition ?? nec_edition;
  const plumbing = rest.plumbingEdition ?? plumbing_edition;
  const fuelGas = rest.fuelGasEdition ?? fuel_gas_edition;
  return { ...rest, ...(nec ? { necEdition: nec } : {}), ...(plumbing ? { plumbingEdition: plumbing } : {}), ...(fuelGas ? { fuelGasEdition: fuelGas } : {}) } as Omit<T, keyof CodeEditionFieldNames>;
}

/** An add-on's read a script can run (`ctx.reads()`): a panel's loads, a rebalance plan, a duct size, a catalogue. */
export interface ScriptReadInfo {
  readonly id: string;
  readonly label: string;
}

/** An add-on's proposer (`ctx.proposers()`): devices placed by a code's spacing or coverage, as ghosts. */
export interface ScriptProposerInfo {
  readonly id: string;
  readonly label: string;
  /** What it places on, in words ("walls", "typed ceilings"). */
  readonly hosts: string;
}

/** Input for `ctx.decisions.record(...)` wrapping kernel `record_determination`. */
export interface RecordDecisionInput {
  /** Optional explicit determination id; generated deterministically via `ctx.id("det")` when omitted. */
  readonly determinationId?: string;
  readonly subject: { readonly kind: "space" | "zone" | "element" | "model"; readonly id?: string };
  readonly key: string;
  readonly value: number | string | boolean;
  readonly unit?: string;
  readonly title?: string;
  readonly inputs?: readonly InputRef[];
  readonly reasoning: string;
  /** Optional anonymized engineering rationale safe to share across teams/exports. */
  readonly publicNote?: string;
  /** Optional org/team-scoped context kept separate from public exports/snapshots. */
  readonly privateNote?: string;
  readonly decidedBy: string;
  readonly decidedAt?: string;
  readonly edition?: string;
  readonly confidence?: "high" | "medium" | "low";
  readonly status?: "draft" | "recorded";
}

/** Input for `ctx.decisions.supersede(...)` wrapping kernel `supersede_determination`. */
export interface SupersedeDecisionInput {
  readonly determinationId: string;
  /** Optional explicit id for the replacement determination; generated via `ctx.id("det")` when omitted. */
  readonly newDeterminationId?: string;
  readonly value: number | string | boolean;
  readonly unit?: string;
  readonly title?: string;
  readonly inputs?: readonly InputRef[];
  readonly reasoning: string;
  readonly publicNote?: string;
  readonly privateNote?: string;
  readonly decidedBy: string;
  readonly decidedAt?: string;
  readonly edition?: string;
  readonly confidence?: "high" | "medium" | "low";
}

/** Filter for `ctx.decisions.query(...)` returning low-token decision impact summaries. */
export interface DecisionQueryFilter {
  readonly elementIds?: readonly string[];
  readonly subjectId?: string;
  readonly key?: string;
  readonly includeModelWide?: boolean;
  /** Opt-in to include org/team-scoped `privateNote` (only effective when the host authorized `includePrivateNotes: true` on the slice; default false, fail-closed). */
  readonly includePrivateNotes?: boolean;
  readonly limit?: number;
}

/** Progressive-disclosure result from `ctx.decisions.why(target)`. */
export interface ScriptWhyResult {
  readonly target: NodeRef;
  readonly requirements: RankedAnswer;
  readonly storybook: readonly StorybookEntry[];
}

/** Progressive-disclosure blast-radius result from `ctx.decisions.dependsOn(target)`. */
export interface ScriptDependsOnResult {
  readonly targetIds: readonly string[];
  readonly requirements: DependsOnAnswer;
  readonly decisions: readonly DecisionImpactSummary[];
  readonly detailImpacts: readonly ScriptDetailImpact[];
  readonly serviceLinks: readonly string[];
}

/** Typed decision-provenance & knowledge-graph helpers on `ScriptContext` (`ctx.decisions`). */
export interface ScriptDecisions {
  /** Records a determination via `record_determination` and returns its id. */
  record(input: RecordDecisionInput): string;
  /** Supersedes an existing determination via `supersede_determination` and returns the new id. */
  supersede(input: SupersedeDecisionInput): string;
  /** Queries active determinations, local rules, and review records (low-token summaries; `privateNote` omitted by default unless host authorized `includePrivateNotes: true`). */
  query(filter?: DecisionQueryFilter): readonly DecisionImpactSummary[];
  /** Progressive, token-bounded Provenance Storybook reader (capped at <= 25 entries; `privateNote` omitted by default unless host authorized `includePrivateNotes: true`). */
  storybook(filter?: StorybookIndexOptions): StorybookIndex;
  /** Backward knowledge-graph traversal: why an element, system, space, zone, or decision exists (requirements + Storybook entries). */
  why(target: string | NodeRef, opts?: { readonly limit?: number; readonly includePrivateNotes?: boolean }): ScriptWhyResult;
  /** Forward knowledge-graph blast-radius traversal: requirements, governed decisions, linked details, and service links impacted if the target changes. */
  dependsOn(target: string | NodeRef | ProposedEdit, opts?: { readonly limit?: number; readonly includePrivateNotes?: boolean }): ScriptDependsOnResult;
}

/** What a script's `run` works through. */
export interface ScriptContext {
  readonly kind: ScriptKind;
  /**
   * The model, as far as the script's reads go. Edits it made are visible to
   * later reads. Decisions, rules and requirement states omit their org-scoped
   * `privateNote` by default (fail-closed) unless the host authorized
   * `includePrivateNotes: true` when building the slice.
   */
  readonly model: SliceReader;
  partTravelContact(partId: string, positionId: string, target: number): PartTravelContact;
  /** One local trial on the working copy. No access to saved history or other authors' edits. */
  readonly history: {
    begin(): void;
    commit(): void;
    undo(): void;
  };
  /** A new id, the same on every run with the same script, values and slice revision. */
  id(prefix?: string): string;
  /** Seeded randomness in [0, 1): use this, never Math.random. */
  random(): number;
  /** Layout and route scripts: one edit, applied to the working copy at once (later steps see it), recorded for the output. */
  edit(command: Command | PackCommand): void;
  /**
   * Sends a plan's edit as it came from an add-on read or proposer (one edit,
   * or a batch such as a rebalance's or a room template's), step by step.
   * The output batches the steps again; one approval covers them.
   */
  editSteps(command: unknown): void;
  /** What the edits do, in words, for the approval card ("Receptacles every 12 ft, Level 2"). */
  label(text: string): void;
  /**
   * Attaches optional two-layer work notes to this run: `publicNote` rides on
   * public outputs/snapshots; `privateNote` is saved in the model on the
   * run's `script.change_note` decision (written for a `privateNote` even
   * when the run also records or supersedes a decision). A run that saves no
   * edits has nowhere to keep it, and stops saying so. Stored `privateNote`
   * fields are omitted from script reads by default (fail-closed) unless the
   * host explicitly authorizes `includePrivateNotes: true` for the caller.
   */
  note(notes: WorkNotes): void;
  /** Typed decision provenance helpers wrapping kernel `record_determination`, `supersede_determination`, and graph impact queries. */
  readonly decisions: ScriptDecisions;
  /**
   * Shows a value the script read or worked out to the agent, beside the
   * preview (`report` in bim_run_script's answer): levels and their ids, a
   * room's area, a calc's answer. Plain data only (numbers, text, lists,
   * objects); at most 50 reports and 16 KB a run. A script that only
   * reports, and makes no edits, still runs: its preview has nothing to
   * apply. If the run stops, what it reported so far is in the message.
   */
  report(label: string, value: unknown): void;
  /**
   * What applying this run's edits so far would do, read from the staged
   * steps and the working copy, never from the label: added, changed and
   * deleted elements grouped by family (delete, export, sign-off, geometry,
   * property, create, revert) with a bounded sample (moves, turns and
   * resizes in the model’s units; other values before → after), and
   * flags for deletes, file exports and bulk changes. The same summary the
   * preview (`consequences`) and the person's approval show; covers what
   * the script's reads brought in. The run's work note, recorded when the
   * output is built, shows in the preview only. A deferred branch discard
   * requires the host preview and cannot be summarized inside this run.
   */
  consequences(): ApplyConsequences;
  /** Use the exact-input model action review. File exports are listed but never written by this run. */
  reviewActions(): void;
  /**
   * Queues a sheet or view PNG image to be rasterized by the host and attached
   * directly to `bim_run_script`'s answer (up to 6 images per run). Pure
   * declarative request inside the sealed script; use `markups.renderSheet` or
   * `documents.renderSheet` for high-level helpers.
   */
  render(request: ScriptRenderRequest): void;
  /**
   * Queues a 3D or file export (`glb`, `obj`, `stl`, `ifc`, or any registered
   * `EXPORT_TARGET_POINT` format). A read-only script can download the saved
   * revision immediately. A script that proposes changes returns an export
   * manifest during preview, then returns downloads after explicit approval and
   * a successful save (up to 6 exports per run). Use `documents.exportModel`
   * for a high-level helper that resolves level names and part marks.
   */
  export(request: ScriptExportRequest): void;
  /**
   * Queues a host-executed external simulation / analysis run (e.g. `engine: "energyplus_native"`).
   * Pure declarative request inside the sealed script — the host executes the external solver after
   * the script finishes (and after any edits in the same script are saved or previewed) and optionally
   * writes verified results back to the model (up to 8 analyses per run). Use `thermal.runEnergyPlus`
   * for high-level thermal simulation ergonomics.
   */
  analyze(request: ScriptAnalysisRequest): void;
  /** The engineering calculations a script can run (code calcs, duct and pipe reports, service size). */
  calcs(): readonly ScriptCalcInfo[];
  /**
   * Runs one calculation, on the model as this script has it so far (earlier
   * edits included). Use the answer to decide edits (sizes, slopes, breakers).
   * A code calc can use the model's Code Study when the request leaves its
   * edition unset. Name model-reading calcs (`readsModel` in `ctx.calcs()`) in
   * `reads.calc` to bring the elements they need. The run stops
   * (`ScriptReadError`) if the slice is incomplete.
   */
  calc(request: ScriptCalcRequest): RunResult;
  /** The reads the model's add-ons offer (computed answers: loads, plans, sizes, catalogues). */
  reads(): readonly ScriptReadInfo[];
  /**
   * Runs one add-on read on the model as this script has it so far. Reads
   * never edit: a plan's `command` is sent with `ctx.edit` when the script
   * keeps it. A refusal fails the run with the add-on's words.
   */
  read<T = unknown>(id: string, input?: unknown): T;
  /** The proposers the model's add-ons offer (receptacles by code spacing, cleanouts…). */
  proposers(): readonly ScriptProposerInfo[];
  /** Runs one proposer on the script's model: ghost placements with the reason and code clause for each, nothing placed. */
  propose(proposerId: string, request: ProposerRequest): ProposerAnswer;
  /** Places the ghosts kept (all of them, or a filtered list) as one edit, on their level; nothing is connected. */
  acceptGhosts(ghosts: readonly GhostPlacement[], label: string): void;
  /** Part scripts: one part type (one size of the part, usually), saved under `typeId`. */
  readonly parts: { define(typeId: string, definition: PartTypeDefinition): void };
}

export class ScriptRunError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ScriptRunError";
  }
}

export interface RunScriptInput {
  readonly slice: ModelSlice;
  /** Stored values (`resolveValues`). */
  readonly values: Readonly<Record<string, ScriptValue>>;
  /** The script item's content hash: part of every id's seed. */
  readonly scriptHash: string;
  /**
   * The model's own add-ons beyond the installed first-party ones, in force
   * while each edit is decided (a sealed runner builds it from `slice.addOns`).
   * Absent: whatever is in force in this process.
   */
  readonly packs?: PackSet;
  /**
   * The opt-in add-ons this script machine carries, by id and version: the
   * runner child passes the list it was built with (on the local tool server,
   * the host's own opt-in list). Only the words of a refused add-on switch
   * read it: for one of these, switching it on for the model outside the
   * script is open, so the words say so. Absent: none known, and the kernel's
   * words stand.
   */
  readonly carriedAddOns?: readonly ScriptAddOn[];
}

/** Words for the first-party trades a slice's add-ons leave out ("" when it names them all, or names none). */
function missingTradesWords(slice: ModelSlice): string {
  if (!slice.addOns) return "";
  const missing = FIRST_PARTY_PACK_IDS.filter((id) => !slice.addOns?.some((a) => a.id === id)).map((id) => firstPartyPackName(id) ?? id);
  if (missing.length === 0) return "";
  return `. This model's add-ons don't include ${missing.join(", ")}`;
}

/**
 * Why a read named for an add-on the model pins isn't here. A settings pin
 * stays when the add-on is switched off for the model, so absence from the
 * run isn't proof the server lacks it: when the script machine carries that
 * exact version (`carried`, the host's opt-in list), the model has it switched
 * off. Otherwise the server doesn't have that version, so the model runs
 * without it (the binder leaves a pin its host lacks out). Null when the model
 * pins no add-on by the read's prefix, or has that version loaded: "on this
 * model" is then the true answer.
 */
function pinnedReadMissingWords(readId: string, slice: ModelSlice, loaded: PackSet, carried: readonly ScriptAddOn[] | undefined): string | null {
  const dot = readId.indexOf(".");
  if (dot <= 0) return null;
  const pin = slice.settings.packs?.find((p) => p.id === readId.slice(0, dot));
  if (!pin || loaded.packs.some((p) => p.manifest.id === pin.id && p.manifest.version === pin.version)) return null;
  if (carried?.some((a) => a.id === pin.id && a.version === pin.version)) {
    return `No add-on read "${readId}" here: ${pin.id} ${pin.version} is on this server but switched off for this model, so the run doesn't load it. A script can't switch add-ons on: switch it back on for the model outside the script, then run it again. ctx.reads() lists this run's reads`;
  }
  return `No add-on read "${readId}" here: this model pins ${pin.id} ${pin.version}, which this server doesn't have, so the model runs without it. Add it to the server first (opt-in add-ons go in MUTINYBIM_OPT_IN_ADDONS). ctx.reads() lists this run's reads`;
}

/**
 * A script can't switch an add-on on. Where no host add-on list is registered
 * (the runner child), the kernel can only say the add-on "isn't installed on
 * this server". That isn't so when the model already uses that version (the
 * slice names it) or the script machine carries it (`carried`, the host's
 * opt-in list), and these words say what is. Null otherwise, so the kernel's
 * words stand where they are true: for any other refusal, wherever a host list
 * decided it, and for an add-on nothing says the host has.
 */
function addOnSwitchWords(slice: ModelSlice, carried: readonly ScriptAddOn[] | undefined, step: Command, error: CommandError): string | null {
  if (step.type !== "set_model_addon" || !step.on || error.code !== "invalid_value" || modelSetupHostPacks() !== null) return null;
  if (!error.message.includes("isn't installed on this server")) return null;
  const names = (list: readonly ScriptAddOn[] | undefined) => list?.some((a) => a.id === step.packId && a.version === step.version) === true;
  if (names(slice.addOns)) return `${step.packId} ${step.version} is already one of this model's add-ons, and a script can't switch add-ons on, so leave this step out`;
  if (!names(carried)) return null;
  return `a script can't switch an add-on on, and ${step.packId} ${step.version} isn't one of this model's add-ons: a script runs with only the add-ons its model already uses. ${step.packId} is an opt-in add-on on this server: switch it on in Manage › Model settings › Add-ons (or pin that version in settings.packs), then run the script again`;
}

/**
 * A refusal for a record the kernel didn't find, in words that name what to
 * add to `reads` when the run didn't load or ask for that record. An
 * incomplete slice cannot tell "not on the model" from "not sent".
 */
function outsideSliceWords(slice: ModelSlice, working: ModelState, error: CommandError): { readonly message: string | null; readonly typedIds: readonly string[] } | null {
  const requested = slice.reads.ids === "selection" ? slice.selection : slice.reads.ids;
  // When only the declared records happen to exist, the host can mark a
  // partial request complete. That must not change the script's advice.
  const declared = { reads: slice.reads };
  const missing = missingInputsOf(error);
  const { message } = error;
  const outsideScope = (id: string) =>
    id !== "" &&
    !(missing === undefined && sliceHoldsAll(declared, "level") && message.includes(`level ${id}`)) &&
    !Object.hasOwn(working.elements, id) &&
    !Object.hasOwn(slice.elements, id) &&
    !requested?.includes(id);
  // A refusal can include the id of a proposed or edited record for context,
  // not just the missing record. Don't tell the script to read that id.
  const candidates = missing
    ? missing.filter(({ kind }) => !kind || !sliceHoldsAll(declared, kind)).map(({ id }) => id)
    : error.elementIds.filter((id) => message.includes(id));
  const typedIds = [...new Set(candidates.filter(outsideScope))];
  // The same declared reads must give the same hint for an omitted or absent
  // ID. Completeness can depend on records outside the slice, so it only
  // controls the existing prose, not the structured advice.
  if (slice.complete) return typedIds.length > 0 ? { message: null, typedIds } : null;
  // Older lookup messages can name a missing dependency only in the words
  // (for example a sheet names the missing view, but the ID is the sheet).
  const named = missing || typedIds.length > 0 ? typedIds : [...message.matchAll(/([^\s",]+), which does not exist|Element ([^\s",]+) does not exist/g)]
    .map((m) => m[1] ?? m[2] ?? "").filter(outsideScope);
  const outside = [...new Set(named)];
  if (outside.length === 0) return null;
  const one = outside.length === 1;
  const level = outside.some((id) => message.includes(`level ${id}`)) && !slice.reads.levels;
  return { typedIds, message: `${outside.join(", ")} ${one ? "isn't" : "aren't"} in what this script reads, so this run can't see ${one ? "it" : "them"}, though the model may have ${one ? "it" : "them"}. Add ${outside.map((id) => `"${id}"`).join(", ")} to reads.ids${level ? ", or set reads.levels to true" : ""}, and run the script again.` };
}

/**
 * A `connect_into` to the nearest run that found none, when this run's slice
 * doesn't hold every run: the words name what to add to `reads`. Without them
 * (MutinyBench RJ-03) a script that read only levels heard "No run of the same
 * system is within 100 ft ... on its level" and the agent blamed the model.
 */
function nearestRunReadWords(slice: ModelSlice, step: Command, error: CommandError): string | null {
  if (step.type !== "connect_into" || step.into !== "nearest") return null;
  if (sliceHoldsAll(slice, "run_segment") || !error.message.includes("No run of the same system")) return null;
  return `${error.message}. This script doesn't read every run ("run_segment" isn't in reads.kinds), so this run can't see runs the model may have: add "run_segment" to reads.kinds, or the run's id to reads.ids, and run the script again.`;
}

/** What a `ctx.decisions` reader asks about: the subjects it names, a key, superseded versions. */
interface DecisionAsk {
  readonly ids?: readonly string[];
  readonly key?: string;
  readonly superseded?: boolean;
  readonly pendingEvidence?: boolean;
}

/** The model's code of record, which every slice carries (`sliceModel`). */
const modelCodeKey = (key: string) => key === "jurisdiction" || key.startsWith("code_of_record");

/**
 * Why a `ctx.decisions` reader can't answer from this run's slice, in words
 * that name what to add to `reads`; null when it can. A slice brings the
 * decisions in force on what the reads name and the model's code of record;
 * with "determination" in `reads.kinds` (or the whole model) it has them all.
 * Without this the reader answered nothing (MutinyBench v3.3 GV-03), as if
 * sys-gas had no decisions.
 */
function decisionReadIssue(slice: ModelSlice, working: ModelState, call: string, ask: DecisionAsk): string | null {
  if (slice.complete || slice.reads.kinds?.includes("determination")) return null;
  const name = `ctx.decisions.${call}`;
  const outside = [...new Set(ask.ids ?? [])].filter((id) => id !== "model" && working.elements[id] === undefined);
  if (outside.length > 0) {
    const one = outside.length === 1;
    return `${name} asked about ${outside.join(", ")}, which ${one ? "isn't" : "aren't"} in what this script reads, so neither are ${one ? "its" : "their"} decisions. Add ${outside.map((id) => `"${id}"`).join(", ")} to reads.ids, or "determination" to reads.kinds.`;
  }
  if (ask.superseded) return `${name} asked for superseded decisions, and a script's reads bring only the decisions in force on what they name. Add "determination" to reads.kinds.`;
  if (ask.pendingEvidence) return `${name} asked for unchecked OCR across draft decisions. Add "determination" to reads.kinds.`;
  const modelWide = (ask.ids ?? []).length === 0 || ask.ids?.includes("model");
  if (modelWide && ask.key !== undefined && !modelCodeKey(ask.key)) {
    return `${name} looked for key "${ask.key}" across the whole model, and this script's reads bring only the decisions on what they name. Add "determination" to reads.kinds, or name the element the decision is about with subjectId.`;
  }
  if (ask.ids?.includes("model") && ask.key === undefined) return `${name} asked for the model's own decisions, and this script's reads bring only its code of record. Add "determination" to reads.kinds.`;
  return null;
}

const GRAPH_RECORD_KINDS: ReadonlySet<string> = new Set(["determination", "rule", "requirement_state"]);

/**
 * Runs a defined script against a slice, in this process: the runner calls
 * this inside its sandbox, the CLI on a laptop, tests in Jest. Each edit is
 * parsed with the kernel's schema and applied with `executeCommand` to a
 * working copy, so a refused step fails the run with the step and the
 * kernel's reason, and later steps see earlier ones.
 */
export async function runScript(definition: ScriptDefinition, input: RunScriptInput): Promise<ScriptOutput> {
  const kind = definition.manifest.kind;
  const seed: RunSeed = { scriptHash: input.scriptHash, values: input.values, revision: input.slice.seedRevision ?? input.slice.revision };
  const random = seededRandom(seed);
  let counter = 0;
  const hostAllowsPrivateNotes = input.slice.includePrivateNotes === true;
  const allowPrivate = (requested?: boolean): boolean => hostAllowsPrivateNotes && requested !== false;
  const rawInitialModel: ModelState = sliceAsModel(input.slice);
  // Defense-in-depth: even if a slice was constructed without `sliceModel`, strip stored
  // `privateNote` fields unless the host explicitly opted in with `slice.includePrivateNotes: true`.
  const initialModel: ModelState = hostAllowsPrivateNotes
    ? rawInitialModel
    : {
        ...rawInitialModel,
        elements: Object.fromEntries(
          Object.entries(rawInitialModel.elements).map(([id, el]) => [id, withoutPrivateNote(el)]),
        ) as Readonly<Record<string, BimElement>>,
      };
  let working: ModelState = initialModel;
  let calcKeys = new Map<string, CalcModelKey>();
  const steps: EditStep[] = [];
  const touched = new Set<string>();
  const modifiedOrDeleted = new Set<string>();
  const deletedModelIds = new Set<string>();
  const supersededInRun = new Map<string, string>();
  const recordedInRun = new Set<string>();
  const types: { typeId: string; definition: PartTypeDefinition }[] = [];
  const typeIds = new Set<string>();
  let branchAction: ScriptBranchAction | null = null;
  const BRANCH_MIXED_ERROR = "Create, switch, merge or close a branch in its own script first, then run your edit script on that branch.";
  let label = "";
  // checks.whichChanged: while a result runs on the model with or without a group, the run only reads.
  let without: string | null = null;
  const readsOnly = (what: string) => {
    if (without !== null) throw new ScriptRunError(`${what} can't run inside checks.whichChanged's result: it only reads ${without}. Report or edit after it returns.`);
  };
  let publicNote = definition.notes?.publicNote?.trim() ?? "";
  let privateNote = definition.notes?.privateNote?.trim() ?? "";
  const reports: ScriptReport[] = [];
  const renders: ScriptRenderRequest[] = [];
  const refreshCrops: (() => void)[] = [];
  const exportsList: ScriptExportRequest[] = [];
  const analysesList: ScriptAnalysisRequest[] = [];
  let reviewActions = false;
  let reportBytes = 2;
  let reportsCut = false;
  const features = new Set(input.slice.features);
  const serverReads = (feature: string) => features.has(feature);
  const decisionsInReach = (call: string, ask: DecisionAsk) => {
    const issue = decisionReadIssue(input.slice, working, call, ask);
    if (issue) throw new ScriptReadError(issue);
  };
  // Keep only the most recent trial. The working models are immutable and
  // share untouched records. Restoring a trial must also restore its authority
  // to amend determinations and discard queued outputs referring to the trial.
  let trial: { restore(): void; committedAt?: number } | undefined;
  const history: ScriptContext["history"] = {
    begin() {
      readsOnly("ctx.history.begin");
      if (kind === "part" || branchAction !== null) throw new ScriptRunError("A local edit trial needs a layout or route script without a branch action.");
      if (trial && trial.committedAt === undefined) throw new ScriptRunError("Commit or undo the open trial before starting another.");
      const model = working;
      const queues = [steps, renders, refreshCrops, exportsList, analysesList].map(items => ({ items, length: items.length }));
      // Overflow can replace earlier entries with a notice, so length alone cannot restore reports.
      const savedReports = reports.slice();
      const sets = [touched, modifiedOrDeleted, deletedModelIds, recordedInRun, reportKeys(ctx)].map(set => ({ set, saved: [...set] }));
      const superseded = [...supersededInRun];
      const metadata = { label, publicNote, privateNote, reportBytes, reportsCut, reviewActions };
      trial = { restore() {
        working = model;
        calcKeys.clear();
        for (const { items, length } of queues) items.length = length;
        reports.splice(0, reports.length, ...savedReports);
        for (const { set, saved } of sets) {
          set.clear();
          for (const id of saved) set.add(id);
        }
        supersededInRun.clear();
        for (const [from, to] of superseded) supersededInRun.set(from, to);
        ({ label, publicNote, privateNote, reportBytes, reportsCut, reviewActions } = metadata);
      } };
    },
    commit() {
      readsOnly("ctx.history.commit");
      if (!trial || trial.committedAt !== undefined) throw new ScriptRunError("Begin a local trial before committing it.");
      trial.committedAt = steps.length;
    },
    undo() {
      readsOnly("ctx.history.undo");
      if (!trial) throw new ScriptRunError("No local trial to undo. To undo a saved revision, use branches.undo.");
      if (trial.committedAt !== undefined && steps.length !== trial.committedAt) throw new ScriptRunError("Later edits depend on that trial. Undo it before making another edit.");
      trial.restore();
      trial = undefined;
    },
  };
  const ctx: ScriptContext = {
    history,
    kind,
    model: sliceReader(input.slice, () => working),
    partTravelContact(partId, positionId, target) {
      if (!input.slice.complete) return { kind: "not-checked", reason: "Travel needs the complete model. Request reads.all." };
      const part = working.elements[partId];
      const type = part?.kind === "part" && working.elements[part.typeId];
      const sweep = type && type.kind === "part_type" && type.definition.positions?.find(p => p.id === positionId)?.sweep;
      if (!sweep || part?.kind !== "part") return { kind: "not-checked", reason: "The placed part or travel position is unavailable." };
      return partTravelContact(working, part, sweep, target);
    },
    id(prefix) {
      readsOnly("ctx.id");
      return deterministicId(seed, counter++, prefix);
    },
    random() {
      readsOnly("ctx.random");
      return random();
    },
    label(text) {
      readsOnly("ctx.label");
      label = text.trim().slice(0, 160);
    },
    note(notes) {
      readsOnly("ctx.note");
      if (notes.publicNote !== undefined) {
        publicNote = notes.publicNote.trim().slice(0, 1000);
      }
      // Saved on the run's change note in the model (see the end of `runScript`).
      if (notes.privateNote !== undefined) {
        privateNote = notes.privateNote.trim();
      }
    },
    decisions: {
      record(rec) {
        const subject: unknown = rec?.subject;
        const validKinds = new Set<string>(["space", "zone", "element", "model"]);
        if (
          !subject ||
          typeof subject !== "object" ||
          Array.isArray(subject) ||
          !("kind" in subject) ||
          typeof (subject as { kind?: unknown }).kind !== "string" ||
          !validKinds.has((subject as { kind: string }).kind)
        ) {
          const shown = subject === undefined ? "undefined" : JSON.stringify(subject);
          throw new ScriptRunError(
            `ctx.decisions.record: invalid subject (${shown}). Expected { kind: "space" | "zone" | "element" | "model", id: string } (omit id when kind is "model").`,
          );
        }
        const subjectKind = (subject as { kind: "space" | "zone" | "element" | "model" }).kind;
        const subjectId = (subject as { id?: unknown }).id;
        if (subjectKind !== "model" && (typeof subjectId !== "string" || !subjectId.trim())) {
          throw new ScriptRunError(
            `ctx.decisions.record: subject with kind "${subjectKind}" requires a non-empty string id. Expected { kind: "space" | "zone" | "element" | "model", id: string }.`,
          );
        }
        const determinationId = rec.determinationId?.trim() || ctx.id("det");
        ctx.edit({
          type: "record_determination",
          determinationId,
          subject: rec.subject,
          key: rec.key,
          value: rec.value,
          ...(rec.unit ? { unit: rec.unit } : {}),
          ...(rec.title ? { title: rec.title } : {}),
          ...(rec.inputs ? { inputs: [...rec.inputs] } : {}),
          reasoning: rec.reasoning,
          ...(rec.publicNote ? { publicNote: rec.publicNote } : {}),
          ...(rec.privateNote ? { privateNote: rec.privateNote } : {}),
          decidedBy: rec.decidedBy,
          ...(rec.decidedAt ? { decidedAt: rec.decidedAt } : {}),
          ...(rec.edition ? { edition: rec.edition } : {}),
          confidence: rec.confidence ?? "medium",
          ...(rec.status ? { status: rec.status } : {}),
        });
        return determinationId;
      },
      supersede(sup) {
        const newDeterminationId = sup.newDeterminationId?.trim() || ctx.id("det");
        ctx.edit({
          type: "supersede_determination",
          determinationId: sup.determinationId,
          newDeterminationId,
          value: sup.value,
          ...(sup.unit ? { unit: sup.unit } : {}),
          ...(sup.title ? { title: sup.title } : {}),
          ...(sup.inputs ? { inputs: [...sup.inputs] } : {}),
          reasoning: sup.reasoning,
          ...(sup.publicNote ? { publicNote: sup.publicNote } : {}),
          ...(sup.privateNote ? { privateNote: sup.privateNote } : {}),
          decidedBy: sup.decidedBy,
          ...(sup.decidedAt ? { decidedAt: sup.decidedAt } : {}),
          ...(sup.edition ? { edition: sup.edition } : {}),
          confidence: sup.confidence ?? "medium",
        });
        return newDeterminationId;
      },
      query(filter = {}) {
        decisionsInReach("query", { ids: filter.elementIds?.length ? filter.elementIds : filter.subjectId !== undefined ? [filter.subjectId] : [], key: filter.key });
        const limit = filter.limit ?? 50;
        let ids: string[];
        let includeModelWide = filter.includeModelWide ?? false;
        if (filter.elementIds && filter.elementIds.length > 0) {
          ids = [...filter.elementIds];
        } else if (filter.subjectId !== undefined) {
          if (filter.subjectId === "model") {
            ids = [];
            includeModelWide = true;
          } else {
            ids = [filter.subjectId];
          }
        } else {
          // Query across every active anchored subject in the working copy, plus model-wide records.
          const subjects = new Set<string>();
          for (const d of elementsOfKind(working.elements, "determination")) {
            if (d.determination.subject.id) subjects.add(d.determination.subject.id);
          }
          for (const r of elementsOfKind(working.elements, "rule")) {
            for (const a of r.rule.appliesAt?.anchors ?? []) {
              if (a.id) subjects.add(a.id);
            }
          }
          for (const s of elementsOfKind(working.elements, "requirement_state")) {
            const parts = s.state.requirementId.split(":");
            const anchor = parts[parts.length - 1];
            if (anchor && anchor !== "model") subjects.add(anchor);
          }
          ids = [...subjects];
          includeModelWide = filter.includeModelWide ?? true;
        }
        const results = withPackSet(input.packs, () =>
          decisionImpactsFor(working, ids, { includeModelWide, limit, includePrivateNotes: allowPrivate(filter.includePrivateNotes) }),
        );
        return results.filter((item) => {
          if (filter.subjectId !== undefined && item.subjectId !== filter.subjectId) return false;
          if (filter.key !== undefined && item.key !== filter.key) return false;
          return true;
        });
      },
      storybook(filter = {}) {
        decisionsInReach("storybook", { ids: [...(filter.subjectId !== undefined ? [filter.subjectId] : []), ...(filter.elementIds ?? [])], key: filter.key, superseded: filter.includeSuperseded, pendingEvidence: filter.pendingEvidenceOnly });
        const limit = Math.max(1, Math.min(filter.limit ?? 10, MAX_STORYBOOK_LIMIT));
        return withPackSet(input.packs, () =>
          storybookIndex(working, { ...filter, limit, includePrivateNotes: allowPrivate(filter.includePrivateNotes) }),
        );
      },
      why(target, opts = {}) {
        const limit = Math.max(1, Math.min(opts.limit ?? 5, 15));
        const node = resolveGraphNode(working, target);
        const unread = typeof target === "string" && !working.elements[target];
        const requirements = unread ? { items: [], more: 0, empty: notReadWords(target) } : withPackSet(input.packs, () => why(working, node, { limit }));
        const story = withPackSet(input.packs, () =>
          storybookIndex(working, {
            ...(node.kind === "determination" ? { includeSuperseded: true } : {}),
            elementIds: [node.id],
            includePrivateNotes: allowPrivate(opts.includePrivateNotes),
            limit: Math.min(limit, 8),
          }),
        );
        return { target: node, requirements, storybook: story.entries };
      },
      dependsOn(target, opts = {}) {
        const limit = Math.max(1, Math.min(opts.limit ?? 5, 15));
        const resolved = typeof target === "string" ? resolveGraphNode(working, target) : target;
        const targetIds =
          typeof target === "string"
            ? [target]
            : "kind" in target
              ? [target.id]
              : [...(target.changedIds ?? []), ...(target.removedIds ?? [])];
        const requirements = withPackSet(input.packs, () => dependsOn(working, resolved, { limit }));
        const decisions =
          targetIds.length > 0
            ? withPackSet(input.packs, () =>
                decisionImpactsFor(working, targetIds, {
                  limit: Math.min(limit + 3, 10),
                  includePrivateNotes: allowPrivate(opts.includePrivateNotes),
                }),
              )
            : [];
        const detailImpacts: ScriptDetailImpact[] =
          targetIds.length > 0
            ? linkedDetailImpacts(working, targetIds).map((v) => ({
                viewId: v.viewId,
                viewName: v.viewName,
                matchedElementIds: [...v.matchedElementIds],
                matchedSystemIds: [...v.matchedSystemIds],
                deletedElementIds: [...v.deletedElementIds],
                notice: v.notice,
              }))
            : [];
        const serviceLinks = collectDirectServiceLinks(working, targetIds, 10);
        return { targetIds, requirements, decisions, detailImpacts, serviceLinks };
      },
    },
    report(text, value) {
      readsOnly("ctx.report");
      const words = typeof text === "string" ? text.trim().slice(0, 120) : "";
      if (!words) throw new ScriptRunError('ctx.report takes a label first: ctx.report("Levels", ctx.model.levels()).');
      const plain = plainData(words, value);
      if (reportsCut) return;
      const entry = { label: words, value: plain };
      const bytes = jsonBytes(entry) + (reports.length ? 1 : 0);
      if (reports.length >= MAX_SCRIPT_REPORTS || reportBytes + bytes > MAX_SCRIPT_REPORT_BYTES) {
        // Reserve space for a notice only once a report actually overflows.
        // Keep a complete prefix, counting commas only between entries.
        const noticeBytes = jsonBytes(REPORTS_CUT);
        while (reports.length && (reports.length >= MAX_SCRIPT_REPORTS || reportBytes + 1 + noticeBytes > MAX_SCRIPT_REPORT_BYTES)) {
          const removed = reports.pop();
          reportBytes -= jsonBytes(removed) + (reports.length ? 1 : 0);
        }
        reports.push(REPORTS_CUT);
        reportsCut = true;
        return;
      }
      reports.push(entry);
      reportBytes += bytes;
    },
    consequences() {
      if (steps[0]?.type === "discard_branch_changes") {
        throw new ScriptRunError("The branch base is available only to the host. Omit ctx.consequences() for a discard and review the host preview for deletions and restorations.");
      }
      return applyConsequences({ before: initialModel, after: working, operations: steps.map((step) => step.type), exports: exportsList });
    },
    reviewActions() {
      readsOnly("ctx.reviewActions");
      if (kind === "part") throw new ScriptRunError("ctx.reviewActions is for model scripts. A part script uses the library approval workflow.");
      reviewActions = true;
    },
    render(request) {
      readsOnly("ctx.render");
      if (renders.length >= MAX_SCRIPT_RENDERS) {
        throw new ScriptRunError(`A script can request at most ${MAX_SCRIPT_RENDERS} rendered images per run.`);
      }
      if (!request || (request.kind !== "sheet" && request.kind !== "view") || !request.targetId?.trim()) {
        throw new ScriptRunError('ctx.render requires { kind: "sheet" | "view", targetId, label }.');
      }
      const cleanLabel = (request.label ?? "").trim().slice(0, 160) || `${request.kind} ${request.targetId}`;
      const sheet = request.kind === "sheet" ? liveSheetById(working, request.targetId) : undefined;
      renders.push({ ...request, targetId: sheet?.id ?? request.targetId.trim(), label: cleanLabel });
    },
    export(request) {
      readsOnly("ctx.export");
      if (exportsList.length >= MAX_SCRIPT_EXPORTS) {
        throw new ScriptRunError(`A script can request at most ${MAX_SCRIPT_EXPORTS} file exports per run.`);
      }
      if (!request || typeof request.target !== "string" || !request.target.trim()) {
        throw new ScriptRunError('ctx.export requires { target: "glb" | "obj" | "stl" | "ifc" | ..., scope, label }.');
      }
      const target = request.target.trim();
      const scope = request.scope;
      if (!scope || (scope.kind !== "model" && scope.kind !== "level" && scope.kind !== "elements" && scope.kind !== "view" && scope.kind !== "sheet" && scope.kind !== "sheets")) {
        throw new ScriptRunError('ctx.export requires scope: { kind: "model" } | { kind: "level", levelId } | { kind: "elements", ids } | { kind: "view", viewId } | { kind: "sheet", sheetId } | { kind: "sheets", sheetIds }.');
      }
      if (scope.kind === "level" && !scope.levelId?.trim()) {
        throw new ScriptRunError('ctx.export level scope requires a non-empty levelId.');
      }
      if (scope.kind === "view" && !scope.viewId?.trim()) {
        throw new ScriptRunError('ctx.export view scope requires a non-empty viewId.');
      }
      if (scope.kind === "sheet" && !scope.sheetId?.trim()) {
        throw new ScriptRunError('ctx.export sheet scope requires a non-empty sheetId.');
      }
      if (scope.kind === "elements" && (!Array.isArray(scope.ids) || scope.ids.length === 0)) {
        throw new ScriptRunError('ctx.export elements scope requires at least one element or part type id.');
      }
      const pdfIssue = pdfExportIssue([...exportsList, { target, scope }]);
      if (pdfIssue) throw new ScriptRunError(pdfIssue);
      const cleanScope =
        scope.kind === "level"
          ? { kind: "level" as const, levelId: scope.levelId.trim() }
          : scope.kind === "view"
            ? { kind: "view" as const, viewId: scope.viewId.trim() }
            : scope.kind === "sheet"
              ? { kind: "sheet" as const, sheetId: liveSheetById(working, scope.sheetId)?.id ?? scope.sheetId.trim() }
              : scope.kind === "sheets"
                ? { kind: "sheets" as const, sheetIds: [...scope.sheetIds] }
                : scope.kind === "elements"
                  ? { kind: "elements" as const, ids: scope.ids.map((id) => id.trim()).filter(Boolean) }
                  : { kind: "model" as const };
      if (cleanScope.kind === "elements" && cleanScope.ids.length === 0) {
        throw new ScriptRunError('ctx.export elements scope requires at least one non-empty id.');
      }
      const parsed = request.render === undefined ? undefined : presentationRenderSchema.safeParse(request.render);
      if (parsed && !parsed.success) throw new ScriptRunError(`ctx.export render: ${parsed.error.issues.map((i) => `${i.path.join(".") || "render"}: ${i.message}`).join("; ")}.`);
      const render = parsed?.data;
      const issue = renderExportIssue({ target, scope: cleanScope, ...(render ? { render } : {}) }, exportsList.filter((r) => r.render).length);
      if (issue) throw new ScriptRunError(issue);
      const cleanLabel = (request.label ?? "").trim().slice(0, 160) || `Export ${target.toUpperCase()}`;
      exportsList.push({
        target,
        scope: cleanScope,
        label: cleanLabel,
        ...(request.fileName?.trim() ? { fileName: request.fileName.trim().slice(0, 160) } : {}),
        ...(request.detail !== undefined ? { detail: request.detail } : {}),
        ...(request.centerAtOrigin !== undefined ? { centerAtOrigin: request.centerAtOrigin } : {}),
        ...(request.unit !== undefined ? { unit: request.unit } : {}),
        ...(request.upAxis !== undefined ? { upAxis: request.upAxis } : {}),
        ...(request.version !== undefined ? { version: request.version } : {}),
        ...(request.mode !== undefined ? { mode: request.mode } : {}),
        ...(request.indoorRelativeHumidity !== undefined ? { indoorRelativeHumidity: request.indoorRelativeHumidity } : {}),
        ...(render ? { render } : {}),
      });
    },
    analyze(request) {
      readsOnly("ctx.analyze");
      if (analysesList.length >= MAX_SCRIPT_ANALYSES) {
        throw new ScriptRunError(`A script can request at most ${MAX_SCRIPT_ANALYSES} external analysis runs per execution.`);
      }
      if (!request || typeof request.engine !== "string" || !request.engine.trim()) {
        throw new ScriptRunError('ctx.analyze requires { engine: "energyplus_native" | ..., options?, writeback? }.');
      }
      const engine = request.engine.trim().slice(0, 80);
      const cleanLabel = request.label?.trim().slice(0, 160);
      analysesList.push({
        engine,
        ...(cleanLabel ? { label: cleanLabel } : {}),
        ...(request.options ? { options: { ...request.options } } : {}),
        ...(request.writeback !== undefined ? { writeback: Boolean(request.writeback) } : {}),
      });
    },
    calcs() {
      return withPackSet(input.packs, () => scriptCalcs.list()).map((c) => ({ id: c.id, title: c.title, domain: c.domain, summary: c.summary, readsModel: c.needsModel }));
    },
    calc(asked) {
      const request = withCodeEditionNames(asked);
      // A calc that reads the model answers from all of it or not at all: the slice was made for it
      // (reads.calc), or the script reads every kind it declares. Else the run stops, naming what to add.
      const info = withPackSet(input.packs, () => scriptCalcs.get(request.calc))?.info;
      const readsModel = info?.needsModel === true;
      const incomplete = readsModel ? calcReadIssue(input.slice, info) : null;
      if (incomplete) throw new ScriptReadError(incomplete);
      // Derive project adopted code editions & jurisdiction from active model-level
      // determinations (`jurisdiction`, `code_of_record.*`) when not explicitly supplied.
      const adoptions = readActiveCodeAdoptions(working, {
        electrical: "Electrical",
        plumbing: "IPC",
        fuel_gas: "IFGC",
      });
      const jurisdiction = request.jurisdiction ?? adoptions.jurisdiction ?? undefined;
      const toAdoption = (a: (typeof adoptions.byDomain)[string] | undefined) =>
        a ? { codeName: a.codeName, edition: a.edition, status: a.status, ...(a.instrument ? { instrument: a.instrument } : {}) } : undefined;
      const plumbingAdopt = toAdoption(adoptions.byDomain.plumbing);
      const fuelGasAdopt = toAdoption(adoptions.byDomain.fuel_gas);
      const electrical = adoptions.byDomain.electrical;
      const electricalAdopt = electrical
        ? { ...toAdoption(electrical)!, ...(adoptions.jurisdiction ? { jurisdiction: adoptions.jurisdiction } : {}) }
        : undefined;
      let modelKey: string | undefined;
      if (readsModel) {
        const scope = info.modelKinds ? JSON.stringify([...new Set(info.modelKinds)].sort()) : "*";
        let key = calcKeys.get(scope);
        if (!key) {
          key = new CalcModelKey(working, info.modelKinds);
          calcKeys.set(scope, key);
        }
        modelKey = key.current(working);
      }
      const enriched = {
        ...request,
        ...(jurisdiction && !request.jurisdiction && !request.state ? { jurisdiction } : {}),
        ...(electricalAdopt ? { projectAdoption: electricalAdopt } : {}),
        ...(plumbingAdopt || fuelGasAdopt
          ? {
              projectAdoptions: {
                ...(plumbingAdopt ? { plumbing: plumbingAdopt } : {}),
                ...(fuelGasAdopt ? { fuel_gas: fuelGasAdopt } : {}),
              },
            }
          : {}),
        model: working,
        // The working copy's id and revision don't name its content, so the run key takes the content the calc reads.
        ...(modelKey !== undefined ? { modelKey } : {}),
      };
      return withPackSet(input.packs, () => scriptCalcs.run(enriched));
    },
    editSteps(command) {
      if (typeof command !== "object" || command === null || !("type" in command) || typeof command.type !== "string") throw new ScriptRunError("editSteps takes an edit (an object with a type), e.g. a plan's command from ctx.read.");
      const steps: unknown = "commands" in command && NESTED_BATCHES.has(command.type) ? command.commands : null;
      if (Array.isArray(steps)) for (const step of steps) ctx.editSteps(step);
      else ctx.edit(command as Command);
    },
    reads() {
      return withPackSet(input.packs, () => activePackSet().items(PACK_READ_POINT)).map((r) => ({ id: r.id, label: r.label }));
    },
    read<T>(id: string, readInput?: unknown): T {
      const def = withPackSet(input.packs, () => activePackSet().items(PACK_READ_POINT).find((r) => r.id === id));
      if (!def) {
        const words = withPackSet(input.packs, () => pinnedReadMissingWords(id, input.slice, activePackSet(), input.carriedAddOns)) ?? `No add-on read "${id}" on this model. ctx.reads() lists them`;
        throw new ScriptRunError(`${words}${missingTradesWords(input.slice)}.`);
      }
      const out: unknown = withPackSet(input.packs, () => def.run(working, readInput ?? {}, {
        complete: input.slice.complete === true,
        holdsAll: (kind) => sliceHoldsAll(input.slice, kind),
      }));
      if (isRefusal(out)) throw new ScriptRunError(`${def.label}: ${out.refused}`);
      return out as T;
    },
    proposers() {
      return withPackSet(input.packs, () => proposersFor(working)).map((p) => ({ id: p.id, label: p.label, hosts: p.hosts }));
    },
    propose(proposerId, request) {
      const answer = withPackSet(input.packs, () => runProposer(working, proposerId, request));
      if ("refused" in answer) throw new ScriptRunError(answer.refused);
      return answer;
    },
    acceptGhosts(ghosts, words) {
      readsOnly("ctx.acceptGhosts");
      const command = acceptGhostsCommand(working, ghosts, { label: words, partIdPrefix: deterministicId(seed, counter++, "ghost") });
      if (typeof command === "string") throw new ScriptRunError(command);
      ctx.edit(command);
    },
    edit(command) {
      readsOnly("ctx.edit");
      if (kind === "part") throw new ScriptRunError("A part script makes part types (ctx.parts.define), not edits.");
      if (branchAction !== null) throw new ScriptBuildError(BRANCH_MIXED_ERROR);
      const n = steps.length + 1;
      const why = stepRefusal(command);
      if (why) throw new ScriptRunError(`Step ${n}: ${why}`);
      // Parsed as a one-step batch: the kernel's own check that it is a single edit a batch may hold.
      const one = { type: "batch_edits", commands: [command] };
      const parsed = withPackSet(input.packs, () => commandSchema.safeParse(one));
      if (!parsed.success) throw new ScriptRunError(`Step ${n} (${command.type}) isn't a valid edit: ${commandIssueMessage(parsed.error, one)}${unitWords(command)}${missingTradesWords(input.slice)}`);
      const step = isEditBatchCommand(parsed.data) ? parsed.data.commands[0] : undefined;
      if (!step) throw new ScriptRunError(`Step ${n} (${command.type}) isn't a single edit.`);
      // The seed can meet any wall or add-on boundary. Guard helper calls and direct script edits alike.
      if (step.type === "edit_space" && step.retrace) onCompleteWorking(ctx, "edit_space retrace", () => undefined);
      // An undo or a discard is one result on its own (the kernel never batches either): it lands as the bare command.
      const first = steps[0]?.type;
      if (first === "undo" || first === "discard_branch_changes") throw new ScriptRunError(`Step ${n} (${command.type}): ${first === "undo" ? UNDO_ALONE : DISCARD_ALONE}`);
      if ((step.type === "undo" || step.type === "discard_branch_changes") && steps.length > 0) throw new ScriptRunError(`Step ${n} (${step.type}): ${step.type === "undo" ? UNDO_ALONE : DISCARD_ALONE}`);
      if (step.type === "discard_branch_changes") {
        // Decided by the host and the model server on Main at the branch's start, which a sealed run doesn't hold (#1335):
        // recorded as it is; the preview the host shows comes from that decision.
        steps.push(step);
        return;
      }
      // Direct catalog edits and checks.configureRules share this step, including edits in ctx.editSteps.
      if (step.type === "save_catalog_entry" && step.entry.type === "lint_settings") {
        const entry = step.entry;
        const problem = withPackSet(input.packs, () => ruleSettingsEntryProblem(working, activeLintRules(), entry));
        if (problem) throw new ScriptRunError(`Step ${n} (save_catalog_entry): ${problem}`);
      }
      const authorizedDeterminations = [
        ...supersededInRun.keys(),
        ...supersededInRun.values(),
        ...recordedInRun,
      ];
      const execCtx = {
        actorId: "script-runner",
        actor: { id: "script-runner", name: "Script", kind: "human" as const },
        ...(authorizedDeterminations.length > 0 ? { overrideDeterminationIds: authorizedDeterminations } : {}),
        ...(step.type === "undo" ? undoContext(input.slice, step.revision, n) : {}),
      };
      const priorElements = working.elements;
      const result = withPackSet(input.packs, () => withUpgradePolicy(serverReads, () => executeCommand(working, step, execCtx)));
      if (!result.ok) {
        const outside = result.error.code === "element_not_found" ? outsideSliceWords(input.slice, working, result.error) : null;
        // The broad already_exists code also covers names and marks. Only a
        // typed ID matching the requested create ID proves this remedy.
        const requestedId = step.type === "create_level" ? step.levelId : step.type === "create_element" ? step.elementId : undefined;
        const duplicateId = result.error.code === "already_exists" && requestedId !== undefined &&
          result.error.elementIds.length === 1 && result.error.elementIds[0] === requestedId && Object.hasOwn(working.elements, requestedId)
          ? requestedId : undefined;
        const outsideReadIds = !input.slice.reads.all && outside?.typedIds.length ? outside.typedIds : undefined;
        const missingInputIds = missingInputsOf(result.error)?.map(input => input.id);
        const site = { revision: input.slice.revision, duplicateId, outsideReadIds, missingInputIds };
        if (outside?.message) throw markScriptRefusal(new ScriptRunError(`Step ${n} (${command.type}) was refused: ${outside.message}`), result.error, site);
        const nearest = nearestRunReadWords(input.slice, step, result.error);
        if (nearest) throw markScriptRefusal(new ScriptRunError(`Step ${n} (${command.type}) was refused: ${nearest}`), result.error, site);
        const switchWords = addOnSwitchWords(input.slice, input.carriedAddOns, step, result.error);
        if (switchWords) throw markScriptRefusal(new ScriptRunError(`Step ${n} (${command.type}) was refused: ${switchWords}`), result.error, site);
        throw markScriptRefusal(new ScriptRunError(`Step ${n} (${command.type}) was refused: ${result.error.message}${missingTradesWords(input.slice)}`), result.error, site);
      }
      if (step.type === "undo") {
        // What the undo puts back, by id (#1335): restored elements keep their original ids.
        const ids = [...new Set([...result.changedIds, ...result.removedIds])].sort();
        ctx.report(`Undo Rev ${step.revision}`, {
          restored: ids.filter((id) => !working.elements[id] && result.model.elements[id]),
          edited: ids.filter((id) => working.elements[id] && result.model.elements[id]),
          removed: ids.filter((id) => working.elements[id] && !result.model.elements[id]),
        });
      }
      for (const key of calcKeys.values()) key.advance(working, result);
      working = result.model;
      if (step.type === "supersede_determination") {
        supersededInRun.set(step.determinationId, step.newDeterminationId);
      } else if (step.type === "record_determination") {
        recordedInRun.add(step.determinationId);
      }
      for (const id of directTouchedIdsOf(result) ?? result.changedIds) {
        touched.add(id);
        const before = initialModel.elements[id];
        if (before && !GRAPH_RECORD_KINDS.has(before.kind)) {
          modifiedOrDeleted.add(id);
          const after = working.elements[id];
          const wasDeleted = "deleted" in before && before.deleted === true;
          const nowDeleted = after === undefined || ("deleted" in after && after.deleted === true);
          if (!wasDeleted && nowDeleted) deletedModelIds.add(id);
        }
      }
      for (const id of result.removedIds) {
        touched.delete(id);
        const before = initialModel.elements[id];
        if (before && !GRAPH_RECORD_KINDS.has(before.kind)) {
          modifiedOrDeleted.add(id);
          deletedModelIds.add(id);
        }
      }
      steps.push(step);
      // A connect_into that joined some sources but not all lands; say which were left out and why,
      // so the preview shows it rather than the model quietly missing a connection.
      if (step.type === "connect_into" && result.summary && result.summary.length > 1) {
        ctx.report(`Step ${n} (connect_into): not all connected`, result.summary.join(". "));
      }
      // Records about something this step deleted, kept or gone with it: said in the preview, never silent.
      const about = step.type === "delete_elements" ? recordsDescribing(priorElements, new Set(result.removedIds), new Set(step.ids)) : [];
      if (about.length > 0) {
        const words = (gone: boolean) => about.filter((el) => (working.elements[el.id] === undefined) === gone).map(describedRecordWords);
        ctx.report(`Step ${n} (delete_elements): records about what it deleted`, { deletedToo: words(true), keptWithoutIt: words(false) });
      }
      // A resize stretch whose end was on a tap moved that end clear of it; say where it went.
      const movedOffTap = step.type === "resize_stretch" ? (result.summary ?? []).filter((line) => / of the stretch at .* was on the /.test(line)) : [];
      if (movedOffTap.length > 0) ctx.report(`Step ${n} (resize_stretch): stretch end moved off a tap`, movedOffTap.join(". "));
      // A last-resort fitting (an unvaned mitred elbow) the step made is a warning in the preview, never silent.
      const lastResort = withPackSet(input.packs, () => lastResortFittingWords(priorElements, result.model.elements, directTouchedIdsOf(result) ?? result.changedIds));
      if (lastResort.length > 0) ctx.report(`Warning: step ${n} (${step.type}) made a last-resort fitting`, lastResort.join(" "));
    },
    parts: {
      define(typeId, def) {
        readsOnly("ctx.parts.define");
        if (kind !== "part") throw new ScriptRunError("Only a part script defines part types.");
        if (branchAction !== null) throw new ScriptBuildError(BRANCH_MIXED_ERROR);
        if (typeIds.has(typeId)) throw new ScriptRunError(`Part type ${typeId} is defined twice.`);
        typeIds.add(typeId);
        types.push({ typeId, definition: def });
      },
    },
  };
  bindWorking(ctx, {
    model: () => working, uneditedInput: () => steps.length || types.length || without !== null ? undefined : initialModel,
    comparing: () => without !== null,
    withoutElements(ids, words, read) {
      if (without !== null) throw new ScriptRunError("checks.whichChanged can't run inside another whichChanged's result.");
      const kept = working;
      const keptKeys = calcKeys;
      // The baseline also runs read-only. Each hypothetical deletion gets its own calc cache.
      if (ids.length) {
        const removed = withPackSet(input.packs, () => withUpgradePolicy(serverReads, () => executeCommand(
          working, { type: "delete_elements", ids: [...ids], policy: "cascade" },
          { actorId: "script-runner", actor: { id: "script-runner", name: "Script", kind: "human" } },
        )));
        if (!removed.ok) return { removed: false, why: removed.error.message };
        working = removed.model;
        calcKeys = new Map();
      }
      without = words;
      try {
        return { removed: true, value: read() };
      } finally {
        working = kept;
        calcKeys = keptKeys;
        without = null;
      }
    },
    // Removing a named target can leave a finding on the record that referred to it.
    packs: input.packs, touchedIds: () => [...touched, ...deletedModelIds], features, slice: input.slice,
    queueAutoCrop(request, crop) {
      const index = renders.length;
      ctx.render(request);
      const queuedAt = steps.length;
      refreshCrops.push(() => {
        if (steps.length === queuedAt) return;
        const regionMm = crop();
        // If the target disappeared, keep the requested extent instead of exposing the full sheet.
        if (regionMm) renders[index] = { ...renders[index]!, regionMm };
      });
    },
    recordBranchAction(action) {
      readsOnly("Branch actions");
      if (trial || steps.length > 0 || types.length > 0) throw new ScriptBuildError(BRANCH_MIXED_ERROR);
      if (branchAction !== null) {
        throw new ScriptBuildError("A script can emit at most one branch action per run. Create, switch, rebase, or merge a branch in separate scripts.");
      }
      branchAction = action;
    },
  });
  try {
    await definition.runWith(ctx, input.values);
    if (trial && trial.committedAt === undefined) throw new ScriptRunError("A local trial is still open. Call ctx.history.commit() to keep its edits in the preview or ctx.history.undo() to discard them.");
    // The host renders the final preview, including any edits made after a crop was queued.
    for (const refresh of refreshCrops) refresh();
  } catch (err) {
    throw withReports(err, reports);
  }
  const hasSubstantiveModelEdit = steps.some((s) => !GRAPH_ONLY_COMMAND_TYPES.has(s.type));
  // An undo lands alone as the kernel's bare `undo` (#1335): it restores the revision exactly and keeps no change note.
  const isUndo = steps[0]?.type === "undo" || steps[0]?.type === "discard_branch_changes";
  const keepsChangeNote = kind !== "part" && branchAction === null && steps.length > 0 && !isUndo && serverReads(GRAPH_DETERMINATIONS_FEATURE);
  if (privateNote && !keepsChangeNote) {
    const because = isUndo ? "an undo restores the saved revision exactly and keeps no change note"
      : !serverReads(GRAPH_DETERMINATIONS_FEATURE) && steps.length > 0 ? "this model's server doesn't keep decisions yet" : "this run saves no edits to the model";
    throw withReports(
      new ScriptRunError(
        `ctx.note's privateNote is saved on the run's change note in the model, and ${because}, so it can't be kept. Leave privateNote out of this run, or put it on ctx.decisions.record({ privateNote }) in a run that edits the model.`,
      ),
      reports,
    );
  }
  const report = reports.length > 0 ? { report: reports } : {};
  const renderPart = renders.length > 0 ? { renders } : {};
  const exportPart = exportsList.length > 0 ? { exports: exportsList } : {};
  const analysesPart = analysesList.length > 0 ? { analyses: analysesList } : {};
  const actionPart = reviewActions ? { reviewActions: true as const } : {};
  const publicNotePart = publicNote ? { publicNote } : {};
  const pendingBranch = branchAction as ScriptBranchAction | null;
  if (pendingBranch !== null) {
    if (steps.length > 0 || types.length > 0) throw withReports(new ScriptBuildError(BRANCH_MIXED_ERROR), reports);
    const chosen: ScriptBranchAction = pendingBranch;
    const defaultBranchLabel =
      chosen.action === "pull_comment" ? "Post a model pull request comment"
        : chosen.action === "merge_into"
        ? `Merge ${chosen.source ? `branch "${chosen.source}"` : "the current branch"} into branch "${chosen.target}"${chosen.summary ? `: ${chosen.summary}` : ""}`
        : chosen.action === "rebase"
          ? `Rebase current branch onto ${chosen.onto === "main" ? "Main" : "its parent"}${chosen.summary ? `: ${chosen.summary}` : ""}`
        : chosen.action === "create"
        ? `Create branch "${chosen.name}"${chosen.from !== undefined ? ` from "${chosen.from}"${chosen.fromRevision !== undefined ? ` at Rev ${chosen.fromRevision}` : ""}` : chosen.fromRevision !== undefined ? ` from Rev ${chosen.fromRevision}` : ""}`
        : chosen.action === "checkout"
          ? chosen.target.toLowerCase() === "main"
            ? "Switch to Main"
            : `Switch to branch "${chosen.target}"`
          : chosen.action === "close"
            ? `Close branch "${chosen.target}"${chosen.reason ? `: ${chosen.reason}` : ""}`
          : chosen.action === "rebase_from_main"
            ? chosen.summary
              ? `Rebase from Main: ${chosen.summary}`
              : "Rebase current branch from Main"
            : chosen.summary
              ? `Propose merge: ${chosen.summary}`
              : "Propose merge for review";
    return {
      kind: "branch_action",
      label: (label || defaultBranchLabel).slice(0, 160),
      branchAction: chosen,
      ...report,
      ...publicNotePart,
    };
  }
  if (kind === "part") {
    if (types.length === 0) throw withReports(new ScriptRunError("The part script defined no part types."), reports);
    return { kind: "part_types", types, ...report, ...renderPart, ...exportPart, ...analysesPart, ...publicNotePart };
  }
  if (steps.length === 0) {
    if (reports.length === 0 && renders.length === 0 && exportsList.length === 0 && analysesList.length === 0) throw new ScriptRunError("The script made no edits. To see values, images, exports, or simulations without editing, call ctx.report, markups.renderSheet, documents.exportModel, or ctx.analyze.");
    const defaultLabel =
      analysesList.length > 0
        ? `Requested ${analysesList.length} external analysis run${analysesList.length === 1 ? "" : "s"}`
        : exportsList.length > 0
          ? `Requested ${exportsList.length} file export${exportsList.length === 1 ? "" : "s"}`
          : renders.length > 0
            ? "Rendered sheet/view images"
            : "Nothing changed: reports only";
    return { kind: "edits", label: label || defaultLabel, steps: 0, batches: [], ...report, ...renderPart, ...exportPart, ...analysesPart, ...publicNotePart, ...actionPart };
  }
  const updatedStorybook = Boolean(publicNote) || recordedInRun.size > 0 || supersededInRun.size > 0;
  if (initialModel.settings.strictProvenance === true && hasSubstantiveModelEdit && !updatedStorybook) {
    throw withReports(
      new ScriptRunError(STRICT_PROVENANCE_NOTE_WORDS),
      reports,
    );
  }
  // Automatically record a concise advisory Storybook chapter in the model's provenance graph
  // whenever a mutating script provides a `publicNote` without recording/superseding an explicit
  // governing determination, so the Storybook & knowledge graph stay current without extra boilerplate.
  // A `privateNote` always gets one: the change note is where the model keeps it.
  if (keepsChangeNote && (privateNote || (hasSubstantiveModelEdit && publicNote && recordedInRun.size === 0 && supersededInRun.size === 0))) {
    const subject = inferStorybookSubject(working, touched);
    const why = publicNote || label || `${steps.length} edit${steps.length === 1 ? "" : "s"} by script`;
    const shortVal = (label || why).replace(/\s+/g, " ").trim().slice(0, 120);
    let noteDetId = ctx.id("det");
    while (working.elements[noteDetId]) noteDetId = ctx.id("det");
    ctx.edit({
      type: "record_determination",
      determinationId: noteDetId,
      subject,
      key: STORYBOOK_CHANGE_NOTE_KEY,
      title: (label || "Script change note").slice(0, 120),
      value: shortVal,
      reasoning: why,
      ...(publicNote ? { publicNote } : {}),
      ...(privateNote ? { privateNote } : {}),
      decidedBy: "Script",
      confidence: "medium",
    });
  }
  const impactedIds = [...modifiedOrDeleted];
  // A shared part type's edit reaches every placed part of that type, and the decisions on them.
  const governedIds = [...impactedIds, ...partsOfChangedTypes(initialModel, working, impactedIds).filter((id) => !modifiedOrDeleted.has(id))];
  const decisionImpacts: ScriptDecisionImpact[] =
    impactedIds.length > 0
      ? withPackSet(input.packs, () => decisionImpactsFor(initialModel, governedIds)).map((d) => {
          const supersededBy = supersededInRun.get(d.id);
          return {
            id: d.id,
            kind: d.kind,
            subjectId: d.subjectId,
            key: d.key,
            title: d.title,
            status: d.status,
            ...(d.publicNote ? { publicNote: d.publicNote } : {}),
            superseded: supersededBy !== undefined,
            ...(supersededBy !== undefined ? { supersededBy } : {}),
          };
        })
      : [];
  const detailImpacts: ScriptDetailImpact[] =
    impactedIds.length > 0
      ? linkedDetailImpacts(initialModel, impactedIds, {
          deletedElementIds: [...deletedModelIds],
          afterElements: working.elements,
        }).map((v) => ({
          viewId: v.viewId,
          viewName: v.viewName,
          matchedElementIds: [...v.matchedElementIds],
          matchedSystemIds: [...v.matchedSystemIds],
          deletedElementIds: [...v.deletedElementIds],
          notice: v.notice,
        }))
      : [];
  const decisionImpactsPart = decisionImpacts.length > 0 ? { decisionImpacts } : {};
  const detailImpactsPart = detailImpacts.length > 0 ? { detailImpacts } : {};
  const words = label || `${steps.length} edit${steps.length === 1 ? "" : "s"} by script`;
  return {
    kind: "edits",
    label: words,
    steps: steps.length,
    batches: chunkEdits(words, steps),
    ...report,
    ...renderPart,
    ...exportPart,
    ...analysesPart,
    ...actionPart,
    ...decisionImpactsPart,
    ...detailImpactsPart,
    ...publicNotePart,
  };
}

/** The report that stands in for those past the run's limit. */
const REPORTS_CUT: ScriptReport = { label: "more", value: `Reports past ${MAX_SCRIPT_REPORTS} or ${MAX_SCRIPT_REPORT_BYTES / 1024} KB were left out; report less, or a summary.` };

/** A reported value as plain JSON data, or the script's error in words. */
function plainData(label: string, value: unknown): unknown {
  if (value === undefined) return null;
  let text: string | undefined;
  try {
    text = JSON.stringify(value);
  } catch (err) {
    throw new ScriptRunError(`ctx.report("${label}") takes plain data (numbers, text, lists, objects); this value can't be written out (${err instanceof Error ? err.message : String(err)}).`);
  }
  if (text === undefined) throw new ScriptRunError(`ctx.report("${label}") takes plain data (numbers, text, lists, objects), not a function or symbol.`);
  return JSON.parse(text);
}

/** At most this much of a stopped run's message is its reports (the runner keeps 4000 characters). */
const STOPPED_REPORT_CHARS = 1500;

/** The error, with what the script reported before it stopped (an error from the script's own realm keeps its stack, so its line). */
function withReports(err: unknown, reports: readonly ScriptReport[]): unknown {
  if (reports.length === 0 || typeof err !== "object" || err === null) return err;
  const message: unknown = Reflect.get(err, "message");
  if (typeof message !== "string") return err;
  const room = Math.min(STOPPED_REPORT_CHARS, 3500 - message.length);
  if (room < 80) return err;
  const all = reports.map((r) => `${r.label}: ${JSON.stringify(r.value)}`).join("; ");
  Reflect.set(err, "message", `${message}. What it reported before stopping: ${all.length > room ? `${all.slice(0, room - 1)}…` : all}`);
  return err;
}

/** Why an edit that didn't parse may hold a units.* value or NaN where the kernel wants plain millimetres ("" when it doesn't). */
function unitWords(command: unknown): string {
  const found = unitProblem(command, "", 0, { left: 20_000 });
  return found ? `. ${found} Kernel commands take plain millimetres: units.in_(length, "mm") is the number, or use a kit helper (building.walls, building.ceiling, equipment.place) that takes units.* values.` : "";
}

function unitProblem(value: unknown, path: string, depth: number, budget: { left: number }): string | null {
  if (budget.left-- <= 0 || depth > 12) return null;
  if (typeof value === "number") return Number.isNaN(value) ? `${path || "A value"} is NaN: arithmetic on a units.* value (a measure, not a number) gives NaN.` : null;
  if (typeof value !== "object" || value === null) return null;
  if (Array.isArray(value)) {
    for (const [i, v] of value.entries()) {
      const found = unitProblem(v, `${path}[${i}]`, depth + 1, budget);
      if (found) return found;
    }
    return null;
  }
  const keys = Object.keys(value);
  const kind: unknown = Reflect.get(value, "kind");
  if (keys.length === 2 && typeof kind === "string" && typeof Reflect.get(value, "value") === "number") return `${path || "A value"} is a ${kind} measure (units.*), not a number.`;
  for (const k of keys) {
    const found = unitProblem(Reflect.get(value, k), path ? `${path}.${k}` : k, depth + 1, budget);
    if (found) return found;
  }
  return null;
}

/** The batches a plan may come as; each holds single edits (or, for batch_edits, more batches). */
const NESTED_BATCHES: ReadonlySet<string> = new Set(["batch_edits", "batch_documents", "batch_service_links"]);

function isRefusal(value: unknown): value is { readonly refused: string } {
  return typeof value === "object" && value !== null && "refused" in value && typeof value.refused === "string";
}

/**
 * Why a run that edits a strict-provenance model with no Storybook note stops. The run and the
 * check before it (`scriptPreflight`, behind bim_check_output) say these same words.
 */
export const STRICT_PROVENANCE_NOTE_WORDS =
  'Strict provenance is enabled: scripts that modify the model must update the Storybook with ctx.note({ publicNote: "why this change was made" }) (or defineScript({ notes: { publicNote } })) or ctx.decisions.record(...) / ctx.decisions.supersede(...).';

/** Commands that only mutate graph/provenance metadata and do not require an additional Storybook note. */
export const GRAPH_ONLY_COMMAND_TYPES: ReadonlySet<string> = new Set([
  "record_determination",
  "supersede_determination",
  "set_requirement_state",
  "add_local_rule",
  "edit_local_rule",
  "delete_local_rules",
  "set_strict_provenance",
]);

/** What `ctx.decisions.why` says about an id the script's reads leave out: the requirements graph only sees what the script reads. */
function notReadWords(id: string): string {
  return `${id} isn't in what this script reads, so nothing can be said about it. Add its kind to the script's reads (reads.kinds, such as "space" for a room) and run it again.`;
}

function resolveGraphNode(model: ModelState, target: string | NodeRef): NodeRef {
  if (typeof target !== "string") return target;
  const el = model.elements[target];
  if (!el) return { kind: "element", id: target };
  if (el.kind === "space") return { kind: "space", id: el.id };
  if (el.kind === "zone") return { kind: "zone", id: el.id };
  if (el.kind === "determination") return { kind: "determination", id: el.id };
  if (el.kind === "rule") return { kind: "rule", id: el.id };
  return { kind: "element", id: el.id };
}

function collectDirectServiceLinks(model: ModelState, targetIds: readonly string[], limit: number): readonly string[] {
  const idSet = new Set(targetIds);
  const found = new Set<string>();
  for (const id of targetIds) {
    const el = model.elements[id];
    if (el?.kind === "part" && el.served) {
      for (const linkId of Object.values(el.served)) found.add(linkId);
    }
  }
  for (const el of elementsOfKind(model.elements, "service_link")) {
    if (idSet.has(el.source.elementId) || el.members.some((m) => idSet.has(m.elementId))) {
      found.add(el.id);
    }
    if (found.size >= limit) break;
  }
  return [...found].sort().slice(0, limit);
}

function inferStorybookSubject(
  model: ModelState,
  touchedIds: ReadonlySet<string>,
): { readonly kind: "model" } | { readonly kind: "space" | "zone" | "element"; readonly id: string } {
  const systemIds = new Set<string>();
  const singleAnchors = new Set<string>();
  for (const id of touchedIds) {
    const el = model.elements[id];
    if (!el || GRAPH_RECORD_KINDS.has(el.kind)) continue;
    if (el.kind === "mep_system") {
      systemIds.add(el.id);
    } else if ("systemId" in el && typeof el.systemId === "string" && el.systemId) {
      systemIds.add(el.systemId);
    } else {
      singleAnchors.add(el.id);
    }
  }
  if (systemIds.size === 1) {
    const [sysId] = systemIds;
    if (sysId && model.elements[sysId]) return { kind: "element", id: sysId };
  }
  if (systemIds.size === 0 && singleAnchors.size === 1) {
    const [elId] = singleAnchors;
    const el = elId ? model.elements[elId] : undefined;
    if (el?.kind === "space") return { kind: "space", id: el.id };
    if (el?.kind === "zone") return { kind: "zone", id: el.id };
    if (el) return { kind: "element", id: el.id };
  }
  return { kind: "model" };
}

/** The kit's static check of a script's source before anything runs (library rule; same words at install). */
export function checkScriptSource(source: string): string[] {
  return scriptSourceIssues(source);
}

/** Said when a script mixes an undo with other edits. */
export const UNDO_ALONE = "an undo is a result on its own; run it in its own script, then run other edits in another";

/** Said when a script mixes discarding branch changes with other edits. */
export const DISCARD_ALONE = "discarding branch changes is a result on its own; run it in its own script, then run other edits in another";

/**
 * The history and actor an undo step is decided on, from the slice's
 * `reads.undo` (#1335): the kernel's own rules then apply unchanged (your
 * own revisions only, refused when anyone changed the same elements since).
 */
function undoContext(slice: ModelSlice | null | undefined, revision: number, n: number): { readonly history: ModelSliceUndoHistory; readonly actorId: string } {
  const declared = slice?.reads.undo;
  const ask = `declare reads: { undo: ${revision} } so the host reads this branch's history from Rev ${revision}`;
  if (declared === undefined || (declared !== true && declared > revision)) throw new ScriptRunError(`Step ${n} (undo): ${ask}.`);
  const read = slice?.undo;
  if (!read) throw new ScriptRunError(`Step ${n} (undo): this host didn't read the branch's history, so Rev ${revision} can't be undone from a script here.`);
  if ("refused" in read) throw new ScriptRunError(`Step ${n} (undo) was refused: ${read.refused}`);
  const oldest = read.history[0]?.revision;
  if (declared === true && revision <= (slice?.revision ?? 0) && (oldest === undefined || revision < oldest)) {
    throw new ScriptRunError(`Step ${n} (undo): Rev ${revision} is older than the recent history this run read${oldest === undefined ? "" : ` (from Rev ${oldest})`}; ${ask}.`);
  }
  return { history: read.history, actorId: read.actorId };
}

type ModelSliceUndoHistory = Extract<NonNullable<ModelSlice["undo"]>, { readonly history: unknown }>["history"];
