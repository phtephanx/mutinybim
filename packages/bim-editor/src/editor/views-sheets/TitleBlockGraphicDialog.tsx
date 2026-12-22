'use client'

import { useEffect, useId, useMemo, useState } from 'react'
import { ArrowDown, ArrowUp, Copy, Download, Plus, Trash2, Upload } from 'lucide-react'
import { AlignmentGuides } from './AlignmentGuides'
import { Checkbox } from '../../ui/checkbox'
import { toast } from 'sonner'
import {
  DEFAULT_ALIGNMENT_GUIDES,
  sheetAlignmentGuides,
  TONE_GREY,
  buildTitleBlockPreviewScene,
  fillGrey,
  lineWidthMm,
  titleBlockDefinitionSchema,
  titleBlockDrawingArea,
  titleBlockOrientationOf,
  titleBlockStripFrame,
  type Primitive,
  type TitleBlockDefinition,
  type TitleBlockGraphicLine,
  type TitleBlockGraphicRect,
  type TitleBlockGraphicSlot,
  type TitleBlockGraphicText,
  type TitleBlockOrientation,
  type TitleBlockSlot,
  type Tone,
} from '@permitzip/bim-kernel'
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  FieldHint,
  Input,
  Label,
  NativeSelect,
  Separator,
  ToggleGroup,
  ToggleGroupItem,
} from '@permitzip/bim-ui'

const IN_MM = 25.4
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/

const PAPER_PRESETS: ReadonlyArray<{ readonly id: string; readonly label: string; readonly paperName: string; readonly x: number; readonly y: number }> = [
  { id: 'arch_d', label: 'ARCH D (36 × 24 in)', paperName: 'ARCH D', x: 36 * IN_MM, y: 24 * IN_MM },
  { id: 'arch_e1', label: 'ARCH E1 (42 × 30 in)', paperName: 'ARCH E1', x: 42 * IN_MM, y: 30 * IN_MM },
  { id: 'ansi_b', label: 'ANSI B (17 × 11 in)', paperName: 'ANSI B', x: 17 * IN_MM, y: 11 * IN_MM },
  { id: 'iso_a1', label: 'ISO A1 (841 × 594 mm)', paperName: 'ISO A1', x: 841, y: 594 },
  { id: 'iso_a3', label: 'ISO A3 (420 × 297 mm)', paperName: 'ISO A3', x: 420, y: 297 },
]

const STANDARD_FIELD_CHOICES: ReadonlyArray<{ readonly key: string; readonly label: string }> = [
  { key: '', label: 'Static text / {field} template' },
  { key: 'sheet_number', label: 'sheet_number' },
  { key: 'sheet_title', label: 'sheet_title' },
  { key: 'project_name', label: 'project_name' },
  { key: 'project_number', label: 'project_number' },
  { key: 'project_address', label: 'project_address' },
  { key: 'firm_name', label: 'firm_name' },
  { key: 'date', label: 'date' },
  { key: 'scale', label: 'scale' },
  { key: 'drawn_by', label: 'drawn_by' },
  { key: 'checked_by', label: 'checked_by' },
  { key: 'issue_purpose', label: 'issue_purpose' },
  { key: 'latest_revision', label: 'latest_revision' },
]

const STANDARD_SLOT_KINDS: ReadonlyArray<{ readonly kind: Exclude<TitleBlockSlot['kind'], 'graphic'>; readonly label: string }> = [
  { kind: 'firm', label: 'Firm header' },
  { kind: 'project', label: 'Project block' },
  { kind: 'sheet_data', label: 'Sheet data grid' },
  { kind: 'revisions', label: 'Revisions table' },
  { kind: 'qr', label: 'Verify QR slot' },
  { kind: 'sheet_id', label: 'Sheet title & number' },
  { kind: 'footer', label: 'Footer note' },
]

function strokeInk(tone: Tone | undefined, color: string | undefined, monochrome: boolean): string {
  if (!monochrome && color && (!tone || tone === 'ink')) return color
  if (!tone || tone === 'ink') return 'var(--mutiny-text)'
  const v = Math.round(TONE_GREY[tone] * 255)
    .toString(16)
    .padStart(2, '0')
  return `#${v}${v}${v}`
}

/**
 * Live vector SVG preview of any `TitleBlockDefinition`, rendered directly
 * from the kernel's `buildTitleBlockPreviewScene` (`drawTitleBlock` +
 * `titleBlockDrawingArea`) with zero duplicated drawing logic.
 */
