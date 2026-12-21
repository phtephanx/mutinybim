// SPDX-License-Identifier: Apache-2.0
import { convert, money, unitCandidates, type UnitCode } from "@permitzip/bim-units";
import { canonicalBytes, payloadDigest } from "../authorship/canonical";
import { constructionStageIdOf, qtoGroupOf } from "../qto/group";
import { measureClassOf, measureElement } from "../qto/measure";
import { takeoffTotals, type TakeoffTotal } from "../qto/takeoff";
import type { CostBasisLevel, Money } from "../qto/types";
import { elementValues } from "../store";
import type { ModelState } from "../types";
import { evaluatePriceTakeoff, nativeLineIdentity, priceTakeoff, type PricedBreakdownTotals, type PricedTakeoff, type PriceTakeoffOptions } from "./price";
import type { ReaderParty } from "./sources";
import { convertPinnedMajorQuote } from "./currency-evidence";

// ── 1. Multi-Contractor Bid Hot-Swap & Leveling ────────────────────────────

export interface BidLevelingSourceColumn {
  readonly sourceId: string;
  readonly partyLabel: string;
  readonly basis: string;
  readonly basisLevel?: CostBasisLevel;
  readonly currency: string;
  readonly effectiveDate: string;
  readonly total: Money;
  readonly breakdownTotals?: PricedBreakdownTotals;
  readonly pricedLineCount: number;
  readonly missingScopeCodes: readonly string[];
  /** Codes this source priced for some of the model's elements but not all of them (a type, size or system it has no rate for). */
  readonly partialScopeCodes: readonly string[];
  /** Difference against the reference source (first source or `referenceSourceId`), when currencies match. */
  readonly varianceVsReference: Money | null;
}

export interface BidLevelingSourceCell {
  /** Exact rate when all lines for this source shared one rate, or blended average (`amount / quantity`) when rates differed. */
  readonly unitRate: Money;
  readonly amount: Money;
  /** Total quantity priced by this source for this row (in the row's `per` unit). */
  readonly quantity: number;
  /** True when `unitRate` is a blended average across multiple lines with different rates or converted units. */
  readonly isBlendedRate?: boolean;
  readonly laborHours?: number;
}

export interface BidLevelingLine {
  readonly system: string;
  readonly code: string;
  readonly stageId: string | null;
  readonly measure: string;
  readonly per: string;
  /** The model's whole quantity for this row. A cell with less priced only part of it. */
  readonly quantity: number;
  /** Keyed by `sourceId`. Missing entry means that contractor excluded / did not price this scope line! */
  readonly bySource: Readonly<Record<string, BidLevelingSourceCell | null>>;
  /** `sourceId` of the lowest bidder for this line (when 2+ sources priced its whole quantity in the same currency). */
  readonly lowestSourceId: string | null;
  /** Spread between highest and lowest bid for this line, among the sources that priced its whole quantity. */
  readonly spread: Money | null;
  /** Sources that left this contract-drawing scope line unpriced. */
  readonly missingInSources: readonly string[];
}

export interface BidScopeGap {
  readonly system: string;
  readonly code: string;
  readonly stageId: string | null;
  /** Sources that priced none of this scope. */
  readonly missingInSources: readonly string[];
  /** Sources that priced some of this scope and left the rest unpriced. Present only when there is one. */
  readonly partialInSources?: readonly string[];
}

export interface BidLevelingComparison {
  readonly modelId: string;
  readonly revision: number;
  readonly referenceSourceId: string;
  readonly sources: readonly BidLevelingSourceColumn[];
  readonly lines: readonly BidLevelingLine[];
  /** Union of scope codes present in the model that at least one source failed to price, in whole (`missingInSources`) or in part (`partialInSources`). */
  readonly scopeGaps: readonly BidScopeGap[];
}

export interface CompareCostSourcesOptions extends PriceTakeoffOptions {
  /** Which source acts as the baseline for variance calculations (defaults to `sourceIds[0]`). */
  readonly referenceSourceId?: string;
}

type ScopeLine = Pick<BidLevelingLine, "system" | "code" | "stageId">;

function scopeKey({ system, code, stageId }: ScopeLine): string {
  return `${system}\u0000${code}\u0000${stageId ?? ""}`;
}

