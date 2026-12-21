'use client'

import { useEffect, useMemo, useState } from 'react'
import { NEC_EDITIONS, noTablesForCode, notTheRecordedCode, recordedCodeOutsideNec, resolveNecEdition, type NecEdition, type NecEditionYear } from '@permitzip/bim-calc'
import { necElectricalRules, connectedLoadsOnly, ElectricalLoadEngine, type ElectricalRules, type ModelElectricalCodeContext } from '@permitzip/bim-pack-electrical/host'
import type { EditorDataHost } from '@permitzip/bim-editor-host'
import { unavailableWords } from '@permitzip/bim-editor/host/unavailable'

export { NEC_EDITIONS }

/** The project's adopted electrical code as Code Study records it (confirmed first). */
interface Adoption {
  readonly instrument?: string
  readonly codeName: string
  readonly edition: string
  readonly status: 'confirmed' | 'unconfirmed'
}

function adoptionFrom(body: unknown): Adoption | null {
  if (typeof body !== 'object' || body === null || !('adopted_codes' in body) || !Array.isArray(body.adopted_codes)) return null
  const rows = body.adopted_codes.flatMap((r: unknown): Adoption[] => {
    if (typeof r !== 'object' || r === null) return []
    const row = r as Record<string, unknown>
    if (row.discipline !== 'electrical' || typeof row.code_name !== 'string' || typeof row.edition !== 'string') return []
    return row.status === 'confirmed' || row.status === 'unconfirmed' ? [{ codeName: row.code_name, edition: row.edition, status: row.status, ...(typeof row.instrument === 'string' ? { instrument: row.instrument } : {}) }] : []
  })
  return rows.find((r) => r.status === 'confirmed') ?? rows[0] ?? null
}

export interface NecRules {
  /** One engine per open model and edition; it reuses unchanged panels' loads between edits. */
  readonly engine: ElectricalLoadEngine
  /** The edition the totals use, for sizing calcs (feeder types); null when there is none. */
  readonly necEdition: NecEdition | null
  /** "NEC 2023 (Code Study: VA USBC 2021)", or why the totals are connected loads only. */
  readonly label: string
  /** Where the edition came from: the project's Code Study, the person's pick here, or nowhere (connected loads only). */
  readonly source: 'project' | 'picked' | 'none'
  readonly picked: NecEditionYear | null
  /** The edition the totals use (project or picked); null when connected loads only. */
  readonly edition: NecEditionYear | null
  readonly pick: (edition: NecEditionYear | null) => void
  /** The recorded electrical code, when its NEC basis cannot be established. */
  readonly outsideNec: string | null
  /** Code Study couldn't be read; said in the panel view. */
  readonly problem: string | null
}

/**
 * The NEC rules the panel view totals under: the project's Code Study edition,
 * else the edition the person picks in the panel view (this tab only: a view
 * choice, not project data), else connected loads only, labelled as such. A
 * recorded code without a verified NEC basis is named in the label: the Code
 * Study's, or the one the open model records when the Code Study has none.
 */
export function useNecRulesFrom(port: EditorDataHost['codeAdoption'], projectId: string, modelCode: ModelElectricalCodeContext | null = null): NecRules {
  const [adoption, setAdoption] = useState<Adoption | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [picked, setPicked] = useState<NecEditionYear | null>(null)

  useEffect(() => {
    if (!port) return
    let cancelled = false
    port
      .read({ projectId })
      .then(async (res) => {
        if (res.status === 401 || res.status === 403) throw new Error("you can't read this project's Code Study")
        if (!res.ok) throw new Error(`Code Study answered HTTP ${res.status}`)
        const found = adoptionFrom(await res.json())
        if (!cancelled) setAdoption(found)
      })
      .catch((err: unknown) => {
        console.error('[useNecRules] reading the project Code Study failed', { projectId, err })
        if (!cancelled) setProblem(`The NEC edition couldn't be read from the Code Study (${err instanceof Error ? err.message : String(err)}). Pick it here.`)
      })
    return () => {
      cancelled = true
    }
  }, [port, projectId])

  const missing = port ? null : `${unavailableWords("The project's Code Study")} Pick the NEC edition here.`
  const jurisdiction = modelCode?.jurisdiction
  const modelOutsideNec = modelCode?.outsideNec ?? null
  return useMemo(() => {
    // Code Study rows omit the project's place. It can rule out a mismatched adoption but cannot choose an edition on its own here.
    const projectAdoption = adoption && jurisdiction ? { ...adoption, jurisdiction } : adoption
    const resolved = resolveNecEdition({ ...(picked ? { necEdition: picked } : {}), projectAdoption })
    const outsideNec = projectAdoption ? recordedCodeOutsideNec(projectAdoption) : modelOutsideNec
    const rules: ElectricalRules = resolved.ok ? necElectricalRules(resolved.edition) : connectedLoadsOnly(outsideNec)
    const source = picked ? 'picked' : resolved.ok ? 'project' : 'none'
    const label = resolved.ok
      ? `NEC ${resolved.edition.edition}${source === 'project' && adoption ? ` (Code Study: ${adoption.codeName} ${adoption.edition}${adoption.status === 'unconfirmed' ? ', not yet confirmed' : ''})` : ' (picked here)'}${outsideNec ? `. ${notTheRecordedCode(outsideNec)}` : ''}`
      : outsideNec
        ? `Connected loads only. ${noTablesForCode(outsideNec)} Pick an NEC edition to see NEC demand.`
        : 'Connected loads only: no NEC edition is recorded in the Code Study. Pick one to see NEC demand.'
    const edition = resolved.ok ? (NEC_EDITIONS.find((e) => e === resolved.edition.edition) ?? null) : null
    return { engine: new ElectricalLoadEngine(rules), necEdition: resolved.ok ? resolved.edition : null, label, source, picked, edition, pick: setPicked, outsideNec, problem: missing ?? problem }
  }, [adoption, jurisdiction, modelOutsideNec, picked, problem, missing])
}
