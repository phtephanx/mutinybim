import {
  IMPORT_CHUNK_SIZE,
  IMPORT_RETRIES,
  canStoreDiscipline,
  checkImportFields,
  disciplineLabel,
  elementValues,
  importChunks,
  importRefusals,
  keptRefusing,
  linksLostWith,
  planIfcImport,
  recordImportObjectEvidence,
  settleDropped,
  withUpgradePolicy,
  type Actor,
  type BimElement,
  type BranchRef,
  type ElementId,
  type IfcImportPlan,
  type IfcImportReport,
  type ImportObjectEvidenceRow,
  type ImportSetAside,
  type ImportSource,
  type MeshFileStore,
  type ModelState,
} from "@permitzip/bim-kernel";
import type { Sequencer } from "../sequencer";

/**
 * Land a linked model's import on a new branch of Main (round 9 I9). The
 * plan is decided here, on the server (the model server or the local dev
 * server), from Main's head and the
 * model's own pack set; a client never supplies records. The branch is made
 * from Main's head, then the records land in chunks through the branch's
 * sequencer as server-only `import_elements` revisions attributed to the
 * person. A chunk the model refuses for named records lands without every
 * record the branch would refuse, found in one pass (`importRefusals`), so
 * the rounds don't grow with how many are refused: each stays on the linked
 * model, with the reason in the report, as does what can't land without
 * one, and a join to one of them is taken off the record that stays. What
 * the branch still refuses after the last round is set aside too; Cancel
 * between chunks closes the half-made branch, and Main never changes.
 */

export interface ImportLandDeps {
  createBranch(input: { readonly name: string; readonly baseRevision: number; readonly createdBy: string }): Promise<BranchRef>;
  closeBranch(modelId: string): Promise<void>;
  openBranch(modelId: string): Promise<Pick<Sequencer, "head" | "submit"> & Partial<Pick<Sequencer, "upgradePolicy">>>;
  /**
   * Where this host keeps the model's mesh files (`MeshFileStore`). With one, a product whose shape is a free-form mesh
   * may convert: every file the plan names is stored before any record lands. Without one, it stays linked.
   */
  readonly meshFiles?: Pick<MeshFileStore, "put">;
}

export interface ImportLandInput {
  readonly main: ModelState;
  readonly source: ImportSource;
  readonly referenceId: string;
  readonly sourceKey: string;
  readonly reviewedPipeSlopeGroups?: readonly string[];
  readonly branchName: string;
  readonly actor: Actor;
  readonly chunkSize?: number;
  readonly isCancelled?: () => boolean | Promise<boolean>;
  readonly onProgress?: (p: { readonly landed: number; readonly total: number; readonly branch: BranchRef | null }) => void;
}

export type ImportLandResult =
  | { readonly status: "done"; readonly branch: BranchRef; readonly report: IfcImportReport; readonly revisions: number; readonly landed: number }
  | { readonly status: "cancelled"; readonly report: IfcImportReport; readonly landed: number }
  | { readonly status: "nothing"; readonly report: IfcImportReport };

/** A refusal the person reads ("the model server refused part of this"); anything else is a fault. */
export class ImportRefusal extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImportRefusal";
  }
}

