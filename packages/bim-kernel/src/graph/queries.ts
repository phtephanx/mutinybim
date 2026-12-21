import { instancesOfChangedPartTypes } from "../elements/types";
import { jurisdictionWords, parseJurisdiction } from "../jurisdiction";
import { currentStageIdOf } from "../lifecycle/current";
import { withModelStatePacks } from "../packs/scope";
import { applyScenarioOverlayToElements, type ScenarioOverlay } from "../requirements/scenario";
import { spaceOf, spacesOfZone } from "../spaces/space-index";
import { draftElements, elementsOfKind } from "../store";
import type { BimElement, ElementId, ModelState } from "../types";
import { quantityDeltasBetween } from "../qto/delta";
import { isLocatedKind } from "./auxiliary";
import { ruleKeyOf } from "./compile";
import { localRules } from "./sources/local";
import { documentEvidenceOf, type DocumentEvidenceAnchor } from "./document-evidence";
import { allAnchors, graphStateIn, parseRequirementId, previewStateIn, requirementById, type GraphState } from "./engine";
import { anchorKeyOf, determinationWords, type AnchorRef } from "./inputs";
import { boundedAreaWords, groupedMakeupWords, makeupRole, spacesTouchedBy } from "./makeup";
import { listWords, nameOf, valueWords } from "./names";
import { isDeterminationRecord, isRequirementStateRecord, isRuleRecordElement } from "./records";
import {
  DEPENDS_ON_EMPTY,
  GRAPH_ANSWER_LIMIT,
  WHY_EMPTY,
  type DecisionImpactKind,
  type DecisionImpactOptions,
  type DecisionImpactSummary,
  type DependsOnAnswer,
  type GraphEdge,
  type GraphQueryOptions,
  type NodeRef,
  type RankedAnswer,
  type RankedItem,
  type Requirement,
  type RuleCitation,
} from "./types";

type Elements = Readonly<Record<string, BimElement>>;

/**
 * The two graph queries (contract 1.4.0, REQUIREMENTS-GRAPH §1):
 *
 *   why(model, node)        from an element (or space, requirement, rule,
 *                           determination) back through fulfilled_by,
 *                           produces and informs to the rules,
 *                           determinations and inputs that put it there
 *   dependsOn(model, target) what re-opens if the target changes: a node, a
 *                           proposed edit (removed / changed ids, with the
 *                           after-state when the caller has it) or a
 *                           scenario overlay, evaluated on the touched
 *                           neighbourhood only, never a copy of the model
 *
 * Both answers are short and ranked (product owner decision 6): at most the limit
 * (five), most consequential first (how many requirements and fulfilments
 * each item moves), then "and N more". Every item is a sentence with a named
 * cause; an empty answer says so in words.
 */

/**
 * A proposed edit: what it removes and changes, and (when the caller ran the command) the record after it.
 * `removedIds` and `changedIds` together name every id where `after` differs from the model (an
 * `ExecuteOk`'s `removedIds` and `changedIds`): the preview's indexes fork from the model's on them.
 */
export interface ProposedEdit {
  readonly removedIds?: readonly string[];
  readonly changedIds?: readonly string[];
  readonly after?: Elements;
  /** How the edit is named in causes ("Merge Offices 101–103"). */
  readonly label?: string;
}

export type DependsOnTarget = NodeRef | ScenarioOverlay | ProposedEdit;

function isNodeRef(t: DependsOnTarget): t is NodeRef {
  return "kind" in t && typeof t.kind === "string" && "id" in t && typeof t.id === "string";
}

function isOverlay(t: DependsOnTarget): t is ScenarioOverlay {
  return "scenario" in t && typeof t.scenario === "object" && t.scenario !== null;
}

function rankAndCut(items: readonly RankedItem[], limit: number, empty: string): RankedAnswer {
  const sorted = [...items].sort((a, b) => b.weight - a.weight || a.label.localeCompare(b.label));
  const shown = sorted.slice(0, Math.max(0, limit));
  return { items: shown, more: sorted.length - shown.length, ...(shown.length === 0 ? { empty } : {}) };
}

const reqNode = (r: Requirement): NodeRef => ({ kind: "requirement", id: r.id, provider: r.provider });
const ruleNode = (r: Requirement): NodeRef => ({ kind: "rule", id: r.ruleId, provider: r.provider });

function anchorRefFor(elements: Elements, id: string): AnchorRef | null {
  const el = elements[id];
  if (!el) return null;
  if (el.kind === "space") return { kind: "space", id };
  if (el.kind === "zone") return { kind: "zone", id };
  return { kind: "element", id };
}

