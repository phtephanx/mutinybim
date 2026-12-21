'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Camera, ChevronDown, Footprints, Home, LayoutTemplate, Scan } from 'lucide-react'
import type { ModelViewer3D } from '@permitzip/bim-viewer-3d'
import {
  isElevationSide,
  PROJECTIONS,
  squareOnSide,
  type ElevationSide,
  type Projection,
  type Side,
} from '@permitzip/bim-viewer-3d/light'
import { Button } from '../../ui/button'
import { cn } from '../../ui/cn'
import { Slider } from '../../ui/slider'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from '../../ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../ui/tooltip'
import { PROJECTION_SHORTCUT } from '../building-model-ribbon'
import { OrientationBall } from './OrientationBall'

const RAD_TO_DEG = 180 / Math.PI
/** Keys that adjust a slider thumb; stop them from bubbling to the menu's roving focus or the window's geometry nudge, while leaving Escape and Tab alone. */
const SLIDER_ADJUST_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'])

interface Props {
  readonly viewer: Pick<ModelViewer3D, 'orientation' | 'onCameraChange' | 'orientTo' | 'orbitBy' | 'frame' | 'camera3dState' | 'setFovDeg' | 'walking' | 'setWalk' | 'onWalkChange' | 'walkSpeed' | 'setWalkSpeed' | 'onWalkSpeedChange'> &
    Partial<Pick<ModelViewer3D, 'gameWalking' | 'setGameWalk' | 'onGameWalkChange'>>
  /** Space to leave on the right (the properties panel), px. */
  readonly rightInset: number
  readonly canCreateViews: boolean
  readonly blockedReason: string
  readonly onCreatePlan: () => void
  readonly onCreateElevation: (side: ElevationSide) => void
  /** Degrees clockwise from plan north to true north: the compass dial's N points there. */
  readonly trueNorthDeg: number
  readonly projection: Projection
  readonly onProjectionChange: (projection: Projection) => void
  readonly onCameraTools?: () => void
  readonly cameraToolsOpen?: boolean
  /** Saved 3D & walkthrough views for one-click jump right from the 3D orientation menu. */
  readonly saved3dViews?: ReadonlyArray<{ readonly id: string; readonly name: string; readonly realistic?: boolean }>
  readonly onOpen3dView?: (viewId: string) => void
  /** Smart Walk toggle (drops you onto a floor/room when zoomed out, or starts Game Walk immediately at eye level). */
  readonly walkDropActive?: boolean
  readonly onWalkToggle?: () => void
}

export const PROJECTION_LABEL: Record<Projection, string> = { perspective: 'Perspective', orthographic: 'Orthographic' }
export const otherProjection = (p: Projection): Projection => (p === 'orthographic' ? 'perspective' : 'orthographic')

/**
 * Orientation controls for the 3D view, top right: the orientation ball, then a
 * flat toolbar with Home, the Walk switch, the projection switch, a compass
 * dial whose N is true north, and a concise options menu (saved 3D walkthroughs,
 * projection, FOV, and plan/elevation creation).
 */
