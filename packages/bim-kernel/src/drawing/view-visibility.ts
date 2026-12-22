import { disciplineCovers, disciplineDef } from "../disciplines/registry";
import { DOCUMENT_ZONE } from "../commands/views";
import { resolveViewProps } from "../documents";
import { modelLevels, viewFloorMm, viewLevelNames, viewModelLevel } from "../levels";
import { levelOf } from "../fields/providers/level-room";
import { forEachPartitionMember, partitionMembers, partitionOf } from "../partition";
import { displayContextOf, displayResolver, type DisplayResolver } from "../organization/model";
import { elementValues, elementsOfKind, recordsOfKinds } from "../store";
import { type BimElement, type Level, type ModelState, type ViewElement } from "../types";
import { kindRowOf, storedField } from "../kinds";
import { elementKindTable } from "../registry/element-kind-point";
import { isBuildingStoryLevel, isRoofDatumLevel } from "../routing/levels-across";
import { elementLook } from "../categories/element";
import { elementSolid, kindHasBody } from "./solids";
import { columnVerticalSpan } from "../placement/top-tie";

/** The view's group and phase display for each element. */
export function organizationDisplay(model: ModelState, view: ViewElement): DisplayResolver {
  return displayResolver(model, displayContextOf(view));
}

/**
 * A plan drawn for one discipline leaves out the runs (segments and fittings)
 * of every other registered discipline that isn't an underlay (the building:
 * `DisciplineDef.underlay`). Another discipline's equipment stays, halftone,
 * because the plan's own work connects to it. An element with no partition,
 * or of a discipline this model's set doesn't register, is never left out.
 */
export function leftOutOfDisciplineView(view: Pick<ViewElement, "props">, el: BimElement): boolean {
  if (el.kind !== "run_segment" && el.kind !== "run_fitting") return false;
  const discipline = view.props?.discipline;
  const own = el.partition?.discipline;
  if (!discipline || !own || disciplineCovers(discipline, own)) return false;
  const def = disciplineDef(own);
  return def !== null && def.underlay !== true;
}

/**
 * Elements on the view's level (all of them when the view has none), read
 * through the shared partition index. The view's level matches every model
 * level on the same floor (name ignoring case and punctuation, or elevation),
 * so ductwork routed on "Level 1" draws in a plan of the linked storey "LEVEL 1".
 */
/** Model elements a view draws from: its level's (same-floor levels too), or everything when it has none. */
export function viewLevelElements(model: ModelState, view: ViewElement): BimElement[] {
  return levelElements(model, view);
}

/** Elements drawn in `view` (honouring view templates, discipline, category/system visibility, view range, reached elements from adjacent levels, and phase filters). */
export function visibleViewLevelElements(model: ModelState, rawView: ViewElement, onlyIds?: ReadonlySet<string>): BimElement[] {
  const view = rawView.props?.viewTemplateId ? { ...rawView, props: resolveViewProps(model.elements, rawView).props } : rawView;
  const shownAs = organizationDisplay(model, view);
  const isPlan = view.viewType === "floor_plan" || view.viewType === "ceiling_plan";
  const outsideRange = isPlan ? planViewRangeExcludes(model, view) : null;
  // Narrow a sparse query before collecting a floor. The complete model still
  // resolves types, datums, phases and hosts for every selected record.
  const selected = onlyIds && Array.from(onlyIds, id => model.elements[id]).filter((el): el is BimElement => !!el);
  const others = isPlan ? otherLevelReach(model, view, selected).map(x => x.el) : [];
  const reached = others.length > 0 ? new Set(others.map((e) => e.id)) : null;
  const own = levelElements(model, view, selected);
  const candidates = others.length === 0 ? own : [...own, ...others];
  const seen = new Set<string>();
  const out: BimElement[] = [];
  for (const el of candidates) {
    if (seen.has(el.id)) continue;
    seen.add(el.id);
    if ("deleted" in el && el.deleted) continue;
    if (isPlan && leftOutOfDisciplineView(view, el)) continue;
    if (!elementLook(model, view, el).visible) continue;
    if (!reached?.has(el.id) && outsideRange?.(el)) continue;
    if (!shownAs(el).visible) continue;
    out.push(el);
  }
  return out;
}

