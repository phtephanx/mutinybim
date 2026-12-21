'use client'

import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { toast } from 'sonner'
import { diagramSelectionIndex, evaluateDiagram, unitSystemOf, type DiagramNodeBox, type DiagramTextBox, type ModelState, type Vec2, type ViewElement } from '@permitzip/bim-kernel'
import { Button } from '../../ui/button'
import type { SubmitCommand } from '../views-sheets/types'
import { pinCommand, resetTextCommand, textLeaderCommand, textOffsetCommand } from './diagram-commands'
import { snapDiagramDrag, type DiagramAlignmentGuide, type DiagramRect } from './diagram-snap'

const PRIMARY = 'var(--mutiny-selection)'
/** A press that travels less than this (paper mm) is a click. */
const CLICK_MM = 1

interface Props {
  readonly model: ModelState
  readonly view: ViewElement
  /** Drawing mm (y up) to paper mm (y down) for the open view, and back. */
  readonly toPaper: (p: Vec2) => Vec2
  readonly toDrawing: (p: Vec2) => Vec2
  readonly paperOf: (e: React.PointerEvent<SVGElement>) => Vec2 | null
  readonly selectedIds: readonly string[]
  readonly canEdit: boolean
  readonly blockedReason: string
  readonly submit: SubmitCommand
  /** Select a model element (null clears), as a click in a plan or the 3D view does. */
  readonly onSelect: (elementId: string | null) => void
  readonly hint: (message: string) => void
}

/** A press on a target: equipment can be dragged to a new place; a piece of pipe only selects; a block of text or its leader elbow/anchor moves on its own. */
type Drag = {
  readonly pointerId: number
  readonly id: string
  readonly name: string
  readonly pipe: boolean
  readonly from: Vec2
  readonly to: Vec2
  readonly root: SVGSVGElement
  readonly textKey?: string
  readonly leaderHandle?: 'elbow' | 'anchor'
  readonly rect?: DiagramRect
  readonly free?: boolean
}

/** Paper mm under a screen point on the overlay (its viewBox is the paper). */
function paperAt(root: SVGSVGElement, clientX: number, clientY: number): Vec2 | null {
  const r = root.getBoundingClientRect()
  const vb = root.viewBox?.baseVal
  if (!r.width || !r.height || !vb || !vb.width) return null
  return { x: vb.x + ((clientX - r.left) / r.width) * vb.width, y: vb.y + ((clientY - r.top) / r.height) * vb.height }
}

/** Project a paper point onto the closest point on a host's paper segments so a dragged leader anchor dot stays glued to its pipe/run. */
function snapPaperToSegments(segments: ReadonlyArray<readonly [Vec2, Vec2]>, p: Vec2): Vec2 | null {
  let best: Vec2 | null = null
  let bestD = Infinity
  for (const [a, b] of segments) {
    const dx = b.x - a.x
    const dy = b.y - a.y
    const len2 = dx * dx + dy * dy
    const t = len2 < 1e-6 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2))
    const q = { x: a.x + dx * t, y: a.y + dy * t }
    const d = Math.hypot(p.x - q.x, p.y - q.y)
    if (d < bestD) {
      bestD = d
      best = q
    }
  }
  return best
}

/** Project a paper point onto a host box perimeter so a dragged equipment leader anchor dot stays glued to the symbol rim. */
function snapPaperToBoxPerimeter(r: { readonly x: number; readonly y: number; readonly w: number; readonly h: number }, p: Vec2): Vec2 {
  const minX = r.x
  const maxX = r.x + r.w
  const minY = r.y
  const maxY = r.y + r.h
  const cx = Math.max(minX, Math.min(maxX, p.x))
  const cy = Math.max(minY, Math.min(maxY, p.y))
  const inside = p.x >= minX && p.x <= maxX && p.y >= minY && p.y <= maxY
  if (!inside) return { x: cx, y: cy }
  const dL = Math.abs(p.x - minX)
  const dR = Math.abs(maxX - p.x)
  const dT = Math.abs(p.y - minY)
  const dB = Math.abs(maxY - p.y)
  const m = Math.min(dL, dR, dT, dB)
  if (m === dL) return { x: minX, y: cy }
  if (m === dR) return { x: maxX, y: cy }
  if (m === dT) return { x: cx, y: minY }
  return { x: cx, y: maxY }
}

/**
 * Revit/floor-plan-grade smart elbow snapping for diagram leaders (hold Alt for freehand):
 * - Straight-line (collinear) snap between label edge and anchor dot (drag onto the line to straighten!)
 * - Horizontal shoulder snap (keeps left/right exit razor-flat at tag mid-height)
 * - Full 90° L-bend snap from BOTH top/bottom (`x = midX, y = anchor.y`) AND left/right (`y = midY, x = anchor.x`)
 * - 45° diagonal snap from the anchor dot (for clean textbook 45° pipe callout leaders)
 */
