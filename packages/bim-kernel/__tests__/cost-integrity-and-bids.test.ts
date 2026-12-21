/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import {
  auditPricingIntegrity,
  capturePricingBaseline,
  compareCostSources,
  convertPinnedAmount,
  priceTakeoff,
  type CostRate,
  type CostSourceDef,
} from "../src";
import { commit, threeOffices, typeRecord } from "./q7-fixtures";

const usd = (minor: number) => ({ minor, currency: "USD" });

function makeSource(id: string, label: string, rates: readonly CostRate[], basisLevel: CostSourceDef["basisLevel"] = "contractor_bid"): CostSourceDef {
  return {
    id,
    party: { kind: "gc", id: "org-reader", label },
    basis: "contract",
    basisLevel,
    currency: "USD",
    effectiveDate: "2026-12-01",
    visibility: { kind: "party_only" },
    rates: () => rates,
  };
}

describe("bid coverage by classification and stage", () => {
  const reader = "org-reader";
  const system = "firm:test_bid_codes";
  const otherSystem = "firm:test_assembly_codes";
  const codes = ["TEST-01", "TEST-02", "TEST-03", "TEST-04", "TEST-05"];
  const rate = (code: string, overrides: Partial<CostRate> = {}): CostRate => ({
    classification: { system, code },
    measure: "qto.count",
    per: "ea",
    unitRate: usd(10_000),
    provenance: { ownedBy: { party: reader }, source: "synthetic", date: "2026-12-01" },
    ...overrides,
  });
  const fullRates = codes.map((code) => rate(code));
  const bidA = makeSource("bid-a", "Bid A", fullRates);

  function stagedModel() {
    const wallIds = codes.map((_, i) => `W-${11 + i}`);
    let m = commit(threeOffices(), { type: "add_construction_stage", stageId: "active", name: "Active stage" });
    m = commit(m, { type: "add_construction_stage", stageId: "other", name: "Other stage" });
    m = commit(m, { type: "set_construction_stage", elementIds: wallIds, stageId: "active" });
    codes.forEach((code, i) => {
      m = commit(m, { type: "set_classification", elementIds: [wallIds[i]], system, code });
    });
    return m;
  }

  describe.each([["bid-a", "bid-b"], ["bid-b", "bid-a"]])("comparing %s then %s", (first, second) => {
    it.each([
      { name: "partial", rates: fullRates.slice(0, 2), missing: codes.slice(2), subtotal: 20_000 },
      { name: "empty", rates: [], missing: codes, subtotal: 0 },
      {
        name: "wrong stage",
        rates: [...fullRates.slice(0, 2), ...codes.slice(2).map((code) => rate(code, { stageId: "other" }))],
        missing: codes.slice(2),
        subtotal: 20_000,
      },
      { name: "explicit zero", rates: codes.map((code) => rate(code, { unitRate: usd(0) })), missing: [], subtotal: 0 },
    ])("reports coverage for a $name bid", ({ name, rates, missing, subtotal }) => {
      const bidB = makeSource("bid-b", "Bid B", rates);
      const result = compareCostSources(stagedModel(), [first, second], reader, { sources: [bidA, bidB] });

      expect(result.referenceSourceId).toBe(first);
      expect(result.sources).toEqual([
        expect.objectContaining({ sourceId: first, varianceVsReference: usd(0) }),
        expect.objectContaining({ sourceId: second, varianceVsReference: usd((first === "bid-a" ? 1 : -1) * (subtotal - 50_000)) }),
      ]);
      expect(result.sources.find((s) => s.sourceId === "bid-b")).toMatchObject({
        total: usd(subtotal),
        pricedLineCount: codes.length - missing.length,
        missingScopeCodes: missing.map((code) => `${system}:${code}`),
      });
      expect(result.scopeGaps).toEqual(missing.map((code) => ({ system, code, stageId: "active", missingInSources: ["bid-b"] })));
      expect(result.lines).toHaveLength(5);
      for (const line of result.lines) {
        expect(line.bySource["bid-a"]?.amount).toEqual(usd(10_000));
        if (missing.includes(line.code)) {
          expect(line.bySource["bid-b"]).toBeNull();
          expect(line.lowestSourceId).toBeNull();
          expect(line.spread).toBeNull();
        } else {
          expect(line.bySource["bid-b"]?.amount).toEqual(usd(name === "explicit zero" ? 0 : 10_000));
          expect(line.lowestSourceId).toBe(name === "explicit zero" ? "bid-b" : first);
          expect(line.spread).toEqual(usd(name === "explicit zero" ? 10_000 : 0));
        }
      }
    });
  });

  it("keeps a model stage in scope even if every book fails to price it", () => {
    let model = stagedModel();
    model = commit(model, { type: "set_construction_stage", elementIds: ["W-12"], stageId: "other" });
    model = commit(model, { type: "set_classification", elementIds: ["W-12"], system, code: codes[0] });
    const activeOnly = rate(codes[0]!, { stageId: "active" });
    const wrongMeasure = rate(codes[0]!, { stageId: "other", measure: "qto.unavailable" });
    const bids = [
      makeSource("bid-a", "Bid A", [activeOnly, wrongMeasure, ...fullRates.slice(2)]),
      makeSource("bid-b", "Bid B", [activeOnly, ...fullRates.slice(2)]),
    ];
    const result = compareCostSources(model, ["bid-a", "bid-b"], reader, { sources: bids });

    expect(result.scopeGaps).toEqual([{ system, code: codes[0], stageId: "other", missingInSources: ["bid-a", "bid-b"] }]);
    expect(result.sources.map((s) => s.missingScopeCodes)).toEqual([[`${system}:${codes[0]}`], [`${system}:${codes[0]}`]]);
    expect(result.lines.some((line) => line.stageId === "other")).toBe(false);
  });

  it("leaves empty books unclassified when comparisons have two systems or none", () => {
    const model = commit(stagedModel(), { type: "set_classification", elementIds: ["W-11"], system: otherSystem, code: codes[0] });
    const assembly = makeSource("assembly", "Assembly", [rate(codes[0]!, { classification: { system: otherSystem, code: codes[0]! } })]);
    const empty = makeSource("empty", "Empty", []);
    const mixed = compareCostSources(model, ["empty", "assembly", "bid-a"], reader, { sources: [bidA, assembly, empty] });
    const unknown = compareCostSources(model, ["empty"], reader, { sources: [empty] });

    expect(mixed.scopeGaps).toEqual([]);
    expect(mixed.sources.every((s) => s.missingScopeCodes.length === 0)).toBe(true);
    expect(mixed.lines.filter((line) => line.code === codes[0]).map((line) => line.system).sort()).toEqual([otherSystem, system]);
    expect(unknown.scopeGaps).toEqual([]);
    expect(unknown.sources[0]?.missingScopeCodes).toEqual([]);
  });
});

