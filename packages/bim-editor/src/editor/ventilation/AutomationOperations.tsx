'use client'
// SPDX-License-Identifier: Apache-2.0
import { useId, useMemo, useState } from 'react'
import { asElementId } from '@permitzip/bim-kernel'
import { type AlarmRow, type reviewRtu, type SequenceProgram, simulateRtu, STEP } from '@permitzip/bim-pack-mechanical'
import { Alert, Badge, Button, Card, Field, FieldHint, Label, NativeSelect, Textarea } from '@permitzip/bim-ui'
import type { RailSectionProps } from '../contributions/types'

type Review = NonNullable<ReturnType<typeof reviewRtu>>
type Operation = Review['operation']
type Units = ReadonlyMap<string, string>
type Scenario = Operation['tests'][number]
type Simulation = ReturnType<typeof simulateRtu>
type Mode = 'alarms' | 'trends' | 'scenarios'

function display(value: number | boolean | string | null, unit?: string): string {
  if (value === null) return 'No reading'
  if (typeof value === 'boolean') return unit?.split('/')[Number(value)] ?? (value ? 'On' : 'Off')
  return typeof value === 'number' && unit ? value + ' ' + unit : String(value)
}

/** A step's words while they are edited. */
export type StepDraft = { readonly stepId: string; readonly text: string } | null

/** The unit's steps as BA-102 prints them. The words are edited here; the values in them come from the model. */
export function SequenceReview({ program, schedule, onProof, blocked, submit, draft, onEdit: setDraft }: {
  program: SequenceProgram | null; schedule: string; onProof: () => void
  blocked: string | null; submit: RailSectionProps['onCommand']
  draft: StepDraft; onEdit: (draft: StepDraft) => void
}) {
  const id = useId()
  const [failure, setFailure] = useState<string | null>(null)
  function save() {
    if (!draft || !submit || blocked) return
    const error = submit({ type: 'set_element_values', elementIds: [asElementId(draft.stepId)], values: { [STEP.text]: draft.text.trim() } }, 'Edit sequence step')
    setFailure(error)
    if (!error) setDraft(null)
  }
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">Sequence of operation</h3>
        <Button variant="outline" size="sm" onClick={onProof}>Check fan proof</Button>
      </div>
      <FieldHint>Operating schedule · {schedule || 'Unspecified'}</FieldHint>
      {!program?.steps.length && <FieldHint>No sequence steps yet. Ask the assistant to add a starter sequence for this unit.</FieldHint>}
      <ol className="grid gap-3 @[580px]:grid-cols-2">
        {program?.steps.map(({ step, text, problems }, i) => {
          const editing = draft?.stepId === step.id
          return (
            <li key={step.id} className="flex flex-col gap-1 border-t border-(--mutiny-border) pt-2 leading-relaxed">
              <div className="flex items-start justify-between gap-2">
                <h4 className="font-semibold"><span className="mr-2 text-(--mutiny-muted)">{String(i + 1).padStart(2, '0')}</span>{step.title}</h4>
                {!editing && <Button variant="ghost" size="sm" disabled={!!blocked || !!draft} aria-label={'Edit ' + step.title}
                  onClick={() => { setFailure(null); setDraft({ stepId: step.id, text: step.text }) }}>Edit</Button>}
              </div>
              {editing ? <>
                <Label htmlFor={id + step.id} className="sr-only">Step text</Label>
                <Textarea id={id + step.id} value={draft.text} maxLength={400} rows={6} className="text-xs"
                  onChange={e => setDraft({ stepId: step.id, text: e.target.value })} />
                <FieldHint>A name in braces reads the model, like {'{proof.setpoint}'}. Change the value itself on the points list.</FieldHint>
                {failure && <Alert variant="destructive">{failure}</Alert>}
                <div className="flex gap-2">
                  <Button size="sm" disabled={!!blocked || !draft.text.trim()} onClick={save}>Save step</Button>
                  <Button size="sm" variant="outline" onClick={() => { setFailure(null); setDraft(null) }}>Discard step</Button>
                </div>
              </> : <p>{text}</p>}
              {problems.map(p => <FieldHint key={p.message}>{p.message}</FieldHint>)}
            </li>
          )
        })}
      </ol>
    </>
  )
}

function AlarmSchedule({ rows }: { rows: readonly AlarmRow[] }) {
  return (
    <div className="grid gap-2 @[580px]:grid-cols-2">
      {rows.map(a => (
        <Card key={a.key} className="gap-1 p-2.5">
          <div className="flex flex-wrap items-center justify-between gap-1">
            <strong>{a.tag}</strong>
            <Badge variant="secondary">{a.priority}</Badge>
          </div>
          <p>{a.trigger}</p>
          <p><strong>Response</strong> · {a.response}</p>
        </Card>
      ))}
    </div>
  )
}

