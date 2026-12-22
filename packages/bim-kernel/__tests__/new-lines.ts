/**
 * Says which lines are new when a source check's count goes up. The baselines
 * keep a count per file, not the lines, so this asks Git what the branch
 * added. Only messages use it: whether a check passes never depends on Git.
 * Also words the opposite case, a baseline that allows more than the code has.
 */
import { execFileSync } from "node:child_process";
import path from "node:path";

const ROOT = path.resolve(__dirname, "../../..");

/** One match of a check's pattern. `file` is relative to the repository, with forward slashes. */
export interface Hit {
  readonly file: string;
  readonly line: number;
  readonly text: string;
}

/** A file whose count went from `was` to `hits.length`. */
export interface Rise {
  readonly file: string;
  readonly was: number;
  readonly hits: readonly Hit[];
}

/** Every match of `patterns` in `source`, one hit per match. */
export function hitsIn(file: string, source: string, patterns: readonly RegExp[]): Hit[] {
  const lines = source.split("\n");
  // matchAll walks forward within each pattern, including matches that span lines.
  // Advance once per line instead of splitting the whole prefix again for every hit.
  return patterns.flatMap((pattern) => {
    let line = 0;
    let end = lines[0]!.length;
    return [...source.matchAll(pattern)].map((match) => {
      while (match.index > end) end += 1 + lines[++line]!.length;
      return { file, line: line + 1, text: lines[line]!.trim() };
    });
  });
}

function git(root: string, ...args: string[]): string | null {
  try {
    return execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 16 * 1024 * 1024 }).trim();
  } catch {
    return null;
  }
}

/** Where the branch left main. CI has no origin/main: it checks out the branch merged into main, so main is the first parent. */
function branchBase(root: string): string | null {
  return git(root, "merge-base", "origin/main", "HEAD") ?? git(root, "rev-parse", "--verify", "HEAD^1");
}

/** Tells whether this branch added or changed a line of one of `files`. Always false when Git can't say. */
export function newIn(files: readonly string[], root = ROOT): (file: string, line: number) => boolean {
  const base = files.length > 0 ? branchBase(root) : null;
  if (base === null) return () => false;
  const untracked = new Set((git(root, "ls-files", "--others", "--exclude-standard", "--", ...files) ?? "").split("\n"));
  const added = new Set<string>();
  let file = "";
  for (const row of (git(root, "diff", "--unified=0", "--no-color", "--no-ext-diff", "--src-prefix=a/", "--dst-prefix=b/", base, "--", ...files) ?? "").split("\n")) {
    if (row.startsWith("+++ b/")) file = row.slice("+++ b/".length);
    const [, start, count] = /^@@ -\S+ \+(\d+)(?:,(\d+))? @@/.exec(row) ?? [];
    for (let i = 0; start !== undefined && i < Number(count ?? 1); i++) added.add(`${file}:${Number(start) + i}`);
  }
  return (path, line) => untracked.has(path) || added.has(`${path}:${line}`);
}

/** The hits this branch added, or null when Git finds fewer than the `grew` there must be. */
export function newHits(hits: readonly Hit[], grew: number, root = ROOT): Hit[] | null {
  const isNew = newIn([...new Set(hits.map((h) => h.file))], root);
  const added = hits.filter((h) => isNew(h.file, h.line));
  return added.length >= grew ? added : null;
}

/** Each hit's file, line and source, indented for a message, once per line. */
export function show(hits: readonly Hit[]): string[] {
  return [...new Set([...hits].sort((a, b) => (a.file === b.file ? a.line - b.line : a.file < b.file ? -1 : 1)).map((h) => `  ${h.file}:${h.line}: ${h.text.slice(0, 160)}`))];
}

/** The lines that took a file over its count. When Git can't pick them out, every match, under the old and new count. */
export function whereNew(rise: Rise, root = ROOT): string[] {
  const added = newHits(rise.hits, rise.hits.length - rise.was, root);
  if (added) return show(added);
  if (rise.was === 0) return show(rise.hits);
  return [`  ${rise.file} went from ${rise.was} to ${rise.hits.length}. Look for what you added among:`, ...show(rise.hits)];
}

/** What to do about a baseline that allows more than the code has, or null when every count matches or is over. `fix` says how to lower it. */
export function tooHigh(allowed: Readonly<Record<string, number>>, now: Readonly<Record<string, number>>, fix: string): string | null {
  const rows = Object.entries(allowed).filter(([key, n]) => n > (now[key] ?? 0)).map(([key, n]) => `  ${key}: allows ${n}, the code has ${now[key] ?? 0}`);
  if (rows.length === 0) return null;
  return [`These counts went down, but the baseline still has the old ones, so new problems could slip in unnoticed. ${fix}`, ...rows].join("\n");
}
