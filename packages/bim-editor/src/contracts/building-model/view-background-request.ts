import { DEFAULT_CUT_HEIGHT_MM, anchorOnlyReference, findLevelByName, planBackgroundTopAboveLevelMm, resolveViewProps, sameFloor, type BimElement, type Level, type LinkedReferenceModel, type ReferencePlan, type SheetReference, type ViewElement } from "@permitzip/bim-kernel";

/**
 * What to cut the linked models at for one drawing view, and how the cut is
 * stroked before the view screens it. Shared by the browser (sheet canvas,
 * Print PDF) and the agent's pictures, so both draw the same background.
 */

/** How a view simplifies its linked models: hidden lines removed (default on) and small things left out. */
export interface ViewBackgroundDetail {
  readonly hiddenLines?: boolean;
  readonly minObjectMm?: number;
  /** The linked elements the view's dimensions follow (`linkedAnchorKeysOfView`): the answer carries their current outlines, so a print measures to where they are now. */
  readonly linkedAnchors?: readonly string[];
  /** Sorted linked-model ids explicitly hidden (`visible: false`) in this view, so the server skips cutting them. */
  readonly excludeReferenceIds?: readonly string[];
  /** Per shown linked model (link id), the IFC GlobalIds the view hides one by one, sorted: the server leaves them out of the cut. */
  readonly hiddenElements?: Readonly<Record<string, readonly string[]>>;
}

/** Optional model/project context for view-template-aware linked-model visibility in background cuts. */
export interface BackgroundCutContext {
  /** Model elements, so bound `view_template` locks are resolved via `resolveViewProps`. */
  readonly elements?: Readonly<Record<string, BimElement>>;
  /** Known linked-model ids on this project; when every one is explicitly `visible: false`, the cut is skipped (`null`). */
  readonly projectReferenceIds?: readonly string[];
  /** Cache scope only. A link can keep its id when its placement or file changes. */
  readonly referenceRevision?: string;
}

export type ViewBackgroundCut =
  | ({
      readonly kind: "plan";
      readonly level: string;
      readonly levelElevationMm?: number;
      readonly cutHeightMm: number;
      readonly lowestAboveLevelMm?: number;
      /** The view's top, mm above its level. */
      readonly topAboveLevelMm?: number;
      /** A ceiling plan: looking up. */
      readonly lookingUp?: boolean;
      /** Ceiling plans: also draw floor-level doors, swings, fixtures, and casework below the cut plane. */
      readonly underlayBelow?: boolean;
      readonly detailLevel?: "coarse" | "medium" | "fine";
      /** Per linked model (link id), the storey a person said this view's level is. */
      readonly linkedStoreys?: Readonly<Record<string, string>>;
    } & ViewBackgroundDetail)
  | ({ readonly kind: "section"; readonly cut: NonNullable<NonNullable<ViewElement["props"]>["section"]> } & ViewBackgroundDetail);

/** Cut walls wide, what is seen beyond thin; the view's linked-model display screens them. */
export const REFERENCE_STROKES: SheetReference["strokes"] = { cut: { pen: "wide", tone: "ink" }, projection: { pen: "thin", tone: "ink" } };

function detailOf(view: ViewElement): ViewBackgroundDetail {
  const props = view.props ?? {};
  // Wireframe shows every edge, so the linked model's hidden lines stay too.
  const hiddenLines = props.linkedHiddenLines !== false && props.visualStyle !== "wireframe";
  return {
    ...(hiddenLines ? {} : { hiddenLines: false }),
    ...(props.linkedMinObjectMm ? { minObjectMm: props.linkedMinObjectMm } : {}),
  };
}

/** The model level a view stands on: its name, else the same floor. */
function hostLevel(levels: readonly Level[], level: string, elevationMm: number | undefined): Level | undefined {
  return findLevelByName(levels, level) ?? levels.find((l) => sameFloor(l, level, elevationMm));
}

