import { useState } from 'react'
import { SmilePlus } from 'lucide-react'
import type { PullComment, PullReaction } from '@permitzip/bim-sync'
import { Button } from '../../ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '../../ui/popover'
import type { Pull, Save } from './presentation'

const reactions = [
  ['thumbs_up', '👍', 'Thumbs up'], ['heart', '❤️', 'Heart'],
  ['celebrate', '🎉', 'Celebrate'], ['eyes', '👀', 'Looking into it'],
] as const

export function Reactions({ comment, pull, viewerId, save, busy }: {
  comment: PullComment; pull: Pull; viewerId: string; save: Save; busy: boolean
}) {
  const [open, setOpen] = useState(false)
  const people = (kind: PullReaction) => comment.reactions?.filter(r => r.kind === kind).map(r => r.person) ?? []
  const mine = (kind: PullReaction) => people(kind).some(p => p.id === viewerId)
  const toggle = (kind: PullReaction) => {
    setOpen(false)
    void save({ action: 'pullReact', id: pull.id, version: pull.version, commentId: comment.id, kind, active: !mine(kind) })
  }
  if (!pull.canComment && !comment.reactions?.length) return null
  return <div className="mt-2 flex flex-wrap items-center gap-1">
    {pull.canComment && <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild><Button size="icon-xs" variant="ghost" disabled={busy} aria-label="Add a reaction"><SmilePlus /></Button></PopoverTrigger>
      <PopoverContent className="w-auto flex-row gap-1 p-1">
        {reactions.map(([kind, symbol, label]) =>
          <Button key={kind} variant={mine(kind) ? 'secondary' : 'ghost'} size="sm" aria-label={label}
            aria-pressed={mine(kind)} disabled={busy} onClick={() => toggle(kind)}>{symbol}</Button>)}
      </PopoverContent>
    </Popover>}
    {reactions.map(([kind, symbol, label]) => {
      const users = people(kind)
      if (!users.length) return null
      return <Button key={kind} variant={mine(kind) ? 'secondary' : 'outline'} size="xs" className="rounded-full"
        aria-label={label + ' · ' + users.length} title={users.map(p => p.name).join(', ')} aria-pressed={mine(kind)}
        disabled={busy || !pull.canComment} onClick={() => toggle(kind)}>{symbol} {users.length}</Button>
    })}
  </div>
}
