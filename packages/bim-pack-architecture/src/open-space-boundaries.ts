// SPDX-License-Identifier: Apache-2.0
import {
  add, boundarySegmentsOnLevel, boxOf, clipPolygonToConvex, componentBoxSpanMm, componentPlanOutline,
  coverageLevels, cross, distance, dot,
  elementLevel, elementsOfKind, findingRefId, findingSubjects, flatSlabTopOffsetMm, isLiveElement, keepsOwnHeight, localFindingId,
  organizationOf, outlineProblem, parseEdgeBoundaryOverrides, perp, phaseStatusAt, planAreaCoverage, pointInPolygon,
  roundVec, scale, slabMaterialProblem, spaceOutlines, SPACE_ROLE_KEY, sub, unit,
  type AreaPlacement, type BimElement, type Level, type ModelState, type Vec2,
} from "@permitzip/bim-kernel";
import { convexHull2, pointsInHeightBand } from "@permitzip/bim-lint";
import { measure, measureIn, type Measure } from "@permitzip/bim-units";
import { modelScene, type CodeScene } from "./building-code-geometry";

export interface OpenSpaceBoundariesSpec {
  /** A saved floor slab, independent of the space outlines. */
  readonly slabId: string;
  /** Selected native rooms or selected drawn spaces on that floor. */
  readonly spaceIds: readonly string[];
}

export interface OpenSpaceBoundary {
  readonly id: string;
  readonly subjects: readonly string[];
  readonly severity: "info";
  readonly words: string;
  /** Widest continuous run found, with a point halfway along it. */
  readonly width: Measure;
  readonly at: { readonly x: Measure; readonly y: Measure };
}

export type OpenSpaceBoundariesResult =
  | { readonly status: "not_verified"; readonly reason: string }
  | { readonly status: "checked"; readonly slabId: string; readonly levelId: string; readonly findings: readonly OpenSpaceBoundary[] };

type Ring = readonly Vec2[];
type Footprint = Pick<AreaPlacement, "outline" | "holes">;
type Region = Footprint & { id: string; kind: "space" | "room"; edges: readonly Edge[]; around: number };
type Edge = { start: Vec2; end: Vec2 };
type Cut = [from: number, to: number];
type Evidence = {
  floor: Footprint & { id: string }; z: number; scene: CodeScene; barriers: readonly Ring[];
  present: (el: BimElement | undefined) => boolean;
};
/** `doubt` is set only when floor or a body the model does not settle decides the answer. */
type Passage = { width: number; at: Vec2; doubt?: string };
const mm = (value: number) => measure("length", value, "mm");
// A conservative review filter, not an egress or accessibility standard.
const WIDTH_MM = 600;
const HEIGHT_MM = 2000;
const DEPTH_MM = WIDTH_MM / 2;
// A topping or finish ending this far above the datum is floor, not a divider.
const STEP_MM = 200;
// Saved corners sit on a 0.001 mm grid. A corner on a slanted side misses the
// line by under one step, so two sides of one line differ by under two.
const GRID_MM = 0.001;
const JOIN_MM = 2 * GRID_MM;
const FLOOR_CLASSES = ["arch.slab", "struct.floor_deck"];

function agrees(outline: Ring, placement: AreaPlacement): boolean {
  return Array.isArray(placement.outline) && placement.outline.length === outline?.length && placement.outline.every((p, i) => {
    if (!p) return false;
    const saved = roundVec(p);
    return saved.x === outline[i]?.x && saved.y === outline[i]?.y;
  });
}

