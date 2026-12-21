'use client'

import { useState } from 'react'
import { STRUCTURAL_CODE_EDITIONS, type StructuralCodeFamily } from '@permitzip/bim-calc'
import { codeLabel, jurisdictionWords, parseJurisdiction, type CodeOfRecord, type JurisdictionId } from '@permitzip/bim-kernel'
import { Alert, AlertDescription } from '../../ui/alert'
import { Button } from '../../ui/button'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '../../ui/field'
import { Input } from '../../ui/input'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '../../ui/select'
import { Spinner } from '../../ui/spinner'
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from '../../ui/table'
import { ToggleGroup, ToggleGroupItem } from '../../ui/toggle-group'
import { CODE_OF_RECORD_DISCIPLINES as DISCIPLINES, CODE_OF_RECORD_DISCIPLINE_LABELS } from '../../contracts/bim/code-change/words'
import { STRUCTURAL_CODE_FAMILIES, structuralCodeSummary, type StructuralCodeConfirmation, type StructuralCodeRecordState } from './structural-code-records'

type Save = { readonly state: 'idle' } | { readonly state: 'saving' } | { readonly state: 'saved'; readonly words: string } | { readonly state: 'error'; readonly message: string }
type CodeSaveDetails = { readonly confirmation: StructuralCodeConfirmation; readonly sourceReference: string }

function structuralSlot(discipline: string, family: string): string {
  return STRUCTURAL_CODE_FAMILIES.find((row) => row.id === family)?.discipline ?? discipline
}

/**
 * Building Model › Manage › Model settings › **Codes** (round 10, C10): the
 * project's code of record, per discipline (building, fire, energy, …), and
 * where the project is (any country: country, region, locality). This, and
 * only this, is "the project's code": changing it tells each person whose
 * approvals relied on the old code, once. A state adopting a new edition
 * changes nothing here (projects keep the code they were permitted under).
 */