function snapDiagramElbowPaper(
  box: { readonly x: number; readonly y: number; readonly w: number; readonly h: number },
  anchor: Vec2,
  raw: Vec2,
  freehand: boolean,
): { readonly start: Vec2; readonly elbow: Vec2; readonly snapped: boolean; readonly straight: boolean } {
  const midX = box.x + box.w / 2
  const midY = box.y + box.h / 2
  const hTol = 2.8
  const vTol = 2.6
  const diagTol = 2.2
  const straightTol = 2.2

  // Helper: check if `raw` sits close to the straight line from `start` to `anchor`
  const tryStraight = (start: Vec2): { readonly start: Vec2; readonly elbow: Vec2; readonly snapped: true; readonly straight: true } | null => {
    if (freehand) return null
    const dx = anchor.x - start.x
    const dy = anchor.y - start.y
    const len = Math.hypot(dx, dy)
    if (len < 2) return null
    const t = ((raw.x - start.x) * dx + (raw.y - start.y) * dy) / (len * len)
    if (t < 0.08 || t > 0.92) return null
    const proj = { x: start.x + dx * t, y: start.y + dy * t }
    if (Math.hypot(raw.x - proj.x, raw.y - proj.y) <= straightTol) {
      return { start, elbow: proj, snapped: true, straight: true }
    }
    return null
  }

  // Check top/bottom exit zone (above or below the tag box, generous horizontal catch for 90° L-bends off top/bottom!)
  const above = raw.y < box.y - 0.5
  const below = raw.y > box.y + box.h + 0.5
  const inTopBottomBand = (above || below) && (Math.abs(raw.x - midX) <= Math.max(box.w * 0.65, 4.5) || (raw.x >= box.x && raw.x <= box.x + box.w))
  if (inTopBottomBand) {
    const startCenter = { x: midX, y: above ? box.y : box.y + box.h }
    const straightHit = tryStraight(startCenter)
    if (straightHit) return straightHit

    let x = raw.x
    let y = raw.y
    let snapped = false
    if (!freehand) {
      // Snap X to label vertical center OR directly over/under anchor
      if (Math.abs(x - midX) <= vTol) {
        x = midX
        snapped = true
      } else if (Math.abs(x - anchor.x) <= vTol) {
        x = anchor.x
        snapped = true
      }
      // Snap Y to crisp 90° horizontal turn aligned with anchor.y!
      if (Math.abs(y - anchor.y) <= hTol) {
        y = anchor.y
        snapped = true
      } else if (Math.abs(x - midX) < 0.01) {
        // On vertical center drop: snap to 45° diagonal into anchor
        const dxA = Math.abs(anchor.x - x)
        const diagY = anchor.y + (above ? -dxA : dxA)
        if (dxA > 1.5 && Math.abs(y - diagY) <= diagTol) {
          y = diagY
          snapped = true
        }
      }
    }
    const start = { x: Math.abs(x - midX) <= vTol ? midX : Math.max(box.x + 1, Math.min(box.x + box.w - 1, x)), y: above ? box.y : box.y + box.h }
    return { start, elbow: { x, y }, snapped, straight: false }
  }

  // Left or right horizontal exit
  const goRight = raw.x >= midX
  const start = { x: goRight ? box.x + box.w : box.x, y: midY }
  const straightHit = tryStraight(start)
  if (straightHit) return straightHit

  let x = raw.x
  let y = raw.y
  let snapped = false
  if (!freehand) {
    // 1. Horizontal shoulder lock (keeps left/right exit crisp and flat!) or 90° aligned with anchor.y
    if (Math.abs(y - midY) <= hTol) {
      y = midY
      snapped = true
    } else if (Math.abs(y - anchor.y) <= hTol) {
      y = anchor.y
      snapped = true
    }
    // 2. Vertical 90° snap directly over/under anchor dot
    if (Math.abs(x - anchor.x) <= vTol) {
      x = anchor.x
      snapped = true
    } else if (Math.abs(y - midY) < 0.01) {
      // 3. On the horizontal shoulder: snap to a clean 45° diagonal into the anchor dot!
      const dy = Math.abs(anchor.y - y)
      const diagX = anchor.x + (goRight ? -dy : dy)
      if (dy > 1.5 && Math.abs(x - diagX) <= diagTol) {
        x = diagX
        snapped = true
      }
    }
  }
  return { start, elbow: { x, y }, snapped, straight: false }
}

