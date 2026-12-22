/**
 * @jest-environment node
 *
 * Clean room: this add-on is built from the add-on contract and made-up openings only. The public part checks
 * generic things anyone can read here. The private part loads a term list from the file named by the env
 * OPENINGS_CLEAN_ROOM_TERMS (kept outside the repo) and reports hits by file, line and the term's line number in
 * that list, never the term itself. With the env unset, the private part is skipped with a warning.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { moduleSpecifiers } from "./helpers/module-specifiers";
import { norm, termHits } from "./helpers/term-match";

const ROOT = join(__dirname, "..");
const SRC = join(ROOT, "src");
// bim-kernel/lifecycle is the kernel's public stage entry (bim-pack itself imports it); src uses only currentStageIdOf.
const ALLOWED = new Set(["@permitzip/bim-pack/runtime", "@permitzip/bim-kernel", "@permitzip/bim-kernel/rated-routes", "@permitzip/bim-kernel/lifecycle", "@permitzip/bim-units", "zod"]);
// Batch 16: bim-units, for lengths (review on #437). The kernel itself depends on it, so a bare kernel has it too.
const OWNER = ["permit", "zip"].join("");
const BARE_MARKER = ["@mutinybim", "bare-kernel"].join("-");
const BARE_FILES = new Set(["__tests__/isolation.test.ts", "__tests__/rating-rule.bare.test.ts"]);

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    if (d.name === "node_modules") return [];
    const p = join(dir, d.name);
    return d.isDirectory() ? walk(p) : [p];
  });
}

const FILES = walk(ROOT).map((p) => ({ path: relative(ROOT, p), text: readFileSync(p, "utf8") }));
const SRC_FILES = FILES.filter((f) => f.path.startsWith("src/") && f.path.endsWith(".ts"));

function linesMatching(re: RegExp, files = FILES): string[] {
  const out: string[] = [];
  for (const f of files) f.text.split("\n").forEach((line, i) => re.test(line) && out.push(`${f.path}:${i + 1}`));
  return out;
}

describe("clean room: public checks", () => {
  const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as Record<string, unknown>;

  // Review fix: the agreed name and exactly the agreed peers, so a different scope or an extra peer fails.
  it("package.json is an unscoped private package with only kernel, pack, units and zod peers", () => {
    expect(pkg.name).toBe("bim-pack-openings");
    expect(pkg.private).toBe(true);
    expect(pkg.license).toBe("Apache-2.0");
    for (const k of ["repository", "publishConfig", "dependencies", "scripts"]) expect([k, pkg[k]]).toEqual([k, undefined]);
    const peers = Object.keys((pkg.peerDependencies ?? {}) as Record<string, string>).sort();
    expect(peers).toEqual([`@${OWNER}/bim-kernel`, `@${OWNER}/bim-pack`, `@${OWNER}/bim-units`, "zod"]);
  });

  it("sees ES, CommonJS and AMD dependencies without counting comments or the AMD module name", () => {
    const text = `
      import type { A } from "static";
      export * from "reexport";
      type T = import("type").B;
      import("dynamic");
      require("common");
      module.require("qualified");
      define(["first"], () => {});
      define("name", ["second", "third"], () => {});
      // require("comment")
    `;
    const names = moduleSpecifiers([{ path: "example.ts", text }]).map(({ spec }) => spec).sort();
    expect(names).toEqual(["common", "dynamic", "first", "qualified", "reexport", "second", "static", "third", "type"]);
  });

  it("src imports only the runtime entry, the kernel, rated routes, units, zod and its own files", () => {
    const bad: string[] = [];
    for (const { path, spec } of moduleSpecifiers(SRC_FILES)) {
      if (spec.startsWith(".")) {
        if (!join(ROOT, path, "..", spec).startsWith(SRC)) bad.push(`${path}: ${spec}`);
      } else if (!ALLOWED.has(spec)) bad.push(`${path}: ${spec}`);
    }
    expect(bad).toEqual([]);
  });

  it("names no upstream owner outside the @permitzip/bim- package names", () => {
    const scope = new RegExp(`@${OWNER}/bim-`, "g");
    const hits: string[] = [];
    for (const f of FILES) f.text.split("\n").forEach((line, i) => line.toLowerCase().replace(scope, "").includes(OWNER) && hits.push(`${f.path}:${i + 1}`));
    expect(hits).toEqual([]);
  });

  it("holds no home paths and no e-mail addresses", () => {
    expect(linesMatching(/\/(?:Users|home)\/\S/)).toEqual([]);
    expect(linesMatching(/[\w.+-]+@[\w-]+\.[a-z]{2,}/i)).toEqual([]);
  });

  it("only the two bare-kernel test files carry the bare-kernel marker", () => {
    expect(FILES.filter((f) => f.text.includes(BARE_MARKER)).map((f) => f.path).sort()).toEqual([...BARE_FILES].sort());
  });

  it("src prints no millimetres, names no code sections and disables no lint", () => {
    expect(linesMatching(/\$\{[^}]*\}\s*mm\b/, SRC_FILES)).toEqual([]);
    expect(linesMatching(/codes\.[a-z]/, SRC_FILES)).toEqual([]);
    expect(linesMatching(new RegExp(["eslint", "disable"].join("-")))).toEqual([]);
  });

  it("fixture files don't look like test files to jest", () => {
    expect(FILES.filter((f) => f.path.startsWith("__tests__/fixtures/") && /\.(test|spec)\./.test(f.path))).toEqual([]);
  });
});

describe("clean room: private term list", () => {
  const listPath = process.env.OPENINGS_CLEAN_ROOM_TERMS;
  const configured = typeof listPath === "string" && listPath !== "";
  const enabled = configured && existsSync(listPath);
  if (!configured) console.warn("clean-room: OPENINGS_CLEAN_ROOM_TERMS is not set; the private term check is SKIPPED");

  // Review fix: a path that is set but doesn't exist fails, so a mistyped path can't pass as a clean scan.
  (configured ? it : it.skip)("the configured term list exists", () => {
    expect([listPath, existsSync(listPath!)]).toEqual([listPath, true]);
  });

  (enabled ? it : it.skip)("no file holds a private term", () => {
    const terms = readFileSync(listPath!, "utf8")
      .split("\n")
      .map((t, i) => ({ n: i + 1, t: norm(t.trim()) }))
      .filter((x) => x.t !== "" && !x.t.startsWith("#"));
    expect(terms.length).toBeGreaterThan(0);
    const hits: string[] = [];
    for (const f of FILES) {
      norm(f.text)
        .split("\n")
        .forEach((line, i) => {
          for (const { n, t } of terms) if (termHits(t, line)) hits.push(`${f.path}:${i + 1} matches term on list line ${n}`);
        });
    }
    expect(hits).toEqual([]);
  });
});
