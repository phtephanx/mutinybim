import { z } from "zod";
import { canonicalJson } from "../canonical";
import { directTouchedIdsOf, finish, guard, refuse, withReportingSettings, type AuthoredWrite, type ExecuteResult } from "../command-core";
import { TrackedReader } from "../model";
import { GLOBAL_PARTITION } from "../partition";
import { draftElements, elementsOfKind } from "../store";
import { asElementId, type BimElement, type ElementId, type ModelState } from "../types";
import { relianceFor } from "../validity";
import { checkRuleWords } from "./conformance";
import { documentEvidenceOf, documentEvidenceSchema } from "./document-evidence";
import { anchorOfElementId, requirementById, requirementsAt, requirementsOf } from "./engine";
import { nameOf } from "./names";
import { decisionImpactsFor, partsOfChangedTypes, STORYBOOK_CHANGE_NOTE_KEY } from "./queries";
import {
  ISSUED_ARTIFACT_KIND,
  issuedArtifactBodySchema,
  partyPrivateNoteSchema,
  recordLinkProblem,
  recordLinkSchema,
  recordPayloadKeyOf,
  type IssuedArtifactElement,
  type PartyPrivateNote,
  type RecordLink,
} from "./record-bedrock";
import { determinationEvidenceWritable, determinationsWritable, isDeterminationRecord, readRuleRecord, requirementStatesWritable, ruleRecordProblems, rulesWritable } from "./records";
import { LOCAL_SOURCE_ID, localRuleElementId } from "./sources/local";
import {
  KNOWN_DETERMINATION_CONFIDENCES,
  KNOWN_DETERMINATION_SUBJECTS,
  KNOWN_REQUIREMENT_ANCHORS,
  KNOWN_REQUIREMENT_COMPARES,
  KNOWN_RULE_VERIFICATIONS,
  type DeterminationBody,
  type DeterminationElement,
  type RequirementStateBody,
  type RequirementStateElement,
  type RuleElement,
  type RuleRecord,
} from "./types";
import { ELEMENT_ID_MAX_LENGTH } from "../ids";

/**
 * Graph edits (contract 1.4.0): record a determination, supersede one with a
 * newer decision, set a requirement's person-made state (verify; override
 * with a value and a reason; withdraw with a reason; back to proposed), and
 * add, edit or delete the model's local rules. Each is one undo step.
 *
 * Writers are strict and gated: nothing is stored unless the model server
 * (and every peer) reads the record kind (`graph:determinations`,
 * `graph:rules`, `graph:requirement_states`); the refusal says so in words.
 * Who may verify (people with code-study edit rights, never an agent) is the
 * host's permission check before it sends the command.
 */

const id = z.string().trim().min(1).max(ELEMENT_ID_MAX_LENGTH);
const words = (max: number) => z.string().trim().min(1).max(max);
const scalar = z.union([z.number().finite(), z.string().trim().max(400), z.boolean()]);

const oneOf = (values: readonly string[]) => values.map((v) => `"${v}"`).join("|");

/**
 * What a local rule holds, as a TypeScript type, for the reference a script
 * writer reads (`bim_script_reference({ command: "add_local_rule" })`): the
 * command takes the rule as a free object, checked whole when it runs
 * (`ruleRecordProblems`), so the schema alone would say only "object".
 */
const LOCAL_RULE_SHAPE =
  "{ ruleId: string; title: string; summary: string (your own words); discipline: string; " +
  "citation: { instrument: string; edition: string; section: string }; " +
  "reads: string[] (input keys its formulas read; may be []); " +
  `produces: { key: string; anchor: ${oneOf(KNOWN_REQUIREMENT_ANCHORS)}; value: string (a formula: "36", "{param.width}"); unit: string; compare: ${oneOf(KNOWN_REQUIREMENT_COMPARES)}; delivered?: string (an input key the model's value is read from) }[]; ` +
  `verification: { status: ${oneOf(KNOWN_RULE_VERIFICATIONS)}; by?: string; at?: string; reason?: string }; ` +
  "applies?: { jurisdiction?: string[]; editions?: string[]; occupancy?: string[]; spaceUses?: string[]; classes?: string[]; when?: string }; " +
  "parameters?: { [name: string]: string | boolean | { value: number; unit: string } }; manual?: boolean; publicNote?: string; privateNote?: string; " +
  "optional too: tables, relaxes, acceptedValues, appliesAt, ruleVersion }";
const unitCode = z.string().trim().min(1).max(40);
const isoDate = z.string().trim().min(4).max(40);

const inputRef = z
  .object({
    key: words(200),
    elementId: id.optional(),
    value: scalar.optional(),
    unit: unitCode.optional(),
    evidence: documentEvidenceSchema.optional(),
  })
  .strict();

const subjectInput = z
  .object({
    kind: z.enum(KNOWN_DETERMINATION_SUBJECTS),
    /** The space, zone or element; absent for the model. */
    id: id.optional(),
  })
  .strict();

