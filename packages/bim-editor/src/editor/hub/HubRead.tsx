'use client'

import { useCallback, useEffect, useState } from 'react'
import { RotateCw } from 'lucide-react'
import { Alert, AlertDescription, AlertTitle } from '../../ui/alert'
import { Button } from '../../ui/button'

/** A list that didn't load must never look like an empty one. */
export type HubLoadState = { readonly status: 'loading' } | { readonly status: 'ready'; readonly refreshing: boolean } | { readonly status: 'error'; readonly message: string }

type Read<T> = (signal: AbortSignal) => Promise<T>

/**
 * One list a hub section reads from the host. Keep `read` stable; a new one starts over. The last
 * answer stays up while a reload runs (`refreshing`: don't act on it), and goes when the reload fails: it may no longer be true.
 * With nothing to read (`null`, a host without the service) it is ready and empty.
 */
export function useHubRead<T>(read: Read<T> | null): { readonly data: T | null; readonly state: HubLoadState; readonly reload: () => void } {
  const [attempt, setAttempt] = useState(0)
  const [answer, setAnswer] = useState<{ readonly read: Read<T>; readonly attempt: number; readonly data: T | null; readonly error?: string } | null>(null)
  useEffect(() => {
    if (!read) return
    const controller = new AbortController()
    read(controller.signal).then(
      (data) => {
        if (!controller.signal.aborted) setAnswer({ read, attempt, data })
      },
      (err: unknown) => {
        if (controller.signal.aborted) return
        console.error('[ProjectHub] reading a list failed', err)
        setAnswer({ read, attempt, data: null, error: err instanceof Error ? err.message : 'The app gave no reason.' })
      },
    )
    return () => controller.abort()
  }, [read, attempt])
  const reload = useCallback(() => {
    setAnswer((last) => (last?.error === undefined ? last : null))
    setAttempt((n) => n + 1)
  }, [])
  const current = answer?.read === read ? answer : null
  const state: HubLoadState =
    current?.error !== undefined ? { status: 'error', message: current.error } : read && !current ? { status: 'loading' } : { status: 'ready', refreshing: current !== null && current.attempt !== attempt }
  return { data: current?.data ?? null, state, reload }
}

export function HubLoadError({ title, message, onRetry }: { readonly title: string; readonly message: string; readonly onRetry: () => void }) {
  return (
    <Alert variant="destructive" data-testid="hub-load-error">
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription className="flex flex-col items-start gap-2">
        <span>{message}</span>
        <Button size="sm" variant="outline" onClick={onRetry}>
          <RotateCw data-icon="inline-start" aria-hidden />
          Retry
        </Button>
      </AlertDescription>
    </Alert>
  )
}
