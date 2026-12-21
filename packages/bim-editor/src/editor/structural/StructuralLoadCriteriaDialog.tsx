'use client'

import { useEffect, useMemo, useState } from 'react'
import { CircleAlert, Trash2 } from 'lucide-react'
import { canonicalJson, modelLevels, type Command, type ModelState } from '@permitzip/bim-kernel'
import {
  STRUCTURAL_LOAD_CRITERIA_NAME,
  STRUCTURAL_LOAD_CRITERIA_TYPE,
  structuralLoadClassificationEvidence,
  structuralLoadCriteriaEntrySchema,
  structuralLoadCriteriaRecordState,
  structuralLoadingStandardOfRecord,
  type StructuralLevelLoadCriteria,
} from '@permitzip/bim-pack-structural'
import { Alert, AlertDescription, AlertTitle } from '../../ui/alert'
import { Button } from '../../ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../../ui/dialog'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '../../ui/empty'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '../../ui/field'
import { Input } from '../../ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../../ui/tabs'
import type { SubmitCommand } from '../views-sheets/types'

type LoadFieldKey = keyof Omit<StructuralLevelLoadCriteria, 'classification'>
type DraftLoad = { value: string; source: string }
type DraftLevel = { classification: '' | 'floor' | 'roof'; loads: Record<LoadFieldKey, DraftLoad> }
type Draft = Record<string, DraftLevel>

const LOAD_FIELDS: readonly { key: LoadFieldKey; label: string; appliesTo: 'both' | 'floor' | 'roof' }[] = [
  { key: 'superimposedDeadLoad', label: 'Superimposed Dead Load', appliesTo: 'both' },
  { key: 'floorLiveLoad', label: 'Floor Live Load', appliesTo: 'floor' },
  { key: 'roofLiveLoad', label: 'Roof Live Load', appliesTo: 'roof' },
  { key: 'snowLoad', label: 'Snow Load', appliesTo: 'roof' },
  { key: 'equipmentAllowance', label: 'Equipment Load Allowance', appliesTo: 'both' },
]
const FIELD_KEYS = LOAD_FIELDS.map(({ key }) => key) as readonly LoadFieldKey[]
const LOAD_FIELD_NAMES: Readonly<Record<LoadFieldKey, string>> = Object.fromEntries(LOAD_FIELDS.map(({ key, label }) => [key, label])) as Record<LoadFieldKey, string>
const EMPTY_LEVEL = (): DraftLevel => ({ classification: '', loads: Object.fromEntries(FIELD_KEYS.map((key) => [key, { value: '', source: '' }])) as Record<LoadFieldKey, DraftLoad> })
const numberWords = (n: number) => new Intl.NumberFormat('en-US', { maximumFractionDigits: 3 }).format(n)

function criteriaDraft(criteria: StructuralLevelLoadCriteria | undefined): DraftLevel {
  const draft = EMPTY_LEVEL()
  if (!criteria) return draft
  draft.classification = criteria.classification
  for (const key of FIELD_KEYS) {
    const value = criteria[key]
    if (value) draft.loads[key] = { value: String(value.value), source: value.source ?? '' }
  }
  return draft
}

function draftFrom(state: ReturnType<typeof structuralLoadCriteriaRecordState>): Draft {
  if (state.status !== 'valid') return {}
  return Object.fromEntries(Object.entries(state.entry.levels).map(([id, criteria]) => [id, criteriaDraft(criteria)]))
}