function rectOf(b: Pick<DiagramNodeBox, 'min' | 'max'>, toPaper: (p: Vec2) => Vec2): { x: number; y: number; w: number; h: number } {
  const a = toPaper(b.min)
  const c = toPaper(b.max)
  return { x: Math.min(a.x, c.x), y: Math.min(a.y, c.y), w: Math.abs(c.x - a.x), h: Math.abs(c.y - a.y) }
}

/**
 * Picking and arranging on a live diagram: each piece of equipment is a
 * target over its drawn symbol and text, and each drawn run (between two
 * pieces of equipment or branches) is one too. Click selects it in the model (the properties panel
 * shows it; the same selection shows in plans and 3D); what is selected in
 * the model is outlined here, and a selected run lights every drawn run it is
 * part of, read through the kernel's selection map (`diagramSelectionIndex`)
 * for any add-on's diagram. Dragging a piece of equipment moves it and
 * everything it feeds, saved as a pin hint on the view, never as line work.
 * Text moves on its own: once a piece of equipment (or a pipe) is selected,
 * each block of its text is a target of its own; titles, level names and
 * section labels always are. Dragging one saves a text offset hint, so the
 * words still come from the model and a leader goes back when it is moved
 * well away. Esc cancels a drag.
 */
export function DiagramLayer(props: Props) {
  // The canvas can switch drawings without unmounting. A press or a label menu
  // must never carry over to a different drawing or edit permission.
  return <DiagramInteractions key={JSON.stringify([props.model.modelId, props.view.id, props.canEdit])} {...props} />
}

