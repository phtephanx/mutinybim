'use client'

import { clientOnly as dynamic } from '@permitzip/bim-editor/client-only'
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { useEditorNavigation } from '@permitzip/bim-editor/host'
import type { BranchRef } from '@permitzip/bim-kernel'
import Archive from 'lucide-react/icons/archive'
import GitPullRequest from 'lucide-react/icons/git-pull-request'
import RefreshCw from 'lucide-react/icons/refresh-cw'
import { DropdownMenuItem } from '../../ui/dropdown-menu'
import { useWorkspace } from '../layout/Workspace'
import { toast } from 'sonner'
import { withBranch } from '../../contracts/building-model/branch-href'
import type { VersionEntry } from '../../contracts/building-model/branch-versions'
import { BranchBanner, type BranchRebaseConflictBanner } from './BranchBanner'
import type { BranchApprovalControl } from './BranchApprovalDialog'
import { BranchPicker } from './BranchPicker'
import { branchParent, isOpenBranch, useBranches, type BranchChannel } from './useBranches'
import { useBranchProposals, type BranchProposal } from './useBranchProposals'

const BranchApprovalDialog = dynamic(() => import('./BranchApprovalDialog').then((m) => m.BranchApprovalDialog), { ssr: false })
const CloseBranchDialog = dynamic(() => import('./CloseBranchDialog').then((m) => m.CloseBranchDialog), { ssr: false })
const MergeIntoBranchDialog = dynamic(() => import('./MergeIntoBranchDialog').then((m) => m.MergeIntoBranchDialog), { ssr: false })
const NewBranchDialog = dynamic(() => import('./NewBranchDialog').then((m) => m.NewBranchDialog), { ssr: false })

export const CANT_START_BRANCHES = 'You can view this model but not start branches. Ask a project admin for model editing access.'

export interface BranchHeaderProps {
  /** The model socket (null until the Building Model connects). */
  readonly channel: BranchChannel | null
  readonly connected: boolean
  /** The person may edit the model (starting and closing branches needs it). */
  readonly canEdit: boolean
  readonly approvals?: BranchApprovalControl
  /** The open session's revision (unmerged work = a branch past its base). */
  readonly revision: number | null
  readonly versionError?: string
  readonly retryVersions?: () => void
  /** Versions to start from, for the New branch dialog (null while loading). */
  readonly versions: readonly VersionEntry[] | null
  /** Set by Versions › New branch from this version: opens the dialog at that version. */
  readonly startFrom?: { readonly key: string; readonly nonce: number } | null
  /** The person opened a branch (or Main) here: the page's follow rule hears it (useFollowThreadBranch). */
  readonly onPersonChose?: (branchId: string | null) => void
  /** Notified whenever the open branch list loads, so visual branch compare can target any readable copy. */
  readonly onBranchesLoaded?: (branches: readonly BranchRef[]) => void
  /** Always-visible actions beside the branch picker (on both Main and branches), e.g. Compare and Review Queue. */
  readonly actions?: ReactNode
  /** Primary merge action surfaced side-by-side with Update from Main inside the branch banner. */
  readonly trailing?: ReactNode
  /** Optional direct callback to propose merging the active branch into Main (used when `trailing` is not provided). */
  readonly onProposeMerge?: () => void
  readonly mergeBlocked?: string | null
  /** Width of the browser under this band, so the picker lines up with it. Omit while that browser is collapsed to a strip. */
  readonly projectName?: string
  /**
   * The project whose pending merge proposals mark branches (absent: no badges).
   */
  readonly projectId?: string
  /** Opens a branch's waiting merge proposal (Checklist › Merges). Absent: the badge shows without an action. */
  readonly onReviewProposal?: (branch: BranchRef, proposal: BranchProposal) => void
  /** Changes when this page proposed a merge, so the badges are read again. */
  readonly proposalsRefreshKey?: number
  readonly railWidth?: number
  /** The open sheets and views, filling the rest of the band above the drawing. */
  readonly children?: ReactNode
}

/**
 * The page's address as it is now. The project page writes ?node= with history.replaceState, which the
 * router's search params don't see, so building from them dropped node=building-model: the page fell back
 * to Overview with the branch half-open (copy-rights, main run 42378325886).
 */
export function addressHere(pathname: string, search: URLSearchParams): string {
  if (typeof window !== 'undefined') return `${window.location.pathname}${window.location.search}`
  return `${pathname}${search.size > 0 ? `?${search.toString()}` : ''}`
}

const NO_BRANCHES: readonly BranchRef[] = []

/**
 * Standalone keeps routine branch actions in the picker. Conflicts and
 * ended branches always get a visible banner, even on narrow screens. Opening
 * a branch writes `?branch=` into the page address, which the Building Model
 * reads to connect, and which the thread's workspace bookmark keeps for its agent.
 */