function rowKey(line: ScopeLine, measure: string): string {
  return `${scopeKey(line)}\u0000${measure}`;
}

/** Quantities are sums of measured floats, added in different orders on each side. */
function coversWhole(quantity: number, whole: number): boolean {
  return whole - quantity <= Math.max(1e-9, Math.abs(whole) * 1e-9);
}

/**
 * Hot-swap and level 2+ contractor bids, engineer estimates, or schematic pro formas
 * directly against the live 3D model without mutating the model. Flags code and
 * stage pairs in a bidder's classification scope that the bidder did not price,
 * or priced only in part. A bid for part of a row is never ranked against a bid
 * for all of it.
 */
export function compareCostSources(
  model: ModelState,
  sourceIds: readonly string[],
  reader: ReaderParty,
  options: CompareCostSourcesOptions = {},
): BidLevelingComparison {
  if (sourceIds.length === 0) throw new Error("Name at least one price book to compare.");
  const uniqueIds = [...new Set(sourceIds)];
  const takeoffBySystem = new Map<string, readonly TakeoffTotal[]>();
  const pricedById = new Map(uniqueIds.map((id) => [id, evaluatePriceTakeoff(model, id, reader, options, takeoffBySystem)] as const));

  const referenceSourceId = options.referenceSourceId ?? uniqueIds[0]!;
  const refPriced = pricedById.get(referenceSourceId)?.priced;
  if (!refPriced) throw new Error(`Reference source "${referenceSourceId}" is not in the comparison list.`);

  // The model's own quantity per row, so a bid for part of a row can be told from a bid for all of it.
  const modelled = new Map<string, { value: number; readonly unit: string }>();
  const addModelled = (line: ScopeLine, { measure, value }: TakeoffTotal) => {
    const key = rowKey(line, measure.key);
    const seen = modelled.get(key);
    if (seen) seen.value += value;
    else modelled.set(key, { value, unit: measure.unit });
  };

  const scopeBySystem = new Map<string, Map<string, ScopeLine>>();
  for (const [system, totals] of takeoffBySystem) {
    const scope = new Map<string, ScopeLine>();
    for (const total of totals) {
      if (!total.group.classification) continue;
      const line = { system, code: total.group.classification.code, stageId: total.stageId };
      scope.set(scopeKey(line), line);
      addModelled(line, total);
    }
    scopeBySystem.set(system, scope);
  }
  const anyNativeScope = [...pricedById.values()].some((r) => r.usesNativeScope);
  const nativeScope = new Map<string, ScopeLine>();
  if (anyNativeScope) {
    for (const row of takeoffTotals(model.elements)) {
      if (row.group.classification && scopeBySystem.has(row.group.classification.system)) continue;
      const id = nativeLineIdentity(row);
      const line: ScopeLine = { system: id.system, code: id.code, stageId: row.stageId };
      nativeScope.set(scopeKey(line), line);
      addModelled(line, row);
    }
  }
  const gapMap = new Map<string, ScopeLine & { missingInSources: string[]; partialInSources: string[] }>();
  const sources: BidLevelingSourceColumn[] = uniqueIds.map((id) => {
    const { priced: p, systems, usesNativeScope } = pricedById.get(id)!;
    // A book without rates can borrow the comparison's scope only when all
    // classified rates in the comparison point to the same system.
    const scopeSystems = systems.size === 0 && scopeBySystem.size === 1 ? scopeBySystem.keys() : systems;
    const pricedKeys = new Set(p.lines.map(scopeKey));
    const unpricedKeys = new Set<string>();
    for (const u of p.unpriced) if (u.system !== undefined && u.code !== undefined) unpricedKeys.add(scopeKey({ system: u.system, code: u.code, stageId: u.stageId ?? null }));
    for (const n of p.noRate) unpricedKeys.add(scopeKey(n));
    const missingCodes = new Set<string>();
    const partialCodes = new Set<string>();
    const recordGap = (key: string, line: ScopeLine) => {
      const partial = pricedKeys.has(key);
      if (partial && !unpricedKeys.has(key)) return;
      (partial ? partialCodes : missingCodes).add(`${line.system}:${line.code}`);
      let gap = gapMap.get(key);
      if (!gap) gapMap.set(key, (gap = { ...line, missingInSources: [], partialInSources: [] }));
      (partial ? gap.partialInSources : gap.missingInSources).push(id);
    };
    for (const system of scopeSystems) {
      for (const [key, line] of scopeBySystem.get(system)!) recordGap(key, line);
    }
    if (usesNativeScope || (systems.size === 0 && scopeBySystem.size === 0 && anyNativeScope)) {
      for (const [key, line] of nativeScope) recordGap(key, line);
    }
    const sameCurrency = p.total.currency === refPriced.total.currency;
    const variance = sameCurrency ? { minor: p.total.minor - refPriced.total.minor, currency: p.total.currency } : null;
    return {
      sourceId: id,
      partyLabel: p.source.party.label,
      basis: p.source.basis,
      ...(p.source.basisLevel ? { basisLevel: p.source.basisLevel } : {}),
      currency: p.source.currency,
      effectiveDate: p.source.effectiveDate,
      total: p.total,
      ...(p.breakdownTotals ? { breakdownTotals: p.breakdownTotals } : {}),
      pricedLineCount: p.lines.length,
      missingScopeCodes: [...missingCodes].sort(),
      partialScopeCodes: [...partialCodes].sort(),
      varianceVsReference: variance ? { minor: variance.minor, currency: variance.currency } : null,
    };
  });

  // Align priced lines by (system, code, stageId, measure) across all sources,
  // summing per-source quantities and computing blended unit rates when lines differ.
  type SourceAccumulator = {
    quantity: number;
    amountMinor: number;
    currency: string;
    laborHours: number;
    firstUnitRate: Money;
    distinctRateMinors: Set<number>;
    unitConverted: boolean;
  };
  type Bucket = {
    system: string;
    code: string;
    stageId: string | null;
    measure: string;
    per: string;
    bySource: Record<string, SourceAccumulator | null>;
  };
  const asUnit = (code: string): UnitCode | null => unitCandidates(code).find((c) => c === code) ?? null;
  // Visit the reference source first so each bucket's canonical `per` unit follows the baseline when available.
  const orderedIds = [referenceSourceId, ...uniqueIds.filter((id) => id !== referenceSourceId)];
  const buckets = new Map<string, Bucket>();
  for (const id of orderedIds) {
    const { priced: p } = pricedById.get(id)!;
    for (const line of p.lines) {
      const key = rowKey(line, line.measure);
      let b = buckets.get(key);
      if (!b) {
        b = {
          system: line.system,
          code: line.code,
          stageId: line.stageId,
          measure: line.measure,
          per: line.per,
          bySource: Object.fromEntries(uniqueIds.map((sid) => [sid, null])),
        };
        buckets.set(key, b);
      }
      let qtyInBucketUnit = line.quantity;
      let convertedUnit = false;
      if (line.per !== b.per) {
        const fromUnit = asUnit(line.per);
        const toUnit = asUnit(b.per);
        if (fromUnit && toUnit) {
          try {
            qtyInBucketUnit = convert(line.quantity, fromUnit, toUnit);
            convertedUnit = true;
          } catch {
            // Incompatible unit families; fall back to raw quantity.
          }
        }
      }
      const prev = b.bySource[id];
      if (!prev) {
        b.bySource[id] = {
          quantity: qtyInBucketUnit,
          amountMinor: line.amount.minor,
          currency: line.amount.currency,
          laborHours: line.breakdown?.laborHours ?? 0,
          firstUnitRate: line.unitRate,
          distinctRateMinors: new Set([line.unitRate.minor]),
          unitConverted: convertedUnit,
        };
      } else {
        prev.quantity += qtyInBucketUnit;
        prev.amountMinor += line.amount.minor;
        prev.laborHours += line.breakdown?.laborHours ?? 0;
        prev.distinctRateMinors.add(line.unitRate.minor);
        if (convertedUnit) prev.unitConverted = true;
      }
    }
  }

  const modelledQuantity = (b: Bucket): number => {
    const m = modelled.get(rowKey(b, b.measure));
    const from = m ? asUnit(m.unit) : null;
    const to = asUnit(b.per);
    // A row exists only because a rate's `per` converted from this measure's unit.
    return m && from && to ? convert(m.value, from, to) : 0;
  };

  const lines: BidLevelingLine[] = [...buckets.values()]
    .sort((a, b) => a.code.localeCompare(b.code) || (a.stageId ?? "").localeCompare(b.stageId ?? "") || a.measure.localeCompare(b.measure))
    .map((b) => {
      const finalized: Record<string, BidLevelingSourceCell | null> = {};
      for (const id of uniqueIds) {
        const acc = b.bySource[id];
        if (!acc) {
          finalized[id] = null;
          continue;
        }
        const isBlended = acc.distinctRateMinors.size > 1 || acc.unitConverted;
        const unitRate: Money =
          isBlended && Math.abs(acc.quantity) > 1e-12
            ? { minor: Math.round(acc.amountMinor / acc.quantity), currency: acc.currency }
            : acc.firstUnitRate;
        finalized[id] = {
          unitRate,
          amount: { minor: acc.amountMinor, currency: acc.currency },
          quantity: acc.quantity,
          ...(isBlended ? { isBlendedRate: true } : {}),
          ...(acc.laborHours > 0 ? { laborHours: Math.round(acc.laborHours * 100) / 100 } : {}),
        };
      }
      const present = uniqueIds.map((id) => ({ id, val: finalized[id] })).filter((x): x is { id: string; val: BidLevelingSourceCell } => x.val !== null);
      const missingInSources = uniqueIds.filter((id) => finalized[id] === null);
      const rowQuantity = present.reduce((max, x) => Math.max(max, x.val.quantity), modelledQuantity(b));
      // Only bids for the whole row compare: a dearer bid for three of five walls would otherwise read as the low one.
      const whole = present.filter((x) => coversWhole(x.val.quantity, rowQuantity));
      const sameCurrency = whole.length >= 2 && whole.every((x) => x.val.amount.currency === whole[0]!.val.amount.currency);
      let lowestSourceId: string | null = null;
      let spread: Money | null = null;
      if (sameCurrency) {
        const sorted = [...whole].sort((a, c) => a.val.amount.minor - c.val.amount.minor);
        lowestSourceId = sorted[0]!.id;
        const diff = sorted[sorted.length - 1]!.val.amount.minor - sorted[0]!.val.amount.minor;
        spread = { minor: diff, currency: sorted[0]!.val.amount.currency };
      }
      return {
        system: b.system,
        code: b.code,
        stageId: b.stageId,
        measure: b.measure,
        per: b.per,
        quantity: rowQuantity,
        bySource: finalized,
        lowestSourceId,
        spread,
        missingInSources,
      };
    });

  const scopeGaps = [...gapMap.values()]
    .map(({ partialInSources, missingInSources, ...scope }) => ({
      ...scope,
      missingInSources: missingInSources.sort(),
      ...(partialInSources.length > 0 ? { partialInSources: partialInSources.sort() } : {}),
    }))
    .sort((a, b) => a.code.localeCompare(b.code) || (a.stageId ?? "").localeCompare(b.stageId ?? ""));

  return {
    modelId: model.modelId,
    revision: Number(model.revision),
    referenceSourceId,
    sources,
    lines,
    scopeGaps,
  };
}

