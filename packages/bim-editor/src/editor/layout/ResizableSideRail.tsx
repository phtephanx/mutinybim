'use client'

import { createPortal } from 'react-dom'
import { useCallback, useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react'
import PanelLeftClose from 'lucide-react/icons/panel-left-close'
import PanelLeftOpen from 'lucide-react/icons/panel-left-open'
import PanelRightClose from 'lucide-react/icons/panel-right-close'
import PanelRightOpen from 'lucide-react/icons/panel-right-open'
import PanelsTopLeft from 'lucide-react/icons/panels-top-left'
import SlidersHorizontal from 'lucide-react/icons/sliders-horizontal'
import { Button } from '@permitzip/bim-ui'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../ui/tooltip'
import { cn } from '../../ui/cn'
import { useLayoutPrefs } from './LayoutPrefsProvider'
import { clampLayoutWidth, LAYOUT_WIDTH_MAX_PX } from '../../contracts/building-model/layout-prefs'
import { useWorkspace } from './Workspace'
import { RailResizeHandle } from './RailResizeHandle'

/** Properties' saved layout (`bim_ui_layout_prefs.surface`). */
export const PROPERTIES_SURFACE = 'properties'
export const PROPERTIES_DEFAULT_WIDTH_PX = 288
/** The `collapsed` key for the whole sidebar (its sections keep their own ids). Saved with the person's layout: never rename it. */
export const SIDE_RAIL_COLLAPSED_KEY = 'whole'
/** Width of the strip a collapsed sidebar leaves, px. */
export const SIDE_RAIL_STRIP_PX = 36
/** Default non-conflicting single-key shortcuts for collapsing the left/right rails (avoids host Cmd+B / Cmd+Shift+K / Cmd+J). */
export const DEFAULT_SIDEBAR_SHORTCUTS = { left: '[', right: ']' } as const

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable
}

interface Props {
  /** Which side of the screen the sidebar sits on; its drag edge is the inner one. */
  readonly side: 'left' | 'right'
  readonly surface: string
  /** What it is called on its buttons ("Properties" → "Collapse Properties" / "Show Properties"). */
  readonly title: string
  readonly defaultWidthPx: number
  readonly defaultCollapsed?: boolean
  readonly hasSelection?: boolean
  /** Optional single-key shortcut to toggle collapse (e.g. `[` or `]`). Ignored while typing in fields or when modifiers are held; pass `null` to disable. */
  readonly shortcut?: string | null
  /** Position, background, border and shadow of the sidebar itself. */
  readonly className?: string
  /** Layout of the scrolling content (padding, gap). */
  readonly bodyClassName?: string
  /** Extra attributes/test id override when keeping a legacy rail test id. */
  readonly testId?: string
  /** The width it takes now (the strip's when collapsed), for whatever sits beside it. */
  readonly onWidthChange?: (px: number) => void
  /** Increment to auto-expand the rail when the person opens a feature hosted inside it (e.g. Compare or Review queue). */
  readonly expandNonce?: number
  /** Keep children mounted (hidden) while collapsed so active diffs/overlays stay live when collapsing with `]`. */
  readonly keepMounted?: boolean
  readonly ref?: Ref<HTMLElement>
  readonly children: ReactNode
}

/**
 * A Building Model sidebar the person can drag wider or narrower and collapse
 * to a thin strip (the product owner, C6: "these little sidebars, I can't stretch or
 * collapse"). Width and collapsed state are theirs, saved in the database
 * through the layout prefs, never browser storage.
 */
