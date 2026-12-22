'use client'

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { BimElement, ModelDiffSummary, RebaseConflict } from '@permitzip/bim-kernel'
import { readAnswer } from '../../contracts/read-answer'
import { proposalQueueSchema } from './schemas'

export interface QueuedAgentProposal {
  readonly reviewVersion?: string
  readonly id: string
  readonly title: string
  readonly summary: string
  readonly agent: string
  readonly modelId: string
  readonly baseRevision: number
  readonly currentRevision: number
  readonly stale: boolean
  readonly rebaseStatus?: 'clean' | 'rebased' | 'conflict'
  readonly diffBasis?: 'head' | 'base'
  readonly conflicts?: readonly RebaseConflict[]
  readonly canAutoRebaseWithOverrides?: boolean
  readonly blockingDeterminationIds?: readonly string[]
  readonly createdAt: string
  readonly status: 'pending' | 'approved' | 'returned' | 'declined'
  readonly landedRevision?: number
  readonly feedback?: { readonly note: string; readonly elementId?: string; readonly at: string }
  readonly stepCount: number
  readonly diff: ModelDiffSummary
  readonly beforeElements: Readonly<Record<string, BimElement | null>>
  readonly afterElements: Readonly<Record<string, BimElement | null>>
}

const POLL_MS = 5000

export interface UseAgentProposalQueueResult {
  readonly available: boolean
  readonly proposals: readonly QueuedAgentProposal[]
  readonly pendingCount: number
  readonly loading: boolean
  readonly error: string | null
  readonly isCurrent: () => boolean
  readonly refresh: () => Promise<void>
}

export function useAgentProposalQueue(modelId: string | null, enabled = false, projectScope = ''): UseAgentProposalQueueResult {
  const [available, setAvailable] = useState(false)
  const [proposals, setProposals] = useState<readonly QueuedAgentProposal[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** The answer on screen, or null when there is none to compare the next one with. */
  const lastJsonRef = useRef<string | null>(null)
  const missingRef = useRef(false)
  // A manual refresh after a decision supersedes an earlier poll on the
  // same model. Background polls wait for slow replies instead of starving them.
  const latest = useRef<object | null>(null)
  // Each visit has its own identity, even after A -> B -> A with identical model IDs.
  const visit = useMemo(() => ({ projectScope, modelId, enabled }), [projectScope, modelId, enabled])
  const currentRef = useRef<typeof visit | null>(null)
  const isCurrent = useCallback(() => currentRef.current === visit, [visit])

  const refresh = useCallback(async () => {
    if (!isCurrent() || !enabled || !modelId || missingRef.current || typeof fetch !== 'function') return
    const request = {}
    latest.current = request
    const current = () => isCurrent() && latest.current === request
    try {
      const res = await fetch(`/api/dev/proposals?model=${encodeURIComponent(modelId)}`, { cache: 'no-store' })
      if (!current()) return
      if (res.status === 404) {
        missingRef.current = true
        lastJsonRef.current = null
        setAvailable(false)
        setProposals([])
        setError(null)
        return
      }
      if (!res.ok) throw new Error(`Proposal queue returned ${res.status}`)
      const raw = await res.text()
      if (!current()) return
      setAvailable(true)
      // Identical polls leave the sheet diff's zoom and pan intact.
      if (raw !== lastJsonRef.current) {
        const answer = { ok: res.ok, status: res.status, text: async () => raw, json: async (): Promise<unknown> => JSON.parse(raw) }
        const queue = await readAnswer(answer, proposalQueueSchema, 'load the agent proposals')
        if (!current()) return
        lastJsonRef.current = raw
        setProposals(queue.proposals.filter((p) => p.modelId === modelId))
      }
      setError(null)
    } catch (err) {
      if (!current()) return
      // A denied, interrupted or malformed read must clear the 3D overlay as
      // well as the list. An identical good response can restore both later.
      lastJsonRef.current = null
      setProposals([])
      setError(err instanceof Error ? err.message : 'Could not reach proposal queue.')
    } finally {
      if (current()) {
        latest.current = null
        setLoading(false)
      }
    }
  }, [enabled, modelId, isCurrent])

  useLayoutEffect(() => {
    // Opening another model drops the last one's proposals at once, before its first reply.
    currentRef.current = visit
    latest.current = null
    setAvailable(false)
    lastJsonRef.current = null
    setProposals([])
    setError(null)
    return () => { currentRef.current = null }
  }, [visit])

  useEffect(() => {
    missingRef.current = false
    if (!enabled || !modelId) {
      setAvailable(false)
      setLoading(false)
      return
    }
    setLoading(true)
    void refresh()
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible' && !missingRef.current && !latest.current) void refresh()
    }, POLL_MS)
    return () => window.clearInterval(timer)
  }, [enabled, modelId, refresh])

  const pendingCount = useMemo(() => proposals.filter((p) => p.status === 'pending').length, [proposals])
  return { available, proposals, pendingCount, loading, error, refresh, isCurrent }
}