// ── 2. Pricing Integrity Linting (Reliance-based Stale-After-Edit Audit) ───

export interface PricedElementSnapshot {
  readonly elementId: string;
  readonly kind: string;
  readonly classificationKey: string | null;
  readonly stageId: string | null;
  readonly measures: Readonly<Record<string, number>>;
  readonly digest: string;
}

/**
 * Estimator/GC/Owner-owned pricing baseline stored OUTSIDE the shared BIM model.
 * Records the exact model revision and per-element measurement/classification digests
 * that a priced estimate, contractor bid, or Schedule of Values relied on.
 */
export interface PricingBaseline {
  readonly schema: "mutiny.pricing-baseline/1";
  readonly modelId: string;
  readonly capturedRevision: number;
  readonly sourceId: string;
  readonly sourceParty: string;
  readonly currency: string;
  readonly pricedTotal: Money;
  readonly systems: readonly string[];
  readonly elements: Readonly<Record<string, PricedElementSnapshot>>;
  readonly baselineDigest: string;
}

export type PricingChangeKind = "added" | "modified" | "deleted" | "reclassified" | "restaged";

export interface PricingIntegrityFinding {
  /** Stable finding ID compatible with `@permitzip/bim-lint` (`subject:pricing_baseline:<hash>`). */
  readonly id: string;
  readonly rule: "cost.pricing_baseline_drift";
  readonly severity: "warning" | "error";
  readonly changeKind: PricingChangeKind;
  readonly elementId: string;
  /** Reviewed baseline identity so an acceptance never hides drift against a newer baseline. */
  readonly subject: string;
  readonly message: string;
  readonly before: PricedElementSnapshot | null;
  readonly after: PricedElementSnapshot | null;
  /** Changed native quantity values (key -> { before, after, delta }). */
  readonly measureDeltas: Readonly<Record<string, { readonly before: number; readonly after: number; readonly delta: number }>>;
}