const decision = {
  value: scalar,
  unit: unitCode.optional(),
  title: words(160).optional(),
  inputs: z.array(inputRef).max(50).optional(),
  /** In the decider's own words; never code text. */
  reasoning: words(2000),
  /** Optional anonymized engineering rationale safe for public exports/snapshots. */
  publicNote: words(1000).optional(),
  /** Optional org/team-scoped detail kept separate from public exports/snapshots. */
  privateNote: words(2000).optional(),
  /** Multi-firm party-scoped private notes; fail-closed filtered by reader party. */
  privateNotes: z.array(partyPrivateNoteSchema).max(50).optional(),
  /** Cross-record links (`decided_from`, `verifies`, `resolves`, etc. — never commercial). */
  links: z.array(recordLinkSchema).max(100).optional(),
  /** Digest-pinned document evidence attached directly to this determination. */
  evidence: z.array(documentEvidenceSchema).max(50).optional(),
  /** Optional pin back to the Firm Decision Library template that produced this determination. */
  libraryTemplateRef: z
    .object({
      id: words(200),
      revision: z.number().int().positive(),
      contentHash: words(128).optional(),
    })
    .strict()
    .optional(),
  decidedBy: words(120),
  decidedAt: isoDate.optional(),
  edition: words(80).optional(),
  confidence: z.enum(KNOWN_DETERMINATION_CONFIDENCES),
};

export const graphCommandSchemas = [
  z
    .object({
      type: z.literal("record_determination"),
      /** Chosen by the sender so a retried request makes the same record. */
      determinationId: id,
      subject: subjectInput,
      /** What was decided ("occupancy", "hazard", "occupant_load", a pack's key). */
      key: words(120),
      ...decision,
      /** Absent: recorded. */
      status: z.enum(["draft", "recorded"]).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("supersede_determination"),
      determinationId: id,
      newDeterminationId: id,
      ...decision,
    })
    .strict(),
  z
    .object({
      type: z.literal("set_requirement_state"),
      requirementId: z.string().trim().min(1).max(600),
      /** proposed: back to the derived requirement (clears the stored state). */
      status: z.enum(["verified", "overridden", "withdrawn", "proposed"]),
      value: scalar.optional(),
      unit: unitCode.optional(),
      reason: z.string().trim().max(2000).optional(),
      publicNote: words(1000).optional(),
      privateNote: words(2000).optional(),
      by: words(120),
      at: isoDate.optional(),
    })
    .strict(),
  z.object({ type: z.literal("add_local_rule"), rule: z.record(z.string(), z.unknown()).describe(`The rule: ${LOCAL_RULE_SHAPE}`) }).strict(),
  z.object({ type: z.literal("edit_local_rule"), ruleId: id, rule: z.record(z.string(), z.unknown()).describe(`The whole rule as it should read, as add_local_rule takes it (its ruleId is the command's): ${LOCAL_RULE_SHAPE}`) }).strict(),
  z.object({ type: z.literal("delete_local_rules"), ruleIds: z.array(id).min(1).max(200) }).strict(),
  z.object({ type: z.literal("set_strict_provenance"), enabled: z.boolean() }).strict(),
  z
    .object({
      type: z.literal("link_records"),
      recordId: id,
      link: recordLinkSchema,
      /** When true, removes the matching `(target.kind, target.id, relation)` link instead of adding it. */
      remove: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("set_record_notes"),
      recordId: id,
      /** `null` clears `publicNote`; omit to keep existing. */
      publicNote: words(1000).nullable().optional(),
      /** Upserts a party-scoped private note (`text: null` removes that party's private note). */
      privateNote: z
        .object({
          partyId: words(120),
          text: words(2000).nullable(),
          updatedBy: words(120).optional(),
          updatedAt: isoDate.optional(),
        })
        .strict()
        .optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("attach_record_evidence"),
      recordId: id,
      evidence: documentEvidenceSchema,
      /** When true, removes matching evidence anchor instead of attaching it. */
      remove: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("record_issued_artifact"),
      artifactId: id,
      artifact: issuedArtifactBodySchema,
    })
    .strict(),
] as const;

export const graphCommandSchema = z.discriminatedUnion("type", [...graphCommandSchemas]);
export type GraphCommand = z.infer<typeof graphCommandSchema>;

const GRAPH_COMMANDS: ReadonlySet<string> = new Set(graphCommandSchemas.map((s) => s.shape.type.value));

export function isGraphCommand(command: { readonly type: string }): command is GraphCommand {
  return GRAPH_COMMANDS.has(command.type);
}

const SERVER_OLD = "the model server this model is open on is an older version that doesn't store them. Try again once the server is updated";

// ---------------------------------------------------------------- edit helpers

interface Edit {
  readonly reader: TrackedReader;
  readonly working: Record<string, BimElement>;
  readonly touched: ElementId[];
  readonly authored: AuthoredWrite[];
  readonly removed: ElementId[];
  readonly summary: string[];
}

function begin(model: ModelState): Edit {
  return { reader: new TrackedReader(model), working: draftElements(model.elements), touched: [], authored: [], removed: [], summary: [] };
}

function done(e: Edit): ExecuteResult {
  return finish(e.reader, e.working, e.touched, e.authored, () => [], { removedIds: e.removed, summary: e.summary });
}

function fingerprint(el: BimElement): string {
  const { id: _id, version: _version, authoredRev: _rev, ...rest } = el;
  return canonicalJson(rest);
}

