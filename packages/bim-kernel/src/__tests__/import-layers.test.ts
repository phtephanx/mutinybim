/**
 * @jest-environment node
 * @mutinybim-bare-kernel
 *
 * MutinyBIM layer guard (KERNEL-FOUNDATION §2, MIGRATION-PLAN §2).
 *
 * Walks the runtime imports of every `packages/bim-*` source file and
 * `services/bim-authority/src`: `import type`, `export type` and imports whose
 * names are all `type X` vanish at runtime and do not count; `export * from`
 * does. Then two checks against `import-cycles.baseline.json`:
 *
 * - Runtime import cycles, as strongly connected groups. A new group, or a
 *   group that grows past its baseline, fails. A value read at load time
 *   (`z.enum(X)`, `new Set(X)`) through a cycle is how round 4's production
 *   bundle died (`8c5fc8b56`).
 * - Layer rules: a lower layer importing a higher one fails, unless the edge
 *   is listed in the baseline (today's debts, shrink-only).
 *
 * A baseline entry that no longer occurs fails too, because it would let the
 * same import back in unnoticed: delete the entry (the ratchet only goes down).
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { newIn } from "../../__tests__/new-lines";

const ROOT = path.resolve(__dirname, "../../../..");
const BASELINE_FILE = path.join(__dirname, "import-cycles.baseline.json");

interface Baseline {
  readonly runtimeCycleGroups: readonly (readonly string[])[];
  readonly layerViolations: Readonly<Record<string, readonly string[]>>;
}

type Graph = ReadonlyMap<string, readonly string[]>;

// Only a named or star export can re-export a module. A value declaration
// can contain example text such as an import statement in a help message.
const IMPORT_RE = /^\s*(import|export(?!\s+(?:const|let|var|function|class|default|async|enum|interface)\b))\s+([^;]*?)\s+from\s+["']([^"']+)["']/gm;
const SIDE_EFFECT_RE = /^\s*import\s+["']([^"']+)["']/gm;

function isTypeOnly(clause: string): boolean {
  if (/^type\b/.test(clause)) return true;
  const braces = clause.match(/^\{([\s\S]*)\}$/);
  if (!braces?.[1]) return false;
  const names = braces[1].split(",").map((s) => s.trim()).filter(Boolean);
  return names.length > 0 && names.every((n) => n.startsWith("type "));
}

function sourceFile(candidate: string): boolean {
  return /\.tsx?$/.test(candidate) && existsSync(candidate) && statSync(candidate).isFile();
}

function tryFile(base: string): string | null {
  const bare = base.replace(/\.(js|mjs)$/, "");
  for (const c of [base, `${bare}.ts`, `${bare}.tsx`, path.join(base, "index.ts"), path.join(base, "index.tsx")]) if (sourceFile(c)) return c;
  return null;
}

const exportMaps = new Map<string, Readonly<Record<string, unknown>>>();

function resolvePackage(spec: string): string | null {
  const m = spec.match(/^@permitzip\/(bim-[a-z0-9-]+)(\/.*)?$/);
  if (!m?.[1]) return null;
  const dir = path.join(ROOT, "packages", m[1]);
  const pkgFile = path.join(dir, "package.json");
  if (!existsSync(pkgFile)) return null;
  let map = exportMaps.get(dir);
  if (!map) {
    const pkg: unknown = JSON.parse(readFileSync(pkgFile, "utf8"));
    const exp = typeof pkg === "object" && pkg !== null && "exports" in pkg ? pkg.exports : undefined;
    map = typeof exp === "string" ? { ".": exp } : typeof exp === "object" && exp !== null ? (exp as Record<string, unknown>) : {};
    exportMaps.set(dir, map);
  }
  const target = map[`.${m[2] ?? ""}`];
  return typeof target === "string" ? tryFile(path.join(dir, target)) : null;
}

function resolveSpec(from: string, spec: string): string | null {
  return spec.startsWith(".") ? tryFile(path.resolve(path.dirname(from), spec)) : resolvePackage(spec);
}

interface Edge {
  readonly to: string;
  readonly relative: boolean;
  readonly line: number;
}

/** The line an import starts on; the patterns can match blank lines before it. */
function lineOf(source: string, match: RegExpMatchArray): number {
  const start = (match.index ?? 0) + match[0].search(/\S/);
  return source.slice(0, start).split("\n").length;
}