function DiagramInteractions({ model, view, toPaper, toDrawing, paperOf, selectedIds, canEdit, blockedReason, submit, onSelect, hint }: Props) {
  const units = unitSystemOf(model)
  const evaluation = useMemo(() => evaluateDiagram(model.elements, view, units), [model.elements, view, units])
  const [drag, setDrag] = useState<Drag | null>(null)
  const [hover, setHover] = useState<number | null>(null)
  const [hoverText, setHoverText] = useState<string | null>(null)
  const [labelMenu, setLabelMenu] = useState<{
    readonly clientX: number
    readonly clientY: number
    readonly textKey: string
    readonly text: string
    readonly hasLeader: boolean
    readonly moved: boolean
    readonly customElbow: boolean
    readonly customAnchor: boolean
  } | null>(null)
  const selected = useMemo(() => new Set(selectedIds), [selectedIds])
  useEffect(() => {
    if (!labelMenu) return
    const close = () => setLabelMenu(null)
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLabelMenu(null)
    }
    window.addEventListener('pointerdown', close)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('keydown', onKey)
    }
  }, [labelMenu])
  const index = useMemo(() => (evaluation ? diagramSelectionIndex(evaluation) : null), [evaluation])
  const lit = useMemo(() => new Set(index ? index.entriesFor(selectedIds).flatMap((e) => e.boxes) : []), [index, selectedIds])

  const finish = (d: Drag, snappedDelta?: Vec2) => {
    const rawDelta = { x: d.to.x - d.from.x, y: d.to.y - d.from.y }
    const effective = snappedDelta ?? rawDelta
    const moved = Math.hypot(effective.x, effective.y) >= CLICK_MM
    setDrag(null)
    if (!moved || (d.pipe && !d.textKey)) {
      if (!d.id) {
        hint(`Drag "${d.name}" to move it on this diagram.`)
        return
      }
      onSelect(d.id)
      if (d.textKey) hint(`Selected what "${d.name}" describes. Drag the text to move just the text.`)
      else hint(d.pipe ? `${d.name} selected in the model. Its size, slope and what it carries are on the right; drag its label to move just the label.` : `${d.name} selected. Its properties are on the right; drag it to move it and what it feeds, or drag its text to move just the text.`)
      return
    }
    if (!canEdit) {
      toast.error(blockedReason)
      return
    }
    const a = toDrawing(d.from)
    const b = toDrawing({ x: d.from.x + effective.x, y: d.from.y + effective.y })
    if (d.textKey && d.leaderHandle) {
      const targetText = evaluation?.texts.find((t) => t.key === d.textKey)
      let finalPaper = d.to
      let nextElbowDrawing: Vec2 | undefined
      if (targetText?.leader) {
        const box = rectOf(targetText, toPaper)
        const anchorPaper = toPaper(targetText.leader.end)
        if (d.leaderHandle === 'elbow') {
          finalPaper = snapDiagramElbowPaper(box, anchorPaper, d.to, d.free === true).elbow
        } else {
          if (targetText.leader.hostSegments && targetText.leader.hostSegments.length > 0) {
            const pSegs = targetText.leader.hostSegments.map(([sa, sb]) => [toPaper(sa), toPaper(sb)] as const)
            finalPaper = snapPaperToSegments(pSegs, d.to) ?? d.to
          } else if (targetText.leader.hostBox) {
            finalPaper = snapPaperToBoxPerimeter(rectOf(targetText.leader.hostBox, toPaper), d.to)
          }
          // Keep any 90°-aligned custom elbow moving smartly with the anchor dot as it slides along the pipe!
          if (targetText.leader.customElbow) {
            const oldAnchor = targetText.leader.end
            const oldElbow = targetText.leader.elbow
            const newAnchor = toDrawing(finalPaper)
            const alignedX = Math.abs(oldElbow.x - oldAnchor.x) <= 1.5
            const alignedY = Math.abs(oldElbow.y - oldAnchor.y) <= 1.5
            if (alignedX || alignedY) {
              nextElbowDrawing = {
                x: alignedX ? newAnchor.x : oldElbow.x,
                y: alignedY ? newAnchor.y : oldElbow.y,
              }
            }
          }
        }
      }
      const targetDrawing = toDrawing(finalPaper)
      const command = textLeaderCommand(
        view,
        d.textKey,
        d.leaderHandle === 'elbow'
          ? { elbow: targetDrawing }
          : { anchor: targetDrawing, ...(nextElbowDrawing ? { elbow: nextElbowDrawing } : {}) },
      )
      if (!command) return
      const refusal = submit(command, `adjust the leader ${d.leaderHandle} for "${d.name}" on ${view.name}`)
      if (refusal) toast.error(refusal)
      return
    }
    if (d.textKey) {
      const command = textOffsetCommand(view, d.textKey, { x: b.x - a.x, y: b.y - a.y })
      if (!command) return
      const refusal = submit(command, `move the text "${d.name}" on ${view.name}`)
      if (refusal) toast.error(refusal)
      return
    }
    const command = pinCommand(view, d.id, { x: b.x - a.x, y: b.y - a.y })
    if (!command) return
    const refusal = submit(command, `move ${d.name} on ${view.name}`)
    if (refusal) toast.error(refusal)
  }

  // Non-pipe node paper rects for horizontal/vertical alignment snapping when dragging fixtures, drip legs, or stacks.
  const snapSiblings = useMemo<DiagramRect[]>(() => {
    if (!evaluation) return []
    const out: DiagramRect[] = []
    for (const b of evaluation.boxes) {
      if (b.pipe !== undefined) continue
      const r = rectOf(b, toPaper)
      out.push({ id: b.elementId, x: r.x, y: r.y, w: r.w, h: r.h })
    }
    return out
  }, [evaluation, toPaper])

  const snapFor = (d: Drag): { readonly delta: Vec2; readonly guides: readonly DiagramAlignmentGuide[] } => {
    const raw = { x: d.to.x - d.from.x, y: d.to.y - d.from.y }
    if (!d.rect || d.pipe || d.textKey) return { delta: raw, guides: [] }
    // A nearby alignment guide must never turn a click into a move.
    if (Math.hypot(raw.x, raw.y) < CLICK_MM) return { delta: { x: 0, y: 0 }, guides: [] }
    const snapped = snapDiagramDrag(d.rect, raw, snapSiblings, { disabled: d.free === true })
    return { delta: snapped.delta, guides: snapped.guides }
  }

  // While a press is held the window follows the pointer, so a drag that leaves the box keeps going.
  useEffect(() => {
    if (!drag) return
    const onMove = (e: PointerEvent) => {
      if (e.pointerId !== drag.pointerId) return
      const at = paperAt(drag.root, e.clientX, e.clientY)
      if (at) setDrag((d) => (d ? { ...d, to: at, free: e.altKey } : d))
    }
    const onUp = (e: PointerEvent) => {
      if (e.pointerId !== drag.pointerId) return
      const at = paperAt(drag.root, e.clientX, e.clientY)
      const nextDrag = at ? { ...drag, to: at, free: e.altKey } : { ...drag, free: e.altKey }
      const { delta } = snapFor(nextDrag)
      finish(nextDrag, delta)
    }
    const cancel = () => {
      setDrag(null)
      hint('Move cancelled; nothing changed.')
    }
    const onCancel = (e: PointerEvent) => {
      if (e.pointerId === drag.pointerId) cancel()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      cancel()
    }
    // The flat-view navigator cancels the original press when a chord takes over.
    window.addEventListener('pointercancel', onCancel, true)
    window.addEventListener('blur', cancel)
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('pointercancel', onCancel, true)
      window.removeEventListener('blur', cancel)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('keydown', onKey, true)
    }
  })

  if (!evaluation) return null
  // Bigger boxes first, so a node's own target sits over the bus of what feeds it (and a run over the floor it crosses).
  const boxes = evaluation.boxes.map((b, i) => ({ b, i })).sort((x, y) => (y.b.max.x - y.b.min.x) * (y.b.max.y - y.b.min.y) - (x.b.max.x - x.b.min.x) * (x.b.max.y - x.b.min.y) || x.i - y.i)
  const paperRects = boxes.map(({ b }) => rectOf(b, toPaper))
  const warned = new Set(evaluation.warnings.map((w) => w.elementId))
  // Keep every node, standalone, moved, and selected-owner label directly draggable in one gesture, while letting an unselected run take clicks before its own unmoved callout label.
  const isUnselectedOwnRunCallout = (t: DiagramTextBox) => {
    if (t.elementId === null || t.moved) return false
    const ownerId = t.elementId
    const tr = rectOf(t, toPaper)
    return boxes.some(({ b, i }, idx) => {
      if (!b.pipe || lit.has(i)) return false
      if (b.elementId !== ownerId && !b.pipe.elementIds.includes(ownerId)) return false
      const br = paperRects[idx]!
      const cx = br.x + br.w / 2
      const cy = br.y + br.h / 2
      return cx >= tr.x - 0.5 && cx <= tr.x + tr.w + 0.5 && cy >= tr.y - 0.5 && cy <= tr.y + tr.h + 0.5
    })
  }
  const movableTexts = evaluation.texts.filter((t) => t.text.trim() !== '' && !isUnselectedOwnRunCallout(t))
  const startDrag = (e: React.PointerEvent<SVGElement>, d: Omit<Drag, 'from' | 'to' | 'root' | 'pointerId'>) => {
    // Left button only (a right-click opens the menu).
    if (e.button > 0 || drag) return
    e.stopPropagation()
    const root = e.currentTarget.ownerSVGElement
    const at = paperOf(e)
    if (!at || !root) return
    setDrag({ ...d, pointerId: e.pointerId, from: at, to: at, root })
  }
  const textRect = (t: DiagramTextBox) => {
    const r = rectOf(t, toPaper)
    const live = drag?.textKey === t.key && !drag.leaderHandle
    const liveElbow = drag?.textKey === t.key && drag.leaderHandle === 'elbow'
    const liveAnchor = drag?.textKey === t.key && drag.leaderHandle === 'anchor'
    const isHovered = hoverText === t.key
    const isOwnerSelected = t.elementId !== null && (selected.has(t.elementId) || evaluation.boxes.some((b, i) => b.pipe && b.elementId === t.elementId && lit.has(i)))
    const offset = live && drag ? { x: drag.to.x - drag.from.x, y: drag.to.y - drag.from.y } : { x: 0, y: 0 }
    const baseLeaderStart = t.leader ? toPaper(t.leader.start) : null
    const baseLeaderElbow = t.leader ? toPaper(t.leader.elbow) : null
    const baseLeaderEnd = t.leader ? toPaper(t.leader.end) : null
    const snappedElbowDrag =
      liveElbow && drag && baseLeaderEnd ? snapDiagramElbowPaper(r, baseLeaderEnd, drag.to, drag.free === true) : null
    const snappedAnchorDrag =
      liveAnchor && drag && t.leader
        ? t.leader.hostSegments && t.leader.hostSegments.length > 0
          ? (snapPaperToSegments(
              t.leader.hostSegments.map(([sa, sb]) => [toPaper(sa), toPaper(sb)] as const),
              drag.to,
            ) ?? drag.to)
          : t.leader.hostBox
            ? snapPaperToBoxPerimeter(rectOf(t.leader.hostBox, toPaper), drag.to)
            : drag.to
        : null
    const leaderStart = snappedElbowDrag
      ? snappedElbowDrag.start
      : live && baseLeaderStart
        ? { x: baseLeaderStart.x + offset.x, y: baseLeaderStart.y + offset.y }
        : baseLeaderStart
    const leaderElbow = snappedElbowDrag
      ? snappedElbowDrag.elbow
      : live && baseLeaderElbow
        ? { x: baseLeaderElbow.x + offset.x, y: baseLeaderElbow.y + offset.y }
        : liveAnchor && snappedAnchorDrag && baseLeaderElbow && baseLeaderEnd && t.leader?.customElbow
          ? {
              x: Math.abs(baseLeaderElbow.x - baseLeaderEnd.x) <= 1.5 ? snappedAnchorDrag.x : baseLeaderElbow.x,
              y: Math.abs(baseLeaderElbow.y - baseLeaderEnd.y) <= 1.5 ? snappedAnchorDrag.y : baseLeaderElbow.y,
            }
          : baseLeaderElbow
    const leaderEnd = snappedAnchorDrag ?? baseLeaderEnd
    const canSlideAnchor = Boolean(t.leader && ((t.leader.hostSegments && t.leader.hostSegments.length > 0) || t.leader.hostBox))
    const showLeaderHandles = Boolean(canEdit && t.leader && (isHovered || isOwnerSelected || liveElbow || liveAnchor || t.moved || t.leader.customElbow || t.leader.customAnchor))
    const gripSq = liveElbow ? 2.4 : isHovered || isOwnerSelected ? 2.0 : 1.6
    return (
      <g key={`text:${t.key}`}>
        <rect
          x={r.x - 0.5 + offset.x}
          y={r.y - 0.5 + offset.y}
          width={r.w + 1}
          height={r.h + 1}
          rx={0.4}
          fill={PRIMARY}
          fillOpacity={live ? 0.12 : isHovered ? 0.08 : 0}
          stroke={PRIMARY}
          strokeWidth={0.35}
          strokeDasharray="1.2 0.8"
          strokeOpacity={live || isHovered ? 0.95 : t.moved || isOwnerSelected ? 0.55 : 0}
          style={{ cursor: canEdit ? 'move' : 'default' }}
          data-testid="diagram-text"
          data-text-key={t.key}
          data-moved={t.moved ? 'true' : 'false'}
          onPointerEnter={() => setHoverText(t.key)}
          onPointerLeave={() => setHoverText((cur) => (cur === t.key ? null : cur))}
          onPointerDown={(e) => {
            setLabelMenu(null)
            startDrag(e, { id: t.elementId ?? '', name: t.text, pipe: true, textKey: t.key })
          }}
          onDoubleClick={(e) => {
            if (!canEdit || !t.moved) return
            e.stopPropagation()
            const command = resetTextCommand(view, t.key)
            if (command) {
              const refusal = submit(command, `reset "${t.text}" to default on ${view.name}`)
              if (refusal) toast.error(refusal)
            }
          }}
          onContextMenu={(e) => {
            if (!canEdit) return
            e.preventDefault()
            e.stopPropagation()
            setLabelMenu({
              clientX: e.clientX,
              clientY: e.clientY,
              textKey: t.key,
              text: t.text,
              hasLeader: Boolean(t.leader),
              moved: t.moved,
              customElbow: Boolean(t.leader?.customElbow),
              customAnchor: Boolean(t.leader?.customAnchor),
            })
          }}
        >
          <title>{`${t.text}: drag to move (drag back to clear leader, double-click to reset, right-click for leader options)`}</title>
        </rect>
        {t.leader && leaderStart && leaderElbow && leaderEnd && (live || liveElbow || liveAnchor) ? (
          <polyline
            points={
              snappedElbowDrag?.straight
                ? `${leaderStart.x},${leaderStart.y} ${leaderEnd.x},${leaderEnd.y}`
                : `${leaderStart.x},${leaderStart.y} ${leaderElbow.x},${leaderElbow.y} ${leaderEnd.x},${leaderEnd.y}`
            }
            fill="none"
            stroke={PRIMARY}
            strokeWidth={0.45}
            strokeDasharray="1.4 0.9"
            pointerEvents="none"
            data-testid="diagram-leader-preview"
          />
        ) : null}
        {showLeaderHandles && leaderElbow && leaderEnd ? (
          <>
            {/* Square elbow grip matching floor-plan TagElbowGrip (snaps horizontal, 90° vertical, and 45°; Alt for freehand; double-click resets) */}
            <rect
              x={leaderElbow.x - gripSq / 2}
              y={leaderElbow.y - gripSq / 2}
              width={gripSq}
              height={gripSq}
              rx={0.25}
              fill={liveElbow || t.leader?.customElbow ? PRIMARY : '#fff'}
              fillOpacity={liveElbow || isHovered || isOwnerSelected ? 0.95 : 0.75}
              stroke={PRIMARY}
              strokeWidth={0.4}
              strokeOpacity={liveElbow || isHovered || isOwnerSelected ? 0.95 : 0.65}
              style={{ cursor: 'grab' }}
              data-testid="diagram-leader-elbow"
              data-text-key={t.key}
              onPointerEnter={() => setHoverText(t.key)}
              onPointerLeave={() => setHoverText((cur) => (cur === t.key ? null : cur))}
              onPointerDown={(e) => startDrag(e, { id: t.elementId ?? '', name: t.text, pipe: true, textKey: t.key, leaderHandle: 'elbow' })}
              onDoubleClick={(e) => {
                e.stopPropagation()
                const command = textLeaderCommand(view, t.key, { elbow: null })
                if (command) {
                  const refusal = submit(command, `reset leader elbow for "${t.text}" on ${view.name}`)
                  if (refusal) toast.error(refusal)
                }
              }}
            >
              <title>{`${t.text} leader elbow: drag to bend (snaps horizontal, 90°, 45°; Alt for freehand; double-click to reset)`}</title>
            </rect>
            {/* Host-constrained leader anchor dot (slides smoothly along the pipe/equipment it labels; double-click resets) */}
            {canSlideAnchor ? (
              <circle
                cx={leaderEnd.x}
                cy={leaderEnd.y}
                r={liveAnchor ? 1.35 : isHovered || isOwnerSelected ? 1.05 : 0.8}
                fill={liveAnchor || t.leader?.customAnchor ? PRIMARY : '#fff'}
                fillOpacity={liveAnchor || isHovered || isOwnerSelected ? 0.95 : 0.55}
                stroke={PRIMARY}
                strokeWidth={0.35}
                strokeOpacity={liveAnchor || isHovered || isOwnerSelected ? 0.95 : 0.6}
                style={{ cursor: 'grab' }}
                data-testid="diagram-leader-anchor"
                data-text-key={t.key}
                onPointerEnter={() => setHoverText(t.key)}
                onPointerLeave={() => setHoverText((cur) => (cur === t.key ? null : cur))}
                onPointerDown={(e) => startDrag(e, { id: t.elementId ?? '', name: t.text, pipe: true, textKey: t.key, leaderHandle: 'anchor' })}
                onDoubleClick={(e) => {
                  e.stopPropagation()
                  const command = textLeaderCommand(view, t.key, { anchor: null })
                  if (command) {
                    const refusal = submit(command, `reset leader anchor for "${t.text}" on ${view.name}`)
                    if (refusal) toast.error(refusal)
                  }
                }}
              >
                <title>{`${t.text} leader anchor: drag to slide along its pipe or equipment (double-click to reset)`}</title>
              </circle>
            ) : null}
          </>
        ) : null}
      </g>
    )
  }

  const activeSnap = drag ? snapFor(drag) : null
  const activeGuides = activeSnap?.guides ?? []

  return (
    <g data-testid="diagram-layer" data-diagram-kind={evaluation.kind}>
      {boxes.map(({ b, i }, idx) => {
        const r = paperRects[idx]!
        const pipe = b.pipe !== undefined
        // Clamp the 1 mm click halo against adjacent sibling nodes so stacked targets never overlap each other.
        let padL = pipe ? 0 : 1
        let padR = pipe ? 0 : 1
        let padT = pipe ? 0 : 1
        let padB = pipe ? 0 : 1
        if (!pipe) {
          for (let j = 0; j < boxes.length; j++) {
            if (j === idx || boxes[j]!.b.pipe !== undefined) continue
            const o = paperRects[j]!
            if (o.x < r.x + r.w && r.x < o.x + o.w) {
              if (o.y + o.h <= r.y) padT = Math.min(padT, Math.max(0, (r.y - (o.y + o.h)) / 2))
              if (r.y + r.h <= o.y) padB = Math.min(padB, Math.max(0, (o.y - (r.y + r.h)) / 2))
            }
            if (o.y < r.y + r.h && r.y < o.y + o.h) {
              if (o.x + o.w <= r.x) padL = Math.min(padL, Math.max(0, (r.x - (o.x + o.w)) / 2))
              if (r.x + r.w <= o.x) padR = Math.min(padR, Math.max(0, (o.x - (r.x + r.w)) / 2))
            }
          }
        }
        // The shared selection highlight, never a colour of its own per run.
        const isSelected = lit.has(i)
        const hovered = hover === i
        const isDraggingThis = !pipe && !drag?.textKey && drag?.id === b.elementId
        const offset = isDraggingThis && activeSnap ? activeSnap.delta : { x: 0, y: 0 }
        return (
          <rect
            key={`${b.elementId}:${i}`}
            x={r.x - padL + offset.x}
            y={r.y - padT + offset.y}
            width={r.w + padL + padR}
            height={r.h + padT + padB}
            rx={pipe ? 0.6 : 1}
            fill={isSelected || hovered ? PRIMARY : 'transparent'}
            fillOpacity={isSelected ? (pipe ? 0.3 : 0.12) : hovered ? 0.08 : 0}
            stroke={isSelected || hovered ? PRIMARY : 'none'}
            strokeWidth={isSelected ? 0.6 : 0.35}
            strokeDasharray={isDraggingThis ? '1.5 1' : undefined}
            style={{ cursor: canEdit && !pipe ? 'move' : 'pointer' }}
            data-testid={pipe ? `diagram-pipe-${b.elementId}` : `diagram-node-${b.elementId}`}
            data-element-id={b.elementId}
            data-entry-id={index?.entryOfBox(i)?.id}
            data-element-ids={pipe ? b.pipe?.elementIds.join(' ') : undefined}
            data-selected={isSelected ? 'true' : 'false'}
            data-warning={warned.has(b.elementId) ? 'true' : 'false'}
            onPointerEnter={() => setHover(i)}
            onPointerLeave={() => setHover((h) => (h === i ? null : h))}
            onPointerDown={(e) => startDrag(e, { id: b.elementId, name: b.name, pipe, ...(pipe ? {} : { rect: { id: b.elementId, x: r.x, y: r.y, w: r.w, h: r.h } }) })}
          >
            <title>{pipe ? `${b.name}: click to select it in the model` : `${b.name}: click to select, drag to move (snaps to neighbors; Alt for freehand)`}</title>
          </rect>
        )
      })}
      {activeGuides.map((g, gi) => (
        <line
          key={`align-${g.axis}-${g.targetId}-${gi}`}
          x1={g.a.x}
          y1={g.a.y}
          x2={g.b.x}
          y2={g.b.y}
          stroke={PRIMARY}
          strokeOpacity={0.65}
          strokeWidth={0.35}
          strokeDasharray="1.5 1.2"
          pointerEvents="none"
          data-testid="diagram-align-guide"
          data-axis={g.axis}
        />
      ))}
      {movableTexts.map(textRect)}
      {labelMenu &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            data-testid="diagram-label-context-menu"
            role="menu"
            style={{ position: 'fixed', left: labelMenu.clientX, top: labelMenu.clientY, zIndex: 100 }}
            className="min-w-[180px] rounded-md border border-border bg-popover p-1 text-xs text-popover-foreground shadow-md"
            onPointerDown={(e) => e.stopPropagation()}
          >
            <div className="px-2 py-1 text-[11px] font-medium text-muted-foreground truncate max-w-[220px]">
              Label: {labelMenu.text}
            </div>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              role="menuitem"
              className="w-full justify-start rounded-sm px-2 font-normal hover:bg-accent hover:text-accent-foreground"
              onClick={() => {
                const nextShow = !labelMenu.hasLeader
                const command = textLeaderCommand(view, labelMenu.textKey, { leader: nextShow })
                setLabelMenu(null)
                if (command) {
                  const refusal = submit(command, `${nextShow ? 'show' : 'hide'} leader for "${labelMenu.text}" on ${view.name}`)
                  if (refusal) toast.error(refusal)
                }
              }}
            >
              {labelMenu.hasLeader ? 'Hide leader' : 'Show leader'}
            </Button>
            {labelMenu.customElbow && (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                role="menuitem"
                className="w-full justify-start rounded-sm px-2 font-normal hover:bg-accent hover:text-accent-foreground"
                onClick={() => {
                  const command = textLeaderCommand(view, labelMenu.textKey, { elbow: null })
                  setLabelMenu(null)
                  if (command) {
                    const refusal = submit(command, `reset leader elbow for "${labelMenu.text}" on ${view.name}`)
                    if (refusal) toast.error(refusal)
                  }
                }}
              >
                Reset leader elbow
              </Button>
            )}
            {labelMenu.customAnchor && (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                role="menuitem"
                className="w-full justify-start rounded-sm px-2 font-normal hover:bg-accent hover:text-accent-foreground"
                onClick={() => {
                  const command = textLeaderCommand(view, labelMenu.textKey, { anchor: null })
                  setLabelMenu(null)
                  if (command) {
                    const refusal = submit(command, `reset leader anchor for "${labelMenu.text}" on ${view.name}`)
                    if (refusal) toast.error(refusal)
                  }
                }}
              >
                Reset leader anchor
              </Button>
            )}
            {(labelMenu.moved || labelMenu.customElbow || labelMenu.customAnchor) && (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                role="menuitem"
                className="w-full justify-start rounded-sm px-2 font-normal hover:bg-accent hover:text-accent-foreground"
                onClick={() => {
                  const command = resetTextCommand(view, labelMenu.textKey)
                  setLabelMenu(null)
                  if (command) {
                    const refusal = submit(command, `reset "${labelMenu.text}" to default on ${view.name}`)
                    if (refusal) toast.error(refusal)
                  }
                }}
              >
                Reset label to default
              </Button>
            )}
          </div>,
          document.body,
        )}
    </g>
  )
}
