import { useEffect, useRef, useState } from 'react'
import { Badge, Button, Spinner } from '@permitzip/bim-ui'
import { parseReviewPublicationResponse, type ReviewDetail, type ReviewPublicationChoice, type ReviewPublicationRequest, type ReviewPublicationResponse } from '../src/model-reviews'
import { SharedSheet } from './SharedSheet'

export interface PublicationAccess {
  readonly url: string
  readonly userId: string
  readonly firm: string
  readonly version: string
  readonly signal: AbortSignal
}

const stale = 'The review or its recipients changed. Refresh and preview it again.'
const denied = 'Publication closed. Refresh to check your access.'
type Publication = Extract<ReviewPublicationRequest, { method: 'publish' }>
type State = ReviewPublicationResponse | { error: string } | { loading: true } | { publishing: true } | { retry: Publication }

async function request(access: PublicationAccess, input: ReviewPublicationRequest, signal: AbortSignal) {
  const endpoint = new URL(access.url, window.location.origin)
  const response = await fetch(endpoint.pathname + '/publication' + endpoint.search, {
    method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal,
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-Review-User': access.userId, 'X-Review-Firm': encodeURIComponent(access.firm) },
    body: JSON.stringify(input),
  })
  if (response.status === 409) return { error: stale }
  if ([401, 403, 404].includes(response.status)) return { error: denied }
  if (!response.ok) throw new Error('Publication unavailable')
  return parseReviewPublicationResponse(await response.json(), input)
}

function Description({ choice }: { choice: ReviewPublicationChoice }) {
  return <div className="grid gap-1">
    <strong><bdi>{choice.project}</bdi> · <bdi>{choice.title}</bdi> · Revision {choice.revision}</strong>
    <p className="whitespace-pre-wrap"><bdi>{choice.summary}</bdi></p>
  </div>
}

export interface PublicationComparison { readonly detail: ReviewDetail; readonly returnToConfirmation: () => void }
interface Props {
  access?: PublicationAccess
  fallback?: string
  onComparison?: (preview: PublicationComparison | null) => void
}

/** Keep the preview checks alive in the owning review dialog while the person
 * inspects native geometry. Returning to confirmation never publishes. */