export function TitleBlockSvgPreview({
  definition,
  monochrome = false,
  showDrawingArea = true,
  compact = false,
  className,
}: {
  readonly definition: TitleBlockDefinition
  readonly monochrome?: boolean
  readonly showDrawingArea?: boolean
  readonly compact?: boolean
  readonly className?: string
}) {
  const scene = useMemo(
    () => buildTitleBlockPreviewScene(definition, { showDrawingArea }),
    [definition, showDrawingArea],
  )
  const fontById = useMemo(() => new Map((scene.fonts ?? []).map((f) => [f.id, f])), [scene.fonts])
  const clipBase = useId().replace(/[^a-zA-Z0-9_-]/g, '')

  const renderPrimitive = (p: Primitive, idx: number) => {
    switch (p.kind) {
      case 'line':
        return (
          <line
            key={idx}
            x1={p.a.x}
            y1={p.a.y}
            x2={p.b.x}
            y2={p.b.y}
            stroke={strokeInk(p.tone, p.color, monochrome)}
            strokeWidth={lineWidthMm(p)}
            strokeLinecap="round"
            strokeDasharray={p.dash ? p.dash.join(' ') : undefined}
          />
        )
      case 'rect':
        return (
          <rect
            key={idx}
            x={p.at.x}
            y={p.at.y}
            width={p.size.x}
            height={p.size.y}
            fill="none"
            stroke={strokeInk(undefined, p.color, monochrome)}
            strokeWidth={lineWidthMm(p)}
          />
        )
      case 'circle':
        return (
          <circle
            key={idx}
            cx={p.at.x}
            cy={p.at.y}
            r={p.r}
            fill="none"
            stroke={strokeInk(p.tone, p.color, monochrome)}
            strokeWidth={lineWidthMm(p)}
            strokeDasharray={p.dash ? p.dash.join(' ') : undefined}
          />
        )
      case 'fill': {
        const g = Math.round(fillGrey(p.grey, p.tone) * 255)
          .toString(16)
          .padStart(2, '0')
        const fill = !monochrome && p.color ? p.color : `#${g}${g}${g}`
        return <polygon key={idx} points={p.points.map((pt) => `${pt.x},${pt.y}`).join(' ')} fill={fill} stroke="none" />
      }
      case 'text': {
        const face = p.font ? fontById.get(p.font) : undefined
        const fontSize = p.size / (face?.capHeight ?? 0.72)
        const baselineY = p.vAlign === 'middle' ? p.at.y + p.size * 0.35 : p.at.y
        return (
          <text
            key={idx}
            x={p.at.x}
            y={baselineY}
            fontSize={fontSize}
            textAnchor={p.anchor}
            fontFamily={face ? `${face.family}, Helvetica, Arial, sans-serif` : p.fontFamily}
            fontWeight={face ? face.weight : p.bold ? 'bold' : undefined}
            fontStyle={p.italic ? 'italic' : undefined}
            fill={strokeInk(p.tone, p.color, monochrome)}
            transform={p.rotate ? `rotate(${p.rotate} ${p.at.x} ${p.at.y})` : undefined}
          >
            {p.text}
          </text>
        )
      }
      default:
        return null
    }
  }

  return (
    <div
      className={
        className ??
        (compact
          ? 'w-28 shrink-0 overflow-hidden rounded-(--mutiny-radius) border border-(--mutiny-border) bg-(--mutiny-surface) p-1'
          : 'w-full overflow-hidden rounded-(--mutiny-radius) border border-(--mutiny-border) bg-(--mutiny-canvas) p-3')
      }
    >
      <svg
        role="img"
        aria-label={`${definition.paperName} title block preview`}
        viewBox={`0 0 ${scene.paper.x} ${scene.paper.y}`}
        className="block h-auto w-full border border-(--mutiny-border)"
        style={{ background: 'var(--mutiny-viewer-plan-background)' }}
      >
        <rect x={0} y={0} width={scene.paper.x} height={scene.paper.y} fill="var(--mutiny-viewer-plan-background)" />
        {/* Graphic panels' pictures sit under the linework, cut to their slot, as the sheet prints them. */}
        {(scene.images ?? []).map((im, idx) =>
          im.uri ? (
            <g key={`img-${idx}`}>
              {im.clip && (
                <clipPath id={`tb-${clipBase}-clip-${idx}`}>
                  <polygon points={im.clip.map((q) => `${q.x},${q.y}`).join(' ')} />
                </clipPath>
              )}
              <image
                href={im.uri}
                x={im.at.x}
                y={im.at.y}
                width={im.size.x}
                height={im.size.y}
                preserveAspectRatio="none"
                clipPath={im.clip ? `url(#tb-${clipBase}-clip-${idx})` : undefined}
                filter={monochrome ? 'grayscale(1)' : undefined}
              />
            </g>
          ) : null,
        )}
        {scene.primitives.map(renderPrimitive)}
        {!compact && definition.alignmentGuides && <AlignmentGuides grid={sheetAlignmentGuides({
          props: { titleBlockRow: { id: 'preview', name: 'Preview', revision: 1, definition }, showAlignmentGuides: true },
        })} />}
      </svg>
    </div>
  )
}

/** Starter graphic title-block definition ready to inspect, customize, copy, export, or publish. */
export function createStarterGraphicTitleBlock(orientation: TitleBlockOrientation = 'bottom'): TitleBlockDefinition {
  const fonts: TitleBlockDefinition['fonts'] = {
    display: { family: 'Liberation Sans', weight: 700, file: '/mutinybim/fonts/LiberationSans-Bold.ttf', capHeight: 0.716 },
    displayBold: { family: 'Liberation Sans', weight: 700, file: '/mutinybim/fonts/LiberationSans-Bold.ttf', capHeight: 0.716 },
    body: { family: 'Liberation Sans', weight: 400, file: '/mutinybim/fonts/LiberationSans-Regular.ttf', capHeight: 0.716 },
  }
  const base = {
    schema: 1 as const,
    paperName: 'ARCH D',
    paperMm: { x: 36 * IN_MM, y: 24 * IN_MM },
    marginsMm: { top: 12.7, right: 12.7, bottom: 12.7, left: 38.1 },
    colors: { ink: '#1C1E1B', label: '#5B6157', accent: '#9DB01C', tint: '#F4F7E1' },
    fonts,
    lines: { borderMm: 0.7, dividerMm: 0.35, ruleMm: 0.18, accentRuleMm: 0.7 },
  }
  if (orientation === 'bottom') {
    return titleBlockDefinitionSchema.parse({
      ...base,
      orientation: 'bottom',
      stripHeightMm: 52,
      slots: [
        {
          kind: 'graphic',
          widthMm: 180,
          label: 'Firm banner',
          rects: [{ x: 0, y: 0, width: 180, height: 12, fill: '#F4F7E1' }],
          polygons: [{ points: [{ x: 6, y: 18 }, { x: 18, y: 18 }, { x: 12, y: 30 }], fill: '#9DB01C', stroke: '#1C1E1B', weightMm: 0.35 }],
          lines: [{ x1: 4, y1: 12, x2: 176, y2: 12, weightMm: 0.5, color: '#9DB01C' }],
          texts: [
            { field: 'firm_name', x: 6, y: 8.5, capMm: 4, font: 'displayBold', uppercase: true, maxWidthMm: 168 },
            { field: 'project_address', x: 24, y: 25, capMm: 2.5, font: 'body', maxWidthMm: 150 },
            { template: 'STATUS: {issue_purpose}', x: 6, y: 44, capMm: 2.4, font: 'display', color: '#5B6157', maxWidthMm: 168 },
          ],
        },
        {
          kind: 'graphic',
          label: 'Project & drawing info',
          lines: [
            { x1: 4, y1: 26, x2: 390, y2: 26, weightMm: 0.18 },
            { x1: 160, y1: 26, x2: 160, y2: 52, weightMm: 0.18, dashed: true },
          ],
          texts: [
            { text: 'PROJECT', x: 6, y: 7, capMm: 2, font: 'body', color: '#5B6157' },
            { field: 'project_name', x: 6, y: 18, capMm: 6, font: 'displayBold', maxWidthMm: 380 },
            { template: 'SHEET: {sheet_title}', x: 6, y: 37, capMm: 3.6, font: 'display', maxWidthMm: 150 },
            { template: 'DRAWN: {drawn_by}  |  CHECKED: {checked_by}', x: 166, y: 36, capMm: 2.4, font: 'body', maxWidthMm: 220 },
            { template: 'SCALE: {scale}  |  DATE: {date}', x: 166, y: 45, capMm: 2.4, font: 'body', maxWidthMm: 220 },
          ],
        },
        {
          kind: 'graphic',
          widthMm: 130,
          label: 'Sheet number badge',
          rects: [{ x: 6, y: 6, width: 118, height: 40, fill: '#F4F7E1', stroke: '#1C1E1B', weightMm: 0.45 }],
          texts: [
            { text: 'SHEET NO.', x: 65, y: 14, capMm: 2.4, anchor: 'middle', font: 'body', color: '#5B6157' },
            { field: 'sheet_number', x: 65, y: 36, capMm: 13, anchor: 'middle', font: 'displayBold', maxWidthMm: 110 },
          ],
        },
      ],
    })
  }
  return titleBlockDefinitionSchema.parse({
    ...base,
    orientation: 'right',
    stripWidthMm: 92,
    slots: [
      {
        kind: 'graphic',
        heightMm: 42,
        label: 'Firm banner',
        rects: [{ x: 0, y: 0, width: 92, height: 14, fill: '#F4F7E1' }],
        lines: [{ x1: 4, y1: 14, x2: 88, y2: 14, weightMm: 0.6, color: '#9DB01C' }],
        texts: [
          { field: 'firm_name', x: 4, y: 10, capMm: 3.6, font: 'displayBold', uppercase: true, maxWidthMm: 84 },
          { field: 'project_address', x: 4, y: 24, capMm: 2.2, font: 'body', maxWidthMm: 84 },
          { template: 'PROJECT NO. {project_number}', x: 4, y: 34, capMm: 2.2, font: 'display', color: '#5B6157', maxWidthMm: 84 },
        ],
      },
      { kind: 'project', heightMm: 52 },
      { kind: 'revisions' },
      {
        kind: 'graphic',
        heightMm: 56,
        label: 'Sheet ID block',
        rects: [{ x: 4, y: 22, width: 84, height: 28, fill: '#F4F7E1', stroke: '#1C1E1B', weightMm: 0.45 }],
        texts: [
          { text: 'SHEET TITLE', x: 4, y: 6, capMm: 1.8, font: 'body', color: '#5B6157' },
          { field: 'sheet_title', x: 4, y: 15, capMm: 4.2, font: 'display', maxWidthMm: 84 },
          { field: 'sheet_number', x: 46, y: 42, capMm: 12, anchor: 'middle', font: 'displayBold', maxWidthMm: 78 },
        ],
      },
    ],
  })
}

