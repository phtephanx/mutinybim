// SPDX-License-Identifier: Apache-2.0

import { scriptSourceParts } from "@permitzip/bim-library";

/**
 * No sheet values typed into generators. A script marked `// @sheet-values`
 * builds from drawing sheets, so every size and position in it should come
 * from a read: a reviewed reference measurement, `ctx.read`, the model, or
 * a parameter the person sets. A number typed into the code can't be traced
 * back to a sheet, and a revised sheet changes nothing it built.
 *
 * Warn about nonzero numeric literals and unrecognized sheet reads.
 */

export type SheetValueWarningCode = "typed_sheet_value" | "unread_sheet";

export interface SheetValueWarning {
  readonly line: number;
  readonly rule: "sheet_values";
  readonly code: SheetValueWarningCode;
  readonly message: string;
}

export const SHEET_VALUES_MARKER = "@sheet-values";

/** Only a standalone marker opts in. Similar tags, URLs and examples in comments do not. */
const MARKER_RE = /^\/\/\s*@sheet-values(?=\s|$)(.*)$/;
const ASSUMED_RE = /^\/\/\s*ASSUMED\s*:\s*\S/;
const NUMBER = /^(?:\d|\.\d)/;
const TOKENS = /[a-zA-Z_$][\w$]*|0(?:[xX][\da-fA-F_]+|[bB][01_]+|[oO][0-7_]+)|(?:\d[\d_]*(?:\.[\d_]*)?|\.[\d_]+)(?:[eE][+-]?[\d_]+)?|===?|[^\s]/g;

const MAX_VALUES_PER_LINE = 6;
const brief = (value: string): string => value.length > 64 ? value.slice(0, 63) + "…" : value;

/** Recognizes direct source patterns. Never executes a script or proves a sheet was current. */
export function sheetValueWarnings(source: string): SheetValueWarning[] {
  if (!source.includes(SHEET_VALUES_MARKER)) return [];
  const { code, lineComments, strings } = scriptSourceParts(source.replace(/\r\n?|[\u2028\u2029]/g, "\n"));
  const sheets = new Map<string, number>();
  const assumed = new Set<number>();
  let marked = false;
  let line = 1;
  let cursor = 0;
  let lineStart = 0;
  for (const [start, text] of lineComments) {
    while (cursor < start) if (code[cursor++] === "\n") {
      line++;
      lineStart = cursor;
    }
    const alone = !code.slice(lineStart, start).trim();
    const marker = alone && MARKER_RE.exec(text);
    if (marker) {
      marked = true;
      for (const sheet of marker[1]!.split(/[\s,;]+/).filter(Boolean)) if (!sheets.has(sheet)) sheets.set(sheet, line);
    }
    if (ASSUMED_RE.test(text)) assumed.add(alone ? line + 1 : line);
  }
  if (!marked) return [];

  const typed = new Map<number, { values: string[]; more: number }>();
  const tokens: string[] = [];
  const back = (n: number) => tokens[tokens.length - n] ?? "";
  let depth = 0;
  let defaultDepth: number | null = null;
  line = 1;
  cursor = 0;
  for (const match of code.matchAll(TOKENS)) {
    const start = match.index!;
    while (cursor < start) if (code[cursor++] === "\n") line++;
    const text = match[0];
    const value = strings.get(start);
    // The first argument to ctx.read is the add-on read id, not a sheet id.
    // Only measurement labels may include a description after the sheet number.
    if (value !== undefined) {
      if (back(6) === "ctx" && back(5) === "." && back(4) === "model" && back(3) === "." && (back(2) === "get" || back(2) === "find") && back(1) === "(" && back(7) !== ".") {
        sheets.delete(value);
      } else if (back(3) === "." && (back(1) === "===" || back(1) === "==")) {
        if (back(2) === "label") sheets.delete(value.split(/\s/, 1)[0]!);
        if (back(2) === "number" || back(2) === "sheetNumber") sheets.delete(value);
      }
    }
    // A default may use an alias or a compound expression. Stop at its own
    // comma or closing brace, never at a comma inside a helper call.
    if (text === ":" && back(1) === "default" && (back(2) === "{" || back(2) === ",") && defaultDepth === null) defaultDepth = depth;
    if (depth === defaultDepth && (text === "," || text === "}")) defaultDepth = null;
    if ("([{".includes(text)) depth++;
    if (")]}".includes(text)) depth--;
    if (defaultDepth === null && NUMBER.test(text) && Number(text.replaceAll("_", "")) && !assumed.has(line)) {
      const sign = (back(1) === "-" || back(1) === "+") && (!back(2) || ["(", ":", ",", "[", "="].includes(back(2))) ? 1 : 0;
      const raw = sign ? back(1) + text : text;
      const quantity = back(4 + sign) === "units" && back(3 + sign) === "." && back(1 + sign) === "(";
      const row = typed.get(line) ?? { values: [], more: 0 };
      if (row.values.length < MAX_VALUES_PER_LINE) {
        const description = quantity ? "units." + back(2 + sign) + "(" + raw + ")" : back(1 + sign) === ":" ? back(2 + sign) + ": " + raw : raw;
        row.values.push(brief(description));
      } else row.more++;
      typed.set(line, row);
    }
    tokens.push(value === "default" ? "default" : text);
    if (tokens.length > 7) tokens.shift();
  }
  const warnings: SheetValueWarning[] = [];
  for (const [sheet, line] of sheets) warnings.push({
    line, rule: "sheet_values", code: "unread_sheet",
    message: "No direct read or measurement selector found for sheet " + brief(sheet) + ". Check the source and verify the pinned read.",
  });
  for (const [line, { values, more }] of typed) warnings.push({
    line, rule: "sheet_values", code: "typed_sheet_value",
    message: "Line " + line + " types " + values.join(", ") + (more ? " and " + more + " more values" : "") + " into a script marked @sheet-values. Use a reviewed read or a parameter, or mark the line // ASSUMED: <source>.",
  });
  return warnings.sort((a, b) => a.line - b.line);
}
