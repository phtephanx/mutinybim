// SPDX-License-Identifier: Apache-2.0
import {
  activeClassRegistry, add, classSolidsFace, cross, distance, dot, hostedIds, isLiveElement,
  layerSetOf, layerSetThicknessMm, lineJoinsOf, materialIn, scale, sub, tiltedZ, unit,
  type BimElement, type ElementCore, type ModelState, type Vec2, type Wall,
} from "@permitzip/bim-kernel";
import { aabbOfPoints, feet, growAabb, type PlanarPlate, type RuleContext, type RuleDef } from "@permitzip/bim-lint";
import { CREATION_ONLY_VALUES } from "./creation-only";
import { ROOF_KIND, type RoofRecord } from "./kinds";
import { singlePlaneRoof } from "./single-plane-roof";

const RULE = "architecture.continuous_surface_split";
const FULL_READ = "Read the complete model (reads.all) to check continuous surfaces for cuts and junctions.";
// Round-off only. A clearance tolerance must never bridge a real gap.
const EPS_MM = 1e-6;
const materialIds = ["material.id", "material.exterior_id", "material.interior_id", "material.top_id", "material.bottom_id"];
type Elements = ModelState["elements"];

/** Require an actual resolved build-up. Equal names or default dimensions alone prove nothing. */
function assembly(elements: Elements, el: BimElement, thickness: number) {
  // Native add-on records can also carry instance values and a type.
  if (!isLiveElement(el)) return null;
  const core = el as ElementCore;
  if (core.locked || core.provenance || core.classification || core.constructionStageId ||
      (core.classId && core.classId !== (el.kind === "wall" ? "arch.wall" : "arch.roof"))) return null;
  // A type can carry a joint marker too. Limit this first pass to familiar
  // assembly parameters and shared wall function.
  if (core.typeId !== undefined) {
    const type = elements[core.typeId];
    if (!isLiveElement(type) || type.kind !== "element_type" || type.classification ||
        (type.forKinds && !type.forKinds.includes(el.kind))) return null;
    for (const [key, value] of Object.entries(type.values ?? {})) {
      if (key === "material.layer_set" || (el.kind === "wall" && key === "architecture.wall_function")) continue;
      if (!materialIds.includes(key) || typeof value !== "string" || !materialIn(elements, value)) return null;
    }
  }
  const layers = layerSetOf(elements, el);
  if (!layers || Math.abs(layerSetThicknessMm(layers) - thickness) > EPS_MM ||
      !layers.layers.every(layer => materialIn(elements, layer.materialId)) ||
      classSolidsFace(el, elements, activeClassRegistry()) || hostedIds(elements, el.id).length) return null;

  // Unknown instance parameters can mark joints or a deliberate split. Do not
  // interpret them as agreement, even when both elements carry the same tag.
  const values = core.values ?? {};
  const geometry = CREATION_ONLY_VALUES[el.kind] ?? [];
  if (Object.keys(values).some(key => key !== "material.layer_set" && !materialIds.includes(key) && !geometry.includes(key))) return null;
  const overrides = materialIds.map(key => values[key]);
  if (overrides.some(ref => ref !== undefined && (typeof ref !== "string" || !materialIn(elements, ref)))) return null;
  return JSON.stringify([core.typeId, layers.id, ...overrides]);
}

function comparable(ctx: RuleContext, a: BimElement, b: BimElement) {
  return a.id !== b.id && a.phaseCreated === b.phaseCreated && a.phaseDemolished === b.phaseDemolished &&
    a.groupId === b.groupId && ctx.coexists(a.id, b.id) && !ctx.joined(a.id, b.id);
}

function ask(ctx: RuleContext, a: BimElement, b: BimElement, level: string, p: Vec2, z: number) {
  ctx.emit({
    rule: RULE, severity: "info", elementIds: [a.id, b.id],
    at: { level, x_ft: feet(p.x, 5), y_ft: feet(p.y, 5), z_ft: feet(z, 5) },
    message: a.kind === "wall"
      ? "These wall elements form one continuous surface with matching height, orientation and assembly. Was the split intentional?"
      : "These roof elements form one continuous surface with matching slope, orientation and assembly. Was the split intentional?",
  });
}

/** Both verified convex rings are counterclockwise. Only opposing edges put
 * the interiors on opposite sides, ruling out overlap and duplicate outlines. */
function seam(a: PlanarPlate, b: PlanarPlate, minMm: number): Vec2 | null {
  const flat = { x: 0, y: 0 };
  if (distance(a.tilt?.rise ?? flat, b.tilt?.rise ?? flat) > 1e-12) return null;
  const sameHeight = (p: Vec2) => Math.abs(tiltedZ(a.z0, a.tilt, p) - tiltedZ(b.z0, b.tilt, p)) <= EPS_MM;
  for (const [i, p] of a.outline.entries()) {
    const q = a.outline[(i + 1) % a.outline.length];
    if (!p || !q) return null;
    const u = unit(sub(q, p));
    for (const [j, r] of b.outline.entries()) {
      const next = b.outline[(j + 1) % b.outline.length];
      if (!r || !next) return null;
      const start = sub(r, p), end = sub(next, p);
      if (Math.abs(cross(u, start)) > EPS_MM || Math.abs(cross(u, end)) > EPS_MM) continue;
      const lo = Math.max(0, dot(u, end)), hi = Math.min(distance(p, q), dot(u, start));
      if (hi - lo < minMm) continue;
      const at = (d: number) => add(p, scale(u, d));
      if (sameHeight(at(lo)) && sameHeight(at(hi))) return at((lo + hi) / 2);
    }
  }
  return null;
}

