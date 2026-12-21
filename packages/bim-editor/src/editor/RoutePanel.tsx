'use client'

import { Check, CircleAlert, Pipette, X } from 'lucide-react'
import { defaultPipeSpec, inPerFtLabel, isGravity, minSlopeFor, takesSlope, pipeTurnAngles, runSlopeAngles, type Level, type SystemKind } from '@permitzip/bim-kernel'
import { Alert, AlertDescription, AlertTitle } from '../ui/alert'
import { Button } from '../ui/button'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '../ui/field'
import { Input } from '../ui/input'
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '../ui/select'
import { Separator } from '../ui/separator'
import { ToggleGroup, ToggleGroupItem } from '../ui/toggle-group'
import { ANGLE_SNAP_OPTIONS, SNAP_GRID_OPTIONS, isAngleSnapMode, setAngleSnap, setSnapGridMm, snapGridLabel, useAngleSnap, useSnapGridMm } from './snap-grid'
import { RouteSections } from './contributions/route-sections'
import { RouteDefaultsControl } from './RouteDefaultsControl'
import { proposedSystemName } from './system-name'
import type { RouteDefaultsApi } from './use-route-defaults'
import { SLOPE_CHOICES, systemKindOfChoice } from './route-slope'
import { CLOSES_AT_ONCE } from './menu-close'
import { AddLevel } from './PartsPanel'
import { RISE_STYLES, isRiseStyle, riseStyleLabel, riseStylesFor, type RiseStyle } from './route-rise'
import {
  elbowFamiliesFor,
  pipeMaterialChoices,
  routeSize,
  systemKindsFor,
  takeoffFamiliesFor,
  type ExistingSystem,
  type RouteChoices,
  type RoutePipeTypes,
} from './route-config'

export * from './route-config'

const SYSTEM_DEFAULT = 'default'
const BY_MATERIAL = '__by_material__'

function angleText(a: number): string {
  return a === 22.5 ? '22½°' : `${a}°`
}

/** The slope the system's rule gives this size, in words. */
function systemSlopeText(c: RouteChoices, kind: SystemKind, systems: readonly ExistingSystem[]): string {
  // A vent has no slope rule: it stays level unless given one (IPC 905.2 grades it back to the drain).
  if (!isGravity(kind)) return 'level'
  const n = Number(c.nominalIn)
  if (!Number.isFinite(n) || n <= 0) return 'by size'
  return inPerFtLabel(minSlopeFor(n, systems.find((s) => s.id === c.system && s.kind === kind)?.design?.pipe))
}

function materialValue(c: Pick<RouteChoices, 'material' | 'pipeSpec'>): string {
  return `${c.material}:${c.pipeSpec || defaultPipeSpec(c.material) || ''}`
}

function fromMaterialValue(v: string): Pick<RouteChoices, 'material' | 'pipeSpec'> | null {
  for (const m of pipeMaterialChoices()) {
    const hit = m.specs.find((s) => s.value === v)
    if (hit) return { material: m.material, pipeSpec: hit.spec === defaultPipeSpec(m.material) ? '' : hit.spec }
  }
  return null
}

interface Props {
  choices: RouteChoices
  onChange: (next: RouteChoices) => void
  systems: readonly ExistingSystem[]
  levels: readonly Level[]
  levelId: string | null
  onLevel: (levelId: string) => void
  /** Points clicked so far on the route being drawn (0 when none). */
  pointCount: number
  /** Why Finish can't be pressed (null when it can). */
  finishBlocked: string | null
  onFinish: () => void
  onStop: () => void
  /** The person's saved defaults (absent: the control isn't shown, e.g. in tests). */
  myDefaults?: RouteDefaultsApi
  /** Where the route being drawn meets a rule (a rated wall, a ceiling), in the add-on's words, leg by leg; empty or absent: nothing to say. */
  checks?: readonly RouteCheckLine[]
  /** The project's pipe types: a system's own type is loaded when it is chosen. Absent: the material is picked by hand. */
  pipeTypes?: RoutePipeTypes | null
  /** Inherit: the next click on a pipe, a fitting or a part's connector sets the height, size, system and slope. */
  inheritArmed?: boolean
  onInherit?: () => void
  /** No level yet: add one right here (returns the refusal, or null). Absent: only the level list says so. */
  onAddLevel?: (name: string, elevationMm: number) => string | null
  onUseArchitectLevels?: () => void
}

