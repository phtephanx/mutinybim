'use client'

import { useId, useState } from 'react'
import { branchApprovalsOf, type BranchApprovals, type ModelState } from '@permitzip/bim-kernel'
import { Alert, AlertDescription, Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Field, Label, NativeSelect } from '@permitzip/bim-ui'
import { usePortalContainer } from '../../ui/overlay-boundary'

export interface BranchApprovalControl {
  /** The confirmed Main model only. A preview or a branch snapshot can carry a different rule. */
  readonly main: ModelState
  readonly pending: boolean
  readonly submit: (rule: BranchApprovals) => string | null
}

export function BranchApprovalDialog({ main, pending, submit, onClose }: BranchApprovalControl & { onClose: () => void }) {
  const portal = usePortalContainer()
  const id = useId()
  const current = branchApprovalsOf(main.settings)
  const [draft, setDraft] = useState<{ revision: number; rule: BranchApprovals } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const stale = draft && draft.revision !== main.revision
  const choice = draft && !stale ? draft.rule : current
  const unattended = choice === 'none'
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent container={portal}>
        <DialogHeader>
          <DialogTitle>Branch approvals</DialogTitle>
          <DialogDescription>Applies to all eligible development branches in this model. Main, proposals to Main, closing a branch, exports and sign-offs still require approval.</DialogDescription>
        </DialogHeader>
        <p className="text-sm font-medium">Saved rule on Main · Rev {main.revision} · {current === 'none' ? 'unattended work allowed' : 'approval at each step'}</p>
        <Field>
          <Label htmlFor={id}>Agent work on development branches</Label>
          <NativeSelect id={id} value={choice} disabled={pending} onChange={(event) => {
            setError(null)
            setDraft({ rule: event.currentTarget.value === 'none' ? 'none' : 'each_step', revision: main.revision })
          }}>
            <option value="each_step">Ask at each step (default)</option>
            <option value="none">Allow unattended work</option>
          </NativeSelect>
        </Field>
        {unattended && <Alert variant="destructive"><AlertDescription>
          Authorized editors’ agents can edit and delete model elements, merge between branches and rebase without asking each time. This includes future eligible branches. Private, shop and submittal copies still require approval.
        </AlertDescription></Alert>}
        {pending ? <p role="status">Waiting for Main to confirm your edits…</p> : stale ? <p role="alert">Main changed. Review the saved rule and choose again.</p> : error && <p role="alert">{error}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Close</Button>
          <Button disabled={pending || current === choice} onClick={() => {
            if (pending || current === choice) return
            const refusal = submit(choice)
            setError(refusal)
            setDraft(null)
          }}>{unattended ? 'Allow unattended work' : 'Require approval at each step'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