/** The anchors whose requirements an element can reach: its space, the spaces it bounds, its own anchor, a determination's subject. */
function anchorsAround(state: GraphState, elements: Elements, id: string): AnchorRef[] {
  const el = elements[id];
  if (!el) return [];
  const out = new Map<string, AnchorRef>();
  const add = (a: AnchorRef | null) => {
    if (a) out.set(anchorKeyOf(a), a);
  };
  if (isDeterminationRecord(el)) {
    const s = el.determination.subject;
    if (s.kind === "model" || !s.id) for (const a of allAnchors(state)) add(a);
    else {
      add(anchorRefFor(elements, s.id));
      if (elements[s.id]?.kind === "zone") for (const sp of spacesOfZone(elements, s.id as ElementId)) add({ kind: "space", id: sp.id });
    }
    return [...out.values()];
  }
  if (el.kind === "space" || el.kind === "zone") add({ kind: el.kind, id });
  if (el.kind === "zone") for (const sp of spacesOfZone(elements, el.id)) add({ kind: "space", id: sp.id });
  if (isLocatedKind(el)) {
    const s = spaceOf(elements, el.id);
    if (s) add({ kind: "space", id: s.id });
  }
  for (const s of spacesTouchedBy(elements, el)) add({ kind: "space", id: s });
  if (state.compiled.elementByClass.size > 0 && el.kind !== "space" && el.kind !== "zone") add({ kind: "element", id });
  return [...out.values()];
}

function anchorName(elements: Elements, r: Requirement): string {
  return r.anchor.id === null ? "the model" : nameOf(elements[r.anchor.id], r.anchor.id);
}

function hasCanonicalRule(state: GraphState, node: NodeRef): boolean {
  if (node.provider) return state.compiled.rules.has(ruleKeyOf(node.provider, node.id));
  for (const compiled of state.compiled.rules.values()) {
    if (compiled.rule.ruleId === node.id) return true;
  }
  return false;
}

/**
 * A rule named by its record's element id ("rule:firm.exits", as a model read
 * lists it) is the rule node of its rule id when no canonical rule already
 * carries that id: requirements name the rule id.
 */
function asRuleNode(state: GraphState, elements: Elements, node: NodeRef): NodeRef {
  if (node.kind !== "rule" || hasCanonicalRule(state, node)) return node;
  const el = elements[node.id];
  if (!isRuleRecordElement(el)) return node;
  if (node.provider && el.rule.provider !== node.provider) return node;
  return { kind: "rule", id: el.rule.ruleId, provider: el.rule.provider };
}

// ── why ────────────────────────────────────────────────────────────────────

/** Keep the local adoption and amendment with the citation. A shared section
 * number alone cannot distinguish two versions of the same provision. */
function manualCitationLabel(citation: RuleCitation): string {
  const { instrument, edition, section, adoptedAs, amendment } = citation;
  const place = parseJurisdiction(citation.jurisdictionId);
  const details = [
    place ? jurisdictionWords(place) : citation.jurisdiction,
    adoptedAs,
    amendment && `amendment ${amendment.id} version ${amendment.version}`,
  ].filter(Boolean).join(", ");
  const provision = [instrument, edition, section].filter(Boolean).join(" ");
  return details ? `${provision} (${details})` : provision;
}

