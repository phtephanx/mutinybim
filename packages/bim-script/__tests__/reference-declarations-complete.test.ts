/**
 * `kitDeclarations()` is the TypeScript the kit hands to agents and editors
 * (the docs site ships it as `script-kit.d.ts`). These tests hold it to three
 * things (issue #289):
 *
 * - It compiles on its own with `skipLibCheck: false`: no undeclared names, no
 *   misplaced modifiers. A new kit signature that names a type the prelude
 *   never declares fails here, so this guards future additions too.
 * - The types it declares for the helpers' options and results have the
 *   runtime's fields with the runtime's optionality.
 * - An array of a union of shapes reads as an array of any of them, not as
 *   "one shape, or an array of the last shape".
 */
import { join } from "node:path";
import ts from "typescript";
import { kitDeclarations } from "@permitzip/bim-script";

const OPTIONS: ts.CompilerOptions = {
  strict: true,
  noEmit: true,
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  lib: ["lib.es2022.d.ts"],
  types: [],
};

const slash = (p: string) => p.replace(/\\/g, "/");

interface Finding {
  readonly file: string;
  readonly code: number;
  readonly text: string;
}

/** Type-checks the given in-memory files (other files resolve from disk) and returns the findings in those files. */
function typeCheck(files: ReadonlyMap<string, string>, skipLibCheck: boolean): Finding[] {
  const options = { ...OPTIONS, skipLibCheck };
  const host = ts.createCompilerHost(options);
  const read = host.getSourceFile.bind(host);
  host.getSourceFile = (name, version) => (files.has(name) ? ts.createSourceFile(name, files.get(name) ?? "", version) : read(name, version));
  host.fileExists = ((exists) => (name: string) => files.has(name) || exists(name))(host.fileExists.bind(host));
  host.readFile = ((readFile) => (name: string) => files.get(name) ?? readFile(name))(host.readFile.bind(host));
  const program = ts.createProgram([...files.keys()], options, host);
  const out: Finding[] = [];
  for (const name of files.keys()) {
    const sf = program.getSourceFile(name);
    if (!sf) throw new Error(`not in program: ${name}`);
    for (const d of [...program.getSyntacticDiagnostics(sf), ...program.getSemanticDiagnostics(sf)]) {
      const line = d.start !== undefined ? sf.getLineAndCharacterOfPosition(d.start).line + 1 : 0;
      out.push({ file: name, code: d.code, text: `line ${line}: TS${d.code} ${ts.flattenDiagnosticMessageText(d.messageText, "\n")}` });
    }
  }
  return out;
}

const KIT = "/kit/bim-script.d.ts";

