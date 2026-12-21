import { GLOBAL_LEVEL, partitionOf } from "../partition";
import { recordsOfKinds } from "../store";
import type { BimElement, ElementId, Level, ModelState, Partition } from "../types";
import { portInfo, type PortInfo } from "./geometry";
import type { PortRef, RunPoint } from "./types";

type Elements = Readonly<Record<string, BimElement>>;

/**
 * Runs that cross levels: a rooftop unit's downflow supply, dropping through
 * the roof to ceiling diffusers on the floor below. Heights in the model are
 * millimetres above an element's own level, so a run belongs to the level it
 * starts on and every height along it (and every connector it meets on
 * another level) is measured from that floor. Each piece is filed under the
 * floor it runs through, so a plan of that floor draws it and area loading
 * finds it there.
 */

export function levelElevationOf(elements: Elements, levelId: string): number {
  const level = elements[levelId];
  return level?.kind === "level" ? level.elevationMm : 0;
}

/** The level an element's heights are measured from (parts and runs). */
export function heightFrameOf(el: BimElement | undefined): ElementId | null {
  return el && (el.kind === "part" || el.kind === "run_segment" || el.kind === "run_fitting") ? el.levelId : null;
}

/** Add this to a height measured from `fromLevelId`'s floor to measure it from `toLevelId`'s. */
export function frameShiftMm(elements: Elements, fromLevelId: string, toLevelId: string): number {
  if (fromLevelId === toLevelId) return 0;
  return Math.round((levelElevationOf(elements, fromLevelId) - levelElevationOf(elements, toLevelId)) * 1000) / 1000;
}

/** A port's position and direction with its height measured from `frameLevelId`'s floor. */
export function portInfoIn(elements: Elements, ref: PortRef, frameLevelId: string | null): PortInfo | null {
  const info = portInfo(elements, ref);
  if (!info || frameLevelId === null) return info;
  const own = heightFrameOf(elements[ref.elementId]);
  const shift = own === null ? 0 : frameShiftMm(elements, own, frameLevelId);
  return shift === 0 ? info : { ...info, position: { ...info.position, z: info.position.z + shift } };
}

/**
 * Levels low to high, read through the store's per-kind list (it follows each
 * edit with the few records the edit wrote, so routing after an edit doesn't
 * rebuild a model-wide index). Levels live in the global partition, the same
 * set `modelLevels` reads.
 */