export function OrientationControls({ viewer, rightInset, canCreateViews, blockedReason, onCreatePlan, onCreateElevation, trueNorthDeg, projection, onProjectionChange, onCameraTools, cameraToolsOpen, saved3dViews, onOpen3dView, walkDropActive = false, onWalkToggle }: Props) {
  const dialRef = useRef<HTMLSpanElement | null>(null)
  const [squareOn, setSquareOn] = useState<Side | null>(null)
  const [available, setAvailable] = useState(true)
  /** Lens angle the menu shows; re-read whenever the menu opens, so a saved view's camera shows through. */
  const [fovDeg, setFovDeg] = useState(() => viewer.camera3dState()?.fovDeg ?? 45)
  /** Whether the walk holds: pressed while W A S D walk the camera (it also starts from the keyboard, so the viewer is the one to ask). */
  const [walking, setWalking] = useState(() => viewer.walking())
  const [gameWalking, setGameWalking] = useState(() => viewer.gameWalking?.() ?? false)
  /** The walk's pace, as the slider shows it (the wheel turns it too, so the viewer is the one to ask). */
  const [speed, setSpeed] = useState(() => viewer.walkSpeed())

  useEffect(() => viewer.onWalkChange(setWalking), [viewer])
  useEffect(() => viewer.onGameWalkChange?.(setGameWalking) ?? undefined, [viewer])
  useEffect(() => viewer.onWalkSpeedChange(setSpeed), [viewer])
  const anyWalking = walking || gameWalking

  const follow = useCallback(() => {
    const o = viewer.orientation()
    setAvailable(o !== null)
    if (!o) return
    // Facing north (camera on the south side) puts plan north up; turning to face west puts it on the right.
    if (dialRef.current) dialRef.current.style.transform = `rotate(${(o.azimuth * RAD_TO_DEG + trueNorthDeg).toFixed(2)}deg)`
    setSquareOn(squareOnSide(o))
  }, [viewer, trueNorthDeg])

  useEffect(() => {
    let frame = 0
    const schedule = () => {
      if (frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        follow()
      })
    }
    schedule()
    const off = viewer.onCameraChange(schedule)
    return () => {
      off()
      if (frame) cancelAnimationFrame(frame)
    }
  }, [viewer, follow])

  if (!available) return null

  const onTop = squareOn === 'top'
  const side = isElevationSide(squareOn) ? squareOn : null

  return (
    <div
      // Only the ball and the toolbar take the pointer; the space around them is the canvas.
      // Sit above the CameraTools playback overlay (z-20) so clicking Walk/Home/Ortho hands off cleanly.
      className="pointer-events-none absolute top-3 z-30 flex flex-col items-center gap-1.5 *:pointer-events-auto"
      style={{ right: rightInset + 12 }}
      data-testid="orientation-controls"
      data-square-on={squareOn ?? ''}
      data-projection={projection}
      data-walking={anyWalking ? 'true' : 'false'}
    >
      <OrientationBall viewer={viewer} />
      <div className="flex items-center gap-1 rounded-md border bg-background/95 p-0.5 shadow-sm" role="toolbar" aria-label="View orientation">
        {onCameraTools && <Tooltip>
          <TooltipTrigger asChild>
            <Button variant={cameraToolsOpen ? 'secondary' : 'ghost'} size="icon-sm" aria-label="Camera tools" aria-expanded={cameraToolsOpen} onClick={onCameraTools}><Camera /></Button>
          </TooltipTrigger>
          <TooltipContent>Camera tools</TooltipContent>
        </Tooltip>}
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label="Home view" data-testid="orientation-home" onClick={() => void viewer.frame().catch((err: unknown) => console.error('[OrientationControls] home failed', err))}>
              <Home />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Home: everything in view from the south-east (F)</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <span>
              <Button
                variant={anyWalking || walkDropActive ? 'secondary' : 'ghost'}
                size="sm"
                className="h-7 gap-1 px-2 text-[11px] font-medium"
                disabled={!onWalkToggle && projection === 'orthographic'}
                aria-label="Walk the model"
                aria-pressed={anyWalking || walkDropActive}
                data-testid="orientation-walk"
                onClick={(e) => {
                  if (onWalkToggle) {
                    onWalkToggle()
                  } else if (viewer.setGameWalk) {
                    if (walking) viewer.setWalk(false)
                    viewer.setGameWalk(!gameWalking)
                  } else {
                    viewer.setWalk(!walking)
                  }
                  // The keyboard belongs to the walk now: Space must not press this button again.
                  e.currentTarget.blur()
                }}
              >
                <Footprints className="size-3.5" />
                <span>{walkDropActive ? 'Drop…' : anyWalking ? 'Exit' : 'Walk'}</span>
              </Button>
            </span>
          </TooltipTrigger>
          <TooltipContent>
            {!onWalkToggle && projection === 'orthographic'
              ? `Walk mode needs perspective projection. Switch to perspective (${PROJECTION_SHORTCUT}) to walk.`
              : walkDropActive
                ? 'Click any floor or room to drop in at eye level (Esc cancels)'
                : anyWalking
                  ? 'First-person Walk active: WASD move, click viewport to look around, Shift sprint, Esc stops.'
                  : 'Walk in first person: drops you onto any floor or room at eye level with WASD + mouse look, stairs & wall collision'}
          </TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              className="h-7 px-1.5 text-[11px] font-medium"
              aria-label={`${projection === 'orthographic' ? 'Ortho' : 'Persp'}: ${PROJECTION_LABEL[projection].toLowerCase()} projection. Switch to ${PROJECTION_LABEL[otherProjection(projection)].toLowerCase()}`}
              data-testid="orientation-projection-toggle"
              onClick={() => onProjectionChange(otherProjection(projection))}
            >
              {projection === 'orthographic' ? 'Ortho' : 'Persp'}
            </Button>
          </TooltipTrigger>
          <TooltipContent>
            {PROJECTION_LABEL[projection]}. Switch to {PROJECTION_LABEL[otherProjection(projection)].toLowerCase()} ({PROJECTION_SHORTCUT})
          </TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <span
              role="img"
              tabIndex={0}
              aria-label={`Compass. True north is ${trueNorthDeg}° clockwise from plan north.`}
              data-testid="compass-dial"
              data-true-north={trueNorthDeg}
              className="relative flex size-7 items-center justify-center rounded-full border border-muted-foreground/40 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <span ref={dialRef} aria-hidden className="absolute inset-0 flex flex-col items-center pt-px">
                <span className="text-[8px] font-bold leading-none text-danger-600">N</span>
                <span className="mt-px h-2 w-0.5 rounded-full bg-danger-600" />
              </span>
            </span>
          </TooltipTrigger>
          <TooltipContent>True north is {trueNorthDeg}° clockwise from plan north. Set it under Manage › True north.</TooltipContent>
        </Tooltip>
        <DropdownMenu onOpenChange={(open) => {
          if (!open) return
          const camera = viewer.camera3dState()
          if (camera) setFovDeg(camera.fovDeg)
        }}>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label="Orientation options">
              <ChevronDown />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-72 max-h-[75vh] overflow-y-auto">
            {saved3dViews && saved3dViews.length > 0 && onOpen3dView && (
              <>
                <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">3D walkthroughs &amp; views</DropdownMenuLabel>
                <DropdownMenuGroup>
                  {saved3dViews.map((v) => (
                    <DropdownMenuItem key={v.id} onSelect={() => onOpen3dView(v.id)} data-testid={`orientation-3d-view-${v.id}`}>
                      <span className="truncate">{v.name}</span>
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuGroup>
                <DropdownMenuSeparator />
              </>
            )}
            <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">Projection</DropdownMenuLabel>
            <DropdownMenuRadioGroup
              value={projection}
              onValueChange={(v) => {
                const picked = PROJECTIONS.find((p) => p === v)
                if (picked) onProjectionChange(picked)
              }}
            >
              {PROJECTIONS.map((p) => (
                <DropdownMenuRadioItem key={p} value={p} data-testid={`orientation-projection-${p}`}>
                  {PROJECTION_LABEL[p]}
                  {p !== projection && <DropdownMenuShortcut>{PROJECTION_SHORTCUT}</DropdownMenuShortcut>}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
            {/* A plain row, not a menu item: dragging the slider must not close the menu. */}
            <div
              className="px-2 py-1.5"
              data-testid="orientation-fov"
              onKeyDown={(e) => {
                if (SLIDER_ADJUST_KEYS.has(e.key)) e.stopPropagation()
              }}
            >
              <div className={cn('flex items-center justify-between gap-2 pb-1.5', projection === 'orthographic' && 'opacity-60')}>
                <span
                  className="text-xs font-normal text-muted-foreground"
                  title="The perspective camera's lens angle. An orthographic view is not affected until you switch back to perspective."
                >
                  Field of view
                </span>
                <span className="font-mono text-xs text-muted-foreground">{Math.round(fovDeg)}&deg;</span>
              </div>
              <Slider
                value={[fovDeg]}
                min={5}
                max={120}
                step={1}
                disabled={projection === 'orthographic'}
                aria-label="Field of view in degrees"
                onValueChange={(values) => {
                  const next = values[0]
                  if (next === undefined) return
                  setFovDeg(next)
                  viewer.setFovDeg(next, { settle: false })
                }}
                onValueCommit={(values) => {
                  const next = values[0]
                  if (next === undefined) return
                  viewer.setFovDeg(next, { settle: true })
                }}
              />
            </div>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuItem disabled={!canCreateViews || !onTop} onSelect={onCreatePlan}>
                <LayoutTemplate data-icon="inline-start" />
                {canCreateViews ? (onTop ? 'Create plan view from here' : 'Create plan view from here (turn to Top first)') : blockedReason}
              </DropdownMenuItem>
              <DropdownMenuItem disabled={!canCreateViews || !side} onSelect={() => side && onCreateElevation(side)}>
                <Scan data-icon="inline-start" />
                {canCreateViews ? (side ? `Create ${side} elevation from here` : 'Create elevation from here (turn to a side first)') : blockedReason}
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {/* Only while walking: the pace, as a multiple of the distance-led speed. The slider works in log terms, so its middle is 100% and every step feels the same. */}
      {anyWalking && (
        <div
          className="w-44 rounded-md border bg-background/95 p-1.5 shadow-sm"
          data-testid="orientation-walk-speed"
          onKeyDown={(e) => {
            if (SLIDER_ADJUST_KEYS.has(e.key)) e.stopPropagation()
          }}
        >
          <div className="flex items-center justify-between gap-2 pb-1">
            <span className="text-xs font-normal text-muted-foreground">Walk speed</span>
            <span className="font-mono text-xs text-muted-foreground">{Math.round(speed * 100)}%</span>
          </div>
          <Slider
            value={[Math.log10(speed)]}
            min={-1}
            max={1}
            step={0.05}
            aria-label="Walk speed"
            onValueChange={(values) => {
              const next = values[0]
              if (next === undefined) return
              viewer.setWalkSpeed(Math.pow(10, next))
            }}
          />
        </div>
      )}
      {(onTop || side) && (
        <Tooltip>
          <TooltipTrigger asChild>
            <span>
              <Button
                size="sm"
                variant="outline"
                className="bg-background/95 shadow-sm"
                disabled={!canCreateViews}
                data-testid="orientation-create-from-here"
                onClick={() => (onTop ? onCreatePlan() : side && onCreateElevation(side))}
              >
                {onTop ? <LayoutTemplate data-icon="inline-start" /> : <Scan data-icon="inline-start" />}
                {onTop ? 'Plan view from here' : `${side ? side.charAt(0).toUpperCase() + side.slice(1) : ''} elevation from here`}
              </Button>
            </span>
          </TooltipTrigger>
          <TooltipContent>{canCreateViews ? (onTop ? 'Save a floor plan view for a level' : 'Save this side as an elevation view (a section just outside the model)') : blockedReason}</TooltipContent>
        </Tooltip>
      )}
    </div>
  )
}
