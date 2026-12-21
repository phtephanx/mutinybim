'use client'

import { useCallback, useEffect, useState } from 'react'
import { branchAcceptsEdits, type BranchRef } from '@permitzip/bim-kernel'
import type { BranchRequest, BranchServerMessage } from '@permitzip/bim-sync'

/** The model socket as the branch screens use it (SyncClient implements it). */
export interface BranchChannel {
  request(msg: BranchRequest): Promise<BranchServerMessage>
  branchesAvailable(): boolean
  branch(): BranchRef | null
  /** #1339: the server merges a branch into another branch (absent on an older client: treated as no). */
  mergeIntoAvailable?(): boolean
}

export type BranchListState =
  | { readonly status: 'loading' }
  | { readonly status: 'unavailable' }
  | { readonly status: 'error'; readonly message: string }
  /** `refreshing`: a newer list was asked for; the last answer stays on screen until it comes (no blank list in between). */
  /** `refreshError`: the newest ask failed; the list shown is the last one the server gave. */
  | { readonly status: 'ready'; readonly branches: readonly BranchRef[]; readonly refreshing?: boolean; readonly refreshError?: string }

class BranchRequestRefused extends Error {}

/** One answer, or an Error carrying the server's words (a refusal) or the client's (offline, timeout). */
export async function ask<T extends BranchServerMessage['type']>(channel: BranchChannel, msg: BranchRequest, expect: T): Promise<Extract<BranchServerMessage, { type: T }>> {
  const answer = await channel.request(msg)
  if (answer.type === 'request_refused') throw new BranchRequestRefused(answer.reason)
  if (answer.type !== expect) {
    console.error('[branches] unexpected answer', { asked: msg.type, expect, got: answer.type })
    throw new Error("The model server's answer didn't match the question. Try again.")
  }
  return answer as Extract<BranchServerMessage, { type: T }>
}

export type BranchRebaseReply = Extract<BranchServerMessage, { type: 'branch_rebase_result' }>
export type BranchMergeIntoReply = Extract<BranchServerMessage, { type: 'branch_merge_into_result' }>

/** A branch's parent's name: the branch it was started from, or Main (#1339; older servers send no parent). */
export function parentNameOf(branch: BranchRef, branches: readonly BranchRef[]): string {
  return branchParent(branch, branches).name
}

/** The socket's initial branch may predate parent metadata. The branch list
 * also supplies it, and remains the source of display names. */
export function branchParent(branch: BranchRef | null, branches: readonly BranchRef[]) {
  if (!branch) return { id: null, name: 'Main' }
  const id = branch.parentBranchId ?? branches.find(b => b.branchId === branch.branchId)?.parentBranchId
  const name = id ? branches.find(b => b.branchId === id)?.name ?? 'Parent branch' : 'Main'
  return { id: id ?? null, name }
}

export function isOpenBranch(b: BranchRef): boolean {
  return branchAcceptsEdits(b.state)
}

/** `next` with `branch` in place of the listed record of the same branch (newest first when it is new). */
export function withBranch(branches: readonly BranchRef[], branch: BranchRef): readonly BranchRef[] {
  return branches.some((b) => b.modelId === branch.modelId) ? branches.map((b) => (b.modelId === branch.modelId ? branch : b)) : [branch, ...branches]
}

/**
 * The branches of the open model, from the model server. `channel` null: not
 * connected yet (loading). A server without branches: `unavailable` (the
 * picker hides). Failures show with Retry; nothing is silently empty.
 *
 * A reload keeps the last list on screen (`refreshing`) until the new answer
 * comes, and a branch this page creates or closes is shown from the server's
 * answer at once, so a new branch never reads as created, then missing, then
 * there. A new project or connection must first get its own authorized list.
 * Keep the last answer on a transport failure, never on a server refusal.
 */
