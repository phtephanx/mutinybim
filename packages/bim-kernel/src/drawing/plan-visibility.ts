import { cropIsOn } from "../crop";
import { elementInCrop } from "./element-in-crop";
import { keynoteTagFilter } from "../annotation/keynotes";
import { elementLook } from "../categories/element";
import { elementMarkText } from "../annotation/annotations";
import { documentIndex } from "../commands/views";
import { disciplineCovers } from "../disciplines/registry";
import { lengthText, unitSystemOf } from "../display-units";
import { resolveViewElement } from "../documents";
import { viewLevelNames } from "../levels";
import { DEFAULT_PARTITION, type BimElement, type ModelState, type ViewElement } from "../types";
import { planTagAnnotationFilter, planTagDrawn, planToneResolver, planAutoTopDescription, planElements, planHeightRange, planReachRange, planViewRangeExcludes, leftOutOfDisciplineView, visibleViewLevelElements } from "./views";

/**
 * Why a plan draws what it draws: a read-only report for a person asking "why is roof bracing, or an MEP tag, on my
 * foundation plan?". It repeats no rule of its own. Each element's answer comes from the same tests the drawing uses
 * (`leftOutOfDisciplineView`, `elementLook`, `planViewRangeExcludes`, `visibleViewLevelElements`), and each finding
 * names a view setting a person can change, or says plainly that the setting is the reason.
 */

export type PlanVisibilityReason =
  | "drawn"
  | "another discipline's run, left out of this discipline's plan"
  | "its category is hidden in this view"
  | "outside the view range"
  | "outside the view crop"
  | "hidden by a group, phase or hidden-element setting";

export interface PlanVisibilityElement {
  readonly id: string;
  readonly kind: string;
  readonly mark: string | null;
  readonly discipline: string;
  readonly drawn: boolean;
  /** `halftone` is another discipline's work printed as reference; `ink` the view's own. Null when not drawn. */
  readonly tone: "ink" | "halftone" | null;
  /** True when the element stands on another level and reaches into the view's range. */
  readonly fromOtherLevel: boolean;
  readonly reason: PlanVisibilityReason;
}

export interface PlanVisibilityTag {
  readonly itemId: string;
  readonly hostId: string;
  readonly hostDrawn: boolean;
  /** Tag eligibility follows host range and keynote rules. Annotation can extend past the model crop. */
  readonly drawn: boolean;
}

export interface PlanVisibilityFinding {
  readonly code: "view_range_unset" | "view_has_no_level" | "discipline_unset" | "other_discipline_drawn" | "other_level_reaches_in" | "tags_on_hidden_elements";
  readonly severity: "setting" | "info";
  readonly message: string;
  /** The view setting that changes it. */
  readonly fix: string;
}

export interface PlanVisibilityReport {
  readonly viewId: string;
  readonly viewName: string;
  readonly level: string | null;
  readonly discipline: string | null;
  readonly range: { readonly mode: "unset" | "bounded"; readonly lowMm: number | null; readonly highMm: number | null; readonly auto: string | null };
  readonly elements: readonly PlanVisibilityElement[];
  readonly tags: readonly PlanVisibilityTag[];
  readonly findings: readonly PlanVisibilityFinding[];
}