export interface PricingIntegrityAudit {
  readonly modelId: string;
  readonly baselineRevision: number;
  readonly currentRevision: number;
  readonly baselineDigest: string;
  readonly status: "clean" | "stale";
  readonly counts: {
    readonly added: number;
    readonly modified: number;
    readonly deleted: number;
    readonly reclassified: number;
    readonly restaged: number;
    readonly total: number;
  };
  /** Element IDs grouped for direct 3D / 2D visual diff highlighting. */
  readonly visualDiff: {
    readonly addedIds: readonly string[];
    readonly modifiedIds: readonly string[];
    readonly deletedIds: readonly string[];
  };
  readonly findings: readonly PricingIntegrityFinding[];
  /** Present when `options.sourceId` + `options.reader` are supplied to live-reprice the current model. */
  readonly repriced?: {
    readonly previousTotal: Money;
    readonly currentTotal: Money;
    readonly costDelta: Money;
  };
}

function elementSnapshot(model: ModelState, el: ReturnType<typeof elementValues>[number], systems: ReadonlySet<string>): PricedElementSnapshot | null {
  if ("deleted" in el && el.deleted) return null;
  const measured = measureElement(model.elements, el);
  if (!measured) return null;
  const group = qtoGroupOf(model.elements, el);
  const c = group.classification;
  let classificationKey: string | null = c && (systems.size === 0 || systems.has(c.system)) ? `${c.system}:${c.code}` : null;
  if (classificationKey === null && (systems.has("class") || systems.has("type") || systems.has("kind"))) {
    const cls = measureClassOf(model.elements, el);
    const typeId = "typeId" in el && typeof el.typeId === "string" && el.typeId !== "" ? el.typeId : null;
    if (systems.has("class") && cls) classificationKey = `class:${cls}`;
    else if (systems.has("type") && typeId) classificationKey = `type:${typeId}`;
    else if (systems.has("kind")) classificationKey = `kind:${el.kind}`;
  }
  if (systems.size > 0 && classificationKey === null) return null;
  const stageId = constructionStageIdOf(el);
  const measures: Record<string, number> = {};
  for (const [k, v] of Object.entries(measured.values).sort(([a], [b]) => a.localeCompare(b))) {
    if (typeof v === "number" && Number.isFinite(v)) measures[k] = Math.round(v * 1e6) / 1e6;
  }
  const core = { elementId: el.id, kind: el.kind, classificationKey, stageId, measures };
  return { ...core, digest: payloadDigest(canonicalBytes(core)) };
}