/** `levels`: the model's levels, so the cut carries the linked storeys a person chose for the view's level. `linkedAnchors`: the linked elements its dimensions follow. */
export function backgroundCutFor(
  view: ViewElement,
  levels: readonly Level[] = [],
  linkedAnchors: readonly string[] = [],
  context?: BackgroundCutContext,
): ViewBackgroundCut | null {
  const effectiveProps = context?.elements
    ? resolveViewProps(context.elements, view).props
    : (view.props ?? {});
  const refDisplay = effectiveProps.references;
  const hiddenIds: string[] = [];
  const hiddenElements: Record<string, readonly string[]> = {};
  if (refDisplay) {
    for (const refId of Object.keys(refDisplay).sort()) {
      const disp = refDisplay[refId];
      if (disp && disp.visible === false) hiddenIds.push(refId);
      else if (disp?.hiddenElements?.length) hiddenElements[refId] = [...new Set(disp.hiddenElements)].sort();
    }
  }
  const projectRefIds = context?.projectReferenceIds;
  let projectRefSet: ReadonlySet<string> | null = null;
  if (projectRefIds && projectRefIds.length > 0) {
    if (hiddenIds.length >= projectRefIds.length) {
      const hiddenSet = new Set(hiddenIds);
      if (projectRefIds.every((id) => hiddenSet.has(id))) {
        return null;
      }
    }
    projectRefSet = new Set(projectRefIds);
  }
  const effectiveView: ViewElement =
    effectiveProps === view.props ? view : { ...view, props: effectiveProps };
  const cut = backgroundCutOf(effectiveView, levels);
  if (!cut) return null;
  const excludeReferenceIds = (
    projectRefSet
      ? hiddenIds.filter((id) => projectRefSet.has(id))
      : hiddenIds
  ).sort();
  return {
    ...cut,
    ...(linkedAnchors.length > 0 ? { linkedAnchors } : {}),
    ...(excludeReferenceIds.length > 0 ? { excludeReferenceIds } : {}),
    ...(Object.keys(hiddenElements).length > 0 ? { hiddenElements } : {}),
  };
}

function backgroundCutOf(view: ViewElement, levels: readonly Level[]): ViewBackgroundCut | null {
  const props = view.props ?? {};
  if ((view.viewType === "floor_plan" || view.viewType === "ceiling_plan") && props.level) {
    const host = hostLevel(levels, props.level, props.levelElevationMm);
    const chosen = host?.linkedStoreys;
    const levelElevationMm = props.levelElevationMm ?? host?.elevationMm;
    const isRcp = view.viewType === "ceiling_plan";
    const defaultCutMm = isRcp ? 2743.2 : DEFAULT_CUT_HEIGHT_MM;
    const topAboveLevelMm = planBackgroundTopAboveLevelMm(view, levels);
    const rawLowest = props.viewBottomMm !== undefined ? props.viewBottomMm - (props.viewDepthMm ?? 0) : undefined;
    // On a ceiling plan with floor underlay enabled, below-cut floor items (doors, swings, casework) reach
    // down to the floor datum (-10 mm) even when viewBottomMm sits above the floor (e.g. 7.5 ft).
    const lowestAboveLevelMm =
      isRcp && props.showFloorUnderlay && rawLowest !== undefined && rawLowest > -10
        ? undefined
        : rawLowest;
    return {
      kind: "plan",
      level: props.level,
      ...(levelElevationMm !== undefined ? { levelElevationMm } : {}),
      cutHeightMm: props.cutHeightMm ?? defaultCutMm,
      ...(lowestAboveLevelMm !== undefined ? { lowestAboveLevelMm } : {}),
      ...(topAboveLevelMm !== undefined ? { topAboveLevelMm } : {}),
      ...(isRcp ? { lookingUp: true } : {}),
      ...(isRcp && props.showFloorUnderlay ? { underlayBelow: true } : {}),
      ...(props.detailLevel && props.detailLevel !== "medium" ? { detailLevel: props.detailLevel } : {}),
      ...(chosen && Object.keys(chosen).length > 0 ? { linkedStoreys: chosen } : {}),
      ...detailOf(view),
    };
  }
  if ((view.viewType === "section" || view.viewType === "elevation") && props.section) return { kind: "section", cut: props.section, ...detailOf(view) };
  return null;
}

export function sheetReferenceOf(plan: ReferencePlan): SheetReference {
  return { plan, pen: "medium", tone: "ink", strokes: REFERENCE_STROKES };
}

/** A cut's answer as a view's backgrounds, carrying the linked elements its dimensions name (on the first background, or on one with no linework). */
export function sheetReferencesOf(plans: readonly ReferencePlan[], linkedAnchors: readonly LinkedReferenceModel[] = []): SheetReference[] {
  const refs = plans.map(sheetReferenceOf);
  if (linkedAnchors.length === 0) return refs;
  const [first, ...rest] = refs;
  return first ? [{ ...first, linkedAnchors }, ...rest] : [anchorOnlyReference(linkedAnchors)];
}
