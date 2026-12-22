/**
 * The kit's reference, one entry per function an agent or engineer calls:
 * what it does, its signature (what `kitDeclarations()` emits), and a
 * complete script that uses it. `d15-kit-reference` fails when a kit
 * function has no entry, an entry has no example, or an example doesn't
 * pass the kit's source check, type-check against the declarations, or run.
 *
 * A kit file that adds a function adds its entry here in the same change.
 */
import { CALC_CODE_OF_RECORD_DISCIPLINES, supportedCodeOfRecordEditions } from "@permitzip/bim-calc";
import { kitExampleSource } from "./example-source";

/** The code editions calculations have tables for, from bim-calc's own lists: "electrical: NFPA 70 (NEC) 2020 or NFPA 70 (NEC) 2023; …". */
const CALC_CODE_EDITION_WORDS = CALC_CODE_OF_RECORD_DISCIPLINES.map((d) => `${d}: ${supportedCodeOfRecordEditions(d).map((o) => o.label).join(" or ")}`).join("; ");

/** Whole queries that request a kit namespace. Opt in explicitly because a
 * namespace name can also be a trade term (for example, "check valve"). */
export const KIT_NAMESPACE_SEARCH_PREFIXES: ReadonlyMap<string, string> = new Map([
  ["automation", "automation."],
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
/** One grid line pair, a column and a footing at 1/A: the setup the foundation-anchor entries share. */
const FOUNDATION_GRID = `    const g1 = building.grid(ctx, { level: "L1", label: "1", from: { x: units.ft(0), y: units.ft(-6) }, to: { x: units.ft(0), y: units.ft(26) } });
    const gA = building.grid(ctx, { level: "L1", label: "A", from: { x: units.ft(-6), y: units.ft(0) }, to: { x: units.ft(30), y: units.ft(0) } });
    const col = building.column(ctx, { level: "L1", at: building.gridIntersection(ctx, g1, gA), width: units.in(16), depth: units.in(16), height: units.ft(12) });
    const ftg = building.footing(ctx, { level: "L1", at: building.gridIntersection(ctx, g1, gA), width: units.ft(5), mark: "F1" });`;

const pullLayout = (body: string, reads: string) => layout(body, reads).replace(KIT, 'import { defineScript, pullRequests } from "@permitzip/bim-script";');
const route = (body: string, reads = "{ levels: true }") => `${KIT}\nexport default defineScript({\n  kind: "route",\n  reads: ${reads},\n  parameters: {},\n  run(ctx) {\n${body}\n  },\n});\n`;
const part = (body: string) => `${KIT}\nexport default defineScript({\n  kind: "part",\n  reads: {},\n  parameters: { width: { type: "quantity", kind: "length", unit: "in", label: "Width", default: units.in(24) } },\n  run(ctx, v) {\n${body}\n  },\n});\n`;

const workcellLayout = (body: string) => layout(body, "{ all: true }").replace("run(ctx)", "async run(ctx)").replace("branches }", "branches, workcells }");

const exactCurrencyExample = layout(`    const source = { id: "approved", revision: "a1", sha256: "sha256:" + "a".repeat(64) };
    const quote = { id: "sample-quote", revision: "q1", sha256: "sha256:" + "b".repeat(64) };
    const receipt = cost.prepareCurrencyEvidence({
      scenario: "Synthetic converted view", asOf: "2026-01-03", rounding: "half-even",
      basis: { source, currency: "USD", lines: [{ id: "allowance", amount: { minor: 100, currency: "USD" } }] },
      rate: { from: "USD", to: "JPY", targetPerSource: "150.5", effectiveDate: "2026-01-02", publishedOn: "2026-01-02", source: quote },
    });
    ctx.report("Reopened original quote", cost.reopenCurrencyEvidence(receipt));`, "{}").replace("defineScript, units", "defineScript, cost, units");

const LINKED_FOOTINGS = `    const pad = building.footing(ctx, { level: "L1", at: { x: units.ft(10), y: units.ft(10) }, width: units.ft(6), depth: units.ft(6), thickness: units.in(24), mark: "F1" });
    const strip = building.footing(ctx, { level: "L1", at: { x: units.ft(20), y: units.ft(10) }, width: units.ft(20), depth: units.ft(2), thickness: units.in(12), mark: "WF1" });
    const butted = building.buttFooting(ctx, { strip, to: [pad] });`;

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
const PANEL = `    equipment.place(ctx, { level: "L1", type: "builtin:panelboard-125-208-1ph@3", at: { x: units.ft(1), y: units.ft(13) }, mark: "LP-1" });`;
const TEMPLATE = `    ctx.edit({ type: "save_catalog_entry", entry: { type: "circuit_template", name: "Dwelling unit", description: "Bedroom and living room receptacles", rules: [{ room: "bedroom", devices: "receptacles" }, { room: "living", devices: "receptacles" }] } });\n    const circuits = ctx.read<{ command: unknown; message: string }>("electrical.circuit_template_plan", { template: "Dwelling unit", units: [{ panel: "LP-1", rooms: ["101", "102"] }] });\n    ctx.editSteps(circuits.command);`;
const CIRCUITED = `${UNIT}\n${PANEL}\n${RECEPTACLES}\n${TEMPLATE}`;
const DUCTS = `    const plan = documents.planView(ctx, { level: "L1", name: "Level 1 - Mechanical", scale: 48, cutHeight: units.ft(10) });\n    routes.along(ctx, { level: "L1", domain: "duct", size: routes.rect(units.in(20), units.in(12)), system: { id: "sa-1", kind: "supply_air" }, height: units.ft(9), points: [{ x: units.ft(2), y: units.ft(10) }, { x: units.ft(28), y: units.ft(10) }] });\n    routes.along(ctx, { level: "L1", domain: "duct", size: routes.rect(units.in(20), units.in(12)), system: { id: "ra-1", kind: "return_air" }, height: units.ft(9), points: [{ x: units.ft(15), y: units.ft(2) }, { x: units.ft(15), y: units.ft(18) }] });`;
const ROOF = `    ctx.edit({ type: "create_level", levelId: ctx.id("level"), name: "Roof", elevationMm: 9000 });`;
const RUNS = '{ levels: true, kinds: ["run_segment"] }';
const TABLE_GRAPHICS_TYPE = '{ readonly border?: "box" | "header_only" | "none"; readonly rowDivider?: "solid" | "hairline" | "none"; readonly columnDivider?: "solid" | "hairline" | "none"; readonly headerFill?: "none" | "light" | "solid"; readonly zebraStripe?: boolean; readonly titleAlign?: "left" | "center"; readonly textSizeMm?: number; readonly maxWidthMm?: number; readonly columns?: 1 | 2; readonly cellPaddingMm?: number }';
const KEYNOTE_BADGE_TYPE = '"box" | "hex" | "circle" | "plain"';

/** A script that branches on a refusal's repair hint: an id the model already has gets a new one; any other refusal stops the run as before. */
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
      const hint = scriptRefusalOf(err, { repairHint: true })?.repair_hint;
      if (hint?.action !== "use_fresh_id") throw err;
      ctx.report("Repair hint", hint);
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
    example: kitExampleSource("procurement-only-ledger"),
  },
  {
    name: "cost.reviewProcurement",
    summary: "Review procurement-only rows against exact named budget and estimate inputs and retained schedule citations, purchased quantities and phase windows. Keeps stable budget and event identities across revisions, excludes geometry, design and sheets, and never derives payment status.",
    signature: "reviewProcurement(budget: PinnedCostReport, estimate: PinnedCostReport, map: PinnedProcurementPlan, previous?: ProcurementLedger): ProcurementLedger",
    topics: ["procurement", "exclusions", "budget", "schedule", "review", "revisions", "planned event"],
    example: kitExampleSource("procurement-only-ledger"),
  },
  {
    name: "cost.reviewProcurementScopeSet",
    summary: "Review retained procurement ledgers side by side. Keep matching local item keys separate by project and scope. No cross-scope or BIM quantity totals.",
    signature: "reviewProcurementScopeSet(ledgers: readonly ProcurementLedger[]): ProcurementScopeSet",
    topics: ["procurement", "scope", "quantities", "phase"],
    example: kitExampleSource("procurement-only-ledger"),
  },
  {
    name: "documents.componentCatalogDigest",
    summary: "Pin one retained component catalog. Unit kinds, each reported bound and its exact conditions are checked; a digest does not verify certification.",
    signature: "componentCatalogDigest(catalog: ComponentCatalog): string",
    topics: ["catalog", "component", "performance", "rating", "source pin"],
    example: kitExampleSource("component-ratings"),
  },
  {
    name: "documents.reviewComponentRatings",
    summary: "Compare exactly matching variant and measured conditions. Preserve the measured bounds with uncertainty, exact installation and tested extent. A missing sample stays unresolved, even inside that extent. No model edits or suitability conclusion.",
    signature: "reviewComponentRatings(catalog: PinnedComponentCatalog, request: ComponentRatingQuery): ComponentRatingReview",
    topics: ["catalog evidence", "component ratings", "performance", "range", "operating conditions", "design comparison", "nameplate lookup", "manufacturer ratings", "sample pressure"],
    example: kitExampleSource("component-ratings"),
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
    summary: "Hot-swap and level 2+ contractor bids, engineer estimates, or schematic pro formas directly against the working 3D model without mutating the model. Flags scope a bid left out or priced only in part (`scopeGaps`), labor hours, and the lowest bidder and spread per line among bids for its whole quantity.",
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
    example: kitExampleSource("funding-scope"),
  },
  {
    name: "cost.fundingMapDigest",
    summary: "Pin a retained funding classification map. A digest neither verifies a quoted source document nor grants eligibility.",
    signature: "fundingMapDigest(map: FundingMap): string",
    topics: ["funding", "classification", "source pin", "eligibility"],
    example: kitExampleSource("funding-scope"),
  },
  {
    name: "cost.reviewFunding",
    summary: "Report declared classifications, exact estimate lines, bounded saved quantity contributors and spatial split candidates. Procurement rows remain non-geometric. Use a complete model read for native evidence. Optionally compare exact approved budget lines without allocating them. Does not approve spending.",
    signature: "reviewFunding(ctx: ScriptContext, estimate: PinnedCostReport, map: PinnedFundingMap, approvedBudget?: PinnedCostReport): FundingReview",
    topics: ["funding", "eligibility", "estimate", "work breakdown", "procurement", "boundary", "quantity", "funding scope"],
    example: kitExampleSource("funding-scope"),
  },
  {
    name: "cost.reconcile",
    summary: "Compare exact approved budget and detailed estimate snapshots with the same scope and currency. Report missing lines, explicit rounding tolerance, material differences and exact source rows (plus optional verified document evidence anchors). No edits or rates.",
    signature: "reconcile(budget: PinnedCostReport, estimate: PinnedCostReport, options: { readonly roundingTolerance: MoneyAmount }): CostReconciliation",
    topics: ["budget", "estimate", "cost reconciliation", "rollup", "rounding", "pin"],
    example: kitExampleSource("budget-reconciliation"),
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
      "Returns { kernel_code, element_ids } from an error thrown when the kernel refuses ctx.edit, or undefined for other errors. A script can catch a refused edit and branch on its kernel_code. If the refusal stops the script, bim_run_script returns step_refused with the same fields beside the message. Pass { repairHint: true } to also get a scoped repair_hint for a confirmed create ID collision or a missing record; its next is the kit call or argument that fixes it (ctx.id(...), reads: { ids }, ctx.model.find(...)), the same next bim_run_script gives. Its revision identifies the run's saved starting point, not what exists outside the script's reads. Nothing retries or edits for you.",
    signature: "function scriptRefusalOf(err: unknown, options?: { readonly repairHint?: boolean }): ScriptRefusal | undefined",
    example: REFUSAL_SCRIPT,
    topics: ["refused", "refusal", "error", "catch", "code", "already exists", "element ids", "branch", "repair hint", "next"],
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
    name: "units.duration",
    summary: "Reads a written duration (\"60 min\", \"1 h\", \"1-hour\", \"1-1/2 hr\") as minutes and keeps the text. A bare number reads as no_unit, never guessed; blank and unreadable text say so. Compare two ratings by their minutes, only when both read as minutes.",
    signature: "duration(value: unknown): DurationReading",
    example: layout(`    ctx.report("Rating", units.duration("1-hour"));`),
    topics: ["units", "duration", "fire rating", "minutes", "hours", "rating text"],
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
    name: "ctx.model.selection",
    summary: "Review assistant selection IDs with the assistant-selection example. Pass the original selection_context to bim_run_script for the saved project, model, branch, revision and view checks. The draft carries IDs. The script can read selected records within existing access. Attach again after switching projects.",
    signature: "model.selection(): BimElement[]",
    example: layout('    ctx.report("Selected IDs", ctx.model.selection().map((e) => e.id));', '{ ids: "selection" }'),
    topics: ["assistant selection", "selection_context", "attached IDs", "selection draft", "project switch", "assistant context", "selected records", "selection receipt"],
  },
  {
    name: "ctx.model.linkedModels",
    summary: "Compact summaries of every linked IFC/architectural reference model attached by the host or referenced by the model's levels/views (`id`, `name`, `format`, `source`, `revision?`, `elementCount`, `wallCount`, `openingCount`, `spaceCount`, `levelCount`). Calling `ctx.model.linkedModels()` automatically hydrates linked sources. On an open proposal in MutinyBIM Web, made from Main or from another open proposal, reads.linked reads the linked models Main registers, for edits and reports alike (example branch-linked-register). The preview returns linked_revisions, apply_with.args carries them, and bim_apply_output refuses and names the current revisions once a link, version or placement changes. Requires edit access to the copy and current Main access. To pin a run to one registration, collect every host revision on Main (example branch-ifc-revisions) and supply that complete array in reads.linkedRevisions on the copy. documents.renderSheet proofs and sheet PDF exports on a copy need those pins. Run other exports separately. Use reads.all and checks.clashes(ctx, { scope: 'all', includeLinked: true }) to check saved copy geometry against those bounds.",
    signature: "model.linkedModels(): readonly LinkedModelSummary[]",
    example: layout(`    const linked = ctx.model.linkedModels();\n    ctx.report("Linked models", linked);`, '{ levels: true, linked: true }'),
    topics: ["linked", "linked models", "ifc", "architecture", "reference model", "background", "linkedModels", "linkedRevisions", "linked_revisions", "branch IFC", "branch linked edit", "branch of a branch", "branch sheet", "branch IFC PDF", "pinned sheet background"],
  },
  {
    name: "ctx.model.linkedPointSamples",
    summary: "Vertical intersections with linked roof, slab and covering meshes in reads.linkedPoints order (1–32 world XY points in mm). Each hit gives ascending world zMm, the occurrence GlobalId and the link revision including placement. Check all layers. Multiple occurrences or more than two elevations are ambiguous. A no_hit can indicate an opening. Treat partial or unavailable as unverified. Hosts without mesh sampling never substitute bounding boxes.",
    signature: "model.linkedPointSamples(): readonly LinkedPointSample[]",
    example: layout(`    ctx.report("Roof and ceiling intersections", ctx.model.linkedPointSamples());`, '{ linkedPoints: [{ xMm: 1200, yMm: 2400 }] }'),
    topics: ["linked", "linkedPoints", "ifc", "roof slope", "ceiling", "mesh", "elevation", "curb"],
  },
  {
    name: "ctx.model.linkedWalls",
    summary: "Lists wall centerlines, thicknesses, and local room-facing normals extracted from linked IFC/architectural models attached to the run. Each wall carries what the file states: `name`, `typeName`, `isExternal` (Pset_WallCommon) and `uValueWPerM2K` (ThermalTransmittance, W/(m²·K)); a field the file does not state is absent, which is not \"interior\". Use `cutZMm` to require an exact mesh cut. Filter by `levelId` (level id or exact name), `elevationMm`, `toleranceMm`, or `modelId`.",
    signature: "model.linkedWalls(filter?: LinkedWallsFilter): readonly LinkedWallSegment[]",
    example: layout(`    const walls = ctx.model.linkedWalls({ levelId: "L1" });\n    ctx.report("Linked walls on L1", { count: walls.length, exterior: walls.filter((w) => w.isExternal === true).map((w) => ({ id: w.globalId, type: w.typeName ?? w.name, lengthMm: w.lengthMm, uValueWPerM2K: w.uValueWPerM2K ?? null })) });`, '{ levels: true, linked: true }'),
    topics: ["linked", "linked walls", "ifc", "architecture", "wall", "wall segment", "background", "linkedWalls", "exterior wall", "isExternal", "U-value", "thermal transmittance", "envelope", "wall type"],
  },
  {
    name: "ctx.model.linkedOpenings",
    summary: "Lists doors, windows, and wall openings extracted from linked IFC/architectural models attached to the run. Each carries what the file states: `name`, `typeName`, `isExternal`, `uValueWPerM2K` (W/(m²·K)) and `shgc`, absent when not stated. `hostGlobalId` is the linked wall it sits in: `hostSource` \"ifc\" when the file relates them, \"geometry\" when it is the wall whose plan box holds the opening (check it). Filter by `levelId`, `elevationMm`, `toleranceMm`, `kind` (`\"door\" | \"window\" | \"opening\"`), or `modelId`.",
    signature: "model.linkedOpenings(filter?: LinkedOpeningsFilter): readonly LinkedOpening[]",
    example: layout(`    const windows = ctx.model.linkedOpenings({ levelId: "L1", kind: "window" });\n    ctx.report("Linked windows on L1", windows.slice(0, 5).map((w) => ({ name: w.name, widthMm: w.widthMm, wall: w.hostGlobalId ?? null, wallFrom: w.hostSource ?? null, uValueWPerM2K: w.uValueWPerM2K ?? null, shgc: w.shgc ?? null })));`, '{ levels: true, linked: true }'),
    topics: ["linked", "linked openings", "linked doors", "linked windows", "ifc", "door", "window", "opening", "linkedOpenings", "host wall", "window U-value", "SHGC", "solar heat gain", "glazing", "isExternal"],
  },
  {
    name: "ctx.model.linkedSpaces",
    summary: "Lists linked rooms: `number` (IfcSpace Name), `name` (LongName, else Name), `storey`, stated `occupancyType` and `occupants`, and plan geometry. `footprintSource` identifies the basis of `polygon`, `holes` and `areaM2` (m²): `mesh` is the room's own outline, read from its body (an L-shaped room is its six corners), simplified to 64 corners a ring; `hull` and `bounding_box` are fallbacks that can overstate room area, so check `footprintSource` before using an area for loads. A link indexed before names and outlines were read still answers with its IFC class and box. Filter by `levelId`, `elevationMm`, `toleranceMm`, or `modelId`.",
    signature: "model.linkedSpaces(filter?: LinkedSpacesFilter): readonly LinkedSpace[]",
    example: layout(`    const spaces = ctx.model.linkedSpaces({ levelId: "L1" });\n    ctx.report("Linked rooms on L1", spaces.map((s) => ({ number: s.number ?? null, name: s.name, areaM2: s.areaM2, source: s.footprintSource, checkArea: s.footprintSource === "hull" || s.footprintSource === "bounding_box" })));`, '{ levels: true, linked: true }'),
    topics: ["linked", "linked spaces", "linked rooms", "ifc", "space", "room", "area", "polygon", "linkedSpaces", "room name", "room number", "room schedule", "LongName", "room outline", "footprint", "occupancy", "architect's rooms"],
  },
  {
    name: "ctx.model.linkedElements",
    summary: "Lists raw elements from linked IFC/architectural models attached to the run, optionally filtered by `ifcClass`, `kind`, `levelId`, `elevationMm`, `toleranceMm`, or `modelId`. `name` is the element's name in the file (its IFC class when it has none). Walls, curtain walls, doors, windows, slabs, roofs and rooms also carry what the file states where the host read it: `typeName`, `storey`, `isExternal`, `uValueWPerM2K`, `shgc`, `hostGlobalId`.",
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
    name: "ctx.history",
    summary: "Try a placement in a layout or route script. Call begin() before the trial, then commit() to keep the edits for approval or undo() to discard them. This checkpoint only affects the working copy.",
    signature: "readonly history: { begin(): void; commit(): void; undo(): void }",
    example: kitExampleSource("wall-device-trial"),
    topics: ["working copy", "local history", "trial placement", "checkpoint"],
  },
  {
    name: "ctx.history.begin",
    summary: "Start a single working-copy checkpoint for layout or route edits. A new trial replaces the prior committed checkpoint. Close it before returning.",
    signature: "history.begin(): void",
    example: kitExampleSource("wall-device-trial"),
    topics: ["local trial", "discard trial", "local history", "checkpoint", "trial placement"],
  },
  {
    name: "ctx.history.commit",
    summary: "Keep trial edits in the working copy for normal approval. This never saves a revision. Undo remains available until the next edit or trial.",
    signature: "history.commit(): void",
    example: kitExampleSource("wall-device-trial"),
    topics: ["local trial", "discard trial", "local history", "checkpoint", "trial placement"],
  },
  {
    name: "ctx.history.undo",
    summary: "Discard the open or last committed local trial, including its queued reports, notes and exports. Generated IDs stay consumed. To take back one of your own saved revisions, use branches.undo in a script of its own.",
    signature: "history.undo(): void",
    example: kitExampleSource("wall-device-trial"),
    topics: ["local trial", "discard trial", "local history", "checkpoint", "trial placement"],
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
    name: "ctx.consequences",
    summary: "What applying this run's edits so far would really do, read from the staged steps and the working copy, never from the label: added, changed and deleted counts, groups by family (delete, export, signoff, geometry, property, create, revert) with the staged operations and a bounded sample (a move, turn or resize in the model’s units, as `summary`, e.g. `moved 609.6 mm in x` or `rotated 90°`; other values before → after; records and lists by name only, never raw JSON), and the deletes, exportsFiles, bulk and signoffs flags. bim_run_script's preview returns the same summary as `consequences`, and the person's approval (CLI, MCP approval box, web approval page) lists it, so read it before you ask for approval. It covers the script's reads and excludes private notes. The host preview also counts work notes and changes outside the slice. For branches.discardChanges, omit this call and read the host preview. Only the host has the branch base.",
    signature: "consequences(): { added: number; changed: number; deleted: number; groups: { family: string; label: string; elements: number; operations: { type: string; count: number }[]; files?: string[]; sample: { id: string; kind: string; name?: string; summary?: string; fields?: { field: string; before: string; after: string; shape?: 'point' | 'object' }[]; moreFields?: number }[]; more: number }[]; deletes: boolean; exportsFiles: boolean; bulk: boolean; signoffs: boolean; settingsChanged?: string[]; unmappedOperations?: string[] }",
    example: kitExampleSource("apply-consequences"),
    topics: ["consequences", "what will this apply do", "approval", "approve card", "delete flag", "export flag", "bulk change", "before after", "dry run", "impact summary", "blast radius", "review before apply"],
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
    topics: ["report", "AI summary", "ai-summary-check", "see values", "debug", "print", "inspect", "what is in the model", "level ids", "return data"],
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
    summary: "Queues up to 6 file exports (GLB, OBJ, STL, IFC, or registered format). A read-only script can export the current saved revision directly. A script that changes the model or saves part types previews an `export_manifest`. Links or paths appear in `exported_files` only after explicit approval and the changes are saved. Send `Authorization: Bearer` only to a GLB/IFC `download_url` on the tool server's origin when marked `download_auth`. The mesh writer reports effective coordinates, exact counts, and sampled IDs in `metadata.mesh_manifest`; the IFC writer, the kinds it left out with why in `metadata.skipped`. `documents.exportModel` resolves level names and part marks.",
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
    example: kitExampleSource("data-hall-route-review"),
    topics: ["routing", "cable tray", "open section", "dimensions"],
  },
  {
    name: "routes.assignServiceRuns",
    summary: "Assign or replace the physical run segments of a service link, such as a feeder's conduit. Read the link, its endpoint parts and the run segments. Pass distinct run_segment IDs or [] to clear before deleting a segment. Services can share a segment. This does not connect ports or check continuity, capacity or fill.",
    signature: "assignServiceRuns(ctx: ScriptContext, linkId: string, segmentIds: readonly string[]): void",
    example: kitExampleSource("service-runs"),
    topics: ["service link", "feeder", "circuit", "conduit", "raceway", "assign", "replace", "clear", "realizedBy"],
  },
  {
    name: "routes.catalogKey",
    summary: "Compare service catalog names and marks the way the model does. The key ignores letter case, surrounding spaces and repeated spaces. Keep the original mark for display.",
    signature: "catalogKey(name: string): string",
    example: kitExampleSource("feeder-schedule"),
    topics: ["service catalog", "mark", "name", "match", "feeder"],
  },
  {
    name: "routes.serviceDesign",
    summary: "Read a service link's current design for its active adapter. A different adapter or absent design returns undefined. A replacement, even an empty one, wins over legacy electrical fields. Read the service_link first and check the returned fields before use.",
    signature: "serviceDesign(ctx: ScriptContext, linkId: string, adapter: string): unknown",
    example: kitExampleSource("feeder-schedule"),
    topics: ["service link", "active design", "adapter", "feeder type", "service design"],
  },
  {
    name: "routes.tracePath",
    summary: "Trace a physical conductor path through 1–128 ordered rigid segments and smooth bends on one level and system. Read run_segment, run_fitting, part and mep_system. Returns trimmed straights, 3D bend samples in mm and true centerline length including arcs. Open ends retain length. Missing joints, branches, caps and unsupported paths return broken with null length. Linked means both ends reach part ports. Verify the intended terminals and add tails separately. Does not place wires or change plan graphics.",
    signature: "tracePath(ctx: ScriptContext, segmentIds: readonly string[]): PathTrace",
    example: kitExampleSource("conductor-path"),
    topics: ["physical wire path", "routed wire length", "conduit centerline", "conductor path", "raceway length", "bend allowance", "developed run length", "trace conduit", "cable route", "wire takeoff", "wire pull", "conduit bend", "smooth elbow"],
  },
  {
    name: "routes.setSupport",
    summary: "Attach a support declaration to one straight run on the same level. Use a placed part with no service connectors. The clash check recognizes contact within 1 mm on this pair only. Hard clashes, unknown product diameters, other runs and working clearances still count. This does not move the hardware, connect flow or verify anchorage. Pass null to detach. Read part, part_type and run_segment.",
    signature: "setSupport(ctx: ScriptContext, partId: string, segmentId: string | null): void",
    example: kitExampleSource("run-support"),
    topics: ["run support", "set_run_support", "support contact", "hanger", "conduit support", "pipe hanger", "duct trapeze", "saddle", "raceway clamp", "strut rack", "clash-soft", "clear support"],
  },
  {
    name: "routes.supportedRun",
    summary: "Read the declared segment id on a support part, or null. Read the referenced segment separately to verify that it still exists.",
    signature: "supportedRun(ctx: ScriptContext, partId: string): string | null",
    example: kitExampleSource("run-support"),
    topics: ["supported run", "support host", "support contact", "hanger", "saddle"],
  },
  {
    name: "routes.serviceRuns",
    summary: "Read the run segment IDs assigned to a service link, including edits in this script. An unassigned feeder returns []. Read the service_link first. A listed conduit can represent a partial route.",
    signature: "serviceRuns(ctx: ScriptContext, linkId: string): readonly string[]",
    example: kitExampleSource("service-runs"),
    topics: ["service link", "feeder", "circuit", "conduit", "raceway", "read", "assigned", "realizedBy"],
  },
  {
    name: "routes.reviewSelection",
    summary: "Review explicit native route pieces on a system using the kernel's existing connection checks. Report tracked sizes, fitting families, disjoint components, intentionally open ports and missing inputs. This does not claim clearance, ratings, fabrication or valid export.",
    signature: "reviewSelection(ctx: ScriptContext, input: { system: string; members: readonly string[]; expectedOpen?: readonly { elementId: string; port: string }[] }): RouteSelectionReview",
    example: kitExampleSource("data-hall-route-review"),
    topics: ["routing", "continuity", "system", "fittings", "data hall"],
  },
  {
    name: "routes.along",
    summary: "A duct, pipe or conduit run through the points in order; the kernel places elbows (conduit: bends at the trade size's minimum radius), and `slope` makes a drain fall along it. Conduit bodies use the product outside diameter where known. IMC uses an upper bound. Where no diameter is listed, the body shows the trade size only. Check actual clearances separately. Pass `pumped: true` for pressurized or lifted discharge on gravity systems (sets `flow.pumped: true` and skips gravity slope pitching and slope checks; auto-detected when starting from a pump discharge connector or continuing a pumped run). Inline accessories (`duct_accessory`, `pipe_accessory`, or connectors with explicit `role: \"passthrough\"`) pass downstream flow upstream automatically, and saving a `part_type` refreshes serving run flows in the same commit. Every leg is at least the shortest straight piece: the model's setting (150 mm by default) for duct and conduit, and for pipe one outside diameter when that is less (a close nipple, as in the 90 mm stub of 1-1/2\" PVC in dwv-fitting-rules), as long as the fittings at its ends fit; the refusal gives the leg and the length it needs, and names the gentlest elbow that leaves room with its slot and parameters (round duct: a smooth elbow at r/D 1.5, then 1 and 0.75, or gored; rectangular: the radius elbow at r/W 1, then 0.75, then turning vanes; example `short-leg-elbows`). Every duct elbow's radius parameter is `r_over_w`, on round duct the centreline radius over the diameter (r/D): `fittings: { elbow_round: { family: \"duct.elbow.round_smooth\", params: { r_over_w: 1 } } }`. A parameter the family doesn't have (such as `r_over_d`) or a value outside its limits is refused in words, with the parameters the family takes (`routes.fittingTypes` lists them). These suggestions check the listed sizes for space only. Verify pressure loss for the actual turn. An unvaned mitred elbow is a last resort after the listed choices, and a route or `swap_fitting` that makes one adds a \"Warning: step N … made a last-resort fitting\" report to the preview. `capEnd: true` closes the run's free end with a cap (an end cap). From one vertical end to another directly above or below it that faces back at it (a riser's open top, a part connector such as an air admittance valve's `vent_in`, or a top/bottom takeoff), pass `points: []` and no `height`: the run goes straight between them, with a reducer where the sizes differ (example `aav-trap-arm`, valve AAV-2). Starting on a straight piece's open end (`from: routes.atRunEnd(…)`), the first leg has to leave it straight out, or the kernel refuses the route; `turnAtStart: true` lets that first leg turn with its elbow right on the end instead (the kernel refuses a turn it can't make there and says why, for example a piece too short for the elbow, a size change, or a rectangular duct turning up or down; it has no effect on any other start, such as a fitting's open port). To turn horizontally at the open end of a vertical pipe or round duct, use `turnAtStart: true` and omit `height` or match the end height. The elbow goes on the riser itself. See `dwv-fitting-rules`. A height change between two points rises straight up (`riseStyle: \"vertical\"`, the default) or on a slope of 60°, 45° or 22½° (`riseStyle: \"60\" | \"45\" | \"22.5\"`) where the run's fittings make that bend (PVC and cast iron drains have 1/6 and 1/16 bends; the kernel refuses an angle the fittings don't make, in words). When `from` or `to` is a side `run_branch` on a level trunk, the point at that end must be on the trunk in plan (see routes.branch). `fittings` names a family per slot over the system's defaults, and only slots the run fills (`routes.fittingSlots`): duct and conduit turns fill `elbow_rect` / `elbow_round` / `elbow_oval`; pressure pipe `pipe_elbow_90` / `pipe_elbow_45`; a gravity drain picks each turn by how the flow changes direction (`drain_turn_vh` is a vertical drop turning level, the turn under a water closet; `drain_turn_hv`, `drain_turn_hh`, `drain_turn_45`). A slot the run doesn't fill (`elbow_round` on pipe) is refused with the slots it takes, and an unknown key (`elbow_pipe`) is refused with every key `fittings` takes. On a drain, `pipe_elbow_90` and `pipe_elbow_45` name one family for each turn it is made for (a closet bend fills the drops, and the level turns keep the system's sweep). A leg too short for its fittings is refused with the family whose take-out it used and, when one fits, the shorter family and its slot: `fittings: { drain_turn_vh: { family: \"dwv.closet_bend\" } }` routes a water closet's 16 in. leg that two long sweeps can't (example `wc-closet-bend`). A choice is `{ family, params? }`; a family's id alone is shorthand for `{ family }` at its default parameters (`fittings: { elbow_round: \"duct.elbow.round_smooth\" }`), and the refusal writes its suggestion in the object form a route takes. A duct that continues from a run end at a new size gets the system's transition there; `fittings: { transition: { family: \"duct.transition.eccentric\", params: { flat: \"top\" } } }` asks for an eccentric reducer that keeps one side flat (`top` | `bottom` | `left` | `right`, read looking from the duct already there into the new one; on a riser, the sides of its own section). The new run goes on the reducer's shifted centreline, so 30x16 to 24x14 flat on top lands 1 in. higher with the top of duct unchanged, and the preview says how far it moved; points already drawn on that centreline are kept. A run that can't move (its far end on a fixed part) refuses and names the part (example `flat-top-reducers`). Use `insulation: null` to model a bare run.",
    signature: "along(ctx: ScriptContext, spec: RouteSpec): RouteHandle",
    example: route(`    routes.along(ctx, { level: "L1", domain: "pipe", size: routes.pipe(units.in(3), "pvc"), system: { id: "san-1", kind: "sanitary" }, height: units.ft(-1), slope: { rise: units.in(0.25), per: units.ft(1) }, points: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(40), y: units.ft(0) }] });`),
    topics: ["vertical run end", "riser elbow", "turn at bottom of drop", "turn from vertical pipe", "draw a pipe", "route", "duct", "pipe", "run", "slope", "drain", "sanitary", "gravity", "pumped", "force main", "sump pump", "lifted discharge", "passthrough", "conduit", "rise", "60 degree", "22.5 degree", "offset", "cap", "end cap", "close the end", "shortest straight piece", "minimum straight length", "short stub", "trap arm", "close nipple", "riser top", "vertical connector", "run height", "straight up into connector", "air admittance valve", "fittings", "fittings slot", "closet bend", "take-out", "takeout", "shorter fitting", "short leg", "smooth elbow", "r/D", "r_over_w", "r_over_d", "turning vanes", "mitred elbow", "last resort", "fitting family", "family shorthand", "fittings string", "eccentric reducer", "flat top", "flat on top", "flat side", "top of duct"],
  },
  {
    name: "routes.conduit",
    summary: "A conduit size: trade size and type (`\"emt\" | \"rmc\" | \"imc\" | \"pvc\" | \"fmc\"`). Route it with `routes.along({ domain: \"conduit\", system: { kind: \"power\" } })` (also lighting, data, fire alarm, and site electric `civil.electric_site` / telecom `civil.telecom`). The Electrical add-on refuses a trade size the type isn't listed in (EMT and IMC 1/2\" to 4\", RMC and PVC to 6\", FMC 1/2\" to 4\"), bends any angle up to 90° at the NEC Chapter 9 Table 2 radius for the size (`fittings: { elbow_round: { family: \"conduit.bend\", params: { method: \"one_shot\" } } }` for one-shot and full shoe benders; `\"other\"`, the larger radius, by default), and refuses branches. The 360° limit follows connected segments and fittings through continuations and straight joins. The check stops at equipment ports. Verify pull points separately. `ctx.read(\"electrical.conduit_products\", { type })` lists sizes, OD sources, bend radii and full internal areas in square inches. PVC shows both Schedule 40 and Schedule 80. Select the matching area explicitly. Built-in values need checking for permit work.",
    signature: "conduit(tradeSize: Measure, type: ConduitType): RunSize",
    example: kitExampleSource("duct-bank"),
    topics: ["conduit", "raceway", "internal area", "outside diameter", "Schedule 40", "Schedule 80", "emt", "rmc", "imc", "pvc", "fmc", "trade size", "bend", "bend radius", "one shot", "pull point", "360 degrees", "site electric", "telecom", "stub-up"],
  },
  {
    name: "routes.ductBank",
    summary: "A duct bank: `rows` x `columns` conduits of one size at `spacing` centre to centre, routed side by side along a level centreline at `height` (negative: below grade). Each way is its own conduit run `<id>-r<row>c<col>` (row 1 on top, column 1 on the left looking along the route), bent at each turn at its own radius. Refuses ways that would touch (spacing under the outside diameter) and flexible types. Returns each way's handle (`row`, `column`, `segment(n)`) and the bank's `width` and `depth`; route stub-ups from a way's end with `routes.atRunEnd`. `capEnds: true` caps every far end (spares).",
    signature: "ductBank(ctx: ScriptContext, spec: { level: string; size: RunSize; system: RouteSpec[\"system\"]; rows: number; columns: number; spacing: Measure; height: Measure; points: { x: Measure; y: Measure }[]; capEnds?: boolean; zone?: string; fittings?: RouteSpec[\"fittings\"]; id?: string }): { prefix: string; ways: (RouteHandle & { row: number; column: number })[]; width: Measure; depth: Measure }",
    example: kitExampleSource("duct-bank"),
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
    example: kitExampleSource("dwv-fitting-rules"),
    topics: ["hosted fittings", "which fittings are on a pipe", "fittings on a pipe", "list fittings on a run", "what is on this pipe", "branches on a trunk", "double sanitary tee", "double fixture fitting", "double wye", "cross", "back to back", "back-to-back fixtures", "openings", "branch_2", "station", "riser", "stack"],
  },
  {
    name: "routes.section",
    summary: "Which way a duct's cross-section lies: a straight piece's `size`, whether it is `plumb` (a riser or a drop), and the unit directions of its width (`widthAxis`) and height (`heightAxis`) on the model's axes, as 3D, plan, sections, clash checks and exports all draw it. A level or sloped piece carries its width level and square to travel. A plumb piece takes its width from the run it continues or the elbow that turns into it; where neither decides, from the rectangular opening of the part it reaches, straight on it or through a transition (compare `parts.connectorAt(...).widthAxis`), so a rectangular drop routed straight from a unit's bottom opening into the opening of the piece below (`from` and `to` on connectors, `points: []`) covers both openings instead of sitting a quarter turn off them; a drop sized the other way round (its width is the opening's height) lies a quarter turn from the opening's width so the section still covers it. With nothing to go by the width lies north-south. Where the two openings disagree, the one the drop starts from decides. Reads `run_segment`, `run_fitting`, `part` and `part_type`, and sees the script's own edits (example `unit-drop-to-fitting`).",
    signature: "section(ctx: ScriptContext, segmentId: string): RunSectionRead",
    example: kitExampleSource("unit-drop-to-fitting"),
    topics: ["duct orientation", "section orientation", "riser orientation", "width axis", "which way is the duct turned", "duct rotated 90 degrees", "riser turned", "rectangular riser", "vertical duct", "plumb duct", "drop", "rooftop unit drop", "unit to fitting", "connector to connector", "opening width", "cross-section", "widthAxis", "quarter turn", "routes.section"],
    searchPhrases: ["which way does a riser's width lie", "duct section turned against the connector", "vertical duct rotated 90 degrees", "drop straight from a unit into a fitting"],
  },
  {
    name: "routes.resize",
    summary: "Give straight pieces of a duct or pipe run a new size in one edit (`resize_stretch`): elbows between them follow and a transition goes where a neighbour keeps its size. If a hosted pipe fitting (a branch tee or wye, a valve, a cleanout) would end up too close to the fitting beside it, the edit is refused and names the fitting id, which way to slide it and how far; `slideHosted: true` slides it that least distance with its branch following, and refuses when the branch runs straight to a fixture or the pipe is too short. `from` / `to` resize only a stretch of one segment: a tap or wye on it stays where it is, on the piece that holds it. An end that lands on a tap (within its end clearance) moves just clear of it so the tap stays on the larger main, past the tap when the new size is smaller and over it when larger, the way a main reduces just past a takeoff; the preview reports \"stretch end moved off a tap\" with where it went. `retypeEnd: { part, type }` swaps the part at the end of the resized run (a grille, register or diffuser) for a type whose neck takes the new size, in the same edit and undo step: the part keeps its place, mark and connection and no transition is placed. Refused when the part isn't joined to a resized piece, or the new type's neck still doesn't fit the new size (example `swap-terminal-neck-size`). `transition: { family: \"duct.transition.eccentric\", params: { flat: \"top\" } }` places eccentric reducers where a neighbour keeps its size (absent: the system's default): `flat` is `top` | `bottom` | `left` | `right`, read looking from the piece that keeps its size into the resized one. The resized pieces move onto the reducer's shifted centreline, so flat on top keeps the top of duct level, and taps, branches and fittings on them follow; a branch that ends on a fixed part refuses and names it. A stretch in the middle gets a reducer at each end, each read from its own neighbour, so `left` at both steps the far neighbour over twice: swap one to `right` to keep one side straight. A reducer left with the same size on both sides is taken out and the run comes back in line (example `flat-top-reducers`). A pipe changes material only through a transition fitting named for that pair of materials, at one nominal size: `transition: { family: \"dwv.transition_coupling\" }` joins cast iron to PVC or ABS (1 1/2 to 4 in.). The router never picks one, so a material is never changed by default; without it the edit is refused and says what to name. See `dwv-material-transition`.",
    signature: "resize(ctx: ScriptContext, opts: ResizeRunsOptions): void",
    example: kitExampleSource("dwv-fitting-rules"),
    topics: ["change material", "pipe material", "cast iron to PVC", "transition coupling", "no-hub coupling", "dwv.transition_coupling", "resize", "resize run", "resize trunk", "change pipe size", "upsize", "resize_stretch", "slideHosted", "slide hosted fittings", "slide branch", "branch too close", "runs into the fitting", "outside_host", "transition", "reducer", "pipe", "duct", "sanitary", "drain", "resize at a tap", "resize past a tap", "resize from the tap", "reduce after a takeoff", "split at a tap", "resize part of a segment", "retypeEnd", "retype end", "swap grille", "neck size", "change terminal type with run", "profile_incompatible", "eccentric reducer", "flat top", "flat on top", "flat bottom", "flat side", "top of duct"],
  },
  {
    name: "routes.trimExtend",
    summary: "Trim or extend pipe, duct, or conduit runs cleanly. `mode: \"corner\"` joins two co-planar runs at their exact 2D centerline intersection with a single elbow (or a branch takeoff when one aims into the interior of the other); `mode: \"single\" | \"multiple\"` trims or extends target open ends to meet `primaryId` (a run segment, wall, grid line, or reference plane). `mode: \"axis\"` trims or extends `primaryId` along its own axis, the trim a vertical run (riser, stack, VTR) takes: give `toHeight` (height above its level), `by` (positive extends, negative trims) or `toFitting` (a takeoff hosted on it), and `end` (`top` / `bottom`, `start` / `end`; absent: the capped end, else the open one). The moved end must be open or capped; a cap moves with it. `toFitting` trims a dead leg back to its tee: the leg and its cap go and the tee becomes an elbow. A branch smaller than the run (a 2 in. header on a 3 in. riser, a reducing tee) gets an elbow at the run's size with a reducer on the branch just past it, or one reducing elbow where the system's fitting library has one, in the same edit and undo step: `closeWith: \"elbow\"` always does this, and `auto` does it on drainage and vent systems (a capped leg there can't drain back, IPC 905.2) and elsewhere keeps the tee and caps the run just past it. `closeWith: \"cap\"` always keeps the tee and caps the run past it. An elbow that can't be made (a turn the system's elbows don't make, a branch larger than the run or off the run's centreline) refuses with the reason under `closeWith: \"elbow\"` and caps under `auto`. A refusal for want of room says how much straight pipe is needed and how much there is. A trim that would cut through another takeoff, pass the other end or leave less than the shortest straight piece is refused and says which. On duct and conduit the cap past a takeoff goes at the takeoff's end clearance (`tapEndClearanceMm`, 300 mm by default) or just past its body, whichever is further, never inside it. `cap: true` with `toHeight` or `by` caps the moved end when it is open: shorten an open dead leg and close it in one step (`by: 0` caps it where it is; `routes.capEnd` says that directly).",
    signature: "trimExtend(ctx: ScriptContext, opts: TrimExtendRunsOptions): void",
    example: kitExampleSource("vent-dead-leg-trim"),
    topics: ["trim", "extend", "corner", "elbow", "join", "tr", "boundary", "pipe", "duct", "routing", "axis", "vertical run", "trim riser", "extend riser", "trim vertical run", "Cannot trim or extend vertical run", "dead leg", "capped dead leg", "trim back to tee", "tee to elbow", "VTR", "vent through roof", "vent terminal", "IPC 905.2", "plug tee", "cap", "closeWith", "toFitting", "toHeight", "cap: true", "cap dead leg", "end clearance", "tapEndClearanceMm", "stack", "reducing tee", "reducer", "reducing elbow", "smaller branch", "vent drain back"],
  },
  {
    name: "routes.capEnd",
    summary: "Cap an open end of a straight duct, pipe or conduit piece already in the model, where it is: a riser's foot left open after its branch was rerouted, say. The piece keeps its length and its takeoffs, and the system's cap fitting (duct: duct.cap.flat) closes the end, so `checks.openEnds` stops listing it. One edit, one undo step (`trim_extend_runs` mode `axis` with `byMm: 0, cap: true`). `at` is `routes.atRunEnd(pieceId, \"start\" | \"end\" | \"top\" | \"bottom\")`. An end that is already capped is left as it is; an end joined to a fitting or a part refuses (it isn't open). To shorten the dead leg too, use `routes.trimExtend({ mode: \"axis\", …, toHeight, cap: true })`; to trim back to the takeoff and cap at its end clearance, `closeWith: \"cap\"`.",
    signature: "capEnd(ctx: ScriptContext, opts: CapEndOptions): void",
    example: kitExampleSource("cap-open-duct-riser"),
    topics: ["cap", "caps", "cap end", "cap open end", "capEnd", "open end", "close open end", "close end", "blank off", "plug", "end cap", "cap riser", "cap duct riser", "cap in place", "open riser", "dead leg", "open dead leg", "duct.cap.flat", "place cap", "openEnds", "open-run-end"],
  },
  {
    name: "routes.slope",
    summary: "Grade level pipe already drawn, in place (`set_slope`, one per piece): a vent header drawn level, which has to drain back to the drainage pipe by gravity (IPC 905.2), or a drain re-sloped. List the run's straight pieces in drain order (the first meets the stack, drain or trunk); plumb pieces between them are passed over and stretch. `slope` is `{ rise, per }` (1/8 in per ft, or 1% as `{ rise: units.mm(1), per: units.mm(100) }`). `keep: \"downstream\"` (default) holds the drainage end and raises the far end; `\"upstream\"` holds the far end and drops the drainage end. `toward` names the first piece's low end when the kernel can't tell (absent: the way it slopes, else the end at a trunk or fixture). What is joined beyond a moving end follows: level runs move, plumb runs stretch, a fixed part refuses with the reason. A tee, wye or double vent tee hosted partway along a piece keeps its station on the graded centreline, and the branch runs it carries (both sides of a double fitting) follow it the same way. A piece already at the slope is left alone. Returns the ids graded. Not `drag_run` with `grip`: that moves one end together with everything joined there (a taller rise), so a header held at both ends refuses it. A vent route drawn new takes `slope` on `routes.along` / `routes.branch` instead.",
    signature: "slope(ctx: ScriptContext, opts: SlopeRunOptions): readonly string[]",
    example: kitExampleSource("vent-header-slope"),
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
    example: kitExampleSource("short-pipe-takeoff"),
    topics: ["continue", "existing open end", "short gap", "tap", "takeoff", "connect to side"],
  },
  {
    name: "routes.riser",
    summary: "Collects everything that belongs to a riser from any one piece of it: the plumb pieces on every level, fittings in line between them, the takeoffs hosted on them and the open stubs that hang on it alone. A read. Takeoffs whose branch goes on to a fixture or another trunk are listed in `connectedTakeoffIds`.",
    signature: "riser(ctx: ScriptContext, riser: string | RouteHandle): RiserCollection",
    example: kitExampleSource("move-stack"),
    topics: ["riser", "stack", "collect stack", "whole stack", "vertical pipe", "stub", "takeoff", "plumb", "select riser"],
  },
  {
    name: "routes.moveRiser",
    summary: "Moves a whole riser in plan (`to` a point or `by` a distance) with one `move_elements`: its plumb pieces on every level, takeoffs and open stubs go together. A branch from its foot to a sloped trunk keeps its slope: the takeoff slides along the trunk and follows its fall, and the plumb piece at the foot takes up the change in height. The kernel refuses with the reason when a connected branch cannot follow.",
    signature: "moveRiser(ctx: ScriptContext, spec: MoveRiserSpec): MovedRiser",
    example: kitExampleSource("move-stack"),
    topics: ["move riser", "move stack", "relocate riser", "shift riser", "slide along sloped trunk", "move vertical pipe", "move duct riser", "re-fit lateral", "follow slope"],
  },
  {
    name: "routes.changeHeight",
    summary: "Raises or lowers a connected duct or pipe network together with its fittings, taps and terminal parts in one undo step (#1377): a supply tree dropped under a bulkhead. Name the runs by `ids` or id `prefixes`; the fittings in line at their ends, the taps hosted on them and every part whose connectors all join something that moves (registers, a bullhead tee part) go too. A named plumb piece joined to something that stays (a riser down to an air handler) stays and stretches, as does any plumb piece the set meets; level runs it meets move with it. Refused, naming the piece, when a plumb piece would shrink below its shortest straight piece; refused when it would pull a fixed part or a tap on a level trunk outside the set. One `move_elements` with `dzMm` (the editor's Move with a height). Returns the moved, added and stretched ids.",
    signature: "changeHeight(ctx: ScriptContext, spec: ChangeHeightSpec): ChangedHeight",
    example: kitExampleSource("change-height"),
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
    summary: "Connects open ends (fixture connectors, pump discharges, run ends) into a run with the system's fittings and slope. Name a vertical riser segment in `into` to join it from another level where the takeoff fits (example `riser-datum-taps`). `into: \"nearest\"` searches only the source level. For non-gravity runs (ducts and pressure pipes) positioned below or above a level trunk, automatically taps the trunk's bottom or top face instead of jogging out to the side. Pass `pumped: true` for pressurized/lifted discharge on gravity systems (`flow.pumped: true`, skips gravity slope pitching/checks; auto-detected when starting from a pump discharge connector or continuing a pumped run).",
    signature: "connectInto(ctx: ScriptContext, spec: { from: readonly { elementId: string; port: string }[]; into: string; id?: string; pumped?: boolean }): string",
    example: route(`    routes.connectInto(ctx, { from: [{ elementId: "wc-1", port: "waste" }, { elementId: "lav-1", port: "waste" }], into: "nearest" });`),
    topics: ["connect fixtures", "connect to riser", "vertical riser", "another level", "level to level", "open end", "drain", "into", "auto connect", "many fixtures", "bottom tap", "top tap", "rooftop duct", "pumped", "force main", "sump pump", "lifted discharge"],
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
    example: kitExampleSource("acoustic-treatment"),
    topics: ["acoustic treatment", "panel", "absorber", "reflector", "ceiling cloud", "air gap", "acoustic-treatment"],
  },
  {
    name: "acoustics.schedule",
    summary: "Create a native model-wide treatment schedule with editable backing and air gap. Source match only checks the declared configuration. Missing or conflicting evidence reads Not proven.",
    signature: "schedule(ctx: ScriptContext, id: string, name?: string): string",
    example: kitExampleSource("acoustic-treatment"),
    topics: ["acoustic treatment", "absorption", "panel schedule", "mounting"],
  },
  {
    name: "acoustics.paths",
    summary: "Trace a direct line and single specular reflections on 1 to 64 selected rectangular wall panels or clouds. Supply two placed seat IDs and an assumed height above their insertion points. Include the panels, types, hosts and levels in reads. For existing wall mounts include opening and any other registered wall cutters in reads.kinds. Only the selected panel boxes are tested for obstructions. Points are world mm. Paths are geometric candidates only, with no sound levels or audibility prediction.",
    signature: "paths(ctx: ScriptContext, study: ReflectionStudy): ReflectionResult",
    example: kitExampleSource("reflection-paths"),
    topics: ["acoustics", "reflection paths", "image source", "first reflection", "direct path", "speaker", "listener", "ceiling cloud", "listening position"],
  },
  {
    name: "acoustics.listeningMap",
    summary: "Pin a listening map for 2 to 8 distinct seat IDs and up to 64 panels. Read seats, panels, types, hosts and levels as for acoustics.paths. Reciprocal panel returns use one entry per unordered pair. Keep the map for acoustics.compareMaps and report the compact comparison.",
    signature: "listeningMap(ctx: ScriptContext, study: ListeningStudy): ListeningMap",
    example: kitExampleSource("reflection-paths"),
    topics: ["seat map", "listening map", "seat pairs", "acoustics", "room listening", "seat comparison"],
  },
  {
    name: "acoustics.compareMaps",
    summary: "Compare two listening maps by seat ID and position. Totals cover both directions for the second map. Same means identical 24 kHz synthetic impulse samples, independent of file association or stock. Missing evidence stays Not proven. In the editor, use Loop A/B or Blind X/Y to listen.",
    signature: "compareMaps(a: ListeningMap, b: ListeningMap): ListeningComparison",
    example: kitExampleSource("reflection-paths"),
    topics: ["blind listening", "A/B listening", "compare layouts", "same BOM", "acoustics", "compare seat maps", "blind X/Y"],
  },
  {
    name: "acoustics.reviewReading",
    summary: "Check an exported room summary against the live seat pair, panel assignment and prediction. Use the same reads as acoustics.paths. A marked return gives a timing residual (marked minus predicted in ms) only. The script reads unverified JSON, up to 64 KiB. Recheck the original WAV or CSV locally in the editor. Use only shareable data in scripts.",
    signature: "reviewReading(ctx: ScriptContext, study: ReflectionStudy, json: string): ReadingReview",
    example: kitExampleSource("reflection-paths"),
    topics: ["field reading", "return sample", "timing residual", "room summary", "setup changed", "acoustics"],
  },
  {
    name: "acoustics.compareDecay",
    summary: "Compare two exported octave decay summaries. Requires the same ordered positions, source, known ventilation state, explicit matching control ID and distinct file digests. Returns B minus A in seconds per metric and octave. Missing cells stay null. Files and conditions are operator declarations.",
    signature: "compareDecay(firstJson: string, secondJson: string): DecayDifference",
    example: kitExampleSource("reflection-paths"),
    topics: ["decay comparison", "compare decay", "octave differences", "matched decay runs", "acoustics", "reverberation change"],
  },
  {
    name: "acoustics.response",
    summary: "Simulate first returns off the selected panels only, using the same reads as acoustics.paths. Floor, ceiling, furniture and untreated walls are not modeled. Delay from direct assumes 343 m/s. The six relative pressure gains assume all unabsorbed energy reflects specularly. Null means no usable band. Compare setup hashes before reusing a file association. No late tail, SPL or performance claim.",
    signature: "response(ctx: ScriptContext, study: ReflectionStudy): RoomResponse",
    example: kitExampleSource("reflection-paths"),
    topics: ["acoustics", "room response", "first reflections", "auralization", "listening", "simulation"],
  },
  {
    name: "acoustics.decay",
    summary: "Read one position of octave decay CSV in seconds. Header band_hz,edt_s,t20_s,t30_s. Use unique octave rows from 63 to 8000 Hz and leave unknown cells blank. Use a separate file per setup. Table only, no audio or approval.",
    signature: "decay(csv: string): OctaveDecay[]",
    example: kitExampleSource("reflection-paths"),
    topics: ["acoustics", "decay", "CSV", "reverberation", "RT60", "dodecahedron", "T20", "EDT"],
  },
  {
    name: "acoustics.trace",
    summary: "Inspect linear peaks in the first 50 ms of a mono impulse response in quarter-ms bins, with null after the record ends. Supply the operator-marked zero-based direct arrival sample. Use a short sample excerpt here or import a local WAV in the editor. Peaks do not identify panels.",
    signature: "trace(samples: readonly number[], rateHz: number, directSample: number): EarlyTrace",
    example: kitExampleSource("reflection-paths"),
    topics: ["acoustics", "impulse response", "REW", "WAV", "direct arrival", "measurement"],
  },
  {
    name: "acoustics.exchange",
    summary: "Swap two compatible treatment types in one script application. For existing wall mounts include opening and any other registered wall cutters in reads.kinds. Keeps both instance marks, gaps and backing values. Requires different types, identical cut dimensions and matching mount kinds.",
    signature: "exchange(ctx: ScriptContext, first: string, second: string): void",
    example: kitExampleSource("reflection-paths"),
    topics: ["acoustics", "reflection paths", "swap panels", "same BOM", "panel exchange", "cut list"],
  },
  {
    name: "acoustics.takeoff",
    summary: "Read selected panel IDs once each. For existing wall mounts include opening and any other registered wall cutters in reads.kinds. Return a cut list by type, nominal single-face area, mount IDs, reports and applicability. No room prediction, isolation or noise rating.",
    signature: "takeoff(ctx: ScriptContext, ids: readonly string[]): AcousticTakeoff",
    example: kitExampleSource("acoustic-treatment"),
    topics: ["acoustics", "acoustic treatment", "absorption", "cut list", "BOM", "takeoff"],
  },
  {
    name: "anchorage.assembly",
    summary: "Model one base plate with its anchor rods as one element (struct.anchor_assembly): plate width, depth, thickness and hole diameter; rod diameter, length and embedment; rods by rectangular pattern (nx, ny, spacing and/or edge distance) or an explicit coordinate list in the plate frame; plate rotation and placement; optional ids of the supported column and the concrete under it. Everything is stored as given. Nothing is designed, defaulted or computed from a capacity. Refuses in words on invalid geometry; a plate larger than its support is only a warning. Draws plan, section and 3D; feeds anchorage.schedules.",
    signature: "assembly(ctx: ScriptContext, spec: AnchorAssemblySpec): string",
    example: kitExampleSource("anchor-base-plates"),
    topics: ["anchor rod", "anchor bolt", "base plate", "anchorage", "embedment", "rod pattern", "rod coordinates", "column base", "pedestal", "struct.anchor_assembly"],
  },
  {
    name: "anchorage.update",
    summary: "Change an assembly: placement, rotation, plate or rod values, rod pattern or coordinates, or the column and support it names (null clears). The same checks as assembly. A new plate width or depth recreates the element under the same id.",
    signature: "update(ctx: ScriptContext, id: string, patch: AnchorAssemblyUpdate): void",
    example: kitExampleSource("anchor-base-plates"),
    topics: ["anchor rod", "base plate", "edit", "move", "rotate", "resize"],
  },
  {
    name: "anchorage.read",
    summary: "Read an assembly back: placement, plate and rod values, rod coordinates in the plate frame and in plan, projection, net plate volume and weight (geometry only, at steel's nominal density), the names it carries and its findings.",
    signature: "read(ctx: ScriptContext, id: string): AnchorAssemblyRead",
    example: kitExampleSource("anchor-base-plates"),
    topics: ["anchor rod", "base plate", "plate weight", "plate volume", "rod coordinates"],
  },
  {
    name: "anchorage.findings",
    summary: "The geometric findings for one assembly: errors (non-positive sizes, hole smaller than rod, rods off the plate or overlapping, duplicate coordinates, count mismatch, embedment over length, missing referenced element) and warnings (plate larger than its support, column larger than plate, no projection). Capacity is never judged.",
    signature: "findings(ctx: ScriptContext, id: string): AnchorFinding[]",
    example: kitExampleSource("anchor-base-plates"),
    topics: ["anchor rod", "base plate", "validation", "edge distance", "overlap", "duplicate rods"],
  },
  {
    name: "anchorage.patternCoordinates",
    summary: "The rod centres a rectangular pattern gives on a plate, in the plate frame (origin at its centre), from counts and spacing and/or edge distance, so a custom list can start from one.",
    signature: "patternCoordinates(plate: { width: Measure; depth: Measure }, pattern: AnchorRectangularPattern): { x: Measure; y: Measure }[]",
    example: kitExampleSource("anchor-base-plates"),
    topics: ["rod pattern", "rod coordinates", "edge distance", "spacing"],
  },
  {
    name: "anchorage.schedules",
    summary: "Create the Anchor Rod Schedule and the Base Plate Schedule as two live schedule views. Plate volume and weight are geometry-derived; material columns are free labels. Rows update when an assembly is edited.",
    signature: "schedules(ctx: ScriptContext, ids: { anchorRods: string; basePlates: string }): { anchorRods: string; basePlates: string }",
    example: kitExampleSource("anchor-base-plates"),
    topics: ["anchor rod schedule", "base plate schedule", "schedule", "anchorage"],
  },
  {
    name: "parts.part",
    summary: "Build a part such as a rooftop unit with optional sizes, plan graphics and an assembly of components. Define internal ports, section links, a schematic, performance curves and an operating schedule in assembly. See the equipment-assembly example. Start one size of a custom part (equipment, a fixture, a device): declare optional `hosting` (`\"wall_face\"` snaps flush onto walls and auto-rotates, `\"ceiling\"`, `\"floor\"`, `\"free\"`), add bodies, connectors and annotative plan symbols, then build(). The runnable `inverse-trig-part-formulas` example reads formula results in degrees: atan2 45°/135°, asin 30°, acos 60°, atan 45°.",
    signature: "part(name: string, start: { type: string; category: PartCategory; typeMark?: string; description?: string; hosting?: \"free\" | \"wall_face\" | \"ceiling\" | \"floor\"; tagFields?: string[]; sizes?: {name: string; values: Record<string, number | string | boolean>}[]; planDisplay?: \"model\" | \"symbol\" | \"both\"; visualAsset?: PartTypeDefinition[\"visualAsset\"]; assembly?: Pick<PartTypeDefinition, \"sections\" | \"sectionLinks\" | \"schematic\" | \"curves\" | \"scheduleKey\"> }): PartBuilder",
    example: part(`${BOX}\n    ctx.parts.define("acme.box.24", b.build());`),
    topics: ["component", "assembly", "internal port", "section links", "equipment-assembly", "performance curve", "schedule", "sizes", "custom part", "equipment", "rooftop unit", "rtu", "water heater", "panel", "family", "wall_face", "hosting", "formula", "inverse trig", "asin", "acos", "atan", "atan2", "degrees", "atan2 quadrants", "inverse-trig-part-formulas"],
  },
  {
    name: "parts.unitAirPath",
    summary: "A packaged rooftop unit's or air handler's air path, for `parts.part(name, { …, assembly: parts.unitAirPath({ … }) })`: outdoor air hood and damper, return air and damper, relief (`barometric` or `powered`), economizer mixing box, filter (`filterMerv`), supply fan before or after the coil (`fan: \"blow_through\" | \"draw_through\"`), DX coil, `reheat` coil (`hot_gas` or `electric`), `heat` (`electric` or `gas`) and `smokeDetectors` (`supply`, `return`). `damperActuators` is `linked` (one motor on both economizer dampers) or `separate`; left out, no motor is drawn and the drawing says it isn't stated. `coolingStages` is the number of compressor stages. `economizerHighLimitF` and `economizerHighLimitBtuLb` are the outdoor conditions the economizer closes above; the energy export and the sequence of operation both read them. `connectors` names the unit's supply and return duct connectors (default `sa`, `ra`), and its `outdoor` and `relief` ones when it has them: the coil load needs the outdoor air connector. `mechanical.createSchematicView` with kind `hvac_system_schematic` draws the cutaway from it; `mechanical.selectUnit` with `saveToUnit` adds numbered air states and airflows. List only what the submitted unit has.",
    signature: "unitAirPath(spec: UnitAirPathSpec): { sections: PartSection[]; sectionLinks: PartSectionLink[]; schematic: PartSchematic }",
    example: kitExampleSource("rtu-real-performance"),
    topics: ["airside schematic", "unit schematic", "rooftop unit schematic", "RTU diagram", "air handler diagram", "cutaway", "sections", "assembly", "economizer", "mixing box", "outdoor air damper", "outdoor air hood", "relief", "hot gas reheat coil", "electric heat", "duct smoke detector", "state points", "air states"],
    searchPhrases: ["draw a rooftop unit schematic with state points", "airside unit schematic with CFM labels"],
  },
  {
    name: "PartBuilder.mechanism",
    summary: "Groups named solid features into rigid bodies and gives them fixed, revolute or prismatic joints. Unassigned features belong to ground. Closures can check or solve the stated constraints. Axis and closure coordinates are drawn coordinates in millimetres, and turns are in degrees.",
    signature: "mechanism(spec: Mechanism): PartBuilder",
    example: part(`${FOLDING_DOOR}\n    ctx.parts.define("example.folding-door", b.build());`),
    topics: ["folding door", "rigid body", "joint", "closure", "slider", "mechanism"],
  },
  {
    name: "PartBuilder.datumFrame",
    summary: "Adds a unique part-owned point and upright yaw in local axes. This named datum is stored with the part type; it never refers to a mesh face.",
    signature: "datumFrame(spec: { name: string; at: readonly [Length, Length, Length]; yawDeg: number }): PartBuilder",
    example: part(`${BOX}\n    b.datumFrame({ name: "Shoe", at: [units.mm(0), units.mm(0), units.mm(50)], yawDeg: 0 });\n    ctx.parts.define("acme.box.24", b.build());`),
    topics: ["named datum", "frame", "mate", "workcell", "slider"],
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
    summary: "In hidden-line floor plans, paper and minimum-paper symbols on native and linked wall faces print above overhead runs in symbol-only mode. See wall-symbol-under-run. Adds 2D plan symbol primitives (`circle`, `rect`, `line`, `arc`, `polyline`, `text`) with `units: \"paper\"` (pure annotative symbols like receptacles/switches), `units: \"model\"` (true 1:1 scale like 2×4 fixtures/equipment, with proportional text `heightMm / viewScale`), `minPaperMm` (hybrid floor that uniformly scales geometry + embedded text together on small-scale 1/8\" plans), `detailLevels`, `fill: \"mask\" | \"solid\"`, conditional `when` rules, `mask: true` text wipeouts, `orientation: \"upright\" | \"with_part\"` on `text` (so glyphs like wall-switch symbols can rotate with the element), and `upright` / `uprightOffset` wall-safe subscripts/superscripts. `polyline` defaults `closed` to `false` when omitted; `rect` also accepts `{ min: [x1, y1], max: [x2, y2] }` as a shorthand for `center` + `size`.",
    signature: "planSymbol(primitives: readonly PlanSymbolPrimitive[]): PartBuilder",
    example: part(`    const b = parts.part("Wall Sensor", { type: "24V", category: "electrical_device", hosting: "wall_face" });\n    b.box({ length: units.in(3), width: units.in(1), height: units.in(4.5) });\n    b.planSymbol([{ kind: "line", from: [0, 0], to: [0, 1.4], pen: "medium", units: "paper" }, { kind: "circle", center: [0, 2.8], radius: 1.4, fill: "mask", pen: "medium", units: "paper" }, { kind: "text", at: [0, 2.8], text: "WS", heightMm: 1.5, mask: true, units: "paper" }]);\n    ctx.parts.define("acme.wall_sensor.24v", b.build());`),
    topics: ["plan symbol", "annotative", "wall symbol", "hidden receptacle", "overhead mask", "paper units", "minPaperMm", "conditional symbol", "when", "mask", "circle", "wall_face", "orientation", "with_part", "rotate text"],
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
    summary: "A taper along x between two rectangular openings: width and height both change (fromHeight / toHeight), and offset moves the outlet. A loft underneath, joined corner to corner: four flat sides between the two openings, whatever their proportions and wherever the outlet sits (example `rect-duct-transition`).",
    signature: "transition(spec: { length: Length; fromWidth: Length; toWidth: Length; height?: Length; fromHeight?: Length; toHeight?: Length; offset?: [Length, Length] } & BodyOptions): PartBuilder",
    example: part(`    const b = parts.part("Transition", { type: "24x16-12x8", category: "duct_accessory" });\n    b.transition({ length: units.in(18), fromWidth: v.width, toWidth: units.in(12), fromHeight: units.in(16), toHeight: units.in(8) });\n    b.connector("back", { id: "in", label: "Inlet", domain: "duct", systemKind: "supply_air", shape: "rect", width: v.width, height: units.in(16), endType: "mechanical.slip" });\n    ctx.parts.define("acme.tr.24x16", b.build());`),
    topics: ["transition", "reducer", "taper", "offset transition", "rectangular transition", "duct transition", "flat sides", "flat faces", "creased faces", "twisted faces"],
  },
  {
    name: "PartBuilder.connector",
    summary:
      'Up to 96 physical connectors per type on updated peers (24 on older ones). See cabinet-entries for a port grid. A connector on a face, pointing out of it: duct, pipe, gas or electrical, with its registered `systemKind` (e.g. `"supply_air"`, `"domestic_cold_water"`, `"natural_gas"`, `"compressed_air"`, `"vacuum"`, `"process_water"`, `"power"`, `"other"` — inspect live via `parts.systemKinds(domain?)` or `bim_script_reference({ topic: "Connector system kinds" })`), size, explicit network `role` (`"source" | "load" | "passthrough"` — e.g. `"source"` on discharge, `"load"` on equipment water/power inlets, `"passthrough"` on inline devices), optional `openAsDesigned: true` for ports intentionally open to atmosphere/space, and `endType` (use exact add-on IDs for duct and pipe — e.g. `"mechanical.slip"`, `"mechanical.flanged"`, `"plumbing_gas.sweat"`, `"plumbing_gas.threaded"`, `"plumbing_gas.flare"`, `"mechanical.brazed"`; full live list via `bim_script_reference({ topic: "Connector end types" })`; omit `endType` for electrical `shape: "none"`). Use `widthAxis` to set a rectangular opening’s roll, `intake` for an outdoor air hood, louver or screen, and `values` for connector parameters. For power, `flow` is VA, `voltage` and `motorHp` can be parameters, and `loadClass` and `continuous` describe demand. Faces are the first body\'s (envelope) or, with of "body", the box around everything built. Use `voltage: [208, 230]` for a dual-rated unit. A 120/208 V or 120/240 V supply selects the operating voltage for current calculations. The schedule keeps the full 208/230 V nameplate. See `dual-rated-voltage`.',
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
    summary: "`build` plus the kernel's connector placement warnings (a part with warnings still saves) and the part's headroom (see PartBuilder.headroom). Without a mesh, it can verify an outward connector at the centre of an exposed flat cap on a fully revolved solid. See angled-connectors.",
    signature: "check(): { definition: PartTypeDefinition; warnings: readonly string[]; headroom: PartHeadroom }",
    example: part(`${BOX}\n    const checked = b.check();\n    ctx.parts.define("acme.box.24", checked.definition);`),
    topics: ["check", "warnings", "connector warnings", "revolved end cap"],
  },
  {
    name: "PartBuilder.headroom",
    summary: "How much of each part limit the part uses so far and what is left: sketches and profiles (200 each), features (400), drawing planes (100), the most corners in one parts.polygon (120) and the most edges in one outline (400). tightest names the limit with the smallest fraction remaining. Run part-headroom to check the wheel on Showcase E-001. A limit that is hit refuses with the number used and the cap.",
    signature: "headroom(): { limits: readonly { limit: PartLimit; used: number; cap: number; left: number }[]; tightest: PartLimit; summary: string }",
    example: part(`${BOX}\n    const checked = b.check();\n    ctx.parts.define("acme.box.24", checked.definition);\n    ctx.report("Part headroom", checked.headroom.summary);`),
    topics: ["headroom", "part limits", "part size limit", "close to a limit", "sketch limit", "corner limit", "polygon corners", "feature limit", "how many sketches"],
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
    summary: "A solid through two or more sections, each a profile on its own plane: square-to-round transitions, hoods, cones, wye legs. Neighbouring sections with the same number of corners (two rectangles, two polygons, two rounds) are joined corner to corner, in order, by the pairing with the least sum of squared distances between corners, so a side between parallel edges is one flat face: a rectangle to a rectangle of other proportions has four flat sides. Sections with different numbers of corners (a rectangle to a round) are matched by distance round each outline. A section's starting corner and direction don't matter.",
    signature: "loft(sections: { profile: Profile; on?: View; at: Length }[], opts?: BodyOptions): PartBuilder",
    example: part(`    const b = parts.part("Square to round", { type: "24-16", category: "duct_accessory" });\n    b.loft([{ profile: parts.rect(v.width, v.width), at: units.in(0) }, { profile: parts.circle(units.in(16)), at: units.in(18) }]);\n    ctx.parts.define("acme.s2r.24", b.build());`),
    topics: ["loft", "square to round", "transition", "taper", "wye", "cone", "offset loft", "sloping bar", "rectangle to rectangle", "flat faces", "flat sides", "creased faces", "twisted faces", "corner to corner"],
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
    summary: "Keep space clear at one face. Width and height normally follow the face. A signed offset slides the zone. On a top face, fromFloor starts at the floor. Add depthFromFace to measure depth above the part top. Limit upward zones at structure or a suspended ceiling, record a citation and choose whether to exclude all solids or only foreign systems. Purposes include service_access, combustible, economizer_access, working_space, keep_out, dedicated_space and mechanical.airflow (airflow with the mechanical add-on).",
    signature: "clearance(zone: { id: string; name: string; purpose: string; face: Face; depth: Length; width?: Length; height?: Length; offset?: Length; fromFloor?: boolean; depthFromFace?: boolean; excludes?: \"solid\" | \"foreign_systems\"; toStructure?: boolean; endsAtSuspendedCeiling?: boolean; cite?: string; basis?: { code: \"nec_110_26\"; edition: \"2020\" | \"2023\"; voltageToGround: number; condition: 1 | 2 | 3; depthMultiplier?: number } }): PartBuilder",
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
    example: kitExampleSource("air-terminals-and-wall-caps"),
    topics: ["air terminal", "terminal parameters", "airflow parameter", "room", "cfm", "grille", "register", "diffuser", "custom air terminal", "has no parameter airflow", "tag airflow", "instance parameter"],
  },
  {
    name: "PartBuilder.hvacRatings",
    summary: "Put an HVAC unit's product data on its type, for the energy export: `heating` (`heat_pump`, `electric_resistance`, `gas`, `hot_water` or `none`; required), and any of `coolingBtuh`, `heatingBtuh` (net, AHRI), `supplementalHeatKw`, `airflowCfm`, `outdoorAirCfm`, `seer2`, `eer2`, `hspf2`, `eer`, `cop47`, `afue`, `economizer`, `economizerHighLimitF`, `economizerHighLimitBtuLb`. Set `economizer: true` for an installed air-side economizer. Limits alone do not enable one. It compares outdoor and return dry bulb and closes to minimum above either cutoff (°F or ASHRAE Btu/lb at a 0 °F datum). An `economizer_high_limit_f` or `economizer_high_limit_btu_lb` parameter on the outdoor air damper section wins. With neither stated, the export compares outdoor and return dry bulb only and warns that humid air is not limited. `thermal.compileEpJson` hard-sizes what is stated (net to gross with fan heat; SEER2/EER2/HSPF2 to COP by ASHRAE 90.1 App. G) and autosizes the rest, saying which per unit; it picks a PTHP or a PTAC by `heating`, and leaves a unit with no stated heating out rather than guess.",
    signature: "hvacRatings(ratings: HvacRatings): PartBuilder",
    example: kitExampleSource("hvac-zone-map"),
    topics: ["hvac ratings", "product data", "heating type", "heat pump", "electric resistance", "PTAC", "PTHP", "VPAK", "SEER2", "EER2", "HSPF2", "cooling capacity", "airflow", "hard-sized", "energy model", "heating type unknown", "economizer", "free cooling"],
  },
  {
    name: "PartBuilder.coolingCapacityTables",
    summary: "Put a packaged unit's published cooling capacity on its type: `{ basis: \"gross\" | \"net\", source, stages }`, one stage per compressor stage, lowest first, each `{ airflowCfm, rows, indoorFanW?, subcooling?, hotGasReheat? }`. A row is `{ airflowCfm, ewbF, edbF, odbF, totalBtuh, sensibleBtuh, compressorKw? }` (entering wet bulb, entering dry bulb, outdoor temperature). Every combination of the values listed is required: a missing or impossible cell is refused, never filled in. A net table needs `indoorFanW`, the fan heat it has deducted. `subcooling` and `hotGasReheat` are `{ rows }` published for the unit's reheat coil, evaporator and reheat together; their sensible may be zero or negative, and each placed unit then takes a `dehumidification_setpoint_rh_pct` value (room humidity that calls for them; no default). `mechanical.selectUnit` reads the tables; `thermal.compileEpJson` runs the coil from them as `Coil:Cooling:DX` and gives the fit's error against every published row in `summary.hvacTopology.equipment[].coolingTable`, with `limits`: what the simulation leaves out. Type in the submitted unit's own numbers.",
    signature: "coolingCapacityTables(spec: CoolingCapacityTableSpec): PartBuilder",
    example: kitExampleSource("rtu-real-performance"),
    topics: ["capacity table", "expanded performance data", "expanded ratings", "submittal", "product data", "RTU", "cooling capacity", "sensible capacity", "entering wet bulb", "two-stage", "hot gas reheat", "HGRH", "subcooling", "dehumidification", "net capacity", "gross capacity", "EnergyPlus", "Coil:Cooling:DX", "performance curve"],
  },
  {
    name: "PartBuilder.energyCodeData",
    summary: "Puts a unit's options, fans, dampers and controls on its type for `mechanical.energyCodeCheck` and the check rule `energy-code-option-missing`: equipment class, IEER, COP at 17 °F, zones served, economizer with its high limit, relief and fault detection, demand control ventilation, energy recovery ratio, damper type and leakage, fan motor and brake horsepower, fan volume control and low speed, automatic start, setback, strip heat lockout, and `exceptions` claimed, as the project's code lists them. Capacity, airflows, heating type, SEER2, EER, HSPF2 and COP47 come from `hvacRatings`. The economizer and its high limits can be in both, with the same answer. A high limit on the outdoor air damper section wins over the unit's own. Give only what the submittal states: a value left out is reported as not stated. Fan horsepower is the total of every fan in the system. `energyRecoveryRatioPct: 0` or `exhaustAirCfm: 0` says the unit has none.",
    signature: "energyCodeData(data: EnergyCodeData): PartBuilder",
    example: kitExampleSource("hvac-energy-code-check"),
    topics: ["energy code", "product data", "submittal", "economizer", "high limit", "relief", "demand control ventilation", "DCV", "energy recovery", "ERV", "IEER", "damper leakage", "fan horsepower", "brake horsepower", "optimum start", "setback", "equipment class", "IECC", "C403", "exception"],
  },
  {
    name: "PartBuilder.airPressureDrop",
    summary: "Put a part's air pressure drop on its type, for the duct pressure report: `{ inWc, atCfm? }` (inches of water at the airflow it is rated at; leave `atCfm` out when the drop is already at the design airflow) or `{ lossCoefficient }` (C on the velocity pressure at the part's fan-side duct connector). Declares the type parameters `pressure_drop` (in. w.g.), `pressure_drop_airflow` (CFM) or `loss_coefficient`. Use it on a damper, sound attenuator, filter, coil or modeled fitting the air passes through, and on the diffuser, grille, register or louver a path ends on. `mechanical.airBalance(ctx, { system })` and the air schematic's required ESP then count it on every placement: the drop scaled by (airflow / rated airflow)², or C x velocity pressure. The value is the manufacturer's published figure or the engineer's own; nothing is built in. One placement can carry its own value with `mechanical.setPressureDrop`.",
    signature: "airPressureDrop(spec: AirPressureDrop): PartBuilder",
    example: kitExampleSource("duct-pressure-part-losses"),
    topics: ["pressure drop", "air pressure drop", "static pressure", "fan esp", "damper", "sound attenuator", "silencer", "filter", "coil", "diffuser", "grille", "louver", "loss coefficient", "type parameter", "pressure_drop", "manufacturer data"],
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
    name: "building.setSprinklered",
    summary: "Record the model sprinklered flag and evidence together. Set reads.kinds to include determination. Cite the source, author and reason. Tested requires a test certificate reference as source and recordLocations. To supersede a decision pass its current id as replaceId.",
    signature: "setSprinklered(ctx: ScriptContext, spec: SprinkleredSpec, replaceId?: string): string",
    example: kitExampleSource("sprinklered-evidence"),
    topics: ["sprinklered", "fire protection", "record sprinkler evidence", "sprinkler designation"],
  },
  {
    name: "checks.sprinklered",
    summary: "Read the model sprinklered decision and inherit its evidence state on dependent code notes. Include determination in reads.kinds. Missing, conflicting or incomplete evidence prints a warning. A recorded stage is a project assertion and does not verify compliance. Regenerate printed notes after a change.",
    signature: "sprinklered(ctx: ScriptContext, notes?: readonly string[]): SprinkleredReport",
    example: kitExampleSource("sprinklered-evidence"),
    topics: ["sprinklered", "sprinkler evidence", "code note", "sprinkler state", "test certificate", "life safety"],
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
    example: kitExampleSource("raise-walls-to-slab"),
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
    name: "building.moveMembers",
    summary:
      "Move whole beams, columns and footings by a plan delta (`by`), as dragging them in the editor does: a beam's two ends go together, so length and direction stay, and levels, heights, section, material and values stay. Footings anchored to a moved column follow it; beams and unanchored footings that only meet it stay unless named. A locked element refuses the whole move. One `move_elements`, one undo step.",
    signature: "moveMembers(ctx: ScriptContext, ids: string | readonly string[], delta: PlanPoint): void",
    example: layout(`    const level = building.level(ctx, { name: "Level 1", elevation: units.ft(0) });
    const at = (x: number, y: number) => ({ x: units.ft(x), y: units.ft(y) });
    const column = building.column(ctx, { level, at: at(0, 0), width: units.in(16), depth: units.in(16), height: units.ft(12) });
    const beam = building.beam(ctx, { level, from: at(0, 0), to: at(20, 0), width: units.in(8), depth: units.in(18) });
    building.moveMembers(ctx, [column, beam], at(0, 10));`, '{ levels: true, kinds: ["beam", "column", "component"] }'),
    topics: ["beam", "column", "footing", "move beam", "move column", "move footing", "move members", "relocate frame", "translate beam", "move_elements", "brace"],
    searchPhrases: ["move a whole beam", "move a column", "relocate a structural frame", "shift beams and columns"],
  },
  {
    name: "building.copyMembers",
    summary:
      "Copy beams, columns, footings and placed parts by a plan delta, as Copy and Paste do; returns the new ids in order. Copies keep level, heights, section, material and values, and start unlocked with no mark and no IFC identity; references and anchors join copies of what was copied together and are dropped otherwise. One `copy_elements`, one undo step.",
    signature: "copyMembers(ctx: ScriptContext, ids: string | readonly string[], delta: PlanPoint): string[]",
    example: layout(`    const level = building.level(ctx, { name: "Level 1", elevation: units.ft(0) });
    const at = (x: number, y: number) => ({ x: units.ft(x), y: units.ft(y) });
    const column = building.column(ctx, { level, at: at(0, 0), width: units.in(16), depth: units.in(16), height: units.ft(12) });
    const beam = building.beam(ctx, { level, from: at(0, 0), to: at(20, 0), width: units.in(8), depth: units.in(18) });
    // A second bay line 24 ft north.
    building.copyMembers(ctx, [column, beam], at(0, 24));`, '{ levels: true, kinds: ["beam", "column", "component"] }'),
    topics: ["beam", "column", "footing", "copy beam", "copy column", "copy members", "duplicate frame", "paste", "copy_elements", "repeat bay"],
    searchPhrases: ["copy a beam", "duplicate columns", "repeat a structural bay", "copy and paste a frame"],
  },
  {
    name: "building.moveBeamEnd",
    summary:
      "Stretch or shorten one end of an existing straight beam in plan: the same change as dragging its end grip. The other end, section, material, roll and both end heights stay. Snapping to a column or beam is only a choice of `to`; no connection or support is recorded. Refused in words: an id that is not a beam, a curved beam, an end moved onto the other end. One `set_element_placement`, one undo step. Read the beams (`reads.kinds: [\"beam\"]`) and levels.",
    signature: 'moveBeamEnd(ctx: ScriptContext, beamId: string, end: "start" | "end", to: PlanPoint): void',
    example: layout(`    const level = building.level(ctx, { name: "Level 1", elevation: units.ft(0) });
    const at = (x: number, y: number) => ({ x: units.ft(x), y: units.ft(y) });
    building.column(ctx, { level, at: at(30, 0), width: units.in(16), depth: units.in(16), height: units.ft(12) });
    const beam = building.beam(ctx, { level, from: at(0, 0), to: at(20, 0), width: units.in(8), depth: units.in(18) });
    // Stretch the far end 10 ft, to the column's centre; the start stays put.
    building.moveBeamEnd(ctx, beam, "end", at(30, 0));`, '{ levels: true, kinds: ["beam", "column"] }'),
    topics: ["beam", "beam end", "stretch beam", "shorten beam", "extend beam", "move beam end", "beam grip", "set_element_placement", "column"],
    searchPhrases: ["extend a beam to a column", "stretch a beam end", "shorten a beam", "move one end of a beam"],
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
    example: kitExampleSource("campus-footprint-handoff"),
    topics: ["campus", "building identity", "footprint", "synthetic handoff"],
  },
  {
    name: "building.scaffoldCampus",
    summary: "Review rectangular footprint slabs on separately named native levels in a synthetic target. Use target model ID and revision to stage. Include all slabs and levels and the generated campus-<buildingId>-l1 and campus-<buildingId>-slab IDs in reads. Repeating exact input keeps the live records unchanged.",
    signature: "scaffoldCampus(ctx: ScriptContext, input: CampusScaffold): CampusScaffoldResult",
    example: kitExampleSource("campus-footprint-handoff"),
    topics: ["campus", "building identity", "footprint", "stable generation"],
  },
  {
    name: "building.readCampusDisciplineHandoff",
    summary: "Read named architecture, structure, equipment, zone and route plan anchors by native building footprint and level. Keeps outside or incomplete scope explicit. A matched thermal zone is not a simulation input.",
    signature: "readCampusDisciplineHandoff(ctx: ScriptContext, input: CampusDisciplineHandoff): CampusDisciplineHandoffResult",
    example: kitExampleSource("campus-discipline-handoff"),
    topics: ["campus", "building identity", "zone handoff", "systems", "thermal basis"],
  },
  {
    name: "building.levelAreaCoverage",
    summary: "Review selected saved native levels, slabs and spaces. Unions same-level rectangular floor pieces after their own openings, reports room cover and overlaps, and distinguishes stacked area from shared plan projection. Requires readable native level datums.",
    signature: "levelAreaCoverage(ctx: ScriptContext, input: SavedLevelCoverageSpec): SavedLevelCoverage",
    example: kitExampleSource("level-area-coverage"),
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
    summary: "A flat, single-slope shed, two-slope gable, or four-slope hip roof (`architecture.roof`) returns its id. Flat and shed roofs accept `holes`, one ring of plan points per opening. Read the net plan area with `building.planArea`. Recreate the roof to change form, slope or base offset. Roof materials include `architecture.clay_barrel_tile` (half-round clay courses in 3D, running along plan y; set `material.uv_rotation_deg` 90 for a roof sloping east-west), `architecture.asphalt_shingle` and `architecture.standing_seam_metal`; a ridge cap is a `building.sweep` with a `\"half_round\"` section.",
    signature: "roof(ctx: ScriptContext, spec: Omit<ChainSpec, \"closed\" | \"topLevel\" | \"topOffset\" | \"top\" | \"base\"> & { readonly holes?: readonly (readonly PlanPoint[])[]; readonly form?: \"flat\" | \"shed\" | \"gable\" | \"hip\"; readonly slopeRise?: number; readonly slopeDirectionDeg?: number; readonly baseOffset?: Measure }): string",
    example: layout(`    building.roof(ctx, { level: "L2", form: "gable", slopeRise: 0.5, slopeDirectionDeg: 90, points: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(30), y: units.ft(0) }, { x: units.ft(30), y: units.ft(20) }, { x: units.ft(0), y: units.ft(20) }], thickness: units.in(8), material: "architecture.asphalt_shingle" });`),
    topics: ["roof", "roof openings", "gable", "hip", "shed", "slope", "metal roof", "tile roof", "barrel tile", "clay tile", "mission tile", "spanish tile", "architecture", "material"],
  },
  {
    name: "building.rafterInsulation",
    summary: "Place insulation between two straight parallel beams, flush with their undersides. Read levels, beams and element types for the overlap check. Give each plumb cut as two plan points on the inner rafter faces, a registered material and thickness perpendicular to the roof. Supply a zero-based facetIndex for a roof with multiple faces. The field keeps its footprint if the framing moves. Returns the field id.",
    signature: "rafterInsulation(ctx: ScriptContext, spec: { readonly id?: string; readonly roof: string; readonly facetIndex?: number; readonly rafters: readonly [string, string]; readonly startEdge: readonly [PlanPoint, PlanPoint]; readonly endEdge: readonly [PlanPoint, PlanPoint]; readonly material: string; readonly thickness: Measure }): string",
    example: kitExampleSource("rafter-insulation"),
    topics: ["rafter insulation", "insulate a rafter bay", "insulation between rafters", "roof insulation", "parallel rafters", "batt insulation", "insulation thickness"],
  },
  {
    name: "building.setRafterInsulationThickness",
    summary: "Change the thickness of one rafter insulation field perpendicular to its roof plane. The underside stays in place. Use building.setMaterial to change the material.",
    signature: "setRafterInsulationThickness(ctx: ScriptContext, elementId: string, thickness: Measure): void",
    example: kitExampleSource("rafter-insulation"),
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
    example: kitExampleSource("stair-arrival"),
    topics: ["stairs", "upper landing", "arrivalSlabId", "junctions", "floor opening"],
  },
  {
    name: "building.railing",
    summary: "A guardrail or handrail (`architecture.railing` → `IfcRailing`) along a straight run or multi-segment polyline (`glass`, `picket`, `cable`, `horizontal_bar`, or `solid`, default 42\" IBC commercial height); returns its id. A fence round a deck or an opening is one railing: pass its corners as `points` with `closed: true` (or repeat the first point last) for one continuous loop with one post at every corner, not one railing per side. `points` takes up to 512 corners: a guard along a curved balcony or a rail round a round basin, drawn as many short sides, stays one railing with no joints, so never split it. `set_element_placement` moves a railing on its own level; one drawn through several points moves as a whole: give a start and end as far apart as its ends (a closed loop's are its first corner and its last different one). `bim_query_elements` with `kinds: [\"architecture.railing\"]` reads them back without a script: mark, level, length, height, style and posts.",
    signature: "railing(ctx: ScriptContext, spec: { readonly level: string; readonly from?: PlanPoint; readonly to?: PlanPoint; readonly points?: readonly PlanPoint[]; readonly closed?: boolean; readonly height?: Measure; readonly style?: 'glass' | 'picket' | 'cable' | 'horizontal_bar' | 'solid'; readonly postSpacing?: Measure; readonly balusterSpacing?: Measure; readonly handrail?: boolean; readonly baseOffset?: Measure; readonly material?: string; readonly id?: string }): string",
    example: layout(`    building.railing(ctx, { level: "L2", style: "glass", height: units.in(42), points: [{ x: units.ft(26.7), y: units.ft(27.4) }, { x: units.ft(26.7), y: units.ft(15.2) }, { x: units.ft(33.5), y: units.ft(15.2) }] });
    // A fence all the way round a 16 x 12 ft deck: one railing, a post at every corner.
    building.railing(ctx, { level: "L2", style: "picket", closed: true, points: [{ x: units.ft(40), y: units.ft(0) }, { x: units.ft(56), y: units.ft(0) }, { x: units.ft(56), y: units.ft(12) }, { x: units.ft(40), y: units.ft(12) }] });`),
    topics: ["railing", "guardrail", "handrail", "balcony", "stairwell", "architecture", "safety", "closed loop", "closed railing", "fence", "deck railing", "railing around deck", "perimeter railing", "loop", "curved railing", "curved balcony", "round balcony", "fountain", "many points"],
  },
  {
    name: "building.sweep",
    summary: "A profile swept along a plan path (`architecture.sweep` → `IfcCovering` MOLDING): a cornice or band course round a building, a sill, a drip, a ridge cap; returns its id. `section` is one closed outline, `x` out from the path and `y` up from it (`building.trimProfile` makes the usual ones). `side` says where `x` points: `\"left\"` of travel (default) or `\"right\"`, or for a closed loop `\"outside\"` / `\"inside\"` of it. `base` is the path's height above the level. Every corner is mitred plumb; `closed: true` (or the first point repeated last) runs round with no ends, so a cornice round a building is one sweep. A path takes up to 512 points: a cornice round a ring of 20 to 60 corners, or a band course along a curved facade, stays one sweep with no joints, so never split it. 3D, sections, clash checks (each convex part of the section, leg by leg) and IFC export read the same body; `material` (a registered id) is what it is made of. A section takes up to 128 corners, so a round bead, torus or column cap drawn with 96 to 128 corners is one section (example `column-cap-torus`; a model server older than `elements:create_long_values` takes about 30 to 40 and is refused in words). Schedules read `length`, `section_width` and `section_height`; `bim_query_elements` with `kinds: [\"architecture.sweep\"]` reads the same, with each sweep's mark and corners, without a script. The path, section and base are read when it is made: draw it again to change them. Refused in words: a section that crosses itself, a turn sharper than 150°, a leg too short for the section to turn its corners.",
    signature: "sweep(ctx: ScriptContext, spec: { readonly level: string; readonly points: readonly PlanPoint[]; readonly closed?: boolean; readonly section: readonly PlanPoint[]; readonly side?: 'left' | 'right' | 'outside' | 'inside'; readonly base?: Measure; readonly material?: string; readonly mark?: string; readonly id?: string }): string",
    example: kitExampleSource("mediterranean-facade"),
    topics: ["sweep", "profile sweep", "wall sweep", "extrude along path", "cornice", "band course", "string course", "belt course", "sill", "drip", "moulding", "molding", "trim", "facade trim", "ridge cap", "parapet coping", "mediterranean", "IfcCovering", "curved facade", "long path", "polygon ring", "round section", "torus", "bead", "column cap", "astragal"],
  },
  {
    name: "building.sweepAlongWall",
    summary: "`building.sweep` along one face of a straight wall, from its start to its end: a band course, sill line or cornice on one facade; returns its id. `side` is the face: `\"left\"` / `\"right\"` of the wall's start → end, or `\"exterior\"` (the face its `material.exterior_side` value names; refused when it names none). `height` is the path's height above the wall's base; absent, the wall's top. `extend` runs it past both ends (to the outside corners of an 8 in. wall, `units.in(4)`). The sweep doesn't follow the wall when the wall moves later.",
    signature: "sweepAlongWall(ctx: ScriptContext, wallId: string, spec: { readonly section: readonly PlanPoint[]; readonly side: 'left' | 'right' | 'exterior'; readonly height?: Measure; readonly extend?: Measure; readonly material?: string; readonly mark?: string; readonly id?: string }): string",
    example: kitExampleSource("mediterranean-facade"),
    topics: ["sweep", "wall sweep", "sweep along wall", "band course", "string course", "sill course", "cornice", "trim", "facade"],
  },
  {
    name: "building.trimProfile",
    summary: "A section for `building.sweep` / `building.sweepAlongWall`, as plan points (`x` out, `y` up): `\"cornice\"` (a cove and corona hanging below its line, 12 x 12 in.), `\"band\"` (a band course with a weathered top, 4 x 10 in.), `\"sill\"` (sloped, 3 x 3 in.) or `\"half_round\"` (a ridge cap or roll centred on its line, 5 in. radius). `projection` and `height` resize it. Any other closed outline works as a section too.",
    signature: "trimProfile(shape: 'cornice' | 'band' | 'sill' | 'half_round', spec?: { readonly projection?: Measure; readonly height?: Measure }): PlanPoint[]",
    example: layout(`    const section = building.trimProfile("cornice", { projection: units.in(10), height: units.in(12) });
    building.sweep(ctx, { level: "L1", closed: true, side: "outside", base: units.ft(10), section, material: "architecture.plaster_warm",
      points: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(24), y: units.ft(0) }, { x: units.ft(24), y: units.ft(16) }, { x: units.ft(0), y: units.ft(16) }] });`),
    topics: ["trim profile", "profile", "section", "cornice profile", "moulding profile", "band", "sill", "half round", "ridge cap"],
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
    summary: "A structural or architectural column at a plan point with fixed `height` or level-tied `topLevel`/`topOffset`, optional `baseOffset`, `rotationDeg`, AISC wide-flange or precast concrete `section` (`PC18X18`, `PC24X24`, `PC24X36`: sized and classed `struct.column_precast`), `grade`, and `mark`, or its own plan section `outline` (one outer ring with optional `sectionHole`, in its turned axes around `at`; sets its width and depth); returns its id. An unknown section is refused with the families available; a wide flange the catalogue lacks takes its own published dimensions as `section` (see `building.setSection`). Re-section it later with `building.setSection`.",
    signature: "column(ctx: ScriptContext, spec: { readonly level: string; readonly at: PlanPoint; readonly width?: Measure; readonly depth?: Measure; readonly height?: Measure; readonly topLevel?: string; readonly topOffset?: Measure; readonly baseOffset?: Measure; readonly rotationDeg?: number; readonly typeId?: string; readonly classId?: string; readonly section?: string | WideFlangeSpec; readonly grade?: string; readonly mark?: string; readonly columnMaterial?: string; readonly material?: string; readonly outline?: readonly PlanPoint[]; readonly sectionHole?: readonly PlanPoint[]; readonly values?: Readonly<Record<string, number | string | boolean>>; readonly id?: string }): string",
    example: layout(`    building.column(ctx, { level: "L1", at: { x: units.ft(16), y: units.ft(12) }, topLevel: "L2", topOffset: units.in(-8), section: "W8X31", grade: "A992", mark: "C1A" });`),
    topics: ["column", "structure", "architecture", "height", "top level", "top offset", "steel", "precast column", "PC24X24", "concrete column", "section outline", "own section", "custom section", "section not in catalogue", "H column", "IFC section"],
  },
  {
    name: "building.hollowRectangle",
    summary: "Builds the outer outline and sectionHole for a sharp-cornered tube. Spread both into building.beam or building.column. Beam sections start at the top and columns center on the placement point. Use outside width, depth and the modeled wall. Real corner radii and design thickness depend on the product. Sections cut and clash as rings, measure by net area, and export with the void. The wall must leave a void.",
    signature: "hollowRectangle(ctx: ScriptContext, spec: { readonly for: \"beam\" | \"column\"; readonly width: Measure; readonly depth: Measure; readonly wall: Measure }): { readonly outline: readonly PlanPoint[]; readonly sectionHole: readonly PlanPoint[] }",
    example: kitExampleSource("hss-tube-members"),
    topics: ["hollow", "tube", "HSS", "hollow structural section", "square tube", "rectangular tube", "box section", "hole", "void", "wall thickness", "section outline", "steel tube", "tube column", "tube beam", "net area", "building.beam", "building.column"],
  },
  {
    name: "building.columnHeadContact",
    summary: "Save a geometry check across the full head of a vertical column or post under a named beam, roof (including a rafter modeled as a sloping roof) or flat slab. Use a straight, centered beam without roll. It can slope. The optional vertical clearance defaults to zero. Read both members, their levels and types, and struct.column_head_contact. Run checks.clashReport with junctions for gap, overlap, incomplete coverage or unavailable geometry. Unsupported placements and self-crossing outlines are reported as unverifiable. Does not size, cut, move or certify the members. See the column-head-contact example. Members that never stand together in the modeled phases cannot establish contact.",
    signature: "columnHeadContact(ctx: ScriptContext, spec: { readonly columnId: string; readonly targetId: string; readonly clearance?: Measure; readonly id?: string }): string",
    example: kitExampleSource("column-head-contact"),
    topics: ["column head", "post to rafter", "timber joint", "column to beam", "post contact", "sloped beam", "column head clearance", "roof contact", "column to slab", "junctions", "gap", "overlap"],
  },
  {
    name: "building.beam",
    summary: "A structural beam from `from` to `to` (top aligned to `level` + optional `baseOffset`) with rectangular `width`/`depth`, an AISC wide-flange `section` (`W8X10`, `W16X26`), or a precast concrete `section`: double tees `10DT24` `10DT26` `12DT30` `12DT34` `15DT34` (pretopped, 4 in. flange) and their field-topped forms `12DT34+3` / `+2` (a 2 in. flange for a 3 in. or 2 in. site topping, drawn as its own floor); a double tee's `width` is its flange width, cut down or cast wider with the stems where they are (refused when it would miss its stems or overhang more than the space between them); inverted tees `IT24/20`…`IT42/24` and L-beams `L24/20`…`L42/24` (depth/web, 6 × 12 in. ledges; an L-beam's ledge is on its left looking from `from`), rectangular beams `RB24/16`…`RB36/24` and spandrels `SP60/8`…`SP84/8`. A precast beam (`struct.beam_precast`) draws its real cross-section in 3D, sections and plan (tee stems dashed), and `cost.takeoff` reports `qto.volume` from the true section area × plan length. An unknown section is refused with the families available; a wide flange the catalogue lacks takes its own published dimensions as `section` (see `building.setSection`). Also `grade`, `elasticModulus` (E), `camber`, and `mark`; returns its id. A sloped beam takes `startOffset` and `endOffset` for its top elevations above the level. Before roll, ends stay plumb and depth vertical up to 45°. For a plain rectangle, set `rollDeg` with `set_element_placement` to rotate about the placement line (positive by the right-hand rule from start to end). See the beam-roll example for 3D, sections and clashes. Reported length follows the slope. A precast beam takes `blockouts`: rectangular cuts down through its section from one side (a double tee's flange blocked out round a column at a tee joint); see `building.setBeamBlockouts`. Its own section (an angle on its heel, a lintel, an I from a file): `outline`, one outer ring with optional `sectionHole` across its line (x to its left looking from `from` to `to`, y up, its top placed on the line); it sets the width and depth, and the beam is drawn, cut, measured and exported as that outline (see the steel-section-outline example).",
    signature: "beam(ctx: ScriptContext, spec: { readonly level: string; readonly from: PlanPoint; readonly to: PlanPoint; readonly width?: Measure; readonly depth?: Measure; readonly section?: string | WideFlangeSpec; readonly grade?: string; readonly elasticModulus?: Measure; readonly camber?: Measure; readonly mark?: string; readonly baseOffset?: Measure; readonly startOffset?: Measure; readonly endOffset?: Measure; readonly blockouts?: readonly BeamBlockout[]; readonly typeId?: string; readonly classId?: string; readonly material?: string; readonly outline?: readonly PlanPoint[]; readonly sectionHole?: readonly PlanPoint[]; readonly label?: string; readonly values?: Readonly<Record<string, number | string | boolean>>; readonly id?: string }): string",
    example: layout(`    building.beam(ctx, { level: "L2", from: { x: units.ft(0), y: units.ft(14) }, to: { x: units.ft(18), y: units.ft(14) }, section: "W16X26", grade: "A992", elasticModulus: units.of("stress", 29000, "ksi"), mark: "B1" });\n    building.beam(ctx, { level: "L2", from: { x: units.ft(0), y: units.ft(0) }, to: { x: units.ft(5), y: units.ft(0) }, section: "W8X10", grade: "A992", mark: "T1" });\n    // A sloped precast double tee on a 5% ramp: 59.5 ft long, its top rising 2.975 ft from start to end.\n    building.beam(ctx, { level: "L1", from: { x: units.ft(0), y: units.ft(30) }, to: { x: units.ft(59.5), y: units.ft(30) }, section: "12DT30", startOffset: units.ft(0), endOffset: units.ft(2.975), mark: "DT-R1" });`),
    topics: ["beam", "W8X10", "framing", "steel", "concrete", "wide flange", "structure", "width", "depth", "deflection", "elastic modulus", "precast", "prestressed", "double tee", "12DT30", "field-topped", "12DT34+3", "flange width", "narrow tee", "inverted tee", "IT girder", "ledger beam", "L-beam", "spandrel", "parking garage", "section profile", "sloped beam", "ramp", "parking ramp", "start offset", "end offset", "blockout", "section outline", "own section", "custom section", "section not in catalogue", "angle", "lintel", "off-centre section", "IFC section"],
  },
  {
    name: "building.annotateBeam",
    summary: "Enters what a steel beam's compact framing-plan key prints, as values on the beam: `reactionStart` / `reactionEnd` in kips (at the physical start and end of the beam; entered, never calculated), `studs` (a count, printed `24 ST`), `gradeNote` (typed, e.g. `65 KSI`), `startConnection` / `endConnection` (`\"moment\"` draws a filled triangle at that end only; `\"shear\"` none), `reactionSource` (kept, not printed) and `tosReference` (the id of a reference top of steel to measure from). `null` clears a value. A value not entered prints nothing; a camber of 0 stays stored and prints nothing.",
    signature: "annotateBeam(ctx: ScriptContext, beamIds: string | readonly string[], spec: BeamAnnotationSpec): void",
    example: layout(`    const beam = building.beam(ctx, { level: "L1", from: { x: units.ft(0), y: units.ft(0) }, to: { x: units.ft(30), y: units.ft(0) }, section: "W18X35", camber: units.in(0.75), mark: "G-1" });\n    building.annotateBeam(ctx, beam, { reactionStart: 15, reactionEnd: 12.5, studs: 24, gradeNote: "65 KSI", startConnection: "moment" });`, "{ levels: true }"),
    topics: ["annotate beam", "beam reaction", "reaction", "stud count", "studs", "grade note", "moment connection", "moment triangle", "shear connection", "compact beam key", "struct.reaction_start", "struct.stud_count", "struct.connection_start", "structure"],
  },
  {
    name: "building.annotateColumn",
    summary: "Enters what a steel column's compact annotation prints: `basePlate` (a mark such as `BP1`), `basePlateSize` (typed, e.g. `PL 14\"X14\"X1\"`), `note` (a foundation note under the top of footing), `gradeNote` (typed, printed after the section) and `footing` (the id of the footing it stands on, needed only when the column is over none or two). Footing mark, size and top elevation are read from the footing itself, never copied. `null` clears a value.",
    signature: "annotateColumn(ctx: ScriptContext, columnIds: string | readonly string[], spec: ColumnAnnotationSpec): void",
    example: layout(`    const col = building.column(ctx, { level: "L1", at: { x: units.ft(0), y: units.ft(0) }, section: "W8X31", mark: "C-1" });\n    building.annotateColumn(ctx, col, { basePlate: "BP1", basePlateSize: 'PL 14"X14"X1"' });`, "{ levels: true }"),
    topics: ["annotate column", "column annotation", "base plate", "foundation annotation", "footing annotation", "anchor", "grade note", "struct.base_plate", "struct.footing", "structure"],
  },
  {
    name: "building.stemWall",
    summary: "A concrete stem wall along one continuous footing; returns its id. The base sits at the footing's top and follows it (`associative: false` fixes it where it is, with the footing recorded). `thickness` is yours and may be narrower than the footing, never wider. `height`, or `topElevation`, is required: nothing is assumed. `align` is `center` (default), `left` or `right` (that face flush with the footing's edge, looking along the wall); `offset` instead places the centerline any distance from the footing's centerline (positive to the left of the footing's direction, negative to the right, e.g. units.in(2)) as long as the whole wall stays over the footing. `from`/`to` cover part of the footing. `mark`, `fc` (a stress such as units.of(\"stress\", 4000, \"psi\")) and `reinforcementNotes` are the engineer's, stored as given; none is invented. The footing is read, never moved or resized. A footing that is not a clear straight rectangle is refused in words.",
    signature: "stemWall(ctx: ScriptContext, spec: StemWallSpec): string",
    example: layout(`    const south = building.footing(ctx, { id: "cf-s", level: "L1", at: { x: units.ft(12), y: units.ft(0) }, width: units.ft(26), depth: units.in(24), thickness: units.in(12), baseOffset: units.in(-8), classId: "struct.footing", mark: "CF1" });\n    building.stemWall(ctx, { id: "sw1", footing: south, thickness: units.in(10), height: units.ft(3), mark: "SW1" });`),
    topics: ["stem wall", "concrete wall", "wall footing", "continuous footing", "footing top", "foundation wall", "struct.stem_wall", "structure"],
  },
  {
    name: "building.stemWallRun",
    summary: "Stem walls around several continuous footings in order, one wall per footing; returns their ids. Neighbouring walls meet at the intersection of their centerlines, so corners join and concrete is counted once. `closed: true` joins the last footing back to the first. Same `thickness`, `height`, `mark`, `fc`, `reinforcementNotes`, `associative` and `align` as building.stemWall.",
    signature: "stemWallRun(ctx: ScriptContext, spec: StemWallRunSpec): readonly string[]",
    example: layout(`    const south = building.footing(ctx, { id: "cf-s", level: "L1", at: { x: units.ft(12), y: units.ft(0) }, width: units.ft(26), depth: units.in(24), thickness: units.in(12), baseOffset: units.in(-8), classId: "struct.footing", mark: "CF1" });\n    const east = building.footing(ctx, { id: "cf-e", level: "L1", at: { x: units.ft(24), y: units.ft(8) }, width: units.ft(18), depth: units.in(24), thickness: units.in(12), rotationDeg: 90, baseOffset: units.in(-8), classId: "struct.footing", mark: "CF2" });\n    building.buttFooting(ctx, { strip: east, to: [south] });\n    building.stemWallRun(ctx, { id: "sw", footings: [south, east], thickness: units.in(10), height: units.ft(3) });`, `{ levels: true, kinds: ["component"] }`),
    topics: ["stem wall run", "perimeter wall", "corner", "continuous footing", "concrete wall", "struct.stem_wall", "structure"],
  },
  {
    name: "building.structuralWall",
    summary: "A structural concrete wall (class `struct.wall`; `kind: \"stem\"` makes it a stem wall) not tied to a footing. It is `building.wall` with the structural class, concrete material and the engineer's `mark`, `fc` and `reinforcementNotes`. `building.wall` itself also takes `classId`. Returns the wall's id.",
    signature: "structuralWall(ctx: ScriptContext, spec: StructuralWallSpec): string",
    example: layout(`    building.structuralWall(ctx, { id: "w1", level: "L1", from: { x: units.ft(0), y: units.ft(0) }, to: { x: units.ft(20), y: units.ft(0) }, thickness: units.in(12), height: units.ft(10), mark: "W1" });`),
    topics: ["structural wall", "concrete wall", "shear wall", "struct.wall", "IfcWall", "structure"],
  },
  {
    name: "building.alignWall",
    summary: "Moves an existing structural wall across its footing: `align` center, left or right (that face flush with the footing's edge), or `offset`, any distance from the footing's centerline (positive to the left of the footing's direction, negative to the right) that keeps the whole wall over the footing. Refused in words if it would overhang. The wall's length along the footing and its base are kept; the footing is never moved. Neighbouring walls are not moved, so a corner moved this way stops being one shared point. Returns the wall's support status.",
    signature: "alignWall(ctx: ScriptContext, spec: AlignWallSpec): SupportStatus",
    example: layout(`    const south = building.footing(ctx, { id: "cf-s", level: "L1", at: { x: units.ft(12), y: units.ft(0) }, width: units.ft(26), depth: units.in(24), thickness: units.in(12), baseOffset: units.in(-8), classId: "struct.footing", mark: "CF1" });\n    const wall = building.stemWall(ctx, { id: "sw1", footing: south, thickness: units.in(10), height: units.ft(3) });\n    building.alignWall(ctx, { wall, offset: units.in(-3) });`),
    topics: ["align wall", "offset wall", "off-center", "off center", "eccentric", "stem wall", "footing", "structure"],
  },
  {
    name: "building.setWallSupport",
    summary: "Stands an existing wall on a footing, or frees it. `footing` is the footing's id, or `null` to free the wall: it stays exactly where it is and records no footing. `associative` (default true) sets the base to the footing's top and keeps following it; `false` keeps the wall's elevation and only records the footing. Refuses in words when the footing is not a clear straight rectangle. Never moves or resizes the footing. Returns the wall's status.",
    signature: "setWallSupport(ctx: ScriptContext, spec: SetWallSupportSpec): SupportStatus",
    example: layout(`    const south = building.footing(ctx, { id: "cf-s", level: "L1", at: { x: units.ft(12), y: units.ft(0) }, width: units.ft(26), depth: units.in(24), thickness: units.in(12), baseOffset: units.in(-8), classId: "struct.footing", mark: "CF1" });\n    const wall = building.structuralWall(ctx, { id: "w", level: "L1", from: { x: units.ft(0), y: units.ft(0) }, to: { x: units.ft(24), y: units.ft(0) }, thickness: units.in(10), height: units.ft(3), kind: "stem" });\n    building.setWallSupport(ctx, { wall, footing: south });`),
    topics: ["wall support", "footing", "associate", "disassociate", "fixed", "associative", "stem wall", "structure"],
  },
  {
    name: "building.wallSupport",
    summary: "Reads where a structural wall stands: `state` is one of unlinked, ok, moved (a fixed wall whose footing top is no longer at its base), stale, off_footing, broken (the footing is no longer in the model) or incompatible, with `footingId`, `mode` and a plain-words `message`. A broken or moved wall is reported and left where it is, never silently moved.",
    signature: "wallSupport(ctx: ScriptContext, wallId: string): SupportStatus",
    example: layout(`    const south = building.footing(ctx, { id: "cf-s", level: "L1", at: { x: units.ft(12), y: units.ft(0) }, width: units.ft(26), depth: units.in(24), thickness: units.in(12), baseOffset: units.in(-8), classId: "struct.footing", mark: "CF1" });\n    const wall = building.stemWall(ctx, { id: "sw1", footing: south, thickness: units.in(10), height: units.ft(3) });\n    ctx.report("Support", { state: building.wallSupport(ctx, wall).state });`),
    topics: ["wall support", "footing", "broken relationship", "moved", "stem wall", "structure"],
  },
  {
    name: "documents.gridHeads",
    summary: "Controls how a plan prints its grid heads (the bubbles). New plans jog overlapping bubbles automatically. Older plans keep their original layout until you set `auto: true`. Only the drawing changes: the grid lines, names, ids and dimensions never move, and the same model and view always print the same jogs. `place` puts a head where you want it (the grid's id or name, the `end` of the grid line, and `offset`, the signed paper length from the line in paper millimetres, within 60); a placed head is never moved by the automatic layout. `clear` restores paired `setView` offsets if present, otherwise the view layout (grid names, or \"all\"). `auto: false` disables automatic jogging without clearing manual placements. Offsets are paper millimetres, so they hold when the plan's scale changes. Only this view changes.",
    signature: "gridHeads(ctx: ScriptContext, viewId: string, spec: GridHeadsSpec): void",
    example: layout(`${PLAN}\n    building.grid(ctx, { level: "L1", label: "J", from: { x: units.ft(0), y: units.ft(-6) }, to: { x: units.ft(0), y: units.ft(26) } });\n    building.grid(ctx, { level: "L1", label: "K", from: { x: units.ft(1), y: units.ft(-6) }, to: { x: units.ft(1), y: units.ft(26) } });\n    documents.gridHeads(ctx, plan, { place: [{ grid: "K", end: "start", offset: units.mm(-12) }] });`, '{ levels: true, kinds: ["grid", "view"] }'),
    topics: ["grid", "grid head", "grid bubble", "jog", "jogged grid", "overlapping bubbles", "grid labels", "plan annotation", "view properties", "drafting", "structure"],
  },
  {
    name: "documents.structuralAnnotation",
    summary: "Sets a plan view's structural annotation: `notation` (`\"compact\"` prints each steel beam and column with the compact key; `\"legacy\"` keeps the earlier labels) and `references`, the engineer's reference tops of steel. Each reference has an `id`, a marker position `at`, a datum (`level` with an optional `offset`, or a stated `elevation`), an optional `region` it governs (absent: the whole plan) and a `label`. Beams print their offset from the reference, `[-6\"]`, worked out at draw time and never stored; none when at the reference. Two references that could both apply print nothing rather than a guess. Replaces the view's whole record. A new floor plan made with `discipline: \"structure\"` starts on `\"compact\"` with no references.",
    signature: "structuralAnnotation(ctx: ScriptContext, viewId: string, spec: StructuralAnnotationSpec): void",
    example: layout(`${PLAN}\n    documents.structuralAnnotation(ctx, plan, { notation: "compact", references: [{ id: "tos-typ", at: { x: units.ft(-6), y: units.ft(10) }, level: "L1", offset: units.in(0), label: "Typical TOS" }] });`, "{ levels: true }"),
    topics: ["structural annotation", "reference TOS", "top of steel", "relative offset", "compact notation", "plan notation", "reference elevation", "region", "view properties", "structure"],
  },
  {
    name: "building.setBeamBlockouts",
    summary: "Replace a precast beam's blockouts, or clear them with `[]` or null. A blockout is a rectangular cut down through the whole section from one side face: `along` the beam from its start to the blockout's centre, `length` along it, `depth` in from that side's outermost face (a double tee's flange edge, an inverted tee's ledge), `side` \"left\" or \"right\" looking from the beam's start to its end. A column that rises through the joint between two double tees passes through each tee's blocked-out flange: the 3D view, sections, plan, `cost.takeoff` volume, IFC export and the clash checks all leave the blockout out, so the structure check (`struct.member_clash`) reads no clash, where a column through two whole tees is a clash. Refused in words: a blockout that falls outside the beam, cuts a stem (or a single-web section's web) away entirely or cuts the beam through, two that overlap on one side, more than 6. A stored list that no longer fits (the beam was shortened past one) is drawn whole until set again. See the double-tee-column-blockout example.",
    signature: "setBeamBlockouts(ctx: ScriptContext, beamId: string, blockouts: readonly BeamBlockout[] | null): void",
    example: kitExampleSource("double-tee-column-blockout"),
    topics: ["blockout", "blockouts", "block out", "flange blockout", "double tee", "tee joint", "column through deck", "column through a double tee", "continuous column", "precast", "notch", "flange notch", "ledge notch", "cut", "parking garage", "parking deck", "member clash", "struct.member_clash"],
  },
  {
    name: "building.beamBlockouts",
    summary: "Read a precast beam's blockouts as `building.setBeamBlockouts` takes them, `[]` when it has none. Include the beam in reads. A stored list that no longer fits the beam is refused in words: set it again.",
    signature: "beamBlockouts(ctx: ScriptContext, beamId: string): BeamBlockout[]",
    example: layout(`    const dt = building.beam(ctx, { level: "L2", from: { x: units.ft(0), y: units.ft(0) }, to: { x: units.ft(0), y: units.ft(40) }, section: "12DT34", mark: "DT-A", blockouts: [{ along: units.ft(30), side: "right", length: units.in(20), depth: units.in(10) }] });\n    ctx.report("Blockouts", building.beamBlockouts(ctx, dt));`),
    topics: ["blockout", "blockouts", "read blockouts", "double tee", "precast", "flange blockout"],
  },
  {
    name: "building.setSection",
    summary: "Re-section existing columns or beams in place (`PC24X36`, `W8X31`, `IT42/24`, `12DT34`): each is redrawn from the catalogue in the same edit (a precast member's box, a steel member's flange width by depth, a beam's section name) and keeps its id, mark, placement, phase and construction stage — no delete and redraw. An unknown section, a beam section on a column, or steel on a precast member (precast on a steel one) is refused in words listing what it can take. A double tee keeps its flange width when given another tee, or takes `width`. For a wide flange the catalogue lacks, `section` is `{ name, depth, flangeWidth, webThickness, flangeThickness, weight, area?, ix?, sx?, source }` with its own published numbers and where they were read; `building.column` and `building.beam` take the same. It is then drawn, tagged, scheduled, weighed and exported to IFC like a catalogue row. Numbers that don't belong together (a weight in the wrong unit) are refused, and a deflection that needs an `ix` nobody gave is left out and says so. See the own-wide-flange-section example. `set_element_values` on `struct.section` does the same.",
    signature: "setSection(ctx: ScriptContext, memberIds: string | readonly string[], section: string | WideFlangeSpec, opts?: { readonly width?: Measure }): void",
    example: kitExampleSource("column-resection"),
    topics: ["re-section", "resection", "change section", "change column size", "resize column", "column section", "beam section", "struct.section", "upsize", "PC24X36", "precast column", "inverted tee", "steel column", "wide flange", "custom section", "own dimensions", "section not in catalogue", "historic steel", "WideFlangeSpec"],
  },
  {
    name: "building.rebarMat",
    summary: "Draw independent straight reinforcing bars (struct.rebar) in two perpendicular sets centered on the supplied point. xCount bars parallel to X have cut length xLength, and likewise for Y. Both use the same center spacing and diameter. bottomCenter is the lower axis offset from the level. clearGap is the vertical clear distance between sets. Returns bar ids in X then Y order. Up to 500 bars. Geometry only. Check cover, anchorage, host changes and strength separately.",
    signature: "rebarMat(ctx: ScriptContext, spec: { readonly level: string; readonly at: PlanPoint; readonly xLength: Measure; readonly yLength: Measure; readonly xCount: number; readonly yCount: number; readonly spacing: Measure; readonly diameter: Measure; readonly lower: 'x' | 'y'; readonly bottomCenter: Measure; readonly clearGap: Measure; readonly mark: string }): string[]",
    example: layout(`    building.rebarMat(ctx, { level: "L1", at: { x: units.ft(0), y: units.ft(0) }, xLength: units.in(64), yLength: units.in(64), xCount: 5, yCount: 5, spacing: units.in(14), diameter: units.in(0.5), bottomCenter: units.in(-28), lower: "x", clearGap: units.in(0), mark: "MAT" });`),
    topics: ["rebar", "bar mat", "reinforcing bars", "reinforcement", "straight bars", "concrete", "spacing"],
  },
  {
    name: "building.footing",
    summary: "A concrete pad footing (`struct.footing_pad`) centered at `at` below `level` with `width`, `depth`, `thickness`, and `mark`; `classId: \"struct.pile_cap\"` makes it a pile cap (IfcFooting PILE_CAP) to stand on `building.pile` piles, and needs a `thickness` (only a pad has a default, 18 in.). The footing schedule leaves loads blank until a modeled column bears on the footing. Check bearing before using the reactions. `outline` (instead of width and depth) is a simple polygon footprint, concave allowed (an L, a notch): 3 or more corners relative to `at` in the footing's frame; crossing, repeated or zero-area outlines are refused in words. Area and volume use the exact polygon. Returns its id.",
    signature: "footing(ctx: ScriptContext, spec: { readonly level: string; readonly at: PlanPoint; readonly width?: Measure; readonly depth?: Measure; readonly outline?: readonly PlanPoint[]; readonly thickness?: Measure; readonly rotationDeg?: number; readonly baseOffset?: Measure; readonly mark?: string; readonly label?: string; readonly typeId?: string; readonly classId?: string; readonly material?: string; readonly values?: Readonly<Record<string, number | string | boolean>>; readonly id?: string }): string",
    example: layout(`    building.footing(ctx, { level: "L1", at: { x: units.ft(16), y: units.ft(12) }, width: units.ft(5), depth: units.ft(5), thickness: units.in(18), mark: "F1A" });`),
    topics: ["footing", "foundation", "pad footing", "pile cap", "footing loads", "footing schedule", "concrete", "structure"],
  },
  {
    name: "building.foundationType",
    summary: "Creates a foundation construction type (`family`: pad, continuous, pedestal or pier) with its `mark`, size and reinforcement exactly as typed, and returns `{ id, mark }`. A schedule row is one type however many footings name it. Leave `mark` out for the compact default (`F5.0` for a square pad, `CF5.0-2.5` for a strip, the next `PD#` or `P#`, the next free alternate such as `F5.0A` when taken); a mark another type already has is refused. `width` is a pad's length, a strip's width, a pedestal's width or a pier's diameter; `thickness` is a footing's depth; `height` and `penetration` are for pedestals and piers. Include element_type in reads.kinds to check marks. Omit undecided values.",
    signature: "foundationType(ctx: ScriptContext, spec: FoundationTypeSpec): { readonly id: string; readonly mark: string }",
    example: layout(`    const f5 = building.foundationType(ctx, { family: "pad", width: units.ft(5), depth: units.ft(5), thickness: units.in(18), topReinf: "(2) #5 T&B EW" });\n    const alt = building.duplicateFoundationType(ctx, f5.id);\n    ctx.report("Types", { first: f5.mark, alternate: alt.mark });`, "{ levels: true, kinds: [\"element_type\", \"component\"] }"),
    topics: ["foundation type", "footing type", "pad footing schedule", "continuous footing schedule", "pier schedule", "pedestal schedule", "footing mark", "F5.0", "CF5.0-2.5", "top reinforcement", "bottom reinforcement", "alternate type", "concrete quantity summary", "struct.foundation_type", "structure"],
  },
  {
    name: "building.assignFoundationType",
    summary: "Gives footings, pedestals or piers a foundation type, so they print its mark and share its schedule row. Keeps existing dimensions. Types can supply missing dimensions. Add the Check field to see differences.",
    signature: "assignFoundationType(ctx: ScriptContext, elementIds: string | readonly string[], typeId: string): void",
    example: layout(`    const f = building.footing(ctx, { level: "L1", at: { x: units.ft(0), y: units.ft(0) }, width: units.ft(5), depth: units.ft(5), thickness: units.in(18) });\n    const t = building.foundationType(ctx, { family: "pad", width: units.ft(5), depth: units.ft(5), thickness: units.in(18) });\n    building.assignFoundationType(ctx, f, t.id);`, "{ levels: true, kinds: [\"element_type\", \"component\"] }"),
    topics: ["assign foundation type", "footing type", "foundation type", "footing mark", "structure"],
  },
  {
    name: "building.duplicateFoundationType",
    summary: "Copies a foundation type under the next alternate mark (F5.0 becomes F5.0A, then F5.0B) and returns `{ id, mark }`. The original and the elements that name it are unchanged; change the copy, then assign it.",
    signature: "duplicateFoundationType(ctx: ScriptContext, typeId: string): { readonly id: string; readonly mark: string }",
    example: layout(`    const f5 = building.foundationType(ctx, { family: "pad", width: units.ft(5), depth: units.ft(5), thickness: units.in(18) });\n    const alt = building.duplicateFoundationType(ctx, f5.id);`, "{ levels: true, kinds: [\"element_type\", \"component\"] }"),
    topics: ["duplicate foundation type", "alternate footing type", "F5.0A", "foundation type", "structure"],
  },
  {
    name: "building.renameFoundationType",
    summary: "Renames a foundation type's mark. Every plan tag that reads the type follows. A mark another type of the same schedule already has is refused.",
    signature: "renameFoundationType(ctx: ScriptContext, typeId: string, mark: string): void",
    example: layout(`    const t = building.foundationType(ctx, { family: "pad", width: units.ft(5), depth: units.ft(5), thickness: units.in(18) });\n    building.renameFoundationType(ctx, t.id, "F5.5");`, "{ levels: true, kinds: [\"element_type\", \"component\"] }"),
    topics: ["rename foundation type", "footing mark", "foundation type", "structure"],
  },
  {
    name: "building.previewFoundationTypes",
    summary: "Reads the model and returns the foundation types its untyped footings, pedestals and piers would get (mark, family, size, the marks they print today and the elements). Include component and element_type in reads.kinds. Preview only.",
    signature: "previewFoundationTypes(ctx: ScriptContext): readonly FoundationTypeProposal[]",
    example: layout(`    const proposals = building.previewFoundationTypes(ctx);\n    ctx.report("Proposed types", { count: proposals.length });`, "{ all: true }"),
    topics: ["preview foundation types", "migrate footing marks", "legacy footing marks", "foundation type", "structure"],
  },
  {
    name: "building.joinFootings",
    summary: "Joins two or more footings into one whose footprint is the exact union of theirs (an L stays an L, never a bounding rectangle). Explicit only: footings that overlap are never merged on their own, and a join states nothing about structural continuity. Tops must match within `tolerance` (default 1 mm, at most 50 mm). Footings of the same thickness join into one thickness. Footings of different thickness at the same top join into ONE footing with a stepped bottom (`struct.footing_steps`): each depth covers the area that is at least that deep, the overlap is counted once at the deeper depth, depths within the tolerance are one depth, and a deeper stretch that would enclose a hole is refused; section, 3D, schedule and takeoff follow the steps, and no single thickness is invented. A different class, type or material refuses unless `onConflict: \"keepSurvivor\"`, which keeps the survivor's and lists what it overrode. Tags and dimensions on a footing that goes away: `annotations: \"retarget\"` (default) moves each tag to the survivor (it then reads the survivor's mark, and the result says so) and each dimension reference whose footing has the survivor's very same position, and refuses, naming each and changing nothing, when any other can't be kept truthfully; `\"drop\"` also deletes just those; `\"detach\"` leaves them orphaned in place; `\"refuse\"` refuses if there are any. Footings that don't overlap or share an edge, meet only at a corner, or would enclose a hole are refused. The survivor (the first, or `survivor`) keeps its id, mark, type, class, material and schedule row; the others are deleted, their marks recorded in `struct.footing_joined_from`, and undo restores them. Release linked cuts first with `building.unbuttFooting`. Read `levels`, `component`, `drawing_item` and `dimension`, plus `view` and `sheet` for annotation owners. Returns `{ id, absorbed, areaMm2, volumeMm3, corners, depthsMm, overridden, droppedAnnotations, retargetedAnnotations, detachedAnnotations }`; the volume counts the concrete once. A footing with a stepped bottom exports to IFC as stacked solids and comes back linked, not native.",
    signature: "joinFootings(ctx: ScriptContext, spec: { readonly footings: readonly string[]; readonly survivor?: string; readonly tolerance?: Measure; readonly onConflict?: \"refuse\" | \"keepSurvivor\"; readonly annotations?: \"retarget\" | \"refuse\" | \"drop\" | \"detach\" }): { id: string; absorbed: string[]; areaMm2: number; volumeMm3: number; corners: number; depthsMm: number[]; overridden: string[]; droppedAnnotations: string[]; retargetedAnnotations: { id: string; kind: \"tag\" | \"dimension\"; from: string; to: string; note?: string }[]; detachedAnnotations: string[] }",
    example: layout(`    const a = building.footing(ctx, { level: "L1", at: { x: units.ft(10), y: units.ft(30) }, width: units.ft(10), depth: units.ft(4), thickness: units.in(18), mark: "F1" });\n    const b = building.footing(ctx, { level: "L1", at: { x: units.ft(12), y: units.ft(33) }, width: units.ft(4), depth: units.ft(10), thickness: units.in(18), mark: "F2" });\n    const joined = building.joinFootings(ctx, { footings: [a, b], tolerance: units.mm(2) });\n    ctx.report("Joined", joined);`, `{ levels: true, kinds: ["component", "column", "drawing_item", "dimension", "view", "sheet"] }`),
    topics: ["join footings", "combine footings", "merge footings", "footing union", "L-shaped footing", "irregular footing", "polygon footing", "combined footing", "foundation", "concrete", "structure"],
  },
  {
    name: "building.buttFooting",
    summary: "Links a strip footing to the pad footings it runs into (`struct.footing_butts_to`). An explicit, reversible association, not a merge: the strip and each pad keep their own id, type, mark, tags and schedule row, and nothing is counted twice. The strip's 3D body, section, area and concrete leave out the part under each pad (that concrete is the pad's), and keep any part deeper than the pad's bottom as the strip's. It is live: move, resize, turn or re-thicken a pad and the strip's end follows with no other edit. Works for T, L and corner junctions, several strips on one pad, and turned footings. Tops must match within `tolerance` (default 1 mm, at most 50 mm); strips and pads must have convex, un-stepped outlines; a pad the strip doesn't overlap, a pile cap, a chain (a pad that itself butts, or a strip that is another's pad) and a pad whose top is out of tolerance are refused. If a later edit breaks a link (a pad deleted, lifted or stepped), the link is kept, the strip is drawn and counted without that pad, and the lint rule `struct.footing_butt_inactive` says why. It states nothing about structural continuity or load transfer; use `building.joinFootings` to merge footings into one. Returns `{ strip, pads, areaMm2, volumeMm3 }`. Undo restores the strip to whole. An IFC export writes the strip as its slabs and a re-import keeps it linked rather than native.",
    signature: "buttFooting(ctx: ScriptContext, spec: { readonly strip: string; readonly to: readonly string[]; readonly tolerance?: Measure }): { strip: string; pads: string[]; areaMm2: number; volumeMm3: number }",
    example: layout(`${LINKED_FOOTINGS}\n    ctx.report("Strip after the pad is taken out", butted);`, `{ levels: true, kinds: ["component"] }`),
    topics: ["strip footing", "wall footing", "pad footing", "strip to pad", "butt footing", "footing junction", "footing T junction", "associative footing", "foundation", "concrete volume", "no double count", "structure"],
  },
  {
    name: "building.unbuttFooting",
    summary: "Releases a strip footing from some or all of the pads it butts to (`from`; all when omitted). The strip is drawn and counted whole again; the pads are untouched. Returns `{ strip, released, pads }`, where `pads` are the ones it still butts to.",
    signature: "unbuttFooting(ctx: ScriptContext, spec: { readonly strip: string; readonly from?: readonly string[] }): { strip: string; released: string[]; pads: string[] }",
    example: layout(`${LINKED_FOOTINGS}\n    const released = building.unbuttFooting(ctx, { strip: butted.strip, from: [pad] });\n    ctx.report("Released pads", released.released);`, `{ levels: true, kinds: ["component"] }`),
    topics: ["strip footing", "release footing", "unbutt", "strip to pad", "footing junction", "foundation", "structure"],
  },
  {
    name: "building.pile",
    summary: "A round pile (`struct.pile`, IfcPile) of `diameter` at `at`, its top at `level` plus `baseOffset`, running down by `length` (a positive length is required on the pile or its type for takeoff and IFC export), with `mark`. Make its cap with `building.footing` and `classId: \"struct.pile_cap\"`. Returns its id.",
    signature: "pile(ctx: ScriptContext, spec: { readonly level: string; readonly at: PlanPoint; readonly diameter: Measure; readonly length?: Measure; readonly baseOffset?: Measure; readonly mark?: string; readonly label?: string; readonly typeId?: string; readonly material?: string; readonly values?: Readonly<Record<string, number | string | boolean>>; readonly id?: string }): string",
    example: layout(`    building.pile(ctx, { level: "L1", at: { x: units.ft(15), y: units.ft(11) }, diameter: units.in(16), length: units.ft(40), baseOffset: units.in(-41), mark: "P1" });`),
    topics: ["pile", "piles", "pile cap", "deep foundation", "foundation", "drilled shaft", "concrete", "structure"],
  },
  {
    name: "building.pedestal",
    summary: "A concrete foundation pedestal or pier (`struct.pedestal`, IfcFooting USERDEFINED PEDESTAL) centred at `at`: `width` by `depth` turned by `rotationDeg`, or `shape: \"round\"` with `width` as the diameter. Its bottom is at `level` plus `baseOffset` (the top of the footing under it) and it rises by `height`. It is not a footing and not a column: footing and column schedules leave it out, the Foundation Pedestal Schedule lists it with elevations, concrete volume, the footing below and the columns it supports. A column whose base meets its top bears on it and the load reaches the footing under it. Returns its id.",
    signature: "pedestal(ctx: ScriptContext, spec: { readonly level: string; readonly at: PlanPoint; readonly width: Measure; readonly depth?: Measure; readonly height: Measure; readonly shape?: \"rectangular\" | \"round\"; readonly rotationDeg?: number; readonly baseOffset?: Measure; readonly mark?: string; readonly label?: string; readonly typeId?: string; readonly material?: string; readonly values?: Readonly<Record<string, number | string | boolean>>; readonly id?: string }): string",
    example: layout(`    building.pedestal(ctx, { level: "L1", at: { x: units.ft(10), y: units.ft(10) }, width: units.in(24), depth: units.in(24), height: units.in(30), baseOffset: units.in(-30), mark: "PD1" });`),
    topics: ["pedestal", "pier", "concrete pier", "foundation pedestal", "round pier", "footing", "foundation", "concrete", "structure"],
  },
  {
    name: "building.anchor",
    summary: "Make a footing's (or any placed component's) plan position follow an anchor, kept apart from what it supports. `to` is `{ kind: \"element\", id }` (a column, a pedestal, an imported member: any class, by id), `{ kind: \"centroid\", ids }` (the middle of elements you choose), `{ kind: \"grid_intersection\", grids: [a, b] }`, `{ kind: \"grid_offset\", grid, along, offset }` (along a grid line from its start, offset to its left) or `{ kind: \"free\" }` (deliberately attached to nothing: a combined footing placed by hand). `dx`/`dy` (model x and y) are an eccentric offset from the anchor point. The footing moves there at once, unless `hold: true`: it stays where it stands and the offset is worked out, so an existing footing is attached in place. After that, moving the column or a grid line moves the footing in the same edit (one undo restores both), and so on down a chain (a pedestal anchored to a footing anchored to a column). Moving the footing by hand keeps the anchor and becomes its offset. Deleting what it follows leaves it where it was, marked detached (`building.anchorStatus` says `detached` and which ids were lost; anchor it again to re-attach). Refused, in words: an id that doesn't exist or is a linked model's element (bring it into this model first), a line element (a wall or beam has no single point), the same element twice, parallel grid lines, a cycle (an element that follows it back), a locked footing that would have to move, and a model server that doesn't store element fields yet. An edit that would turn an anchored pair of grid lines parallel is refused too. An anchor derives no load and states no support: use `building.supports` for what a footing carries.",
    signature: "anchor(ctx: ScriptContext, element: string, to: AnchorSpec, opts?: { readonly hold?: boolean }): void",
    example: kitExampleSource("foundation-anchors"),
    topics: ["anchor", "anchor footing", "associative placement", "footing follows column", "footing at grid intersection", "grid intersection", "eccentric footing", "footing offset", "attach footing", "follow grid", "detached", "dependency cycle", "foundation placement", "combined footing", "centroid"],
  },
  {
    name: "building.unanchor",
    summary: "Clear an element's anchor; it stays where it is and follows nothing. Refused when it has none.",
    signature: "unanchor(ctx: ScriptContext, element: string): void",
    example: layout(`${FOUNDATION_GRID}\n    building.anchor(ctx, ftg, { kind: "element", id: col });\n    building.unanchor(ctx, ftg);`),
    topics: ["unanchor", "detach footing", "clear anchor", "stop following"],
  },
  {
    name: "building.supports",
    summary: "Record what a footing (or any component) is built to carry: all of them, replacing the list (`[]` clears). Any element id, imported ones included, with no reclassification; an id from a linked model (`linked:<model>:<GlobalId>`) is kept as the reference it is. Geometry and bookkeeping only: it moves nothing, derives no load, and is not a statement of analytical support, load transfer or an engineer's check (the Structural add-on works out which column bears on which footing from plan geometry alone, and neither reads the other). A combined footing under two columns lists both and is anchored `free` (or to the centroid you choose), so it does not follow one column just because it supports it. A deleted support stays in the list and reads as unresolved in `building.supportedBy`.",
    signature: "supports(ctx: ScriptContext, element: string, supports: readonly string[]): void",
    example: layout(`${FOUNDATION_GRID}\n    building.supports(ctx, ftg, [col]);`),
    topics: ["supports", "footing supports column", "combined footing", "supported elements", "foundation relationship", "imported column", "pedestal supports", "bearing record"],
  },
  {
    name: "building.supportedBy",
    summary: "What a component is recorded as supporting: `supports` (ids that name an element, or a linked model's key) and `unresolved` (ids that no longer name an element). Reads the record; derives nothing.",
    signature: "supportedBy(ctx: ScriptContext, element: string): { readonly supports: readonly string[]; readonly unresolved: readonly string[] }",
    example: layout(`${FOUNDATION_GRID}\n    building.supports(ctx, ftg, [col]);\n    ctx.report("Supports", building.supportedBy(ctx, ftg));`),
    topics: ["supported by", "what does this footing support", "footing supports", "unresolved support"],
  },
  {
    name: "building.foundationsOf",
    summary: "The footings (components) that record `element` among what they support, by id, sorted: which footing is under this column. Needs the whole model (`reads: { all: true }`). It reads what was recorded with `building.supports`; a column that merely stands on a footing in plan has no record until you add one.",
    signature: "foundationsOf(ctx: ScriptContext, element: string): readonly string[]",
    example: layout(`${FOUNDATION_GRID}\n    building.supports(ctx, ftg, [col]);\n    ctx.report("Footings under the column", building.foundationsOf(ctx, col));`, "{ all: true }"),
    topics: ["foundations of", "footing under column", "which footing", "reverse lookup", "footings of a column"],
  },
  {
    name: "building.anchoredTo",
    summary: "The components whose position follows `element` (attached anchors only, not detached or free), by id, sorted: what moves when this column or grid line moves. Needs the whole model (`reads: { all: true }`).",
    signature: "anchoredTo(ctx: ScriptContext, element: string): readonly string[]",
    example: layout(`${FOUNDATION_GRID}\n    building.anchor(ctx, ftg, { kind: "element", id: col });\n    ctx.report("Follows the column", building.anchoredTo(ctx, col));`, "{ all: true }"),
    topics: ["anchored to", "what follows this column", "dependents", "what moves with a grid line"],
  },
  {
    name: "building.anchorStatus",
    summary: "One component's anchor: `state` is none (no anchor), free, attached (with `resolved`, where the anchor puts it, and `position`) or detached (with `lost`, the deleted ids). `problem` explains an attached anchor that can't be resolved (old or merged data; edits that cause it are refused).",
    signature: "anchorStatus(ctx: ScriptContext, element: string): AnchorRead",
    example: layout(`${FOUNDATION_GRID}\n    building.anchor(ctx, ftg, { kind: \"element\", id: col });\n    ctx.report("Anchor", building.anchorStatus(ctx, ftg));`),
    topics: ["anchor status", "detached anchor", "is this footing attached", "footing drift"],
  },
  {
    name: "building.gridIntersection",
    summary: "Where two grid lines cross, as infinite lines, as a plan point (lengths). Throws, with the reason, when an id doesn't exist or isn't a grid line, is repeated, or the two lines are parallel. Reads the script's own grid lines too. To place something that follows the intersection, anchor it with `{ kind: \"grid_intersection\", grids }`.",
    signature: "gridIntersection(ctx: ScriptContext, a: string, b: string): { readonly x: Measure; readonly y: Measure }",
    example: layout(`${FOUNDATION_GRID}\n    ctx.report("1/A", building.gridIntersection(ctx, g1, gA));`),
    topics: ["grid intersection", "where grids cross", "grid crossing point", "column at grid", "grid point"],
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
    example: kitExampleSource("material-flow-variants"),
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
    name: "building.pathOfTravel",
    summary: "Routes a person can take across one level, for a body `width` wide (36 in. for a wheelchair's route), from each `from` (a plan point, or a space by id or number, started from its most open spot) to the nearest `to` it can reach (a door by id or mark, reached in its doorway, or a plan point). Goes through door gaps (the body may narrow to `doorWidth` in a doorway) and round everything with a body between `floorClearance` (default 50 mm) and `height` (default 2000 mm) above the floor: walls cut at their doors, columns, furniture, casework, equipment, an add-on's bodies. `keepOut` zones are kept clear too: occupied seats, a queue, a parked cart. Each route is checked exactly: every straight piece keeps half the width clear of every body. Per start: reached (length, plan points, doors passed through, least clearance, and the narrowest width outside doorways with what bounds it either side), no_route (the start is inside a body, named), not_found (none found at the grid step: not a proof that none exists) or not_checked. With `limit`, withinLimit compares only this route’s length. Check clear and startMoved too. `unread` lists elements that should have a body the read could not take; while any is listed no route is called clear. `obstructedDoors` names anything standing in a doorway, the opening and half the width past each face (a cabinet, a unit mounted in front of the door). Use `area` to bound the route centreline, including endpoints. The grid may coarsen to fit the cell budget. A layout check, not a code determination: needs licensed review. Reads the whole model: declare reads: { all: true }. Read-only.",
    signature: "pathOfTravel(ctx: ScriptContext, spec: PathOfTravelSpec): PathOfTravelResult",
    example: kitExampleSource("path-of-travel"),
    searchPhrases: ["route from every seat to the exit", "can everyone get out when the room is full", "egress path past the furniture", "travel distance to the exit door", "is there a 36 inch route to each table", "server path through the dining room", "accessible route width between tables", "narrowest point on the way out"],
    topics: ["path of travel", "egress", "exit access", "travel distance", "common path", "accessible route", "wheelchair", "aisle", "aisle accessway", "clear width", "circulation", "pedestrian flow", "occupied seating", "restaurant", "dining room", "furniture layout", "door clear width", "pinch point", "exit", "route", "life safety"],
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
    name: "building.storeyWallFacePartCopy",
    summary: "Review one type-default native wall-face part, optionally with its dedicated single-device electrical branch, on a selected wall on another storey. Use exact source, host and new IDs, a target station and a face. Read the complete saved model. Omit the digest for review. Supply that exact digest in a follow-up to stage for normal approval. Select a source link, unused link ID and free position on the same panel for a branch. The report lists other wall parts and openings omitted. Marks and descriptions start blank.",
    signature: "storeyWallFacePartCopy(ctx: ScriptContext, spec: StoreyWallFacePartCopySpec): StoreyWallFacePartCopyReview",
    example: layout(`    ctx.report("Mounted part remap", building.storeyWallFacePartCopy(ctx, { sourcePartId: "review-receptacle", sourceWallId: "lower-wall", targetWallId: "upper-wall", copyId: "upper-receptacle", targetStation: units.mm(900), targetSide: -1 }));`, '{ all: true }'),
    topics: ["storey", "wall", "wall face", "part", "copy", "remap", "approval", "copy circuit", "selected system", "storey copy", "copy receptacle", "host remap", "electrical branch"],
  },
  {
    name: "building.compareWallAlternatives",
    summary: "Read-only comparison of selected wall centreline lengths after two proposed native edits (move_line_end, move_wall, create_elements or delete_elements). Call before staging edits. Each proposal must name the exact model ID and saved input revision used to prepare it. Requires a complete input snapshot (up to 4096 records) and 1 to 16 selected wall IDs. Totals are for the selected IDs only, not the whole design. An absent ID is different from an unsupported record. A native refusal or a stale pin is not a measured outcome. No ID matching by position, no cost estimate, and neither edit is staged or applied. Include all model records in your script's existing reads; the helper makes no other reads.",
    signature: "compareWallAlternatives(ctx: ScriptContext, spec: WallAlternativesSpec): WallAlternativesResult",
    example: layout(`    // On the saved sample-office revision 7, wall-a-1 runs from (0, 0) to (4000, 0) mm.\n    const base = { modelId: "sample-office", revision: 7 };\n    const result = building.compareWallAlternatives(ctx, { wallIds: ["wall-a-1"], alternatives: [\n      { label: "Extend to the east", base, command: { type: "move_line_end", elementId: "wall-a-1", end: "end", to: { x: 5000, y: 0 } } },\n      { label: "Shorten to the west", base, command: { type: "move_line_end", elementId: "wall-a-1", end: "end", to: { x: 3000, y: 0 } } },\n    ] });\n    // The changes from the same 4 m wall are +1 m and -1 m. Nothing is applied.\n    ctx.report("Wall alternatives", result);`, '{ levels: true, kinds: ["wall"] }'),
    topics: ["design alternatives", "compare proposed edits", "wall centreline", "saved base", "dry run"],
  },
  {
    name: "building.resizeOpening",
    summary: "Resize a door, window or opening in place. Keep the centre and sill. For round openings give the diameter twice.",
    signature: "resizeOpening(ctx: ScriptContext, openingId: string, size: { readonly width?: Measure; readonly height?: Measure }): void",
    example: layout(`${WALLS}\n    const door = building.door(ctx, { wall: walls.element(1), along: units.ft(8), width: units.in(36) });\n    building.resizeOpening(ctx, door, { width: units.in(40) });`),
    topics: ["set_opening_size", "resize opening", "architecture"],
    // Keep edits discoverable without displacing placement queries about a dimension.
    searchPhrases: ["resize door", "resize window", "resize existing window", "resize existing door", "change door width", "change door height", "change window width", "change window height", "set opening size"],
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
    summary: "Stretch or move one end of a wall (`\"start\" | \"end\"`) to a plan point, carrying joined corners unless `disjoin: true`. A straight trim or extension keeps wall-face parts in place and refuses a cut through a mount or its recess. See trim-wall-at-device.",
    signature: "moveWallEnd(ctx: ScriptContext, wallId: string, end: \"start\" | \"end\", to: PlanPoint, opts?: { readonly disjoin?: boolean }): void",
    example: layout(`${WALLS}\n    building.moveWallEnd(ctx, walls.element(1), "end", { x: units.ft(32), y: units.ft(0) });`),
    topics: ["wall", "stretch", "endpoint", "corner", "join", "architecture", "trim wall", "extend wall", "wall start", "hosted device", "receptacle"],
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
    summary: "Compute steady-state ISO 6946 / ASHRAE R-value and U-value of a layered wall/roof/floor assembly from material conductivities. Layers alone read the add-ons' materials; with `ctx` first it also reads the model's own (`project.…`), and takes a saved layer set id (an add-on's or the model's). A missing conductivity gives null R and U, with missingLayers naming the gaps; `requireComplete: true` stops the script instead, naming every such layer.",
    signature: "assemblyThermal(layers: readonly { readonly materialId: string; readonly thickness: Measure }[], opts?: { readonly includeAirFilms?: boolean; readonly requireComplete?: boolean }): AssemblyThermalSummary;\n  assemblyThermal(ctx: ScriptContext, layersOrLayerSetId: readonly { readonly materialId: string; readonly thickness: Measure }[] | string, opts?: { readonly includeAirFilms?: boolean; readonly requireComplete?: boolean }): AssemblyThermalSummary",
    example: layout(`    const env = building.assemblyThermal([{ materialId: "architecture.brick_red", thickness: units.in(4) }, { materialId: "architecture.batt_insulation", thickness: units.in(5.5) }, { materialId: "architecture.gypsum_partition", thickness: units.in(0.625) }]);\n    if (env.rImperial === null) throw new Error(\`incomplete assembly: \${env.missingThermalMaterials.join(", ")}\`);\n    ctx.report("Thermal", { rImperial: env.rImperial, uValueImperial: env.uValueImperial });`),
    topics: ["envelope", "thermal", "r-value", "u-value", "insulation", "energy", "architecture", "requireComplete", "incomplete"],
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
    summary: "A door in a wall with its centre `along` the wall from its start. Returns its id. Use `pocket: true` for a sliding leaf that enters the wall: it slides left unless `hinge` or `operation` says otherwise. For a glazed balcony door use `glazedLeaf: true` on a left- or right-hinged single swing door. Omit `glazedLeaf` to inherit from the door type or use false for an opaque leaf. The leaf has one pane by default. Add `glazingDividers` to divide it into separate panes with opaque bars. See `building.setGlazingDividers` for position rules. Supports `operation` (all IFC4 types: `SINGLE_SWING_LEFT`, `SINGLE_SWING_RIGHT`, `DOUBLE_DOOR_SINGLE_SWING`, `DOUBLE_SWING_LEFT`/`RIGHT`, `DOUBLE_DOOR_DOUBLE_SWING`, `SLIDING_TO_LEFT`/`RIGHT`, `DOUBLE_DOOR_SLIDING`, `FOLDING_TO_LEFT`/`RIGHT`, `DOUBLE_DOOR_FOLDING`, `ROLLINGUP`, `REVOLVING`, `SWING_FIXED_LEFT`/`RIGHT`, plus lowercase aliases like `double`, `sliding_left`, `overhead`), `hinge` (`\"left\" | \"right\"`), `swing` (`\"inward\" | \"outward\"`) / `side` (`1 | -1`), `handing` (`\"LH\" | \"RH\" | \"LHR\" | \"RHR\"`), `fireRating`, and `frameDepth`. Face along the host wall from start to end. `inward` opens to your left (`side: 1`) and `outward` to your right (`side: -1`), regardless of which side contains the room. From `(0, 0)` to `(10, 0)`, left is +Y. Reverse the wall and left is −Y. An explicit `side` overrides `swing`. Schedules use classes: [\"arch.door\"] and the fire_rating column, not category: door.",
    signature: "door(ctx: ScriptContext, spec: DoorSpec): string",
    example: layout(`${WALLS}\n    building.door(ctx, { wall: walls.element(1), along: units.ft(5), width: units.in(36), height: units.in(84), mark: "101", operation: "SINGLE_SWING_RIGHT", swing: "inward", glazedLeaf: true, glazingDividers: { horizontal: [0.4], vertical: [0.5] } });\n    building.door(ctx, { wall: walls.element(3), along: units.ft(10), width: units.ft(6), height: units.ft(7), mark: "102", operation: "DOUBLE_DOOR_SINGLE_SWING", swing: "outward" });`),
    topics: ["door", "opening", "architecture", "swing", "handing", "operation", "double door", "sliding door", "pocket door", "overhead door", "glass door", "glazed swing door", "door glazing", "balcony door", "glazedLeaf", "divided glazing", "divided light door", "glass panes"],
  },
  {
    name: "building.setOpeningHole",
    summary: "Make the hole a door, window or opening cuts in its wall larger than the door itself: `reach` says how far past it on each side (`start` and `end` along the wall from its start, `below`, `above`), each 0 or more. The door keeps its own size and schedules the same; its frame fills the rest of the hole beside and above it in plan and 3D, and a reach below is left open (the floor's build-up). IFC export writes the opening element at the hole's size and the door at its own, and import reads them back the same. A side not given goes back to 0; null gives the hole the door's size again. Refused: a hole past the wall's end or below its base, or into another opening's hole. Stored as `opening.cut_start_mm`, `cut_end_mm`, `cut_below_mm`, `cut_above_mm`. Or give `hole` when creating with `building.door`, `building.window` or `building.wallOpening`.",
    signature: "setOpeningHole(ctx: ScriptContext, openingId: string, reach: OpeningHoleReach | null): void",
    example: layout(`${WALLS}\n    const door = building.door(ctx, { wall: walls.element(1), along: units.ft(5), width: units.mm(930), height: units.mm(2100) });\n    building.setOpeningHole(ctx, door, { start: units.mm(57.5), end: units.mm(57.5), above: units.mm(90) });\n    ctx.report("Hole", building.openingHole(ctx, door));`),
    topics: ["door", "window", "opening", "rough opening", "hole", "frame opening", "leaf smaller than opening", "fitting gap", "door frame", "wall cut", "imported door size"],
  },
  {
    name: "building.openingHole",
    summary: "Read the hole a door, window or opening cuts in its wall, mm: `from`..`to` along the wall from its start and `bottom`..`top` above the wall's base, the opening's own `width` and `height`, and `reach`, how far the hole goes past it on each side (all 0 when the hole is its own size). An imported door whose file draws a larger opening around its leaf reads its reach here. Include the opening in reads.",
    signature: "openingHole(ctx: ScriptContext, openingId: string): OpeningHole",
    example: layout(`${WALLS}\n    const door = building.door(ctx, { wall: walls.element(1), along: units.ft(5), width: units.mm(930), height: units.mm(2100), hole: { start: units.mm(20), end: units.mm(180) } });\n    ctx.report("Hole", building.openingHole(ctx, door));`),
    topics: ["door", "window", "opening", "hole", "rough opening", "read hole", "wall cut", "imported door"],
  },
  {
    name: "building.openingSill",
    summary: "Read the sill a door, window or opening stands at above its wall's base, mm: its own `opening.sill_mm`, else its type's, else 0 for a door and 900 mm for anything else. Its hole, 3D, sections, the energy export, daylight and ceiling plans all read this one sill. Include the opening and `element_type` in reads.",
    signature: "openingSill(ctx: ScriptContext, openingId: string): number",
    example: layout(`${WALLS}\n    const win = building.window(ctx, { wall: walls.element(2), along: units.ft(10), width: units.in(48), height: units.in(48) });\n    ctx.report("Sill (mm)", building.openingSill(ctx, win));`),
    topics: ["window", "door", "opening", "sill", "sill height", "read sill", "effective sill", "inherited sill", "opening.sill_mm"],
  },
  {
    name: "building.setOpeningSill",
    summary: "Give a door, window or opening its own sill above its wall's base, stored as `opening.sill_mm` (the only sill key any reader takes; a value such as `architecture.sill_height` is no sill). null clears it, so the opening takes its type's sill again, else the default (0 for a door, 900 mm otherwise). Refused: a sill below the wall's base or one that puts the head above the wall.",
    signature: "setOpeningSill(ctx: ScriptContext, openingId: string, sill: Measure | null): void",
    example: layout(`${WALLS}\n    const win = building.window(ctx, { wall: walls.element(2), along: units.ft(10), width: units.in(48), height: units.in(36) });\n    building.setOpeningSill(ctx, win, units.ft(5));\n    ctx.report("Sill (mm)", building.openingSill(ctx, win));`),
    topics: ["window", "door", "opening", "sill", "sill height", "change sill", "raise window", "clerestory", "high window", "opening.sill_mm"],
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
    name: "building.sectionalDoor",
    summary: "Create a sectional door and return its id. Edit the type to change panels, track, lift or operator on doors without overrides. Older doors may have copies. Clear their matching overrides with null to inherit. Verify the fixed clearance zones against manufacturer data after edits.",
    signature: "sectionalDoor(ctx: ScriptContext, spec: SectionalDoorSpec): string",
    example: layout(`${WALLS}\n    const door = building.sectionalDoor(ctx, { wall: walls.element(1), along: units.ft(8), width: units.ft(10), height: units.ft(8), mark: "OH-1", trackRadiusIn: 15, liftType: "high_lift", highLift: units.in(18), sections: 6, operator: "jackshaft", operatorSide: "right" });`),
    topics: ["sectional door", "overhead door", "garage door", "high lift", "headroom", "backroom", "sideroom", "operator service"],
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
    name: "building.opening",
    summary: "Place a cased passage with jambs and head trim and no door leaf. It reaches the floor unless you give a `sill` or its type has one. Width and height include trim and must exceed 100 mm. IFC writes it as an opening nothing fills. Use arch.cased_opening in a class schedule. For a service sleeve use building.wallOpening.",
    signature: "opening(ctx: ScriptContext, spec: CasedOpeningSpec): string",
    example: kitExampleSource("pocket-and-casing"),
    topics: ["cased opening", "passage", "no leaf", "trim", "doorway", "pocket door", "architecture"],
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
    name: "building.slabEdge",
    summary: "A turned-down or thickened edge on a slab: concrete `width` wide inside the slab's edge, hanging `depth` below its underside (`profile: \"tapered\"` narrows it to `bottomWidth` at the bottom). Name the first outline `edge` (counted from 0, as the outline was drawn) and `edges` to follow several; a run is mitred at each corner it turns, convex or reflex, and where it meets another thickened run both end on the corner's mitre. An `id` the slab already has changes that thickening. The slab's thickness and outline do not change (a thermal or structural reader sees the same slab); its `qto.volume` gains the edge concrete, which hangs below the underside so nothing is counted twice, and `qto.volume_edge_thickening` is the edge concrete alone. Refused with the reason: width or depth of 0 or less or over 5 m, a taper not narrower at the bottom, a band too wide for its edge (it closes up, crosses the slab's other edges or reaches a hole), one that overlaps another, an edge not in the outline. An edit to the slab's outline carries the edges; one whose edge is cut away stays on the slab, unbound and unmeasured (`building.slabEdges` says so) until the edge returns or `building.removeSlabEdge` removes it. Plans draw it dashed, sections cut it, 3D and the mesh export include it; the IFC export writes the slab at its stated thickness and warns that the edges are not in the file. Returns its id.",
    signature: "slabEdge(ctx: ScriptContext, slabId: string, spec: SlabEdgeSpec): string",
    example: layout(`    const p = (x: number, y: number) => ({ x: units.ft(x), y: units.ft(y) });
    const slab = building.floor(ctx, { level: "L1", points: [p(0, 0), p(30, 0), p(30, 20), p(0, 20)], thickness: units.in(6) });
    // 12 in. wide, 24 in. below the underside, along the south and east edges (a mitred corner).
    building.slabEdge(ctx, slab, { id: "ts1", edge: 0, edges: 2, width: units.in(12), depth: units.in(24) });
    // The west edge tapers from 12 in. to 6 in.
    building.slabEdge(ctx, slab, { id: "ts2", edge: 3, width: units.in(12), depth: units.in(24), profile: "tapered", bottomWidth: units.in(6) });`),
    topics: ["slab edge", "turned down slab edge", "thickened slab edge", "thickened edge slab", "edge beam", "slab on grade", "monolithic footing", "grade beam", "perimeter footing", "tapered edge", "edge thickening", "qto.volume_edge_thickening", "concrete volume", "mitre", "reflex corner", "L-shaped slab", "foundation", "structure"],
  },
  {
    name: "building.removeSlabEdge",
    summary: "Remove one turned-down edge (by its id) from a slab, including one left unbound because its edge was cut away. Refused when the slab has no thickening with that id.",
    signature: "removeSlabEdge(ctx: ScriptContext, slabId: string, id: string): void",
    example: layout(`    const p = (x: number, y: number) => ({ x: units.ft(x), y: units.ft(y) });
    const slab = building.floor(ctx, { level: "L1", points: [p(0, 0), p(30, 0), p(30, 20), p(0, 20)], thickness: units.in(6) });
    building.slabEdge(ctx, slab, { id: "ts1", edge: 0, width: units.in(12), depth: units.in(24) });
    building.removeSlabEdge(ctx, slab, "ts1");`),
    topics: ["slab edge", "turned down slab edge", "remove edge thickening", "unbound edge", "thickened edge"],
  },
  {
    name: "building.slabEdges",
    summary: "Read only. A slab's outline edges as stored (so `building.slabEdge` can name one), its turned-down edges with whether each is `bound` (drawn and measured), `unresolved` (its edge is gone from the outline) or `invalid` (it no longer fits, or overlaps another) and the reason, the outline edges each follows, and the concrete as volume measures: `slabVolume` (plan area less holes × thickness), `thickeningVolume` (the edges alone) and `totalVolume` (the element's `qto.volume`; the two never overlap).",
    signature: "slabEdges(ctx: ScriptContext, slabId: string): SlabEdgesRead",
    example: layout(`    const p = (x: number, y: number) => ({ x: units.ft(x), y: units.ft(y) });
    const slab = building.floor(ctx, { level: "L1", points: [p(0, 0), p(30, 0), p(30, 20), p(0, 20)], thickness: units.in(6) });
    building.slabEdge(ctx, slab, { id: "ts1", edge: 0, width: units.in(12), depth: units.in(24) });
    const read = building.slabEdges(ctx, slab);
    ctx.report("Slab and edge concrete", { slabCf: units.in_(read.slabVolume, "ft3"), edgeCf: units.in_(read.thickeningVolume, "ft3"), state: read.thickenings[0]?.state });`, '{ levels: true, kinds: ["slab"] }'),
    topics: ["slab edge", "turned down slab edge", "edge thickening", "read slab edges", "slab outline edges", "unbound edge", "concrete volume", "qto.volume_edge_thickening"],
  },
  {
    name: "building.wallOpening",
    summary: "A plain opening in a wall that nothing fills (a sleeve or framed hole for a pipe or duct), its centre `along` the wall from its start and its bottom `sill` above the wall's floor; a straight duct, pipe or conduit whose whole section passes through it, or ends inside it at a louver or wall cap, is listed as a `penetration`, not a `clash-hard`, and a part seated in it (a packaged unit's wall plenum in a louver opening, a wall cap's or intake hood's sleeve, a sidewall register's boot) meets no wall, whatever stands outside the wall's faces (a cap's hood, a register's face) being left out; a run or part that clips its rim is still a `clash-hard` that says the opening is too small or off-centre (example `duct-through-wall-opening`). Cut as a beam pocket, a girder or column passing through it meets no wall in `struct.member_clash`, and one too big for it still clashes (example `beam-pocket-check`). Use `diameter` for a round bore or `width` and `height` for a rectangle. Returns its id.",
    signature: "wallOpening(ctx: ScriptContext, spec: WallOpeningSpec): string",
    example: layout(`${WALLS}\n    building.wallOpening(ctx, { wall: walls.element(1), along: units.ft(6), diameter: units.in(4), sill: units.ft(3), mark: "SL-1" });`),
    topics: ["round wall bore", "core drill wall", "opening", "sleeve", "penetration", "wall opening", "pipe through wall", "duct through wall", "louver opening", "wall cap", "opening too small", "beam pocket", "girder pocket", "architecture", "coordination"],
  },
  {
    name: "building.window",
    summary: "A window in a wall, its centre `along` the wall from its start, its bottom `sill` above the wall's floor (stored as `opening.sill_mm`, the one sill every reader takes; the type's sill, else 900 mm, when left out; the kernel refuses a sill that puts the head above the wall; a `values` key such as `architecture.sill_height` is refused, and `building.setOpeningSill` changes it later); supports `partitioning` (`SINGLE_PANEL`, `DOUBLE_PANEL_VERTICAL`, `DOUBLE_PANEL_HORIZONTAL`/`\"double_hung\"`, `TRIPLE_PANEL_VERTICAL`, etc.), `frameDepth`, and `external`; returns its id.",
    signature: "window(ctx: ScriptContext, spec: WindowSpec): string",
    example: layout(`${WALLS}\n    building.window(ctx, { wall: walls.element(2), along: units.ft(10), width: units.in(48), height: units.in(48), sill: units.ft(3), partitioning: "DOUBLE_PANEL_HORIZONTAL" });`),
    topics: ["window", "opening", "glazing", "architecture", "sill", "sill height", "partitioning"],
  },
  {
    name: "building.spaceUses",
    summary: "Lists the built-in and add-on space uses with what each sets: occupant density per 1,000 ft², outdoor air per person and per ft², exhaust per ft², a recirculation limit where the room must be exhausted, and `ventilationCite`, the table row to cite. Covers the Education (`classroom_5_8`, `classroom_9_plus`, `art_classroom`, `science_laboratory`, `media_center`, `multiuse_assembly`, `locker_dressing_room`, …), Offices and Sports and amusement (`gym_play_area`, `spectator_area`, `swimming_pool_deck`, …) groups of IMC 2021 Table 403.3.1.1, plus `office_space`, `corridor`, `toilet_public`, `restaurant_dining` and others. Filter by `category`. Rates are engineering defaults, not verified against a code library record. Example `school-ventilation`.",
    signature: "spaceUses(ctx: ScriptContext): readonly SpaceUseSummary[]",
    example: layout(`    const school = building.spaceUses(ctx).filter((u) => u.category === "Education");\n    ctx.report("School space uses", school.map((u) => ({ id: u.id, people: u.occupantsPer1000Ft2, rp: u.outdoorAirCfmPerPerson, ra: u.outdoorAirCfmPerFt2, exhaust: u.exhaustCfmPerFt2, recirculation: u.recirculation?.maxSupplyFraction, cite: u.ventilationCite })));`),
    topics: ["space use", "space uses", "occupancy", "occupants", "density", "space", "room", "ashrae 62.1", "imc", "table 403.3.1.1", "school", "k-8", "classroom", "art room", "science lab", "gym", "gymnasium", "locker room", "auditorium", "media center", "lobby", "outdoor air rate", "exhaust rate", "recirculation", "citation"],
  },
  {
    name: "building.space",
    summary: "A space (room) with its number, name, optional `use` (catalog id like `\"office_space\"` / `\"conference_meeting\"` or explicit `PinnedSpaceUse`), and explicit `occupants` override on a level; returns its id. Loads, schedules and `{occupants}` space tags read spaces.",
    signature: "space(ctx: ScriptContext, spec: { level: string; number: string; name: string; outline?: PlanPoint[]; ceilingHeight?: Measure; occupants?: number; use?: SpaceUseInput; id?: string }): string",
    example: layout(`    building.space(ctx, { level: "L1", number: "101", name: "Conference", use: "conference_meeting", outline: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(18), y: units.ft(0) }, { x: units.ft(18), y: units.ft(20) }, { x: units.ft(0), y: units.ft(20) }], ceilingHeight: units.ft(9) });`),
    topics: ["room", "space", "number", "occupancy", "occupants", "space use"],
  },
  {
    name: "building.zoneCeilingAssembly",
    summary: "Reads an exact saved native spaces-zone and compares its rooms' authored hosted ceiling heights at their stored probe points. Pins room, level, host, type and declared material/layer reference owners. Missing and ambiguous sources, partial agreement and known disagreement stay distinct. No floor, finish or assembly equivalence is inferred.",
    signature: "zoneCeilingAssembly(ctx: ScriptContext, spec: ZoneCeilingAssemblySpec): ZoneCeilingAssemblyReport",
    example: layout(`    // On a complete saved model with this native member-spaces zone:\n    ctx.report("Zone ceiling evidence", building.zoneCeilingAssembly(ctx, { zoneId: "thermal-east" }));`),
    topics: ["room", "zone", "ceiling", "assembly", "zone ceiling", "ceiling evidence", "material references", "authored source"],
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
    name: "building.passageBottleneckEvidence",
    summary: "Compare up to 32 explicitly selected plan sections by modeled width. Give an exact level id, a square cross-section of a drawn axis-aligned rectangular space, or a native door with its host wall in the read slice. Widths are typed lengths. Every tying section is listed. If any selection can't be measured, the limiting width is not checked. This does not find a path or check actual clear width, leaf swing, frames, fixtures, obstructions, height, or code compliance.",
    signature: "passageBottleneckEvidence(ctx: ScriptContext, spec: PassageBottleneckSpec): PassageBottleneckEvidence",
    example: layout(`    const pt = (x: number, y: number) => ({ x: units.mm(x), y: units.mm(y) });
    const level = building.level(ctx, { name: "Level 1", elevation: units.mm(0) });
    const corridor = building.space(ctx, { level, number: "C-1", name: "Main passage",
      outline: [pt(0, 0), pt(6000, 0), pt(6000, 1200), pt(0, 1200)] });
    const endWall = building.wall(ctx, { level, from: pt(0, 0), to: pt(0, 1200), thickness: units.mm(150), height: units.mm(3000) });
    const door = building.door(ctx, { wall: endWall, along: units.mm(600), width: units.mm(900), mark: "C-01" });
    ctx.report("Modeled passage widths", building.passageBottleneckEvidence(ctx, { level, sections: [
      { kind: "space_section", space: corridor, from: pt(3000, 0), to: pt(3000, 1200) },
      { kind: "door_opening", opening: door },
    ] }));`, '{ levels: true, kinds: ["space", "wall", "opening"] }'),
    topics: ["passage", "bottleneck", "corridor", "modeled width", "door opening", "plan section"],
  },
  {
    name: "building.layoutSpaceRegion",
    summary: "Generate up to nine placements of one drawn room without changing its shape. Name the level, the moved room, and each kept room in reads. The native redraw guard checks each placement. Copy an accepted ID and the input digest from the review to stage an option; staging still needs normal approval. To carry reviewed saved outline changes to kept rooms, pass the earlier editBasis, exact reviewed revision and the changed kept IDs in carry. A changed room that the generator would move is a conflict. This is a grid sample, not a room-program or engineering solver.",
    signature: "layoutSpaceRegion(ctx: ScriptContext, input: SpaceRegionLayout): SpaceRegionLayoutReport",
    example: kitExampleSource("native-space-region-options"),
    topics: ["space layout", "native placement options", "kept rooms", "retained space", "hand edits", "bounded generation", "review", "translate a room", "held rooms"],
  },
  {
    name: "building.redrawSpaceRegion",
    summary: "Review or stage replacement outlines for selected drawn spaces inside a rectangle on one native level. Name the level, selected spaces, and protected spaces in reads. The kernel checks the exact model revision again at apply and refuses side effects outside the selected IDs. Stage still requires the regular preview and approval.",
    signature: "redrawSpaceRegion(ctx: ScriptContext, input: SpaceRegionRedraw): SpaceRegionReview",
    example: kitExampleSource("guarded-space-redraw"),
    topics: ["space redraw", "region regeneration", "held room", "reviewed changes", "outlines"],
  },
  {
    name: "building.editSpace",
    summary: "With reads.all, `{ retrace: true }` repairs an unsplit room from its saved seed and current walls. Keeps the same space id and wall-following behavior. Refuses open rooms, unchanged boundaries and simultaneous redraw or level changes. Also edits an existing space's `number`, `name`, `level`, `outline`, `use` (catalog id such as `\"art_classroom\"` from `building.spaceUses`, `PinnedSpaceUse`, or `null` to clear), `occupants` (integer override or `null` to revert to the use's default density), `ceilingHeight`, `slabToSlab`, or `note`.",
    signature: "editSpace(ctx: ScriptContext, spaceId: string, changes: SpaceEditSpec): void",
    example: layout(`    const conf = building.space(ctx, { level: "L1", number: "101", name: "Conference", outline: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(18), y: units.ft(0) }, { x: units.ft(18), y: units.ft(20) }, { x: units.ft(0), y: units.ft(20) }] });\n    building.editSpace(ctx, conf, { use: "conference_meeting", occupants: 16 });`),
    topics: ["retrace room", "repair space boundary", "refresh room from walls", "edit space", "space", "occupants", "occupancy", "space use", "room", "change use", "change the use of a room", "assign a space use", "set room use"],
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
    summary: "Runs one calculation on the model as the script has it so far, and returns its values (each with key, value, unit and citations) or the reason it can't. Use the answer to decide edits: a pipe size, a slope, a breaker. Name the code edition (necEdition, plumbingEdition, fuelGasEdition; nec_edition, plumbing_edition and fuel_gas_edition, the names a refusal gives, work too). With none named, an NEC calculation uses the model's `code_of_record.electrical`, then its `jurisdiction`. A local electrical title or CEC and a year require an explicit NEC basis or matching adoption record. CSA C22.1, I.S. 10101, BS 7671 and IEC 60364 cannot select NEC tables. A recorded UPC cannot select IPC tables. Verify the base code and local amendments before choosing an edition for comparison. Name model-reading calculations in `reads.calc` so the host includes what they need. The run stops if the slice is incomplete.",
    signature: "calc(request: { calc: string; inputs: unknown; necEdition?: \"2020\" | \"2023\"; nec_edition?: \"2020\" | \"2023\"; plumbingEdition?: string; plumbing_edition?: string; fuelGasEdition?: string; fuel_gas_edition?: string; editions?: Record<string, string>; jurisdiction?: string; state?: string }): { ok: true; run: CalcRun } | { ok: false; reason: string }",
    example: route(DRAIN),
    topics: ["calculation", "calculate", "code edition", "NEC edition", "plumbing edition", "fuel gas edition", "size a drain", "pipe size", "duct size", "voltage drop", "service size", "pressure", "calc", "code has no tables", "Canadian Electrical Code"],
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
    example: kitExampleSource("riser-datum-taps"),
    topics: ["level", "datum", "datum level", "building story", "buildingStory", "story", "storey", "reference level", "beam datum", "ceiling level", "riser cut", "update_level"],
  },
  {
    name: "building.isBuildingStory",
    summary: "Whether a level is a building story: its own buildingStory when set, else what its name says (\"U.S. 4TH FLOOR BEAM\", \"B.O.JOIST\", \"T.O. STEEL\", \"TOS\", \"Ceiling\", \"Roof\" are datums; \"Level 4\", \"Basement\", \"Pool Deck\" are stories). Risers are cut and filed at building stories only. Read the levels (reads.levels).",
    signature: "isBuildingStory(ctx: ScriptContext, level: string): boolean",
    example: kitExampleSource("riser-datum-taps"),
    topics: ["level", "datum", "building story", "buildingStory", "story", "storey", "is datum", "riser"],
  },
  {
    name: "building.createPhase",
    summary: "Adds a construction phase right after another (`after`: id or name; null: first; absent: last); returns its id (default `phase-<name>`). When it lands before phases that already hold work, the preview reports what a view set to it won't draw and how to move work that already exists to an earlier phase. Site context (parcel, setback and easement zones, existing ground) is created in the first phase already, so later phases still draw it. One create_phase edit. Use reads: { all: true } to count all work the new phase hides.",
    signature: "createPhase(ctx: ScriptContext, spec: { name: string; after?: string | null; id?: string }): string",
    example: kitExampleSource("phasing"),
    topics: ["phase", "phasing", "create phase", "construction phase", "phase 1", "phase 2", "existing", "new construction", "demolition", "renovation", "create_phase", "hidden", "future", "4D"],
  },
  {
    name: "building.setPhases",
    summary: "Sets the phase elements are created in and, optionally, demolished in (phase ids or names; `demolished: null` clears it) as one set_element_phases edit. Put existing walls in \"Existing\", demolish in \"Phase 1\", build in \"Phase 2\". A demolition before creation is refused in words. Include organization in reads.kinds along with the target elements to use the saved phase order.",
    signature: "setPhases(ctx: ScriptContext, ids: readonly string[], spec: { created?: string; demolished?: string | null }): void",
    example: kitExampleSource("phasing"),
    topics: ["phase", "phasing", "existing", "demolish", "demolition", "phase created", "phase demolished", "set_element_phases", "renovation", "move to existing"],
  },
  {
    name: "building.phaseStatus",
    summary: "Where each element stands as of one phase (id or name), as a view set to that phase sees it: new, existing, demolished, temporary, future (created later: not drawn) or gone (demolished earlier: not drawn). Use it to check that a phased plan still draws the parcel, existing ground or walls you expect. Reads only. Include organization in reads.kinds along with the target elements to use the saved phase order.",
    signature: "phaseStatus(ctx: ScriptContext, ids: readonly string[], phase: string): Readonly<Record<string, \"new\" | \"existing\" | \"demolished\" | \"temporary\" | \"future\" | \"gone\">>",
    example: kitExampleSource("phasing"),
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
    summary: "A room found from the walls around a point: the kernel traces the enclosure and refuses an open room in words; returns the space's id. Supports optional `use` (catalog id or `PinnedSpaceUse`) and `occupants`. Walls ending at or below their level do not bound the room above. See room-rejoin-review. It traces the walls in the script's model, so read them (reads.kinds: [\"wall\"]) unless the script draws them first; the kit stops with \"you didn't read walls\" otherwise.",
    signature: "spaceInWalls(ctx: ScriptContext, spec: { level: string; inside: PlanPoint; number?: string; name?: string; use?: SpaceUseInput; occupants?: number; id?: string }): string",
    example: layout(`${WALLS}\n    building.spaceInWalls(ctx, { level: "L1", inside: { x: units.ft(15), y: units.ft(10) }, number: "101", name: "Office", use: "office_space" });`),
    topics: ["rooms from walls", "stem wall", "wall below floor", "room boundary", "find rooms", "room", "space", "trace rooms", "enclosure", "occupancy", "space use"],
  },
  {
    name: "building.wallGapRepairPreview",
    summary: "Finds one short straight wall-end extension that closes the room around the picked point, or explains why it cannot suggest one. Returns both wall ends, the measured gap, model records it would change, related records to review, and the existing move_line_end command. It never writes. Requires a complete model read so a partial slice cannot hide nearby walls or affected openings and spaces. See the wall-gap-review example.",
    signature: "wallGapRepairPreview(ctx: ScriptContext, spec: { level: string; inside: PlanPoint }): WallGapRepairPreview",
    example: layout('    const review = building.wallGapRepairPreview(ctx, { level: "L1", inside: { x: units.ft(9), y: units.ft(6) } });\n    ctx.report("Wall gap repair", review);'),
    topics: ["wall gap", "open room", "repair wall end", "room from walls"],
  },
  {
    name: "building.reviewHostedFinish",
    summary: "Review a strictly interior flat rectangular cloud finish in an exact saved native space, under one uncut native rectangular slab on the next story. Include reads.all and supply the clearance assumptions and revision. A reviewed receipt digest proposes one native ceiling with ordinary approval. No fixes, load path or structural capacity are designed. Save the worked example before running it with prepare=false. After approval, the section on G-915 cuts the finish at its level plus height.",
    signature: "reviewHostedFinish(ctx: ScriptContext, spec: HostedFinishSpec): HostedFinishResult",
    example: kitExampleSource("hosted-finish"),
    topics: ["ceiling", "room-hosted finish", "room ceiling", "ceiling under slab", "ceiling gap", "section", "upper slab", "headroom", "approval"],
  },
  {
    name: "building.ceiling",
    searchPhrases: ["open to structure", "open_to_structure", "exposed structure", "building ceiling"],
    summary: "A ceiling on a level at a height above it (`form`: flat ACT grid, soffit with vertical fascia skirt, cloud, sloped, or open_to_structure for a dashed plan boundary with no board in 3D or IFC) with optional real-scale ACT `grid` (`preset: \"2x4\" | \"2x2\"` or custom `spacingX`/`spacingY`, `origin`, `rotationDeg`), `material`, and `holes`; returns its id. `height` is its underside; `thickness` (absent: its type's, else 20 mm) grows up from there. Ceilings brought in from an IFC file keep the file's thickness.",
    signature: "ceiling(ctx: ScriptContext, spec: { level: string; outline: readonly PlanPoint[]; height: Measure; thickness?: Measure; space?: string; form?: \"flat\" | \"sloped\" | \"cloud\" | \"soffit\" | \"open_to_structure\"; grid?: CeilingGridSpec; holes?: readonly (readonly PlanPoint[])[]; slope?: { directionDeg: number; pitch: number }; reference?: PlanPoint; typeId?: string; material?: string; id?: string }): string",
    example: layout(`${WALLS}\n    const office = building.spaceInWalls(ctx, { level: "L1", inside: { x: units.ft(15), y: units.ft(10) }, number: "101", name: "Office" });\n    const inside = [{ x: units.ft(1), y: units.ft(1) }, { x: units.ft(29), y: units.ft(1) }, { x: units.ft(29), y: units.ft(19) }, { x: units.ft(1), y: units.ft(19) }];\n    const ceiling = building.ceiling(ctx, { level: "L1", space: office, form: "flat", grid: { preset: "2x4", origin: { x: units.ft(1), y: units.ft(1) } }, material: "architecture.act_ceiling", outline: inside, height: units.ft(9) });\n    ctx.report("Ceiling", ceiling);`),
    topics: ["ceiling", "ceilings", "ceiling hole", "ceiling cutout", "small ceiling opening", "ceiling height", "ceiling thickness", "ceiling grid", "ceiling tile", "2x4", "2x2", "sloped ceiling", "soffit", "cloud", "acoustic tile", "gypsum ceiling", "reflected ceiling"],
  },
  {
    name: "building.setCeilingThickness",
    summary: "Set an existing ceiling's own thickness, up from its underside: its height (the underside a room reads) stays where it is. `null` takes its own thickness away, so it is drawn 20 mm thick as before. Drawn in 3D, the mesh export and IFC export.",
    signature: "setCeilingThickness(ctx: ScriptContext, ceilingId: string, thickness: Measure | null): void",
    example: kitExampleSource("ceiling-thickness"),
    topics: ["ceiling", "ceiling thickness", "thick", "board", "acoustic tile", "gypsum ceiling", "ifc import", "resize"],
    searchPhrases: ["make the ceiling thicker", "change ceiling thickness", "set ceiling board thickness"],
  },
  {
    name: "building.layers",
    summary: "A wall's, slab's or roof's material layers, exterior (or top) layer first: each layer's material, its `color` and `opacity` (an IFC import keeps the file's), thickness and function, the face a wall's first layer is on (`exteriorSide`), and `fits`: the layers add up to its thickness within 10 mm, or 2 % of a thicker element (the check an IFC import makes before keeping a file's layers, and an IFC export before saying where they lie). Its own layer set, else its type's; null when it names none.",
    signature: "layers(ctx: ScriptContext, elementId: string): ElementLayers | null",
    example: kitExampleSource("ifc-layers"),
    topics: ["layers", "material layers", "layer set", "assembly", "build-up", "ifc import", "ifc export", "exterior side", "wall layers", "slab layers", "material colour", "ifc colours"],
    searchPhrases: ["what layers does this wall have", "read wall build-up", "layers from ifc", "what colour did this ifc material come in"],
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
    name: "building.thermalShellFromLink",
    summary: "Turns a linked IFC's walls, doors, windows and rooms on one level into a native analytical thermal shell, for a model whose architecture is only a link: `building.spaceBoundaries`, `thermal.compileEpJson` and `mechanical.designDayLoads` then have closed rooms to read. It leaves out walls that are too thin, too low or on another floor, squares up near-axis walls, merges side-by-side layers and end-to-end pieces, moves wall ends onto the wall they meet, hosts the doors and windows that face outside (`openings: \"all\"` for every one), traces one space per linked room (name, number and the linked GlobalId kept), and adds a floor and a roof from the outline. Deterministic. The result says what it did: `dropped` (walls and openings with a reason each), `merged`, `snapped`, `openEnds`, `notClosed` (linked rooms with no space, and why), `shared` (two linked rooms in one traced room) and `unassignedRooms`; report `summary` (the lists can pass the 16 KB report cap). Everything made carries `values[\"analytical.stand_in\"] = true` with `analytical.source_model` and `analytical.source_ids` (the linked GlobalIds): clash checks leave a stand-in out of every pair, because the linked element is the solid that is built; real walls still clash. Clear the value with `ctx.edit({ type: \"set_element_values\", … })` to make one a real wall. Reads the link where the run has linked geometry; elsewhere pass `linked: { walls, openings, spaces }`, the rows `ctx.model.linkedWalls({ levelId })`, `linkedOpenings` and `linkedSpaces` returned in a report script. Run once per level; a second run on a level with stand-ins from the same link is refused. Read `wall` and `space` (or `reads: { all: true }`). Stand-in geometry for loads: check build-ups, glazing and room uses before relying on results.",
    signature: "thermalShellFromLink(ctx: ScriptContext, spec: ThermalShellFromLinkSpec): ThermalShellResult",
    example: kitExampleSource("thermal-shell-from-linked-ifc"),
    topics: ["thermal shell", "linked ifc", "linked model", "linked architecture", "analytical stand-in", "analytical model", "energy model from a link", "loads from a link", "rooms from linked walls", "trace linked walls", "stand-in wall"],
    searchPhrases: ["thermal shell from linked IFC", "loads from linked architecture", "energy model from linked ifc walls", "copy linked walls for loads", "linked ifc has no thermal zones", "compileEpJson zero zones linked ifc", "analytical stand-in wall clash", "native walls duplicate linked walls clash", "spaces from linked IfcSpace", "trace rooms from linked model", "architecture is only a linked IFC and I need rooms for loads", "no native walls, the architect's model is linked", "heating and cooling loads when the building is a linked IFC"],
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
    summary: "Sets or updates geographic location (WGS84 lat/lon/elevation/timeZone), pinned climate/weather ref, and summer/winter design-day conditions on the model's site (`set_site_location`). Accepts typed `@permitzip/bim-units` measures for elevation, temperatures, and wind speed. Supply `enthalpy` on the SI 0 °C datum (kJ/kg) or `enthalpyBtuLb` on the ASHRAE IP 0 °F datum, never both.",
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
    example: kitExampleSource("native-subsystem-layout"),
    topics: ["subsystem", "native equipment", "service zone", "assembly"],
  },
  {
    name: "equipment.reviewSubsystemAssembly",
    summary: "Review named service boundaries between separately defined native subsystem groups. A member belongs to one group and a connector can be assigned to only one boundary. Every declared boundary must have verified geometry and a reciprocal native connection for the assembly to pass. Reports its observed model revision; does not place, route or join anything.",
    signature: "reviewSubsystemAssembly(ctx: ScriptContext, input: NativeSubsystemAssembly): NativeSubsystemAssemblyReceipt",
    example: kitExampleSource("native-subsystem-layout"),
    topics: ["subsystem assembly", "boundary", "native connectors", "reciprocal route", "service"],
  },
  {
    name: "equipment.reviewSubsystem",
    summary: "Reviews exact type, zone, mount, world connector pose and opening profile. Reports geometry separately from native continuity: alignment alone is unjoined, incompatible geometry never passes review, and an absent path is not a connection. Read levels and the part, part_type, run_segment, run_fitting and mep_system kinds or exact IDs.",
    signature: "reviewSubsystem(ctx: ScriptContext, recipe: NativeSubsystemRecipe): NativeSubsystemReceipt",
    example: kitExampleSource("native-equipment-interface"),
    topics: ["subsystem", "connector", "route evidence", "service zone"],
  },
  {
    name: "equipment.place",
    summary: "Pass `curb` with `onSlab` to stand the part on a curb or stand of that height: the base is seated at the slab top plus the curb, the curb is drawn under the footprint and stored on the part. It states how high the part stands, not what holds it up. Pass definition from a custom part builder alongside its type ID. On a wall face, the origin is the back of the part and local +Y faces the room. Centre a box at y equal to half its width to keep it outside the wall. Places one part (equipment, a fixture, a device) on a level; its connectors are route ends (`placed.connector(\"supply\")`). Pass `onWall` (`{ wall, along?, side?, toward?, offset? }` or `\"nearest\"`) to mount wall-hosted devices flush on the wall finish face with local `+Y` into the room so annotative symbols stay outside the wall thickness and follow wall edits. `height` is the part's base above the level; for the built-in panelboards and switchboards at version 3 (`builtin:panelboard-125-208-1ph@3`, `builtin:panelboard-225-480@3`, `builtin:panelboard-225-mcb@3`, `builtin:panelboard-225-480-mcb@3`, `builtin:switchboard-800-480@3`) that is the bottom of the enclosure, so a 30 in. load center with its top at 6'-6\" takes `height: units.in(48)`. Version 1 of those types drew the enclosure 300 mm above `height` and had no NEC 110.26(E) dedicated space; it stays readable for models that placed it, and placing it reports which version is current. Version 2 uses the enclosure bottom and keeps its earlier overhead-only check ending at a suspended ceiling. Version 3 checks dedicated space in the equipment footprint (floor to 6 ft above the enclosure or to the lower structural ceiling, including the space above removable tiles), so checks.clashes types ['dedicated_space'] flags a duct or pipe in it. Their working space (NEC 110.26(A)) is in front of the door: the part's +Y side, which the clearance data names face \"left\" (part frame: x along the part, y to its left). `onSlab` (a slab id) makes the slab its host. Over an opening in that slab its footprint decides: a curb or base whose edge bears on the slab round the opening (an exhaust fan over a shaft, a roof hatch) stands on the slab, and checks.clashes types ['placement'] passes it (an info note when the opening runs out past the footprint); one with none of the slab under its footprint is a floating-equipment warning that it is over an opening in its host slab, told apart from a host that is gone (see the fan-over-shaft-opening example). `values` names the type's instance parameters: a name it lacks is refused before any edit, saying what the type takes and how to declare it (an air terminal drawn with `parts.part` gets `airflow` and `room` from `part.terminalParams()`). Wall caps and intake hoods (`builtin:wall-cap-4@1`, `builtin:intake-hood-6@1`) mount on the outside face of a wall with `onWall: { wall, along, side }`. A part on a wall face is held up by that wall, on either face: checks.clashes types ['placement'] never reads it as outside the building, and touching that face is no clash. So is a part placed free (with `at` and `rotationDeg`, no `onWall`) whose body touches the outside face of a wall within tolerance_in: an eave bracket row, a pergola's ledger, a sunshade (example `facade-bracket-placement`). For a sill pan or frame anchor, set the boolean type parameter `opening_accessory` to true with `PartBuilder.param` (example `window-trim-on-wall-face`). The part must fit the rough opening in its host wall. Other parts still clash with a window or door, even when wall-mounted.",
    signature: "place(ctx: ScriptContext, spec: { level: string; type: string; definition?: PartTypeDefinition; at?: PlanPoint; height?: Measure; rotationDeg?: number; mount?: Exclude<SubsystemMount, \"as_drawn\">; mark?: string; values?: Record<string, string | number | boolean>; onSlab?: string; curb?: Measure; onWall?: WallMountSpec | \"nearest\"; zone?: string; id?: string }): PlacedPart",
    example: route(`    const rtu = equipment.place(ctx, { level: "L1", type: "acme.rtu.10t", at: { x: units.ft(20), y: units.ft(10) }, mark: "RTU-1" });\n    routes.along(ctx, { level: "L1", domain: "duct", size: routes.rect(units.in(20), units.in(12)), system: { id: "sa-1", kind: "supply_air" }, from: rtu.connector("supply"), points: [{ x: units.ft(20), y: units.ft(0) }] });`),
    topics: ["inline definition", "pull station", "place equipment", "rooftop unit", "rtu", "water heater", "panel", "fixture", "device", "wall mount", "wall face", "window trim", "window surround", "sill pan", "facade trim", "wall host", "onWall", "onSlab", "curb", "stand", "equipment stand", "water heater stand", "raised equipment", "slab host", "over an opening", "receptacle", "switch", "connect equipment", "library part", "built-in part", "panel mounting height", "panelboard height", "bottom of enclosure", "dedicated space", "NEC 110.26", "values", "has no parameter", "wall cap", "sidewall register"],
  },
  {
    name: "equipment.hostOnWall",
    summary: "Re-hosts existing placed parts flush onto a wall finish face (`wall_face` host), moving and orienting each part onto the finish face (`\"nearest\"` snaps each part to its closest wall) so wall-anchored symbols clear the wall thickness and follow future wall edits. A flush back box needs a wall_face type with positive length type parameters wall_recess_width, wall_recess_height and wall_recess_depth. Optional signed length wall_recess_offset shifts the recess centre vertically from the insertion point (default 0, positive up). The pocket must fit on one face, clear of openings. See example wall-recess.",
    signature: "hostOnWall(ctx: ScriptContext, partIds: string | readonly string[], onWall?: WallMountSpec | \"nearest\", opts?: { maxDistance?: Measure }): readonly { partId: string; wallId: string; side: 1 | -1; stationMm: number }[]",
    example: layout(`    const w = building.wall(ctx, { level: "L1", from: { x: units.ft(0), y: units.ft(0) }, to: { x: units.ft(20), y: units.ft(0) } });\n    const r = equipment.place(ctx, { level: "L1", type: "builtin:duplex-receptacle@1", at: { x: units.ft(6), y: units.ft(0.5) }, height: units.in(18), mark: "R-1" });\n    equipment.hostOnWall(ctx, r.id, { wall: w, toward: { x: units.ft(6), y: units.ft(4) } });`),
    topics: ["wall host", "wall face", "rehost", "hostOnWall", "receptacle", "switch", "flush on wall", "mount on wall", "wall recess", "recessed box", "flush outlet", "recessed device", "wall pocket", "back box", "flush receptacle", "wall_recess_offset", "wall_recess_depth"],
  },
  {
    name: "equipment.hostOnLinkedWall",
    summary: "Snap existing parts to the nearest wall face in a specific linked IFC instance. Use linkedModelId from ctx.model.linkedWalls(), optional wall globalId, toward for room side, and maxDistance (default 1500 mm). Keeps each ID and height. Stores a linked_wall_face snapshot. Review and rehost after a link update. Check openings and field clearances separately.",
    signature: "hostOnLinkedWall(ctx: ScriptContext, partIds: string | readonly string[], opts: { linkedModelId: string; globalId?: string; toward?: PlanPoint; maxDistance?: Measure }): readonly { partId: string; linkedModelId: string; globalId: string; side: 1 | -1; stationMm: number; distanceMm: number }[]",
    example: layout(`    const device = ctx.model.ofKind("part").find(p => p.mark === "R-IFC");
    if (!device || !ctx.model.linkedWalls({ modelId: "showcase-architecture" }).length) {
      ctx.report("IFC seat", "Open Showcase with the linked studio IFC.");
      return;
    }
    ctx.report("IFC seat", equipment.hostOnLinkedWall(ctx, device.id, {
      linkedModelId: "showcase-architecture", maxDistance: units.in(6),
    }));`, '{ levels: true, linked: true, kinds: ["part", "part_type"] }'),
    topics: ["linked wall", "IFC wall", "snap outlet", "rehost", "linked wall face", "receptacle", "switch", "mount existing parts", "linked_wall_face", "hostOnLinkedWall"],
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
    example: layout(`    const level = building.level(ctx, { name: "Level 1", elevation: units.ft(0) });\n    const placed = equipment.place(ctx, { level, type: "builtin:disconnect-fused-60-480@1", at: { x: units.ft(8), y: units.ft(4) }, mark: "P2", values: { panel_name: "P2" } });\n    equipment.changeType(ctx, { parts: placed.id, type: "builtin:panelboard-225-mcb@3" });`),
    topics: ["change type", "panelboard", "swap disconnect", "single line", "symbol", "equipment type"],
  },
  {
    name: "equipment.setHost",
    summary: "Stands placed parts on a slab or roof (`onSlab`), or takes them off it (`null`), with an optional curb or stand height (`curb`; `null` removes it, absent keeps it). Each part is seated at the slab's top plus its curb (`set_part_host`), keeps its id, mark and connections, and is refused over an opening with no slab under it. It states how high a part stands, not what holds it up.",
    signature: "setHost(ctx: ScriptContext, spec: { parts: string | PlacedPart | readonly (string | PlacedPart)[]; onSlab: string | null; curb?: Measure | null }): void",
    example: kitExampleSource("equipment-curb"),
    topics: ["curb", "stand", "equipment stand", "water heater stand", "raised equipment", "host", "onSlab", "set_part_host", "move onto slab", "change curb height", "remove curb", "seat on slab"],
  },
  {
    name: "equipment.setClass",
    summary: "Gives placed parts a class, or clears it with `classId: null` (`set_element_class`): the `parts` named, and every part placed so far of a part `type`. Include \"part\" and \"part_type\" in reads.kinds to class every part of a type. Use it to say a part is building structure: a frame column, rafter, base or cap plate, brace rod, purlin or girt drawn as a part (a supplier's frame brought in as `generic` part types) takes `\"struct.framing_part\"`. One answer everywhere: it draws under Structure, lists under that class, and `checks.clashes` reads it as an obstacle like a column or beam, so a duct or a unit through it is still `clash-hard` (held to the structure clearance), while the part standing in a wall or bolted to the next frame piece is not a clash. A `generic` part nobody classed checks as before. The class is each part's own: class parts placed later again. Frame piece against frame piece is not checked for parts (`struct.member_clash` reads beams and columns, which have an axis and ends). Returns the ids it classed.",
    signature: "setClass(ctx: ScriptContext, spec: { parts?: string | PlacedPart | readonly (string | PlacedPart)[]; type?: string; classId: string | null }): readonly string[]",
    example: kitExampleSource("structural-frame-parts"),
    topics: ["structural part", "part is structure", "mark part as structure", "frame part", "framing part", "struct.framing_part", "set_element_class", "element class", "class", "classify", "steel frame", "metal building", "base plate", "cap plate", "brace rod", "rod bracing", "purlin", "girt", "part in wall", "obstacle", "generic part"],
  },
  {
    name: "equipment.changeLevel",
    summary: "Moves placed parts (equipment, fans, heat pumps, terminals, fixtures, devices) to another level in one edit (`set_part_level`). Each keeps its id, type, mark, values, plan position, rotation, the service links it feeds or is served by, and the runs joined to it. `keep: \"offset\"` (default) keeps its height above the level, so it goes up or down with the level change and a plumb riser joined to it stretches or shrinks; `keep: \"elevation\"` keeps where it is in the building and works out its height above the new level. `onSlab` names the slab it stands on at the new level (null: none); left out, its host is kept, and a part that stood on its slab is refused if it wouldn't still stand on it. A level duct or pipe, or a fitting, joined to it that would have to move with it and stay on the old level is refused, naming the connector and the run. Returns each part's new height above the level and elevation, mm. Not delete-and-place: nothing is rebuilt (example `change-level`).",
    signature: "changeLevel(ctx: ScriptContext, spec: { parts: string | PlacedPart | readonly (string | PlacedPart)[]; level: string; keep?: \"offset\" | \"elevation\"; onSlab?: string | null }): { levelId: string; keep: \"offset\" | \"elevation\"; parts: readonly { id: string; fromLevelId: string; offsetMm: number; elevationMm: number }[] }",
    example: kitExampleSource("change-level"),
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
    example: kitExampleSource("issue-variants"),
    topics: ["issue variants", "owner", "submission", "drawing set", "scope", "preflight"],
  },
  {
    name: "documents.deliverableMatrix",
    summary: "Expand the declared deliveries by phase and discipline. Distinguish missing, waived, received and reviewed against exact artifact pins (with optional verified document evidence anchors). Signed standing is reserved for the trusted host and cannot be supplied by a script.",
    signature: "deliverableMatrix(ctx: ScriptContext, template: DeliverableTemplate, evidence?: DeliverableEvidence): DeliverableMatrix",
    example: kitExampleSource("deliverable-matrix"),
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
    example: kitExampleSource("phase-readiness"),
    topics: ["phase readiness", "freeze", "prerequisite", "blocked", "handoff", "path to readiness"],
  },
  {
    name: "documents.issuedDeliverableReceipt",
    summary: "Use a retained drawing-set manifest and the digest from its exact issued page to cite receipt of the sheet. Being issued does not mean signed.",
    signature: "issuedDeliverableReceipt(scope: DeliverableScope, manifest: IssuedDeliverableSheetManifest, file: { readonly modelId: string; readonly sheetId: string; readonly digest: string }): DeliverableReceipt",
    example: kitExampleSource("deliverable-matrix"),
    topics: ["deliverable", "issue manifest", "exact sheet receipt", "digest", "drawing set"],
  },
  {
    name: "documents.technicalRoomFit",
    summary: "Compares two named native plan regions against the same placed equipment, orientation, named inlets, service clearance geometry and pinned drawing basis. Measures plan containment only and explicitly reports what cannot be checked.",
    signature: "technicalRoomFit(ctx: ScriptContext, input: TechnicalRoomFitSpec): TechnicalRoomFitReport",
    example: kitExampleSource("technical-room-fit"),
    topics: ["technical room", "equipment fit", "space", "service clearance", "inlet", "plan variants"],
  },
  {
    name: "documents.titleBlockDefinition",
    summary: "Set `borderStyles` for left, top, right, bottom and strip independently (solid, dashed or hidden). Omitted edges stay solid. See `sheet-guides`. Validates a right- or bottom-edge graphic `TitleBlockDefinition` (accepts `Measure` or mm) with composable vector `graphic` slots and `{field}` bindings for `documents.sheet` / `documents.setSheet`. A graphic panel takes `images` (a logo: a PNG/JPEG `data:` URI of at most 64,000 characters, at most 4 a panel, top-left `x`/`y` in mm from the panel's top-left, y down, and a `width` and/or `height`; the other follows the picture's shape), printed in its own colours under the panel's linework and cut to the panel (example `sheet-cover-logo`). `fonts` take only faces the host serves (`documents.titleBlockFonts`).",
    signature: "titleBlockDefinition(spec: TitleBlockDefinitionSpec): TitleBlockDefinitionRef",
    example: layout(`    const tb = documents.titleBlockDefinition({ orientation: "bottom", stripHeight: units.mm(55), slots: [{ kind: "graphic", texts: [{ field: "sheet_number", x: 10, y: 34, capMm: 10 }] }] });\n    documents.sheet(ctx, { number: "A-101", name: "Plan", titleBlockRow: tb });`),
    topics: ["title block", "graphic title block", "bottom title block", "sheet border", "dashed border", "hide sheet frame", "binding margin", "title block logo", "title block image", "logo in title block", "panel picture"],
  },
  {
    name: "documents.placePdf",
    summary: "Place a vector PDF page on a drawing sheet. Supply a PDF data URI (up to 1,000,000 characters), 1-based page, full rotated page aspect (width / height), paper position and printed width. Crop margins are fractions removed from the four displayed edges. Returns the figure ID. Use documents.exportModel for PDF output.",
    signature: "placePdf(ctx: ScriptContext, sheet: string, spec: SheetPdfSpec): string",
    example: kitExampleSource("sheet-pdf"),
    topics: ["place pdf", "pdf page", "crop pdf", "manufacturer detail", "cut sheet", "insert pdf", "pdf on sheet", "vector pdf"],
  },
  {
    name: "documents.placeImage",
    summary: "Places a picture (a logo, a stamp graphic, a photo) on a sheet, kept in the model so it prints in the sheet SVG, the PDF, Print Proof's scene and the editor with no workspace file. `at` is its top-left corner in paper mm from the sheet's top-left, y down (the frame `documents.place` uses). Give `width` and/or `height`: one given, the other follows the picture's shape; both, it fits inside that box from its top-left (`keepAspect: false` stretches it). `uri` is a `data:image/png;base64,…` or `data:image/jpeg;base64,…` URI of at most 200,000 characters (about 145 KB); SVG is refused (a PDF embeds PNG and JPEG only: export the logo as a PNG at about 300 dpi). The picture prints in its own colours (greyed on a black-only print) under the sheet's linework; the rest of the sheet stays black on white. Returns `{ id, widthMm, heightMm, widthPx, heightPx, dpi }` (example `sheet-cover-logo`).",
    signature: "placeImage(ctx: ScriptContext, sheet: string, spec: SheetImageSpec): PlacedSheetImage",
    example: kitExampleSource("sheet-cover-logo"),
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
    name: "documents.alignmentGuides",
    summary: "Get visible title block alignment guides for snapping on a sheet in paper mm. Returns null when hidden. Set alignmentGuides on documents.titleBlockDefinition (columns, rows, centerlines and optional headerOffsetMm), then showAlignmentGuides on documents.sheet or documents.setSheet. Built-in default is four columns and two rows. Use any pair of boundaries for a multi-column span. Guides never print.",
    signature: "alignmentGuides(ctx: ScriptContext, sheet: string): { columns: readonly number[]; rows: readonly number[]; columnCenters: readonly number[]; rowCenters: readonly number[]; headerRows: readonly number[] } | null",
    example: kitExampleSource("sheet-guides"),
    topics: ["alignment guides", "sheet guides", "column boundaries", "column centerlines", "four columns", "snap to guides", "hide guides", "title block guides"],
  },
  {
    name: "documents.sheet",
    summary: "Creates a sheet (number, name, `titleBlock` or `titleBlockRow`, title block `fields`, optional `discipline`, `group`, `sortOrder`); returns its id. A number takes up to 40 characters, a name up to 200 (a view's name up to 120); bim_check_output warns about a longer literal before the run. `discipline` takes the same ids as a view (`architecture`, `structure`, `civil`, `mechanical`, `plumbing`, `electrical`, `fire_protection`, `general`, and add-ons' ids); an id the model doesn't know is refused with the closest ones (`structural` → `structure`). Built-ins: ARCH D (default), ANSI B, ISO A0–A4 (`iso_a0_mutinybim`..`iso_a4_mutinybim`). A long name or field value fits its title block slot: it wraps at word boundaries where the slot has room, then shrinks to no less than 1.8 mm text, the same on screen and in the PDF; one that still does not fit prints cut short and `documents.proofSheet` reports `title_block_overflow` (example `title-block-fit`).",
    signature: "sheet(ctx: ScriptContext, spec: { number: string; name: string; titleBlock?: TitleBlock; showAlignmentGuides?: boolean; titleBlockRow?: TitleBlockDefinitionRef; fields?: Record<string, string>; discipline?: string; group?: string; sortOrder?: number; id?: string }): string",
    example: layout(`    documents.sheet(ctx, { number: "M-101", name: "Mechanical plan, Level 1", titleBlock: "iso_a1_mutinybim", discipline: "mechanical", group: "Mechanical", sortOrder: 401 });`),
    topics: ["sheet", "drawing", "title block", "sheets", "sheet group", "sheet discipline", "discipline id", "structure", "structural", "sort order", "ISO 216", "DIN A", "title block fields", "long project name", "long sheet title", "text fit", "wrap", "shrink"],
  },
  {
    name: "documents.setSheet",
    summary: "Updates a sheet's number, name, `titleBlock`, `titleBlockRow` (`null` clears custom row), fields, revisions, or `discipline` / `group` / `sortOrder`. A new `discipline` must be an id the model may store (`structure`, not `structural`); a sheet keeps a discipline it already carries.",
    signature: "setSheet(ctx: ScriptContext, sheetId: string, changes: { number?: string; name?: string; titleBlock?: TitleBlock; showAlignmentGuides?: boolean; titleBlockRow?: TitleBlockDefinitionRef | null; fields?: Record<string, string>; fieldReplace?: Record<string, readonly TextReplaceOp[]>; revisions?: readonly { number: string; date: string; description: string }[]; revisionPatch?: { upsert?: readonly { number: string; date: string; description: string }[]; remove?: readonly string[]; replace?: readonly { number: string; replace: readonly TextReplaceOp[] }[] }; discipline?: string | null; group?: string | null; sortOrder?: number | null }): void",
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
    summary: "Lists normalized `SheetSummary` metadata (`id`, `number`, `title`, `discipline`, `group`, `sortOrder`, `titleBlock` (the one it prints with: a library title block's name, else the built-in id), `titleBlockSource`, `titleBlockRow`, `paperMm`, `fields`, `viewportCount`) for every live sheet. Default report order puts explicit `sortOrder` values first. Ties and unranked sheets follow drawing-set order. Use `{ order: \"number\" }` to match the sheet browser and default print order throughout.",
    signature: "sheets(ctx: ScriptContext, options?: { readonly order: \"report\" | \"number\" }): readonly SheetSummary[]",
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
    summary: "Stagger overlapping grid bubbles with `gridHeadOffsets` (grid IDs to signed paper lengths, e.g. { g: units.mm(6) }, both ends, positive to the right looking along the grid, {} resets). Changes a view's `viewTopRef` (\"level_above\" | \"associated_level\" | \"unlimited\"), `viewTop`/`cutHeight`/`viewBottom`/`viewDepth`, `browserGroup`, `sortOrder`, detail level (coarse/medium/fine), visual style, annotative `symbolScale` (0.5–3.0), inline service codes, `offsetStackedRuns`/`stackedRunSpacingMm`/`stackedRunCallout` (stacked-run offsets & chase callouts), `showReferenceDisciplines`, scale, discipline, per-category/service graphics overrides (incl. singleLineBelow), drafting visibility (`hideDrafting`), or partial live-diagram `diagramHints` (merged into `view.props.diagram.hints`, e.g. `compact`, `maxWidthMm`, `labels`, `textOffsets`, `pins`; refused on non-diagram views). `siteImagery` (floor plans: the site aerial under the linework and on its sheets; `true`, `{ opacityPct, halftone }`, or `null`); `hideDrafting: [\"tags\"]` hides equipment labels & marks; granular toggles (`\"run_labels\"`/`\"pipe_labels\"`, `\"run_insulation\"`, `\"part_marks\"`, `\"space_labels\"`/`\"room_labels\"`, `\"explicit_tags\"`) hide classes independently; enlarged-plan callouts stay until `\"callouts\"` is listed. Under-slab views use negative `viewBottom` and `viewDepth >= 0`. `locked: true` on a saved 3D view freezes its camera, projection and crop box (its scale stays free), so it takes notes, tags and dimensions that print with it on any sheet; a locked view refuses a camera change until `locked: false` (see the annotated-3d-detail example). `references` sets how linked models draw in the view, per link (`linkedPlacementId ?? linkedModelId`): `{ arch: { visible: true, halftone: true, categories: { IFCCOVERING: { visible: false } } } }` hides that IFC category; each link named replaces its display, `null` resets it, links left out keep theirs. An option setView doesn't read is refused with the closest real one, never saved as an empty edit.",
    signature: "setView(ctx: ScriptContext, viewId: string, changes: ViewChanges): void",
    example: layout(`    const plan = documents.planView(ctx, { level: "L1", name: "Level 1 - Plumbing", discipline: "plumbing" });\n    documents.setView(ctx, plan, { viewTopRef: "level_above", viewBottom: units.ft(-4), viewDepth: units.ft(0), browserGroup: "Plumbing", sortOrder: 300, detailLevel: "medium", showLineCodes: true, offsetStackedRuns: true, stackedRunSpacingMm: 1.8, stackedRunCallout: true, scale: 48 });\n    documents.setView(ctx, plan, { hideDrafting: ["tags"] });\n    // Linked architect's model: hide its ceilings and finishes in this plan.\n    documents.setView(ctx, plan, { references: { arch: { visible: true, halftone: true, categories: { IFCCOVERING: { visible: false } } } } });`),
    topics: ["view", "view range", "under-slab", "viewBottom", "viewDepth", "viewDepthMm", "level above", "browser group", "sort order", "detail level", "symbolScale", "annotative", "category overrides", "single line", "double line", "schematic", "line code", "stacked runs", "offsetStackedRuns", "stackedRunSpacingMm", "stackedRunCallout", "wall chase", "chase tag", "schematic offset", "section references", "tags", "callouts", "hide drafting", "enlarged plan", "diagramHints", "diagram hints", "compact", "maxWidthMm", "run_labels", "pipe_labels", "run_insulation", "part_marks", "space_labels", "room_labels", "explicit_tags", "hide pipe labels", "hide room labels", "hide insulation", "site imagery", "aerial", "ortho underlay", "lock view", "locked 3d view", "annotate 3d view", "freeze camera", "references", "linked model display", "hide linked category", "IFCCOVERING"],
  },
  {
    name: "documents.hideLinkedElements",
    summary: "Hides linked IFC elements in one view, one by one, by GlobalId: an old rooftop unit modelled as an IfcBuildingElementProxy goes, while the trees, trim and gutters of that same category still draw. For a row from `ctx.model.linkedElements()`, use `row.linkedPlacementId ?? row.linkedModelId` for `link` and `[row.globalId]` for `globalIds`. Merges with what the view already hides and keeps the link's other display settings. Works in plans, sections, elevations and 3D views: the editor's 3D and plan canvas, printed plans and sections, printed 3D views, `renderView` and `renderSheet` all leave them out. At most 1,000 per linked model in one view; hide a whole IFC category with the view's linked model display instead. Returns the GlobalIds the view now hides for that link. The editor's right-click › Hide in this view (3D and saved plans) saves the same record; Show all on the linked model's card brings them back. Worked example: `hide-linked-elements`.",
    signature: "hideLinkedElements(ctx: ScriptContext, viewRef: string, spec: { link: string; globalIds: readonly string[] }): readonly string[]",
    example: layout(`${WALLS}\n    const v = documents.view3d(ctx, { name: "Roof coordination 3D", lookFrom: "south_west" });\n    // The old rooftop unit proxy in the architect's file; other proxies stay.\n    const hidden = documents.hideLinkedElements(ctx, v, { link: "arch", globalIds: ["1Rtu0old0Proxy00000001"] });\n    ctx.report("Hidden in the view", hidden);`),
    topics: ["linked", "linked elements", "hide linked element", "hide element", "hide in view", "ifc", "GlobalId", "IfcBuildingElementProxy", "proxy", "stale object", "superseded", "rooftop unit", "linked model display", "visibility", "hideLinkedElements"],
  },
  {
    name: "documents.showLinkedElements",
    summary: "Shows linked IFC elements a view hides one by one (`documents.hideLinkedElements`) again: name them in `globalIds`, or leave it out to show every one of that link. Returns the GlobalIds the view still hides for that link.",
    signature: "showLinkedElements(ctx: ScriptContext, viewRef: string, spec: { link: string; globalIds?: readonly string[] }): readonly string[]",
    example: layout(`${WALLS}\n    const v = documents.view3d(ctx, { name: "Roof coordination 3D", lookFrom: "south_west" });\n    documents.hideLinkedElements(ctx, v, { link: "arch", globalIds: ["1Rtu0old0Proxy00000001", "1Rtu0old0Proxy00000002"] });\n    const still = documents.showLinkedElements(ctx, v, { link: "arch", globalIds: ["1Rtu0old0Proxy00000002"] });\n    ctx.report("Still hidden", still);`),
    topics: ["linked", "show linked element", "unhide", "show in view", "ifc", "GlobalId", "hidden linked elements", "showLinkedElements"],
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
    summary: "A saved 3D view with its 3D crop box, live projection (`perspective` or `orthographic`), and camera (`lookFrom` corner/side preset or explicit `eye`/`target`, vertical lens angle `fovDeg` in 5–120°, and `orthoHeight`). `fitElements` (or `fitRegion`) fits the crop box to those elements, grown to the levels and grid lines around them, and the camera aims at that box; give an explicit `cropBox` instead to set it exactly. With neither, the box is the whole model: its plan extent, from a foot under its deepest body (a basin, pit, sump or footing set below the lowest level; otherwise a foot under the lowest level) up to a storey above its top level (or a foot past anything higher). Printed and rendered, it clips to the box, draws floor slabs (with their holes and slopes), roofs and ceilings as solids whose edges print and which hide what is behind them, and shows linked models as halftone context. To include a linked ceiling above the crop midpoint, set `references` by link or model ID, e.g. `{ arch: { visible: true, halftone: true, categories: { IFCCOVERING: { visible: true } } } }`. The same override works for IFCSLAB, IFCROOF and IFCPLATE. The printed context uses approximate outlines. Returns the view's id. Worked examples: `pipe-iso-in-context`, `printed-3d-floors`. Lock it (`documents.setView(ctx, v, { locked: true })`) to annotate it: `drafting.note`, `documents.tag` / `documents.autoTag` and `documents.dimension` then take its id, and the annotation prints with the view wherever it is placed (annotated-3d-detail example).",
    signature: "view3d(ctx: ScriptContext, spec: View3dSpec): string",
    example: layout(`${WALLS}\n    const v = documents.view3d(ctx, { name: "South-East Perspective", lookFrom: "south_east", fovDeg: 55, projection: "perspective" });\n    const sheet = documents.sheet(ctx, { number: "A-501", name: "3D Views" });\n    documents.place(ctx, sheet, v, { x: units.mm(420), y: units.mm(300) });`),
    topics: ["view", "3d view", "camera", "perspective", "orthographic", "field of view", "fov", "isometric", "3d crop box", "fit elements", "pipe iso", "coordination iso", "linked model context", "zoom to selection", "printed 3d view", "hidden line", "floor in 3d", "roof in 3d", "ceiling in 3d", "linked ceiling", "overhead ceiling", "print linked ceilings", "linked category visibility", "IFCCOVERING", "overhead slab", "linked roof in 3d", "annotate 3d view", "annotated isometric", "equipment detail", "lock view", "note on 3d view", "tag in 3d view", "dimension in 3d view"],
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
    name: "documents.removeViewport",
    summary: "Takes a placed view off its sheet (the viewport id `documents.place` returned). The view and every note, tag and dimension it owns are untouched: place it again, on any sheet at any scale, and they print with it.",
    signature: "removeViewport(ctx: ScriptContext, viewportId: string): void",
    example: layout(`    const s = documents.sheet(ctx, { number: "A-101", name: "Floor Plan" });\n    const v = documents.planView(ctx, { level: "L1", name: "L1 Plan" });\n    const vp = documents.place(ctx, s, v, { x: units.mm(420), y: units.mm(300) }, 48);\n    documents.removeViewport(ctx, vp);\n    documents.place(ctx, s, v, { x: units.mm(300), y: units.mm(250) }, 96);`),
    topics: ["viewport", "remove viewport", "remove_viewport", "take view off sheet", "delete viewport", "re-place view", "change viewport scale", "sheet", "layout"],
  },
  {
    name: "documents.pointIn3dView",
    summary: "Where a place in the model is in a saved 3D view's picture: the frame a note's or tag's `at` is given in on that view (lengths right of and above the point the camera looks at). `target` is a model point (`{ x, y, z }`) or a point on an element (`{ element, at?: \"center\" | \"top\" | \"bottom\" | { x, y, z } }`). `offset` moves the result on paper at the view's scale (`right`, `up`; negative for left and down), so text sits a set paper distance from what it describes. See the annotated-3d-detail example.",
    signature: "pointIn3dView(ctx: ScriptContext, view: string, target: Model3dTarget, offset?: { right?: Measure; up?: Measure }): { x: Measure; y: Measure }",
    example: layout(`${WALLS}\n    const v = documents.view3d(ctx, { name: "South-West Isometric", lookFrom: "south_west", projection: "orthographic" });\n    documents.setView(ctx, v, { locked: true });\n    const wall = walls.element(1);\n    const at = documents.pointIn3dView(ctx, v, { element: wall, at: "top" }, { right: units.mm(20), up: units.mm(15) });\n    drafting.note(ctx, { view: v, at, text: "TOP OF WALL", leaders: [{ to: { element: wall, at: "top" } }] });\n    documents.tag(ctx, { view: v, element: wall, at: documents.pointIn3dView(ctx, v, { element: wall }, { right: units.mm(-30) }) });\n    documents.dimension(ctx, { view: v, along: { element: wall, edge: "length" } });`),
    topics: ["3d view", "annotate 3d view", "locked 3d view", "isometric", "note on 3d view", "tag in 3d view", "dimension in 3d view", "picture point", "project point", "model point to view", "leader", "equipment detail"],
  },
  {
    name: "documents.editSchedule",
    summary: "Edits a list or form schedule view in one undo step: add, move, remove, rename or `patch_column_heading`, `rename_title`/`patch_title`, `set_footer_notes`/`patch_footer_note`/`remove_footer_note` (pass `expectedNotes` to refuse changes to a stale list), filter (the whole list; `op: \"in\"` / `\"not_in\"` take a list of values), sort, group, totals. Use `{ op: \"auto_count\", show: false }` to hide the automatic Count on combined rows, or true to restore it. On form/panel schedules: `rename_title`, `patch_title`, `upsert_form_note`, `remove_form_note`, `patch_form_note`, `patch_form_header`, `patch_form_column_heading`.",
    signature: "editSchedule(ctx: ScriptContext, viewId: string, steps: ScheduleEditStep[]): void",
    example: layout(`    documents.editSchedule(ctx, "sched-equipment", [{ op: "patch_title", replace: [{ old: "Equipment", new: "HVAC Equipment" }] }, { op: "patch_column_heading", columnId: "mark", replace: [{ old: "mark", new: "TAG" }] }, { op: "set_footer_notes", notes: ["Verify clearances in field.", "Preliminary sizes."] }, { op: "patch_footer_note", index: 1, replace: [{ old: "Preliminary", new: "Confirmed" }] }, { op: "sort", sort: [{ path: "mark", direction: "asc" }] }, { op: "totals", show: true }]);`, "{ ids: [\"sched-equipment\"] }"),
    topics: ["schedule", "columns", "rename column", "patch schedule", "footer notes", "schedule footer", "schedule footnote", "set_footer_notes", "patch_footer_note", "remove_footer_note", "auto_count", "hide count", "form schedule", "panel schedule notes", "sort", "filter", "group", "totals"],
  },
  {
    name: "documents.scheduleTemplates",
    summary: "Lists schedule templates from enabled add-ons. Use an id with documents.schedule. Extra filters narrow the template. Slab concrete totals include the edge volume shown separately and slabs without a type mark.",
    signature: "scheduleTemplates(ctx: ScriptContext): readonly { id: string; name: string; addon: string; description: string | null }[]",
    example: layout(`    const preset = documents.scheduleTemplates(ctx).find(t => t.id === "struct:schedule_template:slab_quantity_schedule");
    if (!preset) throw new Error("Enable the Structural add-on.");
    ctx.note({ publicNote: "Group solid concrete slab quantities by type for review." });
    const id = documents.schedule(ctx, { name: preset.name, template: preset.id });
    ctx.report("Concrete by slab type", documents.scheduleRows(ctx, id).totals);`, "{ all: true }"),
    topics: ["schedule template", "add-on schedule", "slab type", "concrete takeoff", "grouped quantities"],
  },
  {
    name: "documents.schedule",
    summary: "Creates a schedule view and returns its id. Choose a `template` id from documents.scheduleTemplates(ctx) or pass `classes` (any class from `documents.scheduleFields(ctx)`, e.g. `mep.system`, `mep.riser`, `mep.pipe`, `mep.load_point`) with `columns` as field paths or `ScheduleColumn` objects (wrap formula paths in curly braces `{field}`), OR `category` + string `columns`. `filters` keep the rows that pass every one: `{ path, op, value }`, with `op: \"in\"` / `\"not_in\"` and a list of values to pick several (example `schedule-pick-values`). Supports `graphics` (`SheetTableGraphics`) and `footerNotes`. `itemize: false` combines rows (one per group with `groups`, e.g. one per piece mark with a count): a column with a total (`totals: true` gives one to every field that adds, such as `qto.volume`) shows the aggregate of its row's elements, other columns their shared value or `<varies>` (example `piece-mark-schedule`). Set `showAutoCount: false` to omit the automatic Count column without losing grouping or totals. Explicit count fields stay visible. Place with `documents.place`; edit with `documents.editSchedule`.",
    signature: `schedule(ctx: ScriptContext, spec: { template: string; name: string; filters?: readonly ScheduleFilter[]; id?: string } | { name: string; category: ScheduleCategory; columns: readonly string[]; title?: string; itemize?: boolean; showAutoCount?: boolean; graphics?: ${TABLE_GRAPHICS_TYPE}; footerNotes?: readonly string[]; id?: string } | { name: string; classes: readonly string[]; columns: readonly (string | ScheduleColumn)[]; levels?: readonly string[]; filters?: readonly ScheduleFilter[]; sort?: readonly (string | { path: string; direction: "asc" | "desc" })[]; groups?: readonly (string | { path: string; header?: boolean; footer?: boolean; totals?: boolean })[]; totals?: boolean; itemize?: boolean; showAutoCount?: boolean; includeSubclasses?: boolean; graphics?: ${TABLE_GRAPHICS_TYPE}; footerNotes?: readonly string[]; id?: string }): string`,
    example: layout(`${UNIT}\n    const rooms = documents.schedule(ctx, { name: "Room schedule", classes: ["arch.room"], columns: ["number", "name", "area", { id: "double_area", kind: "formula", expression: "{area} * 2", heading: "2x Area" }], sort: ["number"], totals: true, graphics: { headerFill: "light", zebraStripe: true, titleAlign: "left" } });\n    const equipmentSchedule = documents.schedule(ctx, { name: "Equipment schedule", category: "mechanical_equipment", columns: ["mark", "type_name", "level"], graphics: { border: "box", headerFill: "light" } });\n    const sheet = documents.sheet(ctx, { number: "A-601", name: "Schedules" });\n    documents.place(ctx, sheet, rooms, { x: units.mm(150), y: units.mm(400) });\n    documents.place(ctx, sheet, equipmentSchedule, { x: units.mm(450), y: units.mm(400) });`),
    topics: ["schedule", "make a schedule", "schedule columns", "schedule formula", "formula column", "curly braces", "room schedule", "space schedule", "equipment schedule", "table", "classes", "mep.system", "table graphics", "zebra stripe", "header fill", "border", "itemize", "grouped rows", "hide count column", "showAutoCount", "piece mark", "summed column", "filter", "several values", "in", "not_in"],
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
    summary: "A tag on one element in a plan view (stored as `kind: \"drawing_item\"`, `shape: \"tag\"`, with `tag.elementId`; automatically removed if its target element is deleted), with a leader, optional segment attachment fraction (`anchorT`) / `anchorPoint` avoiding inline codes, and optional `showDetailRef` (`SEE DETAIL X/P-501`); returns the tag's id. On a locked saved 3D view (`documents.setView(ctx, v, { locked: true })`) `at` is a place in the view's picture (`documents.pointIn3dView`), the leader ends on the element's body, at the edge facing the tag or at `anchor3d` (`\"center\"`, `\"top\"`, `\"bottom\"` or a model point `{ x, y, z }`), and the tag is left off the print while the view hides its element.",
    signature: "tag(ctx: ScriptContext, spec: { view: string; element: string; at: { x: Measure; y: Measure }; template?: TagTemplate; fields?: readonly string[]; leader?: boolean; leaderOverride?: boolean; elbow?: \"auto\" | { x: Measure; y: Measure }; anchorT?: number; anchorPoint?: { x: Measure; y: Measure }; showDetailRef?: boolean; detailViewId?: string; mask?: boolean; textSizeMm?: number; styleId?: string; anchor3d?: ModelPoint3 | BodySpot; id?: string }): string",
    example: layout(`${WALLS}\n${PLAN}\n    documents.tag(ctx, { view: plan, element: walls.element(1), at: { x: units.ft(10), y: units.ft(-3) }, showDetailRef: true });`),
    topics: ["tag", "tags", "label", "mark", "annotate", "see detail", "leader anchor", "tag in 3d view", "isometric tag", "locked 3d view", "anchor3d"],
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
    summary: "A dimension between two points in a view, tied to elements with refs so it follows them; returns its id. A ref names an element id and a point on it, worked out again each time the view draws, so the dimension follows a moved, resized, turned or re-anchored element: a line's `start`, `end`, `mid`; a point-placed element's `center`; and a footing's, pedestal's or column's plan sides `edge_minx`, `edge_maxx`, `edge_miny`, `edge_maxy` (the middle of each side, in its own turned axes). For a grid line to a footing across the grid, give `kind: \"linear\"` and `direction`. A ref to a deleted element reads as orphaned and keeps its drawn point; a ref to a point the element lacks (an edge of a grid line) is orphaned too. On a locked, orthographic saved 3D view give `from` and `to` as model points (`{ x, y, z }`) or points on elements (`{ element, at? }`, which follow the element), or `along: { element, edge: \"length\" | \"width\" | \"height\" }` for one edge of its body: it prints the true distance in the model, never the shortened length on paper (`axis` measures along one model axis). Refused, in words, on a perspective view and along a direction the view looks straight down. See the annotated-3d-detail example.",
    signature: "dimension(ctx: ScriptContext, spec: { view: string; from: PlanPoint; to: PlanPoint; refs?: ({ elementId: string; anchor: string } | null)[]; offset?: Measure; kind?: \"linear\" | \"aligned\"; direction?: \"horizontal\" | \"vertical\"; id?: string } | Dimension3dSpec): string",
    example: layout(`${WALLS}\n${PLAN}\n    documents.dimension(ctx, { view: plan, from: { x: units.ft(0), y: units.ft(0) }, to: { x: units.ft(30), y: units.ft(0) }, refs: [{ elementId: walls.element(1), anchor: "start" }, { elementId: walls.element(1), anchor: "end" }] });`),
    topics: ["dimension", "dimensions", "measure", "annotate", "dimension in 3d view", "isometric dimension", "true length", "locked 3d view", "edge length", "along edge"],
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
    summary: "Binds switches (single-pole, 3-way/4-way travelers), 0-10V dimmers, occupancy or daylight sensors to the lighting fixtures or controlled receptacles they govern under one lowercase switch-leg letter (`\"a\"`, `\"b\"`), control wiring protocol (`\"line_voltage\"`, `\"0-10v\"`, `\"dali\"`, `\"low_voltage\"`, `\"wireless\"`), and optional emergency lighting mode (`\"none\"`, `\"unswitched\"`, `\"switched\"` UL 924). Writes declared `instanceParams` and automatically falls back to `electrical.switch_leg` / `electrical.control_type` / `electrical.control_emergency_mode` pack parameters so custom or firm part types never lose control-zone metadata. Turning emergency on keeps a stated `electrical.emergency_mode` and never writes a guessed one: without a stated source the calc shows an inferred source (lighting inverter on the branch, else a battery pack) and gives no egress credit until a source is declared (the same rule as the editor). When enabling emergency power on a fixture with photometric settings, include its supply in reads.ids or read all parts so the source can be checked.",
    signature: "controlZone(ctx: ScriptContext, spec: { leg: string; controllers: readonly (string | PlacedPart)[]; loads: readonly (string | PlacedPart)[]; protocol?: \"line_voltage\" | \"0-10v\" | \"dali\" | \"low_voltage\" | \"wireless\"; emergencyMode?: \"none\" | \"unswitched\" | \"switched\" }): void",
    example: layout(`    const sw = equipment.place(ctx, { level: "L1", type: "builtin:switch-dimmer@1", at: { x: units.ft(2), y: units.ft(0) }, mark: "SD-1" });\n    const lt = equipment.place(ctx, { level: "L1", type: "builtin:troffer-2x4-led@1", at: { x: units.ft(8), y: units.ft(8) }, mark: "F1" });\n    equipment.controlZone(ctx, { leg: "a", controllers: [sw], loads: [lt], protocol: "0-10v", emergencyMode: "switched" });`, '{ levels: true, kinds: ["part", "part_type"] }'),
    topics: ["switching", "switch leg", "0-10v", "dimmer", "occupancy sensor", "controls", "lighting control", "controlled receptacle", "emergency lighting", "ul 924"],
  },
  {
    name: "workcells.inspectSavedSlide",
    summary: "Resolve a saved named slider by its child element ID. Distinguishes absent, unresolved, aligned, and needs-realignment. This is placement status, not evidence of a clear physical path.",
    signature: "inspectSavedSlide(ctx: ScriptContext, childId: string): SavedSliderStatus",
    example: workcellLayout(`    ctx.report("parked slider", workcells.inspectSavedSlide(ctx, "shuttle"));`),
    topics: ["saved slider", "named pose", "workcell", "realignment", "reopen"],
  },
  {
    name: "workcells.checkSavedSlide",
    summary: "Check the named motion of an aligned saved slider using its child ID only. An unresolved or misaligned relation produces no path. Unknown obstacle inventory still prevents a Clear result. No edits or physical motion are performed.",
    signature: "checkSavedSlide(ctx: ScriptContext, childId: string): Promise<SavedSliderRead>",
    example: workcellLayout(`    const r = await workcells.checkSavedSlide(ctx, "shuttle");
    const a = r.check?.state === "checked" ? r.check.answer : null;
    ctx.report("saved slider", { placement: r.status.state, revision: r.basis.revision,
      travel: a && { state: a.state, firstContactMm: a.firstContactMm, contacts: a.contacts.slice(0, 8),
        contactCount: a.contacts.length, unresolvedCount: a.unresolved.length, unresolved: a.unresolvedEvidence.slice(0, 3) } });`),
    topics: ["saved slider", "check travel", "parked pose", "blocked stroke", "travel", "straight slide", "first contact", "moving part", "swept path", "workcell", "motion", "reopen", "rail and shoe", "part collision"],
  },
  {
    name: "checks.move",
    summary: "Check the whole straight translation of one placed box part in its local axes. Contact includes touching, with no clearance margin: any positive gap, however small, reads clear (basis.toleranceMm is 0). Reports witnessed intervals, a proven prefix with its limiting obstacles, and the revision. Uses authored parametric bodies, not 3D-only visual assets. Requires a complete host geometry inventory; an outer bound never witnesses contact.",
    signature: "move(ctx: ScriptContext, spec: { partId: string; kind: 'slide'; localAxis: readonly [number,number,number]; from: Measure; to: Measure }): Promise<MoveAnswer>",
    example: workcellLayout(`    const answer = await checks.move(ctx,{partId:"pull-out",kind:"slide",localAxis:[1,0,0],from:units.mm(0),to:units.mm(2000)});\n    ctx.report("pull-out", { state: answer.state, basis: answer.basis, clearBeforeMm: answer.clearBeforeMm,
      firstContactMm: answer.firstContactMm, contacts: answer.contacts.slice(0, 8), contactCount: answer.contacts.length,
      unresolvedCount: answer.unresolved.length });`),
    topics: ["move", "translation", "stroke", "service pull-out"],
  },
  {
    name: "electrical.comparePowerVariants",
    summary: "Compare two declared port graphs on one saved revision. Identify a named load's permitted, prohibited or unresolved source path, using only connections in that variant's mode and explicitly declared evidence-pinned internal transfers. The intent report is not an operating, sizing or electrical safety check.",
    signature: "comparePowerVariants(ctx: ScriptContext, input: PowerVariantComparisonSpec): PowerVariantComparison",
    example: kitExampleSource("power-variant-paths"),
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
    name: "electrical.schoolLightingMinimum2020",
    summary: "Check the NEC 2020 Table 220.12 general lighting minimum for a school or university. Give positive area served by the supply under this row. Uses the US customary rate of 3 VA/ft² including continuous loading, converting the input to ft². Verify the adopted table before permit use. Compare against lighting used for sizing without summing the two or adding 25% again. Leaves panel schedules, demand and connected loads unchanged.",
    signature: "schoolLightingMinimum2020(area: Measure): SchoolLightingMinimum",
    example: layout(`    ctx.report("School lighting", electrical.schoolLightingMinimum2020(units.of("area", 1000, "ft2")));`, "{}"),
    topics: ["school lighting", "university lighting", "school load", "minimum lighting", "general lighting", "NEC 220.12", "Table 220.12", "VA/ft2", "classroom lighting"],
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
    summary: "Attaches a built-in IES profile id (troffer_2x4_led, downlight_6_led, linear_pendant_led, exit_combo_wall_pack, exterior_wall_pack_led) or custom IES LM-63 text (optionally saved once in the photometric_profile catalog), plus emergency driver/battery and LLF metadata and the emergency role (emergencyRole: \"luminaire\", \"emergency_heads\" or \"exit_sign\", which wins over a guess from the fixture's name), to one or more placed luminaires or all instances of a luminaire part type. For a checked result, supply emergencyMode, emergencyLumens or emergencyBallastFactor, emergencyRuntimeMin at connected load and emergencyEndFactor (minimum fraction maintained). Inferred sources and typical output are previews only.",
    signature: "setLuminaireIes(ctx: ScriptContext, target: string | PlacedPart | readonly (string | PlacedPart)[], spec: LuminaireIesSpec): void",
    example: layout(`    const lt = equipment.place(ctx, { level: "L1", type: "builtin:troffer-2x4-led@1", at: { x: units.ft(8), y: units.ft(8) }, height: units.ft(9), mark: "F1" });\n    electrical.setLuminaireIes(ctx, lt, { profile: "troffer_2x4_led", emergencyMode: "battery_pack", emergencyLumens: 1400, emergencyRuntimeMin: 90, emergencyEndFactor: 0.6, egressFixture: true, emergencyRole: "luminaire", lld: 0.9, ldd: 0.92 });`),
    topics: ["ies", "photometrics", "luminaire", "emergency battery", "egress lighting", "llf", "candela"],
  },
  {
    name: "fireAlarm.addCircuit",
    summary: "Adds a fire-alarm circuit from a placed control panel to placed devices, and returns its id. type is SLC, NAC or IDC, which are distinct circuits: none implies another's wiring or limits. A circuit is a stored relationship, not a drawn line, and not a calculation: nothing sizes it or checks capacity, spacing, notification coverage, manufacturer compatibility or any code. The Electrical add-on's fire-alarm-connectivity check reports a device on no circuit, a circuit with no valid panel or type, and a device on a circuit type its own type does not accept.",
    signature: "addCircuit(ctx: ScriptContext, spec: FireAlarmCircuitSpec): string",
    example: kitExampleSource("fire-alarm-circuits"),
    topics: ["fire alarm", "fire-alarm circuit", "SLC", "NAC", "IDC", "control panel", "FACP", "smoke detector", "pull station", "horn strobe", "connectivity"],
  },
  {
    name: "fireAlarm.addDevices",
    summary: "Puts more placed devices on a fire-alarm circuit. Read service_link for existing circuits. Whether a device accepts the circuit's type is reported by the fire-alarm-connectivity check, not refused here.",
    signature: "addDevices(ctx: ScriptContext, circuitId: string, devices: readonly string[]): void",
    example: kitExampleSource("fire-alarm-circuits"),
    topics: ["fire alarm", "fire-alarm circuit", "add devices", "SLC", "NAC", "IDC"],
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
    name: "electrical.setStandbyRole",
    summary: "Declare one placed electrical unit as a standby inverter or UPS. Use none to exclude it or auto to restore type recognition. Read part and part_type. Check electrical.standby for the modeled connections. This does not set fixture emergency mode or establish output, runtime or capacity.",
    signature: 'setStandbyRole(ctx: ScriptContext, equipment: string | PlacedPart, role: "auto" | "none" | "ups" | "inverter"): void',
    example: layout(`    const unit = parts.part("Inverter", { type: "Example", category: "electrical_equipment" });
    unit.box({ length: units.in(24), width: units.in(12), height: units.in(36) });
    ctx.edit({ type: "save_part_types", types: [{ typeId: "example.inverter", definition: unit.build() }] });
    const source = equipment.place(ctx, { type: "example.inverter", level: "L1", at: { x: units.ft(4), y: units.ft(4) }, mark: "INV-1" });
    electrical.setStandbyRole(ctx, source, "inverter");
    ctx.report("Source", ctx.read("electrical.standby", { source: source.id }));`, '{ levels: true, kinds: ["level", "part", "part_type", "service_link", "room", "space"] }'),
    topics: ["standby source", "backup inverter", "UPS", "electrical.standby", "electrical.standby_role", "emergency lighting"],
  },
  {
    name: "electrical.setDemandProfile",
    summary: "Makes a panel, switchboard or transformer name its own demand profile (a rules id or a saved name), with the required reason and optionally the facts the profile reads; profile: null clears it. It sets `electrical.demand_profile`, `electrical.demand_profile_reason` and `electrical.demand_facts` (text, each fact in the profile's unit: `\"floor_area=120; small_appliance_circuits=2; laundry_circuits=1\"`). Its schedule, tags and the electrical reads that ask for no occupancy, method or profile then work that node under it and print `Set on <mark>: <reason>`; the answer carries `override: { profile, reason, used }`. A missing reason or unknown profile leaves the default rules in effect and the schedule says why. If the profile exists but its base or facts fail, the schedule keeps connected loads and shows the refusal, and the load and feeder reads refuse the calculation. Each board upstream uses its own rules for spare capacity, and `electrical.check` with no occupancy, method or profile checks each node under its own. Facts: nearest wins, the read's `facts`, then the node's, then those saved with the profile; the notes say which were set on the node and which it could not read. For 220.82 give a positive area in m² for one dwelling: a manual `electrical.demand_floor_area_m2` (e.g. 120) or a zone id in `electrical.demand_area_zone` (`ctx.edit({ type: \"create_zone\", zoneId: \"unit-a\", name: \"Unit A\", purpose: \"electrical_load_region\", spaceIds: [kitchenId, livingId] })`). A zone takes priority over a manual value and a broken link refuses the calculation. A single-panel read's `facts.floor_area` is a what-if for that read alone and leaves the schedule unchanged; `electrical.check` takes each served area from its node. A library default cannot establish area. Review `demand.areaBasis` (source, selected spaces, use categories) and check gross versus net area and exclusions before issue.",
    signature: "setDemandProfile(ctx: ScriptContext, node: string | PlacedPart, spec: NodeDemandProfileSpec): void",
    example: layout(`    const lp = equipment.place(ctx, { level: "L1", type: "builtin:panelboard-225-480@3", at: { x: units.ft(2), y: units.ft(2) }, mark: "LP-1" });\n    electrical.setDemandProfile(ctx, lp, { profile: "nec-2023-hospital", reason: "Patient-care wing (example)", facts: { floor_area: 120 } });`),
    topics: ["demand profile", "panel override", "node override", "override demand", "demand facts", "floor area", "reason", "load calculation", "electrical.demand_profile", "demand_profile_reason", "electrical.demand_facts", "electrical.demand_area_zone", "electrical.demand_floor_area_m2"],
  },
  {
    name: "electrical.runPhotometrics",
    summary: "Runs point-by-point IES LM-63 normal illuminance, 4-bounce spatially-resolved diffuse patch radiosity, optional CIE daylighting, and ASHRAE 90.1 LPD across active spaces/rooms on the script's live working model. Supports calculationMode: \"simplified\" (empty shell plane + cavity bounce), \"detailed\" (default — Materials Library LRV/T_vis, 4-bounce patch radiosity, glazing transmittance, furniture & stair occlusion), and \"surfaces\" (also evaluates actual kitchen countertops, islands, worktables, vanities & rising 3D stair treads). Inferred fixture distributions leave room status NOT CHECKED. Inspect detail.spaces[].inferredFixtureIds and inferredWattFixtureIds. Grid values remain previews. Aggregate watts and LPD are null when inferred from an automatic profile. Confirm the distribution and power with electrical.luminaireSourceEvidence.",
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
    summary: "Check modeled egress routes against the configured lighting limits at the start and after 90 minutes. For exit discharge, pass door IDs in exitDoors or use \"designated\" with opening reads to select doors marked Yes. An empty selection leaves the aggregate unchecked. Omit exitDoors for standard exterior ground-floor doors. For a projecting exit missed by both 600 mm probes, designate it and mark the door and wall external. A room must back it at 900 and 1200 mm on one side with the opposite pad clear of rooms and slabs. At a designated external door and wall, a slab wholly below the underside of the level floor backing the room does not block the pad. This check does not certify compliance.",
    signature: "runEgressLightingCheck<T = unknown>(ctx: ScriptContext, spec?: EgressLightingCheckSpec): T",
    example: layout(`${WALLS}\n    building.room(ctx, { level: "L1", number: "100", name: "Main Corridor", outline: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(30), y: units.ft(0) }, { x: units.ft(30), y: units.ft(8) }, { x: units.ft(0), y: units.ft(8) }] });\n    const em1 = equipment.place(ctx, { level: "L1", type: "builtin:troffer-2x4-led-em@1", at: { x: units.ft(8), y: units.ft(4) }, height: units.ft(9), mark: "EM1" });\n    const em2 = equipment.place(ctx, { level: "L1", type: "builtin:troffer-2x4-led-em@1", at: { x: units.ft(22), y: units.ft(4) }, height: units.ft(9), mark: "EM2" });\n    electrical.setLuminaireIes(ctx, [em1, em2], { profile: "troffer_2x4_led", emergencyMode: "battery_pack", emergencyLumens: 1400, emergencyRuntimeMin: 90, emergencyEndFactor: 0.6, egressFixture: true });\n    const res = electrical.runEgressLightingCheck(ctx, { gridSpacing: units.ft(2) });\n    ctx.report("Egress lighting", res);`, '{ levels: true, calc: ["electrical.photometrics_egress"] }'),
    topics: ["egress lighting", "emergency lighting", "nfpa 101", "ibc 1008", "90-minute", "life safety", "exit discharge", "stairs", "designated exit", "projecting exit", "buried slab", "exit over footing", "door setback", "exit_door_not_exterior"],
  },
  {
    name: "electrical.runExteriorPhotometrics",
    summary: "Exterior site lighting grid, property-line spill and luminaire schedule (`electrical.photometrics_site`). PASS needs a sampled property line and at least one zone with samples in every zone. See site-photometrics for NOT CHECKED results.",
    signature: "runExteriorPhotometrics(ctx: ScriptContext, spec?: ExteriorPhotometricsSpec): RunResult",
    example: layout(`    const res = electrical.runExteriorPhotometrics(ctx, { gridSpacing: units.ft(10), maxPropertyLineFc: 0.5 });\n    ctx.report("Exterior photometrics", res);`, '{ levels: true, kinds: ["part", "zone", "slab", "civil.grading_surface"], calc: ["electrical.photometrics_site"] }'),
    topics: ["exterior lighting", "site photometrics", "pole light", "bug rating", "dark sky", "light trespass", "parking lighting", "property line spill", "exterior photometrics", "site lighting"],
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
    example: layout(`${WALLS}\n    const hp = equipment.place(ctx, { level: "L1", type: "builtin:panelboard-225-480@3", at: { x: units.ft(2), y: units.ft(2) }, mark: "HP-1" });\n    const rtu = equipment.place(ctx, { level: "L1", type: "builtin:rtu-5-ton@1", at: { x: units.ft(20), y: units.ft(10) }, mark: "RTU-1" });\n    ctx.edit({ type: "create_service_link", linkId: "ckt-rtu", sourceId: hp.id, positions: [1, 3, 5], members: [{ elementId: rtu.id }], electrical: { ratingA: 40 } });\n    electrical.insertDisconnect(ctx, rtu, { ratingA: 60 });`),
    topics: ["disconnect", "safety switch", "nec 440.14", "nec 430.102", "equipment connection", "one-line", "inline disconnect", "starter"],
  },
  {
    name: "electrical.removeDisconnect",
    summary: "Removes an inline local disconnect switch feeding a piece of equipment and restores direct feed from its upstream panel circuit (preserving breaker positions and ratings).",
    signature: "removeDisconnect(ctx: ScriptContext, equipmentRef: PlacedPart | string): { removedDisconnectId: string; restoredLinkId: string | null }",
    example: layout(`${WALLS}\n    const hp = equipment.place(ctx, { level: "L1", type: "builtin:panelboard-225-480@3", at: { x: units.ft(2), y: units.ft(2) }, mark: "HP-1" });\n    const rtu = equipment.place(ctx, { level: "L1", type: "builtin:rtu-5-ton@1", at: { x: units.ft(20), y: units.ft(10) }, mark: "RTU-1" });\n    ctx.edit({ type: "create_service_link", linkId: "ckt-rtu", sourceId: hp.id, positions: [1, 3, 5], members: [{ elementId: rtu.id }], electrical: { ratingA: 40 } });\n    electrical.insertDisconnect(ctx, rtu, { ratingA: 60 });\n    electrical.removeDisconnect(ctx, rtu);`),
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
    summary: "Creates a static custom-rows schedule view (`source.kind: \"static\"`) that places on sheets like any schedule. Set graphics.zebraStripe for alternating rows inside a continuous box border. Limits: name up to 120 characters (a view name), up to 60 columns, each `widthMm` 8 to 200 mm (split a wider column or use a sheet note), labels up to 120 characters, up to 2,000 rows. Change its rows later with `documents.editStaticTable`.",
    signature: "staticTable(ctx: ScriptContext, spec: StaticTableSpec): string",
    example: layout(`    const tbl = documents.staticTable(ctx, { name: "DESIGN CRITERIA", graphics: { border: "box", headerFill: "light", zebraStripe: true }, columns: [{ key: "item", label: "PARAMETER", widthMm: 50 }, { key: "value", label: "BASIS", widthMm: 70 }], rows: [{ item: "Climate Zone", value: "ASHRAE 4A" }, { item: "Energy Code", value: "IECC 2021" }] });\n    const sh = documents.sheet(ctx, { number: "G-010", name: "Design Basis" });\n    documents.place(ctx, sh, tbl, { x: units.mm(180), y: units.mm(160) });`, "{ ids: [] }"),
    topics: ["static table", "custom table", "striped table", "table border", "zebra stripe", "schedule", "design criteria", "code summary", "sheet table", "column width", "200 mm"],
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
    summary: "Queues a PNG image of one sheet (by live ID, then number, then unique title, in that order). Read the sheet kind for title lookup. Ambiguous matches fail. The image is to be rasterized by the host and returned directly in bim_run_script's answer. `regionMm` is in PAPER millimetres from the sheet's top-left corner (y down), not model millimetres. Set `linkedModels: false` to omit linked context from saved 3D views on the sheet. Shares the run's picture limits (see `documents.renderView`).",
    signature: "renderSheet(ctx: ScriptContext, sheetRef: string, opts?: { label?: string; regionMm?: RenderBox; includeMarkups?: boolean; includeResolvedMarkups?: boolean; monochromeSheet?: boolean; highlightIds?: readonly string[]; linkedModels?: boolean; dpi?: number; maxPx?: number }): ScriptRenderRequest",
    example: layout(`    const sh = documents.sheet(ctx, { number: "A-101", name: "Floor Plan" });\n    documents.renderSheet(ctx, sh, { includeMarkups: true, monochromeSheet: true });`, "{ ids: [] }"),
    topics: ["render sheet", "sheet image", "png", "visual check", "markup"],
  },
  {
    name: "documents.renderView",
    summary: "Queues a PNG image of one view (by id or exact name) to be rasterized by the host and returned directly in bim_run_script's answer. Crop with one of: regionMm, paper millimetres from the image's top-left corner, the same on every view and sheet (the answer's region_mm is in these units; the view's paper is its crop at its scale plus a 10 mm margin); modelRegion, model coordinates (plan x/y; give z too for a section or elevation, which shows z up the page), which the host places on the view's paper through the view's own mapping; or around: [ids] (with padding, default 1 m), the elements' boxes. Every coordinate is a number of millimetres or a length (units.ft(53.5)). A region off the view's paper is refused in words (render_note) rather than shrunk to a corner. A saved 3D view prints from its camera, clipped to its 3D crop box (one saved without a box frames the heights it prints, not a fixed 0–30 ft), with floor slabs, roofs and ceilings drawn as solids that hide what is behind them, and linked models (the architect's IFC) as halftone context unless `linkedModels: false`. A run's pictures share 30 s and 2 GB on the host; past that, the finished ones still come back with the script's other results, and render_note names the ones not drawn: give the view a tighter 3D crop box, set `linkedModels: false`, or render fewer in one run.",
    signature: "renderView(ctx: ScriptContext, viewRef: string, opts?: { label?: string; regionMm?: RenderBox; modelRegion?: RenderBox; around?: readonly string[]; padding?: Measure; highlightIds?: readonly string[]; linkedModels?: boolean; dpi?: number; maxPx?: number }): ScriptRenderRequest",
    example: layout(`${PLAN}\n    documents.renderView(ctx, plan, { dpi: 150 });\n    // The same plan cropped to model coordinates: a 20 ft x 15 ft corner of the building.\n    documents.renderView(ctx, plan, { label: "Corner", modelRegion: { min: { x: units.ft(0), y: units.ft(0) }, max: { x: units.ft(20), y: units.ft(15) } }, dpi: 200 });`),
    topics: ["render view", "view image", "png", "visual check", "crop render", "regionMm", "modelRegion", "render around elements", "zoom view image", "paper millimetres", "paper mm", "3d render", "iso render", "linked model context", "linked IFC walls", "hidden line", "printed 3d view", "render time limit", "render takes too long", "render timeout", "render_note"],
  },
  {
    name: "documents.exportModel",
    summary: "Print a review sheet as a vector PDF with documents.exportModel(ctx, { format: \"pdf\", scope: { sheet: \"M-101\" } }). For one combined PDF in list order use `scope: { sheets: [\"M-201\", \"M-101\"] }` with unique saved sheet IDs or numbers. Print up to 32 PDF sheets per run at their own paper sizes. See export-sheet-set-pdf. Also queues a 3D mesh, BIM, or AutoCAD CAD file export (`glb`, `obj`, `stl`, `ifc`, `dwg` binary AutoCAD R2000–R2018, `dxf`, or any add-on export target) for the whole model, a single level, specific elements/parts, a 2D view (`{ view }`), or a paper-space sheet (`{ sheet }`). An editing preview reports export settings and files are written only after approval and save; export-only scripts export a saved revision directly. A scope the format can't write is named and refused at the preview, before any edit is saved: IFC writes the whole model only, not one level. An IFC 4.3 file (`format: \"ifc\"`) lists each kind of record it left out (views, sheets, types...) with count and reason in `metadata.skipped`. See export-ifc. A run's PDFs share 2 minutes and 2 GB on the host; past that no file is written, and export_note says why: print fewer sheets in one run, or give the 3D views on them a tighter crop box.",
    signature: "exportModel(ctx: ScriptContext, spec?: ExportModelSpec): ScriptExportRequest",
    example: layout(`    const lv = building.level(ctx, { id: "L1", name: "Level 1", elevation: units.ft(0) });\n    const w = building.walls(ctx, { level: lv, height: units.ft(10), thickness: units.in(6), points: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(20), y: units.ft(0) }] });\n    documents.exportModel(ctx, { format: "dwg", scope: "model", unit: "in", fileName: "building-3d.dwg" });\n    documents.exportModel(ctx, { format: "glb", scope: { elements: [w.element(1)] }, detail: "fine", fileName: "wall-export.glb" });`),
    topics: ["export", "pdf", "print pdf", "sheet set PDF", "combined PDF", "multiple sheets", "multipage PDF", "merge sheets", "print set", "vector PDF", "one PDF", "print sheet", "sheet pdf", "export pdf", "export 3d", "glb", "gltf", "obj", "stl", "ifc", "dwg", "dxf", "autocad", "sketchup", "blender", "rhino", "cad", "mesh", "part", "download", "pdf time limit", "export_note", "export ifc", "ifc 4.3", "skipped", "left out"],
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
    example: kitExampleSource("cad-file-link"),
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
    summary: "The computed reads the model's add-ons offer, by id: panel loads (`electrical.loads`), the electrical check (`electrical.check`), feeder sizing (`electrical.feeder_proposal`), rebalance and room-template plans, the electrical and plumbing catalogues, duct size advice (`mechanical.duct_size`). `electrical.loads`, `electrical.check`, and `electrical.feeder_proposal` resolve NEC demand rules in unified code-of-record order: explicit `nec_edition` -> model's active `code_of_record.electrical` determination -> model's active `jurisdiction` adoption -> connected-load-only fallback (`electrical.feeder_proposal` requires an NEC edition from one of the first three sources). Without a verified NEC basis, totals default to connected loads. A panel profile with a recorded reason appears as an advisory comparison (see non-nec-code).",
    signature: "reads(): readonly { id: string; label: string }[]",
    example: layout(`    const ids = ctx.reads().map((r) => r.id);\n    ctx.label(\`Reads here: \${ids.length}\`);\n${ROOF}`),
    topics: ["what can I read", "reads", "add-on reads", "catalogue", "panel loads", "electrical.loads", "electrical.check", "electrical.feeder_proposal", "code_of_record", "nec_edition"],
  },
  {
    name: "ctx.read",
    summary: "Reads the current model through an add-on. Refusal stops the script and explains why. Apply plan commands with ctx.editSteps. For `electrical.loads`, `electrical.check` and `electrical.feeder_proposal`, omit `nec_edition` to follow `code_of_record.electrical`, then `jurisdiction` adoption. A different explicit edition adds an override note. Without a verified NEC basis, report connected load only. A panel profile with a reason is advisory. For incomplete loads, `electrical.load_inventory` with `{ panel }` lists recorded VA and missing evidence. Never size from a subtotal. `electrical.check` covers the whole model unless given a `panel` mark, name or id. Then it checks that panel and its downstream nodes, excludes loads without circuits and returns `scope: { panel, nodes }`. The three design reads accept `occupancy` (`dwelling`, `hospital`, `hotel`, `warehouse`, default all others) for lighting demand. The `dwelling_optional` method (220.82, one dwelling) requires positive floor area and remains unverified pending licensed review. Pass the answer's `rules.id` as `rules` to documents.formSchedule. Showcase E-204 compares `ctx.read(\"electrical.loads\", { panel: \"HP-1\", nec_edition: \"2023\" })` with `occupancy: \"hospital\"`. Confirm both `loadBasis.sizingVa` (profile) and `loadBasis.feederSizingVa` (125% continuous) with an engineer. They can differ on the optional profile. See `loadBasis.notes`. For `profile` (saved name or profile) and `facts` (`{ floor_area: 250 }`), see electrical.saveDemandProfile for rules and load classes and electrical.setDemandProfile for panel facts and served area. Copy `bim_script_reference({ example: \"demand-profile\" })`. `ctx.read(\"electrical.conduit_fill\", { segmentId })` checks modeled EMT fill with recorded NEC and assigned individual conductors. It identifies missing evidence and requires licensed review.",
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
    summary: "Review supplied document metadata by exact project, requirement and revision pin. The default v1 can reproduce older receipts. Pick v2 to include declared owners, separate counts for received metadata and unresolved slots, and supplement revision totals. An exact review claim does not make an incomplete read or missing signature evidence a confirmed input. The digest covers this board only; it does not verify signatures, read files or grant authorization.",
    signature: "projectIntakeBoard(input: unknown, version?: 'v1'): ProjectIntakeBoardV1;\n  projectIntakeBoard(input: unknown, version: 'v2'): ProjectIntakeBoardV2",
    example: kitExampleSource("discipline-brief"),
    topics: ["intake board", "evidence", "document classification", "missing inputs", "missing items", "owner", "unsigned", "unsigned originals", "supplement revisions"],
  },
  {
    name: "documents.portableDisciplineBrief",
    summary: "Prepare a discipline-scoped structured and Markdown review brief using exact confirmed source revisions. It excludes internal or unresolved facts and flags unread or truncated instructions. No files are sent.",
    signature: "portableDisciplineBrief(input: unknown): { readonly brief: { readonly sha256: string; readonly readiness: string; readonly confirmed: readonly object[]; readonly missing: readonly object[] }; readonly markdown: string }",
    example: kitExampleSource("discipline-brief"),
    topics: ["discipline", "brief", "review permissions", "missing evidence"],
  },
  {
    name: "documents.bindReviewedTitleBlock",
    summary: "Preview a reviewed project name, project number and separate contract number on a selected unissued native sheet, cover or index. Requires its reviewed discipline assignment and never fills a signature or seal.",
    signature: "bindReviewedTitleBlock(ctx: ScriptContext, sheetId: string, profile: ReviewedTitleProfile): void",
    example: kitExampleSource("reviewed-title-block"),
    topics: ["sheets", "title block", "cover", "index", "project number", "contract number"],
  },
  {
    name: "documents.reviewTitleBlock",
    summary: "Compare supplied title-block observations to reviewed field assignments. An omitted observation is not a blank field, and a visible name or seal statement is not verified identity. This does not read or write a PDF.",
    signature: "reviewTitleBlock(profile: ReviewedTitleProfile, discipline: string, observations: readonly TitleFieldObservation[]): TitleBlockReview",
    example: kitExampleSource("reviewed-title-block"),
    topics: ["title block", "signature fields", "assignment", "review", "stamped PDF"],
  },
  {
    name: "documents.pageRevisionSet",
    summary: "Compare a reviewed batch of sheet proofs with a previous register. Keep one latest proof per sheet number. Pages outside the batch are notReviewed, never assumed unchanged. Compare scene hashes separately from issued PDF bytes.",
    signature: "pageRevisionSet(previous: readonly PageProof[], reviewed: readonly PageProof[]): PageRevisionSet",
    example: kitExampleSource("print-proof"),
    topics: ["print hash", "sheet set", "revision set", "compare", "reissue", "changed pages"],
    searchPhrases: ["which sheets changed", "recheck sheets"],
  },
  {
    name: "documents.proofSheet",
    summary: "Print Proof: check one sheet against the model that printed it. Needs reads: { all: true } (bim_check_output warns before the run when the reads are partial). `printHash` is a sha384 of the native drawing as it prints. It leaves out reference-model backgrounds, stored picture bytes and the finished PDF. Reports review notes that cover printed text when no clear spot was found, labels that collide (estimated text boxes), space labels printed outside their outline, printed values that disagree with the model, lengths a metric model prints in feet and inches, title block values too long for their slot even wrapped and shrunk to 1.8 mm text (title_block_overflow; a value that wrapped or shrank to fit is fine), sheet notes that print across a border or into the title block (note_overhang), viewports that run past the drawing area (viewport_overhang, the same rule as the warning an edit gets), and viewports whose printed frames overlap (viewport_overlap; a schedule's frame includes its totals and footer notes). Use kinds to select details before maxFindings limits the list. Counts and totalFindings stay complete. Read-only.",
    signature: "proofSheet(ctx: ScriptContext, sheet: string, spec?: { projectName?: string; labelsOnly?: boolean; kinds?: readonly SheetProofKind[]; maxFindings?: number }): ProofSheetReport",
    example: kitExampleSource("print-proof"),
    topics: ["sheets", "print proof", "labels", "collisions", "review label overlap", "markup covers text", "hidden schedule values", "units", "checks", "title block overflow", "long project name", "text fit", "sheet note margin", "note overhang", "viewport overhang", "viewport overlap", "schedule footer notes", "drawing area", "issuable", "print hash", "reissue"],
  },
  {
    name: "documents.sealProjectTemplate",
    summary: "Make an exact pinned reference of reusable phase IDs, folders, deliverable slots and review policy. The template schema refuses live values, private notes and undeclared extra data.",
    signature: "sealProjectTemplate(input: unknown): { readonly schema: 'project-reference-template/v1'; readonly template: unknown; readonly sha256: string }",
    example: kitExampleSource("project-template-preview"),
    topics: ["project", "template", "shared method", "scope"],
  },
  {
    name: "documents.previewProjectTemplate",
    summary: "Plan a new value-free workspace from a sealed reference. Disabled optional disciplines leave reserved slot numbers and add no folders. This helper writes no files and does not change the active model.",
    signature: "previewProjectTemplate(template: unknown, projectId: string, enableOptional?: readonly string[]): { readonly projectId: string; readonly deliverables: readonly { readonly number: string; readonly state: string }[]; readonly folders: readonly { readonly path: string }[]; readonly liveEvidence: readonly never[]; readonly history: readonly never[]; readonly values: object }",
    example: kitExampleSource("project-template-preview"),
    topics: ["project", "template", "numbering", "optional disciplines"],
  },
  {
    name: "documents.extractProjectTemplate",
    summary: "Read a workspace's retained template only, rechecking its receipt. Extra project-scoped values and evidence are never copied into the reference.",
    signature: "extractProjectTemplate(workspace: unknown): { readonly schema: 'project-reference-template/v1'; readonly template: unknown; readonly sha256: string }",
    example: kitExampleSource("project-template-preview"),
    topics: ["project", "template", "source provenance", "private data"],
  },
  {
    name: "documents.reviewAudienceIssue",
    summary: "Preview stated issue-audience checks on supplied observations. It reports exact source locations without quoting matched text. This helper neither reads nor prepares files. Run the local audience-preflight command on original file bytes before staging.",
    signature: "reviewAudienceIssue(audience: IssueAudience, rules: readonly AudienceRule[], included: readonly AudienceEvidence[]): AudienceIssuePreview",
    example: kitExampleSource("audience-issue-review"),
    topics: ["issue", "audience", "preflight", "sheets", "publication", "privacy"],
  },
  {
    name: "documents.reviewExternalPlot",
    summary: "Check supplied paper dimensions, title-block observations and the measured interval between labelled scale controls. An unreadable control is not a pass. The local plot-receipt command reads the original PDF; the kit never claims to have inspected bytes or rendered a native sheet.",
    signature: "reviewExternalPlot(expected: ExternalPlotExpectation, evidence: ExternalPlotEvidence): ExternalPlotAssessment",
    example: kitExampleSource("external-plot-review"),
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
    summary: `Records an engineering determination in the model's Provenance Storybook and returns its deterministic id. An input may name an opaque project asset, exact SHA-256 digest and one 1-based PDF page with an optional normalized top-left region, an image region, or worksheet A1 range. Unchecked OCR goes on a draft only. A host must still authorize access to the actual bytes. Under \`strictProvenance\`, recorded determinations protect their governed subject from unapproved edits. To record the project's code of record for a discipline, use the model key \`code_of_record.<discipline>\` with value "<instrument> <edition>", \`edition\`, and \`instrument\` and \`edition\` inputs, as the Codes of Record form saves it. Calculations have tables for ${CALC_CODE_EDITION_WORDS}. Record one of these in exactly those words and ctx.calc resolves it with no edition named. Other codes may be recorded. Unsupported codes stop automatic table selection. IPC and IFGC values come from Virginia’s adoption. Verify local amendments (see code-of-record-edition).`,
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
    example: kitExampleSource("asset-generation"),
    topics: ["parametric generation", "asset basis", "candidate dimensions", "grid", "survey control", "slope", "section", "geometry"],
  },
  {
    name: "building.compareAssetBases",
    summary: "Compares two distinct revisions of one asset. Identifies changed geometry and references by stable object ID, while flagging coordinate-frame changes independently. Does not update the model.",
    signature: "compareAssetBases(previous: AssetDesignBasis, revised: AssetDesignBasis): { previous: string; revised: string; frameChanged: boolean; added: readonly string[]; removed: readonly string[]; changed: readonly string[]; unchanged: readonly string[] }",
    example: kitExampleSource("asset-generation"),
    topics: ["parametric generation", "asset basis", "regeneration", "revision compare", "stable ids"],
  },
  {
    name: "building.placeAssetBasis",
    summary: "Stages new native model-local gridlines and fully specified rectangular members using an exact reviewed preview digest. Report-only geometry is not placed, and an existing authored model is not regenerated or overwritten. Apply only through the usual model preview and approval.",
    signature: "placeAssetBasis(ctx: ScriptContext, basis: AssetDesignBasis, spec: { level: string; reviewedSha256: string }): { gridIds: readonly string[]; placed: readonly string[]; referenceOnly: readonly string[]; proof: GeneratedAssetBasis }",
    example: kitExampleSource("asset-generation"),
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
    summary: "The fitting library routing places (the model's add-ons' families included): id, what it fits, shapes, parameters, and for pipe its services and joints. Includes SMACNA duct tees (`duct.tee.rect`, `duct.tee.rect_vanes`, `duct.tee.bullhead`), curved-throat pants wye (`duct.wye.pants`), taps, elbows, transitions, and offsets. For `duct.elbow.mitred_vanes` and `duct.tee.rect_vanes`, `params: { vanes: \"double\" }` adds a schematic straight back to each arc in fine plans and 3D. Single vanes stay open. See `duct-top-bottom-taps-and-tees`. Use an id with `swap_fitting`, `routes.branch({ fittings })`, or a system's design. `ctx.edit({ type: \"swap_fitting\", fittingId, family: \"duct.transition.eccentric\", params: { flat: \"top\" } })` makes a reducer flat on one side (`top` | `bottom` | `left` | `right`, read looking from its `a` end, the duct that stays, to the duct that moves; on a riser, the sides of its own section). The duct beyond its small end moves onto the shifted centreline with its taps, branches and fittings; level runs move, plumb ones stretch, and a run that ends on a fixed part refuses and names it. Swapping to concentric, or changing `flat`, moves it back the same way, and swapping to the same type again re-seats a run found off its reducer (example `flat-top-reducers`). A cap (`duct.cap.flat`) isn't placed on its own: `capEnd: true` on `routes.along`, `routes.branch` or `routes.drop` closes the route's last point with one.",
    signature: "fittingTypes(ctx: ScriptContext, filter?: { domain?: \"duct\" | \"pipe\"; service?: \"water\" | \"drainage\" | \"vent\" | \"gas\" }): readonly FittingFamily[]",
    example: layout(`    const tees = routes.fittingTypes(ctx, { domain: "duct" }).filter((f) => f.fittingTypes.includes("tee") || f.fittingTypes.includes("tap"));\n    ctx.label(\`Duct takeoffs: \${tees.map((f) => f.name).join(", ")}\`);\n${ROOF}`),
    topics: ["fitting types", "fitting library", "elbows", "takeoffs", "pipe fittings", "catalogue", "SMACNA", "rectangular tee", "turning vanes", "double wall vanes", "duct fittings", "mitred elbow", "bullhead tee", "pants wye", "twin-elbow", "swap_fitting", "swap fitting", "change fitting type", "eccentric reducer", "eccentric transition", "flat top", "flat on top", "flat bottom", "flat side", "top of duct", "concentric", "reducer off the duct", "reducer misaligned", "reducer off centre", "re-seat reducer"],
  },
  {
    name: "routes.fittingSlots",
    summary: "The `fittings` slots a route of `domain` on a system of `systemKind` fills, so `routes.along`, `routes.branch` and `routes.drop` name one the kernel will use. Duct and conduit: `elbow_rect`, `elbow_round`, `elbow_oval`, transitions, branches, `cap`, `offset`. Pressure pipe (water, gas, vent): `pipe_elbow_90`, `pipe_elbow_45`, `pipe_tee`, `pipe_reducer`, `pipe_cap`. A gravity drain picks each turn by how the flow changes direction: `drain_turn_vh` (a vertical drop turning level, the closet bend under a water closet), `drain_turn_hv`, `drain_turn_hh`, `drain_turn_45`, then `drain_branch_hv`, `drain_branch_hh`, `pipe_reducer`, `pipe_cap`. The drain refuses `pipe_tee`. Omit the branch pick for automatic matching by angle and flow. A square branch into a stack can name `drain_branch_hv`, a level branch `drain_branch_hh`. On a drain `pipe_elbow_90` / `pipe_elbow_45` still name one family for every turn it is made for.",
    signature: "fittingSlots(ctx: ScriptContext, spec: { domain: \"duct\" | \"pipe\" | \"conduit\" | \"profile\"; systemKind: string }): readonly string[]",
    example: kitExampleSource("wc-closet-bend"),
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
    topics: ["transfer air", "mechanical.transfer_air", "systemKind", "system kind", "system kinds", "services", "compressed_air", "vacuum", "process_water", "connector", "parts.systemKinds"],
  },
  {
    name: "parts.starterTypes",
    summary: "Search the starter library before authoring a custom type. A family, type, category or id substring keeps its original results. Otherwise all words must match, in any order, including hosting and text type values. Try \"wall switches\", \"lighting control\" or \"ceiling sensors\". Place a matching native switch or dimmer by id with equipment.place and onWall. Keep its plan symbol and connector, then use equipment.controlZone for switching.",
    signature: "starterTypes(ctx: ScriptContext, words?: string): readonly StarterType[]",
    example: layout(`    const sw = parts.starterTypes(ctx, "wall switches").find((entry) => entry.id === "builtin:switch-single-pole@1");
    if (!sw) throw new Error("No single-pole wall switch");
    const wall = building.wall(ctx, { level: "L1", from: { x: units.ft(0), y: units.ft(0) }, to: { x: units.ft(10), y: units.ft(0) }, thickness: units.in(6), height: units.ft(9) });
    equipment.place(ctx, { level: "L1", type: sw.id, onWall: { wall, along: units.ft(3), side: 1 }, height: units.in(48), mark: "S-1" });`),
    topics: ["starter library", "part types", "built-in parts", "catalogue", "panelboard", "receptacle type"],
    searchPhrases: ["switch", "switches", "wall switch", "wall switches", "place wall switches", "lighting control", "lighting controls", "native switches", "single pole switch"],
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
    summary: "Reads one connector of a placed part in model terms: its centre (`x`, `y` in plan, `z` above the part's level, `elevation` above project zero), the unit `direction` it faces with its plan `headingDeg` (null facing up or down), its `size` (and, for a rectangular opening, the unit `widthAxis` its width lies along as placed), `domain`, `systemKind`, what it is `joinedTo`, and the part's placement (`part.base` is the base height above the level). It is the kernel's own connector read (the one `route_run` uses for a `from`/`to` on a part), so the part's rotation, mount and values are already applied: no hand-turning of the type's local offsets. `ahead(distance, left?)` returns a plan point out along the facing (and to its left; negative for right) for route points square to a turned part. Pipe legs may sit square to what the run joins as well as to east-west and the working angle, so a drain leaves a unit turned a few degrees and runs on square to it (example `connector-square-route`). Not `PartBuilder.connectorAt`, which adds a connector to a part type.",
    signature: "connectorAt(ctx: ScriptContext, partId: string, connectorId: string): PartConnectorRead",
    example: kitExampleSource("connector-square-route"),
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
    summary: "Marks one connector on a placed part as intentionally open (`open_as_designed`, `capped`, or `future`) with an optional reason. A rooftop unit's return marked `open_as_designed` takes its air from the rooms or the ceiling plenum, so the unit can have a coil load without return duct (example `plenum-return-coil-load`). Pass `null` to clear an instance disposition so `checks.openEnds` and `open-part-connector` check it again. A duct/pipe run end (`<segmentId>:end`) or a run segment/fitting id is refused in words: run ends take no disposition; cap them with `routes.capEnd` or `routes.trimExtend`, or connect them.",
    signature: "setConnectorDisposition(ctx: ScriptContext, partId: string, connectorId: string, disposition: ConnectorDisposition | null): void",
    example: layout(`    const rtuType = parts.starterTypes(ctx, "rooftop")[0];\n    if (!rtuType) throw new Error("No starter rooftop unit");\n    const unit = equipment.place(ctx, { level: "L1", type: rtuType.id, at: { x: units.ft(10), y: units.ft(10) }, mark: "RTU-1" });\n    parts.setConnectorDisposition(ctx, unit.id, "return", { status: "open_as_designed", reason: "plenum return" });`),
    topics: ["connector disposition", "connectorDispositions", "open_as_designed", "plenum return", "open return", "future port", "free connector", "unconnected port"],
  },
  {
    name: "building.roomAssemblyProvenance",
    summary: "Read a native space's plan area, level datum and stated heights, plus elevations and authored material or layer-set references of named floor, ceiling and overhead slab records at one point inside it. Read the source and level IDs, and the type IDs for inherited values. Slabs are section context, not room ownership. Only a ceiling with this space as its stored host and covering the point is measured. Give `floorFinishId` to read a placed floor finish over the point, with its own material source. Read ordered layers and total thickness from a loaded pack (`registered`) or a saved model entry (`project`, with `projectRecordId`). Partial reads include saved project layer sets. `finishLayerCatalogue` can supply a matching external library entry with its source. It cannot replace a registered or project set. Each read record says if it is native or a copy from a linked model (link, element, version). Absent, unread and detached sources are distinct. No linked geometry, room-wide assembly, offset or sloped slab, and no finish inferred from a slab or ceiling.",
    signature: "roomAssemblyProvenance(ctx: ScriptContext, spec: RoomAssemblySpec): RoomAssemblyReport",
    example: layout(`    const lower = building.level(ctx, { name: "Level 1", elevation: units.m(0) });\n    const upper = building.level(ctx, { name: "Upper floor", elevation: units.m(3.3) });\n    const at = (x: number, y: number) => ({ x: units.m(x), y: units.m(y) });\n    const outline = [at(0, 0), at(5, 0), at(5, 4), at(0, 4)];\n    const spaceId = building.space(ctx, { level: lower, name: "Meeting room", number: "101", outline, ceilingHeight: units.m(2.6) });\n    const floorSlabId = building.floor(ctx, { level: lower, points: outline, thickness: units.m(0.18) });\n    const structureSlabId = building.floor(ctx, { level: upper, points: outline, thickness: units.m(0.30) });\n    const ceilingId = building.ceiling(ctx, { level: lower, space: spaceId, outline, height: units.m(2.7), material: "architecture.act_ceiling" });\n    const floorFinishId = ctx.id("finish");\n    ctx.edit({ type: "create_element", elementId: floorFinishId, levelId: lower, kind: "component", category: "floor_finish", label: "Sheet vinyl", values: { "material.id": "architecture.sheet_vinyl", "material.layer_set": "sample:finish-a" }, placement: { kind: "point", position: { x: 2500, y: 2000 } }, size: { widthMm: 5000, depthMm: 4000 } });\n    // The statement is 2.6 m above the level, the ceiling is drawn at 2.7 m, and the slab underside is at 3.0 m.\n    ctx.report("Room assembly at the probe", building.roomAssemblyProvenance(ctx, { spaceId, at: at(2, 2), floorSlabId, ceilingId, structureSlabId, floorFinishId, finishLayerCatalogue: { source: "Example finishes, revision 1", entry: { id: "sample:finish-a", layers: [{ materialId: "architecture.sheet_vinyl", thicknessMm: 3, function: "finish" }] } } }));`),
    topics: ["room assembly", "layer sets", "finish layers", "layer catalogue", "room provenance", "ceiling height", "floor slab", "structure above", "room materials", "source provenance", "room finish", "floor finish", "linked copy"],
  },
  {
    name: "checks.exitWidth",
    summary: "Compare assigned occupants per exit with supplied width factors, physical minima and a per-exit credit cap. Include architecture.stair in reads.kinds. Give each stair its native id and supply verified rise, run and clear width with sources. A verified width below the physical minimum gets zero credit. Otherwise missing evidence leaves credited width unknown. A proven shortfall still counts, including assignments above the permitted share. Factors are lengths per person. Supply the criteria source and maxCreditShare as a fraction of total demand. Needs licensed review.",
    signature: "exitWidth(ctx: ScriptContext, spec: ExitWidthSpec): ExitWidthReport",
    example: kitExampleSource("exit-width"),
    topics: ["exit width", "egress width", "stair factors", "occupant scenarios", "per exit cap", "credited width", "verified rise and run"],
  },
  {
    name: "checks.openSpaceBoundaries",
    summary: "Ask whether two adjacent rooms or spaces share an intentional split. Use reads.all before edits. Name a flat floor slab at the level datum and 2 to 8 native room IDs or independently outlined occupied space IDs on that level. In the final phase, look for a continuous shared edge at least 600 mm wide with floor extending 300 mm into each side. Check native solids up to 2 m above the floor. A floor slab ending up to 200 mm above the datum counts as floor. Exclude walls including doors, separation lines, explicit edge overrides, stair openings, voids and nearby obstructions. Returns one info question per pair with its widest crossing and midpoint. This review filter does not establish accessibility. Incomplete or unsupported evidence returns not_verified. So does a slab that ends short of an otherwise open shared edge. Makes no edits.",
    signature: "openSpaceBoundaries(ctx: ScriptContext, spec: OpenSpaceBoundariesSpec): OpenSpaceBoundariesResult",
    example: kitExampleSource("room-split"),
    topics: ["open walkable boundary", "shared room boundary", "intentional split", "rooms without a wall", "open plan spaces", "adjacent rooms", "space divider", "room split", "space separator", "stair void"],
  },
  {
    name: "checks.floorFinishCoverage",
    summary: "Find gaps in a floor finish before staging edits. Give target { roomId } for a saved room or closed space, or { zone: { levelId, outline, offset? } } for an open plan. List only known finish pieces from one phase in finishIds. Supports flat arch.slab finish slabs and floor_finish components with a saved top area on the same level and plane. The zone offset defaults to zero above its level. No slab selection, phase filtering or box fallback. Supply implicitly closed PlanPoint rings for the zone and optional exclusions such as a stair opening. The check preserves saved holes, counts overlaps once, and reports disjoint uncovered polygons and areas. Pass if total uncovered area is within tolerance (default 1 mm² for numerical noise), fail otherwise. The area tolerance never changes the floor plane. Missing reads, slopes, hosted cuts or invalid geometry return not_verified with a reason. Read the IDs, all levels and registered cutter kinds. Limit 64 finish IDs, 64 exclusions, 512 corners in total, 2048 sweep lines and 128 gap pieces.",
    signature: "floorFinishCoverage(ctx: ScriptContext, spec: FloorFinishCoverageSpec): FloorFinishCoverage",
    example: kitExampleSource("floor-finish-coverage"),
    topics: ["floor finish coverage", "flooring gaps", "finish zone", "uncovered area", "room finish", "stair opening", "exclusions", "missing flooring", "floor_finish"],
  },
  {
    name: "checks.insulationPenetration",
    summary: "Check one selected insulation proxy against one solid of any material. Use convex flat or shed roofs or flat slabs with optional openings, or a dimensioned rectangular counterpart beam. Use 3 to 64 corners without redundant points. Class-specific beam bodies are unsupported. Read both IDs and their referenced types. Use reads.levels for the complete level list. A legacy partition must identify one level unambiguously. If an add-on registers cutters for either solid, read the complete model without a level or zone filter. Reports the deepest convex piece overlap across separating axes. An ambiguous split at the threshold returns not_verified. Collision requires overlap above tolerance (default 1 mm, plus 0.000001 mm for rounding). Shared faces and overlapping bounds alone are clear. Missing or unsupported geometry returns not_verified. Reports both IDs, penetrationMm and toleranceMm. No edits or automatic selection.",
    signature: "insulationPenetration(ctx: ScriptContext, spec: InsulationPenetrationSpec): InsulationPenetrationResult",
    example: kitExampleSource("insulation-fit"),
    topics: ["insulation penetration", "insulation clash", "sloped roof overlap", "rafter", "beam", "solid collision"],
  },
  {
    name: "checks.insulationFit",
    summary: "Check a selected insulation and lining pair over a convex plan outline on the insulation top or underside. Use convex flat slabs with or without through openings or flat or shed roof proxies. Use 3 to 64 corners without redundant points per outline. Read both IDs and their referenced types. Use reads.levels for the complete level list. A legacy partition must identify one level unambiguously. If an add-on registers cutters for either solid, read the complete model without a level or zone filter. Give expectedGap (zero for contact) and tolerance as lengths. Fit requires full coverage and every signed gap along the outward normal within tolerance. A negative gap places the lining face behind the selected plane. Use checks.insulationPenetration for solid overlap. Reports IDs, fullCoverage, coverage fraction, interfaceAreaM2, coveredAreaM2 and minGapMm/maxGapMm on the common area. Partial coverage is a mismatch. Missing intent returns measurements with status not_verified. Invalid inputs and unsupported geometry also return not_verified.",
    signature: "insulationFit(ctx: ScriptContext, spec: InsulationFitSpec): InsulationFitResult",
    example: kitExampleSource("insulation-fit"),
    topics: ["insulation contact", "lining air gap", "partial lining contact", "insulation fit", "continuous contact", "gypsum lining"],
  },
  {
    name: "checks.stairArrival",
    summary: "Read a native stair by ID. Across the full final exit, slab material must begin within tolerance in the direction of travel, excluding authored holes. The floor takes the last rise. The same tolerance (default 12.7 mm) applies to arrivalMm versus slabTopMm. The top is the slab level plus offsetMm plus zero (top), half (center) or all (bottom) of the thickness. A legacy slab without placement tops out at its level. Status is valid, invalid, missing (confirmed absent target), unknown (incomplete data, slope, invalid rings or registered cutter) or unbound. The point in mm marks the exit or a gap, falling back to the foot for unresolved layouts. uncoveredWidthMm totals the missed spans. gapMm measures the gap at the marker if material lies ahead. This check covers neither landing depth, headroom, load capacity nor code compliance.",
    signature: "stairArrival(ctx: ScriptContext, stairId: string, spec?: { readonly tolerance?: Measure }): StairArrivalCheck",
    example: kitExampleSource("stair-arrival"),
    topics: ["stairs", "stair arrival", "upper landing", "verification", "junctions", "opening", "gap"],
  },
  {
    name: "checks.blockingInputs",
    summary: "Count, per missing input, how many of a run's results it holds back, and name the one to ask for first. Each result is { id, missing: [input words] }, with missing: [] when complete; a result without a missing list is refused, never counted as ready. Inputs come most-blocking first (ties by name); top.blocksAll is true when every result waits on it, so ranking them would mean nothing yet. ask says what to enter.",
    signature: "blockingInputs(ctx: ScriptContext, results: readonly { readonly id: string; readonly missing: readonly string[] }[]): BlockingInputsReport",
    example: kitExampleSource("blocking-input"),
    searchPhrases: ["rank incomplete results"],
    topics: ["missing inputs", "blocking input", "unknown", "ask first", "options", "ranking", "not assessed"],
  },
  {
    name: "checks.buildingCode",
    summary: "Building-code geometry checks on the whole model (IBC 2021 limits by default, each a typed rule parameter that checks.configureRules changes for the project or firm). Stairs: riser 4 to 7 in and tread at least 11 in, with risers within 3/8 in of each other including the end risers to the floors (1011.5.2, 1011.5.4); width 44 in, or 36 in where the occupant_load parameter is under 50 (1011.2); landing depth along travel at least the stair width (1011.6); rise of one flight at most 12 ft (1011.8); headroom 80 in above nosings and landings (1011.3). Guards: 42 in where the walking surface is more than 30 in above the surface below, at open stair sides and slab edges (1015.2, 1015.3). Parking garages (slabs whose mark, name, type or class says parking, garage, ramp, vehicle or drive aisle): clear height 7 ft under beams, slabs and ducts (406.2.2); vehicle barrier at least 2'-9\" where the drop is over 1 ft (406.4.3; the ASCE 7 4.5.3 load is not checked); openness of each tier, open area at least 20% of the exterior wall area and open length at least 40% of the perimeter on at least 2 sides, with the ratios reported (406.5.2). Each item is fail or pass with measured and required values, or unverified when the geometry needed is not modelled (no floor at a stair foot, nothing below an edge to measure the drop against). Items carry element ids and a marker in feet. The same checks run as lint rules (checks.rules ids architecture.stair_riser_tread, stair_width, stair_landing, stair_flight_rise, stair_headroom, guard_height, garage_clear_height, garage_vehicle_barrier, garage_openness). Missing evidence is reported separately under architecture.building_code_unverified at info severity by default. It follows the enabled checks and their limits. Needs reads: { all: true }. These are geometry checks only, not a code review: limits and methods need licensed review.",
    signature: "buildingCode(ctx: ScriptContext, spec?: BuildingCodeSpec): BuildingCodeReport",
    example: kitExampleSource("building-code-review"),
    topics: ["building code", "code check", "ibc", "ibc 2021", "fbc", "stairs", "stair", "riser", "tread", "riser height", "tread depth", "uniformity", "stair width", "landing", "headroom", "flight rise", "guard", "guardrail", "guard height", "drop", "parking garage", "parking deck", "garage", "clear height", "vertical clearance", "vehicle barrier", "open parking garage", "openness", "ibc 1011", "ibc 1015", "ibc 406", "egress"],
  },
  {
    name: "checks.rules",
    summary: "List the check rules this model's add-ons provide: each rule's id (what onlyRules, skipRules and a finding's rule say), what it flags with its code clause, version, group (pack), source (kernel or add-on) and the rule sets that run it; its shipped severity (defaultSeverity) and the severity in force; whether it runs on this model (enabled); which stored layers changed it (setBy: firm, project); each declared parameter with its type, default, unit, range, description and the value in force; and limits, where the limits it checks against are set when they are not its own parameters (struct.beam_end_unsupported's seat settings are struct.bearing_length's). Narrow with search (every word must be in the id or title: 'vent', 'trap arm', 'IPC 912'), ruleset, pack, ids or changedOnly (only rules the model's stored settings change). Read-only. The settings are kept in the model (lint_settings catalog records) and changed with checks.configureRules; to stop one finding rather than a whole rule, accept that finding with a reason. Use it to find rule ids, then run a named few with checks.clashes(ctx, { onlyRules }) or checks.clashReport(ctx, { onlyRules }). The plumbing venting rules are trap-arm-length (IPC Table 909.1), trap-arm-fall (909.2), fixture-drain-vertical-before-vent (909.2 / 1002.1), wet-vent-order (912.2.1), wet-vent-connections (912.1), dry-vent-rise (905.4 / 905.5), vent-drain-back (905.2), air-admittance-valve-check (918.3.1 / 918.4 / 918.7), vent-header-sizing (904.5 / Table 906.1), beside unvented-fixture-trap, wet-vent-sizing, circuit-vent-check, island-vent-check and stack-vent-check. Their limits are the project's: plumbing.getCodeRules(ctx).venting and plumbing.configureCodeRules.",
    signature: "rules(ctx: ScriptContext, spec?: CheckRulesSpec): readonly CheckRuleInfo[]",
    example: kitExampleSource("plumbing-venting-check"),
    topics: ["lint", "rules", "rule list", "lint rules", "list rules", "check rules", "rule severity", "rule parameters", "default rule set", "rule settings", "lint settings", "which rules run", "disabled rules", "firm standard", "project standard", "rule id", "named rules", "onlyRules", "code check", "plumbing lint", "venting", "vent", "trap arm", "trap to vent", "table 909.1", "wet vent", "dry vent", "air admittance valve", "aav", "vent header", "ipc 905", "ipc 909", "ipc 912", "ipc 918", "severity", "clause"],
  },
  {
    name: "checks.inspectDecision",
    summary: "Inspect a hard clash between two local solids on the complete working model (reads.all). Await the revision-pinned decision and standard camera path. Supply a command label and increasing sequence for each check. The focus is reconstructed from bounds. A clear result requires separated solids. Refuses unresolved witnesses and unsafe camera paths.",
    signature: "inspectDecision(ctx: ScriptContext, spec: { subjectId: string; obstacleId: string; commandId: string; sequence: number }): Promise<DecisionReview>",
    example: kitExampleSource("inspect-decision"),
    topics: ["inspect decision", "decision review", "camera path", "witness", "clash-hard", "receiving hall", "Showcase"],
  },
  {
    name: "checks.surfaceContacts",
    summary: "Test 1–1024 supplied zero-thickness triangles against an axis-aligned box in the same coordinates. Give min, max and vertices as typed lengths within ±2 km. Returns each touching triangle's zero-based index, interior or boundary-only contact and a witness point in mm. No model lookup, solid inference, clearance allowance or change to checks.clashes.",
    signature: "surfaceContacts(spec: SurfaceContactsSpec): SurfaceContactsResult",
    example: kitExampleSource("open-face-check"),
    topics: ["open face", "reference surface", "sheet thickness", "surface contact", "triangle box", "zero thickness", "opening check", "open mesh", "folded sheet", "boundary contact", "purlin"],
  },
  {
    name: "checks.clashes",
    summary: "Routed services are checked against native roof material and its clearance, including sloped faces. A run wholly above a roof can be clear of it. See native-roof-clash. Use onlyRules: ['parallel-supply-flow'] to find unresolved splits on shared supply pipes. A fixed-flow tree uses balanced design GPM on every outlet and load. Otherwise stored flows count from one source by ID. Verify the split before sizing. See the parallel-supply-flow example. For a stated linked roof or slab host, floating-equipment compares the highest face at the part position with the stored top, falling back to the bounds when unavailable. See linked-roof-seats. For straight runs through linked roofs and slabs, including vertical drops, a hard clash can locate a mesh face. Check linked bounds in section when faces are missing or inconclusive. See linked-run-crossings. Configurable coordination & clash check on the working model and attached linked IFC obstacles (enabled by default; pass includeLinked: false to skip linked models): filter by clash types (hard, self, soft, clearance, dedicated_space, ceiling, placement, connectors, junctions, structure, door_clearance, drawings), minSeverity, level, ids, tolerances and maxFindings. Joined extrusions keep their separate solids, including projecting trim. Unlisted precast sections keep conservative bounds. For catalogued precast beams the check uses the section: a double tee's flange and tapered stems, an inverted tee's web and ledges, so equipment hung in a tee's trough between its stems, or in the joint between two tees, is clear and one across a stem is a hard clash (example double-tee-trough-clashes). A part classed as structure (equipment.setClass with \"struct.framing_part\": a frame column, base plate or brace rod drawn as a part) is an obstacle, as a column or beam is: services and equipment are checked against it, with the structure clearance, and it starts no clash against a wall or another frame piece, which no rule checks for parts (example structural-frame-parts). For other modeled parts, a finding marked Approximate identifies the geometry used (mesh hulls or feature boxes). Verify those contacts against the solid before moving equipment. When no pipe outside diameter is listed, clash and penetration messages flag the approximate nominal pipe diameter. Verify the actual size before relying on clearances or opening fit. Phases count: two elements that never stand at the same time never clash (hard, self, soft and structure). An element demolished in a phase is gone before that phase's new work is built, so an existing wall demolished in New Construction does not clash with framing, ducts or pipes built in New Construction or later; a temporary element still meets its own phase's work. door_clearance reports pipes, parts and components standing in a door's leaf swing or landing below the head, for native and linked IFC doors (see checks.doorClearance). ruleParams sets a rule's declared parameters for this check only, by rule id: { \"architecture.door_clearance\": { code_basis: \"IBC 1010.1.5\" } }; an unknown rule or parameter, or a bad value, is refused. Scope 'touched' reads what the script edited and every placed part of a part type it edited (or every element of an element type it edited): a type edit (save_part_types on an existing type id) redraws them, so they are checked too, at most 5,000 by id, and the report's warning says how many more were left out. bim_run_script's clashes option and bim_apply_output's verification (findings introduced and resolved) use the same scope (example type-edit-touches-instances). With ids (new work, say), only findings within the scope radius of each id, or that depend on one, come back, at any scope: scattered ids never check the span between them (see the clashes-near-ids example). A finding near an id need not name it; add involving: true to keep only the findings that name one of the ids (checks.clashes(ctx, { ids: [panel, duct], involving: true, types: ['dedicated_space', 'clearance', 'hard'] }) is that panel's and that duct's findings only). checks.clashReport echoes the filter as ids: { match, given, notFound }, so an id the model doesn't have (a linked IFC GUID, a typo) is visible rather than silently narrowing nothing. The junctions filter reports invalid, missing or uncheckable bound stair arrivals, wall ends that no longer meet their named wall end or face, missing named wall-top targets (a roof or other structure), missing wall-base targets, uncovered wall-top spans in roof plan, and differences between the modelled wall edge and its intended height at a named roof or slab. The height checks use the saved offset and the named element's authored footprint. A wall attached to a slab uses the selected face (by default, the slab top for a wall base and the slab underside for a wall top). Wall-to-slab checks cover native horizontal slabs at their standard level placement, account for authored holes, and treat slabs hosting a registered slab-cutting kind as unmeasurable. A wall whose top is attached to no surface (tied to a level with an offset, or of a fixed height) is checked too: wall-top-structure-gap warns when its top stops short of the underside of the flat slab or flat roof in this model directly over it (the face a top attached to the structure above would run to; a linked model's slabs are not read), by more than min_gap_in (default 1/2 in.) and up to max_gap_in (default 2 ft; a wall further down is taken as a deliberate low wall). The message names the wall, the slab or roof and the gap in the model's units; the fix is to attach the top to the structure above (topSurface: { to: 'structure' }). A wall under a beam or precast tee that hangs into the gap, under a slab opening, or under a sloped roof is not reported. Set both limits with ruleParams: { 'wall-top-structure-gap': { min_gap_in: 1, max_gap_in: 36 } } (example wall-top-structure-gap). To run a few rules and no others, pass onlyRules (ids from checks.rules): the check then costs what those rules cost, so a code check such as the plumbing venting rules fits inside a script run on a large model. With onlyRules and no ruleset, every rule set is searched; a misspelt id, or one the named ruleset doesn't run, is refused with the close matches. struct.footing_unsupported is an error for a column with no footing, column or beam below it; struct.column_on_beam is a warning for one that stands on a beam and names the beam, since the load path does not carry its load into a beam yet (for either, bring column, component, beam and level; example timber-post-and-beam-stages). Bring the kinds those rules read in reads.kinds (the plumbing venting rules read part, part_type, run_segment, run_fitting, mep_system, load_point and service_catalog). Linked IFC checks generally use bounds and plan hulls. For static clearance-intrusion zones, closed roof and slab faces can rule out a bounds overlap. Linked depths for static clearance zones measure bounds overlap. Verify actual surfaces in section. Possible containment, missing faces and open shells retain bounds review. See linked-clearance. In a part's clearance and dedicated space, a linked MEP, proxy or furniture element whose box is mostly the part's own box is taken for the same equipment (a consultant's copy of the panel) and left out. A linked element other than a slab or roof whose plan hull wraps the part's footprint (a wall sweep or soldier course run round the building, a railing) is kept as a warning that starts \"Unverified, its linked outline wraps the equipment\": look at it in 3D before acting on it. Placement: outside-building is an error for a part whose centre is over or under no slab, roof, space or room of the building, unless it is mounted on a wall face or placed free with its body touching or overlapping a wall's outside face within tolerance_in (default 1/2 in.), along the wall's length and within its height, measured on the wall's turned body (an eave bracket row, a pergola's ledger, a sunshade): that wall holds it up, so it is not floating-equipment and touching that face is no clash-soft. A part 300 mm off the face, or touching no wall, is still outside the building (example facade-bracket-placement). Severity and scope have fixed values: minSeverity (min_severity in bim_run_script's clashes option) is \"error\", \"warning\" or \"info\", the lowest severity kept, and \"hard\" is a clash type (types: [\"hard\"]), not a severity; scope is \"touched\" (what the script edited, the one to use for 'changed'), \"level\" or \"all\". A value it doesn't take is refused with the values it takes and the nearest one meant. A plumb rectangular or flat-oval duct is tested in the section it is drawn with: its own width axis, else the one it takes from the elbow or riser it joins, else its width along plan Y (example rooftop-drop-through-curb).",
    signature: "clashes(ctx: ScriptContext, spec?: ClashCheckSpec): readonly Finding[]",
    example: route(`${DUCTS}\n    const found = checks.clashes(ctx, { types: ["hard", "clearance", "dedicated_space"], minSeverity: "error" });\n    ctx.label(found.length > 0 ? \`Ducts routed; \${found.length} hard clash to resolve: \${found[0]?.message ?? ""}\` : "Ducts routed, no clashes");`),
    topics: ["clash", "clash check", "hard clash", "soft clash", "part clash", "modeled parts", "projecting trim", "touching parts", "linked ifc", "linked clash", "ifc clash", "overlap", "service overlap", "coordination", "lint", "interference", "clearance", "dedicated space", "wall junction", "roof attachment", "vertical roof clearance", "wall base", "wall top", "slab underside", "slab attachment", "wall head gap", "wall short of slab", "wall-top-structure-gap", "attach wall top", "onlyRules", "named rules", "run one rule", "large model", "script time limit", "structure", "structural clash", "member clash", "clashes near ids", "clashes near new work", "only these elements", "linked false positive", "linked hull", "linked panel copy", "reference copy", "wall sweep", "outside-building", "outside the building", "wall-supported", "eave bracket", "facade bracket", "bears on wall", "linked outline wraps", "involving", "findings involving ids", "clashes of one element", "door clearance", "door_clearance", "ruleParams", "rule parameters", "double tee", "tee section", "precast tee", "trough", "between stems", "jet fan", "type edit", "part type edit", "placed parts", "scope touched", "structural part", "frame part", "plumb duct", "rectangular riser", "duct drop", "rooftop unit drop", "linked drawing", "cad coordination", "off drawing"],
    searchPhrases: ["linked clearance", "clearance-intrusion", "working space", "service access", "linked roof penetration", "linked slab crossing", "vertical duct", "rectangular drop clash turned", "mesh face", "pipe clearance", "nominal pipe diameter", "wall stops short of slab", "gap between wall top and ceiling slab", "walls don't meet the floor above", "wall top short of the structure above"],
  },
  {
    name: "checks.doorClearance",
    summary: "Door clearance coordination for beams, pipes, ducts, fittings, accessories, parts and floor-standing components. Checks the drawn native leaf swing up to its head and both landings up to the lower of the head or 80 in. Linked IFC doors use an estimated footprint frame with no swing. A project can select a depth preset (IRC R311.3 / VRC 36 in. or 2021 IBC 1010.1.5 / VCC 44 in.; \"IBC 1010.1.5 Exception\" 36 in. for Groups R-3, U and within individual R-2 units) or set landingDepth. IBC 1010.1.6 remains a legacy 44 in. preset. Check ADA maneuvering clearances separately. Default width allowance is 3 in. per jamb. A shallow projection up to 4 in. with its bottom at least 27 in. high is screened out of the landing. This heuristic cannot verify attachment, an exception or code compliance. Native rolling doors are excluded. Confirm the edition, occupancy, exterior status, accessibility and required clear dimensions. A warning (rule architecture.door_clearance); an error under its own rule id (architecture.exterior_door_landing) when the door is exterior (architecture.is_external on the door or its wall; a linked door named exterior or with a room on one side only) and the element is in its landing, so an accepted warning never hides the error. Each finding names the door and element (a linked door by its GlobalId in linked) and cites the code basis. It runs those two rules alone: they run in checks.clashes too (types: [\"door_clearance\"], in the coordination rule set by default), and their parameters (code_basis, landing_depth_in, width_allowance_in, the same on both) are listed by checks.rules, stored with checks.configureRules, or set for one check with checks.clashes ruleParams by rule id.",
    signature: "doorClearance(ctx: ScriptContext, spec?: DoorClearanceSpec): readonly Finding[]",
    example: kitExampleSource("door-clearance-mep"),
    topics: ["door clearance", "beam across door", "girt blocking door", "low beam", "door landing beam", "door", "doorway", "door landing", "landing", "clear floor", "door swing", "leaf swing", "swing clearance", "blocked door", "in front of door", "in front of a door", "pipe in front of door", "egress", "exterior door", "entry door", "IRC R311.3", "IBC 1010.1.5", "VRC", "VCC", "linked door", "IFC door", "linked IFC", "drain stack", "washer box", "P-trap", "standpipe", "plumbing", "MEP", "door_clearance", "ruleParams", "clash check misses", "coordination"],
  },
  {
    name: "checks.configureRules",
    summary: "Stage a change to the check (lint) rule settings kept in the model: turn a rule off or on (enabled), set its severity (error, warning, info) and set its declared parameters, for the project (default) or the firm ({ layer: \"firm\" }). Layers merge firm, then project, then the session's own settings; the later one wins rule by rule and part by part. Pass null for a rule to remove that layer's setting, null for a parameter to fall back to the layer below, and replace: true to make these the layer's only settings. It is one save_catalog_entry edit: nothing is saved until the person approves the bim_run_script preview with bim_apply_output, it is one undo, and a branch keeps its own until it merges. Only a model manager may change them: the model server refuses anyone else, an agent acting for an editor included, even after approval. Refuses a rule this model doesn't run and a parameter the rule doesn't declare. A stored 'on' undoes a lower layer's 'off'; it never adds a rule to a ruleset that leaves it out.",
    signature: "configureRules(ctx: ScriptContext, spec: ConfigureRulesSpec): ConfigureRulesResult",
    example: kitExampleSource("check-rule-settings"),
    topics: ["configure rules", "lint settings", "rule settings", "rule severity", "disable rule", "disable clash checks", "turn off rule", "enable rule", "rule parameters", "rule overrides", "rule_overrides", "lint_settings", "project standard", "firm standard", "project lint", "stored lint settings", "change severity"],
  },
  {
    name: "checks.whichChanged",
    summary: "Which group of elements changed a result. Runs result(ctx) on the model as it is, then once per group with that group taken out in memory (deleted as the kernel deletes, with its tags and hosted parts; nothing saved), and names the groups whose removal changes it (changedBy) and, given before (an earlier snapshot's answer), the groups whose removal gives it back (restoredBy). Numbers compare within tolerance. A group the kernel won't delete is listed in notAssessed, never as no change. Return plain data synchronously. Each reading is copied before the next call. Use finite numbers, strings, booleans, null, dense arrays or plain objects. It can only read the model, including on the first run. Edits and reports are refused. At most 20 groups of 500 ids.",
    signature: "whichChanged<T>(ctx: ScriptContext, spec: { groups: Record<string, readonly string[]>; result: (ctx: ScriptContext) => T; before?: T; tolerance?: number }): WhichChangedReport<T>",
    example: kitExampleSource("which-elements-changed"),
    topics: ["ablation", "which elements changed", "what changed the result", "obstruction", "snapshot difference", "remove and rerun"],
  },
  {
    name: "checks.clashReport",
    summary: "Use types: ['duplicates'] for overlapping slabs or same-category parts sharing over 90% of the smaller footprint at overlapping heights, plus same-service straight pipes within 2 degrees and 150 mm for at least 100 mm. Script previews include a duplicates report for touched parts, slabs and pipes. Use types: ['nearby_family'] to list same-level family members under 1 m apart. Review each candidate; nothing is deleted. Use onlyRules: ['duct-tap-overhang'] to find a takeoff rim wider than its host as in duct-tap-fit. This checks transverse fit only. Services are checked against structural footing bodies (pad thickness defaults to 18 in., other footings need a stated thickness). Review hard overlaps of native floors and structural components with linked slab bounds in section. Linked bounds cannot prove an opening or a physical clash. Structured clash and clearance report with severity/rule totals, linked-model coverage (include_linked, linked_models, and finding linked refs; includeLinked: false disables linked IFC checks), and configurable verbosity (detail: 'summary' | 'compact' | 'full'). maxFindings defaults to 20 and is held to 1000 (total and by_rule still count every finding; warning says when the cap cut the list). Each finding names its elements as elementIds on every detail level (compact findings also keep the same list as elements, for older scripts); full findings add at (coordinates in feet) and fix. ctx.report keeps about 16 KB per run, so a long list passed straight to ctx.report is cut: report counts (detail: 'summary'), or walk report.findings in the script and report what matters. Use types: ['junctions'] and detail: 'full' for stair arrivals, wall junctions and explicit column head contacts with marker coordinates in feet. The architecture.stair_arrival warning names the stair and slab. For bim_run_script previews request clashes: { types: ['junctions'], detail: 'full' } (scope defaults to 'touched'; read-only runs support scope 'all' or 'level'). A part type edit touches every placed part of that type, so a touched report checks them too (example type-edit-touches-instances). Unbound stairs emit no warning. Use checks.stairArrival for positive evidence. For column head contacts, level (clashes.level in a preview) uses the column's saved work partition. If a column assigned to Level 1 gets a different base level, its findings still appear on Level 1. Measurements use the column's actual placement. Use types: ['structure'] to check structure against structure (the Structural add-on): struct.member_clash reports beams, columns and walls whose solids overlap deeper than the tolerance away from a joint, and a beam rising above the top of a slab it crosses (it also runs under 'hard'), between members that stand at the same time (an existing wall demolished in the phase that builds the new framing is not a clash); seats, framed ends, a beam over a column's top, a column on a beam and a slab over its beams are joints and stay quiet. A beam or column through an opening nothing fills in a wall (a beam pocket cut with building.wallOpening) meets no wall; one that clips the pocket's rim still clashes and says the pocket is too small or off-centre (example beam-pocket-check). struct.bearing_length measures each precast beam end's seat (and that of a beam that states no material, unless unstated_material is 'skip'; never a timber or cast-in-place one) against the larger of clear span/180 and 3 in. (ACI 318-19 16.2.6.2), the support under its bottom face within seat_gap_in for a pad, and a non-steel end that stops short of the column the load path counts (both errors). A steel end is not a seat unless its struct.end_condition_start or _end value is 'seated' (or check_steel is on): struct.steel_connectivity runs its analytical centerline to a column, girder or wall at the same height, allowing the end to stop connection_tolerance_in (default 2) short of the face; it reports a near miss (error), rival supports and a conflicting material (warnings). Say struct.start_support or struct.end_support (a support id, the one the gravity load path reads), 'free', or struct.separation_group when geometry isn't enough; it judges no restraint, capacity or connection design (example steel-connectivity-check). struct.beam_end_unsupported warns of an end without verified support (it may be a cantilever: say 'free' in struct.end_condition_start or _end, accept that warning, or turn the rule off with checks.configureRules({ rules: { 'struct.beam_end_unsupported': { enabled: false } } })). Include part and part_type in reads.kinds. The warning can name a nearby structural part. To also inspect specific generic frame pieces without reclassifying them or changing clash roles, use ruleParams: { 'struct.beam_end_unsupported': { candidate_part_ids: [id] } } with placed instance IDs. Verify the connection and load path separately. Proximity cannot establish bearing or capacity. Set min_bearing_in, span_ratio, unstated_material, seat_gap_in, end_zone_in or check_steel on struct.bearing_length, and connection_tolerance_in on struct.steel_connectivity, with checks.configureRules. Bring beam, column, wall, slab and opening in reads.kinds. onlyRules runs the named rules and no others (see checks.clashes and checks.rules): checks.clashReport(ctx, { onlyRules: ['trap-arm-length', 'wet-vent-order'], scope: 'all' }) is a plumbing venting check with counts by rule. From bim_run_script, clashes: { only_rules: [...] } does the same. types: [\"connectors\"] lists every open run end and free part connector as a connector-open-end warning (the same ends checks.openEnds counts), so it never says 0 while ends are open. types: [\"junctions\"] adds not_checked when walls in scope have no named top/base attachment or end join: a 0 there is not a pass. Severity and scope have fixed values: minSeverity (min_severity in bim_run_script's clashes option) is \"error\", \"warning\" or \"info\", the lowest severity kept, and \"hard\" is a clash type (types: [\"hard\"]), not a severity; scope is \"touched\" (what the script edited, the one to use for 'changed'), \"level\" or \"all\". A value it doesn't take is refused with the values it takes and the nearest one meant.",
    signature:
      'clashReport(ctx: ScriptContext, spec?: ClashCheckSpec & { detail?: "summary" | "compact" | "full" }): ClashReport',
    example: route(`${DUCTS}\n    const report = checks.clashReport(ctx, { types: ["hard", "self", "clearance"], detail: "compact", maxFindings: 15 });\n    ctx.report("clashes", report);`),
    topics: ["duct-tap-overhang", "takeoff overhang", "tap rim", "clash", "clash report", "duplicate footprint", "coincident elements", "duplicate pipe", "nearby family", "not checked", "not_checked", "open end", "connector-open-end", "connectors", "linked ifc", "linked clash", "ifc clash", "coordination", "bim_run_script", "clearance", "summary", "wall junction", "vertical roof clearance", "wall base", "wall top", "slab underside", "slab attachment", "onlyRules", "named rules", "venting check", "code check", "min_severity", "minSeverity", "severity", "clash scope", "scope changed", "touched", "type edit", "placed parts", "structure", "structural clash", "member clash", "beam through column", "precast", "bearing length", "seat", "double tee", "ledge", "unsupported beam end", "beam end on nothing", "cantilever", "struct.member_clash", "struct.bearing_length", "struct.beam_end_unsupported", "beam pocket"],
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
    example: kitExampleSource("wall-face-clearance"),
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
    name: "checks.compareRegisters",
    summary:
      "Join two registers of the same documents (the model's schedule rows and a second reading of the sheets) by a key column such as a door mark or equipment tag, and sort every key into agree, differ (each differing cell) and only in one register. Blank and missing cells both mean nothing written; repeated keys are listed, not joined. Matched keys need at least one comparable non-key column. Use the register-crosswalk example to compare independent readings. Reads only the rows given.",
    signature: "compareRegisters(ctx: ScriptContext, spec: CompareRegistersSpec): RegisterComparison",
    example: layout(`    const model = [{ mark: "D1", rating: "45 min" }, { mark: "D2", rating: "20 min" }, { mark: "D3", rating: "" }];\n    const sheet = [{ mark: "D1", rating: "45 min" }, { mark: "D2", rating: "45 min" }, { mark: "D4", rating: "NR" }];\n    const r = checks.compareRegisters(ctx, { a: { name: "model", rows: model }, b: { name: "door schedule", rows: sheet }, key: "mark" });\n    ctx.report("crosswalk", { summary: r.summary, differences: r.differences, onlyInModel: r.onlyA, onlyOnSheet: r.onlyB });`),
    topics: ["compare registers", "rows only in one list", "compare door schedule", "crosswalk", "two readers", "join by mark", "reconcile schedule", "second register", "agree differ"],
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
    name: "documents.planVisibility",
    summary: "Why a plan draws what it draws, read-only: each element the script reads on the plan's level (and those reaching in from other levels) with `drawn`, `tone` (`ink`, or `halftone` for another discipline's reference) and, when not drawn, the reason (outside the view crop or view range, hidden category, another discipline's run, group or phase); each placed tag with whether its element is drawn (tags on beams, columns and components follow host range filters, but annotation can extend beyond the model crop); and `findings` that say whether a setting is the cause (`view_range_unset`, `discipline_unset`, `other_discipline_drawn`, `other_level_reaches_in`) with the view property that changes it. Use a complete read to diagnose roof bracing or MEP tags on a foundation plan.",
    signature: "planVisibility(ctx: ScriptContext, plan: string): PlanVisibilityReport",
    example: layout(`${PLAN}\n    const report = documents.planVisibility(ctx, plan);
    ctx.report("Why it shows", { range: report.range, findings: report.findings.map((f) => [f.code, f.fix]), hidden: report.elements.filter((e) => !e.drawn).map((e) => [e.id, e.reason]) });`, "{ all: true }"),
    topics: ["view range", "plan view range", "foundation plan shows roof", "roof bracing in foundation plan", "mep tags in structural plan", "why is this element on my plan", "plan visibility", "plan crop visibility", "outside the view crop", "discipline filter", "cut plane", "view top", "view bottom", "tags on hidden elements", "hidden tags", "why is a beam visible", "reference halftone"],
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
    example: kitExampleSource("stage-activity-map"),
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
    example: kitExampleSource("schedule-baseline-rebase"),
    topics: ["schedule", "rebase", "weekly", "monthly", "nested schedule", "planned periods", "baseline", "implementation anchor"],
  },
  {
    name: "documents.measureDesignOption",
    summary: "Check a typed area brief against selected native plan outlines in the current script slice. Declare the slab, site and space IDs in reads. Absent or unsupported geometry is not a passed check. This does not save versions, merge options, or assess code compliance.",
    signature: "measureDesignOption(ctx: ScriptContext, brief: DesignOptionBrief): DesignOptionEvidence",
    example: kitExampleSource("design-option-brief"),
    topics: ["design options", "space program", "area brief", "held footprint", "branch review"],
  },
  {
    name: "documents.drawDesignOptionPair",
    summary: "Preview a same-scale comparison drawing from a typed brief and two supplied native plan-outline reports. Draws only if both options use the same frame and readable outlines on one level. Saved evidence can come from the authorized sync review. This operation does not accept or merge either option.",
    signature: "drawDesignOptionPair(ctx: ScriptContext, input: { readonly brief: DesignOptionBrief; readonly base: DesignOptionEvidence; readonly left: DesignOptionEvidence; readonly right: DesignOptionEvidence; readonly titles: readonly [string, string]; readonly number: string }): string | null",
    example: kitExampleSource("design-option-brief"),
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
    example: kitExampleSource("styled-gantt-review"),
    topics: ["excel", "xlsx", "gantt", "construction schedule", "planned bands", "cell evidence", "spreadsheet", "schedule dates"],
  },
  {
    name: "documents.addQuestion",
    summary: "Record an RFI, assumption, or field-verify question anchored to model elements or a plan point. `documentRefs` names the drawings it is about (`{ kind: \"sheet\" | \"view\" | \"detail\", id, detail? }`: \"see detail 4 on S-501\"); each must be an existing sheet or view, and a detail needs its mark. They are not a pin (name elements or a point too). A sheet or view an RFI names lists it among that sheet's linked records (`documents`/`coordinationRecordsForSheet`, the editor's Linked records strip), whether or not its pinned elements are drawn there. To change them later send `edit_question` with `anchor: { elementIds, documentRefs }` (an anchor edit keeps the references unless it states them; `[]` clears them). An RFI's workflow number, routing and dates belong to the host in `externalRefs`; this is the model's own RFI record, not a submission to anyone.",
    signature: "addQuestion(ctx: ScriptContext, spec: { readonly id?: string; readonly number?: string; readonly type?: \"question\" | \"assumption\" | \"field_verify\"; readonly text: string; readonly askOf: string; readonly elementIds?: readonly string[]; readonly point?: { readonly levelId: string; readonly position: { readonly x: number; readonly y: number } }; readonly documentRefs?: readonly { readonly kind: \"sheet\" | \"view\" | \"detail\"; readonly id: string; readonly detail?: string }[]; readonly blocksIssue?: boolean; readonly closeBy?: string }): string",
    example: layout(`    ctx.note({ publicNote: "Log coordination RFI" });\n    const levelId = ctx.model.levels()[0]?.id ?? "L1";\n    const qId = documents.addQuestion(ctx, { number: "RFI-1", text: "Confirm ceiling clearance above busway.", askOf: "Structural EOR", point: { levelId, position: { x: 0, y: 0 } } });\n    ctx.report("Question", qId);`, "{ levels: true }"),
    topics: ["rfi", "question", "construction admin", "coordination", "field verify", "RFI sheet", "drawing reference"],
  },
  {
    name: "documents.recordConflicts",
    summary: "Record document conflicts as questions pinned to the affected elements. Keep both statements and the provisional choice. Reuse an id only for an identical conflict. Include question and the affected kinds in reads.",
    signature: "recordConflicts(ctx: ScriptContext, conflicts: readonly ConflictSpec[]): { readonly recorded: readonly { readonly questionId: string; readonly number: string; readonly about: string }[]; readonly alreadyRecorded: readonly string[] }",
    example: layout(`${WALLS}\n    ctx.note({ publicNote: "Log where the door plan and the hardware schedule disagree" });\n    const d104 = building.door(ctx, { wall: walls.element(1), along: units.ft(5), width: units.in(36), height: units.in(84), mark: "104" });\n    // One question per conflict, pinned to the doors. Both sources stay on it (externalRefs conflict.a / conflict.a.says /\n    // conflict.b / conflict.b.says / conflict.about / conflict.follows). Answer it like any question.\n    const res = documents.recordConflicts(ctx, [{\n      id: "conflict-door-104", about: "Door 104 width", askOf: "Architect", elementIds: [d104], follows: "a",\n      a: { source: "A-101 door plan", says: "3'-0\\" wide" }, b: { source: "Hardware schedule rev 2", says: "3'-6\\" wide" },\n    }]);\n    ctx.report("Recorded", res);\n    ctx.report("RFI list", documents.conflictTable(ctx).text);`, '{ levels: true, kinds: ["wall", "opening", "question"] }'),
    topics: ["conflict", "document conflict", "discrepancy", "rfi", "rfi log", "question", "drawing vs schedule", "coordination"],
  },
  {
    name: "documents.conflictTable",
    summary: "Recorded document conflicts as a table. Include question in reads.kinds and the affected kinds to show their names.",
    signature: "conflictTable(ctx: ScriptContext): ConflictTable",
    example: layout(`    // Every conflict recorded with documents.recordConflicts (other questions are left out), as rows and a text table:\n    // number, about, what each source says, which one the model follows, elements by mark, ask of, status.\n    const table = documents.conflictTable(ctx);\n    ctx.report("Open conflicts", table.rows.filter((r) => r.status === "open").length);\n    ctx.report("RFI list", table.text);`, '{ levels: true, kinds: ["opening", "question"] }'),
    topics: ["conflict", "document conflict", "discrepancy", "rfi log", "question table"],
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
    summary: "Tag every untagged element of `categories` (`duct`, `pipe`, `air_terminal`, `equipment`, `fixture`, `part`, `room`, `space`, `opening`, and members tagged by mark: `beam`, `column`, `wall`, `slab`, `footing`) in a view as movable `DrawingItem` tags placed clear of linework, section cuts and other tags, and on a plan clear of the words the plan prints on its own (an equipment mark, a panel's NEC 110.26 working space name, a member's or a run's size, a room name, a grid bubble): a tag that would sit on them moves to the next clear spot, and with a leader (`leaders` \"always\" or \"when_away\") further off on its leader; one with nowhere clear to go stays and lists the words in `crossing`. Members print their mark (`values.mark`, e.g. a precast piece mark); a beam or wall tag sits at midspan, clear of the members beside it, horizontal unless its tag style turns text `along` the member. A deck member wide enough on paper to hold its tag (a precast double tee drawn as one beam, whose neighbours abut it) carries the tag on itself at midspan. A placed tag replaces the plan's own label for its element (a beam's size, a footing's mark and size), so tag members on a piece-mark or erection plan, not on the plan that shows the sizes; Tag all leaves members alone. `dedupeBy: \"mark\"` gives each piece one tag when several elements share a mark (a double tee's flange and two stems). The new tags make room for each other: one left without a spot may push one or two of them to another clear spot. `skipped` says why each was left out and what crowds it (`code: \"no_mark\"` for a member with no mark, `\"same_piece\"` for a piece already tagged); `crossing` lists any tag that had to sit across a grid line or section cut (their ids) or the plan's own words (`the plan's label \"…\"`). See the discipline-plan-labels example. A locked saved 3D view is tagged too (`equipment`, `part`, `fixture`, `air_terminal`, `duct`, `pipe` and members it draws): each tag goes beside its body in the picture, clear of the view's notes and dimensions; a part drawn in front of or behind others is tagged just outside that group, its leader ending on a face the camera sees (annotated-3d-detail example).",
    signature: "autoTag(ctx: ScriptContext, spec: { view: string; categories: readonly AutoTagCategory[]; leaders?: \"always\" | \"never\" | \"when_away\"; includeTagged?: boolean; only?: readonly string[]; textHeight?: Measure; styleId?: string; dedupeBy?: string }): { tagged: number; skipped: readonly { elementId: string; reason: string; code?: \"no_mark\" | \"same_piece\" }[]; crossing: readonly { elementId: string; crosses: readonly string[] }[] }",
    example: route(`${DUCTS}\n    const done = documents.autoTag(ctx, { view: plan, categories: ["duct"] });\n    ctx.label(\`\${done.tagged} duct tags\`);`),
    topics: ["auto tag", "tag all", "tag every duct", "tags", "annotate", "tag beams", "tag columns", "piece mark", "working space", "110.26", "tag overlaps label", "tag clear of labels", "leader", "keep tags off text", "precast", "double tee", "framing plan tags", "structural tags", "one tag per mark", "dedupe", "mark tag", "beam mark", "column mark", "footing mark", "tag 3d view", "tag isometric", "locked 3d view"],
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
    summary: "Creates a live diagram view derived from the model by any active pack (`\"one_line\"`, `\"electrical_riser\"`, `\"controls_diagram\"`, `\"air_schematic\"`, `\"plumbing_riser\"`, `\"plumbing_isometric\"`, …; `documents.diagramKinds(ctx)` lists all available kinds). Supports `compact`, `maxWidthMm`, `sheetIndex`, `sheetCount`, and `sheetNumbers` (top-level or inside `hints`), plus `faultCurrent`, `lengthMode`, `showLoads`, `minLoadRatingA`, `phaseScope`, `systemKinds`, and `pipeLabels`. On a domestic water riser, `hints: { detail: \"schematic\", pipeLabels: [] }` keeps fixture marks while hiding fixture units and pipe labels. Set `showLoads` in the hints to show or hide fixture loads independently. Full detail shows them by default. `maxWidthMm` is the widest the drawing may be; `documents.printedSize` reports the fitted frame, 8 mm wider on each side. An `\"air_schematic\"` fits by tightening its stations (size over airflow, as `compact: true`), then wraps onto rows joined by lettered marks; `sheetIndex` / `sheetCount` draw one sheet of it with CONT. ON SHEET / CONT. FROM SHEET marks; `hints.title` prints over it and `hints.notes` under it as a numbered block; `hints.roots` (unit or duct system ids) draws only those trees, so a system added later stays off it (the `air-schematic-fit` example). Routed air schematics print airflow in L/s on metric models and CFM on imperial models. Returns the view id.",
    signature: "diagram(ctx: ScriptContext, spec: { name: string; kind: string; hints?: DiagramHints; id?: string } & DiagramPaginationHints): string",
    example: layout(`    const sld = documents.diagram(ctx, { name: "E-201 One-Line Diagram", kind: "one_line", compact: true, maxWidthMm: 780, hints: { faultCurrent: true, lengthMode: "shortest", showLoads: true } });\n    const sheet = documents.sheet(ctx, { number: "E-201", name: "Electrical Diagrams", discipline: "electrical", sortOrder: 502 });\n    documents.place(ctx, sheet, sld, { x: units.mm(300), y: units.mm(300) }, 1);`),
    topics: ["diagram", "live diagram", "controls diagram", "lighting controls diagram", "one-line", "fault current", "afc", "feeder length", "riser", "water riser", "schematic water riser", "fixture marks", "fixture loads", "pipe labels", "isometric", "air schematic", "multi-sheet", "fit to sheet", "maxWidthMm", "compact", "sheetIndex", "sheetCount", "diagram title", "diagram notes"],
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
    summary: "Creates a static (`diagram`) or live (`live`) one-line/riser diagram view. A wireway or tap box (`tap_box`) shows separate conductors leaving an enclosure. Place `builtin:wire-trough-208@1` or `builtin:wire-trough-480@1` for a live wireway. Set instance `panel_name` and type `width`, `height`, `depth` in mm. Custom equipment labels can include `{wireway_size}` for those three lengths. On a one-line, a fused disconnect ends at the fuse unless a downstream branch is drawn. Live one-lines dot demolished equipment and feeds automatically. Use `hints.phaseScope: \"demolition\"` to show retained and demolished equipment only. For a static removal drawing set `diagram.demolition: true`. Live mode forwards `compact`, `maxWidthMm`, `sheetIndex`, `sheetCount`, and `sheetNumbers` hints. Returns the view id.",
    signature: "oneLine(ctx: ScriptContext, spec: { name: string; diagram: { demolition?: boolean; title?: string; roots: readonly OneLineNode[]; notes?: readonly string[] }; id?: string } | ({ name: string; live: string; hints?: DiagramHints; id?: string } & DiagramPaginationHints)): string",
    example: layout(`    const diagram = documents.oneLine(ctx, { name: "E-601 One-line", diagram: { roots: [{ id: "utility", kind: "utility", name: "Utility", children: [{ id: "tap", kind: "tap_box", name: "WIREWAY", children: [{ id: "ds1", kind: "fused_disconnect", name: "DS-1", children: [{ id: "lp1", kind: "panelboard", name: "LP-1" }] }, { id: "ds2", kind: "fused_disconnect", name: "DS-2" }] }] }] } });\n    const sheet = documents.sheet(ctx, { number: "E-601", name: "One-line diagram" });\n    documents.place(ctx, sheet, diagram, { x: units.mm(300), y: units.mm(300) }, 1);`),
    topics: ["one-line", "single line", "wireway", "wire trough", "tap box", "demolition one-line", "dotted feeders", "fused disconnect", "riser diagram", "electrical diagram", "distribution diagram", "controls diagram", "multi-sheet"],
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
    name: "documents.captureDetailAssembly",
    summary: "Reads a drawn detail view as a reusable drawing definition; refuses, naming the items, when it holds something a reusable detail can't carry.",
    signature: "captureDetailAssembly(ctx: ScriptContext, viewRef: string, opts: CaptureDetailOptions): CapturedDetailAssembly",
    example: layout(`    const source = drafting.view(ctx, { name: "Typical footing", scale: 20, discipline: "structure" });\n    drafting.rect(ctx, { view: source, at: { x: units.mm(0), y: units.mm(0) }, width: units.mm(600), height: units.mm(300), lineStyle: "hidden" });\n    const captured = documents.captureDetailAssembly(ctx, source, { id: "typ-footing", name: "Typical footing", discipline: "structure", category: "Footings" });\n    if (!captured.ok || !captured.definition) throw new Error(captured.message ?? "Nothing captured");\n    const copy = drafting.view(ctx, { name: "Footing copy", scale: 20, discipline: "structure" });\n    documents.placeDetailAssembly(ctx, copy, captured.definition, { origin: { x: units.mm(100), y: units.mm(100) } });`),
    topics: ["capture detail", "save detail", "reusable detail", "typical detail", "detail library"],
  },
  {
    name: "documents.detailAssemblyPreview",
    summary: "Draws a detail (a registered assembly id or a whole drawing) as an SVG picture without placing it.",
    signature: "detailAssemblyPreview(ctx: ScriptContext, assembly: string | DetailAssemblyDef): DetailAssemblyPreviewResult",
    example: layout(`    const first = documents.detailAssemblies(ctx)[0];
    if (first) {
      const picture = documents.detailAssemblyPreview(ctx, first.id);
      ctx.report("Detail preview", { name: first.name, widthMm: picture.widthMm, heightMm: picture.heightMm });
    } else {
      ctx.report("Detail preview", "No detail assemblies are registered.");
    }`),
    topics: ["preview detail", "detail picture", "detail svg", "detail library"],
  },
  {
    name: "documents.placedDetailState",
    summary: "Says whether a detail view still matches the library drawing it was placed from (none, unchanged, modified) and which item and revision that was.",
    signature: "placedDetailState(ctx: ScriptContext, viewRef: string): PlacedDetailState",
    example: layout(`    const view = documents.detailView(ctx, { name: "Footing at grid B", scale: 20 });\n    const mark = documents.placedDetailState(ctx, view);\n    ctx.label(mark.state === "none" ? "Not placed from a library item" : \`Placed from revision \${mark.source?.revision}, \${mark.state}\`);`),
    topics: ["detail revision", "library revision", "detail provenance", "modified detail", "detail source"],
  },
  {
    name: "documents.updatePlacedDetail",
    summary: "Replaces a placed detail's drawing with a newer definition and moves its recorded source, as one edit; refuses to discard local changes unless told to.",
    signature: "updatePlacedDetail(ctx: ScriptContext, viewRef: string, definition: DetailAssemblyDef, source: DetailSourceInput, opts?: { replaceLocalChanges?: boolean }): { itemCount: number }",
    example: layout(`    const source = { itemId: "typ-footing", scope: "firm:local", revision: 1, contentHash: "sha256:" + "1".repeat(64) };\n    const view = drafting.view(ctx, { name: "Footing at grid B", scale: 20, discipline: "structure" });\n    const drawing = { id: "typ-footing", name: "Typical footing", discipline: "structure", category: "Footings", widthMm: 600, heightMm: 300, items: [{ id: "pad", kind: "rect", points: [{ x: 0, y: 0 }, { x: 600, y: 300 }] }] };\n    documents.placeDetailAssembly(ctx, view, drawing, { source });\n    documents.updatePlacedDetail(ctx, view, drawing, { ...source, revision: 2, contentHash: "sha256:" + "2".repeat(64) });`),
    topics: ["update detail", "newer revision", "detail library update"],
  },
  {
    name: "documents.placeDetailAssembly",
    summary: "Expands a registered 2D detail assembly onto a detail view or sheet; returns item ids.",
    signature: "placeDetailAssembly(ctx: ScriptContext, ownerRef: string, assembly: string | DetailAssemblyDef, opts?: PlaceDetailAssemblyOptions): readonly string[]",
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
    name: "drafting.structuralSymbol",
    summary: "Place a bare_deck, composite_deck or negative_moment annotation. Supply text in note or use fields such as gauge, profile, topping and spacing. Measured lengths follow the project units. For a composite note use slab to read a flat slab's top elevation, or enter fields.tosc manually. Drawing only. The helper performs no reinforcement or deck design.",
    signature: "structuralSymbol(ctx: ScriptContext, spec: StructuralSymbolSpec): string",
    example: kitExampleSource("structural-plan-symbols"),
    searchPhrases: ["metal deck symbol", "composite deck note", "negative moment reinforcement", "bare roof deck"],
    topics: ["structural", "deck", "metal deck", "plan symbol", "negative moment", "reinforcement note", "TOSC", "boxed leader"],
  },
  {
    name: "drafting.structuralSymbolLinks",
    summary: "Check each linked composite deck note against its slab's current top elevation. Read all slabs, drawing items and levels. Manual notes are omitted. A missing slab or an ambiguous elevation line needs review.",
    signature: "structuralSymbolLinks(ctx: ScriptContext): readonly StructuralSymbolLink[]",
    example: layout(`    ctx.report("Slab elevations on deck notes", drafting.structuralSymbolLinks(ctx));`, '{ levels: true, kinds: ["drawing_item", "slab"] }'),
    searchPhrases: ["stale slab elevation", "check deck notes", "find linked deck symbols", "slab note no longer matches"],
    topics: ["structural", "slab elevation", "linked notes", "TOSC", "stale"],
  },
  {
    name: "drafting.refreshStructuralSymbol",
    summary: "Update only the TOSC line on a linked composite deck symbol. Keep the other words, leader and note layout. A missing or sloped slab, manual note or ambiguous elevation line cannot be refreshed.",
    signature: "refreshStructuralSymbol(ctx: ScriptContext, itemId: string): void",
    example: layout(`    const stale = drafting.structuralSymbolLinks(ctx).find((link) => link.state === "stale");
    if (stale) {
      ctx.note({ publicNote: "Match the linked deck note to its slab elevation." });
      drafting.refreshStructuralSymbol(ctx, stale.itemId);
    }
    ctx.report("Refreshed deck note", stale?.itemId ?? "None needed");`, '{ levels: true, kinds: ["drawing_item", "slab"] }'),
    searchPhrases: ["refresh TOSC", "update slab elevation note", "refresh linked deck symbol"],
    topics: ["structural", "deck", "slab elevation", "refresh", "TOSC"],
  },
  {
    name: "drafting.component",
    searchPhrases: ["footing step", "footing step symbol", "structural step"],
    summary: "Places a 2D detail component from the kernel or active discipline packs (`mechanical.hooded_louver`, `mechanical.volume_damper`, `structural.bearing_pad`, `structural.weld_symbol`, `structural.embed_plate`, `structural.rebar_hook`, `structural.step_symbol` (a drafting note for a step; models no stepped geometry), `break_line`, `flow_arrow`, …). Parametric components take `options` (bar size, stud count, weld side, wall thickness) listed by `drafting.catalog(ctx)`; a length option takes a Measure, and an option the component doesn't take is refused in words.",
    signature: "component(ctx: ScriptContext, spec: DraftStyleSpec & { view: string; symbol: string; at: PlanPoint; width?: Measure; height?: Measure; rotationDeg?: number; mirror?: boolean; options?: Readonly<Record<string, string | number | boolean | Measure>>; id?: string }): string",
    example: layout(`    ctx.note({ publicNote: "Show structural drafting symbols without changing the model geometry." });\n    const detail = drafting.view(ctx, { name: "Ledge Bearing", scale: 8 });\n    drafting.component(ctx, { view: detail, symbol: "structural.bearing_pad", at: { x: units.in(0), y: units.in(0) }, width: units.in(4.5), height: units.in(0.5), options: { pad: "random_fiber" } });\n    drafting.component(ctx, { view: detail, symbol: "structural.rebar_hook", at: { x: units.in(0), y: units.in(4) }, width: units.in(18), options: { bar: "#5", hook: "180" } });\n    drafting.component(ctx, { view: detail, symbol: "structural.weld_symbol", at: { x: units.in(6), y: units.in(8) }, width: units.in(8), height: units.in(4), options: { size: "1/4", length: "3", fieldWeld: true } });\n    drafting.component(ctx, { view: detail, symbol: "structural.hss_section", at: { x: units.in(24), y: units.in(0) }, width: units.in(6), height: units.in(6), options: { wall: units.in(0.375) } });\n    drafting.component(ctx, { view: detail, symbol: "structural.step_symbol", at: { x: units.in(48), y: units.in(0) }, rotationDeg: 90, options: { label: "STEP", crossLine: false } });`),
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
    summary: "Places a CAD rich-text note (`create_text_note`) on a view or sheet with word wrap, opaque paper-white background mask (on by default when supported), and auto-elbowed horizontal-shoulder leaders with filled NCS arrowheads. `at` is the note box's top-left: view coordinates in a view; on a sheet, paper mm from the sheet's top-left corner (y down). On a locked saved 3D view (`documents.setView(ctx, v, { locked: true })`) `at` is a place in the view's picture (`documents.pointIn3dView`) and a leader's `to` may be a model point (`{ x, y, z }`) or a point on an element (`{ element, at? }`): the arrow then follows the element, and the note is left off the print while the view hides it. See the annotated-3d-detail example.",
    signature: "note(ctx: ScriptContext, spec: DraftNoteSpec): string",
    example: layout(`    const detail = drafting.view(ctx, { name: "Note Example", scale: 16 });\n    drafting.rect(ctx, { view: detail, at: { x: units.in(0), y: units.in(0) }, width: units.in(36), height: units.in(20), lineStyle: "wide" });\n    drafting.note(ctx, { view: detail, at: { x: units.in(48), y: units.in(18) }, text: "14\\" INSULATED ROOF CURB\\nW/ CANT STRIP & FLASHING", leaders: [{ to: { x: units.in(36), y: units.in(14) } }] });`),
    topics: ["note", "sheet note", "add sheet note", "add a note to a sheet", "general notes", "callout", "leader", "text note", "mask", "arrow", "annotation", "note on 3d view", "annotate 3d view", "isometric note", "locked 3d view", "model leader"],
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
    name: "plumbing.markOpenEnd",
    summary: "Marks one end of an indirect waste or condensate pipe as open on purpose (an air gap over a floor sink or a condensate receptor), with an optional reason, so the `open-run-end` check and `checks.openEnds` stop listing it with the ends left open by accident (`clear: true` takes the mark off). Only a pipe segment on an indirect waste or condensate system takes the mark, and only an end that joins nothing; anything else is refused with the reason. The mark is not a finding that the discharge is right: `plumbing.reviewIndirectWaste` and the `indirect-waste-no-air-gap` check still judge the air gap, receptor, opening and direction, and `checks.openEnds({ includeIntentional: true })` lists the marked ends with their reasons.",
    signature: "markOpenEnd(ctx: ScriptContext, spec: MarkOpenEndSpec): { segment: string; end: \"start\" | \"end\"; marked: boolean }",
    topics: ["indirect waste", "condensate", "open end", "open as designed", "intentional", "air gap", "open-run-end", "discharge", "unconnected", "dispositions", "mark open", "receptor"],
    example: kitExampleSource("indirect-waste-open-end"),
  },
  {
    name: "plumbing.reviewIndirectWaste",
    summary: "Compare an open indirect waste or condensate pipe end with the clear rectangular opening centred on a selected receptor. Width and depth follow local axes. Supply rimOffset above the part insertion point. Reports the bare outlet’s lowest edge above the rim and projected edge margin (negative outside), both as lengths. Optional minimumGap and maximumGap are project limits. Missing receptor or dimensions are unverified. For unlisted pipe, supply the bare outlet outsideDiameter as a positive length for this review only. Otherwise a downward vertical outlet gives only the elevation gap, without a margin or limit check. Omit outsideDiameter for listed sizes. A full projection reports outsideDiameter and diameterSource (catalog or supplied). A review (not measured) lists its reasons: outside_opening (the pipe\u2019s outer edge crosses the opening), at_or_below_rim (the lowest edge is not above the rim), below_minimum and above_maximum (the gap is outside your limits), and verify_direction (the selected end is not a plumb drop: it is level, rises or leans, so the end face is not at one elevation and the projection does not show where it discharges; check that outlet by hand or redraw it as a vertical drop). verify_direction never clears a review and no option waives it. Check angled discharge, capture, splashing and applicable rules separately. Include levels, run_segment, mep_system, part, part_type and all load_point rows. See indirect-waste-review.",
    signature: "reviewIndirectWaste(ctx: ScriptContext, spec: IndirectWasteReviewSpec): IndirectWasteReview",
    topics: ["indirect waste", "condensate", "condensate air gap", "discharge", "air gap", "receptor", "floor sink", "missed drain", "open outlet", "air break", "drain alignment", "outlet diameter", "outside diameter", "edge margin"],
    example: kitExampleSource("indirect-waste-review"),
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
    example: kitExampleSource("move-stack"),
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
    name: "plumbing.drainFall",
    summary: "Read signed downstream pipe fall using explicit upstream and downstream ends. Compare geometry to a sourced design and the design separately to a supplied minimum. Vertical runs have no horizontal ratio.",
    signature: "drainFall(ctx: ScriptContext, spec: DrainFallSpec): DrainFallReport",
    example: kitExampleSource("signed-drain-fall"),
    topics: ["signed fall", "downstream", "upstream", "drain slope", "pipe fall", "design fall", "reverse slope", "check pipe slope against minimum", "minimum drain slope"],
  },
  {
    name: "plumbing.outfallReport",
    summary: "Audits every gravity drainage branch reaching one or all sewer outfalls (`plumbing.outfall_audit`): slope, invert clearance (IPC 712.1), per-branch fixture flood-level rim vs. manhole rim, and IPC 715.1 backwater valve protection (excluding vents and cleanout/VTR terminals).",
    signature: "outfallReport(ctx: ScriptContext, outfallOrOpts?: string | OutfallReportOptions, opts?: OutfallReportOptions): OutfallReport",
    example: route(`    const audit = plumbing.outfallReport(ctx);\n    ctx.report("Sewer outfall audit", { outfalls: audit.outfalls.length, branches: audit.totalBranches, findings: audit.findingCount });`, '{ levels: true, calc: ["plumbing.outfall_audit"] }'),
    topics: ["plumbing", "outfall", "sewer", "backwater valve", "ipc 715", "ipc 712", "flood rim", "drainage", "manhole", "gravity"],
  },
  {
    name: "plumbing.requiredFixtures",
    summary: "Required plumbing fixtures for an occupant load, from a table the person supplies with its source, against the fixtures modelled. Unknown, never zero, when a load or group can't be read. Needs licensed review.",
    signature: "requiredFixtures(ctx: ScriptContext, spec: RequiredFixturesSpec): RequiredFixturesResult",
    example: kitExampleSource("fixture-count-review"),
    topics: ["plumbing", "fixture count", "required fixtures", "occupant load", "water closets", "lavatories", "restrooms", "ipc 403", "how many toilets are required", "fixture shortfall"],
  },
  {
    name: "plumbing.serviceDemand",
    summary: "Water and sewer demand for a utility service-availability letter (`plumbing.service_demand`) from a unit mix (`{ \"1BR\": 120, \"2BR\": 80 }`, or the model's unit spaces) and amenities (pool, clubhouse, fitness, retail): total WSFU, peak gpm on a demand curve, average-day gpd, meter and service size, sewer average gpd by bedroom and use, peak factor and peak flow, every rate cited and overridable (the utility's rates govern). `table` places a Utility demand summary on a sheet. Preliminary, for coordination.",
    signature: "serviceDemand(ctx: ScriptContext, spec: ServiceDemandSpec): ServiceDemandReport",
    example: layout(`    const demand = plumbing.serviceDemand(ctx, {\n      unitMix: { "1BR": 24, "2BR": 16, "3BR": 4 },\n      // Fixture units per unit: the firm's values, or leave unitTypes out to read the project's UNIT-1BR… load templates.\n      unitTypes: { "1BR": { wsfu: 5.2 }, "2BR": { wsfu: 8.4 }, "3BR": { wsfu: 8.4 } },\n      amenities: [{ kind: "pool", persons: 40, fixtures: { HB: 1 } }, { kind: "retail", area: 2400, fixtures: { "WC-FT": 1, LAV: 1 } }],\n    });\n    ctx.report("Utility demand", { peakGpm: demand.water.peakGpm, meter: demand.water.meter?.size, service: demand.water.service?.size, sewerGpd: demand.sewer.averageGpd, peakSewerGpd: demand.sewer.peakGpd, notes: demand.notes });`, '{ levels: true, calc: ["plumbing.service_demand"] }'),
    topics: ["plumbing", "civil", "service availability", "availability letter", "will serve", "utility demand", "water demand", "sewer flow", "sewer demand", "wastewater flow", "gpd", "gallons per day", "peak gpm", "wsfu", "fixture units", "unit mix", "bedrooms", "dwelling units", "multifamily", "amenities", "pool", "clubhouse", "meter size", "water meter", "service size", "peak factor", "harmon", "hunter curve"],
  },
  {
    name: "plumbing.connectCombustionVent",
    summary: "Routes combustion exhaust (flue) and optional combustion-air intake from a gas-fired water heater, boiler, or furnace to a roof or sidewall termination point.",
    signature: "connectCombustionVent(ctx: ScriptContext, spec: ConnectCombustionVentSpec): ConnectCombustionVentResult",
    example: route(`    const wh = equipment.place(ctx, { level: "L1", type: "builtin:plumbing-water-heater-tank@1", at: { x: units.ft(8), y: units.ft(8) }, mark: "WH-1" });\n    plumbing.connectCombustionVent(ctx, { equipment: wh, level: "L1", termination: { x: units.ft(8), y: units.ft(14), height: units.ft(14) }, exhaust: { diameter: units.in(4), material: "pvc" }, intake: true });`),
    topics: ["plumbing", "combustion vent", "flue", "exhaust", "combustion air", "intake", "water heater", "boiler", "category iv"],
  },
  {
    name: "automation.drawings",
    summary: "Preview five live Building Automation sheets for one rooftop unit. The set covers airflow and controls, sequence, alarms and commissioning, BACnet points and trends, and state points with their EnergyPlus parts. What the model doesn't have prints as missing. Pass equipmentId and optionally start (101 by default). Returns sheet and view IDs. An existing matching set returns created=false. Conflicts stop the whole set. Include view, sheet and viewport alongside the controls reads shown in the example.",
    signature: "drawings(ctx: ScriptContext, spec: RtuDrawingSpec): RtuDrawingSet",
    example: kitExampleSource("rtu-drawings"),
    topics: ["building automation", "BAS", "HVAC controls", "RTU", "control flow diagram", "drawing generator", "BA-101", "sequence of operation", "BACnet", "sheets", "commissioning", "mechanical.rtu_drawings"],
  },
  {
    name: "automation.review",
    summary: "Trace connected supply outlets and return grilles by level in airflow. Review integration.fanProof, exhaust airflow, DDC and equipment responsibilities, wired I/O and BACnet point ownership with CSV. `operation` is the offline simulation's own case, for automation.simulate; the unit's sequence, alarms and field tests are in sequence.review. No device access.",
    signature: "review(ctx: ScriptContext, spec: RtuReviewSpec): RtuReview",
    example: kitExampleSource("rtu-controls"),
    topics: ["building automation", "BAS", "HVAC controls", "DDC", "RTU", "points list", "fan proof", "mechanical.rtu_controls", "commissioning", "CSV", "BACnet points", "point mapping", "sequence of operations", "alarm matrix", "trends", "trend logs"],
  },
  {
    name: "automation.configure",
    summary: "Preview a rooftop unit's control assignments using its linked controller. changes.channels sets controller terminals and changes.bacnet.instances sets object instances (0 to 4194302), each by a control point's mark or id; both are saved on the control points themselves, so the drawings, the points list and the BACnet list show the same ones. A mark two points share is refused: use the id. Set changes.bacnet.deviceId for the controller. Set changes.fanProof to differential-pressure, airflow-switch or unassigned and changes.exhaustId to the exhaust fan ID. Change network, sensor or served space. An empty channel clears a terminal. A unit with its own factory controller is its own controllerId. Call automation.review to inspect the result before approval.",
    signature: "configure(ctx: ScriptContext, spec: RtuConfigureSpec): void",
    example: kitExampleSource("rtu-controls"),
    topics: ["building automation", "BAS", "HVAC controls", "RTU", "DDC", "I/O", "channel assignments", "zone sensor", "mechanical.configure_rtu", "ZCO2", "BACnet", "device ID", "object instance", "point mapping"],
  },
  {
    name: "automation.simulate",
    summary: "Run a built-in RTU sequence scenario offline using an ID from automation.review(ctx, spec).operation.tests. Returns timed output steps, alarm events and trend samples with quality. Does not create field results.",
    signature: "simulate(ctx: ScriptContext, spec: { equipmentId: string; scenarioId: string }): RtuSimulation",
    example: kitExampleSource("rtu-controls"),
    topics: ["HVAC controls", "sequence of operations", "alarm history", "alarms", "trends", "trend logs", "functional tests", "fan failure", "BAS simulation", "mechanical.rtu_simulation", "OA-LOW", "OA-TRACK", "RELIEF-TRACK", "EA-TRACK", "EF-FAIL", "EF-STS", "OA-CFM", "RELIEF-CFM", "EA-CFM", "oa-tracking", "exhaust-proof"],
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
    summary: "Runs `mech.pressurization` (exhaust vs makeup/outdoor air balance for building, level, or zone) and optionally `mech.duct_system_pressure` (fan ESP & critical path) on a duct system. For one zone, pass scope: \"zone\" and zoneId. The raw calculation detail limits makeup heat to contributors in scope. See zone-air-balance. Without a connected fan, `pressure.requiredEspInWc` is null. See open-duct-pressure for estimated `pressure.totalPa` and warnings. With a connected fan, `pressure.requiredEspInWc` is duct friction and routed fittings plus every inline part and terminal that has a pressure drop entered; `pressure.criticalPath` lists each step (`kind`: duct, fitting or part) with what it adds in in. w.g., and `pressure.partsWithoutDrop` names the parts the total leaves out (also one warning in `pressure.issues`). Enter them with `mechanical.setPressureDrop` or `PartBuilder.airPressureDrop`. See duct-pressure-part-losses.",
    signature: "airBalance(ctx: ScriptContext, spec?: AirBalanceSpec): AirBalanceResult",
    example: route(`    equipment.place(ctx, { level: "L1", type: "builtin:rtu-5-ton@2", at: { x: units.ft(10), y: units.ft(10) }, mark: "RTU-1" });\n    const bal = mechanical.airBalance(ctx, { scope: "model" });\n    ctx.report("Air balance", bal.building);`, '{ levels: true, calc: ["mech.pressurization"] }'),
    topics: ["mechanical", "hvac", "air balance", "pressurization", "zone air balance", "makeup air", "makeup air load", "kitchen exhaust", "outdoor air", "exhaust", "fan esp", "static pressure", "external static pressure", "critical path", "duct pressure"],
  },
  {
    name: "mechanical.setPressureDrop",
    summary: "Enter the air pressure drop of placed parts on a duct system so the fan's external static pressure counts them: inline balancing, fire and smoke dampers, sound attenuators, filters and coils, and the diffuser, grille, register or louver a path ends on. `drop` is a pressure measure or a number in inches of water (in. w.g.), with `atCfm` when it is rated at another airflow (the report scales it by the square of the flow ratio); or give `lossCoefficient` (C on the velocity pressure at the part's fan-side duct connector). Stored on each part as `mechanical.pressure_drop`, `mechanical.pressure_drop_airflow` and `mechanical.loss_coefficient` (also accepted in `equipment.place(..., { values })`); a value on a placed part wins over its type's (`PartBuilder.airPressureDrop`). Pass `null` to clear. The value is the manufacturer's or the engineer's; nothing is looked up. Read the result with `mechanical.airBalance(ctx, { system })`.",
    signature: "setPressureDrop(ctx: ScriptContext, spec: SetPressureDropSpec): SetPressureDropResult",
    example: kitExampleSource("duct-pressure-part-losses"),
    topics: ["mechanical", "hvac", "pressure drop", "air pressure drop", "static pressure", "external static pressure", "fan esp", "critical path", "balancing damper", "volume damper", "fire damper", "smoke damper", "sound attenuator", "silencer", "filter", "coil", "diffuser", "grille", "register", "louver", "terminal pressure drop", "loss coefficient", "mechanical.pressure_drop", "in. w.g.", "parts carry no pressure drop"],
  },
  {
    name: "mechanical.mountRegister",
    summary: "Mount a duct-mounted register, grille or diffuser directly on exposed round, rectangular or flat oval duct without a branch segment. Use a level rigid segment. Left and right look from start toward end. Supply an air terminal type with one connector at the actual skin joint and values such as airflow in CFM. Use one of at, fromEnd or fraction (default midpoint). The 3D viewer and mesh exports cut the connector profile through that face. The terminal provides its own boot or saddle geometry. Verify curvature, opening, insulation and trim clearances against the selection.",
    signature: "mountRegister(ctx: ScriptContext, spec: MountRegisterSpec): MountedRegister",
    example: kitExampleSource("duct-registers"),
    topics: ["mechanical", "hvac", "exposed ductwork", "direct duct attached register", "duct opening", "register cutout", "duct mounted diffuser", "sidewall register", "saddle", "no branch", "round duct", "rectangular duct", "flat oval duct", "grille", "air terminal"],
  },
  {
    name: "mechanical.placeDamper",
    summary: "Inserts an inline volume, fire, smoke, combination fire/smoke, or backdraft damper on a straight duct segment (`at`, `fromEnd`, or `fraction`), matched to the duct size and air service (see mixed-system-dampers) and tagged with `damper_kind` for rated-wall checks. On vertical round ducts the generated ports and cylinder follow the riser or drop. See vertical-round-damper. Inline accessories (`duct_accessory`, `pipe_accessory`, or explicit `role: \"passthrough\"`) pass downstream airflow/flow upstream automatically, and saving a `part_type` refreshes serving run flows in the same commit.",
    signature: "placeDamper(ctx: ScriptContext, spec: PlaceDamperSpec): PlaceMechanicalAccessoryResult",
    example: route(`    const main = routes.along(ctx, { level: "L1", domain: "duct", size: routes.rect(units.in(20), units.in(12)), system: { id: "sa-1", kind: "supply_air", name: "Supply Air" }, height: units.ft(10), points: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(24), y: units.ft(0) }] });\n    mechanical.placeDamper(ctx, { segment: main.segment(1), at: units.ft(12), kind: "fire", mark: "FD-1" });`),
    topics: ["mechanical", "hvac", "damper", "vertical damper", "riser damper", "round damper", "duct drop", "fire damper", "smoke damper", "volume damper", "backdraft damper", "duct accessory", "passthrough", "airflow"],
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
    example: kitExampleSource("air-terminal-design-airflow"),
    topics: ["mechanical", "hvac", "diffuser", "grille", "air terminal", "connect diffusers", "connect_into", "duct branch", "cfm", "design airflow", "mechanical.airflow", "mep.air_terminal", "exhaust grille", "no airflow parameter", "bath exhaust", "flow propagation"],
  },
  {
    name: "mechanical.unitFlows",
    summary: "Each unit's connected terminal flow beside its scheduled flow: walks the runs joined to each unit's source connector (the engine's joins), sums design flows from terminals and load points (counting an attached point only once) and compares with `scheduled` (by part id or mark), else the unit connector's flow, else a part value. Read part, part_type, run_segment, run_fitting, mep_system, load_point and service_catalog. Missing flows, incomplete joins and shared sources withhold the comparison. Each row has a printable `line`. See supply.terminal_flow on Showcase M-101.",
    signature: "unitFlows(ctx: ScriptContext, options?: { units?: string[]; scheduled?: Record<string, number>; tolerance?: number }): UnitFlowsReport",
    example: kitExampleSource("unit-terminal-flow"),
    topics: ["mechanical", "hvac", "airflow", "cfm", "terminal flow", "unit", "schedule", "air balance", "heat pump", "diffuser"],
  },
  {
    name: "mechanical.psychrometrics",
    summary: "Evaluates ASHRAE Fundamentals Ch. 1 moist-air properties and HVAC processes (`state`, `siteCondition`, `mix`, `coil`, `erv`) using the model's site barometric pressure by default, including cold-climate ice branch (`-100 °C` to `200 °C`) and multi-design-day DOAS/RTU lookups. Supply `enthalpy` on the SI 0 °C datum (kJ/kg) or `enthalpyBtuLb` on the ASHRAE IP 0 °F datum, never both.",
    signature: "psychrometrics(ctx: ScriptContext, spec: PsychrometricsSpec): PsychrometricsResult",
    example: route(`    const peakOa = mechanical.psychrometrics(ctx, { op: "state", dryBulb: units.of("temperature", 95, "degF"), wetBulb: units.of("temperature", 76, "degF") });\n    ctx.report("Peak OA", peakOa.values);`, '{ levels: true, calc: ["mech.psychrometric_state"] }'),
    topics: ["mechanical", "hvac", "psychrometrics", "enthalpy", "wet bulb", "dew point", "humidity", "coil", "erv", "doas", "mixing"],
  },
  {
    name: "mechanical.selectUnit",
    summary: "Screens a stated mixed-air scenario against published capacity (`PartBuilder.coolingCapacityTables`). Verify the air route and fan duty separately. `verdict` is `pass`, `fail` or `not_verified`. `checks` compares thermal loads with available capacity. `states` shows design air conditions. Give `fan.stageWatts` at other airflows. For altitude-specific tables give `tablePressure` with the exact published source and range in Pa. Exclude outdoor air, plenum and fan heat from `roomLoad`. Give `plenumHeat` once as a thermal_power measure or Btu/h. `balance` reports room humidity. With reheat tables, `dehumidification` reports hourly mode shares, leaving air, whether both targets hold and `roomDrift` when prioritizing humidity. A relaxed moisture target uses its own operating point. `outdoor` and `heating.outdoorDryBulb` default to site design conditions. `saveToUnit: true` also keeps the cooling conditions and loads on the placed unit (`design_*` values), so an `hvac_system_schematic` draws its numbered air states and airflows, solved again each time it is drawn. `fan.stageWatts` and `tablePressure` are not kept there. Needs licensed review.",
    signature: "selectUnit(ctx: ScriptContext, spec: UnitSelectionSpec): UnitSelectionReport",
    example: kitExampleSource("rtu-real-performance"),
    topics: ["equipment selection", "unit selection", "RTU", "capacity check", "undersized unit", "shortfall", "psychrometrics", "mixed air", "coil leaving air", "supply air temperature", "latent load", "sensible heat ratio", "humidity setpoint", "hot gas reheat", "HGRH", "subcooling", "dehumidification", "room humidity", "heating rise"],
  },
  {
    name: "mechanical.energyCodeCheck",
    summary: "Checks each fan cooling unit's published data against the project's energy code of record (`code_of_record.energy`), or the one named in `code`, such as `iecc_2021`. There is no default edition: with neither, `ok` is false and `issues` says what to record. IECC 2021 C403 is supplied; `mechanical.saveEnergyCode` adds another edition or a place's amendments. It covers air economizer and exceptions, high limit, relief, fault detection, demand control ventilation, energy recovery, minimum efficiency, damper leakage, fan power and speed control, setback, automatic (optimum) start and electric heat. Each of `units[].checks` has `requirement` (`required`, `not_required`, `unknown`), `provided` (`yes`, `no`, `unknown`), `section`, `input`, `reason` and the local `amendments` it rests on. A missing input is `unknown`, never a pass; nominal tons and an estimated climate zone don't count. `openItems` lists what still needs an answer, `overall` the provisions over all units together (cooling without economizers), `notChecked` what the code data leaves out. `given` tries values the model doesn't hold (one size up, an added option). `tables.requirements`, `tables.openItems` and `tables.comcheck` go straight to `documents.staticTable` (view names are unique: give a second check `{ ...table, name }`); the last holds the values to type into COMcheck by hand, and nothing is sent there. Put product data on the type with `PartBuilder.hvacRatings` and `PartBuilder.energyCodeData`. Under a recorded code, a placed unit past a threshold without its option also gets a warning: `checks.clashes(ctx, { onlyRules: ['energy-code-option-missing'] })`. For review by a licensed professional against the locally adopted, amended code.",
    signature: "energyCodeCheck(ctx: ScriptContext, spec?: EnergyCodeCheckSpec): EnergyCodeReport",
    example: kitExampleSource("hvac-energy-code-check"),
    searchPhrases: ["does this rooftop unit need an economizer", "hvac energy code check", "comcheck mechanical", "is demand control ventilation required", "equipment efficiency meets code"],
    topics: ["energy code", "IECC", "IECC 2021", "C403", "economizer", "economizer required", "54,000 Btu/h", "relief air", "high limit", "demand control ventilation", "DCV", "energy recovery", "ERV", "minimum efficiency", "SEER2", "IEER", "EER", "fan power", "fan horsepower", "damper leakage", "optimum start", "automatic start", "setback", "electric resistance heat", "COMcheck", "compliance", "climate zone"],
  },
  {
    name: "mechanical.energyCode",
    summary: "An energy code as data, with its amendments applied: `code.parameters`, `tables`, `derived`, `exceptions` and `provisions`. `codes` lists the ids this model can use, and `vocabulary` every value a formula may read about a unit, its rooms and the project, with units. Without an id it gives the project's energy code of record, or `code: null` and the reason in `problem`. Read it before you write an amendment. Needs `determination` and `service_catalog` reads.",
    signature: "energyCode(ctx: ScriptContext, id?: string): EnergyCodeRecord",
    example: layout(`    const { codes, code, vocabulary } = mechanical.energyCode(ctx, "iecc_2021");\n    ctx.report("Codes here", codes);\n    ctx.report("Limits", code?.parameters.map((p) => p.name + " = " + p.value + " " + (p.unit ?? "")));\n    ctx.report("A formula can read", vocabulary.map((v) => "{" + v.name + "}"));`, "{ all: true }"),
    topics: ["energy code", "code edition", "code as data", "amendment", "IECC", "C403", "threshold", "limits", "exceptions", "vocabulary", "facts", "jurisdiction"],
  },
  {
    name: "mechanical.saveEnergyCode",
    summary: "Saves an energy code in the project and returns its id: a whole edition (`provisions` and what they read), or a state's, city's or firm's amendments to one (`base` and `changes`). Changes set a parameter, table rows, a table, an exception or a provision, or remove one. Each needs a `reason`, which prints beside every answer that rests on it. Conditions are formulas with units, such as `{unit.cooling_capacity_btuh} >= 36000 Btu/h`; the first case that is true answers and the last has no `when`. A provision can read a value MutinyBIM doesn't know: declare it in `facts` (or `change: \"fact\"`) and it is read from the unit's own parameter of that name. The set is checked first and refused with every problem in words. With `instrument`, `edition` and `jurisdiction` matching the project's record, `mechanical.energyCodeCheck` and the check rule use it before the plain edition. Only a model manager can apply it. Write numbers and your own words, never the code's text, and say where you read them in `source`.",
    signature: "saveEnergyCode(ctx: ScriptContext, code: ProvisionSetInput): string",
    example: kitExampleSource("energy-code-local-amendment"),
    searchPhrases: ["add a state energy code amendment", "different energy code edition", "local code amendment", "custom code rule", "use ASHRAE 90.1 instead of IECC"],
    topics: ["energy code", "local amendment", "state amendment", "code edition", "jurisdiction", "custom rule", "custom provision", "code as data", "IECC", "ASHRAE 90.1", "Title 24", "threshold", "override limit", "extend", "configure"],
  },
  {
    name: "mechanical.ventilationMultiZone",
    summary: "Computes ASHRAE 62.1-2019 §6.2.5 / Normative Appendix A (and IMC) multi-zone system ventilation efficiency `Ev`, critical zone, and required outdoor air intake `Vot = Vou / Ev` for a model unit or explicit zones, surfacing serving-unit capacity checks and schedule conflicts. With `unitId`, `recirculation` also checks rooms whose space use requires exhaust (art rooms, science labs, locker rooms, shops): the air they can return to the unit, after the exhaust modeled in zones that hold only such rooms (each zone's credit capped at its own supply; required exhaust alone is not credited, and a zone shared with other rooms counts its whole supply), against the use's limit on a shared supply airstream (IMC Table 403.3.1.1 note g: 10%). `over` adds a warning to `issues`. Example `school-ventilation`.",
    signature: "ventilationMultiZone(ctx: ScriptContext, spec: VentilationMultiZoneSpec): VentilationMultiZoneResult",
    example: route(`    const mz = mechanical.ventilationMultiZone(ctx, { systemLabel: "AHU-1", zones: [{ zoneId: "z1", name: "Office", voz: 200, primaryAirflow: 1000 }, { zoneId: "z2", name: "Conference", voz: 150, primaryAirflow: 300 }] });\n    ctx.report("Multi-zone Ev/Vot", { ev: mz.ev, votCfm: mz.votCfm, critical: mz.criticalZoneName });`, '{ levels: true, calc: ["mech.ventilation_multi_zone"] }'),
    topics: ["mechanical", "hvac", "ventilation", "ashrae 62.1", "multi-zone", "ev", "vot", "outdoor air", "critical zone", "recirculation", "exhaust required", "note g", "art room", "science lab", "locker room"],
  },
  {
    name: "mechanical.ductAcoustics",
    summary: "What a duct path takes off a sound per octave band (63 to 8000 Hz): duct, lined duct, 90° elbows, branch splits, end reflection, a plenum, or a manufacturer's insertion loss. Name drawn ducts and elbows by `elementId` and their clear size, liner, length and air speed are read. With `sources` (the manufacturer's sound power and where it is from, never a default) and a `room` it gives the room level, NC and dBA, checked against `target`. Unknowns are null with reasons in `issues`. A missing manufacturer value can hide a gain, so it withholds the bound too. A short boot is withheld: an elbow that changes size, or has less lined duct beside it than its own width, needs a tested insertion loss (a `data` piece). An engineering estimate from UFC 3-450-01, not a measurement, a rating or an STC. Not covered: noise the air makes, duct breakout, RC.",
    signature: "ductAcoustics(ctx: ScriptContext, spec: DuctAcousticsSpec): DuctAcousticsResult",
    example: kitExampleSource("lined-return-elbow-sound"),
    topics: ["mechanical", "hvac", "acoustics", "duct noise", "background noise", "sound attenuation", "insertion loss", "sound power", "octave band", "lined duct", "duct liner", "lined elbow", "return elbow", "sound boot", "silencer", "end reflection", "noise criteria", "NC", "dBA"],
    searchPhrases: ["duct noise calculation", "how much sound does a lined elbow take off", "room NC from fan sound power"],
  },
  {
    name: "mechanical.roomCrosstalk",
    summary: "How much sound passes from one room to another by a return opening, its duct and the ceiling plenum: the level difference per octave band and its mean over 500 to 4000 Hz. Takes the level in the source room with where it is from, the path pieces of `mechanical.ductAcoustics`, and the receiving room; add `partition` with its transmission loss per band to count the wall. It never reports an STC, which rates a partition, and a ceiling's CAC is recorded, not combined. Unknown bands are withheld in words. An engineering estimate, not a measurement or a rating.",
    signature: "roomCrosstalk(ctx: ScriptContext, spec: RoomCrosstalkSpec): RoomCrosstalkResult",
    example: kitExampleSource("lined-return-elbow-sound"),
    topics: ["mechanical", "acoustics", "crosstalk", "cross talk", "speech privacy", "transfer duct", "return air plenum", "ceiling plenum", "room to room", "sound transmission", "STC", "CAC", "lined elbow", "transfer grille"],
    searchPhrases: ["speech between rooms through the ceiling plenum", "transfer duct sound"],
  },
  {
    name: "mechanical.outdoorAirDelivery",
    summary: "One modeled room on one site summer day, 08–17 solar time. Give the room and delivered temperatures in °C, relativeHumidity as a fraction, primary fan heat in W and dry-air flows in kg/s. Supply one leaving state after treatment, 'untreated', or one stream per hour. Direct air changes residual room load. Air sent to the return changes the coil inlet. Exhaust equals outdoor flow. Positive W and kg/s water mean removal. netPeak counts upstream treatment once at the same hour as the primary coil. Signed balances only. Check warnings. Null offCoil means the required state is unsupported. Negative coilWaterKgPerS requires humidification. Verify routing, plenum pickup and equipment separately. Requires reads.all.",
    signature: "outdoorAirDelivery(ctx: ScriptContext, spec: OutdoorAirDeliverySpec): OutdoorAirDeliveryReport",
    example: kitExampleSource("plenum-return-coil-load"),
    topics: ["mechanical", "DOAS", "ERV", "treated outdoor air", "room load", "return air", "humidity", "hourly air balance"],
  },
  {
    name: "mechanical.designDayLoads",
    summary: "Computes ASHRAE design-day cooling (sensible, latent, total Btu/h & tons), heating (Btu/h), and supply airflow (CFM) per space from 3D space boundaries and site design days. Loads are at the coil, with outdoor air. Each room's airflow comes from its own load without outdoor air (`roomCoolingSensibleBtuh`, `roomHeatingBtuh`), at least the outdoor air minimum, and `airflowGovernedBy` says which set it. `units` estimates gross cooling at each unit’s peak hour, including outdoor air and fan heat. Net or nominal ratings alone cannot verify equipment selection. `incompleteUnits` explains missing inputs and gives a simultaneous room peak when available. A return open to the ceiling plenum needs its port marked open (example `plenum-return-coil-load`). The airflow assumes a supply air difference: set `supplyDeltaTF` (default 20) and `heatingSupplyDeltaTF` (default 34) to the unit's real supply air. Solar gains use true bearings. Example `room-airflow`. Pass `{ apply: true }` to persist calculated `load_point` records (`basis: \"calc\"`) onto each space.",
    signature: "designDayLoads(ctx: ScriptContext, spec?: DesignDayLoadsSpec): DesignDayLoadsResult",
    example: route(`    const loads = mechanical.designDayLoads(ctx);\n    ctx.report("Design-day loads", { tons: loads.coolingTons, heatBtuh: loads.heatingTotalBtuh, cfm: loads.supplyCfm, supplyAirBelowRoomF: loads.supplyDeltaTF, units: loads.units.map((u) => ({ mark: u.mark, hour: u.hour, grossBtuh: u.totalBtuh, ratingBasis: u.ratedFrom })), incompleteUnits: loads.incompleteUnits });`, '{ levels: true, kinds: ["site", "space", "zone", "wall", "opening", "slab", "architecture.roof", "load_point", "part", "part_type"], calc: ["mech.thermal_design_day_loads"] }'),
    topics: ["mechanical", "hvac", "thermal", "loads", "cooling", "heating", "design day", "energyplus", "tonnage", "load_point", "cfm", "supply airflow", "room airflow", "supply air temperature", "unit peak hour", "block load", "rated capacity", "rooftop unit", "is the unit big enough", "equipment check", "solar gains", "true bearings"],
  },
  {
    name: "mechanical.loadCalculationReport",
    summary: "One load calculation report as data: each unit's coil load at its own peak hour (or, in `incompleteUnits`, why it can't be worked), every room (cooling, heating, supply airflow and what set it, outdoor air), what makes up the load, whether the loads saved in the model still agree with this calculation, and `toConfirm`: every input that was assumed and every room or unit left out, with where. The loads are a design-day reference calculation, not an EnergyPlus run. Changes nothing. Show `toConfirm` to the engineer with the numbers. Put it on sheets with `mechanical.placeLoadReport`. Example `load-calculation-report`.",
    signature: "loadCalculationReport(ctx: ScriptContext, spec?: LoadCalculationReportSpec): LoadCalculationReportResult",
    example: route(`    const report = mechanical.loadCalculationReport(ctx);\n    ctx.report("Load report", report.ok ? { units: report.units.map((u) => ({ mark: u.mark, coilLoadBtuh: u.totalBtuh })), notWorked: report.incompleteUnits.map((u) => ({ mark: u.mark, reason: u.reason })), heatingBtuh: report.building?.heatingBtuh, savedLoads: report.savedLoads?.message, toConfirm: report.toConfirm } : { problem: report.problem });`, '{ all: true, calc: ["mech.load_calculation_report"] }'),
    topics: ["mechanical", "hvac", "load calculation report", "load report", "loads", "manual n", "block load", "room loads", "cooling", "heating", "assumptions", "load summary", "equipment sizing", "submittal", "saved loads out of date", "what the load calculation assumed", "inputs to confirm", "is EnergyPlus used for the loads", "which method works the loads", "last hour worked"],
  },
  {
    name: "mechanical.placeLoadReport",
    summary: "Places one part of the load calculation report on a sheet as a live table: `summary`, `rooms`, or `assumptions` (what to confirm). A list longer than 40 rows goes on in the next `page`; `mechanical.loadCalculationReport(ctx).pages` says how many there are. The table prints in the model's units and follows the model until the sheet is issued.",
    signature: "placeLoadReport(ctx: ScriptContext, sheetRef: string, options: PlaceLoadReportOptions): string",
    example: layout(`    const sheet = documents.sheet(ctx, { number: "M-310", name: "Load Calculation Report" });\n    mechanical.placeLoadReport(ctx, sheet, { section: "summary", at: { x: units.mm(45), y: units.mm(45) } });\n    mechanical.placeLoadReport(ctx, sheet, { section: "assumptions", at: { x: units.mm(420), y: units.mm(45) } });`, '{ levels: true, kinds: ["sheet", "drawing_item"] }'),
    topics: ["mechanical", "hvac", "load calculation report", "load report", "sheet", "schedule", "table", "submittal"],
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
    name: "civil.plant",
    summary: "Places a built-in planting part: royal, sabal (cabbage), foxtail or Medjool date palm (trunkHeight, frondLength), clipped hedge (length, width, plantHeight), clumping ornamental grass or tropical broadleaf shrub (plantHeight). True-size plan symbol; on grade or onSlab. Example landscape-amenity-deck.",
    signature: "plant(ctx: ScriptContext, spec: CivilPlantSpec): PlacedPart",
    example: layout(`    const palm = civil.plant(ctx, { species: "royal_palm", level: "L1", at: { x: units.ft(0), y: units.ft(0) }, trunkHeight: units.ft(20) });\n    civil.plant(ctx, { species: "clipped_hedge", level: "L1", at: { x: units.ft(12), y: units.ft(0) }, length: units.ft(10), plantHeight: units.ft(3) });\n    ctx.report("Planting", { palm: palm.id });`),
    topics: ["civil", "landscape", "planting", "palm", "royal palm", "sabal", "cabbage palm", "foxtail", "date palm", "medjool", "shrub", "hedge", "ornamental grass", "tropical", "tree"],
  },
  {
    name: "civil.groundcover",
    summary: "A groundcover planting as an area fill: a civil.site_surface of civil.groundcover, depth thick (default 6 in.) on the level. Plans hatch it; 3D draws low foliage. Returns its id.",
    signature: "groundcover(ctx: ScriptContext, spec: CivilGroundcoverSpec): string",
    example: layout(`    const bed = civil.groundcover(ctx, { level: "L1", species: "Asiatic jasmine", points: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(20), y: units.ft(0) }, { x: units.ft(20), y: units.ft(6) }, { x: units.ft(0), y: units.ft(6) }] });\n    ctx.report("Groundcover", { bed });`),
    topics: ["civil", "landscape", "groundcover", "ground cover", "planting bed", "area fill", "lawn", "planting"],
  },
  {
    name: "civil.amenity",
    summary: "Places a built-in amenity: sling chaise lounge, 9 ft market umbrella (open: false furls it), 10 ft freestanding cabana, or round fire pit in a curved bench (its fire glows at dusk). Real size, plan symbol, on grade or onSlab.",
    signature: "amenity(ctx: ScriptContext, spec: CivilAmenitySpec): PlacedPart",
    example: layout(`    civil.amenity(ctx, { item: "chaise_lounge", level: "L1", at: { x: units.ft(0), y: units.ft(0) }, rotationDeg: 90 });\n    civil.amenity(ctx, { item: "market_umbrella", level: "L1", at: { x: units.ft(4), y: units.ft(0) }, open: false });\n    civil.amenity(ctx, { item: "fire_pit", level: "L1", at: { x: units.ft(20), y: units.ft(0) } });`),
    topics: ["civil", "amenity", "pool deck", "pool furniture", "chaise", "lounger", "umbrella", "cabana", "fire pit", "seating", "site furniture"],
  },
  {
    name: "civil.scaleFigure",
    summary: "Places a scale figure: standing adult 1750 mm tall, or seated with hips on an 18 in. seat (on a bench or chair). Simple massing facing -Y for views and renders.",
    signature: "scaleFigure(ctx: ScriptContext, spec: CivilScaleFigureSpec): PlacedPart",
    example: layout(`    civil.scaleFigure(ctx, { pose: "standing", level: "L1", at: { x: units.ft(0), y: units.ft(0) } });`),
    topics: ["civil", "scale figure", "person", "people", "entourage", "human scale", "render"],
  },
  {
    name: "civil.siteLight",
    summary: "Places a dusk light with an emissive lens: in-grade uplight 2700K or 3000K, string lights (span, hangHeight, sag), or surface-mount pool light on a pool wall (onWall, height). Visual accents for renders, not photometric luminaires.",
    signature: "siteLight(ctx: ScriptContext, spec: CivilSiteLightSpec): PlacedPart",
    example: layout(`    civil.siteLight(ctx, { item: "uplight_2700k", level: "L1", at: { x: units.ft(0), y: units.ft(0) } });\n    civil.siteLight(ctx, { item: "string_lights", level: "L1", at: { x: units.ft(10), y: units.ft(0) }, span: units.ft(24), sag: units.in(10) });`),
    topics: ["civil", "lighting", "dusk", "night", "uplight", "landscape lighting", "string lights", "festoon", "pool light", "emissive", "glow"],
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
    summary: "Check a preset or custom vehicle swept path in plan or on terrain. Use a preset id or supply geometry in feet and degrees (3–80° steering lock) for this read. terrain.surfaceId selects the only ground checked against supplied limits; missing ground cannot pass.",
    signature: "sweptPath(ctx: ScriptContext, spec?: CivilSweptPathSpec): RunResult",
    example: kitExampleSource("civil-swept-terrain"),
    topics: ["civil", "swept path", "autoturn", "turning radius", "fire apparatus", "wb-67", "refuse truck", "su-30", "truck ramp", "grade limit", "cross slope", "ground clearance", "break over", "high centre", "approach angle", "departure angle", "overhang strike", "custom vehicle", "design vehicle dimensions"],
    searchPhrases: ["swept path terrain", "truck ramp grade", "vehicle ground clearance", "fire truck access grade", "truck cross slope", "trailer break over", "front overhang strike", "vehicle swept path", "custom vehicle swept path", "custom design vehicle", "custom truck on grade"],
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
    summary: "Returns the current hosted branch metadata for this script run (`{ id, name, state, revision, baseRevision, parentId, proposal }`: compare `revision` with `proposal.checks.revision` to spot stale source checks. `parentId` is the branch it was started from, `null` when started from Main; `proposal` is a pending merge, without approval decisions, `null` when none, absent when the host can't tell), or `null` when running on Main.",
    signature: "current(ctx: ScriptContext): (SliceBranchInfo & { readonly revision: number }) | null",
    example: layout(`    ctx.report("Current branch", branches.current(ctx));`, "{}"),
    searchPhrases: ["which branch am I on"],
    topics: ["branch", "branches", "current branch", "main", "hosted branch"],
  },
  {
    name: "branches.list",
    summary: "Returns visible branches on this model (`readonly SliceBranchInfo[]`): open, merged and closed, each with its `state`, `parentId` (the branch it was started from, `null` for Main), `baseRevision` on that parent and `proposal`: its pending merge (`{ id, state }`), `null` when none, absent when the host can't tell. Where the host also supplies automated checks, read `proposal.checks` for counts, clash and validation findings, and Print Proof on changed sheets. Check `proposal.checks.sheets` for the sheet numbers proofed across all batches and `proposal.checks.complete` for partial checks. The target branch can require complete checks with no errors on the latest revision. An approved proposal can still be open. See Pull requests or Merges in the editor for decisions.",
    signature: "list(ctx: ScriptContext): readonly SliceBranchInfo[]",
    example: layout(`    const all = branches.list(ctx);\n    ctx.report("Hosted branches", {\n      pendingMerge: all.filter((b) => b.proposal).map((b) => ({ name: b.name, id: b.proposal?.id, state: b.proposal?.state, checks: b.proposal?.checks?.words ?? "Not available" })),\n      open: all.filter((b) => b.state === "open" && !b.proposal).map((b) => b.name),\n      ended: all.filter((b) => b.state === "merged" || b.state === "closed").map((b) => ({ name: b.name, state: b.state })),\n    });`, "{}"),
    searchPhrases: ["merge proposed awaiting approval", "pending merge proposal", "did my branch merge", "branch disappeared", "lost branch", "which branches wait for approval", "branch proposal status", "merge proposal checks", "proof all changed sheets", "review changed sheets", "checks on changed sheets", "print proof on a pull request", "checks on a merge proposal", "ci on a pull request", "automated checks before review", "what did the merge checks find", "pull request checks"],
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
    name: "pullRequests.list",
    summary: "List visible hosted model pull request summaries with reads.pullRequests set to true. Returns null on hosts without model reviews. Use the id from a row to read a discussion with pullRequests.get.",
    signature: "list(ctx: ScriptContext): readonly ScriptPullRequest[] | null",
    example: pullLayout(`    const rows = pullRequests.list(ctx);
    ctx.report("Reviews", rows?.map(p => ({ id: p.id, number: p.number, title: p.title, status: p.status })) ?? "Hosted reviews unavailable");`, "{ pullRequests: true }"),
    searchPhrases: ["list model pull requests", "show open model PRs", "list pull requests", "find reviews for this model"],
    topics: ["model PR", "pull requests", "review queue", "merge proposals", "branch", "discussion"],
  },
  {
    name: "pullRequests.get",
    summary: "Read one hosted pull request with discussion threads, reactions, participants, blockers, current checks, events and up to 200 recent branch commits. The checks cover the source branch at checks.revision. When supplied, checks.scope gives the base and target revisions of the comparison. Rebase and refresh to include target changes. When the comparison conflicts with the target, a blocker names the first conflicting element ids and conflicts lists each one (see pullRequests.conflicts). When submitted is present, it identifies the revisions awaiting re-submission. When available, mergePolicy shows whether the destination allows the model owner or named merge admins to merge in addition to the author. Only a person in the editor can change branch rules or merge. Set reads.pullRequests to its id from pullRequests.list. Hosts without this service return null.",
    signature: "get(ctx: ScriptContext): ScriptPullRequest | null",
    example: pullLayout(`    const pr = pullRequests.get(ctx);
    ctx.report("Review", pr ? { title: pr.title, version: pr.version, mergePolicy: pr.mergePolicy ?? null, threads: pr.threads.slice(-3), commits: pr.commits?.slice(-5), checks: pr.checks } : "Hosted reviews unavailable");`, '{ pullRequests: "00000000-0000-4000-8000-000000000001" }'),
    searchPhrases: ["read pull request discussion", "read model PR", "show pull request checks", "who reviewed this pull request", "who can merge", "model owner merge", "merge admins", "branch protection rules"],
    topics: ["model PR", "pull request", "review history", "checks", "discussion", "reviewers"],
  },
  {
    name: "pullRequests.conflicts",
    summary: "List what stops a hosted pull request merging cleanly: each element that conflicts with the target at the revisions pullRequests.get reports, with elementId, elementKind, elementName, the kind of conflict (both_modified, deleted_on_main, deleted_on_branch, both_added, connection, duplicate_document), words that say how to settle it, and fields with each conflicting path. A short value comes whole as base, ours (the target) and theirs (the branch). A long list, map or text comes as compact: its size on each side with added, removed and changed counts and up to 5 ids each, never three full copies. Private notes are named and withheld. Up to 25 conflicts; pullRequests.get(ctx).conflictsCount is the total when more. Empty when nothing conflicts; null on hosts without model reviews. Set reads.pullRequests to the request id. Fix a conflict with an ordinary edit on the branch (make the field match the target, or redo the change), then read again: once nothing conflicts, the author or the model owner submits the latest revisions for review.",
    signature: "conflicts(ctx: ScriptContext): readonly ScriptPullConflict[] | null",
    example: pullLayout(`    const conflicts = pullRequests.conflicts(ctx);
    ctx.report("Conflicts", conflicts === null ? "Hosted reviews unavailable" : conflicts.map(c => ({
      id: c.elementId, element: c.elementName ?? c.elementKind, kind: c.kind,
      fields: c.fields?.map(f => f.compact ? { path: f.path, ours: f.compact.ours, theirs: f.compact.theirs } : f),
    })));`, '{ pullRequests: "00000000-0000-4000-8000-000000000001" }'),
    searchPhrases: ["which elements conflict in a pull request", "list merge conflicts", "resolve the merge conflicts on the branch", "pull request blocked by conflicts", "conflicting fields", "why can't this branch merge"],
    topics: ["model PR", "pull request", "merge conflict", "conflicts", "blockers", "both modified", "branch"],
  },
  {
    name: "pullRequests.comment",
    summary: "Start a discussion on one model pull request. Set reads.pullRequests to its id. Supply a body and optionally an element, view, sheet or revision anchor at the reviewed branch head. A person confirms each assistant post. Use one action per script without edits.",
    signature: "comment(ctx: ScriptContext, spec: { body: string; anchor?: ScriptPullAnchor }): void",
    example: pullLayout(`    const pr = pullRequests.get(ctx);
    if (pr?.canComment) pullRequests.comment(ctx, { body: "Please check the clearance at the door." });
    else ctx.report("Review", "Open a writable model pull request.");`, '{ pullRequests: "00000000-0000-4000-8000-000000000001" }'),
    searchPhrases: ["comment on a model pull request", "add a PR comment", "start a discussion"],
    topics: ["model PR", "pull request comment", "discussion thread", "review note", "comment"],
  },
  {
    name: "pullRequests.reply",
    summary: "Reply as the assistant to one open thread in the model pull request named by reads.pullRequests. Use the thread id from pullRequests.get. The person confirms the reply.",
    signature: "reply(ctx: ScriptContext, spec: { threadId: string; body: string }): void",
    example: pullLayout(`    const pr = pullRequests.get(ctx);
    const thread = pr?.threads.find(t => !t.resolved);
    if (pr?.canComment && thread) pullRequests.reply(ctx, { threadId: thread.id, body: "Which clearance applies?" });
    else ctx.report("Review", "Choose an open thread.");`, '{ pullRequests: "00000000-0000-4000-8000-000000000001" }'),
    searchPhrases: ["reply to a review thread", "reply to PR comment", "reply to a pull request comment"],
    topics: ["model PR", "discussion", "thread", "reply", "respond", "review comments"],
  },
  {
    name: "pullRequests.finding",
    summary: "Record a finding as an assistant comment anchored to the reviewed revision or an element, view or sheet. Use the pull request id in reads.pullRequests and its branchHead as revision. The person confirms the post. Findings do not change automated checks or review decisions.",
    signature: "finding(ctx: ScriptContext, spec: { anchor: ScriptPullAnchor; body: string }): void",
    example: pullLayout(`    const pr = pullRequests.get(ctx);
    if (pr?.canComment) pullRequests.finding(ctx, { anchor: { kind: "revision", id: String(pr.branchHead), revision: pr.branchHead }, body: "The return path needs coordination." });
    else ctx.report("Review", "Choose a pull request first.");`, '{ pullRequests: "00000000-0000-4000-8000-000000000001" }'),
    searchPhrases: ["flag an element in a review", "post a review finding", "anchor a comment to a sheet"],
    topics: ["model PR", "pull request finding", "anchor", "element comment", "sheet", "view", "revision"],
  },
  {
    name: "pullRequests.requestReview",
    summary: "Request human review on an open model pull request. Set reads.pullRequests to its id. A person confirms the assistant’s request. The host selects eligible existing reviewers and records the recipients on a new thread. This leaves assignments and decisions unchanged.",
    signature: "requestReview(ctx: ScriptContext, spec: { body: string }): void",
    example: pullLayout(`    const pr = pullRequests.get(ctx);
    if (pr?.canComment && pr.status === "open") pullRequests.requestReview(ctx, { body: "Please review the revised equipment schedule." });
    else ctx.report("Review", "Choose a pull request first.");`, '{ pullRequests: "00000000-0000-4000-8000-000000000001" }'),
    searchPhrases: ["ask for a human review", "request review on a pull request", "ask reviewers to check a model PR"],
    topics: ["model PR", "request review", "reviewers", "human review", "comment"],
  },
  {
    name: "branches.proposeMerge",
    summary: "Request a merge proposal for the current hosted branch. Check its parent before proposing. A nested branch targets its parent branch. A top-level branch targets Main. Once a nested branch's parent has merged into Main, it targets Main (re-parent on merge), compared from where the branch started on that parent: the parent's work is already on Main, so only this branch's own edits are proposed and Main changing a field it changed is listed in `conflicts`. The preview submits nothing: on hosted MutinyBIM it shows the proposal the editor's Propose merge would save (`proposal`: target, both heads, parts, conflicts). Inspect `proposal.check_results` for the checked revision, scope, severity counts, completeness and top findings before applying. Missing or null means unavailable. The person approves every apply; the branch approval rule never covers it. The apply then saves that proposal for the person, naming the assistant, or refuses it as stale. For a stale open pull request, the author or owner can submit the latest revisions with the same operation. The preview names the discussion (`proposal.refreshes`) and version (`proposal.pull_version`). A refresh keeps the title, body, reviewers and threads, and adds the summary to the activity log. If the discussion changes during approval, preview again. It needs edit access to the branch and its target. A proposal does not approve or apply changes. The saved `proposal.checks` in `branches.list` or `branches.current` may cover an older revision. For a hosted pull request, use `pullRequests.get` for current checks. These run on the source branch only. When available, checks.scope identifies the comparison revisions. Rebase before refreshing to include target changes. The target branch can require complete checks with no errors on the latest revision. On a model server that doesn't review merges (no approval provider), it is refused at the preview and no proposal is made. Run in its own script without model edits.",
    signature: "proposeMerge(ctx: ScriptContext, spec?: BranchProposeMergeSpec): void",
    example: layout(`    branches.proposeMerge(ctx, { summary: "Ready for review" });\n    ctx.label("Propose merge for review");`, "{}"),
    searchPhrases: ["merge branch", "merge a branch into main", "propose branch merge", "send branch for review", "preview merge checks", "check branch before merging", "merge findings before review", "request review before merging to main", "submit branch for approval", "merge to main", "refresh pull request", "refresh stale pull request", "resubmit updated branch", "submit latest revisions for review", "update merge proposal"],
    topics: ["branch", "branches", "merge", "propose merge", "pull request", "hosted branch"],
  },
  {
    name: "branches.rebaseFromMain",
    summary: "Requests pulling/rebasing Main's latest changes into the current open hosted branch using field-level three-way merge. Pass optional `resolutions` (`{ elementId, field?, choose: 'ours' | 'theirs' | 'custom', value? }`, where `ours` = Main and `theirs` = branch) to resolve real conflicts deterministically. A stored record it carries unchanged is kept with a `warnings` entry, as `branches.rebase`. Run in its own script without model edits.",
    signature: "rebaseFromMain(ctx: ScriptContext, spec?: BranchRebaseFromMainSpec): void",
    example: layout(`    branches.rebaseFromMain(ctx, {\n      summary: "Pull latest Main updates into this branch",\n      // Optional explicit conflict resolutions (ours = Main, theirs = branch):\n      // resolutions: [{ elementId: "part-1", choose: "ours" }],\n    });\n    ctx.label("Rebase current branch from Main");`, "{}"),
    topics: ["branch", "branches", "rebase", "pull from main", "update from main", "sync main", "hosted branch", "resolutions", "conflicts"],
  },
  {
    name: "branches.mergeInto",
    summary: "Requests merging one hosted branch into another: `source` (default: the current branch) into `target` (id or exact name), with a field-level three-way merge from where they last agreed (the fork point, or the last merge between them). The preview lists creates, edits, deletes and structured conflicts (element ids with their kind and name, and fields: short values whole, a long list, map or text as `compact` counts with a few added, removed and changed ids); resolve them with `resolutions` (`ours` = target, `theirs` = source, `custom` + `value`). Apply checks both branch identities and revisions against the preview, even when unattended. If either branch changes, preview the merge again. Each merge lands as one revision on the target, keeping element ids. Approval is required unless the owner allows unattended merges between verified development branches into the active branch. Closing the source always asks. Removing a level, host, type or system that the target's new or changed records still stand on is a `deleted_on_branch` conflict on the removed record with `dependentIds` (the records that use it), never a silent orphan: `ours` keeps it; move or remove those records first to take the removal. A carried record that uses something the target removed is a `deleted_on_main` conflict. Each conflict's `words` name the two branches (never Main) and end with how to settle it: resolve, then preview the merge again. An element the merge would change that is locked or pinned on the target (its own lock: existing conditions or issued work; or a locked element, group or category) is a `locked_on_target` conflict with `lock` (`kind`, `reason`, `by`), named in the preview because landing it would be refused: release the lock on the target first (`building.unlock` for a pin, the editor for element, group or category locks), or keep the target's copy with `ours`. `ours` on the whole element also applies to an element without a conflict (created, changed, auto-merged or removed by the source): its incoming change and connections are left out. The answer's `resolutions` reports each one as `applied`, `not_applied` (with words) or `unmatched` (no such id in this merge). Long id lists in the answer show the first 50 with `<list>_count`. `closeSource: true` also requires edit access to the source and closes it after the merge. Refused when the target is Main: Main only changes through `branches.proposeMerge`. Run in its own script without model edits.",
    signature: "mergeInto(ctx: ScriptContext, spec: BranchMergeIntoSpec): void",
    example: layout(`    branches.mergeInto(ctx, {\n      source: "Plumbing",\n      target: "Unified construction set",\n      summary: "Condensate interface",\n      // Settle a conflict (ours = target, theirs = source):\n      // resolutions: [{ elementId: "sd-1", choose: "theirs" }],\n      // Keep the target's copy of an element (a pinned wall, or any change without a conflict):\n      // resolutions: [{ elementId: "wall-1", choose: "ours" }],\n    });\n    ctx.label("Merge Plumbing into the unified construction set");`, "{}"),
    searchPhrases: ["stale merge preview", "branch changed before merge", "into another branch", "merge into another branch", "merge branch into branch", "combine branches", "integrate trade branches", "trade branch into unified branch", "merge deleted level conflict", "orphaned elements after merge", "merge refused locked element", "merge pinned element on target", "locked on target", "keep target copy ours", "resolution ignored", "auto merged ours"],
    topics: ["into another branch", "branch to branch", "integrate", "coordination", "parent branch", "resolutions", "conflicts", "locked", "pinned", "locked_on_target"],
  },
  {
    name: "branches.setApprovals",
    summary: "A model manager sets this rule on Main with human approval. `each_step` (default) asks for every step. Choosing `none` allows all authorized editors’ agents to apply edits, deletes, rebases and merges into the active development branch unattended. Only verified open development branches qualify. Check `lands_without_approval` in the preview. Main, sign-offs, locks, library writes, exports, proposals to Main and closing a branch still require approval. Read the rule on Main with `branches.approvals(ctx)`.",
    signature: "setApprovals(ctx: ScriptContext, spec: BranchApprovalsSpec): void",
    example: layout(`    // On Main, as the model's owner: allow unattended edits on eligible development branches.\n    branches.setApprovals(ctx, { approvals: "none" });\n    ctx.label("Allow unattended work on eligible development branches");`, "{}"),
    searchPhrases: ["approval on branches", "no approval on branch", "yolo branch", "protected branch", "branch protection", "stop asking for approval on branch", "turn off branch approvals", "approve every step on branches"],
    topics: ["branch", "branches", "approval", "approvals", "protection", "protected branch", "main", "owner", "settings"],
  },
  {
    name: "branches.approvals",
    summary: "Read the owner’s rule on Main. `each_step` (default) requires approval. `none` enables unattended work on eligible development branches. A branch may hold an older copy of the rule. Check `lands_without_approval` in the preview.",
    signature: "approvals(ctx: ScriptContext): BranchApprovals",
    example: layout(`    ctx.report("Branch approval rule", { approvals: branches.approvals(ctx) });`, "{}"),
    searchPhrases: ["branch approval rule", "do branches need approval"],
    topics: ["branch", "branches", "approval", "approvals", "protection"],
  },
  {
    name: "branches.rebase",
    summary: "Requests pulling the parent's latest changes into the current open branch with a field-level three-way merge: its parent branch, or Main for a branch started from Main (`onto` defaults to `\"parent\"`; `\"main\"` is for a branch started from Main). Open child copies block a rebase. Preview names a visible blocking copy. Review its changes, then merge it or close it if unneeded. Once the parent branch has merged into Main, the rebase goes onto Main (with either `onto`) and the branch then starts from Main (re-parent on merge): the merge base is where the branch started on that parent, so its own edits made before and after the parent merged are kept and only Main's own changes to the same fields conflict; `branches.list` then shows no `parentId` for it. Optional `resolutions` (`ours` = the line rebased onto, `theirs` = this branch). `branches.rebaseFromMain` is the older name. A record this branch already stores that the rebase carries unchanged (the parent never touched it) is kept as stored even when it breaks a rule it was saved before (a part type body naming a material by display name): the saved result's `warnings` (`element_ids`, `words`) name each, so fix it on the branch. A record the rebase changes, a resolved conflict, or one the parent's change breaks is still checked and refused. A rebase that conflicts changes nothing and answers `conflicts` as `branches.mergeInto` does: each element's id, kind and name with its fields, short values whole and a long list, map or text as `compact` counts (up to 25 conflicts, then `conflicts_count`). Run in its own script without model edits.",
    signature: "rebase(ctx: ScriptContext, spec?: BranchRebaseSpec): void",
    example: layout(`    branches.rebase(ctx, { summary: "Pick up the unified set's latest changes" });\n    ctx.label("Rebase this branch onto its parent");`, "{}"),
    searchPhrases: ["open child copies", "cannot rebase parent", "rebase onto parent", "pull parent changes", "update from parent branch", "rebase branch", "rebase refused old record", "rebase warnings", "parent branch was merged", "rebase onto main after parent merged"],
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
    example: kitExampleSource("sightline-study"),
    searchPhrases: ["is the rooftop unit visible from the street", "line of sight to rooftop equipment", "prove the equipment is screened by the parapet", "sightline from eye level"],
    topics: ["line of sight", "sightline", "sight line", "visibility", "visible", "hidden", "screening", "screen", "parapet", "rooftop equipment", "rooftop unit", "exhaust discharge", "eye level", "eye height", "viewpoint", "zoning", "planning review", "occlusion", "clearance"],
  },
  {
    name: "sightlines.study",
    summary: "The same test from many viewpoints at once (up to 50, names unique): each viewpoint's sightlines.visibility result, one row per viewpoint and target (verdict, samples seen, grazed screen, clearance in words) and a count of hidden, partly visible and visible. Requires measurable targets in the completed active phase. Declare reads: { all: true }.",
    signature: "study(ctx: ScriptContext, spec: SightlineStudySpec): SightlineStudyResult",
    example: kitExampleSource("sightline-study"),
    searchPhrases: ["line-of-sight study", "viewpoints around the property", "sightline study for planning"],
    topics: ["line of sight", "sightline study", "viewpoints", "visibility study", "screening study", "zoning", "planning review", "rooftop equipment"],
  },
  {
    name: "sightlines.viewpoints",
    summary: "Saves a named eye-level perspective 3D view from each viewpoint of a study, aimed at one target (default the first), cropped to the target and 25 ft round it. The live viewer shows the perspective; a printed 3D view draws square to the camera's direction. Returns the view ids.",
    signature: "viewpoints(ctx: ScriptContext, spec: SightlineViewpointViewsSpec): readonly string[]",
    example: kitExampleSource("sightline-study"),
    topics: ["eye level view", "perspective view", "viewpoint", "3d view", "line of sight", "rendered view", "street view"],
  },
  {
    name: "sightlines.section",
    summary: "A section cut along a target's critical sightline (eye to the target's near top), looking toward the target: the ground, the eye and its height, the dashed sightline to the target's top, the line over the grazed screen's top carried past the target, a SCREENED or EXPOSED dimension between them at the target, and a note with the verdict and samples seen. Picks the largest standard scale that fits about 14 in by 5 in of paper unless scale is given. Returns the section view's id.",
    signature: "section(ctx: ScriptContext, spec: SightlineSectionKitSpec): string",
    example: kitExampleSource("sightline-study"),
    searchPhrases: ["sightline section", "section along the line of sight", "parapet sightline diagram"],
    topics: ["sightline section", "line of sight", "section", "parapet", "screen", "clearance dimension", "eye level", "screened", "exposed"],
  },
  {
    name: "sightlines.table",
    summary: "A static table of a study, ready to place on a sheet with documents.place: viewpoint, element, result, samples seen, the grazed screen with its top above grade, and the sightline at the element's top (screened or exposed by how much). Returns its view id.",
    signature: "table(ctx: ScriptContext, spec: SightlineTableSpec): string",
    example: kitExampleSource("sightline-study"),
    topics: ["sightline table", "line of sight", "visibility summary", "screening table", "schedule", "sheet"],
  },
  {
    name: "ifc.keptSets",
    summary: "Every property set and quantity set an element kept from the IFC file it was imported from, as the file wrote them: single values, lists, ranges (bounded values), choices with their enumeration, tables, groups of properties (complex properties) and quantities with the unit the file settles, its type's sets merged under its own. An element drawn in this model has none. `quantitiesCurrent` is false once the element was edited after import, or had a door or window added to it or taken out: an IFC export then leaves out its kept quantity sets and the lengths, areas and volumes in its kept property sets (they described the shape it had), and keeps writing the rest. The model's own fields still win in an export. Read-only.",
    signature: "keptSets(ctx: ScriptContext, elementId: string): IfcKeptSetsRead",
    example: kitExampleSource("ifc-kept"),
    searchPhrases: ["what did the IFC file say about this wall", "read the imported property sets", "read IFC quantities of an imported element", "Pset values from the IFC file", "Qto quantities from the IFC file", "IfcElementQuantity of an imported object", "property list value from IFC", "type property sets from the imported file", "does an imported element keep its IFC data"],
    topics: ["ifc", "import", "imported", "property set", "pset", "quantity set", "qto", "IfcElementQuantity", "IfcPropertySet", "IfcPropertyListValue", "IfcPropertyBoundedValue", "IfcPropertyEnumeratedValue", "IfcPropertyTableValue", "IfcComplexProperty", "type properties", "source data", "provenance", "linked model", "round trip"],
  },
  {
    name: "ifc.keptValue",
    summary: "One property or quantity an imported element kept from its IFC file, by set and name (`ifc.keptValue(ctx, id, \"Pset_WallCommon\", \"FireRating\")`), as `ifc.keptSets` reads it: `{ kind: \"single\", value, measure, unit? }`, a list's `values`, a range's `lower`/`upper`/`setPoint`, a choice's `values` and `enumeration`, a table's `defining`/`defined`, a group's `properties`, or a quantity's `value` and `unit`. Null when it kept none of that name. Read-only.",
    signature: "keptValue(ctx: ScriptContext, elementId: string, set: string, name: string): IfcKeptValue | null",
    example: kitExampleSource("ifc-kept"),
    searchPhrases: ["fire rating from the IFC file", "one imported IFC property", "imported net side area"],
    topics: ["ifc", "import", "imported", "property", "quantity", "pset", "qto", "fire rating", "net side area"],
  },
  {
    name: "ifc.mesh",
    summary: "The mesh file a part (or part type) takes its shape from, when it came in from an IFC file as a free-form mesh (a triangulated or polygonal face set, a faceted brep): `digest` (sha384, the file is kept beside the model under it, never inline), `fileId` (its `mesh_file` record), `vertices`, `triangles`, `bounds` in the part's own frame (mm), `volumeMm3` and `areaMm2` measured from the mesh, `bytes`, and `loaded` (whether this host has the file, so the part draws). Parts of one shape share one file. Such a part can be moved, copied, deleted and scheduled; `shapeEditable` is always false. Null for any other element. Read-only.",
    signature: "mesh(ctx: ScriptContext, elementId: string): IfcMeshRead | null",
    example: kitExampleSource("ifc-mesh"),
    searchPhrases: ["imported mesh object", "what mesh file does this part use", "volume of an imported mesh", "triangle count of an imported object", "object imported as triangles", "IFC faceted brep imported as a part"],
    topics: ["ifc", "import", "imported", "mesh", "mesh file", "triangulated face set", "faceted brep", "tessellation", "volume", "surface area", "digest", "free-form"],
  },
  {
    name: "ifc.holes",
    summary: "The holes in a wall or slab, each with where it came from: a wall's doors, windows and openings (an imported IFC opening nothing fills is a plain `opening` with the file's GlobalId), `from`/`to` along the wall and `bottom`/`top` above its base; a slab's holes as `corners` and `areaM2`. For walls include `opening` in `reads.kinds`. Read-only.",
    signature: "holes(ctx: ScriptContext, hostId: string): IfcHolesRead",
    example: kitExampleSource("ifc-holes"),
    searchPhrases: ["openings in an imported wall", "IFC opening with nothing in it", "slab holes from the IFC file"],
    topics: ["ifc", "import", "opening", "IfcOpeningElement", "hole", "shaft", "pass-through"],
  },
  {
    name: "ifc.roomBody",
    summary: "A room's floor offset from its level and its height (`{ roomId, floorOffsetMm, heightMm }`, mm): the body an IFC export sweeps its IfcSpace to. A room brought in from an IFC file keeps both from its space's body (extrusion depth, and where it sits relative to its storey); `heightMm` is null for a room that states none, which an export sweeps to the next storey.",
    signature: "roomBody(ctx: ScriptContext, roomId: string): IfcRoomBodyRead",
    example: kitExampleSource("room-body"),
    searchPhrases: ["how tall is this imported room", "room height from the IFC file", "is the room floor below its level"],
    topics: ["ifc", "room", "space", "IfcSpace", "room height", "ceiling height", "floor offset", "sunken", "mezzanine", "import", "export"],
  },
  {
    name: "rendering.materials",
    summary: "Lists registered PBR materials (including clearcoat, IOR, transmission, sheen, emissive, and external texture map URIs), then the model's own project materials (`project: true`), with optional pattern, search or `emissive: true` (self-lit dusk materials) filter. Thermal fields (conductivity, density, specific heat, solar reflectance, emittance) come along when set. Filter by water to inspect ripples and placement settings (example water-features).",
    signature: "materials(ctx: ScriptContext, filter?: RenderingMaterialFilter): readonly RenderingMaterialInfo[]",
    example: layout(`    const mats = rendering.materials(ctx, { pattern: "wood" });\n    ctx.report("Wood PBR materials", { count: mats.length, ids: mats.map((m) => m.id) });`, "{}"),
    topics: ["rendering", "pbr", "materials", "textures", "realistic", "clearcoat", "sheen", "water", "water material", "emissive", "glow", "dusk"],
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
    summary: "Validates a registered material id and assigns `values[\"material.id\"]` on any number of elements (sent 500 ids per edit).",
    signature: "setMaterial(ctx: ScriptContext, elementIds: string | readonly string[], materialId: string): void",
    example: layout(`    const lv = building.level(ctx, { name: "Level 1", elevation: units.m(0) });\n    const w = building.wall(ctx, { level: lv, from: { x: units.m(0), y: units.m(0) }, to: { x: units.m(6), y: units.m(0) }, height: units.m(3), thickness: units.mm(200) });\n    rendering.setMaterial(ctx, w, "architecture.plaster_warm");`, "{ levels: true }"),
    topics: ["rendering", "material", "assign", "finish", "pbr", "water", "pool water"],
  },
  {
    name: "rendering.setLayerSet",
    summary: "Validates a layer set id (an add-on's `kernel.material_layer_set` or the model's own `project.…`) and assigns (or clears with null) `values[\"material.layer_set\"]` on any number of elements (sent 500 ids per edit), driving automatic exterior/interior/top/bottom 3D face finishes and thermal calcs.",
    signature: "setLayerSet(ctx: ScriptContext, elementIds: string | readonly string[], layerSetId: string | null): void",
    example: layout(`    const lv = building.level(ctx, { name: "Level 1", elevation: units.m(0) });\n    const w = building.wall(ctx, { level: lv, from: { x: units.m(0), y: units.m(0) }, to: { x: units.m(6), y: units.m(0) }, height: units.m(3), thickness: units.mm(200) });\n    rendering.setLayerSet(ctx, w, "architecture.ext_wall_cedar_rainscreen");`, "{ levels: true }"),
    topics: ["rendering", "assembly", "layer set", "multi-face", "thermal", "r-value", "wall", "slab", "roof"],
  },
  {
    name: "rendering.defineMaterial",
    summary: "Saves (or changes) a material of the model's own, `project.<word>`: colour, roughness, metalness, a procedural pattern at a real tile size, and thermal data (conductivity or R per inch, density, specific heat, solar reflectance, emittance) plus credit and licence. A model record: it syncs, branches, merges and undoes, and every reader resolves it (renderer, plan poché, `building.assemblyThermal`, the EnergyPlus compile). `displayColorOnly: true` says the colour is only how it looks (as an IFC import marks the materials it makes from its file's colours): room light estimates then keep their standard values and glass goes by opacity; saving without it clears it. Returns its id.",
    signature: "defineMaterial(ctx: ScriptContext, spec: RenderingProjectMaterialSpec): string",
    example: kitExampleSource("project-materials-assemblies"),
    topics: ["project material", "custom material", "define material", "new material", "finish", "stucco", "stone", "tile", "wood", "pbr", "r per inch", "conductivity", "cool roof", "solar reflectance", "emittance", "license", "credit", "display colour", "display color only", "ifc colour"],
  },
  {
    name: "rendering.defineLayerSet",
    summary: "Saves (or changes) a layered wall, floor or roof assembly of the model's own, `project.<word>`: layers exterior (or top) first, each a material (an add-on's or a project one: every id must exist), a thickness and a function (structure, substrate, insulation, membrane, air_gap, finish, air_barrier, vapor_retarder or `<pack>.<word>`). A built-in set's layers (`rendering.layerSets`) copy straight in. Assign it with `rendering.setLayerSet`; the outer layer is the rendered surface and the layers give R and U. Returns its id.",
    signature: "defineLayerSet(ctx: ScriptContext, spec: RenderingProjectLayerSetSpec): string",
    example: kitExampleSource("project-materials-assemblies"),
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
    name: "rendering.renderStill",
    summary: "Renders a final still on the server from the saved revision: path traced on the CPU (sun, sky, soft shadows, indirect light; glowing emissive materials draw bright and light the scene, so a dusk or night still shows its lights), saved as a PNG export row with `download_url` like a GLB. Name a saved 3D view, give eye and target, or pass `stillSpec`'s result; set time of day, preset and exposure. `timeOfDay` reads on `dayOfYear` (default the view's, else 172, June 21, when 18:00 is still daylight at most sites): for a winter dusk give both, such as `timeOfDay: 16.5, dayOfYear: 355`. Over a size, samples or time limit it is refused in words. A render still running after about 40 s answers `status: \"pending\"`: send the same call again to read the file. The trace runs at the server's lowest processor priority, so other runs on the server stay quick; when the server gives it less than half the processor time its threads ask (a busy or throttled machine), the file's warnings, and a render stopped at the time limit, say so. A host that renders on a render machine of its own refuses in words when that machine is busy or out of reach: nothing is saved; send the call again in a minute. Modeled parts are traced from their solids, as the 3D viewer draws them; if the server can't load its solid geometry engine, the file's warnings say so.",
    signature: "renderStill(ctx: ScriptContext, spec?: RenderStillSpec): RenderJobInfo",
    example: layout(`    const entry = rendering.realisticView(ctx, { name: "Entry at dusk", eye: [units.ft(-30), units.ft(-40), units.ft(6)], target: [units.ft(20), units.ft(10), units.ft(8)] });\n    const still = rendering.renderStill(ctx, { view: entry, width: 1280, height: 720, samples: 32, timeOfDay: 16.5, dayOfYear: 355, exposure: 0.3, fileName: "entry-dusk.png" });\n    ctx.report("Still", still);`, "{ kinds: [\"view\"] }"),
    topics: ["rendering", "render", "still", "final render", "presentation render", "path tracing", "pathtracer", "path traced", "photorealistic", "image", "png", "picture", "hero shot", "time of day", "sun", "exposure", "download", "export image", "dusk", "night", "emissive", "glow", "lights", "pending"],
    searchPhrases: ["render a still", "final quality render", "path traced still", "presentation render", "dusk render with lights", "long render pending"],
  },
  {
    name: "rendering.renderFlythrough",
    summary: "Renders a camera path on the server as a ZIP of path-traced PNG frames (with `flythrough.json` and an ffmpeg line), saved as an export row with `download_url`. Glowing emissive materials light the frames as in a still. Frames, fps, size and samples are capped; over a cap it is refused in words. A render still running after about 40 s answers `status: \"pending\"`: send the same call again to read the file.",
    signature: "renderFlythrough(ctx: ScriptContext, spec: RenderFlythroughSpec): RenderJobInfo",
    example: layout(`    const path = rendering.cameraPath(ctx, {\n      name: "Approach",\n      keyframes: [\n        { timeSec: 0, eye: [units.ft(-80), units.ft(-60), units.ft(30)], target: [units.ft(20), units.ft(10), units.ft(8)] },\n        { timeSec: 4, eye: [units.ft(-20), units.ft(-50), units.ft(8)], target: [units.ft(20), units.ft(10), units.ft(8)] },\n      ],\n    });\n    const video = rendering.renderFlythrough(ctx, { path, width: 640, height: 360, samples: 4, fps: 12, timeOfDay: 10 });\n    ctx.report("Flythrough", video);`, "{}"),
    topics: ["rendering", "render", "flythrough", "fly-through", "animation", "video", "frames", "image sequence", "png sequence", "zip", "camera path", "path tracing", "download", "mp4", "webm"],
    searchPhrases: ["render a flythrough", "render camera path frames"],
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
    summary: "Import a WGS84 DEM as a Civil grading surface. A complete demSource grid keeps every point, source resolution and sample spacing. Open-Elevation stays at 7 by 7. The opt-in Copernicus GLO-30 DSM targets 30 m with 7 to 61 samples per axis. Both are approximate and unsuitable for survey. Missing coverage withholds terrain. Use site-dem-grid for the offline C-001 comparison.",
    signature: "importSiteDemGrid(ctx: ScriptContext, demGrid: DemElevationGrid, opts?: ImportSiteDemGridOptions): { readonly surfaceId: string; readonly pointCount: number }",
    example: kitExampleSource("site-dem-grid"),
    searchPhrases: ["site elevation grid", "live DEM", "terrain grid spacing", "import terrain", "open elevation", "sample existing ground", "DEM resolution", "ridge profile", "SRTM terrain"],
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
      "On a fresh disposable Showcase, ask mutiny agent to run the same example with largeEdit set to true. Preview 60 numbered notes. After approval, compare the agent's partial read with notes 01 through 60 on the reopened G-025.",
    ],
    uses: ["ctx.edit", "ctx.report", "documents.sheet"],
    topics: ["verify saved edit", "post-apply verification", "readback", "preservation", "bim_apply_output"],
    example: kitExampleSource("verify-saved-edit"),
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
    example: kitExampleSource("water-features"),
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
    example: kitExampleSource("piece-mark-schedule"),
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
    example: kitExampleSource("feeder-schedule"),
    needsModelContent: true,
  },
  {
    name: "Electrical panel and panel schedule",
    task: "electrical",
    example: layout(`${CIRCUITED}\n    const loads = ctx.read<{ connectedVa: number; perPhase: readonly { phase: string; va: number }[] }>("electrical.loads", { panel: "LP-1", nec_edition: "2023" });\n    ctx.label(\`LP-1: \${Math.round(loads.connectedVa)} VA (\${loads.perPhase.map((p) => \`\${p.phase} \${Math.round(p.va)}\`).join(", ")})\`);`),
    summary: "A panelboard, receptacles by code spacing, circuits from a room template, and the panel's loads per phase, in one script.",
    steps: [
      "Read supplyFrom?.text on electrical.loads to identify the source and its protective device. For an enclosed breaker disconnect, set mains to e.g. 225A MCB. Use fuse_rating for a fused disconnect. The disconnect-protection example shows the difference between bus and breaker ratings. A static documents.oneLine diagram uses the breaker_disconnect kind for an enclosed breaker.",
      "equipment.place a starter panelboard (parts.starterTypes(ctx, \"panelboard\") lists them).",
      "ctx.propose(\"electrical.receptacles\") on the rooms, then ctx.acceptGhosts.",
      "Save a room template (save_catalog_entry, type circuit_template); ctx.read(\"electrical.circuit_template_plan\") plans the circuits for whole rooms and ctx.editSteps sends them.",
      "One circuit by hand: each circuit is a service link from the panel to the devices it feeds, sent with ctx.edit({ type: \"create_service_link\", sourceId: panel.id, positions: [1], members: [{ elementId, connector: \"power\" }], electrical: { ratingA: 20 } }) (bim_script_reference({ command: \"create_service_link\" }) lists its fields).",
      "ctx.read(\"electrical.loads\") for connected and demand loads per phase, \"electrical.rebalance_plan\" to even the phases, \"electrical.check\" for overloads and unbalance, and \"electrical.feeder_proposal\" for feeder sizing. All three code-aware reads resolve demand factors in unified code-of-record order: explicit nec_edition -> model code_of_record.electrical -> model jurisdiction -> connected-load-only fallback (feeder_proposal requires an NEC edition from one of the first three). Without a verified NEC basis, totals default to connected loads. A reasoned panel profile appears as an advisory comparison. A panel schedule is a form: make it with documents.formSchedule and documents.place it on an E sheet. documents.editSchedule refuses a form; use it on list schedules such as the lighting fixture schedule.",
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
    example: kitExampleSource("vent-header-slope"),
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
    example: kitExampleSource("vent-dead-leg-trim"),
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
    example: kitExampleSource("riser-datum-taps"),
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
      "For a known refusal, scriptRefusalOf(err, { repairHint: true }).repair_hint gives one fixed next step and the saved revision the run started from. It does not confirm whether an omitted record exists or grant access to it. Nothing retries for you.",
      "The next convention: a finding, warning or refusal from bim_check_output, bim_run_script, bim_apply_output or the kit that one call or argument fixes carries next, the exact kit call, argument or bim_script_reference lookup to send (repair_hint.next inside a script). The same refusal always names the same step. An answer without next has no single fixed step: read its message. Example follow-next-step.",
    ],
    uses: ["scriptRefusalOf", "ctx.edit", "ctx.id"],
    topics: ["refused", "refusal", "refusals", "stopped", "step_refused", "kernel_code", "script_error", "error code", "already exists", "element ids", "why did it stop", "branch", "next", "next step", "how do I fix"],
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
    example: kitExampleSource("winter-heating-duty"),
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
    example: kitExampleSource("beam-concrete-volume"),
  },
  {
    name: "Steel members with their own section",
    task: "steel section outline",
    summary: "Draw a beam or column with its own cross-section (an angle, a channel, an I or an H read from a file), one outer ring and optionally one `sectionHole` strictly inside it. Use the same coordinates for both rings. It is drawn in 3D, cut in plans and sections, measured (volume = net area × plan span or column height), checked for clashes and exported to IFC as that outline, and keeps its place relative to the member's line or point, so a section hung off-centre stays off-centre. Its outer box is the member's width and depth for readers that only know a box. Moving or lengthening it keeps the outline; a new type or a catalogue section chosen for it replaces the outline (undo brings it back). IFC export preserves the opening. Editable import of a hollow profile is separate.",
    steps: [
      "building.beam with outline: points across its line (x to its left looking from `from` to `to`, y up, its top placed on the line); leave width and depth out, the outline sets them.",
      "building.column with outline: its plan section in its turned axes around `at` (rotationDeg turns it).",
      "Add section: \"W12X26\" (or values { \"struct.section\": … }) only when the outline is that section: the takeoff then has its weight. A member with an outline and no named section has a volume and no weight.",
      "documents.schedule over struct.beam and struct.column with qto.volume, qto.mass and qto.measured_from; documents.scheduleRows reads them back.",
    ],
    uses: ["building.beam", "building.column", "documents.schedule", "documents.scheduleRows"],
    topics: ["section outline", "own section", "sectionOutline", "steel angle", "ledger", "H column", "off-centre section", "IFC section", "W12X26", "steel weight"],
    example: kitExampleSource("steel-section-outline"),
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
    example: kitExampleSource("footing-concrete-volume"),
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
    example: kitExampleSource("part-on-its-side"),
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
    example: kitExampleSource("railing-pieces"),
  },
  {
    name: "Precast concrete framing and its concrete volume",
    task: "precast concrete",
    summary: "Draw a precast parking bay (columns, an L-beam, an inverted-tee girder, double tees and spandrels) with the Structural pack's precast catalogue, then read its concrete volume and weight by member class and price it with a private book.",
    steps: [
      "building.column with section \"PC24X24\"; building.footing under each column.",
      "building.beam with section \"L42/24\" or \"IT42/24\" for the ledger beams (an L-beam's ledge is on its left looking from `from`), \"12DT30\" for the tees, \"SP72/8\" for spandrels. An unknown name is refused with the list of sections.",
      "Tees under a site-cast topping are field-topped: section \"12DT34+3\" (a 2 in. flange; the topping is a building.floor). A tee cut down or cast wider: give its flange width as `width`; the stems stay where they are (see the field-topped-double-tees example).",
      "A column that rises through the joint between two tees: block out each tee's flange round it with building.setBeamBlockouts (or blockouts on building.beam); the structure check then reads no clash and the takeoff leaves the blockouts out (see the double-tee-column-blockout example).",
      "cost.takeoff: qto.volume (m³, true section area × length) and qto.mass by classId (struct.beam_precast, struct.column_precast, struct.footing_pad).",
      "cost.price with the estimator's own CostSourceDef (rates by classId, measure qto.volume, per yd3). Money stays in the script's process, never in the model.",
    ],
    uses: ["building.column", "building.footing", "building.beam", "building.setBeamBlockouts", "cost.takeoff", "cost.price"],
    topics: ["precast", "prestressed", "double tee", "blockout", "inverted tee", "L-beam", "spandrel", "parking garage", "parking structure", "concrete volume", "cubic yards", "CY", "concrete takeoff", "PCI"],
    example: kitExampleSource("precast-parking-bay"),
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
    example: kitExampleSource("development-pro-forma"),
  },
  {
    name: "IFC export",
    task: "ifc export",
    summary: "A script exports IFC with `documents.exportModel(ctx, { format: \"ifc\" })`: the saved model as IFC 4.3 (IFC4X3_ADD2), whole model only. There is no IFC2X3 or IFC4 output.",
    steps: [
      "Call `documents.exportModel(ctx, { format: \"ifc\" })`. IFC writes the whole model: a level, element, view or sheet scope is refused. It writes IFC 4.3 (IFC4X3_ADD2) only; if the person needs IFC2X3 or IFC4, say it isn't written.",
      "An export-only script writes the current saved revision: `bim_run_script` returns the file's download link or path, its counts and its warnings in `exported_files`. Send `Authorization: Bearer` only to a GLB/IFC `download_url` on the tool server's origin when marked `download_auth`.",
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
      "Footing loads from the model: read gravity_dead, gravity_live and gravity_equipment from the Footing and Pile Cap Schedule (documents.scheduleRows). Use the schedule view id so a rename keeps working. Check that the row belongs to a pad footing before applying a spread footing calculation. A live sheet: add_field_block with calc { template: \"struct.spread_footing\" } on a pad footing.",
    ],
    uses: ["ctx.calc", "ctx.calcs", "documents.scheduleRows", "ctx.report"],
    topics: ["spread footing", "isolated footing", "pad footing", "footing design", "wall footing", "strip footing", "punching shear", "two-way shear", "soil bearing", "concrete column", "tied column", "interaction diagram", "ACI 318", "rebar", "foundation design", "structural calc"],
    example: kitExampleSource("concrete-foundation-design"),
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
    example: kitExampleSource("prestressed-double-tee"),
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
    example: kitExampleSource("stack-schedule"),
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
    example: kitExampleSource("swap-terminal-neck-size"),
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
    example: layout(`${WALLS}\n${PLAN}\n    building.room(ctx, { level: "L1", number: "101", name: "Open Office", outline: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(30), y: units.ft(0) }, { x: units.ft(30), y: units.ft(20) }, { x: units.ft(0), y: units.ft(20) }] });\n    const f1 = equipment.place(ctx, { level: "L1", type: "builtin:troffer-2x4-led-em@1", at: { x: units.ft(10), y: units.ft(10) }, height: units.ft(9), mark: "EM1" });\n    electrical.setLuminaireIes(ctx, f1, { profile: "troffer_2x4_led", emergencyMode: "battery_pack", emergencyLumens: 1400, emergencyRuntimeMin: 90, emergencyEndFactor: 0.6, egressFixture: true });\n    const normal = electrical.runPhotometrics(ctx, { calculationMode: "surfaces" });\n    const egress = electrical.runEgressLightingCheck(ctx, { gridSpacing: units.ft(2) });\n    electrical.enablePhotometricOverlay(ctx, plan, { mode: "normal", showContours: true, showGridValues: true });\n    ctx.report("Lighting summary", { normal, egress });`, '{ levels: true, calc: ["electrical.photometrics_normal", "electrical.photometrics_egress"] }'),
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
      "plumbing.serviceDemand",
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
      "When two levels share the lowest elevation, pass the intended level ID to both `routes.along` and `documents.planView`. A buried run stays on the chosen level. The commercial-kitchen-dwv-grease example pairs a sloped main with its under-slab plan.",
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
      "Export-only scripts work with no edits: `bim_run_script` executes the export and returns download links or file paths in `exported_files`. Send `Authorization: Bearer` only to a GLB/IFC `download_url` on the tool server's origin when marked `download_auth`; never rebuild the file through `ctx.report`.",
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
      "Walls and columns off a linked drawing are also coordination findings (rule `off-linked-drawing`): `checks.clashes(ctx, { types: [\"drawings\"] })` returns them, Manage › Coordination lists them for a person to fix or accept with a reason, and an acceptance holds for that drawing revision only. The worked example draws the wall 10 in. off the drawing to show one.",
    ],
    uses: ["documents.linkCad", "documents.editUnderlay", "documents.underlays", "documents.checkUnderlayAlignment", "checks.clashes"],
    topics: ["cad", "dwg", "dxf", "vector pdf", "underlay", "link cad", "section", "elevation", "reference plane", "alignment", "background", "remodel"],
    example: layout(`    const lv = ctx.model.levels()[0]?.id ?? building.level(ctx, { id: "L1", name: "Level 1", elevation: units.ft(0) });\n    // The drawing shows both faces of a 6 in. wall on y = 0; the model's wall is drawn 10 in. south of it.\n    building.walls(ctx, { level: lv, height: units.ft(10), thickness: units.in(6), points: [{ x: units.ft(0), y: units.in(-10) }, { x: units.ft(20), y: units.in(-10) }] });\n    const id = documents.linkCad(ctx, {\n      name: "A-101_Arch_Plan.dwg",\n      format: "dwg",\n      host: { kind: "level", level: lv },\n      cadUnit: "in",\n      colorMode: "halftone",\n      vectors: { unit: "in", layers: [{ name: "A-WALL", color: "#334155", visible: true }], segments: [{ x1: 0, y1: 3, x2: 240, y2: 3, layer: "A-WALL" }, { x1: 0, y1: -3, x2: 240, y2: -3, layer: "A-WALL" }] },\n    });\n    ctx.report("CAD Alignment", documents.checkUnderlayAlignment(ctx, id, { tolerance: units.in(1) }));\n    // The same misalignment as a coordination finding: what Manage › Coordination lists for a person to fix or accept.\n    const off = checks.clashes(ctx, { types: ["drawings"] });\n    ctx.report("Off the linked drawing", off.map((f) => f.message));\n    ctx.label(\`Link architectural CAD plan: \${off.length} wall off the drawing\`);`, '{ levels: true, kinds: ["wall", "drawing_underlay", "reference_plane", "view"] }'),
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
      "For trades that integrate before Main, start each trade's branch from a shared branch with `branches.create(ctx, { name, from })` and bring each into it with `branches.mergeInto(ctx, { source, target })`. The branch approval rule applies. mergeInto never targets Main, which only changes through `branches.proposeMerge`.",
      "When a branch is finished or abandoned, close it in its own script with `branches.close(ctx, { target, reason })`. A person approves the close; the branch keeps its history and becomes read-only (never deleted).",
      "To take back one of your own saved results on the branch, run `branches.undo(ctx)` (or `{ revision }`) alone in a script with `reads: { undo: true }`: it previews the restore and lands as one undo step after approval; elements keep their original ids.",
      "To throw away the branch's changes to particular elements (even after a rebase folded revisions together), run `branches.discardChanges(ctx, { ids, reason })` alone in a script: they go back to the parent’s version at the branch base (Main or a parent branch), original ids and connections included, in one approved step.",
    ],
    uses: ["branches.current", "branches.list", "branches.create", "branches.checkout", "branches.rebase", "branches.rebaseFromMain", "branches.mergeInto", "branches.proposeMerge", "branches.close", "branches.ownRevisions", "branches.undo", "branches.discardChanges", "branches.setApprovals", "branches.approvals"],
    topics: ["branch", "branches", "hosted branch", "create branch", "checkout", "switch branch", "rebase", "update from main", "propose merge", "merge", "close branch", "main", "isolation"],
    example: layout(`    const current = branches.current(ctx);\n    const all = branches.list(ctx);\n    ctx.report("Branch state", { current, knownCount: all.length });\n    branches.create(ctx, { name: "Design Option B" });\n    ctx.label("Create Design Option B branch");`, "{}"),
  },
  {
    name: "Path of travel past furniture",
    task: "path of travel",
    summary: "Route every seat, room or point on a level to the nearest exit door for a body of a given width, past the walls, furniture and equipment there and past zones kept clear (occupied seats), each route checked exactly; report its length, the narrowest place and what pinches it, and any start with no route.",
    steps: [
      "Declare reads: { all: true }: anything standing on the level can narrow a route.",
      "Run building.pathOfTravel(ctx, { level, from, to, width, doorWidth }) with each start as a plan point or a space, and the exits as door ids or marks.",
      "Model a full room by passing keepOut zones for occupied seats, queues or parked carts; compare with the empty room.",
      "Read each route's status, length, narrowest width and between, and draw the routes on a plan with drafting.chain if wanted.",
    ],
    uses: ["building.pathOfTravel", "building.furniture", "documents.planView", "drafting.chain", "documents.sheet", "documents.place"],
    topics: ["path of travel", "egress", "travel distance", "accessible route", "aisle", "occupied seating", "restaurant", "circulation", "exit", "clear width"],
    example: kitExampleSource("path-of-travel"),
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
    example: kitExampleSource("sightline-study"),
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
