'use client'

import { useMemo, useState } from 'react'
import { X } from 'lucide-react'
import type { ModelState } from '@permitzip/bim-kernel'
import { Button } from '../../ui/button'
import { Field, FieldDescription, FieldLabel } from '../../ui/field'
import { Input } from '../../ui/input'
import { Item, ItemActions, ItemContent, ItemGroup, ItemTitle } from '../../ui/item'
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '../../ui/select'
import { ToggleGroup, ToggleGroupItem } from '../../ui/toggle-group'
import type { QuestionDocumentRef } from '../../contracts/bim/questions/kernel'
import { choicesFor, DRAWING_REF_KINDS, drawingChoices, drawingRefInput, drawingRefLabel, drawingRefMissing, drawingRefsLocked, isDrawingRefKind, sameDrawingRef, type DrawingRefKind } from './drawing-refs'

const KIND_LABEL: Readonly<Record<DrawingRefKind, string>> = { sheet: 'Sheet', view: 'View', detail: 'Detail' }

export interface QuestionDrawingRefsProps {
  readonly model: Pick<ModelState, 'elements'>
  /** The drawings named now. */
  readonly refs: readonly QuestionDocumentRef[]
  /** Replace the list. False when it wasn't saved (the reason is shown where the panel shows refusals). */
  readonly onChange: (next: readonly QuestionDocumentRef[]) => boolean
  /** Why it can't be changed, or null. */
  readonly editReason: string | null
  /** Distinguishes the form's ids where two are on screen. */
  readonly idPrefix: string
}

/**
 * The sheets, views and details a question is about ("see detail 4 on S-501"): listed with Remove, and a row to add
 * one by kind, drawing and (for a detail) its mark. Each change is one edit the model checks; the pin doesn't change.
 */
export function QuestionDrawingRefs({ model, refs, onChange, editReason, idPrefix }: QuestionDrawingRefsProps) {
  const [kind, setKind] = useState<DrawingRefKind>('sheet')
  const [drawing, setDrawing] = useState('')
  const [mark, setMark] = useState('')
  const all = useMemo(() => drawingChoices(model), [model])
  const choices = choicesFor(kind, all)
  const locked = editReason ?? drawingRefsLocked(refs)
  const candidate = drawingRefInput(kind, drawing, mark)
  const missing = drawingRefMissing(kind, drawing, mark) ?? (refs.some((r) => sameDrawingRef(r, candidate)) ? 'It is already named.' : null)
  const noDrawings = all.length === 0 ? 'The model has no sheets or views to name yet.' : null
  const addReason = locked ?? noDrawings ?? missing

  const add = () => {
    if (addReason) return
    if (onChange([...refs, candidate])) {
      setDrawing('')
      setMark('')
    }
  }

  return (
    <Field data-testid={`${idPrefix}-drawing-refs`}>
      <FieldLabel>Drawings it is about</FieldLabel>
      {refs.length === 0 ? (
        <FieldDescription data-testid={`${idPrefix}-drawing-refs-empty`}>None named. Optional: the sheet, view or detail to look at. The question stays pinned to what it is about.</FieldDescription>
      ) : (
        <ItemGroup className="gap-1" aria-label="Drawings it is about">
          {refs.map((r, i) => {
            const label = drawingRefLabel(model, r)
            return (
              <Item key={JSON.stringify([r.kind, r.id, r.detail])} size="xs" variant="muted" className="p-1 pl-2" data-testid={`${idPrefix}-drawing-ref`} data-kind={r.kind} data-ref={r.id}>
                <ItemContent className="min-w-0">
                  <ItemTitle className="whitespace-normal text-xs font-normal">{label}</ItemTitle>
                </ItemContent>
                <ItemActions>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={`Remove ${label}`}
                    title={locked ?? `Remove ${label}`}
                    disabled={locked !== null}
                    onClick={() => onChange(refs.filter((_, j) => j !== i))}
                    data-testid={`${idPrefix}-drawing-ref-remove`}
                  >
                    <X />
                  </Button>
                </ItemActions>
              </Item>
            )
          })}
        </ItemGroup>
      )}
      <div className="flex flex-wrap items-end gap-2">
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          value={kind}
          onValueChange={(v) => {
            if (!isDrawingRefKind(v)) return
            setKind(v)
            if (drawing && !choicesFor(v, all).some((c) => c.id === drawing)) setDrawing('')
          }}
          disabled={locked !== null}
          aria-label="Kind of drawing"
        >
          {DRAWING_REF_KINDS.map((k) => (
            <ToggleGroupItem key={k} value={k} data-testid={`${idPrefix}-drawing-ref-kind-${k}`}>
              {KIND_LABEL[k]}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <Select value={drawing} onValueChange={setDrawing} disabled={locked !== null || choices.length === 0}>
          <SelectTrigger size="sm" className="min-w-40" aria-label={kind === 'detail' ? 'Sheet or view the detail is on' : KIND_LABEL[kind]} data-testid={`${idPrefix}-drawing-ref-drawing`}>
            <SelectValue placeholder={kind === 'view' ? 'Pick a view' : kind === 'sheet' ? 'Pick a sheet' : 'On sheet or view'} />
          </SelectTrigger>
          <SelectContent>
            {(['sheet', 'view'] as const).map((group) => {
              const inGroup = choices.filter((c) => c.kind === group)
              return inGroup.length === 0 ? null : (
                <SelectGroup key={group}>
                  <SelectLabel>{group === 'sheet' ? 'Sheets' : 'Views'}</SelectLabel>
                  {inGroup.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.label}
                    </SelectItem>
                  ))}
                </SelectGroup>
              )
            })}
          </SelectContent>
        </Select>
        {kind === 'detail' ? (
          <Input id={`${idPrefix}-drawing-ref-mark`} className="h-8 w-20" value={mark} onChange={(e) => setMark(e.target.value)} placeholder="Mark" aria-label="Detail mark" maxLength={40} disabled={locked !== null} data-testid={`${idPrefix}-drawing-ref-mark`} />
        ) : null}
        <Button size="sm" variant="outline" onClick={add} disabled={addReason !== null} title={addReason ?? undefined} data-testid={`${idPrefix}-drawing-ref-add`}>
          Add drawing
        </Button>
      </div>
      {locked && editReason === null ? <FieldDescription data-testid={`${idPrefix}-drawing-refs-locked`}>{locked}</FieldDescription> : null}
    </Field>
  )
}
