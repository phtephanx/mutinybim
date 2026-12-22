import type postgres from "postgres";

/** Convert our own data to plain JSONB, dropping undefined fields and applying toJSON.
 * Without a reviver, parsing the text we just wrote can only produce JSON values. */
export function toJson(value: unknown): postgres.JSONValue {
  const parse: (text: string) => postgres.JSONValue = JSON.parse;
  return parse(JSON.stringify(value));
}