function evidenceWords(evidence: ReturnType<typeof structuralLoadClassificationEvidence> extends ReadonlyMap<string, infer E> ? E : never): string {
  const floor = evidence.floorDeckIds.length ? `floor deck${evidence.floorDeckIds.length === 1 ? '' : 's'} ${evidence.floorDeckIds.join(', ')}` : evidence.buildingStory === true ? 'the model’s explicit building-story flag' : null
  const roof = [
    ...(evidence.roofDeckIds.length ? [`roof deck${evidence.roofDeckIds.length === 1 ? '' : 's'} ${evidence.roofDeckIds.join(', ')}`] : []),
    ...(evidence.roofIds.length ? [`roof element${evidence.roofIds.length === 1 ? '' : 's'} ${evidence.roofIds.join(', ')}`] : []),
  ].join(' and ')
  if (evidence.status === 'conflicting') return `Model evidence conflicts: ${[floor, roof].filter(Boolean).join(' and ')}. Choose the intended classification explicitly.`
  if (evidence.suggestion === 'floor') return `Model suggests Floor from ${floor}; confirm the classification explicitly.`
  if (evidence.suggestion === 'roof') return `Model suggests Roof from ${roof}; confirm the classification explicitly.`
  return 'The model has no unambiguous floor/roof classification. Choose Floor or Roof explicitly.'
}

function fieldError(draft: DraftLevel, levelName: string): string | null {
  if (!draft.classification) {
    const hasEntry = FIELD_KEYS.some((key) => draft.loads[key].value.trim() || draft.loads[key].source.trim())
    return hasEntry ? `${levelName}: choose Floor or Roof before entering load criteria.` : null
  }
  for (const key of FIELD_KEYS) {
    const item = draft.loads[key]
    const value = item.value.trim()
    const source = item.source.trim()
    if (!value && source) return `${levelName}: ${LOAD_FIELD_NAMES[key]} source requires a load value; clear the source or enter a value.`
    if (!value) continue
    const parsed = Number(value)
    if (!Number.isFinite(parsed) || parsed < 0) return `${levelName}: ${LOAD_FIELD_NAMES[key]} must be a finite, nonnegative value in psf.`
    if (source.length > 500) return `${levelName}: ${LOAD_FIELD_NAMES[key]} source must be 500 characters or fewer.`
  }
  return null
}

function storedCriteria(draft: DraftLevel, levelName: string): StructuralLevelLoadCriteria | string | null {
  const error = fieldError(draft, levelName)
  if (error) return error
  if (!draft.classification) return null
  const next: Record<string, unknown> = { classification: draft.classification }
  for (const key of FIELD_KEYS) {
    const item = draft.loads[key]
    const raw = item.value.trim()
    if (!raw) continue
    const source = item.source.trim()
    next[key] = { value: Number(raw), unit: 'psf', ...(source ? { source } : {}) }
  }
  return next as StructuralLevelLoadCriteria
}

interface Props {
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly model: ModelState
  readonly editBlocked: string | null
  readonly submit: SubmitCommand
}

