/**
 * @jest-environment node
 *
 * Print Proof baseline: every Showcase sheet checked against the model that
 * printed it (`sheetProof`), on the Showcase as shipped and on a copy switched
 * to metric. Title-block fields set but not printed come from the existing
 * `title-field-not-printing` lint rule and count as value mismatches.
 *
 * Collisions are pairs of labels that can't be read, not the tight pairs that
 * only touch. Crowded labels counts each label in a collision once. Unit leaks
 * are lengths the kernel formatted, not words a person typed or trade sizes
 * like 4" PVC.
 *
 * These are ceilings, not exact counts: a change may lower any number without
 * touching this file. A number over its ceiling is a sheet that prints a new
 * lie; fix the sheet, not the number. Writes nothing to disk.
 */
import { ALL_RULES, type RuleContext } from "@permitzip/bim-lint";
import { commandSchema, executeCommand, sheetProof, type ModelState } from "@permitzip/bim-kernel";
import { createShowcaseDemoModel } from "../src/seed/showcase";

const PROJECT = "MutinyBIM Showcase";

const COUNTS = ["collisions", "crowdedLabels", "labelsOffHost", "valueMismatches", "generatedUnitLeaks", "titleBlockOverflows", "viewportOverhangs", "viewportOverlaps"] as const;
type PrintCounts = Record<(typeof COUNTS)[number], number>;

/** Every sheet's counts, by sheet number. */
function countBySheet(model: ModelState): Map<string, PrintCounts> {
  const sheets = new Map<string, PrintCounts>();
  const titleRule = ALL_RULES.find((r) => r.id === "title-field-not-printing");
  if (!titleRule) throw new Error("title-field-not-printing rule is gone");
  for (const el of Object.values(model.elements)) {
    if (el.kind !== "sheet" || el.deleted) continue;
    const r = sheetProof(model, el.id, { projectName: PROJECT });
    const n = sheets.get(r.sheetNumber) ?? { collisions: 0, crowdedLabels: 0, labelsOffHost: 0, valueMismatches: 0, generatedUnitLeaks: 0, titleBlockOverflows: 0, viewportOverhangs: 0, viewportOverlaps: 0 };
    sheets.set(r.sheetNumber, n);
    n.collisions += r.counts.collision;
    n.crowdedLabels += r.crowdedLabels;
    n.labelsOffHost += r.counts.label_off_host;
    n.valueMismatches += r.counts.value_mismatch;
    n.generatedUnitLeaks += r.findings.filter((f) => f.kind === "unit_leak" && f.source === "generated").length;
    n.titleBlockOverflows += r.counts.title_block_overflow;
    n.viewportOverhangs += r.counts.viewport_overhang;
    n.viewportOverlaps += r.counts.viewport_overlap;
    // The lint rule already proves title-block fields print; reuse it rather than check twice.
    const ctx = { model, projectName: PROJECT, emit: () => (n.valueMismatches += 1) } as unknown as RuleContext;
    titleRule.run(ctx, el);
  }
  return sheets;
}

interface Limit {
  readonly max: number;
  /** Each sheet's count when `max` was set. A failure uses it to name the sheets that got worse; it limits nothing. */
  readonly sheets: Readonly<Record<string, number>>;
}

const NONE: Limit = { max: 0, sheets: {} };

/**
 * Set 2026-12-22 on main c02601549, where the counts were 60 collisions and 113 crowded labels
 * (metric: 61 and 116, with 78 unit leaks).
 * Headroom: three times what the last 40 merges to the Showcase added (5 collisions, 9 crowded labels),
 * and for unit leaks twice the most one sheet added (3). The rest stayed put, so they have none.
 * Lower a limit, and its sheets, when a fix brings the count more than that headroom below it.
 * valueMismatches is 1 on purpose: sheet G-024 shows a title block with a
 * field it has no room to print (#716).
 */
const IMPERIAL: Record<keyof PrintCounts, Limit> = {
  collisions: { max: 75, sheets: { "A-101": 1, "A-104": 2, "A-151": 1, "A-302": 3, "C-100": 2, "C-102": 5, "C-104": 6, "C-105": 2, "E-101": 2, "E-102": 3, "E-104": 17, "G-901": 1, "G-903": 1, "M-152": 10, "P-101": 3, "P-103": 1 } },
  crowdedLabels: { max: 140, sheets: { "A-101": 2, "A-104": 4, "A-151": 2, "A-302": 6, "C-100": 4, "C-102": 9, "C-104": 12, "C-105": 4, "E-101": 4, "E-102": 6, "E-104": 32, "G-901": 2, "G-903": 2, "M-152": 16, "P-101": 6, "P-103": 2 } },
  labelsOffHost: NONE,
  valueMismatches: { max: 1, sheets: { "G-024": 1 } },
  generatedUnitLeaks: NONE,
  titleBlockOverflows: NONE,
  viewportOverhangs: NONE,
  viewportOverlaps: NONE,
};
const METRIC: Record<keyof PrintCounts, Limit> = {
  ...IMPERIAL,
  collisions: { max: 76, sheets: { ...IMPERIAL.collisions.sheets, "C-103": 1, "C-106": 1, "E-104": 16 } },
  crowdedLabels: { max: 143, sheets: { ...IMPERIAL.crowdedLabels.sheets, "C-103": 2, "C-106": 2, "E-104": 31 } },
  generatedUnitLeaks: { max: 84, sheets: { "A-201": 3, "A-301": 3, "A-302": 3, "C-301": 11, "C-302": 1, "E-201": 6, "G-026": 1, "M-101": 2, "P-101": 38, "P-103": 6, "P-501": 1, "S-509": 3 } },
};

/** Every count over its limit, with the sheets that got worse. Empty when the sheets print no new lie. */
function over(sheets: ReadonlyMap<string, PrintCounts>, limits: Record<keyof PrintCounts, Limit>): string[] {
  return COUNTS.flatMap((name) => {
    const { max, sheets: before } = limits[name];
    const total = [...sheets.values()].reduce((sum, n) => sum + n[name], 0);
    if (total <= max) return [];
    const worse = [...sheets]
      .map(([sheet, n]) => ({ sheet, now: n[name], was: before[sheet] ?? 0 }))
      .filter((s) => s.now > s.was)
      .sort((a, b) => b.now - b.was - (a.now - a.was))
      .map((s) => `${s.sheet} ${s.now} (was ${s.was})`);
    return [`${name}: ${total}, limit ${max}. Fix these sheets, not the limit: ${worse.slice(0, 10).join(", ")}${worse.length > 10 ? ` and ${worse.length - 10} more` : ""}`];
  });
}

describe("Print Proof on the Showcase", () => {
  const model = createShowcaseDemoModel("print-proof");

  it("imperial Showcase: printed sheets agree with the model at the recorded baseline", () => {
    expect(over(countBySheet(model), IMPERIAL)).toEqual([]);
  });

  it("metric Showcase: the same sheets, with the lengths a metric model still prints in feet and inches", () => {
    const r = executeCommand(model, commandSchema.parse({ type: "set_model_unit_system", unitSystem: "metric", expected: "imperial" }));
    if (!r.ok) throw new Error(r.error.message);
    expect(over(countBySheet(r.model), METRIC)).toEqual([]);
  });
});