function valueImports(file: string, source = readFileSync(file, "utf8")): Edge[] {
  const out = new Map<string, Edge>();
  const add = (spec: string, match: RegExpMatchArray) => {
    const to = resolveSpec(file, spec);
    if (to && !out.has(to)) out.set(to, { to, relative: spec.startsWith("."), line: lineOf(source, match) });
  };
  for (const m of source.matchAll(IMPORT_RE)) {
    const clause = (m[2] ?? "").replace(/\s+/g, " ").trim();
    if (m[3] && !isTypeOnly(clause)) add(m[3], m);
  }
  for (const m of source.matchAll(SIDE_EFFECT_RE)) if (m[1]) add(m[1], m);
  return [...out.values()];
}

function walk(dir: string, out: string[]): void {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === "__tests__" || name === "dist") continue;
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.tsx?$/.test(name) && !/\.(test|spec)\.tsx?$/.test(name) && !name.endsWith(".d.ts")) out.push(p);
  }
}

const rel = (f: string) => path.relative(ROOT, f).split(path.sep).join("/");

function buildGraph(): { graph: Map<string, string[]>; relativeEdges: Set<string>; lines: Map<string, number> } {
  const files: string[] = [];
  for (const pkg of readdirSync(path.join(ROOT, "packages"))) {
    const src = path.join(ROOT, "packages", pkg, "src");
    if (pkg.startsWith("bim-") && existsSync(src)) walk(src, files);
  }
  walk(path.join(ROOT, "services/bim-authority/src"), files);
  const graph = new Map<string, string[]>();
  const relativeEdges = new Set<string>();
  const lines = new Map<string, number>();
  for (const f of files) {
    const edges = valueImports(f);
    graph.set(rel(f), edges.map((e) => rel(e.to)));
    for (const e of edges) {
      lines.set(`${rel(f)} -> ${rel(e.to)}`, e.line);
      if (e.relative) relativeEdges.add(`${rel(f)} -> ${rel(e.to)}`);
    }
  }
  return { graph, relativeEdges, lines };
}

/** Strongly connected groups of more than one file (or a file importing itself), each sorted. */
function cycleGroups(graph: Graph): string[][] {
  let next = 0;
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const groups: string[][] = [];
  const visit = (v: string) => {
    index.set(v, next);
    low.set(v, next);
    next++;
    stack.push(v);
    onStack.add(v);
    for (const w of graph.get(v) ?? []) {
      if (!graph.has(w)) continue;
      if (!index.has(w)) {
        visit(w);
        low.set(v, Math.min(low.get(v) ?? 0, low.get(w) ?? 0));
      } else if (onStack.has(w)) low.set(v, Math.min(low.get(v) ?? 0, index.get(w) ?? 0));
    }
    if (low.get(v) !== index.get(v)) return;
    const group: string[] = [];
    let w: string | undefined;
    do {
      w = stack.pop();
      if (w === undefined) break;
      onStack.delete(w);
      group.push(w);
    } while (w !== v);
    if (group.length > 1 || (graph.get(v) ?? []).includes(v)) groups.push(group.sort());
  };
  for (const v of [...graph.keys()].sort()) if (!index.has(v)) visit(v);
  return groups.sort((a, b) => b.length - a.length || (a[0] ?? "").localeCompare(b[0] ?? ""));
}

interface LayerRule {
  readonly id: string;
  readonly why: string;
  /** What to do about a new edge, for the failure message. */
  readonly instead: string;
  readonly from: (file: string) => boolean;
  readonly to: (file: string, relative: boolean) => boolean;
}

