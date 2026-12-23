// SPDX-License-Identifier: Apache-2.0
import { z } from "zod";
import { measure, measureIn, type Measure } from "@permitzip/bim-units";
import {
  asElementId, canonicalJson, hostIdOf, organizationOf, phaseStatusAt,
  type CatalogEntryTypeRow, type CommitOrigin, type ModelState, type Vec2,
} from "@permitzip/bim-kernel";
import {
  evaluateFloorFinishCoverage, finishSurface, polygon, targetSurface,
  type FloorFinishCoverage, type FloorFinishCoverageSpec,
} from "./floor-finish-coverage";

const ID = asElementId("etype:finish_coverage:PROJECT");
const id = z.string().trim().min(1).max(200);
const length = z.object({ kind: z.literal("length"), value: z.number().finite() }).strict();
const ring = z.array(z.object({ x: length, y: length }).strict()).min(3).max(512);
const confirmation = z.object({
  confirmed: z.literal(true),
  phaseId: id,
  target: z.union([
    z.object({ roomId: id }).strict(),
    z.object({ zone: z.object({ levelId: id, outline: ring, offset: length.optional() }).strict() }).strict(),
  ]),
  finishIds: z.array(id).min(1).max(64),
  confirmedExclusions: z.array(ring).max(64).optional(),
}).strict();
const schema = confirmation.extend({
  type: z.literal("floor_finish_coverage"),
  name: z.literal("Project"),
  revision: z.number().int().nonnegative(),
  boundary: z.string().max(131072),
  basis: z.string().max(131072),
}).strict();
type Entry = z.infer<typeof schema>;
declare module "@permitzip/bim-kernel" {
  interface CatalogEntryTypes { floor_finish_coverage: Entry }
}

export interface FloorFinishConfirmation {
  readonly confirmed: true;
  readonly phaseId: string;
  readonly target: FloorFinishCoverageSpec["target"];
  readonly finishIds: readonly string[];
  /** A one-proposal exception, never a standing waiver. */
  readonly confirmedExclusions?: FloorFinishCoverageSpec["exclusions"];
}

export interface FloorFinishReview {
  readonly result: (FloorFinishCoverage & {
    readonly phaseId?: string;
    readonly target?: FloorFinishCoverageSpec["target"];
    readonly excludedArea?: Measure;
    readonly confirmedExclusions?: FloorFinishConfirmation["confirmedExclusions"];
  }) | { readonly status: "removed" };
  readonly approval?: string;
  readonly problem?: string;
  readonly plan?: {
    readonly outline: readonly Vec2[];
    readonly holes?: readonly (readonly Vec2[])[];
    readonly gaps: readonly (readonly Vec2[])[];
    readonly exclusions: readonly (readonly Vec2[])[];
  };
}

// The saved component anchor is a separate input to #1109's consistency check.
function piece(model: ModelState, id: string) {
  const el = model.elements[id];
  const surface = finishSurface(model, id);
  return el?.kind === "component" ? { surface, position: el.position } : surface;
}

function elevation(model: ModelState, levelId: string): number | undefined {
  const level = model.elements[levelId];
  return level?.kind === "level" ? level.elevationMm : undefined;
}

function boundary(model: ModelState, target: FloorFinishConfirmation["target"]): string {
  const surface = targetSurface(model, target);
  return canonicalJson({ surface, elevationMm: typeof surface === "string" ? undefined : elevation(model, surface.levelId) });
}

// Bind the exact geometry and scope the manager reviewed, without version stamps
// or other fields that vary between the script working copy and the authority.
// Never the model's id: copies and branches carry the record. The revision is
// kept apart, because a merge can't name the one it lands on.
function basis(model: ModelState, spec: FloorFinishConfirmation): string {
  const { phaseId, target, finishIds, confirmedExclusions } = spec;
  return canonicalJson({ phaseId, target, finishIds, confirmedExclusions, pieces: finishIds.map(id => piece(model, id)) });
}