describe("kitDeclarations() compiles on its own (#289)", () => {
  let findings: Finding[] = [];
  beforeAll(() => {
    findings = typeCheck(new Map([[KIT, kitDeclarations()]]), false);
  }, 120_000);

  it("declares every type name a kit signature uses", () => {
    const undeclared = [...new Set(findings.filter((f) => f.code === 2304).map((f) => /Cannot find name '([^']+)'/.exec(f.text)?.[1] ?? f.text))].sort();
    expect(undeclared).toEqual([]);
  });

  it("has no errors of its own with skipLibCheck off", () => {
    expect(findings.map((f) => f.text)).toEqual([]);
  });
});

/** A correct script that uses the helpers whose types were missing. It must type-check. */
const USES_OK = `import { building, cost, defineScript, documents, electrical, markups, plumbing, routes, units,
  type FundingMap, type PinnedCostReport, type PinnedProcurementPlan } from "@permitzip/bim-script";
declare const fundingMap: FundingMap, estimate: PinnedCostReport, budget: PinnedCostReport, procurement: PinnedProcurementPlan;
export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["part", "view", "view_template", "sheet", "viewport", "drawing_item", "run_segment", "mep_system"] },
  parameters: {},
  run(ctx) {
    const map: FundingMap = { ...fundingMap, classificationSystem: "firm:uniformat_ii" };
    const funding = cost.reviewFunding(ctx, estimate, { map, digest: cost.fundingMapDigest(map) }, budget);
    const fundingRows = funding.rows.map(row => ({
      line: row.line, eligibility: row.declared?.eligibility, boundary: row.boundary?.status,
      contributors: row.quantity?.contributors.map(item => item.id), item: row.mode === "procurement" ? row.itemKey : null,
    }));
    const ledger = cost.reviewProcurement(budget, estimate, procurement);
    const amounts = ledger.rows.map(row => row.estimate.amount.minor - row.budget.amount.minor);
    const scopes = cost.reviewProcurementScopeSet([ledger]);
    ctx.report("Cost review", { fundingRows, system: funding.classificationSystem, source: funding.estimate.digest,
      amounts, events: ledger.identity.map(item => item.eventId), exclusion: scopes.partitions[0]?.items[0]?.exclusion.reason });
    const legal = routes.legalAngles({ domain: "pipe", systemKind: "domestic_cold_water", size: routes.pipe(units.in(2), "copper") });
    const headings: readonly number[] = legal.headingsDeg;
    const templates = documents.viewTemplates(ctx).map((t) => t.name + " " + t.locks.join(",") + " " + t.boundViewIds.length);
    const settings = documents.viewSettings(ctx, "v1");
    const cut: number | null = settings.viewRange.cutHeightMm;
    const sets = documents.listStandardNoteSets("plumbing").map((s) => s.id + " " + s.noteCount + " " + s.discipline);
    const sh = documents.sheet(ctx, { number: "P-1", name: "P" });
    documents.placeStandardNotes(ctx, sh, "plumbing-general", { x: units.mm(650), y: units.mm(500) }, { title: "NOTES", excludeNumbers: [2] });
    const legend = documents.placeLegend(ctx, sh, { x: units.mm(10), y: units.mm(10) }, { discipline: "plumbing", includeRiseDrop: ["elbow_up"], columns: 2 });
    documents.updateLegend(ctx, legend, { showQuantities: true });
    const details = documents.linkedDetails(ctx, "p1").map((d) => d.refCode + " " + d.linkKind + " " + (d.sheetNumber ?? ""));
    const linked = documents.detailLinkedElements(ctx, "v1").map((e) => e.elementId + " " + e.label);
    const layout = documents.inspectSheetLayout(ctx, sh);
    const overlaps: number = layout.overlaps.length + layout.items.length + layout.paper.widthMm;
    const disc = electrical.insertDisconnect(ctx, "rtu-1", { fused: true, ratingA: 30, offset: { x: units.mm(-900) } });
    const up: string | null = disc.upstreamLinkId;
    const c = markups.callout(ctx, sh, { at: { x: 10, y: 10 }, text: "Check", status: "open" });
    markups.arrow(ctx, sh, { from: { x: 0, y: 0 }, to: { x: 5, y: 5 }, headLengthMm: 4 });
    markups.cloud(ctx, sh, { min: { x: 0, y: 0 }, max: { x: 5, y: 5 }, scallopMm: 6 });
    markups.highlight(ctx, sh, { from: { x: 0, y: 0 }, to: { x: 5, y: 0 }, opacity: 0.4 });
    markups.comment(ctx, sh, { at: { x: 1, y: 1 }, text: "Why?" });
    markups.attachRevision(ctx, c, { summary: "Move the trap", targetElementIds: ["p1"], revisionStatus: "proposed" });
    markups.setRevisionStatus(ctx, c, "accepted");
    const report = plumbing.outfallReport(ctx, { outfall: "MH-1" });
    const branches: number = report.totalBranches + report.outfalls.reduce((n, o) => n + o.branches.length, 0);
    const groups = building.groupAssignmentReview(ctx, { ids: ["a", "b"], group: "grp-general" });
    if (groups.ok && groups.command) ctx.edit(groups.command);
    const gap = building.wallGapRepairPreview(ctx, { level: "L1", inside: { x: units.ft(9), y: units.ft(6) } });
    if (gap.ok) ctx.edit(gap.command);
    ctx.edit({ type: "edit_schedule", viewId: "v", steps: [{ op: "totals", show: true }, { op: "resize_column", columnId: "c", widthMm: 20 }] });
    ctx.report("all", { headings, templates, cut, sets, details, linked, overlaps, up, branches });
  },
});
`;

/** Calls those helpers with options and fields they never take or return. Each line must fail the type check. */
const USES_WRONG = `import { defineScript, documents, markups, plumbing, units } from "@permitzip/bim-script";
export default defineScript({
  kind: "layout",
  reads: { levels: true },
  parameters: {},
  run(ctx) {
    const sh = documents.sheet(ctx, { number: "P-1", name: "P" });
    markups.callout(ctx, sh, { at: { x: 1, y: 1 }, text: "x", notAnOption: 1 });
    documents.placeStandardNotes(ctx, sh, "electrical-general", { x: units.mm(650), y: units.mm(500) }, { notAnOption: true });
    const n: number = plumbing.outfallReport(ctx).notAField;
    ctx.edit({ type: "edit_schedule", viewId: "v", steps: { op: "totals", show: true } });
    ctx.report("n", n);
  },
});
`;

/** Each declared type against the runtime type it stands for (kernel G, library L, kit R). */
const CHECKS: readonly (readonly [string, string])[] = [
  ["StructuralLoadCriteriaReadResult", "Same<K.StructuralLoadCriteriaReadResult, R.StructuralLoadCriteriaReadResult>"],
  ["StructuralLoadCriterionKey", "SameUnion<K.StructuralLoadCriterionKey, R.StructuralLoadCriterionKey>"],
  ["StructuralSimpleBeamInput", "Same<Parameters<typeof K.structural.simpleBeamFromCriteria>[1], R.StructuralSimpleBeamFromCriteriaInput>"],
  // The nested calculation uses the same public RunResult as ctx.calc.
  ["StructuralSimpleBeamResult", 'Same<Omit<K.StructuralSimpleBeamFromCriteriaResult, "calculation">, Omit<R.StructuralSimpleBeamFromCriteriaResult, "calculation">>'],
  ["ComponentRatingReview", "Same<K.ComponentRatingReview, ReturnType<typeof R.documents.reviewComponentRatings>>"],
  ["WallGapEnd", "Same<K.WallGapEnd, G.WallGapEnd>"],
  ["RunAngleConstraintsInput", "Same<K.RunAngleConstraintsInput, G.RunAngleConstraintsInput>"],
  ["LegalRunAngles", "Same<K.LegalRunAngles, G.LegalRunAngles>"],
  ["ViewTemplateSummary", "Same<K.ViewTemplateSummary, R.ViewTemplateSummary>"],
  ["viewTemplates", "Same<K.ViewTemplateSummary, ReturnType<typeof R.documents.viewTemplates>[number]>"],
  ["ViewSettingsReport", "Same<K.ViewSettingsReport, R.ViewSettingsReport>"],
  ["viewSettings", "Same<K.ViewSettingsReport, ReturnType<typeof R.documents.viewSettings>>"],
  ["StandardNoteSetSummary", "Same<K.StandardNoteSetSummary, R.StandardNoteSetSummary>"],
  ["listStandardNoteSets", "Same<K.StandardNoteSetSummary, ReturnType<typeof L.listStandardNoteSets>[number]>"],
  ["FormatStandardNoteOptions", "Same<K.FormatStandardNoteOptions, L.FormatStandardNoteOptions>"],
  ["PlaceLegendOptions", "Same<K.PlaceLegendOptions, R.PlaceLegendOptions>"],
  ["LinkedDetailRef", "Same<K.LinkedDetailRef, G.LinkedDetailRef>"],
  ["LinkedDetailElementRef", "Same<K.LinkedDetailElementRef, G.LinkedDetailElementRef>"],
  ["SheetLayoutInspection", "Same<K.SheetLayoutInspection, R.SheetLayoutInspection>"],
  ["SheetLayoutItemBox", "Same<K.SheetLayoutItemBox, R.SheetLayoutItemBox>"],
  ["InsertDisconnectSpec", "Same<K.InsertDisconnectSpec, R.InsertDisconnectSpec>"],
  ["InsertDisconnectResult", "Same<K.InsertDisconnectResult, R.InsertDisconnectResult>"],
  ["CalloutMarkupSpec", "Same<K.CalloutMarkupSpec, R.CalloutMarkupSpec>"],
  ["ArrowMarkupSpec", "Same<K.ArrowMarkupSpec, R.ArrowMarkupSpec>"],
  ["CloudMarkupSpec", "Same<K.CloudMarkupSpec, R.CloudMarkupSpec>"],
  ["HighlightMarkupSpec", "Same<K.HighlightMarkupSpec, R.HighlightMarkupSpec>"],
  ["CommentMarkupSpec", "Same<K.CommentMarkupSpec, R.CommentMarkupSpec>"],
  ["AttachMarkupRevisionSpec", "Same<K.AttachMarkupRevisionSpec, R.AttachMarkupRevisionSpec>"],
  ["MarkupRevisionSpec", "Same<K.MarkupRevisionSpec, G.MarkupRevisionSpec>"],
  ["MarkupRevisionStatus", "SameUnion<K.MarkupRevisionStatus, G.MarkupRevisionStatus>"],
  ["OutfallReportOptions", "Same<K.OutfallReportOptions, R.OutfallReportOptions>"],
  ["OutfallReport", "Same<K.OutfallReport, R.OutfallReport>"],
  ["OutfallAuditSummary", "Same<K.OutfallAuditSummary, R.OutfallAuditSummary>"],
  ["OutfallBranchAudit", "Same<K.OutfallBranchAudit, R.OutfallBranchAudit>"],
  ["OutfallReportFinding", "Same<K.OutfallReportFinding, R.OutfallReportFinding>"],
];

describe("kitDeclarations() types the helpers' options and results (#289)", () => {
  it("a script that uses them correctly type-checks", () => {
    const found = typeCheck(new Map([[KIT, kitDeclarations()], ["/ex/ok.ts", USES_OK]]), true).filter((f) => f.file === "/ex/ok.ts");
    expect(found.map((f) => f.text)).toEqual([]);
  }, 120_000);

  it("types the pinned pump rating and distinguishes measured evidence from tested coverage", () => {
    const script = `import { defineScript, documents, type PinnedComponentCatalog } from "@permitzip/bim-script";
declare const pump: PinnedComponentCatalog;
export default defineScript({
  kind: "layout", reads: {}, parameters: {},
  run(ctx) {
    const review = documents.reviewComponentRatings(pump, {
      variantId: "P-1", purpose: "design_comparison", metrics: ["liquid_delivery"],
      conditions: { mode: "delivery", ambient: { value: 20, unit: "degC" }, inletTemperature: null,
        pressure: { value: 8200000, unit: "Pa" } },
    });
    const digest: string = review.catalog.digest;
    const requestedPa: number | null = review.conditions.pressurePa;
    ctx.report("Source", { digest, revision: review.catalog.revision, variant: review.variant.modelVariant,
      purpose: review.purpose, requestedPa, limits: review.limits });
    for (const field of review.fields) {
      for (const row of field.evidence) {
        const lowPa: number | undefined = row.extent?.pressurePa?.lower;
        ctx.report("Measured", { basis: row.basis, lowPa, source: row.source.sourceLine });
      }
      for (const row of field.coverage) {
        const samplePa: number | null = row.sample.pressurePa;
        const highPa: number | undefined = row.extent?.pressurePa?.upper;
        ctx.report("Tested point", { samplePa, highPa, match: row.match, measured: row.range.typical,
          uncertainty: row.uncertainty?.value, unit: row.range.unit });
        // @ts-expect-error Sample pressure has already been normalized to Pa.
        const pressure: number = row.sample.pressurePa.value;
      }
    }
  },
});
`;
    const file = "/ex/pump-rating.ts";
    const found = typeCheck(new Map([[KIT, kitDeclarations()], [file, script]]), true).filter((f) => f.file === file);
    expect(found.map((f) => f.text)).toEqual([]);
  }, 120_000);

  it("a script that passes unknown options or reads unknown fields fails the type check, line by line", () => {
    const found = typeCheck(new Map([[KIT, kitDeclarations()], ["/ex/wrong.ts", USES_WRONG]]), true).filter((f) => f.file === "/ex/wrong.ts");
    const lines = found.map((f) => /^line (\d+)/.exec(f.text)?.[1]);
    expect(lines).toEqual(["8", "9", "10", "11"]);
  }, 120_000);

  it("each declared shape has the runtime's fields and optionality", () => {
    const declared = kitDeclarations().replace('declare module "@permitzip/bim-script"', 'declare module "@kit/declared"');
    // A real path inside the repo so "@permitzip/*" and relative imports resolve to the packages' sources.
    const drift = slash(join(__dirname, "__declared-vs-runtime-289__.ts"));
    const source = `import type * as K from "@kit/declared";
import type * as R from "@permitzip/bim-script";
import type * as G from "@permitzip/bim-kernel";
import type * as L from "@permitzip/bim-library";
import type * as U from "@permitzip/bim-units";

/** The runtime type as the declarations spell it: ids are plain strings, a Measure's kind is a string. */
type Unbrand<T> = T extends G.ElementId ? string
  : T extends string | number | boolean | bigint | symbol | null | undefined ? T
  : T extends U.Measure ? K.Measure
  : T extends readonly (infer E)[] ? readonly Unbrand<E>[]
  : T extends object ? { [P in keyof T]: Unbrand<T[P]> }
  : T;
type RequiredKeys<T> = { [P in keyof T]-?: {} extends Pick<T, P> ? never : P }[keyof T];
/** Same keys, same optional keys, and each side accepts the other (brands aside). */
type Same<D, Rt> =
  [Exclude<keyof D, keyof Rt>] extends [never]
    ? [Exclude<keyof Rt, keyof D>] extends [never]
      ? [Exclude<RequiredKeys<Rt>, RequiredKeys<D>>] extends [never]
        ? [Exclude<RequiredKeys<D>, RequiredKeys<Rt>>] extends [never]
          ? [Unbrand<Rt>] extends [D]
            ? [D] extends [Unbrand<Rt>] ? true : "declared type is wider than the runtime type"
            : "runtime type is not assignable to the declared type"
          : ["declared required but optional at runtime", Exclude<RequiredKeys<D>, RequiredKeys<Rt>>]
        : ["required at runtime but optional in the declaration", Exclude<RequiredKeys<Rt>, RequiredKeys<D>>]
      : ["missing from the declaration", Exclude<keyof Rt, keyof D>]
    : ["declared but not at runtime", Exclude<keyof D, keyof Rt>];
type SameUnion<D, Rt> = [D] extends [Rt] ? ([Rt] extends [D] ? true : "runtime has a value the declaration lacks") : "declared a value the runtime lacks";

${CHECKS.map(([name, check]) => `export const ${name}: ${check} = true;`).join("\n")}
`;
    const first = source.split("\n").findIndex((l) => l.startsWith("export const ")) + 1;
    const found = typeCheck(new Map([["/kit/declared.d.ts", declared], [drift, source]]), true).filter((f) => f.file === drift);
    // Name the check each finding belongs to: one check per line.
    expect(found.map((f) => `${CHECKS[Number(/^line (\d+)/.exec(f.text)?.[1]) - first]?.[0] ?? "?"}: ${f.text}`)).toEqual([]);
  }, 120_000);
});