export async function landImportOnBranch(deps: ImportLandDeps, input: ImportLandInput): Promise<ImportLandResult> {
  const options = {
    model: input.main, referenceId: input.referenceId, sourceKey: input.sourceKey,
    ...(input.reviewedPipeSlopeGroups ? { reviewedPipeSlopeGroups: input.reviewedPipeSlopeGroups } : {}),
    ...(deps.meshFiles ? { meshFiles: true } : {}),
  };
  let plan = planIfcImport(input.source, options);
  if (plan.records.length === 0 || plan.report.converted === 0) return { status: "nothing", report: withObjectEvidence(plan, plan.report, [], false) };
  if (await input.isCancelled?.()) return { status: "cancelled", report: plan.report, landed: 0 };

  const branch = await deps.createBranch({ name: input.branchName, baseRevision: input.main.revision, createdBy: input.actor.id });
  const sequencer = await deps.openBranch(branch.modelId);
  // The new branch has its own peers. Only replan if their storage gate would reject parts,
  // before a chunk can commit a shared type on its own and leave the report claiming success.
  const reads = sequencer.upgradePolicy?.();
  if (reads) {
    const checked = new Set<string>();
    const blockedPartDisciplines = new Map<string, string>();
    for (const record of plan.records) {
      if (record.kind !== "part") continue;
      const id = record.partition?.discipline;
      if (!id || checked.has(id)) continue;
      checked.add(id);
      if (!canStoreDiscipline(id, reads)) {
        blockedPartDisciplines.set(id, `the server cannot save parts under ${disciplineLabel(id)} yet. Try again once the server is updated`);
      }
    }
    if (blockedPartDisciplines.size) {
      plan = planIfcImport(input.source, { ...options, blockedPartDisciplines });
      if (plan.report.converted === 0 || plan.records.length === 0) {
        await closeQuietly(deps, branch.modelId);
        return { status: "nothing", report: withObjectEvidence(plan, plan.report, [], false) };
      }
    }
  }
  // Every mesh file first: no part may land naming a file that isn't kept. A file that can't be stored stops the import.
  if (plan.meshFiles && deps.meshFiles) {
    for (const [digest, bytes] of plan.meshFiles) {
      try {
        await deps.meshFiles.put(digest, bytes);
      } catch (err) {
        await closeQuietly(deps, branch.modelId);
        throw new ImportRefusal(`A mesh file couldn't be stored (${err instanceof Error ? err.message : String(err)}), so nothing was imported`);
      }
    }
  }
  const session = `import-${globalThis.crypto.randomUUID()}`;
  const chunks = importChunks(plan.records, input.chunkSize ?? IMPORT_CHUNK_SIZE);
  const dropped: ImportSetAside[] = [];
  const lostLinks: ImportSetAside[] = [];
  const needing: ImportSetAside[] = [];
  let landed = 0;
  let revisions = 0;
  let landedRevision: number | undefined;
  input.onProgress?.({ landed, total: plan.records.length, branch });
  for (const [i, chunk] of chunks.entries()) {
    if (await input.isCancelled?.()) {
      await closeQuietly(deps, branch.modelId);
      return { status: "cancelled", report: withDropped(plan.report, dropped, plan.records, lostLinks, needing), landed };
    }
    for (const lost of linksLostWith(chunk, goneIds(dropped, lostLinks, needing))) if (!lostLinks.some((l) => l.id === lost.id)) lostLinks.push(lost);
    const initial = settleDropped(chunk, goneIds(dropped, lostLinks, needing));
    for (const need of initial.needing) if (!needing.some((n) => n.id === need.id)) needing.push(need);
    let pending: BimElement[] = initial.kept;
    for (let attempt = 0; pending.length > 0; attempt++) {
      const head = await sequencer.head();
      const outcome = await sequencer.submit(
        {
          idempotencyKey: `${session}-${i}-${attempt}`.slice(0, 128),
          baseRevision: head.revision,
          actor: input.actor,
          clientSessionId: session,
          command: { type: "import_elements", sourceId: input.source.id.slice(0, 200), label: `Import ${input.source.label}`.slice(0, 160), chunk: i + 1, of: chunks.length },
        },
        { importLanding: { records: pending } },
      );
      if (outcome.status === "committed") {
        landed += pending.length;
        revisions += 1;
        landedRevision = outcome.revision;
        break;
      }
      const named = new Set(outcome.error.elementIds);
      const hit = pending.filter((r) => named.has(r.id));
      if (hit.length === 0) {
        console.error("[bim-sync/import-land] a chunk was refused; closing the branch", { branch: branch.modelId, chunk: i + 1, of: chunks.length, error: outcome.error });
        await closeQuietly(deps, branch.modelId);
        throw new ImportRefusal(`The model server refused part of this import: ${outcome.error.message} The branch was closed; Main didn't change.`);
      }
      // Every record the branch would refuse is set aside at once, not one a round; after the last round, what is left of the chunk is.
      const policy = sequencer.upgradePolicy?.();
      const probe = () => importRefusals(head, pending);
      const setAside =
        attempt < IMPORT_RETRIES
          ? [...hit.map((r) => ({ id: r.id, reason: outcome.error.message })), ...(policy ? withUpgradePolicy(policy, probe) : probe())]
          : keptRefusing(pending, outcome.error.message);
      const inChunk = new Set(pending.map((r) => r.id));
      for (const r of setAside) if (inChunk.has(r.id) && !dropped.some((d) => d.id === r.id)) dropped.push(r);
      // A served-from link fed from a dropped part goes with it; the report says so in its own words.
      for (const lost of linksLostWith(pending, goneIds(dropped, lostLinks, needing))) if (!lostLinks.some((l) => l.id === lost.id)) lostLinks.push(lost);
      const settled = settleDropped(pending, goneIds(dropped, lostLinks, needing));
      for (const need of settled.needing) if (!needing.some((n) => n.id === need.id)) needing.push(need);
      pending = settled.kept;
    }
    input.onProgress?.({ landed, total: plan.records.length, branch });
  }
  const report = withDropped(plan.report, dropped, plan.records, lostLinks, needing);
  let branchElements: ModelState["elements"] | undefined;
  if (landed > 0 && (plan.fieldProbes || input.source.duplicateSourceIds)) {
    try {
      const head = await sequencer.head();
      if (head.modelId === branch.modelId && head.revision === landedRevision) branchElements = head.elements;
    } catch (error) {
      // The import succeeded. Only the optional field comparison can't be made.
      console.warn("[bim-sync/import-land] couldn't read the finished branch for field checks", { modelId: branch.modelId, error });
    }
  }
  // A stop can arrive while the final submission or the field check is in flight.
  if (await input.isCancelled?.()) {
    await closeQuietly(deps, branch.modelId);
    return { status: "cancelled", report, landed };
  }
  const ambiguous = new Set(input.source.duplicateSourceIds ?? []);
  const seen = new Set<string>();
  for (const element of branchElements ? elementValues(branchElements) : []) {
    if (("deleted" in element && element.deleted) || !("provenance" in element) || element.provenance?.source !== input.source.id) continue;
    const id = element.provenance.ifcGlobalId;
    if (!id) continue;
    if (seen.has(id)) ambiguous.add(id);
    else seen.add(id);
  }
  const landing = branchElements && landedRevision !== undefined && input.source.duplicateSourceIds
    ? { modelId: branch.modelId, revision: landedRevision, ambiguous } : undefined;
  return { status: "done", branch, report: withObjectEvidence(plan, report, [dropped, lostLinks, needing], true, branchElements, landing), revisions, landed };
}