/** Why a node is in the model: the requirements it fulfils, the rules that produced them, the determinations and inputs they were decided from. */
export function why(model: ModelState, asked: NodeRef, options: GraphQueryOptions = {}): RankedAnswer {
  const limit = options.limit ?? GRAPH_ANSWER_LIMIT;
  return withModelStatePacks(model, () => {
    const state = graphStateIn(model);
    const elements = model.elements;
    // A rule's record asked about as an element is asked about as the rule.
    const askedEl = asked.kind === "element" ? elements[asked.id] : undefined;
    const node = isRuleRecordElement(askedEl)
      ? { kind: "rule" as const, id: askedEl.rule.ruleId, provider: askedEl.rule.provider }
      : asRuleNode(state, elements, asked);
    const items = new Map<string, RankedItem>();
    const put = (key: string, item: RankedItem) => {
      const prior = items.get(key);
      if (!prior) items.set(key, item);
      else items.set(key, { ...prior, weight: Math.max(prior.weight, item.weight), edges: [...(prior.edges ?? []), ...(item.edges ?? [])] });
    };
    const explain = (r: Requirement, target: NodeRef | null) => {
      const where = anchorName(elements, r);
      const edges: GraphEdge[] = [{ from: ruleNode(r), to: reqNode(r), kind: "produces", cause: r.cause }];
      if (target) edges.push({ from: reqNode(r), to: target, kind: "fulfilled_by", cause: r.fulfilment.summary ?? `${nameOf(elements[target.id], target.id)} counts toward it` });
      put(`req:${r.id}`, {
        node: reqNode(r),
        label: `${r.title} in ${where}`,
        cause: `${r.fulfilment.summary ? `${r.fulfilment.summary}; ` : ""}needs ${valueWords(r.value, r.unit)}${r.status !== "proposed" ? ` (${r.status})` : ""}`,
        weight: 1 + r.fulfilment.elementIds.length,
        edges,
      });
      put(`rule:${r.provider}:${r.ruleId}`, {
        node: ruleNode(r),
        label: `${r.citation.instrument} ${r.citation.section}: ${r.title}`.trim(),
        cause: `the ${state.compiled.sources.find((s) => s.id === r.provider)?.label ?? r.provider} rule that produces it for ${where}`,
        weight: Math.max(1, state.reachOfRule(ruleKeyOf(r.provider, r.ruleId))),
      });
      const ev = state.evaluation(anchorKeyOf({ kind: r.anchor.kind, id: r.anchor.id }), ruleKeyOf(r.provider, r.ruleId));
      for (const d of ev?.determinations ?? []) {
        put(`det:${d.id}`, {
          node: { kind: "determination", id: d.id },
          label: determinationWords(elements, d),
          cause: `${r.title} applies because of it`,
          weight: Math.max(1, state.readersOf(d.id)),
          edges: [
            { from: { kind: "determination", id: d.id }, to: ruleNode(r), kind: "informs", cause: determinationWords(elements, d) },
            ...d.determination.inputs.map((i): GraphEdge => ({ from: { kind: "determination", id: d.id }, to: { kind: "input", id: i.elementId ? `${i.elementId}|${i.key}` : i.key }, kind: "decided_from", cause: `decided from ${i.key.replace(/[._]/g, " ")}${i.value !== undefined ? ` = ${valueWords(i.value, i.unit)}` : ""}` })),
          ],
        });
      }
      if (r.anchor.id && r.anchor.kind !== "element") {
        put(`anchor:${r.anchor.id}`, {
          node: { kind: r.anchor.kind === "space" ? "space" : r.anchor.kind, id: r.anchor.id },
          label: where,
          cause: `${r.title} is anchored to ${where}`,
          weight: state.requirementsAt({ kind: r.anchor.kind, id: r.anchor.id }).length,
          edges: [{ from: { kind: r.anchor.kind, id: r.anchor.id }, to: reqNode(r), kind: "anchors", cause: `${where} carries it` }],
        });
      }
    };

    switch (node.kind) {
      case "requirement": {
        const r = requirementById(model, node.id);
        if (r) explain(r, null);
        break;
      }
      case "rule": {
        for (const a of allAnchors(state)) for (const r of state.requirementsAt(a)) if (r.ruleId === node.id && (!node.provider || r.provider === node.provider)) explain(r, null);
        break;
      }
      case "determination": {
        const d = elements[node.id];
        if (!isDeterminationRecord(d)) break;
        for (const i of d.determination.inputs) {
          const id = i.elementId ? `${i.elementId}|${i.key}` : i.key;
          put(`input:${id}`, { node: { kind: "input", id }, label: `${i.elementId ? `${nameOf(elements[i.elementId], i.elementId)} ` : ""}${i.key.replace(/[._]/g, " ")}${i.value !== undefined ? ` = ${valueWords(i.value, i.unit)}` : ""}`, cause: `${determinationWords(elements, d)} was decided from it`, weight: 1, edges: [{ from: { kind: "determination", id: d.id }, to: { kind: "input", id }, kind: "decided_from", cause: d.determination.reasoning }] });
        }
        const old = d.determination.supersedes;
        const prev = old ? elements[old] : undefined;
        if (old) put(`det:${old}`, { node: { kind: "determination", id: old }, label: isDeterminationRecord(prev) ? determinationWords(elements, prev) : old, cause: "it replaces this earlier determination", weight: 1, edges: [{ from: { kind: "determination", id: d.id }, to: { kind: "determination", id: old }, kind: "supersedes", cause: d.determination.reasoning }] });
        break;
      }
      default: {
        const el = elements[node.id];
        if (!el) break;
        // documents.addCodeReference anchors a manual citation without producing
        // a requirement. Keep it distinct from a fulfilled or verified obligation.
        for (const rule of localRules(elements)) {
          if (!rule.manual || rule.produces.length || rule.verification.status === "invalidated") continue;
          if (!rule.appliesAt?.anchors?.some((a) => a.id === el.id && (a.kind === "element" || a.kind === el.kind))) continue;
          const stages = rule.appliesAt.stages;
          if (stages?.length) {
            const stage = currentStageIdOf(elements);
            if (stage === null || !stages.includes(stage)) continue;
          }
          put(`rule:${rule.provider}:${rule.ruleId}`, {
            node: { kind: "rule", id: rule.ruleId, provider: rule.provider },
            label: `${manualCitationLabel(rule.citation)}: ${rule.title}`,
            cause: `The project record marks this manual reference ${rule.verification.status}. This query does not verify the edition or assess compliance.`,
            // A citation moves no requirements. Keep their actionable ids ahead of it.
            weight: 0,
          });
        }
        if (el.kind === "space" || el.kind === "zone") {
          for (const r of state.requirementsAt({ kind: el.kind, id: el.id })) explain(r, null);
          break;
        }
        const target: NodeRef = { kind: "element", id: el.id };
        for (const a of anchorsAround(state, elements, el.id)) for (const r of state.requirementsAt(a)) if (r.fulfilment.elementIds.includes(el.id)) explain(r, target);
        // Model-wide requirements reach an element it counts toward, or whose rule names one of its classes. One that names no class is about the model, not this element.
        let classes: ReadonlySet<string> | null = null;
        for (const r of state.requirementsAt({ kind: "model", id: null })) {
          if (r.fulfilment.elementIds.includes(el.id)) {
            explain(r, target);
            continue;
          }
          const named = state.compiled.rules.get(ruleKeyOf(r.provider, r.ruleId))?.rule.applies.classes;
          if (!named || named.length === 0) continue;
          classes ??= new Set(state.aux.classesWithAncestors(el.id));
          if (named.some((c) => classes?.has(c))) explain(r, null);
        }
      }
    }
    return rankAndCut([...items.values()], limit, WHY_EMPTY);
  });
}

// ── dependsOn ──────────────────────────────────────────────────────────────

interface Moved {
  readonly r: Requirement;
  readonly after: Requirement | null;
  readonly cause: string;
  readonly fulfilmentMoved: boolean;
}

