/**
 * @jest-environment node
 *
 * Issue #257 ratchet: sentences a person reads print lengths through
 * `display-units.ts` (`lengthText`, `paperSizeText`, …), in the model's
 * units, not as `${…} mm` or through a file's own feet/inches helper.
 *
 * Counted: every `.ts` file under packages/bim-kernel/src,
 * packages/bim-script/src and each add-on's packages/bim-pack-<name>/src, except
 * tests and generated files. A hit is a template that prints `${…} mm`, or
 * one that calls a private `feet(`, `inches(`, `ftIn(`, `feetInches(`, `ft(`
 * or `ftText(` inside `${…}`. Some hits are not refusals (a drawing's level
 * label, a nominal size callout, a part definition's own mm, a calc that
 * echoes its input in feet); they are counted all the same, so a new one is
 * a choice someone makes on purpose.
 *
 * Fails when a file's count rises, or when a file the baseline doesn't list
 * has one. Also fails when a count falls and the baseline doesn't, because
 * the gap would hide the next one: R257_LENGTHS_WRITE=1 rewrites
 * `r257-lengths-in-display-units.baseline.json`. Only ever commit
 * a baseline that goes down.
 */
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { hitsIn, tooHigh, whereNew, type Rise } from "./new-lines";

const PACKAGES = path.join(__dirname, "..", "..");
const REPO = path.join(PACKAGES, "..");
/** The kernel, the kit, and every add-on's sources (keyed by package name). */
const ROOTS: Readonly<Record<string, string>> = {
  kernel: path.join(PACKAGES, "bim-kernel", "src"),
  kit: path.join(PACKAGES, "bim-script", "src"),
  ...Object.fromEntries(
    readdirSync(PACKAGES)
      .filter((name) => name.startsWith("bim-pack-") && statSync(path.join(PACKAGES, name, "src"), { throwIfNoEntry: false })?.isDirectory())
      .map((name) => [name, path.join(PACKAGES, name, "src")]),
  ),
};
const BASELINE_FILE = path.join(__dirname, "r257-lengths-in-display-units.baseline.json");
/** `${…} mm`, allowing one level of braces inside the placeholder. */
const MM = /\$\{(?:[^{}`]|\{[^{}`]*\})*\}\s?mm\b/g;
const HELPER = /\$\{\s*(?:feet|inches|ftIn|feetInches|ft|ftText)\(/g;
const GENERATED = new Set(["examples.generated.ts"]);

function sources(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) {
      if (name !== "__tests__") out.push(...sources(full));
    } else if (name.endsWith(".ts") && !name.endsWith(".test.ts") && !GENERATED.has(name)) out.push(full);
  }
  return out;
}

function counts(): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [root, dir] of Object.entries(ROOTS)) {
    for (const file of sources(dir)) {
      const text = readFileSync(file, "utf8");
      const n = (text.match(MM) ?? []).length + (text.match(HELPER) ?? []).length;
      if (n > 0) out[`${root}/${path.relative(dir, file).split(path.sep).join("/")}`] = n;
    }
  }
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => (a < b ? -1 : 1)));
}

/** The source behind a baseline key such as `kernel/routing/rules.ts`, relative to the repository. */
function repoFile(key: string): string {
  const slash = key.indexOf("/");
  return path.relative(REPO, path.join(ROOTS[key.slice(0, slash)] ?? "", key.slice(slash + 1))).split(path.sep).join("/");
}

function failure(rises: readonly Rise[]): string {
  return [
    'Print this length with `lengthText(mm, unitSystemOf(model))`, so people read it in the model\'s own units. Both come from "@permitzip/bim-kernel" (display-units.ts inside the kernel). For a sheet size, use `paperSizeText`.',
    ...rises.flatMap((rise) => whereNew(rise)),
  ].join("\n");
}

describe("r257 lengths in display units", () => {
  it("no kernel, kit or add-on file prints more raw-mm or private-imperial lengths than the baseline allows", () => {
    const now = counts();
    if (process.env.R257_LENGTHS_WRITE === "1") {
      writeFileSync(BASELINE_FILE, `${JSON.stringify({ comment: "Shrink-only. Lower only; see the test's header.", files: now }, null, 2)}\n`);
    }
    const baseline = (JSON.parse(readFileSync(BASELINE_FILE, "utf8")) as { files: Record<string, number> }).files;
    const rises = Object.entries(now).flatMap(([file, n]) => (n > (baseline[file] ?? 0) ? [`${file}: ${baseline[file] ?? 0} -> ${n}`] : []));
    if (rises.length > 0) {
      throw new Error(failure(Object.entries(now).filter(([key, n]) => n > (baseline[key] ?? 0)).map(([key]) => {
        const file = repoFile(key);
        return { file, was: baseline[key] ?? 0, hits: hitsIn(file, readFileSync(path.join(REPO, file), "utf8"), [MM, HELPER]) };
      })));
    }
    expect(rises).toEqual([]);
    const high = tooHigh(baseline, now, "Run `R257_LENGTHS_WRITE=1 npx jest packages/bim-kernel/__tests__/r257-lengths-in-display-units.test.ts` and commit r257-lengths-in-display-units.baseline.json.");
    if (high !== null) throw new Error(high);
  });

  it("a failure names the line and what to use instead", () => {
    const file = "packages/bim-kernel/src/sample.ts";
    const text = failure([{ file, was: 0, hits: hitsIn(file, "// widths\nthrow new Error(`is ${w} mm wide`);\n", [MM, HELPER]) }]);
    expect(text).toContain("lengthText(mm, unitSystemOf(model))");
    expect(text).toContain("\n  packages/bim-kernel/src/sample.ts:2: throw new Error(`is ${w} mm wide`);");
  });

  it("the pattern sees what it is meant to", () => {
    const hits = (s: string) => (s.match(MM) ?? []).length + (s.match(HELPER) ?? []).length;
    expect(hits("`is ${Math.round(w)} mm wide`")).toBe(1);
    expect(hits("`at ${feet(at)} and ${inches(d)}`")).toBe(2);
    expect(hits("`${ft(drop)} ft below, invert ${ftText(invertFt)}`")).toBe(2);
    expect(hits("`is ${lengthText(w, units)} wide`")).toBe(0);
  });
});