function put(e: Edit, el: BimElement, field: string): void {
  e.working[el.id] = el;
  e.touched.push(el.id);
  e.authored.push({ elementId: el.id, field, value: fingerprint(el) });
}

function existing(e: Edit, key: ElementId): BimElement | undefined {
  return e.working[key] ?? e.reader.find(key);
}

// ---------------------------------------------------------------- determinations

type DecisionInput = Pick<Extract<GraphCommand, { type: "record_determination" }>, keyof typeof decision>;

function subjectOf(e: Edit, s: z.infer<typeof subjectInput>): DeterminationBody["subject"] {
  if (s.kind === "model") {
    if (s.id) refuse("invalid_value", "A model-wide determination has no subject id; leave it out, or pick the space, zone or element it is about");
    return { kind: "model" };
  }
  if (!s.id) refuse("invalid_value", `Name the ${s.kind} this determination is about`);
  const key = asElementId(s.id);
  const el = existing(e, key);
  if (!el) refuse("element_not_found", `There is no ${s.kind} ${s.id} to record a determination on`, [key]);
  if ((s.kind === "space" || s.kind === "zone") && el.kind !== s.kind) refuse("wrong_kind", `${s.id} is a ${el.kind.replace(/_/g, " ")}, not a ${s.kind}`, [key]);
  return { kind: s.kind, id: s.id };
}

function bodyOf(
  model: ModelState,
  subject: DeterminationBody["subject"],
  key: string,
  input: DecisionInput,
  status: DeterminationBody["status"],
  supersedes?: string,
): DeterminationBody {
  const inputs = (input.inputs ?? []).map((i) => {
    if (i.evidence === undefined) return i;
    if (!determinationEvidenceWritable()) refuse("invalid_value", `Document evidence can't be recorded yet: ${SERVER_OLD}`);
    const evidence = documentEvidenceOf(i.evidence);
    if (!evidence) refuse("invalid_value", `Give input ${i.key} an exact document digest and a valid page, region or cell range.`);
    if (status !== "draft" && evidence.reading === "ocr_pending") refuse("invalid_value", "Unreviewed OCR can support a draft only. Check the original and record a new decision with a direct reading.");
    return { ...i, evidence };
  });
  const directEvidence = (input.evidence ?? []).map((raw) => {
    const ev = documentEvidenceOf(raw);
    if (!ev) refuse("invalid_value", "Document evidence needs an exact digest and a valid page, region or cell range.");
    if (status !== "draft" && ev.reading === "ocr_pending") refuse("invalid_value", "Unreviewed OCR can support a draft only.");
    return ev;
  });
  const links: RecordLink[] = [];
  for (const l of input.links ?? []) {
    const problem = recordLinkProblem("determination", l);
    if (problem) refuse("invalid_value", problem);
    links.push(l);
  }
  const reliedIds = [
    ...(subject.id ? [subject.id] : []),
    ...inputs.flatMap((i) => (i.elementId ? [i.elementId] : [])),
  ];
  const reliance = reliedIds.length > 0 ? relianceFor(model, { elementIds: reliedIds }) : undefined;
  return {
    subject,
    key,
    value: input.value,
    ...(input.unit ? { unit: input.unit } : {}),
    ...(input.title ? { title: input.title } : {}),
    inputs,
    reasoning: input.reasoning,
    ...(input.publicNote ? { publicNote: input.publicNote } : {}),
    ...(input.privateNote ? { privateNote: input.privateNote } : {}),
    ...(input.privateNotes && input.privateNotes.length > 0 ? { privateNotes: input.privateNotes } : {}),
    ...(links.length > 0 ? { links } : {}),
    ...(directEvidence.length > 0 ? { evidence: directEvidence } : {}),
    ...(reliance ? { reliance } : {}),
    ...(input.libraryTemplateRef ? { libraryTemplateRef: input.libraryTemplateRef } : {}),
    decidedBy: input.decidedBy,
    ...(input.decidedAt ? { decidedAt: input.decidedAt } : {}),
    ...(input.edition ? { edition: input.edition } : {}),
    confidence: input.confidence,
    status,
    ...(supersedes ? { supersedes } : {}),
  };
}

function determinationRecord(rid: ElementId, body: DeterminationBody): DeterminationElement {
  return { id: rid, kind: "determination", version: 0, authoredRev: {}, partition: GLOBAL_PARTITION, determination: body,
    ...(body.inputs.some((input) => input.evidence) ? { schemaVersion: 3 } : {}) };
}

function gateDeterminations(): void {
  if (!determinationsWritable()) refuse("invalid_value", `Decisions can't be recorded yet: ${SERVER_OLD}`);
}

function recordDetermination(model: ModelState, c: Extract<GraphCommand, { type: "record_determination" }>): ExecuteResult {
  gateDeterminations();
  const e = begin(model);
  const rid = asElementId(c.determinationId);
  if (existing(e, rid)) refuse("already_exists", `${c.determinationId} already exists; choose a new id for the determination`, [rid]);
  const subject = subjectOf(e, c.subject);
  const where = subject.id ? nameOf(existing(e, asElementId(subject.id)), subject.id) : "the model";
  guardDecisionThatOverrides(model, subject, c.key, c.reasoning, where);
  const d = determinationRecord(rid, bodyOf(model, subject, c.key, c, c.status ?? "recorded"));
  put(e, d, "determination");
  e.summary.push(`Recorded ${c.key.replace(/[._]/g, " ")} for ${where}`);
  return done(e);
}

