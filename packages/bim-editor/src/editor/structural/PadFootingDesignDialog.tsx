'use client'

import { useMemo, useRef, useState } from 'react'
import type { ModelState } from '@permitzip/bim-kernel'
import { NativeSelect } from '@permitzip/bim-ui'
import { padCheckStatus, type PadApplyPlan } from '@permitzip/bim-pack-structural'
import { Alert, AlertDescription, AlertTitle } from '../../ui/alert'
import { Badge } from '../../ui/badge'
import { Button } from '../../ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../../ui/dialog'
import { Field, FieldGroup, FieldLabel } from '../../ui/field'
import { Input } from '../../ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../../ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../../ui/tabs'
import type { SubmitCommand } from '../views-sheets/types'
import {
  CALC_VERSION,
  PAD_SECTIONS,
  REACTION_FIELDS,
  applyCommand,
  draftOf,
  emptyReaction,
  existingOf,
  freshDraft,
  methodologyOf,
  planApply,
  runPad,
  storedOf,
  unitOf,
  type DraftReaction,
  type PadAction,
  type PadDraft,
  type PadRun,
  type PadTarget,
  type ReactionKey,
  type Units,
} from './pad-footing-design'

export interface PadFootingDesignDialogProps {
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly model: ModelState
  readonly target: PadTarget
  readonly editBlocked: string | null
  readonly submit: SubmitCommand
  /** The clock for the stored record (tests pass a fixed one). */
  readonly now?: () => string
}

const statusVariant = (status: string): 'default' | 'secondary' | 'destructive' | 'outline' => (status === 'PASS' ? 'default' : status === 'FAIL' ? 'destructive' : 'secondary')
const fmt = (v: number | null | undefined, digits = 2): string => (v === null || v === undefined || !Number.isFinite(v) ? '—' : v.toFixed(digits))

/**
 * Design pad footing: the engineer's inputs for one gravity column on an isolated
 * pad with a base plate and four anchor rods, Auto Design and Check Existing on
 * the pack's calc, the results with every check, and Apply as one undoable edit
 * after a confirmation that lists what will change. Nothing is written until
 * the engineer confirms.
 */