function same(a: Requirement, b: Requirement): boolean {
  return a.value === b.value && a.status === b.status && a.standing === b.standing && a.fulfilment.state === b.fulfilment.state && a.fulfilment.delivered === b.fulfilment.delivered && a.problem === b.problem;
}

function outcome(before: Requirement | null, after: Requirement | null): string {
  if (before && !after) return "no longer applies";
  if (!before && after) return `now applies (${valueWords(after.value, after.unit)})`;
  if (!before || !after) return "re-opens";
  if (before.value !== after.value) return `${valueWords(before.value, before.unit)} → ${valueWords(after.value, after.unit)}`;
  if (before.fulfilment.state !== after.fulfilment.state) return `now ${after.fulfilment.state.replace(/_/g, " ")}${after.fulfilment.summary ? ` (${after.fulfilment.summary})` : ""}`;
  if (before.problem !== after.problem && after.problem) return after.problem;
  return "re-opens";
}

/** What one changed id did, from where the requirement stands. */
function changeWords(before: Elements, after: Elements | null, id: string, label: string | undefined): string {
  const b = before[id];
  const a = after ? after[id] : undefined;
  const el = a ?? b;
  if (!el) return label ?? `${id} changed`;
  if (isDeterminationRecord(el)) {
    if (!b) return `${determinationWords(after ?? before, el)} recorded`;
    if (after && !a) return `${determinationWords(before, el)} removed`;
    return a && isDeterminationRecord(a) ? `now ${determinationWords(after ?? before, a)}` : `${determinationWords(before, el)} may change`;
  }
  const name = nameOf(el);
  if (after === null) return label ?? `if ${name} changes`;
  if (!a) return `${name} removed`;
  if (!b) return `${name} added`;
  return label ?? `${name} changed`;
}

function analyse(model: ModelState, state: GraphState, ids: readonly string[], after: Elements | null, label: string | undefined, limit: number): DependsOnAnswer {
  const before = model.elements;
  const preview = after ? previewStateIn({ ...model, elements: after }, state, ids) : null;
  const anchors = new Map<string, AnchorRef>();
  for (const id of ids) {
    for (const a of anchorsAround(state, before, id)) anchors.set(anchorKeyOf(a), a);
    if (after && preview) for (const a of anchorsAround(preview, after, id)) anchors.set(anchorKeyOf(a), a);
  }
  // Room makeup: which spaces each changed wall, opening, ceiling or obstruction belongs to.
  const makeup = new Map<string, { role: "ceiling" | "room"; changes: { before: BimElement | undefined; after: BimElement | undefined }[] }>();
  for (const id of ids) {
    const b = before[id];
    const a = after ? after[id] : undefined;
    const role = makeupRole(a ?? b);
    if (!role) continue;
    const spaces = new Set([...(b ? spacesTouchedBy(before, b) : []), ...(a && after ? spacesTouchedBy(after, a) : [])]);
    for (const s of spaces) {
      const entry = makeup.get(s) ?? { role: role === "ceiling" ? "ceiling" : "room", changes: [] };
      if (role !== "ceiling") entry.role = "room";
      entry.changes.push({ before: b, after: after ? a : b });
      makeup.set(s, entry);
      anchors.set(anchorKeyOf({ kind: "space", id: s }), { kind: "space", id: s });
    }
  }
  const idSet = new Set(ids);
  const moved: Moved[] = [];
  for (const a of anchors.values()) {
    const inBefore = a.id === null || before[a.id] !== undefined;
    const inAfter = !after || a.id === null || after[a.id] !== undefined;
    const was = inBefore ? state.requirementsAt(a) : [];
    const now = preview && inAfter ? preview.requirementsAt(a) : null;
    const nowById = new Map((now ?? []).map((r) => [r.id, r]));
    const spaceMakeup = a.kind === "space" && a.id ? makeup.get(a.id) : undefined;
    const spaceLabel = a.id ? nameOf(before[a.id] ?? (after ? after[a.id] : undefined), a.id) : "the model";
    const seen = new Set<string>();
    for (const r of was) {
      seen.add(r.id);
      const next = now ? (nowById.get(r.id) ?? null) : r;
      const readsHit = r.reads.find((x) => idSet.has(x));
      const ceilingReader = state.compiled.rules.get(ruleKeyOf(r.provider, r.ruleId))?.readsCeiling ?? false;
      const byMakeup = spaceMakeup && (spaceMakeup.role === "room" || ceilingReader);
      const changed = now ? next === null || !same(r, next) : readsHit !== undefined;
      if (!byMakeup && !changed) continue;
      const makeupWords = byMakeup && spaceMakeup ? ((after && a.id ? boundedAreaWords(before, after, a.id, spaceMakeup.changes) : null) ?? groupedMakeupWords(spaceMakeup.changes, spaceLabel)) : null;
      const cause = makeupWords !== null ? (after ? makeupWords : `if ${makeupWords.replace(/ changed(;|$)/g, " changes$1")}`) : changeWords(before, after, readsHit ?? ids[0] ?? "", label);
      const fulfilmentMoved = r.fulfilment.elementIds.length > 0 || (next !== null && next.fulfilment.state !== r.fulfilment.state);
      moved.push({ r, after: next, cause: now ? `${cause}: ${outcome(r, next)}` : cause, fulfilmentMoved });
    }
    for (const r of now ?? []) {
      if (seen.has(r.id)) continue;
      const cause = spaceMakeup ? groupedMakeupWords(spaceMakeup.changes, spaceLabel) : changeWords(before, after, ids.find((x) => r.reads.includes(x)) ?? ids[0] ?? "", label);
      moved.push({ r, after: r, cause: `${cause}: ${outcome(null, r)}`, fulfilmentMoved: r.fulfilment.elementIds.length > 0 });
    }
  }
  // One item per requirement key: "Exit count in Office 101, Office 102 and Office 103".
  const groups = new Map<string, Moved[]>();
  for (const m of moved) {
    const list = groups.get(m.r.key);
    if (list) list.push(m);
    else groups.set(m.r.key, [m]);
  }
  const elementsForNames = after ?? before;
  const items: RankedItem[] = [];
  for (const [, list] of groups) {
    const first = list[0];
    if (!first) continue;
    const names = list.map((m) => (m.r.anchor.id === null ? "the model" : nameOf(before[m.r.anchor.id] ?? elementsForNames[m.r.anchor.id], m.r.anchor.id)));
    const where = listWords([...new Set(names)].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })));
    const causes = [...new Set(list.map((m) => m.cause))];
    items.push({
      node: reqNode(first.r),
      label: `${first.r.title} in ${where}`,
      cause: causes.length <= 2 ? causes.join("; ") : `${causes.slice(0, 2).join("; ")}; and ${causes.length - 2} more`,
      weight: list.length + list.filter((m) => m.fulfilmentMoved).length,
      edges: list.map((m): GraphEdge => ({ from: m.r.anchor.id ? { kind: m.r.anchor.kind, id: m.r.anchor.id } : { kind: "input", id: "model" }, to: reqNode(m.r), kind: "anchors", cause: m.cause })),
    });
  }
  const quantityDeltas = after ? quantityDeltasBetween(before, after, ids) : [];
  return { ...rankAndCut(items, limit, DEPENDS_ON_EMPTY), quantityDeltas };
}

