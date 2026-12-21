import { runInNewContext } from "node:vm";
import { DISCOVERY_LIMIT, KIT_ENTRIES, KIT_EXAMPLES, allKitRecipes, discoveryTopic, kitDeclarations, kitFunctionIndex, searchHits, searchReference } from "@permitzip/bim-script";

function isList(value: unknown): value is unknown[] {
  return Array.isArray(value);
}

// Pick one format for the entire batch, even if a large item comes late.
// Reserve the same continuation width as page() for both lists and named lists.
function needsKeyedRows(batch: object): boolean {
  if (isList(batch)) {
    const total = batch.length;
    const header = JSON.stringify({ result: [], offset: 0, total_rows: total, next_offset: total > 9999 ? total : null });
    const available = DISCOVERY_LIMIT - header.length + 1; // count the offset digits below
    return batch.some((item, i) => {
      if (typeof item !== "string" && (!item || typeof item !== "object")) return false;
      return JSON.stringify(item).length + String(i).length > available;
    });
  }
  const entries = Object.entries(batch);
  if (!entries.every(([, rows]) => isList(rows))) return true;
  const lists = entries as [string, unknown[]][];
  const total = lists.reduce((max, [, rows]) => Math.max(max, rows.length), 0);
  const empty = Object.fromEntries(lists.map(([key]) => [key, []]));
  const header = JSON.stringify({ result: empty, offset: 0, total_rows: total, next_offset: total > 9999 ? total : null });
  const available = DISCOVERY_LIMIT - header.length + 1;
  if (available <= 0) return true;
  const rowSizes = new Array<number>(total).fill(0);
  for (const [, rows] of lists) {
    for (let i = 0; i < rows.length; i++) rowSizes[i] = (rowSizes[i] ?? 0) + JSON.stringify(rows[i]).length;
  }
  return rowSizes.some((size, i) => size + String(i).length > available);
}

type BatchRow = { key: string | number; value: unknown } | { key: string | number; json_part: string };

// Keep each lookup intact when possible. JSON fragments also handle oversized
// nested values without requiring a separate cursor for every level.
function batchRows(batch: object) {
  const rows: BatchRow[] = [];
  for (const [name, value] of Object.entries(batch)) {
    const key = isList(batch) ? Number(name) : name;
    // Reserve the envelope, paging hint and row labels. Re-encoding serialized
    // JSON at most doubles quotes and backslashes.
    const available = DISCOVERY_LIMIT - 256 - JSON.stringify(key).length;
    if (available < 256) throw new Error("Discovery key too long. Use shorter keys to page this batch.");
    const json = JSON.stringify(value);
    if (json.length <= available) {
      rows.push({ key, value });
    } else {
      const size = Math.floor(available / 2);
      for (let i = 0; i < json.length; i += size) rows.push({ key, json_part: json.slice(i, i + size) });
    }
  }
  return rows;
}

// Page whole rows only. Parallel lists share a row offset, so a batched query
// keeps its keys and each list can be reconstructed by concatenating its pages.
function page(output: string, offset: number): string {
  if (output.length <= DISCOVERY_LIMIT && offset === 0) return output;
  const narrow = "Discovery exceeds 6000 characters. Use text.slice(0, 2000) or return a list of short rows such as kit.lines('WallSpec'). Repeat with offset=next_offset to page lists.";
  if (output.length > 256_000) throw new Error(narrow);
  const batch: unknown = JSON.parse(output).result;
  if (!batch || typeof batch !== "object") {
    throw new Error(offset ? "Offset requires a list or object." : narrow + " Wrap long text in [text] to page it.");
  }
  const keyed = needsKeyedRows(batch);
  const value = keyed ? batchRows(batch) : batch;
  const paging = keyed ? "Join any json_part strings by key in order, then JSON.parse. Repeat with offset=next_offset." : undefined;
  const columns: [string, unknown[]][] = [];
  let total = 0;
  const entries: [string, unknown][] = Object.entries(isList(value) ? { rows: value } : value);
  for (const [key, rows] of entries) {
    if (!isList(rows)) throw new Error(narrow);
    columns.push([key, rows]);
    total = Math.max(total, rows.length);
  }
  if (offset >= total) throw new Error("Offset is past the last row. Use next_offset from the previous page.");

  function render(end: number): string {
    const result = isList(value) ? value.slice(offset, end)
      : Object.fromEntries(columns.map(([key, rows]) => [key, rows.slice(offset, end)]));
    return JSON.stringify({ result, offset, total_rows: total, next_offset: end < total ? end : null, paging });
  }

  // Reserve space for the longest continuation marker, then count encoded
  // items and separators for the requested page.
  let end = offset;
  let remaining = DISCOVERY_LIMIT - render(offset).length - (Math.max(String(total).length, 4) - String(offset).length);
  while (end < total) {
    for (const [, rows] of columns) {
      if (end < rows.length) remaining -= JSON.stringify(rows[end]).length + (end === offset ? 0 : 1);
    }
    if (remaining < 0) break;
    end++;
  }
  if (end === offset) throw new Error(narrow);
  return render(end);
}

