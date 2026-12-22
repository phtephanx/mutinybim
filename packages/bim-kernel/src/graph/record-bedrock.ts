import { isReadonlyArray } from "../is-readonly-array";
import { z } from "zod";
import type { SignatureEnvelope } from "../authorship/types";
import { defineExtensionPoint } from "../packs/contract";
import { activePackSet } from "../packs/scope";
import type { PackSet } from "../packs/set";
import { isCommercialWord } from "../questions/outcomes";
import type { QuestionDocumentRef } from "../questions/types";
import { elementsOfKind } from "../store";
import type { BimElement, ElementId, ModelElementBase, ModelState } from "../types";
import type { Reliance } from "../validity";
import { CONTENT_DIGEST_RE, documentEvidenceOf, documentEvidenceSchema, type DocumentEvidenceAnchor } from "./document-evidence";
import { ELEMENT_ID_MAX_LENGTH } from "../ids";

/**
 * Unified Record Bedrock (cross-trade, multi-firm, lineage-safe):
 *
 * One shared primitive set across every coordination, governance, 4D schedule,
 * Storybook, and issued-deliverable record kind (`determination`, `rule`,
 * `requirement_state`, `question`, `question_answer`, `submittal`, `divergence`,
 * `construction_stage`, `issued_artifact`, and host `change_order`):
 *
 * 1. **Typed cross-record links (`RecordLink`):** open extension point
 *    (`RECORD_LINK_RELATION_POINT`) with strict commercial neutrality:
 *    engineering records may link freely across model-side records, never to
 *    commercial records; a `change_order` may cite model-side records one-way
 *    (`cites_trigger`) without engineering records ever depending on it.
 * 2. **Party-scoped private notes (`PartyPrivateNote`):** fail-closed across
 *    all record kinds. Public rationale (`publicNote`) travels cleanly across
 *    permit sets, external snapshots, and branches; internal firm QA notes
 *    carry an owning `partyId` and are stripped unless `readerPartyId` matches.
 * 3. **Universal document evidence (`DocumentEvidenceAnchor`):** digest-pinned
 *    PDF pages/crops, image regions, and worksheet cell ranges attach uniformly
 *    to any record kind, not only determinations.
 * 4. **Issued record deliverables (`IssuedArtifactElement`):** PE sign-off
 *    applies strictly to issued record drawings (`drawing_set`), formal
 *    calculations (`calculation`), and signed engineering reports
 *    (`engineering_report`) — never raw live models — pinning `(lineageId,
 *    revision, contentDigest, reliance)` with PQC-ready signature envelopes.
 */

export const KNOWN_RECORD_KINDS = [
  "determination",
  "rule",
  "requirement_state",
  "question",
  "question_answer",
  "submittal",
  "divergence",
  "construction_stage",
  "issued_artifact",
  "change_order",
] as const;

export type RecordKind = (typeof KNOWN_RECORD_KINDS)[number] | (string & {});

export interface RecordRef {
  readonly kind: RecordKind;
  readonly id: string;
  /** Optional lineage id when pointing across copies (e.g. a submittal branch). */
  readonly lineageId?: string;
}

export const BUILTIN_LINK_RELATIONS = [
  "decided_from",
  "resolves",
  "supersedes",
  "verifies",
  "diverges_from",
  "schedules",
  "seals",
  "relates_to",
  "cites_trigger",
] as const;

export type RecordLinkRelation = (typeof BUILTIN_LINK_RELATIONS)[number] | (string & {});

export interface RecordLinkRelationDef {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  /** True only for one-way links originating from a commercial record (`change_order`) to a model-side record. */
  readonly commercialSourceOnly?: boolean;
}

