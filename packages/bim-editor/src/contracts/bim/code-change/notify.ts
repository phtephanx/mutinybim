import {
  CheckingContextIndex,
  codeChangeCarry,
  codeChangeKey,
  codeLabel,
  codeOfRecordChanges,
  readCheckingContext,
  type CarryResult,
  type CodeOfRecord,
  type CodeOfRecordChange,
  type CurrentCodes,
} from "@permitzip/bim-kernel"
import type { ModelSignoffsResponse } from "./api"
import type { EditorDataHost } from "@permitzip/bim-editor-host"
import { postCodeChangeFrom } from "./client"

/** One change of the project's codes of record, read against the approvals signed on the model. */
export interface CodeChangeReadInput {
  readonly before: readonly CodeOfRecord[]
  readonly after: readonly CodeOfRecord[]
  readonly log: ModelSignoffsResponse
  /** What the project uses once `after` is in force. */
  readonly current: CurrentCodes
}

/** The project's codes once `code` is saved: it replaces its own discipline's code and no other. */
export function codesAfterSaving(before: readonly CodeOfRecord[], code: CodeOfRecord): CodeOfRecord[] {
  return [...before.filter((c) => c.discipline !== code.discipline), code]
}

/** Legacy rule pins identify the instrument, without a discipline. Keep the
 * same notification recipients as the host and disclose where that comparison
 * is incomplete. Never infer a new signer's scope from a matching year. */
export function approvalComparisonLimits(before: readonly CodeOfRecord[], after: readonly CodeOfRecord[]): { message: string; ambiguous: boolean } {
  let ambiguous = false
  const limits = new Set<string>()
  for (const { from, to } of codeOfRecordChanges(before, after)) {
    if (!to) continue
    const name = to.instrument.toLowerCase()
    if (from && from.instrument.toLowerCase() !== name) {
      limits.add(`Approvals checked against ${from.instrument} rules aren’t compared with ${to.instrument}. Review those approvals separately.`)
    }
    const conflicts = after.filter((c) => c.discipline !== to.discipline && c.instrument.toLowerCase() === name &&
      // Compare the records on the same key with the kernel’s full equality, including the adopting authority.
      codeOfRecordChanges([to], [{ ...c, discipline: to.discipline, instrument: to.instrument }]).length > 0)
    if (conflicts.length) {
      ambiguous = true
      const entries = [to, ...conflicts].map((c) => `${c.discipline.replace(/_/g, ' ')} (${codeLabel(c)})`)
      limits.add(`Different records for ${entries.join(' and ')}. Approval checks match ${to.instrument} by name only. Review each discipline separately.`)
    }
  }
  return { message: [...limits].join(' '), ambiguous }
}

/**
 * For each discipline that moved, the approvals that read "checked against an
 * older rule" under `after`. Pure: it posts nothing. The notice after a save
 * and the preview before it both read this, so they can't disagree.
 */
export function approvalsAffectedByCodeChange(input: CodeChangeReadInput): Array<{ readonly change: CodeOfRecordChange; readonly carry: CarryResult }> {
  const changes = codeOfRecordChanges(input.before, input.after)
  if (changes.length === 0) return []
  const index = new CheckingContextIndex(input.log.records.map((r) => ({ id: r.id, signer: r.actorUserId, signerName: r.actorName, context: readCheckingContext(r.payload) })))
  return changes.map((change) => ({ change, carry: codeChangeCarry(index, { instruments: [change.instrument] }, input.current) }))
}

export interface CodeChangeTold {
  readonly change: CodeOfRecordChange
  /** Approvals now reading "checked against an older rule". */
  readonly olderApprovals: number
  /** Notices written (0 when every signer already heard about this change, or on an undo). */
  readonly written: number
}

/**
 * After the project's code of record is saved in the model: for each
 * discipline that moved, find the approvals relying on it (the kernel's carry
 * re-checks only those, and honours "carried forward unchanged") and tell
 * their signers once. Nothing else is ever a code change: a state's adoption
 * table moving rings no bell.
 */
export async function tellSignersOfCodeChangeFrom(port: EditorDataHost["codeChange"], input: CodeChangeReadInput & {
  readonly projectId: string
  readonly modelId: string
}): Promise<CodeChangeTold[]> {
  const out: CodeChangeTold[] = []
  for (const { change, carry } of approvalsAffectedByCodeChange(input)) {
    const recordIds = carry.older.map((o) => o.record.id)
    const { written } = await postCodeChangeFrom(port, input.projectId, {
      modelId: input.modelId,
      discipline: change.discipline,
      instrument: change.instrument,
      from: change.from ? { ...change.from } : null,
      to: change.to ? { ...change.to } : null,
      changeKey: codeChangeKey(input.modelId, change),
      recordIds,
    })
    out.push({ change, olderApprovals: recordIds.length, written })
  }
  return out
}
