'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { TriangleAlert } from 'lucide-react'
import { codeChangeNotices, codeLabel, codeOfRecordChanges, codesOfRecord, currentCodesFor, type CodeOfRecord, type CodeOfRecordChange, type ModelState } from '@permitzip/bim-kernel'
import type { EditorDataHost } from '@permitzip/bim-editor-host'
import { Alert, AlertDescription, AlertTitle } from '../../ui/alert'
import { Spinner } from '../../ui/spinner'
import type { ModelSignoffsResponse } from '../../contracts/bim/code-change/api'
import { fetchModelSignoffsFrom } from '../../contracts/bim/code-change/client'
import { approvalComparisonLimits, approvalsAffectedByCodeChange, codesAfterSaving } from '../../contracts/bim/code-change/notify'

/** How long the entry must sit still before the impact is worked out and announced, so typing isn't read out key by key. */
const SETTLE_MS = 500
/** Signers named before "and 3 more". */
const NAMES_SHOWN = 3

export type ApprovalsLog =
  /** Where the editor runs, no sign-off log is kept: the impact is unknown, never zero. */
  | { readonly state: 'not_kept' }
  | { readonly state: 'loading' }
  | { readonly state: 'failed'; readonly message: string }
  | { readonly state: 'ready'; readonly log: ModelSignoffsResponse }

/** The model's sign-off log, read once when the dialog opens and dropped when it closes. */
export function useApprovalsLog(port: EditorDataHost['codeChange'], projectId: string, modelId: string): ApprovalsLog {
  // A completed request is usable only by the host, project and model that
  // initiated it. Hiding data in an effect would leave a stale render first.
  const scope = useMemo(() => ({ port, projectId, modelId }), [port, projectId, modelId])
  const [result, setResult] = useState<{ readonly scope: typeof scope; readonly value: ApprovalsLog } | null>(null)
  useEffect(() => {
    if (!port) return
    const ctrl = new AbortController()
    fetchModelSignoffsFrom(port, projectId, modelId, ctrl.signal)
      .then((next) => {
        if (!ctrl.signal.aborted) setResult({ scope, value: { state: 'ready', log: next } })
      })
      .catch((err: unknown) => {
        if (ctrl.signal.aborted) return
        console.error('[CodeChangeImpact] loading the approvals failed', { projectId, modelId, err })
        setResult({ scope, value: { state: 'failed', message: err instanceof Error ? err.message : '' } })
      })
    return () => ctrl.abort()
  }, [port, projectId, modelId, scope])
  if (!port) return { state: 'not_kept' }
  return result?.scope === scope ? result.value : { state: 'loading' }
}

function savingWords(change: CodeOfRecordChange, code: CodeOfRecord): string {
  const to = codeLabel(code)
  const from = change.from ? codeLabel(change.from) : null
  return from && from !== to ? `Saving ${to} in place of ${from}` : `Saving ${to}`
}

/** "Signed by Ana Ruiz, Ben Cole, Cam Diaz and 3 more." Each signer once; one with no name in the log is only counted. */
export function signedByWords(signers: ReadonlyArray<{ readonly signerName?: string }>): string {
  const names = signers.flatMap((s) => (s.signerName?.trim() ? [s.signerName.trim()] : [])).sort((a, b) => a.localeCompare(b))
  const shown = names.slice(0, NAMES_SHOWN)
  const more = signers.length - shown.length
  if (shown.length === 0) return `Signed by ${more} ${more === 1 ? 'person' : 'people'}.`
  if (more > 0) return `Signed by ${shown.join(', ')} and ${more} more.`
  const last = shown[shown.length - 1]
  return `Signed by ${shown.length > 1 ? `${shown.slice(0, -1).join(', ')} and ${last}` : last}.`
}

type Impact = { readonly kind: 'loading' } | { readonly kind: 'note'; readonly words: string } | { readonly kind: 'affected'; readonly title: string; readonly signers: string }