// Corners are saved to 0.001 mm, so two edges meant to meet can part by up to
// 0.0015 mm. A convex piece no wider than that is rounding, however long it is.
const ROUNDING_MM = 0.0015;
function withoutRounding(found: Exclude<FloorFinishCoverage, { status: "not_verified" }>) {
  const regions = found.regions.filter(({ outline, area }) => {
    const corners = polygon(outline);
    const longest = Math.max(...corners.flatMap(a => corners.map(b => Math.hypot(a.x - b.x, a.y - b.y))));
    return measureIn(area, "mm2") > ROUNDING_MM * longest;
  });
  if (regions.length === found.regions.length) return found;
  const uncovered = regions.reduce((sum, r) => sum + r.area.value, 0);
  return {
    ...found, regions, status: uncovered <= found.tolerance.value ? "pass" as const : "fail" as const,
    uncoveredArea: measure("area", uncovered, "m2"), coveredArea: measure("area", found.expectedArea.value - uncovered, "m2"),
  };
}

/** Stage after the last geometry edit. The server independently checks this record. */
export function floorFinishEntry(model: ModelState, input: FloorFinishConfirmation): Entry {
  const spec = confirmation.safeParse(input);
  if (!spec.success) throw new Error("Ask for explicit confirmation of the room or closed zone, phase and finish IDs. List intentional gaps as confirmedExclusions.");
  return schema.parse({ ...spec.data, name: "Project", type: "floor_finish_coverage", revision: model.revision,
    boundary: boundary(model, spec.data.target), basis: basis(model, spec.data) });
}

function entry(model: ModelState): Entry | undefined {
  const el = model.elements[ID];
  return el?.kind === "service_catalog" && el.entry.type === "floor_finish_coverage" ? el.entry : undefined;
}

function phaseProblem(model: ModelState, { phaseId, target, finishIds }: Entry): string | undefined {
  const org = organizationOf(model);
  const phase = org.phaseIndex.get(phaseId);
  if (phase === undefined) return "Confirm a current phase for the floor finish.";
  for (const id of "roomId" in target ? [target.roomId, ...finishIds] : finishIds) {
    const el = model.elements[id];
    const state = el && phaseStatusAt(org, el, phase);
    if (state !== "existing" && state !== "new") return `Confirm a target and finishes present in ${phaseId}. Check ${id}.`;
  }
  return undefined;
}

// A changed mark, another level or a new phase elsewhere must not reopen an
// already decided exclusion. Only compare surfaces if their inputs changed.
function relevant(before: ModelState, after: ModelState, written: ReadonlySet<string>, spec: Entry): boolean {
  const { target, finishIds } = spec;
  const subjects = new Set(finishIds);
  if ("roomId" in target) subjects.add(target.roomId);
  let checkPhase = false, checkTarget = false;
  const candidates = new Set<string>();
  for (const id of written) {
    if (subjects.has(id)) candidates.add(id);
    for (const el of [before.elements[id], after.elements[id]]) {
      const host = hostIdOf(el);
      if (host && subjects.has(host)) candidates.add(host);
      if (el?.kind === "organization" && el.entry.type === "phase") checkPhase = true;
      if (el?.kind === "level") checkTarget = true;
    }
  }
  if ((checkPhase || candidates.size) && phaseProblem(after, spec)) return true;
  if (checkTarget || ("roomId" in target && candidates.has(target.roomId))) {
    const prior = targetSurface(before, target);
    if (typeof prior === "string" || canonicalJson(prior) !== canonicalJson(targetSurface(after, target))) return true;
    if (written.has(prior.levelId) && elevation(before, prior.levelId) !== elevation(after, prior.levelId)) return true;
  }
  return finishIds.some(id => candidates.has(id) && canonicalJson(piece(before, id)) !== canonicalJson(piece(after, id)));
}

