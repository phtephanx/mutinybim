import { compareSheetNumbers } from "../drawing/set-order";
import type { Question } from "../questions/types";
import { disciplineCovers } from "../disciplines/registry";
import { elementsOfKind, elementValues } from "../store";
import { divergencesIn, submittalsIn } from "../submittals/records";
import type { DivergenceElement, SubmittalElement } from "../submittals/types";
import type { BimElement, Level, ModelState, Sheet, Vec2, ViewElement } from "../types";
import { anchorOfRequirementId } from "./engine";
import { drawingRefsOfRecord } from "./record-bedrock";
import { isDeterminationRecord, isRequirementStateRecord } from "./records";
import type { DeterminationBody } from "./types";

/**
 * Bidirectional traceability between model elements, drawing sheets, and
 * construction-administration / Storybook records (RFIs/questions, vendor
 * submittals, approved product divergences, and engineering determinations).
 *
 * Pure, read-only kernel queries shared by:
 * - Project Hub (`RFIs & Submittals`, `Storybook & Decisions`) -> jump to Sheet or Focus in 3D
 * - Drawing Sheets (`DrawingCanvas` coordination strip) -> jump back to the linked RFI/Submittal/Decision
 * - `previewEdit` / `bim_run_script` -> warn humans and agents when an edit or delete touches
 *   or orphans an anchored RFI, Submittal, or Divergence.
 */

export type SheetMatchReason = "linked_detail" | "viewport_plan" | "viewport_3d" | "viewport_section" | "direct_anchor";

export interface SheetElementMatch {
  readonly sheetId: string;
  readonly sheetNumber: string;
  readonly sheetTitle: string;
  readonly viewIds: readonly string[];
  readonly matchedElementIds: readonly string[];
  readonly reasons: readonly SheetMatchReason[];
}

export interface SheetCoordinationItem {
  readonly id: string;
  readonly kind: "question" | "submittal" | "divergence" | "determination";
  readonly numberOrTitle: string;
  readonly summary: string;
  readonly status: string;
  readonly hubSection: "coordination" | "storybook";
  readonly elementIds: readonly string[];
  readonly orphanedElementIds: readonly string[];
}

export interface SheetCoordinationLinks {
  readonly sheetId: string;
  readonly sheetNumber: string;
  readonly sheetTitle: string;
  readonly questions: readonly SheetCoordinationItem[];
  readonly submittals: readonly SheetCoordinationItem[];
  readonly divergences: readonly SheetCoordinationItem[];
  readonly determinations: readonly SheetCoordinationItem[];
  readonly total: number;
}

export interface CoordinationImpact {
  readonly recordKind: "question" | "submittal" | "divergence";
  readonly recordId: string;
  readonly label: string;
  readonly severity: "orphan" | "modified";
  readonly touchedElementIds: readonly string[];
  readonly orphanedElementIds: readonly string[];
  readonly message: string;
  readonly hint: string;
}

export interface ElementCoordinationTrace {
  readonly elementIds: readonly string[];
  readonly missingElementIds: readonly string[];
  readonly sheets: readonly SheetElementMatch[];
  readonly questions: readonly SheetCoordinationItem[];
  readonly submittals: readonly SheetCoordinationItem[];
  readonly divergences: readonly SheetCoordinationItem[];
  readonly determinations: readonly SheetCoordinationItem[];
}

/** Resolve a level name or level id on a view to the model's canonical Level id (when present). */
function resolveViewLevelId(levels: readonly Level[], view: ViewElement): string | null {
  const raw = view.props?.level;
  if (!raw) return null;
  const lower = raw.trim().toLowerCase();
  for (const lvl of levels) {
    if (String(lvl.id).toLowerCase() === lower || lvl.name.trim().toLowerCase() === lower) {
      return String(lvl.id);
    }
  }
  return null;
}

/** Extract a representative 2D plan point (in mm) for an element, if it has plan geometry. */
function elementPlanPoint(el: BimElement): Vec2 | null {
  if ("position" in el && el.position && typeof el.position.x === "number" && typeof el.position.y === "number") {
    return el.position;
  }
  if ("start" in el && "end" in el && el.start && el.end) {
    return { x: (el.start.x + el.end.x) / 2, y: (el.start.y + el.end.y) / 2 };
  }
  if ("placement" in el && el.placement) {
    const p = el.placement as {
      readonly kind?: string;
      readonly position?: Vec2;
      readonly start?: Vec2;
      readonly end?: Vec2;
      readonly outline?: readonly Vec2[];
    };
    if (p.position) return p.position;
    if (p.start && p.end) return { x: (p.start.x + p.end.x) / 2, y: (p.start.y + p.end.y) / 2 };
    if (p.outline && p.outline.length > 0) {
      let sx = 0;
      let sy = 0;
      for (const pt of p.outline) {
        sx += pt.x;
        sy += pt.y;
      }
      return { x: sx / p.outline.length, y: sy / p.outline.length };
    }
  }
  return null;
}