function region(el: BimElement, level: Level, levels: ReturnType<typeof coverageLevels>): Region | string {
  const unknown = `Choose an occupied, independently drawn room or space on ${level.id} for ${el.id}.`;
  if (el.kind !== "space" && el.kind !== "room") return unknown;
  let outline: Ring;
  let holes: readonly Ring[] | undefined;
  if (el.kind === "space") {
    if (el.levelId !== level.id || el.parentId || el.bounds.kind !== "outline" ||
        (el.values?.[SPACE_ROLE_KEY] ?? "occupied") !== "occupied" || el.origin.kind === "from_linked_room") return unknown;
    outline = el.bounds.outline;
  } else {
    const p = el.placement;
    if (p && (p.kind !== "area" || p.slope || p.vertical !== "bottom" || p.offsetMm !== 0 || !agrees(el.outline, p))) return unknown;
    if ((p?.levelId ?? levels.levelIdsByName.get(el.partition?.level ?? "")) !== level.id) return unknown;
    outline = el.outline;
    holes = p?.holes;
  }
  const invalid = `Check the outline of ${el.id}. Use up to 128 corners.`;
  if (!Array.isArray(outline) || outline.length > 128) return invalid;
  // Keep the original edge indices, even on a clockwise ring.
  const overrides = parseEdgeBoundaryOverrides(el);
  const edges: Edge[] = [];
  let around = 0;
  for (const [i, start] of outline.entries()) {
    const end = outline[(i + 1) % outline.length];
    if (!start || !end) return invalid;
    const length = distance(start, end);
    around += length;
    if (!overrides.has(String(i)) && length > 0) edges.push({ start, end });
  }
  if (outlineProblem(outline)) return invalid;
  // Redundant vertices must not split a usable run into short fragments.
  // On a slanted side such a vertex is rounded to the grid.
  for (let i = edges.length - 1; i >= 0 && edges.length > 1; i--) {
    const prev = edges[(i + edges.length - 1) % edges.length], next = edges[i];
    if (!prev || !next) return invalid;
    const first = sub(prev.end, prev.start), chord = sub(next.end, prev.start);
    if (distance(prev.end, next.start) === 0 && dot(first, sub(next.end, next.start)) > 0 &&
        Math.abs(cross(chord, first)) <= GRID_MM * distance(prev.start, next.end)) {
      prev.end = next.end;
      edges.splice(i, 1);
    }
  }
  return { id: el.id, kind: el.kind, outline, holes, edges, around };
}

/** The positive common interval of two collinear sides, independent of winding. */
function shared(a: Edge, b: Edge): Edge | undefined {
  const axis = unit(sub(a.end, a.start));
  const x = sub(b.start, a.start), y = sub(b.end, a.start);
  const normal = perp(axis);
  const left = dot(x, axis), right = dot(y, axis);
  const lo = Math.max(0, Math.min(left, right));
  const hi = Math.min(distance(a.start, a.end), Math.max(left, right));
  if (hi - lo < WIDTH_MM) return undefined;
  // Measure the offset across the common run. A far end would magnify a
  // rounded corner by the length of the other side.
  const from = dot(x, normal), slope = (dot(y, normal) - from) / (right - left);
  if (Math.abs(from + slope * (lo - left)) > JOIN_MM || Math.abs(from + slope * (hi - left)) > JOIN_MM) return undefined;
  return { start: add(a.start, scale(axis, lo)), end: add(a.start, scale(axis, hi)) };
}

/** The widest run that the cuts leave open. */
function widest(cuts: readonly Cut[], length: number): Cut {
  let at = 0, open: Cut = [0, 0];
  for (const [lo, hi] of [...cuts, [length, length] as Cut].sort(([x], [y]) => x - y)) {
    if (lo - at > open[1] - open[0]) open = [at, lo];
    at = Math.max(at, hi);
  }
  return open;
}

/**
 * Project every missing or obstructed part of the crossing onto the shared
 * edge. A single station cannot prove continuous floor. A hole touching the
 * edge from either side removes its full width, even if its centre is clear.
 * Floor beyond the named slab and a body with no resolved shape are unknown.
 * They withhold the result only where reading them as open would ask.
 */
