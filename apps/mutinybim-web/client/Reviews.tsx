import { useCallback, useEffect, useRef, useState } from 'react'
import type { PublishedModelReview } from '@permitzip/bim-editor/editor/proposals/published-comparison'
import type { EditorRouter } from '@permitzip/bim-editor-host'
import { BRANCH_PARAM, branchIdFromHref } from '@permitzip/bim-editor/contracts/building-model/branch-href'
import { Badge, Button, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, Spinner } from '@permitzip/bim-ui'
import { usePublicationReview, type PublicationAccess, type PublicationComparison } from './PublishReview'
import { SharedSheet, type AlternativeAccess } from './SharedSheet'
import { watchReview } from '../src/review-watch'
import { parseReviewListRequest, type ReviewListRequest, parseModelReviews, parseReviewContext, parseReviewDetail, type ReviewDetail, type ReviewDetailRequest, type ModelReview, type ReviewContext, type ReviewSelection as Selection } from '../src/model-reviews'

export type ActiveCopy = { readonly branchId: string; readonly name: string } | null

export interface ReviewComparisonSession { readonly review: PublishedModelReview; readonly close: () => void; readonly details: () => void; readonly detailsLabel?: string }

interface Props {
  readonly onComparison?: (session: ReviewComparisonSession | null) => void
  readonly activeCopy?: ActiveCopy
  readonly router: EditorRouter
  readonly modelId: string
  readonly modelName: string
  readonly userId: string
  readonly onOpen: () => void
}

/** Follow the same location as BuildingModelSurface, including in-place switches and Back. */
export function Reviews({ router, modelId, activeCopy, ...props }: Props) {
  const { pathname, search } = router.useLocation()
  const model = encodeURIComponent(modelId)
  if (pathname !== `/m/${model}` && pathname !== `/m/${model}/`) return null
  const branch = branchIdFromHref(`?${search}`)
  const values = new URLSearchParams(search).getAll(BRANCH_PARAM)
  // An ambiguous or malformed copy selection must never fall back to Main's reviews.
  if (values.length && (values.length !== 1 || !branch)) return null
  const url = `/api/hosted/models/${model}/reviews${branch ? `?branch=${encodeURIComponent(branch)}` : ''}`
  return <ReviewDialog key={JSON.stringify([props.userId, url])} {...props} modelId={modelId} branchId={branch} url={url} copy={copyLabel(branch, activeCopy)} />
}

// The address selects a copy. Only the connected editor can supply its display name.
function copyLabel(branch: string | null, active?: ActiveCopy) {
  if (branch === null) return 'Main'
  const name = active?.branchId === branch ? active.name.trim() : ''
  const label = name.normalize('NFKC').replace(/\p{Default_Ignorable_Code_Point}/gu, '').trim().toLowerCase()
  if (!label || label === 'main' || label === branch.toLowerCase() || /[\p{Cc}\p{Cf}]/u.test(name) ||
      /[a-f0-9]{8}(?:-?[a-f0-9]{4}){3}-?[a-f0-9]{12}|^[a-f0-9]{8,}$|^[a-z0-9_-]{43}$/.test(label)) return 'Current copy'
  return 'Copy · ' + name
}

type Action = Selection | ReviewDetailRequest | ReviewListRequest

type Result = { readonly publication?: PublicationAccess; readonly context?: ReviewContext; readonly watch?: boolean; readonly pendingList?: ReviewListRequest } & (
  { readonly reviews: readonly ModelReview[]; readonly detail?: ReviewDetail; readonly access?: AlternativeAccess } | { readonly error: string }
)

function requestReview(url: string, userId: string, signal: AbortSignal, action?: Action, watch = false) {
  const endpoint = new URL(url, window.location.origin)
  if (action && 'revision' in action) endpoint.pathname += watch ? '/watch' : 'listKey' in action ? '/list' : '/detail'
  return fetch(endpoint.pathname + endpoint.search, {
    credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal,
    headers: {
      Accept: watch ? 'application/octet-stream' : 'application/json', 'X-Review-User': userId,
      ...(action && { 'Content-Type': 'application/json' }),
    },
    ...(action && { method: 'POST', body: JSON.stringify(action) }),
  })
}

