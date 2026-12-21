// SPDX-License-Identifier: Apache-2.0
import { z } from "zod";
import { canonicalBytes, payloadDigest } from "../authorship/canonical";

const name = z.string().trim().min(1).max(200).regex(/^[^\x00-\x1f]+$/u);
const digest = z.string().regex(/^sha256:[a-f0-9]{64}$/);
const documentKind = z.enum(["signed-original", "editable", "supplement", "template", "undefined"]);
const pin = z.object({ id: name, revision: name, sha256: digest }).strict();
const opened = z.enum(["complete", "truncated", "not-read"]);
const candidateKey = (kind: z.output<typeof documentKind>, code: string, revision?: string) =>
  JSON.stringify([kind, code.normalize("NFC").toLowerCase(), revision]);
const file = z.object({
  pin, name, project: name, group: documentKind, codeHint: name.optional(),
  opened, signatureEvidence: digest.optional(),
}).strict();
const requirement = z.object({
  id: name, label: name, discipline: name, expectedKind: documentKind,
  candidateCode: name, expectedRevision: name.optional(),
  /** Who must supply this slot, exactly as declared. Absent means no owner is assigned, which the board counts on its own. */
  owner: name.optional(),
}).strict();
const confirmation = z.object({ requirementId: name, pin, reviewedBy: name }).strict();
const intake = z.object({
  project: name, inventory: z.array(file).max(2000), requirements: z.array(requirement).max(500),
  confirmations: z.array(confirmation).max(500),
}).strict();
export type ProjectIntakeInput = z.input<typeof intake>;
export type ProjectDocumentPin = z.output<typeof pin>;

const exactly = (a: ProjectDocumentPin, b: ProjectDocumentPin) => a.id === b.id && a.revision === b.revision && a.sha256 === b.sha256;
function byId<T>(values: readonly T[], keyOf: (value: T) => string, group: string) {
  const map = new Map<string, T>();
  for (const value of values) {
    const key = keyOf(value);
    if (map.has(key)) throw new Error(`The intake repeats a ${group} ID.`);
    map.set(key, value);
  }
  return map;
}

const DOCUMENT_COUNTS = ["signed-with-evidence", "signed-without-evidence", "editable", "supplement", "template", "undefined", "out-of-project"] as const;
const REQUIREMENT_COUNTS = ["confirmed", "candidate", "missing", "stale-review", "incomplete-read", "signature-evidence-missing"] as const;
type DocumentCount = typeof DOCUMENT_COUNTS[number];
type RequirementCount = typeof REQUIREMENT_COUNTS[number];

/**
 * Separate tallies: a signed original without signature evidence is not counted as signed, a candidate is not
 * counted as received, and a slot with no owner is counted apart from its status.
 */
function intakeCounts(
  documents: readonly { readonly category: z.output<typeof documentKind> | "out-of-project"; readonly signature: "evidence-supplied" | "not-established"; readonly revision?: string }[],
  requirements: readonly { readonly status: RequirementCount; readonly owner: string | null }[],
) {
  const docs = Object.fromEntries(DOCUMENT_COUNTS.map((k) => [k, 0])) as Record<DocumentCount, number>;
  for (const d of documents) {
    const key: DocumentCount = d.category === "signed-original" ? d.signature === "evidence-supplied" ? "signed-with-evidence" : "signed-without-evidence" : d.category;
    docs[key] += 1;
  }
  const revisions = new Map<string, number>();
  for (const document of documents) {
    if (document.category !== "supplement" || document.revision === undefined) continue;
    revisions.set(document.revision, (revisions.get(document.revision) ?? 0) + 1);
  }
  const slots = Object.fromEntries(REQUIREMENT_COUNTS.map((k) => [k, 0])) as Record<RequirementCount, number>;
  for (const r of requirements) slots[r.status] += 1;
  return {
    documents: docs, requirements: slots, requirementsWithoutOwner: requirements.filter((r) => r.owner === null).length,
    supplementRevisions: [...revisions].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([revision, count]) => ({ revision, count })),
  };
}

