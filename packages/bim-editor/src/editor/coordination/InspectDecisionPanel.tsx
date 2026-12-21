'use client'

import { useEffect, useRef, useState } from 'react'
import { sampleCameraPath, STORYBOOK_CHANGE_NOTE_KEY, type Command, type SampledCameraPose } from '@permitzip/bim-kernel'
import type { DecisionReview } from '@permitzip/bim-lint'
import { toast } from 'sonner'
import { Button, Card, Label, Slider, Textarea } from '@permitzip/bim-ui'
import { newElementId } from '../placement'

interface Props {
  readonly review: DecisionReview
  readonly stale: boolean
  readonly onWitness?: ((id: string | null) => void) | undefined
  readonly onPreview: (pose: SampledCameraPose) => void
  readonly onBack: () => void
  readonly submit?: ((command: Command, label: string) => string | null) | undefined
  readonly blocked: string | null
}

/** The same advisory record as a Storybook change note, scoped to one witness. */
export function decisionNote(review: DecisionReview, element: string, text: string): Command {
  const d = review.decision
  if (![d.subjectId, d.obstacleId].includes(element) || !text.trim()) throw new Error('Choose a witness and enter a note.')
  return {
    type: 'record_determination', determinationId: newElementId('decision-note'),
    subject: { kind: 'element', id: element }, key: STORYBOOK_CHANGE_NOTE_KEY,
    title: 'Clash review · Rev ' + d.revision, value: text.trim(), publicNote: text.trim(),
    reasoning: [text.trim(), d.checkId + ' v' + d.checkVersion, d.subjectId + ' / ' + d.obstacleId,
      d.commandId, d.revisionHash].join('\n'),
    decidedBy: d.actor, decidedAt: new Date().toISOString(), confidence: 'medium', status: 'recorded',
  }
}

export function InspectDecisionPanel({ review, stale, onWitness, onPreview, onBack, submit, blocked }: Props) {
  const { decision: d, path } = review
  const [frame, setFrame] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [labels, setLabels] = useState(true)
  const [note, setNote] = useState('')
  const [element, setElement] = useState(d.subjectId)
  useEffect(() => {
    if (!onWitness || stale) return
    onWitness(element)
    return () => onWitness(null)
  }, [onWitness, element, stale])
  const [refusal, setRefusal] = useState('')
  const total = Math.round(path.keyframes[path.keyframes.length - 1]!.timeSec * path.fps)
  const preview = useRef(onPreview)
  useEffect(() => { preview.current = onPreview }, [onPreview])
  const start = useRef(0)
  useEffect(() => {
    if (!playing || stale) return
    const offset = performance.now() - start.current * 1000 / path.fps
    let raf: number
    function tick(now: number) {
      const next = Math.min(total, Math.max(0, Math.floor((now - offset) * path.fps / 1000)))
      setFrame(next)
      if (next === total) setPlaying(false)
      else raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [playing, stale, path, total])
  useEffect(() => {
    if (stale) { setPlaying(false); return }
    const raf = requestAnimationFrame(() => preview.current(sampleCameraPath(path, frame / path.fps)))
    return () => cancelAnimationFrame(raf)
  }, [frame, path, stale])
  const go = (n: number) => { setPlaying(false); setFrame(Math.max(0, Math.min(total, n))) }
  const at = d.focus.pointMm
  const witness = path.keyframes.find(k => k.label === 'Reconstructed focus')
  return (
    <Card role="region" aria-label="Inspect decision"
      className="pointer-events-auto absolute top-3 left-3 z-30 flex max-h-[calc(100%-1.5rem)] w-[23rem] max-w-[calc(100%-1.5rem)] flex-col gap-3 overflow-y-auto p-4 shadow-lg">
      <div className="flex items-center justify-between gap-2">
        <strong>Inspect decision</strong>
        <Button variant="ghost" size="sm" onClick={onBack}>Back to checks</Button>
      </div>
      {stale && <p role="alert" className="text-sm text-(--mutiny-danger)">The model or check changed. Reopen this result from Checks.</p>}
      {labels && <div className="space-y-1 text-sm [overflow-wrap:anywhere]" data-testid="decision-labels">
        <div className="text-xs font-medium text-(--mutiny-muted)">Hard clash · Rev {d.revision}</div>
        <p>{d.message}</p>
        <div className="text-xs text-(--mutiny-muted)">Reconstructed focus · {[at.x, at.y, at.z].map(Math.round).join(', ')} mm</div>
      </div>}
      <div className="flex items-center gap-3">
        <Slider aria-label="Decision frame" min={0} max={total} step={1} value={[frame]} disabled={stale} onValueChange={v => go(v[0] ?? 0)} />
        <span className="shrink-0 text-xs tabular-nums">{(frame / path.fps).toFixed(2)} s</span>
      </div>
      <div className="flex flex-wrap gap-1">
        <Button size="sm" disabled={stale} onClick={() => {
          start.current = frame === total ? 0 : frame
          setPlaying(!playing)
        }}>{playing ? 'Pause' : 'Play'}</Button>
        <Button variant="outline" size="sm" disabled={stale || frame === 0} aria-label="Previous frame" onClick={() => go(frame - 1)}>−1</Button>
        <Button variant="outline" size="sm" disabled={stale || frame === total} aria-label="Next frame" onClick={() => go(frame + 1)}>+1</Button>
        {witness && <Button variant="outline" size="sm" disabled={stale} onClick={() => go(Math.round(witness.timeSec * path.fps))}>Witness</Button>}
        <Button variant="outline" size="sm" disabled={stale} onClick={() => go(total)}>Plan view</Button>
        <Button variant="ghost" size="sm" aria-pressed={!labels} onClick={() => setLabels(!labels)}>{labels ? 'Mute labels' : 'Show labels'}</Button>
      </div>
      {onWitness && !stale && <p className="text-xs text-(--mutiny-muted)">X-ray shows the selected element through other solids.</p>}
      <div className="flex flex-wrap gap-1" aria-label="Element for note" role="group">
        {[d.subjectId, d.obstacleId].map(id => <Button key={id} size="sm" className="max-w-full" variant={id === element ? 'default' : 'outline'}
          aria-pressed={id === element} onClick={() => setElement(id)}><span className="truncate">{id}</span></Button>)}
      </div>
      <Label htmlFor="decision-note" className="[overflow-wrap:anywhere]">Shared Storybook note for {element}</Label>
      <Textarea id="decision-note" value={note} maxLength={400} disabled={stale || !submit || blocked !== null}
        onFocus={() => setPlaying(false)} onChange={e => { setNote(e.target.value); setRefusal('') }} />
      {blocked && <p className="text-xs text-(--mutiny-muted)">{blocked}</p>}
      {refusal && <p role="alert" className="text-sm text-(--mutiny-danger)">{refusal}</p>}
      <Button disabled={!note.trim() || stale || !submit || blocked !== null} onClick={() => {
        if (!submit || stale || blocked !== null || !note.trim()) return
        const problem = submit(decisionNote(review, element, note), 'Add clash review note')
        if (problem) { setRefusal(problem); return }
        toast.success('Review note added to ' + element)
        onBack()
      }}>Save note</Button>
    </Card>
  )
}