const K = "packages/bim-kernel/src/";
const inKernel = (f: string) => f.startsWith(K);
const kernelPath = (f: string) => (inKernel(f) ? f.slice(K.length) : null);
const isCommandModule = (f: string) => {
  const p = kernelPath(f);
  return p !== null && p !== "command-core.ts" && (p === "commands.ts" || p.startsWith("commands/") || /(^|\/)commands\.ts$/.test(p) || /-commands\.ts$/.test(p));
};
const UPPER_PACKAGES = ["bim-agent", "bim-ai", "bim-calc", "bim-lint", "bim-sheets", "bim-sync", "bim-library", "bim-ui", "bim-viewer", "bim-viewer-3d", "bim-grid", "bim-schedules-ui", "bim-devserver", "bim-mcp", "bim-mcp-packs", "bim-script-runner", "bim-cli", "bim-object-store", "bim-site-context"];
const packageOf = (f: string) => f.match(/^packages\/(bim-[a-z0-9-]+)\//)?.[1] ?? (f.startsWith("services/bim-authority/") ? "bim-authority" : null);

const LAYER_RULES: readonly LayerRule[] = [
  {
    id: "primitives-import-no-kernel",
    why: "L0 (bim-units, bim-formula, bim-geometry) imports nothing above it",
    instead: "If you only need a type, use `import type`. Otherwise pass the value in as an argument, or move this code to a package above.",
    from: (f) => ["bim-units", "bim-formula", "bim-geometry"].includes(packageOf(f) ?? ""),
    to: (t) => !["bim-units", "bim-formula", "bim-geometry"].includes(packageOf(t) ?? ""),
  },
  {
    id: "schema-imports-no-domain",
    why: "L1 schema (registry, catalog/types, parts, types) imports no domain (connections, routing, load-points)",
    instead: "If you only need a type, use `import type`. Otherwise move the shared code into the schema layer, or this code into the domain folder.",
    from: (f) => {
      const p = kernelPath(f);
      return p !== null && (p.startsWith("registry/") || p === "catalog/types.ts" || p === "parts.ts" || p === "types.ts");
    },
    to: (t) => {
      const p = kernelPath(t);
      return p !== null && (p.startsWith("connections/") || p.startsWith("routing/") || p.startsWith("load-points/"));
    },
  },
  {
    id: "spine-imports-no-commands",
    why: "L4 command-core.ts (the edit spine) imports no command module; domains register through its handler table",
    instead: "If you only need a type, use `import type`. Otherwise connect the command in commands.ts, which already imports command-core.ts. For work that must run on every edit, call registerEditHook from your own module.",
    from: (f) => f === `${K}command-core.ts`,
    to: (t) => isCommandModule(t),
  },
  {
    id: "spine-imports-no-derived",
    why: "L4 command-core.ts imports no L5 derived output (schedules, drawing, diagrams, crop, 3D views)",
    instead: "If you only need a type, use `import type`. Otherwise call command-core.ts from the derived code, not the other way round, or register through registerEditHook.",
    from: (f) => f === `${K}command-core.ts`,
    to: (t) => {
      const p = kernelPath(t);
      return p !== null && (p.startsWith("schedules/") || p.startsWith("drawing/") || p.startsWith("diagrams/") || p === "crop.ts" || p === "view3d.ts");
    },
  },
  {
    id: "kernel-imports-no-upper-packages",
    why: "the kernel imports no package built on it",
    instead: "If you only need a type, use `import type`. Otherwise move this code to the package it imports, or pass the value in as an argument.",
    from: inKernel,
    to: (t) => UPPER_PACKAGES.includes(packageOf(t) ?? ""),
  },
  {
    id: "public-entry-only",
    why: "packages and the model server import the kernel through @permitzip/bim-kernel (or a subpath in its exports), never a relative path into its src",
    instead: "Import from \"@permitzip/bim-kernel\" or one of the subpaths under exports in packages/bim-kernel/package.json. If what you need isn't exported, export it there.",
    from: (f) => !inKernel(f),
    to: (t, relative) => inKernel(t) && relative,
  },
  {
    id: "library-core-imports-no-engines",
    why: "bim-library core keeps calculation and formula engines (bim-calc, bim-formula) behind injected adapters (bim-calc.ts, bim-formula.ts)",
    instead: "If you only need a type, use `import type`. Otherwise put the code that runs the engine in packages/bim-library/src/bim-calc.ts or bim-formula.ts.",
    from: (f) => packageOf(f) === "bim-library" && f !== "packages/bim-library/src/bim-formula.ts" && f !== "packages/bim-library/src/bim-calc.ts",
    to: (t) => ["bim-calc", "bim-formula"].includes(packageOf(t) ?? ""),
  },
];

function layerViolations(graph: Graph, relativeEdges: ReadonlySet<string>): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const rule of LAYER_RULES) {
    const found: string[] = [];
    for (const [from, tos] of graph) {
      if (!rule.from(from)) continue;
      for (const to of tos) if (to !== from && rule.to(to, relativeEdges.has(`${from} -> ${to}`))) found.push(`${from} -> ${to}`);
    }
    out[rule.id] = found.sort();
  }
  return out;
}

