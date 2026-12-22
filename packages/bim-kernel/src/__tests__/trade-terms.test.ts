/**
 * @jest-environment node
 *
 * Trade-term ratchet (batch 5c, FOUNDATION-COVERAGE §3.3): trade knowledge
 * belongs in packs, not in `packages/bim-kernel`, so the count of
 * trade-specific words in the kernel's source only goes down.
 *
 * Counted: every `.ts` file under packages/bim-kernel/src except tests
 * (`__tests__/`, `*.test.ts`). The transitional first-party packs
 * (`packs/first-party/*`) ARE counted, so moving a trade out of the kernel
 * lowers the number. Identifiers are split into words first
 * (`electricalAdapter`, `ELECTRICAL_CALCS`, `wsfu_cold` → electrical,
 * adapter / electrical, calcs / wsfu, cold), then each word is compared,
 * case-insensitively, with each term and its plural (`circuit`, `circuits`).
 *
 * Fails when a term's total rises, or when a file the baseline doesn't list
 * uses any term. Also fails when a total falls and the baseline doesn't,
 * because the gap would hide the next word: TRADE_TERMS_WRITE=1 rewrites
 * `trade-terms.baseline.json`. Only ever commit a baseline that goes down.
 *
 * The terms, and why each is a trade's and not the kernel's:
 * - electrical, plumbing, mechanical: the three first-party trades by name.
 * - sanitary, grease, vent, sewer, drainage, interceptor: plumbing drainage
 *   systems and their parts.
 * - breaker, panelboard, panel, circuit, feeder, receptacle, conductor,
 *   conduit, ampacity, voltage, kva, amps: electrical distribution.
 * - nec, ipc, ifgc, imc: code books of one trade each.
 * - hvac, duct, cfm, diffuser, airflow, ventilation: air-side mechanical.
 * - wsfu, dfu, fixture: plumbing fixture units and fixtures.
 * - gas, mbh: fuel gas loads.
 * - sprinkler: fire protection (a pack in waiting).
 * Not counted, because the kernel needs them for any trade: network, load,
 * source, service, system, pipe (a shape every liquid trade routes), flow,
 * pressure, slope, clearance.
 */
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { newHits, show, tooHigh, type Hit } from "../../__tests__/new-lines";

const TERMS = [
  "electrical", "plumbing", "mechanical",
  "sanitary", "grease", "vent", "sewer", "drainage", "interceptor",
  "breaker", "panelboard", "panel", "circuit", "feeder", "receptacle", "conductor", "conduit", "ampacity", "voltage", "kva", "amps",
  "nec", "ipc", "ifgc", "imc",
  "hvac", "duct", "cfm", "diffuser", "airflow", "ventilation",
  "wsfu", "dfu", "fixture",
  "gas", "mbh",
  "sprinkler",
] as const;

type Term = (typeof TERMS)[number];
type Counts = Record<string, Partial<Record<Term, number>>>;

interface Baseline {
  readonly comment: string;
  readonly terms: readonly string[];
  readonly files: Counts;
}

const SRC = path.resolve(__dirname, "..");
const ROOT = path.resolve(SRC, "../../..");
const BASELINE_FILE = path.join(__dirname, "trade-terms.baseline.json");

const WORDS: ReadonlyMap<string, Term> = new Map(TERMS.flatMap((t) => [[t, t], [`${t}s`, t], [`${t}es`, t]] as const));

/** Each term's count in a source text, identifiers split into words. */
export function countTerms(text: string): Partial<Record<Term, number>> {
  const out: Partial<Record<Term, number>> = {};
  const split = text.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2");
  for (const raw of split.split(/[^A-Za-z]+/)) {
    if (raw.length < 3) continue;
    const term = WORDS.get(raw.toLowerCase());
    if (term) out[term] = (out[term] ?? 0) + 1;
  }
  return out;
}

function sourceFiles(dir: string, out: string[]): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "__tests__" || name === "node_modules") continue;
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) sourceFiles(p, out);
    else if (name.endsWith(".ts") && !name.endsWith(".test.ts") && !name.endsWith(".d.ts")) out.push(p);
  }
  return out;
}

function countKernel(): Counts {
  const counts: Counts = {};
  for (const file of sourceFiles(SRC, []).sort()) {
    const c = countTerms(readFileSync(file, "utf8"));
    if (Object.keys(c).length > 0) counts[path.relative(ROOT, file).split(path.sep).join("/")] = c;
  }
  return counts;
}

function totals(counts: Counts): Record<Term, number> {
  const out = Object.fromEntries(TERMS.map((t) => [t, 0])) as Record<Term, number>;
  for (const byTerm of Object.values(counts)) for (const t of TERMS) out[t] += byTerm[t] ?? 0;
  return out;
}

function readBaseline(): Baseline {
  const raw: unknown = JSON.parse(readFileSync(BASELINE_FILE, "utf8"));
  if (typeof raw !== "object" || raw === null || !("files" in raw) || !("terms" in raw)) throw new Error("trade-terms.baseline.json needs terms and files");
  return raw as Baseline;
}