/** Only finished runs have a receipt. A refused record no longer has a native element in the proposal. */
function withObjectEvidence(plan: IfcImportPlan, report: IfcImportReport, refused: readonly (readonly ImportSetAside[])[], landed: boolean,
  branchElements?: ModelState["elements"], landing?: { readonly modelId: string; readonly revision: number; readonly ambiguous: ReadonlySet<string> }): IfcImportReport {
  if (!plan.objectEvidence) return report;
  const candidates = new Set(plan.objectEvidence.rows.flatMap((row) => row.outcome === "converted" ? [row.elementId] : []));
  const reasonOf = new Map<ElementId, string>();
  for (const list of refused) for (const item of list) {
    if (candidates.has(item.id)) reasonOf.set(item.id, item.reason);
  }
  const rows: ImportObjectEvidenceRow[] = [];
  const linked: Extract<ImportObjectEvidenceRow, { outcome: "linked" }>[] = [];
  for (const row of plan.objectEvidence.rows) {
    if (row.outcome === "linked") recordImportObjectEvidence(linked, row, { outcome: "linked", reason: row.reason });
    else if (row.outcome === "unreadable") rows.push(row);
    else {
      const reason = reasonOf.get(row.elementId);
      if (reason !== undefined) recordImportObjectEvidence(linked, row, { outcome: "linked", reason });
      else if (landed) {
        const probes = plan.fieldProbes?.get(row.elementId);
        const element = branchElements?.[row.elementId];
        const openingGeometry = probes?.filter((p) => p.kind === "opening-bottom" || p.kind === "opening-width-axis");
        const fields = openingGeometry?.length ? probes?.filter((p) => p.kind !== "opening-bottom" && p.kind !== "opening-width-axis") : probes;
        const fieldChecks = fields ? checkImportFields(fields, element, branchElements) : undefined;
        const openingGeometryChecks = openingGeometry?.length ? checkImportFields(openingGeometry, element, branchElements) : undefined;
        rows.push({ ...row, ...(landing?.ambiguous.has(row.sourceId) ? { ambiguousSource: true as const } : {}),
          ...(fieldChecks ? { fieldChecks } : {}), ...(openingGeometryChecks ? { openingGeometryChecks } : {}) });
      }
    }
  }
  return { ...report, objectEvidence: { total: plan.objectEvidence.total, rows: [...rows, ...linked],
    ...(landing ? { landing: { modelId: landing.modelId, revision: landing.revision } } : {}) } };
}

async function closeQuietly(deps: ImportLandDeps, modelId: string): Promise<void> {
  try {
    await deps.closeBranch(modelId);
  } catch (err) {
    console.error("[bim-sync/import-land] closing the half-made branch failed; it stays open and holds what landed", { modelId, err });
  }
}

/** The ids set aside so far: the records the model refused, their dependents, and the served-from links that went with what feeds them. */
function goneIds(dropped: readonly ImportSetAside[], lostLinks: readonly ImportSetAside[], needing: readonly ImportSetAside[] = []): Set<ElementId> {
  return new Set([...dropped.map((d) => d.id), ...lostLinks.map((l) => l.id), ...needing.map((n) => n.id)]);
}

/** The plan's report with what the model refused, and what can't land without it, moved to "stays linked". */
function withDropped(report: IfcImportReport, dropped: readonly ImportSetAside[], records: readonly BimElement[], lostLinks: readonly ImportSetAside[] = [], needing: readonly ImportSetAside[] = []): IfcImportReport {
  if (dropped.length === 0) return report;
  const ids = goneIds(dropped, lostLinks, needing);
  const lost = records.filter((r) => ids.has(r.id)).length;
  const first = dropped[0]?.reason ?? "";
  const needs = needing.length === 0 ? [] : [`${needing.length} of them ${needing.length === 1 ? "needs" : "need"} something that didn't fit (${needing[0]?.reason ?? ""})`];
  return {
    ...report,
    converted: Math.max(0, report.converted - lost),
    stayLinked: report.stayLinked + lost,
    notes: [...report.notes, `${lost} converted ${lost === 1 ? "item" : "items"} didn't fit the model and stay on the linked model (${first})`, ...needs, ...lostLinks.map((l) => l.reason)],
    summary: `${report.summary} ${lost} more stay linked because the model refused them.`,
  };
}
