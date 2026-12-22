import { isReadonlyArray } from "./is-readonly-array";
import { isBuildingStoryLevel } from "./routing/levels-across";
import { elementsOfKind } from "./store";
import type { Level, ModelState } from "./types";

/** Inserting a storey can change a lookup without editing either level it originally read. */
export interface StoryRead {
  readonly inferred: boolean;
  readonly baseId: string;
  readonly topId: string;
  readonly riseMm: number;
}

// Element versions are nonnegative. Keep the wire map of string to number,
// reserving a negative version for a query result, distinct from any real id.
export const QUERY_READ = -1;

// Keep the upper bound selected by the step, even when the batch itself
// raised a lower storey. Repeating just the pre-batch lookup would hide
// competing storeys between the original elevation and the new one.
function candidateKey(model: ModelState, baseMm: number, topMm: number, topIsStory: boolean): string {
  const candidates = [];
  for (const level of elementsOfKind(model.elements, "level")) {
    if (level.elevationMm <= baseMm) continue;
    const story = isBuildingStoryLevel(level);
    // nextStoryLevel prefers any storey over a datum. Keep equal heights in index order.
    if (story === topIsStory ? level.elevationMm > topMm : !story) continue;
    candidates.push([level.id, level.elevationMm, story]);
  }
  return JSON.stringify(["nextStory", baseMm, topMm, topIsStory, candidates]);
}

export function storyReadKey(model: ModelState, baseMm: number, top: Level): string {
  return candidateKey(model, baseMm, top.elevationMm, isBuildingStoryLevel(top));
}

/** Compare the eligible levels at the start of the batch with those at commit. */
export function storyReadOn(model: ModelState, key: string): string | null {
  let row: unknown;
  try {
    row = JSON.parse(key);
  } catch {
    return null;
  }
  if (!isReadonlyArray(row) || row.length !== 5 || row[0] !== "nextStory") return null;
  const [, baseMm, topMm, topIsStory, candidates] = row;
  if (typeof baseMm !== "number" || !Number.isFinite(baseMm) ||
      typeof topMm !== "number" || !Number.isFinite(topMm) ||
      typeof topIsStory !== "boolean" || !isReadonlyArray(candidates)) return null;
  return candidateKey(model, baseMm, topMm, topIsStory);
}