function overlayAfter(elements: Elements, overlay: ScenarioOverlay): { readonly after: Elements; readonly ids: string[] } {
  const { afterElements, changedIds, skippedIds } = applyScenarioOverlayToElements(elements, overlay);
  for (const id of skippedIds) {
    console.error(`[bim-kernel/graph] scenario ${overlay.scenario.id} overrides ${id}, which isn't in the model; that override is skipped`);
  }
  return { after: afterElements, ids: [...changedIds] };
}

/** What re-opens if the target changes, ranked, with each cause named, plus the quantity deltas of a proposed edit. */
export function dependsOn(model: ModelState, target: DependsOnTarget, options: GraphQueryOptions = {}): DependsOnAnswer {
  const limit = options.limit ?? GRAPH_ANSWER_LIMIT;
  return withModelStatePacks(model, () => {
    const state = graphStateIn(model);
    if (isOverlay(target)) {
      const { after, ids } = overlayAfter(model.elements, target);
      return analyse(model, state, ids, after, target.scenario.label, limit);
    }
    if (isNodeRef(target)) {
      if (target.kind === "requirement" || target.kind === "rule") {
        // What a requirement or rule moves: its fulfilments, listed by why's walk the other way.
        const rule = asRuleNode(state, model.elements, target);
        const reqs = target.kind === "requirement" ? [requirementById(model, target.id)].filter((r): r is Requirement => r !== null) : allAnchors(state).flatMap((a) => state.requirementsAt(a)).filter((r) => r.ruleId === rule.id && (!rule.provider || r.provider === rule.provider));
        const items: RankedItem[] = reqs.map((r) => ({ node: reqNode(r), label: `${r.title} in ${anchorName(model.elements, r)}`, cause: r.fulfilment.summary ?? r.cause, weight: 1 + r.fulfilment.elementIds.length }));
        return { ...rankAndCut(items, limit, DEPENDS_ON_EMPTY), quantityDeltas: [] };
      }
      const id = target.kind === "input" ? (target.id.split("|")[0] ?? target.id) : target.id;
      return analyse(model, state, [id], null, undefined, limit);
    }
    const removed = target.removedIds ?? [];
    const changed = target.changedIds ?? [];
    let after = target.after ?? null;
    if (!after && removed.length > 0) {
      const draft = draftElements(model.elements);
      for (const id of removed) delete draft[id];
      after = draft;
    }
    return analyse(model, state, [...new Set([...removed, ...changed])], after, target.label, limit);
  });
}

// ── Shared part types ──────────────────────────────────────────────────────

/**
 * The placed parts an edit reaches through their shared type: for each of
 * `ids` that was a part type in `before` and that the edit changed (or
 * removed) in `after`, every part of that type in `before`. A type's values
 * are each of its parts' values, so a decision on any of those parts governs
 * the type edit too (#275). Re-saving a type unchanged reaches none.
 */
export function partsOfChangedTypes(before: ModelState, after: ModelState, ids: readonly string[]): string[] {
  return instancesOfChangedPartTypes(before.elements, after.elements, ids).map((part) => part.id);
}

// ── decisionImpactsFor ─────────────────────────────────────────────────────

