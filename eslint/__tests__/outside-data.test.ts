/** @jest-environment node */
// @mutinybim-bare-kernel
import { Linter } from "eslint";
import * as parser from "@typescript-eslint/parser";
import plugin from "../plugins/mutinybim-outside-data.mjs";

function reports(code: string): number {
  const messages = new Linter().verify(`async function read<T>(res: Response, text: string, use: (v: unknown) => void) {\n${code}\n}`, [
    { files: ["**/*.ts"], languageOptions: { parser }, plugins: { data: plugin }, rules: { "data/no-unchecked-json": "error" } },
  ] as Linter.Config[], "a.ts");
  expect(messages.filter((m) => m.fatal)).toEqual([]);
  return messages.length;
}

it.each([
  ["a reply given a type", "return (await res.json()) as Thing"],
  ["a reply with a fallback", "return (await res.json().catch(() => null)) as Thing | null"],
  ["unknown first, then a type", "const body: unknown = await res.json(); return body as Thing"],
  ["a type hidden in a generic", "const body: unknown = await res.json().catch((err: unknown) => { log(err); return null }); if (!res.ok) throw new Error('no'); return body as T"],
  ["parsed text assigned later", "let raw: unknown; try { raw = JSON.parse(text) } catch { return null } return raw as Thing"],
  ["a chained reply", "return res.json().then((body) => use(body as Thing))"],
  ["a chained request", "return fetch('/x').then((r) => r.json()).then((body) => { use((body as { rows?: Row[] }).rows) })"],
])("reports %s", (_, code) => expect(reports(code)).toBe(1));

it.each([
  ["a schema", "const read = schema.safeParse(await res.json()); return read.success ? read.data : null"],
  ["the shared reader", "return readAnswer(res, schema, 'load it')"],
  ["unknown", "return (await res.json()) as unknown"],
  ["a cast that claims nothing", "const body: unknown = await res.json(); return (body as { error?: unknown } | null)?.error ?? (body as Record<string, unknown>).detail"],
  ["the form no-restricted-syntax reports", "return JSON.parse(text) as Thing"],
  ["a value that didn't come from outside", "const body: unknown = make(); return body as Thing"],
  ["the same name in another function", "const f = async () => { const body: unknown = await res.json(); use(body) }; const g = (body: unknown) => body as Thing; return [f, g]"],
])("allows %s", (_, code) => expect(reports(code)).toBe(0));
