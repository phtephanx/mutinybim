import { PARAM_TEXT_DEFAULT_MAX } from "../text-limits";

/**
 * Analytical stand-ins: an element of ours that repeats one a linked model
 * already has, so analysis can read it. A linked model is read-only: nothing
 * of ours can carry a build-up, a boundary condition or a hosted window on a
 * linked wall, and a space can't be bounded by one and stay in step. A
 * stand-in is an ordinary element (a wall, an opening, a floor, a roof) with
 * the values below. It is drawn where the linked element is, and the linked
 * element stays the one that is built.
 *
 * Readers that measure what is built (coordination checks first) ask
 * `isAnalyticalStandIn` and leave a stand-in out, so the same solid is never
 * counted twice: once as the linked element, once as its stand-in. Readers
 * that measure what is analysed (space boundaries, loads, energy exports)
 * read a stand-in like any other element.
 *
 * Values only, as `boundary.condition` and `space.role` are: every stored
 * model opens as it did, and a peer that doesn't know the keys keeps them.
 */

/** `values` key, `true`: this element stands in for a linked model's element. Any other value: an ordinary element. */
export const ANALYTICAL_STAND_IN_KEY = "analytical.stand_in";
/** `values` key: the linked model the source element is in (its link id, stable across the file's versions). */
export const ANALYTICAL_SOURCE_MODEL_KEY = "analytical.source_model";
/**
 * `values` key: the IFC GlobalIds of the linked element or elements it was
 * made from, separated by one space (several when stacked layers or collinear
 * pieces were merged into it). A list too long for one value ends in `+<n>`,
 * the number of ids left out.
 */
export const ANALYTICAL_SOURCE_IDS_KEY = "analytical.source_ids";

type Values = Readonly<Record<string, unknown>>;

function valuesOf(el: unknown): Values | null {
  if (typeof el !== "object" || el === null || !("values" in el)) return null;
  const values = (el as { readonly values?: unknown }).values;
  return typeof values === "object" && values !== null ? (values as Values) : null;
}

/** True when the element says it stands in for a linked model's element (`analytical.stand_in: true`). */
export function isAnalyticalStandIn(el: unknown): boolean {
  return valuesOf(el)?.[ANALYTICAL_STAND_IN_KEY] === true;
}

/** Where an element made from a linked model's element came from. */
export interface AnalyticalSource {
  /** The linked model's id, or null when the element names none. */
  readonly linkedModelId: string | null;
  /** IFC GlobalIds of the source elements, in the order stored. */
  readonly globalIds: readonly string[];
  /** Source ids the value had no room for. */
  readonly more: number;
}

/** The linked source an element records (`analytical.source_model`, `analytical.source_ids`), or null when it records none. */
export function analyticalSourceOf(el: unknown): AnalyticalSource | null {
  const values = valuesOf(el);
  if (!values) return null;
  const model = values[ANALYTICAL_SOURCE_MODEL_KEY];
  const ids = values[ANALYTICAL_SOURCE_IDS_KEY];
  const tokens = typeof ids === "string" ? ids.split(" ").filter((t) => t !== "") : [];
  if (tokens.length === 0 && typeof model !== "string") return null;
  const last = tokens[tokens.length - 1];
  const more = last !== undefined && /^\+\d+$/.test(last) ? Number(last.slice(1)) : 0;
  return { linkedModelId: typeof model === "string" && model !== "" ? model : null, globalIds: more > 0 ? tokens.slice(0, -1) : tokens, more };
}

/**
 * The values that record a linked source on an element: the linked model and
 * the source ids, as many as one value holds. Ids are kept in the order
 * given. An id holding a space can't be stored and is left out.
 */
export function analyticalSourceValues(linkedModelId: string | null, globalIds: readonly string[]): Record<string, string> {
  const out: Record<string, string> = {};
  if (linkedModelId) out[ANALYTICAL_SOURCE_MODEL_KEY] = linkedModelId.slice(0, PARAM_TEXT_DEFAULT_MAX);
  const ids = globalIds.filter((id) => id !== "" && !/\s/.test(id));
  if (ids.length === 0) return out;
  let text = "";
  let kept = 0;
  for (const id of ids) {
    const next = text === "" ? id : `${text} ${id}`;
    // Room for the " +<n>" that says how many were left out.
    if (next.length > PARAM_TEXT_DEFAULT_MAX - 8) break;
    text = next;
    kept += 1;
  }
  if (kept === 0) return out;
  out[ANALYTICAL_SOURCE_IDS_KEY] = kept < ids.length ? `${text} +${ids.length - kept}` : text;
  return out;
}