/** Each use of `term` in a source text, one hit per use. */
function termHits(file: string, source: string, term: Term): Hit[] {
  return source.split("\n").flatMap((text, i) => Array.from({ length: countTerms(text)[term] ?? 0 }, () => ({ file, line: i + 1, text: text.trim() })));
}

/** What to do about terms whose total rose and new files that use one, or null when there are none. */
function failure(now: Counts, before: Counts, read: (file: string) => string): string | null {
  const was = totals(before);
  const is = totals(now);
  const hitsOf = (term: Term, files: readonly string[]) => files.flatMap((file) => (now[file]?.[term] ? termHits(file, read(file), term) : []));
  const files = Object.keys(now);
  const newFiles = files.filter((f) => !(f in before));
  const where = TERMS.flatMap((term) => {
    const inNewFiles = hitsOf(term, newFiles);
    if (is[term] <= was[term]) {
      // The total held, so the words came from another kernel file. A new file still can't have them.
      return inNewFiles.length > 0 ? [`"${term}" is in a new kernel file, which can't use trade words even if they moved from another file:`, ...show(inNewFiles)] : [];
    }
    // Look in every file: one under its own count can still be the one that grew.
    const added = newHits(hitsOf(term, files), is[term] - was[term]);
    return [
      `"${term}" went from ${was[term]} to ${is[term]} in the kernel:`,
      ...show(added ?? inNewFiles),
      ...(added ? [] : ["  Git can't tell which lines are new here. On your branch, run `git fetch origin main`, then `npx jest packages/bim-kernel/src/__tests__/trade-terms.test.ts` to see them."]),
    ];
  });
  if (where.length === 0) return null;
  return ["The kernel may not gain trade words. Move this code to its trade's add-on (packages/bim-pack-electrical, -plumbing, -mechanical and so on), or if it's only wording, use a neutral word such as system, network or service.", ...where].join("\n");
}

describe("trade terms in packages/bim-kernel (shrink-only)", () => {
  it("splits identifiers into words and counts plurals", () => {
    expect(countTerms("const electricalAdapter = ELECTRICAL_CALCS; // circuits, wsfu_cold, a gasket")).toEqual({ electrical: 2, circuit: 1, wsfu: 1 });
  });

  it("no term's total rises and no new file uses one", () => {
    const t0 = performance.now();
    const now = countKernel();
    const ms = performance.now() - t0;
    if (process.env.TRADE_TERMS_WRITE === "1") {
      const baseline: Baseline = { comment: "Trade-specific words per kernel source file (trade-terms.test.ts). Shrink-only: each word's total over all files may fall, never rise. One file's count may rise when a word moves between files.", terms: [...TERMS], files: now };
      writeFileSync(BASELINE_FILE, `${JSON.stringify(baseline, null, 2)}\n`);
    }
    const baseline = readBaseline();
    expect([...baseline.terms]).toEqual([...TERMS]);
    const was = totals(baseline.files);
    const is = totals(now);
    const rose = TERMS.filter((t) => is[t] > was[t]).map((t) => `${t}: ${was[t]} → ${is[t]}`);
    const newFiles = Object.keys(now).filter((f) => !(f in baseline.files)).map((f) => `${f} (${Object.entries(now[f] ?? {}).map(([t, n]) => `${t} ${n}`).join(", ")})`);
    const problem = failure(now, baseline.files, (file) => readFileSync(path.join(ROOT, file), "utf8"));
    if (problem !== null) throw new Error(problem);
    expect({ rose, newFiles }).toEqual({ rose: [], newFiles: [] });
    const high = tooHigh(was, is, "Run `TRADE_TERMS_WRITE=1 npx jest packages/bim-kernel/src/__tests__/trade-terms.test.ts` and commit trade-terms.baseline.json.");
    if (high !== null) throw new Error(high);
    expect(ms).toBeLessThan(2000);
  });

  it("a failure names the word, its line and where the code belongs", () => {
    const read = () => "const a = 1;\nconst ductSize = 2;\n";
    const rose = failure({ "packages/bim-kernel/src/sample.ts": { duct: 1 } }, {}, read);
    expect(rose).toContain("packages/bim-pack-electrical");
    expect(rose).toContain('"duct" went from 0 to 1 in the kernel:\n  packages/bim-kernel/src/sample.ts:2: const ductSize = 2;');
    const moved = failure({ "packages/bim-kernel/src/sample.ts": { duct: 1 } }, { "packages/bim-kernel/src/old.ts": { duct: 1 } }, read);
    expect(moved).toContain('"duct" is in a new kernel file');
    expect(moved).toContain("\n  packages/bim-kernel/src/sample.ts:2: const ductSize = 2;");
    expect(failure({ "packages/bim-kernel/src/sample.ts": { duct: 1 } }, { "packages/bim-kernel/src/sample.ts": { duct: 1 } }, read)).toBeNull();
  });
});
