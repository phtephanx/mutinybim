import { readFileSync } from "node:fs";
import { unzipSync, strFromU8 } from "fflate";
import type { ShapesTable } from "../../packages/bim-pack-structural/src/steel-catalogue/import";

/**
 * Reads one worksheet of an .xlsx file into text cells. No spreadsheet
 * library: an .xlsx is a zip of XML parts, and only shared strings, inline
 * strings and plain numbers are needed. Numbers come back as the text the file
 * stores, so no precision is lost to a float round trip.
 */

const unescape = (s: string) =>
  s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&amp;/g, "&");

function textOf(xml: string): string {
  let out = "";
  for (const m of xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)) out += m[1];
  return unescape(out);
}

const colIndex = (ref: string): number => {
  let n = 0;
  for (const ch of ref.replace(/\d+/g, "")) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
};

export interface WorkbookSheet {
  readonly name: string;
  readonly rows: readonly { readonly number: number; readonly cells: readonly (string | undefined)[] }[];
}

export function readWorkbook(path: string): WorkbookSheet[] {
  const files = unzipSync(new Uint8Array(readFileSync(path)));
  const text = (name: string) => (files[name] ? strFromU8(files[name]) : undefined);
  const shared: string[] = [];
  const ss = text("xl/sharedStrings.xml");
  if (ss) for (const m of ss.matchAll(/<si>([\s\S]*?)<\/si>/g)) shared.push(textOf(m[1] ?? ""));
  const wb = text("xl/workbook.xml") ?? "";
  const rels = text("xl/_rels/workbook.xml.rels") ?? "";
  const target = new Map<string, string>();
  for (const m of rels.matchAll(/<Relationship\b([^>]*)\/?>/g)) {
    const id = /Id="([^"]+)"/.exec(m[1] ?? "")?.[1];
    const t = /Target="([^"]+)"/.exec(m[1] ?? "")?.[1];
    if (id && t) target.set(id, t.startsWith("/") ? t.slice(1) : `xl/${t}`);
  }
  const sheets: WorkbookSheet[] = [];
  for (const m of wb.matchAll(/<sheet\b([^>]*)\/?>/g)) {
    const attrs = m[1] ?? "";
    const name = unescape(/name="([^"]*)"/.exec(attrs)?.[1] ?? "");
    const rid = /r:id="([^"]+)"/.exec(attrs)?.[1];
    const part = rid ? target.get(rid) : undefined;
    const xml = part ? text(part) : undefined;
    if (!xml) continue;
    const rows: { number: number; cells: (string | undefined)[] }[] = [];
    for (const r of xml.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
      const number = Number(/\br="(\d+)"/.exec(r[1] ?? "")?.[1] ?? rows.length + 1);
      const cells: (string | undefined)[] = [];
      for (const c of (r[2] ?? "").matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const a = c[1] ?? "";
        const ref = /\br="([A-Z]+\d+)"/.exec(a)?.[1];
        const type = /\bt="([^"]+)"/.exec(a)?.[1];
        const body = c[2] ?? "";
        const v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
        let value: string | undefined;
        if (type === "s") value = v === undefined ? undefined : shared[Number(v)];
        else if (type === "inlineStr") value = textOf(body);
        else if (v !== undefined) value = unescape(v);
        if (ref !== undefined && value !== undefined) cells[colIndex(ref)] = value;
      }
      rows.push({ number, cells });
    }
    sheets.push({ name, rows });
  }
  return sheets;
}

/** The first row is the header; later rows are shapes. Trailing empty cells are padded to the header's width. */
export function sheetToTable(sheet: WorkbookSheet): ShapesTable {
  const [head, ...rest] = sheet.rows;
  if (!head) throw new Error(`Sheet "${sheet.name}" is empty.`);
  const headers = Array.from({ length: head.cells.length }, (_, i) => head.cells[i] ?? "");
  const rows = rest.map((r) => Array.from({ length: headers.length }, (_, i) => r.cells[i]));
  return { headers, rows, firstRowNumber: (rest[0]?.number ?? head.number + 1) };
}