/** What saving `code` would do to the approvals; null when it changes no code of record. */
function impactOf(model: ModelState, code: CodeOfRecord, approvals: ApprovalsLog): Impact | null {
  const before = codesOfRecord(model.elements)
  const after = codesAfterSaving(before, code)
  const change = codeOfRecordChanges(before, after)[0]
  if (!change) return null
  if (approvals.state === 'not_kept') return { kind: 'note', words: 'Which approvals this affects can’t be shown, because no record is kept here of which code each approval was checked against.' }
  if (approvals.state === 'loading') return { kind: 'loading' }
  if (approvals.state === 'failed') return { kind: 'note', words: ['Couldn’t check which approvals this affects.', approvals.message, 'You can still save; the approvals are checked again then.'].filter(Boolean).join(' ') }
  const affected = approvalsAffectedByCodeChange({ before, after, log: approvals.log, current: { ...currentCodesFor(model), codesOfRecord: after } })
  const older = affected.flatMap((a) => a.carry.older)
  const count = older.length
  const saving = savingWords(change, code)
  // Existing notices compare the edited code. Reopened models read the
  // records in discipline order, so don't predict a pin's standing on a tie.
  if (approvalComparisonLimits(before, after).ambiguous) {
    if (!count) return { kind: 'note', words: `${saving} would flag no approvals for notification.` }
    const signers = codeChangeNotices({ older, rechecked: count })
    return { kind: 'affected', title: `${saving} would flag ${count} approval${count === 1 ? '' : 's'} for notification.`, signers: signedByWords(signers) }
  }
  if (count === 0) {
    return { kind: 'note', words: `${saving} won’t mark any approvals “checked against an older rule”.` }
  }
  const signers = codeChangeNotices({ older, rechecked: count })
  return { kind: 'affected', title: `${saving} means ${count} approval${count === 1 ? '' : 's'} will read “checked against an older rule”.`, signers: signedByWords(signers) }
}

/**
 * Codes of Record, above Save: which approvals the entered code would leave
 * "checked against an older rule", and whose. It reads the same calculation
 * the notices use and posts nothing. Whatever it shows, saving stays allowed.
 */
export function CodeChangeImpact({ entered, model, approvals }: { readonly entered: CodeOfRecord | null; readonly model: ModelState; readonly approvals: ApprovalsLog }) {
  const latest = useRef(entered)
  const [settled, setSettled] = useState<CodeOfRecord | null>(null)
  // `entered` is a new object on every render, so the wait restarts on what it says, not on which object it is.
  const enteredKey = entered ? JSON.stringify(entered) : null
  useEffect(() => {
    latest.current = entered
  })
  useEffect(() => {
    const timer = setTimeout(() => setSettled(latest.current), enteredKey === null ? 0 : SETTLE_MS)
    return () => clearTimeout(timer)
  }, [enteredKey])
  const impact = useMemo(() => (settled ? impactOf(model, settled, approvals) : null), [model, settled, approvals])
  // Clear stale counts and names on the first keystroke. The comparison
  // limits are cheap and must appear even if Save is pressed before settling.
  const shown = entered && enteredKey === JSON.stringify(settled) ? impact : null
  const before = useMemo(() => codesOfRecord(model.elements), [model.elements])
  const limits = entered ? approvalComparisonLimits(before, codesAfterSaving(before, entered)).message : ''
  // The status region stays mounted while empty, so a screen reader announces what appears in it.
  return (
    <div role="status" className={shown || limits ? 'basis-full' : 'sr-only'} data-testid="codes-impact">
      {shown?.kind === 'loading' ? (
        <p className="inline-flex items-center gap-1 text-xs text-muted-foreground">
          <Spinner aria-hidden />
          Checking which approvals this affects…
        </p>
      ) : shown?.kind === 'note' ? (
        <p className="text-xs text-muted-foreground">{shown.words}</p>
      ) : shown?.kind === 'affected' ? (
        // The region around it announces politely; the alert's own role would interrupt.
        <Alert role={undefined}>
          <TriangleAlert aria-hidden className="text-warning-700" />
          <AlertTitle>{shown.title}</AlertTitle>
          <AlertDescription>{shown.signers}</AlertDescription>
        </Alert>
      ) : null}
      {limits ? <p className="text-xs text-warning-700">{shown ? ' ' : ''}{limits}</p> : null}
    </div>
  )
}