const BUILTIN_RELATION_DEFS: readonly RecordLinkRelationDef[] = Object.freeze([
  { id: "decided_from", label: "Decided from", description: "A Storybook determination recorded from this RFI, submittal, or prior judgment." },
  { id: "resolves", label: "Resolves", description: "This record answers, closes, or resolves the target question or divergence." },
  { id: "supersedes", label: "Supersedes", description: "This record replaces an earlier record in the project history." },
  { id: "verifies", label: "Verifies", description: "This submittal, calculation, or check verifies the target basis or requirement." },
  { id: "diverges_from", label: "Diverges from", description: "This approved substitution diverges from the target design-basis decision or submittal." },
  { id: "schedules", label: "Schedules", description: "This 4D construction stage sequences work tied to the target record." },
  { id: "seals", label: "Seals", description: "This PE-issued deliverable seals the target sheets, calculations, or basis decisions." },
  { id: "relates_to", label: "Relates to", description: "General engineering traceability link between two model-side records." },
  {
    id: "cites_trigger",
    label: "Cites trigger",
    description: "One-way citation from a Change Order back to the RFI, divergence, decision, or stage that motivated it.",
    commercialSourceOnly: true,
  },
]);

/** Extensible registry of cross-record relation kinds (v1). Outside add-ons add custom relations with zero kernel edits. */
export const RECORD_LINK_RELATION_POINT = defineExtensionPoint<RecordLinkRelationDef>({
  id: "kernel.record_link_relation",
  version: 1,
  label: "Record link relations",
  idOf: (d) => d.id,
  builtins: () => BUILTIN_RELATION_DEFS,
});

export function listRecordLinkRelations(set: PackSet = activePackSet()): readonly RecordLinkRelationDef[] {
  return set.items(RECORD_LINK_RELATION_POINT);
}

export interface RecordLink {
  readonly target: RecordRef;
  readonly relation: RecordLinkRelation;
  /** Plain-language explanation of why these two records are linked. */
  readonly note?: string;
  readonly createdBy?: string;
  readonly createdAt?: string;
}

export const recordRefSchema = z
  .object({
    kind: z.string().trim().min(1).max(64),
    id: z.string().trim().min(1).max(200),
    lineageId: z.string().trim().min(1).max(128).optional(),
  })
  .strict();

export const recordLinkSchema = z
  .object({
    target: recordRefSchema,
    relation: z.string().trim().min(1).max(64),
    note: z.string().trim().min(1).max(400).optional(),
    createdBy: z.string().trim().min(1).max(120).optional(),
    createdAt: z.string().trim().min(4).max(40).optional(),
  })
  .strict();

/**
 * Enforces the commercial firewall on cross-record links:
 * - Engineering records (`determination`, `rule`, `requirement_state`, `question`,
 *   `question_answer`, `submittal`, `divergence`, `construction_stage`, `issued_artifact`)
 *   may NEVER link to a `change_order` or use commercial link words.
 * - A `change_order` may cite model-side records one-way (`cites_trigger`), never the reverse.
 */
export function recordLinkProblem(sourceKind: RecordKind, link: RecordLink): string | null {
  const srcIsCommercial = sourceKind === "change_order" || isCommercialWord(sourceKind);
  const dstIsCommercial = link.target.kind === "change_order" || isCommercialWord(link.target.kind);
  if (!srcIsCommercial && dstIsCommercial) {
    return `Engineering record (${sourceKind}) cannot link to commercial record (${link.target.kind}); cite the engineering record from the Change Order instead.`;
  }
  if (!srcIsCommercial && (link.relation === "cites_trigger" || isCommercialWord(link.relation))) {
    return `Engineering record (${sourceKind}) cannot carry commercial link relation "${link.relation}".`;
  }
  if (link.target.id.trim().length === 0) return "Link target id must not be empty.";
  return null;
}

// ── Party-scoped private notes (multi-firm fail-closed) ────────────────────

export interface PartyPrivateNote {
  /** Owning firm/party id (matches `CostParty.id` / `Lineage.owner.party` / host org id). */
  readonly partyId: string;
  readonly text: string;
  readonly updatedBy?: string;
  readonly updatedAt?: string;
}