function passage({ start, end }: Edge, a: Region, b: Region, evidence: Evidence): Passage | string {
  const axis = unit(sub(end, start)), normal = perp(axis);
  const side = scale(normal, DEPTH_MM);
  const strip = [sub(start, side), sub(end, side), add(end, side), add(start, side)];
  const length = distance(start, end);
  const cuts: Cut[] = [], unknowns: { cut: Cut; reason: string }[] = [];
  function block(points: Ring, unknown?: string) {
    if (!points.length) return;
    const offsets = points.map(p => dot(sub(p, start), axis));
    const cut: Cut = [Math.max(0, Math.min(...offsets)), Math.min(length, Math.max(...offsets))];
    if (unknown) unknowns.push({ cut, reason: unknown });
    else cuts.push(cut);
  }
  // Require independent coverage by the floor and by the two rooms together.
  const gaps = (shapes: readonly Footprint[]) => {
    const found = planAreaCoverage({ outline: strip }, [], shapes);
    return typeof found === "string" ? found
      : found.regions.map(gap => gap.outline.map(p => ({ x: measureIn(p.x, "mm"), y: measureIn(p.y, "mm") })));
  };
  const floor = gaps([evidence.floor]), rooms = gaps([a, b]);
  if (typeof floor === "string") return floor;
  if (typeof rooms === "string") return rooms;
  const uncovered = `Slab ${evidence.floor.id} does not cover the shared edge of ${a.id} and ${b.id}. Name the floor slab under both spaces.`;
  // A hole is a saved void. Past the slab edge another slab may carry on.
  for (const gap of floor) block(gap, pointInPolygon(scale(gap.reduce(add), 1 / gap.length), evidence.floor.outline, 0) ? undefined : uncovered);
  // Rounded corners leave a sliver along the edge. It is not a gap.
  for (const gap of rooms) if (gap.some(p => Math.abs(dot(sub(p, start), normal)) > 2 * JOIN_MM)) block(gap);
  for (const barrier of evidence.barriers) block(clipPolygonToConvex(barrier, strip));

  const { minX, minY, maxX, maxY } = boxOf(strip);
  const solids = evidence.scene.near({
    min: { x: minX, y: minY, z: evidence.z }, max: { x: maxX, y: maxY, z: evidence.z + HEIGHT_MM },
  });
  for (const solid of solids) {
    const el = evidence.scene.model.elements[solid.id];
    // The clash shape keeps a wall whole across a door. A doorway is a
    // deliberate transition. A slab ending at the floor is support.
    if (solid.box.max.z <= evidence.z || !evidence.present(el)) continue;
    if (el?.kind === "slab" && FLOOR_CLASSES.includes(el.classId ?? "") && solid.box.max.z <= evidence.z + STEP_MM) continue;
    const pieces = solid.pieces();
    // The index sees the entire body. A low end outside this crossing must
    // not turn the high end of a sloping member into a divider.
    for (const piece of pieces) {
      const points = pointsInHeightBand(piece, evidence.z, HEIGHT_MM);
      if (points.length) block(clipPolygonToConvex(convexHull2(points), strip));
    }
    // A point fitting or an unloaded mesh has bounds but no reliable solid.
    const { min, max } = solid.box;
    if (!pieces.length) {
      block(clipPolygonToConvex([min, { x: max.x, y: min.y }, max, { x: min.x, y: max.y }], strip),
        `Cannot resolve the geometry of ${solid.id} beside the shared edge.`);
    }
  }

  const [from, to] = widest([...cuts, ...unknowns.map(u => u.cut)], length);
  const [lo, hi] = widest(cuts, length);
  // Name the unknown part inside the run that the known parts leave open.
  const doubt = to - from < WIDTH_MM && hi - lo >= WIDTH_MM
    ? (unknowns.find(({ cut }) => cut[1] > lo && cut[0] < hi) ?? unknowns[0])?.reason : undefined;
  return { width: to - from, at: add(start, scale(axis, (from + to) / 2)), ...(doubt ? { doubt } : {}) };
}

