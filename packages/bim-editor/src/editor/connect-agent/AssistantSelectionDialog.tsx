'use client'

import { useState } from 'react'
import type { AssistantSelectionContext } from '@permitzip/bim-kernel'
import { Alert, AlertDescription, Badge, Button, Label, Textarea } from '@permitzip/bim-ui'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../../ui/dialog'
import { assistantSelectionPrompt } from './selection-context'

/** Neither opening this sheet nor copying it sends anything to an assistant or changes the model. */
export function AssistantSelectionDialog({ context, blocked, onClose, draft }: {
  readonly context: AssistantSelectionContext
  readonly blocked: () => string | null
  readonly onClose: () => void
  readonly draft?: (text: string) => void
}) {
  const [notice, setNotice] = useState<{ kind: 'copied' | 'error'; text: string } | null>(null)
  const text = assistantSelectionPrompt(context)
  const openDraft = () => {
    const why = blocked()
    if (why) { setNotice({ kind: 'error', text: why }); return }
    draft?.(text)
    onClose()
  }
  const copy = async () => {
    const why = blocked()
    if (why) { setNotice({ kind: 'error', text: why }); return }
    try {
      await navigator.clipboard.writeText(text)
      setNotice({ kind: 'copied', text: 'Copied. Paste it into your connected assistant and add your request.' })
    } catch (err) {
      console.error('[assistant selection] writing the clipboard failed', err)
      setNotice({ kind: 'error', text: "The browser couldn't copy it. Select the draft below and copy it yourself." })
    }
  }
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent data-testid="assistant-selection-dialog">
        <DialogHeader>
          <DialogTitle>Ask assistant about selection</DialogTitle>
          <DialogDescription>The draft includes the project, model, branch, revision, view and selected IDs. It omits geometry and properties. A connected assistant can read records within its existing access. Nothing is sent or changed here.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap gap-2">
          <Badge variant="secondary">{context.element_ids.length} selected</Badge>
          <Badge variant="secondary">Rev {context.revision}</Badge>
          <Badge variant="secondary">{context.branch_id ?? 'Main'}</Badge>
        </div>
        <Label htmlFor="assistant-selection-draft">Draft for a connected assistant</Label>
        <Textarea id="assistant-selection-draft" className="font-mono" readOnly rows={8} value={text} />
        {notice?.kind === 'error' ? <Alert variant="destructive"><AlertDescription>{notice.text}</AlertDescription></Alert> : null}
        {notice?.kind === 'copied' ? <p role="status">{notice.text}</p> : null}
        <DialogFooter>
          <Button variant="outline" onClick={() => void copy()}>Copy draft</Button>
          {draft ? <Button onClick={openDraft}>Open assistant draft</Button> : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
