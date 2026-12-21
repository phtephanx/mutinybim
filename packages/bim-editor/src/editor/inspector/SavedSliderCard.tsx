'use client'

import { useMemo, useState } from 'react'
import { savedSliderStatus, straightSliderAttachmentSchema, type ModelState, type PartInstance, type SavedSliderProblem } from '@permitzip/bim-kernel'
import { withModelStatePacks } from '@permitzip/bim-kernel/packs'
import { useLinkedReferenceState } from '../linked-reference/use-linked-reference'
import type { MoveAnswer } from '@permitzip/bim-moves'
import { Button } from '../../ui/button'

const distance = new Intl.NumberFormat('en', { maximumFractionDigits: 3 })
// Never round an exclusive limit up to a pose beyond the proven interval.
const mm = (value: number) => {
  const compact = distance.format(value)
  return `${Number(compact.replaceAll(',', '')) === value ? compact : String(value)} mm`
}

function problemText(problem: SavedSliderProblem): string {
  switch (problem.reason) {
    case 'part-unavailable': return `The ${problem.endpoint} part (${problem.partId}) is missing or not placed.`
    case 'missing-frame': return `The ${problem.endpoint} part has no named frame “${problem.frame}”.`
    case 'invalid-frame': return `The ${problem.endpoint} frame “${problem.frame}” could not be resolved.`
    case 'unsupported-placement': return 'This part is hosted, connected or tilted. This check supports one freely placed upright slide.'
    case 'invalid-placement': return 'The saved placement is missing or invalid.'
    case 'cyclic-relation': return 'The saved relation points back to itself.'
    case 'nested-relation': return 'The saved relation depends on another slider. Only one straight slide is supported.'
    case 'occupied-parent-frame': return 'Another part already claims the same guide frame.'
    case 'invalid-attachment': return 'The saved relation could not be read.'
    default: return 'The named poses could not be resolved.'
  }
}

/** Read-only rendering of a qualified proof. Without a complete external
 * inventory a native witness is still real, but cannot identify the first hit. */
export function SavedSliderProof({ answer, name }: { answer: MoveAnswer; name: (id: string) => string }) {
  const unknownLinks = answer.unresolved.includes('$linked-inventory')
  const unresolved = answer.unresolved.filter(id => id !== '$linked-inventory')
  const prefix = answer.prefix
  return (
    <div className="space-y-1 text-xs" data-testid="saved-slider-proof">
      <p className="font-semibold" role="status">{answer.state === 'blocked' ? 'Blocked' : answer.state === 'clear' ? 'Clear' : 'Not proven'}</p>
      {answer.firstContactMm !== null && !unknownLinks ? <p>First contact at {mm(answer.firstContactMm)}.</p> :
        answer.contacts.length > 0 ? <p>First contact is not known.</p> : null}
      {answer.contacts.slice(0, 3).map(hit => (
        <p key={`${hit.obstacleId}:${hit.enterMm}`}>Contact with {name(hit.obstacleId)}: {mm(hit.enterMm)} to {mm(hit.exitMm)}.</p>
      ))}
      <p>{prefix.distanceMm === 0 && !prefix.includesLimit
        ? 'No clear prefix established.'
        : prefix.includesLimit ? `Clear through ${mm(prefix.distanceMm)}.` : `Clear before ${mm(prefix.distanceMm)} (limit not included).`}</p>
      {answer.unresolvedEvidence.flatMap(({ reason, obstacleId, possibleSpanMm }) =>
        reason === 'host-world-outer-bound' && possibleSpanMm ? [{ obstacleId, span: possibleSpanMm }] : []
      ).slice(0, 3).map(({ obstacleId, span }) => (
        <p key={obstacleId}>Possible overlap with linked bound {obstacleId}: {mm(span[0])} to {mm(span[1])}. Contact not proven.</p>
      ))}
      {answer.state === 'clear' && <p>Touching counts as contact. No clearance margin is applied.</p>}
      {unknownLinks && <p>Linked model inventory is not verified.</p>}
      {unresolved.length > 0 && <p>Not resolved: {unresolved.slice(0, 3).map(name).join(', ')}{unresolved.length > 3 ? ` (+${unresolved.length - 3} more)` : ''}.</p>}
    </div>
  )
}

interface Props {
  readonly model: ModelState | null
  /** Visible selection is for displaying the declaration while a save is pending, never for proof. */
  readonly part: PartInstance
  readonly onPark?: () => string | null
}