describe("extensible 5D costing, bid leveling, pricing integrity lint & pinned currency", () => {
  const buildModel = () => {
    let m = threeOffices();
    m = commit(m, { type: "add_construction_stage", stageId: "st-1", name: "Stage 1 Shell" });
    m = commit(m, { type: "set_construction_stage", elementIds: ["W-11", "W-12"], stageId: "st-1" });
    m = commit(m, { type: "set_classification", elementIds: ["W-11"], system: "firm:csi_2018", code: "09 29 00" });
    m = commit(m, { type: "set_classification", elementIds: ["W-12"], system: "firm:csi_2018", code: "05 12 00" });
    m = commit(m, { type: "set_classification", elementIds: ["W-11"], system: "firm:uniformat_ii", code: "C10" });
    return m;
  };

  it("computes Material/Labor/Crew-Hours/Equipment/Indirects/OH&P breakdowns and swaps UniFormat vs CSI packs on the same model", () => {
    const model = buildModel();
    const prov = { ownedBy: { party: "org-reader" }, source: "eng-csi", date: "2026-12-01" };
    const csiBook = makeSource(
      "eng-csi",
      "Engineer CSI 2018",
      [
        {
          classification: { system: "firm:csi_2018", code: "09 29 00" },
          measure: "qto.length",
          per: "ft",
          unitRate: usd(12_000),
          breakdown: { material: usd(5_000), labor: { hoursPerUnit: 0.5, ratePerHour: usd(10_000), crew: "2-Carp" }, equipment: usd(500), indirectPct: 10, markupPct: 8 },
          provenance: prov,
        },
        {
          classification: { system: "firm:csi_2018", code: "05 12 00" },
          measure: "qto.length",
          per: "ft",
          unitRate: usd(15_000),
          breakdown: { material: usd(8_000), labor: { hoursPerUnit: 0.4, ratePerHour: usd(11_000), crew: "E-2 Steel" }, equipment: usd(1_000), indirectPct: 10, markupPct: 8 },
          provenance: prov,
        },
      ],
      "detailed_line",
    );
    const uniformatBook = makeSource(
      "dev-uniformat",
      "Developer Schematic UniFormat II",
      [{ classification: { system: "firm:uniformat_ii", code: "C10" }, measure: "qto.length", per: "ft", unitRate: usd(13_500), provenance: prov }],
      "schematic_assembly",
    );

    const pricedCsi = priceTakeoff(model, "eng-csi", "org-reader", { sources: [csiBook, uniformatBook] });
    expect(pricedCsi.source.basisLevel).toBe("detailed_line");
    expect(pricedCsi.breakdownTotals).toBeDefined();
    expect(pricedCsi.breakdownTotals!.laborHours).toBeGreaterThan(0);
    expect(pricedCsi.breakdownTotals!.crews).toEqual(["2-Carp", "E-2 Steel"]);
    expect(pricedCsi.breakdownTotals!.material.minor).toBeGreaterThan(0);
    expect(pricedCsi.breakdownTotals!.indirects.minor).toBeGreaterThan(0);
    expect(pricedCsi.breakdownTotals!.markup.minor).toBeGreaterThan(0);

    // Same model priced seamlessly with a schematic UniFormat II pack
    const pricedSchematic = priceTakeoff(model, "dev-uniformat", "org-reader", { sources: [csiBook, uniformatBook] });
    expect(pricedSchematic.source.basisLevel).toBe("schematic_assembly");
    expect(pricedSchematic.lines).toHaveLength(1);
    expect(pricedSchematic.lines[0]?.code).toBe("C10");
  });

  it("levels multiple contractor bids side-by-side and flags scope exclusions vs. contract drawings", () => {
    const model = buildModel();
    const prov = { ownedBy: { party: "org-reader" }, source: "bids", date: "2026-12-01" };
    const bidA = makeSource("bid-a", "GC Bid A (Full Scope)", [
      { classification: { system: "firm:csi_2018", code: "09 29 00" }, measure: "qto.length", per: "ft", unitRate: usd(12_000), provenance: prov },
      { classification: { system: "firm:csi_2018", code: "05 12 00" }, measure: "qto.length", per: "ft", unitRate: usd(15_000), provenance: prov },
    ]);
    // GC Bid B omits 05 12 00!
    const bidB = makeSource("bid-b", "GC Bid B (Missing Steel)", [
      { classification: { system: "firm:csi_2018", code: "09 29 00" }, measure: "qto.length", per: "ft", unitRate: usd(10_500), provenance: prov },
    ]);

    const leveled = compareCostSources(model, ["bid-a", "bid-b"], "org-reader", { sources: [bidA, bidB] });
    expect(leveled.sources).toHaveLength(2);
    expect(leveled.scopeGaps).toEqual([{ system: "firm:csi_2018", code: "05 12 00", stageId: "st-1", missingInSources: ["bid-b"] }]);
    const gypsum = leveled.lines.find((l) => l.code === "09 29 00");
    expect(gypsum?.lowestSourceId).toBe("bid-b");
    expect(gypsum?.spread?.minor).toBeGreaterThan(0);
  });

  it("audits pricing integrity after design edits, returning lint findings and 3D/2D visualDiff IDs", () => {
    let model = buildModel();
    const prov = { ownedBy: { party: "org-reader" }, source: "eng-csi", date: "2026-12-01" };
    const book = makeSource("eng-csi", "Engineer CSI 2018", [
      { classification: { system: "firm:csi_2018", code: "09 29 00" }, measure: "qto.length", per: "ft", unitRate: usd(10_000), provenance: prov },
      { classification: { system: "firm:csi_2018", code: "05 12 00" }, measure: "qto.length", per: "ft", unitRate: usd(15_000), provenance: prov },
    ]);

    const priced = priceTakeoff(model, "eng-csi", "org-reader", { sources: [book] });
    const baseline = capturePricingBaseline(model, priced);

    // Clean immediately after capture
    const clean = auditPricingIntegrity(model, baseline, { sources: [book], reader: "org-reader" });
    expect(clean.status).toBe("clean");
    expect(clean.counts.total).toBe(0);

    // Designer of Record edits the model after pricing: deletes W-12, adds a newly coded wall W-13 into priced scope, and restages W-11
    model = commit(model, { type: "delete_elements", ids: ["W-12"], policy: "cascade" });
    model = commit(model, { type: "add_construction_stage", stageId: "st-2", name: "Stage 2 Fit-Out" });
    model = commit(model, { type: "set_construction_stage", elementIds: ["W-11"], stageId: "st-2" });
    model = commit(model, { type: "set_classification", elementIds: ["W-13"], system: "firm:csi_2018", code: "09 29 00" });

    const stale = auditPricingIntegrity(model, baseline, { sources: [book], reader: "org-reader" });
    expect(stale.status).toBe("stale");
    expect(stale.counts.added).toBe(1);
    expect(stale.counts.deleted).toBe(1);
    expect(stale.counts.restaged).toBe(1);
    expect(stale.visualDiff.addedIds).toEqual(["W-13"]);
    expect(stale.visualDiff.deletedIds).toEqual(["W-12"]);
    expect(stale.visualDiff.modifiedIds).toEqual(["W-11"]);
    expect(stale.findings.every((f) => f.rule === "cost.pricing_baseline_drift" && f.subject.startsWith("pricing_baseline:"))).toBe(true);
    expect(stale.repriced).toBeDefined();
  });

  it("preserves approved native amounts alongside pinned currency display views", () => {
    const view = convertPinnedAmount(usd(100_000), {
      fromCurrency: "USD",
      toCurrency: "EUR",
      rate: 0.92,
      asOfDate: "2026-12-01",
      sourceRef: "ECB-2026-12-01",
      sourceDigest: `sha256:${"a".repeat(64)}`,
    });
    expect(view.approvedNative).toEqual(usd(100_000));
    expect(view.converted).toEqual({ minor: 92_000, currency: "EUR" });
    expect(view.viewDigest).toMatch(/^sha256:[0-9a-f]{64}$/);
  });

  it("reports unpriced element groups when a book knows a code but no rate fits type, stage, or measure (#682)", () => {
    const reader = "org-reader";
    const system = "firm:test_bid_codes";
    const prov = { ownedBy: { party: reader }, source: "synthetic", date: "2026-12-01" };

    // 1. Type mismatch: rate exists only for t-other, while 5 walls are t-1hr
    const typeOnlyBook = makeSource("book-type", "GC Type Book", [
      { classification: { system, code: "TEST-01" }, measure: "qto.count", per: "ea", unitRate: usd(10_000), typeId: "t-other", provenance: prov },
    ]);
    const mType = commit(threeOffices(), {
      type: "set_classification",
      elementIds: ["W-11", "W-12", "W-13", "W-14", "W-15"],
      system,
      code: "TEST-01",
    });
    const pType = priceTakeoff(mType, "book-type", reader, { sources: [typeOnlyBook] });
    expect(pType.lines).toHaveLength(0);
    expect(pType.noRate).toHaveLength(0);
    expect(pType.unpriced).toHaveLength(1);
    expect(pType.unpriced[0]).toMatchObject({
      code: "TEST-01",
      elementCount: 5,
      reason: expect.stringMatching(/t-other/),
    });
    expect(pType.coverage).toEqual({ status: "unpriced", pricedCount: 0, unpricedCount: 1 });

    // 2. Stage mismatch: rate exists only for stage "new", while 2 walls are in stage "demo"
    let mStage = commit(mType, { type: "add_construction_stage", stageId: "new", name: "New" });
    mStage = commit(mStage, { type: "add_construction_stage", stageId: "demo", name: "Demo" });
    mStage = commit(mStage, { type: "set_construction_stage", elementIds: ["W-11", "W-12", "W-13"], stageId: "new" });
    mStage = commit(mStage, { type: "set_construction_stage", elementIds: ["W-14", "W-15"], stageId: "demo" });
    const stageBook = makeSource("book-stage", "GC Stage Book", [
      { classification: { system, code: "TEST-01" }, measure: "qto.count", per: "ea", unitRate: usd(10_000), stageId: "new", provenance: prov },
    ]);
    const pStage = priceTakeoff(mStage, "book-stage", reader, { sources: [stageBook] });
    expect(pStage.total).toEqual(usd(30_000));
    expect(pStage.lines).toHaveLength(1);
    expect(pStage.unpriced).toHaveLength(1);
    expect(pStage.unpriced[0]).toMatchObject({
      code: "TEST-01",
      stageId: "demo",
      elementCount: 2,
      reason: expect.stringMatching(/stage new.*demo/i),
    });
    expect(pStage.coverage).toEqual({ status: "partial", pricedCount: 1, unpricedCount: 1 });

    // 3. Measure mismatch: pricing walls by length never flags their count/area, while a missing measure is flagged
    const lengthBook = makeSource("book-len", "GC Length Book", [
      { classification: { system, code: "TEST-01" }, measure: "qto.length", per: "ft", unitRate: usd(5_000), provenance: prov },
    ]);
    const pLength = priceTakeoff(mType, "book-len", reader, { sources: [lengthBook] });
    expect(pLength.lines).toHaveLength(1);
    expect(pLength.unpriced).toHaveLength(0);
    expect(pLength.coverage).toEqual({ status: "complete", pricedCount: 1, unpricedCount: 0 });

    // Doors D-12..D-14 have count and area but no volume -> volume-only rate flags them cleanly
    const mDoors = commit(threeOffices(), {
      type: "set_classification",
      elementIds: ["D-12", "D-13", "D-14"],
      system,
      code: "TEST-01",
    });
    const volumeOnlyBook = makeSource("book-vol", "GC Volume Book", [
      { classification: { system, code: "TEST-01" }, measure: "qto.volume", per: "yd3", unitRate: usd(25_000), provenance: prov },
    ]);
    const pVol = priceTakeoff(mDoors, "book-vol", reader, { sources: [volumeOnlyBook] });
    expect(pVol.lines).toHaveLength(0);
    expect(pVol.unpriced).toHaveLength(1);
    expect(pVol.unpriced[0]).toMatchObject({
      code: "TEST-01",
      elementCount: 3,
      reason: expect.stringMatching(/volume.*3 elements have no volume/i),
    });
    expect(pVol.coverage).toEqual({ status: "unpriced", pricedCount: 0, unpricedCount: 1 });
  });

  it("sums quantities per source and computes blended unit rates in compareCostSources across types (#684)", () => {
    const reader = "org-reader";
    const system = "firm:test_bid_codes";
    const prov = { ownedBy: { party: reader }, source: "bids", date: "2026-12-01" };

    // Five walls coded PART-01: 3 of t-1hr (W-11, W-12, W-13) and 2 of t-2hr (W-14, W-15)
    const base = threeOffices();
    let m: typeof base = {
      ...base,
      elements: { ...base.elements, "t-2hr": typeRecord("t-2hr", "2-Hr Partition") },
    };
    m = commit(m, { type: "set_element_type", elementIds: ["W-14", "W-15"], typeId: "t-2hr" });
    m = commit(m, {
      type: "set_classification",
      elementIds: ["W-11", "W-12", "W-13", "W-14", "W-15"],
      system,
      code: "PART-01",
    });

    const bidA = makeSource("bid-a", "Bid A (Flat)", [
      { classification: { system, code: "PART-01" }, measure: "qto.count", per: "ea", unitRate: usd(10_000), provenance: prov },
    ]);
    const bidB = makeSource("bid-b", "Bid B (By Type)", [
      { classification: { system, code: "PART-01" }, measure: "qto.count", per: "ea", typeId: "t-1hr", unitRate: usd(9_000), provenance: prov },
      { classification: { system, code: "PART-01" }, measure: "qto.count", per: "ea", typeId: "t-2hr", unitRate: usd(20_000), provenance: prov },
    ]);
    const bidPartial = makeSource("bid-partial", "Bid C (Only 1-hr)", [
      { classification: { system, code: "PART-01" }, measure: "qto.count", per: "ea", typeId: "t-1hr", unitRate: usd(9_000), provenance: prov },
    ]);

    const result = compareCostSources(m, ["bid-a", "bid-b", "bid-partial"], reader, { sources: [bidA, bidB, bidPartial] });
    expect(result.lines).toHaveLength(1);
    const line = result.lines[0]!;
    expect(line.quantity).toBe(5);

    // Bid A: 5 ea @ $100 flat = $500
    expect(line.bySource["bid-a"]).toEqual({
      quantity: 5,
      unitRate: usd(10_000),
      amount: usd(50_000),
    });

    // Bid B: 3 @ $90 + 2 @ $200 = $670 across 5 ea -> $134.00/ea blended rate (5 * $134 = $670)
    expect(line.bySource["bid-b"]).toEqual({
      quantity: 5,
      unitRate: usd(13_400),
      amount: usd(67_000),
      isBlendedRate: true,
    });

    // Bid C: priced only 3 of the 5 walls
    expect(line.bySource["bid-partial"]).toEqual({
      quantity: 3,
      unitRate: usd(9_000),
      amount: usd(27_000),
    });
    // Its $270 for 3 walls isn't the low bid for 5; between the two whole bids, A is.
    expect(line.lowestSourceId).toBe("bid-a");
    expect(line.spread).toEqual(usd(17_000));
  });

  describe("a bid for part of a code", () => {
    const reader = "org-reader";
    const system = "firm:test_bid_codes";
    const prov = { ownedBy: { party: reader }, source: "bids", date: "2026-12-01" };
    const walls = ["W-11", "W-12", "W-13", "W-14", "W-15"];
    const mixedWalls = () => {
      const base = threeOffices();
      let m: typeof base = { ...base, elements: { ...base.elements, "t-2hr": typeRecord("t-2hr", "2-Hr Partition") } };
      m = commit(m, { type: "set_element_type", elementIds: ["W-14", "W-15"], typeId: "t-2hr" });
      return commit(m, { type: "set_classification", elementIds: walls, system, code: "PART-01" });
    };
    const rate = (minor: number, extra: Partial<CostRate> = {}): CostRate => ({
      classification: { system, code: "PART-01" }, measure: "qto.count", per: "ea", unitRate: usd(minor), provenance: prov, ...extra,
    });
    const whole = makeSource("whole", "Whole", [rate(10_000)]);
    // Dearer per wall, but $450 for three walls is less than $500 for five.
    const part = makeSource("part", "Part", [rate(15_000, { typeId: "t-1hr" })]);

    it.each([["whole", "part"], ["part", "whole"]])("is a gap and never the low bid, comparing %s then %s", (first, second) => {
      const result = compareCostSources(mixedWalls(), [first, second], reader, { sources: [whole, part] });
      expect(result.lines).toHaveLength(1);
      expect(result.lines[0]).toMatchObject({ quantity: 5, lowestSourceId: null, spread: null, missingInSources: [] });
      expect(result.lines[0]!.bySource["part"]).toMatchObject({ quantity: 3, amount: usd(45_000) });
      expect(result.scopeGaps).toEqual([{ system, code: "PART-01", stageId: null, missingInSources: [], partialInSources: ["part"] }]);
      const column = (id: string) => result.sources.find((s) => s.sourceId === id);
      expect(column("part")).toMatchObject({ missingScopeCodes: [], partialScopeCodes: [`${system}:PART-01`] });
      expect(column("whole")).toMatchObject({ missingScopeCodes: [], partialScopeCodes: [] });
    });

    it("keeps the model's quantity when every bid prices the same part", () => {
      const alsoPart = makeSource("also-part", "Also part", [rate(12_000, { typeId: "t-1hr" })]);
      const result = compareCostSources(mixedWalls(), ["part", "also-part"], reader, { sources: [part, alsoPart] });
      expect(result.lines[0]).toMatchObject({ quantity: 5, lowestSourceId: null, spread: null });
      expect(result.scopeGaps[0]?.partialInSources).toEqual(["also-part", "part"]);
    });

    it("flags a class price book that rates only one type", () => {
      const byClass = makeSource("by-class", "By class", [{ classId: "arch.wall", measure: "qto.count", per: "ea", unitRate: usd(10_000), provenance: prov }]);
      const oneType = makeSource("one-type", "One type", [{ classId: "arch.wall", typeId: "t-2hr", measure: "qto.count", per: "ea", unitRate: usd(20_000), provenance: prov }]);
      const result = compareCostSources(mixedWalls(), ["by-class", "one-type"], reader, { sources: [byClass, oneType] });
      const row = result.lines.find((l) => l.code === "arch.wall");
      expect(row).toMatchObject({ lowestSourceId: null });
      expect(row!.bySource["one-type"]!.quantity).toBe(2);
      expect(result.scopeGaps.find((g) => g.code === "arch.wall")?.partialInSources).toEqual(["one-type"]);
    });

    it("still ranks whole bids priced in different units or by type", () => {
      const perFoot = makeSource("per-foot", "Per foot", [rate(1_000, { measure: "qto.length", per: "ft" })]);
      const perMetre = makeSource("per-metre", "Per metre", [
        rate(3_000, { measure: "qto.length", per: "m", typeId: "t-1hr" }),
        rate(3_100, { measure: "qto.length", per: "m", typeId: "t-2hr" }),
      ]);
      const result = compareCostSources(mixedWalls(), ["per-foot", "per-metre"], reader, { sources: [perFoot, perMetre] });
      expect(result.lines).toHaveLength(1);
      expect(result.lines[0]!.lowestSourceId).toBe("per-metre");
      expect(result.lines[0]!.spread!.minor).toBeGreaterThan(0);
      expect(result.scopeGaps).toEqual([]);
    });
  });
});
