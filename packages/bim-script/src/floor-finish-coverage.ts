// SPDX-License-Identifier: Apache-2.0
import {
  isReadonlyArray,
  HOST_VOID_POINT, areaOf, areaPlacementMatchesOutline, asElementId, elementsOfKind, flatSlabTopOffsetMm, hostedIds, isLiveElement, planAreaCoverage, roundVec,
  type AreaPlacement, type BimElement, type ModelState, type PlanAreaCoverage, type Vec2,
} from "@permitzip/bim-kernel";
import { activePackSet } from "@permitzip/bim-kernel/packs";
import { measure, measureIn, type Measure } from "@permitzip/bim-units";
import type { ScriptContext } from "./context";
import type { PlanPoint } from "./kit-building";
import { knownOptionKeys } from "./option-keys";
import { sliceHoldsAll, type ModelSlice } from "./slice";
import { onUneditedInput } from "./working";

interface FinishZone {
  readonly levelId: string;
  readonly outline: readonly PlanPoint[];
  /** Height of the finish surface above the level. Defaults to the level datum. */
  readonly offset?: Measure;
}

export interface FloorFinishCoverageSpec {
  readonly target: { readonly roomId: string } | { readonly zone: FinishZone };
  /** Only name saved areas known to represent the finish itself. */
  readonly finishIds: readonly string[];
  /** Closed polygons to remove from the target, in the same plane. */
  readonly exclusions?: readonly (readonly PlanPoint[])[];
  /** Total uncovered area allowed. Defaults to one square millimetre. */
  readonly tolerance?: Measure;
}

export type FloorFinishCoverage =
  | { readonly status: "not_verified"; readonly reason: string }
  | (PlanAreaCoverage & {
      readonly status: "pass" | "fail";
      readonly levelId: string;
      readonly offset: Measure;
      readonly finishIds: readonly string[];
      readonly tolerance: Measure;
    });

const specKeys = knownOptionKeys<FloorFinishCoverageSpec>({ target: true, finishIds: true, exclusions: true, tolerance: true });
const zoneKeys = knownOptionKeys<FinishZone>({ levelId: true, outline: true, offset: true });
type Surface = Pick<AreaPlacement, "outline" | "holes" | "offsetMm" | "levelId">;
const unknown = (reason: string): FloorFinishCoverage => ({ status: "not_verified", reason });
const validId = (id: string) => typeof id === "string" && id.trim().length > 0;
const mm = (m: Measure) => m?.kind === "length" && Number.isFinite(m.value) ? measureIn(m, "mm") : NaN;
const polygon = (points: readonly PlanPoint[]): Vec2[] => isReadonlyArray(points) && points.length <= 512
  ? points.map(p => ({ x: mm(p?.x), y: mm(p?.y) })) : [];

function saved(model: ModelState, id: string): BimElement | undefined {
  if (!validId(id)) return undefined;
  const el = Object.hasOwn(model.elements, id) ? model.elements[id] : undefined;
  return el && isLiveElement(el) && el.id === id ? el : undefined;
}

/** A missing registered cutter or a cut we cannot reproduce invalidates the proof. */
function cutProblem(model: ModelState, slice: ModelSlice, host: BimElement): string | undefined {
  const kinds = activePackSet().items(HOST_VOID_POINT).filter(row => row.hostKinds.includes(host.kind)).map(row => row.kind);
  if (kinds.some(kind => !sliceHoldsAll(slice, kind))) return "Read all registered cutter kinds or use reads.all to check for hosted cuts.";
  if (kinds.length && hostedIds(model.elements, host.id).some(id => kinds.includes(model.elements[id]!.kind))) {
    return `A hosted cut may change ${host.id}. Only openings in the saved polygon are supported.`;
  }
  return undefined;
}

function targetSurface(model: ModelState, slice: ModelSlice, target: FloorFinishCoverageSpec["target"]): Surface | string {
  if (!target || typeof target !== "object" || Object.keys(target).length !== 1 || ("roomId" in target) === ("zone" in target)) return "Choose a room or a closed zone.";
  if ("zone" in target) {
    const z = target.zone;
    if (!validId(z?.levelId)) return "Give the zone a saved level ID.";
    if (Object.keys(z).some(k => !zoneKeys.has(k))) return "Give the zone a levelId, outline and optional offset. List exclusions separately.";
    return { levelId: asElementId(z.levelId), offsetMm: z.offset === undefined ? 0 : mm(z.offset), outline: polygon(z.outline) };
  }
  const el = saved(model, target.roomId);
  if (!el || (el.kind !== "room" && el.kind !== "space")) return "Read a saved room or space by ID, or supply a closed zone.";
  const problem = cutProblem(model, slice, el);
  if (problem) return problem;
  if (el.kind === "space") {
    const b = el.bounds;
    if (!el.levelId || (b?.kind !== "outline" && b?.kind !== "bounded") ||
      (b.kind === "bounded" && (b.open || b.levelId !== el.levelId))) return "The space has no current closed outline. Supply a finish zone.";
    return { levelId: el.levelId, offsetMm: 0, outline: b.outline };
  }
  if (el.placement !== undefined) {
    const p = el.placement;
    if (p?.kind !== "area" || p.slope !== undefined || p.vertical !== "bottom" || !areaPlacementMatchesOutline(el.outline, p)) return "Read a flat room floor with a consistent outline.";
    return { ...p, outline: el.outline };
  }
  // Older native rooms only carry a level name. A fuzzy or partial match is unsafe.
  const levels = elementsOfKind(model.elements, "level").filter(l => l.name === el.partition?.level);
  if (levels.length !== 1) return "The room's level is missing or ambiguous. Supply a zone on a known level.";
  return { levelId: levels[0]!.id, offsetMm: 0, outline: el.outline };
}

