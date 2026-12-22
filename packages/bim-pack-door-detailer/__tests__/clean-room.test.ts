/**
 * @jest-environment node
 *
 * Clean room for the door detailer port: no maker name, model number or document id anywhere in the package (checked
 * by digest, so this test names none), no sources bibliography, receipts from another project, bills of materials or
 * home paths, and src imports only the add-on contract, Openings and zod. An optional private term list (env
 * DOOR_DETAILER_PRIVATE_TERMS, a file outside the repo) is reported by file, line and list line, never by term.
 */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { moduleSpecifiers } from "../../bim-pack-openings/__tests__/helpers/module-specifiers";
import { OTHER_PROJECT_DIGESTS, VENDOR_DIGESTS } from "./helpers/vendor-digests";

const ROOT = join(__dirname, "..");
const SRC = join(ROOT, "src");
const ALLOWED = new Set(["@permitzip/bim-pack/runtime", "@permitzip/bim-kernel", "bim-pack-openings", "zod"]);

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    if (d.name === "node_modules") return [];
    const p = join(dir, d.name);
    return d.isDirectory() ? walk(p) : [p];
  });
}

const FILES = walk(ROOT).map((p) => ({ path: relative(ROOT, p), text: readFileSync(p, "utf8") }));
const tokens = (s: string) => s.normalize("NFKC").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const digest = (s: string) => createHash("sha256").update(s).digest("hex");

/** Lines where a run of one to three adjacent tokens, joined without separators, digests to a listed term. */
function digestHits(digests: ReadonlySet<string>): string[] {
  const hits: string[] = [];
  for (const f of FILES) {
    f.text.split("\n").forEach((line, i) => {
      const t = tokens(line);
      for (let k = 0; k < t.length; k++) {
        let run = "";
        for (let n = 0; n < 3 && k + n < t.length; n++) {
          run += t[k + n];
          // A number is a term only as a whole token, never as part of a join.
          if (n > 0 && /^\p{N}+$/u.test(t[k + n]!) && /^\p{N}+$/u.test(t[k]!)) continue;
          if (digests.has(digest(run))) hits.push(`${f.path}:${i + 1}`);
        }
      }
    });
  }
  return [...new Set(hits)];
}

describe("clean room", () => {
  it("the digest guard works: a made-up maker name written three ways is found, by line only", () => {
    const fake = new Set([digest("acmedoorworks")]);
    const probe = ["Acme Doorworks strike", "acme-doorworks", "ACMEDOORWORKS"].map((line) => tokens(line));
    for (const t of probe) {
      const runs = t.flatMap((_, k) => [t[k]!, t[k]! + (t[k + 1] ?? ""), t[k]! + (t[k + 1] ?? "") + (t[k + 2] ?? "")]);
      expect(runs.some((r) => fake.has(digest(r)))).toBe(true);
    }
    expect(VENDOR_DIGESTS.size).toBeGreaterThan(50);
  });

  it("no file in the package names a listed maker, model number or document id", () => {
    expect(digestHits(VENDOR_DIGESTS)).toEqual([]);
  });

  it("the optional private term list finds nothing (skipped with a note when DOOR_DETAILER_PRIVATE_TERMS is unset)", () => {
    const file = process.env.DOOR_DETAILER_PRIVATE_TERMS;
    if (!file) {
      console.warn("DOOR_DETAILER_PRIVATE_TERMS unset: private term list not checked");
      return;
    }
    const lines = readFileSync(file, "utf8").split("\n");
    const listed = lines.map((l, i) => [i + 1, tokens(l).join("")] as const).filter(([, t]) => t !== "" && !lines[0]!.startsWith("#"));
    const byDigest = new Map(listed.map(([n, t]) => [digest(t), n]));
    const hits = digestHits(new Set(byDigest.keys()));
    expect(hits).toEqual([]);
  });

  it("ports no bibliography, receipts from another project, bills of materials, renders or CAD", () => {
    const formal = FILES.map((f) => f.path).filter((p) => p.startsWith("formal/"));
    const allowed = /^formal\/(README\.md|parts\/\w+\.tla|openings\/[A-Z0-9-]+\/(\w[\w-]*\.cfg|cases\.json|results\.json|graph\/([\w-]+\.graph\.json|PENDING-TLC\.md)|proof\/[\w-]+(\.graph)?\.txt))$/;
    expect(formal.filter((p) => !allowed.test(p))).toEqual([]);
    expect(FILES.map((f) => f.path).filter((p) => /sources\.md|bom\.md|baseline|equivalence|\.dot$|\.gz$|\.png$|\.jpe?g$|cad\//i.test(p))).toEqual([]);
  });

  it("holds no home paths, no e-mail addresses and no name of the project the parts came from", () => {
    const lines = (re: RegExp) => FILES.flatMap((f) => f.text.split("\n").flatMap((l, i) => (re.test(l) ? [`${f.path}:${i + 1}`] : [])));
    expect(lines(/\/(?:Users|home)\/\S|~\//)).toEqual([]);
    expect(lines(/[\w.+-]+@[\w-]+\.[a-z]{2,}/i)).toEqual([]);
    // The earlier project's name and its evidence folder, by digest (see vendor-digests.ts).
    expect(digestHits(OTHER_PROJECT_DIGESTS)).toEqual([]);
  });

  it("package.json is an unscoped private Apache-2.0 package whose peers are the kernel, the pack contract, Openings and zod", () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as Record<string, unknown>;
    expect([pkg.name, pkg.private, pkg.license]).toEqual(["bim-pack-door-detailer", true, "Apache-2.0"]);
    for (const k of ["repository", "publishConfig", "dependencies", "scripts"]) expect([k, pkg[k]]).toEqual([k, undefined]);
    expect(Object.keys(pkg.peerDependencies as object).sort()).toEqual(["@permitzip/bim-kernel", "@permitzip/bim-pack", "bim-pack-openings", "zod"]);
  });

  it("src imports only the add-on contract, the kernel, Openings, zod and its own files", () => {
    const bad: string[] = [];
    for (const { path, spec } of moduleSpecifiers(FILES.filter((x) => x.path.startsWith("src/") && x.path.endsWith(".ts")))) {
      if (spec.startsWith(".")) {
        if (!join(ROOT, path, "..", spec).startsWith(SRC)) bad.push(`${path}: ${spec}`);
      } else if (!ALLOWED.has(spec)) bad.push(`${path}: ${spec}`);
    }
    expect(bad).toEqual([]);
  });

  it("scripts use Node built-ins and their own files only (they run where TLC runs, with nothing installed)", () => {
    const bad: string[] = [];
    for (const { path, spec } of moduleSpecifiers(FILES.filter((x) => x.path.startsWith("scripts/") && x.path.endsWith(".mjs")))) {
      if (!spec.startsWith("node:") && !spec.startsWith("./")) bad.push(`${path}: ${spec}`);
    }
    expect(bad).toEqual([]);
  });
});