/** Match the supplied metadata without reading a source or checking its signature or anyone's authority. */
function intakeRows(input: unknown) {
  const supplied = intake.parse(input);
  const files = byId(supplied.inventory, (item) => item.pin.id, "document");
  const needs = byId(supplied.requirements, (row) => row.id, "requirement");
  const reviewed = byId(supplied.confirmations, (item) => item.requirementId, "confirmation");
  if ([...reviewed.keys()].some((id) => !needs.has(id))) throw new Error("A review confirmation names an unknown intake requirement.");
  const relevant = (item: z.output<typeof file>) => item.project === supplied.project || (item.project === "shared-reference" && item.group === "template");
  const permitted = (slot: z.output<typeof requirement>, item: z.output<typeof file>) => relevant(item) && item.group === slot.expectedKind
    && (slot.expectedRevision === undefined || item.pin.revision === slot.expectedRevision);
  // Keep source order for both exact and revision-independent lookups. Only
  // eligible pins enter the index. Confirmations still use the exact pin above.
  const suggestions = new Map<string, ProjectDocumentPin[]>();
  for (const item of supplied.inventory) {
    if (item.codeHint === undefined || !relevant(item)) continue;
    for (const revision of [undefined, item.pin.revision]) {
      const key = candidateKey(item.group, item.codeHint, revision);
      const pins = suggestions.get(key);
      if (pins) pins.push(item.pin);
      else suggestions.set(key, [item.pin]);
    }
  }
  const documents = supplied.inventory.map((item) => ({
    id: item.pin.id,
    category: relevant(item) ? item.group : "out-of-project" as const,
    signature: item.group === "signed-original" && item.signatureEvidence ? "evidence-supplied" as const : "not-established" as const,
    opened: item.opened,
    // Foreign names and digests do not pass through even to the board.
    ...(relevant(item) ? { name: item.name, revision: item.pin.revision } : {}),
  }));
  const requirements = supplied.requirements.map((slot) => {
    const review = reviewed.get(slot.id), selected = review ? files.get(review.pin.id) : undefined;
    const candidates = suggestions.get(candidateKey(slot.expectedKind, slot.candidateCode, slot.expectedRevision))?.slice() ?? [];
    const accepted = selected && review && permitted(slot, selected) && exactly(selected.pin, review.pin);
    const status = accepted
      ? selected.opened !== "complete" ? "incomplete-read" as const
        : selected.group === "signed-original" && !selected.signatureEvidence ? "signature-evidence-missing" as const : "confirmed" as const
      : review ? "stale-review" as const : candidates.length ? "candidate" as const : "missing" as const;
    return { ...slot, status, candidates, confirmed: accepted ? review : null };
  });
  return { project: supplied.project, documents, requirements };
}

function boardV1(input: unknown) {
  const { project, documents, requirements } = intakeRows(input);
  if (requirements.some((slot) => slot.owner !== undefined)) {
    throw new Error("Choose v2 to include intake slot owners in the receipt.");
  }
  const body = { schema: "project-intake-board/v1" as const, project, documents, requirements };
  return { ...body, sha256: payloadDigest(canonicalBytes(body)) };
}

function boardV2(input: unknown) {
  const rows = intakeRows(input);
  const requirements = rows.requirements.map(({ confirmed: reviewClaim, ...slot }) => ({
    ...slot, owner: slot.owner ?? null, reviewClaim,
    confirmed: slot.status === "confirmed" ? reviewClaim : null,
  }));
  const body = {
    schema: "project-intake-board/v2" as const, basis: "supplied-metadata" as const,
    project: rows.project, documents: rows.documents, requirements, counts: intakeCounts(rows.documents, requirements),
  };
  return { ...body, sha256: payloadDigest(canonicalBytes(body)) };
}

export type ProjectIntakeBoardV1 = ReturnType<typeof boardV1>;
export type ProjectIntakeBoardV2 = ReturnType<typeof boardV2>;

/** The default can reproduce a v1 receipt. Opt into the owner/count version explicitly. */
export function projectIntakeBoard(input: unknown, version?: "v1"): ProjectIntakeBoardV1;
export function projectIntakeBoard(input: unknown, version: "v2"): ProjectIntakeBoardV2;
export function projectIntakeBoard(input: unknown, version: "v1" | "v2" = "v1"): ProjectIntakeBoardV1 | ProjectIntakeBoardV2 {
  if (version === "v2") return boardV2(input);
  if (version === "v1") return boardV1(input);
  throw new Error("Choose project intake receipt version v1 or v2.");
}

