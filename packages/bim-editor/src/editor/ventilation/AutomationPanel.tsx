'use client'
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useId, useMemo, useState } from 'react'
import { CircuitBoard, Download, LocateFixed, Maximize2, X } from 'lucide-react'
import { asElementId, elementsOfKind } from '@permitzip/bim-kernel'
import { controlEquipment, exhaustFans, fieldLogCsv, reviewRtu, sequenceProgramOf, type FanProofInput, type RtuChanges } from '@permitzip/bim-pack-mechanical'
import {
  Alert, AlertDescription, AlertTitle, Badge, Button, Card, Empty, EmptyDescription, EmptyTitle,
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, Field, FieldHint, Input, Label, NativeSelect,
  Spinner, Switch, ToggleGroup, ToggleGroupItem, Tooltip, TooltipContent, TooltipTrigger,
} from '@permitzip/bim-ui'
import type { RailSectionProps } from '../contributions/types'

import { AutomationDrawings } from './AutomationDrawings'
import { BacnetMapping, validInstance } from './AutomationBacnet'
import { CommissioningReview, type FieldDraft } from './AutomationCommissioning'
import { OperationReview, SequenceReview, type StepDraft } from './AutomationOperations'

const sections = {
  system: 'System', points: 'Points', bacnet: 'BACnet', sequence: 'Sequence',
  alarms: 'Alarms', trends: 'Trends', proof: 'Proof', commissioning: 'Commissioning',
} as const
type Section = keyof typeof sections
type Review = NonNullable<ReturnType<typeof reviewRtu>>
const initialProof: FanProofInput = { request: true, feedback: 'unknown', delayElapsed: false }
/** The unit last viewed in each open model. Closing the panel unmounts it. */
const lastViewed = new Map<string, string>()
const flow = (cfm: number | null) => cfm == null ? '—' : cfm.toLocaleString('en-US', { maximumFractionDigits: 1 })

function downloadCsv(review: Review, kind: 'points' | 'bacnet' | 'field-log', csv = kind === 'bacnet' ? review.bacnet.csv : review.csv) {
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = review.mark.replace(/[^\w.-]/g, '_') + '-' + kind + '.csv'
  link.click()
  setTimeout(URL.revokeObjectURL.bind(URL, url), 1000)
}

