/**
 * The kit's reference, one entry per function an agent or engineer calls:
 * what it does, its signature (what `kitDeclarations()` emits), and a
 * complete script that uses it. `d15-kit-reference` fails when a kit
 * function has no entry, an entry has no example, or an example doesn't
 * pass the kit's source check, type-check against the declarations, or run.
 *
 * A kit file that adds a function adds its entry here in the same change.
 */
import { KIT_EXAMPLE_SOURCES } from "./examples.generated";

/** Whole queries that request a kit namespace. Opt in explicitly because a
 * namespace name can also be a trade term (for example, "check valve"). */
export const KIT_NAMESPACE_SEARCH_PREFIXES: ReadonlyMap<string, string> = new Map([
  ["branch", "branches."],
  ["branches", "branches."],
]);

export interface KitEntry {
  /** As a script writes it: `routes.along`, `ctx.edit`, `PartBuilder.box`. */
  readonly name: string;
  readonly summary: string;
  /** TypeScript, as declared for script authors (shared types: `KIT_PRELUDE`). */
  readonly signature: string;
  /** A complete script using it (imports only @permitzip/bim-script). */
  readonly example: string;
  /** Words people search with ("rooftop unit", "drain slope"). */
  readonly topics: readonly string[];
  /** Full queries that should find this entry without boosting their individual words. */
  readonly searchPhrases?: readonly string[];
}

/** A worked task: which entries, in which order, and the script shape. */
export interface KitRecipe {
  readonly name: string;
  /** The job as an engineer names it ("sheets", "pipe routing"); the reference's task index. */
  readonly task: string;
  readonly summary: string;
  readonly steps: readonly string[];
  readonly uses: readonly string[];
  readonly topics: readonly string[];
  /** A complete script for the task (imports only @permitzip/bim-script). */
  readonly example: string;
  /** Runs only on a model that already has what it names (a saved part type, a placed unit). */
  readonly needsModelContent?: boolean;
}

const KIT = 'import { defineScript, units, routes, parts, building, equipment, documents, markups, drafting, checks, electrical, plumbing, mechanical, civil, rendering, branches } from "@permitzip/bim-script";';

const layout = (body: string, reads = "{ levels: true }") => `${KIT}\nexport default defineScript({\n  kind: "layout",\n  reads: ${reads},\n  parameters: {},\n  run(ctx) {\n${body}\n  },\n});\n`;
const route = (body: string, reads = "{ levels: true }") => `${KIT}\nexport default defineScript({\n  kind: "route",\n  reads: ${reads},\n  parameters: {},\n  run(ctx) {\n${body}\n  },\n});\n`;
const part = (body: string) => `${KIT}\nexport default defineScript({\n  kind: "part",\n  reads: {},\n  parameters: { width: { type: "quantity", kind: "length", unit: "in", label: "Width", default: units.in(24) } },\n  run(ctx, v) {\n${body}\n  },\n});\n`;

const exactCurrencyExample = layout(`    const source = { id: "approved", revision: "a1", sha256: "sha256:" + "a".repeat(64) };
    const quote = { id: "sample-quote", revision: "q1", sha256: "sha256:" + "b".repeat(64) };
    const receipt = cost.prepareCurrencyEvidence({
      scenario: "Synthetic converted view", asOf: "2026-01-03", rounding: "half-even",
      basis: { source, currency: "USD", lines: [{ id: "allowance", amount: { minor: 100, currency: "USD" } }] },
      rate: { from: "USD", to: "JPY", targetPerSource: "150.5", effectiveDate: "2026-01-02", publishedOn: "2026-01-02", source: quote },
    });
    ctx.report("Reopened original quote", cost.reopenCurrencyEvidence(receipt));`, "{}").replace("defineScript, units", "defineScript, cost, units");

const WALLS = `    const walls = building.walls(ctx, { level: "L1", points: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(30), y: units.ft(0) }, { x: units.ft(30), y: units.ft(20) }, { x: units.ft(0), y: units.ft(20) }], closed: true, thickness: units.in(8), height: units.ft(10) });`;
const PLAN = `    const plan = documents.planView(ctx, { level: "L1", name: "Level 1 - Plan", scale: 48 });`;
const REFERENCE_PDF = `    // Synthetic demonstration. Use the actual verified source and calibration on a project.
    const levelId = ctx.model.levels()[0]?.id ?? building.level(ctx, { name: "Reference demo level", elevation: units.mm(0) });
    const underlayId = ctx.id("reference");
    const digest = "sha256:" + "0".repeat(64);
    ctx.edit({ type: "place_underlay", underlayId, levelId, source: { format: "pdf", provider: "example.synthetic", ref: "reference-quantity", name: "Synthetic reference", page: 1, sourceDigest: digest } });
    ctx.edit({ type: "calibrate_underlay", underlayId, expectedDigest: digest, calibration: { method: "two_points", a: { x: 20, y: 20 }, b: { x: 120, y: 20 }, distanceMm: 5000 } });
    const measurement = {
      underlayId, label: "Reference wall", kind: "length" as const,
      expectedDigest: digest, expectedMmPerUnit: 50,
      pageSize: { x: 250, y: 150 }, points: [{ x: 20, y: 20 }, { x: 120, y: 20 }],
    };`;
const DRAIN = `    const drain = ctx.calc({ calc: "plumbing.size_drain", inputs: { role: "building_drain", dfu: 88, slope_in_per_ft: 0.125, serves_water_closet: true }, plumbingEdition: "2021" });\n    if (!drain.ok) throw new Error(drain.reason);\n    const size = Number(drain.run.values.find((v) => v.key === "size_in")?.value);\n    ctx.label(\`Building drain, \${size} in at 1/8 in per ft\`);\n    routes.along(ctx, { level: "L1", domain: "pipe", size: routes.pipe(units.in(size), "pvc"), system: { id: "san-1", kind: "sanitary" }, height: units.ft(1), slope: { rise: units.in(0.125), per: units.ft(1) }, flow: "with_points", points: [{ x: units.ft(0), y: units.ft(5) }, { x: units.ft(40), y: units.ft(5) }] });`;
const BOX = `    const b = parts.part("Box", { type: "24", category: "generic" });\n    b.box({ length: v.width, width: units.in(12), height: units.in(12) });`;
const FOLDING_DOOR = `    const b = parts.part("Folding door", { type: "900 x 2100", category: "generic" });
    b.instanceParam("fold", { label: "Fold angle", kind: "angle", min: 0, max: 90, default: 0 });
    for (const [id, x] of [["near", 450], ["far", 1350]] as const) {
      b.extrude(parts.rect(units.mm(900), units.mm(40), { center: [units.mm(x), units.mm(20)] }), { to: units.mm(2100), id });
    }
    b.mechanism({
      bodies: [{ id: "first", name: "First leaf", features: ["near"] }, { id: "second", name: "Second leaf", features: ["far"] }],
      joints: [
        { kind: "revolute", id: "pivot", name: "Jamb pivot", parent: "ground", child: "first", axis: { at: { x: 0, y: 0, z: 0 }, along: "z" }, value: { param: "fold" } },
        { kind: "revolute", id: "hinge", name: "Fold hinge", parent: "first", child: "second", axis: { at: { x: 900, y: 0, z: 0 }, along: "z" } },
      ],
      closures: [{ kind: "on_line", id: "track", name: "Head track", point: { body: "second", at: { x: 1800, y: 0, z: 2100 } }, line: { body: "ground", at: { x: 0, y: 0, z: 2100 }, along: "x" }, solve: { joints: ["hinge"], branch: 1 } }],
    });`;
const FOLDING_POSITIONS = `${FOLDING_DOOR}
    b.position({ id: "flat", name: "Flat", role: "closed", values: { fold: 0 } });
    b.position({ id: "folded", name: "Folded", role: "open", values: { fold: 90 } });
    b.position({ id: "travel", name: "Folding travel", role: "travel", sweep: { param: "fold", from: 0, to: 90 } });`;


const EDGE = (x0: number, x1: number) => `[{ x: units.ft(${x0}), y: units.ft(0) }, { x: units.ft(${x1}), y: units.ft(0) }, { x: units.ft(${x1}), y: units.ft(14) }, { x: units.ft(${x0}), y: units.ft(14) }]`;
const UNIT = `    building.walls(ctx, { level: "L1", points: ${EDGE(0, 32)}, closed: true, thickness: units.in(6), height: units.ft(9) });\n    building.walls(ctx, { level: "L1", points: [{ x: units.ft(14), y: units.ft(0) }, { x: units.ft(14), y: units.ft(14) }], thickness: units.in(4), height: units.ft(9) });\n    const bedroom = building.room(ctx, { level: "L1", number: "101", name: "Bedroom", outline: ${EDGE(0, 14)} });\n    const living = building.room(ctx, { level: "L1", number: "102", name: "Living room", outline: ${EDGE(14, 32)} });`;
const RECEPTACLES = `    const proposal = ctx.propose("electrical.receptacles", { typeId: "builtin:duplex-receptacle@1", roomIds: [bedroom, living], options: { mode: "dwelling", edition: "2023" } });\n    ctx.acceptGhosts(proposal.ghosts, proposal.summary);`;
const PANEL = `    equipment.place(ctx, { level: "L1", type: "builtin:panelboard-125-208-1ph@2", at: { x: units.ft(1), y: units.ft(13) }, mark: "LP-1" });`;
const TEMPLATE = `    ctx.edit({ type: "save_catalog_entry", entry: { type: "circuit_template", name: "Dwelling unit", description: "Bedroom and living room receptacles", rules: [{ room: "bedroom", devices: "receptacles" }, { room: "living", devices: "receptacles" }] } });\n    const circuits = ctx.read<{ command: unknown; message: string }>("electrical.circuit_template_plan", { template: "Dwelling unit", units: [{ panel: "LP-1", rooms: ["101", "102"] }] });\n    ctx.editSteps(circuits.command);`;
const CIRCUITED = `${UNIT}\n${PANEL}\n${RECEPTACLES}\n${TEMPLATE}`;
const DUCTS = `    const plan = documents.planView(ctx, { level: "L1", name: "Level 1 - Mechanical", scale: 48, cutHeight: units.ft(10) });\n    routes.along(ctx, { level: "L1", domain: "duct", size: routes.rect(units.in(20), units.in(12)), system: { id: "sa-1", kind: "supply_air" }, height: units.ft(9), points: [{ x: units.ft(2), y: units.ft(10) }, { x: units.ft(28), y: units.ft(10) }] });\n    routes.along(ctx, { level: "L1", domain: "duct", size: routes.rect(units.in(20), units.in(12)), system: { id: "ra-1", kind: "return_air" }, height: units.ft(9), points: [{ x: units.ft(15), y: units.ft(2) }, { x: units.ft(15), y: units.ft(18) }] });`;
const ROOF = `    ctx.edit({ type: "create_level", levelId: ctx.id("level"), name: "Roof", elevationMm: 9000 });`;
const RUNS = '{ levels: true, kinds: ["run_segment"] }';
const TABLE_GRAPHICS_TYPE = '{ readonly border?: "box" | "header_only" | "none"; readonly rowDivider?: "solid" | "hairline" | "none"; readonly columnDivider?: "solid" | "hairline" | "none"; readonly headerFill?: "none" | "light" | "solid"; readonly zebraStripe?: boolean; readonly titleAlign?: "left" | "center"; readonly textSizeMm?: number; readonly maxWidthMm?: number; readonly columns?: 1 | 2; readonly cellPaddingMm?: number }';
const KEYNOTE_BADGE_TYPE = '"box" | "hex" | "circle" | "plain"';

/** A script that branches on a refusal's code: an id the model already has gets a new one; any other refusal stops the run as before. */
const REFUSAL_SCRIPT = `import { defineScript, scriptRefusalOf } from "@permitzip/bim-script";
export default defineScript({
  kind: "layout",
  reads: { levels: true },
  parameters: {},
  run(ctx) {
    let id = "roof";
    try {
      ctx.edit({ type: "create_level", levelId: id, name: "Roof", elevationMm: 9000 });
    } catch (err) {
      if (scriptRefusalOf(err)?.kernel_code !== "already_exists") throw err;
      id = ctx.id("level");
      ctx.edit({ type: "create_level", levelId: id, name: "Roof", elevationMm: 9000 });
    }
    ctx.report("Roof level id", id);
  },
});
`;

const SAMPLE_COST_BOOK = `const ownerParty = { kind: "owner", id: "owner-1", label: "Campus Owner" };
    const book = {
      id: "owner-csi",
      party: ownerParty,
      basis: "estimate",
      basisLevel: "detailed_line",
      currency: "USD",
      effectiveDate: "2026-12-01",
      visibility: { kind: "party_only" as const },
      rates: () => [
        {
          classification: { system: "firm:csi_2018", code: "26 25 00", label: "Busway" },
          unitRate: { minor: 28500, currency: "USD" },
          breakdown: { material: { minor: 18500, currency: "USD" }, labor: { hoursPerUnit: 0.45, ratePerHour: { minor: 11500, currency: "USD" }, crew: "Elec-2" } },
          measure: "qto.length",
          per: "ft",
          provenance: { ownedBy: { party: "owner-1" }, source: "Owner CSI Book", date: "2026-12-01" },
        },
      ],
    };`;

const KIT_ENTRIES_ALL: readonly KitEntry[] = [
  {
    name: "cost.procurementPlanDigest",
    summary: "Pin a separately retained procurement plan before reviewing it. The digest does not approve spend or confirm a date.",
    signature: "procurementPlanDigest(plan: ProcurementPlan): string",
    topics: ["procurement", "plan", "source pin", "budget", "schedule"],
    example: KIT_EXAMPLE_SOURCES["procurement-only-ledger"] ?? "",
  },
  {
    name: "cost.reviewProcurement",
    summary: "Review procurement-only rows against exact named budget and estimate inputs and retained schedule citations, purchased quantities and phase windows. Keeps stable budget and event identities across revisions, excludes geometry, design and sheets, and never derives payment status.",
    signature: "reviewProcurement(budget: PinnedCostReport, estimate: PinnedCostReport, map: PinnedProcurementPlan, previous?: ProcurementLedger): ProcurementLedger",
    topics: ["procurement", "exclusions", "budget", "schedule", "review", "revisions", "planned event"],
    example: KIT_EXAMPLE_SOURCES["procurement-only-ledger"] ?? "",
  },
  {
    name: "cost.reviewProcurementScopeSet",
    summary: "Review retained procurement ledgers side by side. Keep matching local item keys separate by project and scope. No cross-scope or BIM quantity totals.",
    signature: "reviewProcurementScopeSet(ledgers: readonly ProcurementLedger[]): ProcurementScopeSet",
    topics: ["procurement", "scope", "quantities", "phase"],
    example: KIT_EXAMPLE_SOURCES["procurement-only-ledger"] ?? "",
  },
  {
    name: "documents.componentCatalogDigest",
    summary: "Pin one retained component catalog. Unit kinds, each reported bound and its exact conditions are checked; a digest does not verify certification.",
    signature: "componentCatalogDigest(catalog: ComponentCatalog): string",
    topics: ["catalog", "component", "performance", "rating", "source pin"],
    example: KIT_EXAMPLE_SOURCES["component-ratings"] ?? "",
  },
  {
    name: "documents.reviewComponentRatings",
    summary: "Compare exactly matching variant and measured conditions. Preserve the measured bounds with uncertainty, exact installation and tested extent. A missing sample stays unresolved, even inside that extent. No model edits or suitability conclusion.",
    signature: "reviewComponentRatings(catalog: PinnedComponentCatalog, request: ComponentRatingQuery): ComponentRatingReview",
    topics: ["catalog evidence", "component ratings", "performance", "range", "operating conditions", "design comparison", "nameplate lookup", "manufacturer ratings", "sample pressure"],
    example: KIT_EXAMPLE_SOURCES["component-ratings"] ?? "",
  },
  {
    name: "cost.auditIntegrity",
    summary: "Pricing Integrity Lint: compare the working model against a previously captured PricingBaseline (stored outside the model). Flags added, modified, deleted, reclassified, or restaged elements with exact quantity deltas, optional live cost delta, and visualDiff ID sets for 3D/2D highlighting.",
    signature: "auditIntegrity(ctx: ScriptContext, baseline: PricingBaseline, options?: AuditPricingIntegrityOptions): PricingIntegrityAudit",
    topics: ["cost", "pricing integrity", "lint", "baseline", "drift", "visual diff", "change order", "5d"],
    example: `import { cost, defineScript } from "@permitzip/bim-script";
export default defineScript({
  kind: "layout",
  reads: { kinds: ["construction_stage", "part", "run_segment"] },
  parameters: {},
  run(ctx) {
    ${SAMPLE_COST_BOOK}
    const priced = cost.price(ctx, "owner-csi", "owner-1", { sources: [book] });
    const baseline = cost.captureBaseline(ctx, priced);
    const audit = cost.auditIntegrity(ctx, baseline, { reader: "owner-1", sources: [book] });
    ctx.report("Pricing integrity", { status: audit.status, findings: audit.findings.length });
  },
});
`,
  },
  {
    name: "cost.captureBaseline",
    summary: "Capture an immutable, digest-pinned PricingBaseline from the working model and a PricedTakeoff. Stored outside the Designer of Record's model so later edits trigger Pricing Integrity drift findings.",
    signature: "captureBaseline(ctx: ScriptContext, priced: PricedTakeoff): PricingBaseline",
    topics: ["cost", "baseline", "pricing integrity", "snapshot", "reliance", "5d"],
    example: `import { cost, defineScript } from "@permitzip/bim-script";
export default defineScript({
  kind: "layout",
  reads: { kinds: ["construction_stage", "part", "run_segment"] },
  parameters: {},
  run(ctx) {
    ${SAMPLE_COST_BOOK}
    const priced = cost.price(ctx, "owner-csi", "owner-1", { sources: [book] });
    const baseline = cost.captureBaseline(ctx, priced);
    ctx.report("Captured baseline", { digest: baseline.baselineDigest.slice(0, 16), elements: Object.keys(baseline.elements).length });
  },
});
`,
  },
  {
    name: "cost.compareBids",
    summary: "Hot-swap and level 2+ contractor bids, engineer estimates, or schematic pro formas directly against the working 3D model without mutating the model. Flags scope exclusions (noRate items on the contract drawings), labor hours, lowest bidder per line, and spread.",
    signature: "compareBids(ctx: ScriptContext, sourceIds: readonly string[], reader: ReaderParty, options?: CompareCostSourcesOptions): BidLevelingComparison",
    topics: ["cost", "bids", "bid leveling", "contractor", "hot swap", "scope gaps", "5d"],
    example: `import { cost, defineScript } from "@permitzip/bim-script";
export default defineScript({
  kind: "layout",
  reads: { kinds: ["construction_stage", "part", "run_segment"] },
  parameters: {},
  run(ctx) {
    ${SAMPLE_COST_BOOK}
    const bookB = { ...book, id: "bid-b", rates: () => [] };
    const leveled = cost.compareBids(ctx, ["owner-csi", "bid-b"], "owner-1", { sources: [book, bookB] });
    ctx.report("Bid leveling", { sources: leveled.sources.length, lines: leveled.lines.length, gaps: leveled.scopeGaps.length });
  },
});
`,
  },
  {
    name: "cost.prepareCurrencyEvidence",
    summary: "Build a replayable currency scenario with a named approved source, directional decimal quote, availability date, and explicit rounding. No rate is fetched. Keep approved amounts separate.",
    signature: "prepareCurrencyEvidence(input: unknown): CurrencyEvidenceReceipt",
    topics: ["currency", "exchange rate", "cost receipt", "approved budget"],
    example: exactCurrencyExample,
  },
  {
    name: "cost.reopenCurrencyEvidence",
    summary: "Replay retained currency evidence with its own quote and check its contents. This does not authenticate approval or reopen a source file.",
    signature: "reopenCurrencyEvidence(input: unknown): CurrencyEvidenceReceipt",
    topics: ["currency", "exchange rate", "cost receipt", "reopen"],
    example: exactCurrencyExample,
  },
  {
    name: "cost.convertCurrency",
    summary: "Preserve an approved native amount beside a pinned currency view. The quote is in major units, with one rounding into the target minor unit.",
    signature: "convertCurrency(approvedNative: Money, fx: PinnedCurrencyRate): PinnedCurrencyView",
    topics: ["cost", "currency", "fx", "exchange rate", "pinned"],
    example: `import { cost, defineScript } from "@permitzip/bim-script";
export default defineScript({
  kind: "layout",
  reads: {},
  parameters: {},
  run(ctx) {
    const view = cost.convertCurrency({ minor: 100000, currency: "USD" }, { fromCurrency: "USD", toCurrency: "EUR", rate: 0.92, asOfDate: "2026-12-01", sourceRef: "ECB", sourceDigest: "sha256:" + "a".repeat(64) });
    ctx.report("Pinned currency view", view);
  },
});
`,
  },
  {
    name: "cost.fromPricedTakeoff",
    summary: "Bridge a live PricedTakeoff (computed in-memory by cost.price() from a party's private price book against the model's QTO quantities) into a canonical, digest-pinned detail_estimate PinnedCostReport ready for cost.reconcile(). Prices never enter the shared BIM model.",
    signature: "fromPricedTakeoff(priced: PricedTakeoff, input: PricedTakeoffReportInput): PinnedCostReport",
    topics: ["cost", "takeoff", "qto", "price book", "priceTakeoff", "estimate", "reconcile", "5d"],
    example: `import { cost, defineScript } from "@permitzip/bim-script";
export default defineScript({
  kind: "layout",
  reads: { kinds: ["construction_stage", "part", "run_segment"] },
  parameters: {},
  run(ctx) {
    ${SAMPLE_COST_BOOK}
    const priced = cost.price(ctx, "owner-csi", "owner-1", { sources: [book] });
    const pinned = cost.fromPricedTakeoff(priced, { id: "live-qto", revision: "rev-1", scope: { projectId: "demo", scopeId: "campus", basis: "direct_cost", currency: "USD" } });
    ctx.report("Pinned cost report", { digest: pinned.digest.slice(0, 16) });
  },
});
`,
  },
  {
    name: "cost.proForma",
    summary: "A schematic development pro forma of the working model, one column per design phase (phaseCreated), 4D construction stage, building or the whole project: gross floor area by use from each floor's use tag (struct.occupancy, measured as cost.takeoff measures it), dwelling units (elements tagged development.unit_type) and parking stalls (development.parking_stalls or civil.stall_count) from the model when drawn, else from the inputs; then hard cost (per ft2/m2, per unit or per stall), soft cost, land, total development cost, gross potential rent, vacancy, EGI, opex, NOI, yield on cost, value at the cap rate, profit, margin and residual land value. `sources` says whether each count came from the model or an input; `warnings` names untagged or unmapped floors, zero areas and inputs in conflict with the model's counts; `table` is a printable summary. Pass groups: [groupId] to read only one massing or site instead of the whole model. The rents, costs, cap rate and land are the script's own and are never written to the model. Needs reads: { all: true }.",
    signature: "proForma(ctx: ScriptContext, input: ProFormaInput): ProFormaReport",
    topics: ["pro forma", "proforma", "development pro forma", "feasibility", "yield on cost", "residual land value", "land residual", "noi", "net operating income", "cap rate", "stabilized value", "gross potential rent", "vacancy", "opex", "total development cost", "tdc", "soft cost", "hard cost per sf", "cost per unit", "cost per stall", "rent per unit", "dwelling units", "unit count", "unit mix", "parking stalls", "gsf", "gross floor area", "mixed-use", "residential", "parking garage", "phase", "phasing", "construction stage", "developer", "5d"],
    searchPhrases: ["development pro forma", "residual land value", "yield on cost by phase", "pro forma from the model"],
    example: `import { cost, defineScript } from "@permitzip/bim-script";
export default defineScript({
  kind: "layout",
  reads: { all: true },
  parameters: {},
  run(ctx) {
    // Placeholder assumptions: the party's own, kept in the script and never written to the model.
    const usd = (dollars: number) => ({ minor: Math.round(dollars * 100), currency: "USD" });
    const report = cost.proForma(ctx, {
      currency: "USD", columns: "phase", capRate: 0.055, vacancy: 0.05, opex: { shareOfIncome: 0.35 }, softCostShare: 0.25,
      land: usd(3_000_000), targetProfit: { share: 0.15, of: "cost" }, ignore: ["struct.roof_ordinary"],
      uses: {
        residential: { label: "Residential", hardCost: { amount: usd(225), per: "ft2" }, rent: { amount: usd(1_850), per: "unit", period: "month" }, units: 120 },
        parking_garage: { label: "Parking", hardCost: { amount: usd(28_000), per: "stall" }, stalls: 180 },
      },
    });
    ctx.report("Pro forma", { header: report.table.header, rows: report.table.rows });
    ctx.report("Sources and warnings", { sources: report.sources.map((s) => s.column + " " + s.quantity + ": " + s.source), warnings: report.warnings.map((w) => w.message) });
  },
});
`,
  },
  {
    name: "cost.price",
    summary: "Price the working model's QTO quantities in-memory with one party's private CostSourceDef (supports Material, Crew Labor Hours, Equipment, Subcontract, Indirects & OH&P breakdowns). Rates can target either `classification` codes OR native model selectors (`classId`, `groupKey`, `typeId`) with optional specificity filters (`sizeGroup`, `systemId`, `systemKind`, `stageId`, `typeId`). Reports `breakdownGaps` whenever a priced rate's breakdown does not sum to its `unitRate` within one minor unit (pricing still uses `unitRate`), and reports `coverage.status: \"unpriced\"` when measured takeoff groups exist but none match the book. Nothing is ever written to the model.",
    signature: "price(ctx: ScriptContext, sourceId: string, reader: ReaderParty, options?: PriceTakeoffOptions): PricedTakeoff",
    topics: ["cost", "price", "labor", "material", "breakdown", "breakdownGaps", "rate breakdown", "takeoff", "5d", "classId", "systemKind", "sizeGroup", "coverage"],
    example: `import { cost, defineScript } from "@permitzip/bim-script";
export default defineScript({
  kind: "layout",
  reads: { kinds: ["construction_stage", "part", "run_segment"] },
  parameters: {},
  run(ctx) {
    ${SAMPLE_COST_BOOK}
    const priced = cost.price(ctx, "owner-csi", "owner-1", { sources: [book] });
    ctx.report("Priced takeoff", { total: priced.total, lines: priced.lines.length, laborHours: priced.breakdownTotals?.laborHours ?? 0 });
  },
});
`,
  },
  {
    name: "cost.priceDelta",
    summary: "Price a change order's quantity lines (`+184 ft of 26 25 00`) with one party's private CostSourceDef, in memory. A line the book has no general rate for is listed in noRate, never priced at $0; coverage.status says complete, partial or unpriced. The change order itself carries quantities only. Supply classification separately from size; without it, only the full group and measure can match.",
    signature: "priceDelta(ctx: ScriptContext, deltas: readonly QuantityDelta[], sourceId: string, reader: ReaderParty, options?: PriceTakeoffOptions): PricedDelta",
    topics: ["cost", "change order", "delta", "quantity delta", "price book", "no price", "5d", "classification", "size"],
    example: `import { cost, defineScript } from "@permitzip/bim-script";
export default defineScript({
  kind: "layout",
  reads: {},
  parameters: {},
  run(ctx) {
    ${SAMPLE_COST_BOOK}
    // A change order's shared lines: quantities only, never a rate.
    const deltas = [
      { group: "code:firm:csi_2018:26 25 00", measure: "qto.length", unit: "ft", delta: 184, label: "+184 ft of 26 25 00" },
      { group: "code:firm:csi_2018:23 21 13", measure: "qto.length", unit: "ft", delta: 140, label: "+140 ft of 23 21 13" },
    ];
    const priced = cost.priceDelta(ctx, deltas, "owner-csi", "owner-1", { sources: [book] });
    ctx.report("Change order priced", { coverage: priced.coverage.status, total: priced.total, noPrice: priced.noRate.map((l) => l.label) });
  },
});
`,
  },
  {
    name: "cost.takeoff",
    summary: "Compute native QTO totals from the working model grouped by classification code, stage, type/class, sizeGroup, and MEP system (`classId`, `systemId`, `systemKind` — separating e.g. domestic water vs refrigerant copper and sanitary vs condensate PVC). Electrical branch circuits also emit 3D Manhattan `qto.conductor_length` / `qto.ground_length` when explicit `lengthFt` is unset. Quantities only — never prices.",
    signature: "takeoff(ctx: ScriptContext, options?: TakeoffOptions): readonly TakeoffTotal[]",
    topics: ["cost", "qto", "takeoff", "quantities", "csi", "uniformat", "5d", "systemId", "systemKind", "conductor_length"],
    example: `import { cost, defineScript } from "@permitzip/bim-script";
export default defineScript({
  kind: "layout",
  reads: { kinds: ["construction_stage", "part", "run_segment"] },
  parameters: {},
  run(ctx) {
    const lines = cost.takeoff(ctx, { system: "firm:csi_2018" });
    ctx.report("Takeoff lines", lines.length);
  },
});
`,
  },
  {
    name: "schedule.playback",
    summary: "Read a planned 4D playback frame for YYYY-MM-DD. Returns start and finish dates, assigned element IDs by planned state, undated stages, and the optional linked phase (latest started phase or earliest link before work begins). A partial read returns only the selected stages and members with completeRead false. Use reads.all for full membership. The live view keeps its phase until Follow linked phases is selected. Other visibility filters still apply. Leaves recorded progress unchanged.",
    signature: "playback(ctx: ScriptContext, on: string): SchedulePlayback",
    topics: ["schedule", "4d", "playback", "phase", "planned progress", "construction stage"],
    example: `import { defineScript, schedule } from "@permitzip/bim-script";
export default defineScript({
  kind: "layout",
  reads: { all: true },
  parameters: {},
  run(ctx) {
    const frame = schedule.playback(ctx, "2026-06-20");
    ctx.report("Linked phase", frame.linkedPhase);
    ctx.report("Planned active elements", frame.elementIds["in-progress"]);
  },
});
`,
  },
  {
    name: "schedule.stages",
    summary: "List all 4D construction stages and milestones in sequence order with element counts, planned/baseline dates, dependencies, split segments, and recorded % complete. With `{ on: \"YYYY-MM-DD\" }` each dated stage also gets `plannedState` (not-started, in-progress or complete): what the schedule plans that day, as the editor's Play 4D schedule shows it. Planned dates only, never site progress.",
    signature: "stages(ctx: ScriptContext, options?: { readonly on?: string }): readonly ScheduleStageSummary[]",
    topics: ["schedule", "4d", "gantt", "stages", "milestones", "cpm", "timeline", "playback", "planned progress", "as of"],
    example: `import { defineScript, schedule } from "@permitzip/bim-script";
export default defineScript({
  kind: "layout",
  reads: { kinds: ["construction_stage", "part"] },
  parameters: {},
  run(ctx) {
    const list = schedule.stages(ctx);
    ctx.report("Construction stages", list.length);
    // Step through every planned start and finish date, as a 4D playback does.
    const dates = [...new Set(list.flatMap((s) => [s.plannedStart, s.plannedFinish]).filter((d): d is string => !!d))].sort();
    ctx.report("Planned 4D frames", dates.map((on) => ({ on, stages: schedule.stages(ctx, { on }).map((s) => \`\${s.name}: \${s.plannedState ?? "undated"}\`) })));
  },
});
`,
  },
  {
    name: "schedule.addStage",
    summary: "Add a 4D construction stage or zero-duration milestone with optional parent Design Phase, planned/baseline dates, FS/SS/FF/SF dependencies with lag/lead, split work segments, recorded % complete, and element assignment.",
    signature: "addStage(ctx: ScriptContext, spec: AddScheduleStageSpec): string",
    topics: ["schedule", "4d", "gantt", "stage", "milestone", "dependency", "baseline", "split"],
    example: `import { defineScript, schedule } from "@permitzip/bim-script";
export default defineScript({
  kind: "layout",
  reads: { kinds: ["construction_stage", "organization"] },
  parameters: {},
  run(ctx) {
    ctx.note({ publicNote: "Add phased construction stage and dry-in milestone" });
    const shell = schedule.addStage(ctx, { id: "stage-shell-ex", name: "Example Shell & Core", plannedStart: "2026-06-01", plannedFinish: "2026-08-01", baselineStart: "2026-06-01", baselineFinish: "2026-07-25", percentComplete: 25 });
    const ms = schedule.addStage(ctx, { id: "ms-dryin-ex", name: "Example Dry-In", kind: "milestone", plannedStart: "2026-08-01", dependencies: [{ predecessorId: shell, type: "FS" }] });
    ctx.report("Added", { shell, ms });
  },
});
`,
  },
  {
    name: "schedule.editStage",
    summary: "Edit a 4D construction stage's dates, task/milestone kind, parent phase, baseline dates, recorded % complete, FS/SS/FF/SF dependencies, or split work segments.",
    signature: "editStage(ctx: ScriptContext, stageId: string, patch: EditScheduleStagePatch): void",
    topics: ["schedule", "4d", "gantt", "edit stage", "dependencies", "baseline", "percent complete"],
    example: `import { defineScript, schedule } from "@permitzip/bim-script";
export default defineScript({
  kind: "layout",
  reads: { kinds: ["construction_stage"] },
  parameters: {},
  run(ctx) {
    ctx.note({ publicNote: "Create and update a construction stage" });
    const id = schedule.addStage(ctx, { id: "stage-edit-ex", name: "Example Rough-In", plannedStart: "2026-07-01", plannedFinish: "2026-08-15" });
    schedule.editStage(ctx, id, { percentComplete: 40, baselineStart: "2026-07-01", baselineFinish: "2026-08-10" });
    ctx.report("Updated stage", id);
  },
});
`,
  },
  {
    name: "schedule.reorderStages",
    summary: "Reorder all construction stages and milestones in the model.",
    signature: "reorderStages(ctx: ScriptContext, stageIds: readonly string[]): void",
    topics: ["schedule", "4d", "gantt", "reorder", "sequence", "wbs"],
    example: `import { defineScript, schedule } from "@permitzip/bim-script";
export default defineScript({
  kind: "layout",
  reads: { kinds: ["construction_stage"] },
  parameters: {},
  run(ctx) {
    ctx.note({ publicNote: "Verify stage reorder helper" });
    const ids = schedule.stages(ctx).map((s) => s.id);
    if (ids.length > 0) schedule.reorderStages(ctx, ids);
    ctx.report("Stage count", ids.length);
  },
});
`,
  },
  {
    name: "schedule.assignElements",
    summary: "Assign (or unassign with null) 3D model elements to a 4D construction stage.",
    signature: "assignElements(ctx: ScriptContext, stageId: string | null, elementIds: readonly string[]): void",
    topics: ["schedule", "4d", "assign", "stage", "elements"],
    example: `import { defineScript, schedule } from "@permitzip/bim-script";
export default defineScript({
  kind: "layout",
  reads: { kinds: ["construction_stage", "part"] },
  parameters: {},
  run(ctx) {
    ctx.note({ publicNote: "Assign sample part to stage" });
    const id = schedule.addStage(ctx, { id: "stage-assign-ex", name: "Example Equipment Set", plannedStart: "2026-09-01", plannedFinish: "2026-09-15" });
    const firstPart = ctx.model.ofKind("part")[0];
    if (firstPart) schedule.assignElements(ctx, id, [firstPart.id]);
    ctx.report("Assigned", firstPart?.id ?? "none");
  },
});
`,
  },
  {
    name: "schedule.shiftStage",
    summary: "Shift a construction stage by deltaDays (optionally cascading across downstream FS/SS/FF/SF dependents and shifting split work segments).",
    signature: "shiftStage(ctx: ScriptContext, stageId: string, deltaDays: number, options?: { readonly cascade?: boolean }): CascadeShiftPreview",
    topics: ["schedule", "4d", "gantt", "shift", "cascade", "drag", "reschedule"],
    example: `import { defineScript, schedule } from "@permitzip/bim-script";
export default defineScript({
  kind: "layout",
  reads: { kinds: ["construction_stage"] },
  parameters: {},
  run(ctx) {
    ctx.note({ publicNote: "Shift stage and cascade dependent milestone" });
    const a = schedule.addStage(ctx, { id: "stage-shift-a", name: "Example Footings", plannedStart: "2026-05-01", plannedFinish: "2026-05-20" });
    schedule.addStage(ctx, { id: "stage-shift-b", name: "Example Slab", plannedStart: "2026-05-20", plannedFinish: "2026-06-10", dependencies: [{ predecessorId: a, type: "FS" }] });
    const shifted = schedule.shiftStage(ctx, a, 7, { cascade: true });
    ctx.report("Cascaded updates", shifted.updates.length);
  },
});
`,
  },
  {
    name: "schedule.analyzeGantt",
    summary: "Run the kernel Critical Path Method (CPM) engine on the working model: computes critical path, total/free float, WBS parent Design Phase summary rollups, baseline slippage, unscheduled stages, dependency violations, and cycle checks. `dataDate` is the option, else 35% through the planned span, else null with `dataDateSource: \"none\"`; the kit never reads the clock.",
    signature: "analyzeGantt(ctx: ScriptContext, options?: { readonly dataDate?: string }): GanttScheduleAnalysis",
    topics: ["schedule", "4d", "gantt", "cpm", "critical path", "float", "wbs", "baseline", "variance"],
    example: `import { defineScript, schedule } from "@permitzip/bim-script";
export default defineScript({
  kind: "layout",
  reads: { kinds: ["construction_stage", "organization", "part"] },
  parameters: {},
  run(ctx) {
    const analysis = schedule.analyzeGantt(ctx, { dataDate: "2026-08-15" });
    ctx.report("CPM summary", { stages: analysis.stages.length, critical: analysis.criticalStageIds.length, violations: analysis.dependencyViolations.length });
  },
});
`,
  },
  {
    name: "schedule.previewCascadeShift",
    summary: "Read-only preview of how shifting one stage by deltaDays cascades across downstream FS/SS/FF/SF dependents.",
    signature: "previewCascadeShift(ctx: ScriptContext, stageId: string, deltaDays: number): CascadeShiftPreview",
    topics: ["schedule", "4d", "gantt", "cascade", "preview", "impact", "what if"],
    example: `import { defineScript, schedule } from "@permitzip/bim-script";
export default defineScript({
  kind: "layout",
  reads: { kinds: ["construction_stage"] },
  parameters: {},
  run(ctx) {
    const first = schedule.stages(ctx).find((s) => s.plannedStart);
    const preview = first ? schedule.previewCascadeShift(ctx, first.id, 14) : { rootStageId: "", requestedDeltaDays: 14, updates: [] };
    ctx.report("Cascade preview", preview.updates.length);
  },
});
`,
  },
  {
    name: "cost.fundingBasis",
    summary: "Read the saved model ID and revision to retain alongside exact quantity evidence. Do not mix with unsaved edits.",
    signature: "fundingBasis(ctx: ScriptContext): { readonly id: string; readonly revision: number }",
    topics: ["funding", "cost", "saved revision", "evidence"],
    example: KIT_EXAMPLE_SOURCES["funding-scope"] ?? "",
  },
  {
    name: "cost.fundingMapDigest",
    summary: "Pin a retained funding classification map. A digest neither verifies a quoted source document nor grants eligibility.",
    signature: "fundingMapDigest(map: FundingMap): string",
    topics: ["funding", "classification", "source pin", "eligibility"],
    example: KIT_EXAMPLE_SOURCES["funding-scope"] ?? "",
  },
  {
    name: "cost.reviewFunding",
    summary: "Report declared classifications, exact estimate lines, bounded saved quantity contributors and spatial split candidates. Procurement rows remain non-geometric. Use a complete model read for native evidence. Optionally compare exact approved budget lines without allocating them. Does not approve spending.",
    signature: "reviewFunding(ctx: ScriptContext, estimate: PinnedCostReport, map: PinnedFundingMap, approvedBudget?: PinnedCostReport): FundingReview",
    topics: ["funding", "eligibility", "estimate", "work breakdown", "procurement", "boundary", "quantity", "funding scope"],
    example: KIT_EXAMPLE_SOURCES["funding-scope"] ?? "",
  },
  {
    name: "cost.reconcile",
    summary: "Compare exact approved budget and detailed estimate snapshots with the same scope and currency. Report missing lines, explicit rounding tolerance, material differences and exact source rows (plus optional verified document evidence anchors). No edits or rates.",
    signature: "reconcile(budget: PinnedCostReport, estimate: PinnedCostReport, options: { readonly roundingTolerance: MoneyAmount }): CostReconciliation",
    topics: ["budget", "estimate", "cost reconciliation", "rollup", "rounding", "pin"],
    example: KIT_EXAMPLE_SOURCES["budget-reconciliation"] ?? "",
  },
  {
    name: "cost.reportDigest",
    summary: "Pin a retained structured cost report's canonical JSON on the source side. A digest is not approval. Compare against the separately retained digest, not a new digest of the candidate.",
    signature: "reportDigest(report: CostReport): string",
    topics: ["cost", "budget", "estimate", "digest", "pin", "canonical report"],
    example: `import { cost, defineScript } from "@permitzip/bim-script";
export default defineScript({
  kind: "layout",
  reads: {},
  parameters: {},
  run(ctx) {
    const digest = cost.reportDigest({ id: "sample-approved-budget", revision: "R1", kind: "approved_budget",
      scope: { projectId: "sample-shed", scopeId: "phase-1", basis: "direct-costs", currency: "USD" },
      lines: [{ category: "Shell", line: "Framing", sourceLine: "Budget!B12:F12", amount: { minor: 10000, currency: "USD" } }] });
    ctx.report("Retain this digest beside the approved report", digest);
  },
});
`,
  },
  {
    name: "defineScript",
    summary: "A script: its kind (part, layout or route), what it reads (defaults to {}), its typed parameters (defaults to {}), optional default provenance `notes` (`publicNote`, `privateNote`) and its run. The default export of every script. Parameters: each has a `type` (quantity, number, choice, boolean, text or part_type; `text` for words, there is no `string`) and a `label`; a choice's `choices` are objects `{ value, label }`, not plain strings. Parameter values arrive as run's second argument, `run(ctx, values)`, read as `values.<name>`; `ctx.params` and `ctx.parameters` are undefined. bim_check_output checks the declared parameters with the run's own words before a run (example: script-parameters).",
    signature: "function defineScript<P extends Record<string, ParameterDecl> = Record<string, never>>(spec: { kind: \"part\" | \"layout\" | \"route\"; reads?: ScriptReads; parameters?: P; presets?: { id: string; label: string; values: Record<string, string | number | boolean> }[]; notes?: { publicNote?: string; privateNote?: string }; run(ctx: ScriptContext, values: ValuesOf<P>): void | Promise<void> }): ScriptDefinition",
    example: `${KIT}\nexport default defineScript({\n  kind: "layout",\n  reads: { levels: true },\n  parameters: {\n    name: { type: "text", label: "Level name", default: "Roof" },\n    use: { type: "choice", label: "Use", default: "roof", choices: [{ value: "roof", label: "Roof" }, { value: "floor", label: "Floor" }] },\n  },\n  // Values arrive here, as run's second argument; ctx has no params.\n  run(ctx, values) {\n    ctx.label(\`One new level: \${values.name}\`);\n    ctx.note({ publicNote: \`Add the \${values.use} level \${values.name}.\` });\n    ctx.edit({ type: "create_level", levelId: ctx.id("level"), name: values.name, elevationMm: 9000, buildingStory: values.use === "floor" });\n  },\n});\n`,
    topics: ["script", "start", "parameters", "reads", "how to write", "values", "run(ctx, values)", "ctx.params", "ctx.parameters", "parameter types", "choices", "label"],
  },
  {
    name: "scriptRefusalOf",
    summary:
      "Returns { kernel_code, element_ids } from an error thrown when the kernel refuses ctx.edit, or undefined for other errors. A script can catch a refused edit and branch on its kernel_code. If the refusal stops the script, bim_run_script returns step_refused with the same fields beside the message.",
    signature: "function scriptRefusalOf(err: unknown): ScriptRefusal | undefined",
    example: REFUSAL_SCRIPT,
    topics: ["refused", "refusal", "error", "catch", "code", "already exists", "element ids", "branch"],
  },
  {
    name: "units.mm",
    summary: "A length in millimetres.",
    signature: "mm(value: number): Measure",
    example: layout(`    building.walls(ctx, { level: "L1", points: [{ x: units.mm(0), y: units.mm(0) }, { x: units.mm(6000), y: units.mm(0) }], thickness: units.mm(200) });`),
    topics: ["units", "metric", "millimetre"],
  },
  {
    name: "units.m",
    summary: "A length in metres.",
    signature: "m(value: number): Measure",
    example: layout(`    building.walls(ctx, { level: "L1", points: [{ x: units.m(0), y: units.m(0) }, { x: units.m(6), y: units.m(0) }], thickness: units.m(0.2) });`),
    topics: ["units", "metric", "metre"],
  },
  {
    name: "units.in",
    summary: "A length in inches.",
    signature: "in(value: number): Measure",
    example: layout(`    building.walls(ctx, { level: "L1", points: [{ x: units.in(0), y: units.in(0) }, { x: units.in(240), y: units.in(0) }], thickness: units.in(8) });`),
    topics: ["units", "imperial", "inch"],
  },
  {
    name: "units.ft",
    summary: "A length in feet.",
    signature: "ft(value: number): Measure",
    example: layout(`    building.walls(ctx, { level: "L1", points: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(20), y: units.ft(0) }], thickness: units.in(8) });`),
    topics: ["units", "imperial", "foot", "feet"],
  },
  {
    name: "units.ftUS",
    summary: "A length in US survey feet (exact 1200/3937 m) for State Plane coordinates, parcels, and survey tie-ins.",
    signature: "ftUS(value: number): Measure",
    example: layout(`    const easting = units.ftUS(11765400.25);\n    ctx.report("Easting (m)", units.in_(easting, "m"));`),
    topics: ["units", "survey", "us survey foot", "ftus", "civil", "state plane"],
  },
  {
    name: "units.acFt",
    summary: "A volume in acre-feet for stormwater detention and site earthwork storage.",
    signature: "acFt(value: number): Measure",
    example: layout(`    const detention = units.acFt(0.35);\n    ctx.report("Detention (ft3)", Math.round(units.in_(detention, "ft3")));`),
    topics: ["units", "volume", "acre-foot", "ac_ft", "detention", "stormwater", "civil"],
  },
  {
    name: "units.formatSlopeRatio",
    summary: "Formats a dimensionless rise/run slope as an embankment/grading ratio (`0.25` -> `\"4:1\"`, `1/3` -> `\"3:1\"`).",
    signature: "formatSlopeRatio(slope: number, opts?: SlopeRatioFormatOptions): string",
    example: layout(`    ctx.report("Embankment slope", units.formatSlopeRatio(0.25));`),
    topics: ["units", "slope", "ratio", "grading", "civil", "embankment"],
  },
  {
    name: "units.formatBearingDms",
    summary: "Formats an azimuth in degrees clockwise from north as a quadrant DMS survey bearing (`N 88°14'22\" E`).",
    signature: "formatBearingDms(azimuthDeg: number, opts?: BearingDmsFormatOptions): string",
    example: layout(`    ctx.report("Parcel bearing", units.formatBearingDms(88.2394));`),
    topics: ["units", "bearing", "dms", "azimuth", "survey", "parcel", "metes and bounds", "civil"],
  },
  {
    name: "units.of",
    summary: "A quantity of any kind in any unit the unit library knows (an airflow, a load, a pressure).",
    signature: "of(kind: string, value: number, unit: string): Measure",
    example: layout(`    const tall = units.of("length", 3, "m");\n    building.walls(ctx, { level: "L1", points: [{ x: units.m(0), y: units.m(0) }, { x: units.m(5), y: units.m(0) }], thickness: units.mm(150), height: tall });`),
    topics: ["units", "airflow", "cfm", "quantity"],
  },
  {
    name: "units.parse",
    summary: "Read a displayed quantity as a measure. Choose the system that printed the text. Bare lengths use feet for imperial and millimetres for metric.",
    signature: 'parse(text: string, kind: string, unitSystem: "imperial" | "metric"): Measure',
    example: layout(`    const width = units.parse("1 524 mm", "length", "metric");\n    ctx.report("Width in feet", units.in_(width, "ft"));`),
    topics: ["units", "parse", "schedule", "thousands", "metric", "imperial", "feet and inches"],
  },
  {
    name: "units.in_",
    summary: "A measure's value in a unit (`units.in_(width, \"in\")` is 24 for a 24 in width).",
    signature: "in_(m: Measure, unit: string): number",
    example: part(`    const inches = Math.round(units.in_(v.width, "in"));\n    const b = parts.part("Box", { type: \`\${inches}\`, category: "generic" });\n    b.box({ length: v.width, width: units.in(12), height: units.in(12) });\n    ctx.parts.define("acme.box." + inches, b.build());`),
    topics: ["units", "convert", "number"],
  },
  {
    name: "ctx.model",
    summary: "The model as far as the script's reads go. Elements: `ctx.model.ofKind(\"part\")` lists the parts declared in reads.kinds. TypeScript preserves a literal kind on each result. Check unknown add-on fields before use. Pick a part with find or filter, for example `ctx.model.ofKind(\"part\").find((p) => p.mark === \"LP-1\")`. Note: view tags created by `documents.tag` / `documents.autoTag` are stored under `kind: \"drawing_item\"` (`shape: \"tag\"`, with `tag.elementId`), not `kind: \"tag\"`. One element by id: `get(id)` (stops the run when it isn't there) or `find(id)` (undefined). Also `levels()`, `selection()`, `partTypes(pattern)`, and linked architectural/IFC readers `linkedWalls()`, `linkedOpenings()`, `linkedSpaces()`, `linkedElements()`, and `snapToLinkedWall()`. There is no `ctx.model.elements`. Edits the script made are visible to later reads.",
    signature: "readonly model: SliceReader",
    example: layout(`    const parts = ctx.model.ofKind("part");\n    const panel = parts.find((p) => p.mark === "LP-1");\n    ctx.report("Parts the script read", { count: parts.length, panel: panel?.id ?? null, levels: ctx.model.levels().map((l) => l.id) });`, '{ levels: true, kinds: ["part"] }'),
    topics: ["read", "model", "model elements", "levels", "selection", "find", "ofKind", "of kind", "elements", "all elements", "elements of a kind", "query", "filter", "get", "by id", "linked", "linked walls", "snapToLinkedWall"],
  },
  {
    name: "ctx.model.linkedModels",
    summary: "Compact summaries of every linked IFC/architectural reference model attached by the host or referenced by the model's levels/views (`id`, `name`, `format`, `source`, `revision?`, `elementCount`, `wallCount`, `openingCount`, `spaceCount`, `levelCount`). Calling `ctx.model.linkedModels()` automatically hydrates linked sources.",
    signature: "model.linkedModels(): readonly LinkedModelSummary[]",
    example: layout(`    const linked = ctx.model.linkedModels();\n    ctx.report("Linked models", linked);`, '{ levels: true, linked: true }'),
    topics: ["linked", "linked models", "ifc", "architecture", "reference model", "background", "linkedModels"],
  },
  {
    name: "ctx.model.linkedWalls",
    summary: "Lists wall centerlines, thicknesses, and local room-facing normals extracted from linked IFC/architectural models attached to the run. Use `cutZMm` to require an exact mesh cut. Filter by `levelId` (level id or exact name), `elevationMm`, `toleranceMm`, or `modelId`.",
    signature: "model.linkedWalls(filter?: LinkedWallsFilter): readonly LinkedWallSegment[]",
    example: layout(`    const walls = ctx.model.linkedWalls({ levelId: "L1" });\n    ctx.report("Linked walls on L1", { count: walls.length, sample: walls.slice(0, 3).map((w) => ({ id: w.globalId, lengthMm: w.lengthMm, thicknessMm: w.thicknessMm })) });`, '{ levels: true, linked: true }'),
    topics: ["linked", "linked walls", "ifc", "architecture", "wall", "wall segment", "background", "linkedWalls"],
  },
  {
    name: "ctx.model.linkedOpenings",
    summary: "Lists doors, windows, and wall openings extracted from linked IFC/architectural models attached to the run. Filter by `levelId`, `elevationMm`, `toleranceMm`, `kind` (`\"door\" | \"window\" | \"opening\"`), or `modelId`.",
    signature: "model.linkedOpenings(filter?: LinkedOpeningsFilter): readonly LinkedOpening[]",
    example: layout(`    const doors = ctx.model.linkedOpenings({ levelId: "L1", kind: "door" });\n    ctx.report("Linked doors on L1", { count: doors.length, widthsMm: doors.slice(0, 5).map((d) => d.widthMm) });`, '{ levels: true, linked: true }'),
    topics: ["linked", "linked openings", "linked doors", "linked windows", "ifc", "door", "window", "opening", "linkedOpenings"],
  },
  {
    name: "ctx.model.linkedSpaces",
    summary: "Lists rooms/spaces (bounding box, plan polygon, elevation span, and area in m²) extracted from linked IFC/architectural models attached to the run. Filter by `levelId`, `elevationMm`, `toleranceMm`, or `modelId`.",
    signature: "model.linkedSpaces(filter?: LinkedSpacesFilter): readonly LinkedSpace[]",
    example: layout(`    const spaces = ctx.model.linkedSpaces({ levelId: "L1" });\n    ctx.report("Linked spaces on L1", spaces.map((s) => ({ name: s.name, areaM2: s.areaM2 })));`, '{ levels: true, linked: true }'),
    topics: ["linked", "linked spaces", "linked rooms", "ifc", "space", "room", "area", "polygon", "linkedSpaces"],
  },
  {
    name: "ctx.model.linkedElements",
    summary: "Lists raw elements from linked IFC/architectural models attached to the run, optionally filtered by `ifcClass`, `kind`, `levelId`, `elevationMm`, `toleranceMm`, or `modelId`.",
    signature: "model.linkedElements(filter?: LinkedElementsFilter): readonly LinkedModelElement[]",
    example: layout(`    const slabs = ctx.model.linkedElements({ levelId: "L1", kind: "slab" });\n    ctx.report("Linked slabs on L1", { count: slabs.length });`, '{ levels: true, linked: true }'),
    topics: ["linked", "linked elements", "ifc", "ifcClass", "architecture", "linkedElements"],
  },
  {
    name: "ctx.model.snapToLinkedWall",
    summary: "Snaps a plan point (mm) to the nearest finish face of a linked architectural wall, returning `{ wall, host, pointOnFace, normal, rotationDeg, distanceMm, stationMm, side }`. Pass `host` to place_part or set_part_host to lock to the IFC GlobalId and station. An explicit cutZMm requires a matching mesh cut at that absolute elevation. Without one the snap returns null. The result gives the face frame where local `+Y` points outward into the room along `normal` (matching native `wall_face` hosting).",
    signature: "model.snapToLinkedWall(point: { readonly x: number; readonly y: number }, opts?: LinkedWallSnapScriptOptions): LinkedWallSnap | null",
    example: layout(`    const snap = ctx.model.snapToLinkedWall({ x: 1000, y: 200 }, { levelId: "L1", maxDistanceMm: 600 });\n    ctx.report("Linked wall snap", snap ? { host: snap.host, pointOnFace: snap.pointOnFace, rotationDeg: snap.rotationDeg, distanceMm: snap.distanceMm } : null);`, '{ levels: true, linked: true }'),
    topics: ["linked", "snap", "linked wall", "wall face", "wall_face", "mount", "rotation", "normal", "snapToLinkedWall"],
  },
  {
    name: "ctx.id",
    summary: "A new id, the same on every run with the same script, values and model revision.",
    signature: "id(prefix?: string): string",
    example: layout(`    ctx.edit({ type: "create_level", levelId: ctx.id("level"), name: "Mezzanine", elevationMm: 2500 });`),
    topics: ["id", "deterministic", "name"],
  },
  {
    name: "ctx.random",
    summary: "Seeded randomness in [0, 1): use it, never Math.random, so every run gives the same result.",
    signature: "random(): number",
    example: layout(`    const jitter = Math.round(ctx.random() * 100);\n    ctx.edit({ type: "create_level", levelId: ctx.id("level"), name: "Test", elevationMm: 3000 + jitter });`),
    topics: ["random", "deterministic"],
  },
  {
    name: "ctx.edit",
    summary: "One kernel command, applied at once to the script's working copy (later steps see it). Every command a person or the agent can send is accepted; bim_script_reference({ command }) shows a command's fields.",
    signature: "edit(command: EditCommand): void",
    example: layout(`    ctx.edit({ type: "create_level", levelId: "L9", name: "Level 9", elevationMm: 32000 });`),
    topics: ["edit", "command", "change the model", "any command", "verify saved edit", "post-apply verification", "readback"],
  },
  {
    name: "ctx.label",
    summary: "What the edits do, in words, for the Approve card (\"Receptacles every 12 ft, Level 2\").",
    signature: "label(text: string): void",
    example: layout(`    ctx.label("Roof level at 30 ft");\n    ctx.edit({ type: "create_level", levelId: ctx.id("level"), name: "Roof", elevationMm: 9144 });`),
    topics: ["label", "approve card", "describe"],
  },
  {
    name: "ctx.reviewActions",
    summary: "Require an exact model action review. The host pins the actual allowed input slice and proposed output, and apply still uses the normal approval gate. If any reviewed input changes, preview again. Export requests are listed but excluded from this model-only action, so no files are written.",
    signature: "reviewActions(): void",
    example: layout(`    ctx.reviewActions();
    const sheet = documents.sheet(ctx, { number: "G-707", name: "Synthetic action receipt" });
    ctx.report("Proposed sheet", sheet);`, '{ kinds: ["sheet"] }'),
    topics: ["action receipt", "exact review", "preview", "approval", "excluded output", "model edits"],
  },
  {
    name: "ctx.partTravelContact",
    summary: "Check one rigid slide or hinge swing from the current driver to the requested target. A contact bracket gives the last proved-clear value and a tested contact pose. An incomplete read or unsupported solid can return not-checked.",
    signature: 'partTravelContact(partId: string, positionId: string, target: number): {kind: "clear"} | {kind: "contact-bracket"; clearValue: number; contactValue: number; obstacleId: string} | {kind: "not-checked"; reason: string}',
    example: layout('    ctx.report("Door swing", ctx.partTravelContact("showcase-hinge-door", "swing", 1));', '{ all: true }'),
    topics: ["door", "swing", "hinge", "slide", "travel", "first contact"],
  },
  {
    name: "ctx.report",
    summary: "Shows a value the script read or worked out to the agent: it comes back as `report` in bim_run_script's answer, beside the preview. Plain data only (numbers, text, lists, objects); at most 50 reports and 16 KB a run. A script that only reports and makes no edits still runs (nothing to apply), and a run that stops says what it reported so far. Use it instead of throwing an error to see a value.",
    signature: "report(label: string, value: unknown): void",
    example: layout(`    const levels = ctx.model.levels().map((l) => ({ id: l.id, name: l.name, elevationMm: l.elevationMm }));\n    ctx.report("Levels (use the id as a level argument)", levels);`),
    topics: ["report", "see values", "debug", "print", "inspect", "what is in the model", "level ids", "return data"],
  },
  {
    name: "ctx.render",
    summary: "Queues a sheet or view PNG image (up to 6 per run) to be rasterized by the host and attached directly to bim_run_script's response so a vision-capable agent can inspect rendered sheets and human markups. Prefer markups.renderSheet / markups.renderAllMarkedSheets or documents.renderSheet.",
    signature: "render(request: ScriptRenderRequest): void",
    example: layout(`    const sh = documents.sheet(ctx, { number: "M-101", name: "Mechanical Plan" });\n    ctx.render({ kind: "sheet", targetId: sh, label: "M-101 overview", includeMarkups: true, monochromeSheet: true });`),
    topics: ["render", "image", "png", "sheet image", "inspect", "markup", "vision", "screenshot"],
  },
  {
    name: "ctx.export",
    summary: "Queues up to 6 file exports (GLB, OBJ, STL, IFC, or registered format). A read-only script can export the current saved revision directly. A script that changes the model or saves part types previews an `export_manifest`. Links or paths appear in `exported_files` only after explicit approval and the changes are saved. The mesh writer reports effective coordinates, exact counts, and sampled IDs in `metadata.mesh_manifest`. `documents.exportModel` resolves level names and part marks.",
    signature: "export(request: ScriptExportRequest): void",
    example: layout(`    ctx.export({ target: "glb", scope: { kind: "model" }, label: "Full model GLB", detail: "fine" });`),
    topics: ["export", "glb", "gltf", "obj", "stl", "ifc", "3d", "sketchup", "cad", "mesh", "download", "part"],
  },
  {
    name: "ctx.parts.define",
    summary: "Part scripts only (kind: \"part\"): one part type (one size of the part) saved under its type id. A layout or route script never defines part types: it lists the ids of the types it uses in reads.partTypes (\"acme.rtu.*\" patterns work) and places them with equipment.place.",
    signature: "parts: { define(typeId: string, definition: PartTypeDefinition): void }",
    example: part(`${BOX}\n    ctx.parts.define("acme.box.24", b.build());`),
    topics: ["part", "custom part", "family", "part type", "equipment type"],
  },
  {
    name: "routes.rect",
    summary: "A rectangular duct size.",
    signature: "rect(width: Measure, height: Measure): RunSize",
    example: route(`    routes.along(ctx, { level: "L1", domain: "duct", size: routes.rect(units.in(12), units.in(8)), system: { id: "sa-1", kind: "supply_air" }, height: units.ft(9), points: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(20), y: units.ft(0) }] });`),
    topics: ["duct", "rectangular", "size"],
  },
  {
    name: "routes.round",
    summary: "A round duct size.",
    signature: "round(diameter: Measure): RunSize",
    example: route(`    routes.along(ctx, { level: "L1", domain: "duct", size: routes.round(units.in(10)), system: { id: "sa-1", kind: "supply_air" }, height: units.ft(9), points: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(15), y: units.ft(0) }] });`),
    topics: ["duct", "round", "size"],
  },
  {
    name: "routes.oval",
    summary: "A flat-oval duct size.",
    signature: "oval(width: Measure, height: Measure): RunSize",
    example: route(`    routes.along(ctx, { level: "L1", domain: "duct", size: routes.oval(units.in(18), units.in(8)), system: { id: "sa-1", kind: "supply_air" }, height: units.ft(9), points: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(15), y: units.ft(0) }] });`),
    topics: ["duct", "oval", "size"],
  },
  {
    name: "routes.pipe",
    summary: "A pipe size: nominal diameter and material.",
    signature: "pipe(nominal: Measure, material: PipeMaterial): RunSize",
    example: route(`    routes.along(ctx, { level: "L1", domain: "pipe", size: routes.pipe(units.in(1), "copper"), system: { id: "dcw-1", kind: "domestic_cold_water" }, height: units.ft(9), points: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(15), y: units.ft(0) }] });`),
    topics: ["pipe size", "pipe", "piping", "size", "water"],
  },
  {
    name: "routes.atConnector",
    summary: "A route end at a placed part's connector (equipment, a fixture, a device).",
    signature: "atConnector(partId: string, connectorId: string): RouteEnd",
    example: route(`    routes.along(ctx, { level: "L1", domain: "duct", size: routes.round(units.in(10)), system: { id: "sa-1", kind: "supply_air" }, from: routes.atConnector("rtu-1", "supply"), points: [{ x: units.ft(10), y: units.ft(0) }] });`),
    topics: ["connect", "equipment", "connector", "from"],
  },
  {
    name: "routes.atRunEnd",
    summary: "A route end at an open end of a run (continue a duct or pipe). From a straight piece's open end the first leg has to leave straight out, or the kernel refuses the route; `turnAtStart: true` on the route lets that first leg turn with its elbow right on the end (the kernel refuses a turn it can't make there and says why, for example a piece too short for the elbow, a size change, or a rectangular duct turning up or down; it has no effect on any other start, such as a fitting's open port).",
    signature: "atRunEnd(elementId: string, port: \"start\" | \"end\" | string): RouteEnd",
    example: route(`    const main = routes.along(ctx, { level: "L1", domain: "duct", size: routes.round(units.in(10)), system: { id: "sa-1", kind: "supply_air" }, height: units.ft(10), points: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(20), y: units.ft(0) }] });\n    routes.along(ctx, { level: "L1", domain: "duct", size: routes.round(units.in(10)), system: { id: "sa-1", kind: "supply_air" }, from: routes.atRunEnd(main.segment(1), "end"), turnAtStart: true, points: [{ x: units.ft(20), y: units.ft(15) }] });`),
    topics: ["continue", "extend", "run end", "turn at start", "elbow at the end", "turnAtStart"],
  },
  {
    name: "routes.openRect",
    summary: "An open rectangular section with explicit wall thickness. Use it with a registered open profile service, such as a data cable tray. It is not a duct size.",
    signature: "openRect(width: Measure, height: Measure, wall: Measure): RunSize",
    example: KIT_EXAMPLE_SOURCES["data-hall-route-review"]!,
    topics: ["routing", "cable tray", "open section", "dimensions"],
  },
  {
    name: "routes.assignServiceRuns",
    summary: "Assign or replace the physical run segments of a service link, such as a feeder's conduit. Read the link, its endpoint parts and the run segments. Pass distinct run_segment IDs or [] to clear before deleting a segment. Services can share a segment. This does not connect ports or check continuity, capacity or fill.",
    signature: "assignServiceRuns(ctx: ScriptContext, linkId: string, segmentIds: readonly string[]): void",
    example: KIT_EXAMPLE_SOURCES["service-runs"]!,
    topics: ["service link", "feeder", "circuit", "conduit", "raceway", "assign", "replace", "clear", "realizedBy"],
  },
  {
    name: "routes.catalogKey",
    summary: "Compare service catalog names and marks the way the model does. The key ignores letter case, surrounding spaces and repeated spaces. Keep the original mark for display.",
    signature: "catalogKey(name: string): string",
    example: KIT_EXAMPLE_SOURCES["feeder-schedule"]!,
    topics: ["service catalog", "mark", "name", "match", "feeder"],
  },
  {
    name: "routes.serviceDesign",
    summary: "Read a service link's current design for its active adapter. A different adapter or absent design returns undefined. A replacement, even an empty one, wins over legacy electrical fields. Read the service_link first and check the returned fields before use.",
    signature: "serviceDesign(ctx: ScriptContext, linkId: string, adapter: string): unknown",
    example: KIT_EXAMPLE_SOURCES["feeder-schedule"]!,
    topics: ["service link", "active design", "adapter", "feeder type", "service design"],
  },
  {
    name: "routes.serviceRuns",
    summary: "Read the run segment IDs assigned to a service link, including edits in this script. An unassigned feeder returns []. Read the service_link first. A listed conduit can represent a partial route.",
    signature: "serviceRuns(ctx: ScriptContext, linkId: string): readonly string[]",
    example: KIT_EXAMPLE_SOURCES["service-runs"]!,
    topics: ["service link", "feeder", "circuit", "conduit", "raceway", "read", "assigned", "realizedBy"],
  },
  {
    name: "routes.reviewSelection",
    summary: "Review explicit native route pieces on a system using the kernel's existing connection checks. Report tracked sizes, fitting families, disjoint components, intentionally open ports and missing inputs. This does not claim clearance, ratings, fabrication or valid export.",
    signature: "reviewSelection(ctx: ScriptContext, input: { system: string; members: readonly string[]; expectedOpen?: readonly { elementId: string; port: string }[] }): RouteSelectionReview",
    example: KIT_EXAMPLE_SOURCES["data-hall-route-review"]!,
    topics: ["routing", "continuity", "system", "fittings", "data hall"],
  },
  {
    name: "routes.along",
    summary: "A duct, pipe or conduit run through the points in order; the kernel places elbows (conduit: bends at the trade size's minimum radius), and `slope` makes a drain fall along it. Conduit bodies use the product outside diameter where known. IMC uses an upper bound. Where no diameter is listed, the body shows the trade size only. Check actual clearances separately. Pass `pumped: true` for pressurized or lifted discharge on gravity systems (sets `flow.pumped: true` and skips gravity slope pitching and slope checks; auto-detected when starting from a pump discharge connector or continuing a pumped run). Inline accessories (`duct_accessory`, `pipe_accessory`, or connectors with explicit `role: \"passthrough\"`) pass downstream flow upstream automatically, and saving a `part_type` refreshes serving run flows in the same commit. Every leg is at least the shortest straight piece: the model's setting (150 mm by default) for duct and conduit, and for pipe one outside diameter when that is less (a close nipple, as in the 90 mm stub of 1-1/2\" PVC in dwv-fitting-rules), as long as the fittings at its ends fit; the refusal gives the leg and the length it needs, and names the gentlest elbow that leaves room with its slot and parameters (round duct: a smooth elbow at r/D 1.5, then 1 and 0.75, or gored; rectangular: the radius elbow at r/W 1, then 0.75, then turning vanes; example `short-leg-elbows`). Every duct elbow's radius parameter is `r_over_w`, on round duct the centreline radius over the diameter (r/D): `fittings: { elbow_round: { family: \"duct.elbow.round_smooth\", params: { r_over_w: 1 } } }`. A parameter the family doesn't have (such as `r_over_d`) or a value outside its limits is refused in words, with the parameters the family takes (`routes.fittingTypes` lists them). These suggestions check the listed sizes for space only. Verify pressure loss for the actual turn. An unvaned mitred elbow is a last resort after the listed choices, and a route or `swap_fitting` that makes one adds a \"Warning: step N … made a last-resort fitting\" report to the preview. `capEnd: true` closes the run's free end with a cap (an end cap). From one vertical end to another directly above or below it that faces back at it (a riser's open top, a part connector such as an air admittance valve's `vent_in`, or a top/bottom takeoff), pass `points: []` and no `height`: the run goes straight between them, with a reducer where the sizes differ (example `aav-trap-arm`, valve AAV-2). Starting on a straight piece's open end (`from: routes.atRunEnd(…)`), the first leg has to leave it straight out, or the kernel refuses the route; `turnAtStart: true` lets that first leg turn with its elbow right on the end instead (the kernel refuses a turn it can't make there and says why, for example a piece too short for the elbow, a size change, or a rectangular duct turning up or down; it has no effect on any other start, such as a fitting's open port). A height change between two points rises straight up (`riseStyle: \"vertical\"`, the default) or on a slope of 60°, 45° or 22½° (`riseStyle: \"60\" | \"45\" | \"22.5\"`) where the run's fittings make that bend (PVC and cast iron drains have 1/6 and 1/16 bends; the kernel refuses an angle the fittings don't make, in words). When `from` or `to` is a side `run_branch` on a level trunk, the point at that end must be on the trunk in plan (see routes.branch). `fittings` names a family per slot over the system's defaults, and only slots the run fills (`routes.fittingSlots`): duct and conduit turns fill `elbow_rect` / `elbow_round` / `elbow_oval`; pressure pipe `pipe_elbow_90` / `pipe_elbow_45`; a gravity drain picks each turn by how the flow changes direction (`drain_turn_vh` is a vertical drop turning level, the turn under a water closet; `drain_turn_hv`, `drain_turn_hh`, `drain_turn_45`). A slot the run doesn't fill (`elbow_round` on pipe) is refused with the slots it takes, and an unknown key (`elbow_pipe`) is refused with every key `fittings` takes. On a drain, `pipe_elbow_90` and `pipe_elbow_45` name one family for each turn it is made for (a closet bend fills the drops, and the level turns keep the system's sweep). A leg too short for its fittings is refused with the family whose take-out it used and, when one fits, the shorter family and its slot: `fittings: { drain_turn_vh: { family: \"dwv.closet_bend\" } }` routes a water closet's 16 in. leg that two long sweeps can't (example `wc-closet-bend`). A choice is `{ family, params? }`; a family's id alone is shorthand for `{ family }` at its default parameters (`fittings: { elbow_round: \"duct.elbow.round_smooth\" }`), and the refusal writes its suggestion in the object form a route takes.",
    signature: "along(ctx: ScriptContext, spec: RouteSpec): RouteHandle",
    example: route(`    routes.along(ctx, { level: "L1", domain: "pipe", size: routes.pipe(units.in(3), "pvc"), system: { id: "san-1", kind: "sanitary" }, height: units.ft(-1), slope: { rise: units.in(0.25), per: units.ft(1) }, points: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(40), y: units.ft(0) }] });`),
    topics: ["draw a pipe", "route", "duct", "pipe", "run", "slope", "drain", "sanitary", "gravity", "pumped", "force main", "sump pump", "lifted discharge", "passthrough", "conduit", "rise", "60 degree", "22.5 degree", "offset", "cap", "end cap", "close the end", "shortest straight piece", "minimum straight length", "short stub", "trap arm", "close nipple", "riser top", "vertical connector", "run height", "straight up into connector", "air admittance valve", "fittings", "fittings slot", "closet bend", "take-out", "takeout", "shorter fitting", "short leg", "smooth elbow", "r/D", "r_over_w", "r_over_d", "turning vanes", "mitred elbow", "last resort", "fitting family", "family shorthand", "fittings string"],
  },
  {
    name: "routes.conduit",
    summary: "A conduit size: trade size and type (`\"emt\" | \"rmc\" | \"imc\" | \"pvc\" | \"fmc\"`). Route it with `routes.along({ domain: \"conduit\", system: { kind: \"power\" } })` (also lighting, data, fire alarm, and site electric `civil.electric_site` / telecom `civil.telecom`). The Electrical add-on refuses a trade size the type isn't listed in (EMT and IMC 1/2\" to 4\", RMC and PVC to 6\", FMC 1/2\" to 4\"), bends any angle up to 90° at the NEC Chapter 9 Table 2 radius for the size (`fittings: { elbow_round: { family: \"conduit.bend\", params: { method: \"one_shot\" } } }` for one-shot and full shoe benders; `\"other\"`, the larger radius, by default), and refuses branches. The 360° limit follows connected segments and fittings through continuations and straight joins. The check stops at equipment ports. Verify pull points separately. `ctx.read(\"electrical.conduit_products\", { type })` lists sizes, OD sources, bend radii and full internal areas in square inches. PVC shows both Schedule 40 and Schedule 80. Select the matching area explicitly. Built-in values need checking for permit work.",
    signature: "conduit(tradeSize: Measure, type: ConduitType): RunSize",
    example: KIT_EXAMPLE_SOURCES["duct-bank"]!,
    topics: ["conduit", "raceway", "internal area", "outside diameter", "Schedule 40", "Schedule 80", "emt", "rmc", "imc", "pvc", "fmc", "trade size", "bend", "bend radius", "one shot", "pull point", "360 degrees", "site electric", "telecom", "stub-up"],
  },
  {
    name: "routes.ductBank",
    summary: "A duct bank: `rows` x `columns` conduits of one size at `spacing` centre to centre, routed side by side along a level centreline at `height` (negative: below grade). Each way is its own conduit run `<id>-r<row>c<col>` (row 1 on top, column 1 on the left looking along the route), bent at each turn at its own radius. Refuses ways that would touch (spacing under the outside diameter) and flexible types. Returns each way's handle (`row`, `column`, `segment(n)`) and the bank's `width` and `depth`; route stub-ups from a way's end with `routes.atRunEnd`. `capEnds: true` caps every far end (spares).",
    signature: "ductBank(ctx: ScriptContext, spec: { level: string; size: RunSize; system: RouteSpec[\"system\"]; rows: number; columns: number; spacing: Measure; height: Measure; points: { x: Measure; y: Measure }[]; capEnds?: boolean; zone?: string; fittings?: RouteSpec[\"fittings\"]; id?: string }): { prefix: string; ways: (RouteHandle & { row: number; column: number })[]; width: Measure; depth: Measure }",
    example: KIT_EXAMPLE_SOURCES["duct-bank"]!,
    topics: ["duct bank", "ductbank", "underground", "below grade", "buried", "encased", "conduit", "site electric", "telecom", "spacing", "ways"],
  },
  {
    name: "routes.branch",
    summary: "For round duct saddles, a perpendicular round straight or conical tap with a rim that fits follows the cylinder in 3D (example `round-duct-saddle`). This shapes the fitting only. The main is still continuous. For a round bellmouth expanding at the trunk, use `fittings: { branch_round: { family: \"duct.tap.bellmouth\" } }` as in `duct-riser-opposed-branches`. The kernel places a tap, tee or wye where the branch leaves the trunk (level run, sloped drain, or round/rectangular vertical riser). For a side branch on a level trunk, put the first point within its drawn width in plan (on single-line pipe, on the centreline). With no `height` a side branch takes the trunk's height where it leaves. A vertical riser has no one height, so a side branch off it (first point on the riser's centreline) that ends on a connector or open end (`to`) takes that end's height when `height` is left out; a sloped drain then falls back to the riser and its tee lands below the connector by the fall (a lavatory's trap arm off a 2\" riser: example `riser-trap-arm`). A height off a side-facing connector's is refused with the connector's height, and leaving the height out is offered only when that would meet it. A side branch off a riser that ends on nothing needs `height`. With `face: \"top\" | \"bottom\"`, pass `height` below/above the face plus horizontal waypoints to drop/rise straight out of the trunk face and turn horizontally with a 90° elbow (or omit `points` when connecting directly to a vertically aligned `to` connector); pass `offset` to shift across the face from centreline. For a pipe side branch, use `angleDeg: 45` for a lateral wye or `angleDeg: 90` for a square takeoff. Back-to-back fixtures: a pipe branch leaving the opposite side of the trunk at the same point as an existing single tee or wye merges into it, and the one fitting becomes its double (sanitary tee → double sanitary tee, wye → double wye, combination wye → double combination wye, water tee → cross), or the double named in `fittings` (`{ drain_branch_hv: { family: \"dwv.double_fixture_fitting\" } }`, the long-turn pattern); two water closets back to back get the double fixture fitting by default (IPC 706.3 keeps them off a short-pattern double sanitary tee); its openings are `branch` and `branch_2` (`routes.hostedOn`). A second branch on the same side, a third, or one a little along the trunk is still refused as an overlap, and the refusal says how far apart the two are; taking one branch off leaves the single fitting the other needs. A 45° wye enters the trunk pointing downstream, so draw its first leg heading back upstream at 45° to the trunk (a leg drawn that way is taken as a wye without `angleDeg`); a leg aimed any other way is refused with the point to aim at. A branch is on its trunk's system, except where the branch's service names the trunk's: a `vent` run may leave (or end on) a sanitary, grease waste or indirect waste pipe, which is how an air admittance valve (AAV) joins the trap arm it vents: `routes.branch({ trunk: <trap arm>, face: \"top\", system: { id, kind: \"vent\" }, to: routes.atConnector(<valve>, \"vent_in\"), … })`, as the `aav-trap-arm` example does. On a vertical riser, `face: \"top\"` with `to` (no points) goes on up out of its top straight into the connector directly above: an open top rises straight up; a top that is a two-way elbow (the riser turning into its trap arm) first becomes the system's tee (`elbow_to_tee` with `runOn: \"shortest\"`, the riser running on 100 mm past the branch or farther to clear a larger tee), then the vent rises through a reducer where the sizes differ (valve AAV-3 in `aav-trap-arm`; the script reads `run_segment` and `run_fitting`). A top joined to anything else is refused in words. The same allowance lets a vent run continue from the open top of a drainage stack (the stack vent): `routes.along({ system: { id, kind: \"vent\" }, from: routes.atRunEnd(<stack segment>, \"end\"), … })`, through a reducer when the vent is smaller. `routes.connectInto` joins a vent run's open end to a drain when the drain is named (`into: <segment id>`); `into: \"nearest\"` keeps to the end's own system. Take a dry vent off the top of a horizontal drain. A side or bottom takeoff is flagged under IPC 905.3 and cannot protect the trap. The `air-admittance-valve-check` rule checks the valve’s branch, floor, height, vent length and access to open air through the drainage system (IPC 918.3.1, 918.4, 918.7). Verify listing, access, ventilation and location separately (IPC 918.1, 918.5, 918.8). The `aav-trap-arm` example demonstrates the valve connection only. A sanitary run onto the valve's vent connector stays refused. Afterwards `checks.openEnds` lists no open vent inlet, `plumbing.sizeSystem` on the vent system reads the fixture units vented, and the vent riser starts at the valve instead of printing NO SOURCE CONNECTED. Pick SMACNA duct tee families via `fittings: { branch_rect: { family: \"duct.tee.rect_vanes\" | \"duct.tee.bullhead\" | \"duct.wye.pants\" | \"duct.tee.rect\" } }`. Duct takeoff spacing (Model settings min tap spacing, 1'-11 5/8\" by default) applies between takeoffs on the same face of a trunk: branches leaving opposite faces of a riser (or a main) may share a height or station, and branches on neighbouring faces may too where their bodies clear the corner; same-face takeoffs closer than the spacing, and neighbouring-face takeoffs that meet at the corner, are refused (`tap_spacing`). Opposed side takeoffs on a level duct main are accepted with the Mechanical `duct-opposed-takeoffs` warning, as the `duct-riser-opposed-branches` example shows. Pass `pumped: true` for pressurized/lifted discharge on gravity systems.",
    signature: "branch(ctx: ScriptContext, spec: Omit<RouteSpec, \"points\" | \"turnAtStart\"> & { trunk: string; face?: \"top\" | \"bottom\"; offset?: Measure; angleDeg?: 45 | 90; points?: RouteSpec[\"points\"] }): RouteHandle",
    example: route(`    const main = routes.along(ctx, { level: "L1", domain: "duct", size: routes.rect(units.in(24), units.in(12)), system: { id: "sa-1", kind: "supply_air" }, height: units.ft(12), points: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(40), y: units.ft(0) }] });\n    routes.branch(ctx, { trunk: main.segment(1), face: "bottom", level: "L1", domain: "duct", size: routes.rect(units.in(12), units.in(8)), system: { id: "sa-1", kind: "supply_air" }, height: units.ft(9), fittings: { branch_rect: { family: "duct.tee.rect_vanes", params: { vanes: "double" } } }, points: [{ x: units.ft(10), y: units.ft(0) }, { x: units.ft(10), y: units.ft(10) }] });`),
    topics: ["branch", "tee", "tap", "bellmouth", "duct.tap.bellmouth", "wye", "combo wye", "45 degree", "angleDeg", "takeoff", "double sanitary tee", "double fixture fitting", "double wye", "cross", "back to back", "back-to-back fixtures", "opposite branch", "vertical drop", "top face", "bottom face", "bottom tap", "top tap", "face tap", "rooftop duct", "SMACNA", "turning vanes", "bullhead tee", "pants wye", "twin-elbow", "rectangular riser", "pumped", "force main", "vent off sanitary", "vent off sanitary pipe", "vent takeoff", "air admittance valve", "AAV", "trap arm", "island sink vent", "riser top elbow", "elbow to tee", "sanitary tee on riser", "vent up out of riser", "branch it on that system", "continue it on that system", "stack vent", "vent_in", "NO SOURCE CONNECTED", "tap spacing", "tap_spacing", "takeoff spacing", "opposed takeoff", "opposite faces", "same height", "shaft riser", "duct-opposed-takeoffs"],
  },
  {
    name: "routes.hostedOn",
    summary: "Which fittings are on a pipe or duct: the fittings hosted on a straight piece of a run (branch tees and wyes, valves, cleanouts), in order from its start: id, family, label, `stationMm` along the piece, and each opening (`port`) with what it is joined to. A double fitting (`double: true`: double sanitary tee, double fixture fitting, double wye, double combination wye, cross) has two openings, `branch` and `branch_2`, on opposite sides at one station; `routes.branch` makes one when a second branch arrives opposite the first at the same point. Reads `run_segment` and `run_fitting`, and sees the script's own edits.",
    signature: "hostedOn(ctx: ScriptContext, segmentId: string): readonly HostedFittingInfo[]",
    example: KIT_EXAMPLE_SOURCES["dwv-fitting-rules"]!,
    topics: ["hosted fittings", "which fittings are on a pipe", "fittings on a pipe", "list fittings on a run", "what is on this pipe", "branches on a trunk", "double sanitary tee", "double fixture fitting", "double wye", "cross", "back to back", "back-to-back fixtures", "openings", "branch_2", "station", "riser", "stack"],
  },
  {
    name: "routes.resize",
    summary: "Give straight pieces of a duct or pipe run a new size in one edit (`resize_stretch`): elbows between them follow and a transition goes where a neighbour keeps its size. If a hosted pipe fitting (a branch tee or wye, a valve, a cleanout) would end up too close to the fitting beside it, the edit is refused and names the fitting id, which way to slide it and how far; `slideHosted: true` slides it that least distance with its branch following, and refuses when the branch runs straight to a fixture or the pipe is too short. `from` / `to` resize only a stretch of one segment: a tap or wye on it stays where it is, on the piece that holds it. An end that lands on a tap (within its end clearance) moves just clear of it so the tap stays on the larger main, past the tap when the new size is smaller and over it when larger, the way a main reduces just past a takeoff; the preview reports \"stretch end moved off a tap\" with where it went. `retypeEnd: { part, type }` swaps the part at the end of the resized run (a grille, register or diffuser) for a type whose neck takes the new size, in the same edit and undo step: the part keeps its place, mark and connection and no transition is placed. Refused when the part isn't joined to a resized piece, or the new type's neck still doesn't fit the new size (example `swap-terminal-neck-size`).",
    signature: "resize(ctx: ScriptContext, opts: ResizeRunsOptions): void",
    example: KIT_EXAMPLE_SOURCES["dwv-fitting-rules"]!,
    topics: ["resize", "resize run", "resize trunk", "change pipe size", "upsize", "resize_stretch", "slideHosted", "slide hosted fittings", "slide branch", "branch too close", "runs into the fitting", "outside_host", "transition", "reducer", "pipe", "duct", "sanitary", "drain", "resize at a tap", "resize past a tap", "resize from the tap", "reduce after a takeoff", "split at a tap", "resize part of a segment", "retypeEnd", "retype end", "swap grille", "neck size", "change terminal type with run", "profile_incompatible"],
  },
  {
    name: "routes.trimExtend",
    summary: "Trim or extend pipe, duct, or conduit runs cleanly. `mode: \"corner\"` joins two co-planar runs at their exact 2D centerline intersection with a single elbow (or a branch takeoff when one aims into the interior of the other); `mode: \"single\" | \"multiple\"` trims or extends target open ends to meet `primaryId` (a run segment, wall, grid line, or reference plane). `mode: \"axis\"` trims or extends `primaryId` along its own axis, the trim a vertical run (riser, stack, VTR) takes: give `toHeight` (height above its level), `by` (positive extends, negative trims) or `toFitting` (a takeoff hosted on it), and `end` (`top` / `bottom`, `start` / `end`; absent: the capped end, else the open one). The moved end must be open or capped; a cap moves with it. `toFitting` trims a dead leg back to its tee: the leg and its cap go and the tee becomes an elbow. A branch smaller than the run (a 2 in. header on a 3 in. riser, a reducing tee) gets an elbow at the run's size with a reducer on the branch just past it, or one reducing elbow where the system's fitting library has one, in the same edit and undo step: `closeWith: \"elbow\"` always does this, and `auto` does it on drainage and vent systems (a capped leg there can't drain back, IPC 905.2) and elsewhere keeps the tee and caps the run just past it. `closeWith: \"cap\"` always keeps the tee and caps the run past it. An elbow that can't be made (a turn the system's elbows don't make, a branch larger than the run or off the run's centreline) refuses with the reason under `closeWith: \"elbow\"` and caps under `auto`. A refusal for want of room says how much straight pipe is needed and how much there is. A trim that would cut through another takeoff, pass the other end or leave less than the shortest straight piece is refused and says which. On duct and conduit the cap past a takeoff goes at the takeoff's end clearance (`tapEndClearanceMm`, 300 mm by default) or just past its body, whichever is further, never inside it. `cap: true` with `toHeight` or `by` caps the moved end when it is open: shorten an open dead leg and close it in one step (`by: 0` caps it where it is; `routes.capEnd` says that directly).",
    signature: "trimExtend(ctx: ScriptContext, opts: TrimExtendRunsOptions): void",
    example: KIT_EXAMPLE_SOURCES["vent-dead-leg-trim"]!,
    topics: ["trim", "extend", "corner", "elbow", "join", "tr", "boundary", "pipe", "duct", "routing", "axis", "vertical run", "trim riser", "extend riser", "trim vertical run", "Cannot trim or extend vertical run", "dead leg", "capped dead leg", "trim back to tee", "tee to elbow", "VTR", "vent through roof", "vent terminal", "IPC 905.2", "plug tee", "cap", "closeWith", "toFitting", "toHeight", "cap: true", "cap dead leg", "end clearance", "tapEndClearanceMm", "stack", "reducing tee", "reducer", "reducing elbow", "smaller branch", "vent drain back"],
  },
  {
    name: "routes.capEnd",
    summary: "Cap an open end of a straight duct, pipe or conduit piece already in the model, where it is: a riser's foot left open after its branch was rerouted, say. The piece keeps its length and its takeoffs, and the system's cap fitting (duct: duct.cap.flat) closes the end, so `checks.openEnds` stops listing it. One edit, one undo step (`trim_extend_runs` mode `axis` with `byMm: 0, cap: true`). `at` is `routes.atRunEnd(pieceId, \"start\" | \"end\" | \"top\" | \"bottom\")`. An end that is already capped is left as it is; an end joined to a fitting or a part refuses (it isn't open). To shorten the dead leg too, use `routes.trimExtend({ mode: \"axis\", …, toHeight, cap: true })`; to trim back to the takeoff and cap at its end clearance, `closeWith: \"cap\"`.",
    signature: "capEnd(ctx: ScriptContext, opts: CapEndOptions): void",
    example: KIT_EXAMPLE_SOURCES["cap-open-duct-riser"]!,
    topics: ["cap", "caps", "cap end", "cap open end", "capEnd", "open end", "close open end", "close end", "blank off", "plug", "end cap", "cap riser", "cap duct riser", "cap in place", "open riser", "dead leg", "open dead leg", "duct.cap.flat", "place cap", "openEnds", "open-run-end"],
  },
  {
    name: "routes.slope",
    summary: "Grade level pipe already drawn, in place (`set_slope`, one per piece): a vent header drawn level, which has to drain back to the drainage pipe by gravity (IPC 905.2), or a drain re-sloped. List the run's straight pieces in drain order (the first meets the stack, drain or trunk); plumb pieces between them are passed over and stretch. `slope` is `{ rise, per }` (1/8 in per ft, or 1% as `{ rise: units.mm(1), per: units.mm(100) }`). `keep: \"downstream\"` (default) holds the drainage end and raises the far end; `\"upstream\"` holds the far end and drops the drainage end. `toward` names the first piece's low end when the kernel can't tell (absent: the way it slopes, else the end at a trunk or fixture). What is joined beyond a moving end follows: level runs move, plumb runs stretch, a fixed part refuses with the reason. A tee, wye or double vent tee hosted partway along a piece keeps its station on the graded centreline, and the branch runs it carries (both sides of a double fitting) follow it the same way. A piece already at the slope is left alone. Returns the ids graded. Not `drag_run` with `grip`: that moves one end together with everything joined there (a taller rise), so a header held at both ends refuses it. A vent route drawn new takes `slope` on `routes.along` / `routes.branch` instead.",
    signature: "slope(ctx: ScriptContext, opts: SlopeRunOptions): readonly string[]",
    example: KIT_EXAMPLE_SOURCES["vent-header-slope"]!,
    topics: ["slope", "regrade", "re-grade", "grade", "pitch", "set_slope", "set slope", "slope existing pipe", "vent slope", "vent grade", "vent header", "dry vent", "horizontal vent", "drain back", "IPC 905.2", "905.2", "vent pipe grade", "level vent", "drag_run", "grip", "re-slope", "fall", "1/8 in per ft", "percent slope", "drain", "branch vent", "double vent tee", "hosted tee", "header with branches"],
  },
  {
    name: "routes.align",
    summary: "Align parallel run segments, parts, or walls to a reference element's centerline (`axis: \"center\"`, default), X/Y coordinate (`\"x\" | \"y\"`), or elevation (`\"elevation\"`). Runs move via `drag_run` so connected fittings follow cleanly.",
    signature: "align(ctx: ScriptContext, opts: AlignElementsOptions): void",
    example: route(`    const ref = routes.along(ctx, { level: "L1", domain: "pipe", size: routes.pipe(units.in(2), "copper"), system: { id: "dcw-1", kind: "domestic_cold_water" }, height: units.ft(9), points: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(10), y: units.ft(0) }] });\n    const target = routes.along(ctx, { level: "L1", domain: "pipe", size: routes.pipe(units.in(2), "copper"), system: { id: "dcw-1", kind: "domestic_cold_water" }, height: units.ft(9), points: [{ x: units.ft(14), y: units.ft(2) }, { x: units.ft(24), y: units.ft(2) }] });\n    routes.align(ctx, { referenceId: ref.segment(1), elementIds: [target.segment(1)], axis: "center" });`),
    topics: ["align", "al", "centerline", "elevation", "line up", "parallel", "pipe", "duct", "part", "wall"],
  },
  {
    name: "routes.continueToSide",
    summary: "Continues an existing open end toward the side of another run with a takeoff. For a short level gap, the kernel can shorten the existing straight piece and add a full-length connecting piece in the same edit. It does not silently snap a skewed pipe.",
    signature: "continueToSide(ctx: ScriptContext, spec: { segment: string; end: \"start\" | \"end\"; trunk: string; id?: string }): void",
    example: KIT_EXAMPLE_SOURCES["short-pipe-takeoff"]!,
    topics: ["continue", "existing open end", "short gap", "tap", "takeoff", "connect to side"],
  },
  {
    name: "routes.riser",
    summary: "Collects everything that belongs to a riser from any one piece of it: the plumb pieces on every level, fittings in line between them, the takeoffs hosted on them and the open stubs that hang on it alone. A read. Takeoffs whose branch goes on to a fixture or another trunk are listed in `connectedTakeoffIds`.",
    signature: "riser(ctx: ScriptContext, riser: string | RouteHandle): RiserCollection",
    example: KIT_EXAMPLE_SOURCES["move-stack"]!,
    topics: ["riser", "stack", "collect stack", "whole stack", "vertical pipe", "stub", "takeoff", "plumb", "select riser"],
  },
  {
    name: "routes.moveRiser",
    summary: "Moves a whole riser in plan (`to` a point or `by` a distance) with one `move_elements`: its plumb pieces on every level, takeoffs and open stubs go together. A branch from its foot to a sloped trunk keeps its slope: the takeoff slides along the trunk and follows its fall, and the plumb piece at the foot takes up the change in height. The kernel refuses with the reason when a connected branch cannot follow.",
    signature: "moveRiser(ctx: ScriptContext, spec: MoveRiserSpec): MovedRiser",
    example: KIT_EXAMPLE_SOURCES["move-stack"]!,
    topics: ["move riser", "move stack", "relocate riser", "shift riser", "slide along sloped trunk", "move vertical pipe", "move duct riser", "re-fit lateral", "follow slope"],
  },
  {
    name: "routes.changeHeight",
    summary: "Raises or lowers a connected duct or pipe network together with its fittings, taps and terminal parts in one undo step (#1377): a supply tree dropped under a bulkhead. Name the runs by `ids` or id `prefixes`; the fittings in line at their ends, the taps hosted on them and every part whose connectors all join something that moves (registers, a bullhead tee part) go too. A named plumb piece joined to something that stays (a riser down to an air handler) stays and stretches, as does any plumb piece the set meets; level runs it meets move with it. Refused, naming the piece, when a plumb piece would shrink below its shortest straight piece; refused when it would pull a fixed part or a tap on a level trunk outside the set. One `move_elements` with `dzMm` (the editor's Move with a height). Returns the moved, added and stretched ids.",
    signature: "changeHeight(ctx: ScriptContext, spec: ChangeHeightSpec): ChangedHeight",
    example: KIT_EXAMPLE_SOURCES["change-height"]!,
    topics: ["change height", "raise", "lower", "drop", "lower duct", "raise duct", "lower pipe", "move up", "move down", "height", "elevation", "offset", "dzMm", "bulkhead", "network", "riser stretches", "plumb stretches", "terminals", "registers", "taps", "move_elements"],
  },
  {
    name: "routes.removeBranch",
    summary: "Cleanly removes a routed branch — its segments, elbows/transitions/caps, and its hosted trunk takeoff (`tap`, `tee`, or `wye`) — while leaving the trunk intact and freeing connected part connectors.",
    signature: "removeBranch(ctx: ScriptContext, spec: { from: string | RouteHandle | { part: string | { id: string }; connector: string }; includeSubBranches?: boolean; policy?: \"disconnect\" | \"cascade\" }): { removedIds: readonly string[]; segmentIds: readonly string[]; fittingIds: readonly string[]; takeoffIds: readonly string[]; trunkIds: readonly string[]; freedParts: readonly { partId: string; connectorId: string }[] }",
    example: route(`    const main = routes.along(ctx, { level: "L1", domain: "duct", size: routes.rect(units.in(16), units.in(10)), system: { id: "sa-1", kind: "supply_air" }, height: units.ft(9), points: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(40), y: units.ft(0) }] });\n    const br = routes.branch(ctx, { trunk: main.segment(1), level: "L1", domain: "duct", size: routes.round(units.in(8)), system: { id: "sa-1", kind: "supply_air" }, points: [{ x: units.ft(10), y: units.ft(0) }, { x: units.ft(10), y: units.ft(10) }, { x: units.ft(16), y: units.ft(10) }] });\n    routes.removeBranch(ctx, { from: br });`, '{ levels: true, kinds: ["run_segment", "run_fitting"] }'),
    topics: ["remove branch", "delete branch", "teardown", "reroute", "orphan fitting", "clean delete", "takeoff"],
  },
  {
    name: "routes.deleteRun",
    summary: "Cleanly removes an entire routed run by id `prefix`, `handle`, connected `segment`, or explicit `ids`, deleting every segment, elbow, transition, cap, and hosted takeoff together without leaving orphaned fittings. `prefix` is a run's id, the part before -s1 and -f1: for cd-1a-dis-s1 and cd-1a-dis-f1 pass `{ prefix: \"cd-1a-dis\" }` (a trailing hyphen is fine); when nothing matches, the refusal names the runs whose pieces start that way. With `ids` (some pieces of a run), a fitting the delete leaves with one side or none joined (the elbow between a deleted piece and a kept stack piece) goes too, and the kept piece's end is open, so `routes.along({ from: routes.atRunEnd(<kept piece>, …) })` can route to it again. The apply summary's \"N run ends are left open\" counts ends the way `checks.openEnds` does, after the script's last step: an end a later step routes to again isn't counted.",
    signature: "deleteRun(ctx: ScriptContext, spec: { prefix?: string; handle?: RouteHandle; segment?: string; ids?: readonly string[]; includeSubBranches?: boolean; policy?: \"disconnect\" | \"cascade\" }): { removedIds: readonly string[]; segmentIds: readonly string[]; fittingIds: readonly string[]; trunkIds: readonly string[]; freedParts: readonly { partId: string; connectorId: string }[] }",
    example: route(`    const run = routes.along(ctx, { id: "temp-cw", level: "L1", domain: "pipe", size: routes.pipe(units.in(1), "copper"), system: { id: "cw-1", kind: "domestic_cold_water" }, height: units.ft(9), points: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(15), y: units.ft(0) }, { x: units.ft(15), y: units.ft(8) }] });\n    routes.deleteRun(ctx, { handle: run });`, '{ levels: true, kinds: ["run_segment", "run_fitting"] }'),
    topics: ["delete run", "remove run", "teardown", "reroute", "orphan fitting", "one-sided fitting", "elbow left behind", "already connected", "open end", "left open", "clean delete", "prefix", "run id", "delete segments"],
  },
  {
    name: "routes.drop",
    summary: "The route, then straight down (or up) at its last point to a height above another level; the kernel cuts the riser at each floor. Pass `pumped: true` for pressurized/lifted discharge on gravity systems (`flow.pumped: true`, skips gravity slope pitching/checks; auto-detected when starting from a pump discharge connector or continuing a pumped run).",
    signature: "drop(ctx: ScriptContext, spec: RouteSpec & { toLevel: string; heightAbove: Measure }): RouteHandle",
    example: route(`    routes.drop(ctx, { level: "L2", toLevel: "L1", heightAbove: units.ft(1), domain: "pipe", size: routes.pipe(units.in(2), "copper"), system: { id: "dcw-1", kind: "domestic_cold_water" }, height: units.ft(9), points: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(5), y: units.ft(0) }] });`),
    topics: ["riser", "drop", "vertical", "stack", "pumped", "force main"],
  },
  {
    name: "routes.connectInto",
    summary: "Connects open ends (fixture connectors, pump discharges, run ends) into a run or the nearest one, with the system's fittings and slope. For non-gravity runs (ducts and pressure pipes) positioned below or above a level trunk, automatically taps the trunk's bottom or top face instead of jogging out to the side. Pass `pumped: true` for pressurized/lifted discharge on gravity systems (`flow.pumped: true`, skips gravity slope pitching/checks; auto-detected when starting from a pump discharge connector or continuing a pumped run).",
    signature: "connectInto(ctx: ScriptContext, spec: { from: readonly { elementId: string; port: string }[]; into: string; id?: string; pumped?: boolean }): string",
    example: route(`    routes.connectInto(ctx, { from: [{ elementId: "wc-1", port: "waste" }, { elementId: "lav-1", port: "waste" }], into: "nearest" });`),
    topics: ["connect fixtures", "drain", "into", "auto connect", "many fixtures", "bottom tap", "top tap", "rooftop duct", "pumped", "force main", "sump pump", "lifted discharge"],
  },
  {
    name: "routes.legalAngles",
    summary: "Returns the legal plan headings and discrete elbow turn angles (`allowsAnyAngle`, `turnAnglesDeg`, `planStepsDeg`, `headingsDeg`, `maxTurnDeg`) for any pipe, duct, or conduit run. A level pipe leg drawn off those headings can get a suggested plan offset, with an available elbow and approximate segment lengths. Check the revised whole route before applying.",
    signature: "legalAngles(spec: RunAngleConstraintsInput): LegalRunAngles",
    example: route(`    const legal = routes.legalAngles({ domain: "pipe", systemKind: "domestic_cold_water", size: routes.pipe(units.in(2), "copper") });\n    ctx.report("legal", legal);`),
    topics: ["route angles", "elbow angles", "snap", "legal angles", "piping", "duct", "conduit"],
  },
  {
    name: "routes.planLRoute",
    summary: "Computes a clean in-plane orthogonal route (1 straight leg, 2-leg L-bend, or 3-leg Z-jog) between two plan points, optionally honoring connector exit/entry directions.",
    signature: "planLRoute(from: { x: Measure; y: Measure }, to: { x: Measure; y: Measure }, opts?: { startDir?: { x: number; y: number }; endDir?: { x: number; y: number }; workFrameDeg?: number; minLeg?: Measure }): readonly { x: Measure; y: Measure }[] | null",
    example: route(`    const legs = routes.planLRoute({ x: units.ft(0), y: units.ft(0) }, { x: units.ft(12), y: units.ft(8) }, { startDir: { x: 1, y: 0 } });\n    ctx.report("legs", legs);`),
    topics: ["orthogonal route", "L-route", "elbow", "connector", "routing"],
  },
  {
    name: "routes.setSystemGraphics",
    summary: "Overrides a system's colour, line pattern, line weight, or repeating inline service code (\"CW\", \"SAN\", \"G\"; \"\" hides the code, null resets to default).",
    signature: "setSystemGraphics(ctx: ScriptContext, systemId: string, changes: { colour?: string | null; pattern?: SystemLinePattern | null; weight?: SystemLineWeight | null; lineCode?: string | null }): void",
    example: route(`    routes.along(ctx, { level: "L1", domain: "pipe", size: routes.pipe(units.in(4), "pvc"), system: { id: "san-1", kind: "sanitary" }, height: units.ft(-1), points: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(40), y: units.ft(0) }] });\n    routes.setSystemGraphics(ctx, "san-1", { pattern: "solid", weight: "medium", lineCode: "SAN" });`),
    topics: ["system graphics", "line pattern", "line weight", "line code", "schematic", "colour", "piping style"],
  },
  {
    name: "routes.reachableFrom",
    summary: "Every part, segment and fitting reachable from `seeds`, and the segments and fittings (of `system`, when given) none of them reaches. Walks part.links, run_fitting.ports[].link, run_fitting.host and run_segment.links/branches both ways, so equipment joined through a fitting port counts as connected. Reads part, run_segment, run_fitting (and mep_system to name a system).",
    signature: "reachableFrom(ctx: ScriptContext, options: ReachableFromOptions): RunReachability",
    topics: ["reachability", "connectivity", "orphan", "disconnected", "fitting port", "run graph", "routes"],
    example: `import { defineScript, routes } from "@permitzip/bim-script";
export default defineScript({
  kind: "layout",
  reads: { kinds: ["part", "run_segment", "run_fitting", "mep_system"] },
  parameters: {},
  run(ctx) {
    const seeds = ctx.model.ofKind("part").map((p) => p.id);
    const r = routes.reachableFrom(ctx, { seeds });
    ctx.report("Reachability", { reached: r.reachable.length, unreachable: r.unreachable });
  },
});
`,
  },
  {
    name: "parts.previewTypeReload",
    summary: "Review one explicitly selected instance before replacing its current project part type with a supplied native library definition. Reports changed defaults, which stored instance overrides still apply, resolved connector changes and known route/service references. Unread or unconfirmed links are marked and the native connected-run refusal is shown when known. This is selected-instance evidence, not a whole-model save verdict, and stages nothing.",
    signature: "previewTypeReload(ctx: ScriptContext, spec: PartTypeReloadSpec): PartReloadImpact",
    example: layout(`    const level = building.level(ctx, { name: "Level 1", elevation: units.mm(0) });
    const make = (setting: number, length: number) => {
      const b = parts.part("Review demo box", { type: "Standard", category: "generic" });
      b.instanceParam("setting", { label: "Setting", kind: "number", default: setting });
      b.box({ length: units.mm(length), width: units.mm(400), height: units.mm(400) });
      b.connector("front", { id: "in", label: "Inlet", domain: "duct", systemKind: "supply_air", shape: "round", diameter: units.mm(200) });
      return b.build();
    };
    const typeId = "demo.reload.box";
    ctx.edit({ type: "save_part_types", types: [{ typeId, definition: make(10, 800) }] });
    const part = equipment.place(ctx, { level, type: typeId, at: { x: units.mm(0), y: units.mm(0) }, values: { setting: 15 } });
    ctx.report("Review one instance before a library reload", parts.previewTypeReload(ctx, { typeId, partId: part.id, replacement: make(20, 1000) }));`, '{ levels: true, kinds: ["part", "part_type"] }'),
    topics: ["part library", "reload", "new definition", "instance override", "connector", "preview"],
  },
  {
    name: "acoustics.panel",
    summary: "Build a rectangular wall absorber, reflector or ceiling cloud for save_part_types. Use a wall face or a mounting plane at the backing. Set ac_gap in mm and ac_backing on each placement. Report bands are absorption coefficients at 125, 250, 500, 1000, 2000 and 4000 Hz, with null for unknowns.",
    signature: "panel(spec: AcousticPanelSpec): PartTypeDefinition",
    example: KIT_EXAMPLE_SOURCES["acoustic-treatment"]!,
    topics: ["acoustic treatment", "panel", "absorber", "reflector", "ceiling cloud", "air gap", "acoustic-treatment"],
  },
  {
    name: "acoustics.schedule",
    summary: "Create a native model-wide treatment schedule with editable backing and air gap. Source match only checks the declared configuration. Missing or conflicting evidence reads Not proven.",
    signature: "schedule(ctx: ScriptContext, id: string, name?: string): string",
    example: KIT_EXAMPLE_SOURCES["acoustic-treatment"]!,
    topics: ["acoustic treatment", "absorption", "panel schedule", "mounting"],
  },
  {
    name: "acoustics.takeoff",
    summary: "Read selected panel IDs once each. Return a cut list by type, nominal single-face area, mount IDs, reports and applicability. No room prediction, isolation or noise rating.",
    signature: "takeoff(ctx: ScriptContext, ids: readonly string[]): AcousticTakeoff",
    example: KIT_EXAMPLE_SOURCES["acoustic-treatment"]!,
    topics: ["acoustics", "acoustic treatment", "absorption", "cut list", "BOM", "takeoff"],
  },
  {
    name: "parts.part",
    summary: "Build a part with optional sizes, plan graphics and an assembly of components. Define internal ports, section links, a schematic, performance curves and an operating schedule in assembly. See the equipment-assembly example. Start one size of a custom part (equipment, a fixture, a device): declare optional `hosting` (`\"wall_face\"` snaps flush onto walls and auto-rotates, `\"ceiling\"`, `\"floor\"`, `\"free\"`), add bodies, connectors and annotative plan symbols, then build(). The runnable `inverse-trig-part-formulas` example reads formula results in degrees: atan2 45°/135°, asin 30°, acos 60°, atan 45°.",
    signature: "part(name: string, start: { type: string; category: PartCategory; typeMark?: string; description?: string; hosting?: \"free\" | \"wall_face\" | \"ceiling\" | \"floor\"; tagFields?: string[]; sizes?: {name: string; values: Record<string, number | string | boolean>}[]; planDisplay?: \"model\" | \"symbol\" | \"both\"; visualAsset?: PartTypeDefinition[\"visualAsset\"]; assembly?: Pick<PartTypeDefinition, \"sections\" | \"sectionLinks\" | \"schematic\" | \"curves\" | \"scheduleKey\"> }): PartBuilder",
    example: part(`${BOX}\n    ctx.parts.define("acme.box.24", b.build());`),
    topics: ["component", "assembly", "internal port", "section links", "equipment-assembly", "performance curve", "schedule", "sizes", "custom part", "equipment", "rooftop unit", "rtu", "water heater", "panel", "family", "wall_face", "hosting", "formula", "inverse trig", "asin", "acos", "atan", "atan2", "degrees", "atan2 quadrants", "inverse-trig-part-formulas"],
  },
  {
    name: "PartBuilder.mechanism",
    summary: "Groups named solid features into rigid bodies and gives them fixed, revolute or prismatic joints. Unassigned features belong to ground. Closures can check or solve the stated constraints. Axis and closure coordinates are drawn coordinates in millimetres, and turns are in degrees.",
    signature: "mechanism(spec: Mechanism): PartBuilder",
    example: part(`${FOLDING_DOOR}\n    ctx.parts.define("example.folding-door", b.build());`),
    topics: ["folding door", "rigid body", "joint", "closure", "slider", "mechanism"],
  },
  {
    name: "PartBuilder.position",
    summary: "Names a parked pose with instance parameter values, or a travel with an instance parameter and its sweep range. Optional envelopes follow the named position. The kernel checks whether the part can reach the named pose and follow the travel.",
    signature: 'position(spec: Omit<PartPosition, "envelopes"> & { envelopes?: PartPosition["envelopes"] }): PartBuilder',
    example: part(`${FOLDING_POSITIONS}\n    ctx.parts.define("example.folding-door", b.build());`),
    topics: ["named position", "folding door", "travel", "sweep", "parked pose"],
  },
  {
    name: "PartBuilder.planSymbol",
    summary: "Adds 2D plan symbol primitives (`circle`, `rect`, `line`, `arc`, `polyline`, `text`) with `units: \"paper\"` (pure annotative symbols like receptacles/switches), `units: \"model\"` (true 1:1 scale like 2×4 fixtures/equipment, with proportional text `heightMm / viewScale`), `minPaperMm` (hybrid floor that uniformly scales geometry + embedded text together on small-scale 1/8\" plans), `detailLevels`, `fill: \"mask\" | \"solid\"`, conditional `when` rules, `mask: true` text wipeouts, `orientation: \"upright\" | \"with_part\"` on `text` (so glyphs like wall-switch symbols can rotate with the element), and `upright` / `uprightOffset` wall-safe subscripts/superscripts. `polyline` defaults `closed` to `false` when omitted; `rect` also accepts `{ min: [x1, y1], max: [x2, y2] }` as a shorthand for `center` + `size`.",
    signature: "planSymbol(primitives: readonly PlanSymbolPrimitive[]): PartBuilder",
    example: part(`    const b = parts.part("Wall Sensor", { type: "24V", category: "electrical_device", hosting: "wall_face" });\n    b.box({ length: units.in(3), width: units.in(1), height: units.in(4.5) });\n    b.planSymbol([{ kind: "line", from: [0, 0], to: [0, 1.4], pen: "medium", units: "paper" }, { kind: "circle", center: [0, 2.8], radius: 1.4, fill: "mask", pen: "medium", units: "paper" }, { kind: "text", at: [0, 2.8], text: "WS", heightMm: 1.5, mask: true, units: "paper" }]);\n    ctx.parts.define("acme.wall_sensor.24v", b.build());`),
    topics: ["plan symbol", "annotative", "paper units", "minPaperMm", "conditional symbol", "when", "mask", "circle", "wall_face", "orientation", "with_part", "rotate text"],
  },
  {
    name: "parts.setPlanSymbol",
    summary: "Updates the 2D plan symbol (`definition.symbol`, plus optional `planDisplay: \"symbol\" | \"model\" | \"both\"`) on an existing `part_type` in the model (by type id, family/type name, or placed part id/mark) without losing 3D geometry, connectors, or placed instances. Automatically updates every floor plan AND every Live Legend on every sheet.",
    signature: "setPlanSymbol(ctx: ScriptContext, partTypeRef: string, primitives: readonly PlanSymbolPrimitive[], opts?: { planDisplay?: \"symbol\" | \"model\" | \"both\" }): { typeId: string }",
    example: layout(`    const range = equipment.place(ctx, { level: "L1", type: "builtin:plumbing-gas-range@1", at: { x: units.ft(10), y: units.ft(6) }, mark: "GR-1" });\n    parts.setPlanSymbol(ctx, range.id, [\n      { kind: "rect", center: [0, 0], size: [{ param: "width" }, { param: "depth" }], fill: "mask", pen: "medium", minPaperMm: 5.5 },\n      { kind: "circle", center: [0, 0], radius: 95, pen: "thin" },\n      { kind: "text", at: [0, 0], text: "GR", heightMm: 105, anchor: "middle", upright: true, mask: true, pen: "thin" },\n    ]);`),
    topics: ["plan symbol", "symbol", "legend", "annotative", "minPaperMm", "paper units", "update symbol", "icon", "gas meter", "scale"],
  },
  {
    name: "parts.faces",
    summary: "The faces a connector can go on: top, bottom, front, back, left, right.",
    signature: "faces: readonly (\"top\" | \"bottom\" | \"front\" | \"back\" | \"left\" | \"right\")[]",
    example: part(`${BOX}\n    for (const face of parts.faces) if (face === "top") b.connector(face, { id: "out", label: "Outlet", domain: "duct", systemKind: "supply_air", shape: "round", diameter: units.in(10), endType: "mechanical.slip" });\n    ctx.parts.define("acme.box.24", b.build());`),
    topics: ["face", "connector", "side"],
  },
  {
    name: "PartBuilder.param",
    summary: "Declare a type parameter. Use a value or a numeric formula with a kind. Lengths and their limits are in millimetres, angles in degrees. Use the returned dimension on a body, connector or clearance.",
    signature: "param(name: string, spec: { label: string; unit?: string; min?: number; max?: number; choices?: readonly string[]; required?: boolean; maxLength?: number } & ({ value: Measure | number | string | boolean; kind?: \"length\" | \"angle\" | \"number\" | \"material\" | \"text\" | \"choice\" | \"boolean\" } | { formula: string; kind: \"length\" | \"number\" | \"angle\" })): Dim",
    example: part(`    const b = parts.part("Box", { type: "24", category: "generic" });\n    const w = b.param("width", { label: "Width", value: v.width });\n    b.box({ length: w, width: units.in(12), height: units.in(12) });\n    ctx.parts.define("acme.box.24", b.build());`),
    topics: ["parameter", "size", "formula", "type parameter"],
  },
  {
    name: "PartBuilder.box",
    summary: "A box standing on the base. The first body is the part's envelope: connectors go on its faces.",
    signature: "box(size: { length: Length; width: Length; height: Length }, at?: { x?: Length; y?: Length; base?: Length } & BodyOptions): PartBuilder",
    example: part(`${BOX}\n    b.box({ length: units.in(6), width: units.in(6), height: units.in(4) }, { base: units.in(12) });\n    ctx.parts.define("acme.box.24", b.build());`),
    topics: ["box", "casing", "cabinet", "rooftop unit", "panel", "body"],
  },
  {
    name: "PartBuilder.cylinder",
    summary: "A cylinder along x, y or z (default \"z\", standing on the base): a tank, a water heater, a fan. Accepts `length` or `height`, and either `base` (bottom elevation) or `z` (center elevation).",
    signature: "cylinder(spec: { diameter: Length; length?: Length; height?: Length; axis?: \"x\" | \"y\" | \"z\" }, at?: { x?: Length; y?: Length; z?: Length; base?: Length } & BodyOptions): PartBuilder",
    example: part(`    const b = parts.part("Water heater", { type: "50 gal", category: "plumbing_fixture" });\n    b.cylinder({ diameter: units.in(22), length: units.in(60), axis: "z" }, { base: units.in(0) });\n    b.connector("top", { id: "cw", label: "Cold water", domain: "pipe", systemKind: "domestic_cold_water", shape: "round", diameter: units.in(0.75), offset: [units.in(-4), units.in(0)], endType: "plumbing_gas.sweat" });\n    ctx.parts.define("acme.wh.50", b.build());`),
    topics: ["cylinder", "tank", "water heater", "fan", "round body", "base"],
  },
  {
    name: "PartBuilder.transition",
    summary: "A taper along x between two rectangular openings: width and height both change (fromHeight / toHeight), and offset moves the outlet. A loft underneath.",
    signature: "transition(spec: { length: Length; fromWidth: Length; toWidth: Length; height?: Length; fromHeight?: Length; toHeight?: Length; offset?: [Length, Length] } & BodyOptions): PartBuilder",
    example: part(`    const b = parts.part("Transition", { type: "24x16-12x8", category: "duct_accessory" });\n    b.transition({ length: units.in(18), fromWidth: v.width, toWidth: units.in(12), fromHeight: units.in(16), toHeight: units.in(8) });\n    b.connector("back", { id: "in", label: "Inlet", domain: "duct", systemKind: "supply_air", shape: "rect", width: v.width, height: units.in(16), endType: "mechanical.slip" });\n    ctx.parts.define("acme.tr.24x16", b.build());`),
    topics: ["transition", "reducer", "taper", "offset transition"],
  },
  {
    name: "PartBuilder.connector",
    summary:
      'A connector on a face, pointing out of it: duct, pipe, gas or electrical, with its registered `systemKind` (e.g. `"supply_air"`, `"domestic_cold_water"`, `"natural_gas"`, `"compressed_air"`, `"vacuum"`, `"process_water"`, `"power"`, `"other"` — inspect live via `parts.systemKinds(domain?)` or `bim_script_reference({ topic: "Connector system kinds" })`), size, explicit network `role` (`"source" | "load" | "passthrough"` — e.g. `"source"` on discharge, `"load"` on equipment water/power inlets, `"passthrough"` on inline devices), optional `openAsDesigned: true` for ports intentionally open to atmosphere/space, and `endType` (use exact add-on IDs for duct and pipe — e.g. `"mechanical.slip"`, `"mechanical.flanged"`, `"plumbing_gas.sweat"`, `"plumbing_gas.threaded"`, `"plumbing_gas.flare"`, `"mechanical.brazed"`; full live list via `bim_script_reference({ topic: "Connector end types" })`; omit `endType` for electrical `shape: "none"`). Use `widthAxis` to set a rectangular opening’s roll, `intake` for an outdoor air hood, louver or screen, and `values` for connector parameters. For power, `flow` is VA, `voltage` and `motorHp` can be parameters, and `loadClass` and `continuous` describe demand. Faces are the first body\'s (envelope) or, with of "body", the box around everything built. Use `voltage: [208, 230]` for a dual-rated unit. A 120/208 V or 120/240 V supply selects the operating voltage for current calculations. The schedule keeps the full 208/230 V nameplate. See `dual-rated-voltage`.',
    signature: "connector(face: Face, c: ConnectorOnFace, of?: \"envelope\" | \"body\"): PartBuilder",
    example: part(`${BOX}\n    b.connector("top", { id: "supply", label: "Supply", domain: "duct", systemKind: "supply_air", shape: "rect", width: units.in(12), height: units.in(8), role: "source", endType: "mechanical.slip" });\n    b.connector("front", { id: "cw", label: "Cold water", domain: "pipe", systemKind: "domestic_cold_water", shape: "round", diameter: units.in(0.75), role: "load", endType: "plumbing_gas.sweat" });\n    b.connector("back", { id: "air", label: "Compressed air", domain: "pipe", systemKind: "compressed_air", shape: "round", diameter: units.in(0.75), role: "passthrough", endType: "plumbing_gas.threaded" });\n    b.connector("left", { id: "power", label: "Power", domain: "electrical", systemKind: "power", shape: "none", voltage: [208, 230], poles: 3, loadClass: "motor", continuous: true, motorHp: 2, role: "load" });\n    ctx.parts.define("acme.box.24", b.build());`),
    topics: ["connector", "connector role", "role", "source", "load", "passthrough", "openAsDesigned", "open_as_designed", "systemKind", "system kind", "compressed_air", "vacuum", "process_water", "endType", "end type", "duct connection", "duct connector", "pipe connection", "pipe connector", "gas", "refrigerant", "flare", "brazed", "electrical connection", "power", "power connector", "continuous load", "motorHp", "loadClass", "connector values", "voltage", "dual-rated", "dual rated", "208/230", "208-230", "rated voltages"],
  },
  {
    name: "PartBuilder.build",
    summary: "The part-type definition, checked with the kernel's schema and part rules (a problem fails here, in the kernel's words).",
    signature: "build(): PartTypeDefinition",
    example: part(`${BOX}\n    ctx.parts.define("acme.box.24", b.build());`),
    topics: ["build", "finish part"],
  },
  {
    name: "PartBuilder.check",
    summary: "`build` plus the kernel's connector placement warnings (a part with warnings still saves).",
    signature: "check(): { definition: PartTypeDefinition; warnings: readonly string[] }",
    example: part(`${BOX}\n    const checked = b.check();\n    ctx.parts.define("acme.box.24", checked.definition);`),
    topics: ["check", "warnings"],
  },
  {
    name: "parts.rect",
    summary: "A rectangle profile (width along the view's first axis, height along its second), centred unless center moves it; corners filleted or chamfered.",
    signature: "rect(width: Length, height: Length, opts?: { center?: [Length, Length]; fillet?: Length; chamfer?: Length }): Profile",
    example: part(`    const b = parts.part("Cabinet", { type: "24", category: "generic" });\n    b.extrude(parts.rect(v.width, units.in(18), { fillet: units.in(1) }), { to: units.in(30) });\n    ctx.parts.define("acme.cab.24", b.build());`),
    topics: ["profile", "rectangle", "rounded corners", "fillet", "chamfer"],
  },
  {
    name: "parts.circle",
    summary: "A circle profile of a diameter, centred unless center moves it.",
    signature: "circle(diameter: Length, opts?: { center?: [Length, Length] }): Profile",
    example: part(`    const b = parts.part("Tank", { type: "24", category: "plumbing_fixture" });\n    b.extrude(parts.circle(v.width), { to: units.in(48) });\n    ctx.parts.define("acme.tank.24", b.build());`),
    topics: ["profile", "circle", "round", "tank"],
  },
  {
    name: "parts.polygon",
    summary: "Any closed polygon profile of fixed corners (wound either way); corners filleted or chamfered. Use for curbs, hoods, brackets, odd housings.",
    signature: "polygon(points: [Length, Length][], opts?: { fillet?: Length; chamfer?: Length }): Profile",
    example: part(`    const b = parts.part("Hood", { type: "48", category: "mechanical_equipment" });\n    b.extrude(parts.polygon([[units.in(0), units.in(0)], [units.in(48), units.in(0)], [units.in(48), units.in(24)], [units.in(12), units.in(36)], [units.in(0), units.in(36)]], { chamfer: units.in(2) }), { on: "side", from: units.in(-12), to: units.in(12) });\n    ctx.parts.define("acme.hood.48", b.build());`),
    topics: ["profile", "polygon", "outline", "custom shape", "hood"],
  },
  {
    name: "parts.pieceAlong",
    summary: "One solid of a simple part type pushed from one point to another in the part's own frame, with its section across the push (centred on the line): a level or sloped rail, a raked baluster, a post. Pushed straight up it is an upright extrusion; any other way an oriented_extrusion (section x level and square across the push, y the rest of the frame). Put several in one part type's geometry (up to 64): 3D, sections, clash, mesh and IFC export read each where it is. An IFC railing drawn as separate solids comes in as these.",
    signature: "pieceAlong(from: { x: Length; y: Length; z: Length }, to: { x: Length; y: Length; z: Length }, section: [Length, Length][], opts?: { material?: string }): PiecePrimitive",
    example: layout(`    const sq: [number, number][] = [[-25, -25], [25, -25], [25, 25], [-25, 25]];\n    const rail = parts.pieceAlong({ x: units.mm(0), y: units.mm(0), z: units.mm(1000) }, { x: units.mm(3000), y: units.mm(0), z: units.mm(2732) }, sq);\n    const post = parts.pieceAlong({ x: units.mm(0), y: units.mm(0), z: units.mm(0) }, { x: units.mm(0), y: units.mm(0), z: units.mm(1000) }, sq);\n    ctx.report("pieces", [post.kind, rail.kind]);`),
    topics: ["railing", "rail", "sloped rail", "baluster", "post", "pieces", "several solids", "oriented_extrusion", "pushed along", "direction", "part geometry"],
  },
  {
    name: "parts.views",
    summary: "The views a profile is drawn in: plan (x right, y up; bodies go up), front (y right, z up; bodies go toward the front, +x), side (x right, z up; bodies go left, +y).",
    signature: "views: readonly (\"plan\" | \"front\" | \"side\")[]",
    example: part(`    const b = parts.part("Plate", { type: "24", category: "generic" });\n    for (const view of parts.views) if (view === "front") b.extrude(parts.rect(v.width, units.in(12)), { on: view, to: units.in(0.5) });\n    ctx.parts.define("acme.plate.24", b.build());`),
    topics: ["view", "plane", "orientation", "which way"],
  },
  {
    name: "PartBuilder.extrude",
    summary: "Push a profile (any outline, with holes) straight out of its view between from and to; cut: true removes material instead.",
    signature: "extrude(profile: Profile, spec: { on?: View; at?: Length; from?: Length; to: Length } & BodyOptions): PartBuilder",
    example: part(`    const b = parts.part("Curb", { type: "24", category: "generic" });\n    b.extrude(parts.rect(v.width, units.in(48)).hole(parts.rect(units.in(20), units.in(44))), { to: units.in(14), material: "Galvanized steel" });\n    ctx.parts.define("acme.curb.24", b.build());`),
    topics: ["extrude", "profile", "hole", "curb", "casing", "body"],
  },
  {
    name: "PartBuilder.cut",
    summary: "Remove material with a profile pushed out of its view: openings, recesses, holes through a casing.",
    signature: "cut(profile: Profile, spec: { on?: View; at?: Length; from?: Length; to: Length } & BodyOptions): PartBuilder",
    example: part(`${BOX}\n    b.cut(parts.rect(units.in(10), units.in(8), { center: [units.in(0), units.in(6)] }), { on: "front", from: units.in(0), to: units.in(20) });\n    ctx.parts.define("acme.box.24", b.build());`),
    topics: ["cut", "opening", "hole", "recess", "subtract", "boolean"],
  },
  {
    name: "PartBuilder.revolve",
    summary: "Turn a profile about a line drawn in the same view (default 360 degrees): bells, domes, nozzles, round tanks with heads.",
    signature: "revolve(profile: Profile, spec: { on?: View; at?: Length; axis: [[Length, Length], [Length, Length]]; angle?: number; startAngle?: number } & BodyOptions): PartBuilder",
    example: part(`    const b = parts.part("Bell", { type: "12", category: "generic" });\n    b.revolve(parts.polygon([[units.in(4), units.in(0)], [units.in(6), units.in(0)], [units.in(4.5), units.in(8)], [units.in(4), units.in(8)]]), { on: "front", axis: [[units.in(0), units.in(0)], [units.in(0), units.in(1)]] });\n    ctx.parts.define("acme.bell.12", b.build());`),
    topics: ["revolve", "turn", "lathe", "round body", "dome", "nozzle"],
  },
  {
    name: "PartBuilder.sweep",
    summary: "Carry a profile along straights and bends drawn in a view: elbows, offsets, coil returns, handrails. The profile is drawn across the path where it starts.",
    signature: "sweep(profile: Profile, path: SweepPath, opts?: BodyOptions): PartBuilder",
    example: part(`    const b = parts.part("Elbow", { type: "10 in 90", category: "duct_accessory" });\n    b.sweep(parts.circle(units.in(10)), { on: "plan", at: units.in(12), start: [units.in(0), units.in(0)], heading: "right", segments: [{ straight: units.in(4) }, { bend: { radius: units.in(15), angle: 90, turn: "left" } }, { straight: units.in(4) }] });\n    ctx.parts.define("acme.elbow.10", b.build());`),
    topics: ["sweep", "elbow", "bend", "offset", "fitting", "path"],
  },
  {
    name: "PartBuilder.loft",
    summary: "A solid through two or more sections, each a profile on its own plane: square-to-round transitions, hoods, cones, wye legs.",
    signature: "loft(sections: { profile: Profile; on?: View; at: Length }[], opts?: BodyOptions): PartBuilder",
    example: part(`    const b = parts.part("Square to round", { type: "24-16", category: "duct_accessory" });\n    b.loft([{ profile: parts.rect(v.width, v.width), at: units.in(0) }, { profile: parts.circle(units.in(16)), at: units.in(18) }]);\n    ctx.parts.define("acme.s2r.24", b.build());`),
    topics: ["loft", "square to round", "transition", "taper", "wye", "cone"],
  },
  {
    name: "PartBuilder.pattern",
    summary: "Repeat earlier bodies (by id, or \"last\") in a line or around an axis: coil fins, louvre blades, bolt circles, breaker rows.",
    signature: "pattern(ids: string[] | \"last\", spec: { along: \"x\" | \"y\" | \"z\"; count: number; spacing: Length } | { around: \"x\" | \"y\" | \"z\"; count: number; angle?: number; center?: [Length, Length, Length] }, opts?: { id?: string }): PartBuilder",
    example: part(`${BOX}\n    b.extrude(parts.rect(units.in(0.5), units.in(12)), { from: units.in(12), to: units.in(13), id: "blade" });\n    b.pattern(["blade"], { along: "x", count: 6, spacing: units.in(3) });\n    ctx.parts.define("acme.box.24", b.build());`),
    topics: ["pattern", "repeat", "array", "louvre", "fins", "bolt circle"],
  },
  {
    name: "PartBuilder.mirror",
    summary: "A mirrored copy of earlier bodies across the plane square to an axis (at along it; default the centre).",
    signature: "mirror(ids: string[] | \"last\", spec: { across: \"x\" | \"y\" | \"z\"; at?: Length }, opts?: { id?: string }): PartBuilder",
    example: part(`${BOX}\n    b.extrude(parts.rect(units.in(2), units.in(2), { center: [units.in(8), units.in(4)] }), { from: units.in(12), to: units.in(14), id: "foot" });\n    b.mirror(["foot"], { across: "y" });\n    ctx.parts.define("acme.box.24", b.build());`),
    topics: ["mirror", "symmetric", "copy", "opposite side"],
  },
  {
    name: "PartBuilder.importBody",
    summary: "A body from a vendor's glTF or OBJ library file, pinned by its content hash (read sanitized and size-capped by the host); at places its origin, turn turns it about z.",
    signature: "importBody(body: ImportedBodyRef, at?: { x?: Length; y?: Length; z?: Length; turn?: number }, opts?: BodyOptions): PartBuilder",
    example: part(`    const b = parts.part("Vendor fan", { type: "24", category: "mechanical_equipment" });\n    b.box({ length: v.width, width: v.width, height: units.in(2) });\n    b.importBody({ fileId: "library-file-1", format: "gltf", contentHash: "sha256:demo", mmPerUnit: 1000, upAxis: "y" }, { z: units.in(2) });\n    ctx.parts.define("acme.fan.24", b.build());`),
    topics: ["import", "gltf", "obj", "vendor model", "manufacturer model", "3d file"],
  },
  {
    name: "PartBuilder.symbol",
    summary: "Plan symbol drawn instead of the solid at chosen detail levels: shapes, lines, texts, optional paper-space scaling (`units: \"paper\"`), minimum plotted paper floor (`minPaperMm` on model-size symbols so true-scale equipment stays legible when zoomed out), opaque white mask (`mask: true`), solid black fill (`filled: true`), and pen weight. Levels without a symbol fall back to the solid seen from above.",
    signature: "symbol(levels: DetailLevel | DetailLevel[], draw: { shapes?: Profile[]; lines?: [[Length, Length], [Length, Length]][]; texts?: { at: [Length, Length]; text: string; heightMm?: number; anchor?: \"start\" | \"middle\" | \"end\" }[]; units?: \"model\" | \"paper\"; minPaperMm?: number; pen?: \"thin\" | \"medium\" | \"wide\" | \"heavy\"; filled?: boolean; mask?: boolean }, view?: \"plan\" | \"below\"): PartBuilder",
    example: part(`${BOX}\n    b.symbol(["coarse", "medium"], { units: "paper", mask: true, shapes: [parts.circle(units.mm(3.2))], lines: [[[units.mm(-0.65), units.mm(-2.5)], [units.mm(-0.65), units.mm(1.45)]], [[units.mm(0.65), units.mm(-2.5)], [units.mm(0.65), units.mm(1.45)]]], texts: [{ at: [units.mm(2.2), units.mm(1.7)], text: "WP", heightMm: 1.7, anchor: "start" }] });\n    b.symbol("fine", { units: "model", minPaperMm: 4, mask: true, shapes: [parts.rect(units.in(24), units.in(24))] });\n    ctx.parts.define("acme.wp_receptacle", b.build());`),
    topics: ["symbol", "plan symbol", "custom symbol", "paper scale", "annotative", "minPaperMm", "minimum paper height", "mask", "fill", "detail level", "coarse", "fine", "drafting"],
  },
  {
    name: "PartBuilder.symbolRef",
    summary: "Attach a registered plan symbol from SYMBOL_POINT (e.g. electrical.plan_duplex, electrical.plan_gfci, electrical.plan_switch, electrical.plan_occ_sensor, electrical.plan_downlight_em) at chosen detail levels.",
    signature: "symbolRef(levels: DetailLevel | DetailLevel[], symbolId: string, view?: \"plan\" | \"below\"): PartBuilder",
    example: part(`${BOX}\n    b.symbolRef(["coarse", "medium", "fine"], "electrical.plan_gfci");\n    ctx.parts.define("acme.gfci_custom", b.build());`),
    topics: ["symbol", "symbolRef", "electrical symbol", "plan symbol", "receptacle", "switch", "detail level"],
  },
  {
    name: "PartBuilder.clearance",
    summary: "Keep space clear at one face. Width and height normally follow the face. A signed offset slides the zone. Limit upward zones at structure or a suspended ceiling, record a citation and choose whether to exclude all solids or only foreign systems. Purposes include service_access, combustible, economizer_access, working_space, keep_out, dedicated_space and mechanical.airflow (airflow with the mechanical add-on).",
    signature: "clearance(zone: { id: string; name: string; purpose: string; face: Face; depth: Length; width?: Length; height?: Length; offset?: Length; fromFloor?: boolean; excludes?: \"solid\" | \"foreign_systems\"; toStructure?: boolean; endsAtSuspendedCeiling?: boolean; cite?: string; basis?: { code: \"nec_110_26\"; edition: \"2020\" | \"2023\"; voltageToGround: number; condition: 1 | 2 | 3; depthMultiplier?: number } }): PartBuilder",
    example: part(`${BOX}\n    b.clearance({ id: "service", name: "Service", purpose: "service_access", face: "front", depth: units.in(36), width: v.width, offset: units.in(-2) });\n    ctx.parts.define("acme.box.24", b.build());`),
    topics: ["clearance", "service access", "working space", "keep clear", "airflow"],
  },
  {
    name: "PartBuilder.connectorAt",
    summary:
      'Place a connector at a local point (x forward, y left, z up). Set `facing` to a named face or a nonzero outward XYZ vector for an angled or curved surface. For rectangular ports, `widthAxis` sets roll and must be perpendicular to the facing. Vectors are normalized. Use `voltage`, `poles`, `loadClass`, `continuous`, and `motorHp` for power, `intake` for outdoor air and `values` for connector parameters. Accepts explicit network `role` (`"source" | "load" | "passthrough"`), optional `openAsDesigned: true` for ports intentionally open to atmosphere/space, and an exact add-on `endType` ID for duct and pipe connectors (see `bim_script_reference({ topic: "Connector end types" })`). Use `voltage: [208, 230]` for a dual-rated unit. A 120/208 V or 120/240 V supply selects the operating voltage for current calculations. The schedule keeps the full 208/230 V nameplate. See `dual-rated-voltage`.',
    signature: "connectorAt(c: ConnectorAtSpec): PartBuilder",
    example: part(`${BOX}\n    b.connectorAt({ id: "supply", label: "Supply air", domain: "duct", systemKind: "supply_air", shape: "rect", width: units.in(10), height: units.in(6), at: [units.in(0), units.in(0), units.in(12)], facing: [0, 0, 1], widthAxis: [1, 0, 0], role: "source", endType: "mechanical.flanged" });\n    b.connectorAt({ id: "drain", label: "Condensate drain", domain: "pipe", systemKind: "condensate", shape: "round", diameter: units.in(0.75), at: [units.in(12), units.in(-4), units.in(2)], facing: "front", role: "load", endType: "plumbing_gas.threaded" });\n    b.connectorAt({ id: "line", label: "Refrigerant suction", domain: "pipe", systemKind: "refrigerant", shape: "round", diameter: units.in(0.5), at: [units.in(12), units.in(4), units.in(2)], facing: "front", role: "passthrough", endType: "plumbing_gas.flare" });\n    ctx.parts.define("acme.box.24", b.build());`),
    topics: ["connector", "connector role", "role", "source", "load", "passthrough", "openAsDesigned", "open_as_designed", "endType", "end type", "pipe connector", "duct connector", "condensate", "drain connection", "refrigerant", "flare", "brazed", "exact position", "angled connector", "outward vector", "connector direction", "curved surface", "widthAxis", "width axis", "connector roll", "radial connector", "motor horsepower", "voltage", "dual-rated", "208/230"],
  },
  {
    name: "PartBuilder.instanceParam",
    summary: "Declare a value per placement. Supply an optional default or a numeric formula. Lengths and limits are in millimetres, angles in degrees. A required value can start blank with showDefaultAsBlank.",
    signature: "instanceParam(name: string, spec: { label: string; unit?: string; min?: number; max?: number; choices?: readonly string[]; required?: boolean; maxLength?: number; kind: \"length\" | \"angle\" | \"number\" | \"material\" | \"text\" | \"choice\" | \"boolean\"; default?: Measure | string | number | boolean; formula?: string; showDefaultAsBlank?: boolean }): PartBuilder",
    example: part(`${BOX}\n    b.instanceParam("panel_name", { label: "Panel name", kind: "text", default: "LP-1" });\n    ctx.parts.define("acme.box.24", b.build());`),
    topics: ["instance parameter", "per copy", "panel name", "property"],
  },
  {
    name: "PartBuilder.terminalParams",
    summary: "Give a drawn air terminal (a grille, register, diffuser, wall cap) the instance parameters the built-in terminals have: `airflow` (CFM, default from `{ airflow }`, 0 to 20,000) and `room` (text). Every duct connector without its own `flow` (and not open to outdoors by design) carries `airflow`, so a run connected to it carries the terminal's CFM, and tags show `mark` and `airflow` unless the part names its own `tagFields`. Without it, `equipment.place(..., values: { airflow })` on the saved part is refused, saying what the type takes and how to declare it.",
    signature: "terminalParams(opts?: { airflow?: number }): PartBuilder",
    example: KIT_EXAMPLE_SOURCES["air-terminals-and-wall-caps"] ?? "",
    topics: ["air terminal", "terminal parameters", "airflow parameter", "room", "cfm", "grille", "register", "diffuser", "custom air terminal", "has no parameter airflow", "tag airflow", "instance parameter"],
  },
  {
    name: "PartBuilder.preserveInstanceParams",
    summary: "Copies declared `instanceParams` from an existing `PartTypeDefinition` (or `part_type` element) when not already declared on this builder, so editing an existing part type keeps placed instance parameter values intact.",
    signature: "preserveInstanceParams(existing: Pick<PartTypeDefinition, \"instanceParams\"> | { readonly definition: Pick<PartTypeDefinition, \"instanceParams\"> }): PartBuilder",
    example: part(`    const prev = parts.part("Box", { type: "24", category: "generic" }).box({ length: v.width, width: units.in(12), height: units.in(12) }).instanceParam("tag_note", { label: "Tag note", kind: "text" }).build();\n    const b = parts.part("Box", { type: "24", category: "generic" }).box({ length: v.width, width: units.in(14), height: units.in(12) }).preserveInstanceParams(prev);\n    ctx.parts.define("acme.box.24", b.build());`),
    topics: ["instance parameter", "preserveInstanceParams", "update part type", "redefine part"],
  },
  {
    name: "PartBuilder.draft",
    summary: "The definition as built so far, unchecked.",
    signature: "draft(): PartTypeDefinition",
    example: part(`${BOX}\n    const draft = b.draft();\n    ctx.parts.define("acme.box.24", { ...draft, description: "A drafted box" });`),
    topics: ["draft"],
  },
  {
    name: "building.walls",
    summary:
      'Walls along the points, one per leg; `closed` joins the last point to the first. A fixed `height`, or a `top`: `{ level, offset }` (up to a level; `topLevel` / `topOffset` say the same), "structure above" (the underside of the slab or deck over it), "ceiling", "roof" (sloped under a pitched roof), or `{ to, offset }`. To attach the wall to a particular slab, use `top: { to: "structure above", elementId: slabId, offset }`. The height then follows it. `base`: "slab below" (the top of the floor under it) or `{ offset }` off the level. Returns the chain (element(1) is the first wall).',
    signature: "walls(ctx: ScriptContext, spec: ChainSpec): ChainHandle",
    example: layout(
      `${WALLS}\n    // Exterior walls on Level 1 that run up to Level 2 and follow it if its elevation changes.\n    building.walls(ctx, { level: "L1", points: [{ x: units.ft(0), y: units.ft(30) }, { x: units.ft(30), y: units.ft(30) }], thickness: units.in(8), topLevel: "L2" });\n    // A floor on Level 2, partitions run to its underside, and one 6 in under Level 2 standing on the slab below.\n    building.floor(ctx, { level: "L2", points: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(30), y: units.ft(0) }, { x: units.ft(30), y: units.ft(20) }, { x: units.ft(0), y: units.ft(20) }], thickness: units.in(8) });\n    building.walls(ctx, { level: "L1", points: [{ x: units.ft(10), y: units.ft(0) }, { x: units.ft(10), y: units.ft(20) }], thickness: units.in(5), top: "structure above" });\n    building.walls(ctx, { level: "L1", points: [{ x: units.ft(20), y: units.ft(0) }, { x: units.ft(20), y: units.ft(20) }], thickness: units.in(5), top: { level: "L2", offset: units.in(-6) }, base: "slab below" });`,
    ),
    topics: ["wall", "walls", "architecture", "room", "building outline", "wall top", "top level", "floor to floor", "tied to level", "top", "base", "wall height", "structure above", "underside of slab", "deck", "ceiling", "roof", "sloped roof", "top offset", "base offset", "attach top"],
  },
  {
    name: "building.wall",
    summary: "One wall from `from` to `to`; returns its id. `height`, `top` and `base` as for building.walls: a partition run to the ceiling, an exterior wall up to the structure above.",
    signature: "wall(ctx: ScriptContext, spec: WallSpec): string",
    example: layout(`    building.floor(ctx, { level: "L2", points: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(30), y: units.ft(0) }, { x: units.ft(30), y: units.ft(20) }, { x: units.ft(0), y: units.ft(20) }], thickness: units.in(8) });\n    building.wall(ctx, { level: "L1", from: { x: units.ft(5), y: units.ft(2) }, to: { x: units.ft(5), y: units.ft(18) }, thickness: units.in(5), top: { to: "structure above", offset: units.in(-1) } });`),
    topics: ["wall", "partition", "one wall", "top", "structure above", "ceiling", "roof"],
  },
  {
    name: "building.setWallTop",
    summary:
      'Move the tops of walls that already exist (one id or many): the same `top` building.walls takes. `{ level, offset }` runs each top up to a level (offset negative: below it) and follows it; "structure above" runs it to the underside of the slab or deck over it, "ceiling" or "roof" to theirs, sloped with a roof; `{ to, elementId, offset }` names one slab, ceiling or roof and an offset from its face. Each wall keeps its ends, base, thickness, type, values, doors and joins, and its height follows the new top. One `set_element_placement` per wall; the run is one undo step. Refused in words before anything changes: an id that is not a wall, a curved wall, a top that is not one of those, and (from the kernel) a top at or under the base or a surface that is not over the wall. Read the walls (`reads.kinds: ["wall"]`), and for a surface top the slabs, ceilings or roofs too. See the raise-walls-to-slab example.',
    signature: "setWallTop(ctx: ScriptContext, wallIds: string | readonly string[], top: WallTop): void",
    example: KIT_EXAMPLE_SOURCES["raise-walls-to-slab"] ?? "",
    topics: ["wall", "walls", "wall top", "existing wall", "change wall top", "top offset", "top constraint", "top level", "attach top", "structure above", "underside of slab", "slab above", "ceiling", "roof", "raise walls", "lower walls", "extend walls", "wall height", "gap above wall", "set_element_placement"],
    searchPhrases: [
      "raise walls to the slab above",
      "attach existing wall top to structure",
      "change wall top offset",
      "extend walls to the underside of the slab",
      "set the top of existing walls",
      "run existing walls up to the deck",
      "close the gap above partitions",
    ],
  },
  {
    name: "building.setWallBase",
    summary:
      'Move the bases of walls that already exist (one id or many): the same `base` building.walls takes. `{ offset }` stands each on its level raised by the offset (both ends; negative: below it); "slab below" stands it on the top of the floor under it, and `{ to: "slab below", offset }` that much above it. Each wall keeps its ends, top, thickness, type, values, doors and joins. A wall whose top follows a level or a surface keeps that top and changes height; a wall with a set height keeps its height, so its top moves with its base. Refused in words as building.setWallTop is. To change both, order the two calls so the wall keeps some height after each.',
    signature: "setWallBase(ctx: ScriptContext, wallIds: string | readonly string[], base: WallBase): void",
    example: layout(`    // Two walls on 4 in curbs: one runs up to Level 2, one is 9 ft tall.
    const tied = building.wall(ctx, { level: "L1", from: { x: units.ft(10), y: units.ft(2) }, to: { x: units.ft(10), y: units.ft(18) }, thickness: units.in(5), top: { level: "L2" } });
    const set = building.wall(ctx, { level: "L1", from: { x: units.ft(20), y: units.ft(2) }, to: { x: units.ft(20), y: units.ft(18) }, thickness: units.in(5), height: units.ft(9) });
    // The tied wall's top stays at Level 2 (it gets 4 in shorter); the 9 ft wall stays 9 ft, so its top rises 4 in.
    building.setWallBase(ctx, [tied, set], { offset: units.in(4) });`, '{ levels: true, kinds: ["wall"] }'),
    topics: ["wall", "walls", "wall base", "existing wall", "base offset", "slab below", "topping slab", "curb", "raise wall base", "set_element_placement"],
    searchPhrases: ["set the base of existing walls", "stand walls on the slab below", "change wall base offset"],
  },
  {
    name: "building.floor",
    summary: "A floor or structural deck slab with this outline (and optional stairwell/atrium `holes`, stored in its `placement.holes`: read its net area with `building.planArea`, one-way `spanDirectionDeg`, live-load `occupancy`, `classId`, and `material`); returns its id. A sloped floor (a parking ramp, a topping over sloped double tees) takes `slope: { directionDeg, pitch }`: it rises `pitch` (0.05 is 5%) toward `directionDeg` from its low edge, where `baseOffset` is measured; its thickness stays plumb.",
    signature: "floor(ctx: ScriptContext, spec: Omit<ChainSpec, \"closed\" | \"topLevel\" | \"topOffset\" | \"top\" | \"base\"> & { readonly holes?: readonly (readonly PlanPoint[])[]; readonly spanDirectionDeg?: number; readonly baseOffset?: Measure; readonly slope?: { readonly directionDeg: number; readonly pitch: number }; readonly classId?: string; readonly occupancy?: string; readonly mark?: string }): string",
    example: layout(`    building.floor(ctx, { level: "L2", points: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(30), y: units.ft(0) }, { x: units.ft(30), y: units.ft(20) }, { x: units.ft(0), y: units.ft(20) }], thickness: units.in(6), classId: "struct.floor_deck", spanDirectionDeg: 90, occupancy: "office_space", material: "architecture.concrete_slab" });\n    // A 5% parking ramp rising toward east from Level 1, 20 ft long: its top is 1 ft higher at the far end.\n    building.floor(ctx, { level: "L1", points: [{ x: units.ft(40), y: units.ft(0) }, { x: units.ft(60), y: units.ft(0) }, { x: units.ft(60), y: units.ft(20) }, { x: units.ft(40), y: units.ft(20) }], thickness: units.in(8), slope: { directionDeg: 0, pitch: 0.05 } });`),
    topics: ["floor", "slab", "roof deck", "floor deck", "span direction", "holes", "stairwell", "material", "structure", "sloped floor", "ramp", "parking ramp", "slope", "topping"],
  },
  {
    name: "building.readCampusFootprints",
    summary: "Read two to six explicitly selected, flat rectangular native slabs at a common datum. Returns a scoped synthetic handoff and never infers building ownership from a level name.",
    signature: "readCampusFootprints(ctx: ScriptContext, input: CampusFootprintReview): CampusFootprintReviewResult",
    example: KIT_EXAMPLE_SOURCES["campus-footprint-handoff"] ?? "",
    topics: ["campus", "building identity", "footprint", "synthetic handoff"],
  },
  {
    name: "building.scaffoldCampus",
    summary: "Review rectangular footprint slabs on separately named native levels in a synthetic target. Use target model ID and revision to stage. Include all slabs and levels and the generated campus-<buildingId>-l1 and campus-<buildingId>-slab IDs in reads. Repeating exact input keeps the live records unchanged.",
    signature: "scaffoldCampus(ctx: ScriptContext, input: CampusScaffold): CampusScaffoldResult",
    example: KIT_EXAMPLE_SOURCES["campus-footprint-handoff"] ?? "",
    topics: ["campus", "building identity", "footprint", "stable generation"],
  },
  {
    name: "building.readCampusDisciplineHandoff",
    summary: "Read named architecture, structure, equipment, zone and route plan anchors by native building footprint and level. Keeps outside or incomplete scope explicit. A matched thermal zone is not a simulation input.",
    signature: "readCampusDisciplineHandoff(ctx: ScriptContext, input: CampusDisciplineHandoff): CampusDisciplineHandoffResult",
    example: KIT_EXAMPLE_SOURCES["campus-discipline-handoff"] ?? "",
    topics: ["campus", "building identity", "zone handoff", "systems", "thermal basis"],
  },
  {
    name: "building.levelAreaCoverage",
    summary: "Review selected saved native levels, slabs and spaces. Unions same-level rectangular floor pieces after their own openings, reports room cover and overlaps, and distinguishes stacked area from shared plan projection. Requires readable native level datums.",
    signature: "levelAreaCoverage(ctx: ScriptContext, input: SavedLevelCoverageSpec): SavedLevelCoverage",
    example: KIT_EXAMPLE_SOURCES["level-area-coverage"] ?? "",
    topics: ["level area", "setback", "mezzanine", "basement", "slab openings", "plan projection", "overlapping slabs"],
  },
  {
    name: "building.floorRoomCoverage",
    summary: "Read-only plan evidence for one flat, axis-aligned rectangular slab without holes and 1 to 64 explicitly named rooms or spaces. Set reads.levels to true and add the slab and room IDs to reads.ids, or create the slab and rooms in the script. Only the supplied rooms count. Reports unclaimed and overlapping area inside the slab and up to 64 rectangles per result, without judging whether overlaps are intentional. Any unread, unsupported or open room leaves coverage not checked. For large reads, report the area totals separately from the sample rectangles.",
    signature: "floorRoomCoverage(ctx: ScriptContext, slabId: string, roomIds: readonly string[]): FloorRoomCoverage",
    example: layout(`    const level = building.level(ctx, { name: "Level 1", elevation: units.mm(0) });\n    const rect = (x0: number, x1: number) => [{ x: units.mm(x0), y: units.mm(0) }, { x: units.mm(x1), y: units.mm(0) }, { x: units.mm(x1), y: units.mm(2000) }, { x: units.mm(x0), y: units.mm(2000) }];\n    const floor = building.floor(ctx, { level, points: rect(0, 10000), thickness: units.mm(200) });\n    const a = building.room(ctx, { level, name: "Office", number: "101", outline: rect(0, 6000) });\n    const b = building.room(ctx, { level, name: "Library", number: "102", outline: rect(4000, 8000) });\n    const coverage = building.floorRoomCoverage(ctx, floor, [a, b]);\n    // The sample has 4 m² unclaimed and 4 m² claimed by both rooms.\n    ctx.report("Floor coverage for the supplied rooms", coverage);`),
    topics: ["room coverage", "unclaimed slab area", "room overlap", "plan check", "space coverage"],
  },
  {
    name: "building.roof",
    summary: "A flat, single-slope shed, two-slope gable, or four-slope hip roof (`architecture.roof`) with optional `form`, `slopeRise`, `slopeDirectionDeg`, `baseOffset`, and `material`; returns its id. Form, slope and base offset are read only when the roof is made: a later set_element_values on them is refused, so make the roof again to change them.",
    signature: "roof(ctx: ScriptContext, spec: Omit<ChainSpec, \"closed\" | \"topLevel\" | \"topOffset\" | \"top\" | \"base\"> & { readonly form?: \"flat\" | \"shed\" | \"gable\" | \"hip\"; readonly slopeRise?: number; readonly slopeDirectionDeg?: number; readonly baseOffset?: Measure }): string",
    example: layout(`    building.roof(ctx, { level: "L2", form: "gable", slopeRise: 0.5, slopeDirectionDeg: 90, points: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(30), y: units.ft(0) }, { x: units.ft(30), y: units.ft(20) }, { x: units.ft(0), y: units.ft(20) }], thickness: units.in(8), material: "architecture.asphalt_shingle" });`),
    topics: ["roof", "gable", "hip", "shed", "slope", "metal roof", "architecture", "material"],
  },
  {
    name: "building.rafterInsulation",
    summary: "Place insulation between two straight parallel beams, flush with their undersides. Read levels, beams and element types for the overlap check. Give each plumb cut as two plan points on the inner rafter faces, a registered material and thickness perpendicular to the roof. Supply a zero-based facetIndex for a roof with multiple faces. The field keeps its footprint if the framing moves. Returns the field id.",
    signature: "rafterInsulation(ctx: ScriptContext, spec: { readonly id?: string; readonly roof: string; readonly facetIndex?: number; readonly rafters: readonly [string, string]; readonly startEdge: readonly [PlanPoint, PlanPoint]; readonly endEdge: readonly [PlanPoint, PlanPoint]; readonly material: string; readonly thickness: Measure }): string",
    example: KIT_EXAMPLE_SOURCES["rafter-insulation"]!,
    topics: ["rafter insulation", "insulate a rafter bay", "insulation between rafters", "roof insulation", "parallel rafters", "batt insulation", "insulation thickness"],
  },
  {
    name: "building.setRafterInsulationThickness",
    summary: "Change the thickness of one rafter insulation field perpendicular to its roof plane. The underside stays in place. Use building.setMaterial to change the material.",
    signature: "setRafterInsulationThickness(ctx: ScriptContext, elementId: string, thickness: Measure): void",
    example: KIT_EXAMPLE_SOURCES["rafter-insulation"]!,
    topics: ["edit rafter insulation", "change insulation thickness", "resize insulation"],
  },
  {
    name: "building.stair",
    summary: "A stair (`architecture.stair`) supporting straight runs, 90° L-shape, and 180° U-shape switchbacks with landings. Returns its id. Set arrivalSlabId to check the last flight against a specific native slab. For L/U stairs, to sets the first flight direction. The level controls rise even when the arrival is bound. To move one later on its own level, give `set_element_placement` a line on that level (start, end, zero offsets): the stair keeps its id, width, values, risers, zone, group and phases, and its run is checked for the risers it has (example stair-move). To put it on another level, draw it again.",
    signature: "stair(ctx: ScriptContext, spec: { readonly level: string; readonly from: PlanPoint; readonly to: PlanPoint; readonly width?: Measure; readonly topLevel?: string; readonly arrivalSlabId?: string; readonly risers?: number; readonly flightRisers?: readonly [number, number]; readonly flight1Risers?: number; readonly form?: 'straight' | 'l_shape' | 'u_shape'; readonly turn?: 'left' | 'right'; readonly landingDepth?: Measure; readonly wellGap?: Measure; readonly material?: string; readonly id?: string }): string",
    example: layout(`    building.stair(ctx, { level: "L1", topLevel: "L2", form: "u_shape", turn: "right", flightRisers: [14, 9], from: { x: units.ft(4), y: units.ft(4) }, to: { x: units.ft(14), y: units.ft(4) }, width: units.in(44), landingDepth: units.ft(4) });`),
    topics: ["stair", "stairs", "staircase", "circulation", "architecture"],
  },
  {
    name: "building.setStairArrival",
    summary: "Set or replace the native slab whose top should meet the upper stair exit. Read both IDs or create both elements first. Pass null to clear. The binding is saved as architecture.arrival_slab. It changes neither geometry nor level constraints. Deleting the slab preserves its ID for diagnosis.",
    signature: "setStairArrival(ctx: ScriptContext, stairId: string, slabId: string | null): void",
    example: KIT_EXAMPLE_SOURCES["stair-arrival"]!,
    topics: ["stairs", "upper landing", "arrivalSlabId", "junctions", "floor opening"],
  },
  {
    name: "building.railing",
    summary: "A guardrail or handrail (`architecture.railing` → `IfcRailing`) along a straight run or multi-segment polyline (`glass`, `picket`, `cable`, `horizontal_bar`, or `solid`, default 42\" IBC commercial height); returns its id. A fence round a deck or an opening is one railing: pass its corners as `points` with `closed: true` (or repeat the first point last) for one continuous loop with one post at every corner, not one railing per side. `set_element_placement` moves a railing on its own level; one drawn through several points moves as a whole: give a start and end as far apart as its ends (a closed loop's are its first corner and its last different one).",
    signature: "railing(ctx: ScriptContext, spec: { readonly level: string; readonly from?: PlanPoint; readonly to?: PlanPoint; readonly points?: readonly PlanPoint[]; readonly closed?: boolean; readonly height?: Measure; readonly style?: 'glass' | 'picket' | 'cable' | 'horizontal_bar' | 'solid'; readonly postSpacing?: Measure; readonly balusterSpacing?: Measure; readonly handrail?: boolean; readonly baseOffset?: Measure; readonly material?: string; readonly id?: string }): string",
    example: layout(`    building.railing(ctx, { level: "L2", style: "glass", height: units.in(42), points: [{ x: units.ft(26.7), y: units.ft(27.4) }, { x: units.ft(26.7), y: units.ft(15.2) }, { x: units.ft(33.5), y: units.ft(15.2) }] });
    // A fence all the way round a 16 x 12 ft deck: one railing, a post at every corner.
    building.railing(ctx, { level: "L2", style: "picket", closed: true, points: [{ x: units.ft(40), y: units.ft(0) }, { x: units.ft(56), y: units.ft(0) }, { x: units.ft(56), y: units.ft(12) }, { x: units.ft(40), y: units.ft(12) }] });`),
    topics: ["railing", "guardrail", "handrail", "balcony", "stairwell", "architecture", "safety", "closed loop", "closed railing", "fence", "deck railing", "railing around deck", "perimeter railing", "loop"],
  },
  {
    name: "building.grid",
    summary: "A structural column grid line (`grid`, e.g. `1`, `A`) drawn with Revit circular bubbles across every plan, RCP, and building section; returns its id.",
    signature: "grid(ctx: ScriptContext, spec: { readonly level: string; readonly from: PlanPoint; readonly to: PlanPoint; readonly label?: string; readonly id?: string }): string",
    example: layout(`    building.grid(ctx, { level: "L1", label: "1", from: { x: units.ft(0), y: units.ft(-4) }, to: { x: units.ft(0), y: units.ft(34) } });`),
    topics: ["grid", "datum", "structure", "architecture"],
  },
  {
    name: "building.column",
    summary: "A structural or architectural column at a plan point with fixed `height` or level-tied `topLevel`/`topOffset`, optional `baseOffset`, `rotationDeg`, AISC wide-flange or precast concrete `section` (`PC18X18`, `PC24X24`, `PC24X36`: sized and classed `struct.column_precast`), `grade`, and `mark`; returns its id. An unknown section is refused with the families available.",
    signature: "column(ctx: ScriptContext, spec: { readonly level: string; readonly at: PlanPoint; readonly width?: Measure; readonly depth?: Measure; readonly height?: Measure; readonly topLevel?: string; readonly topOffset?: Measure; readonly baseOffset?: Measure; readonly rotationDeg?: number; readonly typeId?: string; readonly classId?: string; readonly section?: string; readonly grade?: string; readonly mark?: string; readonly columnMaterial?: string; readonly material?: string; readonly values?: Readonly<Record<string, number | string | boolean>>; readonly id?: string }): string",
    example: layout(`    building.column(ctx, { level: "L1", at: { x: units.ft(16), y: units.ft(12) }, topLevel: "L2", topOffset: units.in(-8), section: "W8X31", grade: "A992", mark: "C1A" });`),
    topics: ["column", "structure", "architecture", "height", "top level", "top offset", "steel", "precast column", "PC24X24", "concrete column"],
  },
  {
    name: "building.beam",
    summary: "A structural beam from `from` to `to` (top aligned to `level` + optional `baseOffset`) with rectangular `width`/`depth`, an AISC wide-flange `section` (`W16X26`), or a precast concrete `section`: double tees `10DT24` `10DT26` `12DT30` `12DT34` `15DT34` (pretopped, 4 in. flange) and their field-topped forms `12DT34+3` / `+2` (a 2 in. flange for a 3 in. or 2 in. site topping, drawn as its own floor); a double tee's `width` is its flange width, cut down or cast wider with the stems where they are (refused when it would miss its stems or overhang more than the space between them); inverted tees `IT24/20`…`IT42/24` and L-beams `L24/20`…`L42/24` (depth/web, 6 × 12 in. ledges; an L-beam's ledge is on its left looking from `from`), rectangular beams `RB24/16`…`RB36/24` and spandrels `SP60/8`…`SP84/8`. A precast beam (`struct.beam_precast`) draws its real cross-section in 3D, sections and plan (tee stems dashed), and `cost.takeoff` reports `qto.volume` from the true section area × plan length. An unknown section is refused with the families available. Also `grade`, `elasticModulus` (E), `camber`, and `mark`; returns its id. A sloped beam takes `startOffset` and `endOffset` for its top elevations above the level. Its ends stay plumb and depth vertical up to 45°. Reported length follows the slope.",
    signature: "beam(ctx: ScriptContext, spec: { readonly level: string; readonly from: PlanPoint; readonly to: PlanPoint; readonly width?: Measure; readonly depth?: Measure; readonly section?: string; readonly grade?: string; readonly elasticModulus?: Measure; readonly camber?: Measure; readonly mark?: string; readonly baseOffset?: Measure; readonly startOffset?: Measure; readonly endOffset?: Measure; readonly typeId?: string; readonly classId?: string; readonly material?: string; readonly values?: Readonly<Record<string, number | string | boolean>>; readonly id?: string }): string",
    example: layout(`    building.beam(ctx, { level: "L2", from: { x: units.ft(0), y: units.ft(14) }, to: { x: units.ft(18), y: units.ft(14) }, section: "W16X26", grade: "A992", elasticModulus: units.of("stress", 29000, "ksi"), mark: "B1" });\n    // A sloped precast double tee on a 5% ramp: 59.5 ft long, its top rising 2.975 ft from start to end.\n    building.beam(ctx, { level: "L1", from: { x: units.ft(0), y: units.ft(30) }, to: { x: units.ft(59.5), y: units.ft(30) }, section: "12DT30", startOffset: units.ft(0), endOffset: units.ft(2.975), mark: "DT-R1" });`),
    topics: ["beam", "framing", "steel", "concrete", "wide flange", "structure", "width", "depth", "deflection", "elastic modulus", "precast", "prestressed", "double tee", "12DT30", "field-topped", "12DT34+3", "flange width", "narrow tee", "inverted tee", "IT girder", "ledger beam", "L-beam", "spandrel", "parking garage", "section profile", "sloped beam", "ramp", "parking ramp", "start offset", "end offset"],
  },
  {
    name: "building.footing",
    summary: "A concrete pad footing (`struct.footing_pad`) centered at `at` below `level` with `width`, `depth`, `thickness`, and `mark`; returns its id.",
    signature: "footing(ctx: ScriptContext, spec: { readonly level: string; readonly at: PlanPoint; readonly width: Measure; readonly depth?: Measure; readonly thickness?: Measure; readonly rotationDeg?: number; readonly baseOffset?: Measure; readonly mark?: string; readonly label?: string; readonly typeId?: string; readonly classId?: string; readonly material?: string; readonly values?: Readonly<Record<string, number | string | boolean>>; readonly id?: string }): string",
    example: layout(`    building.footing(ctx, { level: "L1", at: { x: units.ft(16), y: units.ft(12) }, width: units.ft(5), depth: units.ft(5), thickness: units.in(18), mark: "F1A" });`),
    topics: ["footing", "foundation", "pad footing", "concrete", "structure"],
  },
  {
    name: "building.furniture",
    summary: "A piece of furniture or casework (`category`): a `width` by `depth` box centred at `at` on `level`, `height` tall from `baseOffset` above the floor (an upper cabinet starts above it); returns its id. It is drawn in 3D and exported to IFC at that height. Without `height` it is drawn at its category's usual height (furniture 760 mm, casework 900 mm). Furniture and casework brought in from an IFC file keep the file's height and base.",
    signature: "furniture(ctx: ScriptContext, spec: { readonly level: string; readonly at: PlanPoint; readonly width: Measure; readonly depth?: Measure; readonly height?: Measure; readonly baseOffset?: Measure; readonly category?: \"furniture\" | \"casework\"; readonly rotationDeg?: number; readonly label?: string; readonly typeId?: string; readonly values?: Readonly<Record<string, number | string | boolean>>; readonly id?: string }): string",
    example: layout(`    building.furniture(ctx, { level: "L1", at: { x: units.mm(2000), y: units.mm(1000) }, width: units.mm(1800), depth: units.mm(900), height: units.mm(740), label: "Table" });\n    building.furniture(ctx, { level: "L1", category: "casework", at: { x: units.mm(5000), y: units.mm(200) }, width: units.mm(1200), depth: units.mm(350), height: units.mm(700), baseOffset: units.mm(1400), label: "Upper cabinet" });`),
    topics: ["furniture", "casework", "cabinet", "place a cabinet", "place furniture", "kitchen cabinet", "table", "desk", "counter", "component", "height", "base offset", "upper cabinet", "ifc import"],
    searchPhrases: ["create a desk", "place a desk", "place a table", "add a cabinet"],
  },
  {
    name: "building.setFurnitureHeight",
    summary: "Set a piece of furniture's or casework's own height, from its base; its base and plan box stay. A piece that had no height of its own (drawn at the usual 760 or 900 mm) keeps standing on its floor. Bring `component` in `reads.kinds`. Ceilings, finishes and footings keep no height of their own and are refused.",
    signature: "setFurnitureHeight(ctx: ScriptContext, componentId: string, height: Measure): void",
    example: layout(`    const table = building.furniture(ctx, { level: "L1", at: { x: units.mm(2000), y: units.mm(1000) }, width: units.mm(1800), depth: units.mm(900), label: "Table" });\n    building.setFurnitureHeight(ctx, table, units.mm(1050));`, `{ levels: true, kinds: ["component"] }`),
    topics: ["furniture", "casework", "height", "resize", "cabinet", "table", "component"],
    searchPhrases: ["change casework height", "raise the tabletop", "lower the tabletop", "change cabinet height"],
  },
  {
    name: "building.compareMaterialFlowAlternatives",
    summary: "Compare two ordered native plan paths from the same declared origin to the same destination. Supply a single saved same-level corridor outline, a positive typed centerline-to-edge margin, and an explicit assumption. Measures each full segment against outer and hole boundaries. No editing, throughput or admissibility judgments.",
    signature: "compareMaterialFlowAlternatives(ctx: ScriptContext, input: MaterialFlowAlternativesSpec): MaterialFlowAlternativesReview",
    example: KIT_EXAMPLE_SOURCES["material-flow-variants"] ?? "",
    topics: ["material flow", "path clearance", "variants", "directed handling", "plan boundary"],
  },
  {
    name: "building.materialFlow",
    summary: "Review named production stages, routes, equipment footprints and native service connections on a saved model, without routing or process design.",
    signature: "materialFlow(ctx: ScriptContext, spec: MaterialFlowSpec): MaterialFlowReport",
    example: layout(`    const report = building.materialFlow(ctx, { zones: [{ id: "receiving", role: "receiving", spaceId: "receiving-room", label: "Receiving" }], routes: [], equipment: [] });\n    ctx.report("Handling layout", report);`, '{ ids: ["receiving-room"], levels: true }'),
    topics: ["material flow", "production", "storage", "room", "receiving", "dispatch", "layout"],
  },
  {
    name: "building.curtainWall",
    summary: "A glazed architectural storefront / curtain wall from `from` to `to` with automatic 3D/plan mullions and optional `mullionMaterial`; returns its id.",
    signature: "curtainWall(ctx: ScriptContext, spec: WallSpec & { readonly mullionMaterial?: string }): string",
    example: layout(`    building.curtainWall(ctx, { level: "L1", from: { x: units.ft(0), y: units.ft(0) }, to: { x: units.ft(20), y: units.ft(0) }, thickness: units.in(5), height: units.ft(11), mullionMaterial: "architecture.bronze_mullion" });`),
    topics: ["curtain wall", "storefront", "glazing", "facade", "mullion", "architecture"],
  },
  {
    name: "building.moveWall",
    summary: "Move a wall by a plan delta, carrying joined walls and collinear slab/ceiling/roof edges unless `disjoin: true`.",
    signature: "moveWall(ctx: ScriptContext, wallId: string, delta: PlanPoint, opts?: { readonly disjoin?: boolean }): void",
    example: layout(`${WALLS}\n    building.moveWall(ctx, walls.element(1), { x: units.ft(0), y: units.ft(-2) });`),
    topics: ["wall", "move", "join", "disjoin", "architecture"],
  },
  {
    name: "building.compareWallAlternatives",
    summary: "Read-only comparison of selected wall centreline lengths after two proposed native edits (move_line_end, move_wall, create_elements or delete_elements). Call before staging edits. Each proposal must name the exact model ID and saved input revision used to prepare it. Requires a complete input snapshot (up to 4096 records) and 1 to 16 selected wall IDs. Totals are for the selected IDs only, not the whole design. An absent ID is different from an unsupported record. A native refusal or a stale pin is not a measured outcome. No ID matching by position, no cost estimate, and neither edit is staged or applied. Include all model records in your script's existing reads; the helper makes no other reads.",
    signature: "compareWallAlternatives(ctx: ScriptContext, spec: WallAlternativesSpec): WallAlternativesResult",
    example: layout(`    // On the saved sample-office revision 7, wall-a-1 runs from (0, 0) to (4000, 0) mm.\n    const base = { modelId: "sample-office", revision: 7 };\n    const result = building.compareWallAlternatives(ctx, { wallIds: ["wall-a-1"], alternatives: [\n      { label: "Extend to the east", base, command: { type: "move_line_end", elementId: "wall-a-1", end: "end", to: { x: 5000, y: 0 } } },\n      { label: "Shorten to the west", base, command: { type: "move_line_end", elementId: "wall-a-1", end: "end", to: { x: 3000, y: 0 } } },\n    ] });\n    // The changes from the same 4 m wall are +1 m and -1 m. Nothing is applied.\n    ctx.report("Wall alternatives", result);`, '{ levels: true, kinds: ["wall"] }'),
    topics: ["design alternatives", "compare proposed edits", "wall centreline", "saved base", "dry run"],
  },
  {
    name: "building.moveOpening",
    summary: "Slide a hosted door or window along its host wall by a plan delta (without moving the host wall).",
    signature: "moveOpening(ctx: ScriptContext, openingId: string, delta: PlanPoint): void",
    example: layout(`${WALLS}\n    const d = building.door(ctx, { wall: walls.element(1), along: units.ft(8), width: units.in(36) });\n    building.moveOpening(ctx, d, { x: units.ft(2), y: units.ft(0) });`),
    topics: ["door", "window", "opening", "move", "slide", "architecture"],
  },
  {
    name: "building.setWallEndAttachment",
    summary: "Record the end or side face of another straight wall that this straight wall end should meet. This leaves both walls in place. Pass null to clear the attachment. Use the junctions check to find broken attachments; each finding says how far apart the two are or what else is in the way. The attachment stays with the named end, so set it again after placing a wall with its start and end swapped.",
    signature: 'setWallEndAttachment(ctx: ScriptContext, wallId: string, end: "start" | "end", target: { readonly wallId: string; readonly part: "start" | "end" | "face" } | null): void',
    example: layout(`${WALLS}\n    building.setWallEndAttachment(ctx, walls.element(1), "end", { wallId: walls.element(2), part: "start" });`),
    topics: ["wall end", "attachment", "join", "junctions", "corner", "tee"],
  },
  {
    name: "building.moveWallEnd",
    summary: "Stretch or move one end of a wall (`\"start\" | \"end\"`) to a plan point, carrying joined corners unless `disjoin: true`.",
    signature: "moveWallEnd(ctx: ScriptContext, wallId: string, end: \"start\" | \"end\", to: PlanPoint, opts?: { readonly disjoin?: boolean }): void",
    example: layout(`${WALLS}\n    building.moveWallEnd(ctx, walls.element(1), "end", { x: units.ft(32), y: units.ft(0) });`),
    topics: ["wall", "stretch", "endpoint", "corner", "join", "architecture"],
  },
  {
    name: "building.materials",
    summary: "List every material registered in the active add-ons (`kernel.material`), with visual and building-envelope thermal properties. Pass `ctx` to include the model's own project materials.",
    signature: "materials(ctx?: ScriptContext): readonly { readonly id: string; readonly name: string; readonly category?: string; readonly color: string; readonly pattern?: string; readonly thermalConductivityWPerMK?: number; readonly densityKgPerM3?: number; readonly shgc?: number }[]",
    example: layout(`    const mats = building.materials();\n    if (mats.length === 0) throw new Error("expected architectural materials");\n    ctx.report("Materials", { count: mats.length });`),
    topics: ["material", "color", "texture", "poche", "thermal", "envelope", "architecture"],
  },
  {
    name: "building.assemblyThermal",
    summary: "Compute steady-state ISO 6946 / ASHRAE R-value and U-value of a layered wall/roof/floor assembly from material conductivities. Layers alone read the add-ons' materials; with `ctx` first it also reads the model's own (`project.…`), and takes a saved layer set id (an add-on's or the model's). A missing conductivity gives null R and U, with missingLayers naming the gaps.",
    signature: "assemblyThermal(layers: readonly { readonly materialId: string; readonly thickness: Measure }[], opts?: { readonly includeAirFilms?: boolean }): AssemblyThermalSummary;\n  assemblyThermal(ctx: ScriptContext, layersOrLayerSetId: readonly { readonly materialId: string; readonly thickness: Measure }[] | string, opts?: { readonly includeAirFilms?: boolean }): AssemblyThermalSummary",
    example: layout(`    const env = building.assemblyThermal([{ materialId: "architecture.brick_red", thickness: units.in(4) }, { materialId: "architecture.batt_insulation", thickness: units.in(5.5) }, { materialId: "architecture.gypsum_partition", thickness: units.in(0.625) }]);\n    if (env.rImperial === null) throw new Error(\`incomplete assembly: \${env.missingThermalMaterials.join(", ")}\`);\n    ctx.report("Thermal", { rImperial: env.rImperial, uValueImperial: env.uValueImperial });`),
    topics: ["envelope", "thermal", "r-value", "u-value", "insulation", "energy", "architecture"],
  },
  {
    name: "building.setMaterial",
    summary: "Assign a registered material id (`building.materials()`) to one or more elements so both 2D plan poché and 3D textures reflect it.",
    signature: "setMaterial(ctx: ScriptContext, elementIds: string | readonly string[], materialId: string): void",
    example: layout(`${WALLS}\n    building.setMaterial(ctx, walls.element(1), "architecture.brick_red");`),
    topics: ["material", "color", "texture", "poche", "wall", "architecture"],
  },
  {
    name: "building.setType",
    summary: "Give elements a type (a custom type in the model or a starter type an add-on ships), or clear it with null. Any typed element (wall, slab, beam, column, component, opening) takes its new type's name and stated drawn size: e.g. a 4 7/8 in partition retyped to the 8 in CMU becomes 7 5/8 in (194 mm).",
    signature: "setType(ctx: ScriptContext, elementIds: string | readonly string[], typeId: string | null): void",
    example: layout(`    const wall = building.wall(ctx, { level: "L1", from: { x: units.ft(0), y: units.ft(0) }, to: { x: units.ft(20), y: units.ft(0) }, typeId: "architecture.type.interior_partition" });\n    building.setType(ctx, wall, "architecture.type.exterior_cmu_8");\n    const after = ctx.model.get(wall);\n    ctx.report("Retyped wall", { thicknessMm: after.kind === "wall" ? after.thickness : null });`),
    topics: ["type", "wall type", "retype", "swap", "thickness", "cmu", "partition", "architecture"],
  },
  {
    name: "building.lock",
    summary: "Pin / lock elements so interactive selection and drags leave them alone.",
    signature: "lock(ctx: ScriptContext, elementIds: string | readonly string[], reason?: string): void",
    example: layout(`${WALLS}\n    building.lock(ctx, walls.element(1), "Existing exterior wall");`),
    topics: ["lock", "pin", "selection", "architecture"],
  },
  {
    name: "building.unlock",
    summary: "Unpin / unlock previously locked elements (building, structure, parts, or MEP runs).",
    signature: "unlock(ctx: ScriptContext, elementIds: string | readonly string[]): void",
    example: layout(`${WALLS}\n    building.lock(ctx, walls.element(1));\n    building.unlock(ctx, walls.element(1));`),
    searchPhrases: ["unlock a pinned wall", "unpin an element", "unlock a locked element", "unlock before merging"],
    topics: ["unlock", "unpin", "selection", "architecture", "pinned", "locked"],
  },
  {
    name: "building.lockCategory",
    summary: "Lock or unlock an entire view category across the model (e.g. lighting_fixtures, equipment, grids, or view markers: sections, elevations, callouts) to prevent accidental selection or agent edits.",
    signature: "lockCategory(ctx: ScriptContext, category: string, locked?: boolean): void",
    example: layout(`building.lockCategory(ctx, "lighting_fixtures", true);\n    building.lockCategory(ctx, "sections", true);`),
    topics: ["lock", "category", "freeze", "protect", "sections", "elevations", "callouts"],
  },
  {
    name: "building.elements",
    summary: "Any kind the registry draws on a line (a beam, a grid line, a pack's own kind), by its id, along the points.",
    signature: "elements(ctx: ScriptContext, kind: string, spec: ChainSpec): ChainHandle",
    example: layout(`    building.elements(ctx, "wall", { level: "L1", points: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(12), y: units.ft(0) }], thickness: units.in(5) });`),
    topics: ["elements", "kind", "linear"],
  },
  {
    name: "building.door",
    summary: "A door in a wall with its centre `along` the wall from its start. Returns its id. For a glazed balcony door use `glazedLeaf: true` on a left- or right-hinged single swing door. Omit `glazedLeaf` to inherit from the door type or use false for an opaque leaf. The leaf has one pane by default. Add `glazingDividers` to divide it into separate panes with opaque bars. See `building.setGlazingDividers` for position rules. Supports `operation` (all IFC4 types: `SINGLE_SWING_LEFT`, `SINGLE_SWING_RIGHT`, `DOUBLE_DOOR_SINGLE_SWING`, `DOUBLE_SWING_LEFT`/`RIGHT`, `DOUBLE_DOOR_DOUBLE_SWING`, `SLIDING_TO_LEFT`/`RIGHT`, `DOUBLE_DOOR_SLIDING`, `FOLDING_TO_LEFT`/`RIGHT`, `DOUBLE_DOOR_FOLDING`, `ROLLINGUP`, `REVOLVING`, `SWING_FIXED_LEFT`/`RIGHT`, plus lowercase aliases like `double`, `sliding_left`, `overhead`), `hinge` (`\"left\" | \"right\"`), `swing` (`\"inward\" | \"outward\"`) / `side` (`1 | -1`), `handing` (`\"LH\" | \"RH\" | \"LHR\" | \"RHR\"`), `fireRating`, and `frameDepth`. Face along the host wall from start to end. `inward` opens to your left (`side: 1`) and `outward` to your right (`side: -1`), regardless of which side contains the room. From `(0, 0)` to `(10, 0)`, left is +Y. Reverse the wall and left is −Y. An explicit `side` overrides `swing`. Schedules use classes: [\"arch.door\"] and the fire_rating column, not category: door.",
    signature: "door(ctx: ScriptContext, spec: DoorSpec): string",
    example: layout(`${WALLS}\n    building.door(ctx, { wall: walls.element(1), along: units.ft(5), width: units.in(36), height: units.in(84), mark: "101", operation: "SINGLE_SWING_RIGHT", swing: "inward", glazedLeaf: true, glazingDividers: { horizontal: [0.4], vertical: [0.5] } });\n    building.door(ctx, { wall: walls.element(3), along: units.ft(10), width: units.ft(6), height: units.ft(7), mark: "102", operation: "DOUBLE_DOOR_SINGLE_SWING", swing: "outward" });`),
    topics: ["door", "opening", "architecture", "swing", "handing", "operation", "double door", "sliding door", "overhead door", "glass door", "glazed swing door", "door glazing", "balcony door", "glazedLeaf", "divided glazing", "divided light door", "glass panes"],
  },
  {
    name: "building.glazingDividers",
    summary: "Read the horizontal and vertical divider positions of a glazed single swing door, including values inherited from its type. An undivided pane returns `{}`. Include the door in reads.",
    signature: "glazingDividers(ctx: ScriptContext, doorId: string): GlazingDividers",
    example: layout(`${WALLS}\n    const door = building.door(ctx, { wall: walls.element(1), along: units.ft(5), width: units.in(36), glazedLeaf: true, glazingDividers: { vertical: [0.5] } });\n    ctx.report("Door dividers", building.glazingDividers(ctx, door));`),
    topics: ["door", "read glazing dividers", "divided glazing", "glass panes", "glazed leaf", "muntins"],
  },
  {
    name: "building.setGlazingDividers",
    summary: "Divide the glass in a glazed single swing door. Place up to five bars per axis in increasing order as fractions of the clear opening, measured to the bar center. Horizontal positions start at the bottom. Vertical positions start at the edge nearest the wall start. Each bar is 30 mm wide. Leave at least 20 mm of glass in each pane. Pass `{}` for one pane or `null` to restore the type's layout.",
    signature: "setGlazingDividers(ctx: ScriptContext, doorId: string, layout: GlazingDividers | null): void",
    example: layout(`${WALLS}\n    const door = building.door(ctx, { wall: walls.element(1), along: units.ft(5), width: units.in(36), glazedLeaf: true });\n    building.setGlazingDividers(ctx, door, { horizontal: [0.4], vertical: [0.5] });\n    ctx.report("Door dividers", building.glazingDividers(ctx, door));`),
    topics: ["door", "divided glazing", "glazing dividers", "horizontal divider", "vertical divider", "divided light door", "glass panes", "muntins", "glazed leaf"],
  },
  {
    name: "building.flipDoor",
    summary: "Flips an existing door's swing face (`\"swing\"`), hinge/hand (`\"hinge\"`, works on single swing, double-acting, swing+fixed, sliding, and folding doors), or both (`\"both\"`).",
    signature: "flipDoor(ctx: ScriptContext, doorId: string, which?: \"hinge\" | \"swing\" | \"both\"): void",
    example: layout(`${WALLS}\n    const d = building.door(ctx, { wall: walls.element(1), along: units.ft(5), width: units.in(36), height: units.in(84), mark: "101" });\n    building.flipDoor(ctx, d, "both");`),
    topics: ["door", "flip", "swing", "hinge", "handing", "architecture"],
  },
  {
    name: "building.floorOpening",
    summary: "Cut a through-hole in an existing floor slab. Supply a plan center and either a clear diameter (circumscribed 64-sided bore) or axis-aligned width and depth. Include sleeve outside diameter and installation allowance. Preserves prior cuts and returns the slab id.",
    signature: "floorOpening(ctx: ScriptContext, spec: FloorOpeningSpec): string",
    example: layout(`const p = (x: number, y: number) => ({ x: units.ft(x), y: units.ft(y) });
    const floor = building.floor(ctx, { level: "L1", points: [p(0,0), p(10,0), p(10,10), p(0,10)], thickness: units.in(8) });
    building.floorOpening(ctx, { floor, center: p(3,4), diameter: units.in(4) });`),
    topics: ["opening", "sleeve", "penetration", "floor opening", "slab hole", "core drill", "riser", "pipe through floor", "floor penetration", "cut slab"],
  },
  {
    name: "building.planArea",
    summary: "Read only. A slab's (or ceiling's, room's, any area element's) outline, its holes and its gross, hole and net plan areas as area measures (`units.in_(a.netArea, \"ft2\")`). Total floor area with this, not from `outline`: a slab keeps its holes (stairwells, shafts, `building.floorOpening` cuts) in `placement.holes`, not beside `outline`, so the outline alone counts them as floor. `netArea` is the slab's `qto.area` in schedules and Properties. Throws for an element with no plan outline (a wall, a part). A floor with a stairwell and a shaft, totalled gross, holes and net: example `slab-net-area`.",
    signature: "planArea(ctx: ScriptContext, elementId: string): PlanAreaRead",
    example: layout(`    const p = (x: number, y: number) => ({ x: units.ft(x), y: units.ft(y) });
    const floor = building.floor(ctx, { level: "L1", points: [p(0, 0), p(40, 0), p(40, 30), p(0, 30)], holes: [[p(5, 5), p(15, 5), p(15, 13), p(5, 13)]], thickness: units.in(6) });
    const a = building.planArea(ctx, floor);
    // 1,200 SF gross, 80 SF of stairwell, 1,120 SF net.
    ctx.report("Floor area", { grossSf: units.in_(a.grossArea, "ft2"), holesSf: units.in_(a.holesArea, "ft2"), netSf: units.in_(a.netArea, "ft2") });`),
    topics: ["area", "net area", "floor area", "slab area", "gross area", "holes", "slab holes", "openings", "less holes", "outline", "placement.holes", "square feet", "sf", "takeoff", "area takeoff", "sum area", "total area", "stairwell", "shaft"],
  },
  {
    name: "building.wallOpening",
    summary: "A plain opening in a wall that nothing fills (a sleeve or framed hole for a pipe or duct), its centre `along` the wall from its start and its bottom `sill` above the wall's floor; a straight duct, pipe or conduit whose whole section passes through it, or ends inside it at a louver or wall cap, is listed as a `penetration`, not a `clash-hard`, and a part seated in it (a packaged unit's wall plenum in a louver opening, a wall cap's or intake hood's sleeve, a sidewall register's boot) meets no wall, whatever stands outside the wall's faces (a cap's hood, a register's face) being left out; a run or part that clips its rim is still a `clash-hard` that says the opening is too small or off-centre (example `duct-through-wall-opening`). Use `diameter` for a round bore or `width` and `height` for a rectangle. Returns its id.",
    signature: "wallOpening(ctx: ScriptContext, spec: WallOpeningSpec): string",
    example: layout(`${WALLS}\n    building.wallOpening(ctx, { wall: walls.element(1), along: units.ft(6), diameter: units.in(4), sill: units.ft(3), mark: "SL-1" });`),
    topics: ["round wall bore", "core drill wall", "opening", "sleeve", "penetration", "wall opening", "pipe through wall", "duct through wall", "louver opening", "wall cap", "opening too small", "architecture", "coordination"],
  },
  {
    name: "building.window",
    summary: "A window in a wall, its centre `along` the wall from its start, its bottom `sill` above the wall's floor (the type's sill, else 900 mm, when left out; the kernel refuses a sill that puts the head above the wall); supports `partitioning` (`SINGLE_PANEL`, `DOUBLE_PANEL_VERTICAL`, `DOUBLE_PANEL_HORIZONTAL`/`\"double_hung\"`, `TRIPLE_PANEL_VERTICAL`, etc.), `frameDepth`, and `external`; returns its id.",
    signature: "window(ctx: ScriptContext, spec: WindowSpec): string",
    example: layout(`${WALLS}\n    building.window(ctx, { wall: walls.element(2), along: units.ft(10), width: units.in(48), height: units.in(48), sill: units.ft(3), partitioning: "DOUBLE_PANEL_HORIZONTAL" });`),
    topics: ["window", "opening", "glazing", "architecture", "sill", "sill height", "partitioning"],
  },
  {
    name: "building.spaceUses",
    summary: "Lists the built-in and add-on space uses (`office_space`, `conference_meeting`, `restaurant_dining`, `toilet_public`, …) with default occupant density per 1,000 ft² where defined.",
    signature: "spaceUses(ctx: ScriptContext): readonly SpaceUseSummary[]",
    example: layout(`    const uses = building.spaceUses(ctx);\n    ctx.report("Space uses", uses.map((u) => u.id));`),
    topics: ["space use", "occupancy", "occupants", "density", "space", "room", "ashrae 62.1", "imc"],
  },
  {
    name: "building.space",
    summary: "A space (room) with its number, name, optional `use` (catalog id like `\"office_space\"` / `\"conference_meeting\"` or explicit `PinnedSpaceUse`), and explicit `occupants` override on a level; returns its id. Loads, schedules and `{occupants}` space tags read spaces.",
    signature: "space(ctx: ScriptContext, spec: { level: string; number: string; name: string; outline?: PlanPoint[]; ceilingHeight?: Measure; occupants?: number; use?: SpaceUseInput; id?: string }): string",
    example: layout(`    building.space(ctx, { level: "L1", number: "101", name: "Conference", use: "conference_meeting", outline: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(18), y: units.ft(0) }, { x: units.ft(18), y: units.ft(20) }, { x: units.ft(0), y: units.ft(20) }], ceilingHeight: units.ft(9) });`),
    topics: ["room", "space", "number", "occupancy", "occupants", "space use"],
  },
  {
    name: "building.previewSpaceDelete",
    summary: "Rehearses deletion of one saved native space by exact ID. Pass the previous snapshot to reject stale input. Reports loads, zones, ceilings, child spaces, separation lines, grouped service loads and membership in up to 12 gen.space list schedules. Requires a complete read before other edits. Counts include omitted details. Linked files and add-on references are outside the review.",
    signature: "previewSpaceDelete(ctx: ScriptContext, spaceId: string, expected?: SpaceRejoinSnapshot): SpaceDeletePreview",
    example: layout(`    // On Showcase, compare the two RESTROOM records by exact ID.\n    for (const id of ["sp-102", "sp-202"]) ctx.report(id, building.previewSpaceDelete(ctx, id));`, "{ all: true }"),
    topics: ["delete room", "delete space", "preview", "dependent records", "zone membership", "hosted ceiling", "load anchors"],
  },
  {
    name: "building.previewSpaceRejoin",
    summary: "Rehearses the native rejoin of one saved split by exact parent ID. Shows the unchanged parent, removed children and line, actual load and zone changes, and references that would remain. Reports membership in up to 12 gen.space list schedules and grouped service load anchors. Requires a complete saved model and applies nothing.",
    signature: "previewSpaceRejoin(ctx: ScriptContext, spec: SpaceRejoinSpec): SpaceRejoinReview",
    example: layout(`    // On a complete saved model with this previously split parent:\n    ctx.report("Rejoin review", building.previewSpaceRejoin(ctx, { spaceId: "room-101" }));`, "{ all: true }"),
    topics: ["room", "rejoin", "split", "space", "separation line", "dependencies"],
  },
  {
    name: "building.layoutSpaceRegion",
    summary: "Generate up to nine placements of one drawn room without changing its shape. Name the level, the moved room, and each kept room in reads. The native redraw guard checks each placement. Copy an accepted ID and the input digest from the review to stage an option; staging still needs normal approval. To carry reviewed saved outline changes to kept rooms, pass the earlier editBasis, exact reviewed revision and the changed kept IDs in carry. A changed room that the generator would move is a conflict. This is a grid sample, not a room-program or engineering solver.",
    signature: "layoutSpaceRegion(ctx: ScriptContext, input: SpaceRegionLayout): SpaceRegionLayoutReport",
    example: KIT_EXAMPLE_SOURCES["native-space-region-options"] ?? "",
    topics: ["space layout", "native placement options", "kept rooms", "retained space", "hand edits", "bounded generation", "review", "translate a room", "held rooms"],
  },
  {
    name: "building.redrawSpaceRegion",
    summary: "Review or stage replacement outlines for selected drawn spaces inside a rectangle on one native level. Name the level, selected spaces, and protected spaces in reads. The kernel checks the exact model revision again at apply and refuses side effects outside the selected IDs. Stage still requires the regular preview and approval.",
    signature: "redrawSpaceRegion(ctx: ScriptContext, input: SpaceRegionRedraw): SpaceRegionReview",
    example: KIT_EXAMPLE_SOURCES["guarded-space-redraw"] ?? "",
    topics: ["space redraw", "region regeneration", "held room", "reviewed changes", "outlines"],
  },
  {
    name: "building.editSpace",
    summary: "Edits an existing space's `number`, `name`, `level`, `outline`, `use` (catalog id, `PinnedSpaceUse`, or `null` to clear), `occupants` (integer override or `null` to revert to the use's default density), `ceilingHeight`, `slabToSlab`, or `note`.",
    signature: "editSpace(ctx: ScriptContext, spaceId: string, changes: SpaceEditSpec): void",
    example: layout(`    const conf = building.space(ctx, { level: "L1", number: "101", name: "Conference", outline: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(18), y: units.ft(0) }, { x: units.ft(18), y: units.ft(20) }, { x: units.ft(0), y: units.ft(20) }] });\n    building.editSpace(ctx, conf, { use: "conference_meeting", occupants: 16 });`),
    topics: ["edit space", "space", "occupants", "occupancy", "space use", "room"],
  },
  {
    name: "ctx.calcs",
    summary: "The engineering calculations a script can run: code calcs (NEC, plumbing, fuel gas), duct friction and system pressure, pipe system reports, service size, steel beams, prestressed precast members, concrete spread and wall footings and tied columns (ACI 318-19). Each has an id, a title and whether it reads the model.",
    signature: "calcs(): readonly { id: string; title: string; domain: string; summary: string; readsModel: boolean }[]",
    example: layout(`    const duct = ctx.calcs().find((c) => c.id === "mech.duct_friction");\n    if (!duct) throw new Error("No duct friction calc here.");\n    ctx.label(duct.title);\n    building.level(ctx, { name: "Roof", elevation: units.ft(30) });`),
    topics: ["calculation", "calcs", "list calculations", "engineering calc", "code calc"],
  },
  {
    name: "ctx.calc",
    summary: "Runs one calculation on the model as the script has it so far, and returns its values (each with key, value, unit and citations) or the reason it can't. Use the answer to decide edits: a pipe size, a slope, a breaker. Name the code edition (necEdition, plumbingEdition, fuelGasEdition; nec_edition, plumbing_edition and fuel_gas_edition, the names a refusal gives, work too). Name model-reading calculations in `reads.calc` so the host includes what they need. The run stops if the slice is incomplete.",
    signature: "calc(request: { calc: string; inputs: unknown; necEdition?: \"2020\" | \"2023\"; nec_edition?: \"2020\" | \"2023\"; plumbingEdition?: string; plumbing_edition?: string; fuelGasEdition?: string; fuel_gas_edition?: string; editions?: Record<string, string>; jurisdiction?: string; state?: string }): { ok: true; run: CalcRun } | { ok: false; reason: string }",
    example: route(DRAIN),
    topics: ["calculation", "calculate", "code edition", "NEC edition", "plumbing edition", "fuel gas edition", "size a drain", "pipe size", "duct size", "voltage drop", "service size", "pressure", "calc"],
  },
  {
    name: "building.level",
    summary: "Returns a level ID for the requested name and elevation. With reads.levels set to true, a matching existing level is reused unchanged. A new model starts with \"Level 1\" at 0. Set buildingStory to false to create a reference datum that stairs skip when resolving the next story. Kit helpers accept a level ID or the unique name of a level the script read. They refuse unknown and ambiguous names.",
    signature: "level(ctx: ScriptContext, spec: { name: string; elevation: Measure; buildingStory?: boolean; id?: string }): string",
    example: layout(`    building.level(ctx, { name: "Level 3", elevation: units.ft(24) });`),
    topics: ["level", "levels", "storey", "floor level", "roof level"],
  },
  {
    name: "building.setBuildingStory",
    summary: "Marks a level a building story (true) or a reference datum (false: a ceiling, beam underside, top of steel, roof bearing), over what its name says; null goes back to reading it from the name. Names already read as datums: ceiling, soffit, plenum, parapet, roof, datum, beam, joist, truss, bearing, metal/steel deck, and U.S., U/S, B.O., T.O., TOS, BOS, \"underside of\", \"top of\". Risers routed after this are cut, and their pieces filed, at building stories only, so a branch can be tapped right next to a datum line. One update_level edit.",
    signature: "setBuildingStory(ctx: ScriptContext, level: string, buildingStory: boolean | null): void",
    example: KIT_EXAMPLE_SOURCES["riser-datum-taps"]!,
    topics: ["level", "datum", "datum level", "building story", "buildingStory", "story", "storey", "reference level", "beam datum", "ceiling level", "riser cut", "update_level"],
  },
  {
    name: "building.isBuildingStory",
    summary: "Whether a level is a building story: its own buildingStory when set, else what its name says (\"U.S. 4TH FLOOR BEAM\", \"B.O.JOIST\", \"T.O. STEEL\", \"TOS\", \"Ceiling\", \"Roof\" are datums; \"Level 4\", \"Basement\", \"Pool Deck\" are stories). Risers are cut and filed at building stories only. Read the levels (reads.levels).",
    signature: "isBuildingStory(ctx: ScriptContext, level: string): boolean",
    example: KIT_EXAMPLE_SOURCES["riser-datum-taps"]!,
    topics: ["level", "datum", "building story", "buildingStory", "story", "storey", "is datum", "riser"],
  },
  {
    name: "building.createPhase",
    summary: "Adds a construction phase right after another (`after`: id or name; null: first; absent: last); returns its id (default `phase-<name>`). When it lands before phases that already hold work, the preview reports what a view set to it won't draw and how to move work that already exists to an earlier phase. Site context (parcel, setback and easement zones, existing ground) is created in the first phase already, so later phases still draw it. One create_phase edit. Use reads: { all: true } to count all work the new phase hides.",
    signature: "createPhase(ctx: ScriptContext, spec: { name: string; after?: string | null; id?: string }): string",
    example: KIT_EXAMPLE_SOURCES["phasing"]!,
    topics: ["phase", "phasing", "create phase", "construction phase", "phase 1", "phase 2", "existing", "new construction", "demolition", "renovation", "create_phase", "hidden", "future", "4D"],
  },
  {
    name: "building.setPhases",
    summary: "Sets the phase elements are created in and, optionally, demolished in (phase ids or names; `demolished: null` clears it) as one set_element_phases edit. Put existing walls in \"Existing\", demolish in \"Phase 1\", build in \"Phase 2\". A demolition before creation is refused in words. Include organization in reads.kinds along with the target elements to use the saved phase order.",
    signature: "setPhases(ctx: ScriptContext, ids: readonly string[], spec: { created?: string; demolished?: string | null }): void",
    example: KIT_EXAMPLE_SOURCES["phasing"]!,
    topics: ["phase", "phasing", "existing", "demolish", "demolition", "phase created", "phase demolished", "set_element_phases", "renovation", "move to existing"],
  },
  {
    name: "building.phaseStatus",
    summary: "Where each element stands as of one phase (id or name), as a view set to that phase sees it: new, existing, demolished, temporary, future (created later: not drawn) or gone (demolished earlier: not drawn). Use it to check that a phased plan still draws the parcel, existing ground or walls you expect. Reads only. Include organization in reads.kinds along with the target elements to use the saved phase order.",
    signature: "phaseStatus(ctx: ScriptContext, ids: readonly string[], phase: string): Readonly<Record<string, \"new\" | \"existing\" | \"demolished\" | \"temporary\" | \"future\" | \"gone\">>",
    example: KIT_EXAMPLE_SOURCES["phasing"]!,
    topics: ["phase", "phase status", "phasing", "future", "hidden by phase", "not shown", "missing from plan", "existing", "demolished", "view phase", "phase filter"],
  },
  {
    name: "building.groupAssignmentReview",
    summary: "Preview assigning eligible selected elements to an existing group. Reports how many selected elements are incompatible, locked, or already there. Returns an assign_elements_to_group command for the eligible subset, with no phase changes. Requires a complete model read and never writes.",
    signature: "groupAssignmentReview(ctx: ScriptContext, spec: { ids: readonly string[]; group: string }): GroupAssignmentReview",
    example: layout('    const review = building.groupAssignmentReview(ctx, { ids: ["wall-1", "wall-2"], group: "grp-general" });\n    ctx.report("Group assignment review", review);'),
    topics: ["group", "bulk edit", "lock", "selection", "assignment"],
  },
  {
    name: "building.spaceInWalls",
    summary: "A room found from the walls around a point: the kernel traces the enclosure and refuses an open room in words; returns the space's id. Supports optional `use` (catalog id or `PinnedSpaceUse`) and `occupants`. It traces the walls in the script's model, so read them (reads.kinds: [\"wall\"]) unless the script draws them first; the kit stops with \"you didn't read walls\" otherwise.",
    signature: "spaceInWalls(ctx: ScriptContext, spec: { level: string; inside: PlanPoint; number?: string; name?: string; use?: SpaceUseInput; occupants?: number; id?: string }): string",
    example: layout(`${WALLS}\n    building.spaceInWalls(ctx, { level: "L1", inside: { x: units.ft(15), y: units.ft(10) }, number: "101", name: "Office", use: "office_space" });`),
    topics: ["rooms from walls", "find rooms", "room", "space", "trace rooms", "enclosure", "occupancy", "space use"],
  },
  {
    name: "building.wallGapRepairPreview",
    summary: "Finds one short straight wall-end extension that closes the room around the picked point, or explains why it cannot suggest one. Returns both wall ends, the measured gap, model records it would change, related records to review, and the existing move_line_end command. It never writes. Requires a complete model read so a partial slice cannot hide nearby walls or affected openings and spaces. See the wall-gap-review example.",
    signature: "wallGapRepairPreview(ctx: ScriptContext, spec: { level: string; inside: PlanPoint }): WallGapRepairPreview",
    example: layout('    const review = building.wallGapRepairPreview(ctx, { level: "L1", inside: { x: units.ft(9), y: units.ft(6) } });\n    ctx.report("Wall gap repair", review);'),
    topics: ["wall gap", "open room", "repair wall end", "room from walls"],
  },
  {
    name: "building.ceiling",
    summary: "A ceiling on a level at a height above it (`form`: flat ACT grid, soffit with vertical fascia skirt, cloud, sloped, or open_to_structure) with optional real-scale ACT `grid` (`preset: \"2x4\" | \"2x2\"` or custom `spacingX`/`spacingY`, `origin`, `rotationDeg`), `material`, and `holes`; returns its id. `height` is its underside; `thickness` (absent: its type's, else 20 mm) grows up from there. Ceilings brought in from an IFC file keep the file's thickness.",
    signature: "ceiling(ctx: ScriptContext, spec: { level: string; outline: readonly PlanPoint[]; height: Measure; thickness?: Measure; space?: string; form?: \"flat\" | \"sloped\" | \"cloud\" | \"soffit\" | \"open_to_structure\"; grid?: CeilingGridSpec; holes?: readonly (readonly PlanPoint[])[]; slope?: { directionDeg: number; pitch: number }; reference?: PlanPoint; typeId?: string; material?: string; id?: string }): string",
    example: layout(`${WALLS}\n    const office = building.spaceInWalls(ctx, { level: "L1", inside: { x: units.ft(15), y: units.ft(10) }, number: "101", name: "Office" });\n    const inside = [{ x: units.ft(1), y: units.ft(1) }, { x: units.ft(29), y: units.ft(1) }, { x: units.ft(29), y: units.ft(19) }, { x: units.ft(1), y: units.ft(19) }];\n    const ceiling = building.ceiling(ctx, { level: "L1", space: office, form: "flat", grid: { preset: "2x4", origin: { x: units.ft(1), y: units.ft(1) } }, material: "architecture.act_ceiling", outline: inside, height: units.ft(9) });\n    ctx.report("Ceiling", ceiling);`),
    topics: ["ceiling", "ceilings", "ceiling height", "ceiling thickness", "ceiling grid", "ceiling tile", "2x4", "2x2", "sloped ceiling", "soffit", "cloud", "acoustic tile", "gypsum ceiling", "reflected ceiling"],
  },
  {
    name: "building.setCeilingThickness",
    summary: "Set an existing ceiling's own thickness, up from its underside: its height (the underside a room reads) stays where it is. `null` takes its own thickness away, so it is drawn 20 mm thick as before. Drawn in 3D, the mesh export and IFC export.",
    signature: "setCeilingThickness(ctx: ScriptContext, ceilingId: string, thickness: Measure | null): void",
    example: KIT_EXAMPLE_SOURCES["ceiling-thickness"] ?? "",
    topics: ["ceiling", "ceiling thickness", "thick", "board", "acoustic tile", "gypsum ceiling", "ifc import", "resize"],
    searchPhrases: ["make the ceiling thicker", "change ceiling thickness", "set ceiling board thickness"],
  },
  {
    name: "building.ceilingTileCenter",
    summary: "Snaps a plan point to the exact center of the nearest real-scale ACT ceiling tile cell (full cell for 2'×4' LED troffers, or pass `{ deviceWidth: units.in(24), deviceDepth: units.in(24) }` for 2'×2' HVAC diffusers/grilles seated squarely inside half of a 2'×4' bay). Pass a ceiling id or `CeilingGridSpec`.",
    signature: "ceilingTileCenter(ctx: ScriptContext, ceilingOrGrid: string | CeilingGridSpec, near: PlanPoint, opts?: { deviceWidth?: Measure; deviceDepth?: Measure }): PlanPoint",
    example: layout(`${WALLS}\n    const grid = { preset: "2x4" as const, origin: { x: units.ft(2), y: units.ft(2) } };\n    const trofferAt = building.ceilingTileCenter(ctx, grid, { x: units.ft(8), y: units.ft(6) });\n    const diffuserAt = building.ceilingTileCenter(ctx, grid, { x: units.ft(14), y: units.ft(6) }, { deviceWidth: units.in(24), deviceDepth: units.in(24) });\n    ctx.report("Tile centers", \`troffer=\${trofferAt.x.value}mm diffuser=\${diffuserAt.x.value}mm\`);`),
    topics: ["ceiling grid", "ceiling tile", "snap to tile", "troffer", "diffuser", "register", "2x4", "2x2", "rcp", "reflected ceiling"],
  },
  {
    name: "building.copyToLevels",
    summary: "Copies placed parts, run segments, run fittings (taps hosted on copied trunks included) and ceilings or soffits from one level to one or more others as one edit: typical floors (Revit's Paste Aligned to Selected Levels). Name them by `ids`, or by id `prefixes` (`[\"sa-1b-\", \"sd-1b-\"]`: every part, run, fitting and ceiling read or made this run whose id starts so). Heights stay level-relative (a part's offset, a run's z and a ceiling's height are measured from the new level). Links among the copied elements are rewired to the copies; a link to anything left out becomes an open end in `openEnds`, unless it is rejoined to equipment already on the target level: a target's `linkTo` maps the source-level element to the one on that level (`{ level: l2, token: \"2b\", linkTo: { [ah1b.id]: ah2b.id } }`; the copy's port joins its same-named connector, refused in words when not at the same place, facing another way or incompatible in domain, system or size), or `rejoin: \"coincident\"` joins each open port to the one compatible, unjoined part connector at the same place on its level (none or several leaves it open with a `note`). Include `part` in `reads.kinds` for coincident matching so the search sees every candidate. Named targets take priority. Rejoined links are listed in `rejoined`. New ids replace the level token (`fromToken: \"1b\"` turns `sa-1b-main` into `sa-2b-main` on Level 2; a level's token defaults to `fromToken` with the source level's number swapped for the target's) or come from a target's `idMap`. Marks are cleared, or renumbered by the token with `marks: \"renumber\"` (`1B-SD-1` → `2B-SD-1`). Refused in words: an id that already exists, the source level as a target, a tap without its host, and a run piece that leaves its storey (a riser) on the source or a target level. See the copy-to-typical-floors example. A target's `dzMm` (mm or a length) sets that floor's copy higher or lower than the source (#1377): the copied runs, fittings, taps and parts move together as `routes.changeHeight` moves them, and a copied plumb piece joined to something that stays (a riser rejoined to that floor's air handler) stretches; the result lists it in `stretched`. Ceilings keep their height.",
    signature: "copyToLevels(ctx: ScriptContext, spec: CopyToLevelsSpec): CopyToLevelsResult",
    example: layout(`    const l1 = ctx.model.levels()[0]?.id ?? building.level(ctx, { name: "Level 1", elevation: units.ft(0) });
    const typical = building.level(ctx, { name: "Typical floor", elevation: units.ft(12) });
    const soffit = building.ceiling(ctx, { id: "soffit-1b-1", level: l1, form: "soffit", height: units.ft(9), outline: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(20), y: units.ft(0) }, { x: units.ft(20), y: units.ft(3) }, { x: units.ft(0), y: units.ft(3) }] });
    const copy = building.copyToLevels(ctx, { ids: [soffit], levels: [{ level: typical, token: "2b" }], fromToken: "1b" });
    ctx.report("Copied", { ids: copy.copies[0]?.ids, openEnds: copy.openEnds });`),
    topics: ["copy to levels", "typical floor", "typical floors", "paste aligned", "paste aligned to selected levels", "copy to level", "repeat floor", "copy ductwork", "copy runs", "copy parts", "copy soffits", "copy ceilings", "duplicate level", "multi-story", "open ends", "level token", "rejoin", "link to", "linkTo", "reconnect copy", "connect copy to equipment", "per-floor equipment", "air handler per floor", "coincident connector", "rejoin coincident", "height offset", "dzMm", "lower floor", "copy lower", "copy higher", "riser stretches"],
  },
  {
    name: "building.siteLocation",
    summary: "Reads the model's site geographic location, climate/weather reference, design-day conditions, true north angle, and derived ISA barometric pressure.",
    signature: "siteLocation(ctx: ScriptContext): SiteLocationReport",
    example: layout(`    const site = building.siteLocation(ctx);\n    ctx.report("Site", { trueNorthDeg: site.trueNorthDeg, barometricPressurePa: site.barometricPressurePa });`),
    topics: ["site", "location", "latitude", "longitude", "elevation", "climate", "weather", "epw", "design day", "barometric pressure", "thermal"],
  },
  {
    name: "building.setSiteLocation",
    summary: "Sets or updates geographic location (WGS84 lat/lon/elevation/timeZone), pinned climate/weather ref, and summer/winter design-day conditions on the model's site (`set_site_location`). Accepts typed `@permitzip/bim-units` measures for elevation, temperatures, and wind speed.",
    signature: "setSiteLocation(ctx: ScriptContext, spec: SetSiteLocationSpec): void",
    example: layout(`    building.setSiteLocation(ctx, {\n      location: { latitudeDeg: 37.5407, longitudeDeg: -77.436, elevation: units.ft(164), timeZoneOffsetHours: -5, label: "Richmond, VA" },\n      climate: { climateZone: "4A", stationId: "KRIC", stationName: "Richmond Intl AP" },\n      designConditions: [\n        { id: "summer-0.4", label: "Summer 0.4% Cooling", season: "summer", dryBulb: units.of("temperature", 95, "degF"), wetBulb: units.of("temperature", 76, "degF"), dailyRange: units.of("temperature_delta", 20, "delta_degF"), month: 7, day: 21 },\n        { id: "winter-99.6", label: "Winter 99.6% Heating", season: "winter", dryBulb: units.of("temperature", 14, "degF"), month: 1, day: 21 },\n      ],\n    });`),
    topics: ["site", "location", "latitude", "longitude", "elevation", "climate zone", "weather", "epw", "design day", "cooling", "heating", "thermal"],
  },
  {
    name: "building.spaceBoundaries",
    summary: "Extracts deterministic 3D analytical space boundaries (walls, floors, roofs/ceilings, hosted window/door sub-surfaces, outward normals, net/gross areas, WWR, watertight closure, reflex corners, and shading overhangs) for one space or the whole model.",
    signature: "spaceBoundaries<T extends string | undefined = undefined>(ctx: ScriptContext, spaceId?: T): T extends string ? SpaceAnalyticalBoundaries : BuildingSpaceBoundariesReport",
    example: layout(`    const bounds = building.spaceBoundaries(ctx);\n    ctx.report("Envelope totals", bounds.totals);`, '{ levels: true, kinds: ["space", "wall", "slab", "opening"] }'),
    topics: ["space", "boundaries", "3d surfaces", "envelope", "wwr", "window to wall ratio", "watertight", "convexity", "shading", "energyplus", "thermal"],
  },
  {
    name: "building.envelopeAudit",
    summary: "Audits all extracted 3D space boundaries for EnergyPlus/thermal readiness: flags non-convex spaces (reflex corners), unclosed spaces, ambiguous default heights, legacy text thermal values (U-values/SHGC), out-of-bounds or overlapping hosted openings, and overall WWR.",
    signature: "envelopeAudit(ctx: ScriptContext): EnvelopeAuditReport",
    example: layout(`    const audit = building.envelopeAudit(ctx);\n    ctx.report("Envelope audit", { totals: audit.totals, nonConvex: audit.nonConvexSpaces.length, legacyThermal: audit.legacyThermalValues.length });`, '{ levels: true, kinds: ["space", "wall", "slab", "opening"] }'),
    topics: ["envelope", "audit", "non-convex", "reflex", "unclosed", "u-value", "legacy text", "wwr", "energyplus", "thermal readiness"],
  },
  {
    name: "equipment.setPosition",
    summary: "Moves placed parts into the parked position with this id in each part's type. The position's parameter values are applied together. Travel positions describe a range and cannot be parked in.",
    signature: "setPosition(ctx: ScriptContext, partIds: string | readonly string[], position: string): void",
    example: layout(`${FOLDING_POSITIONS}\n    ctx.edit({ type: "save_part_types", types: [{ typeId: "example.folding-door", definition: b.build() }] });\n    const door = equipment.place(ctx, { level: "L1", type: "example.folding-door", at: { x: units.mm(0), y: units.mm(0) } });\n    equipment.setPosition(ctx, door.id, "folded");`),
    topics: ["named position", "parked pose", "folding door", "set_part_position"],
  },
  {
    name: "equipment.placeSubsystem",
    summary: "Places 2–100 authored native parts by exact type, level, service zone, measured coordinates, yaw and optional native mount. It doesn't select, size, connect or route equipment.",
    signature: "placeSubsystem(ctx: ScriptContext, members: readonly SubsystemMemberPlacement[]): readonly PlacedPart[]",
    example: KIT_EXAMPLE_SOURCES["native-subsystem-layout"] ?? "",
    topics: ["subsystem", "native equipment", "service zone", "assembly"],
  },
  {
    name: "equipment.reviewSubsystemAssembly",
    summary: "Review named service boundaries between separately defined native subsystem groups. A member belongs to one group and a connector can be assigned to only one boundary. Every declared boundary must have verified geometry and a reciprocal native connection for the assembly to pass. Reports its observed model revision; does not place, route or join anything.",
    signature: "reviewSubsystemAssembly(ctx: ScriptContext, input: NativeSubsystemAssembly): NativeSubsystemAssemblyReceipt",
    example: KIT_EXAMPLE_SOURCES["native-subsystem-layout"] ?? "",
    topics: ["subsystem assembly", "boundary", "native connectors", "reciprocal route", "service"],
  },
  {
    name: "equipment.reviewSubsystem",
    summary: "Reviews exact type, zone, mount, world connector pose and opening profile. Reports geometry separately from native continuity: alignment alone is unjoined, incompatible geometry never passes review, and an absent path is not a connection. Read levels and the part, part_type, run_segment, run_fitting and mep_system kinds or exact IDs.",
    signature: "reviewSubsystem(ctx: ScriptContext, recipe: NativeSubsystemRecipe): NativeSubsystemReceipt",
    example: KIT_EXAMPLE_SOURCES["native-equipment-interface"] ?? "",
    topics: ["subsystem", "connector", "route evidence", "service zone"],
  },
  {
    name: "equipment.place",
    summary: "Places one part (equipment, a fixture, a device) on a level; its connectors are route ends (`placed.connector(\"supply\")`). Pass `onWall` (`{ wall, along?, side?, toward?, offset? }` or `\"nearest\"`) to mount wall-hosted devices flush on the wall finish face with local `+Y` into the room so annotative symbols stay outside the wall thickness and follow wall edits. `height` is the part's base above the level; for the built-in panelboards and switchboards at version 2 (`builtin:panelboard-125-208-1ph@2`, `builtin:panelboard-225-480@2`, `builtin:panelboard-225-mcb@2`, `builtin:panelboard-225-480-mcb@2`, `builtin:switchboard-800-480@2`) that is the bottom of the enclosure, so a 30 in. load center with its top at 6'-6\" takes `height: units.in(48)`. Version 1 of those types drew the enclosure 300 mm above `height` and had no NEC 110.26(E) dedicated space; it stays readable for models that placed it, and placing it reports which version is current. Version 2 also carries the dedicated space above the enclosure (width and depth of the equipment, 6 ft up or to the structure above), so checks.clashes types ['dedicated_space'] flags a duct or pipe in it. Their working space (NEC 110.26(A)) is in front of the door: the part's +Y side, which the clearance data names face \"left\" (part frame: x along the part, y to its left). `onSlab` (a slab id) makes the slab its host. Over an opening in that slab its footprint decides: a curb or base whose edge bears on the slab round the opening (an exhaust fan over a shaft, a roof hatch) stands on the slab, and checks.clashes types ['placement'] passes it (an info note when the opening runs out past the footprint); one with none of the slab under its footprint is a floating-equipment warning that it is over an opening in its host slab, told apart from a host that is gone (see the fan-over-shaft-opening example). `values` names the type's instance parameters: a name it lacks is refused before any edit, saying what the type takes and how to declare it (an air terminal drawn with `parts.part` gets `airflow` and `room` from `part.terminalParams()`). Wall caps and intake hoods (`builtin:wall-cap-4@1`, `builtin:intake-hood-6@1`) mount on the outside face of a wall with `onWall: { wall, along, side }`.",
    signature: "place(ctx: ScriptContext, spec: { level: string; type: string; at?: PlanPoint; height?: Measure; rotationDeg?: number; mount?: Exclude<SubsystemMount, \"as_drawn\">; mark?: string; values?: Record<string, string | number | boolean>; onSlab?: string; onWall?: WallMountSpec | \"nearest\"; zone?: string; id?: string }): PlacedPart",
    example: route(`    const rtu = equipment.place(ctx, { level: "L1", type: "acme.rtu.10t", at: { x: units.ft(20), y: units.ft(10) }, mark: "RTU-1" });\n    routes.along(ctx, { level: "L1", domain: "duct", size: routes.rect(units.in(20), units.in(12)), system: { id: "sa-1", kind: "supply_air" }, from: rtu.connector("supply"), points: [{ x: units.ft(20), y: units.ft(0) }] });`),
    topics: ["place equipment", "rooftop unit", "rtu", "water heater", "panel", "fixture", "device", "wall mount", "wall host", "onWall", "onSlab", "slab host", "over an opening", "receptacle", "switch", "connect equipment", "library part", "built-in part", "panel mounting height", "panelboard height", "bottom of enclosure", "dedicated space", "NEC 110.26", "values", "has no parameter", "wall cap", "sidewall register"],
  },
  {
    name: "equipment.hostOnWall",
    summary: "Re-hosts existing placed parts flush onto a wall finish face (`wall_face` host), moving and orienting each part onto the finish face (`\"nearest\"` snaps each part to its closest wall) so wall-anchored symbols clear the wall thickness and follow future wall edits.",
    signature: "hostOnWall(ctx: ScriptContext, partIds: string | readonly string[], onWall?: WallMountSpec | \"nearest\", opts?: { maxDistance?: Measure }): readonly { partId: string; wallId: string; side: 1 | -1; stationMm: number }[]",
    example: layout(`    const w = building.wall(ctx, { level: "L1", from: { x: units.ft(0), y: units.ft(0) }, to: { x: units.ft(20), y: units.ft(0) } });\n    const r = equipment.place(ctx, { level: "L1", type: "builtin:duplex-receptacle@1", at: { x: units.ft(6), y: units.ft(0.5) }, height: units.in(18), mark: "R-1" });\n    equipment.hostOnWall(ctx, r.id, { wall: w, toward: { x: units.ft(6), y: units.ft(4) } });`),
    topics: ["wall host", "wall face", "rehost", "hostOnWall", "receptacle", "switch", "flush on wall", "mount on wall"],
  },
  {
    name: "documents.previewPublicationMetadata",
    summary: "Review client correspondence address, physical site location, official contact, contract ID and drawing code as separate sourced facts. Masked, pending and registry-only values are withheld from paper. The result is a read-only projection of an optional new publication draft.",
    signature: "previewPublicationMetadata(ctx: ScriptContext, input: PublicationMetadataInput): PublicationMetadataReview",
    example: layout(`    const source = { documentId: "practice-brief", revision: "2", digest: "sha256:fa2ee134ff539474ba407a18cd99666f07c54daa9eb7951056c61f2f52f189df",
      locator: { kind: "record" as const, key: "P1" } };
    const report = documents.previewPublicationMetadata(ctx, { claims: [{ field: "contract_id", state: "unconfirmed", aliasOf: "drawing_project_code", source }] });
    ctx.report("Publication evidence", report);`, '{ kinds: ["organization"] }'),
    topics: ["publication", "project metadata", "address", "contact", "contract", "project code", "title block", "draft", "mask"],
  },
  {
    name: "documents.stagePublicationMetadata",
    summary: "Stage the exact reviewed registry and an optional fresh native paper draft for ordinary model approval. This does not update existing sheets or issued packages. Re-review changed inputs before staging.",
    signature: "stagePublicationMetadata(ctx: ScriptContext, input: PublicationMetadataInput, digest: string): { readonly draftId?: string }",
    example: layout(`    const input = {
      claims: [],
      draft: { number: "G-705", name: "Unissued publication field review" },
    };
    const preview = documents.previewPublicationMetadata(ctx, input);
    ctx.note({ publicNote: "Stage a synthetic draft with unconfirmed fields withheld." });
    documents.stagePublicationMetadata(ctx, input, preview.digest);`, '{ kinds: ["organization", "sheet"] }'),
    topics: ["publication", "project metadata", "approval", "draft", "sourced metadata"],
  },
  {
    name: "equipment.changeType",
    summary: "Points placed equipment at another type. Each part stays where it is, with its mark and its connections. The new type supplies the geometry, the parameters and, for electrical equipment, the single-line symbol. A terminal whose new neck doesn't fit its run is refused; swap it with its run in one edit with `routes.resize({ retypeEnd })` (example `swap-terminal-neck-size`).",
    signature: "changeType(ctx: ScriptContext, spec: { parts: string | readonly string[]; type: string }): void",
    example: layout(`    const level = building.level(ctx, { name: "Level 1", elevation: units.ft(0) });\n    const placed = equipment.place(ctx, { level, type: "builtin:disconnect-fused-60-480@1", at: { x: units.ft(8), y: units.ft(4) }, mark: "P2", values: { panel_name: "P2" } });\n    equipment.changeType(ctx, { parts: placed.id, type: "builtin:panelboard-225-mcb@2" });`),
    topics: ["change type", "panelboard", "swap disconnect", "single line", "symbol", "equipment type"],
  },
  {
    name: "equipment.changeLevel",
    summary: "Moves placed parts (equipment, fans, heat pumps, terminals, fixtures, devices) to another level in one edit (`set_part_level`). Each keeps its id, type, mark, values, plan position, rotation, the service links it feeds or is served by, and the runs joined to it. `keep: \"offset\"` (default) keeps its height above the level, so it goes up or down with the level change and a plumb riser joined to it stretches or shrinks; `keep: \"elevation\"` keeps where it is in the building and works out its height above the new level. `onSlab` names the slab it stands on at the new level (null: none); left out, its host is kept, and a part that stood on its slab is refused if it wouldn't still stand on it. A level duct or pipe, or a fitting, joined to it that would have to move with it and stay on the old level is refused, naming the connector and the run. Returns each part's new height above the level and elevation, mm. Not delete-and-place: nothing is rebuilt (example `change-level`).",
    signature: "changeLevel(ctx: ScriptContext, spec: { parts: string | PlacedPart | readonly (string | PlacedPart)[]; level: string; keep?: \"offset\" | \"elevation\"; onSlab?: string | null }): { levelId: string; keep: \"offset\" | \"elevation\"; parts: readonly { id: string; fromLevelId: string; offsetMm: number; elevationMm: number }[] }",
    example: KIT_EXAMPLE_SOURCES["change-level"] ?? "",
    topics: ["change level", "changeLevel", "set_part_level", "move to another level", "move to level", "relevel", "re-level", "roof lowered", "new roof level", "move roof equipment", "rooftop equipment", "keep elevation", "keep offset", "onSlab", "cap slab", "service link kept", "level revision", "wrong level"],
  },
  {
    name: "documents.reviewAudienceDates",
    summary: "Preview dates explicitly scoped for one receiving audience. Fixed dates and calendar-day offsets keep their meaning. Business days need explicit nonworking weekdays, holidays and coverage. The starting date is day zero in either direction. A missing event remains pending, an estimate stays a window, and other audiences’ dates and sources are omitted. The caller must enforce access before handing data to the script. It does not send or change anything.",
    signature: "reviewAudienceDates(input: AudienceCalendarInput): AudienceCalendarReview",
    example: layout(`    const source = { documentId: "example-brief", revision: "3", locator: "Date notes" };
    const report = documents.reviewAudienceDates({
      audience: "consultant",
      terms: [{ id: "markups", audience: "consultant", label: "Consultant markups",
        terms: { agreementId: "CONSULT-15", wording: "Two business days after receipt." }, source,
        rule: { kind: "business-days", days: 2, from: { kind: "event", eventId: "receipt" },
          calendar: { source: { documentId: "calendar", revision: "1", locator: "January" },
            from: "2027-01-01", through: "2027-01-31", nonworkingWeekdays: [6, 7], holidays: ["2027-01-11"] } } }],
      events: [{ id: "receipt", audience: "consultant", date: "2027-01-08", source }],
    });
    ctx.report("Consultant dates for review", report);`),
    topics: ["calendar", "dates", "business days", "holidays", "pending event", "estimate", "audience", "consultant"],
  },
  {
    name: "documents.issueVariantPlan",
    summary: "Preview the named inclusion list of native plan walls and static paper notes on the working model. The saved-snapshot CLI independently verifies and draws the two PDFs. Scripts cannot pin, print, sign or issue the model.",
    signature: "issueVariantPlan(ctx: ScriptContext, selection: IssueVariantSelection): IssueVariantPlan",
    example: KIT_EXAMPLE_SOURCES["issue-variants"] ?? "",
    topics: ["issue variants", "owner", "submission", "drawing set", "scope", "preflight"],
  },
  {
    name: "documents.deliverableMatrix",
    summary: "Expand the declared deliveries by phase and discipline. Distinguish missing, waived, received and reviewed against exact artifact pins (with optional verified document evidence anchors). Signed standing is reserved for the trusted host and cannot be supplied by a script.",
    signature: "deliverableMatrix(ctx: ScriptContext, template: DeliverableTemplate, evidence?: DeliverableEvidence): DeliverableMatrix",
    example: KIT_EXAMPLE_SOURCES["deliverable-matrix"] ?? "",
    topics: ["deliverable matrix", "phase", "discipline", "expected sheets", "waiver", "review"],
  },
  {
    name: "documents.designFactEvidence",
    summary: "Read one saved native design fact's value, version and public evidence pins. Planned edits, signatures and private notes are not used.",
    signature: "designFactEvidence(ctx: ScriptContext, fact: DesignFactKey): readonly DesignFactPin[]",
    example: `import { defineScript, documents } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { kinds: ["determination"] },
  parameters: {},
  run(ctx) {
    ctx.report("Saved design basis", documents.designFactEvidence(ctx, {
      subjectKind: "model", subjectId: null, key: "design.nominal_clearance",
    }));
  },
});`,
    topics: ["feasibility", "design variance", "fact", "determination", "frozen baseline"],
  },
  {
    name: "documents.phaseReadiness",
    summary: "Review declared phase dependencies and exact deliverable inputs. Show which independent phases can proceed and which still need a joint freeze or a recipient's matching handoff receipt. This report does not authorize an issue or send files.",
    signature: "phaseReadiness(ctx: ScriptContext, args: { readonly template: DeliverableTemplate; readonly plan: PhaseReadinessPlan; readonly deliveries?: DeliverableEvidence; readonly readiness?: PhaseReadinessEvidence }): PhaseReadinessReport",
    example: KIT_EXAMPLE_SOURCES["phase-readiness"] ?? "",
    topics: ["phase readiness", "freeze", "prerequisite", "blocked", "handoff", "path to readiness"],
  },
  {
    name: "documents.issuedDeliverableReceipt",
    summary: "Use a retained drawing-set manifest and the digest from its exact issued page to cite receipt of the sheet. Being issued does not mean signed.",
    signature: "issuedDeliverableReceipt(scope: DeliverableScope, manifest: IssuedDeliverableSheetManifest, file: { readonly modelId: string; readonly sheetId: string; readonly digest: string }): DeliverableReceipt",
    example: KIT_EXAMPLE_SOURCES["deliverable-matrix"] ?? "",
    topics: ["deliverable", "issue manifest", "exact sheet receipt", "digest", "drawing set"],
  },
  {
    name: "documents.technicalRoomFit",
    summary: "Compares two named native plan regions against the same placed equipment, orientation, named inlets, service clearance geometry and pinned drawing basis. Measures plan containment only and explicitly reports what cannot be checked.",
    signature: "technicalRoomFit(ctx: ScriptContext, input: TechnicalRoomFitSpec): TechnicalRoomFitReport",
    example: KIT_EXAMPLE_SOURCES["technical-room-fit"]!,
    topics: ["technical room", "equipment fit", "space", "service clearance", "inlet", "plan variants"],
  },
  {
    name: "documents.titleBlockDefinition",
    summary: "Validates a right- or bottom-edge graphic `TitleBlockDefinition` (accepts `Measure` or mm) with composable vector `graphic` slots and `{field}` bindings for `documents.sheet` / `documents.setSheet`. A graphic panel takes `images` (a logo: a PNG/JPEG `data:` URI of at most 64,000 characters, at most 4 a panel, top-left `x`/`y` in mm from the panel's top-left, y down, and a `width` and/or `height`; the other follows the picture's shape), printed in its own colours under the panel's linework and cut to the panel (example `sheet-cover-logo`). `fonts` take only faces the host serves (`documents.titleBlockFonts`).",
    signature: "titleBlockDefinition(spec: TitleBlockDefinitionSpec): TitleBlockDefinitionRef",
    example: layout(`    const tb = documents.titleBlockDefinition({ orientation: "bottom", stripHeight: units.mm(55), slots: [{ kind: "graphic", texts: [{ field: "sheet_number", x: 10, y: 34, capMm: 10 }] }] });\n    documents.sheet(ctx, { number: "A-101", name: "Plan", titleBlockRow: tb });`),
    topics: ["title block", "graphic title block", "bottom title block", "sheet border", "title block logo", "title block image", "logo in title block", "panel picture"],
  },
  {
    name: "documents.placeImage",
    summary: "Places a picture (a logo, a stamp graphic, a photo) on a sheet, kept in the model so it prints in the sheet SVG, the PDF, Print Proof's scene and the editor with no workspace file. `at` is its top-left corner in paper mm from the sheet's top-left, y down (the frame `documents.place` uses). Give `width` and/or `height`: one given, the other follows the picture's shape; both, it fits inside that box from its top-left (`keepAspect: false` stretches it). `uri` is a `data:image/png;base64,…` or `data:image/jpeg;base64,…` URI of at most 200,000 characters (about 145 KB); SVG is refused (a PDF embeds PNG and JPEG only: export the logo as a PNG at about 300 dpi). The picture prints in its own colours (greyed on a black-only print) under the sheet's linework; the rest of the sheet stays black on white. Returns `{ id, widthMm, heightMm, widthPx, heightPx, dpi }` (example `sheet-cover-logo`).",
    signature: "placeImage(ctx: ScriptContext, sheet: string, spec: SheetImageSpec): PlacedSheetImage",
    example: KIT_EXAMPLE_SOURCES["sheet-cover-logo"]!,
    topics: ["image", "picture", "logo", "raster", "png", "jpeg", "photo", "cover sheet", "place image", "insert image", "sheet image", "picture on a sheet", "logo on a sheet", "company logo", "firm logo", "bitmap", "data uri"],
  },
  {
    name: "documents.pictureInfo",
    summary: "A `data:` URI picture's format and pixel size (`{ mime, widthPx, heightPx, bytes }`), or a refusal in words saying why a sheet can't print it (SVG, not PNG/JPEG, damaged, a link, over 200,000 characters). Use it to size a logo before `documents.placeImage`.",
    signature: "pictureInfo(ctx: ScriptContext, uri: string): PictureInfo",
    example: layout(`    const info = documents.pictureInfo(ctx, "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC");
    ctx.report("Picture", info);`, "{ ids: [] }"),
    topics: ["image", "picture", "logo", "pixel size", "png", "jpeg", "dpi"],
  },
  {
    name: "documents.titleBlockFonts",
    summary: "The font faces this MutinyBIM serves for title blocks, each `{ family, weight, file, capHeight }` ready for a title block definition's `fonts` (`display`, `displayBold`, `body`): Liberation Sans 400 and 700 (the default), Jost 500 and 700, Questrial 400 (all SIL Open Font License). A title block prints only a face the host serves; fonts can't be uploaded, and any other `file` fails when the sheet prints.",
    signature: "titleBlockFonts(ctx: ScriptContext): readonly TitleBlockFontFace[]",
    example: layout(`    const fonts = documents.titleBlockFonts(ctx);
    const jost = fonts.filter((f) => f.family === "Jost");
    const tb = documents.titleBlockDefinition({ fonts: { display: jost[0]!, displayBold: jost[1]!, body: fonts[0]! }, slots: [{ kind: "graphic", heightMm: 30, texts: [{ text: "SAMPLE STUDIO", x: 4, y: 12, capMm: 4, font: "displayBold" }] }, { kind: "revisions" }] });
    documents.sheet(ctx, { number: "G-001", name: "Cover", titleBlockRow: tb });`),
    topics: ["font", "fonts", "typeface", "title block font", "custom font", "font upload", "jost", "questrial", "liberation sans"],
  },
  {
    name: "documents.sheet",
    summary: "Creates a sheet (number, name, `titleBlock` or `titleBlockRow`, title block `fields`, optional `discipline`, `group`, `sortOrder`); returns its id. A number takes up to 40 characters, a name up to 200 (a view's name up to 120); bim_check_output warns about a longer literal before the run. `discipline` takes the same ids as a view (`architecture`, `structure`, `civil`, `mechanical`, `plumbing`, `electrical`, `fire_protection`, `general`, and add-ons' ids); an id the model doesn't know is refused with the closest ones (`structural` → `structure`). Built-ins: ARCH D (default), ANSI B, ISO A0–A4 (`iso_a0_mutinybim`..`iso_a4_mutinybim`). A long name or field value fits its title block slot: it wraps at word boundaries where the slot has room, then shrinks to no less than 1.8 mm text, the same on screen and in the PDF; one that still does not fit prints cut short and `documents.proofSheet` reports `title_block_overflow` (example `title-block-fit`).",
    signature: "sheet(ctx: ScriptContext, spec: { number: string; name: string; titleBlock?: TitleBlock; titleBlockRow?: TitleBlockDefinitionRef; fields?: Record<string, string>; discipline?: string; group?: string; sortOrder?: number; id?: string }): string",
    example: layout(`    documents.sheet(ctx, { number: "M-101", name: "Mechanical plan, Level 1", titleBlock: "iso_a1_mutinybim", discipline: "mechanical", group: "Mechanical", sortOrder: 401 });`),
    topics: ["sheet", "drawing", "title block", "sheets", "sheet group", "sheet discipline", "discipline id", "structure", "structural", "sort order", "ISO 216", "DIN A", "title block fields", "long project name", "long sheet title", "text fit", "wrap", "shrink"],
  },
  {
    name: "documents.setSheet",
    summary: "Updates a sheet's number, name, `titleBlock`, `titleBlockRow` (`null` clears custom row), fields, revisions, or `discipline` / `group` / `sortOrder`. A new `discipline` must be an id the model may store (`structure`, not `structural`); a sheet keeps a discipline it already carries.",
    signature: "setSheet(ctx: ScriptContext, sheetId: string, changes: { number?: string; name?: string; titleBlock?: TitleBlock; titleBlockRow?: TitleBlockDefinitionRef | null; fields?: Record<string, string>; fieldReplace?: Record<string, readonly TextReplaceOp[]>; revisions?: readonly { number: string; date: string; description: string }[]; revisionPatch?: { upsert?: readonly { number: string; date: string; description: string }[]; remove?: readonly string[]; replace?: readonly { number: string; replace: readonly TextReplaceOp[] }[] }; discipline?: string | null; group?: string | null; sortOrder?: number | null }): void",
    example: layout(`    const s = documents.sheet(ctx, { number: "M-101", name: "Mechanical plan", group: "Mechanical" });\n    documents.setSheet(ctx, s, { name: "Mechanical plan, Level 1", discipline: "mechanical", sortOrder: 401, fields: { drawn_by: "KE" } });\n    documents.setSheet(ctx, s, { discipline: null, group: null, sortOrder: null });`),
    topics: ["sheet", "rename", "title block fields", "sheet group", "sort order", "change sheet discipline", "sheet discipline", "discipline id"],
  },
  {
    name: "documents.inspectSheet",
    summary: "Returns normalized `SheetSummary` metadata for one sheet looked up by id, number, or title, reading `sheet.props` cleanly (`id`, `number`, `title`, `discipline`, `group`, `sortOrder`, `titleBlock`, `titleBlockSource`, `titleBlockRow`, `paperMm`, `fields`, `viewportCount`). `titleBlock` is the title block the sheet prints with: an attached library or custom title block's name (`titleBlockSource: \"library\"`, with its `titleBlockRow` id and revision), else the built-in id such as `arch_d_mutinybim`.",
    signature: "inspectSheet(ctx: ScriptContext, sheetRef: string): SheetSummary",
    example: layout(`    documents.sheet(ctx, { number: "M-101", name: "Mechanical plan, Level 1", discipline: "mechanical", group: "Mechanical", sortOrder: 401 });\n    const info = documents.inspectSheet(ctx, "M-101");\n    ctx.report("Sheet metadata", { id: info.id, discipline: info.discipline, group: info.group, viewportCount: info.viewportCount });`, '{ levels: true, kinds: ["sheet", "viewport"] }'),
    topics: ["sheet", "inspect sheet", "sheet metadata", "discipline", "sheet group", "sort order", "viewport count", "title block", "custom title block", "library title block", "paper size"],
  },
  {
    name: "documents.sheets",
    summary: "Lists normalized `SheetSummary` metadata (`id`, `number`, `title`, `discipline`, `group`, `sortOrder`, `titleBlock` (the one it prints with: a library title block's name, else the built-in id), `titleBlockSource`, `titleBlockRow`, `paperMm`, `fields`, `viewportCount`) for every live sheet in the model, sorted by `sortOrder` then numeric sheet number.",
    signature: "sheets(ctx: ScriptContext): readonly SheetSummary[]",
    example: layout(`    documents.sheet(ctx, { number: "M-101", name: "Mechanical plan", discipline: "mechanical", sortOrder: 401 });\n    documents.sheet(ctx, { number: "P-101", name: "Plumbing plan", discipline: "plumbing", sortOrder: 601 });\n    const list = documents.sheets(ctx);\n    ctx.report("Sheets", list.map((s) => ({ number: s.number, discipline: s.discipline, viewports: s.viewportCount })));`, '{ levels: true, kinds: ["sheet", "viewport"] }'),
    topics: ["sheets", "list sheets", "sheet index", "sheet metadata", "discipline", "sort order"],
  },
  {
    name: "documents.planView",
    summary: "A floor plan of one level (discipline, scale, `viewTopRef`: \"level_above\" | \"associated_level\" | \"unlimited\", `viewTop`/`cutHeight`/`viewBottom`/`viewDepth`, `browserGroup`, `sortOrder`, detailLevel, symbolScale, showLineCodes, `offsetStackedRuns`/`stackedRunSpacingMm`/`stackedRunCallout` (wall-clear stacked-run offsets & chase tags), `showReferenceDisciplines`, per-category/service overrides incl. singleLineBelow, `hideDrafting`); returns the view id. A plan with a `discipline` prints another discipline's members (beams, columns, walls, slabs, footings) halftone as reference, without their automatic labels (a mechanical plan over steel framing shows the beams, not their sizes); list that discipline in `showReferenceDisciplines` (`[\"structure\"]`, or `[\"all\"]`) or give the members a category override that sets their tone (`{ structure: { halftone: false } }`) to print them. `discipline` is an id such as `mechanical` or `structure` (not `structural`); an id the model doesn't know is refused with the closest ones. `hideDrafting: [\"tags\"]` hides every tag, placed tags from `documents.tag`/`documents.autoTag` included, as well as equipment labels & automatic marks; granular toggles (`\"run_labels\"`/`\"pipe_labels\"`, `\"run_insulation\"`, `\"part_marks\"`, `\"space_labels\"`/`\"room_labels\"`, `\"explicit_tags\"`) hide classes independently while keeping insulation in model/schedules; enlarged-plan callouts stay until `\"callouts\"` is listed. Ceiling plans take the same fields (`offsetStackedRuns: true` opts in on RCPs). Under-slab note: `viewBottom` is signed height above level (negative for under-slab drains); `viewDepth` is always non-negative (`viewDepthMm >= 0`, extra depth below `viewBottom`).",
    signature: "planView(ctx: ScriptContext, spec: PlanViewSpec): string",
    example: layout(`    documents.planView(ctx, { level: "L1", name: "Level 1 - Plumbing", discipline: "plumbing", scale: 48, viewTopRef: "level_above", viewBottom: units.ft(-4), viewDepth: units.ft(0), browserGroup: "Plumbing", sortOrder: 300, detailLevel: "medium", offsetStackedRuns: true, stackedRunSpacingMm: 1.8, stackedRunCallout: true });`),
    topics: ["view", "plan", "floor plan", "view range", "under-slab", "underslab", "below slab", "viewBottom", "viewDepth", "viewDepthMm", "level above", "browser group", "sort order", "detail level", "symbolScale", "annotative", "single line", "double line", "line code", "stacked runs", "offsetStackedRuns", "stackedRunSpacingMm", "stackedRunCallout", "wall chase", "chase tag", "schematic offset", "section references", "reference disciplines", "beam sizes on mechanical plan", "structural labels", "member labels", "tags", "callouts", "hide drafting", "run_labels", "pipe_labels", "run_insulation", "part_marks", "space_labels", "room_labels", "explicit_tags", "hide pipe labels", "hide room labels", "hide insulation"],
  },
  {
    name: "documents.planPicks",
    summary: "Lists the authored elements a saved floor or reflected ceiling plan's drawing can pick at a model point, best first, using its crop and visibility. Requires a complete model read. Does not read linked models, live camera state or editor selection locks. See the plan-picks example.",
    signature: "planPicks(ctx: ScriptContext, spec: { view: string; at: PlanPoint; tolerance?: Measure }): readonly { id: string; kind: string }[]",
    example: layout(`    ctx.note({ publicNote: "Create a sample wall and plan to review overlapping picks." });\n${WALLS}\n${PLAN}\n    ctx.report("Plan picks", documents.planPicks(ctx, { view: plan, at: { x: units.ft(15), y: units.ft(0) } }));`, "{ all: true }"),
    topics: ["overlap", "pick", "selection", "floor plan", "plan drawing"],
  },
  {
    name: "documents.setView",
    summary: "Changes a view's `viewTopRef` (\"level_above\" | \"associated_level\" | \"unlimited\"), `viewTop`/`cutHeight`/`viewBottom`/`viewDepth`, `browserGroup`, `sortOrder`, detail level (coarse/medium/fine), visual style, annotative `symbolScale` (0.5–3.0), inline service codes, `offsetStackedRuns`/`stackedRunSpacingMm`/`stackedRunCallout` (stacked-run offsets & chase callouts), `showReferenceDisciplines`, scale, discipline, per-category/service graphics overrides (incl. singleLineBelow), drafting visibility (`hideDrafting`), or partial live-diagram `diagramHints` (merged into `view.props.diagram.hints`, e.g. `compact`, `maxWidthMm`, `labels`, `textOffsets`, `pins`; refused on non-diagram views). `siteImagery` (floor plans: the site aerial under the linework and on its sheets; `true`, `{ opacityPct, halftone }`, or `null`); `hideDrafting: [\"tags\"]` hides equipment labels & marks; granular toggles (`\"run_labels\"`/`\"pipe_labels\"`, `\"run_insulation\"`, `\"part_marks\"`, `\"space_labels\"`/`\"room_labels\"`, `\"explicit_tags\"`) hide classes independently; enlarged-plan callouts stay until `\"callouts\"` is listed. Under-slab views use negative `viewBottom` and `viewDepth >= 0`.",
    signature: "setView(ctx: ScriptContext, viewId: string, changes: ViewChanges): void",
    example: layout(`    const plan = documents.planView(ctx, { level: "L1", name: "Level 1 - Plumbing", discipline: "plumbing" });\n    documents.setView(ctx, plan, { viewTopRef: "level_above", viewBottom: units.ft(-4), viewDepth: units.ft(0), browserGroup: "Plumbing", sortOrder: 300, detailLevel: "medium", showLineCodes: true, offsetStackedRuns: true, stackedRunSpacingMm: 1.8, stackedRunCallout: true, scale: 48 });\n    documents.setView(ctx, plan, { hideDrafting: ["tags"] });`),
    topics: ["view", "view range", "under-slab", "viewBottom", "viewDepth", "viewDepthMm", "level above", "browser group", "sort order", "detail level", "symbolScale", "annotative", "category overrides", "single line", "double line", "schematic", "line code", "stacked runs", "offsetStackedRuns", "stackedRunSpacingMm", "stackedRunCallout", "wall chase", "chase tag", "schematic offset", "section references", "tags", "callouts", "hide drafting", "enlarged plan", "diagramHints", "diagram hints", "compact", "maxWidthMm", "run_labels", "pipe_labels", "run_insulation", "part_marks", "space_labels", "room_labels", "explicit_tags", "hide pipe labels", "hide room labels", "hide insulation", "site imagery", "aerial", "ortho underlay"],
  },
  {
    name: "documents.viewTemplate",
    summary: "Creates or updates a reusable first-class view template (`kind: \"view_template\"`) locking any combination of `view_range`, `category_overrides`, `detail_level`, `visual_style`, `discipline`, `annotations`, and pack-owned `pack_props` (such as `circuitGraphics`). `hideDrafting` is copied onto bound views when `category_overrides` is locked; `\"tags\"` hides every tag (placed ones included; `\"explicit_tags\"` hides only the placed ones), and enlarged-plan callouts stay until `\"callouts\"` is listed.",
    signature: "viewTemplate(ctx: ScriptContext, spec: ViewTemplateSpec): string",
    example: layout(`    const tpl = documents.viewTemplate(ctx, { name: "Mech — HVAC Plan", viewTypes: ["floor_plan"], locks: ["view_range", "discipline"], discipline: "mechanical", viewTopRef: "level_above", cutHeight: units.ft(4) });\n    const plan = documents.planView(ctx, { level: "L1", name: "L1 Mechanical", viewTemplate: tpl });`),
    topics: ["view template", "template", "view range", "level above", "category overrides", "standard", "firm library", "pack props", "tags", "callouts", "hide drafting"],
  },
  {
    name: "documents.applyViewTemplate",
    summary: "Bind a template by ID or name to one or more views. Pass null to detach and keep settings, or add { reset: true } to restore local settings.",
    signature: "applyViewTemplate(ctx: ScriptContext, viewRef: string | readonly string[], templateRef: string | null, opts?: DetachViewTemplateOptions): void",
    example: layout(`    const tpl = documents.viewTemplate(ctx, { name: "Elec Power", locks: ["discipline", "annotations"], discipline: "electrical", hideDeviceMarks: true });\n    const p1 = documents.planView(ctx, { level: "L1", name: "L1 Power" });\n    documents.applyViewTemplate(ctx, p1, tpl);`),
    topics: ["view template", "apply template", "detach template", "view", "reset"],
  },
  {
    name: "documents.detachViewTemplate",
    summary: "Detach from one or more views, keeping resolved settings. Use { reset: true } to restore local settings.",
    signature: "detachViewTemplate(ctx: ScriptContext, viewRef: string | readonly string[], opts?: DetachViewTemplateOptions): void",
    example: layout(`    const tpl = documents.viewTemplate(ctx, { name: "Mech Plan", locks: ["discipline", "detail_level"], discipline: "mechanical", detailLevel: "fine" });\n    const p1 = documents.planView(ctx, { level: "L1", name: "L1 Mech", viewTemplate: tpl });\n    documents.detachViewTemplate(ctx, p1);`),
    topics: ["view template", "detach template", "unlink template", "bake template", "preserve settings", "reset", "view"],
  },
  {
    name: "documents.viewTemplates",
    summary: "Lists all active view templates in the model with their locks, applicable view types, library source id, and bound view ids.",
    signature: "viewTemplates(ctx: ScriptContext): readonly ViewTemplateSummary[]",
    example: layout(`    const templates = documents.viewTemplates(ctx);\n    ctx.report("View templates", { count: templates.length, names: templates.map((t) => t.name) });`),
    topics: ["view template", "list templates", "audit view"],
  },
  {
    name: "documents.deleteViewTemplate",
    summary: "Delete a template by ID or name. Bound views keep their resolved settings.",
    signature: "deleteViewTemplate(ctx: ScriptContext, templateRef: string): void",
    example: layout(`    const tpl = documents.viewTemplate(ctx, { name: "Temp Plan Template", locks: ["discipline"], discipline: "electrical" });\n    documents.deleteViewTemplate(ctx, tpl);`),
    topics: ["view template", "delete template", "remove template"],
  },
  {
    name: "documents.viewSettings",
    summary: "Inspects a view's effective settings (resolved through any bound `view_template`, returning `viewTemplateId`, `viewTemplateName`, `lockedGroups`, effective view range low/high mm & auto top description, browserGroup, sortOrder, and categoryOverrides).",
    signature: "viewSettings(ctx: ScriptContext, viewRef: string): ViewSettingsReport",
    example: layout(`${PLAN}\n    const info = documents.viewSettings(ctx, plan);\n    ctx.label(\`\${info.name}: top \${info.viewRange.effectiveHighMm} mm\`);`),
    topics: ["view settings", "view template", "view range", "audit view", "rcp", "ceiling plan", "browser group", "inspect view"],
  },
  {
    name: "documents.ceilingView",
    summary: "A reflected ceiling plan of one level; returns the view's id. Takes the same fields as a floor plan, including `cutHeight`, `viewTopRef`, below-cut floor-plan screening, and `hideDrafting`.",
    signature: "ceilingView(ctx: ScriptContext, spec: CeilingViewSpec): string",
    example: layout(`    documents.ceilingView(ctx, { level: "L1", name: "Level 1 - RCP", scale: 48, showFloorUnderlay: true });`),
    topics: ["view", "ceiling", "rcp", "lighting plan", "doors", "below cut"],
  },
  {
    name: "documents.sectionView",
    summary: "A vertical building section cut from `from` to `to` (direction +1 left / -1 right, depth default 20 ft); supports `referencingView`, `showInDisciplines` (e.g. `[\"architecture\"]` to filter which discipline plans print the section marker), `categoryOverrides` (e.g. `{ pipe: { detailLevel: \"fine\" } }`), `headExt`/`tailExt`, `splitGap`, explicit `crop`, and `levelLeftExtMm`/`levelRightExtMm`. `crop` is `{ from: { x, y }, to: { x, y } }` in the section's own frame, as lengths: x is the distance along the cut from `from` toward `to` (0 at `from`; negative is behind it), y is the elevation above project zero (model z, not above a level); either corner order. Example: `crop: { from: { x: units.ft(-2), y: units.ft(-1) }, to: { x: units.ft(32), y: units.ft(14) } }` shows 2 ft before the cut's start to 32 ft along it, from 1 ft below project zero to 14 ft above. Returns the view's id.",
    signature: "sectionView(ctx: ScriptContext, spec: VerticalViewSpec): string",
    example: layout(`${WALLS}\n    const sec = documents.sectionView(ctx, { name: "Building Section A-A", from: { x: units.ft(0), y: units.ft(10) }, to: { x: units.ft(30), y: units.ft(10) }, direction: 1, depth: units.ft(15), scale: 48, splitGap: true, showInDisciplines: ["architecture"], crop: { from: { x: units.ft(-2), y: units.ft(-1) }, to: { x: units.ft(32), y: units.ft(14) } } });\n    const sheet = documents.sheet(ctx, { number: "A-301", name: "Sections" });\n    documents.place(ctx, sheet, sec, { x: units.mm(400), y: units.mm(300) });`),
    topics: ["view", "section", "section cut", "building section", "section marker", "split gap", "level lines", "discipline filter", "section crop", "crop", "crop box"],
  },
  {
    name: "documents.elevationView",
    summary: "An interior or exterior elevation looking from `from..to` (direction +1 left / -1 right, depth default 20 ft); supports `referencingView`, `showInDisciplines`, and `categoryOverrides`. Its live clickable NCS elevation marker (circle + pointer arrow with auto-updating detail#/sheet# head) prints automatically on overlapping plans. Returns the view's id.",
    signature: "elevationView(ctx: ScriptContext, spec: VerticalViewSpec): string",
    example: layout(`${WALLS}\n    const elev = documents.elevationView(ctx, { name: "South Exterior Elevation", from: { x: units.ft(-4), y: units.ft(-6) }, to: { x: units.ft(34), y: units.ft(-6) }, direction: 1, depth: units.ft(30), scale: 48, showInDisciplines: ["architecture"] });\n    const sheet = documents.sheet(ctx, { number: "A-301", name: "Exterior Elevations" });\n    documents.place(ctx, sheet, elev, { x: units.mm(400), y: units.mm(300) });`),
    topics: ["view", "elevation", "interior elevation", "exterior elevation", "elevation marker", "discipline filter"],
  },
  {
    name: "documents.view3d",
    summary: "A saved 3D view with its 3D crop box, live projection (`perspective` or `orthographic`), and camera (`lookFrom` corner/side preset or explicit `eye`/`target`, vertical lens angle `fovDeg` in 5–120°, and `orthoHeight`). `fitElements` (or `fitRegion`) fits the crop box to those elements, grown to the levels and grid lines around them, and the camera aims at that box; give an explicit `cropBox` instead to set it exactly. With neither, the box is the whole model: its plan extent, from a foot under its deepest body (a basin, pit, sump or footing set below the lowest level; otherwise a foot under the lowest level) up to a storey above its top level (or a foot past anything higher). Printed and rendered, it clips to the box, draws floor slabs (with their holes and slopes), roofs and ceilings as solids whose edges print and which hide what is behind them, and shows linked models as halftone context. Returns the view's id. Worked examples: `pipe-iso-in-context`, `printed-3d-floors`.",
    signature: "view3d(ctx: ScriptContext, spec: View3dSpec): string",
    example: layout(`${WALLS}\n    const v = documents.view3d(ctx, { name: "South-East Perspective", lookFrom: "south_east", fovDeg: 55, projection: "perspective" });\n    const sheet = documents.sheet(ctx, { number: "A-501", name: "3D Views" });\n    documents.place(ctx, sheet, v, { x: units.mm(420), y: units.mm(300) });`),
    topics: ["view", "3d view", "camera", "perspective", "orthographic", "field of view", "fov", "isometric", "3d crop box", "fit elements", "pipe iso", "coordination iso", "linked model context", "zoom to selection", "printed 3d view", "hidden line", "floor in 3d", "roof in 3d", "ceiling in 3d"],
  },
  {
    name: "documents.setCamera3d",
    summary: "Updates a saved 3D view's camera (`fovDeg` 5–120°, `lookFrom`, `eye`/`target`, `orthoHeight`, or `projection`), preserving any unspecified fields from its current camera.",
    signature: "setCamera3d(ctx: ScriptContext, view: string, camera: Camera3dSpec): void",
    example: layout(`${WALLS}\n    const v = documents.view3d(ctx, { name: "Entry 3D", lookFrom: "south_west", projection: "perspective" });\n    documents.setCamera3d(ctx, v, { fovDeg: 65 });`),
    topics: ["view", "3d view", "camera", "field of view", "fov", "lens", "perspective", "orthographic"],
  },
  {
    name: "documents.enlargedPlan",
    summary: "A Revit-style enlarged plan in one step: creates a cropped plan view on the same level at enlarged scale (default 1/4\" or 1/2\" = 1'-0\") with either a rectangular box (`from`..`to`) OR a custom closed L-shape / P-line `polygon` crop, AND places a live parametric callout bubble on the parent plan whose detail#/sheet# head auto-updates when the enlarged plan moves sheets. Returns `{ viewId, calloutId }`.",
    signature: "enlargedPlan(ctx: ScriptContext, spec: EnlargedPlanSpec): { viewId: string; calloutId: string }",
    example: layout(`${WALLS}\n${PLAN}\n    const { viewId } = documents.enlargedPlan(ctx, {\n      parent: plan,\n      name: "Enlarged Wet Core",\n      polygon: [\n        { x: units.ft(0), y: units.ft(0) },\n        { x: units.ft(14), y: units.ft(0) },\n        { x: units.ft(14), y: units.ft(6) },\n        { x: units.ft(10), y: units.ft(6) },\n        { x: units.ft(10), y: units.ft(12) },\n        { x: units.ft(0), y: units.ft(12) },\n      ],\n      scale: 24,\n    });\n    const sheet = documents.sheet(ctx, { number: "P-401", name: "Enlarged Plumbing Plans" });\n    documents.place(ctx, sheet, viewId, { x: units.mm(300), y: units.mm(300) });`),
    topics: ["view", "enlarged plan", "callout", "callout bubble", "plan callout", "detail callout", "polygon", "p-line", "l-shape", "crop polygon"],
  },
  {
    name: "documents.callout",
    summary: "Places a live parametric callout box or custom L-shape / P-line `polygon` + split head bubble on a view referencing any existing enlarged plan, 2D detail, section, or elevation view. The head reads the target's live detail#/sheet# automatically; returns the callout's id.",
    signature: "callout(ctx: ScriptContext, spec: CalloutRefSpec): string",
    example: layout(`${WALLS}\n${PLAN}\n    const detail = documents.planView(ctx, { level: "L1", name: "Enlarged Core", scale: 24, crop: { from: { x: units.ft(0), y: units.ft(0) }, to: { x: units.ft(10), y: units.ft(10) } } });\n    documents.callout(ctx, { view: plan, target: detail, from: { x: units.ft(0), y: units.ft(0) }, to: { x: units.ft(10), y: units.ft(10) }, label: "EEP" });`),
    topics: ["callout", "callout bubble", "view reference", "enlarged plan", "detail reference", "polygon", "p-line"],
  },
  {
    name: "documents.setCalloutBoundary",
    summary: "Reshapes an existing enlarged callout's extents — either to a new rectangle (`from`/`to`) or to a custom closed L-shape / P-line `polygon` (>= 3 corners) — and atomically syncs the referenced enlarged plan view's crop box and polygonal `cropPolygon` in lockstep (Revit behavior).",
    signature: "setCalloutBoundary(ctx: ScriptContext, calloutId: string, spec: CalloutBoundarySpec): void",
    example: layout(`${WALLS}\n${PLAN}\n    const { calloutId } = documents.enlargedPlan(ctx, { parent: plan, name: "Enlarged Core", from: { x: units.ft(0), y: units.ft(0) }, to: { x: units.ft(12), y: units.ft(10) }, scale: 24 });\n    documents.setCalloutBoundary(ctx, calloutId, {\n      polygon: [\n        { x: units.ft(0), y: units.ft(0) },\n        { x: units.ft(14), y: units.ft(0) },\n        { x: units.ft(14), y: units.ft(5) },\n        { x: units.ft(10), y: units.ft(5) },\n        { x: units.ft(10), y: units.ft(10) },\n        { x: units.ft(0), y: units.ft(10) },\n      ],\n    });`),
    topics: ["callout", "enlarged plan", "crop", "crop polygon", "p-line", "l-shape", "boundary"],
  },
  {
    name: "documents.setCrop",
    summary: "Sets a view's rectangular crop box (`from`/`to`) or custom closed polygonal `cropPolygon` (L-shape / P-line, or `null` to reset back to a rectangle), toggles cropView/showCropBox, or adjusts section/elevation far clip depth, level datum extensions (`levelLeftExtMm`/`levelRightExtMm`), and section mark `headExt`/`tailExt`/`splitGap`.",
    signature: "setCrop(ctx: ScriptContext, view: string, spec: CropBoxSpec): void",
    example: layout(`${WALLS}\n${PLAN}\n    documents.setCrop(ctx, plan, { from: { x: units.ft(0), y: units.ft(0) }, to: { x: units.ft(15), y: units.ft(12) } });`),
    topics: ["crop", "crop box", "crop polygon", "p-line", "l-shape", "view crop", "enlarged plan", "far clip", "section marker", "level lines"],
  },
  {
    name: "documents.duplicateView",
    summary: "A copy of a view (another discipline's plan of the same level); returns the new id.",
    signature: "duplicateView(ctx: ScriptContext, viewId: string, name: string, id?: string): string",
    example: layout(`    const m = documents.planView(ctx, { level: "L1", name: "Level 1 - Mechanical", discipline: "mechanical" });\n    documents.duplicateView(ctx, m, "Level 1 - Plumbing");`),
    topics: ["view", "copy", "duplicate"],
  },
  {
    name: "documents.place",
    summary: "Puts a view (a plan, a schedule, a detail) on a sheet at a point (its centre, in paper mm from the sheet's top-left corner, y down: the same frame as sheet notes, `inspectSheetLayout` boxes and `renderSheet` regions), with optional scale, viewport title type (`with_line`, `no_scale`, `no_line`, `number_only`, or `none`), and title/north-arrow offsets; returns the viewport's id. A live diagram (schematic, one-line, riser) or schedule prints at its own size and takes no scale: a diagram given one is refused with the size it prints at. Read that size first with `documents.printedSize`. Move it later with `documents.moveViewport`.",
    signature: "place(ctx: ScriptContext, sheetId: string, viewId: string, at: SheetPoint, scale?: number, title?: ViewportTitle | { offset?: { x: Measure; y: Measure }; ruleLength?: Measure; northArrowOffset?: { x: Measure; y: Measure }; title?: ViewportTitle }): string",
    example: layout(`    const s = documents.sheet(ctx, { number: "M-101", name: "Mechanical plan" });\n    const v = documents.planView(ctx, { level: "L1", name: "L1 Mechanical" });\n    documents.place(ctx, s, v, { x: units.mm(420), y: units.mm(300) });`),
    topics: ["viewport", "place", "sheet", "layout", "view title", "north arrow", "no title", "sheet coordinates", "paper coordinates", "top-left", "origin"],
  },
  {
    name: "documents.printedSize",
    summary: "The size a view prints at on paper (mm), before or after it is placed: at `scale` (default its viewport's, else its own). A live diagram (HVAC or hydronic schematic, one-line, riser) or a schedule isn't drawn to a scale: it prints at its own size and reports `scale: null`, so read this to fit it to a sheet (or to see that it won't, and narrow what it draws with hints such as `systemScope`). When the view is on a sheet, `placed.box` is its printed frame, the box `inspectSheetLayout` and Print Proof check (example `schematic-sheet-fit`).",
    signature: "printedSize(ctx: ScriptContext, viewRef: string, scale?: number): PrintedSize",
    example: layout(`    const view = mechanical.createSchematicView(ctx, { kind: "hvac_system_schematic", name: "AHU-1 schematic", systemScope: "AHU-1" });\n    const size = documents.printedSize(ctx, view.viewId);\n    const sheet = documents.sheet(ctx, { number: "M-601", name: "Schematics" });\n    documents.place(ctx, sheet, view.viewId, { x: units.mm(30 + size.widthMm / 2), y: units.mm(30 + size.heightMm / 2) });\n    ctx.report("prints at", documents.printedSize(ctx, view.viewId));`, "{ all: true }"),
    topics: ["printed size", "viewport size", "diagram size", "schematic size", "fit to sheet", "fit diagram", "not to scale", "diagram scale", "schematic scale", "viewport extents", "paper size of a view"],
  },
  {
    name: "documents.setViewportTitle",
    summary: "Moves a placed viewport's title on its sheet (`offset`), changes the underline length (`ruleLength`, or `null` to reset), or chooses the title (`title`). `with_line` is the usual title (number, name, scale, and the line). `no_scale` drops the scale, `no_line` drops the line, `number_only` keeps the detail number and the line, and `none` prints no title. Absent keeps the title the viewport already has.",
    signature: "setViewportTitle(ctx: ScriptContext, viewportId: string, spec: { offset?: { x: Measure; y: Measure }; ruleLength?: Measure | null; title?: ViewportTitle }): void",
    example: layout(`    const s = documents.sheet(ctx, { number: "A-101", name: "Floor Plan" });\n    const v = documents.planView(ctx, { level: "L1", name: "L1 Plan" });\n    const vp = documents.place(ctx, s, v, { x: units.mm(420), y: units.mm(300) });\n    documents.setViewportTitle(ctx, vp, { offset: { x: units.mm(0), y: units.mm(12) }, ruleLength: units.mm(95), title: "no_scale" });\n    documents.setViewportTitle(ctx, vp, { title: "none" });`),
    topics: ["viewport", "view title", "title line", "sheet", "layout", "view name", "scale", "no title"],
  },
  {
    name: "documents.setViewportNorthArrow",
    summary: "Shows, hides, or repositions a placed viewport's north arrow on its sheet (`offset`, or `null` to reset to the default corner).",
    signature: "setViewportNorthArrow(ctx: ScriptContext, viewportId: string, spec: { show?: boolean; offset?: { x: Measure; y: Measure } | null }): void",
    example: layout(`    const s = documents.sheet(ctx, { number: "A-101", name: "Floor Plan" });\n    const v = documents.planView(ctx, { level: "L1", name: "L1 Plan" });\n    const vp = documents.place(ctx, s, v, { x: units.mm(420), y: units.mm(300) });\n    documents.setViewportNorthArrow(ctx, vp, { show: true, offset: { x: units.mm(-14), y: units.mm(-10) } });`),
    topics: ["viewport", "north arrow", "sheet", "layout"],
  },
  {
    name: "documents.moveViewport",
    summary: "Moves a placed viewport on its sheet: `{ x, y }` is its new centre, `{ by: { x, y } }` moves it by that much. Same frame as `documents.place`: paper mm from the sheet's top-left corner, x right, y down (a positive `by.y` moves it down the sheet). Returns the new centre in mm; an edit that runs the frame past the drawing area warns, as in the editor.",
    signature: "moveViewport(ctx: ScriptContext, viewportId: string, to: SheetPoint | { by: { x: Measure; y: Measure } }): { x: number; y: number }",
    example: layout(`    const s = documents.sheet(ctx, { number: "A-101", name: "Floor Plan" });\n    const v = documents.planView(ctx, { level: "L1", name: "L1 Plan" });\n    const vp = documents.place(ctx, s, v, { x: units.mm(420), y: units.mm(300) });\n    documents.moveViewport(ctx, vp, { by: { x: units.mm(-60), y: units.mm(25) } });\n    const at = documents.moveViewport(ctx, vp, { x: units.mm(380), y: units.mm(320) });\n    ctx.report("Viewport centre", at);`),
    topics: ["viewport", "move viewport", "move_viewport", "reposition viewport", "drag viewport", "shift view on sheet", "sheet", "layout", "sheet coordinates", "paper coordinates", "top-left", "origin"],
  },
  {
    name: "documents.editSchedule",
    summary: "Edits a list or form schedule view in one undo step: add, move, remove, rename or `patch_column_heading`, `rename_title`/`patch_title`, filter, sort, group, totals; on form/panel schedules: `rename_title`, `patch_title`, `upsert_form_note`, `remove_form_note`, `patch_form_note`, `patch_form_header`, `patch_form_column_heading`.",
    signature: "editSchedule(ctx: ScriptContext, viewId: string, steps: ScheduleEditStep[]): void",
    example: layout(`    documents.editSchedule(ctx, "sched-equipment", [{ op: "patch_title", replace: [{ old: "Equipment", new: "HVAC Equipment" }] }, { op: "patch_column_heading", columnId: "mark", replace: [{ old: "mark", new: "TAG" }] }, { op: "sort", sort: [{ path: "mark", direction: "asc" }] }, { op: "totals", show: true }]);`, "{ ids: [\"sched-equipment\"] }"),
    topics: ["schedule", "columns", "rename column", "patch schedule", "form schedule", "panel schedule notes", "sort", "filter", "group", "totals"],
  },
  {
    name: "documents.schedule",
    summary: "Creates a schedule view and returns its id. Pass `classes` (any class from `documents.scheduleFields(ctx)`, e.g. `mep.system`, `mep.riser`, `mep.pipe`, `mep.load_point`) with `columns` as field paths or `ScheduleColumn` objects (wrap formula paths in curly braces `{field}`), OR `category` + string `columns`. Supports `graphics` (`SheetTableGraphics`) and `footerNotes`. `itemize: false` combines rows (one per group with `groups`, e.g. one per piece mark with a count): a column with a total (`totals: true` gives one to every field that adds, such as `qto.volume`) shows the aggregate of its row's elements, other columns their shared value or `<varies>` (example `piece-mark-schedule`). Place with `documents.place`; edit with `documents.editSchedule`.",
    signature: `schedule(ctx: ScriptContext, spec: { name: string; category: ScheduleCategory; columns: readonly string[]; title?: string; itemize?: boolean; graphics?: ${TABLE_GRAPHICS_TYPE}; footerNotes?: readonly string[]; id?: string } | { name: string; classes: readonly string[]; columns: readonly (string | ScheduleColumn)[]; levels?: readonly string[]; filters?: readonly ScheduleFilter[]; sort?: readonly (string | { path: string; direction: "asc" | "desc" })[]; groups?: readonly (string | { path: string; header?: boolean; footer?: boolean; totals?: boolean })[]; totals?: boolean; itemize?: boolean; includeSubclasses?: boolean; graphics?: ${TABLE_GRAPHICS_TYPE}; footerNotes?: readonly string[]; id?: string }): string`,
    example: layout(`${UNIT}\n    const rooms = documents.schedule(ctx, { name: "Room schedule", classes: ["arch.room"], columns: ["number", "name", "area", { id: "double_area", kind: "formula", expression: "{area} * 2", heading: "2x Area" }], sort: ["number"], totals: true, graphics: { headerFill: "light", zebraStripe: true, titleAlign: "left" } });\n    const equipmentSchedule = documents.schedule(ctx, { name: "Equipment schedule", category: "mechanical_equipment", columns: ["mark", "type_name", "level"], graphics: { border: "box", headerFill: "light" } });\n    const sheet = documents.sheet(ctx, { number: "A-601", name: "Schedules" });\n    documents.place(ctx, sheet, rooms, { x: units.mm(150), y: units.mm(400) });\n    documents.place(ctx, sheet, equipmentSchedule, { x: units.mm(450), y: units.mm(400) });`),
    topics: ["schedule", "make a schedule", "schedule columns", "schedule formula", "formula column", "curly braces", "room schedule", "space schedule", "equipment schedule", "table", "classes", "mep.system", "table graphics", "zebra stripe", "header fill", "border", "itemize", "grouped rows", "piece mark", "summed column"],
  },
  {
    name: "documents.takeoffSchedule",
    summary: "Creates the standard takeoff schedule and returns its view id. The schedule shows model quantities by cost code and stage; reviewed PDF measurements remain separate in the editor's Quantity handoff.",
    signature: "takeoffSchedule(ctx: ScriptContext, input?: { name?: string; id?: string }): string",
    example: layout('    const schedule = documents.takeoffSchedule(ctx, { name: "Quantity handoff" });\n    ctx.report("Takeoff view", schedule);'),
    topics: ["takeoff", "quantity schedule", "quantity handoff", "model quantities", "cost code"],
  },
  {
    name: "documents.recordReferenceMeasurement",
    summary: "Records source points from a calibrated PDF as pending evidence. Supply the verified digest, scale and page size. Points are PDF page points from the lower left. Does not add to model takeoff.",
    signature: "recordReferenceMeasurement(ctx: ScriptContext, input: { underlayId: string; measurementId?: string; label: string; expectedDigest: string; expectedMmPerUnit: number; kind: \"count\" | \"length\" | \"area\"; pageSize: { x: number; y: number }; points: { x: number; y: number }[] }): string",
    example: layout(`${REFERENCE_PDF}\n    documents.recordReferenceMeasurement(ctx, measurement);`),
    topics: ["PDF", "drawings", "underlay", "takeoff", "count", "length", "area", "record reference measurement"],
  },
  {
    name: "documents.reviewReferenceMeasurement",
    summary: "Accept, omit, or reopen a reference PDF measurement with a reason. Accept requires a current, independently verified source digest and matching scale. Model quantities are unchanged.",
    signature: "reviewReferenceMeasurement(ctx: ScriptContext, input: { underlayId: string; measurementId: string; review: \"accepted\" | \"omitted\" | \"pending\"; observedDigest?: string; note: string }): void",
    example: layout(`${REFERENCE_PDF}
    const measurementId = documents.recordReferenceMeasurement(ctx, measurement);
    documents.reviewReferenceMeasurement(ctx, {
      underlayId, measurementId, review: "omitted",
      note: "The detail was superseded by a revised drawing.",
    });`),
    topics: ["PDF", "takeoff", "review reference measurement", "pending", "accepted", "omitted"],
  },
  {
    name: "documents.tag",
    summary: "A tag on one element in a plan view (stored as `kind: \"drawing_item\"`, `shape: \"tag\"`, with `tag.elementId`; automatically removed if its target element is deleted), with a leader, optional segment attachment fraction (`anchorT`) / `anchorPoint` avoiding inline codes, and optional `showDetailRef` (`SEE DETAIL X/P-501`); returns the tag's id.",
    signature: "tag(ctx: ScriptContext, spec: { view: string; element: string; at: { x: Measure; y: Measure }; template?: TagTemplate; fields?: readonly string[]; leader?: boolean; leaderOverride?: boolean; elbow?: \"auto\" | { x: Measure; y: Measure }; anchorT?: number; anchorPoint?: { x: Measure; y: Measure }; showDetailRef?: boolean; detailViewId?: string; mask?: boolean; textSizeMm?: number; styleId?: string; id?: string }): string",
    example: layout(`${WALLS}\n${PLAN}\n    documents.tag(ctx, { view: plan, element: walls.element(1), at: { x: units.ft(10), y: units.ft(-3) }, showDetailRef: true });`),
    topics: ["tag", "tags", "label", "mark", "annotate", "see detail", "leader anchor"],
  },
  {
    name: "documents.updateTag",
    summary: "Reconfigures or reassigns an existing tag in place: swap its `styleId` (`null` clears), change `template`/`fields`, retarget `element`, move `at`/`elbow`/`anchorT`/`anchorPoint`, or toggle `leader`, `mask`, and `showDetailRef` (`SEE DETAIL`).",
    signature: "updateTag(ctx: ScriptContext, tagId: string, changes: { element?: string; at?: { x: Measure; y: Measure }; template?: TagTemplate; fields?: readonly string[] | null; styleId?: string | null; leader?: boolean; leaderOverride?: boolean | null; mask?: boolean | null; textSizeMm?: number | null; elbow?: \"auto\" | { x: Measure; y: Measure } | null; anchorT?: number | null; anchorPoint?: { x: Measure; y: Measure } | null; showDetailRef?: boolean; detailViewId?: string | null }): void",
    example: layout(`${WALLS}\n${PLAN}\n    const t = documents.tag(ctx, { view: plan, element: walls.element(1), at: { x: units.ft(10), y: units.ft(-3) } });\n    documents.updateTag(ctx, t, { showDetailRef: true, leader: true, elbow: "auto" });`),
    topics: ["update tag", "reassign tag", "tag style", "see detail", "leader anchor", "retarget tag"],
  },
  {
    name: "documents.assignTagStyle",
    summary: "Batch-assigns (or clears with `null`) a named Tag Style across one or many existing tags in a single script.",
    signature: "assignTagStyle(ctx: ScriptContext, tagIds: string | readonly string[], styleId: string | null): number",
    example: route(`    const run = routes.along(ctx, { level: "L1", domain: "pipe", size: routes.pipe(units.in(2), "copper"), system: { id: "dcw-1", kind: "domestic_cold_water" }, height: units.ft(9), points: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(20), y: units.ft(0) }] });\n${PLAN}\n    const style = documents.tagStyle(ctx, { name: "Pipe size + dir", lines: ["{pipe.size} {system_code} {direction}"], appliesTo: ["pipe"] });\n    const t = documents.tag(ctx, { view: plan, element: run.segment(1), at: { x: units.ft(10), y: units.ft(-3) } });\n    documents.assignTagStyle(ctx, [t], style);`),
    topics: ["assign tag style", "batch retag", "tag style", "reassign tags"],
  },
  {
    name: "documents.moveTag",
    summary: "Moves an existing tag in a plan view to a clear position (and optionally toggles its leader).",
    signature: "moveTag(ctx: ScriptContext, tagId: string, at: { x: Measure; y: Measure }, opts?: { leader?: boolean }): void",
    example: layout(`${WALLS}\n${PLAN}\n    const t = documents.tag(ctx, { view: plan, element: walls.element(1), at: { x: units.ft(10), y: units.ft(-3) } });\n    documents.moveTag(ctx, t, { x: units.ft(12), y: units.ft(-4) }, { leader: true });`),
    topics: ["move tag", "tag", "label", "overlap", "legibility"],
  },
  {
    name: "documents.planLabels",
    summary: "Returns every rendered text label on a plan view (paper mm coordinates and bounding boxes) plus any overlapping pairs, so scripts can verify legibility and move colliding tags.",
    signature: "planLabels(ctx: ScriptContext, viewRef: string): { viewId: string; scale: number; labels: { text: string; at: { xMm: number; yMm: number }; sizeMm: number; anchor: string; box: { minX: number; minY: number; maxX: number; maxY: number } }[]; overlaps: { a: string; b: string; overlapAreaMm2: number }[] }",
    example: layout(`${WALLS}\n${PLAN}\n    const report = documents.planLabels(ctx, plan);\n    ctx.label(\`\${report.labels.length} labels, \${report.overlaps.length} overlaps\`);`),
    topics: ["plan labels", "overlaps", "legibility", "tags", "inspect", "qa"],
  },
  {
    name: "documents.dimension",
    summary: "A dimension between two points in a view, tied to elements with refs so it follows them; returns its id.",
    signature: "dimension(ctx: ScriptContext, spec: { view: string; from: PlanPoint; to: PlanPoint; refs?: ({ elementId: string; anchor: string } | null)[]; offset?: Measure; kind?: \"linear\" | \"aligned\"; id?: string }): string",
    example: layout(`${WALLS}\n${PLAN}\n    documents.dimension(ctx, { view: plan, from: { x: units.ft(0), y: units.ft(0) }, to: { x: units.ft(30), y: units.ft(0) }, refs: [{ elementId: walls.element(1), anchor: "start" }, { elementId: walls.element(1), anchor: "end" }] });`),
    topics: ["dimension", "dimensions", "measure", "annotate"],
  },
  {
    name: "documents.tagStylePresets",
    summary: "Lists starter tag style presets registered by active add-ons (`general.space_occupancy`, `general.space`, `general.room_area`, `mechanical.duct_size_cfm`, `mechanical.terminal_pill_mark_cfm`, `plumbing.pipe_size`, `electrical.circuit`, …). Pass any preset's `id` to `documents.tagStyle(ctx, { preset })`.",
    signature: "tagStylePresets(ctx: ScriptContext): readonly TagStylePresetSummary[]",
    example: layout(`    const presets = documents.tagStylePresets(ctx);\n    ctx.report("Tag presets", presets.map((p) => p.id));`, "{}"),
    topics: ["tag style", "tag presets", "starter tag", "space occupancy tag", "room tag", "preset", "pill tag"],
  },
  {
    name: "documents.tagFields",
    summary: "Lists the built-in tag fields (`{name}`, `{number}`, `{area}`, `{occupants}`, `{cfm}`, `{size}`, `{mark}`, …) plus every field path and part parameter a tag style line can print in this model.",
    signature: "tagFields(ctx: ScriptContext): TagFieldCatalog",
    example: layout(`    const fields = documents.tagFields(ctx);\n    ctx.report("Common tag fields", fields.common.map((f) => f.name));`, "{}"),
    topics: ["tag fields", "tag style", "occupants", "space occupancy", "area", "template fields"],
  },
  {
    name: "documents.tagStyles",
    summary: "Lists both built-in (`builtIn: true`) and saved project (`builtIn: false`) tag styles (`id`, `name`, `builtIn`, `lines`, `columns`, `box`, `appliesTo`, `defaultFor`, `units`, `arrow`) so scripts can inspect, reuse, or update them.",
    signature: "tagStyles(ctx: ScriptContext): readonly TagStyleSummary[]",
    example: layout(`    const styles = documents.tagStyles(ctx);\n    ctx.report("Tag styles", styles.map((s) => ({ name: s.name, builtIn: s.builtIn })));`, "{}"),
    topics: ["tag styles", "list tag styles", "tag style", "reuse tag style", "builtIn", "built-in tag styles"],
  },
  {
    name: "documents.tagStyle",
    summary: "Creates a project tag style either from a starter `preset` (e.g. `{ preset: \"mechanical.terminal_pill_mark_cfm\" }` or `{ preset: \"general.space_occupancy\", defaultFor: [\"space\"] }` from `documents.tagStylePresets(ctx)`, with optional overrides) or custom `name` + `lines` (or side-by-side `columns: [\"{mark}\", \"{cfm}\"]` with a full-height vertical divider), `box` (`\"box\" | \"none\" | \"rounded\" | \"pill\" | \"circle\" | \"hexagon\" | \"diamond\"`), orientation, `appliesTo`, `defaultFor`, and `arrow`; returns its id.",
    signature: "tagStyle(ctx: ScriptContext, spec: TagStyleSpec): string",
    example: layout(`    const occPreset = documents.tagStylePresets(ctx).find((p) => p.id === "general.space_occupancy");\n    const style = occPreset ? documents.tagStyle(ctx, { preset: occPreset.id, defaultFor: ["space"] }) : documents.tagStyle(ctx, { name: "Space occupancy", lines: ["{name}", "{number}", "{occupants}"], box: "rounded", appliesTo: ["space"], defaultFor: ["space"] });\n    const pill = documents.tagStyle(ctx, { name: "Terminal pill", lines: ["{mark}"], columns: ["{mark}", "{cfm}"], box: "pill", appliesTo: ["air_terminal"] });\n    ctx.report("Tag styles", { style, pill });`, "{}"),
    topics: ["tag style", "tag preset", "pill", "columns", "divider", "space occupancy", "occupants", "slope arrow", "downhill arrow", "drain slope tag", "tag", "arrow"],
  },
  {
    name: "documents.setTagStyle",
    summary: "Changes a tag style's look: lines, box, orientation, applies-to, mask, textStyleId or its arrow (`arrow: \"none\"` removes it).",
    signature: "setTagStyle(ctx: ScriptContext, styleId: string, changes: Omit<Extract<EditCommand, { type: \"update_tag_style\" }>, \"type\" | \"styleId\">): void",
    example: layout(`    const style = documents.tagStyle(ctx, { name: "Drain size and slope", lines: ["{pipe.size}[ @ {pipe.slope}]"], appliesTo: ["pipe"] });\n    documents.setTagStyle(ctx, style, { arrow: "down_slope" });`, "{}"),
    topics: ["tag style", "slope arrow", "edit tag style"],
  },
  {
    name: "documents.deleteTagStyle",
    summary: "Deletes an unused project tag style by id.",
    signature: "deleteTagStyle(ctx: ScriptContext, styleId: string): void",
    example: layout(`    const style = documents.tagStyle(ctx, { name: "Temp tag style", lines: ["{mark}"] });\n    documents.deleteTagStyle(ctx, style);`, "{}"),
    topics: ["tag style", "delete tag style", "remove tag style"],
  },
  {
    name: "documents.textStyle",
    summary: "Creates a model-wide Text Type (font family, paper cap height, bold/italic/uppercase, opaque or transparent background mask, default drawing roles) so part marks, circuit labels, tags, dimensions and room labels stay unified and readable over crossing lines.",
    signature: "textStyle(ctx: ScriptContext, spec: { name: string; textSizeMm?: number; fontFamily?: string; bold?: boolean; italic?: boolean; uppercase?: boolean; background?: \"opaque\" | \"transparent\"; color?: string; defaultFor?: readonly TextStyleRole[]; id?: string }): string",
    example: layout(`    const ts = documents.textStyle(ctx, { name: "3/32\\" Crisp Opaque", textSizeMm: 2.4, background: "opaque", defaultFor: ["part_mark", "link_label", "tag"] });\n    documents.setTextStyle(ctx, ts, { bold: true });`, "{}"),
    topics: ["text type", "text style", "font", "opaque background", "text mask", "wipeout", "typography"],
  },
  {
    name: "documents.setTextStyle",
    summary: "Updates an existing model-wide Text Type (size, font family, bold/italic/uppercase, opaque background mask, color, or default drawing roles).",
    signature: "setTextStyle(ctx: ScriptContext, styleId: string, changes: { name?: string; textSizeMm?: number; fontFamily?: string | null; bold?: boolean; italic?: boolean; uppercase?: boolean; background?: \"opaque\" | \"transparent\"; color?: string | null; defaultFor?: readonly TextStyleRole[] }): void",
    example: layout(`    const ts = documents.textStyle(ctx, { name: "Notes", textSizeMm: 2.4 });\n    documents.setTextStyle(ctx, ts, { bold: true, background: "opaque" });`, "{}"),
    topics: ["text type", "text style", "edit text style", "font", "opaque background"],
  },
  {
    name: "documents.deleteTextStyle",
    summary: "Deletes a model-wide Text Type by id.",
    signature: "deleteTextStyle(ctx: ScriptContext, styleId: string): void",
    example: layout(`    const ts = documents.textStyle(ctx, { name: "Temp", textSizeMm: 2.4 });\n    documents.deleteTextStyle(ctx, ts);`, "{}"),
    topics: ["text type", "text style", "delete text style"],
  },
  {
    name: "documents.flipWireArc",
    summary: "Flips (or explicitly sets) which side an automatic circuit or switch-leg arc bows toward on a plan view.",
    signature: "flipWireArc(ctx: ScriptContext, viewRef: string, hintKey: string, fromElementId: string, toElementId: string, flipped?: boolean): void",
    example: layout(`${WALLS}\n${PLAN}\n    documents.flipWireArc(ctx, plan, "ckt-1", "r-1", "r-2", true);`),
    topics: ["wire arc", "flip wire", "circuit graphics", "arc side"],
  },
  {
    name: "documents.setCircuitGraphics",
    summary: "Sets a plan view's circuit and switch-leg drawing style (`showCircuits: false` makes a dedicated controls schematic plan), home runs, switch-leg letters, and ANSI/NECA 100 wire hash marks (`home_runs`, `home_runs_and_switch_legs`, or `all_runs`) while keeping existing wire waypoints and home-run offsets intact.",
    signature: "setCircuitGraphics(ctx: ScriptContext, viewRef: string, settings: CircuitGraphicsSettingsSpec): void",
    example: layout(`${WALLS}\n${PLAN}\n    documents.setCircuitGraphics(ctx, plan, { style: "arcs", showCircuits: true, homeRuns: true, switchLegs: true, switchLegLabels: true, hashMarks: "hots_neutral_ground", hashMarksOn: "home_runs_and_switch_legs" });`),
    topics: ["circuit graphics", "wire style", "hash marks", "tick marks", "switch legs", "home runs", "controls plan"],
  },
  {
    name: "documents.setSwitchLegLabelOffset",
    summary: "Repositions (or resets with `null`) one lowercase switch-leg letter (`\"a\"`, `\"b\"`) relative to its device anchor on a plan view.",
    signature: "setSwitchLegLabelOffset(ctx: ScriptContext, viewRef: string, hintKey: string, memberId: string, offset: { x: Measure; y: Measure } | null): void",
    example: layout(`${WALLS}\n${PLAN}\n    documents.setSwitchLegLabelOffset(ctx, plan, "switch:a", "sw-1", { x: units.in(14), y: units.in(8) });`),
    topics: ["switch leg label", "move switch letter", "control designation"],
  },
  {
    name: "documents.setMwbcGroup",
    summary: "Groups (or splits with `null`) branch circuits on the same panel into a shared-neutral Multi-Wire Branch Circuit (MWBC, NEC 210.4) drawn as one multi-arrowhead combined home run with shared neutral hash marks.",
    signature: "setMwbcGroup(ctx: ScriptContext, viewRef: string, linkIds: readonly string[], groupName: string | null): void",
    example: layout(`${WALLS}\n${PLAN}\n    documents.setMwbcGroup(ctx, plan, ["ckt-1", "ckt-3"], "mwbc-1");`),
    topics: ["mwbc", "multi-wire branch circuit", "shared neutral", "combined home run", "double arrowhead"],
  },
  {
    name: "documents.setWirePath",
    summary: "Pins one or more spline/orthogonal control vertices on a circuit or switch-leg wire span (`hintKey` is the link id or `\"switch:<leg>\"`). 1 point draws a smooth arc, 2+ points draw a Catmull-Rom spline, and `null` resets to automatic routing.",
    signature: "setWirePath(ctx: ScriptContext, viewRef: string, hintKey: string, fromElementId: string, toElementId: string, waypoints: readonly PlanPoint[] | null): void",
    example: layout(`${WALLS}\n${PLAN}\n    documents.setWirePath(ctx, plan, "ckt-1", "r-1", "r-2", [{ x: units.ft(10), y: units.ft(12) }, { x: units.ft(16), y: units.ft(13) }]);`),
    topics: ["spline wire", "wire vertices", "wire path", "bend circuit", "arc wire"],
  },
  {
    name: "documents.setHomeRun",
    summary: "Aims, resizes, curves, re-attaches, or moves the label of a circuit's home run arrow using offsets relative to its host device so the home run still follows when the device moves. Pass `null` to reset.",
    signature: "setHomeRun(ctx: ScriptContext, viewRef: string, linkId: string, spec: HomeRunSpec | null): void",
    example: layout(`${WALLS}\n${PLAN}\n    documents.setHomeRun(ctx, plan, "ckt-1", { tipOffset: { x: units.ft(-4), y: units.ft(-1.5) }, bendOffset: { x: units.ft(-2), y: units.ft(-2) } });`),
    topics: ["home run", "move home run", "home run arrow", "circuit label", "home run curve"],
  },
  {
    name: "equipment.controlZone",
    summary: "Binds switches (single-pole, 3-way/4-way travelers), 0-10V dimmers, occupancy or daylight sensors to the lighting fixtures or controlled receptacles they govern under one lowercase switch-leg letter (`\"a\"`, `\"b\"`), control wiring protocol (`\"line_voltage\"`, `\"0-10v\"`, `\"dali\"`, `\"low_voltage\"`, `\"wireless\"`), and optional emergency lighting mode (`\"none\"`, `\"unswitched\"`, `\"switched\"` UL 924). Writes declared `instanceParams` and automatically falls back to `electrical.switch_leg` / `electrical.control_type` / `electrical.control_emergency_mode` pack parameters so custom or firm part types never lose control-zone metadata.",
    signature: "controlZone(ctx: ScriptContext, spec: { leg: string; controllers: readonly (string | PlacedPart)[]; loads: readonly (string | PlacedPart)[]; protocol?: \"line_voltage\" | \"0-10v\" | \"dali\" | \"low_voltage\" | \"wireless\"; emergencyMode?: \"none\" | \"unswitched\" | \"switched\" }): void",
    example: layout(`    const sw = equipment.place(ctx, { level: "L1", type: "builtin:switch-dimmer@1", at: { x: units.ft(2), y: units.ft(0) }, mark: "SD-1" });\n    const lt = equipment.place(ctx, { level: "L1", type: "builtin:troffer-2x4-led@1", at: { x: units.ft(8), y: units.ft(8) }, mark: "F1" });\n    equipment.controlZone(ctx, { leg: "a", controllers: [sw], loads: [lt], protocol: "0-10v", emergencyMode: "switched" });`, '{ levels: true, kinds: ["part", "part_type"] }'),
    topics: ["switching", "switch leg", "0-10v", "dimmer", "occupancy sensor", "controls", "lighting control", "controlled receptacle", "emergency lighting", "ul 924"],
  },
  {
    name: "electrical.comparePowerVariants",
    summary: "Compare two declared port graphs on one saved revision. Identify a named load's permitted, prohibited or unresolved source path, using only connections in that variant's mode and explicitly declared evidence-pinned internal transfers. The intent report is not an operating, sizing or electrical safety check.",
    signature: "comparePowerVariants(ctx: ScriptContext, input: PowerVariantComparisonSpec): PowerVariantComparison",
    example: KIT_EXAMPLE_SOURCES["power-variant-paths"] ?? "",
    topics: ["power variants", "island", "grid", "source path", "declared transfers", "saved evidence"],
  },
  {
    name: "electrical.powerScenario",
    summary: "Review declared PV, inverter, storage, generator, transfer, grid and load interfaces with saved source pins. Keep AC/DC and declared operating modes explicit. A named monthly energy series contains supplied scenario assumptions, not predictions.",
    signature: "powerScenario(ctx: ScriptContext, input: PowerScenarioSpec): PowerScenarioReport",
    example: layout(`    const source = { underlayId: "scenario-page", digest: "sha256:" + "1".repeat(64), locator: "Draft single line" };\n    const report = electrical.powerScenario(ctx, { devices: [{ id: "PV", role: "pv_string", ports: [{ id: "dc", side: "dc", direction: "output" }], source }], connections: [] });\n    ctx.report("On-site power assumptions", report);`, '{ ids: ["scenario-page"] }'),
    topics: ["PV", "battery", "generator", "inverter", "DC", "backup", "energy", "scenario"],
  },
  {
    name: "electrical.luminaireSourceEvidence",
    summary: "Review saved native fixture IDs, effective LM-63 distribution hashes, representative fallback, ratings, and aiming without emitting IES text.",
    signature: "luminaireSourceEvidence<T = unknown>(ctx: ScriptContext, spec: LuminaireSourceEvidenceSpec): T | { refused: string }",
    example: layout(`    const evidence = electrical.luminaireSourceEvidence(ctx, { fixtureIds: ["placed-fixture-id"] });\n    ctx.report("Luminaire evidence", evidence);`, '{ ids: ["placed-fixture-id"], kinds: ["part_type", "service_catalog"] }'),
    topics: ["lighting", "IES", "LM-63", "fixture", "source", "aiming", "evidence"],
  },
  {
    name: "electrical.setLuminaireIes",
    summary: "Attaches a built-in IES profile id (troffer_2x4_led, downlight_6_led, linear_pendant_led, exit_combo_wall_pack, exterior_wall_pack_led) or custom IES LM-63 text (optionally saved once in the photometric_profile catalog), plus emergency driver/battery and LLF metadata, to one or more placed luminaires or all instances of a luminaire part type.",
    signature: "setLuminaireIes(ctx: ScriptContext, target: string | PlacedPart | readonly (string | PlacedPart)[], spec: LuminaireIesSpec): void",
    example: layout(`    const lt = equipment.place(ctx, { level: "L1", type: "builtin:troffer-2x4-led@1", at: { x: units.ft(8), y: units.ft(8) }, height: units.ft(9), mark: "F1" });\n    electrical.setLuminaireIes(ctx, lt, { profile: "troffer_2x4_led", emergencyMode: "battery_pack", emergencyLumens: 1400, egressFixture: true, lld: 0.9, ldd: 0.92 });`),
    topics: ["ies", "photometrics", "luminaire", "emergency battery", "egress lighting", "llf", "candela"],
  },
  {
    name: "electrical.saveDemandProfile",
    summary: "Keeps a demand profile with the project as a demand_profile catalog record named by the profile's id, and returns the id. Set `inventoryOnly: true` inside a whole or derived profile to keep subtotals and citations without sizing equipment. Derived profiles inherit the hold. Assigning one to a panel also withholds sizing across its common supply path, including sibling panels. Explicit what-if methods keep that hold. `electrical.loads` returns `demand.sizingHold` with code `inventory_only`, null sizingVa, sizingA and minimumDeviceA, and no spare capacity. Feeder proposals are refused. A profile is derived from a registered one (`{ id, label, version, base: \"nec-2023\", overrides: [{ line: \"receptacle\", rule: { kind: \"full\" }, reason: \"why\", by: \"who\" }] }`; every override needs a reason, printed as that line's citation) or whole (schema 2: `loadUnit: { kind: \"power_apparent\", unit: \"VA\" }`, `lines` of pooled load classes, each with a `rule` and a `cite`, and `unlisted`). Rules: `full`, `factor`, `stepped`, `by_count`, `value_by_count`, `ranked`, `curve`, `larger_of`, `smaller_of`, and `formula` (`{ kind: \"formula\", expression: \"{total} * 0.5 + {fact.floor_area} * 10 VA/m2\" }`, unit-checked before it runs). `facts` saved with it give the values it declares, each in its declared unit; a negative one is refused. A whole profile is checked when saved, a derived one against its base when used. A schedule stores the id as its rules (`documents.formSchedule(ctx, { kind: \"panel\", element, rules: id })`), `ctx.read(\"electrical.loads\", { profile: id })` reads under it (with no `nec_edition` and no recorded code, under its saved edition), the editor's Demand figures menu lists it, and `ctx.read(\"electrical.catalog\", { kind: \"demand_profiles\" })` lists the saved ones. A registered rule set keeps its id: a record named like one, in any spelling, is refused. A saved profile that can no longer be evaluated prints why on the schedule and shows connected loads only. Load classes are open: Electrical registers the eight the NEC standard method has a row for (`lighting`, `receptacle`, `kitchen`, `motor`, `hvac`, `heating`, `cooling`, `other`), another add-on can register more (a range, a dryer, EV charging), and `ctx.read(\"electrical.catalog\", { kind: \"load_classes\" })` lists them as `load_classes: [{ id, label }]`. A connection type's `loadClass`, a connector's and a part's `load_class` take any of them, and a profile line names them in `classes`. The registered NEC methods count a class they have no rule for at 100% on the line `unlisted` and a note names it; a reduced factor for it is a firm's or project's decision, a line in a derived or whole profile. A profile that can't be evaluated, or has no rule for a class on the panel, is refused in words.",
    signature: "saveDemandProfile(ctx: ScriptContext, spec: DemandProfileSaveSpec): string",
    example: layout(`    const id = electrical.saveDemandProfile(ctx, { edition: "2023", description: "Example figure, a firm decision", profile: { id: "project.benches", label: "Project profile: bench receptacles at 100%", version: "1", base: "nec-2023", overrides: [{ line: "receptacle", rule: { kind: "full" }, reason: "Bench circuits run together (example)" }] } });\n    ctx.label("Saved demand profile " + id);`),
    topics: ["inventory only", "inventory-only profile", "allowance review", "without sizing", "suppress device sizing", "withhold feeder sizing", "demand profile", "demand factor", "load calculation", "nec 220", "project profile", "save profile", "diversity", "formula rule", "load class", "load classes", "load_classes", "unlisted", "EV charging"],
  },
  {
    name: "electrical.applyLibraryDemandProfile",
    summary: "Saves a copy of a firm library's demand profile item (type demand_profile) in this project, recording the library item id and revision it came from. The model keeps its copy when the library changes; apply the newer item to take the change. Returns the profile id.",
    signature: "applyLibraryDemandProfile(ctx: ScriptContext, item: DemandProfileItem, spec?: { edition?: string; description?: string }): string",
    example: layout(`    const item = { id: "firm:demand:benches", revision: 1, key: "firm.benches", name: "Firm bench receptacles", trade: "electrical", edition: "2023", profile: { id: "firm.benches", label: "Project profile: bench receptacles at 100%", version: "1", base: "nec-2023", overrides: [{ line: "receptacle", rule: { kind: "full" }, reason: "Bench circuits run together (example)" }] } };\n    const id = electrical.applyLibraryDemandProfile(ctx, item);\n    ctx.label("Applied firm demand profile " + id);`),
    topics: ["demand profile", "firm library", "library item", "reuse", "firm standard", "load calculation"],
  },
  {
    name: "electrical.setDemandProfile",
    summary: "Makes a panel, switchboard or transformer name its own demand profile (a rules id or a saved name), with the required reason and optionally the facts the profile reads; profile: null clears it. It sets `electrical.demand_profile`, `electrical.demand_profile_reason` and `electrical.demand_facts` (text, each fact in the profile's unit: `\"floor_area=120; small_appliance_circuits=2; laundry_circuits=1\"`). Its schedule, tags and the electrical reads that ask for no occupancy, method or profile then work that node under it and print `Set on <mark>: <reason>`; the answer carries `override: { profile, reason, used }`. A missing reason or unknown profile leaves the default rules in effect and the schedule says why. If the profile exists but its base or facts fail, the schedule keeps connected loads and shows the refusal, and the load and feeder reads refuse the calculation. Each board upstream uses its own rules for spare capacity, and `electrical.check` with no occupancy, method or profile checks each node under its own. Facts: nearest wins, the read's `facts`, then the node's, then those saved with the profile; the notes say which were set on the node and which it could not read. For 220.82 give a positive area in m² for one dwelling: a manual `electrical.demand_floor_area_m2` (e.g. 120) or a zone id in `electrical.demand_area_zone` (`ctx.edit({ type: \"create_zone\", zoneId: \"unit-a\", name: \"Unit A\", purpose: \"electrical_load_region\", spaceIds: [kitchenId, livingId] })`). A zone takes priority over a manual value and a broken link refuses the calculation. A single-panel read's `facts.floor_area` is a what-if for that read alone and leaves the schedule unchanged; `electrical.check` takes each served area from its node. A library default cannot establish area. Review `demand.areaBasis` (source, selected spaces, use categories) and check gross versus net area and exclusions before issue.",
    signature: "setDemandProfile(ctx: ScriptContext, node: string | PlacedPart, spec: NodeDemandProfileSpec): void",
    example: layout(`    const lp = equipment.place(ctx, { level: "L1", type: "builtin:panelboard-225-480@2", at: { x: units.ft(2), y: units.ft(2) }, mark: "LP-1" });\n    electrical.setDemandProfile(ctx, lp, { profile: "nec-2023-hospital", reason: "Patient-care wing (example)", facts: { floor_area: 120 } });`),
    topics: ["demand profile", "panel override", "node override", "override demand", "demand facts", "floor area", "reason", "load calculation", "electrical.demand_profile", "demand_profile_reason", "electrical.demand_facts", "electrical.demand_area_zone", "electrical.demand_floor_area_m2"],
  },
  {
    name: "electrical.runPhotometrics",
    summary: "Runs point-by-point IES LM-63 normal illuminance, 4-bounce spatially-resolved diffuse patch radiosity, optional CIE daylighting, and ASHRAE 90.1 LPD across active spaces/rooms on the script's live working model. Supports calculationMode: \"simplified\" (empty shell plane + cavity bounce), \"detailed\" (default — Materials Library LRV/T_vis, 4-bounce patch radiosity, glazing transmittance, furniture & stair occlusion), and \"surfaces\" (also evaluates actual kitchen countertops, islands, worktables, vanities & rising 3D stair treads).",
    signature: "runPhotometrics<T = unknown>(ctx: ScriptContext, spec?: PhotometricsRunSpec): T",
    example: layout(`${WALLS}\n    building.room(ctx, { level: "L1", number: "101", name: "Open Office", outline: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(30), y: units.ft(0) }, { x: units.ft(30), y: units.ft(20) }, { x: units.ft(0), y: units.ft(20) }] });\n    const f1 = equipment.place(ctx, { level: "L1", type: "builtin:troffer-2x4-led@1", at: { x: units.ft(10), y: units.ft(10) }, height: units.ft(9), mark: "F1" });\n    electrical.setLuminaireIes(ctx, f1, { profile: "troffer_2x4_led" });\n    const res = electrical.runPhotometrics(ctx, { gridSpacing: units.ft(2), workplaneHeight: units.in(30), calculationMode: "surfaces" });\n    ctx.report("Normal photometrics", res);`, '{ levels: true, calc: ["electrical.photometrics_normal"] }'),
    topics: ["photometrics", "footcandles", "illuminance", "lpd", "ashrae 90.1", "lighting calculation", "materials", "surfaces", "countertop", "stairs", "radiosity", "daylight"],
  },
  {
    name: "electrical.runDaylightAnalysis",
    summary: "Runs a CIE Sky Dome + direct solar beam daylighting and Daylight Factor (DF%) study across active spaces/rooms with 4-bounce diffuse patch radiosity, glazing visible transmittance (T_vis), and 3D wall/ceiling/roof/furniture occlusion (skyModel: \"cie_overcast\" | \"cie_clear\" | \"cie_intermediate\").",
    signature: "runDaylightAnalysis<T = unknown>(ctx: ScriptContext, spec?: DaylightAnalysisSpec): T",
    example: layout(`${WALLS}\n    building.room(ctx, { level: "L1", number: "101", name: "Open Office", outline: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(30), y: units.ft(0) }, { x: units.ft(30), y: units.ft(20) }, { x: units.ft(0), y: units.ft(20) }] });\n    const df = electrical.runDaylightAnalysis(ctx, { skyModel: "cie_overcast", outdoorHorizontalFc: 1000, gridSpacing: units.ft(2) });\n    ctx.report("Daylight factor", df);`, '{ levels: true, calc: ["electrical.photometrics_normal"] }'),
    topics: ["daylight", "daylight factor", "cie sky", "solar", "glazing", "photometrics", "leed", "windows"],
  },
  {
    name: "electrical.exportRadiance",
    summary: "Exports the live working model into standard LBNL Radiance scene text files (`materialsRad`, `geometryRad`, `luminairesRad`, `skyRad`, `sensorGridPts`, `iesFiles`, and `oconv`/`rtrace`/`rpict`/`evalglare` commands) using exact kernel.material LRV/T_vis and luminaire IES webs — zero runtime Radiance dependency.",
    signature: "exportRadiance<T = unknown>(ctx: ScriptContext, spec?: RadianceExportSpec): T",
    example: layout(`${WALLS}\n    building.room(ctx, { level: "L1", number: "101", name: "Open Office", outline: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(30), y: units.ft(0) }, { x: units.ft(30), y: units.ft(20) }, { x: units.ft(0), y: units.ft(20) }] });\n    const rad = electrical.exportRadiance(ctx, { skyModel: "cie_clear", sunAzimuthDeg: 180, sunElevationDeg: 45 });\n    ctx.report("Radiance export", rad);`),
    topics: ["radiance", "rad export", "ies2rad", "rtrace", "evalglare", "glare", "daylight", "bsdf", "photometrics"],
  },
  {
    name: "electrical.runEgressLightingCheck",
    summary: "Check modeled egress routes against the configured lighting limits at the start and after 90 minutes. Distinguishes unchecked paths and missing fixture evidence from a threshold failure, without certifying compliance.",
    signature: "runEgressLightingCheck<T = unknown>(ctx: ScriptContext, spec?: EgressLightingCheckSpec): T",
    example: layout(`${WALLS}\n    building.room(ctx, { level: "L1", number: "100", name: "Main Corridor", outline: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(30), y: units.ft(0) }, { x: units.ft(30), y: units.ft(8) }, { x: units.ft(0), y: units.ft(8) }] });\n    const em1 = equipment.place(ctx, { level: "L1", type: "builtin:troffer-2x4-led-em@1", at: { x: units.ft(8), y: units.ft(4) }, height: units.ft(9), mark: "EM1" });\n    const em2 = equipment.place(ctx, { level: "L1", type: "builtin:troffer-2x4-led-em@1", at: { x: units.ft(22), y: units.ft(4) }, height: units.ft(9), mark: "EM2" });\n    electrical.setLuminaireIes(ctx, [em1, em2], { profile: "troffer_2x4_led", emergencyMode: "battery_pack", emergencyLumens: 1400, egressFixture: true });\n    const res = electrical.runEgressLightingCheck(ctx, { gridSpacing: units.ft(2) });\n    ctx.report("Egress lighting", res);`, '{ levels: true, calc: ["electrical.photometrics_egress"] }'),
    topics: ["egress lighting", "emergency lighting", "nfpa 101", "ibc 1008", "90-minute", "life safety", "exit discharge", "stairs"],
  },
  {
    name: "electrical.runExteriorPhotometrics",
    summary: "Exterior site lighting footcandle grid, property-line trespass, BUG rating & luminaire schedule (`electrical.photometrics_site`).",
    signature: "runExteriorPhotometrics(ctx: ScriptContext, spec?: ExteriorPhotometricsSpec): unknown",
    example: layout(`    const res = electrical.runExteriorPhotometrics(ctx, { gridSpacing: units.ft(10), maxPropertyLineFc: 0.5 });\n    ctx.report("Exterior photometrics", res);`, '{ levels: true, kinds: ["part", "zone", "slab", "civil.grading_surface"], calc: ["electrical.photometrics_site"] }'),
    topics: ["exterior lighting", "site photometrics", "pole light", "bug rating", "dark sky", "light trespass", "parking lighting"],
  },
  {
    name: "electrical.enablePhotometricOverlay",
    summary: "Toggles the 2D photometric footcandle grid, marching-squares iso-contour lines, and sub-threshold fail highlights on a floor or ceiling plan view (mode: \"off\" | \"normal\" | \"egress\").",
    signature: "enablePhotometricOverlay(ctx: ScriptContext, viewRef: string, spec: PhotometricOverlaySpec): void",
    example: layout(`${WALLS}\n${PLAN}\n    electrical.enablePhotometricOverlay(ctx, plan, { mode: "egress", showContours: true, showGridValues: true });`),
    topics: ["photometric overlay", "iso-contours", "footcandle grid", "egress plan", "life safety plan"],
  },
  {
    name: "electrical.insertDisconnect",
    summary: "Places a local NEMA 3R/1 disconnect switch beside an equipment load (NEC 440.14 / 430.102) and re-routes its circuit inline (panel -> disconnect -> equipment) while preserving upstream breaker positions and One-Line topology.",
    signature: "insertDisconnect(ctx: ScriptContext, equipmentRef: PlacedPart | string, spec?: InsertDisconnectSpec): InsertDisconnectResult",
    example: layout(`${WALLS}\n    const hp = equipment.place(ctx, { level: "L1", type: "builtin:panelboard-225-480@2", at: { x: units.ft(2), y: units.ft(2) }, mark: "HP-1" });\n    const rtu = equipment.place(ctx, { level: "L1", type: "builtin:rtu-5-ton@1", at: { x: units.ft(20), y: units.ft(10) }, mark: "RTU-1" });\n    ctx.edit({ type: "create_service_link", linkId: "ckt-rtu", sourceId: hp.id, positions: [1, 3, 5], members: [{ elementId: rtu.id }], electrical: { ratingA: 40 } });\n    electrical.insertDisconnect(ctx, rtu, { ratingA: 60 });`),
    topics: ["disconnect", "safety switch", "nec 440.14", "nec 430.102", "equipment connection", "one-line", "inline disconnect", "starter"],
  },
  {
    name: "electrical.removeDisconnect",
    summary: "Removes an inline local disconnect switch feeding a piece of equipment and restores direct feed from its upstream panel circuit (preserving breaker positions and ratings).",
    signature: "removeDisconnect(ctx: ScriptContext, equipmentRef: PlacedPart | string): { removedDisconnectId: string; restoredLinkId: string | null }",
    example: layout(`${WALLS}\n    const hp = equipment.place(ctx, { level: "L1", type: "builtin:panelboard-225-480@2", at: { x: units.ft(2), y: units.ft(2) }, mark: "HP-1" });\n    const rtu = equipment.place(ctx, { level: "L1", type: "builtin:rtu-5-ton@1", at: { x: units.ft(20), y: units.ft(10) }, mark: "RTU-1" });\n    ctx.edit({ type: "create_service_link", linkId: "ckt-rtu", sourceId: hp.id, positions: [1, 3, 5], members: [{ elementId: rtu.id }], electrical: { ratingA: 40 } });\n    electrical.insertDisconnect(ctx, rtu, { ratingA: 60 });\n    electrical.removeDisconnect(ctx, rtu);`),
    topics: ["disconnect", "remove disconnect", "direct feed", "equipment connection", "bypass disconnect"],
  },
  {
    name: "electrical.setDisconnectRequirement",
    summary: "Marks whether a piece of equipment requires a local disconnect switch (set required: false for integral factory disconnects or lockable breakers per NEC 430.102(B) Exception to silence equipment-missing-disconnect warnings).",
    signature: "setDisconnectRequirement(ctx: ScriptContext, equipmentRef: PlacedPart | string, required: boolean, reason?: string): { equipmentId: string; disconnectRequired: boolean }",
    example: layout(`${WALLS}\n    const ef = equipment.place(ctx, { level: "L1", type: "builtin:rtu-5-ton@1", at: { x: units.ft(12), y: units.ft(8) }, mark: "EF-1" });\n    electrical.setDisconnectRequirement(ctx, ef, false, "Factory integral disconnect");`),
    topics: ["disconnect", "disconnect not required", "exempt", "integral disconnect", "lockable breaker", "nec 440.14", "nec 430.102"],
  },
  {
    name: "documents.keynote",
    summary: "Gives elements (parts, ducts, pipes, walls, spaces) a keynote by its key (\"P1\", \"M1\"); pair with `documents.keynoteTag` on a view and `documents.keynoteList` on the sheet so the sheet lists only keys present on its placed views.",
    signature: "keynote(ctx: ScriptContext, elementIds: readonly string[], key: string): void",
    example: layout(`    documents.keynote(ctx, ["duct-1", "duct-2"], "M1");`, "{ ids: [\"duct-1\", \"duct-2\"] }"),
    topics: ["keynote", "key note", "plan reference note", "general note", "legend", "note number"],
  },
  {
    name: "documents.keynoteTag",
    summary: "Places a keynote (Plan Reference Note) tag on an element in a view — optionally assigning `key` first — stored as `kind: \"drawing_item\"` (`shape: \"tag\"`, `fields: [\"keynote\"]`) and automatically removed if its target element is deleted.",
    signature: "keynoteTag(ctx: ScriptContext, spec: KeynoteTagSpec): string",
    example: layout(`${UNIT}\n    const plan = documents.planView(ctx, { name: "L1 Mechanical Plan", level: "L1", scale: 48 });\n    const rtu = equipment.place(ctx, { level: "L1", type: "builtin:rtu-5-ton@1", at: { x: units.ft(12), y: units.ft(8) }, mark: "RTU-1" });\n    documents.keynoteTag(ctx, { view: plan, element: rtu.id, key: "M1", at: { x: units.ft(15), y: units.ft(10) } });`, "{ levels: true }"),
    topics: ["keynote", "keynote tag", "plan reference note", "tag", "callout", "annotation"],
  },
  {
    name: "documents.keynoteList",
    summary: "Places a live sheet Keynote List (Plan Reference Notes table) onto a sheet; automatically prints only the keys carried by elements visible on that sheet's placed views, worded from `opts.keynotes`. Supports `keyBadge` (`\"box\" | \"hex\" | \"circle\" | \"plain\"`), `showGroups`, `showColumnHeaders` (`KEY | DESCRIPTION`), and shared `graphics` (`SheetTableGraphics`: `border`, `rowDivider`, `columnDivider`, `headerFill`, `zebraStripe`, `titleAlign`, `textSizeMm`, `maxWidthMm`, `columns`, `cellPaddingMm`).",
    signature: `keynoteList(ctx: ScriptContext, sheetRef: string, at: { x: Measure; y: Measure }, opts: KeynoteListOptions & { readonly keyBadge?: ${KEYNOTE_BADGE_TYPE}; readonly showGroups?: boolean; readonly showColumnHeaders?: boolean; readonly graphics?: ${TABLE_GRAPHICS_TYPE} }): string`,
    example: layout(`    const sh = documents.sheet(ctx, { number: "M-101", name: "Mechanical Plan" });\n    documents.keynoteList(ctx, sh, { x: units.mm(45), y: units.mm(375) }, { title: "PLAN REFERENCE NOTES (KEYNOTES)", keyBadge: "hex", showGroups: true, showColumnHeaders: true, graphics: { border: "box", rowDivider: "hairline", headerFill: "light", zebraStripe: true }, keynotes: [{ key: "M1", text: "Provide isolation damper and balancing test port.", group: "Ductwork" }] });`, "{ ids: [] }"),
    topics: ["keynote", "keynote list", "plan reference notes", "sheet notes", "live table", "legend", "keynote badge", "hex badge", "table graphics", "border", "zebra stripe"],
  },
  {
    name: "documents.updateKeynoteList",
    summary: "Updates an existing live sheet Keynote List's `title`, `tableName`, `keynotes`, `keyBadge` (`\"box\" | \"hex\" | \"circle\" | \"plain\"`), `showGroups`, `showColumnHeaders`, or shared `graphics` (`SheetTableGraphics`, or `null` to reset) in place.",
    signature: `updateKeynoteList(ctx: ScriptContext, itemId: string, changes: { readonly title?: string; readonly tableName?: string; readonly keynotes?: readonly { readonly key: string; readonly text: string; readonly group?: string }[]; readonly upsertKeynotes?: readonly { readonly key: string; readonly text: string; readonly group?: string }[]; readonly removeKeynotes?: readonly string[]; readonly keynoteReplace?: readonly { readonly key: string; readonly replace: readonly TextReplaceOp[] }[]; readonly keyBadge?: ${KEYNOTE_BADGE_TYPE}; readonly showGroups?: boolean; readonly showColumnHeaders?: boolean; readonly graphics?: ${TABLE_GRAPHICS_TYPE} | null }): void`,
    example: layout(`    const sh = documents.sheet(ctx, { number: "M-101", name: "Mechanical Plan" });\n    const id = documents.keynoteList(ctx, sh, { x: units.mm(45), y: units.mm(375) }, { keynotes: [{ key: "M1", text: "Provide isolation damper and balancing test port.", group: "Ductwork" }] });\n    documents.updateKeynoteList(ctx, id, { keyBadge: "circle", showColumnHeaders: true, graphics: { border: "header_only", headerFill: "light", zebraStripe: true } });`, "{ ids: [] }"),
    topics: ["update keynote list", "keynote list", "plan reference notes", "keynote badge", "table graphics", "border"],
  },
  {
    name: "documents.listStandardNoteSets",
    summary: "Lists reusable discipline general-notes and specification sets (electrical-general, electrical-demolition, mechanical-general, plumbing-general, fire-protection-general, architectural-general, structural-steel-concrete) so scripts pull standard notes instead of regenerating boilerplate.",
    signature: "listStandardNoteSets(discipline?: string): readonly StandardNoteSetSummary[]",
    example: layout(`    const sets = documents.listStandardNoteSets("electrical");\n    ctx.report("Standard note sets", { sets: sets.map((s) => s.id) });`, "{ ids: [] }"),
    topics: ["general notes", "standard notes", "spec library", "boilerplate", "sheet notes"],
  },
  {
    name: "documents.placeStandardNotes",
    summary: "Places a formatted, numbered standard general-notes block from the reusable library onto a sheet or view, with optional custom title, extra project-specific notes, or excluded starter note numbers. `at` is the block's top-left corner; on a sheet, paper mm from the sheet's top-left corner (y down).",
    signature: "placeStandardNotes(ctx: ScriptContext, ownerRef: string, setId: string, at: { x: Measure; y: Measure }, opts?: FormatStandardNoteOptions & { id?: string; width?: Measure }): string",
    example: layout(`    const sh = documents.sheet(ctx, { number: "E-001", name: "Electrical Notes" });\n    documents.placeStandardNotes(ctx, sh, "electrical-general", { x: units.mm(650), y: units.mm(500) }, { extraNotes: ["COORDINATE FLOOR BOXES WITH FURNITURE LAYOUT."] });`, "{ ids: [] }"),
    topics: ["general notes", "standard notes", "spec library", "sheet notes", "place notes"],
  },
  {
    name: "documents.staticTable",
    summary: "Creates a static custom-rows schedule view (`source.kind: \"static\"`) that places on sheets like any schedule. Limits: name up to 120 characters (a view name), up to 60 columns, each `widthMm` 8 to 200 mm (split a wider column or use a sheet note), labels up to 120 characters, up to 2,000 rows. Change its rows later with `documents.editStaticTable`.",
    signature: "staticTable(ctx: ScriptContext, spec: StaticTableSpec): string",
    example: layout(`    const tbl = documents.staticTable(ctx, { name: "DESIGN CRITERIA", columns: [{ key: "item", label: "PARAMETER", widthMm: 50 }, { key: "value", label: "BASIS", widthMm: 70 }], rows: [{ item: "Climate Zone", value: "ASHRAE 4A" }, { item: "Energy Code", value: "IECC 2021" }] });\n    const sh = documents.sheet(ctx, { number: "G-010", name: "Design Basis" });\n    documents.place(ctx, sh, tbl, { x: units.mm(180), y: units.mm(160) });`, "{ ids: [] }"),
    topics: ["static table", "custom table", "schedule", "design criteria", "code summary", "sheet table", "column width", "200 mm"],
  },
  {
    name: "documents.editStaticTable",
    summary: "Changes a static table's rows in one undo step: `update` cells of rows picked by 0-based index or by cell values (`{ item: \"Energy Code\" }`, exactly one row), `remove` rows, `add` rows (at `at`, default the end), or replace every row with `rows`. Targets are found in the rows as they stand before the edit; a key that isn't a column is refused with the table's columns. Where the table is placed, its sheet shows the new rows.",
    signature: "editStaticTable(ctx: ScriptContext, table: string, spec: { update?: readonly { row: number | Record<string, string | number | boolean | null>; values: Record<string, string | number | boolean | null> }[]; remove?: readonly (number | Record<string, string | number | boolean | null>)[]; add?: readonly Record<string, string | number | boolean | null>[]; at?: number; rows?: readonly Record<string, string | number | boolean | null>[] }): { viewId: string; rows: number; updated: number; removed: number; added: number }",
    example: layout(`    const tbl = documents.staticTable(ctx, { name: "DESIGN CRITERIA", columns: [{ key: "item", label: "PARAMETER", widthMm: 50 }, { key: "value", label: "BASIS", widthMm: 70 }], rows: [{ item: "Climate Zone", value: "4A" }, { item: "Energy Code", value: "IECC 2018" }, { item: "Draft", value: "remove me" }] });\n    const r = documents.editStaticTable(ctx, tbl, { update: [{ row: { item: "Energy Code" }, values: { value: "IECC 2021" } }], remove: [2], add: [{ item: "Occupancy", value: "B" }], at: 1 });\n    ctx.report("Static table rows", r);`, "{ ids: [] }"),
    topics: ["static table", "edit static table", "static table rows", "edit table row", "add table row", "remove table row", "update table cell", "custom table", "sheet table", "design criteria", "set_view_properties"],
  },
  {
    name: "documents.placeSpecSheet",
    summary: "Places a 2–4 column CSI specification block with auto-flow column breaks.",
    signature: "placeSpecSheet(ctx: ScriptContext, sheetRef: string, at: { x: Measure; y: Measure }, opts: PlaceSpecSheetOptions): string",
    example: layout(`    const sh = documents.sheet(ctx, { number: "M-002", name: "Mechanical Specifications" });\n    documents.placeSpecSheet(ctx, sh, { x: units.mm(30), y: units.mm(30) }, { title: "MECHANICAL SPECIFICATIONS", columns: 3, widthMm: 760, maxHeightMm: 460, sections: [{ code: "23 05 00", heading: "COMMON WORK RESULTS FOR HVAC", paragraphs: ["1.01 Furnish and install complete operating systems per ASHRAE and SMACNA standards."] }] });`, "{ ids: [] }"),
    topics: ["spec sheet", "specifications", "csi", "multi-column", "spec block"],
  },
  {
    name: "documents.placeLegend",
    summary: "Places a discipline-neutral, live, model-driven legend onto a sheet with configurable `discipline`, `includeSystems`, `includeRiseDrop` (auto-detects pipe/duct/conduit elbow up/down, tee up/down, and through-riser symbols, or accepts an explicit symbol list), `riseDropDetail` (`\"auto\" | \"single_line\" | \"double_line\"`), `includeParts`, `includeCategories`, `excludeCategories`, `showQuantities` (default false), `groupBy`, `sortBy`, `showDescriptions`, `lineSeparator`, `columns`, `monochromeLines`, and shared `graphics` (`SheetTableGraphics`: `border`, `rowDivider`, `columnDivider`, `headerFill`, `zebraStripe`, `titleAlign`, `textSizeMm`, `maxWidthMm`, `columns`, `cellPaddingMm`).",
    signature: `placeLegend(ctx: ScriptContext, sheetRef: string, at: { x: Measure; y: Measure }, opts?: PlaceLegendOptions & { readonly graphics?: ${TABLE_GRAPHICS_TYPE} }): string`,
    example: layout(`    const sh = documents.sheet(ctx, { number: "P-001", name: "Plumbing Legend & Notes" });\n    documents.placeLegend(ctx, sh, { x: units.mm(45), y: units.mm(245) }, { discipline: "plumbing", includeRiseDrop: true, excludeCategories: ["civil"], showQuantities: false, groupBy: "section", sortBy: "name", monochromeLines: true, title: "PLUMBING LEGEND", graphics: { border: "box", rowDivider: "hairline", headerFill: "light" } });`, "{ ids: [] }"),
    topics: ["legend", "symbol legend", "line legend", "rise drop", "turn up", "turn down", "tee up", "tee down", "plumbing legend", "sheet legend", "live legend", "extensible legend", "table graphics", "border", "header fill"],
  },
  {
    name: "documents.updateLegend",
    summary: "Updates an existing live legend block's filters (`discipline`, `includeSystems`, `includeRiseDrop`, `riseDropDetail`, `includeCategories`, `excludeCategories`), `showQuantities`, `groupBy`, `sortBy`, `showDescriptions`, `lineSeparator`, `columns`, `monochromeLines`, or shared `graphics` (`SheetTableGraphics`, or `null` to reset) in place.",
    signature: `updateLegend(ctx: ScriptContext, itemId: string, changes: Omit<PlaceLegendOptions, "id" | "textSize" | "graphics"> & { readonly graphics?: ${TABLE_GRAPHICS_TYPE} | null }): void`,
    example: layout(`    const sh = documents.sheet(ctx, { number: "P-001", name: "Legend" });\n    const id = documents.placeLegend(ctx, sh, { x: units.mm(45), y: units.mm(245) }, { discipline: "plumbing" });\n    documents.updateLegend(ctx, id, { includeRiseDrop: ["elbow_up", "elbow_down", "tee_up", "tee_down", "up_and_down"], riseDropDetail: "auto", showQuantities: true, graphics: { border: "header_only", zebraStripe: false } });`, "{ ids: [] }"),
    topics: ["update legend", "legend settings", "legend filter", "rise drop", "live legend", "table graphics"],
  },
  {
    name: "documents.placeCalcBlock",
    summary: "Places a live calculation sheet table block (e.g. `water_pressure_loss` with `hunterCurve`/`supplyPsi`/`maxVelocityFps`/`maxFrictionPsi`, or `gas_sizing` with `useBuiltinFallback` and per-zone pressure breakdown) rendered identically in browser and PDF, with optional shared `graphics` (`SheetTableGraphics`).",
    signature: `placeCalcBlock(ctx: ScriptContext, sheetRef: string, templateId: string, at: { x: Measure; y: Measure }, opts?: PlaceCalcBlockOptions & { readonly graphics?: ${TABLE_GRAPHICS_TYPE} }): string`,
    example: layout(`    const sh = documents.sheet(ctx, { number: "P-103", name: "Fuel Gas Plan & Sizing" });\n    documents.placeCalcBlock(ctx, sh, "gas_sizing", { x: units.mm(445), y: units.mm(345) }, { title: "IFGC GAS PIPE SIZING CALCULATION", useBuiltinFallback: true, graphics: { border: "box", headerFill: "light", zebraStripe: true } });`, "{ ids: [] }"),
    topics: ["calc block", "calculation table", "gas sizing", "water pressure loss", "hunter curve", "sheet table", "table graphics", "border", "zebra stripe"],
  },
  {
    name: "documents.updateCalcBlock",
    summary: "Updates a live calculation block's configurable options (e.g. `hunterCurve`, `supplyPsi`, `maxVelocityFps`, `maxFrictionPsi`, `useBuiltinFallback`) and optional shared `graphics` (`SheetTableGraphics`, or `null` to reset) in place.",
    signature: `updateCalcBlock(ctx: ScriptContext, itemId: string, changes: Pick<PlaceCalcBlockOptions, 'title' | 'subjectId' | 'useBuiltinFallback' | 'options'> & { readonly graphics?: ${TABLE_GRAPHICS_TYPE} | null }): void`,
    example: layout(`    const sh = documents.sheet(ctx, { number: "P-101", name: "Water" });\n    const id = documents.placeCalcBlock(ctx, sh, "water_pressure_loss", { x: units.mm(45), y: units.mm(45) });\n    documents.updateCalcBlock(ctx, id, { options: { supplyPsi: 70, hunterCurve: "ashrae_a", maxVelocityFps: 6 }, graphics: { headerFill: "solid", titleAlign: "center" } });`, "{ ids: [] }"),
    topics: ["update calc", "calc options", "hunter curve", "water pressure loss", "gas sizing", "table graphics"],
  },
  {
    name: "documents.placeChart",
    summary: "Places a live printable sheet chart (e.g. `plumbing.hunter_curve`, `plumbing.friction_loss_chart`, or `civil.inlet_capacity_curve` for FHWA HEC-22 inlet capacity curves) directly on a sheet.",
    signature: "placeChart(ctx: ScriptContext, sheet: string, chart: string, box: { x: Measure; y: Measure; width: Measure; height: Measure }, options?: { id?: string; title?: string; params?: Record<string, string | number | boolean> }): string",
    example: layout(`    const sh = documents.sheet(ctx, { number: "P-101", name: "Water" });\n    documents.placeChart(ctx, sh, "plumbing.hunter_curve", { x: units.mm(255), y: units.mm(400), width: units.mm(150), height: units.mm(90) });\n    documents.placeChart(ctx, sh, "plumbing.friction_loss_chart", { x: units.mm(255), y: units.mm(498), width: units.mm(150), height: units.mm(90) });`, "{ ids: [] }"),
    topics: ["chart", "figure", "hunter curve", "friction loss", "hazen williams", "plumbing chart", "inlet capacity curve", "civil chart", "sheet chart"],
  },
  {
    name: "documents.linkedDetails",
    summary: "Returns every detail view linked to an element or system (directly via `linkedElementIds` or via its system in `linkedSystemIds`), including `refCode` (e.g. `\"1/P-501\"`) and sheet/detail numbers.",
    signature: "linkedDetails(ctx: ScriptContext, elementId: string): readonly LinkedDetailRef[]",
    example: layout(`    ctx.report("linked details", documents.linkedDetails(ctx, "wh-1"));`, '{ kinds: ["part", "view", "sheet", "viewport"] }'),
    topics: ["detail link", "see detail", "linked details", "detail staleness", "coordination"],
  },
  {
    name: "documents.detailLinkedElements",
    summary: "Returns every model element and system linked to a detail view (`linkedElementIds` and `linkedSystemIds`).",
    signature: "detailLinkedElements(ctx: ScriptContext, detailViewId: string): readonly LinkedDetailElementRef[]",
    example: layout(`    ctx.report("detail elements", documents.detailLinkedElements(ctx, "view-detail-wh-assembly"));`, '{ kinds: ["part", "view", "mep_system"] }'),
    topics: ["detail link", "linked elements", "detail view", "coordination"],
  },
  {
    name: "documents.inspectSheetLayout",
    summary: "Reads rendered paper-mm bounding boxes of every viewport, expanded calculation table, live legend, and sheet note on a sheet, returning overlaps and title-block/margin encroachments against the same drawing area (and tolerance) as the warning an edit gets and Print Proof's viewport_overhang. Boxes are measured from the sheet's top-left corner, y down (`xMm`/`yMm` are each box's top-left), the frame `documents.place` and sheet notes use.",
    signature: "inspectSheetLayout(ctx: ScriptContext, sheetRef: string): SheetLayoutInspection",
    example: layout(`    const sh = documents.sheet(ctx, { number: "P-001", name: "Plumbing Cover" });\n    documents.placeLegend(ctx, sh, { x: units.mm(45), y: units.mm(245) }, { discipline: "plumbing" });\n    ctx.report("Sheet layout", documents.inspectSheetLayout(ctx, sh));`, "{ ids: [] }"),
    topics: ["sheet layout", "overlap check", "sheet bounds", "title block collision", "inspect sheet"],
  },
  {
    name: "documents.renderSheet",
    summary: "Queues a PNG image of one sheet (by id or sheet number) to be rasterized by the host and returned directly in bim_run_script's answer. `regionMm` is in PAPER millimetres from the sheet's top-left corner (y down), not model millimetres. Set `linkedModels: false` to omit linked context from saved 3D views on the sheet.",
    signature: "renderSheet(ctx: ScriptContext, sheetRef: string, opts?: { label?: string; regionMm?: RenderBox; includeMarkups?: boolean; includeResolvedMarkups?: boolean; monochromeSheet?: boolean; highlightIds?: readonly string[]; linkedModels?: boolean; dpi?: number; maxPx?: number }): ScriptRenderRequest",
    example: layout(`    const sh = documents.sheet(ctx, { number: "A-101", name: "Floor Plan" });\n    documents.renderSheet(ctx, sh, { includeMarkups: true, monochromeSheet: true });`, "{ ids: [] }"),
    topics: ["render sheet", "sheet image", "png", "visual check", "markup"],
  },
  {
    name: "documents.renderView",
    summary: "Queues a PNG image of one view (by id or exact name) to be rasterized by the host and returned directly in bim_run_script's answer. Crop with one of: regionMm, paper millimetres from the image's top-left corner, the same on every view and sheet (the answer's region_mm is in these units; the view's paper is its crop at its scale plus a 10 mm margin); modelRegion, model coordinates (plan x/y; give z too for a section or elevation, which shows z up the page), which the host places on the view's paper through the view's own mapping; or around: [ids] (with padding, default 1 m), the elements' boxes. Every coordinate is a number of millimetres or a length (units.ft(53.5)). A region off the view's paper is refused in words (render_note) rather than shrunk to a corner. A saved 3D view prints from its camera, clipped to its 3D crop box (one saved without a box frames the heights it prints, not a fixed 0–30 ft), with floor slabs, roofs and ceilings drawn as solids that hide what is behind them, and linked models (the architect's IFC) as halftone context unless `linkedModels: false`.",
    signature: "renderView(ctx: ScriptContext, viewRef: string, opts?: { label?: string; regionMm?: RenderBox; modelRegion?: RenderBox; around?: readonly string[]; padding?: Measure; highlightIds?: readonly string[]; linkedModels?: boolean; dpi?: number; maxPx?: number }): ScriptRenderRequest",
    example: layout(`${PLAN}\n    documents.renderView(ctx, plan, { dpi: 150 });\n    // The same plan cropped to model coordinates: a 20 ft x 15 ft corner of the building.\n    documents.renderView(ctx, plan, { label: "Corner", modelRegion: { min: { x: units.ft(0), y: units.ft(0) }, max: { x: units.ft(20), y: units.ft(15) } }, dpi: 200 });`),
    topics: ["render view", "view image", "png", "visual check", "crop render", "regionMm", "modelRegion", "render around elements", "zoom view image", "paper millimetres", "paper mm", "3d render", "iso render", "linked model context", "linked IFC walls", "hidden line", "printed 3d view"],
  },
  {
    name: "documents.exportModel",
    summary: "Queues a 3D mesh, BIM, or AutoCAD CAD file export (`glb`, `obj`, `stl`, `ifc`, `dwg` binary AutoCAD R2000–R2018, `dxf`, or any add-on export target) for the whole model, a single level, specific elements/parts, a 2D view (`{ view }`), or a paper-space sheet (`{ sheet }`). An editing preview reports export settings and files are written only after approval and save; export-only scripts export a saved revision directly.",
    signature: "exportModel(ctx: ScriptContext, spec?: ExportModelSpec): ScriptExportRequest",
    example: layout(`    const lv = building.level(ctx, { id: "L1", name: "Level 1", elevation: units.ft(0) });\n    const w = building.walls(ctx, { level: lv, height: units.ft(10), thickness: units.in(6), points: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(20), y: units.ft(0) }] });\n    documents.exportModel(ctx, { format: "dwg", scope: "model", unit: "in", fileName: "building-3d.dwg" });\n    documents.exportModel(ctx, { format: "glb", scope: { elements: [w.element(1)] }, detail: "fine", fileName: "wall-export.glb" });`),
    topics: ["export", "export 3d", "glb", "gltf", "obj", "stl", "ifc", "dwg", "dxf", "autocad", "sketchup", "blender", "rhino", "cad", "mesh", "part", "download"],
  },
  {
    name: "documents.underlays",
    summary: 'Read kinds: ["drawing_underlay"] for saved CAD, PDF and image links. hostLevelId identifies the level for plan tracing or is null for other planes. externalDrawingCount counts declared CAD references, not files opened.',
    signature: "underlays(ctx: ScriptContext): readonly UnderlaySummary[]",
    example: layout(`    const list = documents.underlays(ctx);
    ctx.report("Linked underlays", list);`, '{ levels: true, kinds: ["drawing_underlay", "reference_plane", "view"] }'),
    topics: ["underlay", "existing underlays", "list linked drawings", "linked PDF pages", "cad", "dwg", "dxf", "vector pdf", "background", "layers", "reference plane", "section"],
  },
  {
    name: "documents.linkCad",
    summary: "Links scaled CAD (DWG/DXF) or vector PDF to a level, reference plane, section/elevation or explicit 3D plane. Supports display order, color, layers and view-only binding. Pass sourceFileDigest when the exact original file SHA-256 is available. For hosted drawings use mutiny files link or pass modelFileId plus digest and parsed vectors. Files are read by the host outside the script sandbox.",
    signature: "linkCad(ctx: ScriptContext, spec: LinkCadUnderlaySpec): string",
    example: layout(`    const lv = building.level(ctx, { id: "L1", name: "Level 1", elevation: units.ft(0) });\n    const id = documents.linkCad(ctx, {\n      name: "A-101_Arch.dwg",\n      format: "dwg",\n      host: { kind: "level", level: lv },\n      cadUnit: "in",\n      displayMode: "background",\n      colorMode: "halftone",\n      vectors: { unit: "in", layers: [{ name: "A-WALL", color: "#334155", visible: true }], segments: [{ x1: 0, y1: 0, x2: 240, y2: 0, layer: "A-WALL" }] },\n    });\n    ctx.report("Linked CAD", { id });`),
    topics: ["underlay", "link cad", "dwg", "dxf", "vector pdf", "level", "reference plane", "section", "elevation", "background", "foreground"],
  },
  {
    name: "documents.reloadCad",
    summary: "Reload a linked CAD drawing from model files in place. Pass its current sourceFileDigest as expectedDigest, a new file id, new digest and parsed linework. Preserves scale, placement, layers and lock. Use mutiny files reload for headless file access.",
    signature: "reloadCad(ctx: ScriptContext, underlayId: string, spec: ReloadCadSpec): void",
    example: KIT_EXAMPLE_SOURCES["cad-file-link"] ?? "",
    topics: ["reload cad", "refresh", "model files", "relink", "dwg", "dxf", "underlay", "cad-file-link"],
  },
  {
    name: "documents.editUnderlay",
    summary: "Updates a linked CAD or vector PDF underlay's 3D host plane, view-only binding, display order (`background`/`foreground`), color mode (`preserve`/`halftone`/`monochrome`), hidden layers, visibility, opacity, lock, offset, or rotation.",
    signature: "editUnderlay(ctx: ScriptContext, underlayRef: string, patch: EditCadUnderlayPatch): void",
    example: layout(`    const lv = building.level(ctx, { id: "L1", name: "Level 1", elevation: units.ft(0) });\n    const id = documents.linkCad(ctx, {\n      name: "A-101.dwg",\n      host: { kind: "level", level: lv },\n      vectors: { unit: "in", layers: [{ name: "A-WALL", visible: true }, { name: "A-FURN", visible: true }], segments: [{ x1: 0, y1: 0, x2: 120, y2: 0, layer: "A-WALL" }] },\n    });\n    documents.editUnderlay(ctx, id, { colorMode: "halftone", hiddenLayers: ["A-FURN"], opacityPct: 45 });`),
    topics: ["underlay", "cad", "dwg", "layers", "halftone", "background", "foreground", "visibility"],
  },
  {
    name: "documents.checkUnderlayAlignment",
    summary: "Verifies whether native 3D modeled elements (walls, columns, beams, slabs, equipment, duct/pipe runs) align with a linked CAD or vector PDF underlay in its 3D plane (floor plan, reference plane, or section/elevation). Returns per-element status (`aligned` | `shifted` | `unmatched`), offset in mm, angular delta, and matched CAD layer.",
    signature: "checkUnderlayAlignment(ctx: ScriptContext, underlayRef: string, opts?: { elementIds?: readonly string[]; kinds?: readonly string[]; tolerance?: Measure; searchRadius?: Measure; angleToleranceDeg?: number; planeThickness?: Measure }): UnderlayAlignmentReport",
    example: layout(`    const lv = building.level(ctx, { id: "L1", name: "Level 1", elevation: units.ft(0) });\n    building.walls(ctx, { level: lv, height: units.ft(10), thickness: units.in(6), points: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(20), y: units.ft(0) }] });\n    const id = documents.linkCad(ctx, {\n      name: "A-101.dwg",\n      host: { kind: "level", level: lv },\n      cadUnit: "ft",\n      vectors: { unit: "ft", layers: [{ name: "A-WALL", visible: true }], segments: [{ x1: 0, y1: 0, x2: 20, y2: 0, layer: "A-WALL" }] },\n    });\n    ctx.report("Alignment", documents.checkUnderlayAlignment(ctx, id, { tolerance: units.in(1) }));`),
    topics: ["underlay", "alignment", "cad", "dwg", "pdf", "qa", "verify", "remodel", "architectural background"],
  },
  {
    name: "documents.compareUnderlayLinework",
    summary: "Compares stored segments from two placed vector underlays on the same plane. Grouping uses a millimetre grid. A moved segment is one removal and one addition. Not a source-file, entity, annotation, or external reference check.",
    signature: "compareUnderlayLinework(ctx: ScriptContext, beforeId: string, afterId: string, opts: { readonly grid: Measure; readonly limit?: number }): UnderlayLineworkComparison",
    example: layout(`    const level = building.level(ctx, { id: "L1", name: "Level 1", elevation: units.mm(0) });\n    const host = { kind: "level", level } as const;\n    const layer = { name: "A-OPENING" };\n    const before = documents.linkCad(ctx, { name: "Plan R1.dxf", format: "dxf", host, vectors: { unit: "mm", layers: [layer], segments: [{ x1: 0, y1: 0, x2: 900, y2: 0 }] } });\n    const after = documents.linkCad(ctx, { name: "Plan R2.dxf", format: "dxf", host, vectors: { unit: "mm", layers: [layer], segments: [{ x1: 100, y1: 0, x2: 1000, y2: 0 }] } });\n    ctx.report("Changed drawing segments", documents.compareUnderlayLinework(ctx, before, after, { grid: units.mm(1) }));`, '{ levels: true, kinds: ["drawing_underlay"] }'),
    topics: ["underlay", "cad", "revision compare", "drawing changes", "linework"],
  },
  {
    name: "documents.reviewUnderlayOpeningImpacts",
    summary: "Check named saved wall openings on the level shared by two saved CAD or vector PDF underlays. List only openings whose plan footprint contacts changed stored linework. This is a review hint, not a source match, approval, or quantity change.",
    signature: "reviewUnderlayOpeningImpacts(ctx: ScriptContext, beforeId: string, afterId: string, opts: { readonly openingIds: readonly string[]; readonly grid: Measure }): UnderlayOpeningImpactReport",
    example: layout(`    const before = ctx.model.ofKind("drawing_underlay").find((el) => el.id === "plan-r1");\n    const after = ctx.model.ofKind("drawing_underlay").find((el) => el.id === "plan-r2");\n    const opening = ctx.model.ofKind("opening").find((el) => el.id === "door-entry");\n    if (before && after && opening) {\n      ctx.report("Opening revision contacts", documents.reviewUnderlayOpeningImpacts(ctx, before.id, after.id, { openingIds: [opening.id], grid: units.mm(1) }));\n    } else {\n      ctx.report("Opening revision contacts", "Choose two saved underlays and a saved opening on their level.");\n    }`, '{ levels: true, kinds: ["drawing_underlay", "opening", "wall"] }'),
    topics: ["underlay", "revision compare", "opening", "drawing changes"],
  },
  {
    name: "documents.reviewUnderlayControls",
    summary: "Check stored endpoints on a level-hosted CAD or vector PDF underlay against saved site benchmarks. Reports residuals and an exact saved-basis digest for stale rechecks. Does not verify original files, reproject, or apply alignment.",
    signature: "reviewUnderlayControls(ctx: ScriptContext, spec: UnderlayControlReviewSpec): UnderlayControlReview",
    example: layout(`    if (!ctx.model.find("A-101-survey") || !ctx.model.find("site")) { ctx.report("Controls", "Open the saved drawing and surveyed site first."); return; }\n    const report = documents.reviewUnderlayControls(ctx, { underlayId: "A-101-survey", crsCode: "LOCAL:1", horizontalDatum: "Sample grid", verticalDatum: "Sample datum", tolerance: units.mm(2), controls: [{ benchmarkId: "CP-1", source: { x: 0, y: 0 } }, { benchmarkId: "CP-2", source: { x: 1000, y: 0 } }] });\n    ctx.report("Controls", report);`, '{ levels: true, kinds: ["site", "drawing_underlay"] }'),
    topics: ["survey", "underlay", "control points", "benchmark", "datum", "alignment"],
  },
  {
    name: "markups.orphaned",
    summary: "Preflight orphaned review markups before printing a check set or after branch rebase. Find callouts omitted because the owner sheet is missing, deleted or no longer a sheet. Requires a complete model (reads.all). Never changes notes.",
    signature: 'orphaned(ctx: ScriptContext): readonly { readonly code: "orphaned_markup"; readonly markupId: string; readonly ownerId: string; readonly status: MarkupStatus; readonly reason: "missing" | "deleted" | "not_sheet"; readonly elementIds: readonly string[]; readonly message: string }[]',
    example: layout(`    const missing = markups.orphaned(ctx);\n    ctx.report("Review markup owners", { count: missing.length, first: missing.slice(0, 10) });`, "{ all: true }"),
    topics: ["orphaned markups", "missing sheet", "retired sheet", "orphan callouts", "unprinted notes", "review preflight", "markup owners", "deleted sheet", "omitted markups"],
  },
  {
    name: "markups.sheetsWithMarkups",
    summary: "Lists every sheet in the drawing set that carries review markups matching status (default \"open\"), with counts, paper bounds, and overlapped viewports.",
    signature: "sheetsWithMarkups(ctx: ScriptContext, opts?: { status?: MarkupStatus | \"all\" }): readonly MarkedSheetSummary[]",
    example: layout(`    const sh = documents.sheet(ctx, { number: "M-101", name: "Mechanical Plan" });\n    markups.add(ctx, sh, { points: [{ x: 120, y: 120 }, { x: 260, y: 120 }], color: "#dc2626" });\n    ctx.report("Marked sheets", markups.sheetsWithMarkups(ctx));`),
    topics: ["markups", "redlines", "sheets with markups", "review", "marker"],
  },
  {
    name: "markups.list",
    summary: "Lists review markups on one sheet (by id or sheet number), including paper bounds and exact model coordinates (ft) for every viewport each stroke sits over.",
    signature: "list(ctx: ScriptContext, sheetRef: string, opts?: { status?: MarkupStatus | \"all\" }): readonly SheetMarkupSummary[]",
    example: layout(`    const sh = documents.sheet(ctx, { number: "M-101", name: "Mechanical Plan" });\n    markups.add(ctx, sh, { points: [{ x: 120, y: 120 }, { x: 240, y: 160 }] });\n    ctx.report("Markups on M-101", markups.list(ctx, "M-101"));`),
    topics: ["markups", "redlines", "list markups", "model coordinates", "review"],
  },
  {
    name: "markups.renderSheet",
    summary: "Queues a sheet PNG image with human review markups drawn in vivid colour over crisp monochrome linework, each with its note printed beside it in black, optionally auto-cropped around specific markup ids or open markups (the crop takes in their notes).",
    signature: "renderSheet(ctx: ScriptContext, sheetRef: string, opts?: RenderSheetMarkupOptions): ScriptRenderRequest",
    example: layout(`    const sh = documents.sheet(ctx, { number: "M-101", name: "Mechanical Plan" });\n    markups.add(ctx, sh, { points: [{ x: 150, y: 140 }, { x: 300, y: 140 }] });\n    markups.renderSheet(ctx, "M-101", { focusStatus: "open" });`),
    topics: ["markups", "redlines", "render sheet", "sheet image", "png", "vision", "inspect markups"],
  },
  {
    name: "markups.renderAllMarkedSheets",
    summary: "Finds every sheet with open review markups and queues full-sheet + zoomed-crop PNG images in one call (up to 6 images), returning the sheet summary.",
    signature: "renderAllMarkedSheets(ctx: ScriptContext, opts?: RenderAllMarkedSheetsOptions): { readonly sheets: readonly MarkedSheetSummary[]; readonly queuedRenders: readonly ScriptRenderRequest[] }",
    example: layout(`    const sh = documents.sheet(ctx, { number: "M-101", name: "Mechanical Plan" });\n    markups.add(ctx, sh, { points: [{ x: 140, y: 150 }, { x: 280, y: 150 }] });\n    const res = markups.renderAllMarkedSheets(ctx);\n    ctx.report("Marked sheets", res.sheets);`),
    topics: ["markups", "redlines", "all marked sheets", "grab markups", "render images", "revision"],
  },
  {
    name: "markups.add",
    summary: "Adds a felt-tip marker or highlighter review markup stroke onto a sheet in paper coordinates (mm or units.*).",
    signature: "add(ctx: ScriptContext, sheetRef: string, spec: AddSheetMarkupSpec): string",
    example: layout(`    const sh = documents.sheet(ctx, { number: "M-101", name: "Mechanical Plan" });\n    markups.add(ctx, sh, { tool: "marker", color: "#dc2626", widthMm: 2.2, points: [{ x: 140, y: 140 }, { x: 280, y: 140 }] });`),
    topics: ["markups", "add markup", "marker", "highlighter", "redline"],
  },
  {
    name: "markups.callout",
    summary: "Adds a review callout leader pointing at a sheet paper coordinate with a short review note and optional executable revision spec.",
    signature: "callout(ctx: ScriptContext, sheetRef: string, spec: CalloutMarkupSpec): string",
    example: layout(`    const sh = documents.sheet(ctx, { number: "P-101", name: "Plumbing Plan" });\n    markups.callout(ctx, sh, { at: { x: 240, y: 210 }, text: "Verify RPZ test clearance", author: "Review Agent" });`),
    topics: ["markups", "callout", "leader", "review", "redline", "markup"],
  },
  {
    name: "markups.arrow",
    summary: "Adds a directional review arrow with a geometric arrowhead between two paper coordinates on a sheet.",
    signature: "arrow(ctx: ScriptContext, sheetRef: string, spec: ArrowMarkupSpec): string",
    example: layout(`    const sh = documents.sheet(ctx, { number: "P-101", name: "Plumbing Plan" });\n    markups.arrow(ctx, sh, { from: { x: 180, y: 180 }, to: { x: 220, y: 200 }, note: "Shift pipe route east" });`),
    topics: ["markups", "arrow", "pointer", "review", "redline", "markup"],
  },
  {
    name: "markups.cloud",
    summary: "Adds a scalloped AEC revision cloud around a paper-space bounding box [min, max] on a sheet.",
    signature: "cloud(ctx: ScriptContext, sheetRef: string, spec: CloudMarkupSpec): string",
    example: layout(`    const sh = documents.sheet(ctx, { number: "P-101", name: "Plumbing Plan" });\n    markups.cloud(ctx, sh, { min: { x: 260, y: 180 }, max: { x: 340, y: 240 }, note: "Revision cloud 1" });`),
    topics: ["markups", "cloud", "revision cloud", "review", "redline", "markup"],
  },
  {
    name: "markups.highlight",
    summary: "Adds a translucent highlighter review stroke along points or between from and to in sheet paper coordinates.",
    signature: "highlight(ctx: ScriptContext, sheetRef: string, spec: HighlightMarkupSpec): string",
    example: layout(`    const sh = documents.sheet(ctx, { number: "P-101", name: "Plumbing Plan" });\n    markups.highlight(ctx, sh, { from: { x: 120, y: 120 }, to: { x: 220, y: 120 }, note: "Verified sizing note" });`),
    topics: ["markups", "highlight", "highlighter", "review", "redline", "markup"],
  },
  {
    name: "markups.comment",
    summary: "Adds a compact review comment pin at a paper coordinate carrying a review text note and optional executable revision.",
    signature: "comment(ctx: ScriptContext, sheetRef: string, spec: CommentMarkupSpec): string",
    example: layout(`    const sh = documents.sheet(ctx, { number: "P-101", name: "Plumbing Plan" });\n    markups.comment(ctx, sh, { at: { x: 360, y: 260 }, text: "Confirm fixture schedule mark matches plan" });`),
    topics: ["markups", "comment", "pin", "note", "review", "redline", "markup"],
  },
  {
    name: "markups.attachRevision",
    summary: "Attaches an open-source executable script revision spec (summary, scriptSource/commands, targetElementIds) to an existing sheet markup for 1-click preview/apply.",
    signature: "attachRevision(ctx: ScriptContext, markupId: string, spec: AttachMarkupRevisionSpec): void",
    example: layout(`    const sh = documents.sheet(ctx, { number: "P-101", name: "Plumbing Plan" });\n    const id = markups.callout(ctx, sh, { at: { x: 240, y: 210 }, text: "Offset pipe 12 in. north" });\n    markups.attachRevision(ctx, id, { summary: "Offset pipe 12 in. north to clear column", proposedBy: "Review Agent" });`),
    topics: ["markups", "attachRevision", "revision", "executable markup", "proposal", "review"],
  },
  {
    name: "markups.setRevisionStatus",
    summary: "Updates the lifecycle status (\"proposed\" | \"accepted\" | \"dismissed\") of an executable revision attached to a sheet markup, optionally marking it addressed.",
    signature: "setRevisionStatus(ctx: ScriptContext, markupId: string, revisionStatus: MarkupRevisionStatus, opts?: { appliedAtRevision?: number; addressedNote?: string; markAddressed?: boolean }): void",
    example: layout(`    const sh = documents.sheet(ctx, { number: "P-101", name: "Plumbing Plan" });\n    const id = markups.callout(ctx, sh, { at: { x: 240, y: 210 }, text: "Offset pipe 12 in. north" });\n    markups.attachRevision(ctx, id, { summary: "Offset pipe 12 in. north" });\n    markups.setRevisionStatus(ctx, id, "accepted", { appliedAtRevision: 2, markAddressed: true, addressedNote: "Applied in rev 2" });`),
    topics: ["markups", "setRevisionStatus", "revision status", "accept revision", "dismiss revision", "review"],
  },
  {
    name: "markups.markAddressed",
    summary: "Yellow-lines one or more sheet review markups as addressed (backcheck style) with an optional note of what was revised.",
    signature: "markAddressed(ctx: ScriptContext, markupIds: readonly string[], opts?: { note?: string; addressedBy?: string; highlightColor?: string }): void",
    example: layout(`    const sh = documents.sheet(ctx, { number: "M-101", name: "Mechanical Plan" });\n    const id = markups.add(ctx, sh, { points: [{ x: 140, y: 140 }, { x: 260, y: 140 }] });\n    markups.markAddressed(ctx, [id], { note: "Routed 14x10 supply duct along corridor" });`),
    topics: ["markups", "yellow line", "addressed", "backcheck", "redline"],
  },
  {
    name: "markups.resolve",
    summary: "Marks one or more sheet review markups as resolved (hidden from active review views).",
    signature: "resolve(ctx: ScriptContext, markupIds: readonly string[], opts?: { note?: string }): void",
    example: layout(`    const sh = documents.sheet(ctx, { number: "M-101", name: "Mechanical Plan" });\n    const id = markups.add(ctx, sh, { points: [{ x: 140, y: 140 }, { x: 260, y: 140 }] });\n    markups.resolve(ctx, [id]);`),
    topics: ["markups", "resolve", "close markup", "redline"],
  },
  {
    name: "markups.setNote",
    summary: "Writes the note on one or more sheet review markups (null removes it). The note prints beside the mark, black on white with capitals about 2.5 mm tall, in the editor sheet view, sheet images and check-set PDFs (wherever markups are included; issued sheets leave markups off). Strokes within 15 mm that share a note are one hand-drawn mark and print it once, in the nearest spot clear of other marks and notes. Use markups.list to find strokes with no note.",
    signature: "setNote(ctx: ScriptContext, markupIds: string | readonly string[], note: string | null): void",
    example: layout(`    const sh = documents.sheet(ctx, { number: "M-101", name: "Mechanical Plan" });\n    const a = markups.add(ctx, sh, { points: [{ x: 140, y: 140 }, { x: 160, y: 160 }] });\n    const b = markups.add(ctx, sh, { points: [{ x: 160, y: 140 }, { x: 140, y: 160 }] });\n    markups.setNote(ctx, [a, b], "This grille has no mark. Tag it so it can be scheduled.");\n    markups.renderSheet(ctx, sh, { focusMarkupIds: [a, b] });`),
    topics: ["markups", "markup note", "sheet markup note", "note on sheet markup", "add note to markup", "markup caption", "print markup note", "check set", "printed markup", "redline text", "add text to a redline", "review markup"],
  },
  {
    name: "markups.reopen",
    summary: "Reopens addressed or resolved sheet review markups back to open redline status.",
    signature: "reopen(ctx: ScriptContext, markupIds: readonly string[]): void",
    example: layout(`    const sh = documents.sheet(ctx, { number: "M-101", name: "Mechanical Plan" });\n    const id = markups.add(ctx, sh, { points: [{ x: 140, y: 140 }, { x: 260, y: 140 }], status: "addressed" });\n    markups.reopen(ctx, [id]);`),
    topics: ["markups", "reopen", "redline"],
  },
  {
    name: "markups.clear",
    summary: "Deletes sheet review markups on a sheet (optionally only those matching status).",
    signature: "clear(ctx: ScriptContext, sheetRef: string, opts?: { status?: MarkupStatus }): void",
    example: layout(`    const sh = documents.sheet(ctx, { number: "M-101", name: "Mechanical Plan" });\n    markups.add(ctx, sh, { points: [{ x: 140, y: 140 }, { x: 260, y: 140 }] });\n    markups.clear(ctx, sh, { status: "open" });`),
    topics: ["markups", "clear markups", "delete markups"],
  },
  {
    name: "ctx.editSteps",
    summary: "Sends a plan's edit as an add-on read or proposer returned it (one edit, or a batch such as a room template's circuits or a rebalance's moves), step by step. One approval still covers them.",
    signature: "editSteps(command: unknown): void",
    example: layout(CIRCUITED),
    topics: ["apply a plan", "send the plan", "batch", "rebalance", "room template"],
  },
  {
    name: "ctx.reads",
    summary: "The computed reads the model's add-ons offer, by id: panel loads (`electrical.loads`), the electrical check (`electrical.check`), feeder sizing (`electrical.feeder_proposal`), rebalance and room-template plans, the electrical and plumbing catalogues, duct size advice (`mechanical.duct_size`). `electrical.loads`, `electrical.check`, and `electrical.feeder_proposal` resolve NEC demand rules in unified code-of-record order: explicit `nec_edition` -> model's active `code_of_record.electrical` determination -> model's active `jurisdiction` adoption -> connected-load-only fallback (`electrical.feeder_proposal` requires an NEC edition from one of the first three sources).",
    signature: "reads(): readonly { id: string; label: string }[]",
    example: layout(`    const ids = ctx.reads().map((r) => r.id);\n    ctx.label(\`Reads here: \${ids.length}\`);\n${ROOF}`),
    topics: ["what can I read", "reads", "add-on reads", "catalogue", "panel loads", "electrical.loads", "electrical.check", "electrical.feeder_proposal", "code_of_record", "nec_edition"],
  },
  {
    name: "ctx.read",
    summary: "Runs an add-on read on the script's current model. A refusal stops the script with the add-on's reason. Send a plan's command with ctx.editSteps to keep it. For `electrical.loads`, `electrical.check` and `electrical.feeder_proposal`, omit `nec_edition` to use `code_of_record.electrical`, then `jurisdiction` adoption, else connected load only. An explicit edition differing from the model adds an override note. For incomplete loads use `electrical.load_inventory` with `{ panel }` for recorded VA and missing evidence only. `electrical.check` takes an optional `panel` (mark, panel name or id): that panel and everything it feeds, with `scope: { panel, nodes }` in the answer; loads on no circuit belong to no panel and are left out. Without `panel` it checks the whole model. Never size from a subtotal. The three design reads accept `occupancy` (`dwelling`, `hospital`, `hotel`, `warehouse`, default all others) for lighting demand. The `dwelling_optional` method (220.82, one dwelling) requires positive floor area and remains unverified pending licensed review. Pass the answer's `rules.id` as `rules` to documents.formSchedule. Showcase E-204 compares `ctx.read(\"electrical.loads\", { panel: \"HP-1\", nec_edition: \"2023\" })` with `occupancy: \"hospital\"`. Confirm both `loadBasis.sizingVa` (profile) and `loadBasis.feederSizingVa` (125% continuous) with an engineer. They can differ on the optional profile. See `loadBasis.notes`. For `profile` (saved name or profile) and `facts` (`{ floor_area: 250 }`), see electrical.saveDemandProfile for rules and load classes and electrical.setDemandProfile for panel facts and served area. Copy `bim_script_reference({ example: \"demand-profile\" })`. `ctx.read(\"electrical.conduit_fill\", { segmentId })` checks modeled EMT fill with recorded NEC and assigned individual conductors. It identifies missing evidence and requires licensed review.",
    signature: "read<T = unknown>(id: string, input?: unknown): T",
    example: route(`    const advice = ctx.read<{ suggested: { size: { width: number; height: number } } }>("mechanical.duct_size", { cfm: 1200, shape: "rect", height_mm: 305 });\n    const { width, height } = advice.suggested.size;\n    ctx.label(\`Supply main \${Math.round(width / 25.4)}x\${Math.round(height / 25.4)} for 1200 CFM\`);\n    routes.along(ctx, { level: "L1", domain: "duct", size: routes.rect(units.mm(width), units.mm(height)), system: { id: "sa-1", kind: "supply_air" }, height: units.ft(9), points: [{ x: units.ft(0), y: units.ft(10) }, { x: units.ft(30), y: units.ft(10) }] });`),
    topics: ["duct size", "suggest duct size", "panel loads", "phase totals", "read", "computed", "catalogue", "feeder size", "electrical.loads", "electrical.check", "electrical.feeder_proposal", "code_of_record", "nec_edition", "check one panel", "check panel and downstream", "occupancy", "dwelling", "hospital lighting", "E-204", "HP-1", "demand method", "dwelling_optional", "demand factors", "demand profile", "profile", "facts", "220.82", "load calculation", "conduit fill", "raceway fill", "installed conduit", "electrical.conduit_fill", "conductor area", "shared raceway", "NEC Chapter 9", "EMT fill"],
  },
  {
    name: "ctx.proposers",
    summary: "The proposers the model's add-ons offer: devices placed by a code's spacing or coverage (electrical.receptacles, plumbing.cleanouts…), each with what it places on.",
    signature: "proposers(): readonly { id: string; label: string; hosts: string }[]",
    example: layout(`    ctx.label(ctx.proposers().map((p) => p.label).join(", "));\n${ROOF}`),
    topics: ["proposers", "what can propose", "code spacing"],
  },
  {
    name: "ctx.propose",
    summary: "Runs a proposer on rooms: ghost placements, each with the requirement it meets and the code clause, and a summary that says whether the rooms pass. Nothing is placed until ctx.acceptGhosts.",
    signature: "propose(proposerId: string, request: ProposerRequest): ProposerAnswer",
    example: layout(`${UNIT}\n${RECEPTACLES}`),
    topics: ["receptacles", "receptacle spacing", "outlets", "nec 210.52", "propose devices", "code spacing", "cleanouts"],
  },
  {
    name: "ctx.acceptGhosts",
    summary: "Places the ghosts kept (all, or a filtered list) as one edit on their level, each type pinned from the starter library when the model lacks it. Nothing is circuited or connected.",
    signature: "acceptGhosts(ghosts: readonly GhostPlacement[], label: string): void",
    example: layout(`${UNIT}\n    const proposal = ctx.propose("electrical.receptacles", { typeId: "builtin:duplex-receptacle@1", roomIds: [bedroom, living], options: { mode: "dwelling", edition: "2023" } });\n    ctx.acceptGhosts(proposal.ghosts.filter((g) => g.roomId === bedroom), "Bedroom receptacles");`),
    topics: ["accept", "place proposed", "keep some", "receptacles"],
  },
  {
    name: "ctx.note",
    summary: "Attaches a concise two-layer Storybook work note (`publicNote` rides on public outputs and is auto-recorded as an advisory `script.change_note` chapter when modifying the model; `privateNote` is saved on that change note, even in a run that also records or supersedes a decision; a run that saves no edits stops if given one; stored `privateNote` fields stay omitted from script/read surfaces by default unless the host explicitly authorizes `includePrivateNotes: true`). Required on mutating scripts when `strictProvenance` is enabled unless calling `ctx.decisions.record` or `supersede`.",
    signature: "note(notes: { publicNote?: string; privateNote?: string }): void",
    example: layout(`    ctx.note({ publicNote: "Added Roof level per structural datum." });\n${ROOF}`),
    topics: ["provenance", "storybook", "publicNote", "work note", "strictProvenance", "decision log"],
  },
  {
    name: "documents.reviewSourceIntake",
    summary: "Review declared source mount candidates and copy/link destination conflicts without reading, renaming or writing source files. A mount needs one exact verified candidate. Duplicate or occupied destinations stay blocked while unrelated rows can be ready. Only the operator's local source command can probe original bytes or record a reviewed plan.",
    signature: "reviewSourceIntake(input: SourceIntakeInput): SourceIntakeReview",
    example: layout(`    const report = documents.reviewSourceIntake({
      mounts: [{ id: "survey", pinnedFileIds: ["base"], candidates: [{ id: "example-root", status: "read-only" }] }],
      occupiedAliases: [],
      requests: [{ id: "base-copy", mountId: "survey", fileId: "base", destination: "Review/Base.dxf", transfer: "copy" }],
    });
    ctx.report("Source intake review", report);`),
    topics: ["source mount", "relink", "intake", "immutable originals", "alias", "conflicting aliases", "copy", "copying linked files", "link", "collision", "renamed root", "read-only share"],
  },
  {
    name: "documents.projectIntakeBoard",
    summary: "Classify explicitly supplied project document metadata. Named matches are suggestions only. A requirement needs current reviewed evidence and a complete read to be confirmed.",
    signature: "projectIntakeBoard(input: unknown): { readonly sha256: string; readonly project: string; readonly documents: readonly object[]; readonly requirements: readonly { readonly id: string; readonly status: string }[] }",
    example: KIT_EXAMPLE_SOURCES["discipline-brief"]!,
    topics: ["intake board", "evidence", "document classification", "missing inputs"],
  },
  {
    name: "documents.portableDisciplineBrief",
    summary: "Prepare a discipline-scoped structured and Markdown review brief using exact confirmed source revisions. It excludes internal or unresolved facts and flags unread or truncated instructions. No files are sent.",
    signature: "portableDisciplineBrief(input: unknown): { readonly brief: { readonly sha256: string; readonly readiness: string; readonly confirmed: readonly object[]; readonly missing: readonly object[] }; readonly markdown: string }",
    example: KIT_EXAMPLE_SOURCES["discipline-brief"]!,
    topics: ["discipline", "brief", "review permissions", "missing evidence"],
  },
  {
    name: "documents.bindReviewedTitleBlock",
    summary: "Preview a reviewed project name, project number and separate contract number on a selected unissued native sheet, cover or index. Requires its reviewed discipline assignment and never fills a signature or seal.",
    signature: "bindReviewedTitleBlock(ctx: ScriptContext, sheetId: string, profile: ReviewedTitleProfile): void",
    example: KIT_EXAMPLE_SOURCES["reviewed-title-block"]!,
    topics: ["sheets", "title block", "cover", "index", "project number", "contract number"],
  },
  {
    name: "documents.reviewTitleBlock",
    summary: "Compare supplied title-block observations to reviewed field assignments. An omitted observation is not a blank field, and a visible name or seal statement is not verified identity. This does not read or write a PDF.",
    signature: "reviewTitleBlock(profile: ReviewedTitleProfile, discipline: string, observations: readonly TitleFieldObservation[]): TitleBlockReview",
    example: KIT_EXAMPLE_SOURCES["reviewed-title-block"]!,
    topics: ["title block", "signature fields", "assignment", "review", "stamped PDF"],
  },
  {
    name: "documents.proofSheet",
    summary: "Print Proof: check one sheet against the model that printed it. Needs reads: { all: true } (bim_check_output warns before the run when the reads are partial). Reports review notes that cover printed text when no clear spot was found, labels that collide (estimated text boxes), space labels printed outside their outline, printed values that disagree with the model, lengths a metric model prints in feet and inches, title block values too long for their slot even wrapped and shrunk to 1.8 mm text (title_block_overflow; a value that wrapped or shrank to fit is fine), viewports that run past the drawing area (viewport_overhang, the same rule as the warning an edit gets), and viewports whose printed frames overlap (viewport_overlap; a schedule's frame includes its totals and footer notes). Use kinds to select details before maxFindings limits the list. Counts and totalFindings stay complete. Read-only.",
    signature: "proofSheet(ctx: ScriptContext, sheet: string, spec?: { projectName?: string; labelsOnly?: boolean; kinds?: readonly SheetProofKind[]; maxFindings?: number }): ProofSheetReport",
    example: KIT_EXAMPLE_SOURCES["print-proof"]!,
    topics: ["sheets", "print proof", "labels", "collisions", "review label overlap", "markup covers text", "hidden schedule values", "units", "checks", "title block overflow", "long project name", "text fit", "viewport overhang", "viewport overlap", "schedule footer notes", "drawing area", "issuable"],
  },
  {
    name: "documents.sealProjectTemplate",
    summary: "Make an exact pinned reference of reusable phase IDs, folders, deliverable slots and review policy. The template schema refuses live values, private notes and undeclared extra data.",
    signature: "sealProjectTemplate(input: unknown): { readonly schema: 'project-reference-template/v1'; readonly template: unknown; readonly sha256: string }",
    example: KIT_EXAMPLE_SOURCES["project-template-preview"]!,
    topics: ["project", "template", "shared method", "scope"],
  },
  {
    name: "documents.previewProjectTemplate",
    summary: "Plan a new value-free workspace from a sealed reference. Disabled optional disciplines leave reserved slot numbers and add no folders. This helper writes no files and does not change the active model.",
    signature: "previewProjectTemplate(template: unknown, projectId: string, enableOptional?: readonly string[]): { readonly projectId: string; readonly deliverables: readonly { readonly number: string; readonly state: string }[]; readonly folders: readonly { readonly path: string }[]; readonly liveEvidence: readonly never[]; readonly history: readonly never[]; readonly values: object }",
    example: KIT_EXAMPLE_SOURCES["project-template-preview"]!,
    topics: ["project", "template", "numbering", "optional disciplines"],
  },
  {
    name: "documents.extractProjectTemplate",
    summary: "Read a workspace's retained template only, rechecking its receipt. Extra project-scoped values and evidence are never copied into the reference.",
    signature: "extractProjectTemplate(workspace: unknown): { readonly schema: 'project-reference-template/v1'; readonly template: unknown; readonly sha256: string }",
    example: KIT_EXAMPLE_SOURCES["project-template-preview"]!,
    topics: ["project", "template", "source provenance", "private data"],
  },
  {
    name: "documents.reviewAudienceIssue",
    summary: "Preview stated issue-audience checks on supplied observations. It reports exact source locations without quoting matched text. This helper neither reads nor prepares files. Run the local audience-preflight command on original file bytes before staging.",
    signature: "reviewAudienceIssue(audience: IssueAudience, rules: readonly AudienceRule[], included: readonly AudienceEvidence[]): AudienceIssuePreview",
    example: KIT_EXAMPLE_SOURCES["audience-issue-review"]!,
    topics: ["issue", "audience", "preflight", "sheets", "publication", "privacy"],
  },
  {
    name: "documents.reviewExternalPlot",
    summary: "Check supplied paper dimensions, title-block observations and the measured interval between labelled scale controls. An unreadable control is not a pass. The local plot-receipt command reads the original PDF; the kit never claims to have inspected bytes or rendered a native sheet.",
    signature: "reviewExternalPlot(expected: ExternalPlotExpectation, evidence: ExternalPlotEvidence): ExternalPlotAssessment",
    example: KIT_EXAMPLE_SOURCES["external-plot-review"]!,
    topics: ["sheets", "PDF", "plot", "external author", "paper size", "scale", "title block", "receipt"],
  },
  {
    name: "ctx.decisions",
    summary: "Typed decision-provenance & knowledge-graph helpers (`record`, `supersede`, `query`, `storybook`, `why`, `dependsOn`) for reading and recording engineering determinations in the model's Provenance Storybook.",
    signature: "readonly decisions: { record(...); supersede(...); query(...); storybook(...); why(...); dependsOn(...) }",
    example: layout(`    const story = ctx.decisions.storybook({ limit: 8 });\n    ctx.report("storybook", { active: story.activeCount, more: story.more, entries: story.entries });`),
    topics: ["decisions", "provenance", "storybook", "knowledge graph", "why", "dependsOn", "record determination"],
  },
  {
    name: "ctx.decisions.storybook",
    summary: "Progressive, token-bounded reader for the model's Provenance Storybook (omits `privateNote` by default unless the host authorizes it; capped at 25 chapters). `includeEvidence` gives up to four exact project-visible source locators per chapter and their total count. `pendingEvidenceOnly` lists drafts with unchecked OCR. Filter by subject, element ids or key. Read `\"determination\"` in `reads.kinds` for a whole-model key, the review queue, or superseded versions.",
    signature: "decisions.storybook(filter?: { subjectId?: string; elementIds?: readonly string[]; key?: string; includeSuperseded?: boolean; includePublicNotes?: boolean; includePrivateNotes?: boolean; includeEvidence?: boolean; pendingEvidenceOnly?: boolean; limit?: number }): StorybookIndex",
    example: layout(`    const story = ctx.decisions.storybook({ includeEvidence: true, limit: 8 });\n    ctx.report("storybook", { active: story.activeCount, more: story.more, entries: story.entries });`),
    topics: ["storybook", "provenance", "decisions", "page evidence", "spreadsheet range", "OCR review", "incremental context", "design basis", "history"],
  },
  {
    name: "ctx.decisions.why",
    summary: "Backward knowledge-graph query: explains why an element, system, space, zone, or determination exists by traversing requirements, rules, and matching Storybook chapters (bounded to <= 15 items). For an element it lists the requirements of its space and its own, plus the model-wide ones it counts toward or whose rule names one of its classes. A requirement item's `node.id` is the id `set_requirement_state` takes; a rule's record id (`rule:<ruleId>`) answers with the requirements its rule makes. The target must be in the script's reads (add `space` to `reads.kinds` to ask about a room).",
    signature: "decisions.why(target: string | NodeRef, opts?: { limit?: number; includePrivateNotes?: boolean }): ScriptWhyResult",
    example: layout(`    const ans = ctx.decisions.why("L1", { limit: 5 });\n    ctx.report("why", ans);`),
    topics: ["knowledge graph", "why", "provenance", "requirements graph", "storybook", "traceability"],
  },
  {
    name: "ctx.decisions.dependsOn",
    summary: "Forward knowledge-graph blast-radius query: shows what requirements, governing determinations, linked detail views, and electrical/service links depend on an element, system, or proposed edit before you mutate it.",
    signature: "decisions.dependsOn(target: string | NodeRef | ProposedEdit, opts?: { limit?: number; includePrivateNotes?: boolean }): ScriptDependsOnResult",
    example: layout(`    const impact = ctx.decisions.dependsOn("L1", { limit: 5 });\n    ctx.report("impact", impact);`),
    topics: ["knowledge graph", "dependsOn", "blast radius", "impact analysis", "stale details", "provenance"],
  },
  {
    name: "ctx.decisions.record",
    summary: "Records an engineering determination in the model's Provenance Storybook and returns its deterministic id. An input may name an opaque project asset, exact SHA-256 digest and one 1-based PDF page with an optional normalized top-left region, an image region, or worksheet A1 range. Unchecked OCR goes on a draft only. A host must still authorize access to the actual bytes. Under `strictProvenance`, recorded determinations protect their governed subject from unapproved edits.",
    signature: "decisions.record(input: RecordDecisionInput): string",
    example: layout(`    const detId = ctx.decisions.record({ subject: { kind: "model" }, key: "design_basis.note", value: "IPC 2021", reasoning: "Project code basis", publicNote: "Sized per IPC 2021", decidedBy: "PE" });\n    ctx.report("detId", detId);`),
    topics: ["record determination", "provenance", "storybook", "decision", "design basis"],
  },
  {
    name: "ctx.decisions.supersede",
    summary: "Supersedes an active determination (`supersede_determination`) with updated value, reasoning, and publicNote, authorizing edits to the governed system/element within the same script run.",
    signature: "decisions.supersede(input: SupersedeDecisionInput): string",
    example: layout(`    const detId = ctx.decisions.record({ subject: { kind: "model" }, key: "design_basis.pressure", value: "2 PSI", reasoning: "Initial basis", publicNote: "Initial 2 PSI basis", decidedBy: "PE" });\n    const nextId = ctx.decisions.supersede({ determinationId: detId, value: "2 PSI -> 7 in. w.c.", reasoning: "Added interior regulator", publicNote: "Hybrid 2 PSI -> 7 in. w.c.", decidedBy: "PE" });\n    ctx.report("nextId", nextId);`),
    topics: ["supersede", "provenance", "strictProvenance", "storybook", "override determination"],
  },
  {
    name: "ctx.decisions.query",
    summary: "Queries active determinations, local rules, and requirement states matching element/system ids or keys (low-token summaries; omits `privateNote` by default unless host authorized `includePrivateNotes: true`). Each item has its `key` at the top level; a determination also has its decided `value` (with `unit` and `edition` when recorded), so a script can confirm the code of record: `ctx.decisions.query({ subjectId: \"model\", key: \"code_of_record.electrical\" })[0]?.value` (\"NEC 2023\"). `ctx.model.ofKind(\"determination\")` returns the stored records, whose key and value sit under `record.determination`. A subject outside the script's `reads`, or a `key` across the whole model, needs `\"determination\"` in `reads.kinds` (the call stops and says so).",
    signature: "decisions.query(filter?: DecisionQueryFilter): readonly DecisionImpactSummary[]",
    example: layout(`    const code = ctx.decisions.query({ subjectId: "model", key: "code_of_record.electrical" })[0];\n    ctx.report("Electrical code of record", code ? { key: code.key, value: code.value, edition: code.edition } : "none recorded");\n    ctx.report("decisions", ctx.decisions.query({ includeModelWide: true, limit: 10 }));`, '{ levels: true, kinds: ["determination"] }'),
    topics: ["query decisions", "provenance", "determinations", "rules", "code of record", "code_of_record.electrical", "determination key", "determination value", "confirm code edition"],
  },
  {
    name: "building.setUnitSystem",
    summary: 'Sets the model display unit system (`"imperial"` or `"metric"`) via `set_model_unit_system`, reading the current unit system automatically and acting as a no-op when already set.',
    signature: 'setUnitSystem(ctx: ScriptContext, unitSystem: "imperial" | "metric"): void',
    example: layout(`    building.setUnitSystem(ctx, "metric");`),
    topics: ["unit system", "units", "imperial", "metric", "display units", "model settings", "setUnitSystem", "set_model_unit_system"],
  },
  {
    name: "building.setSiteCrs",
    summary: "Sets projected CRS (`crsCode`, `crsLabel`), horizontal/vertical datum (`NAD83`/`NAVD88`), linear unit (`m`/`ft`/`ftUS`), combined grid-to-ground scale factor, and survey benchmarks on the project site. `projectBaseElevation` ties project zero to the vertical datum (`units.ft(15)`: model z = 0 reads 15.00' NAVD88), for datum views. Easting and northing stay. Benchmarks record monuments and don't move project zero. Pass `null` to clear the CRS.",
    signature: "setSiteCrs(ctx: ScriptContext, spec: SiteCrsSpec | null): void",
    example: layout(`    building.setSiteCrs(ctx, { crsCode: "EPSG:2283", crsLabel: "NAD83 / State Plane North (ftUS)", horizontalDatum: "NAD83", verticalDatum: "NAVD88", linearUnit: "ftUS", gridScaleFactor: 0.99995, benchmarks: [{ id: "bm-1", name: "BM-1", elevation: units.ft(100) }], projectBaseElevation: units.ft(102) });`, '{ levels: true, kinds: ["site"] }'),
    topics: ["site", "crs", "datum", "nad83", "navd88", "ftus", "grid factor", "benchmark", "georeferencing", "civil", "survey", "vertical datum", "project base point", "project zero", "datum elevation", "project base elevation"],
  },
  {
    name: "building.siteCrs",
    summary: "Reads the project site's projected CRS, horizontal/vertical datum, grid scale factor, and benchmarks (`null` when unset).",
    signature: "siteCrs(ctx: ScriptContext): SiteCrs | null",
    example: layout(`    building.setSiteCrs(ctx, { crsCode: "EPSG:2283", horizontalDatum: "NAD83", verticalDatum: "NAVD88", linearUnit: "ftUS" });\n    ctx.report("Site CRS", building.siteCrs(ctx));`, '{ levels: true, kinds: ["site"] }'),
    topics: ["site", "crs", "datum", "read site", "benchmark", "civil"],
  },
  {
    name: "building.surfaceElevation",
    summary: "Samples elevation and slope at plan coordinates `(x, y)` on registered terrain/grading surfaces (`null` outside coverage).",
    signature: "surfaceElevation(ctx: ScriptContext, spec: SurfaceElevationSpec): SurfaceSample | null",
    example: layout(`    const sample = building.surfaceElevation(ctx, { x: units.ft(40), y: units.ft(50) });\n    ctx.report("Ground sample", sample);`, '{ levels: true, kinds: ["civil.grading_surface"] }'),
    topics: ["terrain", "surface", "elevation", "slope", "spot elevation", "grading", "civil"],
  },
  {
    name: "building.room",
    summary: "A room (number, name, outline) on a level: what receptacle spacing, room schedules and room circuit templates read. Returns its id.",
    signature: "room(ctx: ScriptContext, spec: { level: string; number: string; name: string; outline: readonly PlanPoint[]; id?: string }): string",
    example: layout(`    building.room(ctx, { level: "L1", number: "101", name: "Office", outline: ${EDGE(0, 12)} });`),
    topics: ["room", "rooms", "room outline", "room number"],
  },
  {
    name: "building.surfacesAt",
    summary: "The floor or roof under an element or point, the ceiling and roof over it, and the structure above, each with its elevation and height above the floor (mm). The model's own surfaces; linked models' slabs are the host's. A part set on one of the model's roofs (from the roof's underside, its level's datum, up) stands on that roof: its floor and roof are the roof's top. The coordination check's placement rules (outside-building, floating-equipment) read roofs the same way.",
    signature: "surfacesAt(ctx: ScriptContext, target: { element: string } | { at: PlanPoint; level?: string; elevation?: Measure }): SurfacesAt",
    example: layout(`    const here = building.surfacesAt(ctx, { at: { x: units.ft(5), y: units.ft(5) }, level: "L1" });\n    ctx.label(here.ceiling ? \`Ceiling at \${Math.round(here.ceiling.elevationMm)} mm\` : "No ceiling over this point");\n${ROOF}`),
    topics: ["surfaces", "ceiling height", "floor under", "slab", "roof over", "structure above", "clearance"],
  },
  {
    name: "building.previewAssetBasis",
    summary: "Generates an explicitly dimensioned candidate on an asset-neutral grid. Returns registered control evidence, model-space extents, closed rectangular member geometry, section intersections and omissions. Does not edit the model or infer construction details.",
    signature: "previewAssetBasis(basis: AssetDesignBasis): GeneratedAssetBasis",
    example: KIT_EXAMPLE_SOURCES["asset-generation"] ?? "",
    topics: ["parametric generation", "asset basis", "candidate dimensions", "grid", "survey control", "slope", "section", "geometry"],
  },
  {
    name: "building.compareAssetBases",
    summary: "Compares two distinct revisions of one asset. Identifies changed geometry and references by stable object ID, while flagging coordinate-frame changes independently. Does not update the model.",
    signature: "compareAssetBases(previous: AssetDesignBasis, revised: AssetDesignBasis): { previous: string; revised: string; frameChanged: boolean; added: readonly string[]; removed: readonly string[]; changed: readonly string[]; unchanged: readonly string[] }",
    example: KIT_EXAMPLE_SOURCES["asset-generation"] ?? "",
    topics: ["parametric generation", "asset basis", "regeneration", "revision compare", "stable ids"],
  },
  {
    name: "building.placeAssetBasis",
    summary: "Stages new native model-local gridlines and fully specified rectangular members using an exact reviewed preview digest. Report-only geometry is not placed, and an existing authored model is not regenerated or overwritten. Apply only through the usual model preview and approval.",
    signature: "placeAssetBasis(ctx: ScriptContext, basis: AssetDesignBasis, spec: { level: string; reviewedSha256: string }): { gridIds: readonly string[]; placed: readonly string[]; referenceOnly: readonly string[]; proof: GeneratedAssetBasis }",
    example: KIT_EXAMPLE_SOURCES["asset-generation"] ?? "",
    topics: ["parametric generation", "asset basis", "member placement", "candidate geometry", "model-local"],
  },
  {
    name: "building.levelSyncPlan",
    summary: "What matching the model's levels to a linked model's storeys would do (add, update, match, unchanged), changing nothing. The storeys come from the host's link or the script's own values.",
    signature: "levelSyncPlan(ctx: ScriptContext, spec: { reference: string; storeys: readonly { storeyId: string; name: string; elevation: Measure; levelId?: string }[] }): LevelSyncPlan",
    example: layout(`    const storeys = { reference: "arch-link", storeys: [{ storeyId: "s3", name: "Level 3", elevation: units.ft(26) }, { storeyId: "s4", name: "Roof", elevation: units.ft(39) }] };\n    const plan = building.levelSyncPlan(ctx, storeys);\n    if (plan.changes) building.syncLevels(ctx, storeys);\n    else ${ROOF.trim()}`),
    topics: ["linked levels", "sync levels", "storeys", "architect's model", "levels from link"],
  },
  {
    name: "building.syncLevels",
    summary: "Makes the model's levels match a linked model's storeys as one edit: levels already at that height are matched and keep their names, new storeys become levels.",
    signature: "syncLevels(ctx: ScriptContext, spec: { reference: string; storeys: readonly { storeyId: string; name: string; elevation: Measure; levelId?: string }[] }): void",
    example: layout(`    building.syncLevels(ctx, { reference: "arch-link", storeys: [{ storeyId: "s3", name: "Level 3", elevation: units.ft(26) }] });`),
    topics: ["sync levels", "linked levels", "storeys"],
  },
  {
    name: "building.loadTemplate",
    summary: "Defines or updates a reusable unit/assembly `load_template` (`items` of connection types/quantities and/or a detailed `sourceGroupId`); every linked `load_point` resolves its quantities live. Quantities add; connection sizes don't: the template keeps the largest written size of each kind among its items (`perInstance.sizes`). For a unit with a water closet, either name it (`{ connectionType: \"WC-FT\" }`, or a label that says water closet) or write its waste connection (`values: { dfu: 5, sizes: { w: '3\"' } }`): `plumbing.sizeSystem` then holds every drain below its load points at 3 in.",
    signature: "loadTemplate(ctx: ScriptContext, spec: LoadTemplateSpec): LoadTemplateSummary",
    example: layout(`    const tpl = building.loadTemplate(ctx, { key: "UNIT-1BR", name: "1-Bedroom Typical Unit", items: [{ connectionType: "WC-FT", count: 1 }, { connectionType: "LAV", count: 1 }, { service: "power", label: "Unit demand", values: { va: 12000 } }] });\n    ctx.report("Template", tpl);`),
    topics: ["typical unit", "load template", "multifamily", "wsfu", "dfu", "load point", "bath group", "bathroom group", "minimum drain size", "waste connection size", "includes a water closet"],
  },
  {
    name: "building.loadTemplates",
    summary: "Lists all `load_template` definitions with live per-instance quantities, per-service breakdown, linked `load_point` count, and rolled-up building totals.",
    signature: "loadTemplates(ctx: ScriptContext): readonly LoadTemplateSummary[]",
    example: layout(`    const templates = building.loadTemplates(ctx);\n    ctx.report("Load templates", templates);`),
    topics: ["typical unit", "load templates", "multifamily", "rollup"],
  },
  {
    name: "building.placeTemplateLoads",
    summary: "Instantiates or updates synced `load_point` instances linked to a `load_template` across run ends, spaces, zones, points, parts, or logical sources (projecting to each instance's service).",
    signature: "placeTemplateLoads(ctx: ScriptContext, spec: PlaceTemplateLoadsSpec): PlaceTemplateLoadsResult",
    example: layout(`    building.loadTemplate(ctx, { key: "UNIT-1BR", name: "1-Bedroom Typical Unit", items: [{ connectionType: "WC-FT", count: 1 }, { service: "power", values: { va: 12000 } }] });\n    const placed = building.placeTemplateLoads(ctx, { template: "UNIT-1BR", instances: [{ mark: "Unit 201", service: "power" }, { mark: "Unit 202", service: "power" }] });\n    ctx.report("Placed", placed);`),
    topics: ["typical unit", "place template loads", "multifamily", "load point", "riser"],
  },
  {
    name: "building.deleteLoadTemplate",
    summary: "Deletes an unused `load_template` from the service catalog (refused if linked load points still reference it).",
    signature: "deleteLoadTemplate(ctx: ScriptContext, key: string): void",
    example: layout(`    building.loadTemplate(ctx, { key: "TEMP-UNIT", name: "Temp Unit", items: [{ service: "power", values: { va: 5000 } }] });\n    building.deleteLoadTemplate(ctx, "TEMP-UNIT");`),
    topics: ["delete load template", "typical unit"],
  },
  {
    name: "routes.fittingTypes",
    summary: "The fitting library routing places (the model's add-ons' families included): id, what it fits, shapes, parameters, and for pipe its services and joints. Includes SMACNA duct tees (`duct.tee.rect`, `duct.tee.rect_vanes`, `duct.tee.bullhead`), curved-throat pants wye (`duct.wye.pants`), taps, elbows, transitions, and offsets. Use an id with `swap_fitting`, `routes.branch({ fittings })`, or a system's design. A cap (`duct.cap.flat`) isn't placed on its own: `capEnd: true` on `routes.along`, `routes.branch` or `routes.drop` closes the route's last point with one.",
    signature: "fittingTypes(ctx: ScriptContext, filter?: { domain?: \"duct\" | \"pipe\"; service?: \"water\" | \"drainage\" | \"vent\" | \"gas\" }): readonly FittingFamily[]",
    example: layout(`    const tees = routes.fittingTypes(ctx, { domain: "duct" }).filter((f) => f.fittingTypes.includes("tee") || f.fittingTypes.includes("tap"));\n    ctx.label(\`Duct takeoffs: \${tees.map((f) => f.name).join(", ")}\`);\n${ROOF}`),
    topics: ["fitting types", "fitting library", "elbows", "takeoffs", "pipe fittings", "catalogue", "SMACNA", "rectangular tee", "turning vanes", "bullhead tee", "pants wye", "twin-elbow"],
  },
  {
    name: "routes.fittingSlots",
    summary: "The `fittings` slots a route of `domain` on a system of `systemKind` fills, so `routes.along`, `routes.branch` and `routes.drop` name one the kernel will use. Duct and conduit: `elbow_rect`, `elbow_round`, `elbow_oval`, transitions, branches, `cap`, `offset`. Pressure pipe (water, gas, vent): `pipe_elbow_90`, `pipe_elbow_45`, `pipe_tee`, `pipe_reducer`, `pipe_cap`. A gravity drain picks each turn by how the flow changes direction: `drain_turn_vh` (a vertical drop turning level, the closet bend under a water closet), `drain_turn_hv`, `drain_turn_hh`, `drain_turn_45`, then `drain_branch_hv`, `drain_branch_hh`, `pipe_reducer`, `pipe_cap`. The drain refuses `pipe_tee`. Omit the branch pick for automatic matching by angle and flow. A square branch into a stack can name `drain_branch_hv`, a level branch `drain_branch_hh`. On a drain `pipe_elbow_90` / `pipe_elbow_45` still name one family for every turn it is made for.",
    signature: "fittingSlots(ctx: ScriptContext, spec: { domain: \"duct\" | \"pipe\" | \"conduit\" | \"profile\"; systemKind: string }): readonly string[]",
    example: KIT_EXAMPLE_SOURCES["wc-closet-bend"]!,
    topics: ["fittings", "fittings slot", "slot", "elbow slot", "pipe_tee", "drain_branch_hv", "drain_branch_hh", "drain branch", "sloped drain", "sanitary", "drain_turn_vh", "drain_turn_hh", "pipe_elbow_90", "elbow_round", "elbow_pipe", "closet bend", "water closet", "take-out", "which key"],
  },
  {
    name: "parts.previewParameterDefinitions",
    summary: "Preview the parameter definitions in one portable parts/<id>.json library item (up to 262144 text characters) against an existing project part type with the exact same key. Reports additions, unchanged definitions and conflicts by native name and field key, not by label. The receipt includes original and resolved units, item revision/hash, and known value and tag use on the type and up to 24 explicitly named part IDs. It counts every submitted declaration key and samples up to 24 rows, with conflicts first. A locally changed type or part is marked working, not input. Type and instance values, geometry, target-only declarations and the library do not change. This does not verify a package signature, stage a save, or assess every use.",
    signature: "previewParameterDefinitions(ctx: ScriptContext, spec: PartParameterReviewSpec): PartParameterReview",
    example: layout(`    ctx.note({ publicNote: "Set up a sample part to compare portable parameter definitions." });\n    const typeId = "demo.portable_box";
    const make = (unit: "kw" | "w") => {
      const box = parts.part("Portable box", { type: "Standard", category: "generic" });
      box.param("declared_power", { label: "Declared load", value: 10, unit });
      return box;
    };
    const previous = make("kw");
    previous.box({ length: units.mm(800), width: units.mm(400), height: units.mm(400) });
    ctx.edit({ type: "save_part_types", types: [{ typeId, definition: previous.build() }] });
    const incoming = make("w");
    incoming.box({ length: units.mm(800), width: units.mm(400), height: units.mm(400) });
    incoming.instanceParam("review_tag", { label: "Review tag", kind: "text" });
    const sourceJson = JSON.stringify({ id: "demo.portable_box", key: typeId, name: "Portable box", revision: 2, definition: incoming.build() });
    // The sample creates the prior type only. Matching identities with different units conflict, and no proposed definitions are saved.
    ctx.report("Review portable parameter definitions", parts.previewParameterDefinitions(ctx, { typeId, sourceJson }));`, '{ kinds: ["part_type"] }'),
    topics: ["portable part item", "library", "definitions", "parameter identity", "schema preview", "units"],
  },
  {
    name: "parts.systemKinds",
    summary: "Lists the exact registered `systemKind` IDs accepted by connectors, routes, and part validation (`\"supply_air\"`, `\"domestic_cold_water\"`, `\"compressed_air\"`, `\"vacuum\"`, `\"process_water\"`, `\"other\"`, …), optionally filtered by connector domain (`\"duct\"`, `\"pipe\"`, `\"electrical\"`). Works in both part scripts and edit scripts.",
    signature: "systemKinds(domain?: string): readonly RegisteredSystemKind[]",
    example: part(`    const pipeKinds = parts.systemKinds("pipe");\n    const b = parts.part("Air Receiver", { type: "80 gal", category: "mechanical_equipment" });\n    b.cylinder({ diameter: units.in(24), length: units.in(60), axis: "z" });\n    b.connector("right", { id: "ca", label: "Compressed air", domain: "pipe", systemKind: pipeKinds.some((k) => k.id === "compressed_air") ? "compressed_air" : "other", shape: "round", diameter: units.in(1), endType: "plumbing_gas.threaded" });\n    ctx.parts.define("acme.receiver.80", b.build());`),
    topics: ["systemKind", "system kind", "system kinds", "services", "compressed_air", "vacuum", "process_water", "connector", "parts.systemKinds"],
  },
  {
    name: "parts.starterTypes",
    summary: "The starter library's part types in every discipline, filtered by words in the family, type, category or id. Place one with equipment.place by its id (the type is pinned into the model with the placement).",
    signature: "starterTypes(ctx: ScriptContext, words?: string): readonly StarterType[]",
    example: layout(`    const panel = parts.starterTypes(ctx, "panelboard")[0];\n    if (!panel) throw new Error("No starter panelboard");\n    equipment.place(ctx, { level: "L1", type: panel.id, at: { x: units.ft(1), y: units.ft(1) }, mark: "LP-1" });`),
    topics: ["starter library", "part types", "built-in parts", "catalogue", "panelboard", "receptacle type"],
  },
  {
    name: "parts.refreshBuiltins",
    summary: "Upgrades stale built-in part types already pinned in an existing model to the latest library symbols and missing wall hosting (`mode: \"symbols\"`, default) or full definitions (`mode: \"full\"`) as one atomic edit, leaving placed parts and custom types untouched.",
    signature: "refreshBuiltins(ctx: ScriptContext, opts?: { typeIds?: readonly string[]; mode?: \"symbols\" | \"full\" }): readonly { typeId: string; familyName: string; typeName: string }[]",
    example: layout(`    const updated = parts.refreshBuiltins(ctx);\n    ctx.report("refreshed", updated.length);`),
    topics: ["refresh symbols", "upgrade part types", "built-in symbols", "annotative symbols", "stale symbols", "refreshBuiltins"],
  },
  {
    name: "parts.connectorAt",
    summary: "Reads one connector of a placed part in model terms: its centre (`x`, `y` in plan, `z` above the part's level, `elevation` above project zero), the unit `direction` it faces with its plan `headingDeg` (null facing up or down), its `size`, `domain`, `systemKind`, what it is `joinedTo`, and the part's placement (`part.base` is the base height above the level). It is the kernel's own connector read (the one `route_run` uses for a `from`/`to` on a part), so the part's rotation, mount and values are already applied: no hand-turning of the type's local offsets. `ahead(distance, left?)` returns a plan point out along the facing (and to its left; negative for right) for route points square to a turned part. Pipe legs may sit square to what the run joins as well as to east-west and the working angle, so a drain leaves a unit turned a few degrees and runs on square to it (example `connector-square-route`). Not `PartBuilder.connectorAt`, which adds a connector to a part type.",
    signature: "connectorAt(ctx: ScriptContext, partId: string, connectorId: string): PartConnectorRead",
    example: KIT_EXAMPLE_SOURCES["connector-square-route"]!,
    topics: ["connector position", "connector world position", "connector location", "connector direction", "connector facing", "connector heading", "connector height", "connector elevation", "where is the connector", "rotated part connector", "turned unit", "square to the unit", "base height", "offset above level", "hook up pipe", "connect pipe to rotated equipment", "condensate", "ahead", "leg runs at", "skewed building"],
    searchPhrases: ["connector world position", "where is a part's connector", "pipe a rotated unit", "connector position and direction"],
  },
  {
    name: "parts.placement",
    summary: "Reads where a placed part stands: `x`, `y` (insertion point in plan), `base` (its base height above its level: `equipment.place`'s `height`, stored as `offsetMm`), `levelId`, `levelElevation`, `baseElevation` above project zero, `rotationDeg` counter-clockwise from east, `typeId` and `mark`. A part not placed yet is refused with words. For a connector's own position and facing use `parts.connectorAt`.",
    signature: "placement(ctx: ScriptContext, partId: string): PartPlacementRead",
    example: layout(`    const unit = equipment.place(ctx, { level: "L1", type: "builtin:rtu-5-ton@1", at: { x: units.ft(10), y: units.ft(10) }, height: units.in(18), rotationDeg: 30, mark: "RTU-1" });\n    const at = parts.placement(ctx, unit.id);\n    ctx.report("RTU-1 base above level, ft", units.in_(at.base, "ft"));\n    ctx.report("RTU-1 rotation", at.rotationDeg);`, `{ levels: true, kinds: ["part", "part_type"] }`),
    topics: ["part placement", "base height", "offset above level", "height above level", "part elevation", "part position", "part rotation", "rotationDeg", "offsetMm", "where is the part"],
  },
  {
    name: "parts.setConnectorDisposition",
    summary: "Marks one connector on a placed part as intentionally open (`open_as_designed`, `capped`, or `future`) with an optional reason, or passes `null` to clear an instance disposition so `checks.openEnds` and `open-part-connector` check it again. A duct/pipe run end (`<segmentId>:end`) or a run segment/fitting id is refused in words: run ends take no disposition; cap them with `routes.capEnd` or `routes.trimExtend`, or connect them.",
    signature: "setConnectorDisposition(ctx: ScriptContext, partId: string, connectorId: string, disposition: ConnectorDisposition | null): void",
    example: layout(`    const rtuType = parts.starterTypes(ctx, "rooftop")[0];\n    if (!rtuType) throw new Error("No starter rooftop unit");\n    const unit = equipment.place(ctx, { level: "L1", type: rtuType.id, at: { x: units.ft(10), y: units.ft(10) }, mark: "RTU-1" });\n    parts.setConnectorDisposition(ctx, unit.id, "return", { status: "open_as_designed", reason: "plenum return" });`),
    topics: ["connector disposition", "connectorDispositions", "open_as_designed", "future port", "free connector", "unconnected port"],
  },
  {
    name: "checks.floorFinishCoverage",
    summary: "Find gaps in a floor finish before staging edits. Give target { roomId } for a saved room or closed space, or { zone: { levelId, outline, offset? } } for an open plan. List only known finish pieces from one phase in finishIds. Supports flat arch.slab finish slabs and floor_finish components with a saved top area on the same level and plane. The zone offset defaults to zero above its level. No slab selection, phase filtering or box fallback. Supply implicitly closed PlanPoint rings for the zone and optional exclusions such as a stair opening. The check preserves saved holes, counts overlaps once, and reports disjoint uncovered polygons and areas. Pass if total uncovered area is within tolerance (default 1 mm² for numerical noise), fail otherwise. The area tolerance never changes the floor plane. Missing reads, slopes, hosted cuts or invalid geometry return not_verified with a reason. Read the IDs, all levels and registered cutter kinds. Limit 64 finish IDs, 64 exclusions, 512 corners in total, 2048 sweep lines and 128 gap pieces.",
    signature: "floorFinishCoverage(ctx: ScriptContext, spec: FloorFinishCoverageSpec): FloorFinishCoverage",
    example: KIT_EXAMPLE_SOURCES["floor-finish-coverage"]!,
    topics: ["floor finish coverage", "flooring gaps", "finish zone", "uncovered area", "room finish", "stair opening", "exclusions", "missing flooring", "floor_finish"],
  },
  {
    name: "checks.insulationPenetration",
    summary: "Check one selected insulation proxy against one solid of any material. Use convex uncut flat or shed roofs or flat slabs, or a dimensioned rectangular counterpart beam. Use 3 to 64 corners without redundant points. Class-specific beam bodies are unsupported. Read both IDs and their referenced types. Use reads.levels for the complete level list. A legacy partition must identify one level unambiguously. If an add-on registers cutters for either solid, read the complete model without a level or zone filter. Reports collision only when the minimum projection overlap across separating axes exceeds tolerance (default 1 mm, plus 0.000001 mm for rounding). Shared faces and overlapping bounds alone are clear. Missing or unsupported geometry returns not_verified. Reports both IDs, penetrationMm and toleranceMm. No edits or automatic selection.",
    signature: "insulationPenetration(ctx: ScriptContext, spec: InsulationPenetrationSpec): InsulationPenetrationResult",
    example: KIT_EXAMPLE_SOURCES["insulation-fit"]!,
    topics: ["insulation penetration", "insulation clash", "sloped roof overlap", "rafter", "beam", "solid collision"],
  },
  {
    name: "checks.insulationFit",
    summary: "Check a selected insulation and lining pair over a convex plan outline on the insulation top or underside. Use uncut convex flat slabs or flat or shed roof proxies. Use 3 to 64 corners without redundant points per outline. Read both IDs and their referenced types. Use reads.levels for the complete level list. A legacy partition must identify one level unambiguously. If an add-on registers cutters for either solid, read the complete model without a level or zone filter. Give expectedGap (zero for contact) and tolerance as lengths. Fit requires full coverage and every signed gap along the outward normal within tolerance. A negative gap places the lining face behind the selected plane. Use checks.insulationPenetration for solid overlap. Reports IDs, fullCoverage, coverage fraction, interfaceAreaM2, coveredAreaM2 and minGapMm/maxGapMm on the common area. Partial coverage is a mismatch. Missing intent returns measurements with status not_verified. Invalid inputs and unsupported geometry also return not_verified.",
    signature: "insulationFit(ctx: ScriptContext, spec: InsulationFitSpec): InsulationFitResult",
    example: KIT_EXAMPLE_SOURCES["insulation-fit"]!,
    topics: ["insulation contact", "lining air gap", "partial lining contact", "insulation fit", "continuous contact", "gypsum lining"],
  },
  {
    name: "checks.stairArrival",
    summary: "Read a native stair by ID. Across the full final exit, slab material must begin within tolerance in the direction of travel, excluding authored holes. The floor takes the last rise. The same tolerance (default 12.7 mm) applies to arrivalMm versus slabTopMm. The top is the slab level plus offsetMm plus zero (top), half (center) or all (bottom) of the thickness. A legacy slab without placement tops out at its level. Status is valid, invalid, missing (confirmed absent target), unknown (incomplete data, slope, invalid rings or registered cutter) or unbound. The point in mm marks the exit or a gap, falling back to the foot for unresolved layouts. uncoveredWidthMm totals the missed spans. gapMm measures the gap at the marker if material lies ahead. This check covers neither landing depth, headroom, load capacity nor code compliance.",
    signature: "stairArrival(ctx: ScriptContext, stairId: string, spec?: { readonly tolerance?: Measure }): StairArrivalCheck",
    example: KIT_EXAMPLE_SOURCES["stair-arrival"]!,
    topics: ["stairs", "stair arrival", "upper landing", "verification", "junctions", "opening", "gap"],
  },
  {
    name: "checks.buildingCode",
    summary: "Building-code geometry checks on the whole model (IBC 2021 limits by default, each a typed rule parameter that checks.configureRules changes for the project or firm). Stairs: riser 4 to 7 in and tread at least 11 in, with risers within 3/8 in of each other including the end risers to the floors (1011.5.2, 1011.5.4); width 44 in, or 36 in where the occupant_load parameter is under 50 (1011.2); landing depth along travel at least the stair width (1011.6); rise of one flight at most 12 ft (1011.8); headroom 80 in above nosings and landings (1011.3). Guards: 42 in where the walking surface is more than 30 in above the surface below, at open stair sides and slab edges (1015.2, 1015.3). Parking garages (slabs whose mark, name, type or class says parking, garage, ramp, vehicle or drive aisle): clear height 7 ft under beams, slabs and ducts (406.2.2); vehicle barrier at least 2'-9\" where the drop is over 1 ft (406.4.3; the ASCE 7 4.5.3 load is not checked); openness of each tier, open area at least 20% of the exterior wall area and open length at least 40% of the perimeter on at least 2 sides, with the ratios reported (406.5.2). Each item is fail or pass with measured and required values, or unverified when the geometry needed is not modelled (no floor at a stair foot, nothing below an edge to measure the drop against). Items carry element ids and a marker in feet. The same checks run as lint rules (checks.rules ids architecture.stair_riser_tread, stair_width, stair_landing, stair_flight_rise, stair_headroom, guard_height, garage_clear_height, garage_vehicle_barrier, garage_openness). Missing evidence is reported separately under architecture.building_code_unverified at info severity by default. It follows the enabled checks and their limits. Needs reads: { all: true }. These are geometry checks only, not a code review: limits and methods need licensed review.",
    signature: "buildingCode(ctx: ScriptContext, spec?: BuildingCodeSpec): BuildingCodeReport",
    example: KIT_EXAMPLE_SOURCES["building-code-review"]!,
    topics: ["building code", "code check", "ibc", "ibc 2021", "fbc", "stairs", "stair", "riser", "tread", "riser height", "tread depth", "uniformity", "stair width", "landing", "headroom", "flight rise", "guard", "guardrail", "guard height", "drop", "parking garage", "parking deck", "garage", "clear height", "vertical clearance", "vehicle barrier", "open parking garage", "openness", "ibc 1011", "ibc 1015", "ibc 406", "egress"],
  },
  {
    name: "checks.rules",
    summary: "List the check rules this model's add-ons provide: each rule's id (what onlyRules, skipRules and a finding's rule say), what it flags with its code clause, version, group (pack), source (kernel or add-on) and the rule sets that run it; its shipped severity (defaultSeverity) and the severity in force; whether it runs on this model (enabled); which stored layers changed it (setBy: firm, project); each declared parameter with its type, default, unit, range, description and the value in force; and limits, where the limits it checks against are set when they are not its own parameters (struct.beam_end_unsupported's seat settings are struct.bearing_length's). Narrow with search (every word must be in the id or title: 'vent', 'trap arm', 'IPC 912'), ruleset, pack, ids or changedOnly (only rules the model's stored settings change). Read-only. The settings are kept in the model (lint_settings catalog records) and changed with checks.configureRules; to stop one finding rather than a whole rule, accept that finding with a reason. Use it to find rule ids, then run a named few with checks.clashes(ctx, { onlyRules }) or checks.clashReport(ctx, { onlyRules }). The plumbing venting rules are trap-arm-length (IPC Table 909.1), trap-arm-fall (909.2), fixture-drain-vertical-before-vent (909.2 / 1002.1), wet-vent-order (912.2.1), wet-vent-connections (912.1), dry-vent-rise (905.4 / 905.5), vent-drain-back (905.2), air-admittance-valve-check (918.3.1 / 918.4 / 918.7), vent-header-sizing (904.5 / Table 906.1), beside unvented-fixture-trap, wet-vent-sizing, circuit-vent-check, island-vent-check and stack-vent-check. Their limits are the project's: plumbing.getCodeRules(ctx).venting and plumbing.configureCodeRules.",
    signature: "rules(ctx: ScriptContext, spec?: CheckRulesSpec): readonly CheckRuleInfo[]",
    example: KIT_EXAMPLE_SOURCES["plumbing-venting-check"]!,
    topics: ["lint", "rules", "rule list", "lint rules", "list rules", "check rules", "rule severity", "rule parameters", "default rule set", "rule settings", "lint settings", "which rules run", "disabled rules", "firm standard", "project standard", "rule id", "named rules", "onlyRules", "code check", "plumbing lint", "venting", "vent", "trap arm", "trap to vent", "table 909.1", "wet vent", "dry vent", "air admittance valve", "aav", "vent header", "ipc 905", "ipc 909", "ipc 912", "ipc 918", "severity", "clause"],
  },
  {
    name: "checks.clashes",
    summary: "Configurable coordination & clash check on the working model and attached linked IFC obstacles (enabled by default; pass includeLinked: false to skip linked models): filter by clash types (hard, self, soft, clearance, dedicated_space, ceiling, placement, connectors, junctions, structure, door_clearance), minSeverity, level, ids, tolerances and maxFindings. Joined extrusions keep their separate solids, including projecting trim. Unlisted precast sections keep conservative bounds. For catalogued precast beams the check uses the section: a double tee's flange and tapered stems, an inverted tee's web and ledges, so equipment hung in a tee's trough between its stems, or in the joint between two tees, is clear and one across a stem is a hard clash (example double-tee-trough-clashes). For other modeled parts, a finding marked Approximate identifies the geometry used (mesh hulls or feature boxes). Verify those contacts against the solid before moving equipment. Phases count: two elements that never stand at the same time never clash (hard, self, soft and structure). An element demolished in a phase is gone before that phase's new work is built, so an existing wall demolished in New Construction does not clash with framing, ducts or pipes built in New Construction or later; a temporary element still meets its own phase's work. door_clearance reports pipes, parts and components standing in a door's leaf swing or landing below the head, for native and linked IFC doors (see checks.doorClearance). ruleParams sets a rule's declared parameters for this check only, by rule id: { \"architecture.door_clearance\": { code_basis: \"IBC 1010.1.5\" } }; an unknown rule or parameter, or a bad value, is refused. With ids (new work, say), only findings within the scope radius of each id, or that depend on one, come back, at any scope: scattered ids never check the span between them (see the clashes-near-ids example). A finding near an id need not name it; add involving: true to keep only the findings that name one of the ids (checks.clashes(ctx, { ids: [panel, duct], involving: true, types: ['dedicated_space', 'clearance', 'hard'] }) is that panel's and that duct's findings only). checks.clashReport echoes the filter as ids: { match, given, notFound }, so an id the model doesn't have (a linked IFC GUID, a typo) is visible rather than silently narrowing nothing. The junctions filter reports invalid, missing or uncheckable bound stair arrivals, wall ends that no longer meet their named wall end or face, missing named wall-top targets (a roof or other structure), missing wall-base targets, uncovered wall-top spans in roof plan, and differences between the modelled wall edge and its intended height at a named roof or slab. The height checks use the saved offset and the named element's authored footprint. A wall attached to a slab uses the selected face (by default, the slab top for a wall base and the slab underside for a wall top). Wall-to-slab checks cover native horizontal slabs at their standard level placement, account for authored holes, and treat slabs hosting a registered slab-cutting kind as unmeasurable. A wall whose top is attached to no surface (tied to a level with an offset, or of a fixed height) is checked too: wall-top-structure-gap warns when its top stops short of the underside of the flat slab or flat roof in this model directly over it (the face a top attached to the structure above would run to; a linked model's slabs are not read), by more than min_gap_in (default 1/2 in.) and up to max_gap_in (default 2 ft; a wall further down is taken as a deliberate low wall). The message names the wall, the slab or roof and the gap in the model's units; the fix is to attach the top to the structure above (topSurface: { to: 'structure' }). A wall under a beam or precast tee that hangs into the gap, under a slab opening, or under a sloped roof is not reported. Set both limits with ruleParams: { 'wall-top-structure-gap': { min_gap_in: 1, max_gap_in: 36 } } (example wall-top-structure-gap). To run a few rules and no others, pass onlyRules (ids from checks.rules): the check then costs what those rules cost, so a code check such as the plumbing venting rules fits inside a script run on a large model. With onlyRules and no ruleset, every rule set is searched; a misspelt id, or one the named ruleset doesn't run, is refused with the close matches. Bring the kinds those rules read in reads.kinds (the plumbing venting rules read part, part_type, run_segment, run_fitting, mep_system, load_point and service_catalog). Linked IFC elements are tested by their box and plan convex hull, not their mesh (the link index keeps no mesh). In a part's clearance and dedicated space, a linked MEP, proxy or furniture element whose box is mostly the part's own box is taken for the same equipment (a consultant's copy of the panel) and left out. A linked element other than a slab or roof whose plan hull wraps the part's footprint (a wall sweep or soldier course run round the building, a railing) is kept as a warning that starts \"Unverified, its linked outline wraps the equipment\": look at it in 3D before acting on it. Severity and scope have fixed values: minSeverity (min_severity in bim_run_script's clashes option) is \"error\", \"warning\" or \"info\", the lowest severity kept, and \"hard\" is a clash type (types: [\"hard\"]), not a severity; scope is \"touched\" (what the script edited, the one to use for 'changed'), \"level\" or \"all\". A value it doesn't take is refused with the values it takes and the nearest one meant.",
    signature: "clashes(ctx: ScriptContext, spec?: ClashCheckSpec): readonly Finding[]",
    example: route(`${DUCTS}\n    const found = checks.clashes(ctx, { types: ["hard", "clearance", "dedicated_space"], minSeverity: "error" });\n    ctx.label(found.length > 0 ? \`Ducts routed; \${found.length} hard clash to resolve: \${found[0]?.message ?? ""}\` : "Ducts routed, no clashes");`),
    topics: ["clash", "clash check", "hard clash", "soft clash", "part clash", "modeled parts", "projecting trim", "touching parts", "linked ifc", "linked clash", "ifc clash", "overlap", "service overlap", "coordination", "lint", "interference", "clearance", "dedicated space", "wall junction", "roof attachment", "vertical roof clearance", "wall base", "wall top", "slab underside", "slab attachment", "wall head gap", "wall short of slab", "wall-top-structure-gap", "attach wall top", "onlyRules", "named rules", "run one rule", "large model", "script time limit", "structure", "structural clash", "member clash", "clashes near ids", "clashes near new work", "only these elements", "linked false positive", "linked hull", "linked panel copy", "reference copy", "wall sweep", "linked outline wraps", "involving", "findings involving ids", "clashes of one element", "door clearance", "door_clearance", "ruleParams", "rule parameters", "double tee", "tee section", "precast tee", "trough", "between stems", "jet fan"],
    searchPhrases: ["wall stops short of slab", "gap between wall top and ceiling slab", "walls don't meet the floor above", "wall top short of the structure above"],
  },
  {
    name: "checks.doorClearance",
    summary: "Door clearance coordination for pipes, ducts, fittings, accessories, parts and floor-standing components. Checks the drawn native leaf swing up to its head and both landings up to the lower of the head or 80 in. Linked IFC doors use an estimated footprint frame with no swing. A project can select a depth preset (IRC R311.3 / VRC 36 in. or 2021 IBC 1010.1.5 / VCC 44 in.; \"IBC 1010.1.5 Exception\" 36 in. for Groups R-3, U and within individual R-2 units) or set landingDepth. IBC 1010.1.6 remains a legacy 44 in. preset. Check ADA maneuvering clearances separately. Default width allowance is 3 in. per jamb. A shallow projection up to 4 in. with its bottom at least 27 in. high is screened out of the landing. This heuristic cannot verify attachment, an exception or code compliance. Native rolling doors are excluded. Confirm the edition, occupancy, exterior status, accessibility and required clear dimensions. A warning (rule architecture.door_clearance); an error under its own rule id (architecture.exterior_door_landing) when the door is exterior (architecture.is_external on the door or its wall; a linked door named exterior or with a room on one side only) and the element is in its landing, so an accepted warning never hides the error. Each finding names the door and element (a linked door by its GlobalId in linked) and cites the code basis. It runs those two rules alone: they run in checks.clashes too (types: [\"door_clearance\"], in the coordination rule set by default), and their parameters (code_basis, landing_depth_in, width_allowance_in, the same on both) are listed by checks.rules, stored with checks.configureRules, or set for one check with checks.clashes ruleParams by rule id.",
    signature: "doorClearance(ctx: ScriptContext, spec?: DoorClearanceSpec): readonly Finding[]",
    example: KIT_EXAMPLE_SOURCES["door-clearance-mep"]!,
    topics: ["door clearance", "door", "doorway", "door landing", "landing", "clear floor", "door swing", "leaf swing", "swing clearance", "blocked door", "in front of door", "in front of a door", "pipe in front of door", "egress", "exterior door", "entry door", "IRC R311.3", "IBC 1010.1.5", "VRC", "VCC", "linked door", "IFC door", "linked IFC", "drain stack", "washer box", "P-trap", "standpipe", "plumbing", "MEP", "door_clearance", "ruleParams", "clash check misses", "coordination"],
  },
  {
    name: "checks.configureRules",
    summary: "Stage a change to the check (lint) rule settings kept in the model: turn a rule off or on (enabled), set its severity (error, warning, info) and set its declared parameters, for the project (default) or the firm ({ layer: \"firm\" }). Layers merge firm, then project, then the session's own settings; the later one wins rule by rule and part by part. Pass null for a rule to remove that layer's setting, null for a parameter to fall back to the layer below, and replace: true to make these the layer's only settings. It is one save_catalog_entry edit: nothing is saved until the person approves the bim_run_script preview with bim_apply_output, it is one undo, and a branch keeps its own until it merges. Only a model manager may change them: the model server refuses anyone else, an agent acting for an editor included, even after approval. Refuses a rule this model doesn't run and a parameter the rule doesn't declare. A stored 'on' undoes a lower layer's 'off'; it never adds a rule to a ruleset that leaves it out.",
    signature: "configureRules(ctx: ScriptContext, spec: ConfigureRulesSpec): ConfigureRulesResult",
    example: KIT_EXAMPLE_SOURCES["check-rule-settings"]!,
    topics: ["configure rules", "lint settings", "rule settings", "rule severity", "disable rule", "disable clash checks", "turn off rule", "enable rule", "rule parameters", "rule overrides", "rule_overrides", "lint_settings", "project standard", "firm standard", "project lint", "stored lint settings", "change severity"],
  },
  {
    name: "checks.clashReport",
    summary: "Use onlyRules: ['duct-tap-overhang'] to find a takeoff rim wider than its host as in duct-tap-fit. This checks transverse fit only. Structured clash and clearance report with severity/rule totals, linked-model coverage (include_linked, linked_models, and finding linked refs; includeLinked: false disables linked IFC checks), and configurable verbosity (detail: 'summary' | 'compact' | 'full'). maxFindings defaults to 20 and is held to 1000 (total and by_rule still count every finding; warning says when the cap cut the list). Each finding names its elements as elementIds on every detail level (compact findings also keep the same list as elements, for older scripts); full findings add at (coordinates in feet) and fix. ctx.report keeps about 16 KB per run, so a long list passed straight to ctx.report is cut: report counts (detail: 'summary'), or walk report.findings in the script and report what matters. Use types: ['junctions'] and detail: 'full' for stair arrivals and wall junctions with marker coordinates in feet. The architecture.stair_arrival warning names the stair and slab. For bim_run_script previews request clashes: { types: ['junctions'], detail: 'full' } (scope defaults to 'touched'; read-only runs support scope 'all' or 'level'). Unbound stairs emit no warning. Use checks.stairArrival for positive evidence. Use types: ['structure'] to check structure against structure (the Structural add-on): struct.member_clash reports beams, columns and walls whose solids overlap deeper than the tolerance away from a joint, and a beam rising above the top of a slab it crosses (it also runs under 'hard'), between members that stand at the same time (an existing wall demolished in the phase that builds the new framing is not a clash); seats, framed ends, a beam over a column's top, a column on a beam and a slab over its beams are joints and stay quiet. struct.bearing_length measures each precast or concrete beam end's seat (the support under its bottom face, within seat_gap_in for a pad) against the larger of clear span/180 and 3 in. (ACI 318-19 16.2.6.2), and an end that stops short of the column the load path counts (both errors). struct.beam_end_unsupported warns, under its own id, of an end that bears on nothing (it may be a cantilever: accept that warning, or turn the rule off with checks.configureRules({ rules: { 'struct.beam_end_unsupported': { enabled: false } } })). Set min_bearing_in, span_ratio, seat_gap_in, end_zone_in or check_steel on struct.bearing_length with checks.configureRules; its seat settings govern both bearing rules. Bring beam, column, wall and slab in reads.kinds. onlyRules runs the named rules and no others (see checks.clashes and checks.rules): checks.clashReport(ctx, { onlyRules: ['trap-arm-length', 'wet-vent-order'], scope: 'all' }) is a plumbing venting check with counts by rule. From bim_run_script, clashes: { only_rules: [...] } does the same. types: [\"connectors\"] lists every open run end and free part connector as a connector-open-end warning (the same ends checks.openEnds counts), so it never says 0 while ends are open. types: [\"junctions\"] adds not_checked when walls in scope have no named top/base attachment or end join: a 0 there is not a pass. Severity and scope have fixed values: minSeverity (min_severity in bim_run_script's clashes option) is \"error\", \"warning\" or \"info\", the lowest severity kept, and \"hard\" is a clash type (types: [\"hard\"]), not a severity; scope is \"touched\" (what the script edited, the one to use for 'changed'), \"level\" or \"all\". A value it doesn't take is refused with the values it takes and the nearest one meant.",
    signature:
      'clashReport(ctx: ScriptContext, spec?: ClashCheckSpec & { detail?: "summary" | "compact" | "full" }): ClashReport',
    example: route(`${DUCTS}\n    const report = checks.clashReport(ctx, { types: ["hard", "self", "clearance"], detail: "compact", maxFindings: 15 });\n    ctx.report("clashes", report);`),
    topics: ["duct-tap-overhang", "takeoff overhang", "tap rim", "clash", "clash report", "not checked", "not_checked", "open end", "connector-open-end", "connectors", "linked ifc", "linked clash", "ifc clash", "coordination", "bim_run_script", "clearance", "summary", "wall junction", "vertical roof clearance", "wall base", "wall top", "slab underside", "slab attachment", "onlyRules", "named rules", "venting check", "code check", "min_severity", "minSeverity", "severity", "clash scope", "scope changed", "touched", "structure", "structural clash", "member clash", "beam through column", "precast", "bearing length", "seat", "double tee", "ledge", "unsupported beam end", "beam end on nothing", "cantilever", "struct.member_clash", "struct.bearing_length", "struct.beam_end_unsupported"],
  },
  {
    name: "checks.openEnds",
    summary: "Unified inventory of open duct/pipe run ends and unconnected placed-part connectors (duct, pipe, electrical), omitting ports marked `open_as_designed` / `capped` / `future` or hooded intakes unless `includeIntentional: true`. A run end is open when nothing joins it, no load point sits on it, and it isn't a cap or an orphaned fitting; a delete's apply summary (\"1 run end is left open\") counts with the same rule after the last step, so the two agree.",
    signature: "openEnds(ctx: ScriptContext, spec?: OpenEndsSpec): OpenEndsReport",
    example: route(`${DUCTS}\n    const open = checks.openEnds(ctx, { domains: ["duct", "pipe", "electrical"] });\n    ctx.report("open_ends", open);`),
    topics: ["unconnected fixtures", "open ends", "unconnected connectors", "free connectors", "open ports", "open_as_designed", "connector dispositions", "open-part-connector", "open-run-end"],
  },
  {
    name: "checks.routingZones",
    summary: "Evaluates active layered (`addon -> firm -> project`) and ad-hoc spatial containment & routing-zone rules (`wall_cavity`, `ceiling_plenum`, `under_slab`, `shaft`, `service_space`, `disallowedWallTags`, `exemptSpacePatterns`) via an O(N) 2D spatial grid. Set wallFaceClearanceMm (including 0) for continuous coverage and clearance beyond product OD plus wrap. Unlisted sizes fall back to nominal for wall cavities. For service_chase, supply serviceChases with wallIds, maxGapMm and clearanceMm. One same-level parallel pair must stand throughout the run's lifetime and enclose the straight round run including wrap and reserve at faces, ends, base and top. Pipes require a listed OD or geometry.outer_diameter_mm. Read both walls, levels and runs. Scope with segmentIds. See the service-chase example. Check studs, finish layers, openings and fittings separately.",
    signature: "routingZones(ctx: ScriptContext, options?: RoutingZonesSpec): RoutingZoneReport",
    example: KIT_EXAMPLE_SOURCES["wall-face-clearance"]!,
    topics: ["service chase", "between walls", "two walls", "service_chase", "serviceChases", "maxGapMm", "pipe chase", "wallFaceClearanceMm", "wall face clearance", "insulated pipe", "concealed piping", "pipe insulation", "routing zones", "spatial containment", "wall cavity", "ceiling plenum", "under slab", "shaft", "cmu", "exposed piping", "policy rules", "lint"],
  },
  {
    name: "checks.setRoutingZoneRules",
    summary: "Persists project-level spatial containment & routing-zone policy rules via `set_routing_zone_rules` (pass `[]` to clear) so rules round-trip across undo/redo/sync and feed `FINDING_SOURCE_POINT`.",
    signature: "setRoutingZoneRules(ctx: ScriptContext, rules: readonly RoutingZoneRule[]): SetRoutingZoneRulesResult",
    example: layout(`    checks.setRoutingZoneRules(ctx, [{ id: "project.conceal_pipes", label: "Conceal water piping", severity: "warning", citation: { source: "Project Spec §22 05 00" }, appliesTo: { domains: ["pipe"] }, allowedZones: ["wall_cavity", "ceiling_plenum"], disallowedWallTags: ["cmu", "concrete"], exemptSpacePatterns: ["mechanical", "utility", "riser", "shaft"] }]);`),
    topics: ["routing zones", "set_routing_zone_rules", "policy rules", "wall cavity", "ceiling plenum", "disallowedWallTags", "exemptSpacePatterns"],
  },
  {
    name: "checks.mergeBranches",
    summary: "Field-level 3-way merge of two branch snapshots against a common base: auto-merges disjoint field edits on the same element (and optional `baseSettings` / `oursSettings` / `theirsSettings` via `threeWayMergeSettings`, returned on `settings`), reports structured per-field conflicts (base / ours / theirs), and accepts explicit `resolutions` (`ours` | `theirs` | `custom`) so agents can inspect and resolve merge conflicts deterministically. When calling this helper with a partial read, supply the complete `ours` snapshot explicitly.",
    signature:
      'mergeBranches(ctx: ScriptContext, spec: { base: Record<string, unknown>; ours?: Record<string, unknown>; theirs: Record<string, unknown>; changedOnTheirs?: readonly string[]; changedOnOurs?: readonly string[]; resolutions?: readonly { elementId: string; field?: string; choose: "ours" | "theirs" | "custom"; value?: unknown }[]; baseSettings?: ModelSettings; oursSettings?: ModelSettings; theirsSettings?: ModelSettings }): { clean: boolean; autoMerged?: readonly string[]; writes: readonly { elementId: string; record: unknown }[]; alreadyOnMain: readonly string[]; conflicts: readonly { elementId: string; words: string; kind?: string; fields?: readonly { path: string; base: unknown; ours: unknown; theirs: unknown }[] }[]; settings?: SettingsMergeResult }',
    example: layout(`    const base = {};\n    const ours = {};\n    const theirs = {};\n    const report = checks.mergeBranches(ctx, {\n      base,\n      ours,\n      theirs,\n      baseSettings: { minStraightMm: 100, tapEndClearanceMm: 100, minTapSpacingMm: 100, connectorToleranceMm: 2, unitSystem: "imperial" },\n      oursSettings: { minStraightMm: 100, tapEndClearanceMm: 100, minTapSpacingMm: 100, connectorToleranceMm: 2, unitSystem: "imperial", strictProvenance: true },\n      theirsSettings: { minStraightMm: 100, tapEndClearanceMm: 100, minTapSpacingMm: 100, connectorToleranceMm: 2, unitSystem: "metric" },\n    });\n    ctx.report("merge", { clean: report.clean, autoMerged: report.autoMerged, conflicts: report.conflicts, settings: report.settings });`),
    topics: ["merge", "branch merge", "merge conflicts", "three-way merge", "resolve conflict", "rebase", "model settings", "settings merge", "unitSystem", "threeWayMergeSettings"],
  },
  {
    name: "checks.rebaseCommands",
    summary: "Replay a command batch authored against an earlier `base` snapshot onto the live model head (or an explicit `head` snapshot): auto-refreshes targeted text-note fingerprints, preserves `originalDiff` even on conflict, and returns structured `conflicts` + `blockingDeterminationIds` (resolvable via `overrideDeterminationIds`). When calling this helper with a partial read, supply the complete `head` snapshot explicitly.",
    signature:
      'rebaseCommands(ctx: ScriptContext, spec: { base: Record<string, unknown>; head?: Record<string, unknown>; commands: readonly Record<string, unknown>[]; overrideDeterminationIds?: readonly string[] }): { status: "clean" | "rebased" | "conflict"; baseRevision: number; headRevision: number; conflicts: readonly { stepIndex: number; commandType: string; code: string; message: string; elementIds: readonly string[]; blockingDeterminationIds: readonly string[]; canResolveWithOverride: boolean }[]; canAutoRebaseWithOverrides: boolean; allBlockingDeterminationIds: readonly string[] }',
    example: layout(`    const base = { rev: 1, elements: {} };\n    const res = checks.rebaseCommands(ctx, { base, head: base, commands: [] });\n    ctx.report("rebase", { status: res.status, conflicts: res.conflicts });`),
    topics: ["rebase", "proposal rebase", "stale proposal", "model moved", "conflict", "overrideDeterminationIds"],
  },
  {
    name: "checks.historyGraph",
    summary: "Build a deterministic Git-style branch, commit and saved-version DAG (`lanes`, `nodes`, `edges` including fork and full/partial merge curves, ahead/behind counts) from Main and branch commits.",
    signature:
      'historyGraph(ctx: ScriptContext, spec: { mainModelId: string; mainHead: number; mainCommits: readonly Record<string, unknown>[]; branches: readonly Record<string, unknown>[]; branchCommits: Record<string, readonly Record<string, unknown>[]>; versions: readonly Record<string, unknown>[]; activeLineageId?: string }): { lanes: readonly Record<string, unknown>[]; nodes: readonly Record<string, unknown>[]; edges: readonly Record<string, unknown>[]; mainHead: number; totalCommits: number }',
    example: layout(`    const graph = checks.historyGraph(ctx, { mainModelId: "showcase-demo", mainHead: 1920, mainCommits: [], branches: [], branchCommits: {}, versions: [] });\n    ctx.report("graph", { lanes: graph.lanes.length, nodes: graph.nodes.length });`),
    topics: ["history graph", "branch graph", "commit graph", "git graph", "versions", "merge curve"],
  },
  {
    name: "checks.collapseHistoryRows",
    summary: "Collapse consecutive repetitive micro-commits on the same lane and actor into expandable groups while preserving branch tips, tags, fork points, and merge endpoints.",
    signature:
      'collapseHistoryRows(ctx: ScriptContext, spec: { nodes: readonly Record<string, unknown>[]; edges: readonly Record<string, unknown>[]; minRunLength?: number; expandedGroupIds?: readonly string[] }): { rows: readonly Record<string, unknown>[]; rowIndexByNodeId: Record<string, number> }',
    example: layout(`    const graph = checks.historyGraph(ctx, { mainModelId: "showcase-demo", mainHead: 1920, mainCommits: [], branches: [], branchCommits: {}, versions: [] });\n    const collapsed = checks.collapseHistoryRows(ctx, { nodes: graph.nodes, edges: graph.edges });\n    ctx.report("rows", { count: collapsed.rows.length });`),
    topics: ["history graph", "collapse commits", "commit groups", "branch history"],
  },
  {
    name: "checks.orphanRuns",
    summary: "Segments and fittings that reach no equipment: by default no part joined to a run of `system`, directly (run_segment.links) or through a fitting port (run_fitting.ports[].link). Check this before deleting 'orphan' runs. Note: ctx.model.ofKind records are flat (mark, typeId, levelId, position, values, links on parts; shape, points, tag on drawing items) — there is no `facts` object as in bim_query_elements.",
    signature: "orphanRuns(ctx: ScriptContext, options?: OrphanRunsOptions): OrphanRunsReport",
    topics: ["orphan runs", "disconnected", "unconnected", "dead runs", "cleanup", "reachability", "fitting port"],
    example: `import { defineScript, checks } from "@permitzip/bim-script";
export default defineScript({
  kind: "layout",
  reads: { kinds: ["part", "run_segment", "run_fitting", "mep_system"] },
  parameters: {},
  run(ctx) {
    const r = checks.orphanRuns(ctx);
    ctx.report("Orphan runs", { segments: r.segments, fittings: r.fittings });
  },
});
`,
  },
  {
    name: "checks.groupedClashReport",
    summary: "Read-only lint findings on the script's native working model, grouped by rule and level. Exact counts cover all matching instances, even when detail is omitted. Each shown group carries up to one sample. Coverage counts rules actually called, skipped (disabled, outside the ruleset, or no targets), and unavailable with a reason. This does not certify every shape was checked. Read the kinds you want linted. A partial script slice is labeled as such, and linked models are not checked.",
    signature: "groupedClashReport(ctx: ScriptContext, spec?: GroupedLintOptions): GroupedLintReport",
    example: route(`    ctx.note({ publicNote: "Set up sample routes to inspect grouped lint findings." });\n    const level = building.level(ctx, { name: "Level 1", elevation: units.ft(0) });\n    const at = (x: number, y: number) => ({ x: units.ft(x), y: units.ft(y) });\n    const size = routes.rect(units.in(20), units.in(12));\n    routes.along(ctx, { level, domain: "duct", size, system: { id: "supply", kind: "supply_air" }, height: units.ft(9), points: [at(2, 10), at(28, 10)] });\n    routes.along(ctx, { level, domain: "duct", size, system: { id: "return", kind: "return_air" }, height: units.ft(9), points: [at(15, 2), at(15, 18)] });\n    ctx.report("Grouped coordination findings", checks.groupedClashReport(ctx));`, '{ levels: true, kinds: ["run_segment", "run_fitting", "mep_system", "part", "slab", "wall", "roof", "beam", "column", "covering"] }'),
    topics: ["lint coverage", "grouped findings", "clash report", "coordination", "unchecked", "unsupported"],
  },
  {
    name: "documents.scheduleRows",
    summary: "A schedule's rows as numbers and formatted display strings, on the model as the script has it so far: `rows[i].cells` (quantities in canonical SI by default, or converted into each column's resolved display unit when `{ units: \"display\" }` is passed), `rows[i].display` (formatted display-unit strings), `columns[i].unit` (resolved display unit), grand `totals` and formatted `displayTotals`, and `totalRows`. Form schedules (panels, feeders) are add-on reads (`electrical.loads`).",
    signature: "scheduleRows(ctx: ScriptContext, schedule: string, window?: ScheduleRowsOptions): ScheduleRows",
    example: layout(`${UNIT}\n    const rooms = documents.schedule(ctx, { name: "Room schedule", classes: ["arch.room"], columns: ["number", "name", "area"], sort: ["number"], totals: true });\n    const read = documents.scheduleRows(ctx, rooms, { units: "display" });\n    const areaUnit = read.columns.find((c) => c.id === "area")?.unit ?? "";\n    ctx.label(\`\${read.totalRows} rooms, total \${read.displayTotals.area ?? ""} (\${areaUnit})\`);`),
    topics: ["schedule rows", "read a schedule", "window schedule", "totals", "displayTotals", "display units", "formatted schedule", "room areas", "schedule values", "script and sheet disagree", "reads slice", "missing kinds"],
  },
  {
    name: "documents.editScheduleCells",
    summary: "Edits cells on a list schedule through each column's field writer — including type-scoped `part_type` `typeParams` columns and grouped (`itemize: false`) rows. A static table's typed-in cells change with `documents.editStaticTable`.",
    signature: "editScheduleCells(ctx: ScriptContext, schedule: string, edits: readonly ScheduleCellEditSpec[]): ScheduleCellEditResult",
    example: layout(`    equipment.place(ctx, { level: "L1", type: "builtin:supply-diffuser-24@1", at: { x: units.ft(8), y: units.ft(8) }, height: units.ft(9), mark: "SD-1" });\n    equipment.place(ctx, { level: "L1", type: "builtin:supply-diffuser-24@1", at: { x: units.ft(18), y: units.ft(8) }, height: units.ft(9), mark: "SD-2" });\n    const sched = documents.schedule(ctx, { name: "Diffuser schedule", category: "air_terminal", columns: ["type_name", "count", "neck_diameter"], itemize: false });\n    const row = documents.scheduleRows(ctx, sched).rows[0];\n    if (row) documents.editScheduleCells(ctx, sched, [{ row: row.key, column: "neck_diameter", value: units.in(10) }]);\n    ctx.label("Updated diffuser neck diameter from grouped schedule");`),
    topics: ["schedule edit", "edit schedule cell", "type parameters", "grouped schedule", "itemize false", "bulk edit"],
  },
  {
    name: "documents.mapConstructionActivities",
    summary: "Review many-to-many links from pinned activity records to native construction stages. Payment, procurement and milestone entries stay non-geometric even if they cite quantity evidence. Declare primary or reference use on quantity links. The attribution index lists each native quantity once, flags conflicting primaries, and never sums across activities. Quantities are withheld from incomplete model slices. No progress or schedule changes.",
    signature: "mapConstructionActivities(ctx: ScriptContext, input: unknown): ActivityStageMap",
    example: KIT_EXAMPLE_SOURCES["stage-activity-map"] ?? "",
    topics: ["construction stage", "schedule activity", "takeoff", "quantity", "procurement", "payment", "4D planning", "source receipt"],
  },
  {
    name: "documents.pinApprovedSchedule",
    summary: "Pin the exact existing approved planning snapshot (ID, revision and canonical SHA-256). Put the returned pin in a separate working snapshot's basedOn field. This operation does not approve any schedule.",
    signature: "pinApprovedSchedule(snapshot: unknown): ScheduleBaselinePin",
    example: layout(`    const pin = documents.pinApprovedSchedule({ id: "sample", revision: "approved-1", status: "approved", anchor: { id: "notice", date: "2026-01-01" }, lanes: [{ id: "main", label: "Monthly plan", unit: "month", offset: 0, bands: [{ id: "assembly", label: "Assembly", phase: "implementation", start: 0, endExclusive: 1 }] }] });\n    ctx.report("Approved schedule pin", pin);`, "{}"),
    topics: ["schedule baseline", "approved plan", "content pin", "schedule revision"],
  },
  {
    name: "documents.previewScheduleRebase",
    summary: "Review a new implementation anchor without changing the model or the approved schedule. Weekly lanes shift by whole calendar weeks and monthly lanes keep their day if it exists. Offsets are relative to the parent lane's date or the common anchor. Preparatory intervals keep their prior dates. An exact-proposal dependency list can delay successors on their own lanes. Missing dates, cycles and fixed preparation conflicts call for review.",
    signature: "previewScheduleRebase(input: { readonly approved: unknown; readonly proposed: unknown; readonly targetAnchor: unknown; readonly logic?: unknown }): ScheduleRebasePreview",
    example: KIT_EXAMPLE_SOURCES["schedule-baseline-rebase"] ?? "",
    topics: ["schedule", "rebase", "weekly", "monthly", "nested schedule", "planned periods", "baseline", "implementation anchor"],
  },
  {
    name: "documents.measureDesignOption",
    summary: "Check a typed area brief against selected native plan outlines in the current script slice. Declare the slab, site and space IDs in reads. Absent or unsupported geometry is not a passed check. This does not save versions, merge options, or assess code compliance.",
    signature: "measureDesignOption(ctx: ScriptContext, brief: DesignOptionBrief): DesignOptionEvidence",
    example: KIT_EXAMPLE_SOURCES["design-option-brief"] ?? "",
    topics: ["design options", "space program", "area brief", "held footprint", "branch review"],
  },
  {
    name: "documents.drawDesignOptionPair",
    summary: "Preview a same-scale comparison drawing from a typed brief and two supplied native plan-outline reports. Draws only if both options use the same frame and readable outlines on one level. Saved evidence can come from the authorized sync review. This operation does not accept or merge either option.",
    signature: "drawDesignOptionPair(ctx: ScriptContext, input: { readonly brief: DesignOptionBrief; readonly base: DesignOptionEvidence; readonly left: DesignOptionEvidence; readonly right: DesignOptionEvidence; readonly titles: readonly [string, string]; readonly number: string }): string | null",
    example: KIT_EXAMPLE_SOURCES["design-option-brief"] ?? "",
    topics: ["design options", "native branch", "same scale", "side-by-side", "held footprint"],
  },
  {
    name: "documents.reviewNativeStageDateRebase",
    summary: "Review planned-date candidates for explicitly mapped implementation activities. Read all construction stages for connected native dependency checks. The review pins the source snapshots, mapping and saved stage records without making edits.",
    signature: "reviewNativeStageDateRebase(ctx: ScriptContext, input: unknown): NativeStageDateRebaseReview",
    example: layout(`    ctx.report("Native dates", "Supply the approved and proposed snapshots, target anchor, mapping source and exact lane/band/stage IDs to documents.reviewNativeStageDateRebase. No date changes are made by review.");`, '{ kinds: ["construction_stage"] }'),
    topics: ["stage dates", "baseline", "schedule", "approval", "dependencies", "schedule dependency"],
  },
  {
    name: "documents.applyNativeStageDateRebase",
    summary: "Queue an exact previously reviewed native date mapping for normal human approval. All stage and schedule pins and graph blockers are rechecked on apply, with no change to baseline, progress, membership or other stages.",
    signature: "applyNativeStageDateRebase(ctx: ScriptContext, input: unknown, reviewedDigest: string): NativeStageDateRebaseReview",
    example: layout(`    ctx.report("Apply dates", "Pass the same mapping and the separately retained review digest to documents.applyNativeStageDateRebase, then approve the resulting native planned-date preview.");`, '{ kinds: ["construction_stage"] }'),
    topics: ["stage dates", "baseline", "schedule", "approval", "dependencies"],
  },
  {
    name: "documents.reviewStyledGantt",
    summary: "Read weekly or monthly planned bands from retained workbook cells, using the explicit layout and RGB legend. Pass the JSON from `mutiny schedule gantt --evidence` and its layout. Reports exact cells, dates and unknowns. An exact-source header confirmation is distinct from a date read from the workbook. It opens no workbook, edits no model, and does not infer progress.",
    signature: "reviewStyledGantt(cells: unknown, layout: unknown): StyledGanttReview",
    example: KIT_EXAMPLE_SOURCES["styled-gantt-review"] ?? "",
    topics: ["excel", "xlsx", "gantt", "construction schedule", "planned bands", "cell evidence", "spreadsheet", "schedule dates"],
  },
  {
    name: "documents.addQuestion",
    summary: "Record an RFI, assumption, or field-verify question anchored to model elements or a plan point.",
    signature: "addQuestion(ctx: ScriptContext, spec: { readonly id?: string; readonly number?: string; readonly type?: \"question\" | \"assumption\" | \"field_verify\"; readonly text: string; readonly askOf: string; readonly elementIds?: readonly string[]; readonly point?: { readonly levelId: string; readonly position: { readonly x: number; readonly y: number } }; readonly blocksIssue?: boolean; readonly closeBy?: string }): string",
    example: layout(`    ctx.note({ publicNote: "Log coordination RFI" });\n    const levelId = ctx.model.levels()[0]?.id ?? "L1";\n    const qId = documents.addQuestion(ctx, { number: "RFI-1", text: "Confirm ceiling clearance above busway.", askOf: "Structural EOR", point: { levelId, position: { x: 0, y: 0 } } });\n    ctx.report("Question", qId);`, "{ levels: true }"),
    topics: ["rfi", "question", "construction admin", "coordination", "field verify"],
  },
  {
    name: "documents.addSubmittal",
    summary: "Record a vendor submittal package offered for model elements and requirement references.",
    signature: "addSubmittal(ctx: ScriptContext, spec: { readonly id?: string; readonly title: string; readonly revision?: string; readonly elementIds?: readonly string[]; readonly requirementRefs?: readonly string[]; readonly items: readonly { readonly id: string; readonly label: string; readonly externalRefs?: readonly { readonly provider: string; readonly ref: string }[] }[] }): string",
    example: layout(`    ctx.note({ publicNote: "Log equipment submittal" });\n    const subId = documents.addSubmittal(ctx, { title: "SUB-01 CRAH Cut Sheet", requirementRefs: ["CSI 23 64 26"], items: [{ id: "crah-1", label: "300 kW Downflow CRAH" }] });\n    ctx.report("Submittal", subId);`, "{}"),
    topics: ["submittal", "cut sheet", "vendor", "construction admin", "shop drawing"],
  },
  {
    name: "documents.recordDivergence",
    summary: "Record a divergence between an approved submittal product / cut sheet and the contract design basis.",
    signature: "recordDivergence(ctx: ScriptContext, spec: { readonly id?: string; readonly elementIds?: readonly string[]; readonly requirementRefs?: readonly string[]; readonly approvedProduct: { readonly label: string; readonly submittalId?: string; readonly itemId?: string }; readonly notes: string; readonly responsibleParty?: { readonly label: string; readonly ref?: string }; readonly responsibilityNote?: string }): string",
    example: layout(`    ctx.note({ publicNote: "Record cut-sheet divergence" });\n    const divId = documents.recordDivergence(ctx, { requirementRefs: ["CSI 23 64 26 §2.3"], approvedProduct: { label: "Vendor CRAH (+6 in plenum)" }, notes: "Requires 6 in additional top clearance." });\n    ctx.report("Divergence", divId);`, "{}"),
    topics: ["divergence", "submittal", "cut sheet", "design basis", "construction admin"],
  },
  {
    name: "documents.coordinationTrace",
    summary: "Trace every drawing sheet, RFI/question, submittal, divergence, and Storybook determination linked to `elementIds`.",
    signature: "coordinationTrace(ctx: ScriptContext, elementIds: readonly string[]): ElementCoordinationTrace",
    example: layout(`    const ids = ctx.model.ofKind("part").slice(0, 2).map((p) => p.id);\n    const trace = documents.coordinationTrace(ctx, ids);\n    ctx.report("Trace", { sheets: trace.sheets.length, questions: trace.questions.length, submittals: trace.submittals.length });`, '{ levels: true, kinds: ["part", "sheet", "view", "question"] }'),
    topics: ["coordination", "rfi", "submittal", "divergence", "storybook", "sheets", "traceability"],
  },
  {
    name: "documents.sheetsForElements",
    summary: "Find every drawing sheet depicting any of `elementIds` via plan/section/3D viewports, linked details, or direct anchors.",
    signature: "sheetsForElements(ctx: ScriptContext, elementIds: readonly string[]): readonly SheetElementMatch[]",
    example: layout(`    const ids = ctx.model.ofKind("part").slice(0, 2).map((p) => p.id);\n    const sheets = documents.sheetsForElements(ctx, ids);\n    ctx.report("Sheets", sheets.map((s) => s.sheetNumber));`, '{ levels: true, kinds: ["part", "sheet", "view"] }'),
    topics: ["sheets", "viewport", "traceability", "elements", "rfi", "submittal"],
  },
  {
    name: "documents.coordinationForSheet",
    summary: "Reverse lookup for a sheet: list all RFIs, submittals, divergences, and Storybook decisions linked to elements on `sheetId`.",
    signature: "coordinationForSheet(ctx: ScriptContext, sheetId: string): SheetCoordinationLinks | null",
    example: layout(`    const firstSheet = ctx.model.ofKind("sheet")[0];\n    const links = firstSheet ? documents.coordinationForSheet(ctx, firstSheet.id) : null;\n    ctx.report("Sheet coordination", links?.total ?? 0);`, '{ levels: true, kinds: ["sheet", "view", "question"] }'),
    topics: ["sheets", "rfi", "submittal", "divergence", "storybook", "coordination"],
  },
  {
    name: "documents.coordinationImpacts",
    summary: "Check which RFIs, submittals, or divergences would be modified or orphaned if `touchedIds` are edited or `removedIds` deleted.",
    signature: "coordinationImpacts(ctx: ScriptContext, touchedIds: readonly string[], removedIds?: readonly string[]): readonly CoordinationImpact[]",
    example: layout(`    const ids = ctx.model.ofKind("part").slice(0, 1).map((p) => p.id);\n    const impacts = documents.coordinationImpacts(ctx, ids, ids);\n    ctx.report("Impacts", impacts.length);`, '{ levels: true, kinds: ["part", "question"] }'),
    topics: ["coordination", "orphan", "impact", "rfi", "submittal", "divergence"],
  },
  {
    name: "documents.unifiedStorybook",
    summary: "Read the unified chronological Storybook linking determinations, RFIs, submittals, divergences, 4D stages, PE-issued deliverables, and optional host Change Orders, with fail-closed party-scoped private-note filtering.",
    signature: "unifiedStorybook(ctx: ScriptContext, options?: UnifiedStorybookOptions): UnifiedStorybookResult",
    example: layout(`    const sb = documents.unifiedStorybook(ctx, { readerPartyId: "firm:mep-eor" });\n    ctx.report("Unified Storybook", { total: sb.total, stale: sb.staleCount, kinds: sb.countsByKind });`, '{ levels: true, kinds: ["determination", "question", "construction_stage"] }'),
    topics: ["storybook", "decisions", "rfi", "submittal", "divergence", "issued", "privacy", "traceability"],
  },
  {
    name: "documents.linkRecords",
    summary: "Add or remove a typed cross-record link (`decided_from`, `resolves`, `verifies`, `diverges_from`, `schedules`, `seals`, `relates_to`) on any governed record. Enforces the commercial firewall.",
    signature: "linkRecords(ctx: ScriptContext, recordId: string, link: RecordLink, options?: { readonly remove?: boolean }): string",
    example: layout(`    ctx.note({ publicNote: "Link RFI to determination" });\n    const qId = documents.addQuestion(ctx, { number: "RFI-L1", text: "Confirm busway drop height.", askOf: "Electrical EOR", point: { levelId: ctx.model.levels()[0]?.id ?? "L1", position: { x: 0, y: 0 } } });\n    const detId = ctx.id("det");\n    ctx.edit({ type: "record_determination", determinationId: detId, subject: { kind: "model" }, key: "firm:busway.drop", value: "12 ft AFF", reasoning: "Matches ceiling grid.", decidedBy: "K. PE", confidence: "high" });\n    documents.linkRecords(ctx, detId, { target: { kind: "question", id: qId }, relation: "decided_from", note: "Resolved RFI-L1" });\n    ctx.report("Linked", { detId, qId });`, "{ levels: true }"),
    topics: ["links", "storybook", "rfi", "submittal", "traceability", "graph"],
  },
  {
    name: "documents.setNotes",
    summary: "Set public rationale and/or a party-scoped private note (`{ partyId, text }`) on any governed record kind. Private notes stay hidden from other firms (fail-closed).",
    signature: "setNotes(ctx: ScriptContext, recordId: string, notes: { readonly publicNote?: string | null; readonly privateNote?: { readonly partyId: string; readonly text: string | null; readonly updatedBy?: string; readonly updatedAt?: string } }): string",
    example: layout(`    ctx.note({ publicNote: "Annotate RFI with public & firm-private notes" });\n    const qId = documents.addQuestion(ctx, { number: "RFI-N1", text: "Confirm pad thickness.", askOf: "Structural EOR", point: { levelId: ctx.model.levels()[0]?.id ?? "L1", position: { x: 0, y: 0 } } });\n    documents.setNotes(ctx, qId, { publicNote: "Applies to all Building B pads.", privateNote: { partyId: "firm:structural", text: "Check geotech boring B-3 before releasing." } });\n    ctx.report("Notes updated", qId);`, "{ levels: true }"),
    topics: ["notes", "publicNote", "privateNote", "privacy", "multi-firm", "storybook"],
  },
  {
    name: "documents.attachEvidence",
    summary: "Attach or remove a digest-pinned `DocumentEvidenceAnchor` (PDF page/crop, image region, or Excel cell range) on any governed record kind.",
    signature: "attachEvidence(ctx: ScriptContext, recordId: string, evidence: DocumentEvidenceAnchor, options?: { readonly remove?: boolean }): string",
    example: layout(`    ctx.note({ publicNote: "Attach PDF evidence to submittal" });\n    const subId = documents.addSubmittal(ctx, { title: "SUB-EV1 Cut Sheet", requirementRefs: ["CSI 23 64 26"], items: [{ id: "i1", label: "CRAH Unit" }] });\n    documents.attachEvidence(ctx, subId, { assetRef: "crah-cutsheet.pdf", digest: "sha256:" + "a".repeat(64), reading: "direct", locator: { kind: "pdf_page", page: 4 } });\n    ctx.report("Attached evidence", subId);`, "{}"),
    topics: ["evidence", "pdf", "excel", "document", "digest", "submittal", "rfi", "storybook"],
  },
  {
    name: "documents.prepareQuestionExchange",
    summary: "Prepare portable public JSON from an exact saved question, one subject and one pinned PDF page. Only the supplied wording and selected evidence pins leave the helper.",
    signature: "prepareQuestionExchange(ctx: ScriptContext, choice: QuestionExchangeSelection): QuestionExchangePacket",
    example: layout(`    const q = ctx.model.ofKind("question").find((el) => el.id === "q-duct");\n    const beam = ctx.model.ofKind("beam").find((el) => el.id === "beam-1");\n    if (q && beam) ctx.report("Issue packet", documents.prepareQuestionExchange(ctx, { questionId: q.id, subjectId: beam.id, pdfIndex: 0, publicTitle: "Beam opening", publicQuestion: "Confirm the opening on the selected drawing.", owner: "Structure", discipline: "structure" }));\n    else ctx.report("Issue packet", "Select an existing question tied to a subject and reviewed PDF page.");`, '{ kinds: ["question", "beam"] }'),
    topics: ["question", "coordination", "portable packet", "evidence"],
  },
  {
    name: "documents.prepareQuestionExchangeResponse",
    summary: "Prepare a portable response to an exact packet. The responder name is supplied, not authenticated. No model is read or changed.",
    signature: "prepareQuestionExchangeResponse(packet: unknown, claimedResponder: string, message: string): QuestionExchangeResponse",
    example: layout(`    ctx.report("Portable reply", "Pass the received packet JSON, your display name and public reply to documents.prepareQuestionExchangeResponse.");`),
    topics: ["question", "coordination", "portable reply"],
  },
  {
    name: "documents.attachQuestionExchangeResponse",
    summary: "Preview a native thread reply from the packet, response and separately retained packet digest. Read all question_answer and question_reply records to number the reply and detect duplicates. Attaching a response leaves the question status unchanged.",
    signature: "attachQuestionExchangeResponse(ctx: ScriptContext, exchange: QuestionExchangeReplyInput): \"queued\" | \"duplicate\"",
    example: layout(`    ctx.report("Attach reply", "Read the original question, its subject and all answers and replies. Supply the original reviewed packet hash with both received JSON envelopes, then review the native reply preview before applying.");`, '{ kinds: ["question", "beam", "question_answer", "question_reply"] }'),
    topics: ["question", "coordination", "thread reply", "exact evidence"],
  },
  {
    name: "documents.recordIssuedArtifact",
    summary: "Record a PE-sealed issued deliverable (`drawing_set`, `calculation`, or `engineering_report`) with an algorithm-agile content digest and automatic incremental `Reliance` snapshot.",
    signature: "recordIssuedArtifact(ctx: ScriptContext, spec: { readonly id?: string; readonly artifactType: IssuedArtifactType; readonly title: string; readonly issueNumber: string; readonly lineageId?: string; readonly revision?: number; readonly contentDigest: string; readonly sealedBy: string; readonly licenceRef?: string; readonly sealedAt?: string; readonly discipline?: string; readonly sheetIds?: readonly string[]; readonly elementIds?: readonly string[]; readonly publicNote?: string; readonly privateNotes?: readonly PartyPrivateNote[]; readonly links?: readonly RecordLink[]; readonly evidence?: readonly DocumentEvidenceAnchor[] }): string",
    example: layout(`    ctx.note({ publicNote: "Seal permit drawing set" });\n    const artId = documents.recordIssuedArtifact(ctx, { artifactType: "drawing_set", title: "Permit Set Rev 1", issueNumber: "ISSUE-01", contentDigest: "sha384:" + "b".repeat(96), sealedBy: "K. Example, PE", licenceRef: "VA PE #040201", sealedAt: "2026-12-05T18:00:00Z", discipline: "electrical" });\n    ctx.report("Issued deliverable", artId);`, "{}"),
    topics: ["sign-off", "seal", "pe", "issued", "drawing set", "calculation", "pqc", "storybook"],
  },
  {
    name: "documents.recordOpeningReview",
    summary: "Stages a proposed or accepted Storybook review of an existing opening. Pins its wall, level and any supplied drawing and related elements. Applying uses normal approval. No host cut or permit approval.",
    signature: "recordOpeningReview(ctx: ScriptContext, spec: OpeningReviewSpec): string",
    example: layout(`    const level = building.level(ctx, { id: "L1", name: "Level 1", elevation: units.mm(0) });\n    const walls = building.walls(ctx, { level, points: [{ x: units.mm(0), y: units.mm(0) }, { x: units.mm(4000), y: units.mm(0) }], thickness: units.mm(150), height: units.mm(2600) });\n    const door = building.door(ctx, { wall: walls.element(1), along: units.mm(1700), width: units.mm(900), mark: "D-101" });\n    ctx.report("Opening review", documents.recordOpeningReview(ctx, { openingId: door, owner: "Architecture", decidedBy: "Sample reviewer", reason: "Opening position reviewed on the native wall.", disposition: "proposed" }));`, '{ levels: true, kinds: ["opening", "wall", "determination"] }'),
    topics: ["opening", "review", "coordination", "approval", "evidence"],
  },
  {
    name: "documents.reviewedOpenings",
    summary: "Reads the accepted opening schedule from the saved input slice. Withholds draft, stale, competing and unchecked reviews. Explicitly supply the reviewed active drawing IDs for drawing-dependent rows.",
    signature: "reviewedOpenings(ctx: ScriptContext, activeDrawingIds?: readonly string[]): OpeningReviewSchedule",
    example: layout(`    ctx.report("Accepted opening reviews", documents.reviewedOpenings(ctx));`, '{ levels: true, kinds: ["determination", "opening", "wall", "drawing_underlay"] }'),
    topics: ["opening", "schedule", "review", "coordination", "evidence"],
  },
  {
    name: "documents.reviewClarificationEvidence",
    summary: "Read a saved question’s explicitly selected clarification stages and linked decisions. Compare like claims only, preserve competing values, and flag missing or pending locators without reading source bytes, checking signatures, or resolving the question.",
    signature: "reviewClarificationEvidence(ctx: ScriptContext, spec: ClarificationEvidenceReviewSpec): ClarificationEvidenceReview",
    example: layout(`    const q = ctx.model.ofKind("question").find((item) => item.number === "RFI-1");\n    if (!q) { ctx.report("Clarification review", "Load a saved RFI-1 and its recorded decisions."); return; }\n    const filing = { assetRef: "g19-synthetic-drawing.pdf", digest: "sha256:3aa0540e0bc814c2abc5cba1f3f72d05ce1331b209602f7cffd44862d17d3b35", reading: "direct", locator: { kind: "pdf_page", page: 2 } } as const;\n    const stages = [{ stage: "filing" as const, recordId: "opening-width-original", anchor: filing }];\n    ctx.report("Clarification review", documents.reviewClarificationEvidence(ctx, { round: "First clarification", questionId: q.id, decisionIds: ["opening-width-original", "opening-width-response"], stages }));`, '{ kinds: ["question", "determination"] }'),
    topics: ["clarification", "RFI", "document evidence", "disagreement", "source trace"],
  },
  {
    name: "documents.recordValidity",
    summary: "Check incremental temporal validity (`Reliance`) on any governed record: reports `holds` or `may_not_hold` with exact changed elements or Code-of-Record shifts.",
    signature: "recordValidity(ctx: ScriptContext, recordId: string): Validity | null",
    example: layout(`    const sb = documents.unifiedStorybook(ctx);\n    const first = sb.entries[0];\n    const v = first ? documents.recordValidity(ctx, first.id) : null;\n    ctx.report("Validity", v?.state ?? "none");`, '{ levels: true, kinds: ["determination", "issued_artifact"] }'),
    topics: ["validity", "reliance", "stale", "code of record", "storybook", "sign-off"],
  },
  {
    name: "documents.applyDecisionTemplate",
    summary: "Stamp a reusable Firm Decision Library template (`DecisionTemplateItem`) into this project's Storybook, pinning `libraryTemplateRef` and keeping firm-private QA checklists scoped to `firmPartyId`.",
    signature: "applyDecisionTemplate(ctx: ScriptContext, template: DecisionTemplateItem, spec: { readonly id?: string; readonly subject?: { readonly kind: \"model\" | \"space\" | \"zone\" | \"element\"; readonly id?: string }; readonly value?: string | number | boolean; readonly decidedBy: string; readonly decidedAt?: string; readonly firmPartyId?: string; readonly publicNote?: string; readonly links?: readonly RecordLink[]; readonly evidence?: readonly DocumentEvidenceAnchor[] }): string",
    example: layout(`    ctx.note({ publicNote: "Stamp firm decision standard" });\n    const detId = documents.applyDecisionTemplate(ctx, { id: "decision_template:firm:busway", key: "firm:busway.topology", revision: 1, name: "2N Busway Basis", discipline: "electrical", subjectKind: "model", defaultValue: "2N", reasoning: "Tier III concurrent maintainability.", publicNote: "2N overhead busway basis.", firmPrivateNote: "Verify CRAH height before IFC.", confidence: "high" }, { decidedBy: "K. Example, PE", firmPartyId: "firm:mep-eor" });\n    ctx.report("Stamped template", detId);`, "{}"),
    topics: ["firm library", "decision template", "storybook", "standards", "reusable"],
  },
  {
    name: "documents.exportDecisionTemplate",
    summary: "Extract a live project Storybook determination into a reusable Firm Decision Library template (`DecisionTemplateItem`).",
    signature: "exportDecisionTemplate(ctx: ScriptContext, determinationId: string, meta: { readonly id?: string; readonly name?: string; readonly discipline: string; readonly revision?: number; readonly firmPrivateNote?: string; readonly codeCitations?: readonly string[]; readonly tags?: readonly string[] }): DecisionTemplateItem",
    example: layout(`    ctx.note({ publicNote: "Export project decision to firm library" });\n    const detId = ctx.id("det");\n    ctx.edit({ type: "record_determination", determinationId: detId, subject: { kind: "model" }, key: "firm:cooling.redundancy", value: "N+1", reasoning: "Mission critical white-space cooling.", decidedBy: "K. Example, PE", confidence: "high" });\n    const tpl = documents.exportDecisionTemplate(ctx, detId, { discipline: "mechanical", tags: ["data-hall"] });\n    ctx.report("Exported template", { id: tpl.id, key: tpl.key });`, "{}"),
    topics: ["firm library", "decision template", "export", "storybook", "standards"],
  },
  {
    name: "documents.addCodeReference",
    summary: "Record a model-linked project Code Reference / Study (`rule`) in your own words (never third-party code text), anchored to elements/spaces and linked to Storybook decisions or RFIs. Coexists with external `kernel.requirements_source` code library connectors.",
    signature: "addCodeReference(ctx: ScriptContext, spec: { readonly ruleId?: string; readonly title: string; readonly summary: string; readonly discipline: string; readonly citation: { readonly instrument: string; readonly edition: string; readonly section: string; readonly jurisdiction?: string; readonly adoptedAs?: string }; readonly elementIds?: readonly string[]; readonly spaceIds?: readonly string[]; readonly verifiedBy?: string; readonly verifiedAt?: string; readonly sourceRef?: { readonly provider: string; readonly ref: string }; readonly publicNote?: string; readonly privateNotes?: readonly PartyPrivateNote[]; readonly links?: readonly RecordLink[]; readonly evidence?: readonly DocumentEvidenceAnchor[] }): string",
    example: layout(`    ctx.note({ publicNote: "Record NEC busway code reference" });\n    const id = documents.addCodeReference(ctx, { title: "Overhead Busway Clearance", summary: "Maintain vertical access and support intervals for overhead feeder busways.", discipline: "electrical", citation: { instrument: "NFPA 70 (NEC)", edition: "2023", section: "368.10" }, verifiedBy: "K. Example, PE" });\n    ctx.report("Code ref", id);`, "{}"),
    topics: ["code", "code study", "codemap", "rule", "citation", "requirements source", "compliance"],
  },
  {
    name: "documents.audienceWithheld",
    summary: "Before sharing, issuing or exporting, counts the private notes a reader would not see: every legacy `privateNote` and every other firm's `privateNotes`, across all record kinds. Counts only, never the text. Omit the party for an outside audience (owner, permit reviewer). Hosts apply the same rule to shared copies, live traffic, issued snapshots, exports and forks.",
    signature: "audienceWithheld(ctx: ScriptContext, readerPartyId?: string | null): { readonly records: number; readonly notes: number }",
    example: layout(`    const outside = documents.audienceWithheld(ctx);\n    const gc = documents.audienceWithheld(ctx, "firm:gc");\n    ctx.report("Notes an outside reader would not see", outside.notes);\n    ctx.report("Notes the contractor would not see", gc.notes);`, '{ kinds: ["determination", "question", "submittal", "rule"] }'),
    topics: ["privacy", "private notes", "audience", "share", "issue", "export", "fork", "multi-firm", "preflight"],
  },
  {
    name: "documents.impactedSheets",
    summary: "Lists every drawing sheet impacted by the script's staged edits (or a specific list of element ids), with paper-space highlight boxes (mm) for affected viewports, schedules, and sheet notes.",
    signature: "impactedSheets(ctx: ScriptContext, elementIds?: readonly string[]): readonly { readonly sheetId: string; readonly number: string; readonly name: string; readonly discipline: string; readonly changedElementIds: readonly string[]; readonly reasons: readonly string[]; readonly highlights: readonly { readonly elementId: string; readonly status: \"added\" | \"modified\" | \"removed\"; readonly label: string; readonly min: { readonly x: number; readonly y: number }; readonly max: { readonly x: number; readonly y: number }; readonly viewportId?: string }[] }[]",
    example: layout(`    const sheets = documents.impactedSheets(ctx, ["dc-crah-1"]);\n    ctx.report("Impacted sheets", sheets.map((s) => s.number));`, '{ kinds: ["sheet", "viewport", "part"] }'),
    topics: ["sheets", "impact", "diff", "redline", "review", "viewport", "schedule"],
  },
  {
    name: "documents.codeReferences",
    summary: "List project Code References / Studies from both local `rule` records and any bound external `kernel.requirements_source` code library snapshots, optionally filtered by discipline or element id.",
    signature: "codeReferences(ctx: ScriptContext, options?: { readonly discipline?: string; readonly elementId?: string }): readonly CodeReferenceSummary[]",
    example: layout(`    const refs = documents.codeReferences(ctx);\n    ctx.report("Code references", refs.length);`, '{ levels: true, kinds: ["rule"] }'),
    topics: ["code", "code study", "codemap", "rule", "citation", "requirements source", "compliance"],
  },
  {
    name: "documents.scheduleFields",
    summary: "Lists registered schedule classes (`mep.system`, `mep.pipe`, `mep.riser`, `mep.load_point`) with populated `fields` (incl. `stack.level_range`, `stack.wsfu`, `stack.dfu`) and `relationships`.",
    signature: "scheduleFields(ctx: ScriptContext, classes?: string | readonly string[]): readonly ScheduleClassFields[]",
    example: layout(`    const pipe = documents.scheduleFields(ctx, "mep.pipe")[0];\n    const space = documents.scheduleFields(ctx, ["gen.space"])[0];\n    const fields = (space?.fields ?? []).filter((f) => f.path === "area" || f.path === "occupants").map((f) => f.path);\n    documents.schedule(ctx, { name: "Space schedule", classes: ["gen.space"], columns: ["number", "name", ...fields], totals: true });\n    ctx.report("Pipe fields", pipe?.fields.length ?? 0);`),
    topics: ["schedule fields", "schedule classes", "what can a schedule show", "columns", "mep.system", "mep.pipe", "mep.riser", "mep.load_point", "stack.level_range", "stack.wsfu", "stack.dfu"],
  },
  {
    name: "documents.autoTag",
    summary: "Tag every untagged element of `categories` (`duct`, `pipe`, `air_terminal`, `equipment`, `fixture`, `part`, `room`, `space`, `opening`, and members tagged by mark: `beam`, `column`, `wall`, `slab`, `footing`) in a view as movable `DrawingItem` tags placed clear of linework, section cuts and other tags, and on a plan clear of the words the plan prints on its own (an equipment mark, a panel's NEC 110.26 working space name, a member's or a run's size, a room name, a grid bubble): a tag that would sit on them moves to the next clear spot, and with a leader (`leaders` \"always\" or \"when_away\") further off on its leader; one with nowhere clear to go stays and lists the words in `crossing`. Members print their mark (`values.mark`, e.g. a precast piece mark); a beam or wall tag sits at midspan, clear of the members beside it, horizontal unless its tag style turns text `along` the member. A deck member wide enough on paper to hold its tag (a precast double tee drawn as one beam, whose neighbours abut it) carries the tag on itself at midspan. A placed tag replaces the plan's own label for its element (a beam's size, a footing's mark and size), so tag members on a piece-mark or erection plan, not on the plan that shows the sizes; Tag all leaves members alone. `dedupeBy: \"mark\"` gives each piece one tag when several elements share a mark (a double tee's flange and two stems). The new tags make room for each other: one left without a spot may push one or two of them to another clear spot. `skipped` says why each was left out and what crowds it (`code: \"no_mark\"` for a member with no mark, `\"same_piece\"` for a piece already tagged); `crossing` lists any tag that had to sit across a grid line or section cut (their ids) or the plan's own words (`the plan's label \"…\"`). See the discipline-plan-labels example.",
    signature: "autoTag(ctx: ScriptContext, spec: { view: string; categories: readonly AutoTagCategory[]; leaders?: \"always\" | \"never\" | \"when_away\"; includeTagged?: boolean; only?: readonly string[]; textHeight?: Measure; styleId?: string; dedupeBy?: string }): { tagged: number; skipped: readonly { elementId: string; reason: string; code?: \"no_mark\" | \"same_piece\" }[]; crossing: readonly { elementId: string; crosses: readonly string[] }[] }",
    example: route(`${DUCTS}\n    const done = documents.autoTag(ctx, { view: plan, categories: ["duct"] });\n    ctx.label(\`\${done.tagged} duct tags\`);`),
    topics: ["auto tag", "tag all", "tag every duct", "tags", "annotate", "tag beams", "tag columns", "piece mark", "working space", "110.26", "tag overlaps label", "tag clear of labels", "leader", "keep tags off text", "precast", "double tee", "framing plan tags", "structural tags", "one tag per mark", "dedupe", "mark tag", "beam mark", "column mark", "footing mark"],
  },
  {
    name: "documents.autoDimension",
    summary: "Dimensions runs, walls or grid lines in a plan or section as one edit: each (one dimension along every element) or chain (one string across them). Every dimension follows its elements. A chain of grid lines in a plan sits just inside the grid bubbles, outside the structure: along the top (horizontal) or down the left (vertical) unless `side` picks \"bottom\" or \"right\", or `at` names a plan point the string passes through; each line is measured at its end nearer the string. `overall: true` adds the first-to-last dimension as a second string further out. `overallSpacing` sets the paper distance between strings (default 3/8 inch). On a side, `offset` is the paper gap in from the bubbles (default 1/4\"); other chains run through the centrelines, `offset` from them (default 3/8\").",
    signature: "autoDimension(ctx: ScriptContext, spec: { view: string; elements: readonly string[]; mode: \"each\" | \"chain\"; direction?: \"horizontal\" | \"vertical\"; offset?: Measure; side?: \"top\" | \"bottom\" | \"left\" | \"right\"; at?: PlanPoint; overall?: boolean; overallSpacing?: Measure }): void",
    example: layout(`${WALLS}\n${PLAN}\n    documents.autoDimension(ctx, { view: plan, elements: [walls.element(1), walls.element(2)], mode: "each" });\n    const g1 = building.grid(ctx, { level: "L1", label: "1", from: { x: units.ft(0), y: units.ft(-6) }, to: { x: units.ft(0), y: units.ft(26) } });\n    const g2 = building.grid(ctx, { level: "L1", label: "2", from: { x: units.ft(15), y: units.ft(-6) }, to: { x: units.ft(15), y: units.ft(26) } });\n    const g3 = building.grid(ctx, { level: "L1", label: "3", from: { x: units.ft(30), y: units.ft(-6) }, to: { x: units.ft(30), y: units.ft(26) } });\n    documents.autoDimension(ctx, { view: plan, elements: [g1, g2, g3], mode: "chain", side: "top", overall: true });`),
    topics: ["auto dimension", "dimension walls", "dimension string", "chain dimension", "dimensions", "grid dimensions", "dimension grid lines", "grid bubbles", "overall dimension", "framing plan", "bay dimensions", "side", "string position"],
  },
  {
    name: "documents.packSheet",
    summary: "Arranges a sheet's viewports in its drawing area (the editor's Arrange): packed or a grid, optionally shrinking views to a standard architect's scale that fits (1/8\", then 3/32\", then 1/16\" = 1'-0\"; minScale 384 also allows 1/32\"), as one edit. Returns how many moved.",
    signature: "packSheet(ctx: ScriptContext, sheet: string, spec?: { mode?: \"pack\" | \"grid\"; columns?: number; fitScales?: boolean; minScale?: number; order?: readonly string[]; gap?: Measure }): { moved: number }",
    example: layout(`    const sheet = documents.sheet(ctx, { number: "M-101", name: "Plans" });\n    for (const level of ctx.model.levels()) {\n      const view = documents.planView(ctx, { level: level.id, name: \`\${String(level.name)} - Mechanical\`, scale: 48 });\n      documents.place(ctx, sheet, view, { x: units.mm(100), y: units.mm(100) });\n    }\n    documents.packSheet(ctx, sheet, { fitScales: true });`),
    topics: ["sheet layout", "arrange sheet", "pack views", "sheet packing", "fit views", "standard scales", "3/32 scale"],
  },
  {
    name: "documents.diagramKinds",
    summary: "Lists every live diagram kind registered by active packs (`\"one_line\"`, `\"electrical_riser\"`, `\"controls_diagram\"`, `\"plumbing_riser\"`, …) with its label.",
    signature: "diagramKinds(ctx: ScriptContext): readonly { kind: string; label: string }[]",
    example: layout(`    ctx.label(documents.diagramKinds(ctx).map((d) => d.kind).join(", "));\n${ROOF}`),
    topics: ["diagram kinds", "controls diagram", "one-line", "riser diagram", "live diagram"],
  },
  {
    name: "documents.diagram",
    summary: "Creates a live diagram view derived from the model by any active pack (`\"one_line\"`, `\"electrical_riser\"`, `\"controls_diagram\"`, `\"air_schematic\"`, `\"plumbing_riser\"`, `\"plumbing_isometric\"`, …; `documents.diagramKinds(ctx)` lists all available kinds). Supports `compact`, `maxWidthMm`, `sheetIndex`, `sheetCount`, and `sheetNumbers` (top-level or inside `hints`), plus `faultCurrent`, `lengthMode`, `showLoads`, `minLoadRatingA`, `phaseScope`, `systemKinds`, and `pipeLabels`. Returns the view id.",
    signature: "diagram(ctx: ScriptContext, spec: { name: string; kind: string; hints?: DiagramHints; id?: string } & DiagramPaginationHints): string",
    example: layout(`    const sld = documents.diagram(ctx, { name: "E-201 One-Line Diagram", kind: "one_line", compact: true, maxWidthMm: 780, hints: { faultCurrent: true, lengthMode: "shortest", showLoads: true } });\n    const sheet = documents.sheet(ctx, { number: "E-201", name: "Electrical Diagrams", discipline: "electrical", sortOrder: 502 });\n    documents.place(ctx, sheet, sld, { x: units.mm(300), y: units.mm(300) }, 1);`),
    topics: ["diagram", "live diagram", "controls diagram", "lighting controls diagram", "one-line", "fault current", "afc", "feeder length", "riser", "isometric", "air schematic", "multi-sheet"],
  },
  {
    name: "documents.setDiagram",
    summary: "Updates an existing live diagram view in place: merges partial `hints` into `view.props.diagram.hints` (e.g. `{ compact: true, maxWidthMm: 760 }` to fit wide risers on paper without replacing other hints) and optionally updates `name`, `discipline`, `browserGroup`, or `sortOrder`. Returns `{ viewId, name, kind, hints }`.",
    signature: "setDiagram(ctx: ScriptContext, viewRef: string, spec: SetDiagramSpec): SetDiagramResult",
    example: layout(`    const riser = documents.diagram(ctx, { name: "Water Riser", kind: "plumbing_riser", hints: { systemKinds: ["domestic_cold_water", "domestic_hot_water"] } });\n    const updated = documents.setDiagram(ctx, riser, { discipline: "plumbing", browserGroup: "Riser Diagrams", sortOrder: 10, hints: { compact: true, maxWidthMm: 760 } });\n    ctx.report("Updated diagram", { name: updated.name, kind: updated.kind, hints: updated.hints });`, '{ levels: true, kinds: ["view"] }'),
    topics: ["diagram", "set diagram", "diagram hints", "compact", "maxWidthMm", "paper fit", "riser", "one-line", "live diagram"],
  },
  {
    name: "documents.setDiagramLabel",
    summary: "Repositions a live diagram callout label (`textKey`) and/or customizes its leader `elbow` (with horizontal/vertical/45° snapping) and host-constrained `anchor` point (slides along the labeled pipe or equipment perimeter, in drawing mm). Pass `null` to reset back to automatic layout.",
    signature: "setDiagramLabel(ctx: ScriptContext, viewRef: string, textKey: string, spec: null | { dx?: number; dy?: number; leader?: boolean; elbow?: { x: number; y: number } | null; anchor?: { x: number; y: number } | null }): void",
    example: layout(`    const riser = documents.diagram(ctx, { name: "Water Riser", kind: "plumbing_riser", hints: { systemKinds: ["domestic_cold_water", "domestic_hot_water"] } });\n    documents.setDiagramLabel(ctx, riser, "pipe:cw-hdr:1#lbl#0", { dx: -14, dy: 8, elbow: { x: 42, y: 120 }, anchor: { x: 60, y: 112 } });`),
    topics: ["diagram", "diagram label", "textOffsets", "leader", "elbow", "anchor", "riser", "one-line", "callout"],
  },
  {
    name: "documents.oneLine",
    summary: "Creates a static (`diagram`) or live (`live`) one-line/riser diagram view; live mode forwards `compact`, `maxWidthMm`, `sheetIndex`, `sheetCount`, and `sheetNumbers` hints. Returns the view id.",
    signature: "oneLine(ctx: ScriptContext, spec: { name: string; diagram: { title?: string; roots: readonly OneLineNode[]; notes?: readonly string[] }; id?: string } | ({ name: string; live: string; hints?: DiagramHints; id?: string } & DiagramPaginationHints)): string",
    example: layout(`    const diagram = documents.oneLine(ctx, { name: "E-601 One-line", diagram: { roots: [{ id: "utility", kind: "utility", name: "Utility", children: [{ id: "msb", kind: "switchboard", name: "MSB", ratings: ["800A", "208Y/120V"], children: [{ id: "lp1", kind: "panelboard", name: "LP-1" }] }] }] } });\n    const sheet = documents.sheet(ctx, { number: "E-601", name: "One-line diagram" });\n    documents.place(ctx, sheet, diagram, { x: units.mm(300), y: units.mm(300) }, 1);`),
    topics: ["one-line", "single line", "riser diagram", "electrical diagram", "distribution diagram", "controls diagram", "multi-sheet"],
  },
  {
    name: "documents.detailLibrary",
    summary: "The 2D detail library: components (id, name, category, default size in mm, whether it stretches), hatch and line patterns, line styles and weights. Use a component id as the symbol of a detail item.",
    signature: "detailLibrary(ctx: ScriptContext): { components: readonly { id: string; name: string; category: string; widthMm: number; heightMm: number; linear: boolean }[]; hatchPatterns: readonly string[]; linePatterns: readonly string[]; lineStyles: readonly { id: string; name: string }[]; lineWeights: readonly string[] }",
    example: layout(`    const library = documents.detailLibrary(ctx);\n    ctx.label(\`\${library.components.length} detail components\`);\n${ROOF}`),
    topics: ["detail components", "detail library", "hatch patterns", "line styles", "symbols"],
  },
  {
    name: "documents.detailAssemblies",
    summary: "Lists registered 2D detail assemblies from active packs.",
    signature: "detailAssemblies(ctx: ScriptContext, filter?: DetailAssemblyFilterSpec): readonly DetailAssemblySummary[]",
    example: layout(`    const rows = documents.detailAssemblies(ctx, { discipline: "mechanical" });\n    ctx.label(\`\${rows.length} detail assemblies\`);\n${ROOF}`),
    topics: ["detail assemblies", "standard details", "smacna"],
  },
  {
    name: "documents.placeDetailAssembly",
    summary: "Expands a registered 2D detail assembly onto a detail view or sheet; returns item ids.",
    signature: "placeDetailAssembly(ctx: ScriptContext, ownerRef: string, assemblyId: string, opts?: PlaceDetailAssemblyOptions): readonly string[]",
    example: layout(`    const view = documents.detailView(ctx, { name: "Duct Takeoff Detail", scale: 12 });\n    const first = documents.detailAssemblies(ctx)[0];\n    if (first) documents.placeDetailAssembly(ctx, view, first.id, { origin: { x: units.mm(0), y: units.mm(0) } });`),
    topics: ["place detail assembly", "detail assembly", "standard detail"],
  },
  {
    name: "documents.sheetContentLibrary",
    summary: "Lists built-in and pack specification sheets, discipline legends, and detail assemblies.",
    signature: "sheetContentLibrary(ctx: ScriptContext, filter?: SheetContentLibraryFilter): readonly SheetContentLibrarySummary[]",
    example: layout(`    const items = documents.sheetContentLibrary(ctx, { discipline: "mechanical" });\n    ctx.label(\`\${items.length} library items\`);\n${ROOF}`),
    topics: ["content library", "spec sheet", "standard legend", "detail assembly"],
  },
  {
    name: "documents.formKinds",
    summary: "The form schedule kinds the model's add-ons offer (panel, switchboard, feeder, connection_types, equipment_connections, lighting_controls…) and whether each is the schedule of one element.",
    signature: "formKinds(ctx: ScriptContext): readonly { kind: string; boundToElement: boolean }[]",
    example: layout(`    ctx.label(documents.formKinds(ctx).map((f) => f.kind).join(", "));\n${ROOF}`),
    topics: ["form schedule", "panel schedule", "switchboard schedule", "feeder schedule", "lighting controls schedule"],
  },
  {
    name: "documents.formSchedule",
    summary: "A form schedule view (panel, switchboard, feeder, lighting_controls, pipe_insulation, gas_equipment, gas_connections…) with the add-on's built-in form, filled live from the model; pass `element` or `elementId` (an element id string or `{ id }` handle) for bound schedules, optional `rules` (a load read's rules.id) for code demand factors, and optional `graphics` (`SheetTableGraphics`) for border, dividers, headerFill, zebraStripe, and titleAlign. Returns its id; put it on a sheet with documents.place. Leave name off and a schedule of one element is named for that element.",
    signature: "formSchedule(ctx: ScriptContext, spec: FormScheduleSpec): string",
    example: layout(`${PANEL}\n    const panel = ctx.model.ofKind("part").find((p) => p.mark === "LP-1");\n    if (!panel) throw new Error("No LP-1");\n    const loads = ctx.read<{ rules: { id: string } }>("electrical.loads", { panel: "LP-1", nec_edition: "2023" });\n    const schedule = documents.formSchedule(ctx, { kind: "panel", name: "Panel LP-1 schedule", element: panel.id, rules: loads.rules.id, graphics: { headerFill: "light", zebraStripe: true } });\n    const controls = documents.formSchedule(ctx, { kind: "lighting_controls", name: "Lighting controls schedule", graphics: { headerFill: "light" } });\n    const sheet = documents.sheet(ctx, { number: "E-601", name: "Panel & control schedules" });\n    documents.place(ctx, sheet, schedule, { x: units.mm(250), y: units.mm(350) });\n    documents.place(ctx, sheet, controls, { x: units.mm(620), y: units.mm(350) });`, '{ levels: true, kinds: ["part"] }'),
    topics: ["panel schedule", "form schedule", "switchboard schedule", "lighting controls schedule", "controls schedule", "pipe insulation schedule", "insulation schedule", "schedule a panel", "table graphics"],
  },
  {
    name: "documents.detailView",
    summary: "Creates a 2D CAD drafting detail view (default scale 16 = 3/4\" = 1'-0\"). Alias for `drafting.view`. Returns the view's id.",
    signature: "detailView(ctx: ScriptContext, spec: DetailViewSpec): string",
    example: layout(`    const detail = documents.detailView(ctx, { name: "M-501 Mechanical Details", scale: 16, discipline: "mechanical" });\n    drafting.rect(ctx, { view: detail, at: { x: units.in(0), y: units.in(0) }, width: units.in(36), height: units.in(18), lineStyle: "wide" });\n    drafting.fitCrop(ctx, detail);`),
    topics: ["detail view", "drafting view", "mechanical detail", "2d detail", "section detail"],
  },
  {
    name: "documents.profileView",
    summary: "Creates a station-elevation profile view with differential horizontal and vertical scales (e.g. `horizontalScale: 600, verticalScale: 60` for `1\" = 50' H, 1\" = 5' V`), ground/HGL series, multi-invert structure shafts, sloped pipe runs, projected crossing ellipses, and bottom data bands. Returns the view's id.",
    signature: "profileView(ctx: ScriptContext, spec: ProfileViewInputSpec): string",
    example: layout(`    const prof = documents.profileView(ctx, { name: "Storm Line A Profile", discipline: "civil", horizontalScale: 600, verticalScale: 60, startStation: units.ft(0), endStation: units.ft(100), minElevation: units.ft(90), maxElevation: units.ft(104), series: [{ id: "fg", label: "PROPOSED GRADE", style: "solid", points: [{ station: units.ft(0), elevation: units.ft(100) }, { station: units.ft(100), elevation: units.ft(99) }] }], runs: [{ id: "st-1", label: "15\\" RCP", startStation: units.ft(10), startInvert: units.ft(95.6), endStation: units.ft(90), endInvert: units.ft(94.8), diameter: units.in(15), slopeLabel: "1.00%" }] });\n    const sh = documents.sheet(ctx, { number: "C-301", name: "Storm Sewer Profile", discipline: "civil" });\n    documents.place(ctx, sh, prof, { x: units.mm(360), y: units.mm(280) });`),
    topics: ["profile view", "storm profile", "utility profile", "hgl", "station", "elevation", "vertical exaggeration", "crossing", "civil"],
  },
  {
    name: "drafting.view",
    summary: "Creates a 2D CAD drafting detail view (default scale 16 = 3/4\" = 1'-0\"). Returns the view's id.",
    signature: "view(ctx: ScriptContext, spec: DetailViewSpec): string",
    example: layout(`    const detail = drafting.view(ctx, { name: "Roof Curb Detail", scale: 16, discipline: "mechanical" });\n    drafting.rect(ctx, { view: detail, at: { x: units.in(0), y: units.in(0) }, width: units.in(48), height: units.in(24), lineStyle: "wide" });`),
    topics: ["drafting", "detail view", "create detail", "cad view", "scale"],
  },
  {
    name: "drafting.fitCrop",
    summary: "Fits a drafting view's crop box tightly around every drawn item, note, leader, and dimension with a clean paper margin (default 0.35 in).",
    signature: "fitCrop(ctx: ScriptContext, view: string, opts?: { margin?: Measure; modelMargin?: Measure }): { readonly min: { readonly x: number; readonly y: number }; readonly max: { readonly x: number; readonly y: number }; readonly itemCount: number }",
    example: layout(`    const detail = drafting.view(ctx, { name: "Curb Detail", scale: 16 });\n    drafting.rect(ctx, { view: detail, at: { x: units.in(0), y: units.in(0) }, width: units.in(48), height: units.in(24), lineStyle: "wide" });\n    drafting.fitCrop(ctx, detail, { margin: units.in(0.4) });`),
    topics: ["fit crop", "crop box", "detail bounds", "drafting crop"],
  },
  {
    name: "drafting.line",
    summary: "Draws a 2D detail line between two typed points with optional CAD line style, weight, pattern, category, and detail group.",
    signature: "line(ctx: ScriptContext, spec: DraftStyleSpec & { view: string; from: PlanPoint; to: PlanPoint; id?: string }): string",
    example: layout(`    const detail = drafting.view(ctx, { name: "Line Sample", scale: 16 });\n    drafting.line(ctx, { view: detail, from: { x: units.in(0), y: units.in(0) }, to: { x: units.in(48), y: units.in(0) }, lineStyle: "wide" });`),
    topics: ["detail line", "line", "cad line", "drafting line", "centerline", "hidden line"],
  },
  {
    name: "drafting.rect",
    summary: "Draws a rectangle as four joined detail lines; accepts `{ at, width, height }` or `{ corner, opposite }`.",
    signature: "rect(ctx: ScriptContext, spec: DraftStyleSpec & DraftRectGeometry & { view: string; id?: string }): string[]",
    example: layout(`    const detail = drafting.view(ctx, { name: "RTU Profile", scale: 16 });\n    drafting.rect(ctx, { view: detail, at: { x: units.in(0), y: units.in(14) }, width: units.in(60), height: units.in(34), lineStyle: "wide" });`),
    topics: ["rectangle", "box", "detail rect", "drafting rectangle", "clearance box"],
  },
  {
    name: "drafting.chain",
    summary: "Draws a joined chain of detail lines through `points` (pass `closed: true` to close the loop).",
    signature: "chain(ctx: ScriptContext, spec: DraftStyleSpec & { view: string; points: readonly PlanPoint[]; closed?: boolean; id?: string }): string[]",
    example: layout(`    const detail = drafting.view(ctx, { name: "Flashing Profile", scale: 16 });\n    drafting.chain(ctx, { view: detail, points: [{ x: units.in(0), y: units.in(0) }, { x: units.in(0), y: units.in(14) }, { x: units.in(8), y: units.in(14) }], lineStyle: "medium" });`),
    topics: ["chain", "polyline", "duct outline", "profile", "flashing"],
  },
  {
    name: "drafting.polygon",
    summary: "Draws a regular inscribed or circumscribed N-sided polygon as joined detail lines.",
    signature: "polygon(ctx: ScriptContext, spec: DraftStyleSpec & { view: string; center: PlanPoint; radius: Measure; sides: number; inscribed?: boolean; rotationDeg?: number; id?: string }): string[]",
    example: layout(`    const detail = drafting.view(ctx, { name: "Hex Nut", scale: 4 });\n    drafting.polygon(ctx, { view: detail, center: { x: units.in(0), y: units.in(0) }, radius: units.in(2), sides: 6, lineStyle: "medium" });`),
    topics: ["polygon", "hexagon", "regular polygon", "drafting shape"],
  },
  {
    name: "drafting.arc",
    summary: "Draws a center-start-end circular detail arc.",
    signature: "arc(ctx: ScriptContext, spec: DraftStyleSpec & { view: string; center: PlanPoint; start: PlanPoint; end: PlanPoint; clockwise?: boolean; id?: string }): string",
    example: layout(`    const detail = drafting.view(ctx, { name: "Elbow Arc", scale: 16 });\n    drafting.arc(ctx, { view: detail, center: { x: units.in(0), y: units.in(0) }, start: { x: units.in(12), y: units.in(0) }, end: { x: units.in(0), y: units.in(12) }, lineStyle: "wide" });`),
    topics: ["arc", "curve", "duct elbow", "detail arc"],
  },
  {
    name: "drafting.arcRadius",
    summary: "Draws a start-end-radius circular detail arc bulging toward `toward`.",
    signature: "arcRadius(ctx: ScriptContext, spec: DraftStyleSpec & { view: string; start: PlanPoint; end: PlanPoint; radius: Measure; toward: PlanPoint; id?: string }): string",
    example: layout(`    const detail = drafting.view(ctx, { name: "Radius Arc", scale: 16 });\n    drafting.arcRadius(ctx, { view: detail, start: { x: units.in(0), y: units.in(0) }, end: { x: units.in(12), y: units.in(12) }, radius: units.in(12), toward: { x: units.in(0), y: units.in(12) } });`),
    topics: ["arc", "start end radius", "curve", "detail arc"],
  },
  {
    name: "drafting.arcTangent",
    summary: "Draws a circular arc tangent to `from -> start` ending at `end`.",
    signature: "arcTangent(ctx: ScriptContext, spec: DraftStyleSpec & { view: string; start: PlanPoint; from: PlanPoint; end: PlanPoint; id?: string }): string",
    example: layout(`    const detail = drafting.view(ctx, { name: "Tangent Arc", scale: 16 });\n    drafting.arcTangent(ctx, { view: detail, from: { x: units.in(-12), y: units.in(0) }, start: { x: units.in(0), y: units.in(0) }, end: { x: units.in(10), y: units.in(10) } });`),
    topics: ["tangent arc", "smooth transition", "arc", "curve"],
  },
  {
    name: "drafting.circle",
    summary: "Draws a 2D detail circle from `center` and `radius`.",
    signature: "circle(ctx: ScriptContext, spec: DraftStyleSpec & { view: string; center: PlanPoint; radius: Measure; id?: string }): string",
    example: layout(`    const detail = drafting.view(ctx, { name: "Round Duct", scale: 16 });\n    drafting.circle(ctx, { view: detail, center: { x: units.in(0), y: units.in(0) }, radius: units.in(6), lineStyle: "wide" });`),
    topics: ["circle", "round duct", "pipe section", "detail circle"],
  },
  {
    name: "drafting.spline",
    summary: "Draws a smooth Catmull-Rom detail spline through three or more points.",
    signature: "spline(ctx: ScriptContext, spec: DraftStyleSpec & { view: string; points: readonly PlanPoint[]; closed?: boolean; id?: string }): string",
    example: layout(`    const detail = drafting.view(ctx, { name: "Flex Path", scale: 16 });\n    drafting.spline(ctx, { view: detail, points: [{ x: units.in(0), y: units.in(0) }, { x: units.in(12), y: units.in(6) }, { x: units.in(24), y: units.in(2) }] });`),
    topics: ["spline", "freeform curve", "flex duct", "detail curve"],
  },
  {
    name: "drafting.region",
    summary: "Draws a CAD hatched/filled or opaque white masking region (`points` or `rect` shorthand), supporting all CAD hatch patterns and `tone: \"ink\" | \"halftone\" | \"screened\"`. A solid fill (`hatch: \"solid\"`) takes `grey`, 0 black to 1 white (default 0.8, light grey): `grey: 0` is a solid black fill (a cover sheet band, a poché), `0.5` a mid grey; `boundary: false` drops the outline.",
    signature: "region(ctx: ScriptContext, spec: DraftStyleSpec & { view: string; points?: readonly PlanPoint[]; rect?: DraftRectGeometry; hatch?: HatchPattern; tone?: RegionTone; grey?: number; masking?: boolean; boundary?: boolean; spacing?: Measure; id?: string }): string",
    example: layout(`    const detail = drafting.view(ctx, { name: "Roof Deck", scale: 16 });\n    drafting.region(ctx, { view: detail, rect: { at: { x: units.in(0), y: units.in(0) }, width: units.in(48), height: units.in(6) }, hatch: "metal_deck", tone: "halftone" });`),
    topics: ["filled region", "hatch", "masking region", "halftone", "screened", "concrete", "insulation", "metal deck", "solid fill", "black fill", "solid black", "grey fill", "shade", "poche"],
  },
  {
    name: "drafting.component",
    summary: "Places a 2D detail component from the kernel or active discipline packs (`mechanical.hooded_louver`, `mechanical.volume_damper`, `structural.bearing_pad`, `structural.weld_symbol`, `structural.embed_plate`, `structural.rebar_hook`, `break_line`, `flow_arrow`, …). Parametric components take `options` (bar size, stud count, weld side, wall thickness) listed by `drafting.catalog(ctx)`; a length option takes a Measure, and an option the component doesn't take is refused in words.",
    signature: "component(ctx: ScriptContext, spec: DraftStyleSpec & { view: string; symbol: string; at: PlanPoint; width?: Measure; height?: Measure; rotationDeg?: number; mirror?: boolean; options?: Readonly<Record<string, string | number | boolean | Measure>>; id?: string }): string",
    example: layout(`    const detail = drafting.view(ctx, { name: "Ledge Bearing", scale: 8 });\n    drafting.component(ctx, { view: detail, symbol: "structural.bearing_pad", at: { x: units.in(0), y: units.in(0) }, width: units.in(4.5), height: units.in(0.5), options: { pad: "random_fiber" } });\n    drafting.component(ctx, { view: detail, symbol: "structural.rebar_hook", at: { x: units.in(0), y: units.in(4) }, width: units.in(18), options: { bar: "#5", hook: "180" } });\n    drafting.component(ctx, { view: detail, symbol: "structural.weld_symbol", at: { x: units.in(6), y: units.in(8) }, width: units.in(8), height: units.in(4), options: { size: "1/4", length: "3", fieldWeld: true } });\n    drafting.component(ctx, { view: detail, symbol: "structural.hss_section", at: { x: units.in(24), y: units.in(0) }, width: units.in(6), height: units.in(6), options: { wall: units.in(0.375) } });`),
    topics: [
      "detail component",
      "symbol",
      "louver",
      "diffuser",
      "exhaust fan",
      "damper",
      "roof curb",
      "flow arrow",
      "component options",
      "structural detail",
      "precast connection",
      "rebar",
      "rebar hook",
      "standard hook",
      "prestressing strand",
      "bearing pad",
      "embed plate",
      "headed stud",
      "weld symbol",
      "fillet weld",
      "double tee flange connector",
      "anchor rod",
      "base plate",
      "grout pad",
      "sealant backer rod",
      "hss section",
    ],
  },
  {
    name: "drafting.repeat",
    summary: "Repeats a 2D detail component evenly along `from -> to` (studs, decking, hangers, masonry courses).",
    signature: "repeat(ctx: ScriptContext, spec: DraftStyleSpec & { view: string; symbol: string; from: PlanPoint; to: PlanPoint; spacing?: Measure; width?: Measure; height?: Measure; id?: string }): string",
    example: layout(`    const detail = drafting.view(ctx, { name: "Bolts", scale: 8 });\n    drafting.repeat(ctx, { view: detail, symbol: "concrete_anchor", from: { x: units.in(0), y: units.in(0) }, to: { x: units.in(36), y: units.in(0) }, spacing: units.in(12) });`),
    topics: ["repeating detail", "repeat", "array symbol", "anchor bolts", "decking"],
  },
  {
    name: "drafting.batt",
    summary: "Draws a standard CAD batt insulation zig-zag strip of `thickness` between `from` and `to`.",
    signature: "batt(ctx: ScriptContext, spec: DraftStyleSpec & { view: string; from: PlanPoint; to: PlanPoint; thickness: Measure; id?: string }): string",
    example: layout(`    const detail = drafting.view(ctx, { name: "Wall Cavity", scale: 16 });\n    drafting.batt(ctx, { view: detail, from: { x: units.in(0), y: units.in(0) }, to: { x: units.in(0), y: units.in(48) }, thickness: units.in(6) });`),
    topics: ["batt insulation", "insulation", "wall cavity", "thermal"],
  },
  {
    name: "drafting.breakLine",
    summary: "Places an architectural/mechanical zig-zag break line along `from -> to`, with an optional masking strip on the cut-off side.",
    signature: "breakLine(ctx: ScriptContext, spec: DraftStyleSpec & { view: string; from: PlanPoint; to: PlanPoint; maskSide?: \"left\" | \"right\" | \"none\"; maskDepth?: Measure; id?: string }): { readonly breakLineId: string; readonly maskId?: string }",
    example: layout(`    const detail = drafting.view(ctx, { name: "Wall Cut", scale: 16 });\n    drafting.breakLine(ctx, { view: detail, from: { x: units.in(0), y: units.in(0) }, to: { x: units.in(0), y: units.in(24) }, maskSide: "left" });`),
    topics: ["break line", "cut line", "masking break", "wall break", "duct break"],
  },
  {
    name: "drafting.note",
    summary: "Places a CAD rich-text note (`create_text_note`) on a view or sheet with word wrap, opaque paper-white background mask (on by default when supported), and auto-elbowed horizontal-shoulder leaders with filled NCS arrowheads. `at` is the note box's top-left: view coordinates in a view; on a sheet, paper mm from the sheet's top-left corner (y down).",
    signature: "note(ctx: ScriptContext, spec: DraftNoteSpec): string",
    example: layout(`    const detail = drafting.view(ctx, { name: "Note Example", scale: 16 });\n    drafting.rect(ctx, { view: detail, at: { x: units.in(0), y: units.in(0) }, width: units.in(36), height: units.in(20), lineStyle: "wide" });\n    drafting.note(ctx, { view: detail, at: { x: units.in(48), y: units.in(18) }, text: "14\\" INSULATED ROOF CURB\\nW/ CANT STRIP & FLASHING", leaders: [{ to: { x: units.in(36), y: units.in(14) } }] });`),
    topics: ["note", "sheet note", "add sheet note", "add a note to a sheet", "general notes", "callout", "leader", "text note", "mask", "arrow", "annotation"],
  },
  {
    name: "drafting.editNote",
    summary:
      "Changes or patches a text note (`edit_text_note`) on a view or sheet: either full `text`/`paragraphs`, OR targeted `replace: [{ old, new, all? }]`, `append`, `insertAt`, `removeParagraphs` (preserving bold/italic/size/list formatting without resending the whole note). Reads the content fingerprint automatically; refuses on concurrent conflict. A raw edit_text_note command takes the fingerprint, never the note's text.",
    signature: "editNote(ctx: ScriptContext, spec: DraftEditNoteSpec): void",
    example: layout(`    const detail = drafting.view(ctx, { name: "Edit Note Example", scale: 16 });\n    const n = drafting.note(ctx, { view: detail, at: { x: units.in(0), y: units.in(0) }, text: "SEAL JOINTS\\nTEST TO 1 IN. WG" });\n    drafting.editNote(ctx, { note: n, replace: [{ old: "1 IN. WG", new: "2 IN. WG" }], append: "VERIFY WITH TAB REPORT" });`),
    topics: ["edit note", "patch note", "replace text", "edit note text", "change note", "reword note", "text note", "fingerprint", "expectedContent", "edit_text_note", "annotation"],
  },
  {
    name: "drafting.calloutStack",
    summary: "Places a vertically aligned left or right margin column of callout notes auto-spaced by exact wrapped line height (zero text overlaps) with horizontal-shoulder leaders to each target.",
    signature: "calloutStack(ctx: ScriptContext, spec: DraftCalloutStackSpec): string[]",
    example: layout(`    const detail = drafting.view(ctx, { name: "RTU Detail", scale: 16 });\n    drafting.rect(ctx, { view: detail, at: { x: units.in(0), y: units.in(0) }, width: units.in(48), height: units.in(30), lineStyle: "wide" });\n    drafting.calloutStack(ctx, { view: detail, side: "right", x: units.in(58), topY: units.in(28), notes: [{ text: "ROOFTOP UNIT (RTU-1)", to: { x: units.in(48), y: units.in(24) } }, { text: "14\\" INSULATED ROOF CURB", to: { x: units.in(48), y: units.in(8) } }] });`),
    topics: ["callout stack", "aligned callouts", "leader column", "detail notes", "no overlap", "clean detail"],
  },
  {
    name: "drafting.detailTitle",
    summary: "Draws an NCS-standard detail subtitle heading (bold title + heavy underline rule + optional scale/subtitle) inside a drafting view.",
    signature: "detailTitle(ctx: ScriptContext, spec: { view: string; at: PlanPoint; title: string; subtitle?: string; width?: Measure; ruleLength?: Measure; textHeight?: Measure; underline?: boolean; id?: string }): { readonly titleId: string; readonly ruleId?: string; readonly subtitleId?: string }",
    example: layout(`    const detail = drafting.view(ctx, { name: "Mechanical Details", scale: 16 });\n    drafting.detailTitle(ctx, { view: detail, at: { x: units.in(0), y: units.in(48) }, title: "DETAIL 1: RTU ON 14\\" INSULATED ROOF CURB", subtitle: "SCALE: 3/4\\" = 1'-0\\"" });`),
    topics: ["detail title", "heading", "underline", "subtitle", "detail header"],
  },
  {
    name: "drafting.dimension",
    summary: "Draws a CAD dimension in a view (two-point `from`/`to`, or `points`) with typed paper offset, prefix, suffix, text override, and style. Three or more `points` (at most 50) draw one continuous chain, a dimension between each neighbouring pair; `chain: \"baseline\"` measures each from the first instead. `refs` (one per point) make the points follow elements, e.g. each grid line's end.",
    signature: "dimension(ctx: ScriptContext, spec: { view: string; from?: PlanPoint; to?: PlanPoint; points?: readonly PlanPoint[]; chain?: \"continuous\" | \"baseline\"; offset?: Measure; kind?: \"linear\" | \"aligned\"; direction?: \"horizontal\" | \"vertical\"; prefix?: string; suffix?: string; textOverride?: string; refs?: unknown; style?: unknown; id?: string }): string",
    example: layout(`    const detail = drafting.view(ctx, { name: "Clearance Detail", scale: 16 });\n    drafting.rect(ctx, { view: detail, at: { x: units.in(0), y: units.in(0) }, width: units.in(48), height: units.in(14), lineStyle: "wide" });\n    drafting.dimension(ctx, { view: detail, from: { x: units.in(0), y: units.in(0) }, to: { x: units.in(0), y: units.in(14) }, offset: units.in(0.4), suffix: " MIN." });`),
    topics: ["dimension", "detail dimension", "chain dimension", "clearance dimension", "linear dimension", "continuous dimension", "baseline dimension", "dimension string", "multi-point dimension"],
  },
  {
    name: "drafting.modify",
    summary: "Runs any CAD Modify operation (move, copy, rotate, scale, mirror, arrays, align, offset, trim/extend, split, fillet, chamfer, pin, match_type, delete) on drafted items.",
    signature: "modify(ctx: ScriptContext, spec: { view: string; items: readonly string[]; op: DraftModifyOp }): void",
    example: layout(`    const detail = drafting.view(ctx, { name: "Chamfered Curb", scale: 16 });\n    const l1 = drafting.line(ctx, { view: detail, from: { x: units.in(0), y: units.in(0) }, to: { x: units.in(24), y: units.in(0) } });\n    const l2 = drafting.line(ctx, { view: detail, from: { x: units.in(24), y: units.in(0) }, to: { x: units.in(24), y: units.in(24) } });\n    drafting.modify(ctx, { view: detail, items: [l1, l2], op: { op: "fillet", radius: units.in(4) } });`),
    topics: ["modify", "trim", "extend", "offset", "fillet", "chamfer", "mirror", "array", "split", "align"],
  },
  {
    name: "drafting.group",
    summary: "Assigns drafted items to a named detail group so they select, move, and copy together.",
    signature: "group(ctx: ScriptContext, spec: { view: string; items: readonly string[]; group: string }): void",
    example: layout(`    const detail = drafting.view(ctx, { name: "Grouped Detail", scale: 16 });\n    const box = drafting.rect(ctx, { view: detail, at: { x: units.in(0), y: units.in(0) }, width: units.in(12), height: units.in(12) });\n    drafting.group(ctx, { view: detail, items: box, group: "curb-assembly" });`),
    topics: ["detail group", "group", "group items"],
  },
  {
    name: "drafting.catalog",
    summary: "Lists all available 2D detail components (kernel + active discipline packs, with each parametric component's options), hatch patterns, region tones, line styles, line patterns, line weights, and leader arrows.",
    signature: "catalog(ctx: ScriptContext): { readonly components: readonly { readonly id: string; readonly name: string; readonly category: string; readonly widthIn: number; readonly heightIn: number; readonly linear: boolean; readonly options?: readonly { readonly name: string; readonly label: string; readonly kind: \"choice\" | \"count\" | \"length\" | \"flag\" | \"text\"; readonly values?: readonly string[]; readonly min?: number; readonly max?: number; readonly minIn?: number; readonly maxIn?: number; readonly maxLength?: number; readonly default: string | number | boolean; readonly help?: string }[] }[]; readonly hatchPatterns: readonly HatchPattern[]; readonly regionTones: readonly RegionTone[]; readonly lineStyles: readonly { readonly id: DetailLineStyleId; readonly name: string }[]; readonly linePatterns: readonly LinePattern2D[]; readonly lineWeights: readonly LineWeight2D[]; readonly leaderArrows: readonly NoteLeaderArrow[] }",
    example: layout(`    const cat = drafting.catalog(ctx);\n    ctx.report("Drafting catalog", { components: cat.components.length, hatches: cat.hatchPatterns.length });`),
    topics: ["drafting catalog", "detail components", "hatch patterns", "line styles", "symbols", "mechanical symbols", "structural symbols", "component options"],
  },
  {
    name: "drafting.check",
    summary: "Audits a drafting view for CAD legibility & print quality: text-vs-text overlaps, unmasked text crossing linework, items clipped outside crop, and orphaned dimensions.",
    signature: "check(ctx: ScriptContext, view: string): DetailAudit",
    example: layout(`    const detail = drafting.view(ctx, { name: "QA Detail", scale: 16 });\n    drafting.rect(ctx, { view: detail, at: { x: units.in(0), y: units.in(0) }, width: units.in(36), height: units.in(18), lineStyle: "wide" });\n    drafting.calloutStack(ctx, { view: detail, side: "right", x: units.in(44), topY: units.in(16), notes: [{ text: "ROOF CURB", to: { x: units.in(36), y: units.in(10) } }] });\n    drafting.fitCrop(ctx, detail);\n    const qa = drafting.check(ctx, detail);\n    ctx.report("Detail QA", qa);`),
    topics: ["detail audit", "check detail", "overlap", "text collision", "legibility", "qa", "crop check"],
  },
  {
    name: "plumbing.drainEave",
    summary: "Preview a rectangular gutter and a straight gravity downpipe on one native roof eave. Give zero-based facetIndex and edgeIndex (outer roof outline), an outlet point on the level low edge, gutter width, depth and wall thickness, and pipe nominal diameter and material. The pipe hangs half the gutter width outside the edge. Choose a free upward-facing storm inlet or matching storm pipe end directly below it with { kind: 'connect', elementId, port }, or { kind: 'open', drop } for an intentionally open end. Returns and reports the gutter, typed outlet, all downpipe pieces and termination. Read levels and selected elements, including load_point for connections. No hydraulic sizing. See eave-drain for a connected example.",
    signature: "drainEave(ctx: ScriptContext, spec: EaveDrainSpec): EaveDrainResult",
    example: layout(`    ctx.note({ publicNote: "Show one shed eave with an intentionally open downpipe." });
    const mm = units.mm;
    const point = (x: number, y: number) => ({ x: mm(x), y: mm(y) });
    const roof = building.roof(ctx, { level: "L1", form: "shed", slopeRise: 0.2, slopeDirectionDeg: 90, baseOffset: mm(3000), points: [point(0, 0), point(5000, 0), point(5000, 3000), point(0, 3000)] });
    plumbing.drainEave(ctx, {
      id: "south", roof, facetIndex: 0, edgeIndex: 0, outlet: point(2000, 0),
      gutter: { width: mm(180), depth: mm(120), thickness: mm(2) },
      pipe: { nominal: mm(76.2), material: "pvc" }, systemId: "roof-storm",
      termination: { kind: "open", drop: mm(2500) },
    });`, '{ levels: true, kinds: ["architecture.roof", "part", "part_type", "mep_system", "run_segment", "load_point"] }'),
    topics: ["gutter", "downpipe", "downspout", "eave", "roof gutter", "rain gutter", "roof drainage", "drain roof edge", "storm outlet", "open termination"],
  },
  {
    name: "plumbing.setSystemDesign",
    summary: "Configures design inputs on a pipe system via `set_system_design`: fuel gas (inlet pressure, allowable drop, `longest_length` vs `branch_length`, natural gas/propane, heating value), domestic water (static pressure, WS-1 `flowTest` curve, demand curve, fixed losses), DHWR (`dhwr` loop settings), storm (`rainfallInPerHr`), and drainage slopes/rules.",
    signature: "setSystemDesign(ctx: ScriptContext, systemRef: string, spec: PlumbingSystemDesignSpec): { readonly systemId: string }",
    example: route(`    routes.along(ctx, { level: "L1", domain: "pipe", size: routes.pipe(units.in(1.25), "black_steel"), system: { id: "gas-1", kind: "natural_gas", name: "Fuel Gas" }, height: units.ft(10), points: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(40), y: units.ft(0) }] });\n    plumbing.setSystemDesign(ctx, "gas-1", { fuel: "natural_gas", inletPressurePsi: 2, allowableDropPsi: 1, gasSizing: "longest_length", heatingValueBtuPerCf: 1000 });`),
    topics: ["plumbing", "system design", "fuel gas", "gas pressure", "inlet pressure", "flow test", "dhwr", "demand curve", "storm", "rainfall", "drainage"],
  },
  {
    name: "plumbing.sizeSystem",
    summary: "Runs `plumbing.gas_system` (for fuel gas) or `plumbing.size_system` (for water, sanitary, vent, storm, DHWR), optionally applies `set_pipe_sizes` (`apply: true`, `allowSmaller`), and returns structured before/after pipe size changes and findings. Name the code with `plumbingEdition` / `fuelGasEdition` (`plumbing_edition` / `fuel_gas_edition`, the names a refusal gives, work too) or `state`. Sanitary: a drain laid at a nominal slope (1/8, 1/4 in per ft) is read at that slope's column of Table 710.1(1); no drain is proposed smaller than 3 in. below a water closet, whether a drawn fixture or a typical load point whose `building.loadTemplate` has one, nor smaller than the waste connection a typical load point writes (`sizes.w`); a pipe nothing drains through is left as drawn. Vent: each proposal says what it is sized as (`ventKind`): a stack vent or vent stack (906.1, Table 906.1 on the DFU at the stack's base, the same number `plumbing.manageStack` lists, and the developed length from the vent connection to the open air), a vent header where stack vents join to one terminal (904.5: the sum of the stacks' DFU, the length from the base of the most distant stack), or an individual, branch or relief vent (906.2); `dfu`, `developedLengthFt` and `stacks` say what it was sized on, and no size below 906.1 / 906.2 is offered (a stack is read at the larger of its drawn and required size). See the `typical-bath-group-stack` and `vent-header-stacks` examples.",
    signature: "sizeSystem(ctx: ScriptContext, spec: PlumbingSizeSystemSpec): PlumbingSizeSystemResult",
    example: route(`    const range = equipment.place(ctx, { level: "L1", type: "builtin:plumbing-gas-range@1", at: { x: units.ft(15), y: units.ft(4) }, mark: "GR-1" });\n    const main = routes.along(ctx, { level: "L1", domain: "pipe", size: routes.pipe(units.in(1), "black_steel"), system: { id: "gas-1", kind: "natural_gas", name: "Fuel Gas" }, height: units.ft(9), points: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(30), y: units.ft(0) }] });\n    routes.connectInto(ctx, { from: [{ elementId: range.id, port: "g" }], into: main.segment(1) });\n    plumbing.setSystemDesign(ctx, "gas-1", { fuel: "natural_gas", inletPressureInWc: 7, allowableDropInWc: 0.5, gasSizing: "longest_length" });\n    const sized = plumbing.sizeSystem(ctx, { system: "gas-1", apply: true, fuelGasEdition: "2021" });\n    if (!sized.ok) throw new Error(sized.reason ?? "Gas sizing failed.");\n    ctx.report("Gas sizing", { applied: sized.applied, changes: sized.changes.length });`, '{ levels: true, calc: ["plumbing.gas_system"] }'),
    topics: ["fixture units", "plumbing", "size pipes", "pipe sizing", "gas sizing", "water sizing", "drain sizing", "sanitary sizing", "soil stack", "water closet minimum", "typical load point", "plumbing_edition", "set_pipe_sizes", "ifgc", "ipc", "vent sizing", "stack vent", "vent stack", "vent header", "904.5", "906.1", "906.2", "relief vent"],
  },
  {
    name: "plumbing.placeAccessory",
    summary: "Places a typed inline plumbing/gas accessory on a straight pipe segment (`place_run_accessory` for gas regulators with outlet/drop/vent params, shutoff/ball/gate/check/balancing valves, cleanouts, drip legs, P-traps; or inline `insertPartOnRun` for backflow devices `rpz`/`dcva`/`pvb`) using typed length units for `at` or `fromEnd`.",
    signature: "placeAccessory(ctx: ScriptContext, spec: PlacePlumbingAccessorySpec): PlacePlumbingAccessoryResult",
    example: route(`    const main = routes.along(ctx, { level: "L1", domain: "pipe", size: routes.pipe(units.in(1.25), "black_steel"), system: { id: "gas-1", kind: "natural_gas", name: "Fuel Gas" }, height: units.ft(10), points: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(30), y: units.ft(0) }] });\n    plumbing.placeAccessory(ctx, { segment: main.segment(1), at: units.ft(15), kind: "gas_regulator", regulator: { role: "line", outletInWc: 7, dropInWc: 0.5, vent: "vent_limiter" } });\n    plumbing.placeAccessory(ctx, { segment: main.segment(1), at: units.ft(5), kind: "gas_shutoff" });`),
    topics: ["plumbing", "accessory", "gas regulator", "regulator", "shutoff valve", "ball valve", "check valve", "balancing valve", "drip leg", "cleanout", "backflow", "rpz", "dcva", "pvb"],
  },
  {
    name: "plumbing.proposeCleanouts",
    summary: "Proposes the cleanouts the project's code asks for on sanitary and grease waste drains, and inserts them in line when `apply: true`. It proposes exactly what the `cleanout-required-missing` check flags, from the same rule: spacing (IPC 708.1.1), each change of direction over 45° (708.1.4, where the cleanout at the first change serves the changes in the next 40 ft), and the building drain/sewer junction (708.1.3). It adds the base of a stack (IPC 2015 708.3.4) or a drain's upper end (UPC 707.4) only when `plumbing.getCodeRules(ctx).cleanouts` asks for them. Those spots follow `codeBasis`, and the VPC 2021 asks for neither. Cleanout equivalents count (708.1.6): a water closet's integral trap, and a removable P-trap (a lavatory or sink) for drain piping up to one size larger than the trap (708.1.5 Exception 1). Neither counts at the sewer junction. Confirm removal without disturbing concealed piping on each fixture using `plumbing_gas.cleanout_access` (integral_trap or removable_trap) and verify `plumbing_gas.cleanout_first_turn_mm` along its horizontal drain. Without both, the first change needs a cleanout. The 40 ft grouping begins at that change. Condensate and storm drains are left out, with a note. `passes` is true only when nothing required is unserved. Include `service_catalog` in reads.kinds so the project's code rules are read.",
    signature: "proposeCleanouts(ctx: ScriptContext, spec?: ProposeCleanoutsSpec): ProposeCleanoutsResult",
    example: route(`    routes.along(ctx, { level: "L1", domain: "pipe", size: routes.pipe(units.in(4), "pvc"), system: { id: "san-1", kind: "sanitary", name: "Sanitary" }, height: units.ft(-2), slope: { rise: units.in(0.125), per: units.ft(1) }, flow: "with_points", points: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(120), y: units.ft(0) }] });\n    const res = plumbing.proposeCleanouts(ctx, { system: "san-1", spacing: units.ft(100), apply: true });\n    ctx.report("Cleanouts", { summary: res.summary, placed: res.placedIds.length });`, '{ levels: true, kinds: ["service_catalog"] }'),
    topics: ["plumbing", "cleanouts", "cleanout spacing", "drainage", "dwv", "ipc 708", "propose cleanouts", "cleanout equivalent", "708.1.6", "708.1.4", "708.1.3", "removable trap", "water closet", "base of stack", "vpc", "virginia"],
  },
  {
    name: "plumbing.moveStack",
    summary: "Moves a whole sanitary, vent, storm or condensate stack in plan in one undo step, without a delete and re-lay. `stack` is any one of its pipes, a takeoff or stub on it, the route that drew it, or a named stack's id, number or name. The vertical pipe on every level, the vent above it, every takeoff and open stub move together. The lateral from its foot keeps its slope, its wye slides along the sloped building drain and follows the drain's fall, and the vertical piece at the foot takes up the change in height. A lateral of more than one leg (north off its wye, then east, then up into the stack) takes up the move in its legs instead: the leg that runs the way the stack moves stretches or shrinks on its own slope (for a diagonal move, the first two legs that run different ways), the other legs move square to themselves, and the wye stays; only when every leg runs one way does the wye slide for the rest. A move that would shrink a leg shorter than its fittings need, or that no leg or wye can take, is refused naming the leg (`1\" PVC condensate pipe (cd-1a-lat-s2) would shrink to …`): move the stack less that way, or re-route the lateral. Example `move-stack-legs`.",
    signature: "moveStack(ctx: ScriptContext, spec: MoveStackSpec): MovedRiser",
    example: KIT_EXAMPLE_SOURCES["move-stack"]!,
    topics: ["plumbing", "move stack", "relocate stack", "shift stack", "stack", "soil stack", "vent stack", "condensate stack", "lateral", "multi-leg lateral", "two-leg lateral", "stretch leg", "shrink leg", "building drain", "sloped drain", "combination wye", "slide wye", "redline", "move riser", "align stack with water closet"],
  },
  {
    name: "plumbing.manageStack",
    summary: "Typed wrapper for vertical plumbing stacks (sanitary, vent, storm, and condensate `CD`): name/create stacks (`name_stacks`), edit or reassign stack tags/rooms/pipes (`edit_stack`), remove stack names (`delete_stacks`), set base-of-stack clearance checks (`set_stack_checks`), or list stacks (`bim_plumbing_catalog`).",
    signature: "manageStack(ctx: ScriptContext, spec: ManageStackSpec): ManageStackResult",
    example: route(`    const stack = routes.along(ctx, { level: "L1", domain: "pipe", size: routes.pipe(units.in(4), "cast_iron"), system: { id: "san-1", kind: "sanitary", name: "Sanitary" }, height: units.ft(-1), points: [{ x: units.ft(5), y: units.ft(5), height: units.ft(-1) }, { x: units.ft(5), y: units.ft(5), height: units.ft(14) }] });\n    plumbing.manageStack(ctx, { action: "name", pipeId: stack.segment(1), number: "S-1", name: "Core Soil Stack", serves: "Restrooms" });`),
    topics: ["plumbing", "stack", "vertical stack", "riser", "name stack", "edit stack", "soil stack", "vent stack", "condensate", "condensate stack"],
  },
  {
    name: "plumbing.setInsulationSchedule",
    summary: "Saves the project pipe insulation schedule (`plumbing_settings` catalog entry) with typed nominal size bands and wrap thicknesses, and optionally applies `set_pipe_insulation` to routed pipe systems.",
    signature: "setInsulationSchedule(ctx: ScriptContext, spec: SetInsulationScheduleSpec): SetInsulationScheduleResult",
    example: route(`    routes.along(ctx, { level: "L1", domain: "pipe", size: routes.pipe(units.in(1), "copper"), system: { id: "dhw-1", kind: "domestic_hot_water", name: "Domestic Hot Water" }, height: units.ft(10), points: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(25), y: units.ft(0) }] });\n    plumbing.setInsulationSchedule(ctx, { rows: [{ systemKinds: ["domestic_hot_water", "domestic_hot_water_return"], belowNominal: units.in(1.5), thickness: units.in(1), material: "fiberglass" }, { systemKinds: ["domestic_hot_water", "domestic_hot_water_return"], belowNominal: units.in(48), thickness: units.in(1.5), material: "fiberglass" }], source: "IECC 2021 Table C403.12.3", applyToSystems: true });`),
    topics: ["plumbing", "insulation", "pipe insulation", "insulation schedule", "iecc", "hot water insulation"],
  },
  {
    name: "plumbing.gasReport",
    summary: "Runs `plumbing.gas_system` (IFGC 402.4 zone-by-zone sizing) on a fuel gas system and returns total MBH, pressure zones, pipe size proposals, and findings.",
    signature: "gasReport(ctx: ScriptContext, systemRef: string, opts?: GasReportOptions): GasSystemReport",
    example: route(`    const range = equipment.place(ctx, { level: "L1", type: "builtin:plumbing-gas-range@1", at: { x: units.ft(15), y: units.ft(4) }, mark: "GR-1" });\n    const main = routes.along(ctx, { level: "L1", domain: "pipe", size: routes.pipe(units.in(1), "black_steel"), system: { id: "gas-1", kind: "natural_gas", name: "Fuel Gas" }, height: units.ft(9), points: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(25), y: units.ft(0) }] });\n    routes.connectInto(ctx, { from: [{ elementId: range.id, port: "g" }], into: main.segment(1) });\n    const report = plumbing.gasReport(ctx, "gas-1", { fuelGasEdition: "2021" });\n    ctx.report("Gas report", { totalMbh: report.totalMbh, zones: report.zones.length });`, '{ levels: true, calc: ["plumbing.gas_system"] }'),
    topics: ["plumbing", "gas report", "fuel gas", "ifgc", "pressure zones", "mbh", "gas sizing"],
  },
  {
    name: "plumbing.waterReport",
    summary: "Runs `plumbing.size_system`, `plumbing.pipe_system`, and `plumbing.pressure_report` on a domestic water system, returning WSFU, design GPM, available/allowable friction, critical fixture pressure, proposals, and findings.",
    signature: "waterReport(ctx: ScriptContext, systemRef: string, opts?: WaterReportOptions): WaterSystemReport",
    example: route(`    const lav = equipment.place(ctx, { level: "L1", type: "builtin:plumbing-lavatory@1", at: { x: units.ft(10), y: units.ft(4) }, mark: "L-1" });\n    const main = routes.along(ctx, { level: "L1", domain: "pipe", size: routes.pipe(units.in(1), "copper"), system: { id: "dcw-1", kind: "domestic_cold_water", name: "Domestic Cold Water" }, height: units.ft(9), points: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(20), y: units.ft(0) }] });\n    routes.connectInto(ctx, { from: [{ elementId: lav.id, port: "cw" }], into: main.segment(1) });\n    plumbing.setSystemDesign(ctx, "dcw-1", { demandCurve: "ashrae_d", staticPressurePsi: 60, fixedLossesPsi: 12, minFixturePressurePsi: 15 });\n    const report = plumbing.waterReport(ctx, "dcw-1", { plumbingEdition: "2021" });\n    ctx.report("Water report", { totalWsfu: report.totalWsfu, designGpm: report.designGpm, availablePsi: report.availablePsi });`, '{ levels: true, calc: ["plumbing.size_system", "plumbing.pipe_system"] }'),
    topics: ["plumbing", "water report", "pressure loss", "pressure report", "wsfu", "hunter curve", "domestic water", "hydraulics"],
  },
  {
    name: "plumbing.outfallReport",
    summary: "Audits every gravity drainage branch reaching one or all sewer outfalls (`plumbing.outfall_audit`): slope, invert clearance (IPC 712.1), per-branch fixture flood-level rim vs. manhole rim, and IPC 715.1 backwater valve protection (excluding vents and cleanout/VTR terminals).",
    signature: "outfallReport(ctx: ScriptContext, outfallOrOpts?: string | OutfallReportOptions, opts?: OutfallReportOptions): OutfallReport",
    example: route(`    const audit = plumbing.outfallReport(ctx);\n    ctx.report("Sewer outfall audit", { outfalls: audit.outfalls.length, branches: audit.totalBranches, findings: audit.findingCount });`, '{ levels: true, calc: ["plumbing.outfall_audit"] }'),
    topics: ["plumbing", "outfall", "sewer", "backwater valve", "ipc 715", "ipc 712", "flood rim", "drainage", "manhole", "gravity"],
  },
  {
    name: "plumbing.connectCombustionVent",
    summary: "Routes combustion exhaust (flue) and optional combustion-air intake from a gas-fired water heater, boiler, or furnace to a roof or sidewall termination point.",
    signature: "connectCombustionVent(ctx: ScriptContext, spec: ConnectCombustionVentSpec): ConnectCombustionVentResult",
    example: route(`    const wh = equipment.place(ctx, { level: "L1", type: "builtin:plumbing-water-heater-tank@1", at: { x: units.ft(8), y: units.ft(8) }, mark: "WH-1" });\n    plumbing.connectCombustionVent(ctx, { equipment: wh, level: "L1", termination: { x: units.ft(8), y: units.ft(14), height: units.ft(14) }, exhaust: { diameter: units.in(4), material: "pvc" }, intake: true });`),
    topics: ["plumbing", "combustion vent", "flue", "exhaust", "combustion air", "intake", "water heater", "boiler", "category iv"],
  },
  {
    name: "mechanical.setSystemDesign",
    summary: "Configures design parameters on a duct system via `set_system_design`: altitude, air temperature, duct material, friction method, wrap/liner insulation, and equal-friction/velocity/aspect-ratio sizing criteria. `insulation` goes on every duct and fitting of the system already drawn (one `set_run_insulation`, scope system) and on new runs; `existing: \"keep\"` sets only the default for new runs. The preview's report says how many duct pieces it insulated.",
    signature: "setSystemDesign(ctx: ScriptContext, systemRef: string, spec: MechanicalSystemDesignSpec): { readonly systemId: string }",
    example: route(`    routes.along(ctx, { level: "L1", domain: "duct", size: routes.rect(units.in(20), units.in(12)), system: { id: "sa-1", kind: "supply_air", name: "Supply Air" }, height: units.ft(10), points: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(30), y: units.ft(0) }] });\n    mechanical.setSystemDesign(ctx, "sa-1", { material: "galvanized", temperatureF: 55, sizing: { frictionInPer100Ft: 0.08, maxVelocityFpm: 1200, maxAspectRatio: 4 }, insulation: { kind: "wrap", thickness: units.in(2), rValue: 6 } });`),
    topics: ["mechanical", "hvac", "duct design", "system design", "duct insulation", "friction rate", "sizing criteria"],
  },
  {
    name: "mechanical.sizeDucts",
    summary: "Sizes duct segments (or computes a standalone CFM lookup) via `mechanical.duct_size` using the system's equal-friction, velocity, and height constraints, optionally applying `resize_stretch` when `apply: true`.",
    signature: "sizeDucts(ctx: ScriptContext, spec: SizeDuctsSpec): SizeDuctsResult",
    example: route(`    const sized = mechanical.sizeDucts(ctx, { cfm: 1600, shape: "rect", holdHeight: units.in(12), frictionInPer100Ft: 0.08 });\n    const pick = sized.segments[0]?.suggested;\n    if (pick) routes.along(ctx, { level: "L1", domain: "duct", size: pick, system: { id: "sa-1", kind: "supply_air", name: "Supply Air" }, height: units.ft(10), points: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(30), y: units.ft(0) }] });`),
    topics: ["mechanical", "hvac", "size ducts", "duct sizing", "equal friction", "resize_stretch", "cfm"],
  },
  {
    name: "mechanical.airBalance",
    summary: "Runs `mech.pressurization` (exhaust vs makeup/outdoor air balance for building, level, or zone) and optionally `mech.duct_system_pressure` (fan ESP & critical path) on a duct system.",
    signature: "airBalance(ctx: ScriptContext, spec?: AirBalanceSpec): AirBalanceResult",
    example: route(`    equipment.place(ctx, { level: "L1", type: "builtin:rtu-5-ton@2", at: { x: units.ft(10), y: units.ft(10) }, mark: "RTU-1" });\n    const bal = mechanical.airBalance(ctx, { scope: "model" });\n    ctx.report("Air balance", bal.building);`, '{ levels: true, calc: ["mech.pressurization"] }'),
    topics: ["mechanical", "hvac", "air balance", "pressurization", "makeup air", "outdoor air", "exhaust", "fan esp", "static pressure"],
  },
  {
    name: "mechanical.placeDamper",
    summary: "Inserts an inline volume, fire, smoke, combination fire/smoke, or backdraft damper on a straight duct segment (`at`, `fromEnd`, or `fraction`), auto-sized to the duct and tagged with `damper_kind` for rated-wall checks. Inline accessories (`duct_accessory`, `pipe_accessory`, or explicit `role: \"passthrough\"`) pass downstream airflow/flow upstream automatically, and saving a `part_type` refreshes serving run flows in the same commit.",
    signature: "placeDamper(ctx: ScriptContext, spec: PlaceDamperSpec): PlaceMechanicalAccessoryResult",
    example: route(`    const main = routes.along(ctx, { level: "L1", domain: "duct", size: routes.rect(units.in(20), units.in(12)), system: { id: "sa-1", kind: "supply_air", name: "Supply Air" }, height: units.ft(10), points: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(24), y: units.ft(0) }] });\n    mechanical.placeDamper(ctx, { segment: main.segment(1), at: units.ft(12), kind: "fire", mark: "FD-1" });`),
    topics: ["mechanical", "hvac", "damper", "fire damper", "smoke damper", "volume damper", "backdraft damper", "duct accessory", "passthrough", "airflow"],
  },
  {
    name: "mechanical.placeAccessory",
    summary: "Inserts an inline mechanical accessory part (`typeId`, e.g. inline fan, VAV box, silencer) on a straight duct/pipe run via `insertPartOnRun`, or a hosted pipe accessory (`family`) via `place_run_accessory`. Inline accessories (`duct_accessory`, `pipe_accessory`, or connectors with explicit `role: \"passthrough\"`) pass downstream flow upstream automatically, and saving a `part_type` refreshes serving run flows in the same commit.",
    signature: "placeAccessory(ctx: ScriptContext, spec: PlaceMechanicalAccessorySpec): PlaceMechanicalAccessoryResult",
    example: route(`    const exh = routes.along(ctx, { level: "L1", domain: "duct", size: routes.round(units.in(10)), system: { id: "ea-1", kind: "exhaust_air", name: "Exhaust Air" }, height: units.ft(10), points: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(24), y: units.ft(0) }] });\n    mechanical.placeAccessory(ctx, { segment: exh.segment(1), at: units.ft(12), typeId: "builtin:inline-fan-10@1", mark: "EF-1" });`),
    topics: ["mechanical", "hvac", "accessory", "inline fan", "vav", "duct accessory", "pipe accessory", "passthrough", "insert part"],
  },
  {
    name: "mechanical.connectDiffusers",
    summary: "Connects supply diffusers and return/exhaust grilles into a duct trunk (`connect_into`), optionally setting per-terminal design `cfm` before connecting so airflow propagates upstream. A part whose type has an `airflow` instance parameter takes the cfm there; any other air terminal (a library grille or register drawn without one, or the Mechanical add-on's own terminal) keeps it as `mechanical.airflow`, which its duct connector carries up the run, the run's `sizeDucts` reads and the air device schedule's CFM column shows. Refused early, in words, when a part's type fixes the airflow at that connector itself, or when cfm is negative.",
    signature: "connectDiffusers(ctx: ScriptContext, spec: ConnectDiffusersSpec): ConnectDiffusersResult",
    example: KIT_EXAMPLE_SOURCES["air-terminal-design-airflow"] ?? "",
    topics: ["mechanical", "hvac", "diffuser", "grille", "air terminal", "connect diffusers", "connect_into", "duct branch", "cfm", "design airflow", "mechanical.airflow", "mep.air_terminal", "exhaust grille", "no airflow parameter", "bath exhaust", "flow propagation"],
  },
  {
    name: "mechanical.psychrometrics",
    summary: "Evaluates ASHRAE Fundamentals Ch. 1 moist-air properties and HVAC processes (`state`, `siteCondition`, `mix`, `coil`, `erv`) using the model's site barometric pressure by default, including cold-climate ice branch (`-100 °C` to `200 °C`) and multi-design-day DOAS/RTU lookups.",
    signature: "psychrometrics(ctx: ScriptContext, spec: PsychrometricsSpec): PsychrometricsResult",
    example: route(`    const peakOa = mechanical.psychrometrics(ctx, { op: "state", dryBulb: units.of("temperature", 95, "degF"), wetBulb: units.of("temperature", 76, "degF") });\n    ctx.report("Peak OA", peakOa.values);`, '{ levels: true, calc: ["mech.psychrometric_state"] }'),
    topics: ["mechanical", "hvac", "psychrometrics", "enthalpy", "wet bulb", "dew point", "humidity", "coil", "erv", "doas", "mixing"],
  },
  {
    name: "mechanical.ventilationMultiZone",
    summary: "Computes ASHRAE 62.1-2019 §6.2.5 / Normative Appendix A (and IMC) multi-zone system ventilation efficiency `Ev`, critical zone, and required outdoor air intake `Vot = Vou / Ev` for a model unit or explicit zones, surfacing serving-unit capacity checks and schedule conflicts.",
    signature: "ventilationMultiZone(ctx: ScriptContext, spec: VentilationMultiZoneSpec): VentilationMultiZoneResult",
    example: route(`    const mz = mechanical.ventilationMultiZone(ctx, { systemLabel: "AHU-1", zones: [{ zoneId: "z1", name: "Office", voz: 200, primaryAirflow: 1000 }, { zoneId: "z2", name: "Conference", voz: 150, primaryAirflow: 300 }] });\n    ctx.report("Multi-zone Ev/Vot", { ev: mz.ev, votCfm: mz.votCfm, critical: mz.criticalZoneName });`, '{ levels: true, calc: ["mech.ventilation_multi_zone"] }'),
    topics: ["mechanical", "hvac", "ventilation", "ashrae 62.1", "multi-zone", "ev", "vot", "outdoor air", "critical zone"],
  },
  {
    name: "mechanical.designDayLoads",
    summary: "Computes ASHRAE design-day cooling (sensible, latent, total Btu/h & tons), heating (Btu/h), and supply airflow (CFM) per space from #304 3D space boundaries and site design days; pass `{ apply: true }` to persist calculated `load_point` records (`basis: \"calc\"`) onto each space.",
    signature: "designDayLoads(ctx: ScriptContext, spec?: DesignDayLoadsSpec): DesignDayLoadsResult",
    example: route(`    const loads = mechanical.designDayLoads(ctx);\n    ctx.report("Design-day loads", { tons: loads.coolingTons, heatBtuh: loads.heatingTotalBtuh, cfm: loads.supplyCfm });`, '{ levels: true, kinds: ["space", "zone", "wall", "opening", "slab", "architecture.roof", "load_point"], calc: ["mech.thermal_design_day_loads"] }'),
    topics: ["mechanical", "hvac", "thermal", "loads", "cooling", "heating", "design day", "energyplus", "tonnage", "load_point"],
  },
  {
    name: "mechanical.thermalDesignDayBasis",
    summary: "Review the prepared EnergyPlus design-day inputs for the script's model slice, with exact epJSON checksum, units, and missing authored facts. Does not launch a solve.",
    signature: "thermalDesignDayBasis(ctx: ScriptContext): MechanicalDesignDayBasis",
    example: layout(`    ctx.report("EnergyPlus design-day basis", mechanical.thermalDesignDayBasis(ctx));`, '{ levels: true, kinds: ["space", "zone", "wall", "opening", "slab", "ceiling", "architecture.roof", "load_point"] }'),
    topics: ["energyplus", "thermal", "solver", "design day", "compiled inputs", "units", "evidence"],
  },

  {
    name: "mechanical.envelopeSchedule",
    summary: "Extracts the EnergyPlus 26.1-synced ASHRAE 90.1 / 183 building envelope schedule (walls, roofs, slabs, windows, doors, U-factors, effective R-values, SHGC, EnergyPlus construction names, cardinal WWR, Climate Zone prescriptive checks) and per-space HVAC load assumptions (LPD, plug load density, occupancy, infiltration ACH, OA, setpoints, compiled epJSON digest).",
    signature: "envelopeSchedule(ctx: ScriptContext, spec?: BuildingEnvelopeScheduleSpec): BuildingEnvelopeScheduleResult",
    example: route(`    const env = mechanical.envelopeSchedule(ctx);\n    ctx.report("Envelope & EnergyPlus basis", { wwrPct: env.overallWwrPct, uaBtuhF: env.totalUaBtuhPerF, assemblies: env.assemblies.length });`, '{ levels: true, kinds: ["space", "zone", "wall", "opening", "slab", "architecture.roof", "load_point"], calc: ["mech.building_envelope_summary"] }'),
    topics: ["mechanical", "hvac", "envelope", "ashrae 90.1", "ashrae 183", "wwr", "u-factor", "r-value", "shgc", "energyplus", "load assumptions", "infiltration", "lpd", "epd", "plug load"],
  },
  {
    name: "mechanical.setSpaceThermalLoads",
    summary: "Sets or clears per-space thermal internal-load parameters (`mechanical.lighting_w_per_m2`, `mechanical.plug_load_w_per_m2`, `mechanical.infiltration_ach`, cooling/heating setpoints) via typed `bim-units` measures so EnergyPlus 26.1, design-day loads, Sheet M-303, and the editable Space Thermal Loads Schedule stay synchronized. Pass `null` on any field to revert to the space use's ASHRAE 90.1 LPD / plug-load density.",
    signature: "setSpaceThermalLoads(ctx: ScriptContext, spec: SpaceThermalLoadsSpec): SpaceThermalLoadsResult",
    example: route(`    const officeId = building.space(ctx, { level: "L1", number: "101", name: "Office", use: "office_space", outline: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(20), y: units.ft(0) }, { x: units.ft(20), y: units.ft(15) }, { x: units.ft(0), y: units.ft(15) }] });\n    const res = mechanical.setSpaceThermalLoads(ctx, { spaceId: officeId, lightingPowerDensity: units.of("power_per_area", 0.64, "W/ft2"), plugLoadDensity: units.of("power_per_area", 0.85, "W/ft2"), infiltration: units.of("air_change_rate", 0.35, "ACH"), coolingSetpoint: units.of("temperature", 74, "degF"), heatingSetpoint: units.of("temperature", 70, "degF") });\n    ctx.report("Space thermal loads", res);`, '{ levels: true, kinds: ["space"] }'),
    topics: ["mechanical", "hvac", "thermal", "lpd", "lighting power density", "plug load", "equipment power density", "epd", "infiltration", "setpoint", "ashrae 90.1", "space", "energyplus"],
  },
  // ---- Civil site engineering, grading authoring, and FHWA HEC-22 storm hydraulics ----
  {
    name: "civil.importLandXml",
    summary: "Imports LandXML 1.2 TIN surfaces into the model as `civil.grading_surface` elements (`civil.import_landxml_surfaces`).",
    signature: "importLandXml(ctx: ScriptContext, spec: CivilImportLandXmlSpec): void",
    example: layout(`    const landXml = \`<?xml version="1.0"?><LandXML version="1.2"><Units><Imperial linearUnit="foot"/></Units><Surfaces><Surface name="Existing"><Definition surfType="TIN"><Pnts><P id="1">0 0 100</P><P id="2">0 60 100</P><P id="3">60 60 100</P><P id="4">60 0 100</P></Pnts><Faces><F>1 2 3</F><F>1 3 4</F></Faces></Definition></Surface></Surfaces></LandXML>\`;\n    civil.importLandXml(ctx, { landXml, level: "L1", roles: { Existing: "existing" } });`),
    topics: ["civil", "landxml", "tin", "grading", "surface", "topography"],
  },
  {
    name: "civil.featureLine",
    summary: "Authors a 3D grading feature line (`civil.feature_line`) with absolute elevations, grade-from-previous vertices, or surface-relative offsets. Use sweptPathTerrain on a swept_path line to enable terrain lint. Returns its element id.",
    signature: "featureLine(ctx: ScriptContext, spec: CivilFeatureLineSpec): string",
    example: layout(`    const pad = civil.featureLine(ctx, { name: "Building Pad", role: "building_pad", closed: true, level: "L1", vertices: [{ x: units.ft(10), y: units.ft(10), elevation: units.ft(102), label: "FFE" }, { x: units.ft(50), y: units.ft(10), elevation: units.ft(102), label: "FFE" }, { x: units.ft(50), y: units.ft(40), elevation: units.ft(102), label: "FFE" }, { x: units.ft(10), y: units.ft(40), elevation: units.ft(102), label: "FFE" }] });\n    ctx.report("Pad", { pad });`),
    topics: ["civil", "grading", "feature line", "building pad", "curb", "swale", "ada", "daylight"],
  },
  {
    name: "civil.spotElevation",
    summary: "Places a spot elevation (`civil.spot_elevation`): finished grade, meet existing or top of curb, with its elevation, where it came from (survey shot or design) and a label (FG, ME or TC by default). Pass its id in `spotElevationIds` and the TIN takes it as a vertex. Plans use project elevations unless set to a verified site datum.",
    signature: "spotElevation(ctx: ScriptContext, spec: CivilSpotElevationSpec): string",
    example: layout(`    const tc = civil.spotElevation(ctx, { id: "spot-tc-1", role: "top_of_curb", basis: "design", level: "L1", x: units.ft(0), y: units.ft(0), elevation: units.ft(100.5) });\n    ctx.report("Spot", { tc });`),
    topics: ["civil", "spot elevation", "grading", "tin", "survey", "top of curb", "finished grade"],
  },
  {
    name: "civil.terrainWallContact",
    summary: "Declares which terrain must reach the left or right face of a straight wall, between two plan points along it. The points stay where they are in plan when the wall is later lengthened, moved or turned end for end. Supply an open design feature line with its own elevations, drawn within 5 mm of that face, to also check grade along it.",
    signature: "terrainWallContact(ctx: ScriptContext, spec: CivilTerrainWallContactSpec): string",
    example: layout(`    civil.terrainWallContact(ctx, { id: "frontage", wallId: "wall-1", wallSide: "left", terrainId: "gs-site", from: { x: units.mm(0), y: units.mm(0) }, to: { x: units.mm(3000), y: units.mm(0) }, gradeLineId: "facade-design" });`, '{ levels: true, kinds: ["wall", "civil.grading_surface", "civil.feature_line"] }'),
    topics: ["terrain", "grading", "exterior wall", "junctions"],
  },
  {
    name: "civil.terrainWallFindings",
    summary: "Checks one saved terrain-to-wall contact with a length tolerance. Returns status checked with findings, or unavailable when the script cannot read the required model data. The contact check excludes door and window openings at the elevation of the terrain edge. The grade check compares elevations wherever the terrain reaches the wall face.",
    signature: "terrainWallFindings(ctx: ScriptContext, id: string, tolerance: Measure): unknown",
    example: layout(`    ctx.report("Facade contact and grade", civil.terrainWallFindings(ctx, "frontage", units.mm(10)));`, '{ levels: true, kinds: ["wall", "opening", "civil.terrain_wall_contact", "civil.grading_surface", "civil.feature_line"] }'),
    topics: ["terrain", "grading", "exterior wall", "junctions"],
  },
  {
    name: "civil.buildGradingSurface",
    summary: "Triangulates feature lines and spot elevations into a Constrained Delaunay TIN (`civil.grading_surface`) with breaklines, pad exclusions, and surface compositing; returns its element id. A `role: \"existing\"` surface is existing ground: it is created in the first phase (Existing), so plans of later phases still draw its contours.",
    signature: "buildGradingSurface(ctx: ScriptContext, spec: CivilBuildGradingSurfaceSpec): string",
    example: layout(`    const pad = civil.featureLine(ctx, { name: "Pad", role: "building_pad", closed: true, level: "L1", vertices: [{ x: units.ft(0), y: units.ft(0), elevation: units.ft(100) }, { x: units.ft(40), y: units.ft(0), elevation: units.ft(100) }, { x: units.ft(40), y: units.ft(30), elevation: units.ft(100) }, { x: units.ft(0), y: units.ft(30), elevation: units.ft(100) }] });\n    const fg = civil.buildGradingSurface(ctx, { name: "Proposed Grade", role: "proposed", level: "L1", featureLineIds: [pad] });\n    ctx.report("Proposed TIN", { fg });`),
    topics: ["civil", "grading", "tin", "delaunay", "surface", "breakline", "composite", "contours"],
  },
  {
    name: "civil.earthwork",
    summary: "Computes prismoidal cut/fill earthwork balance (`civil.earthwork_balance`) with topsoil strip, cut shrink / fill swell factors, subgrade strata, and phase/zone breakdowns.",
    signature: "earthwork(ctx: ScriptContext, spec: CivilEarthworkSpec): RunResult",
    example: layout(`    const landXml = \`<?xml version="1.0"?><LandXML version="1.2"><Units><Imperial linearUnit="foot"/></Units><Surfaces><Surface name="Existing"><Definition surfType="TIN"><Pnts><P id="1">0 0 100</P><P id="2">0 60 100</P><P id="3">60 60 100</P><P id="4">60 0 100</P></Pnts><Faces><F>1 2 3</F><F>1 3 4</F></Faces></Definition></Surface><Surface name="Proposed"><Definition surfType="TIN"><Pnts><P id="1">0 0 101.5</P><P id="2">0 60 101.5</P><P id="3">60 60 101.5</P><P id="4">60 0 101.5</P></Pnts><Faces><F>1 2 3</F><F>1 3 4</F></Faces></Definition></Surface></Surfaces></LandXML>\`;\n    civil.importLandXml(ctx, { landXml, level: "L1" });\n    const bal = civil.earthwork(ctx, { existingId: "gs-existing", proposedId: "gs-proposed", topsoilDepth: units.in(6), cutShrinkFactor: 0.85, fillSwellFactor: 1.15 });\n    ctx.report("Earthwork", bal);`, '{ levels: true, calc: ["civil.earthwork_balance"] }'),
    topics: ["civil", "earthwork", "cut", "fill", "shrink", "swell", "topsoil", "subgrade", "takeoff"],
  },
  {
    name: "civil.gradingDiagnostics",
    summary: "Reads authored feature lines, live grading spot/slope annotations (`spot_count`, `spot_labels`, `elevation_datum`), and drainage/ADA compliance findings (`civil.grading_diagnostics`). Spot labels use project elevations by default. Request `elevations: \"datum\"` for a tied datum. Feature line limits stay in project feet.",
    signature: "gradingDiagnostics(ctx: ScriptContext, options?: { readonly surfaceId?: string; readonly elevations?: \"datum\" | \"project\" }): unknown",
    example: layout(`    civil.featureLine(ctx, { name: "Walk", role: "ada_route", level: "L1", vertices: [{ x: units.ft(0), y: units.ft(0), elevation: units.ft(100) }, { x: units.ft(30), y: units.ft(0), elevation: units.ft(100.6) }] });\n    const diag = civil.gradingDiagnostics(ctx);\n    ctx.report("Grading diagnostics", diag);`, '{ levels: true, kinds: ["civil.feature_line", "civil.grading_surface"] }'),
    topics: ["civil", "grading", "ada", "slope", "spot elevation", "diagnostics", "drainage"],
  },
  {
    name: "civil.timeOfConcentration",
    summary: "Computes catchment Time of Concentration using Kirpich or multi-segment TR-55 (sheet, shallow concentrated, open channel) with optional IDF rainfall intensity and composite C (`civil.time_of_concentration`).",
    signature: "timeOfConcentration(ctx: ScriptContext, spec: CivilTimeOfConcentrationSpec): RunResult",
    example: layout(`    const tc = civil.timeOfConcentration(ctx, { method: "kirpich", length: units.ft(400), slopeFtPerFt: 0.02, minInletTimeMin: 5, returnPeriodYr: 10 });\n    ctx.report("Tc", tc);`, "{ levels: true }"),
    topics: ["civil", "hydrology", "tc", "time of concentration", "kirpich", "tr-55", "idf", "rational"],
  },
  {
    name: "civil.stormHydraulics",
    summary: "Reads live 19-column Rational/IDF pipe capacity and 17-column FHWA HEC-22 HGL/EGL backwater results from the model's storm network (`civil.storm_hydraulics`).",
    signature: "stormHydraulics(ctx: ScriptContext, options?: CivilStormHydraulicsSpec): unknown",
    example: layout(`    const hyd = civil.stormHydraulics(ctx, { returnPeriodYr: 10, useIdf: true });\n    ctx.report("Storm hydraulics", hyd);`, '{ levels: true, kinds: ["part", "run_segment", "zone", "mep_system", "civil.grading_surface"] }'),
    topics: ["civil", "storm", "hec-22", "hgl", "egl", "hydraulics", "pipe capacity", "backwater"],
  },
  {
    name: "civil.hec22Hgl",
    summary: "Runs a standalone FHWA HEC-22 HGL/EGL backwater calculation across ordered storm pipe segments (`civil.hec22_hgl`).",
    signature: "hec22Hgl(ctx: ScriptContext, spec: CivilHec22Spec): RunResult",
    example: layout(`    const hgl = civil.hec22Hgl(ctx, { segments: [{ from: "CI-1", to: "OF-1", diameter: units.in(15), flowCfs: 3.2, length: units.ft(100), invUpper: units.ft(96.0), invLower: units.ft(95.0), rimElev: units.ft(100.0) }] });\n    ctx.report("HEC-22 HGL", hgl);`, "{ levels: true }"),
    topics: ["civil", "hec-22", "hgl", "egl", "backwater", "energy loss", "freeboard", "surcharge"],
  },
  {
    name: "civil.inletCapacity",
    summary: "Evaluates FHWA HEC-22 on-grade and sag grate, curb-opening, or combination inlet capture, bypass, gutter spread, and ponding depth (`civil.inlet_capacity`).",
    signature: "inletCapacity(ctx: ScriptContext, spec: CivilInletCapacitySpec): RunResult",
    example: layout(`    const inlet = civil.inletCapacity(ctx, { placement: "on_grade", inletType: "combo", flowCfs: 2.5, longitudinalSlope: 0.02, crossSlope: 0.02, maxSpread: units.ft(8) });\n    ctx.report("Inlet capacity", inlet);`, "{ levels: true }"),
    topics: ["civil", "inlet", "hec-22", "gutter spread", "bypass", "grate", "curb opening", "sag"],
  },
  {
    name: "civil.detentionRouting",
    summary: "Computes USDA NRCS TR-55 Curve Number runoff, unit hydrograph, and Modified Puls detention pond or underground chamber routing (`civil.detention_routing`).",
    signature: "detentionRouting(ctx: ScriptContext, spec: CivilDetentionRoutingSpec): RunResult",
    example: layout(`    const det = civil.detentionRouting(ctx, { area: 2.5, rainfallIn: 4.5, curveNumber: 85, tcMin: 15, basin: { kind: "pond", stages: [{ stage_ft: 90, area_ft2: 4000 }, { stage_ft: 94, area_ft2: 9000 }, { stage_ft: 96, area_ft2: 12000 }] }, outlets: [{ kind: "orifice_circular", invert_ft: 90, diameter_ft: 0.75 }, { kind: "weir_rectangular", crest_ft: 94.5, length_ft: 6 }] });\n    ctx.report("Detention routing", det);`, "{ levels: true }"),
    topics: ["civil", "detention", "pond", "chamber", "tr-55", "curve number", "modified puls", "routing", "stormwater"],
  },
  {
    name: "civil.stormNetwork",
    summary: "Reads storm drainage network runoff, Manning full-flow pipe capacity, and upstream/downstream structure trace (`civil.storm_network`).",
    signature: "stormNetwork(ctx: ScriptContext, options?: { readonly elementId?: string }): unknown",
    example: layout(`    const net = civil.stormNetwork(ctx);\n    ctx.report("Storm network", net);`, '{ levels: true, kinds: ["part", "run_segment", "zone", "mep_system"] }'),
    topics: ["civil", "storm", "network", "runoff", "manning", "catchment", "inlet"],
  },
  {
    name: "civil.siteDiagnostics",
    summary: "Reads storm pipe cover depths against grading surfaces and 3D utility crossing clearances (`civil.site_diagnostics`).",
    signature: "siteDiagnostics(ctx: ScriptContext, options?: { readonly surfaceId?: string }): unknown",
    example: layout(`    const diag = civil.siteDiagnostics(ctx);\n    ctx.report("Site diagnostics", diag);`, '{ levels: true, kinds: ["part", "run_segment", "civil.grading_surface"] }'),
    topics: ["civil", "cover depth", "utility crossing", "clearance", "storm", "diagnostics"],
  },
  {
    name: "civil.placeInletChart",
    summary: "Places a live printable FHWA HEC-22 Inlet Capacity Curve chart (`civil.inlet_capacity_curve`) onto a sheet.",
    signature: "placeInletChart(ctx: ScriptContext, sheet: string, box: CivilInletChartBoxSpec, options?: CivilInletChartOptions): string",
    example: layout(`    const sh = documents.sheet(ctx, { number: "C-301", name: "Storm Profiles & Hydraulics" });\n    civil.placeInletChart(ctx, sh, { x: units.mm(45), y: units.mm(340), width: units.mm(160), height: units.mm(95) }, { title: "HEC-22 INLET CAPACITY CURVE", designHeadFt: 0.35, designFlowCfs: 2.2 });`, "{ ids: [] }"),
    topics: ["civil", "inlet", "chart", "hec-22", "sheet chart", "inlet capacity curve"],
  },
  {
    name: "civil.fireFlow",
    summary: "ISO/IFC Appendix B fire flow, duration & storage (`civil.fire_flow`).",
    signature: "fireFlow(ctx: ScriptContext, spec: CivilFireFlowSpec): RunResult",
    example: layout(`    const ff = civil.fireFlow(ctx, { areaFt2: 18000, constructionType: "IIB", sprinklerReductionPct: 50 });\n    ctx.report("Fire flow", ff);`, "{ levels: true }"),
    topics: ["civil", "fire flow", "iso", "ifc appendix b", "fire water", "hydrant", "utilities"],
  },
  {
    name: "civil.utilityDemand",
    summary: "Potable water & Harmon sanitary GPD/GPM demand (`civil.utility_demand`).",
    signature: "utilityDemand(ctx: ScriptContext, spec: CivilUtilityDemandSpec): RunResult",
    example: layout(`    const dem = civil.utilityDemand(ctx, { uses: [{ label: "Office", useType: "office", areaFt2: 12000 }, { label: "Warehouse", useType: "warehouse", areaFt2: 24000 }] });\n    ctx.report("Utility demand", dem);`, "{ levels: true }"),
    topics: ["civil", "water demand", "sanitary demand", "gpd", "harmon", "utilities", "peaking factor"],
  },
  {
    name: "civil.pressureHydraulics",
    summary: "Hazen-Williams head loss, residual PSI & AWWA M41 thrust (`civil.pressure_hydraulics`).",
    signature: "pressureHydraulics(ctx: ScriptContext, spec: CivilPressureHydraulicsSpec): RunResult",
    example: layout(`    const ph = civil.pressureHydraulics(ctx, { length: units.ft(180), diameter: units.in(8), flowGpm: 1500, material: "civil.dip", inletPressurePsi: 65, fitting: "bend_90", testPressurePsi: 150 });\n    ctx.report("Fire main hydraulics", ph);`, "{ levels: true }"),
    topics: ["civil", "hazen williams", "pressure", "fire main", "water main", "thrust block", "awwa m41", "dip"],
  },
  {
    name: "civil.sanitaryHydraulics",
    summary: "Ten States sanitary slope, Manning partial flow & velocity (`civil.sanitary_hydraulics`).",
    signature: "sanitaryHydraulics(ctx: ScriptContext, spec: CivilSanitaryHydraulicsSpec): RunResult",
    example: layout(`    const sh = civil.sanitaryHydraulics(ctx, { diameter: units.in(8), slopePct: 0.5, peakFlowGpm: 110, material: "civil.pvc_sdr26", pipeRole: "main" });\n    ctx.report("Sanitary hydraulics", sh);`, "{ levels: true }"),
    topics: ["civil", "sanitary", "sewer", "ten states", "manning", "slope", "self cleansing", "pvc"],
  },
  {
    name: "civil.siteUtilities",
    summary: "Reads site utility pipes, appurtenances, cover, separation & handoffs (`civil.site_utilities`).",
    signature: "siteUtilities(ctx: ScriptContext, options?: CivilSiteUtilitiesSpec): unknown",
    example: layout(`    const util = civil.siteUtilities(ctx);\n    ctx.report("Site utilities", util);`, '{ levels: true, kinds: ["part", "run_segment", "mep_system", "civil.grading_surface"] }'),
    topics: ["civil", "site utilities", "water", "fire main", "sanitary", "separation", "cover", "handoff", "quantities"],
  },
  {
    name: "civil.importLandXmlPipeNetworks",
    summary: "Imports LandXML 1.2 `<PipeNetworks>` & `<Alignments>` (`civil.import_landxml_pipe_networks`).",
    signature: "importLandXmlPipeNetworks(ctx: ScriptContext, spec: CivilImportLandXmlPipeNetworksSpec): void",
    example: layout(`    const xml = \`<?xml version="1.0"?><LandXML version="1.2"><Units><Imperial linearUnit="foot" diameterUnit="inch"/></Units><PipeNetworks><PipeNetwork name="Sanitary" pipeNetType="sanitary"><Structs><Struct name="SMH-1"><Center>0 0</Center><Invert elev="94.0"/><StructGeom><CircStruct diameter="4" rimElev="100.0"/></StructGeom></Struct><Struct name="SMH-2"><Center>0 100</Center><Invert elev="93.2"/><StructGeom><CircStruct diameter="4" rimElev="99.5"/></StructGeom></Struct></Structs><Pipes><Pipe name="P-1" refStart="SMH-1" refEnd="SMH-2"><CircPipe diameter="8" material="PVC" slope="0.008"/></Pipe></Pipes></PipeNetwork></PipeNetworks></LandXML>\`;\n    civil.importLandXmlPipeNetworks(ctx, { landXml: xml, level: "L1" });`),
    topics: ["civil", "landxml", "pipe network", "import", "alignment", "civil 3d", "storm", "sanitary", "water"],
  },
  {
    name: "civil.exportLandXml",
    summary: "Exports civil pipe networks, surfaces & alignments to LandXML 1.2 (`civil.export_landxml`).",
    signature: "exportLandXml(ctx: ScriptContext, options?: CivilExportLandXmlSpec): unknown",
    example: layout(`    const out = civil.exportLandXml(ctx, { linearUnit: "foot", includeSurfaces: true });\n    ctx.report("LandXML export", out);`, '{ levels: true, kinds: ["part", "run_segment", "mep_system", "civil.grading_surface"] }'),
    topics: ["civil", "landxml", "export", "pipe network", "surface", "alignment", "round-trip"],
  },
  {
    name: "civil.siteZone",
    summary: "Creates a civil parcel, setback, easement, parking bay, pavement, open-space, E&SC, or landscape zone. Parcel, setback and easement zones are site context: they are created in the first phase (Existing), whichever phase is active, so plans of later phases still draw them (see building.createPhase and the phasing example).",
    signature: "siteZone(ctx: ScriptContext, spec: CivilSiteZoneSpec): string",
    example: layout(`    civil.siteZone(ctx, { name: "Commercial Parcel", purpose: "civil.parcel", level: "L1", outline: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(200), y: units.ft(0) }, { x: units.ft(200), y: units.ft(150) }, { x: units.ft(0), y: units.ft(150) }], values: { "civil.zoning_district": "C-2", "civil.max_far": 0.5 } });`),
    topics: ["civil", "parcel", "setback", "easement", "parking bay", "open space", "esc", "lod", "landscape bed"],
  },
  {
    name: "civil.siteStatistics",
    summary: "Live Site Statistics, zoning/FAR/open-space, metes-and-bounds, parking/ADA §208.2 & ITE trips (`civil.site_statistics`).",
    signature: "siteStatistics(ctx: ScriptContext, options?: CivilSiteStatisticsSpec): RunResult",
    example: layout(`    const st = civil.siteStatistics(ctx, { iteLandUseCode: "710" });\n    ctx.report("Site statistics", st);`, '{ levels: true, kinds: ["zone", "slab", "room", "space", "part"], calc: ["civil.site_statistics"] }'),
    topics: ["civil", "site statistics", "zoning", "far", "impervious", "open space", "ada parking", "ite trip generation", "metes and bounds"],
  },
  {
    name: "civil.escTakeoff",
    summary: "Phased E&SC BMP takeoffs (SF, SSF, CE, IP, LOD, seeding), soils & inlet checks (`civil.esc_quantities`).",
    signature: "escTakeoff(ctx: ScriptContext, options?: CivilEscTakeoffSpec): RunResult",
    example: layout(`    const esc = civil.escTakeoff(ctx);\n    ctx.report("E&SC quantities", esc);`, '{ levels: true, kinds: ["zone", "part", "construction_stage", "civil.feature_line"], calc: ["civil.esc_quantities"] }'),
    topics: ["civil", "esc", "erosion control", "silt fence", "lod", "inlet protection", "soils", "phasing", "bmp"],
  },
  {
    name: "civil.landscapeCompliance",
    summary: "Live Plant Schedule & interior/peripheral parking lot landscaping compliance (`civil.landscape_compliance`).",
    signature: "landscapeCompliance(ctx: ScriptContext, options?: CivilLandscapeSpec): RunResult",
    example: layout(`    const ls = civil.landscapeCompliance(ctx);\n    ctx.report("Landscape compliance", ls);`, '{ levels: true, kinds: ["zone", "part"], calc: ["civil.landscape_compliance"] }'),
    topics: ["civil", "landscaping", "plant schedule", "trees", "shrubs", "parking buffer", "interior landscaping"],
  },
  {
    name: "civil.sweptPath",
    summary: "Check a vehicle swept path in plan or on terrain. Supply terrain.surfaceId and project limits for grade, cross-slope, break-over or overhang strikes. Missing ground cannot pass. See civil-swept-terrain on C-107 and C-108.",
    signature: "sweptPath(ctx: ScriptContext, spec?: CivilSweptPathSpec): RunResult",
    example: KIT_EXAMPLE_SOURCES["civil-swept-terrain"]!,
    topics: ["civil", "swept path", "autoturn", "turning radius", "fire apparatus", "wb-67", "refuse truck", "su-30", "truck ramp", "grade limit", "cross slope", "ground clearance", "break over", "high centre", "approach angle", "departure angle", "overhang strike"],
    searchPhrases: ["swept path terrain", "truck ramp grade", "vehicle ground clearance", "fire truck access grade", "truck cross slope", "trailer break over", "front overhang strike", "vehicle swept path"],
  },
  {
    name: "civil.setZoningRequirements",
    summary: "Configures municipal zoning controls (district, max FAR, max impervious %, min open space %, setbacks, parking ratio, ITE code) on a parcel zone.",
    signature: "setZoningRequirements(ctx: ScriptContext, parcelId: string, spec: CivilZoningRequirementsSpec): void",
    example: layout(`    const parcelId = civil.siteZone(ctx, { name: "Commercial Parcel", purpose: "civil.parcel", level: "L1", outline: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(200), y: units.ft(0) }, { x: units.ft(200), y: units.ft(150) }, { x: units.ft(0), y: units.ft(150) }] });\n    civil.setZoningRequirements(ctx, parcelId, { zoningDistrict: "C-2", maxFar: 0.5, maxImperviousPct: 75, minOpenSpacePct: 20, parkingRatioPer1000Sf: 3.0, frontSetback: units.ft(15) });`, '{ levels: true, kinds: ["zone"] }'),
    topics: ["civil", "zoning", "code study", "setback", "far", "impervious", "open space", "parking ratio", "ite"],
  },
  {
    name: "civil.siteEvidencePins",
    summary: "Capture SHA-256 pins of the precise native records in the script's model slice. A pin proves identity only.",
    signature: "siteEvidencePins(ctx: ScriptContext, ids: readonly string[]): readonly (CivilSiteEvidencePin | null)[]",
    example: layout(`    ctx.report("Site evidence pins", civil.siteEvidencePins(ctx, ["site", "gs-proposed-pad"]));`, '{ ids: ["site", "gs-proposed-pad"] }'),
    topics: ["civil", "site evidence", "sha256", "pin"],
  },
  {
    name: "civil.siteConstraints",
    summary: "Compare exact site evidence to authored criteria. Report met, unmet and unresolved rows; never issue a design approval.",
    signature: "siteConstraints(ctx: ScriptContext, spec: CivilSiteConstraintsSpec): CivilSiteConstraintsReport",
    example: layout(`    const [site, surface] = civil.siteEvidencePins(ctx, ["site", "gs-proposed-pad"]);\n    if (!site || !surface) {\n      ctx.report("Pinned elevation", { state: "unresolved", reason: "Read the site and proposed surface first." });\n      return;\n    }\n    ctx.report("Pinned elevation", civil.siteConstraints(ctx, { site, datum: "NAVD88", rules: [{ id: "pad", basis: "Reviewed site criteria rev 1", kind: "elevation", surface, at: { x: units.ft(40), y: units.ft(50) }, minimum: units.ft(99), maximum: units.ft(102) }] }));`, '{ ids: ["site", "gs-proposed-pad"] }'),
    topics: ["civil", "site constraints", "elevation", "parcel footprint", "check access grade", "cross slope", "drainage grade", "utility cover"],
  },
  {
    name: "civil.setSitePlanGraphics",
    summary: "Sets a floor plan's civil graphics (site_plan, grading, esc, landscaping, utilities, photometrics or off). On grading plans, showSweptPath displays terrain results on configured routes. Grading and site plans use project elevations by default. Choose `elevations: \"datum\"` for contours and spot grades when the site's vertical datum is tied to a nonzero project elevation with `building.setSiteCrs`. Supply `finishedFloorSlabId` only when that visible flat slab's top is the actual finished floor. Pass null to clear it. Merges current view settings and returns the view id.",
    signature: "setSitePlanGraphics(ctx: ScriptContext, view: string, spec: CivilSitePlanGraphicsSpec): string",
    example: layout(`    const site = building.level(ctx, { name: "Site", elevation: units.ft(0) });\n    building.setSiteCrs(ctx, { verticalDatum: "NAVD88", linearUnit: "ftUS", projectBaseElevation: units.ft(15) });\n    const plan = documents.planView(ctx, { level: site, name: "Grading Plan", scale: 240, discipline: "civil" });\n    civil.setSitePlanGraphics(ctx, plan, { mode: "grading", maskBuildingInterior: true, elevations: "datum" });\n    const sheet = documents.sheet(ctx, { number: "C-101", name: "Grading Plan", discipline: "civil" });\n    documents.place(ctx, sheet, plan, { x: units.mm(260), y: units.mm(260) });`, '{ levels: true, kinds: ["site", "view"] }'),
    topics: ["civil", "site plan", "grading plan", "plan graphics", "view overlay", "civilSite", "esc plan", "landscape plan", "utility plan", "metes and bounds", "parking striping", "swept path", "contours", "ffe", "finished floor elevation", "vertical datum", "navd88", "datum elevations", "project elevations", "spot grades", "view settings"],
  },
  {
    name: "civil.siteCompliance",
    summary: "Combined live commercial site compliance read (zoning, E&SC, landscaping) via `civil.site_compliance`.",
    signature: "siteCompliance(ctx: ScriptContext, options?: CivilSiteComplianceSpec): unknown",
    example: layout(`    const sc = civil.siteCompliance(ctx);\n    ctx.report("Site compliance", sc);`, '{ levels: true, kinds: ["zone", "slab", "room", "space", "part", "construction_stage", "civil.feature_line"] }'),
    topics: ["civil", "site compliance", "zoning", "esc", "landscaping", "summary"],
  },
  {
    name: "branches.current",
    summary: "Returns the current hosted branch metadata for this script run (`{ id, name, state, baseRevision, parentId, proposal }`: `parentId` is the branch it was started from, `null` when started from Main; `proposal` is a pending merge, without approval decisions, `null` when none, absent when the host can't tell), or `null` when running on Main.",
    signature: "current(ctx: ScriptContext): SliceBranchInfo | null",
    example: layout(`    ctx.report("Current branch", branches.current(ctx));`, "{}"),
    searchPhrases: ["which branch am I on"],
    topics: ["branch", "branches", "current branch", "main", "hosted branch"],
  },
  {
    name: "branches.list",
    summary: "Returns visible branches on this model (`readonly SliceBranchInfo[]`): open, merged and closed, each with its `state`, `parentId` (the branch it was started from, `null` for Main), `baseRevision` on that parent and `proposal`: its pending merge (`{ id, state }`), `null` when none, absent when the host can't tell. Where the host also supplies automated checks, read `proposal.checks` for counts, clash and validation findings, and Print Proof on changed sheets. These checks never block merging. An approved proposal can still be open. Check Merges in the editor for decisions.",
    signature: "list(ctx: ScriptContext): readonly SliceBranchInfo[]",
    example: layout(`    const all = branches.list(ctx);\n    ctx.report("Hosted branches", {\n      pendingMerge: all.filter((b) => b.proposal).map((b) => ({ name: b.name, id: b.proposal?.id, state: b.proposal?.state, checks: b.proposal?.checks?.words ?? "Not available" })),\n      open: all.filter((b) => b.state === "open" && !b.proposal).map((b) => b.name),\n      ended: all.filter((b) => b.state === "merged" || b.state === "closed").map((b) => ({ name: b.name, state: b.state })),\n    });`, "{}"),
    searchPhrases: ["merge proposed awaiting approval", "pending merge proposal", "did my branch merge", "branch disappeared", "lost branch", "which branches wait for approval", "branch proposal status", "merge proposal checks", "checks on a merge proposal", "ci on a pull request", "automated checks before review", "what did the merge checks find", "pull request checks"],
    topics: ["branch", "branches", "list branches", "hosted branch", "merge proposal", "awaiting approval", "merged", "closed", "proposal checks", "pull request", "ci"],
  },
  {
    name: "branches.create",
    summary: "Requests creating a new hosted branch. It never moves the connection's current branch (other agents may share the connection): the result names the new branch, and you work on it by passing `branch` (its id or exact name) to `bim_run_script`, or by `branches.checkout`. `from` starts it from another branch (id or exact name) or `\"main\"`; absent, it starts from the current branch (Main when on Main). The new branch records its parent and `baseRevision` on it. Optionally `fromRevision`. Run in its own script without model edits.",
    signature: "create(ctx: ScriptContext, spec: BranchCreateSpec): void",
    example: layout(`    branches.create(ctx, { name: "Plumbing", from: "Unified construction set" });\n    ctx.label("Start a Plumbing branch from the unified construction set");`, "{}"),
    searchPhrases: ["branch from a branch", "fork a branch from another branch", "child branch", "start branch from branch", "sub branch"],
    topics: ["branch", "branches", "create branch", "start branch", "fork", "hosted branch", "parent branch"],
  },
  {
    name: "branches.checkout",
    summary: 'Requests switching this connection onto an existing open branch (by branch id or exact name), or `"main"` to return to Main. Later calls that name no `branch` read and preview there, for every agent sharing the connection; an apply still lands only on the line its preview ran on (`apply_with.args` names it, the saved answer\'s `landed_on` confirms it). Prefer passing `branch` when several agents share one connection. Run in its own script without model edits.',
    signature: "checkout(ctx: ScriptContext, spec: BranchCheckoutSpec): void",
    example: layout(`    branches.checkout(ctx, { target: "main" });\n    ctx.label("Switch active branch to Main");`, "{}"),
    topics: ["branch", "branches", "checkout", "switch branch", "main", "hosted branch"],
  },
  {
    name: "branches.proposeMerge",
    summary: "Requests proposing a merge of the current hosted branch into Main (a person approves the merge). When it is proposed the host runs the automated checks over what the branch changed, like CI on a pull request: clashes around the changed elements, validation issues naming them, and Print Proof on the sheets it changed. The result carries them as `checks` (counts by severity and the top findings); read them later on the branch's `proposal` in `branches.list` or `branches.current`. Checks inform the reviewer and never block the merge. On a model server that doesn't review merges (no approval provider), it is refused at the preview and no proposal is made. Run in its own script without model edits.",
    signature: "proposeMerge(ctx: ScriptContext, spec?: BranchProposeMergeSpec): void",
    example: layout(`    branches.proposeMerge(ctx, { summary: "Ready for review and merge into Main" });\n    ctx.label("Propose merge to Main");`, "{}"),
    searchPhrases: ["merge branch", "merge a branch into main", "propose branch merge", "send branch for review", "request review before merging to main", "submit branch for approval", "merge to main"],
    topics: ["branch", "branches", "merge", "propose merge", "pull request", "hosted branch"],
  },
  {
    name: "branches.rebaseFromMain",
    summary: "Requests pulling/rebasing Main's latest changes into the current open hosted branch using field-level three-way merge. Pass optional `resolutions` (`{ elementId, field?, choose: 'ours' | 'theirs' | 'custom', value? }`, where `ours` = Main and `theirs` = branch) to resolve real conflicts deterministically. Run in its own script without model edits.",
    signature: "rebaseFromMain(ctx: ScriptContext, spec?: BranchRebaseFromMainSpec): void",
    example: layout(`    branches.rebaseFromMain(ctx, {\n      summary: "Pull latest Main updates into this branch",\n      // Optional explicit conflict resolutions (ours = Main, theirs = branch):\n      // resolutions: [{ elementId: "part-1", choose: "ours" }],\n    });\n    ctx.label("Rebase current branch from Main");`, "{}"),
    topics: ["branch", "branches", "rebase", "pull from main", "update from main", "sync main", "hosted branch", "resolutions", "conflicts"],
  },
  {
    name: "branches.mergeInto",
    summary: "Requests merging one hosted branch into another: `source` (default: the current branch) into `target` (id or exact name), with a field-level three-way merge from where they last agreed (the fork point, or the last merge between them). The preview lists creates, edits, deletes and structured conflicts (element ids and fields); resolve them with `resolutions` (`ours` = target, `theirs` = source, `custom` + `value`). A person approves every merge, which lands as one revision on the target, keeping element ids. Removing a level, host, type or system that the target's new or changed records still stand on is a `deleted_on_branch` conflict on the removed record with `dependentIds` (the records that use it), never a silent orphan: `ours` keeps it; move or remove those records first to take the removal. A carried record that uses something the target removed is a `deleted_on_main` conflict. Each conflict's `words` name the two branches (never Main) and end with how to settle it: resolve, then preview the merge again. An element the merge would change that is locked or pinned on the target (its own lock: existing conditions or issued work; or a locked element, group or category) is a `locked_on_target` conflict with `lock` (`kind`, `reason`, `by`), named in the preview because landing it would be refused: release the lock on the target first (`building.unlock` for a pin, the editor for element, group or category locks), or keep the target's copy with `ours`. `ours` on the whole element also applies to an element without a conflict (created, changed, auto-merged or removed by the source): its incoming change and connections are left out. The answer's `resolutions` reports each one as `applied`, `not_applied` (with words) or `unmatched` (no such id in this merge). Long id lists in the answer show the first 50 with `<list>_count`. `closeSource: true` also requires edit access to the source and closes it after the merge. Refused when the target is Main: Main only changes through `branches.proposeMerge`. Run in its own script without model edits.",
    signature: "mergeInto(ctx: ScriptContext, spec: BranchMergeIntoSpec): void",
    example: layout(`    branches.mergeInto(ctx, {\n      source: "Plumbing",\n      target: "Unified construction set",\n      summary: "Condensate interface",\n      // Settle a conflict (ours = target, theirs = source):\n      // resolutions: [{ elementId: "sd-1", choose: "theirs" }],\n      // Keep the target's copy of an element (a pinned wall, or any change without a conflict):\n      // resolutions: [{ elementId: "wall-1", choose: "ours" }],\n    });\n    ctx.label("Merge Plumbing into the unified construction set");`, "{}"),
    searchPhrases: ["into another branch", "merge into another branch", "merge branch into branch", "combine branches", "integrate trade branches", "trade branch into unified branch", "merge deleted level conflict", "orphaned elements after merge", "merge refused locked element", "merge pinned element on target", "locked on target", "keep target copy ours", "resolution ignored", "auto merged ours"],
    topics: ["into another branch", "branch to branch", "integrate", "coordination", "parent branch", "resolutions", "conflicts", "locked", "pinned", "locked_on_target"],
  },
  {
    name: "branches.rebase",
    summary: "Requests pulling the parent's latest changes into the current open branch with a field-level three-way merge: its parent branch, or Main for a branch started from Main (`onto` defaults to `\"parent\"`; `\"main\"` is only for a branch started from Main). Optional `resolutions` (`ours` = the line rebased onto, `theirs` = this branch). `branches.rebaseFromMain` is the older name. Run in its own script without model edits.",
    signature: "rebase(ctx: ScriptContext, spec?: BranchRebaseSpec): void",
    example: layout(`    branches.rebase(ctx, { summary: "Pick up the unified set's latest changes" });\n    ctx.label("Rebase this branch onto its parent");`, "{}"),
    searchPhrases: ["rebase onto parent", "pull parent changes", "update from parent branch", "rebase branch"],
    topics: ["branch", "branches", "rebase", "parent branch", "pull", "update", "hosted branch", "resolutions", "conflicts"],
  },
  {
    name: "branches.close",
    summary: "Requests closing a finished or abandoned hosted branch by id, composite `<model>~<id>` or exact name, with an optional `reason`. The closed branch keeps its history and becomes read-only; closing is never a delete. Refused for Main, a merged or already-closed branch, or a branch the person may not edit. A person approves every close. Run in its own script without model edits.",
    signature: "close(ctx: ScriptContext, spec: BranchCloseSpec): void",
    example: layout(`    const done = branches.list(ctx).find((b) => b.name === "Test branch" && b.state === "open");\n    if (!done) {\n      ctx.report("Nothing to close", branches.list(ctx));\n      return;\n    }\n    branches.close(ctx, { target: done.id, reason: "Carried into the unified branch" });\n    ctx.label(\`Close branch "\${done.name}"\`);`, "{}"),
    searchPhrases: ["close branch", "close a branch", "close hosted branch", "close a hosted branch", "branch close", "close the branch", "closing a branch", "close branches", "closing branches", "close hosted branches"],
    topics: ["close", "finished", "abandon", "abandoned", "archive", "retire", "read-only", "keep history"],
  },
  {
    name: "branches.discardChanges",
    summary: "Discard this branch's changes to these elements: each goes back to the parent’s version at the branch base (Main or a parent branch). Created on the branch → removed; deleted → back with its original id; edited → the parent’s record. Runs are re-attached to the parts they were connected to on the parent, and the model's connections come back; one that can't be put back refuses, naming why. The model server reads the branch base itself, the preview lists the restored, edited and removed ids, and it applies through `bim_apply_output` as one step. Refused on Main, for an id on neither side, and for locked elements. Robust after `branches.rebaseFromMain` (it works per element, not per revision). Make it the script's only edit.",
    signature: "discardChanges(ctx: ScriptContext, spec: { readonly ids: readonly string[]; readonly reason?: string }): void",
    example: layout(`    if (!branches.current(ctx)) {\n      ctx.report("Discard needs a branch", "Switch to a branch first: on Main there is nothing to discard back to.");\n      return;\n    }\n    branches.discardChanges(ctx, { ids: ["wall-1"], reason: "Design reversed" });\n    ctx.label("Discard the branch's change to wall-1");`, '{ ids: ["wall-1"] }'),
    searchPhrases: ["discard branch changes", "discard my changes", "discard changes to these elements", "revert to main", "reset to main", "restore from main", "throw away branch changes", "undo branch changes", "put back what main has", "restore deleted element on a branch"],
    topics: ["discard", "discard changes", "revert", "reset", "restore", "main", "base", "original ids", "rebase"],
  },
  {
    name: "branches.ownRevisions",
    summary: "Your own saved revisions on this branch, newest first, from the history the script declared with `reads: { undo: true }` (the branch's last 100 saves) or `reads: { undo: <revision> }` (from that revision on): each with its command, label, time, element count and whether a standing undo took it back. Empty when the host read no history.",
    signature: "ownRevisions(ctx: ScriptContext): readonly { readonly revision: number; readonly command: string; readonly label?: string; readonly committedAt: string; readonly elements: number; readonly undone: boolean }[]",
    example: layout(`    ctx.report("My saved revisions", branches.ownRevisions(ctx).slice(0, 10));`, "{ undo: true }"),
    searchPhrases: ["my saved revisions", "my own revisions", "what did I save", "my last save", "revisions I saved"],
    topics: ["history", "revision", "revisions", "my changes", "own changes", "saved result", "undo"],
  },
  {
    name: "branches.undo",
    summary: "Undo one of your own saved revisions on this branch (default: your newest one that isn't an undo and still stands): the kernel's collaborative undo, previewed like any result (restored, edited and removed elements listed, original ids kept) and applied through `bim_apply_output` as one undo step. Declare `reads: { undo: true }` (or `{ undo: <revision> }`) and make it the script's only edit. Refused, with the kernel's words, when the revision isn't yours or anyone changed the same elements since; undo several revisions newest first. Same as `ctx.edit({ type: \"undo\", revision })`. Returns the revision undone.",
    signature: "undo(ctx: ScriptContext, spec?: { readonly revision?: number }): number",
    example: layout(`    const [latest] = branches.ownRevisions(ctx).filter((r) => r.command !== "undo" && !r.undone);\n    if (!latest) {\n      ctx.report("Nothing of yours to undo", branches.ownRevisions(ctx));\n      return;\n    }\n    const revision = branches.undo(ctx, { revision: latest.revision });\n    ctx.label(\`Undo Rev \${revision}\`);`, "{ undo: true }"),
    searchPhrases: ["undo my change", "undo my last save", "undo a saved script result", "undo revision", "revert my revision", "take back my change", "undo an agent save", "roll back my edit"],
    topics: ["undo", "revert", "roll back", "rollback", "take back", "restore", "original ids", "history", "revision"],
  },
  {
    name: "sightlines.visibility",
    summary: "Line of sight from one eye to target elements: is rooftop equipment or an exhaust discharge hidden behind a parapet or screen from where people stand? The eye stands 5'-6\" above the ground (a length, or a level's elevation; default 0) unless eyeHeight or z is given. Targets by element id, part mark, part category or kind, or system. Samples the eye-facing sides of each target box in the completed active phase. Small gaps can fall between samples. Check unmeasured ids before using a result. Glazed walls, glass and openings are see-through; trees and other buildings block. Per target: hidden / partly_visible / visible, the visible fraction, the blocking ids, and the critical sightline: from the eye to the target's top at its near edge, the screen the lowest clear line grazes, and the clearance (positive: screened by that much; negative: exposed). Reads the whole model: declare reads: { all: true }. Read-only.",
    signature: "visibility(ctx: ScriptContext, spec: SightlineVisibilitySpec): SightlineVisibilityResult",
    example: KIT_EXAMPLE_SOURCES["sightline-study"] ?? "",
    searchPhrases: ["is the rooftop unit visible from the street", "line of sight to rooftop equipment", "prove the equipment is screened by the parapet", "sightline from eye level"],
    topics: ["line of sight", "sightline", "sight line", "visibility", "visible", "hidden", "screening", "screen", "parapet", "rooftop equipment", "rooftop unit", "exhaust discharge", "eye level", "eye height", "viewpoint", "zoning", "planning review", "occlusion", "clearance"],
  },
  {
    name: "sightlines.study",
    summary: "The same test from many viewpoints at once (up to 50, names unique): each viewpoint's sightlines.visibility result, one row per viewpoint and target (verdict, samples seen, grazed screen, clearance in words) and a count of hidden, partly visible and visible. Requires measurable targets in the completed active phase. Declare reads: { all: true }.",
    signature: "study(ctx: ScriptContext, spec: SightlineStudySpec): SightlineStudyResult",
    example: KIT_EXAMPLE_SOURCES["sightline-study"] ?? "",
    searchPhrases: ["line-of-sight study", "viewpoints around the property", "sightline study for planning"],
    topics: ["line of sight", "sightline study", "viewpoints", "visibility study", "screening study", "zoning", "planning review", "rooftop equipment"],
  },
  {
    name: "sightlines.viewpoints",
    summary: "Saves a named eye-level perspective 3D view from each viewpoint of a study, aimed at one target (default the first), cropped to the target and 25 ft round it. The live viewer shows the perspective; a printed 3D view draws square to the camera's direction. Returns the view ids.",
    signature: "viewpoints(ctx: ScriptContext, spec: SightlineViewpointViewsSpec): readonly string[]",
    example: KIT_EXAMPLE_SOURCES["sightline-study"] ?? "",
    topics: ["eye level view", "perspective view", "viewpoint", "3d view", "line of sight", "rendered view", "street view"],
  },
  {
    name: "sightlines.section",
    summary: "A section cut along a target's critical sightline (eye to the target's near top), looking toward the target: the ground, the eye and its height, the dashed sightline to the target's top, the line over the grazed screen's top carried past the target, a SCREENED or EXPOSED dimension between them at the target, and a note with the verdict and samples seen. Picks the largest standard scale that fits about 14 in by 5 in of paper unless scale is given. Returns the section view's id.",
    signature: "section(ctx: ScriptContext, spec: SightlineSectionKitSpec): string",
    example: KIT_EXAMPLE_SOURCES["sightline-study"] ?? "",
    searchPhrases: ["sightline section", "section along the line of sight", "parapet sightline diagram"],
    topics: ["sightline section", "line of sight", "section", "parapet", "screen", "clearance dimension", "eye level", "screened", "exposed"],
  },
  {
    name: "sightlines.table",
    summary: "A static table of a study, ready to place on a sheet with documents.place: viewpoint, element, result, samples seen, the grazed screen with its top above grade, and the sightline at the element's top (screened or exposed by how much). Returns its view id.",
    signature: "table(ctx: ScriptContext, spec: SightlineTableSpec): string",
    example: KIT_EXAMPLE_SOURCES["sightline-study"] ?? "",
    topics: ["sightline table", "line of sight", "visibility summary", "screening table", "schedule", "sheet"],
  },
  {
    name: "rendering.materials",
    summary: "Lists registered PBR materials (including clearcoat, IOR, transmission, sheen, emissive, and external texture map URIs), then the model's own project materials (`project: true`), with optional pattern or search filter. Thermal fields (conductivity, density, specific heat, solar reflectance, emittance) come along when set. Filter by water to inspect ripples and placement settings (example water-features).",
    signature: "materials(ctx: ScriptContext, filter?: RenderingMaterialFilter): readonly RenderingMaterialInfo[]",
    example: layout(`    const mats = rendering.materials(ctx, { pattern: "wood" });\n    ctx.report("Wood PBR materials", { count: mats.length, ids: mats.map((m) => m.id) });`, "{}"),
    topics: ["rendering", "pbr", "materials", "textures", "realistic", "clearcoat", "sheen", "water", "water material"],
  },
  {
    name: "rendering.material",
    summary: "Looks up one registered PBR material by id or case-insensitive name/alias, returning null if unknown.",
    signature: "material(ctx: ScriptContext, id: string): RenderingMaterialInfo | null",
    example: layout(`    ctx.report("Walnut PBR", rendering.material(ctx, "architecture.walnut_wood"));`, "{}"),
    topics: ["rendering", "pbr", "material", "lookup"],
  },
  {
    name: "rendering.layerSets",
    summary: "Lists registered multi-layer material assemblies (`kernel.material_layer_set`), then the model's own project layer sets (`project: true`), with total thickness, ISO 6946 R-value / U-value, exterior/interior finish material ids, and any layer material with no conductivity.",
    signature: "layerSets(ctx: ScriptContext, filter?: RenderingLayerSetFilter): readonly RenderingLayerSetInfo[]",
    example: layout(`    const sets = rendering.layerSets(ctx, { query: "cedar" });\n    ctx.report("Cedar assemblies", sets);`, "{}"),
    topics: ["rendering", "assembly", "layer set", "envelope", "r-value", "u-value", "wall", "slab", "roof"],
  },
  {
    name: "rendering.setMaterial",
    summary: "Validates a registered material id and assigns `values[\"material.id\"]` on one or more elements.",
    signature: "setMaterial(ctx: ScriptContext, elementIds: string | readonly string[], materialId: string): void",
    example: layout(`    const lv = building.level(ctx, { name: "Level 1", elevation: units.m(0) });\n    const w = building.wall(ctx, { level: lv, from: { x: units.m(0), y: units.m(0) }, to: { x: units.m(6), y: units.m(0) }, height: units.m(3), thickness: units.mm(200) });\n    rendering.setMaterial(ctx, w, "architecture.plaster_warm");`, "{ levels: true }"),
    topics: ["rendering", "material", "assign", "finish", "pbr", "water", "pool water"],
  },
  {
    name: "rendering.setLayerSet",
    summary: "Validates a layer set id (an add-on's `kernel.material_layer_set` or the model's own `project.…`) and assigns (or clears with null) `values[\"material.layer_set\"]` on one or more elements, driving automatic exterior/interior/top/bottom 3D face finishes and thermal calcs.",
    signature: "setLayerSet(ctx: ScriptContext, elementIds: string | readonly string[], layerSetId: string | null): void",
    example: layout(`    const lv = building.level(ctx, { name: "Level 1", elevation: units.m(0) });\n    const w = building.wall(ctx, { level: lv, from: { x: units.m(0), y: units.m(0) }, to: { x: units.m(6), y: units.m(0) }, height: units.m(3), thickness: units.mm(200) });\n    rendering.setLayerSet(ctx, w, "architecture.ext_wall_cedar_rainscreen");`, "{ levels: true }"),
    topics: ["rendering", "assembly", "layer set", "multi-face", "thermal", "r-value", "wall", "slab", "roof"],
  },
  {
    name: "rendering.defineMaterial",
    summary: "Saves (or changes) a material of the model's own, `project.<word>`: colour, roughness, metalness, a procedural pattern at a real tile size, and thermal data (conductivity or R per inch, density, specific heat, solar reflectance, emittance) plus credit and licence. A model record: it syncs, branches, merges and undoes, and every reader resolves it (renderer, plan poché, `building.assemblyThermal`, the EnergyPlus compile). Returns its id.",
    signature: "defineMaterial(ctx: ScriptContext, spec: RenderingProjectMaterialSpec): string",
    example: KIT_EXAMPLE_SOURCES["project-materials-assemblies"] ?? "",
    topics: ["project material", "custom material", "define material", "new material", "finish", "stucco", "stone", "tile", "wood", "pbr", "r per inch", "conductivity", "cool roof", "solar reflectance", "emittance", "license", "credit"],
  },
  {
    name: "rendering.defineLayerSet",
    summary: "Saves (or changes) a layered wall, floor or roof assembly of the model's own, `project.<word>`: layers exterior (or top) first, each a material (an add-on's or a project one: every id must exist), a thickness and a function. Assign it with `rendering.setLayerSet`; the outer layer is the rendered surface and the layers give R and U. Returns its id.",
    signature: "defineLayerSet(ctx: ScriptContext, spec: RenderingProjectLayerSetSpec): string",
    example: KIT_EXAMPLE_SOURCES["project-materials-assemblies"] ?? "",
    topics: ["project assembly", "layer set", "wall assembly", "roof assembly", "floor assembly", "wall type", "roof type", "continuous insulation", "ci", "air barrier", "r-value", "u-value", "energy code"],
  },
  {
    name: "rendering.libraryEntry",
    summary: "The material library save body for one of the model's own materials: the definition, credit and licence, never the project. Writes nothing: a person saves it from the Material panel (\"Save to my library\", their own library across their projects). A `community` body is a proposal for the open library that a maintainer reviews: it needs an author and Apache-2.0.",
    signature: "libraryEntry(ctx: ScriptContext, id: string, opts?: RenderingLibraryEntryOptions): Readonly<Record<string, unknown>>",
    example: layout(`    const id = rendering.defineMaterial(ctx, { id: "project.terracotta_tile", name: "Terracotta clay tile", color: "#b5603a", pattern: "tile", tile: units.mm(300), thermalConductivityWPerMK: 1, provenance: { author: "Example designer", license: "Apache-2.0" } });\n    ctx.report("Personal library body", rendering.libraryEntry(ctx, id));\n    ctx.report("Community proposal", rendering.libraryEntry(ctx, id, { scope: "community" }));`, "{}"),
    topics: ["material library", "save to library", "promote material", "share material", "community library", "public library", "license", "apache-2.0", "credit", "author"],
  },
  {
    name: "rendering.removeMaterial",
    summary: "Deletes one of the model's own materials. Refused, naming what uses it, while an element, a type, a part body or a project layer set names it.",
    signature: "removeMaterial(ctx: ScriptContext, id: string): void",
    example: layout(`    const id = rendering.defineMaterial(ctx, { id: "project.sample_paint", name: "Sample paint", color: "#5b7b6f" });\n    rendering.removeMaterial(ctx, id);\n    ctx.report("Removed", rendering.material(ctx, id) === null);`, "{}"),
    topics: ["delete material", "remove material", "project material"],
  },
  {
    name: "rendering.removeLayerSet",
    summary: "Deletes one of the model's own layer sets. Refused, naming what uses it, while an element or a type names it.",
    signature: "removeLayerSet(ctx: ScriptContext, id: string): void",
    example: layout(`    const id = rendering.defineLayerSet(ctx, { id: "project.sample_wall", name: "Sample wall", layers: [{ material: "architecture.cmu_concrete", thickness: units.mm(194), function: "structure" }] });\n    rendering.removeLayerSet(ctx, id);\n    ctx.report("Left", rendering.layerSets(ctx, { query: "project." }).length);`, "{}"),
    topics: ["delete layer set", "remove assembly", "project layer set"],
  },
  {
    name: "rendering.setFaceMaterials",
    summary: "Assigns per-face PBR materials (exterior/interior wall faces, top/bottom slab faces, primary finish, and exteriorSide) on one or more elements.",
    signature: "setFaceMaterials(ctx: ScriptContext, elementIds: string | readonly string[], faces: RenderingFaceMaterialsSpec): void",
    example: layout(`    const lv = building.level(ctx, { name: "Level 1", elevation: units.m(0) });\n    const w = building.wall(ctx, { level: lv, from: { x: units.m(0), y: units.m(0) }, to: { x: units.m(6), y: units.m(0) }, height: units.m(3), thickness: units.mm(200) });\n    rendering.setFaceMaterials(ctx, w, {\n      exterior: "architecture.wood_oak",\n      interior: "architecture.plaster_warm",\n      exteriorSide: "left",\n    });`, "{ levels: true }"),
    topics: ["rendering", "materials", "multi-face", "exterior", "interior", "slab", "wall", "finish"],
  },
  {
    name: "rendering.attachVisualAsset",
    summary: "Attaches a validated glTF/GLB (including Draco/KTX2 compressed) visualAsset mesh to an existing part_type while keeping its parametric fallback geometry, connectors, and params intact.",
    signature: "attachVisualAsset(ctx: ScriptContext, partTypeId: string, asset: RenderingVisualAssetSpec): void",
    example: layout(`    const b = parts.part("Lounge Chair", { type: "Accent", category: "generic" });\n    b.box({ length: units.mm(780), width: units.mm(820), height: units.mm(760) });\n    ctx.edit({ type: "save_part_types", types: [{ typeId: "studio:lounge-chair@1", definition: b.build() }] });\n    rendering.attachVisualAsset(ctx, "studio:lounge-chair@1", {\n      uri: "https://assets.example.com/models/lounge-chair.glb",\n      format: "glb",\n      scale: 1,\n    });`, "{}"),
    topics: ["rendering", "gltf", "glb", "draco", "ktx2", "visual asset", "furniture", "mesh", "part_type", "realistic"],
  },
  {
    name: "rendering.realisticView",
    summary: "Creates a saved perspective 3D view with `visualStyle: \"realistic\"`, exact eye/target camera coordinates, and optional persisted lighting/atmosphere (lightingPreset, localTimeHours, dayOfYear, exposureOffset, or full ViewAtmosphere).",
    signature: "realisticView(ctx: ScriptContext, spec: RenderingRealisticViewSpec): string",
    example: layout(`    const viewId = rendering.realisticView(ctx, {\n      name: "3D — Exterior Hero (Realistic)",\n      eye: [units.m(24), units.m(-14), units.m(7)],\n      target: [units.m(10), units.m(6), units.m(2.5)],\n      fovDeg: 45,\n      lightingPreset: "afternoon",\n      localTimeHours: 16.5,\n      dayOfYear: 172,\n      exposureOffset: 0.1,\n    });\n    ctx.report("Created realistic view", { viewId });`, "{}"),
    topics: ["rendering", "realistic", "photorealistic", "hdri", "exr", "csm", "shadow", "shadows", "cascaded shadows", "sky", "sun", "3d view", "camera", "perspective", "presentation", "atmosphere", "lighting", "exposure"],
  },
  {
    name: "rendering.walkthroughPreset",
    summary: "Creates a saved realistic eye-level walkthrough 3D view centered inside a room or space (default 1.68 m eye height) ready for first-person Game Walk. Optional walkProfile sets probe bands above the floor and a maximum step. Samples can miss thin obstacles.",
    signature: "walkthroughPreset(ctx: ScriptContext, spec: RenderingWalkthroughPresetSpec): string",
    example: layout(`    ctx.note({ publicNote: "Preview a low-body approach in an example room." });\n    const lv = building.level(ctx, { name: "Walk preview", elevation: units.m(0) });\n    const roomId = building.room(ctx, { level: lv, number: "101", name: "Reception", outline: [{ x: units.m(0), y: units.m(0) }, { x: units.m(8), y: units.m(0) }, { x: units.m(8), y: units.m(6) }, { x: units.m(0), y: units.m(6) }] });\n    const viewId = rendering.walkthroughPreset(ctx, {\n      roomId,\n      eyeHeight: units.m(1.2),\n      walkProfile: { bands: [units.mm(50), units.mm(740)], maxStep: units.mm(13) },\n      lookDirectionDeg: 35,\n    });\n    ctx.report("Walkthrough view", { viewId });`, "{ levels: true }"),
    topics: ["rendering", "walkthrough", "game walk", "low body", "walk profile", "probe bands", "step height", "walkProfile", "maxStep", "first-person", "camera", "interior", "realistic"],
  },
  {
    name: "rendering.exportGlbSummary",
    summary: "Builds a kernel glTF 2.0 binary (.glb) mesh scene for the model, level, or element subset and returns byte/node/material/triangle counts and optional capped base64.",
    signature: "exportGlbSummary(ctx: ScriptContext, opts?: RenderingExportGlbSummaryOptions): RenderingGlbExportSummary",
    example: layout(`    const lv = building.level(ctx, { name: "Level 1", elevation: units.m(0) });\n    building.wall(ctx, { level: lv, from: { x: units.m(0), y: units.m(0) }, to: { x: units.m(6), y: units.m(0) }, height: units.m(3), thickness: units.mm(200) });\n    const summary = rendering.exportGlbSummary(ctx, { detail: "medium", includeBase64: false });\n    ctx.report("GLB export summary", summary);`, "{ levels: true }"),
    topics: ["rendering", "glb", "gltf", "export", "blender", "unreal", "twinmotion"],
  },
  {
    name: "rendering.visualAssets",
    summary: "Lists registered cross-trade 3D visual assets (`kernel.visual_asset`, including curated electrical, mechanical, plumbing, architecture, and site assets) with compact metadata.",
    signature: "visualAssets(ctx: ScriptContext, filter?: VisualAssetFilter): readonly RenderingVisualAssetSummary[]",
    example: layout(`    const mep = rendering.visualAssets(ctx, { domain: "electrical" });\n    ctx.report("Electrical visual assets", { count: mep.length, ids: mep.map((a) => a.id) });`, "{}"),
    topics: ["rendering", "visual asset", "library", "glb", "mep", "cable tray", "conduit", "trees", "vegetation", "catalog"],
  },
  {
    name: "rendering.visualAsset",
    summary: "Resolves one registered `kernel.visual_asset` entry by id or case-insensitive name, including its full `.glb`/`.gltf` URI and dimensions.",
    signature: "visualAsset(ctx: ScriptContext, id: string): RenderingVisualAssetDetail | null",
    example: layout(`    const asset = rendering.visualAsset(ctx, "electrical.cable_tray_ladder");\n    ctx.report("Asset lookup", asset ? { id: asset.id, name: asset.name, boundsMm: asset.boundsMm } : null);`, "{}"),
    topics: ["rendering", "visual asset", "library", "glb", "lookup"],
  },
  {
    name: "rendering.attachLibraryAsset",
    summary: "Attaches a registered curated or add-on visual asset from `kernel.visual_asset` directly to an existing `part_type` by asset id.",
    signature: "attachLibraryAsset(ctx: ScriptContext, partTypeId: string, assetId: string, opts?: AttachLibraryAssetOptions): void",
    example: layout(`    const b = parts.part("Switchgear", { type: "480V Main", category: "electrical_equipment" });\n    b.box({ length: units.mm(1800), width: units.mm(960), height: units.mm(2280) });\n    ctx.edit({ type: "save_part_types", types: [{ typeId: "studio:switchgear@1", definition: b.build() }] });\n    rendering.attachLibraryAsset(ctx, "studio:switchgear@1", "electrical.switchgear_cabinet");`, "{}"),
    topics: ["rendering", "visual asset", "library", "part_type", "glb", "mep", "switchgear"],
  },
  {
    name: "rendering.solarPosition",
    summary: "Computes deterministic solar altitude, azimuth, sunrise, and sunset for the model's georeferenced site location and True North.",
    signature: "solarPosition(ctx: ScriptContext, spec: SolarPositionSpec): SolarPosition",
    example: layout(`    const sun = rendering.solarPosition(ctx, { localTimeHours: 16.5, month: 6, day: 21 });\n    ctx.report("sun", { alt: sun.altitudeDeg, az: sun.azimuthTrueDeg, sunset: sun.sunsetHour });`, "{}"),
    topics: ["rendering", "solar", "sun", "atmosphere", "time of day", "ephemeris", "shadows", "golden hour"],
  },
  {
    name: "rendering.setSiteContext",
    summary: "Authors georeferenced site visual context on the model's SiteElement: terrain-draped imagery, surrounding context massing blocks, and GPU-instanced site scatter groups (trees, bollards, vegetation).",
    signature: "setSiteContext(ctx: ScriptContext, spec: SiteContextSpec): SiteVisualContext",
    example: layout(`    rendering.setSiteContext(ctx, {\n      surroundingMassing: [{\n        id: "neighbor-west",\n        label: "West Office Building",\n        footprint: [\n          { x: units.m(-30), y: units.m(-10) },\n          { x: units.m(-16), y: units.m(-10) },\n          { x: units.m(-16), y: units.m(14) },\n          { x: units.m(-30), y: units.m(14) },\n        ],\n        height: units.m(14),\n      }],\n      scatterGroups: [{\n        id: "street-trees",\n        assetId: "civil.deciduous_tree",\n        instances: [\n          { x: units.m(-6), y: units.m(-8), scale: 1.0 },\n          { x: units.m(12), y: units.m(-8), scale: 1.15 },\n        ],\n      }],\n    });`, "{}"),
    topics: ["rendering", "site", "context", "massing", "trees", "vegetation", "scatter", "imagery", "landscape", "surrounding"],
  },
  {
    name: "rendering.setViewAtmosphere",
    summary: "Persists or clears saved 3D lighting, solar date/time, HDRI environment, exposure offset, emitter dimmer/CCT, and site-context visibility (`ViewAtmosphere`) on an existing saved 3D view.",
    signature: "setViewAtmosphere(ctx: ScriptContext, viewId: string, atmosphere: ViewAtmosphere | null): void",
    example: layout(`    const viewId = rendering.realisticView(ctx, {\n      name: "3D — Dusk Hero",\n      eye: [units.m(24), units.m(-14), units.m(7)],\n      target: [units.m(10), units.m(6), units.m(2.5)],\n    });\n    rendering.setViewAtmosphere(ctx, viewId, {\n      lightingPreset: "dusk",\n      useSolarTime: true,\n      localTimeHours: 19.5,\n      dayOfYear: 172,\n      exposureOffset: 0.25,\n      emitterDimmer: 1.4,\n      emitterColorTempK: 3000,\n    });`, "{}"),
    topics: ["rendering", "atmosphere", "lighting", "lightingPreset", "exposure", "hdri", "solar", "time of day", "view", "still"],
  },
  {
    name: "rendering.stillSpec",
    summary: "Validates and builds a deterministic high-resolution still render specification (1080p/1440p/4K UHD, PNG/JPEG/WebP or 16-bit HDR EXR, realtime or progressive studio/path-traced samples).",
    signature: "stillSpec(ctx: ScriptContext, spec?: StillSpecInput): StillRenderSpec",
    example: layout(`    const still = rendering.stillSpec(ctx, {\n      preset: "uhd_4k",\n      format: "exr",\n      samples: 64,\n      backendId: "viewer.pathtracer",\n      filename: "campus-hero-4k.exr",\n    });\n    ctx.report("Still spec", still);`, "{}"),
    topics: ["rendering", "still", "pathtracer", "path tracing", "4k", "exr", "hdr", "png", "capture", "screenshot"],
  },
  {
    name: "rendering.cameraPath",
    summary: "Validates and builds a smooth multi-keyframe Catmull-Rom `CameraPath` with typed eye/target coordinates, FOV, easing, and optional solar/atmosphere transitions for flythrough previews and video export.",
    signature: "cameraPath(ctx: ScriptContext, spec: CameraPathSpecInput): CameraPath",
    example: layout(`    const path = rendering.cameraPath(ctx, {\n      name: "Campus Golden Hour Orbit",\n      fps: 30,\n      keyframes: [\n        { timeSec: 0, eye: [units.m(24), units.m(-14), units.m(7)], target: [units.m(10), units.m(6), units.m(2.5)], atmosphere: { localTimeHours: 14, useSolarTime: true } },\n        { timeSec: 6, eye: [units.m(18), units.m(-18), units.m(5)], target: [units.m(10), units.m(6), units.m(2.5)], atmosphere: { localTimeHours: 17.5, useSolarTime: true } },\n      ],\n    });\n    ctx.report("Camera path", path);`, "{}"),
    topics: ["rendering", "flythrough", "cameraPath", "video", "animation", "keyframe", "walkthrough", "orbit"],
  },
  {
    name: "rendering.saveFlythrough",
    summary: "Saves a presentation flythrough video in the model: shots (saved 3D views or eye/target), travel and hold seconds, a caption per shot, full-frame title cards and a soundtrack address. It is stored on a 3D view that Render Export lists, previews and exports as WebM with captions burned in and the soundtrack mixed in. Returns the view id; the same id replaces it.",
    signature: "saveFlythrough(ctx: ScriptContext, spec: FlythroughSpecInput): string",
    example: layout(`    const aerial = rendering.realisticView(ctx, { name: "Aerial", eye: [units.ft(-140), units.ft(-160), units.ft(150)], target: [units.ft(70), units.ft(30), units.ft(10)] });\n    const gym = rendering.realisticView(ctx, { name: "Fitness", eye: [units.ft(86), units.ft(30), units.ft(5.5)], target: [units.ft(150), units.ft(30), units.ft(2)], fovDeg: 60 });\n    rendering.saveFlythrough(ctx, {\n      name: "Riverside Commons — Presentation",\n      shots: [\n        { view: aerial, caption: "Riverside Commons: 196 homes over shops" },\n        { view: gym, travelSec: 6, holdSec: 2, caption: "Fitness overlooks the pool deck" },\n      ],\n      titleCards: [{ title: "Riverside Commons", subtitle: "Planning review", durationSec: 3 }],\n      soundtrack: { uri: "https://media.example.com/theme.mp3", volume: 0.7 },\n    });`, "{ kinds: [\"view\"] }"),
    topics: ["rendering", "flythrough", "fly-through", "fly through", "presentation", "video", "movie", "animation", "walkthrough", "tour", "storyboard", "shots", "caption", "captions", "subtitle", "title card", "soundtrack", "music", "audio", "webm", "render video", "export video", "county", "planning"],
  },
  {
    name: "rendering.flythroughs",
    summary: "Lists the model's saved presentation flythroughs with their video length, shots (label, caption, time, hold, camera), title cards and soundtrack.",
    signature: "flythroughs(ctx: ScriptContext): readonly SavedFlythroughInfo[]",
    example: layout(`    ctx.report("Flythroughs", rendering.flythroughs(ctx).map((f) => ({ name: f.name, seconds: f.durationSec, captions: f.shots.map((s) => s.caption) })));`, "{ kinds: [\"view\"] }"),
    topics: ["rendering", "flythrough", "presentation", "video", "storyboard", "captions", "list", "read back"],
  },
  {
    name: "rendering.setMaterialUv",
    summary: "Sets or clears per-element texture UV scale, offset, and rotation overrides (`material.uv_*`) to align brick courses, tile joints, or wood grain in 3D rendering.",
    signature: "setMaterialUv(ctx: ScriptContext, elementIds: string | readonly string[], uv: MaterialUvInput | null): void",
    example: layout(`    const lv = building.level(ctx, { name: "Level 1", elevation: units.m(0) });\n    const wallId = building.wall(ctx, { level: lv, from: { x: units.m(0), y: units.m(0) }, to: { x: units.m(6), y: units.m(0) }, height: units.m(3), thickness: units.mm(200) });\n    rendering.setMaterialUv(ctx, [wallId], { scaleU: 1.5, scaleV: 1.5, offsetU: 0.25, rotationDeg: 0 });`, "{ levels: true }"),
    topics: ["rendering", "uv", "texture", "scale", "offset", "rotation", "tile", "brick", "material"],
  },
  {
    name: "rendering.importSiteBuildingsGeoJson",
    summary: "Ingests a WGS84 GeoJSON FeatureCollection of surrounding building footprints into `site.visualContext.surroundingMassing`, parsing OSM height/levels tags and anchoring to `site.location` + `trueNorthDeg`.",
    signature: "importSiteBuildingsGeoJson(ctx: ScriptContext, geojson: unknown, opts?: ImportSiteBuildingsGeoJsonOptions): { readonly count: number; readonly ids: readonly string[] }",
    example: layout(`    const geojson = { type: "FeatureCollection", features: [{ type: "Feature", id: "b1", properties: { name: "West Office", height: "12" }, geometry: { type: "Polygon", coordinates: [[[-77.4366, 37.5409], [-77.4363, 37.5409], [-77.4363, 37.5411], [-77.4366, 37.5411], [-77.4366, 37.5409]]] } }] };\n    const res = rendering.importSiteBuildingsGeoJson(ctx, geojson, { origin: { latitudeDeg: 37.5407, longitudeDeg: -77.436 }, defaultHeight: units.m(10), excludeRadius: units.m(10) });\n    ctx.report("Imported context buildings", res.count);`, "{}"),
    topics: ["rendering", "site", "context", "geojson", "osm", "buildings", "massing", "georeference"],
  },
  {
    name: "rendering.importSiteDemGrid",
    summary: "Converts a WGS84 gridded DEM elevation raster into a native `civil.grading_surface` TIN anchored to `site.location`.",
    signature: "importSiteDemGrid(ctx: ScriptContext, demGrid: DemElevationGrid, opts?: ImportSiteDemGridOptions): { readonly surfaceId: string; readonly pointCount: number }",
    example: layout(`    const demGrid = { cols: 2, rows: 2, boundsWgs84: { south: 37.5404, west: -77.4364, north: 37.541, east: -77.4356 }, elevationsM: [0, 0.5, 0.2, 0.8] };\n    const res = rendering.importSiteDemGrid(ctx, demGrid, { origin: { latitudeDeg: 37.5407, longitudeDeg: -77.436 }, name: "Existing Ground (DEM)", role: "existing" });\n    ctx.report("DEM TIN points", res.pointCount);`, "{}"),
    topics: ["rendering", "site", "context", "dem", "terrain", "elevation", "tin", "grading"],
  },
  {
    name: "rendering.setSiteImageryGeoBounds",
    summary: "Anchors a georeferenced aerial/ortho photo to the site (`site.visualContext.imageryDrape`): it drapes on the grading surface/terrain in 3D, draws under a floor plan's linework where `documents.setView(ctx, plan, { siteImagery: { opacityPct, halftone } })` switches it on, and prints on that plan's sheets with its credit line. Give a north-up image's `boundsWgs84`, or a grid-north-up image's `boundsProjected` in the site CRS (State Plane ftUS, UTM m; `projectedOrigin` when the model has no shared coordinates). The picture turns by `-trueNorthDeg`. `uri`: https:// (served with CORS), /-relative, or a data:image/png|jpeg URI up to 200 000 characters. Carry `attribution`, `provider`, `capturedOn`, `license`. Use public-domain imagery (USDA NAIP, USGS, county orthos); Google Maps/Earth imagery may not be copied in: a future `google.map_tiles` provider needs the firm's own Map Tiles API key and Google's terms (streamed, never stored). Worked example: `site-aerial-drape`.",
    signature: "setSiteImageryGeoBounds(ctx: ScriptContext, spec: SiteImageryGeoBoundsSpec): SiteImageryDrape",
    example: layout(`    rendering.setSiteImageryGeoBounds(ctx, { origin: { latitudeDeg: 37.5407, longitudeDeg: -77.436 }, uri: "https://example.com/site-ortho.jpg", boundsWgs84: { south: 37.539, west: -77.438, north: 37.542, east: -77.434 }, opacity: 0.9, attribution: "USDA NAIP 2023, public domain", provider: "usgs.naip", capturedOn: "2023-06", license: "public-domain" });
    const plan = documents.planView(ctx, { level: "Site", name: "Site Plan - Aerial", scale: 240 });
    documents.setView(ctx, plan, { siteImagery: { opacityPct: 55, halftone: true } });`, "{ levels: true }"),
    topics: ["rendering", "site", "context", "imagery", "ortho", "orthophoto", "aerial", "satellite", "wgs84", "naip", "google maps", "google earth", "map tiles", "photorealistic", "drape", "terrain", "underlay", "site plan", "state plane", "projected", "survey", "basemap"],
  },
  {
    name: "rendering.addSurfaceDecal",
    summary: "Places or updates a projected 3D surface decal (signage, artwork, striping, or pavement marking) on `site.visualContext.decals`.",
    signature: "addSurfaceDecal(ctx: ScriptContext, spec: SurfaceDecalInput): SurfaceDecal",
    example: layout(`    rendering.addSurfaceDecal(ctx, { id: "lobby-sign", label: "Lobby Sign", kind: "signage", imageUri: "preset:signage", position: [units.m(4), units.m(0.02), units.m(2.1)], normal: [0, -1, 0], width: units.m(1.8), height: units.m(0.6) });`, "{}"),
    topics: ["rendering", "decal", "signage", "artwork", "marking", "pavement", "surface"],
  },
  {
    name: "rendering.removeSurfaceDecal",
    summary: "Removes a projected 3D surface decal by id from `site.visualContext.decals`.",
    signature: "removeSurfaceDecal(ctx: ScriptContext, decalId: string): boolean",
    example: layout(`    const removed = rendering.removeSurfaceDecal(ctx, "lobby-sign");\n    ctx.report("Removed decal", removed);`, "{}"),
    topics: ["rendering", "decal", "signage", "remove"],
  },
  {
    name: "rendering.setMaterialPlanarReflection",
    summary: "Enables, tunes, or clears real-time planar reflections (`material.planar_reflection` + opacity) on one or more elements (mirrors, water basins, polished floors).",
    signature: "setMaterialPlanarReflection(ctx: ScriptContext, elementIds: string | readonly string[], spec: MaterialPlanarReflectionInput | null): void",
    example: layout(`    const lv = building.level(ctx, { name: "Level 1", elevation: units.m(0) });\n    const mirrorWallId = building.wall(ctx, { level: lv, from: { x: units.m(0), y: units.m(0) }, to: { x: units.m(4), y: units.m(0) }, height: units.m(3), thickness: units.mm(150) });\n    rendering.setMaterialPlanarReflection(ctx, mirrorWallId, { enabled: true, opacity: 0.85 });`, "{ levels: true }"),
    topics: ["rendering", "material", "reflection", "mirror", "water", "planar"],
  },
];

export const KIT_ENTRIES: readonly KitEntry[] = KIT_ENTRIES_ALL;

// Keep the literal titles for the planning catalogue without narrowing the public recipe API.
function defineRecipes<const Name extends string>(rows: readonly (KitRecipe & { readonly name: Name })[]) {
  return rows;
}

const authoredRecipes = defineRecipes([
  {
    name: "Verify a saved edit",
    task: "verification",
    summary: "Check what bim_apply_output saved using an independent read of the same model and revision.",
    steps: [
      "Check and preview the verify-saved-edit example on Showcase. Expect two new records, a draft note on G-025 and its Storybook entry.",
      "After approval, use apply_with.args unchanged. Compare verification.evidence.read_revision and saved_revision. A verification_note means the save could not be verified.",
      "Review different_values, missing or additional IDs and introduced findings. If anything differs, inspect the saved model before reporting success.",
    ],
    uses: ["ctx.edit", "ctx.report", "documents.sheet"],
    topics: ["verify saved edit", "post-apply verification", "readback", "preservation", "bim_apply_output"],
    example: KIT_EXAMPLE_SOURCES["verify-saved-edit"]!,
  },
  {
    name: "Pool, fountain or pond (water as a material)",
    task: "realistic rendering",
    summary: "A body of water is a basin floor with a slab of water over it whose top is the water line. A water material on that slab (civil.water_pool, civil.water_pond, civil.water_fountain, civil.water_retention) is see-through in realistic views (IOR 1.33, tinted with depth), a flat colour in shaded ones, and draws the water symbol in plan.",
    steps: [
      "Basin: building.floor with classId civil.basin_base for the basin floor with baseOffset below the level (a pool 5 ft down; tile it), and building.walls round it with base: { offset } and a height up to the deck's underside. Use classId civil.site_surface for the deck and lawn. Cut the deck with holes: [basin outline]. A pond needs no walls: a thick ground slab (the lawn) with the pond cut out of it is the bank.",
      "Water: building.floor with classId civil.water_body for separate volume takeoff outside building floor area, over the same outline with baseOffset = the water line (6 in. below a pool deck) and thickness = the depth to the floor; then rendering.setMaterial(ctx, waterSlab, \"civil.water_pool\") (validated) or pass material directly.",
      "rendering.materials(ctx, { pattern: \"water\" }) lists the water materials; for a liquid body use supportsPlacement: false. Use ripples (still, gentle or agitated) for texture and surfaceHatch \"water\" for the plan symbol. A top finish alone leaves the supporting slab intact.",
      "Plans: give the view a viewBottom below the basin floor to see it. Realistic: rendering.realisticView. A rectangular pool may add rendering.setMaterialPlanarReflection; not an irregular pond (the reflection covers its bounding rectangle).",
    ],
    uses: ["building.floor", "building.walls", "rendering.materials", "rendering.setMaterial", "rendering.realisticView", "documents.planView"],
    topics: ["water", "water material", "pool", "swimming pool", "pool basin", "fountain", "pond", "retention basin", "detention pond", "water line", "amenity deck", "refraction", "water hatch"],
    example: KIT_EXAMPLE_SOURCES["water-features"]!,
  },
  {
    name: "Part definition",
    task: "parts",
    example: part(`${BOX}\n    ctx.parts.define("acme.box.24", b.build());`),
    summary: "The part-type definition a part script returns (what PartBuilder.build() makes and bim_save_part_type saves); never write one by hand, build it.",
    steps: [
      "{ familyName, typeName, category, description?, typeParams: [{ name, label, kind: length|number|text|boolean|choice, unit? }], typeValues: { name: value (lengths in mm) }, instanceParams: [], connectors: [...], geometry: [], symbol: [], tagFields: [\"mark\", \"type_name\"], source: { kind: \"script\", key?, version? }, model?, clearances? }.",
      "connectors[]: { id, label, domain (duct | pipe | electrical | …), systemKind, position: [x, y, z] mm, direction: [x, y, z] out of the part, shape: rect | round | none, width/height or diameter, flowDirection?, endType?, voltage?, poles? }.",
      "model (solid program, schema 2): { schema: 2, id, referencePlanes, sketches (points, lines, arcs, circles, fixed by constraints), profiles ({ sketch, outer: { edges }, holes? }), features (extrude | revolve | sweep | loft | imported | pattern | mirror, each join | cut | intersect, visibility per detail level), symbols (per view and detail level), planDisplay, types }.",
      "source.kind is \"script\" for every part a script makes; bim_save_part_type fills key and version with the saved script version.",
    ],
    uses: ["parts.part", "PartBuilder.build", "PartBuilder.draft"],
    topics: ["part definition", "part type definition", "definition shape", "bim_part_definition_example", "what does build return"],
  },
  {
    name: "Rooftop unit",
    task: "equipment",
    example: route(`    const rtu = equipment.place(ctx, { level: "L1", type: "starter.rtu", at: { x: units.ft(20), y: units.ft(20) }, mark: "RTU-1" });\n    routes.along(ctx, { level: "L1", domain: "duct", size: routes.rect(units.in(20), units.in(12)), system: { id: "sa-1", kind: "supply_air" }, from: rtu.connector("supply"), points: [{ x: units.ft(20), y: units.ft(5) }] });\n    routes.along(ctx, { level: "L1", domain: "duct", size: routes.rect(units.in(20), units.in(12)), system: { id: "ra-1", kind: "return_air" }, from: rtu.connector("return"), points: [{ x: units.ft(28), y: units.ft(20) }] });`),
    needsModelContent: true,
    summary: "Make an RTU part type, save it, then place it on the roof and duct it.",
    steps: [
      "Part script (start from the starter.rooftop_unit library script): extrude the curb (a rectangle with a hole), the casing on it, cut the section seams and access-panel recesses, extrude handles and pattern them, pattern the condenser fan guards on top, a louvred outside-air hood; connectorAt / connector for supply and return (duct, rect, bottom), outside air, gas, power (shape none) and the condensate drain; data fields (weight, curb size) as param(); clearance for service; symbol(\"coarse\") for the plan. ctx.parts.define per size. Preview (the pictures are drawn from the solid), then bim_save_part_type.",
      "Layout script: equipment.place on the roof level with the saved type id and onSlab; routes.along from placed.connector(\"supply\") and (\"return\") down into the building.",
    ],
    uses: ["parts.part", "PartBuilder.extrude", "PartBuilder.cut", "PartBuilder.pattern", "PartBuilder.connectorAt", "PartBuilder.symbol", "ctx.parts.define", "equipment.place", "routes.along"],
    topics: ["rooftop unit", "rtu", "packaged unit", "hvac unit", "make a rooftop unit"],
  },
  {
    name: "Water heater",
    task: "equipment",
    example: route(`    const wh = equipment.place(ctx, { level: "L1", type: "starter.water_heater", at: { x: units.ft(5), y: units.ft(5) }, mark: "WH-1" });\n    routes.along(ctx, { level: "L1", domain: "pipe", size: routes.pipe(units.in(0.75), "copper"), system: { id: "dhw-1", kind: "domestic_hot_water" }, from: wh.connector("hot"), points: [{ x: units.ft(15), y: units.ft(5) }] });`),
    needsModelContent: true,
    summary: "A tank water heater with cold, hot and gas connectors, placed and piped.",
    steps: ["Part script (starter.water_heater): a revolved jacket with domed head, a drain valve and a relief valve; connectors on top for cold and hot water (pipe), gas or power by fuel, a flue (duct, round) and the T&P discharge. Save it.", "Layout script: equipment.place, then routes.along from each connector to the mains (routes.atRunEnd or a branch)."],
    uses: ["parts.part", "PartBuilder.revolve", "PartBuilder.cylinder", "PartBuilder.connector", "equipment.place", "routes.along", "routes.branch"],
    topics: ["water heater", "tank", "domestic hot water"],
  },
  {
    name: "Piece-mark schedule with summed quantities",
    task: "schedules",
    summary: "One row per piece mark with a count and each mark's summed length and volume, the way a precast or steel piece schedule reads. A total column on a grouped row shows the aggregate of its pieces, never <varies>.",
    steps: [
      'documents.schedule with classes (e.g. ["struct.column"]), columns ["mark", "qto.length", "qto.volume"], groups: ["mark"], itemize: false and totals: true. The count column is added for you.',
      "Every column whose field adds (qto.length, qto.area, qto.volume, area, airflow…) gets total: true: each grouped row shows the sum of its own elements, the grand total row the sum of all. Columns without a total keep the members' shared value or <varies>.",
      "documents.scheduleRows reads each grouped row's summed cells (SI numbers in cells, formatted text in display) and the grand totals. A summed cell on a row of several elements refuses an edit: itemize to edit each piece.",
    ],
    uses: ["documents.schedule", "documents.scheduleRows", "building.column"],
    topics: ["piece mark", "piece-mark schedule", "precast schedule", "grouped schedule", "grouped totals", "sum on grouped row", "itemize false", "combined rows", "calculate totals", "<varies>", "qto.volume", "volume per mark", "count per mark"],
    example: KIT_EXAMPLE_SOURCES["piece-mark-schedule"]!,
  },
  {
    name: "Add or edit a feeder type in a feeder schedule",
    task: "electrical",
    summary: "Edit the shared catalog record by mark. Feeder schedules read the type, count its links and leave individual conductor overrides in place.",
    steps: [
      'Read ctx.read("electrical.catalog", { kind: "feeder_types" }) for the available marks. Read the original service_catalog entry before changing it.',
      'Use ctx.edit with save_catalog_entry and type "feeder_type" to add a mark or update its entry. Preserve conduitBelowGrade and basis on unrelated edits.',
      'Use documents.formSchedule with kind "feeder" for a new schedule. On a placed schedule, Edit template can show {description} as remarks.',
    ],
    uses: ["ctx.read", "ctx.edit", "documents.formSchedule"],
    topics: ["feeder schedule", "feeder type", "add feeder type", "edit feeder type", "save_catalog_entry", "electrical catalog", "feeder remarks"],
    example: KIT_EXAMPLE_SOURCES["feeder-schedule"]!,
    needsModelContent: true,
  },
  {
    name: "Electrical panel and panel schedule",
    task: "electrical",
    example: layout(`${CIRCUITED}\n    const loads = ctx.read<{ connectedVa: number; perPhase: readonly { phase: string; va: number }[] }>("electrical.loads", { panel: "LP-1", nec_edition: "2023" });\n    ctx.label(\`LP-1: \${Math.round(loads.connectedVa)} VA (\${loads.perPhase.map((p) => \`\${p.phase} \${Math.round(p.va)}\`).join(", ")})\`);`),
    summary: "A panelboard, receptacles by code spacing, circuits from a room template, and the panel's loads per phase, in one script.",
    steps: [
      "equipment.place a starter panelboard (parts.starterTypes(ctx, \"panelboard\") lists them).",
      "ctx.propose(\"electrical.receptacles\") on the rooms, then ctx.acceptGhosts.",
      "Save a room template (save_catalog_entry, type circuit_template); ctx.read(\"electrical.circuit_template_plan\") plans the circuits for whole rooms and ctx.editSteps sends them.",
      "One circuit by hand: each circuit is a service link from the panel to the devices it feeds, sent with ctx.edit({ type: \"create_service_link\", sourceId: panel.id, positions: [1], members: [{ elementId, connector: \"power\" }], electrical: { ratingA: 20 } }) (bim_script_reference({ command: \"create_service_link\" }) lists its fields).",
      "ctx.read(\"electrical.loads\") for connected and demand loads per phase, \"electrical.rebalance_plan\" to even the phases, \"electrical.check\" for overloads and unbalance, and \"electrical.feeder_proposal\" for feeder sizing. All three code-aware reads resolve demand factors in unified code-of-record order: explicit nec_edition -> model code_of_record.electrical -> model jurisdiction -> connected-load-only fallback (feeder_proposal requires an NEC edition from one of the first three). A panel schedule is a form: make it with documents.formSchedule and documents.place it on an E sheet. documents.editSchedule refuses a form; use it on list schedules such as the lighting fixture schedule.",
      "electrical.feeder_proposal refuses a board with incomplete loads or no load (0 VA) instead of proposing the smallest feeder. For a fed board it returns `installed` (link, breakerA, conductors, feederType) and `comparison: { installedBreakerA, proposedBreakerA, smallerThanInstalled }`; a proposal smaller than the installed breaker leads `issues` with a warning. Never replace an installed feeder from the proposal alone.",
    ],
    uses: ["equipment.place", "ctx.propose", "ctx.acceptGhosts", "ctx.read", "ctx.editSteps", "documents.place"],
    topics: ["electrical panel", "panelboard", "panel schedule", "circuits", "circuit", "panel loads", "receptacles", "electrical.loads", "electrical.check", "electrical.feeder_proposal", "code_of_record", "nec_edition", "installed feeder", "installed breaker", "proposed vs installed"],
  },
  {
    name: "What is on each circuit of a panel",
    task: "electrical",
    example: layout(`    const mark = "LP-1"; // Use "MDP" on Showcase to see incomplete feeders.
    const matches = ctx.model.ofKind("part").filter((p) => p.mark === mark);
    if (matches.length > 1) throw new Error("Multiple parts have mark " + mark + ". Choose a unique panel mark.");
    const panel = matches[0];
    if (!panel) throw new Error("No panel " + mark + " in this model.");
    type Circuit = { id: string; trade: string; adapter?: string; description: string; source: { elementId: string; positions: number[] }; members: { elementId: string }[] };
    const links = ctx.model.ofKind("service_link") as unknown as Circuit[];
    const circuits = links.filter((l) => l.source.elementId === panel.id && (l.adapter ?? l.trade) === "electrical");
    type Row = { linkId: string; connected_load_complete: boolean; connected_load_va?: number; unquantified_loads?: number; connected_load?: string };
    const loads = ctx.read<{ nodeId: string; recordedVa: number; complete: boolean; links: readonly Row[] }>("electrical.load_inventory", { panel: panel.id });
    if (loads.nodeId !== panel.id) throw new Error("The load report belongs to a different panel. Check the panel name and ID.");
    const inventory = new Map(loads.links.map((l) => [l.linkId, l] as const));
    const rows = circuits.map((c) => {
      const facts = inventory.get(c.id);
      const va = facts?.connected_load_va;
      const complete = facts?.connected_load_complete === true && va !== undefined;
      return {
        linkId: c.id, slots: c.source.positions.join(", "), description: c.description,
        devices: c.members.length, deviceIds: c.members.map((m) => m.elementId),
        connected_load_complete: complete, unquantified_loads: facts?.unquantified_loads,
        connectedVa: complete ? Math.round(va) : null,
        reason: complete ? undefined : facts?.connected_load ?? "Missing load evidence",
      };
    });
    // Leave room for the full-panel result in ctx.report's 16 KB. A UTF-16 code unit takes at most three UTF-8 bytes.
    const firstCircuit = 0; // For the next page set this to nextCircuit.
    const page = [];
    let remaining = 4500;
    for (const row of rows.slice(firstCircuit)) {
      const detail = JSON.stringify(row).length > 4400
        ? { ...row, deviceIds: undefined, members: "Read this linkId with bim_query_elements for device IDs." }
        : row;
      const chars = JSON.stringify(detail).length + 1;
      if (chars > remaining) break;
      page.push(detail);
      remaining -= chars;
    }
    ctx.report(mark + " circuits", page);
    const complete = loads.complete && rows.length === inventory.size && rows.every((r) => r.connected_load_complete);
    ctx.report(mark + (complete ? " connected load, VA" : " recorded inventory only, VA (incomplete)"), Math.round(loads.recordedVa));
    if (page.length < rows.length) {
      const next = firstCircuit + page.length;
      ctx.report("Circuit page", { firstCircuit, shown: page.length, total: rows.length, nextCircuit: next < rows.length ? next : null });
    }`, '{ levels: true, kinds: ["part", "service_link", "service_catalog", "load_point", "organization", "space", "zone", "room"] }'),
    needsModelContent: true,
    summary: "List panel circuits, devices and connected VA. Flag missing load data on branches and feeders. Try MDP on Showcase.",
    steps: [
      "Set mark to a unique panel mark. Read part, service_link, service_catalog and load_point with organization for repeated groups and phases, and space, zone and room for area and occupant loads. Use the panel ID for the load report.",
      "Join electrical.load_inventory links by linkId to the service link id. Each row uses the same evidence as electrical.element_row_facts. Report connected_load_va only when connected_load_complete is true. An unused breaker and a verified zero each contribute zero.",
      "For unknown loads show null, the reason and unquantified_loads when available. The reason names what is missing (\"unknown (missing load data: EQ-3 on MS-2-3 has no VA, watts, MCA or connection type load)\"). A partial panel total describes recorded inventory only. Do not infer spare capacity or demand from that value.",
      "A bus link onto distribution equipment (a cross-bus from a main switchboard to its sections, stored as a branch onto one section) carries that section's loads like a feeder, so the main section's electrical.loads includes them and the section reads the main as its supply.",
      "For large panels set firstCircuit to the reported nextCircuit to continue. The total and completeness cover the whole panel on every page. Read a linkId with bim_query_elements for a long device list.",
    ],
    uses: ["ctx.model", "ctx.read", "ctx.report"],
    topics: ["electrical.load_inventory", "circuits on a panel", "what is on a circuit", "devices on each circuit", "receptacles on each circuit", "circuit members", "list circuits", "connected load per circuit", "service link", "branch circuit", "electrical.element_row_facts", "connected_load_complete", "unquantified_loads", "unknown circuit loads", "missing load data", "panel load completeness", "incomplete feeder load", "cross-bus", "switchboard section", "bus link"],
  },
  {
    name: "Drains with slope",
    task: "pipe routing",
    example: route(`    routes.along(ctx, { level: "L1", domain: "pipe", size: routes.pipe(units.in(3), "pvc"), system: { id: "san-1", kind: "sanitary" }, height: units.ft(1), slope: { rise: units.in(0.25), per: units.ft(1) }, flow: "with_points", points: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(40), y: units.ft(0) }] });`),
    summary: "Sanitary or storm piping that falls along its run, pumped discharge lifted to an overhead gravity main, or many fixtures connected into a main at once.",
    steps: ["One route script: routes.along with slope { rise, per } (absent: the system's minimum; a vent stays level unless given one); routes.slope grades pipe already drawn; pass pumped: true (or start from a pump discharge connector) to lift pressurized discharge into an overhead gravity main without gravity slope checks; routes.connectInto for many fixtures or pumps at once."],
    uses: ["routes.along", "routes.connectInto", "routes.pipe"],
    topics: ["drain", "slope", "sanitary", "storm", "pumped", "force main", "sump pump", "connect fixtures to drain"],
  },
  {
    name: "Grade a vent header back to its stack",
    task: "pipe routing",
    example: KIT_EXAMPLE_SOURCES["vent-header-slope"]!,
    summary: "A horizontal dry vent has to fall back to the drainage pipe by gravity (IPC 905.2). Route a new header with a slope, or re-grade one already drawn level in place.",
    steps: [
      "New header: routes.branch / routes.along on the vent system with slope { rise: units.in(0.125), per: units.ft(1) }: a branch falls into the stack it leaves; a run on its own falls the way flow says (with_points by default). With no slope a vent stays level.",
      "Header already drawn level: routes.slope({ segments: [<piece at the stack>, …], slope }) grades each piece in drain order; the end at the stack holds, the far end rises and the vent riser there stretches (keep: \"upstream\" drops the stack end instead). A branch tee or double vent tee on a piece rides the graded centreline; its level branch vents move with it, their drops stretch, and a branch ending on a fixture connector refuses with the reason.",
      "Check the raised end still clears the framing it runs in before applying.",
    ],
    uses: ["routes.slope", "routes.branch", "routes.along"],
    topics: ["vent slope", "vent grade", "vent header", "dry vent", "IPC 905.2", "drain back", "regrade", "level vent", "slope existing pipe", "set_slope", "branch vent", "double vent tee", "header with branches"],
  },
  {
    name: "Trim a vent dead leg back to its tee",
    task: "pipe routing",
    example: KIT_EXAMPLE_SOURCES["vent-dead-leg-trim"]!,
    summary: "A riser (a VTR, a stack) with a capped dead leg below a header tee: trim the leg back to the tee so the vent drains back (IPC 905.2), and raise or lower the riser's open top, each along its own axis in one undo step.",
    steps: [
      "Read the riser piece and its takeoffs: reads.kinds with run_segment and run_fitting; the tee's id is in the piece's `branches`.",
      "routes.trimExtend({ mode: \"axis\", primaryId: <riser piece>, toFitting: <tee id> }): the leg and its cap go and the tee becomes an elbow; closeWith: \"cap\" keeps the tee and plugs the riser just past it.",
      "A header smaller than the riser (a reducing tee): the same call gives a riser-size elbow and a reducer on the header just past it (one undo step), so no capped pocket is left; outside drainage and vent systems ask for it with closeWith: \"elbow\".",
      "routes.trimExtend({ mode: \"axis\", primaryId, end: \"top\", toHeight }) or by: units.ft(n) to move the open terminal; routes.deleteRun removes a whole run, never part of one.",
    ],
    uses: ["routes.trimExtend", "routes.branch", "routes.along"],
    topics: ["dead leg", "vent dead leg", "VTR", "trim riser", "trim back to tee", "tee to elbow", "IPC 905.2", "vent drain back", "riser", "vertical run", "reducing tee", "reducer", "smaller header"],
  },
  {
    name: "Tap a branch next to a datum level on a riser",
    task: "duct routing",
    example: KIT_EXAMPLE_SOURCES["riser-datum-taps"]!,
    summary: "A riser is cut only where it passes a building story, never at a datum (a ceiling, a beam underside, a top of steel, a roof bearing), so a branch can be tapped right next to a datum line; the takeoff end clearance applies only at the story cuts and the riser's ends. Each piece is filed under the story it runs through.",
    steps: [
      "Check the levels: building.isBuildingStory(ctx, level) reads a level's buildingStory, else its name (U.S., B.O., T.O., TOS, BOS, beam, joist, truss, bearing, ceiling, roof read as datums).",
      "A level whose name reads wrong: building.setBuildingStory(ctx, level, false) for a datum, true for a story, null to read the name again. It applies to risers routed afterwards.",
      "routes.along with a point at the same plan position and a new height rises the riser; routes.branch({ trunk: <the piece at the tap height>, height }) taps it.",
    ],
    uses: ["building.isBuildingStory", "building.setBuildingStory", "building.level", "routes.along", "routes.branch"],
    topics: ["riser", "datum", "datum level", "building story", "buildingStory", "beam datum", "U.S. beam", "tap near datum", "within 11 13/16 of the end", "end clearance", "outside_host", "riser cut at level", "level line"],
  },
  {
    name: "Walls, doors and windows",
    task: "walls",
    example: layout(`${WALLS}\n    building.door(ctx, { wall: walls.element(1), along: units.ft(5), width: units.in(36), height: units.in(84), mark: "101" });\n    const win = building.window(ctx, { wall: walls.element(2), along: units.ft(10), width: units.in(48), height: units.in(48) });\n    ctx.edit({ type: "set_element_values", elementIds: [win], values: {\n      "architecture.glazing_visible_transmittance": 0.62,\n      "architecture.glazing_layer_count": 2,\n      "architecture.glazing_thickness_1": 6,\n      "architecture.glazing_tempered": false,\n      "architecture.glazing_visible_reflectance": 0.14,\n      "architecture.glazing_summer_u_value": 1.33,\n      "architecture.glazing_winter_u_value": 1.18,\n    } });\n    ctx.note({ publicNote: "Use synthetic authored glazing ratings to demonstrate IFC exchange." });`),
    summary: "A building outline with openings and rooms in one layout script.",
    steps: ["building.walls closed, building.door / building.window on walls.element(n), building.floor, building.space per room.", "For confirmed glazing ratings, use set_element_values on the opening. Use visible fractions, not percents. Summer and winter U-values describe only the glass, in W/(m²·K), and are independent of the overall opening U-value and SHGC. Approve edits before exporting the saved model."],
    uses: ["building.walls", "building.door", "building.window", "building.floor", "building.space"],
    topics: ["walls", "doors", "windows", "architecture", "floor plan", "rooms"],
  },
  {
    name: "Sheets per level",
    task: "sheets",
    example: layout(`    const sheets = ctx.model.levels().map((level, i) => {\n      const sheet = documents.sheet(ctx, { number: \`M-10\${i + 1}\`, name: \`Mechanical plan, \${level.name}\` });\n      const plan = documents.planView(ctx, { level: level.id, name: \`\${level.name} - Mechanical\`, discipline: "mechanical", scale: 48 });\n      documents.place(ctx, sheet, plan, { x: units.mm(400), y: units.mm(300) });\n      return sheet;\n    });\n    ctx.label(\`\${sheets.length} mechanical sheets\`);`),
    summary: "One sheet per level with its plan, schedules on a schedule sheet, numbered in print order; a person picks the sheets when printing and issuing.",
    steps: ["ctx.model.levels(); per level documents.sheet (numbered in print order: M-101, M-102) + documents.planView + documents.place."],
    uses: ["ctx.model", "documents.sheet", "documents.planView", "documents.place"],
    topics: ["sheets", "drawing set", "sheet per level", "permit set", "views"],
  },
  {
    name: "One script for many steps",
    task: "many edits",
    example: layout(`    for (const n of [3, 4, 5]) building.level(ctx, { name: \`Level \${n}\`, elevation: units.ft(12 * (n - 1)) });\n    ctx.label("Levels 3 to 5");`),
    summary: "Prefer one script over many single tool calls: a layout of dozens of edits is one preview, one Approve and one Undo.",
    steps: ["Read what you need once (reads), loop in the script, ctx.label the result; preview with bim_run_script."],
    uses: ["defineScript", "ctx.model", "ctx.edit", "ctx.label"],
    topics: ["many", "loop", "repeat", "batch", "multi-step", "layout"],
  },
  {
    name: "Schedules",
    task: "schedules",
    summary: "A schedule of one category's elements with chosen columns, placed on a schedule sheet.",
    steps: ["documents.schedule with the category and columns; documents.place it on a sheet; later changes (sort, totals, renamed columns) with documents.editSchedule."],
    uses: ["documents.schedule", "documents.sheet", "documents.place", "documents.editSchedule"],
    topics: ["schedule", "schedules", "make a schedule", "equipment schedule", "room schedule"],
    example: layout(`    const equipmentSchedule = documents.schedule(ctx, { name: "Equipment schedule", category: "mechanical_equipment", columns: ["mark", "type_name", "level"] });\n    const sheet = documents.sheet(ctx, { number: "M-601", name: "Schedules" });\n    documents.place(ctx, sheet, equipmentSchedule, { x: units.mm(300), y: units.mm(400) });`),
  },
  {
    name: "Rooms from walls",
    task: "rooms and spaces",
    summary: "Rooms found from the walls that enclose them, one point inside each room.",
    steps: ["building.walls (closed, or meeting other walls), then building.spaceInWalls with a point inside each room; an open room is refused in words."],
    uses: ["building.walls", "building.spaceInWalls", "building.space"],
    topics: ["rooms", "spaces", "rooms from walls", "find rooms", "trace rooms"],
    example: layout(`${WALLS}\n    building.spaceInWalls(ctx, { level: "L1", inside: { x: units.ft(15), y: units.ft(10) }, number: "101", name: "Office" });`),
  },
  {
    name: "A refused step",
    task: "refusals",
    summary: "Read a kernel refusal from bim_run_script or catch it inside the script.",
    steps: [
      "An uncaught kernel refusal stops the run. bim_run_script returns { status: \"stopped\", code: \"step_refused\", message, kernel_code, element_ids, nothing_changed: true }. Syntax, runtime and kit helper errors use script_error.",
      "Branch on kernel_code. With already_exists, choose a fresh ID with ctx.id(). With element_not_found, check the ID and the script's reads. For wrong_kind, invalid_value or unsupported_geometry, read the message to see what the request needs.",
      "element_ids names the elements the kernel reported. Use bim_query_elements({ ids }) to inspect those that exist on the model. A stopped script may name an ID it generated during the run, since the edits have yet to be applied.",
      "A refusal during full-model preflight appears as has_issues with the same fields. When bim_check_output returns a refused batch, that batch also includes kernel_code and element_ids. For a creation ID left out of the reads, already_exists suggests reads.ids or the read for the kind the script requested. It does not print the existing element's kind.",
      "Inside a script, call scriptRefusalOf(err) in a catch. A refused edit leaves the script's model unchanged, so the script can recover and continue.",
    ],
    uses: ["scriptRefusalOf", "ctx.edit", "ctx.id"],
    topics: ["refused", "refusal", "refusals", "stopped", "step_refused", "kernel_code", "script_error", "error code", "already exists", "element ids", "why did it stop", "branch"],
    example: REFUSAL_SCRIPT,
  },
  {
    name: "Levels",
    task: "levels",
    summary: "New levels at elevations, or one above the highest level the model has.",
    steps: ["ctx.model.levels() to read what exists; building.level for each new one."],
    uses: ["ctx.model", "building.level"],
    topics: ["level", "levels", "storey", "roof level"],
    example: layout(`    const levels = ctx.model.levels();\n    const top = levels[levels.length - 1];\n    if (!top) throw new Error("The model has no levels.");\n    building.level(ctx, { name: "Roof", elevation: units.mm(Number(top.elevationMm) + 4000) });`),
  },
  {
    name: "Winter heating duty",
    task: "winter heating duty",
    summary: "Check sensible heat loss and heat pump electrical demand at the same operating point.",
    steps: ["Read a synthetic room's exposed wall area.", "Run mech.space_heating_load with balanced ERV bypass and leakage.", "Send the gross heating watts to mech.heat_pump_electrical with operating COP and separate fan power."],
    uses: ["building.walls", "building.room", "ctx.calc", "ctx.report"],
    topics: ["space heating", "heating load", "heat pump", "COP", "ERV", "defrost", "heat_pump_electrical", "space_heating_load"],
    example: KIT_EXAMPLE_SOURCES["winter-heating-duty"]!,
  },
  {
    name: "Duct routing",
    task: "duct routing",
    summary: "A supply main with a branch, sized from a duct friction calculation.",
    steps: ["ctx.calc mech.duct_friction to check a size; routes.along for the main; routes.branch off it; routes.drop for a riser."],
    uses: ["ctx.calc", "routes.along", "routes.branch", "routes.rect", "routes.round"],
    topics: ["route duct", "duct", "supply main", "branch", "duct routing"],
    example: route(`    const check = ctx.calc({ calc: "mech.duct_friction", inputs: { cfm: 400, diameter_in: 10, material: "galvanized" } });\n    if (!check.ok) throw new Error(check.reason);\n    const main = routes.along(ctx, { level: "L1", domain: "duct", size: routes.round(units.in(10)), system: { id: "sa-1", kind: "supply_air" }, height: units.ft(10), points: [{ x: units.ft(0), y: units.ft(10) }, { x: units.ft(40), y: units.ft(10) }] });\n    routes.branch(ctx, { level: "L1", domain: "duct", size: routes.round(units.in(6)), system: { id: "sa-1", kind: "supply_air" }, trunk: main.segment(1), points: [{ x: units.ft(20), y: units.ft(10) }, { x: units.ft(20), y: units.ft(20) }] });`),
  },
  {
    name: "Cap an open duct or pipe end",
    task: "cap an open end",
    summary: "Close an open end of a duct or pipe run with a cap: `routes.capEnd` on a run already in the model, or `capEnd: true` on the route that draws it (routes.along, routes.branch, routes.drop). The kernel places the system's cap fitting (duct: duct.cap.flat, the End cap).",
    steps: [
      "A run already in the model that ends open: routes.capEnd(ctx, { at: routes.atRunEnd(segmentId, \"end\") }) caps it where it is (\"top\" / \"bottom\" on a riser). Nothing moves; checks.openEnds stops listing it.",
      "Shorten an open dead leg and cap it in one step: routes.trimExtend({ mode: \"axis\", primaryId, end: \"bottom\", toHeight, cap: true }). Trim back to a takeoff and cap at its end clearance: routes.trimExtend({ mode: \"axis\", primaryId, toFitting, closeWith: \"cap\" }).",
      "Draw a new run with `capEnd: true`; its last point gets a cap. A branch: routes.branch({ …, capEnd: true }). The caps routes.fittingTypes lists (duct.cap.flat) are what both place.",
      "bim_validation_issues doesn't list open ends. Run checks.openEnds(ctx) or checks.clashes(ctx, { ruleset: \"issue\" }) for open-run-end and open-part-connector findings, and mark intentionally open part ports with parts.setConnectorDisposition.",
    ],
    uses: ["routes.capEnd", "routes.trimExtend", "routes.along", "routes.branch", "routes.drop", "routes.atRunEnd", "checks.openEnds", "checks.clashes"],
    topics: ["cap", "caps", "end cap", "capped", "cap end", "capEnd", "cap in place", "cap existing end", "cap riser", "open end", "close end", "closed end", "blank off", "plug", "duct.cap.flat", "cap fitting", "place cap", "place fitting", "fitting at end", "end of run", "terminate"],
    example: route(`    const main = routes.along(ctx, { level: "L1", domain: "duct", size: routes.rect(units.in(24), units.in(12)), system: { id: "sa-1", kind: "supply_air" }, height: units.ft(11), points: [{ x: units.ft(0), y: units.ft(15) }, { x: units.ft(40), y: units.ft(15) }], capEnd: true });\n    routes.branch(ctx, { trunk: main.segment(1), level: "L1", domain: "duct", size: routes.round(units.in(14)), system: { id: "sa-1", kind: "supply_air" }, points: [{ x: units.ft(12), y: units.ft(15) }, { x: units.ft(12), y: units.ft(23) }], capEnd: true });`),
  },
  {
    name: "Pipe routing",
    task: "pipe routing",
    summary: "A drain sized by the plumbing code, then routed with its slope.",
    steps: ["ctx.calc plumbing.size_drain (name the edition); routes.along with routes.pipe at that size and the slope; routes.connectInto for many fixtures at once.", 'Use documents.tag with fields: ["pipe.carries.dfu"] for the sanitary drain load in fixture units, including repeated bathrooms. The stored pipe.flow counts each modeled fixture once. See the plumbing-riser example.'],
    uses: ["ctx.calc", "routes.along", "routes.pipe", "routes.connectInto", "documents.tag"],
    topics: ["route pipe", "pipe", "drain", "sanitary", "pipe routing", "size a drain", "pipe.flow", "pipe.carries.dfu", "sanitary tag", "drainage fixture units", "DFU", "outfall"],
    example: route(DRAIN),
  },
  {
    name: "Tags",
    task: "tags",
    summary: "Tags on elements in a plan view.",
    steps: [
      "A plan view (documents.planView, or one the model has); documents.autoTag tags every duct, pipe, terminal or fixture clear of the others; documents.tag places one where you say.",
      'Structural framing: documents.autoTag with categories ["beam", "column", "slab"] (or "wall", "footing") prints each member\'s piece mark (values.mark), beams at midspan; dedupeBy: "mark" gives one tag per piece, so a double tee\'s flange and stems get one tag. See the precast-framing-tags example.',
    ],
    uses: ["documents.planView", "documents.autoTag", "documents.tag"],
    topics: ["tag", "tags", "label elements", "annotate", "tag structural members", "piece marks", "framing plan"],
    example: layout(`${WALLS}\n${PLAN}\n    for (const n of [1, 2]) documents.tag(ctx, { view: plan, element: walls.element(n), at: { x: units.ft(5 * n), y: units.ft(-3) } });`),
  },
  {
    name: "Dimensions",
    task: "dimensions",
    summary: "A dimension tied to the elements it measures, so it follows them when they move.",
    steps: ["A plan view; documents.autoDimension for every run, wall or grid line (each, or one chain); a grid chain sits inside the bubbles on a side, with `overall: true` for the first-to-last string; documents.dimension for one between two points, with refs to the elements' ends; drafting.dimension with three or more points for a string through points you choose."],
    uses: ["documents.planView", "documents.autoDimension", "documents.dimension", "drafting.dimension"],
    topics: ["dimension", "dimensions", "measure", "grid dimensions"],
    example: layout(`${WALLS}\n${PLAN}\n    documents.dimension(ctx, { view: plan, from: { x: units.ft(0), y: units.ft(0) }, to: { x: units.ft(30), y: units.ft(0) }, refs: [{ elementId: walls.element(1), anchor: "start" }, { elementId: walls.element(1), anchor: "end" }] });`),
  },
  {
    name: "Checks and lint",
    task: "lint and checks",
    summary: "Find what is wrong with bim_validation_issues (a core read), then fix it in one script; a calculation can check a design before it is drawn.",
    steps: [
      "bim_validation_issues lists model-invariant checks (broken links, missing sizes, slopes below minimum). It doesn't list open duct/pipe ends or unconnected part connectors: inspect them with checks.openEnds(ctx) or checks.clashes(ctx, { ruleset: \"issue\" }), and close open run ends with `capEnd: true` (bim_script_reference({ search: \"cap\" })).",
      "One script fixes them (ctx.edit with the command that corrects each); ctx.calc checks a size or a slope before the script draws it.",
      "checks.clashes runs the coordination check (clashes, clearances) on the model as the script has it, so a script can route, check and move in one run.",
      "Accepting a coordination finding and lint settings are kept by the host app: not a script's job.",
    ],
    uses: ["ctx.calc", "checks.clashes", "checks.openEnds", "ctx.edit", "ctx.model"],
    topics: ["lint", "check", "checks", "validation", "issues", "fix issues"],
    example: route(`    const check = ctx.calc({ calc: "mech.duct_friction", inputs: { cfm: 400, diameter_in: 10, material: "galvanized" } });\n    if (!check.ok) throw new Error(check.reason);\n    const fpm = Number(check.run.values.find((v) => v.key === "velocity_fpm")?.value);\n    const diameter = fpm > 900 ? 12 : 10;\n    ctx.label(\`Branch at \${diameter} in (\${Math.round(fpm)} fpm at 10 in)\`);\n    routes.along(ctx, { level: "L1", domain: "duct", size: routes.round(units.in(diameter)), system: { id: "sa-1", kind: "supply_air" }, height: units.ft(10), points: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(20), y: units.ft(0) }] });`),
  },
  {
    name: "Open ends and connector dispositions",
    task: "open ends and connectors",
    summary: "Audit open run ends and unconnected placed-part connectors with checks.openEnds(ctx), declare per-connector source/load/passthrough roles and openAsDesigned ports on custom parts, and mark intentionally open ports on placed parts with parts.setConnectorDisposition.",
    steps: [
      'Call checks.openEnds(ctx) (or checks.clashes(ctx, { ruleset: "issue" })) to inspect every open run end and unconnected part connector across duct, pipe, and electrical domains.',
      'On custom part definitions, pass explicit role ("source" | "load" | "passthrough") on PartBuilder.connector and PartBuilder.connectorAt so flow and load propagation classify equipment inlets as loads and discharge ports as sources, and pass openAsDesigned: true on ports intentionally open to atmosphere or space.',
      'On placed parts, mark intentionally open ports via parts.setConnectorDisposition(ctx, partId, connectorId, { status: "open_as_designed" | "capped" | "future", reason }), or pass null to clear an instance disposition so open-end checks inspect it again.',
      'bim_inspect_network also returns openConnectors on placed parts showing each free port and its disposition.',
    ],
    uses: ["checks.openEnds", "parts.setConnectorDisposition", "PartBuilder.connector", "PartBuilder.connectorAt", "checks.clashes"],
    topics: ["open ends", "unconnected connectors", "free connectors", "connector disposition", "open_as_designed", "open-part-connector", "open-run-end", "connector role"],
    example: layout(`    const b = parts.part("Inline Fan", { type: "12in", category: "mechanical_equipment" });\n    b.box({ length: units.in(24), width: units.in(24), height: units.in(18) });\n    b.connector("front", { id: "discharge", label: "Discharge", domain: "duct", systemKind: "exhaust_air", shape: "round", diameter: units.in(12), flowDirection: "out", role: "source", openAsDesigned: true });\n    b.connectorAt({ id: "inlet", label: "Inlet", domain: "duct", systemKind: "exhaust_air", shape: "round", diameter: units.in(12), at: [units.in(-12), units.in(0), units.in(9)], facing: "back", flowDirection: "in", role: "load" });\n    ctx.edit({ type: "save_part_types", types: [{ typeId: "custom:inline-fan", definition: b.build() }] });\n    const fan = equipment.place(ctx, { level: "L1", type: "custom:inline-fan", at: { x: units.ft(10), y: units.ft(10) }, mark: "EF-1" });\n    const before = checks.openEnds(ctx, { domains: ["duct"] });\n    parts.setConnectorDisposition(ctx, fan.id, "inlet", { status: "future", reason: "phase 2" });\n    const after = checks.openEnds(ctx, { domains: ["duct"] });\n    const withIntentional = checks.openEnds(ctx, { includeIntentional: true });\n    ctx.report("open_ends", { before: before.total, after: after.total, intentional: withIntentional.intentionalCount });`, "{ all: true }"),
  },
  {
    name: "Imports",
    task: "imports",
    summary: "Attach a PDF floor plan or scanned image to a level, calibrate its scale and check for a previous link before tracing.",
    steps: [
      "Open the file in the host app. Verify its provider, reference, page and digest. The script cannot upload a file or verify its contents.",
      "Check documents.underlays for the intended level and page. Reuse a matching link. If its digest changed, review the revision before tracing.",
      "For a new page use place_underlay, then calibrate_underlay with the verified digest and a known distance in millimetres. PDF coordinates are page points from the lower left. Check another dimension before tracing.",
      "Linking or importing an outside model (IFC, another company's cloud) goes through the host app, and the agent asks the person; a script then reads and edits around the linked reference.",
    ],
    uses: ["documents.underlays", "ctx.edit"],
    topics: ["import", "underlay", "pdf", "attach floor plan", "calibrate PDF", "scale scanned plan", "trace", "linked model", "ifc"],
    example: layout(`    // Synthetic example. Choose the intended level and verify the source and dimension in the host.
    const levelId = ctx.model.levels()[0]?.id ?? building.level(ctx, { name: "Level 1", elevation: units.mm(0) });
    const source = { format: "pdf", provider: "example.synthetic", ref: "a101", page: 1, name: "Synthetic plan", sourceDigest: "sha256:" + "1".repeat(64) } as const;
    const linked = documents.underlays(ctx).filter(row => {
      if (row.hostLevelId !== levelId || row.format !== source.format || row.page !== source.page) return false;
      const drawing = ctx.model.get(row.id);
      const saved = drawing.source as { provider: string; ref: string; sourceDigest?: string };
      if (saved.provider !== source.provider || saved.ref !== source.ref) return false;
      if (saved.sourceDigest !== source.sourceDigest) throw new Error("Review the changed page before tracing.");
      return true;
    });
    if (linked.length) { ctx.report("Existing links", linked); return; }
    ctx.label("Link and calibrate the synthetic floor plan");
    ctx.note({ publicNote: "Use a known reference distance to establish the scale before tracing this example plan." });
    const underlayId = ctx.id("plan");
    ctx.edit({ type: "place_underlay", underlayId, levelId, source });
    ctx.edit({ type: "calibrate_underlay", underlayId, expectedDigest: source.sourceDigest,
      calibration: { method: "two_points", a: { x: 20, y: 20 }, b: { x: 120, y: 20 }, distanceMm: 5000 } });`, '{ levels: true, kinds: ["drawing_underlay"] }'),
  },
  {
    name: "PDF reference measurements and quantity handoff",
    task: "quantity handoff",
    summary: "Capture count, length and area from one calibrated PDF page as evidence separate from model quantities.",
    steps: [
      "A person opens the reference page and confirms its content digest and scale. Do not invent a hash or reuse one from a different page.",
      "Use documents.recordReferenceMeasurement with that exact digest, scale, page size and points. Page points are measured from the lower left. It remains pending.",
      "Use documents.reviewReferenceMeasurement to accept verified current evidence or omit it with a reason. Run and check the preview and wait for approval before applying.",
      "documents.takeoffSchedule creates the standard model takeoff. In its Quantity handoff dialog a person can compare selected rows and download the quantity-only snapshot.",
    ],
    uses: ["documents.recordReferenceMeasurement", "documents.reviewReferenceMeasurement", "documents.takeoffSchedule"],
    topics: ["takeoff", "PDF", "quantity", "handoff", "reference measurement", "preflight"],
    example: layout('    documents.takeoffSchedule(ctx, { name: "Quantity handoff" });'),
  },
  {
    name: "No sheet values typed into generators",
    task: "sheet values",
    summary: "Mark a script built from sheets // @sheet-values A-101: the check flags nonzero numeric literals.",
    steps: [
      "Take each size from a read: a reviewed reference measurement, ctx.read, the model, or a parameter.",
      "A value not on a sheet yet carries // ASSUMED: <its source> on its line.",
      "Check and preview warn about other nonzero literals. They recognize direct model lookups and label or number selectors. Confirm the pinned read and revision independently.",
    ],
    uses: ["documents.recordReferenceMeasurement", "documents.reviewReferenceMeasurement", "building.walls"],
    topics: ["sheet values", "typed values", "assumed", "transcribed", "generator", "reference measurement", "@sheet-values"],
    example: layout(`    // @sheet-values A-101
    // Synthetic demonstration: on a project a person confirms the page's digest and scale.
    ctx.note({ publicNote: "North wall length read from the reviewed A-101 measurement; its type is assumed." });
    const levelId = ctx.model.levels()[0]?.id ?? building.level(ctx, { name: "Level 1", elevation: units.mm(0) });
    const underlayId = ctx.id("a101");
    const digest = "sha256:" + "0".repeat(64); // ASSUMED: placeholder digest for synthetic page
    ctx.edit({ type: "place_underlay", underlayId, levelId, source: { format: "pdf", provider: "example.synthetic", ref: "a101", name: "A-101 Floor Plan (synthetic)", page: 1, sourceDigest: digest } }); // ASSUMED: synthetic cover page
    // ASSUMED: the synthetic page's scale; a person confirms it on a project.
    ctx.edit({ type: "calibrate_underlay", underlayId, expectedDigest: digest, calibration: { method: "two_points", a: { x: 20, y: 20 }, b: { x: 120, y: 20 }, distanceMm: 5000 } });
    const measurementId = documents.recordReferenceMeasurement(ctx, {
      underlayId, label: "A-101 north wall", kind: "length", expectedDigest: digest, expectedMmPerUnit: 50, // ASSUMED: synthetic calibration
      pageSize: { x: 250, y: 150 }, points: [{ x: 20, y: 20 }, { x: 140, y: 20 }], // ASSUMED: sample points
    });
    documents.reviewReferenceMeasurement(ctx, { underlayId, measurementId, review: "accepted", observedDigest: digest, note: "Synthetic page with a known scale." });
    const rows = ctx.model.get(underlayId).referenceMeasurements as readonly { id: string; label: string; quantity: ReturnType<typeof units.mm> }[] | undefined;
    const north = rows?.find((m) => m.id === measurementId && m.label === "A-101 north wall");
    if (!north) throw new Error("The A-101 north wall measurement isn't on the underlay.");
    building.walls(ctx, {
      level: levelId, points: [{ x: units.mm(0), y: units.mm(0) }, { x: north.quantity, y: units.mm(0) }],
      thickness: units.in(8), height: units.ft(10), // ASSUMED: stage A wall type, not on A-101 yet
    });`),
  },
  {
    name: "Beam concrete volume",
    task: "beam concrete volume",
    summary: "Read the concrete volume of beams drawn as plain beams (cast-in-place, or precast drawn as a box with a type that names its section) from a schedule of struct.beam with qto.volume in cubic yards and a total. A beam that names a catalogue section is measured by that section's area; any other is width × vertical depth × plan length from its own size, else its type's; a beam with no size has no volume (a blank cell, never zero).",
    steps: [
      "building.beam with width and depth (or typeId of a sized type); add values: { \"struct.section\": \"IT42/24\" } to a plain beam that is a catalogue section drawn as its box.",
      "documents.schedule with classes [\"struct.beam\"] and columns qto.length, { path: \"qto.volume\", unit: \"yd3\", total: true } and qto.measured_from (which basis gave each number); totals: true.",
      "documents.scheduleRows: cells[\"qto.volume\"] is m³ (null when the beam states no size); totals[\"qto.volume\"] is the sum.",
      "cost.takeoff: the same values by classId (struct.beam, struct.beam_precast, struct.beam_steel) for pricing.",
    ],
    uses: ["building.beam", "documents.schedule", "documents.scheduleRows", "cost.takeoff"],
    topics: ["beam", "concrete volume", "cubic yards", "CY", "qto.volume", "beam schedule", "cast-in-place", "CIP beam", "inverted tee", "plain beam", "width x depth", "measured from", "concrete takeoff"],
    example: KIT_EXAMPLE_SOURCES["beam-concrete-volume"]!,
  },
  {
    name: "Footing concrete volume",
    task: "footing concrete volume",
    summary: "Read the concrete volume of footings of every kind (pad, strip or wall footings, footings imported from IFC) from a schedule of struct.footing with qto.volume in cubic yards and a total. A footing is drawn in 3D and sections and measured as its plan size × its thickness (struct.footing_thickness_mm, its own or its type's) below its top of footing. A pad footing with no thickness assumes 18 in.; any other footing with none has no body and no volume (a blank cell, never zero). An IfcFooting that is one level rectangular block comes in with the file's depth as its thickness; any other shape stays linked with the reason.",
    steps: [
      "building.footing with width, depth, thickness and baseOffset (top of footing below the level); classId: \"struct.footing\" for a strip or wall footing, the default struct.footing_pad for a pad under a column.",
      "documents.schedule with classes [\"struct.footing\"] and columns thickness and { path: \"qto.volume\", unit: \"yd3\", total: true }; totals: true.",
      "documents.scheduleRows: cells[\"qto.volume\"] is m³ (null when a footing other than a pad states no thickness); totals[\"qto.volume\"] is the sum.",
    ],
    uses: ["building.footing", "documents.schedule", "documents.scheduleRows"],
    topics: ["footing", "strip footing", "wall footing", "pad footing", "concrete volume", "cubic yards", "qto.volume", "footing schedule", "footing thickness", "struct.footing_thickness_mm", "imported footing", "IfcFooting", "concrete takeoff"],
    example: KIT_EXAMPLE_SOURCES["footing-concrete-volume"]!,
  },
  {
    name: "A part on its side",
    task: "part on its side",
    summary: "Lay a part on its side (mount: \"on_side\"). A part type's extrusion (an outline pushed up: every prism brought in from IFC, and many catalogue parts) then lies along the part's x, its outline the cross-section, from the part's point back along x for the extrusion's height. The 3D view, sections, elevations, picking, clash, mesh export and IFC export keep that shape; plan, tags, travel and quantities read its box, which is its plan rectangle. A prism lying level in an IFC file comes in this way, every face checked; a tilted or slanted one, a cylinder lying down, and a beam, column or member lying down stay linked with the reason.",
    steps: [
      "ctx.edit({ type: \"save_part_types\" }) with a definition whose geometry is one { kind: \"extrusion\", profile, z, height }: on its side, the profile's x is the height above the part's base and its y is across.",
      "equipment.place with mount: \"on_side\" (and rotationDeg to turn it in plan).",
      "checks.clashes with ids and involving: true: something in the empty part of the outline's box does not clash; through its material it does.",
    ],
    uses: ["equipment.place", "checks.clashes"],
    topics: ["on its side", "on_side", "mount", "lying prism", "laid flat", "extrusion", "cross-section", "clash", "bounding box", "IFC prism", "sleeper", "kerb"],
    example: KIT_EXAMPLE_SOURCES["part-on-its-side"]!,
  },
  {
    name: "A railing of many pieces",
    task: "railing of many pieces",
    summary: "Build a part type of several solids, each pushed along its own direction: upright posts, a level or sloped rail, balusters (parts.pieceAlong(from, to, section)). A solid that isn't upright is stored as an oriented_extrusion: its section across the push (x level and square across it, y the rest of the frame), pushed along axis. The 3D view, sections, elevations, picking, clash, mesh export and IFC export read each piece where it is, never the railing's box; the part editor moves such a piece but doesn't resize or turn it. An IFC railing the file draws as separate solids comes in as one part of all its exact pieces (upright or directed prisms, cylinders upright or along or across it), every face checked, keeping its class and predefined type, and is written back as an IfcRailing of the same pieces. If any piece isn't one (a bent rail drawn as one solid, a swept tube, a solid with a face of more than 64 corners, more than 64 pieces), the whole railing stays linked and the reason says which; a guardrail stays linked as before.",
    steps: [
      "parts.pieceAlong({ x, y, z }, { x, y, z }, section) for each piece, from one point to the other in the part's own frame; section is its outline across the push, centred on the line.",
      "ctx.edit({ type: \"save_part_types\" }) with those pieces as the definition's geometry (up to 64), then equipment.place.",
      "checks.clashes with ids and involving: true: under a sloped rail, inside the railing's box, nothing clashes; through the rail it does.",
    ],
    uses: ["parts.pieceAlong", "equipment.place", "checks.clashes"],
    topics: ["railing", "stair railing", "handrail", "balustrade", "baluster", "post", "sloped rail", "raked baluster", "several solids", "many pieces", "oriented_extrusion", "pushed along", "IfcRailing", "IFC railing", "linked railing", "bounding box", "clash"],
    example: KIT_EXAMPLE_SOURCES["railing-pieces"]!,
  },
  {
    name: "Precast concrete framing and its concrete volume",
    task: "precast concrete",
    summary: "Draw a precast parking bay (columns, an L-beam, an inverted-tee girder, double tees and spandrels) with the Structural pack's precast catalogue, then read its concrete volume and weight by member class and price it with a private book.",
    steps: [
      "building.column with section \"PC24X24\"; building.footing under each column.",
      "building.beam with section \"L42/24\" or \"IT42/24\" for the ledger beams (an L-beam's ledge is on its left looking from `from`), \"12DT30\" for the tees, \"SP72/8\" for spandrels. An unknown name is refused with the list of sections.",
      "Tees under a site-cast topping are field-topped: section \"12DT34+3\" (a 2 in. flange; the topping is a building.floor). A tee cut down or cast wider: give its flange width as `width`; the stems stay where they are (see the field-topped-double-tees example).",
      "cost.takeoff: qto.volume (m³, true section area × length) and qto.mass by classId (struct.beam_precast, struct.column_precast, struct.footing_pad).",
      "cost.price with the estimator's own CostSourceDef (rates by classId, measure qto.volume, per yd3). Money stays in the script's process, never in the model.",
    ],
    uses: ["building.column", "building.footing", "building.beam", "cost.takeoff", "cost.price"],
    topics: ["precast", "prestressed", "double tee", "inverted tee", "L-beam", "spandrel", "parking garage", "parking structure", "concrete volume", "cubic yards", "CY", "concrete takeoff", "PCI"],
    example: KIT_EXAMPLE_SOURCES["precast-parking-bay"]!,
  },
  {
    name: "Schematic development pro forma from the model",
    task: "pro forma",
    summary: "Turn the model's floor areas, dwelling units and parking stalls into development cost, NOI, yield on cost, value and residual land value per phase, construction stage or building, with the party's own assumptions kept in the script.",
    steps: [
      "Tag each floor with its use (building.floor occupancy, stored as struct.occupancy): \"residential\", \"parking_garage\", \"retail_sales\"… Optionally tag rooms or spaces with development.unit_type (one unit each), decks or bays with development.parking_stalls, and any element with development.building.",
      "Give floors a phase (set_element_phases) or a construction stage (schedule.addStage with elementIds) so each gets its own column.",
      "cost.proForma(ctx, { currency, columns, uses: { residential: { hardCost, rent, units? }, parking_garage: { hardCost, stalls? } }, capRate, vacancy, opex, softCostShare, land, targetProfit }). Rates are { amount: { minor, currency }, per: \"ft2\" | \"m2\" | \"unit\" | \"stall\" } (rent and opex add period). Needs reads: { all: true }.",
      "Read report.sources (model or input for each count) and report.warnings (untagged floors, unmapped uses, counts in conflict) before the figures; print report.table on a sheet with create_text_note if the person wants it. Nothing financial is written to the model.",
    ],
    uses: ["cost.proForma", "building.floor", "building.room", "schedule.addStage", "documents.sheet"],
    topics: ["pro forma", "development pro forma", "feasibility", "yield on cost", "residual land value", "noi", "cap rate", "mixed-use", "parking garage", "wrap", "liner", "phasing", "developer"],
    example: KIT_EXAMPLE_SOURCES["development-pro-forma"]!,
  },
  {
    name: "IFC export",
    task: "ifc export",
    summary: "A script exports IFC with `documents.exportModel(ctx, { format: \"ifc\" })`: the saved model as IFC 4.3 (IFC4X3_ADD2), whole model only. There is no IFC2X3 or IFC4 output.",
    steps: [
      "Call `documents.exportModel(ctx, { format: \"ifc\" })`. IFC writes the whole model: a level, element, view or sheet scope is refused. It writes IFC 4.3 (IFC4X3_ADD2) only; if the person needs IFC2X3 or IFC4, say it isn't written.",
      "An export-only script writes the current saved revision: `bim_run_script` returns the file's download link or path, its counts and its warnings in `exported_files`.",
      "A script that also changes the model previews an export manifest; the file is built from the saved model after approval, so a preview that wasn't applied isn't in the file.",
      "Where the app has Export IFC set up (the Sheets tab, Issue group), a person can export there too. It writes the same IFC 4.3 of the last saved model.",
    ],
    uses: ["documents.exportModel", "ctx.export"],
    topics: ["ifc", "ifc export", "export ifc", "export", "ifc 4.3", "ifc4x3", "ifc2x3", "ifc4", "open bim", "file", "download", "write a file", "coordination model"],
    example: layout(`    documents.exportModel(ctx, { format: "ifc", fileName: "coordination.ifc" });\n    ctx.report("IFC export of the saved model", { levels: ctx.model.levels().map((l) => l.name) });`),
  },
  {
    name: "IFC import (app step)",
    task: "ifc import",
    summary: "Bringing an IFC model in is a step the person takes in the app, not a script call: a script can't read a file.",
    steps: [
      "Ask the person to use Link a model in the app. An app that doesn't keep linked model files shows Link a model switched off and says why.",
      "Once the model is linked, a script reads and edits around the linked reference.",
      "To send the model out as IFC, a script can make the file: search: \"ifc export\".",
    ],
    uses: ["ctx.model", "ctx.report"],
    topics: ["ifc", "ifc import", "import ifc", "link a model", "linked model", "read a file", "coordination model"],
    example: layout(`    const levels = ctx.model.levels();\n    ctx.report("Levels in this model, for the person to check when they link the IFC file", { levels: levels.map((l) => l.name) });`),
  },
  {
    name: "Calculations",
    task: "calculations",
    summary: "Run an engineering calculation from a script and act on the answer.",
    steps: ["ctx.calcs() lists them; ctx.calc runs one on the model the script has (name the code edition); read run.values by key and use them in edits; ctx.label says what was decided."],
    uses: ["ctx.calcs", "ctx.calc", "ctx.label"],
    topics: ["calculation", "calc", "size", "voltage drop", "service size", "pressure", "friction"],
    example: route(DRAIN),
  },
  {
    name: "Concrete footings and columns (ACI 318-19)",
    task: "structural design",
    summary: "Check a spread footing, a wall footing or a tied concrete column to ACI 318-19 with ctx.calc, and read pass or fail, the governing check and each value with its clause. Report only: nothing is edited.",
    steps: [
      "struct.spread_footing: plan size (width_x_ft, width_y_ft), thickness_in, column size and column_type (concrete, masonry, steel_base_plate), service dead_kip and live_kip (or pu_kip), allowable_bearing_psf from the geotechnical report, bottom bars_x (and bars_y). Checks soil bearing, punching and one-way shear, flexure and minimum steel, spacing, development and column bearing.",
      "struct.wall_footing: width_ft, thickness_in, wall_thickness_in, dead_klf and live_klf per foot of wall, allowable_bearing_psf, transverse_bars { size, spacing_in }, optional longitudinal_bars.",
      "struct.rc_column: b_in, h_in, f'c, bar_size, bars_per_b_face, bars_per_h_face, pu_kip and mu_kip_ft (or dead_kip and live_kip), optional mu_minor_kip_ft (Bresler) and unsupported_length_ft (slenderness flag).",
      "Read run.values by key (passes, governing, max_utilisation, utilisation_<check>) and run.issues (every failure is an error; an info says a licensed engineer must review). Loads combine only D and L (the larger of 1.4D and 1.2D + 1.6L).",
      "Footing loads from the model: the Pad Footing Schedule's gravity_dead, gravity_live and gravity_equipment columns (documents.scheduleRows). A live sheet: add_field_block with calc { template: \"struct.spread_footing\" } on a pad footing.",
    ],
    uses: ["ctx.calc", "ctx.calcs", "documents.scheduleRows", "ctx.report"],
    topics: ["spread footing", "isolated footing", "pad footing", "footing design", "wall footing", "strip footing", "punching shear", "two-way shear", "soil bearing", "concrete column", "tied column", "interaction diagram", "ACI 318", "rebar", "foundation design", "structural calc"],
    example: KIT_EXAMPLE_SOURCES["concrete-foundation-design"]!,
  },
  {
    name: "Prestressed precast member check",
    task: "prestressed member",
    summary:
      "Check a simply supported pretensioned precast member (double tee, inverted tee, rectangular or L beam, with or without a composite topping) to ACI 318-19 with `struct.prestressed_member`: strand stresses, concrete stresses at transfer and service (Class U / T / C), φMn with the approximate fps against Mu, 1.2 Mcr, simplified shear at h/2, camber with the PCI long-time multipliers and live-load deflection. Inputs are plain numbers with the unit in the name (section properties, strands, eccentricity at the end and midspan, a lump-sum loss, topping, loads, load factors). Needs licensed review.",
    steps: [
      "ctx.calc({ calc: \"struct.prestressed_member\", inputs }) with the section (area_in2, inertia_in4, yb_in, h_in, top_width_in, top_flange_in, web_width_in), concrete (fci_psi, fc_psi), strands (strand_count, e_end_in, e_mid_in, loss_percent), topping (topping_in, topping_fc_psi) and loads (superimposed_dead_plf, live_plf; dead_factor / live_factor default 1.2 / 1.6).",
      "Read run.values by key: phi_mn_kip_ft, mu_kip_ft, flexure_ratio, service_class, phi_vc_kip, vu_kip, camber_final_in, live_deflection_in, checks_failed; each error or warning issue names its ACI 318-19 clause.",
      "To show it on a sheet: documents.placeCalcBlock(ctx, sheet, \"struct.prestressed_member\", at, { subjectId: beamId, options }) with the same inputs as options; with a beam as subject the block takes the span from the beam (and the live load from the gravity load path unless options give live_plf).",
    ],
    uses: ["ctx.calc", "building.beam", "documents.sheet", "documents.placeCalcBlock", "ctx.report"],
    topics: ["prestressed", "pretensioned", "precast", "double tee", "inverted tee", "12DT34", "parking garage", "strand", "camber", "transfer stress", "service stress", "ACI 318", "PCI", "flexural strength", "phi Mn", "cracking moment", "shear", "deflection", "struct.prestressed_member", "beam check", "concrete beam"],
    example: KIT_EXAMPLE_SOURCES["prestressed-double-tee"]!,
  },
  {
    name: "Receptacles by code spacing",
    task: "receptacles",
    summary: "Receptacles in rooms by NEC 210.52 wall spacing (or a density preset), each with its clause, placed as one edit.",
    steps: ["Rooms (building.room, or the model's); ctx.propose(\"electrical.receptacles\", { typeId, roomIds, options: { mode: \"dwelling\", edition } }); read proposal.summary (passes or not); ctx.acceptGhosts with the ghosts to keep. Circuiting is a separate step."],
    uses: ["building.room", "ctx.propose", "ctx.acceptGhosts"],
    topics: ["receptacles", "outlets", "receptacle spacing", "nec 210.52", "6 ft rule", "devices by code"],
    example: layout(`${UNIT}\n${RECEPTACLES}`),
  },
  {
    name: "Room and space schedules",
    task: "room schedules",
    summary: "A schedule of rooms, spaces or zones (any class) with fields, totals, sorting and grouping, on a sheet.",
    steps: ["documents.scheduleFields(ctx, [\"gen.space\"]) lists the fields; documents.schedule with classes and columns (totals: true adds the grand total); documents.place it on a sheet."],
    uses: ["documents.scheduleFields", "documents.schedule", "documents.place"],
    topics: ["room schedule", "space schedule", "room finish", "area schedule", "occupancy schedule"],
    example: layout(`${UNIT}\n    const rooms = documents.schedule(ctx, { name: "Room schedule", classes: ["arch.room"], columns: ["number", "name", "area"], sort: ["number"], totals: true });\n    const sheet = documents.sheet(ctx, { number: "A-601", name: "Room schedule" });\n    documents.place(ctx, sheet, rooms, { x: units.mm(200), y: units.mm(400) });`),
  },
  {
    name: "Stack DFU schedule",
    task: "schedule values",
    summary: "Each stack's DFU once per row and total; floors are stories only.",
    steps: [
      "documents.schedule(ctx, { classes: [\"mep.pipe\"], columns: [\"system\", \"stack.level_range\", \"stack.floors\", \"stack.dfu\"], filters: [{ path: \"stack.level_range\", op: \"present\" }], groups: [\"system\", \"stack.level_range\"], itemize: false, totals: true }).",
      "Read it with documents.scheduleRows on reads: { all: true }: the stack fields walk pipes, fittings, fixtures, load points and levels, and a narrower reads is refused with the kinds to add.",
      "A level read as the wrong kind: building.setBuildingStory(ctx, level, false) makes it a datum (true a story).",
      "Why: every piece of a stack carries the stack's DFU, so a combined row and the total fold it once per stack (5 pieces of a 21 DFU stack read 21, not 105); a datum level (\"U.S. 4TH FLOOR BEAM\", \"L1 Ceiling\") is never a floor; a total on stack.size is refused.",
    ],
    uses: ["documents.schedule", "documents.scheduleRows", "building.isBuildingStory", "building.setBuildingStory"],
    topics: ["stack schedule", "riser schedule", "stack DFU", "DFU total", "total once per stack", "combined row", "itemize false", "totals multiply", "stack.floors", "stack.level_range", "stack.dfu", "building story", "datum level", "floors count", "condensate stack"],
    example: KIT_EXAMPLE_SOURCES["stack-schedule"]!,
  },
  {
    name: "Read a schedule's numbers",
    task: "schedule values",
    summary: "A schedule's rows and totals as numbers (SI or display units) and formatted display strings, to decide edits (sizes, counts, what is missing).",
    steps: ["documents.scheduleRows(ctx, schedule, { units: \"display\" }) on any list schedule: cells by column id (SI by default, or column display units with { units: \"display\" }), rows[i].display formatted strings, columns[i].unit, totals, displayTotals, and totalRows. Panel and feeder forms: ctx.read(\"electrical.loads\")."],
    uses: ["documents.scheduleRows"],
    topics: ["schedule rows", "read schedule", "totals", "displayTotals", "display units", "count"],
    example: layout(`${UNIT}\n    const rooms = documents.schedule(ctx, { name: "Room schedule", classes: ["arch.room"], columns: ["number", "name", "area"], totals: true });\n    const big = documents.scheduleRows(ctx, rooms).rows.filter((r) => Number(r.cells.area ?? 0) > 20);\n    ctx.label(\`\${big.length} rooms over 20 m²\`);`),
  },
  {
    name: "Rebalance a panel",
    task: "panel rebalancing",
    summary: "Move circuits between slots so the panel's phases carry even loads, as one edit.",
    steps: ["ctx.read(\"electrical.rebalance_plan\", { panel }) returns the moves, before and after VA per phase, and the command (null when nothing helps); ctx.editSteps(plan.command) sends it."],
    uses: ["ctx.read", "ctx.editSteps"],
    topics: ["rebalance", "phase balance", "unbalance", "panel phases"],
    example: layout(`${CIRCUITED}\n    const plan = ctx.read<{ command: unknown; message: string }>("electrical.rebalance_plan", { panel: "LP-1" });\n    ctx.label(plan.message);\n    if (plan.command) ctx.editSteps(plan.command);`),
  },
  {
    name: "Room circuit templates",
    task: "circuit templates",
    summary: "A firm's room convention (bedroom on one circuit, living room on another) applied to dwelling units on the panels you name.",
    steps: ["Save the template (save_catalog_entry, type circuit_template) or use the model's; ctx.read(\"electrical.circuit_template_plan\", { template, units: [{ panel, rooms }] }); ctx.editSteps(plan.command). The script names each unit's panel: nothing picks one."],
    uses: ["ctx.edit", "ctx.read", "ctx.editSteps"],
    topics: ["circuit template", "room template", "dwelling units", "circuit apartments"],
    example: layout(CIRCUITED),
  },
  {
    name: "Tag and dimension a plan",
    task: "annotate a plan",
    summary: "Every duct tagged clear of the others and the walls dimensioned, in one script.",
    steps: ["documents.autoTag(ctx, { view, categories }) then documents.autoDimension(ctx, { view, elements, mode })."],
    uses: ["documents.autoTag", "documents.autoDimension"],
    topics: ["auto tag", "auto dimension", "annotate plan", "tag all"],
    example: route(`${DUCTS}\n    documents.autoTag(ctx, { view: plan, categories: ["duct"] });\n    documents.autoDimension(ctx, { view: plan, elements: ctx.model.ofKind("run_segment").map((e) => e.id), mode: "each" });`).replace("reads: { levels: true }", `reads: ${RUNS}`),
  },
  {
    name: "Pack sheets",
    task: "sheet layout",
    summary: "Views placed on a sheet and arranged to fit its drawing area.",
    steps: ["documents.place each view (anywhere), then documents.packSheet(ctx, sheet, { mode, fitScales })."],
    uses: ["documents.place", "documents.packSheet"],
    topics: ["arrange sheet", "sheet layout", "pack sheet", "fit on sheet"],
    example: layout(`    const sheet = documents.sheet(ctx, { number: "M-101", name: "Plans" });\n    for (const level of ctx.model.levels()) documents.place(ctx, sheet, documents.planView(ctx, { level: level.id, name: \`\${String(level.name)} - Mechanical\`, scale: 48 }), { x: units.mm(100), y: units.mm(100) });\n    documents.packSheet(ctx, sheet, { mode: "grid", columns: 2 });`),
  },
  {
    name: "Transformer secondary grounding on a live one-line",
    task: "transformer bond",
    summary: "Set the secondary bond location and optional grounding electrode conductor (GEC) callout on a transformer. The live diagram reads the same equipment values as Properties.",
    steps: [
      "On Showcase, select T-1 or replace t-1 with a transformer ID. Confirm the secondary system and intended bonding point.",
      "Automatic asks you to verify the bond location for a named four-wire wye or an entered GEC. At transformer draws the branch. At first disconnect prints the location. Hide omits generated annotations. Check custom labels for conflicting grounding notes.",
      "Enter a verified size and material separately in electrical.grounding_electrode_conductor. The symbol does not size a conductor or establish a physical connection.",
    ],
    uses: ["ctx.edit", "documents.renderView"],
    topics: ["transformer", "transformer grounding", "secondary bond", "bond at first disconnect", "system bonding jumper", "GEC", "X0", "grounding electrode conductor", "one-line"],
    needsModelContent: true,
    example: layout(`    ctx.note({ publicNote: "Check the secondary bond location at T-1 on the live one-line." });
    const current = ctx.model.get("t-1").values;
    if (current && typeof current === "object" && !("electrical.secondary_bond" in current)) {
      ctx.edit({ type: "set_element_values", elementIds: ["t-1"], values: { "electrical.secondary_bond": "Automatic" } });
    }
    documents.renderView(ctx, "view-oneline", { maxPx: 1200 });`, "{ all: true }"),
  },
  {
    name: "One-line diagram",
    task: "one-line",
    summary: "An electrical one-line drawn from a distribution you describe, or a live one-line or riser from the model, on a sheet.",
    steps: ["documents.oneLine(ctx, { name, diagram }) or { name, live: \"one_line\" }; documents.place it at scale 1."],
    uses: ["documents.oneLine", "documents.place"],
    topics: ["one-line", "single line diagram", "riser", "distribution"],
    example: layout(`    const live = documents.oneLine(ctx, { name: "E-602 One-line (live)", live: "one_line" });\n    const sheet = documents.sheet(ctx, { number: "E-602", name: "One-line" });\n    documents.place(ctx, sheet, live, { x: units.mm(300), y: units.mm(300) }, 1);`),
  },
  {
    name: "Swap a terminal for a different neck size",
    task: "duct routing",
    summary: "Change a grille, register or diffuser to a type with a different neck size and resize the straight run that ends on it, in one edit with no transition. `equipment.changeType` alone is refused when the new neck doesn't fit the run (`profile_incompatible`, \"it needs a transition\"), and `routes.resize` alone leaves the old terminal behind a transition; `routes.resize` with `retypeEnd: { part, type }` does both at once. The part keeps its place, mark and connection; one undo step reverts both.",
    steps: ["routes.resize(ctx, { segments: <the branch's straight pieces>, size: <the new neck size>, retypeEnd: { part: <terminal id>, type: <type id whose neck takes that size> } })."],
    uses: ["routes.resize", "equipment.changeType"],
    topics: ["swap grille", "swap diffuser", "swap register", "change terminal type", "neck size", "different neck size", "bigger grille", "next size up", "retype terminal", "retypeEnd", "it needs a transition", "doesn't fit", "profile_incompatible", "resize branch and grille", "balance erv", "set_part_type", "changeType", "exhaust grille", "kitchen exhaust"],
    example: KIT_EXAMPLE_SOURCES["swap-terminal-neck-size"]!,
  },
  {
    name: "Size ducts from airflow",
    task: "duct sizing",
    summary: "The duct size a system's friction, velocity and aspect limits call for, used to route or resize.",
    steps: ["ctx.read(\"mechanical.duct_size\", { cfm, shape, height_mm }) or { element_id } for a routed segment; route or resize with the suggested size (mm)."],
    uses: ["ctx.read", "routes.along"],
    topics: ["duct size", "size duct", "friction rate", "velocity", "duct sizing"],
    example: route(`    for (const [i, cfm] of [1600, 800].entries()) {\n      const advice = ctx.read<{ suggested: { size: { width: number; height: number } } }>("mechanical.duct_size", { cfm, shape: "rect", height_mm: 305 });\n      const { width, height } = advice.suggested.size;\n      routes.along(ctx, { level: "L1", domain: "duct", size: routes.rect(units.mm(width), units.mm(height)), system: { id: "sa-1", kind: "supply_air" }, height: units.ft(9), points: [{ x: units.ft(0), y: units.ft(10 + 8 * i) }, { x: units.ft(30), y: units.ft(10 + 8 * i) }] });\n    }`),
  },
  {
    name: "Clash check",
    task: "coordination",
    summary: "Route, check for clashes and adjust in one script.",
    steps: ["checks.clashes(ctx) after the routes: each finding names the elements and where; move one with ctx.edit (or route it at another height) and check again."],
    uses: ["checks.clashes", "routes.along"],
    topics: ["clash", "coordination", "interference", "clash detection"],
    example: route(`${DUCTS}\n    const clashes = checks.clashes(ctx, { ruleset: "coordination" });\n    ctx.label(\`\${clashes.length} clash(es) after routing\`);`),
  },
  {
    name: "Levels from a linked model",
    task: "linked levels",
    summary: "The model's levels matched to a linked architectural model's storeys.",
    steps: ["Give the storeys (the host's link lists them; a script takes them as values); building.levelSyncPlan previews; building.syncLevels applies."],
    uses: ["building.levelSyncPlan", "building.syncLevels"],
    topics: ["linked levels", "storeys", "architect levels", "sync levels"],
    example: layout(`    const storeys = { reference: "arch-link", storeys: [{ storeyId: "s3", name: "Level 3", elevation: units.ft(26) }, { storeyId: "s4", name: "Roof", elevation: units.ft(39) }] };\n    ctx.label(building.levelSyncPlan(ctx, storeys).rows.map((r) => \`\${r.storeyName}: \${r.action}\`).join(", "));\n    building.syncLevels(ctx, storeys);`),
  },
  {
    name: "Catalogues",
    task: "catalogues",
    summary: "What the libraries hold: starter part types, fitting families, detail components, and the electrical and plumbing catalogues.",
    steps: ["parts.starterTypes, routes.fittingTypes, documents.detailLibrary; ctx.read(\"electrical.catalog\") and ctx.read(\"bim_plumbing_catalog\") for the add-ons'. The firm's saved library is the host's."],
    uses: ["parts.starterTypes", "routes.fittingTypes", "documents.detailLibrary", "ctx.read"],
    topics: ["catalogue", "catalog", "library", "part types", "fittings", "detail components", "pipe types"],
    example: layout(`    const receptacle = parts.starterTypes(ctx, "receptacle")[0];\n    const fittings = routes.fittingTypes(ctx, { domain: "pipe", service: "drainage" });\n    ctx.label(\`\${receptacle?.definition.typeName ?? "no receptacle"}; \${fittings.length} drainage fittings\`);\n${ROOF}`),
  },
  {
    name: "Ceiling and floor heights",
    task: "surfaces",
    summary: "The floor, ceiling, roof and structure over a point, to set a run's or a unit's height.",
    steps: ["building.surfacesAt(ctx, { at, level }) or { element }; use ceiling or structureAbove elevationMm to pick a height."],
    uses: ["building.surfacesAt", "routes.along"],
    topics: ["ceiling height", "structure above", "floor elevation", "clearance", "surfaces"],
    example: route(`    const over = building.surfacesAt(ctx, { at: { x: units.ft(10), y: units.ft(10) }, level: "L1" });\n    const topMm = over.structureAbove?.aboveFloorMm ?? over.ceiling?.aboveFloorMm ?? 3000;\n    routes.along(ctx, { level: "L1", domain: "duct", size: routes.rect(units.in(16), units.in(10)), system: { id: "sa-1", kind: "supply_air" }, height: units.mm(Math.max(2400, topMm - 400)), points: [{ x: units.ft(0), y: units.ft(10) }, { x: units.ft(20), y: units.ft(10) }] });`),
  },
  {
    name: "Photometrics, daylight and egress lighting",
    task: "photometrics",
    summary: "Assign IES LM-63 profiles and emergency drivers to luminaires, verify normal illuminance (4-bounce patch radiosity + task surfaces + ASHRAE 90.1 LPD), run CIE Daylight Factor or NFPA 101/IBC 90-minute egress compliance, turn on plan iso-contours, or export LBNL Radiance .rad/.ies files.",
    steps: [
      "Attach built-in or custom IES LM-63 files and emergency battery metadata with electrical.setLuminaireIes.",
      "Run electrical.runPhotometrics (calculationMode: \"detailed\" | \"surfaces\", 4-bounce patch radiosity) for room, countertop, and 3D stair footcandles + LPD, or electrical.runDaylightAnalysis for CIE Daylight Factor (DF%).",
      "Run electrical.runEgressLightingCheck for NFPA 101 §7.9.2.1 / IBC §1008.3.5 initial & 90-minute compliance along corridors, 3D stairs, and exit discharge.",
      "Toggle plan footcandle grids & contours with electrical.enablePhotometricOverlay, place live schedules with documents.formSchedule (photometric_summary / egress_lighting_compliance), or export standard Radiance scene files with electrical.exportRadiance.",
    ],
    uses: ["electrical.setLuminaireIes", "electrical.runPhotometrics", "electrical.runDaylightAnalysis", "electrical.runEgressLightingCheck", "electrical.enablePhotometricOverlay", "electrical.exportRadiance"],
    topics: ["photometrics", "ies", "footcandles", "egress lighting", "nfpa 101", "daylight", "daylight factor", "radiosity", "radiance", "lpd", "illuminance"],
    example: layout(`${WALLS}\n${PLAN}\n    building.room(ctx, { level: "L1", number: "101", name: "Open Office", outline: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(30), y: units.ft(0) }, { x: units.ft(30), y: units.ft(20) }, { x: units.ft(0), y: units.ft(20) }] });\n    const f1 = equipment.place(ctx, { level: "L1", type: "builtin:troffer-2x4-led-em@1", at: { x: units.ft(10), y: units.ft(10) }, height: units.ft(9), mark: "EM1" });\n    electrical.setLuminaireIes(ctx, f1, { profile: "troffer_2x4_led", emergencyMode: "battery_pack", emergencyLumens: 1400, egressFixture: true });\n    const normal = electrical.runPhotometrics(ctx, { calculationMode: "surfaces" });\n    const egress = electrical.runEgressLightingCheck(ctx, { gridSpacing: units.ft(2) });\n    electrical.enablePhotometricOverlay(ctx, plan, { mode: "normal", showContours: true, showGridValues: true });\n    ctx.report("Lighting summary", { normal, egress });`, '{ levels: true, calc: ["electrical.photometrics_normal", "electrical.photometrics_egress"] }'),
  },
  {
    name: "CAD drafting detail views",
    task: "drafting details",
    summary: "Author permit-ready 2D CAD mechanical/architectural details with proper lineweight hierarchy, halftone/screened material hatches, trade detail components, break lines, real CAD dimensions, margin-aligned callout stacks with horizontal-shoulder filled-arrow leaders, tight crop fitting, and automated overlap QA.",
    steps: [
      "Create a drafting view with drafting.view (e.g. scale: 16 for 3/4\" = 1'-0\") and inspect available symbols/hatches with drafting.catalog.",
      "Draft background material sections first using drafting.region with tone: \"halftone\" or \"screened\" (metal_deck, insulation_rigid, concrete, masonry, gypsum, acoustic) and drafting.batt for cavity insulation.",
      "Draw primary equipment/ductwork outlines with lineStyle: \"wide\", secondary internal detail with \"medium\", clearances with \"hidden\", and duct centerlines with \"center\"; place standard trade symbols with drafting.component and clean terminations with drafting.breakLine.",
      "Add real CAD dimensions (drafting.dimension) and place all callout notes outside the geometry in aligned left/right columns with drafting.calloutStack (auto-spaced, masked, horizontal-shoulder filled_arrow leaders) — never scatter raw unmasked text over linework.",
      "Call drafting.fitCrop to set a tight crop box, run drafting.check to verify zero text overlaps, zero unmasked line crossings, and zero out-of-crop items, then place the detail view on a sheet with documents.place.",
    ],
    uses: [
      "drafting.view",
      "drafting.region",
      "drafting.rect",
      "drafting.line",
      "drafting.component",
      "drafting.breakLine",
      "drafting.dimension",
      "drafting.calloutStack",
      "drafting.detailTitle",
      "drafting.fitCrop",
      "drafting.check",
      "documents.place",
    ],
    topics: ["detail view", "drafting", "cad detail", "mechanical detail", "roof curb", "exhaust fan", "callout", "leader", "hatch", "break line", "dimension"],
    example: layout(`    const detail = drafting.view(ctx, { name: "M-501 Exhaust Fan Wall Detail", scale: 16, discipline: "mechanical" });\n    drafting.detailTitle(ctx, { view: detail, at: { x: units.in(-34), y: units.in(34) }, title: "TOILET EXHAUST FAN & HOODED WALL CAP", subtitle: "SCALE: 3/4\\" = 1'-0\\"" });\n    drafting.region(ctx, { view: detail, rect: { at: { x: units.in(32), y: units.in(-10) }, width: units.in(8), height: units.in(36) }, hatch: "masonry", tone: "halftone", lineStyle: "wide" });\n    drafting.breakLine(ctx, { view: detail, from: { x: units.in(31), y: units.in(26) }, to: { x: units.in(41), y: units.in(26) }, maskSide: "left" });\n    drafting.component(ctx, { view: detail, symbol: "mechanical.exhaust_fan_ceiling", at: { x: units.in(0), y: units.in(0) }, width: units.in(14), height: units.in(12) });\n    drafting.rect(ctx, { view: detail, at: { x: units.in(14), y: units.in(3) }, width: units.in(26), height: units.in(6), lineStyle: "wide" });\n    drafting.line(ctx, { view: detail, from: { x: units.in(14), y: units.in(6) }, to: { x: units.in(40), y: units.in(6) }, lineStyle: "center" });\n    drafting.component(ctx, { view: detail, symbol: "mechanical.hooded_louver", at: { x: units.in(40), y: units.in(1) }, width: units.in(10), height: units.in(10) });\n    drafting.dimension(ctx, { view: detail, from: { x: units.in(14), y: units.in(9) }, to: { x: units.in(14), y: units.in(3) }, offset: units.in(-0.35), suffix: " Ø DUCT" });\n    drafting.calloutStack(ctx, { view: detail, side: "right", x: units.in(56), topY: units.in(24), notes: [{ text: "EXTERIOR MASONRY WALL\\nSEAL PENETRATION W/ CAULK", to: { x: units.in(38), y: units.in(20) } }, { text: "6\\" Ø HOODED WALL CAP (LOUV-1A/1B)\\nW/ BDD & 1/4\\" BIRD SCREEN", to: { x: units.in(48), y: units.in(7) } }] });\n    drafting.calloutStack(ctx, { view: detail, side: "left", x: units.in(-8), topY: units.in(22), notes: [{ text: "CEILING EXHAUST FAN (EF-1A/1B)\\nGREENHECK SP-A50-QD (70 CFM)", to: { x: units.in(6), y: units.in(8) } }, { text: "FLEX DUCT CONN. — MAX 2'-0\\"\\n(KEEP TAUGHT)", to: { x: units.in(16), y: units.in(6) } }] });\n    drafting.fitCrop(ctx, detail);\n    const qa = drafting.check(ctx, detail);\n    ctx.report("Detail QA", qa);`, "{ ids: [] }"),
  },
  {
    name: "Sheet review markups",
    task: "sheet markups",
    summary: "Find every sheet with human felt-tip marker redlines, render the sheet PNG images (full sheet + zoomed crop) directly in bim_run_script, read exact model coordinates for every overlapped viewport, and yellow-line markups as addressed once modeled.",
    steps: [
      "Read sheets, viewports, views, and drawing_items (reads: { levels: true, kinds: [\"sheet\", \"viewport\", \"view\", \"drawing_item\"] }).",
      "Before printing or after rebasing, run markups.orphaned(ctx) with reads: { all: true } to identify review notes that have lost their sheet.",
      "Call markups.renderAllMarkedSheets(ctx) to queue full-sheet and zoomed-crop PNG renders with vivid markups over crisp monochrome linework, and call markups.list(ctx, sheetId) for exact viewport model coordinates (ft).",
      "Inspect the returned PNG images directly, model the requested revisions (routes, equipment, tags), and yellow-line the handled strokes with markups.markAddressed(ctx, ids, { note }).",
      "Each markup's note prints beside it in black wherever markups are drawn (editor, sheet image, check-set PDF). A stroke with no note prints as bare ink: find those with markups.list(ctx, sheetId).filter((m) => !m.note) and write plain words with markups.setNote(ctx, ids, note), giving every stroke of one hand-drawn mark the same note.",
    ],
    uses: ["markups.sheetsWithMarkups", "markups.list", "markups.renderSheet", "markups.renderAllMarkedSheets", "markups.setNote", "markups.markAddressed"],
    topics: ["sheet markups", "redlines", "yellow lines", "marker", "review markups", "handwritten notes", "render sheet image"],
    example: layout(`    const sh = documents.sheet(ctx, { number: "M-101", name: "Mechanical Plan" });\n    const id = markups.add(ctx, sh, { points: [{ x: 140, y: 150 }, { x: 280, y: 150 }], color: "#dc2626" });\n    const { sheets } = markups.renderAllMarkedSheets(ctx);\n    ctx.report("Open markups", { sheets, detail: markups.list(ctx, sh) });\n    markups.markAddressed(ctx, [id], { note: "Routed duct per redline" });`, '{ levels: true, kinds: ["sheet", "viewport", "view", "drawing_item"] }'),
  },
  {
    name: "Civil LandXML grading and cut/fill",
    task: "civil grading",
    summary: "Author feature lines, build Constrained Delaunay TIN grading surfaces, compute shrink/swell earthwork balance, run TR-55/Kirpich Tc, FHWA HEC-22 HGL/EGL backwater, inlet capacity, detention routing, and place printable inlet charts & storm profiles.",
    steps: [
      "Record projected CRS/datum/grid factor with `building.setSiteCrs` (supporting `ftUS` US survey feet and survey benchmarks).",
      "Import existing terrain with `civil.importLandXml`, author proposed pads/curbs/swales/ADA routes with `civil.featureLine`, and triangulate breaklines into a proposed TIN with `civil.buildGradingSurface`.",
      "Compute prismoidal earthwork with topsoil strip and shrink/swell via `civil.earthwork`, inspect grading/ADA compliance via `civil.gradingDiagnostics`, and verify cover depth & utility crossings via `civil.siteDiagnostics`.",
      "Tie project zero to the vertical datum (`building.setSiteCrs` `projectBaseElevation`) and turn a civil plan into the grading plan with `civil.setSitePlanGraphics` (`mode: \"grading\", elevations: \"datum\"`). Supply `finishedFloorSlabId` for a verified finished floor.",
      "Run `civil.timeOfConcentration`, `civil.stormHydraulics`, `civil.hec22Hgl`, `civil.inletCapacity`, and `civil.detentionRouting`, then place differential H:V storm profiles (`documents.profileView`) and live inlet curves (`civil.placeInletChart`).",
    ],
    uses: [
      "building.setSiteCrs",
      "building.surfaceElevation",
      "civil.importLandXml",
      "civil.featureLine",
      "civil.spotElevation",
      "civil.buildGradingSurface",
      "civil.earthwork",
      "civil.gradingDiagnostics",
      "civil.setSitePlanGraphics",
      "civil.timeOfConcentration",
      "civil.stormHydraulics",
      "civil.hec22Hgl",
      "civil.inletCapacity",
      "civil.detentionRouting",
      "civil.placeInletChart",
      "documents.profileView",
    ],
    topics: ["civil", "grading", "landxml", "tin", "feature line", "earthwork", "cut and fill", "cut fill", "terrain", "topography", "site grading", "crs", "ftus", "profile view", "cover depth", "crossings", "hec-22", "hgl", "inlet", "detention", "tr-55", "idf"],
    needsModelContent: true,
    example: layout(`    const landXml = \`<?xml version="1.0"?><LandXML version="1.2"><Units><Imperial linearUnit="foot"/></Units><Surfaces><Surface name="Existing"><Definition surfType="TIN"><Pnts><P id="1">0 0 100</P><P id="2">0 80 100</P><P id="3">80 80 100</P><P id="4">80 0 100</P></Pnts><Faces><F>1 2 3</F><F>1 3 4</F></Faces></Definition></Surface></Surfaces></LandXML>\`;\n    civil.importLandXml(ctx, { landXml, level: "L1", roles: { Existing: "existing" } });\n    const pad = civil.featureLine(ctx, { name: "Building Pad", role: "building_pad", closed: true, level: "L1", vertices: [{ x: units.ft(15), y: units.ft(15), elevation: units.ft(101.5), label: "FFE" }, { x: units.ft(65), y: units.ft(15), elevation: units.ft(101.5), label: "FFE" }, { x: units.ft(65), y: units.ft(65), elevation: units.ft(101.5), label: "FFE" }, { x: units.ft(15), y: units.ft(65), elevation: units.ft(101.5), label: "FFE" }] });\n    const fg = civil.buildGradingSurface(ctx, { name: "Proposed Grade", role: "proposed", level: "L1", featureLineIds: [pad], compositeBaseSurfaceId: "gs-existing" });\n    const earthwork = civil.earthwork(ctx, { existingId: "gs-existing", proposedId: fg, topsoilDepth: units.in(6), cutShrinkFactor: 0.85, fillSwellFactor: 1.15 });\n    const tc = civil.timeOfConcentration(ctx, { method: "kirpich", length: units.ft(350), slopeFtPerFt: 0.02, returnPeriodYr: 10 });\n    ctx.report("Civil summary", { fg, earthwork, tc });\n    ctx.label("Author grading surface and report earthwork & hydrology");`, '{ levels: true, calc: ["civil.earthwork_balance"] }'),
  },
  {
    name: "Commercial plumbing and fuel gas kit",
    task: "plumbing kit",
    summary: "Configure pipe system design (fuel gas, water flow test, DHWR, storm, drainage), place regulators/valves/backflow/cleanouts, name vertical stacks, apply pipe insulation schedules, size systems with IFGC/IPC, and route combustion vents using the `plumbing` kit.",
    steps: [
      "Route piping with `routes.along` / `routes.branch` / `routes.connectInto` and set system design via `plumbing.setSystemDesign` (fuel gas 2 psi vs 7 in. w.c., domestic water `flowTest`, `dhwr`, `rainfallInPerHr`).",
      "Place inline regulators, shutoffs, drip legs, check/balancing valves, backwater valves (`backwater_valve`), or backflow devices (`rpz`/`dcva`/`pvb`) with `plumbing.placeAccessory`, and run `plumbing.proposeCleanouts(ctx, { system, apply: true })` on horizontal drains.",
      "Size the system with `plumbing.sizeSystem(ctx, { system, apply: true })`, name vertical stacks with `plumbing.manageStack` (move one with `plumbing.moveStack`), set project pipe insulation with `plumbing.setInsulationSchedule`, and inspect `plumbing.gasReport`, `plumbing.waterReport`, and `plumbing.outfallReport`.",
      "Route gas-fired water heater/boiler exhaust and combustion air intake with `plumbing.connectCombustionVent`.",
    ],
    uses: [
      "plumbing.setSystemDesign",
      "plumbing.sizeSystem",
      "plumbing.placeAccessory",
      "plumbing.proposeCleanouts",
      "plumbing.manageStack",
      "plumbing.moveStack",
      "plumbing.setInsulationSchedule",
      "plumbing.gasReport",
      "plumbing.waterReport",
      "plumbing.outfallReport",
      "plumbing.connectCombustionVent",
    ],
    topics: ["plumbing", "plumbing kit", "fuel gas", "hybrid gas", "dhwr", "recirculation", "cleanouts", "stack", "pipe insulation", "combustion vent", "water report", "gas report"],
    example: route(`    const range = equipment.place(ctx, { level: "L1", type: "builtin:plumbing-gas-range@1", at: { x: units.ft(15), y: units.ft(4) }, mark: "GR-1" });\n    const main = routes.along(ctx, { level: "L1", domain: "pipe", size: routes.pipe(units.in(1), "black_steel"), system: { id: "gas-1", kind: "natural_gas", name: "Fuel Gas" }, height: units.ft(10), points: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(30), y: units.ft(0) }] });\n    routes.connectInto(ctx, { from: [{ elementId: range.id, port: "g" }], into: main.segment(1) });\n    plumbing.setSystemDesign(ctx, "gas-1", { fuel: "natural_gas", inletPressurePsi: 2, allowableDropPsi: 1, gasSizing: "longest_length" });\n    plumbing.placeAccessory(ctx, { segment: main.segment(1), at: units.ft(20), kind: "gas_regulator", regulator: { role: "line", outletInWc: 7, dropInWc: 0.5, vent: "vent_limiter" } });\n    const sized = plumbing.sizeSystem(ctx, { system: "gas-1", apply: true, fuelGasEdition: "2021" });\n    if (!sized.ok) throw new Error(sized.reason ?? "Gas sizing failed.");\n    ctx.report("Gas sizing", { totalMbh: sized.totalMbh, applied: sized.applied });`, '{ levels: true, calc: ["plumbing.gas_system"] }'),
  },
  {
    name: "Mechanical HVAC kit",
    task: "mechanical kit",
    summary: "Configure duct system criteria, connect ceiling diffusers with CFM, size ductwork, insert inline fire/smoke/volume dampers or fans, and audit building pressurization & fan ESP using the `mechanical` kit.",
    steps: [
      "Route duct trunks with `routes.along` and configure duct design/insulation/equal-friction criteria with `mechanical.setSystemDesign`.",
      "Connect supply/return/exhaust air terminals and set per-terminal airflow in one step with `mechanical.connectDiffusers`.",
      "Size duct segments with `mechanical.sizeDucts(ctx, { system, holdHeight, apply: true })`, insert dampers (`mechanical.placeDamper`) or inline equipment (`mechanical.placeAccessory`), and check building air balance & ESP with `mechanical.airBalance`.",
    ],
    uses: [
      "mechanical.setSystemDesign",
      "mechanical.sizeDucts",
      "mechanical.airBalance",
      "mechanical.placeDamper",
      "mechanical.placeAccessory",
      "mechanical.connectDiffusers",
    ],
    topics: ["mechanical", "mechanical kit", "hvac", "size ducts", "damper", "fire damper", "air balance", "pressurization", "connect diffusers"],
    example: route(`    const main = routes.along(ctx, { level: "L1", domain: "duct", size: routes.rect(units.in(20), units.in(12)), system: { id: "sa-1", kind: "supply_air", name: "Supply Air" }, height: units.ft(10.5), points: [{ x: units.ft(0), y: units.ft(10) }, { x: units.ft(30), y: units.ft(10) }] });\n    mechanical.setSystemDesign(ctx, "sa-1", { material: "galvanized", sizing: { frictionInPer100Ft: 0.08, maxVelocityFpm: 1200, maxAspectRatio: 4 } });\n    const d1 = equipment.place(ctx, { level: "L1", type: "builtin:supply-diffuser-24@1", at: { x: units.ft(18), y: units.ft(10) }, height: units.ft(9), mark: "SD-1" });\n    mechanical.connectDiffusers(ctx, { from: [{ part: d1, cfm: 350 }], into: main.segment(1) });\n    mechanical.placeDamper(ctx, { segment: main.segment(1), at: units.ft(8), kind: "volume", mark: "VD-1" });\n    const bal = mechanical.airBalance(ctx, { scope: "model" });\n    ctx.report("Air balance", bal.building);`, '{ levels: true, calc: ["mech.pressurization"] }'),
  },
  {
    name: "Under-slab plumbing plan views (viewBottom vs viewDepth)",
    task: "under-slab views",
    summary: "Show below-slab sanitary, grease, and storm drains cleanly on a floor plan without triggering `viewDepthMm >= 0` validation errors.",
    steps: [
      "`viewBottom` is a SIGNED height relative to the view's level: pass a negative length (e.g. `viewBottom: units.ft(-4)`) to reach 4 ft below finished floor.",
      "`viewDepth` is ALWAYS NON-NEGATIVE (`>= 0`, extra depth measured downward BELOW `viewBottom`): pass `viewDepth: units.ft(0)` when `viewBottom` is already negative, OR `viewBottom: units.ft(0), viewDepth: units.ft(4)` — NEVER pass a negative `viewDepth` (`viewDepthMm` schema requires `>= 0`).",
      "The effective lower reach is `levelElevation + viewBottom - viewDepth`; set `viewTopRef: \"level_above\"` or `viewTop: units.ft(10)` so overhead water/gas mains and under-slab drains appear together (or split into an Under-Slab DWV plan with `viewTop: units.ft(1)` and an Overhead Water/Gas plan).",
    ],
    uses: ["documents.planView", "documents.setView"],
    topics: ["under-slab", "underslab", "below slab", "viewBottom", "viewDepth", "viewDepthMm", "view range", "plumbing plan", "underground", "dwv plan"],
    example: layout(`    const underSlab = documents.planView(ctx, { level: "L1", name: "P-101 Under-Slab DWV Plan", discipline: "plumbing", scale: 48, cutHeight: units.ft(2), viewTop: units.ft(2), viewBottom: units.ft(-5), viewDepth: units.ft(0), detailLevel: "medium" });\n    const overhead = documents.planView(ctx, { level: "L1", name: "P-102 Domestic Water & Gas Plan", discipline: "plumbing", scale: 48, viewTopRef: "level_above", viewBottom: units.ft(0), viewDepth: units.ft(0), detailLevel: "medium" });\n    ctx.report("Plumbing plans", { underSlab, overhead });`),
  },
  {
    name: "Schedule column and formula syntax (documents.schedule)",
    task: "schedule columns",
    summary: "Write valid `documents.schedule` columns and formula expressions on the first try without schema or formula compiler errors.",
    steps: [
      "Inspect exact class IDs and field paths first with `documents.scheduleFields(ctx)` (lists all classes) and `documents.scheduleFields(ctx, [\"mep.plumbing_fixture\"])` (lists that class's fields and relationships).",
      "For `classes` schedules, each entry in `columns` is either a plain field-path string (`\"mark\"`, `\"type_name\"`, `\"own.dfu\"`) OR a full `ScheduleColumn` object `{ id, kind, ... }` — never `{ field: \"...\" }`.",
      "Formula columns (`kind: \"formula\"`) MUST wrap field paths in curly braces inside `expression` (e.g. `expression: \"{own.mbh} * 1000\"` or `expression: \"{area} * 2\"`) and respect dimensional units; bare unbraced names fail formula compilation.",
      "For Fahrenheit rounding, use `degF` for a standalone absolute temperature and `delta_degF` for a difference. In `round(72.5 degF, 1 °F)` the step is a difference and the result is 73 °F. Use explicit differences in conditional steps, such as `if(true, 1 delta_degF, 2 delta_degF)`.",
      "For simple single-category lists (`plumbing_fixture`, `mechanical_equipment`, `pipe`, `duct`), pass `{ name, category, columns: [\"mark\", \"type_name\", \"level\"] }` with plain string column names.",
    ],
    uses: ["documents.scheduleFields", "documents.schedule", "documents.scheduleRows"],
    topics: ["schedule", "schedule columns", "schedule formula", "formula syntax", "curly braces", "documents.schedule", "schedule error", "aggregate", "Fahrenheit", "round temperature", "temperature difference"],
    example: layout(`${UNIT}\n    const fields = documents.scheduleFields(ctx, ["arch.room"])[0]?.fields.map((f) => f.path) ?? [];\n    const sched = documents.schedule(ctx, { name: "Room Area Schedule", classes: ["arch.room"], columns: ["number", "name", { id: "area", kind: "field", path: "area", heading: "Area", total: true }, { id: "area_double", kind: "formula", expression: "{area} * 2", heading: "2x Area" }], sort: ["number"], totals: true });\n    ctx.report("Schedule", { sched, fieldCount: fields.length });`),
  },
  {
    name: "Write and verify a local requirement rule",
    task: "local rule and requirement state",
    summary: "Use a model input such as measured room area in a project-specific rule, then record a person's review against the derived requirement.",
    steps: [
      "Use `bim_script_reference({ command: \"add_local_rule\" })` for the whole rule shape. The script's `reads` loads model records. The rule's `reads` names input keys such as `space.area`, `space.occupants` and `space.use`. Formulas write these as `{space.area}`; a `delivered` field takes the bare key.",
      "Input keys a rule can name: `space.area`, `space.occupants`, `space.use`, `space.ceiling_height`, `space.name`, `space.number`, a boundary quantity such as `space.qto.boundary.window_area` or `space.qto.boundary.door_count`, or `space.<parameter>`; `ceiling.height_at`, `ceiling.form`, `ceiling.slope`; `zone.name`, `zone.purpose`, `zone.<parameter>`; `class.<classId>` (how many of that class are in the room, in ea); `determination.<key>` and `model.<key>` (a recorded decision's value); `stage.current`. Any other key reads that parameter on the anchored element. In `delivered` only, `class.<classId>:<parameter>` totals the parameter over the room's instances. A key the model can't answer gives no value, and the requirement stays open.",
      "Use `appliesAt.anchors` to name the exact room. Put your own project basis in `citation` and type every quantity in `parameters` or `produces` with its unit.",
      "Find the derived requirement's id in `ctx.decisions.why(roomId).requirements.items`. After a named person confirms the check, use `set_requirement_state` with that id, `status: \"verified\"` and `by`. An override also needs the replacement value and the person's reason.",
    ],
    uses: ["building.space", "ctx.edit", "ctx.decisions.why", "ctx.note"],
    topics: ["local rule", "rule reads", "input keys", "requirements", "requirement state", "verify requirement"],
    example: layout(`    // Synthetic example. Use the actual target id and the person's confirmed review in a real model.
    const roomId = building.space(ctx, { level: "L1", number: "QA-1", name: "Demo room",
      outline: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(12), y: units.ft(0) },
        { x: units.ft(12), y: units.ft(12) }, { x: units.ft(0), y: units.ft(12) }] });
    const ruleId = "demo.room-area";
    ctx.edit({ type: "add_local_rule", rule: {
      ruleId, title: "Demo room area", discipline: "architecture",
      summary: "The demo room needs at least 100 square feet.",
      citation: { instrument: "Synthetic project brief", edition: "1", section: "QA-1" },
      appliesAt: { anchors: [{ kind: "space", id: roomId }] },
      reads: ["space.area"], parameters: { minimum: { value: 100, unit: "ft2" } },
      produces: [{ key: "demo.room_area", anchor: "space", value: "{param.minimum}",
        unit: "ft2", compare: "at_least", delivered: "space.area" }],
      verification: { status: "proposed" },
    } });
    const requirement = ctx.decisions.why(roomId).requirements.items.find(
      (item) => item.node.kind === "requirement" && item.node.id.startsWith("local:" + ruleId + ":"),
    );
    if (!requirement) throw new Error("The area requirement did not apply to the demo room.");
    ctx.edit({ type: "set_requirement_state", requirementId: requirement.node.id, status: "verified",
      by: "Example reviewer", publicNote: "Reviewed the modeled 12-by-12-foot demo room against the 100-square-foot brief." });
    ctx.note({ publicNote: "Record the demo room's area review." });
    ctx.report("Requirement", requirement);`, '{ levels: true, kinds: ["space", "rule", "requirement_state"] }'),
  },
  {
    name: "Provenance, locked decisions and detail staleness",
    task: "provenance and decisions",
    summary: "Inspect prior design decisions and blast radius before editing, attach client-safe publicNote vs. org-scoped privateNote, supersede locked decisions only after engineer confirmation, and react to linked detail staleness.",
    steps: [
      "Read determinations, views, sheets, and viewports alongside model elements (`reads: { levels: true, kinds: [\"part\", \"determination\", \"view\", \"sheet\", \"viewport\"] }`).",
      "Inspect why an element or system is designed as-is with `ctx.decisions.why(id)` / `ctx.decisions.storybook()` and check blast radius (governed decisions, linked details, service links) with `ctx.decisions.dependsOn(id)` or `documents.linkedDetails(ctx, id)`.",
      "When `strictProvenance` is enabled, attach a rationale to every mutating script with `ctx.note({ publicNote, privateNote? })` or `ctx.decisions.record(...)` / `supersede(...)`. Keep client-facing rationale in `publicNote`; keep internal QA notes in `privateNote` (saved in the model on the run's change note; omitted from script/read surfaces by default unless the host explicitly authorizes `includePrivateNotes: true` for the caller).",
      "An edit to a shared part type (`set_parameters` with `scope: \"type\"`, or saving a changed type) counts as an edit to every placed part of that type: a decision on any of them blocks it under `strictProvenance` until superseded in the same script.",
      "If `bim_run_script` stops with `blocking_decisions`, surface the locked decision's `publicNote` and confirm with the engineer before calling `ctx.decisions.supersede({ determinationId, value, reasoning, publicNote, decidedBy })` in the same script as the edit.",
      "When a preview reports `detail_impacts`, review the flagged detail views (`linkedElementIds`), update their callouts/linework if needed, and advance `lastReviewedRevision` via `set_view_properties`.",
      "A preview lists the earlier decisions the change reaches by count and id: `governance.decisions` has `not_superseded_ids` (review or supersede these; the first ten also by title in `not_superseded_titles`), `superseded_ids` and `subject_ids`. When `may_be_truncated` is true, counts cover only the `returned` records and the total is unknown. Before applying, pass a few listed decision ids in `reads.ids` and inspect each with `ctx.model.get(id)`.",
    ],
    uses: [
      "ctx.decisions.why",
      "ctx.decisions.dependsOn",
      "ctx.decisions.storybook",
      "ctx.decisions.record",
      "ctx.decisions.supersede",
      "ctx.note",
      "documents.linkedDetails",
    ],
    topics: ["provenance", "strictProvenance", "decision", "determination", "supersede", "blocking_decisions", "publicNote", "privateNote", "storybook", "detail staleness", "detail_impacts", "linkedDetails", "decision_impacts", "governance", "compact preview"],
    example: layout(`    const part = parts.part("Water Heater", { type: "50 gal", category: "mechanical_equipment" });\n    part.cylinder({ diameter: units.in(22), length: units.in(58), axis: "z" });\n    ctx.edit({ type: "save_part_types", label: "Water heater type", types: [{ typeId: "example.wh.50", definition: part.build() }] });\n    const wh = equipment.place(ctx, { level: "L1", type: "example.wh.50", at: { x: units.ft(6), y: units.ft(6) }, mark: "WH-1" });\n    const detId = ctx.decisions.record({ subject: { kind: "element", id: wh.id }, key: "sizing_basis", value: "50 gal electric", title: "WH-1 capacity basis", reasoning: "Sized for fixture peak demand.", publicNote: "50 gal electric basis per fixture demand.", privateNote: "Internal QA: confirm submittal clearance.", decidedBy: "K. Engineer, PE", confidence: "high" });\n    ctx.note({ publicNote: "Placed WH-1 and recorded initial sizing basis.", privateNote: "Internal QA: follow up on electrical feed." });\n    ctx.report("Provenance", { detId, whyCount: ctx.decisions.why(wh.id).storybook.length, linkedDetails: documents.linkedDetails(ctx, wh.id) });\n    ctx.label("Place WH-1 with decision provenance");`, '{ levels: true, kinds: ["part", "determination", "view", "sheet", "viewport"] }'),
  },
  {
    name: "Export 3D/DWG",
    task: "export",
    summary: "Export model/view/sheet to GLB/OBJ/STL/IFC/DWG/DXF.",
    steps: [
      "Read the elements you want to export (`reads: { levels: true, kinds: [\"part\", \"part_type\"] }`, or `reads: { all: true }` for a full-building, view, or sheet export).",
      "Call `documents.exportModel(ctx, { format: \"dwg\", scope: \"model\", unit: \"in\" })` for 3D AutoCAD DWG (or `format: \"dxf\"`, with optional `version: \"AC1018\" | \"AC1032\"`, `mode: \"3d\" | \"2d\"`), or `scope: { view: \"Level 1 Plan\" }` / `scope: { sheet: \"A-101\" }` for 2D plan/section/sheet CAD drawings.",
      "Use `format: \"glb\"` (default, metres with PBR materials), `format: \"obj\"` (optional `unit` and `upAxis`), `format: \"stl\"`, `format: \"ifc\"`, `format: \"dwg\"`, or `format: \"dxf\"`.",
      "Export-only scripts work with no edits: `bim_run_script` executes the export and returns download links or file paths in `exported_files`.",
      "If the script also changes the model or saves part types, the preview reports the export manifest and approved files are built only from the saved model or saved library definitions.",
    ],
    uses: ["documents.exportModel", "ctx.export"],
    topics: ["export", "export 3d", "glb", "gltf", "obj", "stl", "ifc", "dwg", "dxf", "autocad", "sketchup", "blender", "rhino", "cad", "mesh", "part export", "download"],
    example: layout(`    const tank = parts.part("Storage Tank", { type: "50 gal", category: "mechanical_equipment" });\n    tank.cylinder({ diameter: units.in(24), length: units.in(56), axis: "z" });\n    ctx.edit({ type: "save_part_types", label: "Storage tank type", types: [{ typeId: "example.tank.50", definition: tank.build() }] });\n    const placed = equipment.place(ctx, { level: "L1", type: "example.tank.50", at: { x: units.ft(10), y: units.ft(10) }, mark: "TK-1" });\n    documents.exportModel(ctx, { format: "glb", scope: { elements: [placed.id] }, detail: "fine", fileName: "TK-1.glb" });\n    documents.exportModel(ctx, { format: "dwg", scope: "model", unit: "in", fileName: "model-3d.dwg" });\n    ctx.label("Place TK-1 and export GLB + DWG");`, '{ levels: true, kinds: ["part", "part_type"] }'),
  },
  {
    name: "CAD link",
    task: "cad",
    summary: "Link CAD/PDF in 3D & check alignment.",
    steps: [
      "Link a floor plan onto a level (`host: { kind: \"level\", level: \"Level 1\" }`) or link a section/elevation onto a vertical reference plane (`host: { kind: \"reference_plane\", referencePlane: \"Section A\" }`) or section view (`host: { kind: \"view_plane\", view: \"Section A\" }`) via `documents.linkCad(ctx, ...)`.",
      "Control presentation with `displayMode: \"background\" | \"foreground\"`, `colorMode: \"preserve\" | \"halftone\" | \"monochrome\"`, `hiddenLayers`, `opacityPct`, and optional `viewOnly` via `documents.editUnderlay(ctx, id, ...)`.",
      "Run `documents.checkUnderlayAlignment(ctx, id, { tolerance: units.in(1) })` to inspect which native walls, columns, beams, equipment, or MEP runs match the architectural CAD linework and which are shifted or unmatched.",
    ],
    uses: ["documents.linkCad", "documents.editUnderlay", "documents.underlays", "documents.checkUnderlayAlignment"],
    topics: ["cad", "dwg", "dxf", "vector pdf", "underlay", "link cad", "section", "elevation", "reference plane", "alignment", "background", "remodel"],
    example: layout(`    const lv = building.level(ctx, { id: "L1", name: "Level 1", elevation: units.ft(0) });\n    building.walls(ctx, { level: lv, height: units.ft(10), thickness: units.in(6), points: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(20), y: units.ft(0) }] });\n    const id = documents.linkCad(ctx, {\n      name: "A-101_Arch_Plan.dwg",\n      format: "dwg",\n      host: { kind: "level", level: lv },\n      cadUnit: "ft",\n      colorMode: "halftone",\n      vectors: { unit: "ft", layers: [{ name: "A-WALL", color: "#334155", visible: true }], segments: [{ x1: 0, y1: 0, x2: 20, y2: 0, layer: "A-WALL" }] },\n    });\n    ctx.report("CAD Alignment", documents.checkUnderlayAlignment(ctx, id, { tolerance: units.in(1) }));\n    ctx.label("Link architectural CAD plan and check alignment");`, '{ levels: true, kinds: ["wall", "drawing_underlay", "reference_plane", "view"] }'),
  },
  {
    name: "Hosted model branching",
    task: "branching",
    summary: "Create, switch, and propose merges for hosted model branches in dedicated scripts without touching Main until approved.",
    steps: [
      "Inspect the active branch and existing hosted branches with `bim_model_summary` or inside a script via `branches.current(ctx)` and `branches.list(ctx)`.",
      "Create a branch in its own script with `branches.create(ctx, { name })` (optionally `fromRevision`), preview with `bim_run_script`, and land with `bim_apply_output`. Never mix branch actions with model edits in the same script.",
      "Run subsequent read and edit scripts on the new branch by passing its id or exact name as the optional `branch` parameter on core MCP tools. Creating a branch never moves the connection: other agents sharing it stay where they were. Land each preview with its `apply_with.args` unchanged; the saved answer's `landed_on` names the branch it landed on, and an apply whose line differs from its preview's is refused.",
      "Switch the connection's current branch with `branches.checkout(ctx, { target })` (branch id, exact name, or `\"main\"`; every agent on the connection then reads there when it names no branch), pull newer parent updates into the current branch with `branches.rebase(ctx)` (`branches.rebaseFromMain(ctx)` is the older name), and when work is ready for human review call `branches.proposeMerge(ctx, { summary })` in its own script.",
      "For trades that integrate before Main, start each trade's branch from a shared branch with `branches.create(ctx, { name, from })` and bring each into it with `branches.mergeInto(ctx, { source, target })`. A person approves every merge; mergeInto never targets Main, which only changes through `branches.proposeMerge`.",
      "When a branch is finished or abandoned, close it in its own script with `branches.close(ctx, { target, reason })`. A person approves the close; the branch keeps its history and becomes read-only (never deleted).",
      "To take back one of your own saved results on the branch, run `branches.undo(ctx)` (or `{ revision }`) alone in a script with `reads: { undo: true }`: it previews the restore and lands as one undo step after approval; elements keep their original ids.",
      "To throw away the branch's changes to particular elements (even after a rebase folded revisions together), run `branches.discardChanges(ctx, { ids, reason })` alone in a script: they go back to the parent’s version at the branch base (Main or a parent branch), original ids and connections included, in one approved step.",
    ],
    uses: ["branches.current", "branches.list", "branches.create", "branches.checkout", "branches.rebase", "branches.rebaseFromMain", "branches.mergeInto", "branches.proposeMerge", "branches.close", "branches.ownRevisions", "branches.undo", "branches.discardChanges"],
    topics: ["branch", "branches", "hosted branch", "create branch", "checkout", "switch branch", "rebase", "update from main", "propose merge", "merge", "close branch", "main", "isolation"],
    example: layout(`    const current = branches.current(ctx);\n    const all = branches.list(ctx);\n    ctx.report("Branch state", { current, knownCount: all.length });\n    branches.create(ctx, { name: "Design Option B" });\n    ctx.label("Create Design Option B branch");`, "{}"),
  },
  {
    name: "Line-of-sight study",
    task: "line of sight",
    summary: "Prove rooftop equipment and exhaust discharges are hidden behind parapets or screens from eye-level viewpoints round a property, with views, sightline sections and a verdict table on a sheet.",
    steps: [
      "Declare reads: { all: true }: anything between the eye and the target can block it.",
      "Run sightlines.study(ctx, { viewpoints, targets }) with each viewpoint's plan point and ground (a level or a length); targets by marks, ids, category or system.",
      "Save an eye-level view per viewpoint with sightlines.viewpoints, and cut sections along the critical sightlines with sightlines.section.",
      "Make the verdict table with sightlines.table and place everything on a sheet with documents.sheet and documents.place.",
    ],
    uses: ["sightlines.study", "sightlines.visibility", "sightlines.viewpoints", "sightlines.section", "sightlines.table", "documents.sheet", "documents.place"],
    topics: ["line of sight", "sightline", "visibility", "screening", "parapet", "rooftop equipment", "zoning", "planning review", "viewpoints"],
    example: KIT_EXAMPLE_SOURCES["sightline-study"] ?? "",
  },
  {
    name: "Photorealistic rendering, PBR materials & walkthroughs",
    task: "realistic rendering",
    summary: "Assign PBR materials and multi-layer assemblies, attach GLB visual assets, and create realistic 3D hero or eye-level walkthrough views.",
    steps: [
      "Discover registered PBR materials via `rendering.materials(ctx, { pattern?, query? })`, cross-trade visual assets via `rendering.visualAssets(ctx, { domain?, featured?, query? })`, and multi-layer envelope assemblies via `rendering.layerSets(ctx, { query? })` (which includes total thickness and ISO 6946 R-value / U-value).",
      "Assign an assembly with `rendering.setLayerSet(ctx, elementIds, layerSetId)` (driving exterior/interior/top/bottom 3D finishes and thermal calcs from one source of truth), or override individual faces via `rendering.setFaceMaterials(ctx, elementIds, { exterior, interior, top, bottom })`.",
      "When no add-on has the finish or assembly, make it in the model: `rendering.defineMaterial(ctx, { id: \"project.<word>\", name, color, roughness, pattern, tile, rPerInch | thermalConductivityWPerMK, … })` and `rendering.defineLayerSet(ctx, { id, name, layers })`. No code change: they are model records every reader resolves (worked example: project-materials-assemblies).",
      "Bind curated or custom glTF/GLB (including Draco/KTX2) presentation meshes to any `part_type` via `rendering.attachLibraryAsset(ctx, partTypeId, assetId)` or `rendering.attachVisualAsset(ctx, partTypeId, { uri, format: \"glb\" })` while preserving kernel solids for clash/selection/photometrics.",
      "Add site realism with `rendering.setSiteContext(ctx, { imageryDrape, surroundingMassing, scatterGroups })` and inspect true solar angles via `rendering.solarPosition(ctx, { localTimeHours, month, day })`.",
      "Create saved perspective views with `rendering.realisticView(ctx, { name, eye, target, fovDeg })` (activates physical sky / HDRI/EXR environment lighting, CSM cascaded sun shadows, and GTAO) or eye-level room walkthroughs via `rendering.walkthroughPreset(ctx, { roomName, eyeHeight, lookDirectionDeg })`.",
    ],
    uses: [
      "rendering.materials",
      "rendering.visualAssets",
      "rendering.attachLibraryAsset",
      "rendering.layerSets",
      "rendering.setLayerSet",
      "rendering.defineMaterial",
      "rendering.defineLayerSet",
      "rendering.setFaceMaterials",
      "rendering.attachVisualAsset",
      "rendering.solarPosition",
      "rendering.setSiteContext",
      "rendering.realisticView",
      "rendering.walkthroughPreset",
      "rendering.exportGlbSummary",
    ],
    topics: ["rendering", "realistic", "photorealistic", "pbr", "material", "materials", "layer set", "assembly", "hdri", "exr", "csm", "shadow", "shadows", "cascaded shadows", "walkthrough", "glb", "gltf", "draco", "ktx2", "visual asset", "library", "solar", "atmosphere", "site", "massing", "trees", "scatter"],
    example: layout(`    const lv = building.level(ctx, { name: "Level 1", elevation: units.m(0) });\n    const w = building.wall(ctx, { level: lv, from: { x: units.m(0), y: units.m(0) }, to: { x: units.m(8), y: units.m(0) }, height: units.m(3.2), thickness: units.mm(268) });\n    rendering.setLayerSet(ctx, w, "architecture.ext_wall_cedar_rainscreen");\n    const viewId = rendering.realisticView(ctx, {\n      name: "3D — Exterior Hero (Realistic)",\n      eye: [units.m(14), units.m(-10), units.m(4)],\n      target: [units.m(4), units.m(0), units.m(1.6)],\n      fovDeg: 45,\n    });\n    ctx.report("Realistic setup", { sets: rendering.layerSets(ctx).length, viewId });`, "{ levels: true }"),
  },
]);

export type AuthoredRecipeName = (typeof authoredRecipes)[number]["name"];
export const KIT_RECIPES: readonly KitRecipe[] = authoredRecipes;