interface RatchetReport {
  readonly failures: string[];
  readonly stale: string[];
  /** The same failures as data, for `explain`. */
  readonly cycles: (readonly string[])[];
  readonly edges: { readonly rule: LayerRule; readonly edge: string }[];
}

function ratchet(groups: readonly (readonly string[])[], violations: Readonly<Record<string, readonly string[]>>, baseline: Baseline): RatchetReport {
  const failures: string[] = [];
  const stale: string[] = [];
  const cycles: (readonly string[])[] = [];
  const edges: { rule: LayerRule; edge: string }[] = [];
  for (const group of groups) {
    if (!baseline.runtimeCycleGroups.some((b) => group.every((f) => b.includes(f)))) {
      failures.push(`New or grown runtime import cycle (${group.length} files): ${group.join(", ")}`);
      cycles.push(group);
    }
  }
  baseline.runtimeCycleGroups.forEach((b, i) => {
    const left = groups.filter((group) => group.every((f) => b.includes(f)));
    if (left.some((group) => group.length === b.length)) return;
    if (left.length > 0) stale.push(`Baseline cycle group ${i} got smaller. Replace it in runtimeCycleGroups in ${rel(BASELINE_FILE)} with ${left.map((group) => JSON.stringify(group)).join(", ")} and commit that.`);
    else stale.push(`Baseline cycle group ${i} (${b.length} files) is gone. Delete it from runtimeCycleGroups in ${rel(BASELINE_FILE)} and commit that.`);
  });
  for (const rule of LAYER_RULES) {
    const allowed = new Set(baseline.layerViolations[rule.id] ?? []);
    const now = new Set(violations[rule.id] ?? []);
    for (const edge of now) {
      if (allowed.has(edge)) continue;
      failures.push(`${rule.id} (${rule.why}): ${edge}`);
      edges.push({ rule, edge });
    }
    for (const edge of allowed) if (!now.has(edge)) stale.push(`"${edge}" no longer occurs. Delete it from ${rule.id} in ${rel(BASELINE_FILE)} and commit that.`);
  }
  return { failures, stale, cycles, edges };
}

/** The shortest way from one file of a group back to another, both included. */
function shortestPath(graph: Graph, group: ReadonlySet<string>, from: string, to: string): string[] {
  const cameFrom = new Map<string, string | null>([[from, null]]);
  for (const file of cameFrom.keys()) {
    if (file === to) break;
    for (const next of graph.get(file) ?? []) if (group.has(next) && !cameFrom.has(next)) cameFrom.set(next, file);
  }
  const out: string[] = [];
  for (let at: string | null | undefined = to; at; at = cameFrom.get(at)) out.unshift(at);
  return out;
}