/**
 * Capture an immutable pricing baseline from the current model and a `PricedTakeoff`.
 * Stored outside the model so the Designer of Record's model stays clean of pricing data.
 */
export function capturePricingBaseline(model: ModelState, priced: PricedTakeoff): PricingBaseline {
  const systems = [...new Set(priced.lines.map((l) => l.system))].sort();
  const sysSet = new Set(systems);
  const elements: Record<string, PricedElementSnapshot> = {};
  for (const el of elementValues(model.elements)) {
    const snap = elementSnapshot(model, el, sysSet);
    if (snap) elements[el.id] = snap;
  }
  const body = {
    schema: "mutiny.pricing-baseline/1" as const,
    modelId: model.modelId,
    capturedRevision: Number(model.revision),
    sourceId: priced.source.id,
    sourceParty: priced.source.party.id,
    currency: priced.total.currency,
    pricedTotal: priced.total,
    systems,
    elements,
  };
  return { ...body, baselineDigest: payloadDigest(canonicalBytes(body)) };
}

export interface AuditPricingIntegrityOptions extends PriceTakeoffOptions {
  /** Optional price source & reader to compute live cost impact alongside element drift. */
  readonly reader?: ReaderParty;
  readonly sourceId?: string;
}

/**
 * Pricing Integrity Lint: compare the live model against a previously captured `PricingBaseline`.
 * Flags every priced element that was added, modified, deleted, reclassified, or restaged since
 * pricing — returning both lint-compatible findings (`subject: pricing_baseline:<hash>`) and
 * `visualDiff` ID sets (`addedIds`, `modifiedIds`, `deletedIds`) for 3D & 2D highlighting.
 */
