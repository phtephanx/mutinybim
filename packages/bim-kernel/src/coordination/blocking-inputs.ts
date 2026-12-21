// SPDX-License-Identifier: Apache-2.0
/** Rank missing information across a set of results. Each result must explicitly
 * declare missing inputs, including an empty list when ready. Counts are per
 * result, independent of the discipline that collected the inputs. */

/** One result of a run and the inputs it couldn't be worked out without. */
export interface BlockedResultInput {
  /** The result's id in the run (an option, a sheet line, a room). */
  readonly id: string;
  /** The inputs it is waiting for, in words a person can enter. `[]` when it is complete. */
  readonly missing: readonly string[];
}

/** One missing input and the results it holds back. */
export interface BlockingInput {
  readonly input: string;
  /** How many results wait on it. */
  readonly blocks: number;
  /** True when every result of the run waits on it. */
  readonly blocksAll: boolean;
  /** The first ids it blocks, in run order (at most 10). */
  readonly firstIds: readonly string[];
}

export interface BlockingInputsReport {
  /** How many results were counted. */
  readonly results: number;
  /** Results waiting on at least one input. */
  readonly blocked: number;
  /** Results that said they miss nothing. */
  readonly ready: number;
  /** Every missing input, the one blocking most results first (ties by name). */
  readonly inputs: readonly BlockingInput[];
  /** The input to ask for first; null when nothing is missing. */
  readonly top: BlockingInput | null;
  /** Other inputs that block as many results as `top`. */
  readonly tiedWithTop: readonly string[];
  /** What to ask, in words. */
  readonly ask: string;
}

const MAX_RESULTS = 10_000;
const FIRST_IDS = 10;

function refuse(message: string): never {
  throw new TypeError(message);
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
}

/** Count, per missing input, how many of a run's results it blocks, and name the one to ask for first. */
export function blockingInputs(results: readonly BlockedResultInput[]): BlockingInputsReport {
  if (!Array.isArray(results)) refuse("give the run's results as a list of { id, missing }.");
  if (results.length > MAX_RESULTS) refuse(`a run has at most ${MAX_RESULTS.toLocaleString("en-US")} results here (got ${results.length.toLocaleString("en-US")}); count them in parts.`);
  const seen = new Set<string>();
  const byInput = new Map<string, { blocks: number; firstIds: string[] }>();
  let blocked = 0;
  // Array.forEach skips empty slots, which would count absent results as ready.
  for (let i = 0; i < results.length; i++) {
    const raw: unknown = results[i];
    const r = raw as { id?: unknown; missing?: unknown } | null;
    const id = r && typeof r.id === "string" ? r.id.trim() : "";
    if (id === "") refuse(`result ${i + 1} has no id.`);
    if (seen.has(id)) refuse(`result ${id} is listed twice.`);
    seen.add(id);
    const missing = r?.missing;
    if (!Array.isArray(missing)) refuse(`result ${id} doesn't say what it is missing. Give missing: [] when it is complete, so an unknown result isn't counted as ready.`);
    const names = new Set<string>();
    for (const m of missing as unknown[]) {
      const name = typeof m === "string" ? m.trim() : "";
      if (name === "") refuse(`result ${id} names an empty missing input; name each one in words.`);
      names.add(name);
    }
    if (names.size > 0) blocked++;
    for (const name of names) {
      let group = byInput.get(name);
      if (!group) {
        group = { blocks: 0, firstIds: [] };
        byInput.set(name, group);
      }
      group.blocks++;
      if (group.firstIds.length < FIRST_IDS) group.firstIds.push(id);
    }
  }
  const total = results.length;
  const inputs: BlockingInput[] = [...byInput.entries()]
    .map(([input, { blocks, firstIds }]) => ({ input, blocks, blocksAll: blocks === total, firstIds }))
    .sort((a, b) => b.blocks - a.blocks || (a.input < b.input ? -1 : a.input > b.input ? 1 : 0));
  const top = inputs[0] ?? null;
  const tiedWithTop = top ? inputs.slice(1).filter((x) => x.blocks === top.blocks).map((x) => x.input) : [];
  return { results: total, blocked, ready: total - blocked, inputs, top, tiedWithTop, ask: askWords(total, top, tiedWithTop) };
}

function askWords(total: number, top: BlockingInput | null, tied: readonly string[]): string {
  if (total === 0) return "There are no results to count.";
  if (!top) return `None of the ${plural(total, "result")} is waiting on a missing input.`;
  const also = tied.length === 0 ? "" : ` ${tied.map((t) => `"${t}"`).join(", ")} ${tied.length === 1 ? "holds" : "hold"} back as many.`;
  if (top.blocksAll && total > 1) return `Every one of the ${plural(total, "result")} waits on "${top.input}". Enter it first: ranking them before it is known would mean nothing.${also}`;
  return `Enter "${top.input}" first: it holds back ${top.blocks.toLocaleString("en-US")} of ${plural(total, "result")}.${also}`;
}