async function loadReviews(url: string, userId: string, signal: AbortSignal, action?: Action, watchedFirm?: string | null): Promise<Result> {
  const publication = (body: object, context?: ReviewContext) => {
    const firm = context?.choices.find(item => item.key === context.selected)
    return context && firm && 'publication' in body && body.publication === true
      ? { publication: { url, userId, firm: firm.name, version: context.version, signal } } : {}
  }
  const requested = action && 'detailKey' in action ? action : undefined
  const response = await requestReview(url, userId, signal, action)
  if (response.status === 401) return { error: 'Sign in again and reopen this model to see shared reviews.' }
  if (response.status === 403 || response.status === 404) {
    const error = 'Reviews are unavailable here. Check your access and reopen the model.'
    const denied: unknown = response.status === 403 ? await response.json().catch(() => null) : null
    if (!denied || typeof denied !== 'object' || !('context' in denied)) return { error }
    const context = parseReviewContext(denied.context)
    if (action && 'key' in action && context.selected !== action.key) throw new Error('Firm selection changed')
    return { error, context, ...publication(denied, context) }
  }
  if (response.status === 409) return { error: 'The model or firm changed. Refresh to see the current choices and reviews.' }
  if (!response.ok) throw new Error('Review request failed')
  const body: unknown = await response.json()
  if (!body || typeof body !== 'object' || !('reviews' in body)) throw new Error('Missing reviews')
  const context = 'context' in body ? parseReviewContext(body.context) : undefined
  if (action && 'key' in action && context?.selected !== action.key) throw new Error('Firm selection changed')
  if (requested) {
    if (!context?.selected || context.version !== requested.version || !('detail' in body)) throw new Error('Review changed')
    const detail = parseReviewDetail(body.detail, requested)
    const reviews = parseModelReviews(body.reviews, true)
    if (reviews.length !== 1 || !reviews.some(card => card.detailKey === detail.detailKey && card.revision === detail.revision)) {
      throw new Error('Review changed')
    }
    const firm = context.choices.find(choice => choice.key === context.selected)
    const access = firm && watchedFirm === firm.key && reviews.every(card => card.firm === firm.name) &&
      'watch' in body && body.watch === true && 'alternatives' in body && body.alternatives === true
      ? { url, userId, firm: firm.name, version: context.version, signal } : undefined
    return { context, reviews, detail, access, watch: watchedFirm === context.selected }
  }
  if (action && 'listKey' in action) {
    if (!context?.selected || context.version !== action.version || !('listKey' in body) || body.listKey !== action.listKey ||
        !('revision' in body) || body.revision !== action.revision || !('watch' in body) || body.watch !== true) {
      throw new Error('Review list changed')
    }
    const reviews = parseModelReviews(body.reviews, true)
    if (!reviews.length || reviews.some(item => item.revision !== action.revision)) throw new Error('Review list changed')
    return { context, reviews, watch: true, ...publication(body, context) }
  }
  if ('listKey' in body) {
    if (!context?.selected || !('revision' in body) || !('watch' in body) || body.watch !== true) throw new Error('Invalid review list')
    const pendingList = parseReviewListRequest({ version: context.version, revision: body.revision, listKey: body.listKey })
    return { pendingList, reviews: [] }
  }
  if (context?.selected === null) return { context, reviews: [] }
  return { ...publication(body, context), ...(context && { context }), reviews: parseModelReviews(body.reviews, !!context), watch: 'watch' in body && body.watch === true }
}

function FirmChoices({ context, choose }: { context: ReviewContext; choose: (selection: Selection) => void }) {
  const active = context.choices.find(choice => choice.key === context.selected)
  const others = context.choices.filter(choice => choice.key !== context.selected)
  if (!context.choices.length) return <p role="status" className="text-sm">No firms are available for this sign-in.</p>
  return (
    <section aria-label="Review firm" className="min-w-0 space-y-2 text-sm wrap-anywhere">
      <h3 className="font-semibold">{active ? `Reviewing as ${active.name}` : 'Choose the firm you represent'}</h3>
      {others.length > 0 && <>
        <p className="text-(--mutiny-muted)">Your choice applies to all tabs using this sign-in.</p>
        <div className="flex flex-wrap gap-2">
          {others.map(({ key, name }) => (
            <Button key={key} type="button" variant="outline" className="h-auto max-w-full py-1.5 whitespace-normal wrap-anywhere"
              onClick={() => choose({ key, version: context.version })}>
              {active ? 'Switch to' : 'Use'} {name}
            </Button>
          ))}
        </div>
      </>}
    </section>
  )
}

