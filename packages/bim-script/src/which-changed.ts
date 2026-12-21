// SPDX-License-Identifier: Apache-2.0
import { compareElementRemovals, type WhichChangedReport } from "@permitzip/bim-kernel";
import type { ScriptContext } from "./context";
import { onWorkingWithout } from "./working";

/**
 * `checks.whichChanged`: which group of elements changed a result. The
 * result is worked out on the script's model as it is, then once more with
 * each group taken out (in memory: nothing is saved), and every group whose
 * removal changes the answer is named. With `before` (the answer from an
 * earlier snapshot), the groups whose removal brings that answer back are
 * named as well: the elements added since that changed it. A tread grid
 * that went dark after 28 mechanical parts were added reads as "mechanical".
 */
export interface WhichChangedSpec<T> {
  /** Named groups of element ids to take out, one group at a time (at most 20 groups of 500 ids). */
  readonly groups: Readonly<Record<string, readonly string[]>>;
  /** Works the result out with kit reads on the ctx it is given; it may not edit or report. */
  readonly result: (ctx: ScriptContext) => T;
  /** The result from an earlier snapshot, when the question is which group made it change. */
  readonly before?: T;
  /** Numbers within this of each other count as equal (default 1e-9). */
  readonly tolerance?: number;
}

export type { WhichChangedGroup, WhichChangedReport } from "@permitzip/bim-kernel";

const MAX_GROUPS = 20;
const MAX_IDS = 500;

function refuse(message: string): never {
  throw new Error(`checks.whichChanged: ${message}`);
}

/** Keep a value, not a reference to a script's reusable accumulator. Inspect data
 * properties only. A plain object may have come from the script's own JS realm. */
function snapshot<T>(value: T): T {
  const ancestors = new Set<object>();
  const invalid = (): never => refuse("return plain data: finite numbers, strings, booleans, null, dense arrays and plain records without cycles.");
  const copy = (v: unknown): unknown => {
    if (v === null || typeof v === "string" || typeof v === "boolean" || Number.isFinite(v)) return v;
    if (typeof v !== "object" || ancestors.has(v)) return invalid();
    ancestors.add(v);
    const field = (key: PropertyKey) => {
      const d = Object.getOwnPropertyDescriptor(v, key);
      if (!d?.enumerable || !("value" in d)) return invalid();
      return copy(d.value);
    };
    let result: unknown;
    if (Array.isArray(v)) {
      if (Reflect.ownKeys(v).length !== v.length + 1) return invalid();
      result = Array.from({ length: v.length }, (_, i) => field(i));
    } else {
      const proto: unknown = Object.getPrototypeOf(v);
      if (proto !== null && (Object.getPrototypeOf(proto) !== null || Object.prototype.toString.call(v) !== "[object Object]")) return invalid();
      result = Object.fromEntries(Reflect.ownKeys(v).map(key => typeof key === "string" ? [key, field(key)] : invalid()));
    }
    ancestors.delete(v);
    return result;
  };
  return copy(value) as T;
}

export function whichChanged<T>(ctx: ScriptContext, spec: WhichChangedSpec<T>): WhichChangedReport<T> {
  if (!spec || typeof spec.result !== "function") refuse("give result: (ctx) => the value to compare.");
  const entries = Object.entries(spec.groups ?? {});
  if (entries.length === 0) refuse("name at least one group of element ids to take out.");
  if (entries.length > MAX_GROUPS) refuse(`at most ${MAX_GROUPS} groups a call (got ${entries.length}).`);
  const tol = spec.tolerance ?? 1e-9;
  if (!Number.isFinite(tol) || tol < 0) refuse("tolerance must be a finite number of zero or more.");
  const groups = entries.map(([group, ids]) => {
    if (!Array.isArray(ids) || ids.length === 0) refuse(`group ${group} has no element ids.`);
    if (ids.length > MAX_IDS) refuse(`group ${group} has ${ids.length} ids; at most ${MAX_IDS}.`);
    const saved = Array.from(ids);
    const missing = saved.filter((id) => typeof id !== "string" || ctx.model.find(id) === undefined);
    if (missing.length > 0) refuse(`group ${group} names ${missing.slice(0, 3).join(", ")}${missing.length > 3 ? ` and ${missing.length - 3} more` : ""}, not in the script's model. Read them (reads.kinds or reads.all) or drop them.`);
    return { group, ids: saved };
  });
  const read = () => {
    const value = spec.result(ctx);
    if (value && typeof value === "object" && "then" in value && typeof value.then === "function") {
      refuse("result must return its value synchronously.");
    }
    return snapshot(value);
  };
  const baseline = onWorkingWithout(ctx, "checks.whichChanged", [], "the current model", () => {
    const before = spec.before;
    return { before: before === undefined ? undefined : snapshot(before), now: read() };
  });
  if (!baseline.removed) refuse(baseline.why);
  const trials = groups.map(({ group, ids }) => ({
    group, ids, ...onWorkingWithout(ctx, "checks.whichChanged", ids, `the model without group ${group}`, read),
  }));
  return compareElementRemovals(baseline.value.now, trials, tol, baseline.value.before);
}
