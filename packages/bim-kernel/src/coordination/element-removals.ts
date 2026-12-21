// SPDX-License-Identifier: Apache-2.0
export interface WhichChangedGroup<T> {
  readonly group: string;
  readonly ids: readonly string[];
  /** False when the kernel refused to take the group out; `why` says why and `value` is absent (not assessed). */
  readonly removed: boolean;
  readonly why?: string;
  /** The result without this group. */
  readonly value?: T;
  /** Taking the group out changes the result. Null when it couldn't be taken out. */
  readonly changes: boolean | null;
  /** Taking the group out gives `before` again. Null without `before`, or when it couldn't be taken out. */
  readonly restores: boolean | null;
}

export interface WhichChangedReport<T> {
  /** The result on the model as it is. */
  readonly now: T;
  readonly groups: readonly WhichChangedGroup<T>[];
  /** Groups whose removal changes the result. */
  readonly changedBy: readonly string[];
  /** Groups whose removal gives `before` again (empty without `before`). */
  readonly restoredBy: readonly string[];
  /** Groups the kernel wouldn't take out: their effect is not assessed. */
  readonly notAssessed: readonly string[];
  readonly summary: string;
}

/** Plain-data equality, numbers within `tol`. */
function sameResult(a: unknown, b: unknown, tol: number): boolean {
  if (typeof a === "number" && typeof b === "number") return a === b || Math.abs(a - b) <= tol;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return Object.is(a, b);
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    const bb = b as unknown[];
    return a.length === bb.length && a.every((x, i) => sameResult(x, bb[i], tol));
  }
  const ka = Object.keys(a).sort();
  const kb = Object.keys(b).sort();
  return ka.length === kb.length && ka.every((k, i) => k === kb[i] && sameResult((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], tol));
}

/** Compare independent plain-data readings after removing each named group on its own.
 * A refused removal supplies no evidence of either change or restoration. */
export function compareElementRemovals<T>(
  now: T,
  trials: readonly ({ group: string; ids: readonly string[] } & (
    { removed: true; value: T } | { removed: false; why: string }
  ))[],
  tol: number,
  before?: T,
): WhichChangedReport<T> {
  const hasBefore = before !== undefined;
  const groups: WhichChangedGroup<T>[] = trials.map(trial => trial.removed ? {
    ...trial, changes: !sameResult(trial.value, now, tol),
    restores: hasBefore ? sameResult(trial.value, before, tol) : null,
  } : { ...trial, changes: null, restores: null });
  const changedBy = groups.filter((g) => g.changes === true).map((g) => g.group);
  const restoredBy = groups.filter((g) => g.restores === true).map((g) => g.group);
  const notAssessed = groups.filter((g) => !g.removed).map((g) => g.group);
  const list = (xs: readonly string[]) => xs.join(", ");
  const summary = [
    hasBefore
      ? sameResult(now, before, tol)
        ? "The result is the same as before."
        : restoredBy.length > 0
          ? `Taking out ${list(restoredBy)} gives the earlier result back.`
          : "No single group gives the earlier result back."
      : null,
    changedBy.length > 0
      ? `Taking out ${list(changedBy)} changes the result.`
      : groups.some((g) => g.removed) ? "No group that could be taken out changes the result." : null,
    notAssessed.length > 0 ? `Not assessed (couldn't be taken out): ${list(notAssessed)}.` : null,
  ].filter(Boolean).join(" ");
  return { now, groups, changedBy, restoredBy, notAssessed, summary };
}
