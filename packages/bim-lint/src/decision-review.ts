import { canonicalJson, CONTENT_DIGEST_RE, contentDigestOf, matchesContentDigest, sha256HexOf, type CameraPath, type ModelState } from "@permitzip/bim-kernel";
import { z } from "zod";
import { decisionCameraPath } from "./decision-camera";
import { LintEngine } from "./engine";
import { sharedCentre } from "./geometry/convex";
import { measureBodyPair } from "./measure-bodies";
import { activeLintRules } from "./rules";
import { SERVICE_OVERLAP_EPS_MM } from "./rules/packs/coordination";
import { DEFAULT_LINT_CONFIG, readLintConfig, type LintConfig } from "./types";

const name = z.string().trim().min(1);
const point = z.object({ x: z.number().finite(), y: z.number().finite(), z: z.number().finite() }).strict();
const identity = z.object({
  sequence: z.number().int().nonnegative(),
  commandId: name,
  actor: name,
  subjectId: name,
  obstacleId: name,
}).strict();

export type InspectClashRequest = z.infer<typeof identity> & { readonly config?: LintConfig };

/** Source and actor are provenance supplied by the caller, never an authorization or acceptance. */
export const checkDecisionSchema = identity.extend({
  modelId: name,
  revision: z.number().int().nonnegative(),
  revisionHash: z.string().regex(CONTENT_DIGEST_RE),
  checkId: z.literal("clash-hard"),
  checkVersion: z.number().int().positive(),
  inputs: z.object({
    units: z.literal("mm"),
    toleranceMm: z.number().finite().nonnegative(),
    serviceOverlapEpsilonMm: z.number().finite().nonnegative(),
  }).strict(),
  verdict: z.enum(["blocked", "clear"]),
  basis: z.enum(["clash-hard", "separated solids"]),
  // The native rule reports shared box centres. Never promote those to measured contacts.
  focus: z.object({ kind: z.literal("reconstructed"), pointMm: point }).strict(),
  findingId: name.nullable(),
  message: name,
}).strict().refine(d => d.subjectId !== d.obstacleId, "Select two distinct witnesses")
  .refine(d => d.verdict === "blocked" ? d.basis === "clash-hard" && d.findingId !== null :
    d.basis === "separated solids" && d.findingId === null, "Verdict and evidence disagree");

export type CheckDecision = z.infer<typeof checkDecisionSchema>;
export interface DecisionReview {
  readonly decision: CheckDecision;
  readonly path: CameraPath;
}

/** An ordered log pins each decision to its own model snapshot. Several checks can follow one edit. */
export const decisionLogSchema = z.array(checkDecisionSchema).min(1).superRefine((rows, ctx) => {
  for (let i = 1; i < rows.length; i++) {
    const prev = rows[i - 1]!, row = rows[i]!;
    if (row.sequence <= prev.sequence || row.modelId !== prev.modelId || row.revision < prev.revision) {
      ctx.addIssue({ code: "custom", path: [i], message: "Expected ordered decisions on one model" });
    }
  }
});

export function serializeDecisionLog(rows: readonly CheckDecision[]): string {
  return canonicalJson(decisionLogSchema.parse(rows));
}

function witnesses(engine: LintEngine, ids: Pick<CheckDecision, "subjectId" | "obstacleId">) {
  const subject = engine.localBody(ids.subjectId), obstacle = engine.localBody(ids.obstacleId);
  if (ids.subjectId === ids.obstacleId || !subject || !obstacle || !subject.pieces().length || !obstacle.pieces().length) {
    throw new Error("Inspect decision needs two distinct, resolved local solid witnesses.");
  }
  return { subject, obstacle };
}

function plan(engine: LintEngine, decision: Omit<CheckDecision, "revisionHash">): CameraPath {
  const { subject, obstacle } = witnesses(engine, decision);
  const expected = sharedCentre(subject.box, obstacle.box);
  if (canonicalJson(decision.focus.pointMm) !== canonicalJson(expected)) {
    throw new Error("The reconstructed focus does not match these witnesses.");
  }
  return decisionCameraPath({
    id: "decision-" + sha256HexOf(canonicalJson(decision)).slice(0, 24),
    focusMm: decision.focus.pointMm, subject: subject.box, obstacle: obstacle.box,
    solids: box => engine.localBodyBounds(box),
  });
}

/** Replay from a saved row only on its own revision. Planning never applies edits or reruns a different rule. */
export async function replayDecision(model: ModelState, row: CheckDecision): Promise<CameraPath> {
  const decision = checkDecisionSchema.parse(row);
  if (model.modelId !== decision.modelId || model.revision !== decision.revision || !(await matchesContentDigest(canonicalJson(model), decision.revisionHash))) {
    throw new Error("The model changed. Reopen the recorded revision or run the check again.");
  }
  const engine = new LintEngine();
  engine.build(model);
  const { revisionHash: _pin, ...checked } = decision;
  return plan(engine, checked);
}

/** Inspect one pair at the current read boundary. A missing finding alone is never evidence of clearance. */
export function prepareClashDecision(model: ModelState, request: InspectClashRequest, index?: LintEngine): () => Promise<DecisionReview> {
  const { config: given, ...source } = request;
  const ids = identity.parse(source);
  const config = given ? readLintConfig(given) : DEFAULT_LINT_CONFIG;
  const engine = index ?? new LintEngine();
  if (index && index.model !== model) throw new Error("The indexed model changed. Run the check again.");
  if (!index) engine.build(model);
  const { subject, obstacle } = witnesses(engine, ids);
  const rule = activeLintRules().find(r => r.id === "clash-hard");
  if (!rule || !engine.availability(config).some(r => r.rule === rule.id && r.available)) {
    throw new Error("The hard clash check is unavailable or disabled.");
  }
  const findings = engine.check({ ids: [ids.subjectId, ids.obstacleId], onlyRules: [rule.id], config, includeAccepted: true });
  const finding = findings.find(f => f.rule === rule.id && !f.linked?.length && f.elementIds.length === 2 &&
    f.elementIds.includes(ids.subjectId) && f.elementIds.includes(ids.obstacleId));
  if (!finding) {
    const gap = measureBodyPair(model, subject, obstacle, Infinity);
    if (gap.kind !== "gap" || !Number.isFinite(gap.gapMm) || gap.gapMm <= 0) {
      throw new Error("No hard clash was reported, but separation could not be established.");
    }
  }
  const checked: Omit<CheckDecision, "revisionHash"> = {
    ...ids, modelId: model.modelId, revision: model.revision,
    checkId: "clash-hard", checkVersion: rule.version,
    inputs: { units: "mm", toleranceMm: config.tolerance_in * 25.4, serviceOverlapEpsilonMm: SERVICE_OVERLAP_EPS_MM },
    verdict: finding ? "blocked" : "clear", basis: finding ? "clash-hard" : "separated solids",
    focus: { kind: "reconstructed", pointMm: sharedCentre(subject.box, obstacle.box) },
    findingId: finding?.id ?? null, message: finding?.message ?? "The two checked solids are separated.",
  };
  // Read all add-on geometry inside the synchronous pack scope. Only the
  // snapshot digest needs Web Crypto after the scope has been released.
  const path = plan(engine, checked);
  const snapshot = canonicalJson(model);
  return async () => {
    const decision = checkDecisionSchema.parse({ ...checked, revisionHash: await contentDigestOf(snapshot) });
    return { decision, path };
  };
}

/** Direct inspection for hosts that do not bind a synchronous pack scope. */
export async function inspectClashDecision(model: ModelState, request: InspectClashRequest): Promise<DecisionReview> {
  return prepareClashDecision(model, request)();
}