export const partyPrivateNoteSchema = z
  .object({
    partyId: z.string().trim().min(1).max(120),
    text: z.string().trim().min(1).max(2000),
    updatedBy: z.string().trim().min(1).max(120).optional(),
    updatedAt: z.string().trim().min(4).max(40).optional(),
  })
  .strict();

/** Shared note/link/evidence mixin supported across all coordination, governance, schedule, and deliverable records. */
export interface RecordBedrockFields {
  /** Anonymized / project-visible rationale safe for permit sets, external snapshots, and shared branches. */
  readonly publicNote?: string;
  /** Legacy single-org private note (kept for tolerant reading; prefer party-scoped `privateNotes`). */
  readonly privateNote?: string;
  /** Multi-firm party-scoped private notes; fail-closed filtered by `readerPartyId`. */
  readonly privateNotes?: readonly PartyPrivateNote[];
  /** Typed cross-record traceability links (model-side only on engineering records). */
  readonly links?: readonly RecordLink[];
  /** Digest-pinned project document evidence (PDF page/region, image region, workbook cell range). */
  readonly evidence?: readonly DocumentEvidenceAnchor[];
}

type RawRecord = Record<string, unknown>;

/** Returns the nested body object key for record elements that wrap their payload, or null for flat elements (`question`). */
export function recordPayloadKeyOf(kind: string): string | null {
  switch (kind) {
    case "determination":
      return "determination";
    case "rule":
      return "rule";
    case "requirement_state":
      return "state";
    case "question_answer":
      return "answer";
    case "submittal":
      return "submittal";
    case "divergence":
      return "divergence";
    case "construction_stage":
      return "stage";
    case "issued_artifact":
      return "artifact";
    case "question":
      return "";
    default:
      return null;
  }
}

function payloadOf(el: BimElement): RawRecord | null {
  const key = recordPayloadKeyOf(el.kind);
  if (key === null) return null;
  if (key === "") return el as unknown as RawRecord;
  const body = (el as unknown as RawRecord)[key];
  return body && typeof body === "object" && !Array.isArray(body) ? (body as RawRecord) : null;
}

/** Reads `publicNote` uniformly from any supported record element. */
export function publicNoteOf(el: BimElement): string | undefined {
  const body = payloadOf(el);
  if (!body) return undefined;
  return typeof body.publicNote === "string" && body.publicNote.trim().length > 0 ? body.publicNote.trim() : undefined;
}

/**
 * Reads private notes visible to `readerPartyId` (FAIL-CLOSED).
 * - If `readerPartyId` is omitted or empty, returns `[]` (never leaks private notes).
 * - If `readerPartyId === "*"`, returns all stored private notes (explicit single-org / admin host override).
 * - Otherwise returns only `privateNotes` whose `partyId === readerPartyId` (plus legacy unowned `privateNote` only when `includeLegacyUnowned` is explicitly true).
 */
export function privateNotesFor(
  body: Pick<RecordBedrockFields, "privateNote" | "privateNotes"> | null | undefined,
  readerPartyId?: string | null,
  options?: { readonly includeLegacyUnowned?: boolean },
): readonly PartyPrivateNote[] {
  if (!body || !readerPartyId || !readerPartyId.trim()) return [];
  const party = readerPartyId.trim();
  const out: PartyPrivateNote[] = [];
  if (isReadonlyArray(body.privateNotes)) {
    for (const n of body.privateNotes) {
      if (!n || typeof n.partyId !== "string" || typeof n.text !== "string") continue;
      if (party === "*" || n.partyId === party) out.push(n);
    }
  }
  if (typeof body.privateNote === "string" && body.privateNote.trim().length > 0 && (party === "*" || options?.includeLegacyUnowned)) {
    if (!out.some((n) => n.text === body.privateNote)) {
      out.push({ partyId: party === "*" ? "internal" : party, text: body.privateNote.trim() });
    }
  }
  return out;
}

/**
 * Fail-closed private-note filter across ALL record kinds (`determination`, `rule`,
 * `requirement_state`, `question`, `question_answer`, `submittal`, `divergence`,
 * `construction_stage`, `issued_artifact`).
 *
 * When `readerPartyId` is absent, ALL `privateNote` and `privateNotes` fields are stripped.
 * When `readerPartyId` is provided, only notes belonging to that party survive.
 */