export function checkOpenSpaceBoundaries(model: ModelState, spec: OpenSpaceBoundariesSpec): OpenSpaceBoundariesResult {
  const unknown = (reason: string): OpenSpaceBoundariesResult => ({ status: "not_verified", reason });
  if (!Array.isArray(spec?.spaceIds) || spec.spaceIds.length > 8 || spec.spaceIds.some(id => typeof id !== "string" || !id.trim()) ||
      typeof spec.slabId !== "string" || Object.keys(spec).some(k => k !== "slabId" && k !== "spaceIds")) {
    return unknown("Supply a floor slabId and 2 to 8 spaceIds.");
  }
  const ids = findingSubjects(spec.spaceIds);
  if (ids.length < 2) return unknown("Select at least two distinct rooms or spaces.");
  const { elements } = model;
  const org = organizationOf(model);
  const present = (el: BimElement | undefined): el is BimElement => isLiveElement(el) &&
    ["existing", "new"].includes(phaseStatusAt(org, el, org.phases.length - 1));
  const slab = elements[spec.slabId];
  if (!present(slab) || slab.id !== spec.slabId || slab.kind !== "slab" || slab.placement?.kind !== "area" ||
      !FLOOR_CLASSES.includes(slab.classId ?? "")) return unknown("Name a saved floor slab.");
  const p = slab.placement;
  const level = elements[p.levelId];
  if (level?.kind !== "level" || !Number.isFinite(level.elevationMm) || p.slope || !Number.isFinite(p.offsetMm) ||
      !["top", "bottom", "center"].includes(p.vertical) || !Number.isFinite(slab.thickness) || slab.thickness <= 0 ||
      flatSlabTopOffsetMm(slab) !== 0 || !agrees(slab.outline, p)) return unknown("Choose a flat slab with its top at the level datum.");
  const problem = slabMaterialProblem(elements, slab);
  if (problem) return unknown(problem);

  const levels = coverageLevels(elementsOfKind(elements, "level"));
  const regions: Region[] = [];
  for (const id of ids) {
    const el = elements[id];
    if (!present(el) || el.id !== id) return unknown(`Read a current room or space for ${id}.`);
    const item = region(el, level, levels);
    if (typeof item === "string") return unknown(item);
    const first = regions[0];
    if (first && first.kind !== item.kind) return unknown("Check rooms and engineering spaces separately.");
    regions.push(item);
  }

  const boundaries = boundarySegmentsOnLevel(model, level.id);
  if ("refused" in boundaries) return unknown(boundaries.refused);
  const barriers: Ring[] = boundaries.filter(line => present(elements[line.elementId])).map(line => [line.start, line.end]);
  // The scene contains native solids and resolved parts. Standing component
  // boxes (furniture and casework) have a separate plan reader.
  for (const el of elementsOfKind(elements, "component")) {
    if (!keepsOwnHeight(el.category) || !present(el)) continue;
    const datum = elementLevel(elements, el);
    // Point offsets can put a cabinet on a different storey from its datum.
    // Match the solid query's (floor, floor + HEIGHT_MM] band in world coordinates.
    if (el.placement?.kind === "point" && datum?.id === el.placement.levelId) {
      const span = componentBoxSpanMm(el, datum.elevationMm);
      if (span && (span.bottomMm > level.elevationMm + HEIGHT_MM || span.topMm <= level.elevationMm)) continue;
    } else if (datum?.id !== level.id) {
      // A partition alone cannot establish clearance on its own storey.
      continue;
    }
    barriers.push(componentPlanOutline(el));
  }
  for (const space of elementsOfKind(elements, "space")) {
    if (space.levelId !== level.id || !present(space) || (space.values?.[SPACE_ROLE_KEY] ?? "occupied") === "occupied") continue;
    const rings = spaceOutlines(elements, space);
    if (!rings.length || rings.some(r => outlineProblem(r)) || (space.bounds.kind === "bounded" && space.bounds.open)) {
      return unknown(`Check the non-occupied footprint of ${space.id}.`);
    }
    barriers.push(...rings);
  }
  const findings: OpenSpaceBoundary[] = [];
  let evidence: Evidence | undefined;
  for (const [i, a] of regions.entries()) for (const b of regions.slice(i + 1)) {
    const overlap = planAreaCoverage(a, [], [b]);
    if (typeof overlap === "string") return unknown(overlap);
    // Rounded corners on a slanted common side can overlap by a sliver.
    if (measureIn(overlap.coveredArea, "mm2") > JOIN_MM * Math.min(a.around, b.around)) continue;
    let best: Passage | undefined;
    let doubt: string | undefined;
    for (const first of a.edges) for (const second of b.edges) {
      const edge = shared(first, second);
      if (!edge) continue;
      if (!evidence) {
        let unresolved: string | undefined;
        const scene = modelScene(model, el => {
          if (!present(el) || (el.kind === "part" && el.planned !== undefined)) return;
          // Hosted openings and inline accessories can have no independent
          // clash body. Their wall or segment is tested in full.
          if (el.kind === "opening" && elements[el.hostId]?.kind === "wall" && present(elements[el.hostId])) return;
          if (el.kind === "run_fitting" && !el.ports.length && el.host && present(elements[el.host.segmentId])) return;
          unresolved ??= el.id;
        });
        if (unresolved) return unknown(`Cannot resolve the geometry of ${unresolved}. Check the saved element.`);
        evidence = { scene, floor: { id: slab.id, outline: slab.outline, holes: p.holes }, z: level.elevationMm, barriers, present };
      }
      const run = passage(edge, a, b, evidence);
      if (typeof run === "string") return unknown(run);
      if (run.width >= WIDTH_MM && (!best || run.width > best.width)) best = run;
      doubt ??= run.doubt;
    }
    // One clear crossing is enough to ask, whatever another side leaves open.
    if (!best && doubt) return unknown(doubt);
    if (best) {
      const subjects = [a.id, b.id];
      findings.push({
        id: findingRefId("architecture", localFindingId("open-space-boundary", subjects)), subjects, severity: "info",
        words: "These two spaces share an open walkable boundary with no modeled divider. Is the split intentional?",
        width: mm(best.width), at: { x: mm(best.at.x), y: mm(best.at.y) },
      });
    }
  }
  return { status: "checked", slabId: slab.id, levelId: level.id, findings };
}