function TrendSchedule({ rows }: { rows: Operation['trends'] }) {
  return (
    <table className="w-full text-left tabular-nums">
      <caption className="sr-only">Proposed trend log settings</caption>
      <thead className="text-(--mutiny-muted)">
        <tr><th>Point</th><th>Sampling</th><th className="text-right">Keep</th></tr>
      </thead>
      <tbody>
        {rows.map(t => (
          <tr key={t.tag} className="border-b border-(--mutiny-border)">
            <th className="py-1.5 pr-2 font-medium">{t.tag}</th>
            <td className="py-1.5">{t.method.replaceAll('_', ' ')}{t.intervalSec > 0 && ' · ' + t.intervalSec + ' s'}</td>
            <td className="py-1.5 text-right">{t.retentionDays} d</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function Events({ events }: { events: Simulation['events'] }) {
  if (!events.length) return <FieldHint>No simulated alarm events in this scenario.</FieldHint>
  return (
    <ol className="flex flex-col gap-2" aria-label="Simulated alarm events">
      {events.map((e, i) => (
        <li key={i} className="flex flex-wrap items-baseline gap-2">
          <span className="tabular-nums text-(--mutiny-muted)">{e.atSec} s</span>
          <strong>{e.id}</strong><Badge variant="outline">{e.state}</Badge>
        </li>
      ))}
    </ol>
  )
}

function Samples({ samples, units }: { samples: Simulation['samples']; units: Units }) {
  const [selection, setSelection] = useState('')
  const tags = [...new Set(samples.map(s => s.tag))]
  const tag = tags.find(t => t === selection) ?? tags[0]
  if (!tag) return <FieldHint>No simulated readings in this scenario.</FieldHint>
  return (
    <>
      <NativeSelect aria-label="Trend point" value={tag} className="h-8 text-xs" onChange={e => setSelection(e.target.value)}>
        {tags.map(t => <option key={t}>{t}</option>)}
      </NativeSelect>
      <table className="w-full text-left tabular-nums">
        <caption className="sr-only">Simulated readings for {tag}</caption>
        <thead className="text-(--mutiny-muted)"><tr><th>Time</th><th>Value</th><th>Quality</th></tr></thead>
        <tbody>
          {samples.filter(s => s.tag === tag).map((s, i) => (
            <tr key={i} className="border-b border-(--mutiny-border)">
              <td className="py-1">{s.atSec} s</td><td>{display(s.value, units.get(s.tag))}</td><td>{s.quality}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  )
}

function Steps({ scenario, steps, units }: { scenario: Scenario; steps: Simulation['steps']; units: Units }) {
  return (
    <>
      <Card className="gap-2 p-3">
        <div className="flex flex-wrap items-center justify-between gap-1">
          <h4 className="font-semibold">Offline result</h4>
          <Badge variant={scenario.passed ? 'outline' : 'destructive'}>{scenario.passed ? 'Passed' : 'Failed'}</Badge>
        </div>
        <p>{scenario.procedure}</p>
        <p><strong>Expected</strong> · {scenario.expected}</p>
        <p><strong>Simulated</strong> · {scenario.actual}</p>
      </Card>
      <div>
        <h4 className="mb-1 font-semibold">Step history</h4>
        {steps.map((step, i) => (
          <details key={i} open={i === steps.length - 1} className="border-t border-(--mutiny-border) py-2">
            <summary className="cursor-pointer">
              <span className="mr-2 tabular-nums text-(--mutiny-muted)">{step.atSec} s</span>
              {step.mode.replaceAll('_', ' ')}
            </summary>
            <dl className="mt-1.5 grid grid-cols-[1fr_auto] gap-1 tabular-nums">
              {Object.entries(step.outputs).map(([tag, value]) => (
                <div key={tag} className="contents"><dt>{tag}</dt><dd className="text-right">{display(value, units.get(tag))}</dd></div>
              ))}
            </dl>
          </details>
        ))}
      </div>
    </>
  )
}

/** All data here belongs to the chosen offline scenario, including alarm and trend history. */
export function OperationReview({ review, program, mode, selectedId, onSelect }: {
  review: Review; program: SequenceProgram | null; mode: Mode; selectedId: string; onSelect: (id: string) => void
}) {
  const id = useId()
  const { operation } = review
  const units = new Map(operation.trends.map(t => [t.tag, t.unit]))
  const scenario = operation.tests.find(t => t.id === selectedId) ?? operation.tests[0]
  const scenarioId = scenario?.id
  const result = useMemo(() => scenarioId && simulateRtu(scenarioId), [scenarioId])
  const covered = program?.coverage.covered === true
  return (
    <>
      {!covered && <FieldHint>Not simulated for {review.mark}. The scenarios below run one example unit{program?.coverage.reasons.length ? ': ' + program.coverage.reasons.slice(0, 3).join('; ') : ''}.</FieldHint>}
      {scenario && result && <>
        <Field>
          <Label htmlFor={id} className="text-xs font-semibold">Offline scenario</Label>
          <NativeSelect id={id} value={scenario.id} className="h-8 text-xs" onChange={e => onSelect(e.target.value)}>
            {operation.tests.map(test => <option key={test.id} value={test.id}>{test.title}</option>)}
          </NativeSelect>
          <FieldHint>Simulated data only. Field records stay separate.</FieldHint>
        </Field>
        <div className="grid items-start gap-3 @[560px]:grid-cols-2">
          {mode === 'scenarios' && (
            <div className="flex min-w-0 flex-col gap-3">
              <Steps key={scenario.id} scenario={scenario} steps={result.steps} units={units} />
            </div>
          )}
          <div className="flex min-w-0 flex-col gap-2">
            {mode !== 'trends' && <>
              <h4 className="font-semibold">Event history</h4>
              <Events events={result.events} />
            </>}
            {mode !== 'alarms' && <>
              <h4 className="font-semibold">Trend history</h4>
              <Samples samples={result.samples} units={units} />
            </>}
          </div>
          {mode !== 'scenarios' && <p className="hidden leading-relaxed @[560px]:block">{scenario.procedure}</p>}
        </div>
      </>}
      {mode !== 'scenarios' && <>
        <h3 className="font-semibold">{mode === 'alarms' ? 'Alarm schedule' : 'Trend schedule'}</h3>
        {mode === 'alarms' ? <AlarmSchedule rows={program?.alarms ?? []} /> : <TrendSchedule rows={operation.trends} />}
      </>}
    </>
  )
}
