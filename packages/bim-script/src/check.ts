import {
  PART_VIEWS,
  PartGeometryUnavailableError,
  PartModelError,
  executeCommand,
  type BranchBase,
  partConnectorServiceProblems,
  partTypeImportReport,
  partTypeIssues,
  partViewLinework,
  partViewSvg,
  previewEdit,
  withUpgradePolicy,
  type Command,
  type ModelState,
  type PartTypeDefinition,
  type PartView,
} from "@permitzip/bim-kernel";
import { withModelStatePacks } from "@permitzip/bim-kernel/packs";
import { nativeFirstOutputWarnings, type NativeFirstWarning } from "./native-first-check";
import { landingOf, parseScriptOutput, type ScriptBranchAction, type ScriptOutput } from "./output";
import { kernelRefusalFields, type ScriptRefusal } from "./refusal";
import { kernelRefusalNext } from "./next-step";
import { sliceHoldsAll, type ModelSlice } from "./slice";

/**
 * The kit's checks (SCRIPTING-PROPOSAL §5.1), the same on a laptop, in a
 * sandbox, in CI and on the server: each batch through round 8's preflight
 * (`previewEdit`: refused-at, what it re-opens, quantity changes) in order,
 * optional lint on what each batch touched, and for part types the kernel's
 * part checks, the connector import report and a picture per view. Runs no
 * script code.
 */

export interface LintFinding {
  readonly severity: string;
  readonly message: string;
  readonly elementIds: readonly string[];
}

/** The host's lint over one batch (bim-lint's engine, scoped to the changed ids). */
export type OutputLint = (before: ModelState, after: ModelState, changedIds: readonly string[]) => readonly LintFinding[];

export interface CheckOptions {
  readonly lint?: OutputLint;
  /** Called once after all edit batches succeed with the post-script model and every touched element id. */
  readonly onAfterEdits?: (after: ModelState, touchedIds: readonly string[]) => void;
  /** Features the model server advertises (the slice's `features`): batches are decided under them, as the server will. */
  readonly features?: readonly string[];
  /** Part types: draw a picture of each view (needs the geometry engine; absent pictures are noted). Default true. */
  readonly pictures?: boolean;
  /**
   * The slice the script ran on. For a creation refusal, it can say that the script did not read the requested ID.
   */
  readonly slice?: Pick<ModelSlice, "complete" | "reads" | "elements" | "undo">;
  /** Main at the branch's start for a discard's ids, read by the host after the run (#1335). */
  readonly branchBase?: BranchBase;
}

/**
 * A hint for an explicitly requested creation ID that was not read. The suggested kind is the script's own
 * requested kind, never the existing element's kind or properties. Check the original model and slice, not
 * the working model advancing through batches: duplicates introduced by the script aren't missing reads.
 */
function refusedDetails(model: ModelState, { slice }: CheckOptions, message: string, refusal: ScriptRefusal, commands: readonly Command[]) {
  if (refusal.kernel_code !== "already_exists" || refusal.element_ids.length !== 1) return { message };
  for (const command of commands) {
    const request = command.type === "create_element" ? { id: command.elementId, kind: command.kind }
      : command.type === "create_level" ? { id: command.levelId, kind: "level" }
        : null;
    if (!request || request.id !== refusal.element_ids[0] || !Object.hasOwn(model.elements, request.id)) continue;
    const unseen = slice && !slice.complete && !Object.hasOwn(slice.elements, request.id) && !sliceHoldsAll(slice, request.kind);
    const next = kernelRefusalNext(refusal.kernel_code, refusal.element_ids, {
      action: unseen ? "add_to_reads" : "use_fresh_id", element_ids: [request.id],
    });
    if (!unseen) return { message, next };
    const alternative = request.kind === "level" ? "set reads.levels to true" : `add "${request.kind}" to reads.kinds`;
    return { message: `${message.replace(/[.\s]*$/, ".")} This ID wasn't in the script's reads. Check the ID with reads.ids or ${alternative} for the kind you're creating. Then skip or edit the existing element, or choose a new id for a different one.`, next };
  }
  return { message };
}

export type BatchCheck = {
  readonly label: string;
  readonly steps: number;
  readonly reopens: readonly { readonly what: string; readonly because: string }[];
  readonly quantityChanges: readonly string[];
  readonly lint: readonly LintFinding[];
  /** Round 8's preflight fingerprint: an Approve card re-asks when the head no longer gives it. */
  readonly fingerprint: string;
} & ({ readonly status: "checked"; readonly message?: never } | ({ readonly status: "refused"; readonly message: string; readonly next?: string } & ScriptRefusal));

export interface PartCheck {
  readonly typeId: string;
  /** Blocking structural or schema problems (`partTypeIssues`): a type with problems cannot be saved. */
  readonly problems: readonly string[];
  /** Advisory connector-report warnings (`partTypeImportReport`): surfaced in checks and approvals; saving is still allowed. */
  readonly warnings: readonly string[];
  readonly pictures: Readonly<Partial<Record<PartView, string>>>;
  readonly notes: readonly string[];
}

export type OutputCheck =
  | {
      readonly kind: "edits";
      readonly ok: boolean;
      readonly steps: number;
      readonly batches: readonly BatchCheck[];
      readonly warnings?: readonly NativeFirstWarning[];
    }
  | { readonly kind: "part_types"; readonly ok: boolean; readonly types: readonly PartCheck[] }
  | { readonly kind: "branch_action"; readonly ok: boolean; readonly action: ScriptBranchAction; readonly problems: readonly string[] };