export function levelsByHeight(model: Pick<ModelState, "elements" | "connections">): Level[] {
  const levels = recordsOfKinds(model.elements, ["level"]).filter((el): el is Level => el.kind === "level" && partitionOf(el).level === GLOBAL_LEVEL);
  return levels.sort((a, b) => a.elevationMm - b.elevationMm || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

const FLOOR_TOL_MM = 1;

/**
 * Names that mark a reference datum rather than a floor people stand on:
 * ceilings, roofs and parapets, and the underside, bottom or top of structure
 * ("U.S. 4TH FLOOR BEAM", "B.O.JOIST", "T.O. STEEL", "TOS", "BOS", "Truss
 * bearing", "Metal deck"). The underside/top-of abbreviations count anywhere
 * in the name, dotted or slashed. A plain story name ("Level 4", "4th Floor",
 * "Basement", "Mezzanine", "Pool Deck", "Tower B", "Bus Lobby") is not one.
 * A level's `buildingStory` overrides the name either way.
 */
const NON_STORY_LEVEL_RE = new RegExp(
  [
    // Ceilings, roofs and reference datums.
    String.raw`\b(ceiling|clg|soffit|plenum|parapet|roof|datum|ridge|eave|curb)\b`,
    // Structure: a beam, joist or truss line, a bearing height, a structural deck.
    String.raw`\b(beams?|joists?|truss(es)?|bearing)\b`,
    String.raw`\b(metal|steel|concrete|composite|structural)\s+deck\b`,
    // Underside / bottom / top of, dotted or slashed: U.S., U/S, B.O., B/O, T.O., T/O.
    String.raw`(^|[^a-z0-9])(u\.\s?s|b\.\s?o|t\.\s?o)(\.|(?![a-z0-9]))`,
    String.raw`(^|[^a-z0-9])(u|b|t)\/(s|o)(?![a-z0-9])`,
    // Undotted at the start ("TO STEEL", "BO JOIST"), and the usual initialisms.
    String.raw`^\s*(to|bo)\s`,
    String.raw`\b(tos|bos|toc|tow|toj|boj|bod)\b`,
    String.raw`\b(underside|bottom|top)\s+of\b`,
  ].join("|"),
  "i",
);
const ROOF_LEVEL_RE = /\broof\b/i;

/**
 * True when a level represents an occupied building story rather than a
 * ceiling, soffit, plenum, parapet, roof, or structural datum reference.
 * An explicit `level.buildingStory` always wins over the name heuristic.
 */
export function isBuildingStoryLevel(level: Pick<Level, "name" | "buildingStory">): boolean {
  if (level.buildingStory !== undefined) return level.buildingStory;
  return !NON_STORY_LEVEL_RE.test(level.name);
}

/**
 * The building stories among `levels`, in their order: what a count of floors
 * or a floor range reads, so a datum ("U.S. 4TH FLOOR BEAM", "L1 Ceiling") is
 * never a floor of its own. A model with no story at all keeps every level.
 */
export function buildingStories<L extends Pick<Level, "name" | "buildingStory">>(levels: readonly L[]): L[] {
  const stories = levels.filter(isBuildingStoryLevel);
  return stories.length > 0 ? stories : [...levels];
}

/**
 * Lowest building story strictly above `baseElevationMm + minRiseMm`, skipping
 * non-story datums unless no building story exists above. Shared across the
 * viewer and any add-on resolving an implicit upper level.
 */
export function nextStoryLevel(levels: Iterable<Level>, baseElevationMm: number, minRiseMm = 0): Level | null {
  const floor = baseElevationMm + minRiseMm;
  let bestStory: Level | null = null;
  let bestAny: Level | null = null;
  for (const l of levels) {
    if (l.elevationMm <= floor) continue;
    if (!bestAny || l.elevationMm < bestAny.elevationMm) bestAny = l;
    if (isBuildingStoryLevel(l) && (!bestStory || l.elevationMm < bestStory.elevationMm)) bestStory = l;
  }
  return bestStory ?? bestAny;
}

/** True when a non-story level is a roof datum (e.g. "Roof", "Low Roof", "High Roof"). */
export function isRoofDatumLevel(level: Pick<Level, "name" | "buildingStory">): boolean {
  return level.buildingStory !== true && ROOF_LEVEL_RE.test(level.name);
}

/**
 * The floor a run piece is filed under: its own level while it stays between
 * that floor and the next building story up, else the building-story level it
 * is actually on (a drop through the roof to the floor below, a rise to the
 * floor above). Non-story ceiling/roof/parapet datums never steal high-bay
 * runs away from the building story they serve.
 */
export function floorForPiece(levels: readonly Level[], own: Level, absoluteMm: number): Level {
  const stories = storyLevelsFrom(levels, own);
  if (absoluteMm < own.elevationMm - FLOOR_TOL_MM) {
    // Below all stories, floorAt falls back to the first level by id. If
    // several share the lowest elevation, keep the one the author chose.
    const lower = floorAt(stories, absoluteMm);
    return lower && lower.elevationMm < own.elevationMm ? lower : own;
  }
  const next = stories.find((l) => l.elevationMm > own.elevationMm + FLOOR_TOL_MM);
  if (next && absoluteMm >= next.elevationMm - FLOOR_TOL_MM) return floorAt(stories, absoluteMm) ?? own;
  return own;
}

/** Does a height (from `own`'s floor) leave `own`'s storey? */
export function leavesStorey(levels: readonly Level[], own: Level, zMm: number): boolean {
  return floorForPiece(levels, own, own.elevationMm + zMm).id !== own.id;
}

/** The floor an absolute height is on: the highest level at or below it (the lowest level below every floor). */
export function floorAt(levels: readonly Level[], absoluteMm: number): Level | null {
  let best: Level | null = levels[0] ?? null;
  for (const l of levels) if (l.elevationMm <= absoluteMm + FLOOR_TOL_MM) best = l;
  return best;
}

/**
 * The levels a run drawn on `own` is filed under and cut at: the building
 * stories, plus `own` itself (a run drawn on a datum stays on it until it
 * reaches a story). `floorForPiece` and `floorsBetween` both read this set, so
 * every piece a riser is cut into lies within one floor it is filed under.
 */
export function storyLevelsFrom(levels: readonly Level[], own: Pick<Level, "id">): Level[] {
  return levels.filter((l) => l.id === own.id || isBuildingStoryLevel(l));
}

/**
 * Floors a vertical stretch from `loMm` to `hiMm` (absolute) passes into, above
 * the lowest: where a riser is split. Building stories only (and the run's own
 * level): a ceiling, beam, joist or roof-bearing datum the riser passes is not
 * a floor, so it never cuts the riser into pieces a branch must keep clear of.
 */
export function floorsBetween(levels: readonly Level[], own: Pick<Level, "id">, loMm: number, hiMm: number): Level[] {
  return storyLevelsFrom(levels, own).filter((l) => l.elevationMm > loMm + FLOOR_TOL_MM && l.elevationMm < hiMm - FLOOR_TOL_MM);
}

/** The partition of a run piece that runs through `floor` (its zone and discipline kept). */
export function partitionOnFloor(partition: Partition, floor: Level | null): Partition {
  return floor && floor.name !== partition.level ? { ...partition, level: floor.name } : partition;
}

/** Midpoint height of a piece, absolute. */
export function absoluteMid(a: RunPoint, b: RunPoint, floorMm: number): number {
  return floorMm + (a.z + b.z) / 2;
}