function defaultSlotForKind(kind: TitleBlockSlot['kind'], orientation: TitleBlockOrientation): TitleBlockSlot {
  const size = orientation === 'bottom' ? { widthMm: 120 } : { heightMm: 40 }
  switch (kind) {
    case 'graphic':
      return {
        kind: 'graphic',
        ...size,
        label: 'Graphic block',
        lines: [{ x1: 4, y1: 12, x2: 80, y2: 12, weightMm: 0.25 }],
        rects: [{ x: 4, y: 4, width: 76, height: 28, stroke: '#1C1E1B', weightMm: 0.25 }],
        polygons: [],
        texts: [
          { text: 'LABEL', x: 6, y: 10, capMm: 2, font: 'body', color: '#5B6157' },
          { field: 'sheet_title', x: 6, y: 22, capMm: 3.5, font: 'display', maxWidthMm: 70 },
        ],
      }
    case 'firm':
      return { kind: 'firm', ...size, lines: [] }
    case 'consultants':
      return { kind: 'consultants', ...size, roles: [{ key: 'owner', label: 'Owner' }] }
    case 'project':
      return { kind: 'project', ...size }
    case 'key_plan':
      return { kind: 'key_plan', ...(orientation === 'bottom' ? { widthMm: 110 } : { heightMm: 64 }), boxMm: { x: 76, y: 50 }, northArrow: true }
    case 'seal':
      return { kind: 'seal', ...(orientation === 'bottom' ? { widthMm: 110 } : { heightMm: 95 }), squareMm: 50 }
    case 'revisions':
      return { kind: 'revisions' }
    case 'sheet_data':
      return { kind: 'sheet_data', ...(orientation === 'bottom' ? { widthMm: 140 } : { heightMm: 26 }) }
    case 'qr':
      return { kind: 'qr', ...(orientation === 'bottom' ? { widthMm: 44 } : { heightMm: 28 }) }
    case 'sheet_id':
      return { kind: 'sheet_id', ...(orientation === 'bottom' ? { widthMm: 120 } : { heightMm: 46 }), titleCapMm: 4, numberCapMm: 11 }
    case 'footer':
      return { kind: 'footer', ...(orientation === 'bottom' ? { widthMm: 140 } : { heightMm: 12 }), text: 'Do not scale drawings; dimensions govern.' }
  }
}

function numOr(raw: string, fallback: number): number {
  const n = Number(raw)
  return Number.isFinite(n) ? n : fallback
}

const round1 = (n: number) => Math.round(n * 10) / 10
const mmToIn = (n: number) => Math.round((n / IN_MM) * 10) / 10

export interface TitleBlockGraphicDialogProps {
  readonly open: boolean
  readonly initialName: string
  readonly initialDefinition: TitleBlockDefinition
  readonly canPublish: boolean
  readonly onApplyToSheet?: (input: { readonly name: string; readonly definition: TitleBlockDefinition }) => void
  readonly onPublish?: (input: { readonly name: string; readonly definition: TitleBlockDefinition }) => Promise<void>
  readonly onClose: () => void
}

/**
 * Interactive graphic title-block inspector & author dialog: live kernel SVG
 * preview (color & monochrome plot), orientation/strip/color controls, and
 * full graphic slot primitive & field-binding editor.
 */
