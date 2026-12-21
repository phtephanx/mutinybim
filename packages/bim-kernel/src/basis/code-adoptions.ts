import { elementsOfKind } from "../store";
import type { ModelState } from "../types";

/** One active `code_of_record.<domain>` determination read from the model. */
export interface ActiveCodeAdoption {
  readonly domain: string;
  readonly codeName: string;
  readonly edition: string;
  /** The model code the decision names in its `instrument` input ("CSA C22.1"), when it has one. */
  readonly instrument?: string;
  readonly status: "confirmed";
}

/** Active model-level `jurisdiction` and `code_of_record.<domain>` determinations (ignoring superseded/rejected records). */
export interface ModelCodeAdoptionRecords {
  readonly jurisdiction: string | null;
  readonly byDomain: Readonly<Record<string, ActiveCodeAdoption>>;
}

const CODE_OF_RECORD_PREFIX = "code_of_record.";

/**
 * Reads active model-level `jurisdiction` and `code_of_record.<domain>`
 * determinations (skipping superseded and rejected records). Uses `edition`
 * when present, falling back to `value` when an adoption stores its edition
 * string in `value`. Callers may supply per-domain default code names for
 * records that omit `value`.
 */
export function readActiveCodeAdoptions(
  model: Pick<ModelState, "elements">,
  defaultCodeName?: Readonly<Record<string, string>>,
): ModelCodeAdoptionRecords {
  let jurisdiction: string | null = null;
  const byDomain: Record<string, ActiveCodeAdoption> = {};

  for (const el of elementsOfKind(model.elements, "determination")) {
    const det = el.determination;
    if (!det || det.status === "superseded" || det.status === "rejected") continue;
    if (typeof det.key !== "string") continue;

    if (det.key === "jurisdiction") {
      if (!jurisdiction && typeof det.value === "string" && det.value.trim()) {
        jurisdiction = det.value.trim();
      }
      continue;
    }

    if (!det.key.startsWith(CODE_OF_RECORD_PREFIX)) continue;
    const domain = det.key.slice(CODE_OF_RECORD_PREFIX.length);
    if (!domain || byDomain[domain]) continue;

    const valueText = typeof det.value === "string" ? det.value.trim() : "";
    const editionText = (typeof det.edition === "string" ? det.edition.trim() : "") || valueText;
    if (!editionText) continue;

    const instrument = det.inputs?.find((i) => i.key === "instrument")?.value;
    byDomain[domain] = {
      domain,
      codeName: valueText || defaultCodeName?.[domain] || domain.toUpperCase(),
      edition: editionText,
      ...(typeof instrument === "string" && instrument.trim() ? { instrument: instrument.trim() } : {}),
      status: "confirmed",
    };
  }

  return { jurisdiction, byDomain };
}

/**
 * A project-wide code check needs one recorded project code. Local
 * decisions and drafts cannot establish a model-wide basis. Competing records
 * require resolution in the Code Study regardless of their iteration order.
 * Leave the edition empty when only the title was supplied. Each code family
 * decides whether that title is sufficient.
 */
export function recordedModelCode(model: Pick<ModelState, "elements">, domain: string): { readonly code: string; readonly edition: string } | null {
  const key = CODE_OF_RECORD_PREFIX + domain;
  let basis: { code: string; edition: string } | null = null;
  for (const { determination: det } of elementsOfKind(model.elements, "determination")) {
    if (det?.key !== key || det.status !== "recorded" || det.subject?.kind !== "model") continue;
    if (basis || typeof det.value !== "string" || !det.value.trim()) return null;
    basis = { code: det.value.trim(), edition: typeof det.edition === "string" ? det.edition.trim() : "" };
  }
  return basis;
}