/** The rail edits the same assignments as scripts. Proof inputs only feed the offline read. */
export function AutomationPanel({ model, error, onClose, onCommand, canEdit, blockedReason, selectedIds, onSelectSpace, onOpenView, initial = 'system' }:
  RailSectionProps & { initial?: Section }) {
  const id = useId()
  const [section, setSection] = useState<Section>(initial)
  const [viewing, setViewing] = useState('')
  const [followed, setFollowed] = useState<string | undefined>()
  const [expanded, setExpanded] = useState(false)
  const [scenario, setScenario] = useState('')
  const [fieldTest, setFieldTest] = useState('')
  const [fieldDraft, setFieldDraft] = useState<FieldDraft>(null)
  const [stepDraft, setStepDraft] = useState<StepDraft>(null)
  const [quick, setQuick] = useState(true)
  const [proof, setProof] = useState(initialProof)
  const [draft, setDraft] = useState<{ equipmentId: string; controllerId: string; expectedVersion: number | null; changes: RtuChanges } | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const elements = model?.elements
  const units = useMemo(() => elements ? controlEquipment(elements) : [], [elements])
  const fans = useMemo(() => elements ? exhaustFans(elements) : [], [elements])
  const modelId = model?.modelId
  const equipmentId = [viewing, modelId && lastViewed.get(modelId)].flatMap(key => units.find(u => u.id === key)?.id ?? [])[0] ?? units[0]?.id
  useEffect(() => {
    if (modelId && equipmentId) lastViewed.set(modelId, equipmentId)
  }, [modelId, equipmentId])
  const program = elements && equipmentId ? sequenceProgramOf(elements, equipmentId) : null
  const openStep = program?.steps.some(s => s.step.id === stepDraft?.stepId) ? stepDraft : null
  const editing = !!draft || !!fieldDraft || !!openStep
  function view(unitId: string) {
    setViewing(unitId)
    setProof(initialProof)
    setFailure(null)
    setFieldTest('')
    setScenario('')
  }
  // The panel follows the unit selected in the model, once nothing unsaved holds it. Several units selected say nothing.
  const chosen = units.filter(u => selectedIds?.includes(u.id))
  const selectedUnit = chosen.length === 1 ? chosen[0]?.id : undefined
  if (!editing && selectedUnit !== followed) {
    setFollowed(selectedUnit)
    if (selectedUnit) view(selectedUnit)
  }
  const review = useMemo(() => elements && equipmentId ? reviewRtu(elements, equipmentId, proof) : null,
    [elements, equipmentId, proof])
  const views = useMemo(() => !elements || !equipmentId || !onOpenView ? [] : elementsOfKind(elements, 'view').filter(view => {
    const form = view.props?.formSchedule
    const diagram = view.props?.diagram
    return !view.deleted && ((form?.kind.startsWith('mechanical.rtu_') && form.elementId === equipmentId) ||
      (diagram?.kind === 'hvac_system_schematic' && diagram.hints?.systemScope === equipmentId && diagram.hints.showControls !== false))
  }), [elements, equipmentId, onOpenView])
  const header = (
    <header className="flex items-center gap-2">
      <CircuitBoard className="hidden size-4 @[250px]:block" aria-hidden />
      <h2 className="text-sm font-semibold">Building automation</h2>
      {review && <Button variant="ghost" size="icon-sm" className="ml-auto" aria-label="Expand automation" title="Expand automation"
        onClick={() => setExpanded(true)}><Maximize2 /></Button>}
      <Button variant="ghost" size="icon-sm" aria-label="Close automation" onClick={onClose}><X /></Button>
    </header>
  )
  if (error || !elements || !review) return (
    <section aria-label="Building automation" className="flex flex-col gap-3">
      {header}
      {error ? <Alert variant="destructive">{error}</Alert> : !elements ? <Spinner /> : (
        <Empty>
          <EmptyTitle>No supply units</EmptyTitle>
          <EmptyDescription>Place a rooftop unit with a supply air outlet, then link its controls port to a DDC controller.</EmptyDescription>
        </Empty>
      )}
    </section>
  )

  const { airflow, controllerId, controllerMark, points, sensors } = review
  const version = review.version
  const stale = draft && (draft.equipmentId !== equipmentId || draft.controllerId !== controllerId || draft.expectedVersion !== version)
  const changes = stale ? {} : draft?.changes ?? {}
  // Steps and field tests are the unit's own records: they need no linked controller.
  const editBlocked = blockedReason || (!canEdit || !onCommand ? 'Read-only access' : null)
  const blocked = editBlocked || (
    fieldDraft && section !== 'commissioning' ? 'Save or discard the pending field check under Commissioning.'
    : !controllerId ? 'Connect one DDC controller to the unit.'
    : stale ? 'The controls changed. Discard the pending edits.' : null
  )
  const sensorId = changes.sensorId ?? review.sensorId ?? ''
  const exhaustId = changes.exhaustId ?? review.integration.exhaustId
  const assigned = points.filter(p => p.mapped).length
  const sensor = sensors.find(s => s.id === sensorId)
  const assumed = new Map<string, number>(airflow.assumed.map(row => [row.spaceId, row.cfm]))
  const connected = new Map<string, number | null>()
  for (const outlet of airflow.outlets) {
    const room = outlet.spaceId
    if (!room) continue
    const previous = connected.get(room)
    connected.set(room, previous === null || outlet.cfm === null ? null : (previous ?? 0) + outlet.cfm)
  }
  const mapping = changes.bacnet
  const invalidNumber = mapping && [mapping.deviceId, ...Object.values(mapping.instances ?? {})]
    .some(n => n !== undefined && !validInstance(n))
  function edit(update: RtuChanges) {
    if (blocked || !controllerId || !equipmentId) return
    setFailure(null)
    setDraft({ equipmentId, controllerId, expectedVersion: version, changes: { ...changes, ...update } })
  }
  function save() {
    if (blocked || !draft || !onCommand || invalidNumber) return
    const reason = onCommand({ type: 'mechanical.configure_rtu', ...draft }, 'Update rooftop controls')
    setFailure(reason)
    if (!reason) setDraft(null)
  }
  function locate(key: string, name: string) {
    return (
      <Button variant="link" size="sm" className="h-auto max-w-full justify-start whitespace-normal p-0 text-xs"
        title={'Select ' + name + ' in the model'} onClick={() => { setExpanded(false); onSelectSpace(asElementId(key)) }}>
        <LocateFixed aria-hidden /> <span className="break-all">{name}</span>
      </Button>
    )
  }
  const workspace = (
    <div className="@container flex min-h-0 min-w-0 flex-col gap-2 text-xs">
      <div className="flex min-w-0 shrink-0 items-center gap-2">
        <NativeSelect className="h-8 @[400px]:max-w-48" aria-label="Supply unit" value={equipmentId} disabled={editing} onChange={e => view(e.target.value)}>
          {units.map(u => <option key={u.id} value={u.id}>{u.mark || u.id}</option>)}
        </NativeSelect>
        <Badge variant="outline" className="shrink-0">{assigned}/{points.length} assigned</Badge>
        {controllerId && <span className="ml-auto hidden truncate @[480px]:block">{controllerMark} · {review.network}</span>}
      </div>
      <ToggleGroup type="single" value={section} aria-label="Automation sections" className="grid shrink-0 grid-cols-[1fr_1fr_1fr_1.22fr] @[660px]:grid-cols-[repeat(7,1fr)_1.6fr]"
        onValueChange={value => { if (value) { setSection(value as Section); setStepDraft(null) } }}>
        {Object.entries(sections).map(([key, title]) => {
          const toggle = (
            <ToggleGroupItem key={key} value={key} className="w-auto min-w-0 text-[11px] @[320px]:text-xs" aria-label={title}>
              {key === 'commissioning' ? <>
                <span className="@[660px]:hidden">Cx</span>
                <span className="hidden @[660px]:inline">{title}</span>
              </> : title}
            </ToggleGroupItem>
          )
          return key === 'commissioning' ? (
            <Tooltip key={key}>
              <TooltipTrigger asChild>{toggle}</TooltipTrigger>
              <TooltipContent>Commissioning and field records</TooltipContent>
            </Tooltip>
          ) : toggle
        })}
      </ToggleGroup>
      <div key={section} className="min-h-0 overflow-y-auto overscroll-contain px-1 pb-1 [scrollbar-width:thin]">
        <div className="flex min-w-0 flex-col gap-3 pt-1 [overflow-wrap:anywhere]">
          {blocked && section !== 'commissioning' && <FieldHint>{blocked}</FieldHint>}
          {section === 'system' && <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              {locate(review.equipmentId, review.mark)}
              {controllerId && locate(controllerId, controllerMark)}
            </div>
            <AutomationDrawings elements={elements} equipmentId={review.equipmentId} key={review.equipmentId}
              canCreate={!!canEdit && !blockedReason && !draft && !fieldDraft} onCommand={onCommand}
              open={onOpenView && (viewId => { setExpanded(false); onOpenView(viewId) })} />
            <Field>
              <Label className="text-xs" htmlFor={id + '-network'}>Controller network</Label>
              <Input id={id + '-network'} className="h-8" value={changes.network ?? review.network} maxLength={60}
                placeholder="Network name" disabled={!!blocked} onChange={e => edit({ network: e.target.value })} />
            </Field>
            <Field>
              <Label className="text-xs" htmlFor={id + '-sensor'}>Room sensor and control space</Label>
              <NativeSelect id={id + '-sensor'} className="h-8 text-xs" value={sensorId} disabled={!!blocked}
                onChange={e => {
                  const choice = sensors.find(s => s.id === e.target.value)
                  edit({ sensorId: choice?.id ?? '', spaceId: choice?.spaceId ?? '' })
                }}>
                <option value="">Choose a linked sensor</option>
                {sensorId && !sensor && <option value={sensorId} disabled>Sensor disconnected</option>}
                {sensors.map(s => <option key={s.id} value={s.id} disabled={!s.eligible}>
                  {s.mark} · {s.space || 'No room'}{!s.eligible && ' (outside service area)'}
                </option>)}
              </NativeSelect>
              {sensor && <div className="flex flex-wrap items-center justify-between gap-1">
                {locate(sensor.id, sensor.mark)}
                {review.confirmed && !changes.sensorId && <Badge variant="secondary">Confirmed</Badge>}
              </div>}
              {!sensors.some(s => s.eligible) && <FieldHint>Link a sensor in a served space to this controller.</FieldHint>}
            </Field>
            <Field>
              <Label className="text-xs" htmlFor={id + '-proof'}>Independent supply fan proof</Label>
              <NativeSelect id={id + '-proof'} className="h-8 text-xs" value={changes.fanProof ?? review.integration.fanProof}
                disabled={!!blocked} onChange={e => edit({ fanProof: e.target.value as RtuChanges['fanProof'] })}>
                <option value="unassigned">Unassigned</option>
                <option value="differential-pressure">Differential pressure switch</option>
                <option value="airflow-switch">Airflow switch</option>
              </NativeSelect>
              <FieldHint>Verify the physical input independently of fan command and output status.</FieldHint>
            </Field>
            <Field>
              <Label className="text-xs" htmlFor={id + '-exhaust'}>Interlocked exhaust fan</Label>
              <NativeSelect id={id + '-exhaust'} className="h-8 text-xs" value={exhaustId} disabled={!!blocked}
                onChange={e => edit({ exhaustId: e.target.value })}>
                <option value="">Unassigned</option>
                {exhaustId && !fans.some(f => f.id === exhaustId) && <option value={exhaustId} disabled>Check exhaust fan</option>}
                {fans.filter(f => f.id !== equipmentId).map(f => <option key={f.id} value={f.id}>{f.mark} · {flow(f.cfm)} CFM</option>)}
              </NativeSelect>
              <FieldHint>{review.integration.authority}. The DDC enables exhaust. Verify relief and exhaust at separate airflow stations.</FieldHint>
            </Field>
            <Card className="gap-2 p-3">
              <h3 className="font-medium">Design airflow · CFM</h3>
              <dl className="grid grid-cols-[1fr_auto] gap-1 tabular-nums">
                <dt>Rated supply</dt><dd className="text-right">{flow(airflow.ratedCfm)}</dd>
                <dt>Outdoor air</dt><dd className="text-right">{flow(airflow.outdoorCfm)}</dd>
                <dt>Connected outlets</dt><dd className="text-right">{flow(airflow.connectedCfm)}</dd>
                <dt>Connected return</dt><dd className="text-right">{flow(airflow.returnCfm)}</dd>
                <dt>Exhaust</dt><dd className="text-right">{flow(review.integration.exhaustCfm)}</dd>
                <dt>Rated less connected</dt><dd className="text-right">{flow(airflow.differenceCfm)}</dd>
              </dl>
              {assumed.size > 0 && <FieldHint>The model splits the remaining {flow(airflow.differenceCfm)} CFM by floor area. Review the estimates under Served spaces.</FieldHint>}
              {airflow.grilles.length > 0 && <details>
                <summary className="cursor-pointer">{airflow.grilles.length} return grilles</summary>
                {airflow.grilles.map(o => <div key={o.id} className="mt-2 flex justify-between gap-1">
                  {locate(o.id, o.mark || o.id)} <span className="tabular-nums">{o.levelId} · {flow(o.cfm)}</span>
                </div>)}
              </details>}
              {airflow.outlets.length > 0 && <details>
                <summary className="cursor-pointer">{airflow.outlets.length} supply outlets</summary>
                {airflow.outlets.map(o => <div key={o.id} className="mt-2 flex justify-between gap-1">
                  {locate(o.id, o.mark || o.id)} <span className="tabular-nums">{flow(o.cfm)}</span>
                </div>)}
              </details>}
            </Card>
            <details>
              <summary className="cursor-pointer font-medium">Served spaces ({review.spaces.length}){assumed.size > 0 && ' · ' + assumed.size + ' assumed'}</summary>
              <div className="mt-2 flex flex-col items-start gap-2">
                {review.spaces.map(s => {
                  const designCfm = assumed.get(s.id)
                  const actual = connected.get(s.id)
                  return <div key={s.id}>
                    {locate(s.id, s.name)}
                    <FieldHint>{actual != null ? 'Connected ' + flow(actual) + ' CFM' : designCfm != null ? 'Assumed ' + flow(designCfm) + ' CFM' : 'Check supply outlets'}</FieldHint>
                  </div>
                })}
              </div>
            </details>
            <Button variant="outline" size="sm" onClick={() => setSection('points')}>Review I/O assignments</Button>
          </>}
          {section === 'points' && <>
            <div className="flex flex-wrap items-center justify-between gap-1">
              {controllerId && locate(controllerId, controllerMark)}
              <Button variant="outline" size="sm" disabled={!!draft} onClick={() => downloadCsv(review, 'points')}>
                <Download aria-hidden /> Download CSV
              </Button>
            </div>
            <FieldHint>Type the controller terminal each point lands on. Clear it to leave the point open.</FieldHint>
            {points.some(p => p.key === null) && <FieldHint>Proposed points come from the unit’s sections. Select the unit and add them under Control points to assign them.</FieldHint>}
            <div className="grid gap-3 @[550px]:grid-cols-2">
              {points.map(({ key, ...p }) => (
                <div key={p.id} className="grid grid-cols-[1fr_4.5rem] items-center gap-2">
                  <div>
                    <Label htmlFor={id + p.id} className="text-xs font-semibold">{p.tag} · {p.io}</Label>
                    <p>{p.name} {p.unit && <span className="whitespace-nowrap">· {p.unit}</span>}</p>
                    <FieldHint>{key === null ? 'Proposed' : p.device}{p.trend && ' · Trend ' + p.trend.toLowerCase()}</FieldHint>
                  </div>
                  <Input id={id + p.id} aria-label={p.tag + ' channel'} className="h-8 text-center" maxLength={60}
                    disabled={!!blocked || key === null} placeholder={p.io + '…'} value={(key === null ? undefined : changes.channels?.[key]) ?? p.channel}
                    onChange={e => { if (key !== null) edit({ channels: { ...changes.channels, [key]: e.target.value.trim().toUpperCase() } }) }} />
                </div>
              ))}
            </div>
          </>}
          {section === 'bacnet' && <BacnetMapping key={review.equipmentId} review={review} changes={changes.bacnet} edit={edit}
            disabled={!!blocked} download={draft ? undefined : () => downloadCsv(review, 'bacnet')} />}
          {section === 'sequence' && <SequenceReview key={review.equipmentId} program={program} schedule={review.schedule}
            blocked={draft ? 'Save or discard the pending configuration first.' : editBlocked} submit={onCommand}
            draft={openStep} onEdit={setStepDraft} onProof={() => { setQuick(true); setSection('proof'); setStepDraft(null) }} />}
          {section === 'commissioning' && <CommissioningReview program={program} selectedId={fieldTest} onSelect={setFieldTest}
            blocked={draft ? 'Save or discard the pending configuration first.' : editBlocked}
            submit={onCommand} draft={fieldDraft} onEdit={setFieldDraft} download={() => { if (program) downloadCsv(review, 'field-log', fieldLogCsv(program)) }} />}
          {section === 'proof' && (
            <ToggleGroup type="single" value={quick ? 'quick' : 'scenarios'} aria-label="Offline tests"
              onValueChange={v => { if (v) setQuick(v === 'quick') }}>
              <ToggleGroupItem value="quick" className="w-auto flex-1 text-xs">Fan proof</ToggleGroupItem>
              <ToggleGroupItem value="scenarios" className="w-auto flex-1 text-xs">Scenarios</ToggleGroupItem>
            </ToggleGroup>
          )}
          {(section === 'alarms' || section === 'trends' || (section === 'proof' && !quick)) &&
            <OperationReview review={review} program={program} selectedId={scenario} onSelect={setScenario}
              mode={section === 'proof' ? 'scenarios' : section} />}
          {section === 'proof' && quick && <>
            <h3 className="font-semibold">Offline fan proof</h3>
            <FieldHint>Simulated inputs only. No command goes to equipment.</FieldHint>
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor={id + '-cmd'} className="text-xs">{review.fan.command?.tag ?? 'Fan'} · Fan request {proof.request ? 'on' : 'off'}</Label>
              <Switch id={id + '-cmd'} checked={proof.request} onCheckedChange={request => setProof({ ...proof, request })} />
            </div>
            <Field>
              <Label htmlFor={id + '-feedback'} className="text-xs">{review.fan.proof?.tag ?? 'Proof'} · Independent feedback</Label>
              <NativeSelect id={id + '-feedback'} value={proof.feedback}
                onChange={e => setProof({ ...proof, feedback: e.target.value as FanProofInput['feedback'] })}>
                <option value="unknown">Unknown</option><option value="on">On</option><option value="off">Off</option>
              </NativeSelect>
            </Field>
            <div className="flex items-center justify-between gap-2">
              <Label className="text-xs" htmlFor={id + '-delay'}>Proof delay elapsed</Label>
              <Switch id={id + '-delay'} checked={proof.delayElapsed} onCheckedChange={delayElapsed => setProof({ ...proof, delayElapsed })} />
            </div>
            <Alert variant={review.proof === 'mismatch' ? 'destructive' : 'default'} role="status">
              <AlertTitle className="capitalize">{review.proof}</AlertTitle>
              <AlertDescription>
                {review.proof === 'pass' ? 'Request and feedback agree.' : review.proof === 'pending' ? 'Waiting for the proof delay.'
                  : review.proof === 'mismatch' ? 'Request and feedback still disagree after the delay.'
                    : 'Assign both fan points and choose known feedback.'}
              </AlertDescription>
            </Alert>
            <Button size="sm" variant="outline" onClick={() => setProof(initialProof)}>Reset test</Button>
          </>}
          {onOpenView && !draft && (section === 'system' || section === 'points') && views.length > 0 && (
            <div className="flex flex-col items-start gap-1">
              {views.map(view => <Button key={view.id} variant="link" size="sm" className="h-auto max-w-full whitespace-normal px-0 text-left text-xs"
                onClick={() => { setExpanded(false); onOpenView(view.id) }}>Open {view.name}</Button>)}
            </div>
          )}
          {(section === 'system' || section === 'points') && review.issues.length > 0 && (
            <Alert role="status">
              <AlertTitle className="text-xs">Needs review</AlertTitle>
              <AlertDescription className="text-xs">{review.issues.join(' ')}</AlertDescription>
            </Alert>
          )}
        </div>
      </div>
      {failure && <Alert variant="destructive">{failure}</Alert>}
      {draft && <>
        <FieldHint>{invalidNumber ? 'Enter a whole number between 0 and 4,194,302.' : 'Reviews use saved assignments.'}</FieldHint>
        <div className="flex gap-2">
          <Button size="sm" className="flex-1" disabled={!!blocked || !!invalidNumber} onClick={save}>Save changes</Button>
          <Button size="sm" variant="outline" onClick={() => { setDraft(null); setFailure(null) }}>Discard</Button>
        </div>
      </>}
    </div>
  )
  return (
    <section className="@container flex max-h-[62dvh] min-w-0 flex-col gap-2" aria-label="Building automation">
      {header}
      {!expanded && workspace}
      <Dialog open={expanded} onOpenChange={setExpanded}>
        <DialogContent className="flex h-[82dvh] max-w-3xl flex-col overflow-hidden">
          <DialogHeader>
            <DialogTitle>Building automation</DialogTitle>
            <DialogDescription>Controller design, offline tests and self-reported field checks</DialogDescription>
          </DialogHeader>
          {expanded && workspace}
        </DialogContent>
      </Dialog>
    </section>
  )
}