export function CodesOfRecordForm({
  codes,
  structuralCodes = [],
  jurisdiction,
  canEdit,
  onSaveCode,
  onSaveJurisdiction,
}: {
  readonly codes: readonly CodeOfRecord[]
  readonly structuralCodes?: readonly StructuralCodeRecordState[]
  readonly jurisdiction: JurisdictionId | null
  readonly canEdit: boolean
  /** Saves the code in the model; confirmed changes notify signers, while drafts do not. */
  readonly onSaveCode: (code: CodeOfRecord, details?: CodeSaveDetails) => Promise<string>
  readonly onSaveJurisdiction: (j: JurisdictionId) => Promise<void>
}) {
  const [view, setView] = useState<'codes' | 'place'>('codes')
  const [discipline, setDiscipline] = useState<string>('building')
  const [structuralFamily, setStructuralFamily] = useState<string>('ibc')
  const initialStructural = structuralCodes.find((c) => c.family === 'ibc')?.current
  const initialCode = codes.find((c) => c.discipline === 'building')
  const [instrument, setInstrument] = useState(initialCode?.instrument ?? '')
  const [edition, setEdition] = useState(initialCode?.edition ?? '')
  const [adoptedAs, setAdoptedAs] = useState(initialCode?.adoptedAs ?? '')
  const [sourceReference, setSourceReference] = useState(initialStructural?.sourceReference ?? '')
  const [confirmation, setConfirmation] = useState<StructuralCodeConfirmation>(initialStructural?.confirmation ?? 'unconfirmed')
  const [save, setSave] = useState<Save>({ state: 'idle' })
  const [place, setPlace] = useState({
    country: jurisdiction?.country ?? '',
    subdivision: jurisdiction?.subdivision ?? '',
    locality: jurisdiction?.locality ?? '',
  })
  const [placeSave, setPlaceSave] = useState<Save>({ state: 'idle' })

  const structuralState = structuralCodes.find((row) => row.family === structuralFamily)
  const editionOptions: readonly string[] = STRUCTURAL_CODE_EDITIONS[structuralFamily as StructuralCodeFamily] ?? []
  const codeDiscipline = discipline === 'structural' ? structuralSlot(discipline, structuralFamily) : discipline
  const existing = codes.find((c) => c.discipline === codeDiscipline)
  const structuralCurrent = discipline === 'structural' ? structuralState?.current : undefined
  const selectedCode = structuralCurrent?.code ?? existing

  const pick = (d: string) => {
    setDiscipline(d)
    const family = structuralCodes.find((row) => row.family === structuralFamily)
    const c = d === 'structural'
      ? family?.current?.code
      : codes.find((x) => x.discipline === d)
    setInstrument(c?.instrument ?? (d === 'structural' ? STRUCTURAL_CODE_FAMILIES.find((row) => row.id === structuralFamily)?.instrument ?? '' : ''))
    setEdition(c?.edition ?? '')
    setAdoptedAs(c?.adoptedAs ?? '')
    setSourceReference(d === 'structural' ? family?.current?.sourceReference ?? '' : '')
    setConfirmation(d === 'structural' ? family?.current?.confirmation ?? 'unconfirmed' : 'confirmed')
    setSave({ state: 'idle' })
  }

  const pickStructuralFamily = (familyId: string) => {
    setStructuralFamily(familyId)
    const family = structuralCodes.find((row) => row.family === familyId)
    const c = family?.current?.code
    setInstrument(c?.instrument ?? STRUCTURAL_CODE_FAMILIES.find((row) => row.id === familyId)?.instrument ?? '')
    setEdition(c?.edition ?? '')
    setAdoptedAs(c?.adoptedAs ?? '')
    setSourceReference(family?.current?.sourceReference ?? '')
    setConfirmation(family?.current?.confirmation ?? 'unconfirmed')
    setSave({ state: 'idle' })
  }

  const parsedPlace = parseJurisdiction({
    country: place.country,
    subdivision: place.subdivision || undefined,
    locality: place.locality || undefined,
  })
  const unchanged = selectedCode
    && selectedCode.instrument === instrument.trim()
    && selectedCode.edition === edition.trim()
    && (selectedCode.adoptedAs ?? '') === adoptedAs.trim()
    && (discipline !== 'structural' || (structuralCurrent?.confirmation === confirmation && structuralCurrent.sourceReference === sourceReference.trim()))
  const why = !canEdit
    ? 'Changing the project’s code needs permission to edit this model.'
    : !instrument.trim() || !edition.trim()
      ? 'Name the code and its edition first.'
      : discipline === 'structural' && !editionOptions.includes(edition.trim())
        ? 'Choose a supported edition from the list. Existing unsupported records remain visible until reviewed.'
      : discipline === 'structural' && !sourceReference.trim()
        ? 'Give the source or project reference for this structural edition.'
        : unchanged
          ? 'Nothing changed yet.'
          : null

  const submit = async () => {
    setSave({ state: 'saving' })
    try {
      const code: CodeOfRecord = {
        discipline: codeDiscipline,
        instrument: instrument.trim(),
        edition: edition.trim(),
        ...(adoptedAs.trim() ? { adoptedAs: adoptedAs.trim() } : {}),
        ...(parsedPlace ? { jurisdiction: parsedPlace } : {}),
      }
      const words = discipline === 'structural'
        ? await onSaveCode(code, { confirmation, sourceReference: sourceReference.trim() })
        : await onSaveCode(code)
      setSave({ state: 'saved', words })
    } catch (err) {
      console.error('[CodesOfRecordForm] saving the code of record failed', {
        discipline,
        err,
      })
      setSave({
        state: 'error',
        message: err instanceof Error ? err.message : 'The code wasn’t saved.',
      })
    }
  }

  const submitPlace = async () => {
    if (!parsedPlace) return
    setPlaceSave({ state: 'saving' })
    try {
      await onSaveJurisdiction(parsedPlace)
      setPlaceSave({
        state: 'saved',
        words: `Saved: ${jurisdictionWords(parsedPlace)}`,
      })
    } catch (err) {
      console.error('[CodesOfRecordForm] saving where the project is failed', err)
      setPlaceSave({
        state: 'error',
        message: err instanceof Error ? err.message : 'Where the project is wasn’t saved.',
      })
    }
  }

  return (
    <div className="flex flex-col gap-4" data-testid="codes-of-record">
      <Table>
        <TableCaption className="sr-only">The project’s code of record by discipline</TableCaption>
        <TableHeader>
          <TableRow>
            <TableHead>Discipline</TableHead>
            <TableHead>Code of record</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {DISCIPLINES.map((d) => {
            const c = codes.find((x) => x.discipline === d)
            return (
              <TableRow key={d}>
                <TableCell>{CODE_OF_RECORD_DISCIPLINE_LABELS[d] ?? d}</TableCell>
                <TableCell className={d === 'structural' || c ? '' : 'text-muted-foreground'}>
                  {d === 'structural' ? structuralCodeSummary(structuralCodes) : c ? codeLabel(c) : 'Not set'}
                </TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </Table>

      <ToggleGroup type="single" value={view} onValueChange={(v) => (v === 'codes' || v === 'place') && setView(v)} aria-label="What to change">
        <ToggleGroupItem value="codes">Codes</ToggleGroupItem>
        <ToggleGroupItem value="place">Where the project is</ToggleGroupItem>
      </ToggleGroup>

      {view === 'codes' ? (
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="codes-discipline">Discipline</FieldLabel>
            <Select value={discipline} onValueChange={pick}>
              <SelectTrigger id="codes-discipline">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {DISCIPLINES.map((d) => (
                    <SelectItem key={d} value={d}>
                      {CODE_OF_RECORD_DISCIPLINE_LABELS[d] ?? d}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </Field>
          {discipline === 'structural' ? (
            <>
              <Field>
                <FieldLabel htmlFor="codes-structural-family">Structural code family</FieldLabel>
                <Select value={structuralFamily} onValueChange={pickStructuralFamily}>
                  <SelectTrigger id="codes-structural-family" data-testid="codes-structural-family">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {STRUCTURAL_CODE_FAMILIES.map((family) => (
                        <SelectItem key={family.id} value={family.id}>{family.label}</SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
                <FieldDescription>
                  Each family has its own code-of-record slot. An unconfirmed draft does not replace the currently recorded edition.
                </FieldDescription>
              </Field>
              <Field>
                <FieldLabel htmlFor="codes-structural-confirmation">Confirmation</FieldLabel>
                <Select value={confirmation} onValueChange={(value) => value === 'confirmed' || value === 'unconfirmed' ? setConfirmation(value) : undefined}>
                  <SelectTrigger id="codes-structural-confirmation" data-testid="codes-structural-confirmation" disabled={!canEdit}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="confirmed">Confirmed and recorded</SelectItem>
                      <SelectItem value="unconfirmed">Unconfirmed draft</SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
                <FieldDescription>
                  {structuralCurrent ? `Current ${structuralCurrent.confirmation} entry: ${codeLabel(structuralCurrent.code)}${structuralCurrent.sourceReference ? ` · ${structuralCurrent.sourceReference}` : ''}` : 'Unresolved: no edition has been recorded for this family.'}
                </FieldDescription>
              </Field>
              <Field>
                <FieldLabel htmlFor="codes-structural-source">Source or project reference</FieldLabel>
                <Input id="codes-structural-source" value={sourceReference} onChange={(e) => setSourceReference(e.target.value)} placeholder="Code Study document, permit basis, or adoption record" disabled={!canEdit} required />
                <FieldDescription>Saved with this edition as determination input provenance.</FieldDescription>
              </Field>
            </>
          ) : null}
          <Field>
            <FieldLabel htmlFor="codes-instrument">Code</FieldLabel>
            <Input id="codes-instrument" value={instrument} onChange={(e) => setInstrument(e.target.value)} placeholder="IBC" disabled={!canEdit || discipline === 'structural'} />
          </Field>
          <Field>
            <FieldLabel htmlFor="codes-edition">Edition</FieldLabel>
            {discipline === 'structural' ? (
              <Select value={editionOptions.includes(edition) ? edition : undefined} onValueChange={setEdition} disabled={!canEdit}>
                <SelectTrigger id="codes-edition" data-testid="codes-structural-edition"><SelectValue placeholder="Select a code edition" /></SelectTrigger>
                <SelectContent><SelectGroup>
                  {editionOptions.map((year) => <SelectItem key={year} value={year}>{STRUCTURAL_CODE_FAMILIES.find((row) => row.id === structuralFamily)?.label} {year}</SelectItem>)}
                </SelectGroup></SelectContent>
              </Select>
            ) : (
              <Input id="codes-edition" value={edition} onChange={(e) => setEdition(e.target.value)} placeholder="2021" disabled={!canEdit} />
            )}
            {discipline === 'structural' ? <FieldDescription>Recording an edition does not activate unverified design calculations. Unsupported older records are preserved, not silently changed.</FieldDescription> : null}
          </Field>
          <Field>
            <FieldLabel htmlFor="codes-adopted">Adopted as (optional)</FieldLabel>
            <Input id="codes-adopted" value={adoptedAs} onChange={(e) => setAdoptedAs(e.target.value)} placeholder="Virginia USBC 2021" disabled={!canEdit} />
            <FieldDescription>The code the authority enforces, when it isn’t the model code itself.</FieldDescription>
          </Field>
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={() => void submit()} disabled={why !== null || save.state === 'saving'} data-testid="codes-save">
              {save.state === 'saving' ? <Spinner data-icon="inline-start" /> : null}
              {discipline === 'structural'
                ? confirmation === 'confirmed' ? `Record confirmed ${STRUCTURAL_CODE_FAMILIES.find((row) => row.id === structuralFamily)?.label ?? 'structural'} edition` : `Save unconfirmed ${STRUCTURAL_CODE_FAMILIES.find((row) => row.id === structuralFamily)?.label ?? 'structural'} draft`
                : `Save ${CODE_OF_RECORD_DISCIPLINE_LABELS[discipline]?.toLowerCase() ?? discipline} code`}
            </Button>
            {why ? (
              <span className="text-xs text-muted-foreground" data-testid="codes-why">
                {why}
              </span>
            ) : null}
            {save.state === 'saved' ? (
              <span className="text-xs text-success-700" role="status">
                {save.words}
              </span>
            ) : null}
          </div>
          {save.state === 'error' ? (
            <Alert variant="destructive">
              <AlertDescription className="flex flex-wrap items-center gap-2">
                {save.message}
                <Button size="xs" variant="outline" onClick={() => void submit()}>
                  Retry
                </Button>
              </AlertDescription>
            </Alert>
          ) : null}
        </FieldGroup>
      ) : (
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="codes-country">Country</FieldLabel>
            <Input
              id="codes-country"
              value={place.country}
              onChange={(e) =>
                setPlace((p) => ({
                  ...p,
                  country: e.target.value.toUpperCase().slice(0, 2),
                }))
              }
              placeholder="US"
              disabled={!canEdit}
            />
            <FieldDescription>Two letters: US, CA, GB, SE…</FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="codes-region">Region (optional)</FieldLabel>
            <Input
              id="codes-region"
              value={place.subdivision}
              onChange={(e) =>
                setPlace((p) => ({
                  ...p,
                  subdivision: e.target.value.toUpperCase(),
                }))
              }
              placeholder="US-VA"
              disabled={!canEdit}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="codes-locality">County or city (optional)</FieldLabel>
            <Input id="codes-locality" value={place.locality} onChange={(e) => setPlace((p) => ({ ...p, locality: e.target.value }))} placeholder="Fairfax County" disabled={!canEdit} />
            <FieldDescription>
              {parsedPlace ? jurisdictionWords(parsedPlace) : place.country ? 'That isn’t a place yet: check the country and region codes.' : 'Where the project is.'}
            </FieldDescription>
          </Field>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" onClick={() => void submitPlace()} disabled={!canEdit || !parsedPlace || placeSave.state === 'saving'} data-testid="codes-save-place">
              {placeSave.state === 'saving' ? <Spinner data-icon="inline-start" /> : null}
              Save where the project is
            </Button>
            {placeSave.state === 'saved' ? (
              <span className="text-xs text-success-700" role="status">
                {placeSave.words}
              </span>
            ) : null}
            {placeSave.state === 'error' ? <span className="text-xs text-danger-600">{placeSave.message}</span> : null}
          </div>
        </FieldGroup>
      )}
    </div>
  )
}
