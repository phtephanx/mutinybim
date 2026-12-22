// SPDX-License-Identifier: Apache-2.0
import {
  auditPricingIntegrity,
  capturePricingBaseline,
  compareCostSources,
  convertPinnedAmount,
  costReportDigest,
  fundingMapDigest,
  reviewFundingScope,
  pricedTakeoffToCostReport,
  prepareCurrencyEvidence,
  reopenCurrencyEvidence,
  priceQuantityDeltas,
  priceTakeoff,
  reconcileCostReports,
  procurementPlanDigest,
  reviewProcurementLedger,
  reviewProcurementScopeSet,
  type PinnedCostReport,
  type PinnedProcurementPlan,
  type ProcurementLedger,
  takeoffTotals,
  type AuditPricingIntegrityOptions,
  type BidLevelingComparison,
  type CompareCostSourcesOptions,
  type PricedDelta,
  type PricedTakeoff,
  type PriceTakeoffOptions,
  type PinnedFundingMap,
  type PricingBaseline,
  type PricingIntegrityAudit,
  type QuantityDelta,
  type ReaderParty,
  type TakeoffTotal,
} from "@permitzip/bim-kernel";
import { activePackSet, modelPackSet, withPackSet } from "@permitzip/bim-kernel/packs";
import { schematicProForma, type ProFormaInput, type ProFormaReport } from "@permitzip/bim-pack-development";
import { ScriptRunError, type ScriptContext } from "./context";
import { onCompleteWorking, onWorking, onWorkingWithTouched, sliceOf } from "./working";

export type {
  AuditPricingIntegrityOptions,
  BidLevelingComparison,
  BidLevelingLine,
  BidLevelingSourceCell,
  BidLevelingSourceColumn,
  CompareCostSourcesOptions,
  CostBasisLevel,
  CostComparisonStatus,
  CostLineComparison,
  CostRate,
  CostRateBreakdown,
  CostReconciliation,
  CostReport,
  CostReportLine,
  CostReportScope,
  CostRollup,
  CostSourceDef,
  CurrencyEvidenceReceipt,
  FundingMap,
  FundingReview,
  PinnedFundingMap,
  PinnedProcurementPlan,
  ProcurementLedger,
  ProcurementPlan,
  ProcurementScopeSet,
  LaborRateComponent,
  PinnedCostReport,
  PinnedCurrencyRate,
  PinnedCurrencyView,
  PricedBreakdownTotals,
  PricedDelta,
  PricedDeltaLine,
  PricedTakeoff,
  PricedTakeoffLineMapping,
  PricedTakeoffReportInput,
  PricingBaseline,
  PricingChangeKind,
  PricingCoverage,
  PricingCoverageStatus,
  PricingIntegrityAudit,
  PricingIntegrityFinding,
  QuantityDelta,
  TakeoffTotal,
} from "@permitzip/bim-kernel";
export type { MoneyAmount } from "@permitzip/bim-units";
export type {
  ProFormaAreaRow,
  ProFormaColumn,
  ProFormaColumnBy,
  ProFormaCountInput,
  ProFormaFigures,
  ProFormaIncomeRate,
  ProFormaInput,
  ProFormaOpex,
  ProFormaRate,
  ProFormaReport,
  ProFormaSource,
  ProFormaSourceKind,
  ProFormaUseInput,
  ProFormaUseLine,
  ProFormaWarning,
} from "@permitzip/bim-pack-development";

/**
 * Unified 5D cost, bid-leveling & pricing-integrity kit for scripts and agents.
 * Every model-reading helper accepts `ctx` directly (via `onWorking`), so scripts
 * can inspect live quantities, price with private `CostSourceDef`s, level contractor
 * bids, capture baselines, make edits, and audit pricing drift in one run without
 * ever storing money in the shared BIM model.
 */