export const DEFAULT_DECISION_IMPACT_LIMIT = 50;

const IMPACT_KIND_ORDER: Readonly<Record<DecisionImpactKind, number>> = {
  determination: 0,
  requirement_state: 1,
  rule: 2,
};

function shortTitle(text: string): string {
  const clean = text.trim().replace(/\s+/g, " ");
  return clean.length <= 160 ? clean : `${clean.slice(0, 159)}…`;
}

/**
 * Finds active determinations, local rules, and requirement review records
 * anchored to or referencing any touched/deleted element ids. Returns concise
 * low-token title-only summaries (`privateNote` is omitted by default unless
 * `options.includePrivateNotes === true`).
 */
export function decisionImpactsFor(model: ModelState, elementIds: readonly string[], options: DecisionImpactOptions = {}): DecisionImpactSummary[] {
  const includeModelWide = options.includeModelWide === true;
  const includePrivateNotes = options.includePrivateNotes === true;
  const limit = Math.max(0, options.limit ?? DEFAULT_DECISION_IMPACT_LIMIT);
  if (limit === 0 || (elementIds.length === 0 && !includeModelWide)) return [];

  const elements = model.elements;
  const directIds = new Set(elementIds);
  const relatedAnchors = new Set<string>(elementIds);

  for (const id of directIds) {
    const el = elements[id];
    if (!el) continue;
    if ("systemId" in el && typeof el.systemId === "string" && el.systemId) {
      relatedAnchors.add(el.systemId);
    }
    if (el.kind === "part") {
      for (const ref of Object.values(el.links ?? {})) {
        const target = elements[ref.elementId];
        if (target && "systemId" in target && typeof target.systemId === "string" && target.systemId) {
          relatedAnchors.add(target.systemId);
        }
      }
      for (const linkId of Object.values(el.served ?? {})) {
        const link = elements[linkId];
        if (link?.kind === "service_link") {
          const svc = link.adapter ?? link.trade;
          if (svc) relatedAnchors.add(svc);
          if (link.source.elementId) relatedAnchors.add(link.source.elementId);
        }
      }
    }
    if (isLocatedKind(el)) {
      const sp = spaceOf(elements, el.id);
      if (sp) relatedAnchors.add(sp.id);
    }
    for (const spId of spacesTouchedBy(elements, el)) relatedAnchors.add(spId);
    if (el.kind === "space") {
      for (const z of elementsOfKind(elements, "zone")) {
        if (z.spaceIds.includes(el.id)) relatedAnchors.add(z.id);
      }
    }
  }

  // Collect determinations superseded by another determination record so they are excluded as inactive.
  const allDets = elementsOfKind(elements, "determination").filter(isDeterminationRecord);
  const supersededIds = new Set<string>();
  for (const d of allDets) {
    if (d.determination.supersedes) supersededIds.add(d.determination.supersedes);
  }

  interface RankedImpact {
    readonly direct: boolean;
    readonly summary: DecisionImpactSummary;
  }

  const hits = new Map<string, RankedImpact>();
  const addHit = (direct: boolean, summary: DecisionImpactSummary): void => {
    const prev = hits.get(summary.id);
    if (!prev || (direct && !prev.direct)) hits.set(summary.id, { direct, summary });
  };

  for (const d of allDets) {
    const body = d.determination;
    if (body.status === "superseded" || supersededIds.has(d.id) || pendingDocumentEvidence(body)) continue;
    const subjectId = body.subject.kind === "model" || !body.subject.id ? "model" : body.subject.id;
    const directSubject = subjectId !== "model" && directIds.has(subjectId);
    const directInput = body.inputs.some((inp) => inp.elementId !== undefined && directIds.has(inp.elementId));
    const relatedSubject = subjectId !== "model" && relatedAnchors.has(subjectId);
    const modelWideHit = includeModelWide && subjectId === "model";
    if (!directSubject && !directInput && !relatedSubject && !modelWideHit) continue;
    addHit(directSubject || directInput, {
      id: d.id,
      kind: "determination",
      subjectId,
      key: body.key,
      value: body.value,
      ...(body.unit ? { unit: body.unit } : {}),
      ...(body.edition ? { edition: body.edition } : {}),
      title: shortTitle(body.title?.trim() || determinationWords(elements, d)),
      status: body.status,
      ...(body.publicNote ? { publicNote: body.publicNote } : {}),
      ...(includePrivateNotes && body.privateNote ? { privateNote: body.privateNote } : {}),
    });
  }

  for (const r of elementsOfKind(elements, "rule")) {
    if (!isRuleRecordElement(r)) continue;
    const rule = r.rule;
    if (rule.verification.status === "invalidated") continue;
    const anchors = rule.appliesAt?.anchors ?? [];
    let matchedSubject: string | null = null;
    let direct = false;
    for (const a of anchors) {
      if (a.id !== null && directIds.has(a.id)) {
        matchedSubject = a.id;
        direct = true;
        break;
      }
      if (a.id !== null && relatedAnchors.has(a.id) && matchedSubject === null) {
        matchedSubject = a.id;
      } else if (a.id === null && includeModelWide && matchedSubject === null) {
        matchedSubject = "model";
      }
    }
    if (matchedSubject === null) continue;
    const citationPrefix = `${rule.citation.instrument} ${rule.citation.section}`.trim();
    const title = citationPrefix ? `${citationPrefix}: ${rule.title}` : rule.title;
    addHit(direct, {
      id: r.id,
      kind: "rule",
      subjectId: matchedSubject,
      key: rule.ruleId,
      title: shortTitle(title),
      status: rule.verification.status,
      ...(rule.publicNote ? { publicNote: rule.publicNote } : {}),
      ...(includePrivateNotes && rule.privateNote ? { privateNote: rule.privateNote } : {}),
    });
  }

  for (const s of elementsOfKind(elements, "requirement_state")) {
    if (!isRequirementStateRecord(s)) continue;
    const parsed = parseRequirementId(s.state.requirementId);
    const anchorId = parsed?.anchorId ?? null;
    const subjectId = anchorId ?? "model";
    const direct = anchorId !== null && directIds.has(anchorId);
    const related = anchorId !== null && relatedAnchors.has(anchorId);
    const modelWideHit = includeModelWide && anchorId === null;
    if (!direct && !related && !modelWideHit) continue;
    const key = parsed?.key ?? s.state.requirementId;
    const title = s.state.reason ? `${key}: ${s.state.reason}` : key;
    addHit(direct, {
      id: s.id,
      kind: "requirement_state",
      subjectId,
      key,
      title: shortTitle(title),
      status: s.state.status,
      ...(s.state.publicNote ? { publicNote: s.state.publicNote } : {}),
      ...(includePrivateNotes && s.state.privateNote ? { privateNote: s.state.privateNote } : {}),
    });
  }

  const ordered = [...hits.values()]
    .sort((a, b) => {
      if (a.direct !== b.direct) return a.direct ? -1 : 1;
      const kd = IMPACT_KIND_ORDER[a.summary.kind] - IMPACT_KIND_ORDER[b.summary.kind];
      if (kd !== 0) return kd;
      return (
        a.summary.subjectId.localeCompare(b.summary.subjectId) ||
        a.summary.key.localeCompare(b.summary.key) ||
        a.summary.id.localeCompare(b.summary.id)
      );
    })
    .slice(0, limit);

  return ordered.map((x) => x.summary);
}

