import { sha256HexOf } from "./authorship/canonical";
import { ELEMENT_ID_MAX_LENGTH } from "./ids";

/**
 * One rule for an id built from other ids (`<idPrefix>-<elementId>`,
 * `<rectId>~s<k>`, `<newViewId>~<itemId>`): an id that fits is used exactly
 * as built, so ordinary models keep the ids they always had. An id too long
 * to fit keeps its readable start and ends in `~` and a short sha256 of the
 * whole id, so two long ids that share their first characters stay apart,
 * and the same inputs make the same id on every run and every machine.
 *
 * Never cut a built id short with `.slice(0, n)`: two different ids that
 * share their first `n` characters become one, and the second item then
 * replaces or is refused by the first without a word.
 */

/** Hex characters of sha256 kept at the end of a derived id too long to use whole (64 bits). */
export const DERIVED_ID_HASH_LENGTH = 16;

/** What joins the readable start of a too-long derived id to its hash. */
const HASH_MARK = "~";

/**
 * The id to store for `full`, an id built from other ids: `full` itself when it
 * has at most `maxLength` characters (the element-id limit by default), else its
 * first characters, `~` and the first {@link DERIVED_ID_HASH_LENGTH} hex digits
 * of sha256 of `full`: `maxLength` characters in all (one fewer rather than
 * split a character written as two UTF-16 units).
 */
export function derivedId(full: string, maxLength: number = ELEMENT_ID_MAX_LENGTH): string {
  if (full.length <= maxLength) return full;
  const tail = HASH_MARK.length + DERIVED_ID_HASH_LENGTH;
  if (!Number.isInteger(maxLength) || maxLength <= tail) throw new RangeError(`A derived id needs room for its ${tail}-character hash; ${maxLength} characters is too short.`);
  let keep = maxLength - tail;
  // Never split a surrogate pair: half a character would be a broken character in the stored id.
  const last = full.charCodeAt(keep - 1);
  if (last >= 0xd800 && last <= 0xdbff) keep -= 1;
  return `${full.slice(0, keep)}${HASH_MARK}${sha256HexOf(full).slice(0, DERIVED_ID_HASH_LENGTH)}`;
}