const fact = z.object({
  id: name, field: name, statement: name, discipline: name,
  basis: pin, visibility: z.enum(["internal", "discipline"]),
}).strict();
const brief = z.object({
  intake, discipline: name, scope: z.array(name).min(1).max(50),
  permission: z.enum(["read", "preview-and-ask", "review-existing"]),
  facts: z.array(fact).max(500), decisions: z.array(z.object({ id: name, label: name, ownerRole: name }).strict()).max(100),
  importedInstructions: opened,
}).strict();
export type PortableDisciplineBriefInput = z.input<typeof brief>;

/** Build the receiving discipline's brief using exact confirmed facts, not private or unread material. */
export function prepareDisciplineBrief(input: unknown) {
  const payload = brief.parse(input);
  const board = intakeRows(payload.intake);
  byId(payload.facts, (f) => f.id, "fact");
  byId(payload.decisions, (d) => d.id, "decision");
  const requirements = board.requirements.filter((r) => r.discipline === payload.discipline);
  if (!requirements.length) throw new Error("The requested discipline has no declared intake requirements.");
  const confirmed = requirements.flatMap((row) => row.status === "confirmed" && row.confirmed !== null ? [{
    id: row.id, label: row.label, source: row.confirmed.pin, reviewedBy: row.confirmed.reviewedBy,
  }] : []);
  const missing = requirements.filter((row) => row.status !== "confirmed").map((row) => ({ id: row.id, label: row.label, state: row.status }));
  const eligible = payload.facts.filter((f) => f.discipline === payload.discipline && f.visibility === "discipline");
  const facts = eligible.filter((f) => confirmed.some((row) => exactly(row.source, f.basis)));
  const outstandingFacts = eligible.filter((f) => !confirmed.some((row) => exactly(row.source, f.basis))).map(({ id, field }) => ({ id, field }));
  const warnings = payload.importedInstructions === "complete" ? [] : [
    payload.importedInstructions === "truncated"
      ? "The imported instructions were truncated. Unseen instructions were not reviewed."
      : "No imported instructions were read. Confirm the instructions before proceeding.",
  ];
  const body = {
    schema: "portable-discipline-brief/v1" as const, discipline: payload.discipline, project: board.project,
    scope: payload.scope, permission: payload.permission, confirmed, facts, missing, outstandingFacts,
    decisions: payload.decisions, warnings, readiness: missing.length || outstandingFacts.length || warnings.length ? "needs-review" as const : "inputs-reviewed" as const,
  };
  return { ...body, sha256: payloadDigest(canonicalBytes(body)) };
}

/** Plain Markdown artifact; the original documents, internal values and other disciplines stay absent. */
export function disciplineBriefMarkdown(value: ReturnType<typeof prepareDisciplineBrief>): string {
  const escape = (text: string) => text.replace(/([\\`*_{}\[\]<>#!|])/gu, "\\$1");
  const list = (items: readonly string[]) => items.length ? items.map((item) => `- ${item}`) : ["- None recorded."];
  return [
    `# ${escape(value.discipline)} discipline brief`, "", `Project ${escape(value.project)} · ${value.readiness}`,
    "", "## Scope and permissions", "", ...list([...value.scope.map(escape), `Permission: ${value.permission}`]),
    "", "## Required source revisions", "", ...list(value.confirmed.map((s) => `${escape(s.label)} — ${escape(s.source.id)}, ${escape(s.source.revision)}, ${s.source.sha256}`)),
    "", "## Confirmed facts", "", ...list(value.facts.map((f) => `${escape(f.field)} — ${escape(f.statement)}`)),
    "", "## Missing or unreviewed", "", ...list([...value.missing.map((x) => `${escape(x.label)} — ${x.state}`),
      ...value.outstandingFacts.map((x) => `${escape(x.field)} — needs a confirmed source`), ...value.warnings.map(escape)]),
    "", "## Next decisions", "", ...list(value.decisions.map((d) => `${escape(d.label)} — ${escape(d.ownerRole)}`)),
    "", `Receipt ${value.sha256}`, "",
  ].join("\n");
}
