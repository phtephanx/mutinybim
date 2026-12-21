import { editDistance } from "@permitzip/bim-kernel";
import { ScriptRunError } from "./context";

/**
 * Compile-time checked runtime guard against misspelled or unsupported option keys
 * on script-kit specs (which escape TypeScript's excess-property check whenever a
 * spec is built in a variable or spread).
 */
export function knownOptionKeys<T extends object>(keys: Record<keyof T, true>): ReadonlySet<string> {
  return new Set(Object.keys(keys));
}

/** One spelling rule for kit option names and their accepted values. Keep the
 * declared spelling, prefer exact case-insensitive matches and break ties by
 * declaration order. Adjacent swaps count as one edit. */
export function nearestOf<T extends string>(given: string, options: readonly T[]): T | null {
  const lower = given.toLowerCase();
  const threshold = Math.min(4, Math.max(1, Math.floor(lower.length / 3)));
  let best: T | null = null;
  let distance = threshold + 1;
  for (const option of options) {
    const candidate = option.toLowerCase();
    if (candidate === lower) return option;
    if (Math.abs(lower.length - candidate.length) >= distance) continue;
    const edits = editDistance(lower, candidate, { adjacentSwaps: true });
    if (edits < distance && edits < Math.max(lower.length, candidate.length)) {
      best = option;
      distance = edits;
    }
  }
  return best;
}

/**
 * Refuses a spec that holds an option the helper doesn't read, so a typo never
 * builds something with the option quietly left out. Names each unknown option
 * and the closest real one ("did you mean"), then every option the helper takes.
 * Throws the kit's `ScriptRunError`, so the run reports the script line.
 * An option set to `undefined` is left alone: it says nothing.
 */
export function assertKnownOptions<T extends object>(
  spec: T,
  allowed: ReadonlySet<string>,
  label: string,
): void {
  // Reading a value here could run a getter twice, or mask the typo with a
  // getter's own error. Only an explicitly undefined data property is absent.
  const unknown: string[] = [];
  for (const key of Object.keys(spec)) {
    if (allowed.has(key)) continue;
    const property = Object.getOwnPropertyDescriptor(spec, key);
    if (property && "value" in property && property.value === undefined) continue;
    unknown.push(key);
  }
  if (!unknown.length) return;
  const options = [...allowed];
  const each = unknown.map((key) => {
    const near = nearestOf(key, options);
    const name = JSON.stringify(key);
    return near ? `${name} (did you mean ${JSON.stringify(near)}?)` : name;
  });
  throw new ScriptRunError(
    `Unknown ${label} option${unknown.length > 1 ? "s" : ""} ${each.join(", ")}. ` +
      `Use ${options.join(", ")}.`,
  );
}