export function filterPrivateNotesFor<T extends BimElement>(el: T, readerPartyId?: string | null): T {
  const key = recordPayloadKeyOf(el.kind);
  if (key === null) return el;
  const body = payloadOf(el);
  if (!body) return el;
  const hasLegacy = "privateNote" in body;
  const hasScoped = "privateNotes" in body;
  if (!hasLegacy && !hasScoped) return el;

  const party = readerPartyId?.trim() || null;
  const filteredScoped =
    party && isReadonlyArray(body.privateNotes)
      ? (body.privateNotes as readonly PartyPrivateNote[]).filter((n) => n && typeof n.partyId === "string" && (party === "*" || n.partyId === party))
      : [];

  const nextBody: RawRecord = { ...body };
  if (party !== "*") delete nextBody.privateNote;
  if (filteredScoped.length > 0) nextBody.privateNotes = filteredScoped;
  else delete nextBody.privateNotes;

  if (key === "") return nextBody as unknown as T;
  return { ...(el as unknown as RawRecord), [key]: nextBody } as unknown as T;
}

/** Reads explicit `RecordLink[]` uniformly from any supported record element. */
export function linksOfRecord(el: BimElement): readonly RecordLink[] {
  const body = payloadOf(el);
  if (!body) return [];
  const raw = body.links;
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (l): l is RecordLink =>
      Boolean(l) &&
      typeof l === "object" &&
      typeof (l as RecordLink).relation === "string" &&
      Boolean((l as RecordLink).target) &&
      typeof (l as RecordLink).target.kind === "string" &&
      typeof (l as RecordLink).target.id === "string",
  );
}