/** One loop in a cycle group: the shortest through an import this branch added, or the shortest of all when none is known. */
function loopIn(graph: Graph, group: readonly string[], isNew: (from: string, to: string) => boolean): string[] {
  const members = new Set(group);
  const imports = group.flatMap((from) => (graph.get(from) ?? []).filter((to) => members.has(to)).map((to) => ({ from, to })));
  const added = imports.filter(({ from, to }) => isNew(from, to));
  const loops = (added.length > 0 ? added : imports).map(({ from, to }) => [from, ...shortestPath(graph, members, to, from)]);
  return loops.sort((a, b) => a.length - b.length)[0] ?? [];
}

/** The failures in words: what to do first, then each import's file and line. */
function explain(report: RatchetReport, graph: Graph, lines: ReadonlyMap<string, number>): string {
  const importLine = (edge: string) => {
    const [from, to] = edge.split(" -> ");
    return `  ${from}:${lines.get(edge) ?? 1} imports ${to}`;
  };
  const layers = LAYER_RULES.flatMap((rule) => {
    const edges = report.edges.filter((e) => e.rule === rule);
    return edges.length > 0 ? [`This import isn't allowed: ${rule.why}. ${rule.instead}`, ...edges.map((e) => importLine(e.edge))] : [];
  });
  const cycles = report.cycles.flatMap((group) => {
    const added = newIn(group);
    const loop = loopIn(graph, group, (from, to) => added(from, lines.get(`${from} -> ${to}`) ?? 0));
    return [
      "These files import each other in a loop, which can crash the app as it loads. Break one of these imports: use `import type` if it only needs types, or move the shared code to a file both can import.",
      ...loop.slice(1).map((to, i) => importLine(`${loop[i]} -> ${to}`)),
      ...(group.length > loop.length - 1 ? [`  ${group.length} files are in loops together. This is one loop, so run the check again after breaking it.`] : []),
    ];
  });
  return [...layers, ...cycles].join("\n");
}

function loadBaseline(): Baseline {
  const raw: unknown = JSON.parse(readFileSync(BASELINE_FILE, "utf8"));
  if (typeof raw !== "object" || raw === null || !("runtimeCycleGroups" in raw) || !("layerViolations" in raw)) throw new Error("import-cycles.baseline.json needs runtimeCycleGroups and layerViolations");
  return raw as Baseline;
}

