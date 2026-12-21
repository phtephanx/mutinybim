import { packFittingFamilyRow } from "../registry/fitting-family-point";
import type { BimElement, ElementId } from "../types";
import { fittingFamily } from "./fittings/library";

/** Ids named in one warning line before "and N more". */
const SHOWN_IDS = 5;

/**
 * One warning line per last-resort family (`FittingFamilyRow.lastResort`) that
 * an edit made: fittings among `ids` that `after` holds as such a family and
 * `before` didn't (new, or swapped to it). Reads only `ids`, so a route pays
 * for its own pieces. Empty when the edit made none.
 *
 * "Warning: r-f1 and r-f2 are Mitred elbow, no vanes, a last resort: <why>."
 */
export function lastResortFittingWords(
  before: Readonly<Record<string, BimElement>>,
  after: Readonly<Record<string, BimElement>>,
  ids: Iterable<ElementId | string>,
): string[] {
  const byFamily = new Map<string, string[]>();
  for (const id of ids) {
    const el = after[id];
    if (el?.kind !== "run_fitting" || !el.family) continue;
    const prev = before[id];
    if (prev?.kind === "run_fitting" && prev.family === el.family) continue;
    if (!packFittingFamilyRow(el.family)?.lastResort) continue;
    const list = byFamily.get(el.family) ?? [];
    if (!list.includes(el.id)) list.push(el.id);
    byFamily.set(el.family, list);
  }
  return [...byFamily].map(([family, list]) => {
    const why = (packFittingFamilyRow(family)?.lastResort ?? "").trim().replace(/[.\s]+$/, "");
    const name = fittingFamily(family)?.name ?? family;
    const shown = list.slice(0, SHOWN_IDS);
    const more = list.length - shown.length;
    const named = more > 0 ? `${shown.join(", ")} and ${more} more` : shown.length > 1 ? `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}` : shown[0];
    return `Warning: ${named} ${list.length > 1 ? "are" : "is"} ${name}, a last resort: ${why}.`;
  });
}