/** Reads verified `DocumentEvidenceAnchor[]` uniformly from ANY record kind (including `determination.inputs[].evidence`). */
export function evidenceOfRecord(el: BimElement): readonly DocumentEvidenceAnchor[] {
  const body = payloadOf(el);
  if (!body) return [];
  const out: DocumentEvidenceAnchor[] = [];
  const seen = new Set<string>();
  const push = (raw: unknown) => {
    const anchor = documentEvidenceOf(raw);
    if (!anchor) return;
    const key = `${anchor.assetRef}|${anchor.digest}|${JSON.stringify(anchor.locator)}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(anchor);
  };
  if (Array.isArray(body.evidence)) {
    for (const item of body.evidence) push(item);
  }
  if (el.kind === "determination" && Array.isArray(body.inputs)) {
    for (const inp of body.inputs as readonly { readonly evidence?: unknown }[]) {
      if (inp && typeof inp === "object" && "evidence" in inp) push(inp.evidence);
    }
  }
  return out;
}

/** Reads drawing/sheet references (`QuestionDocumentRef`) when present on a record. */
export function drawingRefsOfRecord(el: BimElement): readonly QuestionDocumentRef[] {
  if (el.kind === "question") {
    const anchor = (el as unknown as { readonly anchor?: { readonly documentRefs?: readonly QuestionDocumentRef[] } }).anchor;
    return anchor?.documentRefs ?? [];
  }
  const body = payloadOf(el);
  if (!body || !Array.isArray(body.drawingRefs)) return [];
  return body.drawingRefs as readonly QuestionDocumentRef[];
}

// ── Issued Record Deliverable Sign-Off (`issued_artifact`) ─────────────────

export const ISSUED_ARTIFACT_KIND = "issued_artifact";
export const ISSUED_ARTIFACT_FEATURE = "graph:issued_artifacts";

/** Engineers sign ONLY formal issued deliverables — never raw live models. */
export const ISSUED_ARTIFACT_TYPES = ["drawing_set", "calculation", "engineering_report"] as const;
export type IssuedArtifactType = (typeof ISSUED_ARTIFACT_TYPES)[number];

export interface IssuedArtifactBody extends RecordBedrockFields {
  readonly artifactType: IssuedArtifactType;
  readonly title: string;
  /** Formal issue / seal identifier (e.g. `"Permit Set Rev 1"`, `"CALC-E-01 Rev A"`). */
  readonly issueNumber: string;
  /** Lineage (`"main"` or branch id) and model revision at the moment of issuance. */
  readonly lineageId: string;
  readonly revision: number;
  /** Algorithm-agile content digest (`sha256:`, `sha384:`, or `sha512:`) of the issued PDF/report bundle. */
  readonly contentDigest: string;
  /** Who sealed / issued this deliverable ("K. Example, PE"). */
  readonly sealedBy: string;
  /** Optional licence / registration metadata (e.g. `"VA PE #0402012345"`). */
  readonly licenceRef?: string;
  /** ISO 8601 issuance timestamp. */
  readonly sealedAt: string;
  /** Optional discipline identifier registered by a trade pack or host. */
  readonly discipline?: string;
  /** Sheets included in an issued drawing set. */
  readonly sheetIds?: readonly ElementId[];
  /** Elements/systems covered by a formal calculation or report. */
  readonly elementIds?: readonly ElementId[];
  /** Pinned temporal validity (`Reliance`) at issuance — flags drift automatically if geometry or codes change afterward. */
  readonly reliance?: Reliance;
  /** Optional PQC-ready cryptographic signature envelope over `contentDigest` (never new classical-only ECC/RSA). */
  readonly envelope?: SignatureEnvelope;
}

export interface IssuedArtifactElement extends ModelElementBase {
  readonly kind: typeof ISSUED_ARTIFACT_KIND;
  readonly artifact: IssuedArtifactBody;
  readonly schemaVersion?: number;
}

export const issuedArtifactBodySchema = z
  .object({
    artifactType: z.enum(ISSUED_ARTIFACT_TYPES),
    title: z.string().trim().min(1).max(200),
    issueNumber: z.string().trim().min(1).max(80),
    lineageId: z.string().trim().min(1).max(128),
    revision: z.number().int().min(0),
    contentDigest: z.string().regex(CONTENT_DIGEST_RE, "Use a sha256:, sha384:, or sha512: content digest."),
    sealedBy: z.string().trim().min(1).max(160),
    licenceRef: z.string().trim().min(1).max(120).optional(),
    sealedAt: z.string().trim().min(4).max(40),
    discipline: z.string().trim().min(1).max(80).optional(),
    sheetIds: z.array(z.string().trim().min(1).max(ELEMENT_ID_MAX_LENGTH)).max(500).optional(),
    elementIds: z.array(z.string().trim().min(1).max(ELEMENT_ID_MAX_LENGTH)).max(2000).optional(),
    publicNote: z.string().trim().min(1).max(1000).optional(),
    privateNotes: z.array(partyPrivateNoteSchema).max(50).optional(),
    links: z.array(recordLinkSchema).max(100).optional(),
    evidence: z.array(documentEvidenceSchema).max(50).optional(),
  })
  .strict();

export function isIssuedArtifactRecord(el: BimElement): el is IssuedArtifactElement {
  return el.kind === ISSUED_ARTIFACT_KIND && typeof (el as unknown as RawRecord).artifact === "object" && (el as unknown as RawRecord).artifact !== null;
}

export function issuedArtifactsIn(model: ModelState): readonly IssuedArtifactElement[] {
  return elementsOfKind(model.elements, ISSUED_ARTIFACT_KIND).filter(isIssuedArtifactRecord);
}

/** Reads `Reliance` uniformly from any governed record (`determination`, `question_answer`, `submittal`, `divergence`, `construction_stage`, `issued_artifact`). */
export function relianceOfRecord(el: BimElement | undefined): Reliance | null {
  if (!el) return null;
  const body = payloadOf(el);
  if (!body) return null;
  const rel = body.reliance;
  return rel && typeof rel === "object" && "digest" in rel && "facts" in rel ? (rel as Reliance) : null;
}