export function useBranches(channel: BranchChannel | null, connected: boolean, scope?: string) {
  const [nonce, setNonce] = useState(0)
  // The answer remembers which channel and request it answers; anything else reads as loading.
  const [answer, setAnswer] = useState<{ readonly channel: BranchChannel; readonly scope: string | undefined; readonly nonce: number; readonly state: BranchListState } | null>(null)
  // The last list the server gave, shown while a newer one is on its way.
  const [shown, setShown] = useState<{ readonly channel: BranchChannel; readonly scope: string | undefined; readonly branches: readonly BranchRef[] } | null>(null)
  const available = channel !== null && connected && channel.branchesAvailable()

  useEffect(() => {
    if (!channel || !available) {
      setAnswer(null)
      setShown(null)
      return
    }
    let live = true
    ask(channel, { type: 'branch_list' }, 'branches').then(
      (got) => {
        if (!live) return
        setAnswer({ channel, scope, nonce, state: { status: 'ready', branches: got.branches } })
        setShown({ channel, scope, branches: got.branches })
      },
      (err: unknown) => {
        console.error('[branches] listing branches failed', err)
        if (!live) return
        if (err instanceof BranchRequestRefused) setShown(null)
        setAnswer({ channel, scope, nonce, state: { status: 'error', message: err instanceof Error ? err.message : "Couldn't list branches." } })
      },
    )
    return () => {
      live = false
    }
  }, [channel, available, nonce, scope])

  const lastList = available && shown && shown.channel === channel && shown.scope === scope ? shown.branches : null
  const state: BranchListState =
    channel !== null && connected && !available
      ? { status: 'unavailable' }
      : available && answer && answer.channel === channel && answer.scope === scope && answer.nonce === nonce
        ? answer.state.status === 'error' && lastList
          ? { status: 'ready', branches: lastList, refreshError: answer.state.message }
          : answer.state
        : lastList
          ? { status: 'ready', branches: lastList, refreshing: true }
          : { status: 'loading' }

  const reload = useCallback(() => setNonce((n) => n + 1), [])

  /** Show the server's record of a branch now, then ask for the whole list again. */
  const showSaved = useCallback(
    (branch: BranchRef) => {
      if (channel) setShown((prev) => ({ channel, scope, branches: withBranch(prev && prev.channel === channel && prev.scope === scope ? prev.branches : [], branch) }))
      reload()
    },
    [channel, scope, reload],
  )

  const create = useCallback(
    async (name: string, fromRevision?: number): Promise<BranchRef> => {
      if (!channel) throw new Error('Not connected to the model server yet. Try again in a moment.')
      const answer = await ask(channel, { type: 'branch_create', name, ...(fromRevision !== undefined ? { fromRevision } : {}) }, 'branch_saved')
      showSaved(answer.branch)
      return answer.branch
    },
    [channel, showSaved],
  )

  const close = useCallback(
    async (branchId: string): Promise<BranchRef> => {
      if (!channel) throw new Error('Not connected to the model server yet. Try again in a moment.')
      const answer = await ask(channel, { type: 'branch_close', branchId }, 'branch_saved')
      showSaved(answer.branch)
      return answer.branch
    },
    [channel, showSaved],
  )

  const rebaseFromMain = useCallback(async (): Promise<BranchRebaseReply> => {
    if (!channel) throw new Error('Not connected to the model server yet. Try again in a moment.')
    const reply = await ask(channel, { type: 'branch_rebase' }, 'branch_rebase_result')
    if (reply.status === 'rebased') reload()
    return reply
  }, [channel, reload])

  /**
   * #1339: merge `source` into `target` (never Main: the server refuses it). `preview` saves nothing; an apply
   * carries the heads the person saw, so a branch that moved since is refused.
   */
  const mergeInto = useCallback(
    async (input: { readonly source: string; readonly target: string; readonly preview: boolean; readonly expect?: { readonly sourceHead: number; readonly targetHead: number } }): Promise<BranchMergeIntoReply> => {
      if (!channel) throw new Error('Not connected to the model server yet. Try again in a moment.')
      const reply = await ask(channel, { type: 'branch_merge_into', source: input.source, target: input.target, ...(input.preview ? { preview: true } : {}), ...(input.expect ? { expect: input.expect } : {}) }, 'branch_merge_into_result')
      if (reply.status === 'merged') reload()
      return reply
    },
    [channel, reload],
  )

  const canMergeInto = channel !== null && connected && (channel.mergeIntoAvailable?.() ?? false)

  return { state, reload, create, close, rebaseFromMain, mergeInto, canMergeInto }
}
