import { quantityRecord } from "./quantity-record";
import { elementsOfKind } from "../store";
import type { RunFitting, RunSegment } from "../routing/types";
import type { BimElement, PartInstance } from "../types";
import type { NetworkQuantities } from "./adapter";
import type { ServiceLink } from "./types";

/**
 * Cross-service boundary handoffs: detect links between elements belonging to two
 * distinct `systemKind`s (through `service_link` records or neutral `handoff.target_id`
 * values on boundary parts/segments) and propagate flow/load totals across those
 * boundaries without coupling the kernel to any trade or pack.
 */

type Elements = Readonly<Record<string, BimElement>>;

/** Neutral `values` key naming the target element id across a cross-service boundary handoff. */
export const HANDOFF_TARGET_ID_KEY = "handoff.target_id";

/** Optional neutral `values` key naming the source element's system kind for a handoff. */
export const HANDOFF_FROM_SYSTEM_KEY = "handoff.from_system_kind";

/** Optional neutral `values` key naming the target element's system kind for a handoff. */
export const HANDOFF_TO_SYSTEM_KEY = "handoff.to_system_kind";

/** Optional neutral `values` key naming an element's own system kind when no run segment is linked. */
export const HANDOFF_SYSTEM_KEY = "handoff.system_kind";

/** Optional neutral `values` key prefix (`handoff.quantity.<name>`) for static quantities carried on a boundary element. */
export const HANDOFF_QUANTITY_PREFIX = "handoff.quantity.";

export interface ServiceHandoff {
  /** The `service_link` id, or a deterministic synthetic id (`handoff:<from>-><to>`) for `values["handoff.target_id"]` links. */
  readonly linkId: string;
  readonly fromElementId: string;
  readonly fromSystemKind: string;
  readonly toElementId: string;
  readonly toSystemKind: string;
  /** Static quantities recorded on the handoff link or source element. */
  readonly quantities: NetworkQuantities;
}

export interface ServiceHandoffOptions {
  /** Only include handoffs whose source belongs to one of these system kinds. */
  readonly fromSystemKinds?: readonly string[];
  /** Only include handoffs whose target belongs to one of these system kinds. */
  readonly toSystemKinds?: readonly string[];
}

export interface HandoffTransferOptions {
  /**
   * Optional conversion or remapping of quantity keys and values across a handoff
   * (for example, translating upstream demand totals into downstream flow units).
   * Absent: additive pass-through of every finite quantity key.
   */
  readonly mapQuantities?: (handoff: ServiceHandoff, sourceQuantities: NetworkQuantities) => NetworkQuantities;
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function stringValue(el: BimElement | undefined, key: string): string | null {
  if (!el || !("values" in el) || el.kind === "load_point") return null;
  const values: Readonly<Record<string, unknown>> | undefined = el.values;
  return values ? nonEmptyString(values[key]) : null;
}

function systemKindOfRun(elements: Elements, run: RunSegment | RunFitting): string | null {
  const sys = elements[run.systemId];
  return sys?.kind === "mep_system" ? sys.systemKind : null;
}

function systemKindOfPart(elements: Elements, part: PartInstance, connector?: string): string | null {
  if (connector && part.links?.[connector]) {
    const linked = elements[part.links[connector]!.elementId];
    if (linked?.kind === "run_segment" || linked?.kind === "run_fitting") {
      const k = systemKindOfRun(elements, linked);
      if (k !== null) return k;
    }
  }
  const explicit = nonEmptyString(part.values[HANDOFF_SYSTEM_KEY]) ?? nonEmptyString(part.values["system_kind"]);
  if (explicit !== null) return explicit;
  if (part.links) {
    for (const ref of Object.values(part.links)) {
      const linked = elements[ref.elementId];
      if (linked?.kind === "run_segment" || linked?.kind === "run_fitting") {
        const k = systemKindOfRun(elements, linked);
        if (k !== null) return k;
      }
    }
  }
  return null;
}

function systemKindOfElement(elements: Elements, el: BimElement | undefined, port?: string): string | null {
  if (!el) return null;
  if (el.kind === "run_segment" || el.kind === "run_fitting") return systemKindOfRun(elements, el);
  if (el.kind === "part") return systemKindOfPart(elements, el, port);
  return null;
}

function extractQuantitiesFromRecord(raw: unknown): Record<string, number> {
  const out = quantityRecord();
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === "number" && Number.isFinite(v)) out[k] = v;
  }
  return out;
}