/** One place the route being drawn meets a rule, as the preview reports it. */
export interface RouteCheckLine {
  readonly key: string
  readonly message: string
}

/** Left drawer while the Route tool is on: what to route, its system, size and height, on which level. */
export function RoutePanel({ choices, onChange, systems, levels, levelId, onLevel, pointCount, finishBlocked, onFinish, onStop, myDefaults, checks, pipeTypes = null, inheritArmed = false, onInherit, onAddLevel, onUseArchitectLevels }: Props) {
  const snapGridMm = useSnapGridMm()
  const angleSnap = useAngleSnap()
  const set = (patch: Partial<RouteChoices>) => onChange({ ...choices, ...patch })
  const kinds = systemKindsFor(choices.kind)
  const kindNow = systemKindOfChoice(choices.system, systems, kinds)
  // A new system loads its pipe type, material and a size it comes in (an existing system keeps its pipe's material).
  const chooseSystem = (next: RouteChoices) => {
    const nextKind = systemKindOfChoice(next.system, systems, systemKindsFor(next.kind))
    onChange(pipeTypes ? pipeTypes.forSystem(next, next.kind === choices.kind ? kindNow : null, nextKind) : next)
  }
  const typesHere = pipeTypes && choices.kind === 'pipe' && kindNow ? pipeTypes.typesFor(kindNow) : []
  const typeNow = pipeTypes?.chosen(choices) ?? null
  const takeoffs = takeoffFamiliesFor(choices, kindNow)
  const gravity = choices.kind === 'pipe' && kindNow !== null && isGravity(kindNow)
  // Drains always fall; a vent falls when given a slope.
  const graded = choices.kind === 'pipe' && kindNow !== null && takesSlope(kindNow)
  const angles = pipeTypes && typeNow && kindNow ? pipeTypes.bendAngles(choices, kindNow) : []
  const mine = systems.filter((s) => s.domain === choices.kind)
  const size = routeSize(choices)
  // The turns the route will take: the kernel reads them from the fitting families for this system and pipe.
  const turnAngles = choices.kind === 'pipe' && kindNow && typeof size !== 'string' && size.shape === 'pipe' ? pipeTurnAngles(kindNow, size) : angles
  const riseOffered = RISE_STYLES
  // A run other than pipe rises on the slopes its elbow families are made for, read from the families in force.
  const otherSlopes = choices.kind === 'pipe' ? [] : runSlopeAngles(choices.kind, kindNow ?? undefined, typeof size === 'string' ? undefined : size)
  const riseMade = choices.kind === 'pipe' ? riseStylesFor(turnAngles) : riseStylesFor([...otherSlopes, 90])
  const pipeName = typeNow?.name ?? 'This pipe'
  const riseWhyNot = (s: RiseStyle): string | null => (riseMade.includes(s) ? null : choices.kind === 'pipe' ? `${pipeName} has no ${riseStyleLabel(s).replace(' slope', '')} bend, so it can't rise on that slope` : `No ${choices.kind} elbow here is made for ${riseStyleLabel(s).replace(' slope', '')}, so it can't rise on that slope`)
  const riseNow = riseWhyNot(choices.riseStyle)
  const newKind = choices.system.startsWith('new:') ? (kinds.find((k) => `new:${k.kind}` === choices.system)?.kind ?? null) : null
  return (
    <div className="flex flex-col gap-3" data-testid="route-panel">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium">Route {choices.kind}</span>
        <Button variant="ghost" size="icon-sm" aria-label="Stop routing" onClick={onStop}>
          <X />
        </Button>
      </div>
      <ToggleGroup
        type="single"
        variant="outline"
        size="sm"
        value={choices.kind}
        onValueChange={(v) => {
          if (v !== 'duct' && v !== 'pipe') return
          const first = systemKindsFor(v)[0]?.kind ?? 'other'
          chooseSystem({ ...choices, kind: v, system: `new:${first}`, systemName: '' })
        }}
        aria-label="What to route"
      >
        <ToggleGroupItem value="duct" aria-label="Duct" data-testid="route-kind-duct">
          Duct
        </ToggleGroupItem>
        <ToggleGroupItem value="pipe" aria-label="Pipe" data-testid="route-kind-pipe">
          Pipe
        </ToggleGroupItem>
      </ToggleGroup>
      <Field>
        <FieldLabel htmlFor="bm-route-system">System</FieldLabel>
        <Select value={choices.system} onValueChange={(v) => chooseSystem({ ...choices, system: v, systemName: '' })}>
          <SelectTrigger id="bm-route-system" size="sm" data-testid="route-system">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className={CLOSES_AT_ONCE}>
            {mine.length > 0 && (
              <SelectGroup>
                <SelectLabel>In this model</SelectLabel>
                {mine.map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {s.name}
                  </SelectItem>
                ))}
              </SelectGroup>
            )}
            <SelectGroup>
              <SelectLabel>New system</SelectLabel>
              {kinds.map((k) => (
                <SelectItem key={k.kind} value={`new:${k.kind}`}>
                  New {k.label.toLowerCase()}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
        <FieldDescription>Starting on an existing run continues its system. Choosing a system loads its pipe type.</FieldDescription>
      </Field>
      {newKind && (
        <Field>
          <FieldLabel htmlFor="bm-route-system-name">Name of the new system</FieldLabel>
          <Input id="bm-route-system-name" value={choices.systemName} placeholder={proposedSystemName(newKind, systems)} onChange={(e) => set({ systemName: e.target.value })} data-testid="route-system-name" />
          <FieldDescription>Leave it empty for {proposedSystemName(newKind, systems)}.</FieldDescription>
        </Field>
      )}
      {choices.kind === 'duct' ? (
        <FieldGroup className="flex flex-col gap-2">
          <ToggleGroup type="single" variant="outline" size="sm" value={choices.shape} onValueChange={(v) => (v === 'rect' || v === 'round') && set({ shape: v })} aria-label="Duct shape">
            <ToggleGroupItem value="rect">Rectangular</ToggleGroupItem>
            <ToggleGroupItem value="round">Round</ToggleGroupItem>
          </ToggleGroup>
          {choices.shape === 'rect' ? (
            <div className="grid grid-cols-2 gap-2">
              <Field>
                <FieldLabel htmlFor="bm-route-w">Width (in)</FieldLabel>
                <Input id="bm-route-w" inputMode="decimal" value={choices.widthIn} onChange={(e) => set({ widthIn: e.target.value })} />
              </Field>
              <Field>
                <FieldLabel htmlFor="bm-route-h">Height (in)</FieldLabel>
                <Input id="bm-route-h" inputMode="decimal" value={choices.heightIn} onChange={(e) => set({ heightIn: e.target.value })} />
              </Field>
            </div>
          ) : (
            <Field>
              <FieldLabel htmlFor="bm-route-d">Diameter (in)</FieldLabel>
              <Input id="bm-route-d" inputMode="decimal" value={choices.diameterIn} onChange={(e) => set({ diameterIn: e.target.value })} />
            </Field>
          )}
        </FieldGroup>
      ) : (
        <div className="grid grid-cols-2 gap-2">
          {typesHere.length > 0 && (
            <Field className="col-span-2">
              <FieldLabel htmlFor="bm-route-pipe-type">Pipe type</FieldLabel>
              <Select
                value={typeNow?.name ?? BY_MATERIAL}
                onValueChange={(v) => {
                  const next = pipeTypes && kindNow ? pipeTypes.withType(choices, v, kindNow) : null
                  if (!next) return set({ pipeType: '' })
                  onChange(next)
                }}
              >
                <SelectTrigger id="bm-route-pipe-type" size="sm" data-testid="route-pipe-type">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className={CLOSES_AT_ONCE}>
                  <SelectGroup>
                    {typesHere.map((t) => (
                      <SelectItem key={t.name} value={t.name}>
                        {t.name}
                        {t.description ? ` — ${t.description}` : ''}
                      </SelectItem>
                    ))}
                    <SelectItem value={BY_MATERIAL}>No pipe type: pick the material</SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
              <FieldDescription>Fittings follow the type&apos;s material and any fitting picked on it in {pipeTypes?.home ?? 'Pipe types'}.</FieldDescription>
            </Field>
          )}
          <Field>
            <FieldLabel htmlFor="bm-route-n">Size (in)</FieldLabel>
            <Input id="bm-route-n" inputMode="decimal" value={choices.nominalIn} onChange={(e) => set({ nominalIn: e.target.value })} />
          </Field>
          <Field className="col-span-2">
            <FieldLabel htmlFor="bm-route-mat">Material</FieldLabel>
            <Select value={materialValue(choices)} onValueChange={(v) => set({ ...(fromMaterialValue(v) ?? {}), pipeType: '' })}>
              <SelectTrigger id="bm-route-mat" size="sm" data-testid="route-material">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className={CLOSES_AT_ONCE}>
                {pipeMaterialChoices().map((m) => (
                  <SelectGroup key={m.material}>
                    <SelectLabel>{m.label}</SelectLabel>
                    {m.specs.map((s) => (
                      <SelectItem key={s.value} value={s.value}>
                        {s.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                ))}
              </SelectContent>
            </Select>
          </Field>
        </div>
      )}
      <RouteSections choices={choices} size={size} systems={systems} onChange={set} />
      {levels.length === 0 && onAddLevel && <AddLevel what="Routes" idPrefix="route-level" onAddLevel={onAddLevel} onUseArchitectLevels={onUseArchitectLevels} />}
      <div className="grid grid-cols-2 gap-2">
        <Field>
          <FieldLabel htmlFor="bm-route-level">Level</FieldLabel>
          <Select value={levelId ?? undefined} onValueChange={onLevel} disabled={levels.length === 0}>
            <SelectTrigger id="bm-route-level" size="sm">
              <SelectValue placeholder={levels.length === 0 ? 'No levels yet' : 'Choose'} />
            </SelectTrigger>
            <SelectContent className={CLOSES_AT_ONCE}>
              <SelectGroup>
                {levels.map((l) => (
                  <SelectItem key={l.id} value={l.id}>
                    {l.name}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </Field>
        <Field>
          <FieldLabel htmlFor="bm-route-elev">Height (ft)</FieldLabel>
          <Input id="bm-route-elev" inputMode="decimal" value={choices.elevationFt} onChange={(e) => set({ elevationFt: e.target.value })} data-testid="route-elevation" />
        </Field>
      </div>
      <Field>
        <FieldLabel htmlFor="bm-route-rise">Rises and drops</FieldLabel>
        <ToggleGroup id="bm-route-rise" type="single" variant="outline" size="sm" className="flex-wrap" value={choices.riseStyle} onValueChange={(v) => isRiseStyle(v) && !riseWhyNot(v) && set({ riseStyle: v })} aria-label="Rises and drops" data-testid="route-rise-style">
          {riseOffered.map((s) => {
            const why = riseWhyNot(s)
            return (
              <ToggleGroupItem key={s} value={s} disabled={why !== null} title={why ?? undefined} aria-label={why ? `${riseStyleLabel(s)}: ${why}` : riseStyleLabel(s)} data-testid={`route-rise-${s}`}>
                {riseStyleLabel(s)}
              </ToggleGroupItem>
            )
          })}
        </ToggleGroup>
        {riseNow && (
          <FieldDescription className="text-destructive" data-testid="route-rise-unavailable">
            {riseNow}. Pick another slope or Straight.
          </FieldDescription>
        )}
        <FieldDescription>Change the height while drawing (or press ] and [) and the run rises or drops at the current point. In 3D, Z, Shift or the vertical line through the last point draws straight up or down.</FieldDescription>
        {angles.length > 0 && (
          <FieldDescription data-testid="route-bend-angles">
            {typeNow?.name} bends: {angles.map(angleText).join(', ')}. Turns are drawn at {turnAngles.map(angleText).join(', ')}.
          </FieldDescription>
        )}
      </Field>
      {graded && kindNow && (
        <FieldGroup className="flex flex-col gap-2" data-testid="route-slope">
          <Field>
            <FieldLabel htmlFor="bm-route-slope">Slope</FieldLabel>
            <Select value={choices.slopeInPerFt || SYSTEM_DEFAULT} onValueChange={(v) => set({ slopeInPerFt: v === SYSTEM_DEFAULT ? '' : v })}>
              <SelectTrigger id="bm-route-slope" size="sm" data-testid="route-slope-value">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className={CLOSES_AT_ONCE}>
                <SelectGroup>
                  <SelectItem value={SYSTEM_DEFAULT}>System rule ({systemSlopeText(choices, kindNow, systems)})</SelectItem>
                  {SLOPE_CHOICES.map((s) => (
                    <SelectItem key={s.value} value={s.value}>
                      {s.label}
                    </SelectItem>
                  ))}
                  {choices.slopeInPerFt && !SLOPE_CHOICES.some((s) => s.value === choices.slopeInPerFt) && <SelectItem value={choices.slopeInPerFt}>{inPerFtLabel(Number(choices.slopeInPerFt))}</SelectItem>}
                </SelectGroup>
              </SelectContent>
            </Select>
          </Field>
          <Field>
            <FieldLabel htmlFor="bm-route-fall">Falls</FieldLabel>
            <ToggleGroup id="bm-route-fall" type="single" variant="outline" size="sm" value={choices.slopeDirection ?? 'auto'} onValueChange={(v) => (v === 'auto' || v === 'down' || v === 'up') && set({ slopeDirection: v })} aria-label="Which way the drain falls" data-testid="route-slope-direction">
              <ToggleGroupItem value="auto">Toward the main</ToggleGroupItem>
              <ToggleGroupItem value="down">Down as drawn</ToggleGroupItem>
              <ToggleGroupItem value="up">Up as drawn</ToggleGroupItem>
            </ToggleGroup>
            <FieldDescription>Toward the main: a branch falls into the pipe it joins, whichever way you draw it; a run on its own falls the way you draw it.</FieldDescription>
          </Field>
        </FieldGroup>
      )}
      <Field>
        <FieldLabel htmlFor="bm-route-snap">Snap increment</FieldLabel>
        <ToggleGroup
          id="bm-route-snap"
          type="single"
          variant="outline"
          size="sm"
          className="flex flex-wrap justify-start"
          value={snapGridLabel(snapGridMm)}
          onValueChange={(val) => {
            if (!val) return
            const opt = SNAP_GRID_OPTIONS.find((o) => o.shortLabel === val)
            if (opt) setSnapGridMm(opt.mm)
          }}
          aria-label="Route snap grid increment"
          data-testid="route-snap-grid"
        >
          {SNAP_GRID_OPTIONS.map((opt) => (
            <ToggleGroupItem key={opt.shortLabel} value={opt.shortLabel} className="px-2 text-xs" data-testid={`route-snap-${opt.shortLabel}`}>
              {opt.shortLabel}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <FieldDescription>Hold Alt while dragging or routing to override temporarily to Off (1 mm free move).</FieldDescription>
      </Field>
      <Field>
        <FieldLabel htmlFor="bm-route-angle-snap">Angle snap</FieldLabel>
        <ToggleGroup
          id="bm-route-angle-snap"
          type="single"
          variant="outline"
          size="sm"
          className="flex flex-wrap justify-start"
          value={angleSnap}
          onValueChange={(val) => {
            if (isAngleSnapMode(val)) setAngleSnap(val)
          }}
          aria-label="Route angle snap"
          data-testid="route-angle-snap"
        >
          {ANGLE_SNAP_OPTIONS.map((opt) => (
            <ToggleGroupItem key={opt.mode} value={opt.mode} className="px-2 text-xs" data-testid={`route-angle-snap-${opt.mode}`}>
              {opt.shortLabel}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <FieldDescription>Snaps horizontal route turns to 90°, 45°, or Free (any angle). Hold Alt for temporary Free.</FieldDescription>
      </Field>
      {onInherit && (
        <Field>
          <Button size="sm" variant={inheritArmed ? 'default' : 'outline'} aria-pressed={inheritArmed} onClick={onInherit} data-testid="route-inherit">
            <Pipette data-icon="inline-start" />
            {inheritArmed ? 'Click a pipe, fitting or part…' : 'Inherit from a pipe or part'}
          </Button>
          <FieldDescription>Takes the height there, and the size, system and slope of what you click. Esc or press it again to stop.</FieldDescription>
        </Field>
      )}
      {(choices.kind === 'duct' || elbowFamiliesFor(choices).length > 0 || takeoffs.length > 0) && (
        <div className="grid grid-cols-1 gap-2">
          {elbowFamiliesFor(choices).length > 0 && (
            <FamilySelect id="bm-route-elbow" label="Elbows" value={choices.elbowFamily} families={elbowFamiliesFor(choices)} onChange={(v) => set({ elbowFamily: v })} testId="route-elbow" />
          )}
          {takeoffs.length > 0 && (
            <FamilySelect id="bm-route-takeoff" label="Branch takeoffs" value={choices.takeoffFamily} families={takeoffs} onChange={(v) => set({ takeoffFamily: v })} testId="route-takeoff" />
          )}
          {gravity && <FieldDescription>Drain branches use the fitting for their angle and flow direction.</FieldDescription>}
          {!gravity && (
            <Field>
              <FieldLabel>Branch face</FieldLabel>
              <ToggleGroup
                type="single"
                variant="outline"
                size="sm"
                value={choices.tapFace ?? 'side'}
                onValueChange={(v) => (v === 'side' || v === 'top' || v === 'bottom') && set({ tapFace: v })}
                aria-label="Branch takeoff face"
                data-testid="route-tap-face"
              >
                <ToggleGroupItem value="side" data-testid="route-tap-face-side">Side</ToggleGroupItem>
                <ToggleGroupItem value="top" data-testid="route-tap-face-top">Top</ToggleGroupItem>
                <ToggleGroupItem value="bottom" data-testid="route-tap-face-bottom">Bottom</ToggleGroupItem>
              </ToggleGroup>
              <FieldDescription>Top or Bottom taps a level trunk straight up or down in 2D plan views.</FieldDescription>
            </Field>
          )}
        </div>
      )}
      {typeof size === 'string' && (
        <FieldDescription className="text-danger-600" role="alert">
          {size}
        </FieldDescription>
      )}
      {levels.length === 0 && <FieldDescription>Runs sit on a level and this model has none yet: use Add level in the message over the view, or Model › Add level.</FieldDescription>}
      {myDefaults && (
        <>
          <Separator />
          <RouteDefaultsControl choices={choices} api={myDefaults} />
        </>
      )}
      <Separator />
      {checks && checks.length > 0 && <RouteChecks checks={checks} />}
      <FieldDescription>
        Click (or press and drag) from a connector, an open end, a run or a point; click or drag to each next point; click a connector or run to finish there. Enter finishes at the last point, Esc cancels. O then click offsets around what is in the way.
      </FieldDescription>
      <Button size="sm" variant="outline" onClick={onFinish} disabled={finishBlocked !== null} title={finishBlocked ?? undefined} data-testid="route-finish">
        <Check data-icon="inline-start" />
        {pointCount > 0 ? `Finish here (${pointCount} point${pointCount === 1 ? '' : 's'})` : 'Finish here'}
      </Button>
      {finishBlocked && <FieldDescription>{finishBlocked}</FieldDescription>}
    </div>
  )
}

/** The preview's findings on the route being drawn: what each crossing needs, and what Finish does about it. */
export function RouteChecks({ checks }: { checks: readonly RouteCheckLine[] }) {
  return (
    <Alert variant="destructive" data-testid="route-checks" aria-live="polite">
      <CircleAlert />
      <AlertTitle>
        Along this route ({checks.length} {checks.length === 1 ? 'place' : 'places'})
      </AlertTitle>
      <AlertDescription>
        <ul className="flex flex-col gap-1">
          {checks.map((c) => (
            <li key={c.key} data-testid="route-check-line">
              {c.message}
            </li>
          ))}
        </ul>
        <p>Finish places what each crossing needs where this model has a type for it; anything else stays on the Checklist with Select and Fix. Esc cancels the route.</p>
      </AlertDescription>
    </Alert>
  )
}

function FamilySelect({ id, label, value, families, onChange, testId }: { id: string; label: string; value: string; families: readonly { id: string; name: string }[]; onChange: (v: string) => void; testId: string }) {
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Select value={value || SYSTEM_DEFAULT} onValueChange={(v) => onChange(v === SYSTEM_DEFAULT ? '' : v)}>
        <SelectTrigger id={id} size="sm" data-testid={testId}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent className={CLOSES_AT_ONCE}>
          <SelectGroup>
            <SelectItem value={SYSTEM_DEFAULT}>The system&apos;s default</SelectItem>
            {families.map((f) => (
              <SelectItem key={f.id} value={f.id}>
                {f.name}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
    </Field>
  )
}
