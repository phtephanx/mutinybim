'use client'
// SPDX-License-Identifier: Apache-2.0
import { useId, useState } from 'react'
import { Download } from 'lucide-react'
import type { SequenceProgram } from '@permitzip/bim-pack-mechanical'
import { Alert, Badge, Button, Card, Field, FieldHint, Input, Label, NativeSelect, Textarea } from '@permitzip/bim-ui'
import { newElementId } from '../placement'
import type { RailSectionProps } from '../contributions/types'

type FieldEntry = {
  unitId: string
  basis: string
  testKey: string
  witness: string
  date: string
  result: 'pass' | 'fail' | ''
  observation: string
}
export type FieldDraft = FieldEntry | null

/** Field data is always entered by a person. A simulation can supply the procedure, never an observation or result. */
export function CommissioningReview({ program, blocked, submit, draft, onEdit, selectedId, onSelect, download }: {
  program: SequenceProgram | null
  blocked: string | null
  submit: RailSectionProps['onCommand']
  draft: FieldDraft
  onEdit: (entry: FieldDraft) => void
  selectedId: string
  onSelect: (testId: string) => void
  download: () => void
}) {
  const id = useId()
  const [failure, setFailure] = useState<string | null>(null)
  const commissioning = program?.tests ?? []
  const test = commissioning.find(t => t.key === (draft?.testKey ?? selectedId)) ?? commissioning.find(t => t.category === 'Functional') ?? commissioning[0]
  if (!program || !test) return <FieldHint>No checks are defined for this system.</FieldHint>
  const groups = [...new Set(commissioning.map(c => c.category))]
  const checks = commissioning.filter(c => c.category === test.category)
  const past = test.history
  const currentPasses = commissioning.filter(c => c.status === 'pass').length
  const { unitId } = program
  const cannotPass = draft?.result === 'pass' && test.open.length > 0
  const stale = draft && (draft.unitId !== unitId || draft.basis !== test.basis || draft.testKey !== test.key)
  const reason = blocked || (stale ? 'The design changed. Discard this draft and review the current design.' : null)
  const complete = !cannotPass && draft && draft.witness.trim() && draft.date && draft.result && draft.observation.trim()

  function update(fields: Partial<Pick<FieldEntry, 'witness' | 'date' | 'result' | 'observation'>>) {
    if (!test || reason) return
    setFailure(null)
    const entry = draft ?? { unitId, basis: test.basis, testKey: test.key, witness: '', date: '', result: '' as const, observation: '' }
    onEdit({ ...entry, ...fields })
  }
  function save() {
    if (!submit || reason || !complete || !draft?.result) return
    const error = submit({
      type: 'mechanical.record_sequence_test', id: newElementId('sqt'), ...draft, result: draft.result,
      witness: draft.witness.trim(), observation: draft.observation.trim(),
    }, 'Record field check')
    setFailure(error)
    if (!error) onEdit(null)
  }

  return (
    <>
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold">Commissioning</h3>
          <Badge variant="outline">{currentPasses}/{commissioning.length} passed</Badge>
          <Button variant="outline" size="sm" onClick={download} disabled={!!draft}>
            <Download aria-hidden /> Download field log
          </Button>
        </div>
        <FieldHint className="mt-1">Self-reported field records only. Offline tests never complete this checklist.</FieldHint>
      </div>
      <div className="grid gap-2 @[550px]:grid-cols-[12rem_1fr]">
        <Field>
          <Label htmlFor={id + '-group'} className="text-xs">Checklist category</Label>
          <NativeSelect id={id + '-group'} value={test.category} disabled={!!draft} className="h-8 text-xs"
            onChange={e => {
              const first = commissioning.find(c => c.category === e.target.value)
              if (first) { setFailure(null); onSelect(first.key) }
            }}>
            {groups.map(group => {
              const rows = commissioning.filter(c => c.category === group)
              return <option key={group} value={group}>{group} · {rows.filter(c => c.status === 'pass').length}/{rows.length}</option>
            })}
          </NativeSelect>
        </Field>
        <Field className="min-w-0">
          <Label htmlFor={id + '-test'} className="text-xs">Field checklist</Label>
          <NativeSelect id={id + '-test'} value={test.key} disabled={!!draft} className="h-8 text-xs"
            onChange={e => { setFailure(null); onSelect(e.target.value) }}>
            {checks.map(t => <option key={t.key} value={t.key}>{t.title} · {t.status}</option>)}
          </NativeSelect>
        </Field>
      </div>
      <div className="grid items-start gap-3 @[550px]:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-2">
          <Card className="gap-2 p-3">
            <h4 className="font-semibold">{test.title}</h4>
            <Badge className="w-fit capitalize" variant={test.status === 'fail' ? 'destructive' : 'secondary'}>{test.status}</Badge>
            <p>{test.procedure}</p>
            <p><strong>Expected</strong> · {test.expected}</p>
            {test.category === 'Functional' && <FieldHint>Offline simulation · {test.simulated ?? 'not simulated'}</FieldHint>}
          </Card>
          <h4 className="font-semibold">Field history ({past.length})</h4>
          {!past.length && <FieldHint>No field observations recorded.</FieldHint>}
          {[...past].reverse().map((entry, i) => (
            <div key={i} className="flex flex-col gap-1 border-t border-(--mutiny-border) pt-2">
              <div className="flex flex-wrap items-center gap-2">
                <Badge className="capitalize" variant={entry.result === 'fail' ? 'destructive' : 'outline'}>{entry.result}</Badge>
                <span>{entry.date}</span>
              </div>
              <strong>{entry.witness}</strong>
              <p className="whitespace-pre-wrap">{entry.observation}</p>
              {!entry.current && <FieldHint>Earlier design</FieldHint>}
            </div>
          ))}
        </div>
        <div className="flex min-w-0 flex-col gap-2">
          <h4 className="font-semibold">{past.length ? 'Record a retest' : 'Record a field check'}</h4>
          {reason && <FieldHint>{reason}</FieldHint>}
          <Field>
            <Label className="text-xs" htmlFor={id + '-witness'}>Witness</Label>
            <Input id={id + '-witness'} maxLength={120} value={draft?.witness ?? ''} disabled={!!reason} className="h-8 text-xs"
              onChange={e => update({ witness: e.target.value })} />
          </Field>
          <Field>
            <Label className="text-xs" htmlFor={id + '-date'}>Field test date</Label>
            <Input id={id + '-date'} type="date" value={draft?.date ?? ''} disabled={!!reason} className="h-8 text-xs"
              onChange={e => update({ date: e.target.value })} />
          </Field>
          <Field>
            <Label className="text-xs" htmlFor={id + '-result'}>Observed result</Label>
            <NativeSelect id={id + '-result'} value={draft?.result ?? ''} disabled={!!reason} className="h-8 text-xs"
              onChange={e => update({ result: e.target.value as FieldEntry['result'] })}>
              <option value="">Choose a result</option><option value="pass">Pass</option><option value="fail">Fail</option>
            </NativeSelect>
          </Field>
          <Field>
            <Label className="text-xs" htmlFor={id + '-observed'}>Field observation</Label>
            <Textarea id={id + '-observed'} maxLength={400} value={draft?.observation ?? ''} disabled={!!reason} className="text-xs"
              placeholder="What happened on site?" onChange={e => update({ observation: e.target.value })} />
          </Field>
          {cannotPass && <FieldHint>This can’t pass yet: {test.open[0]}.</FieldHint>}
          {failure && <Alert variant="destructive">{failure}</Alert>}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" className="flex-1" disabled={!!reason || !complete} onClick={save}>{past.length ? 'Save retest' : 'Save field check'}</Button>
            {draft && <Button size="sm" variant="outline" onClick={() => { setFailure(null); onEdit(null) }}>Discard</Button>}
          </div>
        </div>
      </div>
    </>
  )
}