function ReviewDialog({ modelName, modelId, branchId, userId, onOpen, onComparison, url, copy }: Omit<Props, 'router' | 'activeCopy'> & { readonly url: string; readonly copy: string; readonly branchId: string | null }) {
  const [open, setOpen] = useState(false)
  const [showComparison, setShowComparison] = useState(false)
  const [result, setResult] = useState<Result | null>(null)
  const [publicationComparison, setPublicationComparison] = useState<PublicationComparison | null>(null)
  const publication = usePublicationReview({ access: result?.publication,
    fallback: result && 'error' in result ? result.error : undefined,
    onComparison: onComparison ? setPublicationComparison : undefined })
  const trigger = useRef<HTMLButtonElement>(null)
  const pending = useRef<AbortController | null>(null)
  const changes = useRef<BroadcastChannel | null>(null)

  // Retain only the uncertainty, never the submission or firm, after access is lost.
  const unconfirmed = useRef(false)
  const onSubmissionPending = useCallback((value: boolean) => { unconfirmed.current = value }, [])
  const invalidate = useCallback(() => {
    pending.current?.abort()
    setResult({ error: unconfirmed.current
      ? 'Submission could not be confirmed. Refresh to check your access before trying again.'
      : 'Shared sheet closed. Refresh to check your access.' })
  }, [])

  const close = useCallback(() => {
    pending.current?.abort()
    setResult(null)
    setOpen(false)
    setShowComparison(false)
  }, [])

  // Moving into the editor keeps this exact detail watch alive. Closing, hiding,
  // switching firm/copy, unmounting or a failed pulse drops the whole projection.
  useEffect(() => {
    const detail = result && 'detail' in result ? result.detail : undefined
    if (open && publicationComparison?.detail.comparison && pending.current && !pending.current.signal.aborted) {
      const { detail, returnToConfirmation } = publicationComparison
      onComparison?.({ review: { modelId, branchId, revision: detail.revision, comparison: detail.comparison!, publicationPreview: true },
        close, details: returnToConfirmation, detailsLabel: 'Return to publication' })
    } else if (open && showComparison && detail?.comparison && pending.current && !pending.current.signal.aborted) {
      onComparison?.({ review: { modelId, branchId, revision: detail.revision, comparison: detail.comparison }, close, details: () => setShowComparison(false) })
    } else onComparison?.(null)
    return () => onComparison?.(null)
  }, [open, showComparison, publicationComparison, result, modelId, branchId, onComparison, close])

  useEffect(() => {
    if (!open) return
    function onVisibility() {
      if (document.hidden) close()
    }
    // Visible windows can share this sign-in. This is only a dismissal hint:
    // the server still checks the current firm and version on every request.
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        changes.current = new BroadcastChannel('mutinybim:review-firm')
        changes.current.onmessage = event => {
          if (event.data === 'changed') close()
        }
      } catch { /* Some embedded browsers disallow cross-tab messaging. */ }
    }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pagehide', close)
    return () => {
      pending.current?.abort()
      changes.current?.close()
      changes.current = null
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pagehide', close)
    }
  }, [open, close])

  async function refresh(action?: Action) {
    const selection = action && 'key' in action
    pending.current?.abort()
    unconfirmed.current = false
    const controller = (pending.current = new AbortController())
    const { signal } = controller
    // Dismiss old results immediately, even if the selection response is lost.
    if (selection) changes.current?.postMessage('changed')
    setResult(null)
    function subscribe(target: ReviewListRequest | ReviewDetailRequest) {
      let started = false
      const lost = 'listKey' in target
        ? () => setResult({ error: 'Shared reviews closed. Refresh to check your access.' })
        : invalidate
      return watchReview(controller, signal => requestReview(url, userId, signal, target, true), () => {
        // Keep consuming the stream while the first read is still in flight.
        if (!started) {
          started = true
          void load(target, result?.context?.selected)
        }
      }, lost)
    }
    async function load(target?: Action, watchedFirm?: string | null): Promise<void> {
      try {
        const next = await loadReviews(url, userId, signal, target, watchedFirm)
        if (signal.aborted) return
        if ('error' in next && !next.publication) controller.abort()
        // Also invalidate a window opened while the switch was in flight.
        if (target && 'key' in target) changes.current?.postMessage('changed')
        if (next.pendingList) return subscribe(next.pendingList)
        setResult(next)
        // A published native comparison is the primary review surface. The
        // watched details remain mounted so returning to respond keeps scope.
        if (onComparison && 'detail' in next && next.detail?.comparison && next.watch) setShowComparison(true)
      } catch {
        if (signal.aborted) return
        controller.abort()
        setResult({ error: 'Shared reviews could not be loaded. Refresh to try again.' })
      }
    }
    if (result?.watch && action && 'detailKey' in action) return subscribe(action)
    return load(action)
  }

  const selectedFirm = result?.context?.choices.find(choice => choice.key === result.context?.selected)?.name
  return (
    <Dialog open={open && !showComparison && !publicationComparison} onOpenChange={close}>
      <Button ref={trigger} type="button" variant="outline" size="sm" aria-haspopup="dialog" aria-expanded={open} onClick={() => {
        onOpen()
        setShowComparison(false)
        setOpen(true)
        void refresh()
      }}>Reviews</Button>
      <DialogContent
        onCloseAutoFocus={(event) => { event.preventDefault(); trigger.current?.focus() }}
        // Keep the editor’s window shortcuts out of the review, including on the focusable SVG.
        onKeyDown={event => { if (event.key !== 'Escape') event.stopPropagation() }}
      >
        <DialogHeader>
          <DialogTitle>Shared reviews</DialogTitle>
          <DialogDescription className="wrap-anywhere">{modelName} · <bdi>{copy}</bdi></DialogDescription>
        </DialogHeader>
        {result?.context && <FirmChoices context={result.context} choose={selection => void refresh(selection)} />}
        <div className="flex items-center justify-between gap-3 text-sm">
          <span role="status" className="flex items-center gap-2 text-(--mutiny-muted)">
            {!result ? <><Spinner /> Loading reviews…</> : 'reviews' in result && result.detail ? 'Shared sheet' : 'reviews' in result && result.context?.selected !== null ? (
              result.reviews.length === 0 ? 'No incoming reviews.' : `${result.reviews.length} ${result.reviews.length === 1 ? 'review' : 'reviews'}`
            ) : null}
          </span>
          <Button type="button" size="sm" variant="outline" disabled={!result} onClick={() => void refresh()}>
            {result && 'reviews' in result && result.detail ? 'Back to reviews' : 'Refresh'}
          </Button>
        </div>
        {publication}
        {result && !result.publication && 'error' in result ? <p role="alert" className="text-sm text-(--mutiny-danger)">{result.error}</p> : null}
        {result && 'reviews' in result && result.reviews.length > 0 ? (
          <ul className="min-w-0 divide-y divide-(--mutiny-border) border-t border-(--mutiny-border) text-sm wrap-anywhere">
            {result.reviews.map((review, index) => (
              <li key={review.detailKey ? `card-${review.detailKey}` : index} className="space-y-2 py-4 last:pb-0">
                <div className="flex items-start justify-between gap-2">
                  <h3 className="font-semibold">{review.title}</h3>
                  <Badge variant="secondary">Revision {review.revision}</Badge>
                </div>
                <p className="text-(--mutiny-muted)">{selectedFirm === review.firm ? `Shared with ${review.firm}` : review.firm}</p>
                <p className="whitespace-pre-wrap">{review.summary}</p>
                {result.detail ? (
                  <>
                    {result.detail.comparison && result.watch && onComparison && <Button type="button" onClick={() => setShowComparison(true)}>
                      Compare in model
                    </Button>}
                    <SharedSheet detail={result.detail} title={review.title} access={result.access}
                      invalidate={invalidate} onSubmissionPending={onSubmissionPending} />
                  </>
                ) : review.detailKey && result.context?.selected ? (
                  <Button type="button" variant="outline" size="sm"
                    aria-label={`Open review for ${review.title} · ${review.firm}`}
                    aria-description={summaryDescription(review.summary)}
                    onClick={() => {
                      if (review.detailKey && result.context) {
                        void refresh({ detailKey: review.detailKey, version: result.context.version, revision: review.revision })
                      }
                    }}>Open review</Button>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function summaryDescription(summary: string) {
  const characters = Array.from(summary)
  return characters.length > 120 ? characters.slice(0, 119).join('').trimEnd() + '…' : summary
}
