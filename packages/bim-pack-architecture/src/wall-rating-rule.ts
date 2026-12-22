// SPDX-License-Identifier: Apache-2.0
import { elementLevel, wallBaseAtMm } from "@permitzip/bim-kernel";
import { ratingOf } from "@permitzip/bim-kernel/rated-routes";
import { elementTypeReadIssue, feet, type RuleDef } from "@permitzip/bim-lint";
import { FIRE_RESISTANCE_KEY, FIRE_RESISTANCE_RATING, ratingHours } from "./ratings";

const RULE = "architecture.wall_rating_metadata";
const MAX_HOURS = FIRE_RESISTANCE_RATING.levels?.at(-1);

// Names are evidence for review only. Never derive a code rating from prose.
function claimsRating(label: string): boolean {
  const words = label.toLowerCase().replace(/[-‐‑–_\s]+/g, " ");
  if (/\b(?:non|not|un|no) *(?:fire *(?:resistance )?)?rat(?:ed|ing)\b/.test(words)) return false;
  // A height ("10 H") and a minimum dimension ("8-min thickness") are
  // common in wall names. Require a time unit or an explicit rating claim.
  if (/\bfrl *:? *[1-9]\d* *\/ *[1-9]\d* *\/ *[1-9]\d*\b/.test(words)) return true;
  if (/(?:\b[1-9]\d*(?:\.\d+)?|\b0\.\d*[1-9]\d*|[¼½¾]) *(?:hrs?|hours?|minutes?|min(?! (?:thick|width|height|depth|clear)))\b/.test(words)) return true;
  // A lone H can also mean height. Use the catalogue range for this
  // abbreviation only, never as a limit on an actual assigned rating.
  const abbreviated = /\b\d+(?:\.\d+)? ?h\b/.exec(words);
  if (abbreviated) {
    const hours = ratingHours(abbreviated[0]);
    if (hours !== null && hours > 0 && (MAX_HOURS === undefined || hours <= MAX_HOURS)) return true;
  }
  if (/\b0+(?:\.0+)? *(?:h|hrs?|hours?|min|minutes?)\b/.test(words)) return false;
  return /\bfire *(?:resistance )?rated\b/.test(words);
}

export const wallRatingRule: RuleDef = {
  id: RULE, version: 1, title: "Wall rating in name only",
  severity: "warning", pack: "architecture", coordinationGroup: "junctions", rank: 1295,
  scope: "element", kinds: ["wall"], reads: ["element_type"],
  partialReadIssue: elementTypeReadIssue(RULE, "wall"),
  dependencyIds: (_, wall) => wall.kind === "wall" && wall.typeId ? [wall.typeId] : [],
  run(ctx, wall) {
    if (wall.kind !== "wall") return;
    const { elements } = ctx.model;
    const type = wall.typeId ? elements[wall.typeId] : undefined;
    if (!claimsRating(wall.wallType) && !(type?.kind === "element_type" && type.name !== wall.wallType && claimsRating(type.name))) return;
    if (ratingOf(elements, wall, FIRE_RESISTANCE_RATING.id) !== null) return;
    const level = ctx.levelNameOf(wall);
    const station = Math.hypot(wall.end.x - wall.start.x, wall.end.y - wall.start.y) / 2;
    const base = (elementLevel(elements, wall)?.elevationMm ?? ctx.elevationOfLevel(level) ?? 0) + wallBaseAtMm(wall, station);
    ctx.emit({
      rule: RULE, severity: "warning", elementIds: [wall.id],
      ...(wall.typeId ? { dependencyIds: [wall.typeId] } : {}),
      message: `Wall name suggests a fire rating. Verify the assembly and set ${FIRE_RESISTANCE_KEY} in hours on the wall or its type for crossing checks.`,
      at: { level, x_ft: feet((wall.start.x + wall.end.x) / 2, 5), y_ft: feet((wall.start.y + wall.end.y) / 2, 5), z_ft: feet(base, 5) },
    });
  },
};