/**
 * Advisory Storybook change-note determination key auto-recorded when a script
 * supplies a `publicNote` without recording a full governing engineering decision.
 * Visible in the Storybook and knowledge graph, without locking subsequent edits.
 */
export const STORYBOOK_CHANGE_NOTE_KEY = "script.change_note";

/** Hard ceiling for progressive Storybook pagination so responses remain token-bounded. */
export const MAX_STORYBOOK_LIMIT = 25;

function pendingDocumentEvidence(body: { readonly status: string; readonly inputs?: readonly { readonly evidence?: unknown }[] }): boolean {
  return body.status === "draft" && Boolean(body.inputs?.some((input) => documentEvidenceOf(input.evidence)?.reading === "ocr_pending"));
}

/** Storybook chapter entry. Omits `privateNote` by default (fail-closed) unless `includePrivateNotes: true` is passed. */
export interface StorybookEntry {
  readonly id: string;
  readonly subjectId: string;
  readonly key: string;
  readonly title: string;
  readonly value: string;
  readonly status: string;
  readonly decidedBy: string;
  readonly decidedAt: string;
  readonly hasPublicNote: boolean;
  readonly publicNote?: string;
  readonly privateNote?: string;
  readonly supersedes?: string;
  readonly supersededBy?: string;
  readonly evidence?: readonly { readonly inputKey: string; readonly value?: string; readonly anchor: DocumentEvidenceAnchor }[];
  readonly evidenceCount?: number;
}

export interface StorybookIndexOptions {
  /** Filter to determinations scoped to this subject (`"model"` or an element/system/space/zone id). */
  readonly subjectId?: string;
  /** Filter to determinations impacting any of these element/system/space/zone ids. */
  readonly elementIds?: readonly string[];
  /** Filter to determinations with this exact key or key prefix (e.g. `"code_of_record."`). */
  readonly key?: string;
  /** Include superseded determinations (default `false` so active chapters stay compact). */
  readonly includeSuperseded?: boolean;
  /** Include clipped `publicNote` text on each entry (default `true`; set `false` for ultra-compact table-of-contents). */
  readonly includePublicNotes?: boolean;
  /** Host-controlled opt-in to include clipped org/team-scoped `privateNote` text on each entry (default `false`, fail-closed). */
  readonly includePrivateNotes?: boolean;
  /** Show up to four exact project-visible locators on each chapter. */
  readonly includeEvidence?: boolean;
  /** Unresolved OCR claims only, as an explicit review queue. */
  readonly pendingEvidenceOnly?: boolean;
  /** Max entries to return (default `8`, hard ceiling `25`). */
  readonly limit?: number;
}

export interface StorybookIndex {
  readonly strictProvenance: boolean;
  readonly activeCount: number;
  readonly supersededCount: number;
  readonly total: number;
  readonly returned: number;
  readonly more: number;
  readonly entries: readonly StorybookEntry[];
}

function clipText(raw: string, maxChars: number): string {
  const clean = raw.replace(/\s+/g, " ").trim();
  return clean.length <= maxChars ? clean : `${clean.slice(0, maxChars - 1)}…`;
}

