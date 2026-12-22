'use client'

import { useMemo, useState } from 'react'
import { DemandProfileError } from '@permitzip/bim-calc'
import { useOptionalEditorHost } from '@permitzip/bim-editor/host'
import type { EditorFirmLibraryPort } from '@permitzip/bim-editor-host'
import type { ModelState } from '@permitzip/bim-kernel'
import { demandProfileEntryFromLibrary, demandProfileEntryOf, electricalRulesForProfile, type DemandProfileEntry } from '@permitzip/bim-pack-electrical'
import { Button } from '../../ui/button'
import { FieldDescription } from '../../ui/field'
import { projectProfiles } from './demand-profile-form'

type Row = DemandProfileEntry | string

/** Keep the library's revision and checked hash. A summary alone cannot be copied. */
async function firmDemandProfiles(port: Pick<EditorFirmLibraryPort, 'listOfType'>): Promise<Row[]> {
  const res = await port.listOfType({ scope: 'firm', type: 'demand_profile' })
  if (!res.ok) throw new Error(`The firm library answered HTTP ${res.status}.`)
  const body: unknown = await res.json()
  if (!body || typeof body !== 'object' || !('items' in body) || !Array.isArray(body.items)) throw new Error('The firm library sent no list of demand profiles.')
  const { demandProfileItemSchema, pinItem } = await import('@permitzip/bim-library')
  const rows: Row[] = []
  for (const raw of body.items) {
    const item = demandProfileItemSchema.safeParse(raw)
    if (!item.success) {
      rows.push(`Cannot copy an incomplete demand profile. ${item.error.issues[0]?.message ?? ''}`)
      continue
    }
    if (item.data.deprecated || item.data.trade.toLowerCase() !== 'electrical') continue
    try {
      const pin = pinItem({ type: 'demand_profile', scope: 'firm', body: item.data })
      rows.push(demandProfileEntryFromLibrary({ ...item.data, contentHash: pin.contentHash }))
    } catch (err) {
      rows.push(err instanceof Error ? err.message : 'The library copy could not be verified.')
    }
  }
  return rows
}

/** Resolve against the current project, which can change while the library is open. */
function copyProblem(model: Pick<ModelState, 'elements'>, entry: DemandProfileEntry): string | null {
  if (demandProfileEntryOf(model.elements, entry.name)) return 'Already in this project. Copying would overwrite it.'
  try {
    electricalRulesForProfile(entry.edition, entry.profile, { project: projectProfiles(model).map((e) => e.profile), ...(entry.facts ? { savedFacts: entry.facts } : {}) })
    return null
  } catch (err) {
    if (err instanceof DemandProfileError) return err.message
    throw err
  }
}

export function FirmDemandProfiles({ model, copy }: { model: ModelState; copy: (entry: DemandProfileEntry) => void }) {
  const port = useOptionalEditorHost()?.data.firmLibrary
  const [loaded, setLoaded] = useState<{ port: EditorFirmLibraryPort; rows: Row[] | null }>()
  const rows = loaded && loaded.port === port ? loaded.rows : undefined
  const options = useMemo(() => rows?.map((entry) => typeof entry === 'string' ? entry : { entry, problem: copyProblem(model, entry) }), [model, rows])
  if (!port) return null
  const load = async () => {
    setLoaded({ port, rows: null })
    try {
      setLoaded({ port, rows: await firmDemandProfiles(port) })
    } catch (err) {
      setLoaded({ port, rows: [err instanceof Error ? err.message : 'Could not read the firm library.'] })
    }
  }
  return (
    <div className="flex flex-col gap-1">
      <Button size="sm" variant="outline" className="self-start" disabled={rows === null} onClick={() => void load()}>
        {rows === undefined ? 'Browse firm demand profiles' : rows === null ? 'Loading…' : 'Refresh firm demand profiles'}
      </Button>
      {rows?.length === 0 && <FieldDescription>No electrical demand profiles in the firm library.</FieldDescription>}
      {options?.map((option, i) => {
        if (typeof option === 'string') return <FieldDescription key={i} role="alert">{option}</FieldDescription>
        const { entry, problem } = option
        return (
          <div key={entry.library?.id} className="flex items-center gap-2 text-xs">
            <Button size="sm" variant="outline" aria-label={`Copy ${entry.name} to project`} disabled={!!problem} onClick={() => copy(entry)}>Copy to project</Button>
            <span>{entry.description} ({entry.name}, NEC {entry.edition}, revision {entry.library?.revision})</span>
            {problem && <FieldDescription>{problem}</FieldDescription>}
          </div>
        )
      })}
    </div>
  )
}
