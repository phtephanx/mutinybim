/** Structural edition identities, not a claim that design provisions are implemented.
 * Code of Record stores these values independently; a calculation must explicitly
 * declare verified support for the exact family + edition + rule it uses.
 */
export const STRUCTURAL_CODE_EDITIONS = {
  ibc: ["2018", "2021", "2024"],
  asce7: ["2016", "2022"],
  aisc360: ["2016", "2022"],
  aci318: ["2014", "2019", "2025"],
} as const;

export type StructuralCodeFamily = keyof typeof STRUCTURAL_CODE_EDITIONS;

export const STRUCTURAL_CODE_IDENTITIES: Readonly<Record<StructuralCodeFamily, { readonly instrument: string; readonly discipline: string; readonly label: string }>> = {
  ibc: { instrument: "IBC", discipline: "structural", label: "IBC" },
  asce7: { instrument: "ASCE 7", discipline: "structural.asce7", label: "ASCE/SEI 7" },
  aisc360: { instrument: "AISC 360", discipline: "structural.aisc360", label: "AISC 360" },
  aci318: { instrument: "ACI 318", discipline: "structural.aci318", label: "ACI 318" },
};

export type StructuralEditionResolution =
  | { readonly ok: true; readonly family: StructuralCodeFamily; readonly edition: string; readonly instrument: string; readonly source: string }
  | { readonly ok: false; readonly reason: string };

/** A confirmed project record is required. No IBC-to-ASCE/AISC/ACI inference. */
export function resolveStructuralEdition(
  family: StructuralCodeFamily,
  record: { readonly instrument: string; readonly edition: string; readonly confirmed: boolean; readonly sourceReference?: string } | null,
): StructuralEditionResolution {
  const identity = STRUCTURAL_CODE_IDENTITIES[family];
  if (!record || !record.confirmed) return { ok: false, reason: `${identity.label} has no confirmed Code of Record. Confirm its edition and source before applying edition-specific rules.` };
  if (record.instrument !== identity.instrument) return { ok: false, reason: `Expected ${identity.instrument}, received ${record.instrument}. Review the project's Code of Record.` };
  const supported: readonly string[] = STRUCTURAL_CODE_EDITIONS[family];
  if (!supported.includes(record.edition)) return { ok: false, reason: `${identity.label} ${record.edition} is not in this release's edition catalogue (${supported.join(", ")}). No fallback edition was applied.` };
  if (!record.sourceReference?.trim()) return { ok: false, reason: `${identity.label} ${record.edition} has no source reference. Record its adoption basis first.` };
  return { ok: true, family, edition: record.edition, instrument: identity.instrument, source: record.sourceReference.trim() };
}

/** Rule availability is independent of whether an edition can be recorded.
 * Until a provision has a separately reviewed implementation, fail closed.
 */
export function requireStructuralRule(
  resolved: StructuralEditionResolution,
  rule: string,
  implemented: readonly { readonly family: StructuralCodeFamily; readonly edition: string; readonly rule: string }[] = [],
): { readonly ok: true } | { readonly ok: false; readonly reason: string } {
  if (!resolved.ok) return resolved;
  if (implemented.some((item) => item.family === resolved.family && item.edition === resolved.edition && item.rule === rule)) return { ok: true };
  return { ok: false, reason: `${STRUCTURAL_CODE_IDENTITIES[resolved.family].label} ${resolved.edition}: ${rule} has no verified calculation implementation. The selected edition is recorded, not automatically calculated.` };
}
