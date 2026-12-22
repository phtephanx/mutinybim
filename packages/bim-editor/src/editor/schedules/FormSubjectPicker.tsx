'use client'
// SPDX-License-Identifier: Apache-2.0

import { useId } from 'react'
import { Field, Label, NativeSelect } from '@permitzip/bim-ui'

/** The pack supplies the eligible records. A deleted selection stays unbound until the user replaces it. */
export function FormSubjectPicker({ choices, label, value, onChange, disabled = false }: {
  readonly choices: readonly { id: string; name: string }[]
  readonly label: string
  readonly value?: string
  readonly onChange: (id: string) => void
  readonly disabled?: boolean
}) {
  const id = useId()
  const selected = choices.some(choice => choice.id === value) ? value : ''
  return (
    <Field>
      <Label htmlFor={id}>{label.charAt(0).toUpperCase() + label.slice(1)}</Label>
      <NativeSelect id={id} value={selected} disabled={disabled || !choices.length} onChange={e => onChange(e.target.value)}>
        {!selected && <option value="" disabled>{value ? 'Unavailable. Choose another.' : 'Choose ' + label}</option>}
        {choices.map(choice => <option key={choice.id} value={choice.id}>{choice.name}</option>)}
      </NativeSelect>
    </Field>
  )
}