export function auditPricingIntegrity(
  model: ModelState,
  baseline: PricingBaseline,
  options: AuditPricingIntegrityOptions = {},
): PricingIntegrityAudit {
  const sysSet = new Set(baseline.systems);
  const currentMap = new Map<string, PricedElementSnapshot>();
  for (const el of elementValues(model.elements)) {
    const snap = elementSnapshot(model, el, sysSet);
    if (snap) currentMap.set(el.id, snap);
  }

  const allIds = [...new Set([...Object.keys(baseline.elements), ...currentMap.keys()])].sort(); // full-scan-ok: baseline.elements is a PricingBaseline snapshot record, not a model element store
  const subject = `pricing_baseline:${baseline.baselineDigest.slice(0, 20)}`;
  const findings: PricingIntegrityFinding[] = [];
  const addedIds: string[] = [];
  const modifiedIds: string[] = [];
  const deletedIds: string[] = [];
  const counts = { added: 0, modified: 0, deleted: 0, reclassified: 0, restaged: 0, total: 0 };

  for (const id of allIds) {
    const before = baseline.elements[id] ?? null;
    const after = currentMap.get(id) ?? null;
    if (before && after && before.digest === after.digest) continue;

    let changeKind: PricingChangeKind;
    let message: string;
    const measureDeltas: Record<string, { readonly before: number; readonly after: number; readonly delta: number }> = {};

    if (!before && after) {
      changeKind = "added";
      counts.added++;
      addedIds.push(id);
      for (const [k, v] of Object.entries(after.measures)) measureDeltas[k] = { before: 0, after: v, delta: v };
      message = `${after.kind} ${id} (${after.classificationKey ?? "unclassified"}) was added after Rev ${baseline.capturedRevision} pricing.`;
    } else if (before && !after) {
      changeKind = "deleted";
      counts.deleted++;
      deletedIds.push(id);
      for (const [k, v] of Object.entries(before.measures)) measureDeltas[k] = { before: v, after: 0, delta: -v };
      message = `${before.kind} ${id} (${before.classificationKey ?? "unclassified"}) was removed or uncoded after Rev ${baseline.capturedRevision} pricing.`;
    } else {
      const b = before!;
      const a = after!;
      const keys = [...new Set([...Object.keys(b.measures), ...Object.keys(a.measures)])].sort();
      for (const k of keys) {
        const bv = b.measures[k] ?? 0;
        const av = a.measures[k] ?? 0;
        if (Math.abs(av - bv) > 1e-6) measureDeltas[k] = { before: bv, after: av, delta: Math.round((av - bv) * 1e6) / 1e6 };
      }
      if (b.classificationKey !== a.classificationKey) {
        changeKind = "reclassified";
        counts.reclassified++;
        modifiedIds.push(id);
        message = `${a.kind} ${id} cost code changed (${b.classificationKey ?? "none"} -> ${a.classificationKey ?? "none"}) since Rev ${baseline.capturedRevision}.`;
      } else if (b.stageId !== a.stageId && Object.keys(measureDeltas).length === 0) {
        changeKind = "restaged";
        counts.restaged++;
        modifiedIds.push(id);
        message = `${a.kind} ${id} construction stage changed (${b.stageId ?? "none"} -> ${a.stageId ?? "none"}) since Rev ${baseline.capturedRevision}.`;
      } else {
        changeKind = "modified";
        counts.modified++;
        modifiedIds.push(id);
        const summary = Object.entries(measureDeltas)
          .map(([k, d]) => `${k}: ${d.delta >= 0 ? "+" : ""}${d.delta}`)
          .join(", ");
        message = `${a.kind} ${id} geometry/quantities changed (${summary || "properties updated"}) since Rev ${baseline.capturedRevision}.`;
      }
    }

    counts.total++;
    findings.push({
      id: `cost.pricing_baseline_drift:${id}|subject:${subject}`,
      rule: "cost.pricing_baseline_drift",
      severity: changeKind === "deleted" || changeKind === "reclassified" ? "error" : "warning",
      changeKind,
      elementId: id,
      subject,
      message,
      before,
      after,
      measureDeltas,
    });
  }

  let repriced: PricingIntegrityAudit["repriced"];
  if (options.reader) {
    const currentPriced = priceTakeoff(model, options.sourceId ?? baseline.sourceId, options.reader, options);
    if (currentPriced.total.currency === baseline.pricedTotal.currency) {
      repriced = {
        previousTotal: baseline.pricedTotal,
        currentTotal: currentPriced.total,
        costDelta: { minor: currentPriced.total.minor - baseline.pricedTotal.minor, currency: currentPriced.total.currency },
      };
    }
  }

  return {
    modelId: model.modelId,
    baselineRevision: baseline.capturedRevision,
    currentRevision: Number(model.revision),
    baselineDigest: baseline.baselineDigest,
    status: findings.length === 0 ? "clean" : "stale",
    counts,
    visualDiff: { addedIds, modifiedIds, deletedIds },
    findings,
    ...(repriced ? { repriced } : {}),
  };
}