function supersedeDetermination(model: ModelState, c: Extract<GraphCommand, { type: "supersede_determination" }>): ExecuteResult {
  gateDeterminations();
  const e = begin(model);
  const oldId = asElementId(c.determinationId);
  const old = existing(e, oldId);
  if (!old) refuse("element_not_found", `There is no determination ${c.determinationId}`, [oldId]);
  if (!isDeterminationRecord(old)) refuse("wrong_kind", `${c.determinationId} is a ${old.kind.replace(/_/g, " ")}, not a determination`, [oldId]);
  if (old.determination.status === "superseded") refuse("invalid_value", `${c.determinationId} was already replaced; supersede the one in force instead`, [oldId]);
  const nid = asElementId(c.newDeterminationId);
  if (existing(e, nid)) refuse("already_exists", `${c.newDeterminationId} already exists; choose a new id for the new determination`, [nid]);
  const where = old.determination.subject.id ? nameOf(existing(e, asElementId(old.determination.subject.id)), old.determination.subject.id) : "the model";
  guardDecisionThatOverrides(model, old.determination.subject, old.determination.key, c.reasoning, where);
  put(e, { ...old, determination: { ...old.determination, status: "superseded" } }, "determination");
  put(e, determinationRecord(nid, bodyOf(model, old.determination.subject, old.determination.key, c, "recorded", old.id)), "determination");
  e.summary.push(`Replaced the ${old.determination.key.replace(/[._]/g, " ")} determination for ${where}`);
  return done(e);
}

/** Server-only note publication. The decision, its value and its author do not change. */
export function publishDeterminationNote(model: ModelState, id: string, publicNote: string, approved: { readonly revision: number; readonly privateNote: string; readonly publicNote: string }): ExecuteResult {
  return guard(() => {
    gateDeterminations();
    if (publicNote !== approved.publicNote) refuse("invalid_value", "The public wording differs from what was approved. Review it again.");
    if (model.revision !== approved.revision) refuse("invalid_value", "The model changed after this note was reviewed. Review it again before publishing.");
    const e = begin(model);
    const rid = asElementId(id);
    const current = existing(e, rid);
    if (!isDeterminationRecord(current) || current.determination.status === "superseded" || current.determination.privateNote !== approved.privateNote || !approved.privateNote) {
      refuse("invalid_value", "This determination no longer has the internal note that was reviewed.", [rid]);
    }
    const { privateNote: _privateNote, ...decision } = current.determination;
    put(e, { ...current, determination: { ...decision, publicNote } }, "determination");
    e.summary.push("Published the reviewed determination note");
    return done(e);
  });
}

// ---------------------------------------------------------------- reasons

/** Whole reasons that only stand in for one ("n/a", "TBD"), compared without case or end punctuation. */
const PLACEHOLDER_REASONS: ReadonlySet<string> = new Set(["n/a", "na", "n.a", "none", "nil", "null", "tbd", "tba", "todo", "unknown", "no reason", "reason", "-", "--", "x"]);

/** Standalone statements that say no reason was given ("No reason given.", "Overridden without a reason"). */
const SAYS_NO_REASON = [
  /^(?:there\s+(?:was|is)\s+)?no\s+reasons?\s+(?:was\s+|is\s+|were\s+)?(?:given|provided|stated|supplied|offered)$/i,
  /^(?:a\s+|the\s+)?reasons?\s+(?:was\s+|is\s+)?(?:not|never)\s+(?:given|provided|stated|supplied)$/i,
  /^(?:(?:overridden|withdrawn|changed|updated|recorded|applied|done|set(?:\s+to\s+\S+)?)\s+)?without\s+(?:a|any)\s+reasons?$/i,
];