/** Checks a script's output (raw JSON from a runner, or the kit's own) against `model`. Never commits. */
export function checkScriptOutput(model: ModelState, raw: unknown, options: CheckOptions = {}): OutputCheck {
  const features = new Set(options.features ?? []);
  return withModelStatePacks(model, () => withUpgradePolicy((f) => features.has(f), () => checkIn(model, raw, options)));
}

function checkIn(model: ModelState, raw: unknown, options: CheckOptions): OutputCheck {
  const output: ScriptOutput = parseScriptOutput(raw);
  if (output.kind === "part_types") {
    const types = output.types.map((t) => checkPart(t.typeId, t.definition, options.pictures ?? true));
    return { kind: "part_types", ok: types.every((t) => t.problems.length === 0), types };
  }
  if (output.kind === "branch_action") {
    const problems: string[] = [];
    const action = output.branchAction;
    if (action.action === "create" && action.fromRevision !== undefined && action.fromRevision > Number(model.revision)) {
      problems.push(`fromRevision (${action.fromRevision}) is newer than the model's current revision (${Number(model.revision)}).`);
    }
    return { kind: "branch_action", ok: problems.length === 0, action, problems };
  }
  const warnings = nativeFirstOutputWarnings(output);
  const warningsPart = warnings.length > 0 ? { warnings } : {};
  const batches: BatchCheck[] = [];
  const touched = new Set<string>();
  let head = model;
  const scriptCheckCtx = { actorId: "script-runner", actor: { id: "script-runner", name: "Script", kind: "human" as const } };
  for (const [index, batch] of output.batches.entries()) {
    // A one-step undo batch is decided as the bare `undo` it lands as, on the history the run read (#1335).
    const landing = landingOf(batch, scriptCheckCtx, { ...(options.slice?.undo ? { undo: options.slice.undo } : {}), ...(options.branchBase ? { branchBase: options.branchBase } : {}) });
    const preview = previewEdit(head, landing.command, { label: batch.label, context: landing.context });
    if (preview.status === "refused") {
      const refusal = kernelRefusalFields(preview);
      batches.push({ label: batch.label, steps: batch.commands.length, status: "refused", ...refusedDetails(model, options, preview.message, refusal, batch.commands), ...refusal, reopens: [], quantityChanges: [], lint: [], fingerprint: preview.fingerprint });
      return { kind: "edits", ok: false, steps: output.steps, batches, ...warningsPart };
    }
    // The next batch (or lint / post-edit clash check) needs the head after this one; the last batch without them doesn't.
    if (!options.lint && !options.onAfterEdits && index === output.batches.length - 1) {
      batches.push({ label: batch.label, steps: batch.commands.length, status: "checked", reopens: preview.reopens, quantityChanges: preview.quantityChanges, lint: [], fingerprint: preview.fingerprint });
      break;
    }
    const applied = executeCommand(head, landing.command, landing.context);
    if (!applied.ok) {
      const refusal = kernelRefusalFields(applied.error);
      batches.push({ label: batch.label, steps: batch.commands.length, status: "refused", ...refusedDetails(model, options, applied.error.message, refusal, batch.commands), ...refusal, reopens: [], quantityChanges: [], lint: [], fingerprint: preview.fingerprint });
      return { kind: "edits", ok: false, steps: output.steps, batches, ...warningsPart };
    }
    const affected = [...applied.changedIds, ...applied.removedIds];
    for (const id of affected) touched.add(id);
    const lint = options.lint ? options.lint(head, applied.model, affected) : [];
    batches.push({ label: batch.label, steps: batch.commands.length, status: "checked", reopens: preview.reopens, quantityChanges: preview.quantityChanges, lint, fingerprint: preview.fingerprint });
    head = applied.model;
  }
  options.onAfterEdits?.(head, [...touched]);
  return { kind: "edits", ok: true, steps: output.steps, batches, ...warningsPart };
}

function checkPart(typeId: string, def: PartTypeDefinition, pictures: boolean): PartCheck {
  const problems = [...partTypeIssues(def), ...partConnectorServiceProblems(def)].map((i) => `${i.field}: ${i.message}`);
  const report = partTypeImportReport(def);
  const warnings = report.problems.map((p) => `${p.connectorLabel}: ${p.message} (${p.nextStep}).`);
  const drawn: Partial<Record<PartView, string>> = {};
  const notes: string[] = [];
  // The view pictures draw the part's solid (kit bodies are all solid features); a hand-written definition of primitives only has none.
  if (pictures && problems.length === 0 && !def.model) notes.push("No pictures: this part is made of simple shapes with no 3D model to draw views from.");
  else if (pictures && problems.length === 0) {
    for (const view of PART_VIEWS) {
      try {
        drawn[view] = partViewSvg(partViewLinework(def, view, def.typeValues));
      } catch (err) {
        if (err instanceof PartModelError) {
          // A valid part whose drawing needs something this host doesn't have (an imported body file not loaded here).
          notes.push(`No pictures: ${err.message}.`);
          break;
        }
        if (!(err instanceof PartGeometryUnavailableError)) throw err;
        notes.push(`No ${view} picture: the geometry engine isn't loaded here.`);
        break;
      }
    }
  }
  return { typeId, problems, warnings, pictures: drawn, notes };
}