export function ResizableSideRail({ side, surface, title, defaultWidthPx, defaultCollapsed, hasSelection, shortcut, className, bodyClassName, testId, onWidthChange, expandNonce, keepMounted, ref, children }: Props) {
  const railId = useId()
  const prefs = useLayoutPrefs()
  const workspace = useWorkspace()
  const focused = workspace?.focused
  const [dragWidth, setDragWidth] = useState<number | null>(null)
  // A toggle made before the saved layout arrives wins over it.
  const [localCollapsed, setLocalCollapsed] = useState<boolean | null>(null)
  // Narrow windows start with room to draw. A deliberate toggle or a saved
  // preference takes priority and resizing never writes a preference.
  const panel = useRef<HTMLElement>(null)
  useImperativeHandle(ref, () => panel.current!, [])
  const [available, setAvailable] = useState(0)
  useLayoutEffect(() => {
    const container = panel.current?.closest<HTMLElement>('[data-rail-container]')
    if (!container || typeof ResizeObserver === 'undefined') return
    const update = () => setAvailable(container.clientWidth)
    update()
    const observer = new ResizeObserver(update)
    observer.observe(container)
    return () => observer.disconnect()
  }, [])
  // Both rails share one budget, including when the editor is embedded.
  // Keep at least a third for the drawing and never rewrite a saved width on resize.
  // A phone cannot fit a useful inspector alongside the drawing. Show a drawer
  // at its normal width, without changing the camera or persisting a resize.
  const drawer = !!workspace && available > 0 && available < 700
  const maximum = drawer ? Math.max(160, available - 74) : available ? clampLayoutWidth(available / 3) : LAYOUT_WIDTH_MAX_PX
  const compact = available > 0 && available < (side === 'left' && !workspace ? 720 : 960)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const collapsed = drawer ? !drawerOpen : localCollapsed ?? prefs.isCollapsed(surface, SIDE_RAIL_COLLAPSED_KEY, compact || (!!workspace && !!defaultCollapsed))
  const width = Math.min(maximum, dragWidth ?? prefs.width(surface) ?? defaultWidthPx)
  const inspector = side === 'right' && collapsed ? workspace?.inspector : null
  const browser = side === 'left' ? workspace?.browser : null
  const shown = focused || inspector || (browser && collapsed) ? 0 : collapsed ? SIDE_RAIL_STRIP_PX : width

  useEffect(() => {
    onWidthChange?.(drawer ? 0 : shown)
  }, [shown, drawer, onWidthChange])

  const setCollapsed = useCallback(
    (next: boolean) => {
      if (drawer) return setDrawerOpen(!next)
      setLocalCollapsed(next)
      prefs.setCollapsed(surface, SIDE_RAIL_COLLAPSED_KEY, next)
    },
    [prefs, surface, drawer],
  )

  const lastExpandNonceRef = useRef(expandNonce ?? 0)
  useEffect(() => {
    const next = expandNonce ?? 0
    if (next > lastExpandNonceRef.current) {
      lastExpandNonceRef.current = next
      setCollapsed(false)
    }
  }, [expandNonce, setCollapsed])

  const resolvedShortcut = shortcut === undefined ? (side === 'left' ? DEFAULT_SIDEBAR_SHORTCUTS.left : DEFAULT_SIDEBAR_SHORTCUTS.right) : shortcut
  useEffect(() => {
    if (!resolvedShortcut || focused) return
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return
      if (isTypingTarget(e.target)) return
      if (e.key === resolvedShortcut) {
        e.preventDefault()
        setCollapsed(!collapsed)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [resolvedShortcut, collapsed, setCollapsed, focused])

  const shortcutHint = resolvedShortcut ? ` (${resolvedShortcut})` : ''
  const ToggleIcon = side === 'right'
    ? collapsed ? PanelRightOpen : PanelRightClose
    : collapsed ? PanelLeftOpen : PanelLeftClose
  const PanelIcon = side === 'right' ? SlidersHorizontal : PanelsTopLeft
  const action = `${collapsed ? 'Show' : 'Collapse'} ${title}`
  const toggle = (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className={cn('text-(--mutiny-muted) hover:text-(--mutiny-text)', collapsed && !inspector && !browser && 'h-full w-full flex-col justify-start gap-3 rounded-none py-3', collapsed && hasSelection && 'bg-(--mutiny-accent-subtle) text-(--mutiny-text)')}
          aria-label={action}
          aria-expanded={!collapsed}
          aria-controls={railId}
          aria-keyshortcuts={resolvedShortcut ?? undefined}
          data-testid={`side-rail-${collapsed ? 'show' : 'collapse'}-${surface}`}
          onClick={() => setCollapsed(!collapsed)}
        >
          <ToggleIcon aria-hidden />
          {collapsed && hasSelection && <span className="size-1.5 rounded-full bg-(--mutiny-selection)" aria-hidden />}
          {inspector && <span className="sr-only">{title}</span>}
          {collapsed && !inspector && !browser && <span className="text-xs font-medium tracking-wide [writing-mode:vertical-rl]" aria-hidden>{title}</span>}
        </Button>
      </TooltipTrigger>
      <TooltipContent side={collapsed ? (side === 'right' ? 'left' : 'right') : undefined}>{action}{shortcutHint}</TooltipContent>
    </Tooltip>
  )

  return (
    <aside
      ref={panel}
      id={railId}
      className={cn('relative flex min-h-0 shrink-0 flex-col bg-(--mutiny-surface)', className, drawer && 'absolute inset-y-0 z-40 shadow-xl', drawer && (side === 'left' ? 'left-12 sm:left-16' : 'right-0'), (focused || inspector || (browser && collapsed)) && 'hidden')}
      style={{ width: shown }}
      aria-label={title}
      data-testid={testId ?? `side-rail-${surface}`}
      data-collapsed={collapsed ? 'true' : 'false'}
    >
      {browser ? createPortal(toggle, browser) : collapsed ? (inspector ? createPortal(toggle, inspector) : toggle) : (
        <div className="flex h-10 shrink-0 items-center gap-2 border-b border-(--mutiny-border) pr-1.5 pl-3">
          <PanelIcon className="size-4 shrink-0 text-(--mutiny-selection)" aria-hidden />
          <h2 className="min-w-0 flex-1 truncate text-[13px] font-semibold">{title}</h2>
          {resolvedShortcut && <kbd className="rounded border bg-(--mutiny-panel) px-1.5 text-[11px] text-(--mutiny-muted)" aria-hidden>{resolvedShortcut}</kbd>}
          {toggle}
        </div>
      )}
      {(!collapsed || keepMounted) && (
        <div className={collapsed ? 'hidden' : cn('flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overscroll-contain [scrollbar-width:thin]', bodyClassName)} aria-hidden={collapsed || undefined}>
          {children}
        </div>
      )}
      {!collapsed && !drawer ? (
        <RailResizeHandle edge={side === 'right' ? 'left' : 'right'} ariaLabel={`Resize ${title}`} width={width} maximum={maximum} defaultWidth={defaultWidthPx} onPreview={setDragWidth} onCommit={(px) => prefs.setWidth(surface, px)} />
      ) : null}
    </aside>
  )
}