// Creation can preserve an unrecognized parameter while drawing a default
// shape. Only rely on the stored plane when the original inputs agree.
function matchesRoofInputs(roof: RoofRecord, values: ElementCore["values"]) {
  const form = values?.["architecture.roof_form"];
  if (form !== undefined && (typeof form !== "string" || form.toLowerCase() !== roof.form)) return false;
  const expected = (key: string, value: number | undefined) => values?.[key] === undefined || values[key] === value;
  return expected("architecture.base_offset_mm", roof.baseOffsetMm) &&
    expected("architecture.slope_rise", roof.slope?.rise ?? 0) &&
    expected("architecture.roof_slope_rise", roof.slope?.rise ?? 0) &&
    expected("architecture.slope_direction_deg", roof.slope?.directionDeg) &&
    expected("architecture.roof_slope_direction_deg", roof.slope?.directionDeg);
}

function roofCandidate(ctx: RuleContext, el: BimElement) {
  const { elements } = ctx.model;
  const plate = singlePlaneRoof(elements, el);
  if (!plate || "placement" in el || !matchesRoofInputs(plate.roof, (el as ElementCore).values)) return null;
  const key = assembly(elements, el, plate.roof.thicknessMm);
  return key ? { plate, key, levelId: plate.roof.levelId } : null;
}

function checkRoof(ctx: RuleContext, el: BimElement, minMm: number) {
  const cache = ctx.once(RULE, () => new Map<string, ReturnType<typeof roofCandidate>>());
  const candidate = (item: BimElement) => {
    if (!cache.has(item.id)) cache.set(item.id, roofCandidate(ctx, item));
    return cache.get(item.id);
  };
  const a = candidate(el);
  if (!a) return;
  const { outline, z0, z1, tilt } = a.plate;
  const box = aabbOfPoints(outline.flatMap(p => [z0, z1].map(z => ({ ...p, z: tiltedZ(z, tilt, p) }))));
  for (const s of ctx.surfacesNear(growAabb(box, EPS_MM))) {
    if (!s.elementId || s.kind !== "roof" || s.elementId === el.id) continue;
    const peer = ctx.model.elements[s.elementId];
    if (!isLiveElement(peer) || peer.kind !== el.kind || !comparable(ctx, el, peer)) continue;
    const b = candidate(peer);
    if (!b || a.levelId !== b.levelId || a.key !== b.key) continue;
    const p = seam(a.plate, b.plate, minMm);
    if (p) ask(ctx, el, peer, ctx.levelNameOf(el), p, tiltedZ(z1, tilt, p));
  }
}

function wallCandidate(elements: Elements, wall: Wall, minMm: number) {
  const p = wall.placement;
  if (p?.kind !== "line" || wall.bodyProfile || p.baseSurface || p.topSurface || p.topLevelId ||
      p.lateral !== "center" || p.vertical !== "bottom" || p.rollDeg ||
      !Number.isFinite(p.startOffsetMm) || p.startOffsetMm !== p.endOffsetMm ||
      !Number.isFinite(wall.height) || wall.height < minMm || !Number.isFinite(wall.thickness) || wall.thickness <= 0 ||
      distance(wall.start, p.start) > EPS_MM || distance(wall.end, p.end) > EPS_MM) return null;
  const level = elements[p.levelId];
  if (!isLiveElement(level) || level.kind !== "level" || !Number.isFinite(level.elevationMm)) return null;
  const key = assembly(elements, wall, wall.thickness);
  if (!key) return null;
  const line = lineJoinsOf(elements, wall.id);
  return line && { line, key, base: level.elevationMm + p.startOffsetMm, level };
}

function checkWall(ctx: RuleContext, wall: Wall, minMm: number) {
  const { elements } = ctx.model;
  const a = wallCandidate(elements, wall, minMm);
  if (!a) return;
  for (const end of a.line.cleanups) {
    if (end.style !== "butt" || end.with.length !== 1 || wall.endAttachments?.[end.end]) continue;
    const [peerId] = end.with;
    if (!peerId) continue;
    const peer = elements[peerId];
    if (peer?.kind !== "wall" || peer.height !== wall.height || peer.thickness !== wall.thickness ||
        peer.wallType !== wall.wallType || !comparable(ctx, wall, peer)) continue;
    const b = wallCandidate(elements, peer, minMm);
    if (!b || a.key !== b.key || a.base !== b.base || a.level.id !== b.level.id) continue;
    const other = b.line.cleanups[end.end === "start" ? 1 : 0];
    if (other.style !== "butt" || other.with.length !== 1 || other.with[0] !== wall.id || peer.endAttachments?.[other.end]) continue;
    // The join solver also cleans up nearby endpoints and small angles.
    const point = wall[end.end];
    if (distance(point, peer[other.end]) > EPS_MM || distance(a.line.u, b.line.u) > 1e-12) continue;
    ask(ctx, wall, peer, a.level.name, point, a.base + wall.height / 2);
  }
}

export const continuousSurfaceSplitRule: RuleDef = {
  id: RULE, title: "Check whether a continuous roof or wall was split intentionally", version: 1,
  pack: "architecture", coordinationGroup: "junctions", rank: 1295, severity: "info",
  scope: "element", kinds: ["wall", ROOF_KIND],
  params: {
    min_seam_mm: { type: "number", unit: "mm", min: 1, default: 300, description: "Minimum shared roof edge in plan or shared wall height." },
  },
  // A partial slice can hide a cutter or a third wall at the junction.
  partialModelReadIssue: () => FULL_READ,
  available: ctx => ctx.partial ? FULL_READ : null,
  run(ctx, el) {
    const minMm = Number(ctx.params.min_seam_mm);
    if (el.kind === "wall") checkWall(ctx, el, minMm);
    else checkRoof(ctx, el, minMm);
  },
};
