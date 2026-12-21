'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { isPlannedDate, plannedPhaseAt, plannedProgressCountsAt, plannedStageDates, type ModelState } from '@permitzip/bim-kernel'
import { Alert, AlertDescription, Badge, Button, Card, Field, Input, Label } from '@permitzip/bim-ui'

const STEP_MS = 1200

export interface ConstructionPlaybackBarProps {
  readonly model: ModelState
  /** The day the live model shows (YYYY-MM-DD), or what the person is typing. */
  readonly date: string
  readonly onDate: (date: string) => void
  readonly followPhase: boolean
  /** Width the Properties rail covers on the right of the 3D view, px (0 when closed). */
  readonly rightInset: number
  readonly onFollowPhase: (follow: boolean) => void
  readonly onClose: () => void
}

/** The first planned date, to open playback on. Null when no stage has both dates. */
export function firstPlannedDate(model: ModelState): string | null {
  return plannedStageDates(model.elements)[0] ?? null
}

/**
 * 4D playback over the live model: pick a day, or step and play through the
 * planned stage start and finish dates. Work planned to start later is hidden,
 * work under way draws halftone. Planned dates only, never site progress. It
 * changes nothing in the model and drawings do not follow it.
 */
export function ConstructionPlaybackBar({ model, date, onDate, followPhase, rightInset, onFollowPhase, onClose }: ConstructionPlaybackBarProps) {
  const [playing, setPlaying] = useState(false)
  const dates = useMemo(() => plannedStageDates(model.elements), [model.elements])
  const valid = isPlannedDate(date)
  const progress = useMemo(() => (valid ? plannedProgressCountsAt(model.elements, date) : null), [model.elements, date, valid])
  const phase = useMemo(() => (valid ? plannedPhaseAt(model, date) : null), [model, date, valid])
  const next = valid ? dates.find((d) => d > date) : dates[0]
  const previous = valid ? dates.findLast((d) => d < date) : undefined

  // A re-render between playback steps can replace onDate.
  // Use its latest value without restarting the clock on every render.
  const advance = useRef(onDate)
  useEffect(() => { advance.current = onDate }, [onDate])
  useEffect(() => {
    if (!playing) return
    if (!next) {
      setPlaying(false)
      return
    }
    const timer = window.setTimeout(() => advance.current(next), STEP_MS)
    return () => window.clearTimeout(timer)
  }, [playing, next])

  const count = (state: 'not-started' | 'in-progress' | 'complete') => progress?.counts[state] ?? 0
  const hidden = progress?.pendingElements ?? 0

  return (
    // Centered in the part of the 3D view the Properties rail leaves open, so Close is always in reach.
    // Only the card takes the pointer; the space around it is the canvas.
    <div className="pointer-events-none absolute inset-y-3 left-3 z-10 flex items-end justify-center" style={{ right: rightInset + 12 }}>
      <Card className="pointer-events-auto max-h-full w-full max-w-[44rem] gap-2 overflow-y-auto p-3 shadow-sm" data-testid="construction-playback" role="region" aria-label="4D playback">
        {dates.length === 0 ? (
          <Alert>
            <AlertDescription>No construction stage has a planned start and finish yet. Add dates in Manage, then 4D Schedule &amp; Stages, and assign elements to the stages.</AlertDescription>
          </Alert>
        ) : (
          <>
            <div className="flex flex-wrap items-end gap-2">
              <Field className="gap-1">
                <Label htmlFor="construction-playback-date">Planned as of</Label>
                <Input id="construction-playback-date" type="date" className="h-8 w-40" value={date} aria-invalid={!valid}
                  onChange={(event) => { setPlaying(false); onDate(event.target.value) }} />
              </Field>
              <Button size="sm" variant="outline" disabled={!previous} onClick={() => { if (previous) { setPlaying(false); onDate(previous) } }} data-testid="construction-playback-previous">
                Previous date
              </Button>
              <Button size="sm" variant="outline" disabled={!next} onClick={() => { if (next) { setPlaying(false); onDate(next) } }} data-testid="construction-playback-next">
                Next date
              </Button>
              <Button size="sm" disabled={!playing && !next} onClick={() => setPlaying(!playing)} data-testid="construction-playback-play">
                {playing ? 'Pause' : 'Play dates'}
              </Button>
              <Button size="sm" variant="ghost" className="ml-auto" onClick={onClose} data-testid="construction-playback-close">
                Close
              </Button>
            </div>
            {valid ? (
              <p className="flex flex-wrap items-center gap-1.5 text-xs" aria-live="polite" data-testid="construction-playback-status">
                <Badge variant="outline">{count('complete')} due</Badge>
                <Badge variant="outline">{count('in-progress')} in progress (halftone)</Badge>
                <Badge variant="outline">{count('not-started')} not started</Badge>
                <span className="text-(--mutiny-muted)">{hidden === 1 ? '1 element' : `${hidden} elements`} pending by schedule.</span>
              </p>
            ) : (
              <p className="text-xs text-(--mutiny-danger)" role="alert">Pick a date to see what the schedule plans for it.</p>
            )}
            {phase && (
              <div className="flex flex-wrap items-center gap-2 text-xs" data-testid="construction-playback-phase">
                <Button size="sm" variant={followPhase ? 'default' : 'outline'} aria-pressed={followPhase}
                  onClick={() => onFollowPhase(!followPhase)} data-testid="construction-playback-follow">Follow linked phases</Button>
                <span>{followPhase ? 'Drawn at phase' : 'Keeping view phase. Linked phase is'} {phase.name}.</span>
              </div>
            )}
            <p className="text-xs text-(--mutiny-muted)">
              Planned dates only, not site progress. Other visibility filters still apply{progress && progress.undatedStages > 0 ? `; ${progress.undatedStages === 1 ? '1 stage has' : `${progress.undatedStages} stages have`} incomplete dates` : ''}. Drawings and the model do not change.
            </p>
          </>
        )}
        {dates.length === 0 && (
          <div className="flex justify-end">
            <Button size="sm" variant="ghost" onClick={onClose} data-testid="construction-playback-close">Close</Button>
          </div>
        )}
      </Card>
    </div>
  )
}