export function levelElements(model: ModelState, view: ViewElement, selected?: BimElement[]): BimElement[] {
  const names = viewLevelNames(model, view.props?.level, view.props?.levelElevationMm);
  if (!names) return selected ?? elementValues(model.elements);
  const own = selected ? selected.filter(el => names.has(partitionOf(el).level)) : partitionMembers(model, (p) => names.has(p.level));
  // Structural grids are vertical 3D datum planes that appear on every floor plan and RCP;
  // floor plans also include level-spanning elements (`KindRow.spansLevels`) from the level below.
  if (view.viewType === "floor_plan" || view.viewType === "ceiling_plan") {
    const grids = selected ? selected.filter(el => el.kind === "grid") : elementsOfKind(model.elements, "grid");
    const columns = selected ? selected.filter(el => el.kind === "column") : elementsOfKind(model.elements, "column");
    const spanningKinds = view.viewType === "floor_plan" ? elementKindTable().kinds.filter((k) => kindRowOf(k)?.spansLevels) : [];
    const spanning = selected ? selected.filter(el => spanningKinds.includes(el.kind)) : recordsOfKinds(model.elements, spanningKinds);
    if (grids.length > 0 || spanning.length > 0 || columns.length > 0) {
      const seen = new Set(own.map((e) => e.id));
      for (const g of grids) {
        if (!seen.has(g.id)) {
          own.push(g);
          seen.add(g.id);
        }
      }
      const viewLvl = viewModelLevel(model, view.props?.level);
      if (viewLvl && columns.length > 0) {
        for (const col of columns) {
          if (seen.has(col.id)) continue;
          const span = columnVerticalSpan(model.elements, col, ownFloor(model, col, 0));
          if (span.baseZMm < viewLvl.elevationMm - 1 && span.topZMm > viewLvl.elevationMm + 1) {
            own.push(col);
            seen.add(col.id);
          }
        }
      }
      if (spanning.length > 0 && viewLvl) {
        const allLevels = modelLevels(model).sort((a, b) => a.elevationMm - b.elevationMm);
        const idx = allLevels.findIndex((l) => l.id === viewLvl.id);
        // Prefer the nearest building story below (skipping non-story ceiling datums).
        let below: (typeof allLevels)[number] | undefined;
        for (let i = idx - 1; i >= 0; i--) {
          const candidate = allLevels[i];
          if (candidate && isBuildingStoryLevel(candidate)) {
            below = candidate;
            break;
          }
        }
        if (!below && idx > 0) below = allLevels[idx - 1];
        for (const el of spanning) {
          if (seen.has(el.id)) continue;
          const topLevelId = storedField(el, "topLevelId");
          const landsHere = topLevelId === viewLvl.id || (!topLevelId && below && storedField(el, "levelId") === below.id);
          if (landsHere) {
            own.push(el);
            seen.add(el.id);
          }
        }
      }
    }
  }
  return own;
}

/** Floor elevation a view draws from (the live canvas cuts from the same one); zero when nothing says. */
export function viewFloor(model: ModelState, view: ViewElement): number {
  return viewFloorMm(model, view.props?.level, view.props?.levelElevationMm) ?? 0;
}

/** The floor an element stands on in a view that spans levels (a section, a 3D view): its own level's, else the view's. */
export function ownFloor(model: ModelState, el: BimElement, fallbackMm: number): number {
  return levelOf(model.elements, el)?.elevationMm ?? fallbackMm;
}

/**
 * The heights a plan shows, absolute mm: from its bottom less the view depth
 * up to its top. Supports Revit-standard level-relative top planes:
 * - `viewTopRef: "unlimited"` -> no upper clip (`highMm: null`)
 * - `viewTopRef: "level_above"` -> next story/roof above + optional `viewTopMm` offset (default 0)
 * - `viewTopRef: "associated_level"` (or unset with `viewTopMm !== undefined`) -> `floorMm + viewTopMm`
 * - Both unset -> `highMm: null` (legacy plans draw everything on their level; `planReachRange` uses `planAutoTopLimit`).
 */