function extractElementQuantities(el: BimElement | undefined): Record<string, number> {
  const out = quantityRecord();
  if (!el) return out;
  if ("values" in el && el.values) {
    for (const [k, v] of Object.entries(el.values)) {
      if (k.startsWith(HANDOFF_QUANTITY_PREFIX) && typeof v === "number" && Number.isFinite(v)) {
        const qKey = k.slice(HANDOFF_QUANTITY_PREFIX.length);
        if (qKey.length > 0) out[qKey] = v;
      }
    }
  }
  if (el.kind === "run_segment" && Number.isFinite(el.flow) && el.flow > 0 && out["flow"] === undefined) {
    out["flow"] = el.flow;
  }
  return out;
}

function extractLinkQuantities(link: ServiceLink, fromEl: BimElement | undefined): NetworkQuantities {
  const out = extractElementQuantities(fromEl);
  const designHandoff = link.design?.["handoff"];
  if (typeof designHandoff === "object" && designHandoff !== null && !Array.isArray(designHandoff)) {
    const rec = designHandoff as Record<string, unknown>;
    const nested = extractQuantitiesFromRecord(rec["quantities"]);
    for (const [k, v] of Object.entries(nested)) out[k] = v;
  }
  return out;
}

function designSystemKind(link: ServiceLink, key: "fromSystemKind" | "toSystemKind"): string | null {
  const designHandoff = link.design?.["handoff"];
  if (typeof designHandoff !== "object" || designHandoff === null || Array.isArray(designHandoff)) return null;
  return nonEmptyString((designHandoff as Record<string, unknown>)[key]);
}

function matchesFilter(kind: string, filter: ReadonlySet<string> | null): boolean {
  return filter === null || filter.has(kind);
}

/**
 * Resolve every cross-service boundary handoff in `elements`:
 * 1. `service_link` records whose source and member belong to distinct `systemKind`s.
 * 2. Boundary parts or run segments carrying `values["handoff.target_id"]` pointing to an
 *    element on a distinct `systemKind`.
 */