export const cost = {
  /** Compute native QTO rollups on the working model (quantities only; never writes money). */
  takeoff(ctx: ScriptContext, options?: Parameters<typeof takeoffTotals>[1]): readonly TakeoffTotal[] {
    return onWorking(ctx, "cost.takeoff", (model) => takeoffTotals(model.elements, options));
  },
  /** Price the working model's QTO in-memory with one party's private `CostSourceDef`. */
  price(ctx: ScriptContext, sourceId: string, reader: ReaderParty, options?: PriceTakeoffOptions): PricedTakeoff {
    try {
      return onWorking(ctx, "cost.price", (model) => priceTakeoff(model, sourceId, reader, options));
    } catch (err) {
      throw new ScriptRunError(err instanceof Error ? err.message : String(err));
    }
  },
  /**
   * Price a change order's quantity lines with one party's private `CostSourceDef`, in memory.
   * A line the book has no general rate for is listed in `noRate`, never priced at $0.
   */
  priceDelta(ctx: ScriptContext, deltas: readonly QuantityDelta[], sourceId: string, reader: ReaderParty, options?: PriceTakeoffOptions): PricedDelta {
    if (!Array.isArray(deltas)) {
      throw new ScriptRunError("cost.priceDelta(ctx, deltas, sourceId, reader, options) expects deltas as a list of { group, measure, unit, delta, label }.");
    }
    try {
      return onWorking(ctx, "cost.priceDelta", (model) =>
        withPackSet(modelPackSet(model.modelId), () => priceQuantityDeltas(deltas, activePackSet(), sourceId, reader, options?.sources ?? [])),
      );
    } catch (err) {
      throw new ScriptRunError(err instanceof Error ? err.message : String(err));
    }
  },
  /** Hot-swap and level 2+ contractor bids or engineer estimates directly against the working model. */
  compareBids(ctx: ScriptContext, sourceIds: readonly string[], reader: ReaderParty, options?: CompareCostSourcesOptions): BidLevelingComparison {
    try {
      return onWorking(ctx, "cost.compareBids", (model) => compareCostSources(model, sourceIds, reader, options));
    } catch (err) {
      throw new ScriptRunError(err instanceof Error ? err.message : String(err));
    }
  },
  /**
   * A schematic development pro forma of the working model, per design phase, construction stage or building:
   * gross floor area by use from the floors' use tags (the takeoff's own floor areas), dwelling units and parking
   * stalls from the model when modelled (else from `input`), then hard and soft cost, land, total development cost,
   * rent, vacancy, NOI, yield on cost, value at the cap rate, profit and residual land value. The assumptions are the
   * script's own and are never written to the model; `sources` says where each count came from. Reads the whole model.
   */
  proForma(ctx: ScriptContext, input: ProFormaInput): ProFormaReport {
    if (Array.isArray(ctx) || !input || typeof input !== "object") {
      throw new ScriptRunError("cost.proForma(ctx, input) takes your script's ctx, then the assumptions: { currency, uses, capRate, … }.");
    }
    return onCompleteWorking(
      ctx,
      "cost.proForma",
      (model) => {
        try {
          return schematicProForma(model, input);
        } catch (err) {
          throw new ScriptRunError(err instanceof Error ? err.message : String(err));
        }
      },
      "cost.proForma counts every floor, unit and stall in the model: set reads: { all: true } and run the script again.",
    );
  },
  /** Capture an immutable estimator-owned `PricingBaseline` from the working model and a `PricedTakeoff`. */
  captureBaseline(ctx: ScriptContext, priced: PricedTakeoff): PricingBaseline {
    if (!priced || typeof priced !== "object" || !("source" in priced) || !priced.source) {
      throw new ScriptRunError("cost.captureBaseline(ctx, priced) expects a PricedTakeoff returned by cost.price(ctx, sourceId, reader, options).");
    }
    return onWorking(ctx, "cost.captureBaseline", (model) => capturePricingBaseline(model, priced));
  },
  /** Audit the working model against a captured `PricingBaseline`, returning drift findings, cost delta & `visualDiff` IDs. */
  auditIntegrity(ctx: ScriptContext, baseline: PricingBaseline, options?: AuditPricingIntegrityOptions): PricingIntegrityAudit {
    try {
      return onWorking(ctx, "cost.auditIntegrity", (model) => auditPricingIntegrity(model, baseline, options));
    } catch (err) {
      throw new ScriptRunError(err instanceof Error ? err.message : String(err));
    }
  },
  /** Preserve an approved native currency amount beside an explicitly pinned FX conversion view. */
  convertCurrency: convertPinnedAmount,
  /** Save a derived scenario receipt without rewriting its approved source amounts. */
  prepareCurrencyEvidence,
  /** Replay one receipt using its original quote rather than applying a newer one. */
  reopenCurrencyEvidence,
  /** Bridge a live `PricedTakeoff` into a digest-pinned `detail_estimate` report for `cost.reconcile()`. */
  fromPricedTakeoff: pricedTakeoffToCostReport,
  /** Canonical SHA-256 digest for pinning a structured `CostReport`. */
  reportDigest: costReportDigest,
  /** Reconcile an approved budget against a detailed estimate with exact line/category rollups. */
  reconcile: reconcileCostReports,
  /** Pin a retained classification map. A digest neither verifies the cited source nor grants eligibility. */
  fundingMapDigest,
  /** Read the saved model ID and revision to retain alongside exact quantity evidence. */
  fundingBasis(ctx: ScriptContext) {
    return onWorkingWithTouched(ctx, "cost.fundingBasis", (model, touched) => {
      if (touched.length) throw new ScriptRunError("Review funding against a saved revision before proposing any model edits.");
      return { id: model.modelId, revision: model.revision };
    });
  },
  /** Review declared estimate classifications and optionally compare the retained approved budget. */
  reviewFunding(ctx: ScriptContext, estimate: PinnedCostReport, input: PinnedFundingMap, approvedBudget?: PinnedCostReport) {
    return onWorkingWithTouched(ctx, "cost.reviewFunding", (model, touched) => {
      if (touched.length) throw new ScriptRunError("Review funding against a saved revision before proposing any model edits.");
      if (input.map.assignments.some((row) => row.basis.kind === "model") && sliceOf(ctx)?.complete !== true) {
        throw new ScriptRunError("Include all model kinds (set reads: { all: true }) before reviewing native quantity and boundary evidence.");
      }
      return reviewFundingScope(model, structuredClone(estimate), structuredClone(input), approvedBudget === undefined ? undefined : structuredClone(approvedBudget));
    });
  },
  procurementPlanDigest,
  /** Review the exact sourced phase window and purchase quantity as non-geometric planning evidence. */
  reviewProcurement(budget: PinnedCostReport, estimate: PinnedCostReport, map: PinnedProcurementPlan, previous?: ProcurementLedger) {
    return reviewProcurementLedger(structuredClone(budget), structuredClone(estimate), structuredClone(map), previous === undefined ? undefined : structuredClone(previous));
  },
  /** Read retained scopes side by side without coalescing local IDs, costs or quantities. */
  reviewProcurementScopeSet(ledgers: readonly ProcurementLedger[]) {
    return reviewProcurementScopeSet(structuredClone(ledgers));
  },
};