// V8's old-space cap excludes binary backing stores. Catalog queries work
// with JSON, so don't offer those allocators in the discovery context.
const binaryGlobals = [
  "ArrayBuffer", "SharedArrayBuffer", "WebAssembly", "Int8Array", "Uint8Array", "Uint8ClampedArray",
  "Int16Array", "Uint16Array", "Int32Array", "Uint32Array", "BigInt64Array", "BigUint64Array",
  "Float16Array", "Float32Array", "Float64Array",
];

/** Runs synchronously inside the child's pack scope. The supervisor owns the deadline. */
export function discover(source: string, offset: number): string {
  let remaining = 16;
  let refusal: string | undefined;
  let readText = false;
  let declarations: string[] | undefined;
  function refuse(message: string): never {
    refusal = message;
    throw new Error(message);
  }
  function check(name: string) {
    if (--remaining < 0 || typeof name !== "string") refuse("Expected string arguments and at most 16 reads");
    if (name.length > 200) refuse("Lookup too long");
  }
  function lines(term: string) {
    check(term);
    const needle = term.trim().toLowerCase();
    if (!needle) refuse("Supply a nonempty keyword, e.g. kit.lines('WallSpec'). For nearby lines use { grep: 'WallSpec', context: 3 } without discover.");
    declarations ??= kitDeclarations().split("\n");
    return declarations.filter(line => line.toLowerCase().includes(needle));
  }
  const kit = {
    list(prefix = "", start = 0) {
      check(prefix);
      if (!Number.isSafeInteger(start) || start < 0) refuse("Expected a nonnegative integer list offset");
      const listed = kitFunctionIndex().list(prefix, start);
      if (start === 0 && !listed.names.length && !prefix.includes(".")) {
        const names = searchReference(prefix, 32).filter(hit => hit.kind === "function").map(hit => hit.name);
        return { names, next: null };
      }
      return listed;
    },
    signature(name = "") {
      check(name);
      return kitFunctionIndex().find(name)?.signature ?? null;
    },
    search(query = "") {
      check(query);
      return copy(searchHits(query, true));
    },
    topic(name = "") {
      check(name);
      return copy(discoveryTopic(name));
    },
    example(name = "") {
      check(name);
      return KIT_EXAMPLES.find(e => e.name === name)?.source ?? null;
    },
    lines,
    declarations(term: string) {
      readText = true;
      return lines(term).join("\n");
    },
  };
  // Return JSON snapshots so a query can't mutate the catalog it reads later.
  function copy(value: unknown): unknown {
    return JSON.parse(JSON.stringify(value));
  }
  for (const [key, load] of Object.entries({
    functions: () => KIT_ENTRIES.map(({ name, summary, signature }) => ({ name, summary, signature })),
    recipes: () => allKitRecipes(),
    examples: () => KIT_EXAMPLES.map(({ name, title, builds }) => ({ name, title, builds })),
  })) {
    let rows: unknown;
    Object.defineProperty(kit, key, { get() {
      if (!rows) {
        check("");
        rows = copy(load());
      }
      return rows;
    } });
  }
  const globals = Object.create(null);
  for (const key of binaryGlobals) {
    Object.defineProperty(globals, key, { get: () => refuse("Discovery's memory limit excludes binary buffers. Use plain arrays or strings.") });
  }
  let output: string | undefined;
  try {
    const query = runInNewContext(`"use strict"; (\n${source}\n)`, globals, { filename: "discover.js" });
    const value = query(Object.freeze(kit));
    if (value !== undefined && typeof value?.then !== "function") output = JSON.stringify({ result: value });
  } catch (err) {
    if (refusal) throw new Error(refusal);
    let detail = "";
    try {
      if (typeof err !== "symbol") detail = String(err).trim().slice(0, 300);
    } catch {
      // A query may throw an object whose toString also throws.
    }
    let hint = 'Pass a synchronous JS arrow, e.g. kit => kit.search("wall").';
    if (!source.includes("=>")) hint = 'For keywords use { search: "wall" }. ' + hint;
    else if (detail.includes("null")) hint = "kit.topic and kit.example can return null. Check the name or use optional chaining.";
    else if (detail.includes("not a function")) {
      hint = 'kit.topic returns an object or null. kit.search returns a list. For commands use { command: "..." } separately.';
      if (readText) hint = "kit.declarations returns text. Use kit.lines(term) for array methods. kit.topic returns an object or null.";
    }
    throw new Error(`${detail || "Query threw an error."} ${hint}`);
  }
  if (refusal) throw new Error(refusal);
  if (!output || output === "{}") throw new Error("Return a synchronous JSON value from kit => ...");
  return page(output, offset);
}