/** Best-effort level id for an element. */
function elementLevelId(levels: readonly Level[], el: BimElement): string | null {
  if ("levelId" in el && typeof el.levelId === "string" && el.levelId) return el.levelId;
  if ("placement" in el && el.placement && typeof (el.placement as { levelId?: string }).levelId === "string") {
    return (el.placement as { levelId?: string }).levelId ?? null;
  }
  const partLevel = el.partition?.level;
  if (partLevel) {
    const lower = partLevel.trim().toLowerCase();
    const hit = levels.find((l) => l.name.trim().toLowerCase() === lower || String(l.id).toLowerCase() === lower);
    if (hit) return String(hit.id);
  }
  return null;
}

/** Best-effort discipline of an element from its partition metadata (trade-agnostic). */
function elementDiscipline(el: BimElement): string | null {
  if (el.partition?.discipline) return el.partition.discipline.toLowerCase();
  return null;
}

/** Best-effort system id for an element. */
function elementSystemId(el: BimElement): string | null {
  if ("systemId" in el && typeof el.systemId === "string" && el.systemId) return el.systemId;
  return null;
}

/** Does a view's discipline match an element's discipline? */
function disciplineMatches(viewDisc: string | undefined, elDisc: string | null): boolean {
  if (!viewDisc || !elDisc) return true;
  const v = viewDisc.toLowerCase();
  const e = elDisc.toLowerCase();
  if (v === e) return true;
  if (v === "general" || v === "coordination" || v === "all") return true;
  return disciplineCovers(v, e);
}

/** Check whether a 2D point falls inside a view's crop rectangle (when non-degenerate). */
function pointInCrop(pt: Vec2 | null, min: Vec2, max: Vec2): boolean {
  if (!pt) return true;
  const dx = Math.abs(max.x - min.x);
  const dy = Math.abs(max.y - min.y);
  if (dx < 1 || dy < 1) return true;
  const loX = Math.min(min.x, max.x) - 1000;
  const hiX = Math.max(min.x, max.x) + 1000;
  const loY = Math.min(min.y, max.y) - 1000;
  const hiY = Math.max(min.y, max.y) + 1000;
  return pt.x >= loX && pt.x <= hiX && pt.y >= loY && pt.y <= hiY;
}

/** Collect every view id placed on a sheet (from `sheet.viewIds` and placed `viewport` elements). */
function sheetViewIds(model: ModelState, sheet: Sheet): string[] {
  const ids = new Set<string>();
  for (const vid of sheet.viewIds ?? []) ids.add(String(vid));
  for (const vp of elementsOfKind(model.elements, "viewport")) {
    if (!vp.deleted && String(vp.sheetId) === String(sheet.id)) ids.add(String(vp.viewId));
  }
  return [...ids];
}

/** Check if a given view displays a specific element, returning the match reason or null. */
function viewMatchReason(view: ViewElement, el: BimElement, levels: readonly Level[]): SheetMatchReason | null {
  if (view.deleted) return null;
  // 1. Explicit detail/drafting linkage (highest precision)
  const linkedEls = view.props?.linkedElementIds;
  if (Array.isArray(linkedEls) && linkedEls.includes(String(el.id))) return "linked_detail";
  const sysId = elementSystemId(el);
  const linkedSys = view.props?.linkedSystemIds;
  if (sysId && Array.isArray(linkedSys) && linkedSys.includes(sysId)) return "linked_detail";

  // Schedules, diagrams, and pure detail views without explicit links are not geometric element views.
  if (view.viewType === "schedule" || view.viewType === "detail" || view.viewType === "profile" || view.props?.diagram) {
    return null;
  }

  // 2. Floor plan & ceiling plan views: match level + crop box + discipline
  if (view.viewType === "floor_plan" || view.viewType === "ceiling_plan") {
    const viewLevelId = resolveViewLevelId(levels, view);
    const elLvl = elementLevelId(levels, el);
    if (viewLevelId && elLvl && viewLevelId !== elLvl) return null;
    if (!disciplineMatches(view.props?.discipline, elementDiscipline(el))) return null;
    if (!pointInCrop(elementPlanPoint(el), view.cropMin, view.cropMax)) return null;
    return "viewport_plan";
  }

  // 3. Section & elevation views: discipline match
  if (view.viewType === "section" || view.viewType === "elevation") {
    if (!disciplineMatches(view.props?.discipline, elementDiscipline(el))) return null;
    return "viewport_section";
  }

  // 4. 3D views: discipline match
  if (view.viewType === "three_d") {
    if (!disciplineMatches(view.props?.discipline, elementDiscipline(el))) return null;
    return "viewport_3d";
  }

  return null;
}

