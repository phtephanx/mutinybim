'use client'

import { useEffect, useState } from 'react'
import type { ModelState } from '@permitzip/bim-kernel'
import { mergeProposalChecksAsync, onlyMergeRemovals, MERGE_CHECK_KINDS, type MergeCheckKind, type MergeProposalChecks } from '@permitzip/bim-lint'
import { Badge, Spinner } from '@permitzip/bim-ui'

/**
 * Propose merge › Automated checks: the cheap checks a reviewer wants before
 * reading a branch, like CI on a pull request. The same checks the model
 * tools attach to a proposal (a branch's `proposal` in `branches.list`), run here over the
 * branch head this dialog shows and what the merge preview says changed:
 * clashes around the changed elements, validation issues naming them, and
 * Print Proof on the sheets the branch changed. Branch rules determine
 * whether the merge requires passing checks.
 */

const CHECK_LABEL: Readonly<Record<MergeCheckKind, string>> = {
  clash: 'Clashes',
  validation: 'Validation',
  sheet: 'Print Proof',
}

const SHOWN = 5

export interface MergeChecksPanelProps {
  readonly model: ModelState
  /** What the branch changed (the merge preview's element ids). */
  readonly changedIds: readonly string[]
  readonly removedOpeningHostIds?: readonly string[] | undefined
  readonly projectName?: string
  readonly baseRevision: number
  readonly mainHead: number
}

type Run = { readonly key: string; readonly checks: MergeProposalChecks | null; readonly error?: string }

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`
}

export function MergeChecksPanel({ model, changedIds, removedOpeningHostIds, projectName, baseRevision, mainHead }: MergeChecksPanelProps) {
  const key = JSON.stringify([model.modelId, model.revision, projectName, changedIds, removedOpeningHostIds, baseRevision, mainHead])
  const [run, setRun] = useState<Run | null>(null)

  useEffect(() => {
    // After the dialog paints: the clash check reads the whole branch.
    const controller = new AbortController()
    const check = async () => {
      try {
        const checks = await mergeProposalChecksAsync(model, changedIds, { removedOpeningHostIds, comparison: { baseRevision, mainHead }, ...(projectName !== undefined ? { projectName } : {}) }, controller.signal)
        if (!controller.signal.aborted) setRun({ key, checks })
      } catch (err) {
        if (controller.signal.aborted) return
        console.error('[ProposeMerge] the automated checks failed', err)
        setRun({ key, checks: null, error: err instanceof Error ? err.message : 'The checks did not run.' })
      }
    }
    const timer = setTimeout(() => void check(), 0)
    return () => { clearTimeout(timer); controller.abort() }
    // `key` covers the model's revision and the changed ids.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  const current = run && run.key === key ? run : null
  const checks = current?.checks ?? null
  const onlyRemovals = checks && onlyMergeRemovals(checks)
  return (
    <section aria-label="Automated checks" className="flex flex-col gap-2 rounded-(--mutiny-radius) border border-(--mutiny-border) p-3" data-testid="propose-merge-checks">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold">Automated checks</span>
        {!current ? (
          <span role="status" className="flex items-center gap-1 text-xs text-(--mutiny-muted)">
            <Spinner aria-hidden />
            Checking what this branch changed
          </span>
        ) : checks ? (
          checks.complete && checks.total === 0 && checks.removed === 0 ? (
            <Badge variant="secondary" data-testid="propose-merge-checks-clean">No findings</Badge>
          ) : (
            <>
              {checks.removed > 0 && <Badge variant="outline">Review removals</Badge>}
              {!checks.complete && <Badge variant="outline">Incomplete</Badge>}
              {checks.counts.error > 0 && <Badge variant="destructive">{plural(checks.counts.error, 'error')}</Badge>}
              {checks.counts.warning > 0 && <Badge variant="outline">{plural(checks.counts.warning, 'warning')}</Badge>}
              {checks.counts.info > 0 && <Badge variant="secondary">{plural(checks.counts.info, 'note')}</Badge>}
            </>
          )
        ) : (
          <Badge variant="outline">Didn’t run</Badge>
        )}
      </div>
      {current && !checks ? (
        <p role="status" className="text-sm text-(--mutiny-muted)">{current.error}</p>
      ) : null}
      {checks ? (
        <>
          <p className="text-sm text-(--mutiny-muted)" data-testid="propose-merge-checks-words">{checks.words}</p>
          {!onlyRemovals && (
            <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs" aria-label="Checks">
              {MERGE_CHECK_KINDS.map((kind) => {
                const s = checks.checks[kind]
                const n = s.error + s.warning + s.info
                return (
                  <li key={kind} data-testid={`propose-merge-check-${kind}`}>
                    <span className="font-medium">{CHECK_LABEL[kind]}:</span>{' '}
                    <span className="text-(--mutiny-muted)">
                      {!s.ran ? s.note ?? 'Didn’t run' : n === 0 ? 'none' : plural(n, 'finding')}
                      {s.ran && kind === 'sheet' && checks.sheets.length > 0 ? ` (${checks.sheets.join(', ')})` : ''}
                      {s.ran && s.note ? ` ${s.note}` : ''}
                    </span>
                  </li>
                )
              })}
            </ul>
          )}
          {checks.top.length > 0 ? (
            <ol className="flex flex-col gap-1" aria-label="Top findings">
              {checks.top.slice(0, SHOWN).map((f, i) => (
                <li key={`${f.check}-${f.rule}-${i}`} className="flex min-w-0 items-start gap-2 text-sm [overflow-wrap:anywhere]" data-testid="propose-merge-check-finding">
                  <Badge className="shrink-0" variant={f.severity === 'error' ? 'destructive' : f.severity === 'warning' ? 'outline' : 'secondary'}>{f.severity}</Badge>
                  <span className="min-w-0 flex-1">
                    <span className="font-medium">{CHECK_LABEL[f.check]}{f.sheet ? ` ${f.sheet}` : ''}</span> · {f.message}
                  </span>
                </li>
              ))}
            </ol>
          ) : null}
          {checks.total > Math.min(SHOWN, checks.top.length) ? (
            <p className="text-xs text-(--mutiny-muted)">Showing the {Math.min(SHOWN, checks.top.length)} most severe of {checks.total}. Manage › Coordination lists every clash.</p>
          ) : null}
        </>
      ) : null}
      <p className="text-xs text-(--mutiny-muted)">Checks don’t prevent a proposal. If the target branch requires checks, fix errors and refresh the proposal before merging.</p>
    </section>
  )
}