export function planHeightRange(
  view: Pick<ViewElement, "viewType" | "props">,
  floorMm: number,
  model?: ModelState,
): { readonly lowMm: number | null; readonly highMm: number | null } {
  const props = view.props ?? {};
  const isPlan = view.viewType === "floor_plan" || view.viewType === "ceiling_plan";
  if (!isPlan) return { lowMm: null, highMm: null };
  const lowMm = props.viewBottomMm === undefined ? null : floorMm + props.viewBottomMm - (props.viewDepthMm ?? 0);
  if (props.viewTopRef === "unlimited") {
    return { lowMm, highMm: null };
  }
  if (props.viewTopRef === "level_above") {
    const refElevation = model ? planAutoTopLimit(model, floorMm).elevationMm : floorMm + STOREY_REACH_MM;
    return { lowMm, highMm: refElevation + (props.viewTopMm ?? 0) };
  }
  return {
    lowMm,
    highMm: props.viewTopMm === undefined ? null : floorMm + props.viewTopMm,
  };
}

/**
 * A plan's view range as one test, shared by the printed plan and the live
 * model so the two always agree: true when an element with a body lies wholly
 * below the view's bottom (less its depth) or wholly above its top. Null when
 * the view sets no range (every element on its levels shows).
 */
export function planViewRangeExcludes(model: ModelState, view: Pick<ViewElement, "viewType" | "props">): ((el: BimElement) => boolean) | null {
  const floor = viewFloorMm(model, view.props?.level, view.props?.levelElevationMm) ?? 0;
  const range = planHeightRange(view, floor, model);
  if (range.lowMm === null && range.highMm === null) return null;
  return (el) => {
    const z = cachedHeightRange(model, el, floor) ?? cachedMemberHeightRange(model, el);
    return z !== null && ((range.lowMm !== null && z[1] < range.lowMm) || (range.highMm !== null && z[0] > range.highMm));
  };
}

/** Touching a plan's range at one end is not reaching into it (a wall that stops at the floor above). */
const REACH_EPS_MM = 1;

/**
 * The automatic upper height limit of a plan view when `viewTopMm` is unset:
 * - If another building story exists above this level, stop at the lowest
 *   building story above (multi-story separation).
 * - Otherwise, if one or more roof levels exist above this level (including
 *   stepped high-bay roofs like Low Roof / High Roof), reach up to the highest
 *   roof so high-bay runs beneath a stepped roof are not silently clipped by a
 *   partial ceiling datum or lower roof.
 * - Otherwise fall back to `floor + STOREY_REACH_MM`.
 */
export function planAutoTopLimitForLevels(
  levels: readonly Level[],
  floorMm: number,
): { readonly elevationMm: number; readonly levelName: string | null } {
  let nextStory: { readonly elevationMm: number; readonly name: string } | null = null;
  let highestRoof: { readonly elevationMm: number; readonly name: string } | null = null;
  for (const l of levels) {
    if (l.elevationMm <= floorMm + REACH_EPS_MM) continue;
    if (isBuildingStoryLevel(l)) {
      if (!nextStory || l.elevationMm < nextStory.elevationMm) {
        nextStory = { elevationMm: l.elevationMm, name: l.name };
      }
    } else if (isRoofDatumLevel(l)) {
      if (!highestRoof || l.elevationMm > highestRoof.elevationMm) {
        highestRoof = { elevationMm: l.elevationMm, name: l.name };
      }
    }
  }
  if (nextStory) return { elevationMm: nextStory.elevationMm, levelName: nextStory.name };
  if (highestRoof) return { elevationMm: highestRoof.elevationMm, levelName: highestRoof.name };
  return { elevationMm: floorMm + STOREY_REACH_MM, levelName: null };
}

export function planAutoTopLimit(
  model: ModelState,
  floorMm: number,
): { readonly elevationMm: number; readonly levelName: string | null } {
  return planAutoTopLimitForLevels(modelLevels(model), floorMm);
}

/**
 * The heights a plan draws other levels' work from, absolute mm: its view
 * range where it sets one; otherwise from its floor up to the next building
 * story (or highest roof above on a top/single-story floor, else a storey's reach).
 */
