import { z } from "zod";
import { fittingSlotWords } from "./routing/fitting-choice-words";

type Strict<T> = T extends z.ZodObject<infer Shape, z.core.$ZodObjectConfig> ? z.ZodObject<Shape, z.core.$strict> : never;

/**
 * Command schemas refuse a key they don't take instead of dropping it. A
 * field sent is either used or refused by name: `crop_min_ft` on a crop that
 * takes millimetres, or a top-level `level` on a command that takes
 * `props.level`, used to vanish and the edit went ahead without it.
 */
export function strictCommands<const T extends readonly z.ZodObject[]>(schemas: T): { readonly [K in keyof T]: Strict<T[K]> } {
  const strict: readonly z.ZodObject[] = schemas.map((s) => s.strict());
  // `map` can't keep a tuple's element types; each entry is exactly its input made strict.
  return strict as { readonly [K in keyof T]: Strict<T[K]> };
}

/** For a refused key on `command`: the keys that command does take, from the schema it would have matched. */
export function acceptedKeys(options: readonly z.ZodObject[], type: unknown): readonly string[] | null {
  const match = options.find((s) => {
    const literal: unknown = s.shape.type;
    return literal instanceof z.ZodLiteral && literal.value === type;
  });
  return match ? Object.keys(match.shape).filter((k) => k !== "type") : null;
}

/**
 * The keys the field at `path` takes: an object's fields, or a record's
 * enumerated keys (route_run's `fittings` slots), else null.
 */
function keysAt(schema: z.ZodType, path: readonly PropertyKey[]): readonly string[] | null {
  const object = objectAt(schema, path);
  if (object) return Object.keys(object.shape);
  const record = schemaAt(schema, path);
  if (record instanceof z.ZodRecord && record.keyType instanceof z.ZodEnum) return record.keyType.options.map(String);
  return null;
}

/** The object schema at `path` inside `schema` (through optional, nullable and array wrappers), or null. */
function objectAt(schema: z.ZodType, path: readonly PropertyKey[]): z.ZodObject | null {
  const found = schemaAt(schema, path);
  return found instanceof z.ZodObject ? found : null;
}

/** The schema at `path` inside `schema`, through optional, nullable and array wrappers, or null. */
function schemaAt(schema: z.ZodType, path: readonly PropertyKey[]): z.ZodType | null {
  let cur: z.ZodType = schema;
  for (let i = 0; ; ) {
    if (cur instanceof z.ZodOptional || cur instanceof z.ZodNullable) cur = cur.unwrap() as z.ZodType;
    else if (cur instanceof z.ZodArray && typeof path[i] === "number") {
      cur = cur.element as z.ZodType;
      i++;
    } else if (i === path.length) return cur;
    else if (cur instanceof z.ZodObject && typeof path[i] === "string") {
      const next = cur.shape[path[i] as string] as z.ZodType | undefined;
      if (!next) return null;
      cur = next;
      i++;
    } else return null;
  }
}

/** Units of the fields people most often send in the wrong unit. Every length a command takes is millimetres. */
const UNIT_HINTS: Readonly<Record<string, string>> = {
  crop: "crop { min: {x, y}, max: {x, y} } in millimetres",
  center: "center {x, y} in paper millimetres from the sheet's top-left",
  size: "size {x, y} in paper millimetres",
  delta: "delta in millimetres",
  position: "position in millimetres",
  points: "points in millimetres",
  props: "props { level, scale, cutHeightMm, … }",
};

function unitOf(key: string): string {
  const hint = UNIT_HINTS[key];
  if (hint) return hint;
  if (key.endsWith("Mm")) return `${key} (mm)`;
  if (key.endsWith("Deg")) return `${key} (degrees)`;
  return key;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasType(value: unknown): boolean {
  return isRecord(value) && typeof value.type === "string";
}

/** The value at `path` inside `input`, or undefined. */
function at(input: unknown, path: readonly PropertyKey[]): unknown {
  let cur: unknown = input;
  for (const key of path) {
    if (Array.isArray(cur) && typeof key === "number") cur = cur[key];
    else if (isRecord(cur) && typeof key === "string") cur = cur[key];
    else return undefined;
  }
  return cur;
}

/**
 * A command that didn't parse, in words an agent or person can act on: an
 * unknown key is named with the keys that command does take and their units
 * ("set_view_crop doesn't take crop_min_ft; it takes viewId, crop { min, max }
 * in millimetres, …"). Other problems name the field and zod's reason.
 */
export function describeCommandIssue(options: readonly z.ZodObject[], error: z.ZodError, input: unknown): string {
  const unknown = error.issues.find((i) => i.code === "unrecognized_keys");
  if (unknown && unknown.code === "unrecognized_keys") {
    // The command the key was sent in: the deepest step on its path that has a type (a batch's step, else the command).
    let cut = unknown.path.length;
    while (cut > 0 && !hasType(at(input, unknown.path.slice(0, cut)))) cut--;
    const owner = at(input, unknown.path.slice(0, cut));
    const type = isRecord(owner) ? owner.type : undefined;
    const inner = unknown.path.slice(cut);
    const where = unknown.path.length > 0 ? ` (at ${unknown.path.join(".")})` : "";
    const keys = unknown.keys.join(", ");
    const what = typeof type === "string" ? type : "This command";
    const them = unknown.keys.length === 1 ? "it" : "them";
    if (inner.length > 0) {
      // A key inside one of the command's fields: name the keys that field takes.
      const match = options.find((s) => s.shape.type instanceof z.ZodLiteral && s.shape.type.value === type);
      const field = match ? keysAt(match, inner) : null;
      return `${what} doesn't take ${keys}${where}, so nothing was sent rather than dropping ${them}.${field ? ` ${inner.join(".")} takes: ${field.join(", ")}.` : ""}`;
    }
    const accepted = acceptedKeys(options, type);
    return `${what} doesn't take ${keys}${where}, so nothing was sent rather than dropping ${them}.${accepted ? ` It takes: ${accepted.map(unitOf).join(", ")}.` : ""}`;
  }
  const issue = error.issues[0];
  const family = issue ? bareFittingFamily(issue, input) : null;
  if (issue && family) {
    // A fitting named by its family's id alone: say the shape it takes, with that id in it.
    const slot = String(issue.path[issue.path.length - 1]);
    return `${issue.path.join(".")}: a fitting choice is an object, not a bare family id. Write ${fittingSlotWords({ slot, family })} (with params: { … } to set its parameters).`;
  }
  return issue ? `${issue.path.join(".") || "command"}: ${issue.message}` : "the command isn't well formed";
}

/** The family id sent as a bare string where a `fittings` / `fittingDefaults` slot takes `{ family, params? }`, else null. */
function bareFittingFamily(issue: z.core.$ZodIssue, input: unknown): string | null {
  if (issue.code !== "invalid_type" || issue.expected !== "object") return null;
  const parent = issue.path[issue.path.length - 2];
  if (parent !== "fittings" && parent !== "fittingDefaults") return null;
  const value = at(input, issue.path);
  return typeof value === "string" ? value : null;
}