/** Extract element IDs targeted by a Storybook determination body. */
function determinationTargetIds(det: DeterminationBody): string[] {
  const ids = new Set<string>();
  const subj = det.subject as { readonly kind?: string; readonly id?: string; readonly ids?: readonly string[] };
  if (typeof subj.id === "string" && subj.id) ids.add(subj.id);
  if (Array.isArray(subj.ids)) {
    for (const id of subj.ids) if (typeof id === "string" && id) ids.add(id);
  }
  return [...ids];
}

/**
 * Find every drawing sheet in `model` that depicts any of `elementIds` (via
 * plan/3D/section viewports, explicitly linked detail views, or direct sheet
 * anchors), ordered cleanly by sheet number.
 */
export function sheetsShowingElements(model: ModelState, elementIds: readonly string[]): readonly SheetElementMatch[] {
  const uniqueIds = [...new Set(elementIds.filter(Boolean))];
  if (uniqueIds.length === 0) return [];

  const liveEls: BimElement[] = [];
  for (const id of uniqueIds) {
    const el = model.elements[id];
    if (el && !(el as { deleted?: boolean }).deleted) liveEls.push(el);
  }
  if (liveEls.length === 0) return [];

  const levels = elementsOfKind(model.elements, "level") as readonly Level[];
  const sheets = (elementsOfKind(model.elements, "sheet") as readonly Sheet[]).filter((s) => !s.deleted);
  const viewsById = new Map<string, ViewElement>();
  for (const v of elementsOfKind(model.elements, "view") as readonly ViewElement[]) {
    if (!v.deleted) viewsById.set(String(v.id), v);
  }

  const matches: SheetElementMatch[] = [];
  for (const sheet of sheets) {
    const matchedViews = new Set<string>();
    const matchedElements = new Set<string>();
    const reasons = new Set<SheetMatchReason>();

    // Direct match if one of the target ids IS the sheet itself
    if (uniqueIds.includes(String(sheet.id))) {
      matchedElements.add(String(sheet.id));
      reasons.add("direct_anchor");
    }

    for (const vid of sheetViewIds(model, sheet)) {
      const view = viewsById.get(vid);
      if (!view) continue;
      for (const el of liveEls) {
        const reason = viewMatchReason(view, el, levels);
        if (reason) {
          matchedViews.add(vid);
          matchedElements.add(String(el.id));
          reasons.add(reason);
        }
      }
    }

    if (matchedElements.size > 0) {
      matches.push({
        sheetId: String(sheet.id),
        sheetNumber: sheet.number,
        sheetTitle: sheet.title,
        viewIds: [...matchedViews],
        matchedElementIds: [...matchedElements],
        reasons: [...reasons],
      });
    }
  }

  // Prefer specific plan/detail sheets first, then sort naturally by sheet number
  const priority = (r: readonly SheetMatchReason[]) =>
    r.includes("direct_anchor") ? 0 : r.includes("linked_detail") ? 1 : r.includes("viewport_plan") ? 2 : r.includes("viewport_section") ? 3 : 4;
  return matches.sort((a, b) => priority(a.reasons) - priority(b.reasons) ||
    compareSheetNumbers({ number: a.sheetNumber, id: a.sheetId }, { number: b.sheetNumber, id: b.sheetId }));
}

function questionElementIds(q: Question): string[] {
  const anchor = q.anchor;
  if (!anchor) return [];
  if ("elementIds" in anchor && Array.isArray(anchor.elementIds)) return anchor.elementIds.map(String);
  return [];
}

