import { isReadonlyArray, wallLength, type BimElement, type ModelState } from "@permitzip/bim-kernel";
import { measure, type Measure } from "@permitzip/bim-units";
import { checkScriptOutput } from "./check";
import type { ScriptContext } from "./context";
import { ScriptOutputError } from "./output";
import { onUneditedInput } from "./working";

const MAX_SELECTED_IDS = 16;
const MAX_INPUT_ELEMENTS = 4096;
const SUPPORTED_EDITS = new Set(["move_line_end", "move_wall", "create_elements", "delete_elements"]);

export interface WallAlternativeBase {
  readonly modelId: string;
  readonly revision: number;
}

export interface WallAlternativeDraft {
  readonly label: string;
  /** The input revision used when the proposal was prepared, not the current head copied over it. */
  readonly base: WallAlternativeBase;
  /** One native wall edit, as a script step. */
  readonly command: unknown;
}

export interface WallAlternativesSpec {
  readonly wallIds: readonly string[];
  readonly alternatives: readonly [WallAlternativeDraft, WallAlternativeDraft];
}

export type WallAlternativeEvidence =
  | { readonly status: "measured"; readonly centerline: Measure }
  | { readonly status: "absent" }
  | { readonly status: "unsupported"; readonly kind: string };

export interface WallAlternativeRow {
  readonly wallId: string;
  readonly status: "matched" | "added" | "removed" | "absent" | "unsupported";
  readonly before: WallAlternativeEvidence;
  readonly after: WallAlternativeEvidence;
  /** Only present when this exact ID holds a measured wall on both sides. */
  readonly delta?: Measure;
}

export type WallAlternativeCheck =
  | { readonly status: "stale" | "unsupported" | "refused"; readonly label: string; readonly reason: string; readonly code?: string }
  | {
      readonly status: "checked";
      readonly label: string;
      readonly walls: readonly WallAlternativeRow[];
      readonly totals?: { readonly before: Measure; readonly after: Measure; readonly delta: Measure };
    };

export type WallAlternativesResult =
  | { readonly status: "not_checked"; readonly reason: string }
  | {
      readonly status: "comparable" | "not_comparable";
      readonly base: WallAlternativeBase;
      readonly alternatives: readonly [WallAlternativeCheck, WallAlternativeCheck];
    };

const lengthMm = (value: number): Measure => measure("length", value, "mm");

function evidence(model: ModelState, id: string): WallAlternativeEvidence {
  const el: BimElement | undefined = Object.hasOwn(model.elements, id) ? model.elements[id] : undefined;
  if (!el) return { status: "absent" };
  if (el.kind !== "wall") return { status: "unsupported", kind: el.kind };
  if (!el.start || !el.end) return { status: "unsupported", kind: "wall" };
  const mm = wallLength(el);
  return Number.isFinite(mm) && mm > 0 ? { status: "measured", centerline: lengthMm(mm) } : { status: "unsupported", kind: "wall" };
}