/** Report on one plan or ceiling plan; null for a view that isn't one (or a missing id). */
export function explainPlanVisibility(model: ModelState, viewId: string): PlanVisibilityReport | null {
  const raw = model.elements[viewId];
  if (raw?.kind !== "view" || (raw.viewType !== "floor_plan" && raw.viewType !== "ceiling_plan")) return null;
  const view: ViewElement = resolveViewElement(model.elements, raw);
  const props = view.props ?? {};
  const eligible = new Set<string>(visibleViewLevelElements(model, view).map((e) => e.id));
  const inCrop = cropIsOn(view) ? elementInCrop(model, view) : null;
  const drawn = new Set<string>();
  const outside = planViewRangeExcludes(model, view);
  const reach = planReachRange(model, view);
  const candidates = planElements(model, view);
  const names = viewLevelNames(model, props.level, props.levelElevationMm);
  const standsOnLevel = (el: BimElement) => names === null || names.has((el.partition ?? DEFAULT_PARTITION).level);

  const tone = planToneResolver(model, view);
  const elements: PlanVisibilityElement[] = [];
  for (const el of candidates) {
    if (el.kind === "view" || el.kind === "drawing_item") continue;
    const discipline = (el.partition ?? DEFAULT_PARTITION).discipline;
    const passesFilters = eligible.has(el.id);
    const isDrawn = passesFilters && inCrop?.(el) !== false;
    if (isDrawn) drawn.add(el.id);
    const fromOtherLevel = !standsOnLevel(el);
    elements.push({
      id: el.id,
      kind: el.kind,
      mark: markOf(el),
      discipline,
      drawn: isDrawn,
      tone: isDrawn ? tone(el) : null,
      fromOtherLevel,
      reason: isDrawn ? "drawn" : passesFilters ? "outside the view crop" : hiddenReason(model, view, el, outside, fromOtherLevel),
    });
  }

  const showKeynote = keynoteTagFilter(model, view);
  const tags: PlanVisibilityTag[] = [];
  let annotationShown: ReturnType<typeof planTagAnnotationFilter> | undefined;
  let suppressed = 0;
  for (const item of documentIndex(model).itemsByOwner.get(view.id) ?? []) {
    if (!item.tag || item.deleted) continue;
    const host = model.elements[item.tag.elementId];
    const hostDrawn = drawn.has(item.tag.elementId);
    const hostAllowsTag = planTagDrawn(host, eligible);
    if (!hostAllowsTag) suppressed++;
    annotationShown ??= planTagAnnotationFilter(model, view);
    tags.push({ itemId: item.id, hostId: item.tag.elementId, hostDrawn, drawn: hostAllowsTag && showKeynote(item.tag) && annotationShown(item) });
  }

  const range = planHeightRange(view, 0, model);
  const length = (mm: number) => lengthText(mm, unitSystemOf(model));
  const unset = range.lowMm === null && range.highMm === null;
  const findings: PlanVisibilityFinding[] = [];
  if (!props.level) {
    findings.push({ code: "view_has_no_level", severity: "setting", message: "This plan has no level, so it draws elements from every level and no view range applies to it.", fix: "Set the plan's level." });
  } else if (unset) {
    findings.push({
      code: "view_range_unset",
      severity: "setting",
      message: `This plan sets no view range. It accepts every height on its level${reach ? ` and reaches other levels' work up to ${length(reach.highMm)} (${planAutoTopDescription(model, view) ?? "automatic top"})` : ""}.`,
      fix: `Set cutHeightMm, viewBottomMm and viewTopMm. A foundation plan might use a ${length(600)} cut, a bottom of ${length(-1500)} and a top of ${length(1200)}.`,
    });
  }
  if (props.level && reach && elements.some((e) => e.drawn && e.fromOtherLevel)) {
    const n = elements.filter((e) => e.drawn && e.fromOtherLevel).length;
    findings.push({ code: "other_level_reaches_in", severity: "setting", message: `${n} element${n === 1 ? "" : "s"} from other levels reach into this plan's view range.`, fix: "Lower viewTopMm (or set viewTopRef to associated_level) so the range stops at the work this plan documents." });
  }
  if (props.discipline === undefined && new Set(elements.filter((e) => e.drawn).map((e) => e.discipline)).size > 1) {
    findings.push({ code: "discipline_unset", severity: "setting", message: "This plan has no discipline, so every discipline's runs print in ink.", fix: "Set the plan's discipline (for a foundation plan, structure)." });
  }
  const selected = props.discipline;
  const foreign = selected ? elements.filter((e) => e.drawn && e.tone === "halftone" && !disciplineCovers(selected, e.discipline)) : [];
  if (foreign.length > 0) {
    const names = [...new Set(foreign.map((e) => e.discipline))].sort().join(", ");
    findings.push({
      code: "other_discipline_drawn",
      severity: "setting",
      message: `${foreign.length} element${foreign.length === 1 ? "" : "s"} of other disciplines (${names}) print as halftone reference. A plan keeps another discipline's equipment on purpose, and leaves out only its runs.`,
      fix: "Hide those categories in the view (hiddenCategories) or hide single elements (hiddenElementIds).",
    });
  }
  if (suppressed > 0) {
    findings.push({ code: "tags_on_hidden_elements", severity: "info", message: `${suppressed} placed tag${suppressed === 1 ? "" : "s"} point at elements this plan doesn't draw, and stay off it.`, fix: "Delete them, or bring the elements into the plan's range." });
  }
  return {
    viewId: view.id,
    viewName: view.name,
    level: props.level ?? null,
    discipline: props.discipline ?? null,
    range: { mode: unset ? "unset" : "bounded", lowMm: reach?.lowMm ?? null, highMm: reach?.highMm ?? null, auto: unset ? planAutoTopDescription(model, view) : null },
    elements,
    tags,
    findings,
  };
}

function markOf(el: BimElement): string | null {
  const m = elementMarkText(el);
  return m ? m : null;
}

function hiddenReason(model: ModelState, view: ViewElement, el: BimElement, outside: ((el: BimElement) => boolean) | null, fromOtherLevel: boolean): PlanVisibilityReason {
  if (leftOutOfDisciplineView(view, el)) return "another discipline's run, left out of this discipline's plan";
  if (!elementLook(model, view, el).visible) return "its category is hidden in this view";
  if (!fromOtherLevel && outside?.(el)) return "outside the view range";
  return "hidden by a group, phase or hidden-element setting";
}