function submittalElementIds(s: SubmittalElement): string[] {
  const ids = new Set<string>();
  for (const id of s.submittal.offeredFor?.elementIds ?? []) ids.add(String(id));
  for (const item of s.submittal.items) {
    for (const id of item.offeredFor?.elementIds ?? []) ids.add(String(id));
  }
  return [...ids];
}

function divergenceElementIds(d: DivergenceElement): string[] {
  return [...new Set((d.divergence.designBasis?.elementIds ?? []).map(String))];
}

function splitLiveAndOrphaned(model: ModelState, ids: readonly string[]): { readonly live: string[]; readonly orphaned: string[] } {
  const live: string[] = [];
  const orphaned: string[] = [];
  for (const id of ids) {
    const el = model.elements[id];
    if (el && !(el as { deleted?: boolean }).deleted) live.push(id);
    else orphaned.push(id);
  }
  return { live, orphaned };
}

function questionToItem(model: ModelState, q: Question): SheetCoordinationItem {
  const ids = questionElementIds(q);
  const { orphaned } = splitLiveAndOrphaned(model, ids);
  const num = q.number ? q.number : String(q.id);
  return {
    id: String(q.id),
    kind: "question",
    numberOrTitle: num,
    summary: q.text,
    status: q.status,
    hubSection: "coordination",
    elementIds: ids,
    orphanedElementIds: orphaned,
  };
}

function submittalToItem(model: ModelState, s: SubmittalElement): SheetCoordinationItem {
  const ids = submittalElementIds(s);
  const { orphaned } = splitLiveAndOrphaned(model, ids);
  const firstReview = s.submittal.review ?? s.submittal.items.find((i) => i.review)?.review;
  return {
    id: String(s.id),
    kind: "submittal",
    numberOrTitle: s.submittal.title,
    summary: s.submittal.revision ? `${s.submittal.title} (${s.submittal.revision})` : s.submittal.title,
    status: firstReview?.state ?? "pending",
    hubSection: "coordination",
    elementIds: ids,
    orphanedElementIds: orphaned,
  };
}

function divergenceToItem(model: ModelState, d: DivergenceElement): SheetCoordinationItem {
  const ids = divergenceElementIds(d);
  const { orphaned } = splitLiveAndOrphaned(model, ids);
  return {
    id: String(d.id),
    kind: "divergence",
    numberOrTitle: d.divergence.approvedProduct.label,
    summary: d.divergence.notes,
    status: "divergence",
    hubSection: "coordination",
    elementIds: ids,
    orphanedElementIds: orphaned,
  };
}

/**
 * Reverse lookup for a drawing sheet: returns all RFIs/questions, vendor
 * submittals, approved product divergences, and Storybook determinations
 * anchored to elements shown on `sheetId` (or anchored directly to `sheetId`).
 */