function stripEdgePunct(text: string): string {
  return text.replace(/^[\s"'.!?]+|[\s"'.!?]+$/g, "");
}

// A numeric assignment is not an explanation. This only counts against a
// reason if it accompanies an explicit placeholder, not on its own.
const BARE_OVERRIDE_OUTCOME = /^(.*?)(?:overrid(?:e|den)|set|changed?|updated?)\s+to\s+[+-]?\d+(?:[.,]\d+)*(?:\s+at\s+(?:the\s+)?[\p{L}]+(?:['’]s)?\s+request)?$/iu;

function saysNoReason(reason: string): boolean {
  const bare = stripEdgePunct(reason.toLowerCase());
  if (bare.length === 0 || PLACEHOLDER_REASONS.has(bare)) return true;
  const clauses = reason
    .split(/(?:[.!?]+(?:\s+|$)|\n+|,\s+|[;—]|\s+-\s+)/)
    .map((s) => stripEdgePunct(s))
    .filter((s) => s.length > 0);
  const placeholder = (s: string) => PLACEHOLDER_REASONS.has(s.toLowerCase()) || SAYS_NO_REASON.some((p) => p.test(s));
  return clauses.some(placeholder) && clauses.every((s) => {
    if (placeholder(s)) return true;
    // The label "Exit count" in "Exit count overridden to 2" isn't evidence.
    // A fronted rationale such as "For the new seating plan, ..." is.
    const outcome = BARE_OVERRIDE_OUTCOME.exec(s);
    return outcome !== null && !/\b(?:because|due|following|for|per|since|to)\b/i.test(outcome[1] ?? "");
  });
}

/**
 * An override (of a requirement, or by a decision under a requirement's own
 * key) needs a reason in words: an empty one, a placeholder, or a sentence
 * saying there is none is refused, and the refusal says what to write.
 */
function requireReason(reason: string, sayWhy: string): void {
  const text = reason.trim();
  if (text.length === 0) refuse("invalid_value", `${sayWhy}: a reason is required`);
  if (!saysNoReason(text)) return;
  const quoted = text.length > 80 ? `${text.slice(0, 77)}...` : text;
  refuse("invalid_value", `${sayWhy}: a reason is required. "${quoted}" doesn't give one. Write the reason the person gave; if they gave none, ask them for it`);
}

/** A decision recorded under the key of a requirement its subject carries overrides that requirement: it needs a reason too. */
function guardDecisionThatOverrides(model: ModelState, subject: DeterminationBody["subject"], key: string, reasoning: string, where: string): void {
  const reqs = requirementsAt(model, anchorOfElementId(subject.id ?? null, model.elements)).filter((r) => r.key === key);
  const req = reqs.find((r) => r.standing === "governing") ?? reqs[0];
  if (!req) return;
  requireReason(reasoning, `Recording ${key} for ${where} overrides the requirement ${req.title}, so say why`);
}

// ---------------------------------------------------------------- requirement states

/** The element id a requirement's state is stored under: stable per requirement id. */
export function requirementStateElementId(requirementId: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < requirementId.length; i++) {
    const c = requirementId.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x5bd1e995) >>> 0;
  }
  return `requirement_state:${h1.toString(16).padStart(8, "0")}${h2.toString(16).padStart(8, "0")}`;
}

/**
 * The requirement ids a wrong one may have meant: those whose rule id or key
 * is one of its colon-separated parts ("rule:firm.exits", "firm.exits:S1"),
 * narrowed to an anchor it names. Empty when nothing matches.
 */
function didYouMean(model: ModelState, wrong: string): string {
  const parts = new Set(wrong.split(":").map((p) => p.trim()).filter((p) => p.length > 0));
  const near = requirementsOf(model).filter((r) => parts.has(r.ruleId) || parts.has(r.key));
  const here = near.filter((r) => r.anchor.id !== null && parts.has(r.anchor.id));
  const ids = [...new Set((here.length > 0 ? here : near).map((r) => r.id))].sort();
  if (ids.length === 0) return "";
  const shown = ids.slice(0, 3).join(" or ");
  return `. Did you mean ${shown}${ids.length > 3 ? ` (${ids.length - 3} more match)` : ""}?`;
}

function setRequirementState(model: ModelState, c: Extract<GraphCommand, { type: "set_requirement_state" }>): ExecuteResult {
  if (!requirementStatesWritable()) refuse("invalid_value", `Requirement checks can't be saved yet: ${SERVER_OLD}`);
  const e = begin(model);
  const prior = elementsOfKind(model.elements, "requirement_state").find((s) => s.state.requirementId === c.requirementId);
  const rid = prior?.id ?? asElementId(requirementStateElementId(c.requirementId));
  const req = requirementById(model, c.requirementId);
  if (c.status === "proposed") {
    if (!prior) refuse("invalid_value", "Nothing to change: that requirement has no saved check");
    delete e.working[prior.id];
    e.removed.push(prior.id);
    e.summary.push(`Back to proposed: ${req?.title ?? c.requirementId}`);
    return done(e);
  }
  if (!req) refuse("element_not_found", `There is no requirement ${c.requirementId} on this model now; its rule may no longer apply${didYouMean(model, c.requirementId)}`);
  const reason = c.reason ?? "";
  if (c.status === "overridden" || c.status === "withdrawn") requireReason(reason, `Say why you ${c.status === "overridden" ? "override" : "withdraw"} ${req.title}`);
  if (c.status === "overridden" && c.value === undefined) refuse("invalid_value", `Give the value that replaces ${req.title}'s`);
  if (c.status !== "overridden" && c.value !== undefined) refuse("invalid_value", "Only an override carries a value");
  const body: RequirementStateBody = {
    requirementId: c.requirementId,
    status: c.status,
    ...(c.value !== undefined ? { value: c.value } : {}),
    ...(c.unit ? { unit: c.unit } : c.status === "overridden" ? { unit: req.unit } : {}),
    reason,
    ...(c.publicNote ? { publicNote: c.publicNote } : {}),
    ...(c.privateNote ? { privateNote: c.privateNote } : {}),
    by: c.by,
    ...(c.at ? { at: c.at } : {}),
  };
  const el: RequirementStateElement = prior ? { ...prior, state: body } : { id: rid, kind: "requirement_state", version: 0, authoredRev: {}, partition: GLOBAL_PARTITION, state: body };
  if (prior && fingerprint(prior) === fingerprint(el)) refuse("invalid_value", `Nothing to change: ${req.title} is already ${c.status}`, [prior.id]);
  put(e, el, "state");
  e.summary.push(`${c.status === "verified" ? "Verified" : c.status === "overridden" ? "Overrode" : "Withdrew"} ${req.title}`);
  return done(e);
}

// ---------------------------------------------------------------- local rules

/**
 * A local rule from what a command sent, or a refusal that names every
 * missing or wrong field at once, by its path (`citation.section`,
 * `verification.status`), so one answer says all there is to fix.
 */
function localRuleFrom(raw: Readonly<Record<string, unknown>>): RuleRecord {
  const sent = { ...raw, provider: LOCAL_SOURCE_ID };
  const problems = ruleRecordProblems(sent);
  if (problems.length > 0) {
    const fields = problems.map((p) => `${p.path} (${p.need})`).join("; ");
    refuse("invalid_value", `That rule can't be stored. ${problems.length === 1 ? "This field is" : `These ${problems.length} fields are`} missing or wrong: ${fields}`);
  }
  const r = readRuleRecord(sent);
  if (!r.ok) refuse("invalid_value", `That rule can't be stored: ${r.reason}`);
  const findings = checkRuleWords(r.value);
  if (findings.length > 0) refuse("invalid_value", findings.map((f) => f.message).join(". "));
  return r.value;
}

function ruleRecord(rid: ElementId, rule: RuleRecord): RuleElement {
  return { id: rid, kind: "rule", version: 0, authoredRev: {}, partition: GLOBAL_PARTITION, rule };
}

function gateRules(): void {
  if (!rulesWritable()) refuse("invalid_value", `Code-study rules can't be saved in the model yet: ${SERVER_OLD}`);
}

function addLocalRule(model: ModelState, c: Extract<GraphCommand, { type: "add_local_rule" }>): ExecuteResult {
  gateRules();
  const e = begin(model);
  const rule = localRuleFrom(c.rule);
  const rid = asElementId(localRuleElementId(rule.ruleId));
  if (existing(e, rid)) refuse("already_exists", `This model already has a rule ${rule.ruleId}; edit it, or give the new one another id`, [rid]);
  put(e, ruleRecord(rid, rule), "rule");
  e.summary.push(`Added the rule ${rule.citation.instrument} ${rule.citation.section}: ${rule.title}`);
  return done(e);
}

function editLocalRule(model: ModelState, c: Extract<GraphCommand, { type: "edit_local_rule" }>): ExecuteResult {
  gateRules();
  const e = begin(model);
  const rid = asElementId(localRuleElementId(c.ruleId));
  const prior = existing(e, rid);
  if (prior?.kind !== "rule") refuse("element_not_found", `This model has no rule ${c.ruleId}`, [rid]);
  const rule = localRuleFrom({ ...c.rule, ruleId: c.ruleId });
  const next: RuleElement = { ...prior, rule };
  if (fingerprint(next) === fingerprint(prior)) refuse("invalid_value", `Nothing to change: ${rule.title} already reads that way`, [rid]);
  put(e, next, "rule");
  e.summary.push(`Changed the rule ${rule.title}`);
  return done(e);
}

function deleteLocalRules(model: ModelState, c: Extract<GraphCommand, { type: "delete_local_rules" }>): ExecuteResult {
  gateRules();
  const e = begin(model);
  const titles: string[] = [];
  for (const ruleId of new Set(c.ruleIds)) {
    const rid = asElementId(localRuleElementId(ruleId));
    const prior = existing(e, rid);
    if (prior?.kind !== "rule") refuse("element_not_found", `This model has no rule ${ruleId}`, [rid]);
    titles.push(prior.rule.title);
    delete e.working[rid];
    e.removed.push(rid);
  }
  e.summary.push(titles.length === 1 ? `Deleted the rule ${titles[0]}` : `Deleted ${titles.length} rules`);
  return done(e);
}

export interface StrictProvenanceOptions {
  readonly overrideDeterminationIds?: readonly string[];
  readonly supersededDeterminationIds?: readonly string[];
}

/**
 * Enforces `model.settings.strictProvenance`: refuses edits touching any
 * pre-existing element or system governed by an active un-superseded
 * determination (an edit to a shared part type touches every part of that
 * type) unless the determination was superseded in the same
 * command/batch or explicitly listed in `overrideDeterminationIds`.
 */
export function strictProvenanceRefusal(
  beforeModel: ModelState,
  result: ExecuteResult,
  options: StrictProvenanceOptions = {},
): ExecuteResult {
  if (!result.ok || beforeModel.settings.strictProvenance !== true) return result;
  const touchedSet = new Set<string>();
  const candidateIds = directTouchedIdsOf(result) ?? result.changedIds;
  for (const eid of [...candidateIds, ...result.removedIds]) {
    const prior = beforeModel.elements[eid];
    if (!prior) continue;
    if (prior.kind === "determination" || prior.kind === "rule" || prior.kind === "requirement_state") continue;
    touchedSet.add(eid);
  }
  // An edit to a shared part type changes every placed part of that type (#275).
  for (const partId of partsOfChangedTypes(beforeModel, result.model, [...touchedSet])) {
    touchedSet.add(partId);
  }
  if (touchedSet.size === 0) return result;
  const touched = [...touchedSet];

  const covered = new Set<string>([
    ...(options.overrideDeterminationIds ?? []),
    ...(options.supersededDeterminationIds ?? []),
  ]);
  for (const cid of result.changedIds) {
    const afterEl = result.model.elements[cid];
    if (afterEl && isDeterminationRecord(afterEl)) {
      if (afterEl.determination.status === "superseded") covered.add(afterEl.id);
      if (afterEl.determination.supersedes) covered.add(afterEl.determination.supersedes);
    }
  }

  // Evaluate all active governing determinations without the default 50-item cap so
  // advisory change notes cannot crowd out a real lock; the message caps display to 3.
  const blocking = decisionImpactsFor(beforeModel, touched, { limit: Number.POSITIVE_INFINITY }).filter(
    (impact) => impact.kind === "determination" && impact.key !== STORYBOOK_CHANGE_NOTE_KEY && !covered.has(impact.id),
  );
  if (blocking.length === 0) return result;

  const listed = blocking
    .slice(0, 3)
    .map((d) => {
      const el = beforeModel.elements[d.id];
      const by = el && isDeterminationRecord(el) ? el.determination.decidedBy : "";
      const note = d.publicNote?.trim();
      const clippedNote = note && note.length > 160 ? `${note.slice(0, 159)}…` : note;
      const meta = [by ? `by ${by}` : "", clippedNote ? `Note: "${clippedNote}"` : ""].filter(Boolean).join(" — ");
      return `"${d.id}" (${d.title}${meta ? `; ${meta}` : ""})`;
    })
    .join(", ");
  const more = blocking.length > 3 ? ` (+${blocking.length - 3} more)` : "";
  return {
    ok: false,
    error: {
      code: "forbidden",
      message: `Strict provenance enforcement refused this edit: active determination ${listed}${more} governs a modified element or system. Ask the engineer before overturning a locked basis, or include a supersede_determination command (ctx.decisions.supersede) or overrideDeterminationIds in the same command/batch.`,
      elementIds: blocking.map((d) => d.id),
    },
  };
}

function setStrictProvenance(model: ModelState, c: Extract<GraphCommand, { type: "set_strict_provenance" }>): ExecuteResult {
  return withReportingSettings({
    ok: true,
    model,
    changedIds: [],
    removedIds: [],
    removedConnections: [],
    addedConnections: [],
    readSet: {},
    authored: [],
    intents: [],
    summary: [c.enabled ? "Enabled strict provenance enforcement" : "Disabled strict provenance enforcement"],
  }, { ...model.settings, strictProvenance: c.enabled });
}

function mutateRecordBody(
  el: BimElement,
  updater: (body: Record<string, unknown>) => Record<string, unknown>,
): { readonly next: BimElement; readonly field: string } {
  const key = recordPayloadKeyOf(el.kind);
  if (key === null) refuse("wrong_kind", `Record ${el.id} (${el.kind}) does not support unified record metadata.`);
  if (key === "") {
    const next = updater({ ...(el as unknown as Record<string, unknown>) }) as unknown as BimElement;
    return { next, field: "metadata" };
  }
  const currentBody = (el as unknown as Record<string, unknown>)[key];
  if (!currentBody || typeof currentBody !== "object" || Array.isArray(currentBody)) {
    refuse("invalid_value", `Record ${el.id} is missing its ${key} body.`);
  }
  const nextBody = updater({ ...(currentBody as Record<string, unknown>) });
  const next = { ...(el as unknown as Record<string, unknown>), [key]: nextBody } as unknown as BimElement;
  return { next, field: key };
}

function linkRecords(model: ModelState, c: Extract<GraphCommand, { type: "link_records" }>): ExecuteResult {
  const e = begin(model);
  const rid = asElementId(c.recordId);
  const el = existing(e, rid);
  if (!el) refuse("element_not_found", `There is no record ${c.recordId} to link.`, [rid]);
  const problem = recordLinkProblem(el.kind, c.link);
  if (problem) refuse("invalid_value", problem, [rid]);
  const { next, field } = mutateRecordBody(el, (body) => {
    const current = Array.isArray(body.links) ? (body.links as readonly RecordLink[]) : [];
    const matches = (l: RecordLink) =>
      l.target.kind === c.link.target.kind &&
      l.target.id === c.link.target.id &&
      l.relation === c.link.relation &&
      (l.target.lineageId ?? "") === (c.link.target.lineageId ?? "");
    const updated = c.remove ? current.filter((l) => !matches(l)) : [...current.filter((l) => !matches(l)), c.link];
    const out = { ...body };
    if (updated.length > 0) out.links = updated;
    else delete out.links;
    return out;
  });
  put(e, next, field);
  e.summary.push(`${c.remove ? "Unlinked" : "Linked"} ${el.id} ${c.link.relation} ${c.link.target.kind}:${c.link.target.id}`);
  return done(e);
}

function setRecordNotes(model: ModelState, c: Extract<GraphCommand, { type: "set_record_notes" }>): ExecuteResult {
  const e = begin(model);
  const rid = asElementId(c.recordId);
  const el = existing(e, rid);
  if (!el) refuse("element_not_found", `There is no record ${c.recordId} to update notes on.`, [rid]);
  if (c.publicNote === undefined && c.privateNote === undefined) {
    refuse("invalid_value", "Provide publicNote and/or privateNote to update.");
  }
  const { next, field } = mutateRecordBody(el, (body) => {
    const out = { ...body };
    if (c.publicNote === null) delete out.publicNote;
    else if (c.publicNote !== undefined) out.publicNote = c.publicNote;
    if (c.privateNote !== undefined) {
      const current = Array.isArray(out.privateNotes) ? (out.privateNotes as readonly PartyPrivateNote[]) : [];
      const rest = current.filter((n) => n.partyId !== c.privateNote!.partyId);
      const updated =
        c.privateNote.text === null
          ? rest
          : [
              ...rest,
              {
                partyId: c.privateNote.partyId,
                text: c.privateNote.text,
                ...(c.privateNote.updatedBy ? { updatedBy: c.privateNote.updatedBy } : {}),
                ...(c.privateNote.updatedAt ? { updatedAt: c.privateNote.updatedAt } : {}),
              },
            ];
      if (updated.length > 0) out.privateNotes = updated;
      else delete out.privateNotes;
    }
    return out;
  });
  put(e, next, field);
  e.summary.push(`Updated notes on ${el.id}`);
  return done(e);
}

function attachRecordEvidence(model: ModelState, c: Extract<GraphCommand, { type: "attach_record_evidence" }>): ExecuteResult {
  const e = begin(model);
  const rid = asElementId(c.recordId);
  const el = existing(e, rid);
  if (!el) refuse("element_not_found", `There is no record ${c.recordId} to attach evidence to.`, [rid]);
  const anchor = documentEvidenceOf(c.evidence);
  if (!anchor) refuse("invalid_value", "Provide a valid digest-pinned document evidence anchor.");
  const keyOf = (a: { readonly assetRef: string; readonly digest: string; readonly locator: unknown }) =>
    `${a.assetRef}|${a.digest}|${JSON.stringify(a.locator)}`;
  const targetKey = keyOf(anchor);
  const { next, field } = mutateRecordBody(el, (body) => {
    const current = Array.isArray(body.evidence) ? (body.evidence as readonly typeof anchor[]) : [];
    const updated = c.remove ? current.filter((x) => keyOf(x) !== targetKey) : [...current.filter((x) => keyOf(x) !== targetKey), anchor];
    const out = { ...body };
    if (updated.length > 0) out.evidence = updated;
    else delete out.evidence;
    return out;
  });
  put(e, next, field);
  e.summary.push(`${c.remove ? "Removed" : "Attached"} document evidence ${anchor.assetRef} on ${el.id}`);
  return done(e);
}

function recordIssuedArtifact(model: ModelState, c: Extract<GraphCommand, { type: "record_issued_artifact" }>): ExecuteResult {
  const e = begin(model);
  const rid = asElementId(c.artifactId);
  if (existing(e, rid)) refuse("already_exists", `Issued artifact ${c.artifactId} already exists; create a new issue revision id instead.`, [rid]);
  for (const link of c.artifact.links ?? []) {
    const problem = recordLinkProblem(ISSUED_ARTIFACT_KIND, link);
    if (problem) refuse("invalid_value", problem);
  }
  const reliedIds = [...(c.artifact.sheetIds ?? []), ...(c.artifact.elementIds ?? [])];
  const reliance = reliedIds.length > 0 ? relianceFor(model, { elementIds: reliedIds }) : undefined;
  const el: IssuedArtifactElement = {
    id: rid,
    kind: ISSUED_ARTIFACT_KIND,
    version: 0,
    authoredRev: {},
    partition: GLOBAL_PARTITION,
    artifact: {
      ...c.artifact,
      sheetIds: c.artifact.sheetIds?.map(asElementId),
      elementIds: c.artifact.elementIds?.map(asElementId),
      ...(reliance ? { reliance } : {}),
    },
    schemaVersion: 1,
  };
  put(e, el, "artifact");
  e.summary.push(`Recorded PE-issued ${c.artifact.artifactType.replace(/_/g, " ")} ${c.artifact.issueNumber}: ${c.artifact.title}`);
  return done(e);
}

export function executeGraphCommand(model: ModelState, command: GraphCommand): ExecuteResult {
  return guard(() => {
    switch (command.type) {
      case "record_determination":
        return recordDetermination(model, command);
      case "supersede_determination":
        return supersedeDetermination(model, command);
      case "set_requirement_state":
        return setRequirementState(model, command);
      case "add_local_rule":
        return addLocalRule(model, command);
      case "edit_local_rule":
        return editLocalRule(model, command);
      case "delete_local_rules":
        return deleteLocalRules(model, command);
      case "set_strict_provenance":
        return setStrictProvenance(model, command);
      case "link_records":
        return linkRecords(model, command);
      case "set_record_notes":
        return setRecordNotes(model, command);
      case "attach_record_evidence":
        return attachRecordEvidence(model, command);
      case "record_issued_artifact":
        return recordIssuedArtifact(model, command);
    }
  });
}