function checkAlternative(model: ModelState, ids: readonly string[], before: readonly WallAlternativeEvidence[], draft: WallAlternativeDraft, features: readonly string[]): WallAlternativeCheck {
  const label = typeof draft?.label === "string" ? draft.label.trim().slice(0, 100) : "";
  if (!label) return { status: "unsupported", label: "Unnamed alternative", reason: "Give each edit a short label." };
  if (draft.base?.modelId !== model.modelId || draft.base?.revision !== Number(model.revision)) {
    return { status: "stale", label, reason: "This proposal does not name this model and input revision. Recreate it against the same saved base as the other proposal." };
  }
  const command = draft.command;
  if (!command || typeof command !== "object" || !("type" in command) || typeof command.type !== "string" || !SUPPORTED_EDITS.has(command.type)) {
    return { status: "unsupported", label, reason: "Supply one native move_line_end, move_wall, create_elements or delete_elements edit per alternative." };
  }
  // One bounded, ordinary edit. The kit parses and previews exactly as it does
  // for approval, but this callback receives only a temporary result.
  let after: ModelState | undefined;
  try {
    const checked = checkScriptOutput(model, {
      kind: "edits", label, steps: 1, batches: [{ type: "batch_edits", label, commands: [command] }],
    }, { features, pictures: false, onAfterEdits(next) { after = next; } });
    if (checked.kind === "edits" && !checked.ok) {
      const problem = checked.batches.find((batch) => batch.status === "refused");
      return { status: "refused", label, reason: problem?.message?.slice(0, 320) ?? "The native edit was refused.", ...(problem?.kernel_code ? { code: problem.kernel_code } : {}) };
    }
  } catch (error) {
    // Don't echo the submitted proposal in a read-only receipt.
    if (!(error instanceof ScriptOutputError)) throw error;
    return { status: "unsupported", label, reason: "This proposal is not a valid native edit. Check the command arguments against the script reference." };
  }
  if (!after) return { status: "refused", label, reason: "The edit did not produce a readable preview." };
  const next = after;
  const walls = ids.map((wallId, i): WallAlternativeRow => {
    const prior = before[i]!, current = evidence(next, wallId);
    if (prior.status === "unsupported" || current.status === "unsupported") return { wallId, status: "unsupported", before: prior, after: current };
    if (prior.status === "measured" && current.status === "measured") {
      return { wallId, status: "matched", before: prior, after: current, delta: measure("length", current.centerline.value - prior.centerline.value, "m") };
    }
    const status = prior.status === "measured" ? "removed" : current.status === "measured" ? "added" : "absent";
    return { wallId, status, before: prior, after: current };
  });
  const result = { status: "checked" as const, label, walls };
  if (walls.some((row) => row.status === "unsupported") || walls.every((row) => row.status === "absent")) return result;
  const sum = (side: "before" | "after") => walls.reduce((acc, row) => {
    const value = row[side];
    return acc + (value.status === "measured" ? value.centerline.value : 0);
  }, 0);
  const old = sum("before"), now = sum("after");
  if (!Number.isFinite(old) || !Number.isFinite(now)) return result;
  return { ...result, totals: { before: measure("length", old, "m"), after: measure("length", now, "m"), delta: measure("length", now - old, "m") } };
}

export function compareWallAlternatives(ctx: ScriptContext, spec: WallAlternativesSpec): WallAlternativesResult {
  return onUneditedInput(ctx, "building.compareWallAlternatives", (model, slice) => {
    if (!model) return { status: "not_checked", reason: "Compare alternatives before making any edits in this script. Run it on the saved input." };
    if (!slice?.complete) return { status: "not_checked", reason: "The script received only part of the model. Set reads: { all: true } so the edits can be checked against the complete saved input." };
    let count = 0;
    for (const id in model.elements) {
      if (Object.hasOwn(model.elements, id) && ++count > MAX_INPUT_ELEMENTS) {
        return { status: "not_checked", reason: "This comparison is limited to complete input models with up to 4096 records." };
      }
    }
    if (!isReadonlyArray(spec?.wallIds) || spec.wallIds.length < 1 || spec.wallIds.length > MAX_SELECTED_IDS ||
      spec.wallIds.some((id) => typeof id !== "string" || !id.trim() || id.length > 200)) {
      return { status: "not_checked", reason: "Supply 1 to 16 exact wall IDs to compare." };
    }
    if (!isReadonlyArray(spec.alternatives) || spec.alternatives.length !== 2) return { status: "not_checked", reason: "Supply exactly two proposed edits." };

    const ids = [...new Set(spec.wallIds)].sort();
    const before = ids.map((id) => evidence(model, id));
    const base = { modelId: model.modelId, revision: Number(model.revision) };
    const first = checkAlternative(model, ids, before, spec.alternatives[0], slice.features);
    const second = checkAlternative(model, ids, before, spec.alternatives[1], slice.features);
    const comparable = first.status === "checked" && second.status === "checked" && first.totals !== undefined && second.totals !== undefined;
    return { status: comparable ? "comparable" : "not_comparable", base, alternatives: [first, second] };
  });
}