export function BranchHeader({ channel, connected, canEdit, approvals, revision, versions, versionError, retryVersions, startFrom, onPersonChose, onBranchesLoaded, actions, trailing, onProposeMerge, mergeBlocked, projectName, projectId, onReviewProposal, proposalsRefreshKey, railWidth, children }: BranchHeaderProps) {
  const { router, pathname, searchParams: search } = useEditorNavigation()
  const { state, reload, create, close, rebaseFromMain, mergeInto, canMergeInto } = useBranches(channel, connected, projectId)
  const canRefresh = state.status !== 'unavailable' && connected
  const proposalsOn = state.status === 'ready' && !state.refreshError && connected
  const { proposals, reload: reloadProposals } = useBranchProposals(projectId, proposalsOn, channel)
  // Another page or agent can start, propose, merge or close a branch: read both again when the person looks.
  const refresh = useCallback(() => {
    reload()
    reloadProposals()
  }, [reload, reloadProposals])
  useEffect(() => {
    if (!canRefresh) return
    const onVisible = () => {
      if (document.visibilityState === 'visible') refresh()
    }
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [canRefresh, refresh])
  const [seenRefreshKey, setSeenRefreshKey] = useState(proposalsRefreshKey)
  if (proposalsRefreshKey !== seenRefreshKey) {
    setSeenRefreshKey(proposalsRefreshKey)
    reloadProposals()
  }
  const [mergingFrom, setMergingFrom] = useState<BranchRef | null>(null)
  useEffect(() => {
    onBranchesLoaded?.(state.status === 'ready' ? state.branches : NO_BRANCHES)
  }, [state, onBranchesLoaded])
  const welcomed = channel?.branch() ?? null
  // The listed record carries the parent (#1339); the session's own record may not.
  const listed = state.status === 'ready' ? state.branches : NO_BRANCHES
  const entry = welcomed && listed.find((b) => b.modelId === welcomed.modelId)
  // The socket may receive a terminal state before the list refresh finishes.
  const current = welcomed && entry && !isOpenBranch(welcomed) && isOpenBranch(entry)
    ? { ...entry, state: welcomed.state }
    : entry ?? welcomed
  const parent = branchParent(current, listed)
  const [approvalChannel, setApprovalChannel] = useState<BranchChannel | null>(null)
  const canChoose = channel && !current && connected && canEdit && approvals
  if (approvalChannel && (!canChoose || approvalChannel !== channel)) setApprovalChannel(null)
  const currentProposal = current && isOpenBranch(current) ? proposals.get(current.branchId) : undefined
  // The session hears its own branch close or merge (branch_state): the list says so too.
  const [seenState, setSeenState] = useState(current?.state)
  if (current?.state !== seenState) {
    setSeenState(current?.state)
    if (seenState !== undefined) refresh()
  }
  const [newOpen, setNewOpen] = useState(false)
  const [fromKey, setFromKey] = useState<string | undefined>(undefined)
  const [closing, setClosing] = useState<BranchRef | null>(null)
  const [seenStart, setSeenStart] = useState<number | null>(null)
  const [updatingFromMain, setUpdatingFromMain] = useState(false)
  const [rebaseConflict, setRebaseConflict] = useState<BranchRebaseConflictBanner | null>(null)

  const studio = !!useWorkspace()
  const compact = studio && current && isOpenBranch(current) && !rebaseConflict && state.status !== 'unavailable'

  useEffect(() => {
    setRebaseConflict(null)
  }, [current?.modelId])

  if (startFrom && startFrom.nonce !== seenStart) {
    setSeenStart(startFrom.nonce)
    setFromKey(startFrom.key)
    setNewOpen(true)
  }

  const open = useCallback(
    (branch: BranchRef | null) => {
      const here = addressHere(pathname, search)
      onPersonChose?.(branch?.branchId ?? null)
      router.replace(withBranch(here, branch?.branchId ?? null))
    },
    [onPersonChose, pathname, router, search],
  )

  const handleUpdateFromMain = useCallback(async () => {
    setRebaseConflict(null)
    setUpdatingFromMain(true)
    try {
      const reply = await rebaseFromMain()
      if (reply.status === 'rebased') {
        toast.success(reply.message)
      } else if (reply.status === 'up_to_date') {
        toast.info(reply.message)
      } else {
        setRebaseConflict({ message: reply.message, conflicts: reply.conflicts })
        toast.error(reply.message)
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : `Couldn't update branch from ${parent.name}.`)
    } finally {
      setUpdatingFromMain(false)
    }
  }, [rebaseFromMain, parent.name])

  return (
    <div className="flex shrink-0 flex-col border-b border-border bg-(--mutiny-panel)" data-testid="building-model-branches">
      <div className="flex h-12 min-w-0 items-center">
        <div className="flex h-full max-w-[35%] shrink-0 items-center justify-between gap-1 border-r border-border px-2 max-sm:max-w-12 max-sm:px-0" style={railWidth === undefined ? undefined : { width: railWidth }}>
          {railWidth && projectName ? <span className="hidden max-w-[55%] shrink-0 truncate pl-2 text-[13px] font-semibold lg:block" title={projectName}>{projectName}</span> : null}
          <BranchPicker
            current={current}
            currentActions={compact ? (
              <>
                {canEdit && connected && (
                  <DropdownMenuItem disabled={updatingFromMain} onSelect={() => void handleUpdateFromMain()} data-testid="branch-update-from-main">
                    <RefreshCw />{updatingFromMain ? `Updating from ${parent.name}…` : `Update from ${parent.name}`}
                  </DropdownMenuItem>
                )}
                {onProposeMerge && (
                  <DropdownMenuItem disabled={!!mergeBlocked} onSelect={onProposeMerge} data-testid="propose-merge-open">
                    <GitPullRequest />
                    <span className="whitespace-normal [overflow-wrap:anywhere]">Propose merge to {parent.name}{mergeBlocked && <span className="block text-xs">{mergeBlocked}</span>}</span>
                  </DropdownMenuItem>
                )}
                {currentProposal && onReviewProposal && current && (
                  <DropdownMenuItem onSelect={() => onReviewProposal(current, currentProposal)} data-testid="branch-review-current-proposal">
                    <GitPullRequest />Review the merge proposal
                  </DropdownMenuItem>
                )}
                {canEdit && canMergeInto && (
                  <DropdownMenuItem onSelect={() => setMergingFrom(current)}>
                    <GitPullRequest />Merge into branch…
                  </DropdownMenuItem>
                )}
                {canEdit && (
                  <DropdownMenuItem onSelect={() => setClosing(current)}>
                    <Archive />Close branch…
                  </DropdownMenuItem>
                )}
              </>
            ) : null}
            state={state.status === 'ready' && current && entry && entry.state !== current.state
              ? { ...state, branches: listed.map((b) => b === entry ? current : b) }
              : state}
            proposals={proposals}
            {...(onReviewProposal ? { onReviewProposal } : {})}
            onOpenChange={(isOpen) => {
              if (isOpen) refresh()
            }}
            onOpen={open}
            onRetry={refresh}
            {...(canChoose ? { onApprovals: () => setApprovalChannel(channel) } : {})}
            cantStartReason={canEdit ? null : CANT_START_BRANCHES}
            onNewBranch={() => {
              setFromKey(undefined)
              setNewOpen(true)
            }}
          />
        </div>
        {children}
        {actions ? <div className="ml-auto flex min-w-0 max-w-[50%] shrink-0 items-center gap-1 overflow-x-auto px-2 max-sm:max-w-[40%] max-sm:gap-0 max-sm:px-0 [scrollbar-width:none]">{actions}</div> : null}
      </div>
      {current && !compact ? (
        <div className="border-t border-border px-3 py-1.5">
          <BranchBanner
            branch={current}
            parentName={parent.name}
            onBackToMain={() => open(null)}
            {...(canEdit ? { onClose: () => setClosing(current) } : {})}
            {...(canEdit && connected ? { onUpdateFromMain: () => void handleUpdateFromMain(), updatingFromMain } : {})}
            {...(trailing ? { proposeMergeAction: trailing } : {})}
            {...(onProposeMerge ? { onProposeMerge } : {})}
            rebaseConflict={rebaseConflict}
            onDismissConflict={() => setRebaseConflict(null)}
            {...(currentProposal ? { proposal: currentProposal } : {})}
            {...(currentProposal && onReviewProposal ? { onReviewProposal: () => onReviewProposal(current, currentProposal) } : {})}
            {...(canEdit && canMergeInto ? { onMergeIntoBranch: () => setMergingFrom(current) } : {})}
          />
        </div>
      ) : null}
      {canChoose && approvalChannel === channel && <BranchApprovalDialog key={approvals.main.modelId} {...approvals} onClose={() => setApprovalChannel(null)} />}
      <NewBranchDialog
        open={newOpen}
        onOpenChange={setNewOpen}
        versions={versions}
        versionError={versionError}
        retryVersions={retryVersions}
        {...(fromKey ? { fromKey } : {})}
        onCreate={async (name, fromRevision) => {
          const branch = await create(name, fromRevision)
          toast.success(`Started branch “${branch.name}”. Main is not changed.`)
          open(branch)
        }}
      />
      <MergeIntoBranchDialog
        source={canEdit && canMergeInto && current?.modelId === mergingFrom?.modelId ? mergingFrom : null}
        branches={listed}
        onOpenChange={(isOpen) => {
          if (!isOpen) setMergingFrom(null)
        }}
        onMerge={mergeInto}
        onMerged={(reply) => toast.success(reply.message)}
      />
      <CloseBranchDialog
        branch={closing}
        hasUnmergedWork={closing !== null && revision !== null && revision > closing.baseRevision}
        onOpenChange={(isOpen) => {
          if (!isOpen) setClosing(null)
        }}
        onConfirm={async (branch) => {
          await close(branch.branchId)
          toast.success(`Closed branch “${branch.name}”.`)
          open(null)
        }}
      />
    </div>
  )
}