function finishSurface(model: ModelState, slice: ModelSlice, id: string): Surface | string {
  const el = saved(model, id);
  if (!el) return `Read the saved finish ${id} by ID.`;
  const finishSlab = el.kind === "slab" && el.classId === "arch.slab";
  const finishComponent = el.kind === "component" && el.category === "floor_finish";
  if (!finishSlab && !finishComponent) {
    return `Choose a finish area for ${id}. Structural decks and other element kinds cannot establish finish coverage.`;
  }
  const p = el.placement;
  if (p?.kind !== "area" || p.slope !== undefined || !Number.isFinite(p.offsetMm)) return `Finish ${id} needs a saved flat area placement.`;
  const problem = cutProblem(model, slice, el);
  if (problem) return problem;
  if (el.kind === "component") return p.vertical === "top" ? p : `Finish ${id} needs a known top face.`;
  if (!["top", "bottom", "center"].includes(p.vertical) || !Number.isFinite(el.thickness) || el.thickness <= 0 || !areaPlacementMatchesOutline(el.outline, p)) {
    return `Check the outline and thickness of finish ${id}. Its top face is uncertain.`;
  }
  return { ...p, outline: el.outline, offsetMm: flatSlabTopOffsetMm(el) };
}

export function floorFinishCoverage(ctx: ScriptContext, spec: FloorFinishCoverageSpec): FloorFinishCoverage {
  return onUneditedInput(ctx, "checks.floorFinishCoverage", (model, slice) => {
    if (!model || !slice) return unknown("Run this check on the saved input before staging any edits.");
    if (!sliceHoldsAll(slice, "level")) return unknown("Set reads.levels to true to compare the saved levels.");
    if (!isReadonlyArray(spec?.finishIds) || !spec.finishIds.length || spec.finishIds.length > 64 || !spec.finishIds.every(validId)) {
      return unknown("Supply 1 to 64 explicit saved finish IDs.");
    }
    if (Object.keys(spec).some(k => !specKeys.has(k))) return unknown("Use target, finishIds, exclusions and tolerance for this check.");
    const tolerance = spec.tolerance === undefined ? measure("area", 1, "mm2") : spec.tolerance;
    if (tolerance?.kind !== "area" || !Number.isFinite(tolerance.value) || tolerance.value < 0) return unknown("Use a finite, nonnegative area tolerance.");
    const target = targetSurface(model, slice, spec.target);
    if (typeof target === "string") return unknown(target);
    const level = saved(model, target.levelId);
    if (level?.kind !== "level" || !Number.isFinite(level.elevationMm) || !Number.isFinite(target.offsetMm)) return unknown("Read the target level and supply a valid floor offset.");
    const exclusions = spec.exclusions === undefined ? [] : spec.exclusions;
    if (!isReadonlyArray(exclusions) || exclusions.length > 64) return unknown("Supply at most 64 closed exclusion polygons.");
    const finishIds = [...new Set(spec.finishIds)].sort();
    const finishes: Surface[] = [];
    for (const id of finishIds) {
      const finish = finishSurface(model, slice, id);
      if (typeof finish === "string") return unknown(finish);
      // Allow floating-point conversion noise only. Area tolerance never changes the plane.
      const noise = 8 * Number.EPSILON * Math.max(1, Math.abs(target.offsetMm), Math.abs(finish.offsetMm));
      if (finish.levelId !== target.levelId || !Number.isFinite(finish.offsetMm) || Math.abs(finish.offsetMm - target.offsetMm) > noise) {
        return unknown(`Finish ${id} must be on the target level and floor plane.`);
      }
      finishes.push(finish);
    }
    const result = planAreaCoverage(target, Array.from(exclusions, r => ({ outline: polygon(r) })), finishes);
    if (typeof result === "string") return unknown(result);
    // Area placements mirror their rounded centroid to the component anchor.
    // An older move may have updated only that anchor, leaving a stale polygon.
    // Check after ring validation so malformed inputs still return a reason.
    for (const id of finishIds) {
      const el = model.elements[id];
      if (el?.kind !== "component" || el.placement?.kind !== "area") continue;
      const center = areaOf(el.placement).centroid;
      const anchor = center && roundVec(center);
      if (!anchor || anchor.x !== el.position?.x || anchor.y !== el.position?.y) {
        return unknown(`Finish ${id} has inconsistent position and area. Reapply its area placement before checking coverage.`);
      }
    }
    return {
      status: result.uncoveredArea.value <= tolerance.value ? "pass" : "fail",
      levelId: target.levelId, offset: measure("length", target.offsetMm, "mm"), finishIds, tolerance, ...result,
    };
  });
}