export function coordinationRecordsForSheet(model: ModelState, sheetId: string): SheetCoordinationLinks | null {
  const raw = model.elements[sheetId];
  if (!raw || raw.kind !== "sheet" || raw.deleted) return null;
  const sheet = raw;
  const levels = elementsOfKind(model.elements, "level") as readonly Level[];
  const viewIds = sheetViewIds(model, sheet);
  const views: ViewElement[] = [];
  for (const vid of viewIds) {
    const v = model.elements[vid];
    if (v && v.kind === "view" && !v.deleted) views.push(v);
  }

  const anyElementShown = (ids: readonly string[]): boolean => {
    for (const id of ids) {
      if (id === sheetId) return true;
      const el = model.elements[id];
      if (!el || (el as { deleted?: boolean }).deleted) continue;
      for (const view of views) {
        if (viewMatchReason(view, el, levels)) return true;
      }
    }
    return false;
  };

  const questions: SheetCoordinationItem[] = [];
  for (const q of elementsOfKind(model.elements, "question") as readonly Question[]) {
    if ((q as { deleted?: boolean }).deleted) continue;
    // An RFI that names this sheet, one of its views, or a detail on either (`anchor.documentRefs`) belongs on it
    // whether or not any element it is pinned to is drawn there.
    const directSheet = drawingRefsOfRecord(q).some((ref) => ref.id === sheetId || viewIds.includes(ref.id));
    const ids = questionElementIds(q);
    if (directSheet || anyElementShown(ids)) {
      questions.push(questionToItem(model, q));
    }
  }

  const submittals: SheetCoordinationItem[] = [];
  for (const s of submittalsIn(model.elements)) {
    if (anyElementShown(submittalElementIds(s))) {
      submittals.push(submittalToItem(model, s));
    }
  }

  const divergences: SheetCoordinationItem[] = [];
  for (const d of divergencesIn(model.elements)) {
    if (anyElementShown(divergenceElementIds(d))) {
      divergences.push(divergenceToItem(model, d));
    }
  }

  const determinations: SheetCoordinationItem[] = [];
  for (const el of elementValues(model.elements)) {
    if ((el as { deleted?: boolean }).deleted) continue;
    if (isDeterminationRecord(el)) {
      const det = el.determination;
      const targetIds = determinationTargetIds(det);
      if (det.status !== "superseded" && anyElementShown(targetIds)) {
        const { orphaned } = splitLiveAndOrphaned(model, targetIds);
        determinations.push({
          id: String(el.id),
          kind: "determination",
          numberOrTitle: det.title ?? det.key,
          summary: det.publicNote ?? det.reasoning ?? det.key,
          status: det.status,
          hubSection: "storybook",
          elementIds: targetIds,
          orphanedElementIds: orphaned,
        });
      }
    } else if (isRequirementStateRecord(el)) {
      const req = el.state;
      const anchor = anchorOfRequirementId(req.requirementId, model.elements);
      const targetIds = anchor?.id ? [String(anchor.id)] : [];
      if (targetIds.length > 0 && anyElementShown(targetIds)) {
        const { orphaned } = splitLiveAndOrphaned(model, targetIds);
        determinations.push({
          id: String(el.id),
          kind: "determination",
          numberOrTitle: req.requirementId,
          summary: req.publicNote ?? req.reason ?? req.requirementId,
          status: req.status,
          hubSection: "storybook",
          elementIds: targetIds,
          orphanedElementIds: orphaned,
        });
      }
    }
  }

  return {
    sheetId: String(sheet.id),
    sheetNumber: sheet.number,
    sheetTitle: sheet.title,
    questions,
    submittals,
    divergences,
    determinations,
    total: questions.length + submittals.length + divergences.length + determinations.length,
  };
}

/**
 * Find every RFI, vendor submittal, or product divergence affected when
 * `touchedIds` are edited or `removedIds` are deleted. Used by `previewEdit`,
 * `bim_run_script`, and the approval UI so agents and engineers never silently
 * orphan a submittal, RFI, or divergence when replacing or deleting elements.
 */