export function planReachRange(model: ModelState, rawView: Pick<ViewElement, "viewType" | "props">): { readonly lowMm: number; readonly highMm: number } | null {
  const view = rawView.props?.viewTemplateId ? { ...rawView, props: resolveViewProps(model.elements, rawView).props } : rawView;
  const isPlan = view.viewType === "floor_plan" || view.viewType === "ceiling_plan";
  if (!isPlan || !view.props?.level) return null;
  const floor = viewFloorMm(model, view.props.level, view.props.levelElevationMm) ?? 0;
  const range = planHeightRange(view, floor, model);
  const auto = planAutoTopLimit(model, floor);
  const highMm = view.props?.viewTopRef === "unlimited" ? floor + STOREY_REACH_MM * 4 : (range.highMm ?? auto.elevationMm);
  return { lowMm: range.lowMm ?? floor, highMm };
}

/**
 * Elements standing on other levels that reach into a plan's height range:
 * RTUs hosted on "ROOF LOW POINT" show on the ROOF plan. Read through the
 * partition index, never the whole model: only the levels whose floor lies
 * inside the range, and the one level just below it (what stands on it rises
 * into the range), are opened; then each candidate's own heights decide,
 * read from a cache that lives as long as the element record does.
 */
export function otherLevelElementsInRange(model: ModelState, view: Pick<ViewElement, "viewType" | "props">): BimElement[] {
  return otherLevelReach(model, view).map((x) => x.el);
}

/**
 * An element's heights by its record, with what else they were read from: the
 * floor of its level (a level that moves gets a new floor) and its type's
 * record (a type made taller is a new record). Records never change in place.
 */
const HEIGHTS = new WeakMap<BimElement, { readonly floorMm: number; readonly type: BimElement | undefined; readonly z: readonly [number, number] | null }>();

function cachedHeightRange(model: ModelState, el: BimElement, floorMm: number): readonly [number, number] | null {
  const type = "typeId" in el && typeof el.typeId === "string" ? model.elements[el.typeId] : undefined;
  const held = HEIGHTS.get(el);
  if (held && held.floorMm === floorMm && held.type === type) return held.z;
  const z = elementHeightRange(model, el, floorMm);
  HEIGHTS.set(el, { floorMm, type, z });
  return z;
}

/**
 * A framing or foundation member's heights from its class body, measured from its own level's floor; null for any other
 * element or one with no body. Only the plan's own range test reads it: work on other levels still reaches into a plan
 * by `otherLevelReach`, as it always has.
 */
function memberHeightRange(model: ModelState, el: BimElement): [number, number] | null {
  if (!RANGE_CLIPPED_MEMBER_KINDS.has(el.kind)) return null;
  const solid = elementSolid(model, el, ownFloor(model, el, 0));
  if (!solid) return null;
  let lo = Infinity;
  let hi = -Infinity;
  const take = (z: number) => {
    if (z < lo) lo = z;
    if (z > hi) hi = z;
  };
  for (const piece of solid.pieces) for (const q of [...piece.r0, ...piece.r1]) take(q.z);
  if (solid.mesh) for (let i = 2; i < solid.mesh.positions.length; i += 3) take(solid.mesh.positions[i] ?? 0);
  return Number.isFinite(lo) ? [lo, hi] : null;
}

const MEMBER_HEIGHTS = new WeakMap<BimElement, { readonly floorMm: number | undefined; readonly type: BimElement | undefined; readonly z: readonly [number, number] | null }>();

function cachedMemberHeightRange(model: ModelState, el: BimElement): readonly [number, number] | null {
  if (!RANGE_CLIPPED_MEMBER_KINDS.has(el.kind)) return null;
  const floorMm = levelOf(model.elements, el)?.elevationMm;
  const type = "typeId" in el && typeof el.typeId === "string" ? model.elements[el.typeId] : undefined;
  const held = MEMBER_HEIGHTS.get(el);
  if (held && held.floorMm === floorMm && held.type === type) return held.z;
  const z = memberHeightRange(model, el);
  MEMBER_HEIGHTS.set(el, { floorMm, type, z });
  return z;
}