/**
 * Progressive, token-bounded view of the model's Provenance Storybook.
 * Omits `privateNote` fields by default (fail-closed) unless `options.includePrivateNotes === true`,
 * and caps returned chapters (`limit <= 25`) so large projects expose a compact index first and let
 * callers drill down by `subjectId`, `elementIds`, or `key`.
 */
export function storybookIndex(model: ModelState, options: StorybookIndexOptions = {}): StorybookIndex {
  const elements = model.elements;
  const allDets = elementsOfKind(elements, "determination").filter(isDeterminationRecord);
  const supersededByMap = new Map<string, string>();
  for (const d of allDets) {
    if (d.determination.supersedes) supersededByMap.set(d.determination.supersedes, d.id);
  }

  let activeCount = 0;
  let supersededCount = 0;
  for (const d of allDets) {
    const isSup = d.determination.status === "superseded" || supersededByMap.has(d.id);
    if (isSup) supersededCount += 1;
    else if (!pendingDocumentEvidence(d.determination)) activeCount += 1;
  }

  // Optional elementIds expansion via `decisionImpactsFor` (matches direct + system/space/zone anchors).
  let matchedByElements: ReadonlySet<string> | null = null;
  if (options.elementIds && options.elementIds.length > 0) {
    const impacts = decisionImpactsFor(model, options.elementIds, { includeModelWide: false, limit: Number.POSITIVE_INFINITY });
    matchedByElements = new Set(impacts.filter((i) => i.kind === "determination").map((i) => i.id));
  }

  const includeSuperseded = options.includeSuperseded ?? false;
  const includePublicNotes = options.includePublicNotes ?? true;
  const includePrivateNotes = options.includePrivateNotes === true;
  const limit = Math.max(1, Math.min(options.limit ?? 8, MAX_STORYBOOK_LIMIT));

  const filtered: StorybookEntry[] = [];
  for (const d of allDets) {
    const body = d.determination;
    const supBy = supersededByMap.get(d.id);
    const isSup = body.status === "superseded" || supBy !== undefined;
    if (!includeSuperseded && isSup) continue;

    const subjectId = body.subject.kind === "model" || !body.subject.id ? "model" : body.subject.id;
    if (options.subjectId !== undefined && subjectId !== options.subjectId) continue;
    if (matchedByElements !== null && !matchedByElements.has(d.id) && !options.elementIds?.includes(subjectId)) continue;
    if (options.key !== undefined && body.key !== options.key && !body.key.startsWith(options.key)) continue;

    const evidence = options.includeEvidence || options.pendingEvidenceOnly ? (body.inputs ?? []).flatMap((input) => {
      const anchor = documentEvidenceOf(input.evidence);
      return anchor && (!options.pendingEvidenceOnly || anchor.reading === "ocr_pending")
        ? [{ inputKey: input.key, anchor, ...(input.value !== undefined ? { value: clipText(valueWords(input.value, input.unit), 96) } : {}) }] : [];
    }) : [];
    if (options.pendingEvidenceOnly && (isSup || !pendingDocumentEvidence(body))) continue;

    const cleanNote = body.publicNote?.trim();
    const cleanPrivateNote = body.privateNote?.trim();
    filtered.push({
      id: d.id,
      subjectId,
      key: body.key,
      title: shortTitle(body.title?.trim() || determinationWords(elements, d)),
      value: clipText(valueWords(body.value, body.unit), 96),
      status: isSup ? "superseded" : body.status,
      decidedBy: body.decidedBy,
      decidedAt: body.decidedAt ?? "",
      hasPublicNote: Boolean(cleanNote),
      ...(includePublicNotes && cleanNote ? { publicNote: clipText(cleanNote, 200) } : {}),
      ...(includePrivateNotes && cleanPrivateNote ? { privateNote: clipText(cleanPrivateNote, 200) } : {}),
      ...(body.supersedes ? { supersedes: body.supersedes } : {}),
      ...(supBy ? { supersededBy: supBy } : {}),
      ...(evidence.length ? { evidence: evidence.slice(0, 4), evidenceCount: evidence.length } : {}),
    });
  }

  // Deterministic priority: active before superseded, engineering decisions before advisory change notes,
  // model-wide basis before element-specific, then subject/key/id.
  filtered.sort((a, b) => {
    const aSup = a.status === "superseded" ? 1 : 0;
    const bSup = b.status === "superseded" ? 1 : 0;
    if (aSup !== bSup) return aSup - bSup;
    const aNote = a.key === STORYBOOK_CHANGE_NOTE_KEY ? 1 : 0;
    const bNote = b.key === STORYBOOK_CHANGE_NOTE_KEY ? 1 : 0;
    if (aNote !== bNote) return aNote - bNote;
    const aModel = a.subjectId === "model" ? 0 : 1;
    const bModel = b.subjectId === "model" ? 0 : 1;
    if (aModel !== bModel) return aModel - bModel;
    return a.subjectId.localeCompare(b.subjectId) || a.key.localeCompare(b.key) || a.id.localeCompare(b.id);
  });

  const shown = filtered.slice(0, limit);
  return {
    strictProvenance: model.settings.strictProvenance === true,
    activeCount,
    supersededCount,
    total: filtered.length,
    returned: shown.length,
    more: Math.max(0, filtered.length - shown.length),
    entries: shown,
  };
}