export function TitleBlockGraphicDialog({
  open,
  initialName,
  initialDefinition,
  canPublish,
  onApplyToSheet,
  onPublish,
  onClose,
}: TitleBlockGraphicDialogProps) {
  const [name, setName] = useState(initialName)
  const [draft, setDraft] = useState<TitleBlockDefinition>(initialDefinition)
  const [lastValid, setLastValid] = useState<TitleBlockDefinition>(initialDefinition)
  const [section, setSection] = useState<'layout' | 'slots'>('slots')
  const [selectedSlotIdx, setSelectedSlotIdx] = useState(0)
  const [addKind, setAddKind] = useState<Exclude<TitleBlockSlot['kind'], 'graphic'>>('sheet_data')
  const [monochrome, setMonochrome] = useState(false)
  const [showDrawingArea, setShowDrawingArea] = useState(true)
  const [publishing, setPublishing] = useState(false)

  useEffect(() => {
    if (!open) return
    setName(initialName)
    setDraft(initialDefinition)
    setLastValid(initialDefinition)
    const graphicIdx = initialDefinition.slots.findIndex((s) => s.kind === 'graphic')
    setSelectedSlotIdx(graphicIdx >= 0 ? graphicIdx : 0)
  }, [open, initialName, initialDefinition])

  const validation = useMemo(() => titleBlockDefinitionSchema.safeParse(draft), [draft])
  useEffect(() => {
    if (validation.success) setLastValid(validation.data)
  }, [validation])

  const previewDef = validation.success ? validation.data : lastValid
  const orientation = titleBlockOrientationOf(draft)
  const strip = useMemo(() => titleBlockStripFrame(previewDef), [previewDef])
  const area = useMemo(() => titleBlockDrawingArea(previewDef), [previewDef])

  const selectedSlot = draft.slots[selectedSlotIdx] ?? draft.slots[0]

  const updateSlots = (updater: (slots: TitleBlockSlot[]) => TitleBlockSlot[]) => {
    setDraft((prev) => ({ ...prev, slots: updater([...prev.slots]) }))
  }

  const updateGraphicSlot = (idx: number, updater: (slot: TitleBlockGraphicSlot) => TitleBlockGraphicSlot) => {
    updateSlots((slots) => {
      const target = slots[idx]
      if (!target || target.kind !== 'graphic') return slots
      slots[idx] = updater(target)
      return slots
    })
  }

  const switchOrientation = (next: TitleBlockOrientation) => {
    if (next === orientation) return
    setDraft((prev) => ({
      ...prev,
      orientation: next,
      ...(next === 'bottom'
        ? { stripHeightMm: prev.stripHeightMm ?? 56 }
        : { stripWidthMm: prev.stripWidthMm ?? 92 }),
      slots: prev.slots.map((s) => {
        if (next === 'right' && s.kind !== 'revisions' && s.kind !== 'graphic' && s.heightMm === undefined) {
          return { ...s, heightMm: 40 }
        }
        return s
      }),
    }))
  }

  const applyPaperPreset = (presetId: string) => {
    const preset = PAPER_PRESETS.find((p) => p.id === presetId)
    if (!preset) return
    setDraft((prev) => ({ ...prev, paperName: preset.paperName, paperMm: { x: preset.x, y: preset.y } }))
  }

  const copyJson = async () => {
    if (!validation.success) return
    try {
      await navigator.clipboard.writeText(JSON.stringify(validation.data, null, 2))
      toast.success('Title block definition JSON copied to clipboard')
    } catch {
      toast.error('Could not copy to clipboard in this browser context')
    }
  }

  const exportJson = () => {
    if (!validation.success) return
    const slug =
      name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'title-block'
    const blob = new Blob([JSON.stringify(validation.data, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${slug}.title-block.json`
    a.click()
    URL.revokeObjectURL(url)
    toast.success(`Exported ${slug}.title-block.json`)
  }

  const handlePublish = async () => {
    if (!validation.success || !onPublish) return
    setPublishing(true)
    try {
      await onPublish({ name: name.trim() || `${validation.data.paperName} Graphic`, definition: validation.data })
      toast.success(`Published ${name.trim() || validation.data.paperName} to the title block library`)
      onClose()
    } catch (err) {
      toast.error(`Title block couldn't be published: ${err instanceof Error ? err.message : 'unknown error'}`)
    } finally {
      setPublishing(false)
    }
  }

  const errorMessage = !validation.success
    ? validation.error.issues.map((i) => `${i.path.join('.') || 'definition'}: ${i.message}`).join(' · ')
    : null

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-w-5xl">
        <DialogHeader>
          <DialogTitle>Graphic title block inspector</DialogTitle>
          <DialogDescription>
            Preview how the title block plots in color and monochrome, edit right-edge or bottom-edge layout, and compose vector graphic slots with bound sheet fields.
          </DialogDescription>
        </DialogHeader>

        {errorMessage && (
          <Alert variant="destructive">
            <AlertDescription>{errorMessage}</AlertDescription>
          </Alert>
        )}

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1.15fr_1fr]">
          {/* Left: Live SVG Vector Preview */}
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <ToggleGroup
                type="single"
                value={monochrome ? 'mono' : 'color'}
                onValueChange={(v) => {
                  if (v === 'mono' || v === 'color') setMonochrome(v === 'mono')
                }}
              >
                <ToggleGroupItem value="color" className="w-auto px-2.5 text-xs">
                  Color
                </ToggleGroupItem>
                <ToggleGroupItem value="mono" className="w-auto px-2.5 text-xs">
                  Monochrome plot
                </ToggleGroupItem>
              </ToggleGroup>
              <Button
                type="button"
                size="sm"
                variant={showDrawingArea ? 'default' : 'outline'}
                onClick={() => setShowDrawingArea((prev) => !prev)}
              >
                {showDrawingArea ? 'Hide drawing area' : 'Show drawing area'}
              </Button>
            </div>

            <TitleBlockSvgPreview
              definition={previewDef}
              monochrome={monochrome}
              showDrawingArea={showDrawingArea}
            />

            <div className="grid grid-cols-3 gap-2 rounded-(--mutiny-radius) border border-(--mutiny-border) bg-(--mutiny-surface) p-2.5 text-xs">
              <div>
                <div className="text-(--mutiny-muted)">Paper</div>
                <div className="font-medium text-(--mutiny-text)">
                  {previewDef.paperName} ({round1(previewDef.paperMm.x)} × {round1(previewDef.paperMm.y)} mm)
                </div>
              </div>
              <div>
                <div className="text-(--mutiny-muted)">Strip ({titleBlockOrientationOf(previewDef)})</div>
                <div className="font-medium text-(--mutiny-text)">
                  {round1(strip.right - strip.left)} × {round1(strip.bottom - strip.top)} mm
                </div>
              </div>
              <div>
                <div className="text-(--mutiny-muted)">Drawing area</div>
                <div className="font-medium text-(--mutiny-text)">
                  {mmToIn(area.max.x - area.min.x)} × {mmToIn(area.max.y - area.min.y)} in
                </div>
              </div>
            </div>
          </div>

          {/* Right: Controls */}
          <div className="flex max-h-[60dvh] flex-col gap-3 overflow-y-auto pr-1">
            <ToggleGroup
              type="single"
              value={section}
              onValueChange={(v) => {
                if (v === 'layout' || v === 'slots') setSection(v)
              }}
            >
              <ToggleGroupItem value="slots" className="w-auto px-2.5 text-xs">
                Slots &amp; graphics ({draft.slots.length})
              </ToggleGroupItem>
              <ToggleGroupItem value="layout" className="w-auto px-2.5 text-xs">
                Layout &amp; ink
              </ToggleGroupItem>
            </ToggleGroup>

            {section === 'layout' ? (
              <div className="flex flex-col gap-3">
                <Field>
                  <Label htmlFor="tb-name">Title block name</Label>
                  <Input id="tb-name" value={name} maxLength={200} onChange={(e) => setName(e.target.value)} />
                </Field>

                <fieldset className="flex flex-col gap-2">
                  <legend className="text-sm font-medium">Printed borders</legend>
                  <div className="grid grid-cols-2 gap-2">
                    {(['left', 'top', 'right', 'bottom', 'strip'] as const).map(edge => (
                      <Field key={edge}>
                        <Label htmlFor={'tb-border-' + edge}>{edge === 'strip' ? 'Title strip' : edge.charAt(0).toUpperCase() + edge.slice(1)}</Label>
                        <NativeSelect id={'tb-border-' + edge} value={draft.borderStyles?.[edge] ?? 'solid'}
                          onChange={event => {
                            const style = event.target.value
                            if (style !== 'solid' && style !== 'dashed' && style !== 'hidden') return
                            setDraft(prev => {
                              const borderStyles = { ...prev.borderStyles }
                              if (style === 'solid') delete borderStyles[edge]
                              else borderStyles[edge] = style
                              const { borderStyles: _previous, ...rest } = prev
                              return Object.keys(borderStyles).length ? { ...rest, borderStyles } : rest
                            })
                          }}>
                          <option value="solid">Solid</option>
                          <option value="dashed">Dashed</option>
                          <option value="hidden">Hidden</option>
                        </NativeSelect>
                      </Field>
                    ))}
                  </div>
                </fieldset>

                <fieldset className="flex flex-col gap-2">
                  <legend className="text-sm font-medium">Alignment guides</legend>
                  <div className="grid grid-cols-2 gap-2">
                    {(['columns', 'rows'] as const).map(axis => (
                      <Field key={axis}>
                        <Label htmlFor={'tb-' + axis}>{axis === 'columns' ? 'Columns' : 'Rows'}</Label>
                        <NativeSelect id={'tb-' + axis} value={(draft.alignmentGuides ?? DEFAULT_ALIGNMENT_GUIDES)[axis]}
                          onChange={event => {
                            const count = Number(event.target.value)
                            setDraft(prev => ({ ...prev, alignmentGuides: { ...(prev.alignmentGuides ?? DEFAULT_ALIGNMENT_GUIDES), [axis]: count } }))
                          }}>
                          {Array.from({ length: 24 }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}
                        </NativeSelect>
                      </Field>
                    ))}
                  </div>
                  <Label>
                    <Checkbox checked={(draft.alignmentGuides ?? DEFAULT_ALIGNMENT_GUIDES).centerlines}
                      onCheckedChange={value => setDraft(prev => ({ ...prev, alignmentGuides: { ...(prev.alignmentGuides ?? DEFAULT_ALIGNMENT_GUIDES), centerlines: value === true } }))} />
                    Include centerlines
                  </Label>
                  <Field>
                    <Label htmlFor="tb-header-offset">Header guide below each row top (mm)</Label>
                    <Input id="tb-header-offset" type="number" min={0} max={3000} step="any" placeholder="Off"
                      value={draft.alignmentGuides?.headerOffsetMm ?? ''}
                      onChange={event => {
                        const offset = Number(event.target.value)
                        setDraft(prev => ({ ...prev, alignmentGuides: { ...(prev.alignmentGuides ?? DEFAULT_ALIGNMENT_GUIDES), headerOffsetMm: offset || undefined } }))
                      }} />
                    <p className="text-xs text-muted-foreground">Leave blank to hide. Guides appear where the offset fits inside a row.</p>
                  </Field>
                  <p className="text-xs text-muted-foreground">Show guides in each sheet’s properties to snap to them. They never print.</p>
                </fieldset>
                <div className="grid grid-cols-2 gap-2">
                  <Field>
                    <Label htmlFor="tb-preset">Paper preset</Label>
                    <NativeSelect
                      id="tb-preset"
                      value={PAPER_PRESETS.find((p) => p.paperName === draft.paperName)?.id ?? ''}
                      onChange={(e) => applyPaperPreset(e.target.value)}
                    >
                      <option value="">Custom ({draft.paperName})</option>
                      {PAPER_PRESETS.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label}
                        </option>
                      ))}
                    </NativeSelect>
                  </Field>
                  <Field>
                    <Label htmlFor="tb-paper-name">Paper label</Label>
                    <Input
                      id="tb-paper-name"
                      value={draft.paperName}
                      onChange={(e) => setDraft((prev) => ({ ...prev, paperName: e.target.value }))}
                    />
                  </Field>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <Field>
                    <Label htmlFor="tb-paper-x">Paper width (mm)</Label>
                    <Input
                      id="tb-paper-x"
                      type="number"
                      step="0.1"
                      value={draft.paperMm.x}
                      onChange={(e) =>
                        setDraft((prev) => ({ ...prev, paperMm: { ...prev.paperMm, x: Math.max(50, numOr(e.target.value, prev.paperMm.x)) } }))
                      }
                    />
                  </Field>
                  <Field>
                    <Label htmlFor="tb-paper-y">Paper height (mm)</Label>
                    <Input
                      id="tb-paper-y"
                      type="number"
                      step="0.1"
                      value={draft.paperMm.y}
                      onChange={(e) =>
                        setDraft((prev) => ({ ...prev, paperMm: { ...prev.paperMm, y: Math.max(50, numOr(e.target.value, prev.paperMm.y)) } }))
                      }
                    />
                  </Field>
                </div>

                <Field>
                  <Label>Strip orientation</Label>
                  <ToggleGroup
                    type="single"
                    value={orientation}
                    onValueChange={(v) => {
                      if (v === 'right' || v === 'bottom') switchOrientation(v)
                    }}
                  >
                    <ToggleGroupItem value="right" className="w-auto px-2.5 text-xs">
                      Right edge (vertical)
                    </ToggleGroupItem>
                    <ToggleGroupItem value="bottom" className="w-auto px-2.5 text-xs">
                      Bottom edge (horizontal)
                    </ToggleGroupItem>
                  </ToggleGroup>
                </Field>

                <Field>
                  <Label htmlFor="tb-strip-size">
                    {orientation === 'bottom' ? 'Strip height (mm)' : 'Strip width (mm)'}
                  </Label>
                  <Input
                    id="tb-strip-size"
                    type="number"
                    step="1"
                    value={orientation === 'bottom' ? (draft.stripHeightMm ?? 56) : (draft.stripWidthMm ?? 92)}
                    onChange={(e) => {
                      const val = Math.max(10, Math.min(400, numOr(e.target.value, 60)))
                      setDraft((prev) =>
                        orientation === 'bottom' ? { ...prev, stripHeightMm: val } : { ...prev, stripWidthMm: val },
                      )
                    }}
                  />
                </Field>

                <div className="grid grid-cols-4 gap-2">
                  {(['top', 'right', 'bottom', 'left'] as const).map((edge) => (
                    <Field key={edge}>
                      <Label htmlFor={`tb-margin-${edge}`} className="capitalize">
                        {edge}
                      </Label>
                      <Input
                        id={`tb-margin-${edge}`}
                        type="number"
                        step="0.5"
                        value={draft.marginsMm[edge]}
                        onChange={(e) =>
                          setDraft((prev) => ({
                            ...prev,
                            marginsMm: { ...prev.marginsMm, [edge]: Math.max(0, Math.min(100, numOr(e.target.value, prev.marginsMm[edge]))) },
                          }))
                        }
                      />
                    </Field>
                  ))}
                </div>

                <Separator />

                <div className="grid grid-cols-2 gap-2">
                  {(['ink', 'label', 'accent', 'tint'] as const).map((key) => {
                    const val = draft.colors[key] ?? ''
                    return (
                      <Field key={key}>
                        <Label htmlFor={`tb-color-${key}`} className="capitalize">
                          {key} color
                        </Label>
                        <div className="flex items-center gap-1.5">
                          <Input
                            id={`tb-color-${key}`}
                            value={val}
                            placeholder={key === 'tint' ? 'Optional (#rrggbb)' : '#1C1E1B'}
                            onChange={(e) => {
                              const next = e.target.value.trim()
                              setDraft((prev) => ({
                                ...prev,
                                colors: {
                                  ...prev.colors,
                                  [key]: key === 'tint' && next === '' ? undefined : next,
                                },
                              }))
                            }}
                          />
                          {HEX_COLOR.test(val) && (
                            <Input
                              type="color"
                              aria-label={`${key} swatch`}
                              value={val}
                              onChange={(e) =>
                                setDraft((prev) => ({ ...prev, colors: { ...prev.colors, [key]: e.target.value.toUpperCase() } }))
                              }
                              className="h-9 w-9 shrink-0 cursor-pointer rounded-(--mutiny-radius) border border-(--mutiny-control-border) bg-transparent p-0.5"
                            />
                          )}
                        </div>
                      </Field>
                    )
                  })}
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                {/* Slot list */}
                <div className="flex flex-col gap-1.5">
                  {draft.slots.map((slot, idx) => {
                    const active = idx === selectedSlotIdx
                    const sizeLabel =
                      orientation === 'bottom'
                        ? slot.widthMm !== undefined
                          ? `${round1(slot.widthMm)} mm`
                          : 'flex'
                        : slot.heightMm !== undefined
                          ? `${round1(slot.heightMm)} mm`
                          : 'flex'
                    return (
                      <div
                        key={idx}
                        className={`flex items-center justify-between gap-2 rounded-(--mutiny-radius) border px-2.5 py-1.5 text-xs ${
                          active
                            ? 'border-(--mutiny-selection) bg-(--mutiny-accent-subtle)'
                            : 'border-(--mutiny-border) bg-(--mutiny-surface)'
                        }`}
                      >
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => setSelectedSlotIdx(idx)}
                          className="h-auto min-w-0 flex-1 justify-start gap-2 px-0 py-0 text-left font-normal hover:bg-transparent"
                        >
                          <Badge variant={slot.kind === 'graphic' ? 'default' : 'secondary'}>{slot.kind}</Badge>
                          <span className="truncate font-medium text-(--mutiny-text)">
                            {slot.kind === 'graphic' && slot.label ? slot.label : `Slot ${idx + 1}`}
                          </span>
                          <span className="text-(--mutiny-muted)">{sizeLabel}</span>
                        </Button>
                        <div className="flex items-center gap-1">
                          <Button
                            type="button"
                            size="icon-sm"
                            variant="ghost"
                            aria-label="Move slot up"
                            disabled={idx === 0}
                            onClick={() => {
                              updateSlots((slots) => {
                                const tmp = slots[idx - 1]!
                                slots[idx - 1] = slots[idx]!
                                slots[idx] = tmp
                                return slots
                              })
                              setSelectedSlotIdx(idx - 1)
                            }}
                          >
                            <ArrowUp className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            type="button"
                            size="icon-sm"
                            variant="ghost"
                            aria-label="Move slot down"
                            disabled={idx === draft.slots.length - 1}
                            onClick={() => {
                              updateSlots((slots) => {
                                const tmp = slots[idx + 1]!
                                slots[idx + 1] = slots[idx]!
                                slots[idx] = tmp
                                return slots
                              })
                              setSelectedSlotIdx(idx + 1)
                            }}
                          >
                            <ArrowDown className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            type="button"
                            size="icon-sm"
                            variant="ghost"
                            aria-label="Remove slot"
                            disabled={draft.slots.length <= 1}
                            onClick={() => {
                              updateSlots((slots) => slots.filter((_, k) => k !== idx))
                              setSelectedSlotIdx(Math.max(0, idx - 1))
                            }}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </div>
                    )
                  })}
                </div>

                {/* Add slot controls */}
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={draft.slots.length >= 20}
                    onClick={() => {
                      const nextIdx = draft.slots.length
                      updateSlots((slots) => [...slots, defaultSlotForKind('graphic', orientation)])
                      setSelectedSlotIdx(nextIdx)
                    }}
                  >
                    <Plus className="mr-1 h-3.5 w-3.5" />
                    Add graphic slot
                  </Button>
                  <div className="flex flex-1 items-center gap-1.5">
                    <NativeSelect
                      aria-label="Standard slot kind"
                      value={addKind}
                      onChange={(e) => setAddKind(e.target.value as Exclude<TitleBlockSlot['kind'], 'graphic'>)}
                    >
                      {STANDARD_SLOT_KINDS.map((k) => (
                        <option key={k.kind} value={k.kind}>
                          {k.label}
                        </option>
                      ))}
                    </NativeSelect>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={draft.slots.length >= 20 || (addKind === 'revisions' && draft.slots.some((s) => s.kind === 'revisions'))}
                      onClick={() => {
                        const nextIdx = draft.slots.length
                        updateSlots((slots) => [...slots, defaultSlotForKind(addKind, orientation)])
                        setSelectedSlotIdx(nextIdx)
                      }}
                    >
                      Add
                    </Button>
                  </div>
                </div>

                <Separator />

                {/* Selected slot detail editor */}
                {selectedSlot && (
                  <div className="flex flex-col gap-3 rounded-(--mutiny-radius) border border-(--mutiny-border) bg-(--mutiny-surface) p-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold uppercase tracking-wide text-(--mutiny-muted)">
                        Editing slot {selectedSlotIdx + 1}: {selectedSlot.kind}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      {orientation === 'bottom' ? (
                        <Field>
                          <Label htmlFor="slot-width">Width mm (blank = flex)</Label>
                          <Input
                            id="slot-width"
                            type="number"
                            step="1"
                            value={selectedSlot.widthMm ?? ''}
                            placeholder="flex"
                            onChange={(e) => {
                              const raw = e.target.value.trim()
                              updateSlots((slots) => {
                                const cur = slots[selectedSlotIdx]
                                if (!cur) return slots
                                const next = { ...cur }
                                if (raw === '') delete next.widthMm
                                else next.widthMm = Math.max(0, numOr(raw, 100))
                                slots[selectedSlotIdx] = next
                                return slots
                              })
                            }}
                          />
                        </Field>
                      ) : (
                        <Field>
                          <Label htmlFor="slot-height">
                            Height mm {selectedSlot.kind === 'revisions' || selectedSlot.kind === 'graphic' ? '(blank = flex)' : ''}
                          </Label>
                          <Input
                            id="slot-height"
                            type="number"
                            step="1"
                            value={selectedSlot.heightMm ?? ''}
                            placeholder="flex"
                            onChange={(e) => {
                              const raw = e.target.value.trim()
                              updateSlots((slots) => {
                                const cur = slots[selectedSlotIdx]
                                if (!cur) return slots
                                const next = { ...cur }
                                if (raw === '' && (cur.kind === 'revisions' || cur.kind === 'graphic')) delete next.heightMm
                                else next.heightMm = Math.max(0, numOr(raw, 40))
                                slots[selectedSlotIdx] = next
                                return slots
                              })
                            }}
                          />
                        </Field>
                      )}

                      {selectedSlot.kind === 'graphic' && (
                        <Field>
                          <Label htmlFor="slot-label">Label</Label>
                          <Input
                            id="slot-label"
                            value={selectedSlot.label ?? ''}
                            placeholder="Graphic block"
                            onChange={(e) => {
                              const val = e.target.value
                              updateGraphicSlot(selectedSlotIdx, (g) => {
                                const next: TitleBlockGraphicSlot = { ...g }
                                if (val.trim()) return { ...next, label: val }
                                const { label: _removed, ...rest } = next
                                return rest
                              })
                            }}
                          />
                        </Field>
                      )}
                    </div>

                    {selectedSlot.kind === 'graphic' && (
                      <>
                        {/* Bound texts & fields */}
                        <div className="flex flex-col gap-2">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-medium text-(--mutiny-text)">
                              Bound texts & fields ({selectedSlot.texts?.length ?? 0})
                            </span>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() =>
                                updateGraphicSlot(selectedSlotIdx, (g) => ({
                                  ...g,
                                  texts: [
                                    ...(g.texts ?? []),
                                    { field: 'sheet_number', x: 6, y: 16, capMm: 4, font: 'displayBold', maxWidthMm: 70 },
                                  ],
                                }))
                              }
                            >
                              <Plus className="mr-1 h-3 w-3" />
                              Text / field
                            </Button>
                          </div>
                          {(selectedSlot.texts ?? []).map((t: TitleBlockGraphicText, ti: number) => (
                            <div
                              key={ti}
                              className="grid grid-cols-1 gap-1.5 rounded-(--mutiny-radius) border border-(--mutiny-border) bg-(--mutiny-panel) p-2 text-xs"
                            >
                              <div className="flex items-center gap-1.5">
                                <NativeSelect
                                  aria-label={`Text ${ti + 1} bound field`}
                                  value={t.field ?? ''}
                                  onChange={(e) => {
                                    const key = e.target.value
                                    updateGraphicSlot(selectedSlotIdx, (g) => {
                                      const texts = [...(g.texts ?? [])]
                                      const cur = texts[ti]!
                                      if (key) {
                                        const { template: _tpl, ...rest } = cur
                                        texts[ti] = { ...rest, field: key }
                                      } else {
                                        const { field: _f, ...rest } = cur
                                        texts[ti] = { ...rest, text: rest.text ?? 'TEXT' }
                                      }
                                      return { ...g, texts }
                                    })
                                  }}
                                >
                                  {STANDARD_FIELD_CHOICES.map((c) => (
                                    <option key={c.key} value={c.key}>
                                      {c.label}
                                    </option>
                                  ))}
                                </NativeSelect>
                                <Button
                                  type="button"
                                  size="icon-sm"
                                  variant="ghost"
                                  aria-label={`Remove text ${ti + 1}`}
                                  onClick={() =>
                                    updateGraphicSlot(selectedSlotIdx, (g) => ({
                                      ...g,
                                      texts: (g.texts ?? []).filter((_, k) => k !== ti),
                                    }))
                                  }
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </Button>
                              </div>
                              {!t.field && (
                                <Input
                                  aria-label={`Text ${ti + 1} content`}
                                  placeholder="Static text or {sheet_number} template"
                                  value={t.template ?? t.text ?? ''}
                                  onChange={(e) => {
                                    const val = e.target.value
                                    updateGraphicSlot(selectedSlotIdx, (g) => {
                                      const texts = [...(g.texts ?? [])]
                                      const { template: _tpl, ...rest } = texts[ti]!
                                      texts[ti] = { ...rest, text: val }
                                      return { ...g, texts }
                                    })
                                  }}
                                />
                              )}
                              <div className="grid grid-cols-4 gap-1.5">
                                <Input
                                  aria-label={`Text ${ti + 1} x`}
                                  type="number"
                                  step="0.5"
                                  value={t.x}
                                  title="X (mm)"
                                  onChange={(e) =>
                                    updateGraphicSlot(selectedSlotIdx, (g) => {
                                      const texts = [...(g.texts ?? [])]
                                      texts[ti] = { ...texts[ti]!, x: Math.max(0, numOr(e.target.value, texts[ti]!.x)) }
                                      return { ...g, texts }
                                    })
                                  }
                                />
                                <Input
                                  aria-label={`Text ${ti + 1} y`}
                                  type="number"
                                  step="0.5"
                                  value={t.y}
                                  title="Y (mm)"
                                  onChange={(e) =>
                                    updateGraphicSlot(selectedSlotIdx, (g) => {
                                      const texts = [...(g.texts ?? [])]
                                      texts[ti] = { ...texts[ti]!, y: Math.max(0, numOr(e.target.value, texts[ti]!.y)) }
                                      return { ...g, texts }
                                    })
                                  }
                                />
                                <Input
                                  aria-label={`Text ${ti + 1} cap height`}
                                  type="number"
                                  step="0.2"
                                  value={t.capMm}
                                  title="Cap height (mm)"
                                  onChange={(e) =>
                                    updateGraphicSlot(selectedSlotIdx, (g) => {
                                      const texts = [...(g.texts ?? [])]
                                      texts[ti] = { ...texts[ti]!, capMm: Math.max(0.5, numOr(e.target.value, texts[ti]!.capMm)) }
                                      return { ...g, texts }
                                    })
                                  }
                                />
                                <NativeSelect
                                  aria-label={`Text ${ti + 1} anchor`}
                                  value={t.anchor ?? 'start'}
                                  onChange={(e) =>
                                    updateGraphicSlot(selectedSlotIdx, (g) => {
                                      const texts = [...(g.texts ?? [])]
                                      texts[ti] = { ...texts[ti]!, anchor: e.target.value as 'start' | 'middle' | 'end' }
                                      return { ...g, texts }
                                    })
                                  }
                                >
                                  <option value="start">Left</option>
                                  <option value="middle">Center</option>
                                  <option value="end">Right</option>
                                </NativeSelect>
                              </div>
                            </div>
                          ))}
                        </div>

                        {/* Rectangles */}
                        <div className="flex flex-col gap-2">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-medium text-(--mutiny-text)">
                              Rectangles ({selectedSlot.rects?.length ?? 0})
                            </span>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() =>
                                updateGraphicSlot(selectedSlotIdx, (g) => ({
                                  ...g,
                                  rects: [...(g.rects ?? []), { x: 4, y: 4, width: 60, height: 18, stroke: draft.colors.ink, weightMm: 0.25 }],
                                }))
                              }
                            >
                              <Plus className="mr-1 h-3 w-3" />
                              Rect
                            </Button>
                          </div>
                          {(selectedSlot.rects ?? []).map((r: TitleBlockGraphicRect, ri: number) => (
                            <div
                              key={ri}
                              className="grid grid-cols-5 items-center gap-1.5 rounded-(--mutiny-radius) border border-(--mutiny-border) bg-(--mutiny-panel) p-1.5 text-xs"
                            >
                              {(['x', 'y', 'width', 'height'] as const).map((prop) => (
                                <Input
                                  key={prop}
                                  aria-label={`Rect ${ri + 1} ${prop}`}
                                  type="number"
                                  step="0.5"
                                  title={`${prop} (mm)`}
                                  value={r[prop]}
                                  onChange={(e) =>
                                    updateGraphicSlot(selectedSlotIdx, (g) => {
                                      const rects = [...(g.rects ?? [])]
                                      rects[ri] = { ...rects[ri]!, [prop]: Math.max(0, numOr(e.target.value, rects[ri]![prop])) }
                                      return { ...g, rects }
                                    })
                                  }
                                />
                              ))}
                              <Button
                                type="button"
                                size="icon-sm"
                                variant="ghost"
                                aria-label={`Remove rect ${ri + 1}`}
                                onClick={() =>
                                  updateGraphicSlot(selectedSlotIdx, (g) => ({
                                    ...g,
                                    rects: (g.rects ?? []).filter((_, k) => k !== ri),
                                  }))
                                }
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                            </div>
                          ))}
                        </div>

                        {/* Lines */}
                        <div className="flex flex-col gap-2">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-medium text-(--mutiny-text)">
                              Lines ({selectedSlot.lines?.length ?? 0})
                            </span>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() =>
                                updateGraphicSlot(selectedSlotIdx, (g) => ({
                                  ...g,
                                  lines: [...(g.lines ?? []), { x1: 4, y1: 14, x2: 80, y2: 14, weightMm: 0.25 }],
                                }))
                              }
                            >
                              <Plus className="mr-1 h-3 w-3" />
                              Line
                            </Button>
                          </div>
                          {(selectedSlot.lines ?? []).map((l: TitleBlockGraphicLine, li: number) => (
                            <div
                              key={li}
                              className="grid grid-cols-5 items-center gap-1.5 rounded-(--mutiny-radius) border border-(--mutiny-border) bg-(--mutiny-panel) p-1.5 text-xs"
                            >
                              {(['x1', 'y1', 'x2', 'y2'] as const).map((prop) => (
                                <Input
                                  key={prop}
                                  aria-label={`Line ${li + 1} ${prop}`}
                                  type="number"
                                  step="0.5"
                                  title={`${prop} (mm)`}
                                  value={l[prop]}
                                  onChange={(e) =>
                                    updateGraphicSlot(selectedSlotIdx, (g) => {
                                      const lines = [...(g.lines ?? [])]
                                      lines[li] = { ...lines[li]!, [prop]: Math.max(0, numOr(e.target.value, lines[li]![prop])) }
                                      return { ...g, lines }
                                    })
                                  }
                                />
                              ))}
                              <Button
                                type="button"
                                size="icon-sm"
                                variant="ghost"
                                aria-label={`Remove line ${li + 1}`}
                                onClick={() =>
                                  updateGraphicSlot(selectedSlotIdx, (g) => ({
                                    ...g,
                                    lines: (g.lines ?? []).filter((_, k) => k !== li),
                                  }))
                                }
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                            </div>
                          ))}
                        </div>

                        {/* Polygons summary */}
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-medium text-(--mutiny-text)">
                            Polygons ({selectedSlot.polygons?.length ?? 0})
                          </span>
                          <div className="flex items-center gap-1.5">
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() =>
                                updateGraphicSlot(selectedSlotIdx, (g) => ({
                                  ...g,
                                  polygons: [
                                    ...(g.polygons ?? []),
                                    {
                                      points: [
                                        { x: 6, y: 6 },
                                        { x: 18, y: 6 },
                                        { x: 12, y: 18 },
                                      ],
                                      fill: draft.colors.accent,
                                      stroke: draft.colors.ink,
                                      weightMm: 0.25,
                                    },
                                  ],
                                }))
                              }
                            >
                              <Plus className="mr-1 h-3 w-3" />
                              Polygon badge
                            </Button>
                            {(selectedSlot.polygons?.length ?? 0) > 0 && (
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                onClick={() =>
                                  updateGraphicSlot(selectedSlotIdx, (g) => ({
                                    ...g,
                                    polygons: (g.polygons ?? []).slice(0, -1),
                                  }))
                                }
                              >
                                Remove last
                              </Button>
                            )}
                          </div>
                        </div>

                        <FieldHint>
                          Graphic primitive coordinates are in paper millimetres relative to this slot&apos;s top-left corner (0, 0).
                        </FieldHint>
                      </>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        <DialogFooter>
          {onApplyToSheet && (
            <Button
              type="button"
              size="sm"
              disabled={!validation.success || !name.trim() || name.trim().length > 200}
              onClick={() => {
                if (validation.success) onApplyToSheet({ name: name.trim(), definition: validation.data })
              }}
            >
              Use on this sheet
            </Button>
          )}
          <Button type="button" variant="outline" size="sm" disabled={!validation.success} onClick={() => void copyJson()}>
            <Copy className="mr-1.5 h-3.5 w-3.5" />
            Copy JSON
          </Button>
          <Button type="button" variant="outline" size="sm" disabled={!validation.success} onClick={exportJson}>
            <Download className="mr-1.5 h-3.5 w-3.5" />
            Export JSON
          </Button>
          {onPublish && canPublish && (
            <Button type="button" size="sm" disabled={!validation.success || publishing} onClick={() => void handlePublish()}>
              <Upload className="mr-1.5 h-3.5 w-3.5" />
              {publishing ? 'Publishing…' : 'Publish to library'}
            </Button>
          )}
          <Button type="button" variant="outline" size="sm" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