/** One decision for the final model, shared by preview and authoritative commit. */
export function reviewFloorFinishChange(before: ModelState, after: ModelState, written: ReadonlySet<string>, origin: CommitOrigin = "edit"): FloorFinishReview | undefined {
  const prior = entry(before);
  const next = entry(after);
  if (!prior && !next) return;
  const configuring = written.has(ID);
  const unknown = (problem: string): FloorFinishReview => ({ result: { status: "not_verified", reason: problem }, problem });
  if (!next) {
    // Undoing a first confirmation also takes back the geometry confirmed with it.
    if (prior && origin !== "restore" && relevant(before, after, written, prior)) return unknown("Remove the confirmed target separately from edits to its geometry.");
    return { result: { status: "removed" }, approval: "Remove the project's floor finish coverage requirement." };
  }
  if (configuring && !schema.safeParse(next).success) return unknown("Confirm a valid floor finish target and phase.");
  if (!configuring && !relevant(before, after, written, next)) return;

  const { target, phaseId, finishIds } = next;
  const replacing = prior && (prior.phaseId !== phaseId || canonicalJson(prior.target) !== canonicalJson(target));
  if (replacing && relevant(before, after, written, prior)) {
    return unknown("Replace the confirmed target or phase separately from edits to the previous coverage.");
  }
  const surface = targetSurface(after, target);
  if (typeof surface === "string") return unknown(surface);
  const phaseIssue = phaseProblem(after, next);
  if (phaseIssue) return unknown(phaseIssue);
  // An edit confirms the exact proposal on the revision it read. An undo, discard
  // or merge can't name the revision it lands on, so it brings back the record
  // for the confirmed boundary only and the coverage is measured again.
  const sameProposal = configuring && next.basis === basis(after, next);
  if (configuring && origin === "edit" && !(sameProposal && next.revision === before.revision && next.boundary === boundary(after, target))) {
    return unknown("The revision, target or proposal changed. Confirm the final floor finish geometry again.");
  }
  if ((configuring ? next.boundary : boundary(before, target)) !== boundary(after, target)) {
    return unknown("The floor finish target changed. Confirm the new boundary before applying.");
  }

  // An old exclusion stays in the record for review but can never authorize
  // a later proposal, even one reproducing exactly the same gap. A merge keeps
  // one only for the very pieces confirmed on the branch.
  const exclusions = sameProposal && origin !== "restore" ? next.confirmedExclusions ?? [] : [];
  const measured = evaluateFloorFinishCoverage(after, { target, finishIds, exclusions });
  if (measured.status === "not_verified") return unknown(measured.reason);
  const result = withoutRounding(measured);
  const gross = exclusions.length ? evaluateFloorFinishCoverage(after, { target, finishIds }) : measured;
  if (gross.status === "not_verified") return unknown(gross.reason);
  const excludedArea = measure("area", Math.max(0, gross.expectedArea.value - result.expectedArea.value), "m2");
  const where = "roomId" in target ? target.roomId : `zone on ${target.zone.levelId}`;
  const approval = configuring
    ? `${replacing ? "Replace" : "Confirm"} the project's floor finish target (${where}, ${phaseId}) for ${finishIds.join(", ")}. The target covers ${gross.expectedArea.value.toFixed(2)} m².` +
      (exclusions.length ? ` Approve ${exclusions.length} exclusion${exclusions.length === 1 ? "" : "s"} covering ${excludedArea.value.toFixed(2)} m² for this edit only.` : "")
    : undefined;
  const gap = result.uncoveredArea.value;
  return {
    result: { ...result, phaseId, target, ...(exclusions.length ? { confirmedExclusions: exclusions, excludedArea } : {}) },
    ...(approval ? { approval } : {}),
    ...(result.status === "fail" ? { problem: `The floor finish in ${where} leaves ${gap >= 0.005 ? gap.toFixed(2) : gap.toPrecision(3)} m² uncovered. Restore coverage or explicitly confirm the excluded area.` } : {}),
    plan: { outline: surface.outline, ...(surface.holes ? { holes: surface.holes } : {}), gaps: result.regions.map(r => polygon(r.outline)), exclusions: exclusions.map(polygon) },
  };
}

export const FLOOR_FINISH_ROW: CatalogEntryTypeRow = {
  type: "floor_finish_coverage", idPrefix: "finish_coverage", label: "Floor finish coverage",
  schema, nameOf: () => "Project", managedOnly: true,
  validateCommit(before, after, written, origin) {
    const problem = reviewFloorFinishChange(before, after, written, origin)?.problem;
    return problem ? { code: "invalid_value", message: problem, elementIds: [ID] } : undefined;
  },
};