export function coordinationImpactsFor(
  model: ModelState,
  touchedIds: readonly string[],
  removedIds: readonly string[] = [],
): readonly CoordinationImpact[] {
  const touched = new Set([...touchedIds, ...removedIds].map(String));
  const removed = new Set(removedIds.map(String));
  if (touched.size === 0) return [];

  const impacts: CoordinationImpact[] = [];

  for (const q of elementsOfKind(model.elements, "question") as readonly Question[]) {
    if ((q as { deleted?: boolean }).deleted) continue;
    if (q.status === "withdrawn") continue;
    const ids = questionElementIds(q);
    const hit = ids.filter((id) => touched.has(id));
    if (hit.length === 0) continue;
    const orphaned = hit.filter((id) => removed.has(id));
    const num = q.number ?? String(q.id);
    const severity = orphaned.length > 0 ? "orphan" : "modified";
    impacts.push({
      recordKind: "question",
      recordId: String(q.id),
      label: `RFI ${num}`,
      severity,
      touchedElementIds: hit,
      orphanedElementIds: orphaned,
      message:
        orphaned.length > 0
          ? `Deletes ${orphaned.length} element${orphaned.length === 1 ? "" : "s"} anchored to ${num} (${orphaned.join(", ")})`
          : `Edits ${hit.length} element${hit.length === 1 ? "" : "s"} anchored to ${num} (${hit.join(", ")})`,
      hint:
        orphaned.length > 0
          ? `Reassign ${num}'s element anchor (or record a replacement question via documents.addQuestion) so the RFI is not orphaned.`
          : `Verify whether ${num} ("${q.text.slice(0, 80)}") needs an updated response.`,
    });
  }

  for (const s of submittalsIn(model.elements)) {
    const ids = submittalElementIds(s);
    const hit = ids.filter((id) => touched.has(id));
    if (hit.length === 0) continue;
    const orphaned = hit.filter((id) => removed.has(id));
    const severity = orphaned.length > 0 ? "orphan" : "modified";
    impacts.push({
      recordKind: "submittal",
      recordId: String(s.id),
      label: `Submittal ${s.submittal.title}`,
      severity,
      touchedElementIds: hit,
      orphanedElementIds: orphaned,
      message:
        orphaned.length > 0
          ? `Deletes ${orphaned.length} element${orphaned.length === 1 ? "" : "s"} covered by submittal "${s.submittal.title}" (${orphaned.join(", ")})`
          : `Edits ${hit.length} element${hit.length === 1 ? "" : "s"} covered by submittal "${s.submittal.title}" (${hit.join(", ")})`,
      hint:
        orphaned.length > 0
          ? `Re-anchor replacement elements in a new submittal revision via documents.addSubmittal so submittal coverage is preserved.`
          : `Check whether the design edit invalidates the reviewed vendor submittal "${s.submittal.title}".`,
    });
  }

  for (const d of divergencesIn(model.elements)) {
    const ids = divergenceElementIds(d);
    const hit = ids.filter((id) => touched.has(id));
    if (hit.length === 0) continue;
    const orphaned = hit.filter((id) => removed.has(id));
    const severity = orphaned.length > 0 ? "orphan" : "modified";
    impacts.push({
      recordKind: "divergence",
      recordId: String(d.id),
      label: `Divergence: ${d.divergence.approvedProduct.label}`,
      severity,
      touchedElementIds: hit,
      orphanedElementIds: orphaned,
      message:
        orphaned.length > 0
          ? `Deletes ${orphaned.length} design-basis element${orphaned.length === 1 ? "" : "s"} tied to approved divergence "${d.divergence.approvedProduct.label}" (${orphaned.join(", ")})`
          : `Edits ${hit.length} design-basis element${hit.length === 1 ? "" : "s"} tied to approved divergence "${d.divergence.approvedProduct.label}" (${hit.join(", ")})`,
      hint:
        orphaned.length > 0
          ? `Re-link the replacement design-basis element(s) via documents.recordDivergence so the approved substitution trail stays intact.`
          : `Confirm whether this design edit reconciles or changes the approved divergence "${d.divergence.approvedProduct.label}".`,
    });
  }

  return impacts;
}

/**
 * Full element-centric coordination trace: returns every sheet, RFI, submittal,
 * divergence, and Storybook determination linked to `elementIds`, plus any
 * requested IDs that no longer exist in the live model.
 */
export function elementCoordinationTrace(model: ModelState, elementIds: readonly string[]): ElementCoordinationTrace {
  const uniqueIds = [...new Set(elementIds.filter(Boolean))];
  const idSet = new Set(uniqueIds);
  const { orphaned: missingElementIds } = splitLiveAndOrphaned(model, uniqueIds);
  const sheets = sheetsShowingElements(model, uniqueIds);

  const questions: SheetCoordinationItem[] = [];
  for (const q of elementsOfKind(model.elements, "question") as readonly Question[]) {
    if ((q as { deleted?: boolean }).deleted) continue;
    if (questionElementIds(q).some((id) => idSet.has(id))) questions.push(questionToItem(model, q));
  }

  const submittals: SheetCoordinationItem[] = [];
  for (const s of submittalsIn(model.elements)) {
    if (submittalElementIds(s).some((id) => idSet.has(id))) submittals.push(submittalToItem(model, s));
  }

  const divergences: SheetCoordinationItem[] = [];
  for (const d of divergencesIn(model.elements)) {
    if (divergenceElementIds(d).some((id) => idSet.has(id))) divergences.push(divergenceToItem(model, d));
  }

  const determinations: SheetCoordinationItem[] = [];
  for (const el of elementValues(model.elements)) {
    if ((el as { deleted?: boolean }).deleted) continue;
    if (isDeterminationRecord(el)) {
      const targetIds = determinationTargetIds(el.determination);
      if (targetIds.some((id) => idSet.has(id))) {
        const { orphaned } = splitLiveAndOrphaned(model, targetIds);
        determinations.push({
          id: String(el.id),
          kind: "determination",
          numberOrTitle: el.determination.title ?? el.determination.key,
          summary: el.determination.publicNote ?? el.determination.reasoning ?? el.determination.key,
          status: el.determination.status,
          hubSection: "storybook",
          elementIds: targetIds,
          orphanedElementIds: orphaned,
        });
      }
    }
  }

  return {
    elementIds: uniqueIds,
    missingElementIds,
    sheets,
    questions,
    submittals,
    divergences,
    determinations,
  };
}
