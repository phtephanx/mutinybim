'use client'

import { useSyncExternalStore } from 'react'
import { Alert, AlertDescription, AlertTitle, Button } from '@permitzip/bim-ui'
import RotateCw from 'lucide-react/icons/rotate-cw'
import { Spinner } from '../../ui/spinner'
import {
  reloadPage,
  STALE_CHUNK_RELOAD_ACTION,
  STALE_CHUNK_RELOAD_DESCRIPTION,
  STALE_CHUNK_RELOAD_TITLE,
} from './chunk-error'
import { contributionsVersion, isStaleChunkLoadState, loadState, retryContribution, subscribeContributions } from './registry'
import type { ComponentContribution } from './types'

/** Re-renders the caller whenever an add-on screen finishes loading or fails. */
export function useContributionsVersion(): number {
  return useSyncExternalStore(subscribeContributions, contributionsVersion, contributionsVersion)
}

/**
 * Mounts one add-on component (an Inspector section, a rail panel, a
 * dialog): a spinner while its code loads, the error and Retry if it fails,
 * then the component itself.
 */
export function AddonComponent<P extends object>({ contribution, props }: { readonly contribution: ComponentContribution<P>; readonly props: P }) {
  useContributionsVersion()
  const state = loadState(contribution)
  if (state.status === 'loading') {
    return (
      <div className="flex items-center gap-2 text-xs text-muted-foreground" data-testid={`addon-loading-${contribution.id}`}>
        <Spinner />
        Loading {contribution.label.toLowerCase()}…
      </div>
    )
  }
  if (state.status === 'error') {
    if (isStaleChunkLoadState(state)) {
      return (
        <Alert data-testid={`addon-stale-chunk-${contribution.id}`}>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <AlertTitle>{STALE_CHUNK_RELOAD_TITLE}</AlertTitle>
              <AlertDescription>{STALE_CHUNK_RELOAD_DESCRIPTION}</AlertDescription>
            </div>
            <Button size="sm" variant="default" className="shrink-0" onClick={reloadPage} data-testid={`addon-reload-${contribution.id}`}>
              <RotateCw data-icon="inline-start" />
              {STALE_CHUNK_RELOAD_ACTION}
            </Button>
          </div>
        </Alert>
      )
    }
    return (
      <Alert variant="destructive" data-testid={`addon-error-${contribution.id}`}>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <AlertTitle>{contribution.label} didn’t load</AlertTitle>
            <AlertDescription>{state.message}. Check your connection and try again.</AlertDescription>
          </div>
          <Button size="sm" variant="outline" className="shrink-0" onClick={() => retryContribution(contribution)} data-testid={`addon-retry-${contribution.id}`}>
            <RotateCw data-icon="inline-start" />
            Retry
          </Button>
        </div>
      </Alert>
    )
  }
  const Loaded = state.module
  return <Loaded {...props} />
}