/** Each element with the floor of the level it stands on (legacy walls and columns are placed from it). */
export function otherLevelReach(model: ModelState, view: Pick<ViewElement, "viewType" | "props">, selected?: readonly BimElement[]): Array<{ readonly el: BimElement; readonly floorMm: number }> {
  const reach = planReachRange(model, view);
  if (!reach) return [];
  const own = viewLevelNames(model, view.props?.level, view.props?.levelElevationMm) ?? new Set<string>();
  const others = modelLevels(model).filter((l) => !own.has(l.name));
  let belowStory = -Infinity;
  let belowAny = -Infinity;
  for (const l of others) {
    if (l.elevationMm <= reach.lowMm + REACH_EPS_MM) {
      if (l.elevationMm > belowAny) belowAny = l.elevationMm;
      if (isBuildingStoryLevel(l) && l.elevationMm > belowStory) belowStory = l.elevationMm;
    }
  }
  // Drop to at least the nearest building story below `reach.lowMm` so an intermediate ceiling
  // datum (e.g. L1 Ceiling at 9'-0") never blocks elements hosted on the story below (Level 1)
  // that rise into this floor's under-slab / floor-plan range.
  const below = belowStory > -Infinity ? belowStory : belowAny;
  const floors = new Map<string, number>();
  for (const l of others) if (l.elevationMm <= reach.highMm && l.elevationMm >= below) floors.set(l.name, l.elevationMm);
  if (floors.size === 0) return [];
  const out: Array<{ el: BimElement; floorMm: number }> = [];
  const accepts = (p: ReturnType<typeof partitionOf>) => p.zone !== DOCUMENT_ZONE && floors.has(p.level);
  const addIfReached = (el: BimElement) => {
    const floorMm = floors.get(partitionOf(el).level);
    if (floorMm === undefined) return;
    const z = cachedHeightRange(model, el, floorMm);
    if (z !== null && z[1] > reach.lowMm + REACH_EPS_MM && z[0] < reach.highMm - REACH_EPS_MM) out.push({ el, floorMm });
  };
  if (selected) {
    for (const el of selected) if (accepts(partitionOf(el))) addIfReached(el);
  } else {
    forEachPartitionMember(model, accepts, addIfReached);
  }
  return out;
}

/**
 * Framing and foundation members have no kind-row solid, but their class bodies state a real height. A view range
 * clips them by it, measured from their own level's floor: a brace filed under the foundation level but raised to the
 * roof is above a foundation plan's top, and a beam below its bottom is under it.
 */
const RANGE_CLIPPED_MEMBER_KINDS: ReadonlySet<string> = new Set(["beam", "column", "component"]);

/** The plan and its script report suppress the same member tags. Other tags retain their independent display. */
export function planTagDrawn(host: BimElement | undefined, hostsDrawn: ReadonlySet<string>): boolean {
  return !host || !RANGE_CLIPPED_MEMBER_KINDS.has(host.kind) || hostsDrawn.has(host.id);
}

/** Lowest and highest point of an element with a body, mm; null for drafting-like kinds that always draw on their level. */
export function elementHeightRange(model: ModelState, el: BimElement, floorMm: number): [number, number] | null {
  if (!kindHasBody(el.kind)) return null;
  const solid = elementSolid(model, el, floorMm);
  if (solid) {
    let lo = Infinity;
    let hi = -Infinity;
    const take = (z: number) => {
      if (z < lo) lo = z;
      if (z > hi) hi = z;
    };
    for (const piece of solid.pieces) for (const q of [...piece.r0, ...piece.r1]) take(q.z);
    if (solid.mesh) for (let i = 2; i < solid.mesh.positions.length; i += 3) take(solid.mesh.positions[i] ?? 0);
    if (Number.isFinite(lo)) return [lo, hi];
  }
  // A symbol-only part with no 3D solids still sits at its level elevation + offset, so plan view range clips it accurately.
  if (el.kind === "part" && el.planned === undefined) {
    const z = ownFloor(model, el, floorMm) + el.offsetMm;
    return [z, z];
  }
  return null;
}

/** Highest an element stands above its level's floor and still belongs to that storey (the storey's own height, generously). */
export const STOREY_REACH_MM = 40 * 304.8;
