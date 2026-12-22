import { canonicalJson } from "../canonical";
import { convert, unitCandidates } from "@permitzip/bim-units";
import { referenceMeasurementStatus, type ReferenceMeasurementStatus } from "../spaces/reference-measurement";
import { elementsOfKind } from "../store";
import type { ModelState } from "../types";
import { takeoffWithContributors } from "./takeoff";

/** Explicit scope only. The model cannot infer what the estimator expected to find. */
export interface HandoffScopeItem {
  readonly label: string;
  readonly modelKey?: string;
  readonly reference?: { readonly underlayId: string; readonly measurementId: string };
  /** Tolerance in the selected model row's unit. Only used when both evidence sources are named. */
  readonly tolerance?: number;
}

type ScopeStatus = "uncovered" | "pending" | "stale" | "unverified" | "covered" | "reconciled" | "different" | "incompatible";

function difference(native: { kind: string; unit: string; value: number }, pdf: { kind: string; unit: "ea" | "m" | "m2"; value: number }): number | undefined {
  if (native.kind !== pdf.kind) return undefined;
  const unit = unitCandidates(native.unit).find((v) => v === native.unit);
  if (!unit) return undefined;
  try {
    const pdfInModelUnit = convert(pdf.value, pdf.unit, unit);
    return pdfInModelUnit - native.value;
  } catch {
    return undefined;
  }
}

/** Frozen quantity evidence for this exact input snapshot. It carries no rates, prices or whole model records. */
export function quantityHandoff(model: ModelState, options: {
  readonly observedDigests?: ReadonlyMap<string, string>;
  readonly scope?: readonly HandoffScopeItem[];
} = {}) {
  const modelQuantities = takeoffWithContributors(model.elements)
    .map((row) => ({
      key: row.key,
      group: row.group.key,
      label: row.group.label,
      size: row.sizeGroup,
      stageId: row.stageId,
      typeId: row.typeId,
      ...(row.systemId ? { systemId: row.systemId } : {}),
      ...(row.systemKind ? { systemKind: row.systemKind } : {}),
      measure: row.measure.key,
      kind: row.measure.kind,
      unit: row.measure.unit,
      value: row.value,
      contributors: row.contributors,
    }));
  const pdfMeasurements = elementsOfKind(model.elements, "drawing_underlay")
    .flatMap((u) => (u.referenceMeasurements ?? []).map((r) => ({
      underlayId: u.id as string,
      id: r.id,
      label: r.label,
      source: { provider: r.source.provider, ref: r.source.ref, page: r.source.page, name: r.source.name, digest: r.source.sourceDigest },
      calibration: {
        sourceOrigin: r.calibration.sourceOrigin, modelOrigin: r.calibration.modelOrigin,
        mmPerUnit: r.calibration.mmPerUnit, rotationDeg: r.calibration.rotationDeg, method: r.calibration.method,
      },
      pageSize: r.pageSize,
      points: r.points,
      kind: r.kind,
      value: r.quantity.value,
      unit: r.kind === "count" ? "ea" as const : r.kind === "length" ? "m" as const : "m2" as const,
      status: referenceMeasurementStatus(u, r, options.observedDigests?.get(u.id)),
      ...(r.reviewNote ? { reviewNote: r.reviewNote } : {}),
    })))
    .sort((a, b) => a.underlayId.localeCompare(b.underlayId) || a.id.localeCompare(b.id));
  const nativeByKey = new Map(modelQuantities.map((row) => [row.key, row]));
  const referenceByUnderlay = new Map<string, Map<string, typeof pdfMeasurements[number]>>();
  for (const row of pdfMeasurements) {
    const entries = referenceByUnderlay.get(row.underlayId) ?? new Map<string, typeof pdfMeasurements[number]>();
    entries.set(row.id, row);
    referenceByUnderlay.set(row.underlayId, entries);
  }
  const scope = (options.scope ?? []).map((item) => {
    const native = item.modelKey === undefined ? undefined : nativeByKey.get(item.modelKey);
    const pdf = item.reference && referenceByUnderlay.get(item.reference.underlayId)?.get(item.reference.measurementId);
    let status: ScopeStatus;
    let variance: number | undefined;
    if ((!item.modelKey && !item.reference) || (item.modelKey && (!native || native.value <= 0)) ||
        (item.reference && (!pdf || pdf.status === "omitted"))) status = "uncovered";
    else if (pdf && pdf.status !== "accepted" && pdf.status !== "omitted") status = pdf.status;
    else if (native && pdf) {
      variance = difference(native, pdf);
      const tolerance = item.tolerance !== undefined && Number.isFinite(item.tolerance) && item.tolerance >= 0 ? item.tolerance : 0;
      status = variance === undefined ? "incompatible" : Math.abs(variance) <= Math.max(tolerance, Math.abs(native.value) * 1e-12) ? "reconciled" : "different";
    } else status = "covered";
    return {
      label: item.label,
      ...(item.modelKey ? { modelKey: item.modelKey } : {}),
      ...(item.reference ? { reference: { underlayId: item.reference.underlayId, measurementId: item.reference.measurementId } } : {}),
      ...(variance === undefined ? {} : { variance, unit: native?.unit, tolerance: item.tolerance !== undefined && Number.isFinite(item.tolerance) && item.tolerance >= 0 ? item.tolerance : 0 }),
      status,
    };
  });
  const referenceCounts: Record<ReferenceMeasurementStatus, number> = { pending: 0, accepted: 0, omitted: 0, stale: 0, unverified: 0 };
  for (const row of pdfMeasurements) referenceCounts[row.status]++;
  return {
    schema: "mutiny.quantity-handoff/1" as const,
    capture: { modelId: model.modelId, revision: model.revision, kind: "working-snapshot" as const },
    scopeDeclared: scope.length > 0,
    scope,
    referenceCounts,
    modelQuantities,
    pdfMeasurements,
  };
}

/** Serialize now. Later model edits never change these bytes. */
export function freezeQuantityHandoff(handoff: ReturnType<typeof quantityHandoff>): string {
  return canonicalJson(handoff) + "\n";
}
