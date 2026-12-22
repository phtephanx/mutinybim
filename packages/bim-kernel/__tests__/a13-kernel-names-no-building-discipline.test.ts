/**
 * @jest-environment node
 * @mutinybim-bare-kernel
 *
 * Round 13 guard: the kernel names no building discipline. Walls, doors,
 * windows, roofs and stairs get their types, rules and IFC mapping from the
 * Architecture add-on, so the kernel's sources say `architecture` /
 * `architectural` (any case) and `arch.<id>` class ids less over time, never
 * more.
 *
 * Counted: every `.ts` file under packages/bim-kernel/src except tests.
 * Fails when a file's count rises, or when a file the baseline doesn't list
 * uses one. Also fails when a count falls and the baseline doesn't, because
 * the gap would hide the next one: A13_BUILDING_WRITE=1 rewrites
 * `a13-kernel-names-no-building-discipline.baseline.json`. Only ever commit
 * a baseline that goes down. The coordinator owns the baseline.
 */
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { hitsIn, tooHigh, whereNew, type Rise } from "./new-lines";

const SRC = path.join(__dirname, "..", "src");
const BASELINE_FILE = path.join(__dirname, "a13-kernel-names-no-building-discipline.baseline.json");
const PATTERN = /\barchitectur(?:e|al)\b|\barch\.[a-z]/gi;

function sources(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) {
      if (name !== "__tests__") out.push(...sources(full));
    } else if (name.endsWith(".ts") && !name.endsWith(".test.ts")) out.push(full);
  }
  return out;
}

function counts(): Record<string, number> {
  const out: Record<string, number> = {};
  for (const file of sources(SRC)) {
    const n = (readFileSync(file, "utf8").match(PATTERN) ?? []).length;
    if (n > 0) out[path.relative(SRC, file).split(path.sep).join("/")] = n;
  }
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => (a < b ? -1 : 1)));
}

const repoFile = (key: string) => `packages/bim-kernel/src/${key}`;

function failure(rises: readonly Rise[]): string {
  return [
    "The kernel may not name a building discipline (`architecture`, `architectural` or an `arch.` class id). Move this code to the Architecture add-on (packages/bim-pack-architecture), or if it's only wording, say it without the discipline.",
    ...rises.flatMap((rise) => whereNew(rise)),
  ].join("\n");
}

describe("a13 kernel names no building discipline", () => {
  it("no kernel file names a building discipline more than the baseline allows", () => {
    const now = counts();
    if (process.env.A13_BUILDING_WRITE === "1") {
      writeFileSync(BASELINE_FILE, `${JSON.stringify({ comment: "Shrink-only. Lower only; see the test's header.", files: now }, null, 2)}\n`);
    }
    const baseline = (JSON.parse(readFileSync(BASELINE_FILE, "utf8")) as { files: Record<string, number> }).files;
    const rises = Object.entries(now).flatMap(([file, n]) => (n > (baseline[file] ?? 0) ? [`${file}: ${baseline[file] ?? 0} -> ${n}`] : []));
    if (rises.length > 0) {
      throw new Error(failure(Object.entries(now).filter(([key, n]) => n > (baseline[key] ?? 0)).map(([key]) => (
        { file: repoFile(key), was: baseline[key] ?? 0, hits: hitsIn(repoFile(key), readFileSync(path.join(SRC, key), "utf8"), [PATTERN]) }
      ))));
    }
    expect(rises).toEqual([]);
    const high = tooHigh(baseline, now, "Run `A13_BUILDING_WRITE=1 npx jest packages/bim-kernel/__tests__/a13-kernel-names-no-building-discipline.test.ts` and commit a13-kernel-names-no-building-discipline.baseline.json.");
    if (high !== null) throw new Error(high);
  });

  it("a failure names the line and where the code belongs", () => {
    const file = repoFile("sample.ts");
    const text = failure([{ file, was: 0, hits: hitsIn(file, 'const a = 1;\nconst id = "arch.wall";\n', [PATTERN]) }]);
    expect(text).toContain("packages/bim-pack-architecture");
    expect(text).toContain('\n  packages/bim-kernel/src/sample.ts:2: const id = "arch.wall";');
  });
});