export function PadFootingDesignDialog({ open, onOpenChange, model, target, editBlocked, submit, now = () => new Date().toISOString() }: PadFootingDesignDialogProps) {
  const stored = useMemo(() => storedOf(model, target), [model, target])
  const initial = useMemo(() => (stored.record ? draftOf(stored.record.input) : freshDraft(model, target)), [stored.record, model, target])
  const dialog = useRef<HTMLDivElement>(null)
  const [draft, setDraft] = useState<PadDraft>(initial)
  // A preview belongs to one set of inputs on one revision. Never stamp an old
  // plan with a newer expectedHeadRevision after a collaborator edits the model.
  const [result, setResult] = useState<{ run: PadRun; draft: PadDraft; modelId: string; revision: ModelState['revision']; target: PadTarget } | null>(null)
  const current = result && result.modelId === model.modelId && result.revision === model.revision &&
    result.target.column === target.column && result.target.footing === target.footing && result.target.anchorAssembly === target.anchorAssembly
  const run = current && result.draft === draft ? result.run : null
  const [refusal, setRefusal] = useState<string | null>(null)
  const [plan, setPlan] = useState<PadApplyPlan | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [tab, setTab] = useState('inputs')
  const units: Units = draft.fields['units'] === 'si' ? 'si' : 'imperial'

  const setField = (path: string, value: string) => {
    setDraft((d) => ({ ...d, fields: { ...d.fields, [path]: value } }))
    setPlan(null)
  }
  const setReaction = (i: number, patch: Partial<DraftReaction> & { values?: Partial<Record<ReactionKey, string>> }) => {
    setDraft((d) => ({ ...d, reactions: d.reactions.map((r, j) => (j === i ? { ...r, ...patch, values: { ...r.values, ...(patch.values ?? {}) } } : r)) }))
    setPlan(null)
  }
  const go = (action: PadAction) => {
    const out = runPad(model, target, draft, action)
    setPlan(null)
    setNotice(null)
    if ('refused' in out) {
      setRefusal(out.refused)
      setResult(null)
      return
    }
    setRefusal(null)
    setResult({ run: out, modelId: model.modelId, revision: model.revision, target, draft })
    setTab('results')
    if (dialog.current) dialog.current.scrollTop = 0
  }
  const askApply = () => {
    if (!run) return
    const p = planApply(model, target, run, now())
    if ('refused' in p) {
      setRefusal(p.refused)
      return
    }
    setRefusal(null)
    setPlan(p)
  }
  const confirmApply = () => {
    if (!run || !plan) return
    const command = applyCommand(model, plan, run.detail.designId)
    if ('refused' in command) {
      setRefusal(command.refused)
      return
    }
    const why = submit(command, `Apply pad footing design ${run.detail.designId}`)
    if (why) {
      setRefusal(why)
      return
    }
    setPlan(null)
    setResult(null)
    setNotice(`Applied ${run.detail.designId} rev ${run.detail.revision} (${run.detail.status}) to footing ${plan.footing}. The calc record is stored with the model; any later edit to the footing, column or plate marks it stale.`)
  }
  const reset = () => {
    setDraft(initial)
    setTab('inputs')
    setResult(null)
    setPlan(null)
    setRefusal(null)
    setNotice(null)
  }

  const detail = run?.detail ?? null
  const existing = existingOf(model, target, units)
  const applyBlocked = editBlocked ?? (!detail ? 'Run Auto Design or Check Existing first.' : !detail.design ? `There is nothing to write: ${detail.status}.` : null)
  const checkBlocked = !target.footing || !target.anchorAssembly ? 'Needs the footing and its base plate assembly in the model.' : null

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent ref={dialog} className="max-h-[90vh] overflow-y-auto sm:max-w-6xl" data-testid="pad-footing-design-dialog">
        <DialogHeader>
          <DialogTitle>Design pad footing, base plate and anchor rods</DialogTitle>
          <DialogDescription>
            Column {target.column}
            {target.footing ? ` on footing ${target.footing}` : ', no footing yet'}
            {target.anchorAssembly ? ` with base plate assembly ${target.anchorAssembly}` : ''}. Gravity column on an isolated pad with four rods; reactions are yours, never read from the model.
          </DialogDescription>
        </DialogHeader>

        {stored.stale?.designed && (
          <Alert variant={stored.stale.stale ? 'destructive' : 'default'} data-testid="pad-stored-state" data-stale={stored.stale.stale ? 'true' : 'false'}>
            <AlertTitle>{stored.stale.stale ? 'Stored design is stale' : `Stored design ${stored.stale.stored.designId ?? ''} rev ${stored.stale.stored.revision ?? ''}: ${stored.stale.stored.status ?? ''}`}</AlertTitle>
            <AlertDescription>
              {stored.stale.reasons.join(' ')}
              {stored.record ? ` Saved ${stored.record.savedAt}; inputs restored from the stored calc record.` : ' No calc record is stored; enter the inputs.'}
              {stored.stale.stale ? ' Its status no longer applies: Recheck.' : ''}
            </AlertDescription>
          </Alert>
        )}

        {result && !run && <p role="status" className="text-sm">The inputs or model changed. Run the calculation again before applying.</p>}
        <Tabs value={tab === 'results' && !run ? 'inputs' : tab} onValueChange={setTab}>
          <TabsList>
            <TabsTrigger value="inputs">Inputs</TabsTrigger>
            <TabsTrigger value="reactions">Reaction sets ({draft.reactions.length})</TabsTrigger>
            <TabsTrigger value="results" disabled={!detail}>Results</TabsTrigger>
          </TabsList>

          <TabsContent value="inputs" className="space-y-4">
            {PAD_SECTIONS.map((section) => (
              <section key={section.id} className="space-y-2 rounded-md border p-4" data-testid={`pad-section-${section.id}`}>
                <h3 className="font-medium">{section.title}</h3>
                {section.note && <p className="text-sm text-muted-foreground">{section.note}</p>}
                <FieldGroup className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                  {section.fields.map((f) => {
                    const id = `pad-${f.path.replace(/\./g, '-')}`
                    const unit = unitOf(f, units)
                    const value = draft.fields[f.path] ?? ''
                    return (
                      <Field key={f.path}>
                        <FieldLabel htmlFor={id}>{f.label}{unit ? ` (${unit})` : ''}</FieldLabel>
                        {f.kind === 'enum' || f.kind === 'bool' ? (
                          <NativeSelect id={id} data-testid={id} value={value} onChange={(e) => setField(f.path, e.target.value)}>
                            <option value="">{f.kind === 'bool' ? 'Calc default' : 'Not given'}</option>
                            {f.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                          </NativeSelect>
                        ) : (
                          <Input id={id} data-testid={id} inputMode={f.kind === 'number' ? 'decimal' : 'text'} value={value} onChange={(e) => setField(f.path, e.target.value)} />
                        )}
                      </Field>
                    )
                  })}
                </FieldGroup>
              </section>
            ))}
          </TabsContent>

          <TabsContent value="reactions" className="space-y-3">
            <p className="text-sm text-muted-foreground">Service sets size the footing and check stability; strength sets check concrete, plate, welds and rods. Enter every component: a blank moment or uplift is not taken as zero. Moments, torsion and net uplift beyond the rods are reported UNSUPPORTED.</p>
            <Table data-testid="pad-reactions">
              <TableHeader>
                <TableRow>
                  <TableHead>Id</TableHead>
                  <TableHead>Label</TableHead>
                  <TableHead>Level</TableHead>
                  {REACTION_FIELDS.map((f) => <TableHead key={f.key}>{f.label} ({unitOf(f, units)})</TableHead>)}
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {draft.reactions.map((r, i) => (
                  <TableRow key={i} data-testid={`pad-reaction-${i}`}>
                    <TableCell><Input aria-label={`Reaction ${i + 1} id`} data-testid={`pad-reaction-${i}-id`} value={r.id} onChange={(e) => setReaction(i, { id: e.target.value })} /></TableCell>
                    <TableCell><Input aria-label={`Reaction ${i + 1} label`} value={r.label} onChange={(e) => setReaction(i, { label: e.target.value })} /></TableCell>
                    <TableCell>
                      <NativeSelect aria-label={`Reaction ${i + 1} level`} data-testid={`pad-reaction-${i}-level`} value={r.level} onChange={(e) => setReaction(i, { level: e.target.value === 'strength' ? 'strength' : 'service' })}>
                        <option value="service">Service</option>
                        <option value="strength">Strength (LRFD)</option>
                      </NativeSelect>
                    </TableCell>
                    {REACTION_FIELDS.map((f) => (
                      <TableCell key={f.key}><Input aria-label={`Reaction ${i + 1} ${f.label}`} data-testid={`pad-reaction-${i}-${f.key}`} inputMode="decimal" value={r.values[f.key]} onChange={(e) => setReaction(i, { values: { ...r.values, [f.key]: e.target.value } })} /></TableCell>
                    ))}
                    <TableCell><Button variant="ghost" size="sm" onClick={() => setDraft((d) => ({ ...d, reactions: d.reactions.filter((_, j) => j !== i) }))}>Remove</Button></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <div className="flex gap-2">
              <Button variant="outline" data-testid="pad-add-service" onClick={() => setDraft((d) => ({ ...d, reactions: [...d.reactions, emptyReaction(d.reactions.filter((r) => r.level === 'service').length + 1, 'service')] }))}>Add service set</Button>
              <Button variant="outline" data-testid="pad-add-strength" onClick={() => setDraft((d) => ({ ...d, reactions: [...d.reactions, emptyReaction(d.reactions.filter((r) => r.level === 'strength').length + 1, 'strength')] }))}>Add strength set</Button>
            </div>
          </TabsContent>

          <TabsContent value="results" className="space-y-4">
            {detail && run && <PadResults run={run} existing={existing} />}
          </TabsContent>
        </Tabs>

        {refusal && (
          <Alert variant="destructive" data-testid="pad-refusal">
            <AlertTitle>Not run</AlertTitle>
            <AlertDescription>{refusal}</AlertDescription>
          </Alert>
        )}
        {notice && (
          <Alert data-testid="pad-notice">
            <AlertTitle>Applied</AlertTitle>
            <AlertDescription>{notice}</AlertDescription>
          </Alert>
        )}
        {plan && run && (
          <Alert data-testid="pad-confirm">
            <AlertTitle>Apply {run.detail.designId} ({run.detail.status}) as one undoable edit?</AlertTitle>
            <AlertDescription>
              <ul className="list-disc pl-5">
                {plan.written.map((w) => <li key={w}>{w}</li>)}
              </ul>
              <p className="mt-2">Elements keep their ids, links, supports and anchors; nothing is deleted. Writing a design does not make it pass: the stored status is this run’s.</p>
              <div className="mt-2 flex gap-2">
                <Button data-testid="pad-confirm-apply" onClick={confirmApply}>Confirm apply</Button>
                <Button variant="outline" onClick={() => setPlan(null)}>Back</Button>
              </div>
            </AlertDescription>
          </Alert>
        )}

        <DialogFooter className="flex flex-wrap gap-2 sm:justify-between">
          <div className="flex flex-wrap gap-2">
            <Button data-testid="pad-auto" onClick={() => go('auto')}>Auto Design</Button>
            <Button variant="outline" data-testid="pad-check" disabled={!!checkBlocked} title={checkBlocked ?? undefined} onClick={() => go('check')}>Check Existing</Button>
            <Button variant="outline" data-testid="pad-recheck" disabled={!!checkBlocked || !stored.stale?.designed} title={checkBlocked ?? (!stored.stale?.designed ? 'No stored design to recheck.' : undefined)} onClick={() => go('check')}>Recheck</Button>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" data-testid="pad-reset" onClick={reset}>Reset</Button>
            <Button variant="outline" data-testid="pad-cancel" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button data-testid="pad-apply" disabled={!!applyBlocked} title={applyBlocked ?? undefined} onClick={askApply}>Apply to model…</Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function PadResults({ run, existing }: { readonly run: PadRun; readonly existing: Readonly<Record<string, string>> }) {
  const d = run.detail
  const g = d.design
  const si = d.units === 'si'
  const L = si ? 'm' : 'ft'
  const s = si ? 'mm' : 'in.'
  const proposed: readonly (readonly [string, string, string | undefined])[] = g
    ? [
        ['Footing plan', `${fmt(g.footing.widthX, si ? 3 : 2)} × ${fmt(g.footing.widthY, si ? 3 : 2)} ${L}`, existing['footing']],
        ['Footing thickness', `${fmt(g.footing.thickness, si ? 0 : 1)} ${s}`, existing['thickness']],
        ['Bottom bars', `x ${g.footing.barsX.count} ${g.footing.barsX.size}; y ${g.footing.barsY.count} ${g.footing.barsY.size}`, existing['bars']],
        ['Base plate N × B × t', `${fmt(g.plate.n, si ? 0 : 3)} × ${fmt(g.plate.b, si ? 0 : 3)} × ${fmt(g.plate.thickness, si ? 0 : 3)} ${s} ${g.plate.grade}`, existing['plate']],
        ['Anchor rods', `${g.anchors.count} × ${g.anchors.label} ${g.anchors.grade} at ${fmt(g.anchors.spacingN, si ? 0 : 2)} × ${fmt(g.anchors.spacingB, si ? 0 : 2)} ${s}`, existing['rods']],
        ['Embedment hef', g.anchors.embedment === null ? '—' : `${fmt(g.anchors.embedment, si ? 0 : 2)} ${s}`, existing['embedment']],
        ['Weld', `${fmt(g.plate.weld, si ? 0 : 4)} ${s} fillet`, undefined],
        ['Locks kept', g.locked.length ? g.locked.join(', ') : 'none', undefined],
      ]
    : []
  return (
    <div className="space-y-4" data-testid="pad-results" data-status={d.status}>
      <div className="flex flex-wrap items-center gap-3">
        <Badge variant={statusVariant(d.status)} data-testid="pad-status">{d.status}</Badge>
        <span className="text-sm">{run.action === 'auto' ? 'Auto Design' : 'Check Existing'} · {d.designId} rev {d.revision} · {d.checks.length} checks</span>
        {d.governing && <span className="text-sm" data-testid="pad-governing">Governing: {d.governing.label}{d.governing.set ? ` (${d.governing.set})` : ''}, utilisation {d.governing.utilisation.toFixed(3)}</span>}
      </div>
      {d.statusReasons.length > 0 && <p className="text-sm text-muted-foreground">{d.statusReasons.join(' ')}</p>}
      {proposed.length > 0 && (
        <Table data-testid="pad-proposed">
          <TableHeader><TableRow><TableHead>Item</TableHead><TableHead>{run.action === 'auto' ? 'Proposed' : 'Checked'}</TableHead><TableHead>In the model now</TableHead></TableRow></TableHeader>
          <TableBody>{proposed.map(([k, v, e]) => <TableRow key={k}><TableCell>{k}</TableCell><TableCell>{v}</TableCell><TableCell>{e ?? '—'}</TableCell></TableRow>)}</TableBody>
        </Table>
      )}
      <Table data-testid="pad-checks">
        <TableHeader>
          <TableRow><TableHead>Check</TableHead><TableHead>Set</TableHead><TableHead>Demand</TableHead><TableHead>Capacity</TableHead><TableHead>Unit</TableHead><TableHead>Utilisation</TableHead><TableHead>Result</TableHead><TableHead>Basis</TableHead></TableRow>
        </TableHeader>
        <TableBody>
          {d.checks.map((c) => (
            <TableRow key={c.key} data-testid={`pad-check-${c.key}`} data-status={padCheckStatus(c)}>
              <TableCell>{c.label}</TableCell>
              <TableCell>{c.set ?? '—'}</TableCell>
              <TableCell>{fmt(c.demand)}</TableCell>
              <TableCell>{fmt(c.capacity)}</TableCell>
              <TableCell>{c.unit}</TableCell>
              <TableCell>{fmt(c.utilisation, 3)}</TableCell>
              <TableCell>{({ pass: 'Pass', fail: 'Fail', unverified: 'Unverified' })[padCheckStatus(c)]}</TableCell>
              <TableCell className="text-xs text-muted-foreground">{c.methods.map((m) => m.reference).join('; ')}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <PadList title="Failures" items={d.failures} testId="pad-failures" />
      <PadList title="Missing inputs" items={d.missing} testId="pad-missing" />
      <PadList title="Unsupported" items={d.unsupported} testId="pad-unsupported" />
      <PadList title="Unverified" items={[...d.unverified.map((u) => `${u.method} (${u.reference}): ${u.toConfirm}`), ...d.unverifiedInputs]} testId="pad-unverified" />
      <PadList title="Read from the model" items={run.read} testId="pad-read" />
      <PadList title="Notes" items={[...run.notes, ...d.notes]} testId="pad-notes" />
      <p className="text-xs text-muted-foreground" data-testid="pad-methodology">{methodologyOf(d)} Calc version {CALC_VERSION}. Not a licensed engineer’s seal: the engineer of record reviews and stamps the issued calculation.</p>
    </div>
  )
}

function PadList({ title, items, testId }: { readonly title: string; readonly items: readonly string[]; readonly testId: string }) {
  if (items.length === 0) return null
  return (
    <section className="space-y-1" data-testid={testId}>
      <h4 className="text-sm font-medium">{title}</h4>
      <ul className="list-disc pl-5 text-sm">{items.map((t, i) => <li key={i}>{t}</li>)}</ul>
    </section>
  )
}
