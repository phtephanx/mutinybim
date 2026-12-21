import {
  codeLabel,
  codeOfRecordOf,
  elementsOfKind,
  isDeterminationRecord,
  type BimElement,
  type CodeOfRecord,
  type DeterminationElement,
} from "@permitzip/bim-kernel"

export const STRUCTURAL_CODE_FAMILIES = [
  { id: "ibc", label: "IBC", instrument: "IBC", discipline: "structural" },
  { id: "asce7", label: "ASCE 7", instrument: "ASCE 7", discipline: "structural.asce7" },
  { id: "aisc360", label: "AISC 360", instrument: "AISC 360", discipline: "structural.aisc360" },
  { id: "aci318", label: "ACI 318", instrument: "ACI 318", discipline: "structural.aci318" },
] as const

export type StructuralCodeFamily = (typeof STRUCTURAL_CODE_FAMILIES)[number]["id"]
export type StructuralCodeConfirmation = "confirmed" | "unconfirmed"

export interface StructuralCodeRecord {
  readonly family: StructuralCodeFamily
  readonly code: CodeOfRecord
  readonly confirmation: StructuralCodeConfirmation
  readonly sourceReference?: string
  readonly determinationId: string
  readonly decidedAt?: string
  readonly version: number
}

export interface StructuralCodeRecordState {
  readonly family: StructuralCodeFamily
  readonly label: string
  readonly confirmed?: StructuralCodeRecord
  /** The latest draft, only when it was recorded after the confirmed edition. */
  readonly pending?: StructuralCodeRecord
  /** What the form should edit: a newer draft, else the latest confirmed edition. */
  readonly current?: StructuralCodeRecord
}

const STRUCTURAL_BY_DISCIPLINE = new Map<string, StructuralCodeFamily>(
  STRUCTURAL_CODE_FAMILIES.map((family) => [family.discipline, family.id]),
)

function inputText(determination: DeterminationElement, key: string): string | undefined {
  const value = determination.determination.inputs.find((input) => input.key === key)?.value
  return typeof value === "string" && value.trim() ? value.trim() : undefined
}

function recordOf(element: BimElement): StructuralCodeRecord | null {
  if (!isDeterminationRecord(element)) return null
  const body = element.determination
  if (body.subject.kind !== "model" || (body.status !== "recorded" && body.status !== "draft")) return null
  const family = STRUCTURAL_BY_DISCIPLINE.get(body.key.slice("code_of_record.".length))
  if (!body.key.startsWith("code_of_record.") || !family) return null
  const code = codeOfRecordOf(element)
  if (!code) return null
  const sourceReference = inputText(element, "source_reference")
  return {
    family,
    code,
    confirmation: body.status === "recorded" ? "confirmed" : "unconfirmed",
    ...(sourceReference ? { sourceReference } : {}),
    determinationId: element.id,
    ...(body.decidedAt ? { decidedAt: body.decidedAt } : {}),
    version: element.version,
  }
}

function timeOf(record: StructuralCodeRecord): number {
  const parsed = record.decidedAt ? Date.parse(record.decidedAt) : Number.NaN
  return Number.isFinite(parsed) ? parsed : 0
}

function newer(a: StructuralCodeRecord, b: StructuralCodeRecord): boolean {
  const timeDelta = timeOf(a) - timeOf(b)
  if (timeDelta !== 0) return timeDelta > 0
  if (a.version !== b.version) return a.version > b.version
  return a.determinationId > b.determinationId
}

function latest(records: readonly StructuralCodeRecord[]): StructuralCodeRecord | undefined {
  return records.reduce<StructuralCodeRecord | undefined>((best, record) => (!best || newer(record, best) ? record : best), undefined)
}

/** Reads each structural code slot from the existing model determination records. */
export function structuralCodeRecordStates(elements: Readonly<Record<string, BimElement>>): StructuralCodeRecordState[] {
  const records = elementsOfKind(elements, "determination").flatMap((element) => {
    const record = recordOf(element)
    return record ? [record] : []
  })
  return STRUCTURAL_CODE_FAMILIES.map((family) => {
    const forFamily = records.filter((record) => record.family === family.id)
    const confirmed = latest(forFamily.filter((record) => record.confirmation === "confirmed"))
    const draft = latest(forFamily.filter((record) => record.confirmation === "unconfirmed"))
    const pending = draft && (!confirmed || newer(draft, confirmed)) ? draft : undefined
    return {
      family: family.id,
      label: family.label,
      ...(confirmed ? { confirmed } : {}),
      ...(pending ? { pending } : {}),
      ...((pending ?? confirmed) ? { current: pending ?? confirmed } : {}),
    }
  })
}

/** Plain words for the Codes table, showing confirmed records and newer unconfirmed drafts separately. */
export function structuralCodeSummary(states: readonly StructuralCodeRecordState[]): string {
  return states.map((state) => {
    if (state.pending) {
      const confirmed = state.confirmed ? `; recorded ${codeLabel(state.confirmed.code)}` : "";
      return `${state.label}: draft ${codeLabel(state.pending.code)} (unconfirmed${confirmed})`
    }
    if (state.confirmed) return `${state.label}: ${codeLabel(state.confirmed.code)} (confirmed)`
    return `${state.label}: unresolved`
  }).join(" · ")
}