export function usePublicationReview({ access, fallback, onComparison }: Props) {
  const [choice, setChoice] = useState<ReviewPublicationChoice>()
  const [state, setState] = useState<State>({ loading: true })
  const [comparing, setComparing] = useState(false)
  const [reviewed, setReviewed] = useState<string>()
  const submitting = useRef(false)
  const retry = useRef<Publication | null>(null)
  const signal = access?.signal, version = access?.version

  useEffect(() => {
    setChoice(undefined)
    setState({ loading: true })
    setComparing(false)
    setReviewed(undefined)
    submitting.current = false
    retry.current = null
  }, [access])

  useEffect(() => {
    if (access && !access.signal.aborted && comparing && 'choice' in state && state.detail.comparison) {
      onComparison?.({ detail: state.detail, returnToConfirmation: () => {
        setReviewed(state.confirmation)
        setComparing(false)
      } })
    } else onComparison?.(null)
    return () => onComparison?.(null)
  }, [access, comparing, state, onComparison])

  useEffect(() => {
    // Keep a private preview only while this same request is still authorized.
    // Never publish from an effect, including when a lost response is retried.
    if (!access || !signal || !version) return
    const active = access
    const controller = new AbortController()
    const stop = () => controller.abort()
    if (signal.aborted) return
    signal.addEventListener('abort', stop, { once: true })
    let timer: ReturnType<typeof setTimeout>
    let previous: string | undefined
    async function refresh() {
      if (controller.signal.aborted || submitting.current) return
      const input: ReviewPublicationRequest = choice
        ? { method: 'preview', version: active.version, key: choice.key, revision: choice.revision, ...(onComparison ? { previewComparison: true as const } : {}) }
        : { method: 'list', version: active.version }
      const deadline = setTimeout(() => {
        if (!controller.signal.aborted && !submitting.current) {
          stop()
          setState({ error: denied })
        }
      }, 10_000)
      try {
        const next = await request(active, input, controller.signal)
        if (controller.signal.aborted || submitting.current) return
        if ('error' in next) {
          setState(!choice && !previous && next.error === denied ? { choices: [] } : next)
          return
        }
        const snapshot = JSON.stringify(next)
        if ((choice && (!('choice' in next) || JSON.stringify(next.choice) !== JSON.stringify(choice))) ||
            (previous && previous !== snapshot)) {
          setState({ error: stale })
          return
        }
        if (!previous) setState(next)
        previous = snapshot
        if ('choice' in next || ('choices' in next && next.choices.length)) timer = setTimeout(() => void refresh(), 15_000)
      } catch {
        if (!controller.signal.aborted && !submitting.current) setState({ error: denied })
      } finally {
        clearTimeout(deadline)
      }
    }
    void refresh()
    return () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', stop)
      stop()
    }
  }, [access, choice, fallback, signal, version, onComparison])

  async function publish(input: Publication) {
    // Once publishing starts, retire the preview permanently. Only the latest
    // retry button can repeat this request, never a second click or an effect.
    if (!access || !signal || signal.aborted || (submitting.current && retry.current !== input)) return
    if ('choice' in state && state.detail.comparison && reviewed !== state.confirmation) return
    const lifetime = signal
    const retrying = submitting.current
    submitting.current = true
    retry.current = null
    setChoice(undefined)
    setState({ publishing: true })
    const controller = new AbortController()
    const stop = () => controller.abort()
    signal.addEventListener('abort', stop, { once: true })
    function uncertain() {
      if (controller.signal.aborted || lifetime.aborted) return
      stop()
      // Keep only the signed request in this dialog, never the private preview.
      retry.current = { ...input }
      setState({ retry: retry.current })
    }
    const timeout = setTimeout(uncertain, 15_000)
    try {
      const next = await request(access, input, controller.signal)
      if (controller.signal.aborted || signal.aborted) return
      if (retrying && 'error' in next) {
        setState({ error: 'Publication still unconfirmed. ' + next.error })
      } else setState(next)
    } catch {
      uncertain()
    } finally {
      clearTimeout(timeout)
      signal.removeEventListener('abort', stop)
    }
  }

  if (!access || !version) return null
  if ('retry' in state) return (
    <div className="grid gap-2 text-sm">
      <p role="alert">Publication could not be confirmed. Retry will publish this same review to the same firms if it hasn’t already been shared.</p>
      <Button type="button" className="justify-self-start" onClick={() => void publish(state.retry)}>Retry publication</Button>
    </div>
  )
  if ('publishing' in state) return <p role="status" className="text-sm">Publishing…</p>
  if ('error' in state) return <p role="alert" className="text-sm text-(--mutiny-danger)">{state.error}</p>
  if ('published' in state) return <p role="status" className="text-sm">Review published.</p>
  if ('loading' in state) return <p role="status" className="flex items-center gap-2 text-sm"><Spinner /> Checking recorded reviews…</p>
  if ('choices' in state) return state.choices.length ? (
    <section className="grid min-w-0 gap-2 text-sm wrap-anywhere">
      <h3 className="font-semibold">Ready to share</h3>
      <ul aria-label="Recorded reviews" className="grid gap-2">
        {state.choices.map(item => (
          <li key={item.key} className="grid gap-2 rounded-lg border border-(--mutiny-border) p-3">
            <Description choice={item} />
            <Button type="button" variant="outline" className="justify-self-start" aria-description={item.project + ' · ' + item.title + ' · ' + item.summary}
              onClick={() => { setState({ loading: true }); setChoice(item) }}>Preview publication</Button>
          </li>
        ))}
      </ul>
    </section>
  ) : fallback ? <p role="alert" className="text-sm text-(--mutiny-danger)">{fallback}</p> : null
  return (
    <section className="grid min-w-0 gap-3 text-sm wrap-anywhere">
      <h3 className="font-semibold">Review before sharing</h3>
      <Description choice={state.choice} />
      {state.detail.comparison && <div className="grid gap-2">
        <h4 className="font-semibold">Selected model changes</h4>
        <ul>{state.detail.comparison.changes.map(change => <li key={change.id}>
          <strong>{change.label}</strong> — {change.rationale}
        </li>)}</ul>
        <Button type="button" variant="outline" disabled={!onComparison} onClick={() => setComparing(true)}>
          Review selected changes in model
        </Button>
        <p>Inspect Before and After, then return here to confirm these changes and recipient firms.</p>
      </div>}
      <SharedSheet detail={state.detail} title={state.choice.title} invalidate={() => setState({ error: denied })} />
      <div className="grid gap-1">
        <h4 className="font-semibold">Recipient firms</h4>
        <ul className="grid gap-1">
          {state.audience.map(({ name, invited }) => (
            <li key={name} className="flex flex-wrap items-center justify-between gap-2">
              <bdi>{name}</bdi>
              <Badge variant="secondary">{invited ? 'Can submit an alternative' : 'View only'}</Badge>
            </li>
          ))}
        </ul>
      </div>
      <p>Share this summary, selected marks{state.detail.comparison ? ' and reviewed model changes' : ''} with these firms. Private notes stay private.</p>
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" onClick={() => { setState({ loading: true }); setChoice(undefined) }}>Back</Button>
        <Button type="button" disabled={!!state.detail.comparison && reviewed !== state.confirmation} onClick={() => void publish({
          method: 'publish', version, key: state.choice.key, revision: state.choice.revision, confirmation: state.confirmation,
          ...(state.detail.comparison ? { includeComparison: true as const } : {}),
        })}>Publish review</Button>
      </div>
    </section>
  )
}

export function PublishReview(props: Props) { return usePublicationReview(props) }
