'use client'

import { useId, useState, type ChangeEvent } from 'react'
import { payloadDigest } from '@permitzip/bim-kernel'
import { Field, FieldLabel } from '../../ui/field'
import { Input } from '../../ui/input'

type Check = 'reading' | 'match' | 'different' | 'unreadable'

const checkMessage: Record<Check, string> = {
  reading: 'Checking the file…',
  match: 'This file matches the one linked.',
  different: 'This file differs from the one linked. Link the new drawing separately to keep the current underlay.',
  unreadable: 'Could not read the file. Choose an available copy to check.',
}

/** Recheck explicitly chosen bytes without changing the saved pointer, vectors, or placement. */
export function UnderlaySourceCheck({ name, digest }: { readonly name: string; readonly digest: string }) {
  const inputId = useId()
  const [check, setCheck] = useState<Check | null>(null)

  async function checkFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    if (!file) return
    setCheck('reading')
    try {
      const observed = payloadDigest(new Uint8Array(await file.arrayBuffer()))
      setCheck(observed === digest ? 'match' : 'different')
    } catch {
      setCheck('unreadable')
    }
  }

  return (
    <Field className="gap-1">
      <FieldLabel htmlFor={inputId} className="text-xs">Check original file for {name}</FieldLabel>
      <Input
        id={inputId}
        type="file"
        accept=".dwg,.dxf,.pdf"
        className="h-7 text-xs"
        onChange={(event) => void checkFile(event)}
        disabled={check === 'reading'}
        aria-describedby={`${inputId}-result`}
      />
      <p className="text-xs text-muted-foreground" role="status" id={`${inputId}-result`}>
        {check ? checkMessage[check] : 'Choose an original or relocated copy to compare. The file stays on this device.'}
      </p>
    </Field>
  )
}