describe("MutinyBIM import layers", () => {
  const { graph, relativeEdges, lines } = buildGraph();
  const baseline = loadBaseline();

  it("reads runtime imports and skips type-only ones, so the checks below are not vacuous", () => {
    expect(graph.size).toBeGreaterThan(400);
    expect(graph.get(`${K}commands.ts`)).toContain(`${K}command-core.ts`);
    expect(graph.get(`${K}index.ts`)).toContain(`${K}schedules/paper.ts`);
    // command-core names `Command` with `import type` from commands.ts: no runtime edge.
    expect(graph.get(`${K}command-core.ts`)).not.toContain(`${K}commands.ts`);
    // A package import resolves through the package's exports map.
    expect(graph.get("packages/bim-pack-mechanical/src/calc/ventilation/engine.ts")).toContain(`${K}packs/index.ts`);
  });

  it("keeps runtime re-exports but ignores imports printed in a help string", () => {
    const from = path.join(__dirname, "../index.ts");
    const sources = [
      `export const hint = { text: 'import { defineScript } from "@permitzip/bim-script";' };`,
      'export { type A } from "./commands";',
      'export { type B, value } from "./command-core";',
      'export /* public */ * as paper from "./schedules/paper";',
      'import "./drawing/views";',
    ];
    const edges = valueImports(from, sources.join("\n"));
    expect(edges.map(edge => path.basename(edge.to)).sort()).toEqual(["command-core.ts", "paper.ts", "views.ts"]);
  });

  it("has no runtime import cycle or layer violation beyond the baseline", () => {
    const report = ratchet(cycleGroups(graph), layerViolations(graph, relativeEdges), baseline);
    if (report.failures.length > 0) throw new Error(explain(report, graph, lines));
    if (report.stale.length > 0) throw new Error(report.stale.join("\n"));
  });

  it("fails on the round-4 shape: the spine importing view and organization commands again", () => {
    const old = new Map(graph);
    old.set(`${K}command-core.ts`, [...(graph.get(`${K}command-core.ts`) ?? []), `${K}commands/views.ts`, `${K}organization/commands.ts`]);
    const report = ratchet(cycleGroups(old), layerViolations(old, relativeEdges), baseline);
    expect(report.failures.some((f) => f.startsWith("New or grown runtime import cycle"))).toBe(true);
    expect(report.failures).toContain(`spine-imports-no-commands (${LAYER_RULES[2]?.why}): ${K}command-core.ts -> ${K}commands/views.ts`);
  });

  it("fails when a lower layer imports a higher one", () => {
    const bad = new Map(graph);
    bad.set(`${K}registry/types.ts`, [...(graph.get(`${K}registry/types.ts`) ?? []), `${K}routing/commands.ts`]);
    bad.set("packages/bim-units/src/index.ts", [...(graph.get("packages/bim-units/src/index.ts") ?? []), `${K}index.ts`]);
    bad.set("packages/bim-library/src/items/demand-profile.ts", [...(graph.get("packages/bim-library/src/items/demand-profile.ts") ?? []), "packages/bim-calc/src/index.ts"]);
    const failures = ratchet(cycleGroups(bad), layerViolations(bad, relativeEdges), baseline).failures;
    expect(failures.some((f) => f.startsWith("schema-imports-no-domain") && f.endsWith(`${K}registry/types.ts -> ${K}routing/commands.ts`))).toBe(true);
    expect(failures.some((f) => f.startsWith("primitives-import-no-kernel"))).toBe(true);
    expect(failures.some((f) => f.startsWith("library-core-imports-no-engines"))).toBe(true);
  });

  it("a failure names each import's line and what to do instead", () => {
    const from = `${K}registry/types.ts`;
    const to = `${K}routing/commands.ts`;
    const report = ratchet([["a.ts", "b.ts", "c.ts"]], { "schema-imports-no-domain": [`${from} -> ${to}`] }, { runtimeCycleGroups: [], layerViolations: {} });
    const loops = new Map([["a.ts", ["b.ts"]], ["b.ts", ["c.ts", "a.ts"]], ["c.ts", ["a.ts"]]]);
    const text = explain(report, loops, new Map([[`${from} -> ${to}`, 7], ["a.ts -> b.ts", 2], ["b.ts -> a.ts", 3]]));
    expect(text).toContain(`use \`import type\``);
    expect(text).toContain(`\n  ${from}:7 imports ${to}`);
    expect(text).toContain("\n  a.ts:2 imports b.ts\n  b.ts:3 imports a.ts\n");
  });

  it("a baseline entry that no longer occurs is reported with where to delete it", () => {
    const report = ratchet([], {}, { runtimeCycleGroups: [["a.ts", "b.ts"]], layerViolations: { "public-entry-only": ["a.ts -> b.ts"] } });
    expect(report.failures).toEqual([]);
    expect(report.stale).toEqual([
      expect.stringContaining("Delete it from runtimeCycleGroups in packages/bim-kernel/src/__tests__/import-cycles.baseline.json"),
      expect.stringContaining('"a.ts -> b.ts" no longer occurs. Delete it from public-entry-only in packages/bim-kernel/src/__tests__/import-cycles.baseline.json'),
    ]);
  });

  it("a cycle that lost a file is reported with the smaller group to keep", () => {
    const stale = (group: string[]) => ratchet([group], {}, { runtimeCycleGroups: [["a.ts", "b.ts", "c.ts"]], layerViolations: {} }).stale;
    expect(stale(["a.ts", "b.ts"])).toEqual([expect.stringContaining('with ["a.ts","b.ts"] and commit that.')]);
    expect(stale(["a.ts", "b.ts", "c.ts"])).toEqual([]);
  });

  it("finds a deliberately added two-file cycle", () => {
    const groups = cycleGroups(new Map([["a.ts", ["b.ts"]], ["b.ts", ["a.ts"]], ["c.ts", ["a.ts"]]]));
    expect(groups).toEqual([["a.ts", "b.ts"]]);
  });
});
