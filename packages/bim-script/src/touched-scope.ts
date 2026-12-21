import { TYPE_INSTANCE_REACH_LIMIT, withTypeInstances, type ModelState, type TypeInstanceReach } from "@permitzip/bim-kernel";

/** The scope options `touchedScopeOf` reads (a clash check's). */
interface ScopeOptions {
  readonly scope?: "touched" | "level" | "all";
  readonly ids?: readonly string[];
}

/**
 * The "touched" scope of a check: what the script edited, plus the placed
 * instances of each part type or element type it edited. A type edit
 * reshapes every part (or wall, beam...) of that type, so those are touched
 * too, at most TYPE_INSTANCE_REACH_LIMIT of them. Null when the check is not
 * scoped to touched ids (another scope, or `ids` given).
 */
export function touchedScopeOf(model: ModelState, options: ScopeOptions, touchedIds: readonly string[]): TypeInstanceReach | null {
  if ((options.scope ?? "all") !== "touched" || (options.ids && options.ids.length > 0)) return null;
  return withTypeInstances(model.elements, touchedIds);
}

/** Words for a touched scope cut short at TYPE_INSTANCE_REACH_LIMIT; undefined when nothing was left out. */
export function touchedScopeWarning(reach: TypeInstanceReach | null): string | undefined {
  if (!reach || reach.omitted === 0) return undefined;
  const total = reach.added + reach.omitted;
  return `The type edit reaches ${total} placed elements; this touched check read the first ${TYPE_INSTANCE_REACH_LIMIT} by id. Check the other ${reach.omitted} with scope "all", a level or ids.`;
}