export function SavedSliderCard({ model, part, onPark }: Props) {
  const declaration = straightSliderAttachmentSchema.safeParse(part.straightSlider)
  const status = useMemo(() => model ? savedSliderStatus(model, part.id) : null, [model, part.id])
  const links = useLinkedReferenceState()
  const [receipt, setReceipt] = useState<{ links: typeof links; model: ModelState; childId: string; answer: MoveAnswer | null } | null>(null)
  const [parkAttempt, setParkAttempt] = useState<{ model: ModelState; childId: string; refusal: string | null } | null>(null)
  // Compare the exact object and child, not just a revision number (branches
  // and a snapshot replacement can share one). Old results never flash green.
  const fresh = receipt?.model === model && receipt.childId === part.id && receipt.links === links ? receipt : null
  const park = parkAttempt?.model === model && parkAttempt.childId === part.id ? parkAttempt : null
  const name = (id: string) => {
    const item = model?.elements[id]
    return item?.kind === 'part' ? item.mark || item.id : id
  }
  const attach = declaration.success ? declaration.data : null
  const shown = status && (status.state === 'aligned' || status.state === 'needs-realignment') ? status.attachment : attach
  const check = async () => {
    if (!model || status?.state !== 'aligned') return
    // The stock browser has no authoritative linked inventory, even if it
    // visibly loads none. A check never sends a command or writes a model.
    try {
      const { linkedMoveBounds, checkResolvedSliderTravel } = await import('@permitzip/bim-moves')
      const sources = links.status === 'ready' && links.hostId === model.modelId ? links.models : []
      const bounds = linkedMoveBounds(sources.map(source => ({ ...source, revision: source.version })))
      const answer = withModelStatePacks(model, () => checkResolvedSliderTravel(model, status.resolution, bounds))
      setReceipt({ links, model, childId: part.id, answer })
    } catch {
      setReceipt({ links, model, childId: part.id, answer: null })
    }
  }

  return (
    <section aria-label="Saved slider" className="space-y-3 rounded-md border p-3 text-sm" data-testid="saved-slider-card">
      <h3 className="font-semibold">Saved slider</h3>
      {shown && (
        <dl className="space-y-1 text-xs">
          <div><dt className="inline font-medium">Guide: </dt><dd className="inline">{name(shown.parent.partId)} · {shown.parent.frame}</dd></div>
          <div><dt className="inline font-medium">Child frame: </dt><dd className="inline">{shown.childFrame}</dd></div>
          <div><dt className="inline font-medium">Parked pose: </dt><dd className="inline">{shown.parked}</dd></div>
          <div><dt className="inline font-medium">Travel to check: </dt><dd className="inline">{shown.from.name} ({mm(shown.from.travelMm)}) to {shown.to.name} ({mm(shown.to.travelMm)})</dd></div>
        </dl>
      )}
      {model && <p className="text-xs text-muted-foreground">Saved revision {model.revision}</p>}
      {!model ? <p role="status">Not proven. Wait for the full saved model.</p> :
        status?.state === 'unresolved' ? <><p role="status">Not proven</p><p className="text-xs">{problemText(status.problem)}</p></> :
        status?.state === 'absent' ? <p role="status">No saved slider on this revision.</p> :
        status?.state === 'needs-realignment' ? (
          <div className="space-y-2">
            <p role="status">Needs realignment</p>
            <p className="text-xs">The saved geometry no longer matches the named parked pose. No path was checked.</p>
            {onPark && <Button type="button" variant="outline" size="sm" disabled={park?.refusal === null}
              onClick={() => setParkAttempt({ model, childId: part.id, refusal: onPark() })}>Realign parked pose</Button>}
            <p className="text-xs text-muted-foreground">Realigning edits the model layout only. It does not operate or certify motion.</p>
            {park?.refusal && <p role="alert" className="text-xs">{park.refusal}</p>}
          </div>
        ) : status?.state === 'aligned' ? (
          <div className="space-y-2">
            {fresh?.answer ? <SavedSliderProof answer={fresh.answer} name={name} /> :
              <p role="status" className="text-xs">{fresh ? 'Not proven. The geometry check could not complete.' : 'Not checked for this revision.'}</p>}
            <Button type="button" variant="outline" size="sm" onClick={() => void check()}>Check travel</Button>
            <p className="text-xs text-muted-foreground">Read-only check of the named path. Does not change the parked pose.</p>
          </div>
        ) : null}
    </section>
  )
}