// ── 3. Pinned Currency Views (unified from #481) ───────────────────────────

export interface PinnedCurrencyRate {
  readonly fromCurrency: string;
  readonly toCurrency: string;
  /** Exchange rate multiplier (1 `fromCurrency` = `rate` `toCurrency`). */
  readonly rate: number;
  readonly asOfDate: string;
  readonly sourceRef: string;
  readonly sourceDigest: string;
}

export interface PinnedCurrencyView {
  /** The approved native currency amount — never mutated or overwritten. */
  readonly approvedNative: Money;
  /** Derived display amount computed from the pinned FX rate. */
  readonly converted: Money;
  readonly fx: PinnedCurrencyRate;
  readonly viewDigest: string;
}

/**
 * Preserve an approved native currency amount alongside an explicitly pinned
 * FX display view (`#481` unification). Never mutates the approved amount.
 */
export function convertPinnedAmount(approvedNative: Money, fx: PinnedCurrencyRate): PinnedCurrencyView {
  if (approvedNative.currency !== fx.fromCurrency) {
    throw new Error(`FX rate converts from ${fx.fromCurrency}, not ${approvedNative.currency}.`);
  }
  if (!Number.isFinite(fx.rate) || fx.rate <= 0) {
    throw new Error("FX exchange rate must be a positive finite number.");
  }
  const date = new Date(`${fx.asOfDate}T00:00:00.000Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fx.asOfDate) || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== fx.asOfDate) {
    throw new Error("Pin the FX rate to a real as-of date.");
  }
  if (typeof fx.sourceRef !== "string" || !fx.sourceRef.trim() || !/^sha256:[a-f0-9]{64}$/.test(fx.sourceDigest)) {
    throw new Error("Pin the FX rate to a named source and exact SHA-256 digest.");
  }
  const original = money(approvedNative.minor, approvedNative.currency);
  const converted = convertPinnedMajorQuote(original, fx.toCurrency, fx.rate);
  const pinned = { fromCurrency: fx.fromCurrency, toCurrency: fx.toCurrency, rate: fx.rate,
    asOfDate: fx.asOfDate, sourceRef: fx.sourceRef, sourceDigest: fx.sourceDigest };
  const payload = { approvedNative: original, converted, fx: pinned };
  return { ...payload, viewDigest: payloadDigest(canonicalBytes(payload)) };
}