/** Structural › Project settings › Structural Load Criteria. Saving never assigns a load or starts a calculation. */
export function StructuralLoadCriteriaDialog({ open, onOpenChange, model, editBlocked, submit }: Props) {
  const [tab, setTab] = useState<'gravity' | 'lateral'>('gravity')
  const [edit, setEdit] = useState<{ base: string; draft: Draft; submitted?: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const canEdit = editBlocked === null
  const levels = useMemo(() => [...modelLevels(model)].sort((a, b) => a.elevationMm - b.elevationMm || a.name.localeCompare(b.name) || a.id.localeCompare(b.id)), [model])
  const evidence = useMemo(() => structuralLoadClassificationEvidence(model), [model])
  const recordState = useMemo(() => structuralLoadCriteriaRecordState(model.elements), [model.elements])
  // Compare the validated project record only. Other model revisions must leave a pending edit intact.
  const saved = useMemo(() => ({ base: canonicalJson(recordState), draft: draftFrom(recordState) }), [recordState])
  const draft = edit?.draft ?? saved.draft
  const received = edit?.submitted === saved.base
  const stale = edit !== null && edit.base !== saved.base && !received
  const loadingStandard = useMemo(() => structuralLoadingStandardOfRecord(model), [model])
  const currentIds = useMemo(() => new Set(levels.map((level) => String(level.id))), [levels])
  const orphanIds = useMemo(() => Object.keys(draft).filter((id) => !currentIds.has(id)).sort(), [draft, currentIds])

  useEffect(() => {
    setEdit(null)
    setError(null)
    setNotice(null)
  }, [open, model.modelId])

  // A successful submit only means the command is on its way. Keep the draft until it arrives.
  useEffect(() => {
    if (received) setEdit(null)
  }, [received])

  const updateDraft = (update: (current: Draft) => Draft) => {
    setEdit((previous) => {
      const { base, draft } = previous ?? saved
      return { base, draft: update(draft) }
    })
    setError(null)
    setNotice(null)
  }

  const updateLevel = (levelId: string, update: (current: DraftLevel) => DraftLevel) => {
    updateDraft((current) => ({ ...current, [levelId]: update(current[levelId] ?? EMPTY_LEVEL()) }))
  }

  const save = () => {
    if (!canEdit || stale) return
    if (recordState.status === 'invalid') {
      setError(recordState.message)
      return
    }
    const nextLevels: Record<string, StructuralLevelLoadCriteria> = {}
    const names = new Map(levels.map((level) => [String(level.id), level.name] as const))
    for (const [levelId, row] of Object.entries(draft)) {
      const name = names.get(levelId) ?? `Level ${levelId}`
      const built = storedCriteria(row, name)
      if (typeof built === 'string') {
        setError(built)
        return
      }
      if (built) nextLevels[levelId] = built
    }
    const entry = { type: STRUCTURAL_LOAD_CRITERIA_TYPE, name: STRUCTURAL_LOAD_CRITERIA_NAME, levels: nextLevels }
    const parsed = structuralLoadCriteriaEntrySchema.safeParse(entry)
    if (!parsed.success) {
      setError(parsed.error.issues.map((issue) => `${issue.path.join('.') || 'record'}: ${issue.message}`).join('; '))
      return
    }
    const refusal = submit({ type: 'save_catalog_entry', entry: parsed.data } as Command, 'save Structural Load Criteria')
    if (refusal) {
      setError(refusal)
      return
    }
    setError(null)
    if (edit) setEdit({ ...edit, submitted: canonicalJson({ status: 'valid', entry: parsed.data }) })
    setNotice('Save submitted through the model edit flow. Saving does not assign loads or start a calculation; an explicit script can use one selected criterion after the required inputs are supplied.')
  }

  const clearOrphan = (levelId: string) => {
    updateDraft((current) => {
      const next = { ...current }
      delete next[levelId]
      return next
    })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-5xl" data-testid="structural-load-criteria-dialog">
        <DialogHeader>
          <DialogTitle>Structural Load Criteria</DialogTitle>
          <DialogDescription>Project-level gravity criteria associated with stable model level IDs. Saving never assigns loads or triggers analysis; an explicitly requested script may use one selected criterion in a supported calculation.</DialogDescription>
        </DialogHeader>
        {editBlocked && <Alert><CircleAlert /><AlertTitle>View only</AlertTitle><AlertDescription>{editBlocked}</AlertDescription></Alert>}
        {recordState.status === 'invalid' && <Alert variant="destructive"><CircleAlert /><AlertTitle>Saved criteria need review</AlertTitle><AlertDescription>{recordState.message} Editing is disabled until the record is repaired.</AlertDescription></Alert>}
        {stale && (
          <Alert variant="destructive">
            <CircleAlert />
            <AlertTitle>Saved criteria changed while you were editing</AlertTitle>
            <AlertDescription>
              Copy any entries you want to keep before reloading the saved criteria.
              <Button type="button" variant="outline" onClick={() => { setEdit(null); setError(null); setNotice(null) }}>Discard draft and reload</Button>
            </AlertDescription>
          </Alert>
        )}
        {error && <Alert variant="destructive" data-testid="structural-load-criteria-error"><CircleAlert /><AlertTitle>Not saved</AlertTitle><AlertDescription>{error}</AlertDescription></Alert>}
        {notice && !stale && <Alert data-testid="structural-load-criteria-notice"><AlertDescription>{notice}</AlertDescription></Alert>}
        <Alert data-testid="structural-loading-standard" data-status={loadingStandard.status}>
          <AlertTitle>Governing loading standard</AlertTitle>
          <AlertDescription>
            {loadingStandard.status === 'recorded' ? (
              <>
                {loadingStandard.instrument}, edition {loadingStandard.edition}.
                {loadingStandard.sourceReference ? ` Source: ${loadingStandard.sourceReference}.` : ' No source reference is recorded.'}
                {loadingStandard.adoptedAs ? ` Adopted as: ${loadingStandard.adoptedAs}.` : ''}
              </>
            ) : (
              <>
                {loadingStandard.message} Manage project codes in Model Settings → Codes.
              </>
            )}
          </AlertDescription>
        </Alert>
        <Tabs value={tab} onValueChange={(value) => (value === 'gravity' || value === 'lateral') && setTab(value)}>
          <TabsList>
            <TabsTrigger value="gravity">Gravity</TabsTrigger>
            <TabsTrigger value="lateral">Lateral</TabsTrigger>
          </TabsList>
          <TabsContent value="gravity" className="space-y-4">
            <Alert data-testid="structural-load-criteria-scope-note">
              <AlertTitle>Stored criteria; no automatic load assignment</AlertTitle>
              <AlertDescription>
                Structural self-weight is separate; do not include member self-weight in superimposed dead load. This does not mean every possible element&apos;s self-weight is currently calculated. Equipment allowances are criteria only; they do not replace actual hosted equipment weights. A script can explicitly use one saved category in a supported calculation with explicit tributary width and confirmed supports.
              </AlertDescription>
            </Alert>
            {levels.length === 0 ? (
              <Empty data-testid="structural-load-criteria-empty-levels">
                <EmptyHeader><EmptyTitle>No model levels</EmptyTitle><EmptyDescription>Create a model level before recording level-specific criteria.</EmptyDescription></EmptyHeader>
              </Empty>
            ) : (
              <div className="space-y-4">
                {levels.map((level) => {
                  const row = draft[level.id] ?? EMPTY_LEVEL()
                  const evidenceForLevel = evidence.get(level.id) ?? { suggestion: null, status: 'unresolved' as const, floorDeckIds: [], roofDeckIds: [], roofIds: [], buildingStory: null }
                  const shownFields = LOAD_FIELDS.filter((field) => field.appliesTo === 'both' || field.appliesTo === row.classification)
                  return (
                    <section key={level.id} className="rounded-md border p-4 space-y-3" data-testid={`structural-load-level-${level.id}`}>
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <h3 className="font-medium">{level.name}</h3>
                          <p className="text-sm text-muted-foreground">{numberWords(level.elevationMm)} mm elevation · level ID {level.id}</p>
                        </div>
                        <Field className="min-w-48">
                          <FieldLabel htmlFor={`structural-level-class-${level.id}`}>Level classification</FieldLabel>
                          <Select value={row.classification || '__unresolved__'} disabled={!canEdit || recordState.status === 'invalid'} onValueChange={(value) => (value === 'floor' || value === 'roof') && updateLevel(level.id, (current) => ({ ...current, classification: value }))}>
                            <SelectTrigger id={`structural-level-class-${level.id}`} data-testid={`structural-level-class-${level.id}`}><SelectValue placeholder="Choose Floor or Roof" /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value="__unresolved__" disabled>Choose Floor or Roof</SelectItem>
                              <SelectItem value="floor">Floor</SelectItem>
                              <SelectItem value="roof">Roof</SelectItem>
                            </SelectContent>
                          </Select>
                        </Field>
                      </div>
                      <p className="text-sm text-muted-foreground" data-testid={`structural-level-evidence-${level.id}`}>{evidenceWords(evidenceForLevel)}</p>
                      {!row.classification ? (
                        <p className="text-sm">Choose Floor or Roof explicitly before entering level criteria. No classification is inferred from the level name.</p>
                      ) : (
                        <FieldGroup className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                          {shownFields.map(({ key, label }) => {
                            const load = row.loads[key]
                            return (
                              <div key={key} className="space-y-2 rounded-sm bg-muted/30 p-3" data-testid={`structural-load-field-${level.id}-${key}`}>
                                <Field>
                                  <FieldLabel htmlFor={`structural-load-${level.id}-${key}`}>{label} (psf)</FieldLabel>
                                  <Input
                                    id={`structural-load-${level.id}-${key}`}
                                    type="number"
                                    min="0"
                                    step="any"
                                    inputMode="decimal"
                                    placeholder="Unset"
                                    value={load.value}
                                    disabled={!canEdit || recordState.status === 'invalid'}
                                    onChange={(event) => updateLevel(level.id, (current) => ({ ...current, loads: { ...current.loads, [key]: { ...current.loads[key], value: event.target.value } } }))}
                                    data-testid={`structural-load-${level.id}-${key}`}
                                  />
                                  <FieldDescription>Leave blank for Unset. Enter 0 to record an explicit zero.</FieldDescription>
                                </Field>
                                <Field>
                                  <FieldLabel htmlFor={`structural-load-source-${level.id}-${key}`}>Source / reference</FieldLabel>
                                  <Input
                                    id={`structural-load-source-${level.id}-${key}`}
                                    value={load.source}
                                    maxLength={500}
                                    placeholder="Optional"
                                    disabled={!canEdit || recordState.status === 'invalid'}
                                    onChange={(event) => updateLevel(level.id, (current) => ({ ...current, loads: { ...current.loads, [key]: { ...current.loads[key], source: event.target.value } } }))}
                                    data-testid={`structural-load-source-${level.id}-${key}`}
                                  />
                                </Field>
                              </div>
                            )
                          })}
                        </FieldGroup>
                      )}
                      {row.classification && LOAD_FIELDS.some((field) => field.appliesTo !== 'both' && field.appliesTo !== row.classification && row.loads[field.key].value.trim()) && (
                        <p className="text-sm text-muted-foreground">Values from the other classification are retained. Switch the classification to review them; they are not displayed as applicable here.</p>
                      )}
                    </section>
                  )
                })}
              </div>
            )}
            {orphanIds.length > 0 && (
              <section className="space-y-2" aria-label="Criteria for removed model levels" data-testid="structural-load-orphaned-levels">
                <h3 className="font-medium">Criteria for removed model levels</h3>
                <p className="text-sm text-muted-foreground">These values remain associated with their old level IDs and are never transferred to a newly created level.</p>
                {orphanIds.map((id) => {
                  const row = draft[id] ?? EMPTY_LEVEL()
                  return <div key={id} className="flex items-start justify-between gap-3 rounded-md border p-3" data-testid={`structural-load-orphan-${id}`}>
                    <div className="space-y-1 text-sm">
                      <p>{id} · {row.classification || 'Unclassified'}</p>
                      {FIELD_KEYS.filter((key) => row.loads[key].value.trim()).map((key) => <p key={key}>{LOAD_FIELD_NAMES[key]}: {row.loads[key].value} psf{row.loads[key].source ? ` · ${row.loads[key].source}` : ''}</p>)}
                    </div>
                    <Button type="button" variant="outline" size="sm" disabled={!canEdit || recordState.status === 'invalid'} onClick={() => clearOrphan(id)} aria-label={`Remove stale criteria for ${id}`}><Trash2 /> Remove</Button>
                  </div>
                })}
              </section>
            )}
            <div className="flex justify-end">
              <Button type="button" onClick={save} disabled={!canEdit || stale || recordState.status === 'invalid'} data-testid="structural-load-criteria-save">Save criteria</Button>
            </div>
          </TabsContent>
          <TabsContent value="lateral">
            <Empty data-testid="structural-lateral-placeholder">
              <EmptyHeader><EmptyTitle>Lateral criteria are not supported yet</EmptyTitle><EmptyDescription>Wind, seismic, and other lateral load criteria and calculations are outside this feature.</EmptyDescription></EmptyHeader>
            </Empty>
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  )
}
