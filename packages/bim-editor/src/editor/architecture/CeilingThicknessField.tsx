'use client'

import { CEILING_THICKNESS_MAX_MM, ceilingThicknessMm, fineLengthText, isCeiling, lengthText, storedCeilingThicknessMm, unitSystemOf, type BimElement, type ModelState } from '@permitzip/bim-kernel'
import { useState, type KeyboardEvent, type ReactNode } from 'react'
import { Field, FieldDescription, FieldLabel } from '../../ui/field'
import { Input } from '../../ui/input'
import { parseLengthMm } from '../parse-feet'
import type { SubmitCommand } from '../views-sheets/types'

type Props = {
  readonly model: ModelState
  readonly el: BimElement
  readonly submit: SubmitCommand
  readonly editBlocked: string | null
  readonly notify: (message: string, kind?: 'info' | 'error') => void
}

/**
 * A ceiling's thickness in Properties: typed in inches (millimetres in a metric
 * model) and stored with `edit_ceiling`. It grows up from the underside, so the
 * ceiling height a room reads stays where it is.
 */
export function CeilingThicknessField({ model, el, submit, editBlocked, notify }: Props): ReactNode {
  const units = unitSystemOf(model)
  const thickness = isCeiling(el) ? ceilingThicknessMm(el) : null
  const shown = thickness === null ? '' : fineLengthText(thickness, units)
  const [text, setText] = useState(shown)
  const [why, setWhy] = useState<string | null>(null)
  const [synced, setSynced] = useState(shown)
  if (synced !== shown) {
    setSynced(shown)
    setText(shown)
  }
  if (!isCeiling(el) || thickness === null) return null
  const own = storedCeilingThicknessMm(el) !== null
  const commit = () => {
    if (text.trim() === shown) return setWhy(null)
    const thicknessMm = parseLengthMm(text, units)
    if (thicknessMm === null || !(thicknessMm > 0)) return setWhy(`"${text.trim()}" doesn't read as a thickness. ${units === 'metric' ? 'Type millimetres: 20, 52.' : 'Type inches: 3/4", 2".'}`)
    if (thicknessMm > CEILING_THICKNESS_MAX_MM) return setWhy(`A ceiling can be at most ${lengthText(CEILING_THICKNESS_MAX_MM, units)} thick.`)
    const err = submit({ type: 'edit_ceiling', ceilingId: el.id, thicknessMm }, 'Set the ceiling’s thickness')
    if (err) {
      console.error('[CeilingThicknessField] thickness refused', { ceilingId: el.id, err })
      setWhy(err)
      notify(err, 'error')
      return
    }
    setWhy(null)
  }
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      commit()
    } else if (e.key === 'Escape') {
      setText(shown)
      setWhy(null)
    }
  }
  return (
    <Field data-testid="architecture-ceiling-thickness">
      <FieldLabel htmlFor="architecture-ceiling-thickness-input">Thickness</FieldLabel>
      <Input id="architecture-ceiling-thickness-input" className="h-8 w-28" value={text} disabled={editBlocked !== null} aria-invalid={why !== null} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={onKey} data-testid="architecture-ceiling-thickness-input" />
      <FieldDescription className={why ? 'text-danger-600' : undefined} data-testid="architecture-ceiling-thickness-words">
        {why ?? editBlocked ?? (own ? 'How thick the ceiling is, up from its underside.' : 'The usual ceiling thickness. Type its own to change it; its underside stays put.')}
      </FieldDescription>
    </Field>
  )
}
