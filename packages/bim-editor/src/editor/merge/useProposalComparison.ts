import { useEffect, useState } from 'react'
import { MODEL_SETTINGS_DISCIPLINE, type BimElement } from '@permitzip/bim-kernel'
import type { PartView, ProposalView } from '../../contracts/bim/merge/model'
import { ask, type BranchChannel } from '../branches/useBranches'

export type ParentItems = Readonly<Record<string, BimElement | null>>

type Comparison = Pick<ProposalView, 'mainHead' | 'targetId'> & {
  readonly parts: readonly Pick<PartView, 'discipline' | 'sampleElementIds'>[]
}

/** One history read for the visible sample on the connected source. Never
 * probe siblings or substitute the current head for a missing revision. */
export function useProposalComparison(channel: BranchChannel | null, proposal: Comparison | undefined) {
  const [answer, setAnswer] = useState<{ channel: BranchChannel; proposal: Comparison; items: ParentItems | null }>()
  useEffect(() => {
    if (!channel || !proposal || proposal.targetId === undefined) return
    const target = proposal.targetId
    let live = true
    const ids = new Set<string>()
    for (const part of proposal.parts) {
      if (part.discipline === MODEL_SETTINGS_DISCIPLINE) continue
      for (const id of part.sampleElementIds ?? []) {
        ids.add(id)
        if (ids.size === 128) break
      }
      if (ids.size === 128) break
    }
    const read = async (): Promise<ParentItems> => {
      if (!ids.size) return {}
      const reply = await ask(channel, {
        type: 'state_at', revision: proposal.mainHead, ids: [...ids],
        model: target === null ? 'main' : { branchId: target },
      }, 'state_at_result')
      if (reply.revision !== proposal.mainHead || [...ids].some(id => !Object.hasOwn(reply.elements, id))) {
        throw new Error('The parent revision could not be compared.')
      }
      return reply.elements
    }
    read().then(items => {
      if (live) setAnswer({ channel, proposal, items })
    }).catch(() => {
      if (live) setAnswer({ channel, proposal, items: null })
    })
    return () => { live = false }
  }, [channel, proposal])
  return answer && answer.channel === channel && answer.proposal === proposal ? answer.items : undefined
}