export function resolveServiceHandoffs(elements: Elements, opts: ServiceHandoffOptions = {}): ServiceHandoff[] {
  const fromFilter = opts.fromSystemKinds ? new Set(opts.fromSystemKinds) : null;
  const toFilter = opts.toSystemKinds ? new Set(opts.toSystemKinds) : null;
  const hasDirectionFilter = fromFilter !== null || toFilter !== null;
  const handoffs: ServiceHandoff[] = [];
  const seen = new Set<string>();

  const pushUnique = (entry: ServiceHandoff) => {
    const key = `${entry.linkId}|${entry.fromElementId}|${entry.toElementId}`;
    if (seen.has(key)) return;
    seen.add(key);
    handoffs.push(entry);
  };

  for (const link of elementsOfKind(elements, "service_link")) {
    const srcEl = elements[link.source.elementId];
    const srcKind =
      designSystemKind(link, "fromSystemKind") ??
      stringValue(srcEl, HANDOFF_FROM_SYSTEM_KEY) ??
      systemKindOfElement(elements, srcEl, link.source.port);

    for (const member of link.members) {
      const dstEl = elements[member.elementId];
      const dstKind =
        designSystemKind(link, "toSystemKind") ??
        stringValue(dstEl, HANDOFF_TO_SYSTEM_KEY) ??
        systemKindOfElement(elements, dstEl, member.connector);

      if (srcKind === null || dstKind === null || srcKind === dstKind) continue;

      if (matchesFilter(srcKind, fromFilter) && matchesFilter(dstKind, toFilter)) {
        pushUnique({
          linkId: link.id,
          fromElementId: link.source.elementId,
          fromSystemKind: srcKind,
          toElementId: member.elementId,
          toSystemKind: dstKind,
          quantities: extractLinkQuantities(link, srcEl),
        });
      } else if (hasDirectionFilter && matchesFilter(dstKind, fromFilter) && matchesFilter(srcKind, toFilter)) {
        pushUnique({
          linkId: link.id,
          fromElementId: member.elementId,
          fromSystemKind: dstKind,
          toElementId: link.source.elementId,
          toSystemKind: srcKind,
          quantities: extractLinkQuantities(link, dstEl),
        });
      }
    }
  }

  for (const el of elementsOfKind(elements, "part", "run_segment")) {
    const targetId = stringValue(el, HANDOFF_TARGET_ID_KEY);
    if (targetId === null || targetId === el.id) continue;
    const targetEl = elements[targetId];
    if (!targetEl) continue;

    const fromKind =
      stringValue(el, HANDOFF_FROM_SYSTEM_KEY) ??
      systemKindOfElement(elements, el);
    const toKind =
      stringValue(el, HANDOFF_TO_SYSTEM_KEY) ??
      stringValue(targetEl, HANDOFF_TO_SYSTEM_KEY) ??
      systemKindOfElement(elements, targetEl);

    if (fromKind === null || toKind === null || fromKind === toKind) continue;
    if (!matchesFilter(fromKind, fromFilter) || !matchesFilter(toKind, toFilter)) continue;

    pushUnique({
      linkId: `handoff:${el.id}->${targetEl.id}`,
      fromElementId: el.id,
      fromSystemKind: fromKind,
      toElementId: targetEl.id,
      toSystemKind: toKind,
      quantities: extractElementQuantities(el),
    });
  }

  return handoffs;
}

type UpstreamTotals = ReadonlyMap<string, NetworkQuantities> | Readonly<Record<string, NetworkQuantities>>;

// Readonly maps may come from another realm. A record can have an element named "get".
function isTotalsMap(totals: UpstreamTotals): totals is ReadonlyMap<string, NetworkQuantities> {
  return typeof totals.get === "function";
}

/**
 * Propagate upstream totals across cross-service boundary handoffs, aggregating
 * transferred quantities by each downstream `toElementId`.
 *
 * For each handoff, dynamic totals for `fromElementId` in `upstreamTotals` merge over
 * any static `handoff.quantities`, are optionally mapped via `opts.mapQuantities`, and
 * accumulate additively at `toElementId`.
 */
export function transferQuantitiesAcrossHandoffs(
  handoffs: readonly ServiceHandoff[],
  upstreamTotals: UpstreamTotals,
  opts: HandoffTransferOptions = {},
): Map<string, NetworkQuantities> {
  const transferred = new Map<string, Record<string, number>>();

  const isMap = isTotalsMap(upstreamTotals);
  for (const handoff of handoffs) {
    const source = handoff.fromElementId;
    const dynamic = isMap ? upstreamTotals.get(source) : Object.hasOwn(upstreamTotals, source) ? upstreamTotals[source] : undefined;
    const merged = quantityRecord(handoff.quantities);
    if (dynamic) {
      for (const [k, v] of Object.entries(dynamic)) {
        if (Number.isFinite(v)) merged[k] = v;
      }
    }
    const mapped = opts.mapQuantities ? opts.mapQuantities(handoff, merged) : merged;
    let acc = transferred.get(handoff.toElementId);
    if (!acc) {
      acc = quantityRecord();
      transferred.set(handoff.toElementId, acc);
    }
    for (const [k, v] of Object.entries(mapped)) {
      if (Number.isFinite(v)) acc[k] = (acc[k] ?? 0) + v;
    }
  }

  return transferred;
}
