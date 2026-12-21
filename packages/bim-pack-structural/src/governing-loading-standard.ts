import { elementsOfKind, readRecordedCode, type ModelState } from "@permitzip/bim-kernel";

/** The ASCE 7 slot defined by the Structural Code of Record workflow (#77). */
export const STRUCTURAL_LOADING_STANDARD_DOMAIN = "structural.asce7";
export const STRUCTURAL_LOADING_STANDARD_KEY = `code_of_record.${STRUCTURAL_LOADING_STANDARD_DOMAIN}`;

export interface StructuralLoadingStandardRead {
  readonly status: "recorded" | "unconfigured" | "unresolved";
  readonly determinationKey: typeof STRUCTURAL_LOADING_STANDARD_KEY;
  readonly instrument: string | null;
  readonly edition: string | null;
  readonly sourceReference: string | null;
  readonly adoptedAs: string | null;
  readonly hasUnconfirmedDraft: boolean;
  readonly message: string;
}

const empty = (
  status: StructuralLoadingStandardRead["status"],
  message: string,
  hasUnconfirmedDraft: boolean,
): StructuralLoadingStandardRead => ({
  status,
  determinationKey: STRUCTURAL_LOADING_STANDARD_KEY,
  instrument: null,
  edition: null,
  sourceReference: null,
  adoptedAs: null,
  hasUnconfirmedDraft,
  message,
});

/**
 * Reads only the existing model Code of Record slot for ASCE 7. It never
 * derives an edition from IBC, jurisdiction, a draft, or a load-criteria row.
 * Model Settings → Codes owns the selection and adoption evidence.
 */
export function structuralLoadingStandardOfRecord(model: Pick<ModelState, "elements">): StructuralLoadingStandardRead {
  const records = elementsOfKind(model.elements, "determination").filter((element) =>
    element.determination?.key === STRUCTURAL_LOADING_STANDARD_KEY &&
    element.determination.subject?.kind === "model",
  );
  const recorded = records.filter((element) => element.determination.status === "recorded");
  const draft = records.some((element) => element.determination.status === "draft");
  if (recorded.length === 0) {
    return empty(
      "unconfigured",
      draft
        ? "An ASCE 7 Code of Record draft exists, but it is not confirmed. No governing loading edition is configured."
        : "No ASCE 7 Structural Code of Record is configured. No edition is inferred.",
      draft,
    );
  }
  const unresolved = (message: string) => empty("unresolved", message, draft);
  if (recorded.length !== 1) return unresolved("Multiple recorded ASCE 7 determinations exist; resolve the Code of Record before relying on it.");

  const record = recorded[0];
  const code = readRecordedCode(model.elements, STRUCTURAL_LOADING_STANDARD_DOMAIN);
  if (!record || !code?.code) return unresolved("The recorded ASCE 7 determination is incomplete or ambiguous.");

  const instrument = code.code.instrument.trim();
  const normalizedInstrument = instrument.toUpperCase().replace(/\s+/g, " ");
  if (normalizedInstrument !== "ASCE 7" && normalizedInstrument !== "ASCE/SEI 7") {
    return unresolved(`The Structural ASCE 7 slot contains the unexpected instrument “${instrument}”.`);
  }
  const edition = code.code.edition.trim();
  if (!edition) return unresolved("The recorded ASCE 7 determination has no edition.");

  const sourceReferences = (record.determination.inputs ?? [])
    .filter((input) => input.key === "source_reference")
    .map((input) => typeof input.value === "string" ? input.value.trim() : "");
  if (sourceReferences.length > 1) return unresolved("The recorded ASCE 7 determination has multiple source references.");
  const sourceReference = sourceReferences[0] || null;

  return {
    status: "recorded",
    determinationKey: STRUCTURAL_LOADING_STANDARD_KEY,
    instrument,
    edition,
    sourceReference,
    adoptedAs: code.code.adoptedAs ?? null,
    hasUnconfirmedDraft: draft,
    message: `The project's recorded loading standard is ${instrument}, edition ${edition}. This record identifies the project basis; it does not select load combinations or apply loads.`,
  };
}
