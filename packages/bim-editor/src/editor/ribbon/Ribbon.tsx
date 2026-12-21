'use client'

import { clientOnly as dynamic } from '@permitzip/bim-editor/client-only'
import { MutinyIcon, ScrollStrip, useMutinyTheme } from '@permitzip/bim-ui'
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import Check from 'lucide-react/icons/check'
import ChevronDown from 'lucide-react/icons/chevron-down'
import ChevronUp from 'lucide-react/icons/chevron-up'
import Layers from 'lucide-react/icons/layers'
import MoreHorizontal from 'lucide-react/icons/ellipsis'
import Search from 'lucide-react/icons/search'
import { toast } from 'sonner'
import { Button } from '../../ui/button'
import { ButtonGroup } from '../../ui/button-group'
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger, DropdownMenuPortal, DropdownMenuSub, DropdownMenuSubTrigger, DropdownMenuSubContent } from '../../ui/dropdown-menu'
import { usePortalContainer } from '../../ui/overlay-boundary'
import { Popover, PopoverContent, PopoverTrigger } from '../../ui/popover'
import { Separator } from '../../ui/separator'
import { Tabs, TabsList, TabsTrigger } from '../../ui/tabs'
import { ToggleGroup, ToggleGroupItem } from '../../ui/toggle-group'
import { TooltipHint } from '../../ui/tooltip'
import { cn } from '../../ui/cn'
import { LoadingLine } from '../LoadingLine'
import { CLOSES_AT_ONCE } from '../menu-close'
import { isTradeTab } from './trade-tab'
import { moreToolsLabel, splitGroup, tooltipFor, type RibbonCommand, type RibbonGroup, type RibbonTab } from './types'

const ToolSearchList = dynamic(() => import('./ToolSearchList').then((m) => m.ToolSearchList), {
  ssr: false,
  loading: () => (
    <div className="p-3">
      <LoadingLine label="Loading tools…" />
    </div>
  ),
})

const NO_QUICK: readonly RibbonCommand[] = []

const MENU = cn(CLOSES_AT_ONCE, 'min-w-56 max-w-[min(22rem,92vw)] rounded-xl p-1.5 shadow-lg')
const TOOL = 'h-8 gap-1.5 rounded-lg px-2 text-[13px] [&_svg:not([class*="size-"])]:size-4'

function RibbonBrand() {
  const { brand } = useMutinyTheme()
  return (
    <div className="mr-1 flex shrink-0 items-center gap-1.5 border-r pr-2 md:mr-2 md:pr-4">
      <MutinyIcon className="size-7" />
      <span className="hidden text-[15px] font-bold tracking-tight lg:inline">{brand.productName}</span>
    </div>
  )
}

/** A pressed tool: a pale accent tint with a selection-colored edge, so the state doesn't rest on the tint alone. */
const PRESSED_TOOL =
  'bg-(--mutiny-accent-subtle) text-(--mutiny-text) shadow-[inset_0_0_0_1px_var(--mutiny-selection)] hover:bg-(--mutiny-accent-subtle) hover:text-(--mutiny-text) dark:hover:bg-(--mutiny-accent-subtle)'

/**
 * A ribbon for a growing tool library.
 *
 * - Tabs group the jobs (Model, Annotate, Modify, Views, Sheets, Manage); a
 *   contextual tab appears while something is selected and opens itself.
 *   Select sits at the left of every tab.
 * - Quick commands (Undo, Redo) sit beside Find a tool on every tab.
 * - Exclusive tools, split actions and contextual commands stay in reach.
 *   Other sets use the group's own name as the menu, including add-ons.
 * - Every control has a visible label (expanded) or a tooltip naming it, its
 *   shortcut, or why it is off (Nielsen 6 and 10). Disabled is never silent.
 * - Collapse folds the ribbon to one row: tabs plus the open tab's commands
 *   as icons with tooltips.
 * - "Find a tool" (or /) searches every command on every tab, including menu
 *   items, opens its tab and runs it.
 */
export function Ribbon({
  tabs,
  value,
  onValueChange,
  quick = NO_QUICK,
  trailing,
  trailingSlotId,
  showBrand,
  testId = 'ribbon',
}: {
  readonly tabs: readonly RibbonTab[]
  readonly value: string
  readonly onValueChange: (tabId: string) => void
  /** Commands shown on every tab beside Find a tool (Undo, Redo), and found by search too. */
  readonly quick?: readonly RibbonCommand[]
  /** Status on the right of the tab row (presence, save state…). */
  readonly trailing?: ReactNode
  readonly showBrand?: boolean
  /**
   * An empty element with this id where `trailing` would go, for status the
   * host portals in: live status (save state, revision) then re-renders only
   * itself, not the ribbon.
   */
  readonly trailingSlotId?: string
  readonly testId?: string
}) {
  const [collapsed, setCollapsed] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const active = tabs.find((t) => t.id === value) ?? tabs[0]
  // Keep the chosen discipline pinned when switching back to core tools.
  // Trade sections come from the add-ons, never a hardcoded list of trades.
  const disciplines = tabs.filter(isTradeTab)
  const [lastDiscipline, setLastDiscipline] = useState<string>()
  const selectedDiscipline = active && isTradeTab(active) ? active.id : undefined
  useEffect(() => {
    if (selectedDiscipline) setLastDiscipline(selectedDiscipline)
  }, [selectedDiscipline])
  const pinned = selectedDiscipline ?? lastDiscipline
  const activeTab = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    activeTab.current?.scrollIntoView?.({ inline: 'nearest', block: 'nearest' })
  }, [active?.id, collapsed])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return
      const target = e.target
      if (target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))) return
      e.preventDefault()
      setSearchOpen(true)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const commands = active && (
    <ScrollStrip
      label="tools"
      resetKey={active.id + ':' + active.groups.map(g => g.id).join(',')}
      role="toolbar"
      aria-label={`${active.label} tools`}
      data-testid="ribbon-commands"
      rowClassName={cn('gap-1 px-1', collapsed ? 'py-1' : 'py-1.5')}
    >
      {active.groups.map((group, i) => (
        <Fragment key={group.id}>
          {i > 0 && (group.tool || active.groups[i - 1]?.tool) && <Separator orientation="vertical" className="mx-1 h-5! shrink-0" />}
          <div className="flex shrink-0 items-center gap-0.5" role="group" aria-label={group.label} data-testid={`ribbon-group-${group.id}`}>
            <GroupControls group={group} compact={collapsed} contextual={active.contextual} />
          </div>
        </Fragment>
      ))}
    </ScrollStrip>
  )
  return (
    <div className="flex w-full min-w-0 shrink-0 flex-col border-b bg-(--mutiny-field)" data-testid={testId} data-collapsed={collapsed ? 'true' : 'false'}>
      <div className="flex h-12 w-full min-w-0 items-center gap-1 px-2 md:px-3" data-testid="ribbon-header">
        {showBrand && <RibbonBrand />}
        <Tabs value={active?.id} onValueChange={onValueChange} className={cn('min-w-0 flex-1', collapsed && 'max-w-[38%]')}>
          <ScrollStrip label="tool tabs" data-testid="ribbon-tabs">
            <TabsList aria-label="Tool tabs" className="h-10 justify-start gap-0.5 bg-transparent p-1">
              {tabs.filter(tab => disciplines.length < 2 || !isTradeTab(tab) || tab.id === pinned).map((tab) => (
                <TabsTrigger
                  key={tab.id}
                  ref={tab.id === active?.id ? activeTab : undefined}
                  value={tab.id}
                  className={cn('h-8 shrink-0 rounded-lg px-2.5 text-[13px] hover:bg-(--mutiny-subtle) hover:text-(--mutiny-text) data-[state=active]:bg-(--mutiny-text) data-[state=active]:text-(--mutiny-field) data-[state=active]:shadow-none', collapsed && 'px-1.5', tab.contextual && 'bg-(--mutiny-accent-subtle) text-(--mutiny-text) data-[state=active]:bg-(--mutiny-accent) data-[state=active]:text-(--mutiny-accent-foreground)')}
                  data-testid={`ribbon-tab-${tab.id}`}
                >
                  {tab.label}
                </TabsTrigger>
              ))}
            </TabsList>
            {disciplines.length > 1 && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="sm" className={cn(TOOL, 'ml-2 text-(--mutiny-muted)')} aria-label="Disciplines">
                    <Layers />
                    {!collapsed && 'Disciplines'}
                    <ChevronDown className="size-3.5" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className={MENU}>
                  {disciplines.map(tab => {
                    const Icon = tab.groups.find(g => g.section === 'create')?.commands[0]?.icon ?? Layers
                    return (
                      <DropdownMenuItem key={tab.id} className="gap-2.5 rounded-md px-2.5 py-2 text-[13px]" onSelect={() => onValueChange(tab.id)}>
                        <Icon />
                        {tab.label}
                        {tab.id === selectedDiscipline && <Check className="ml-auto" aria-label="Active" />}
                      </DropdownMenuItem>
                    )
                  })}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </ScrollStrip>
        </Tabs>
        {collapsed && commands}
        <div className="ml-auto flex min-w-0 max-w-[50%] items-center gap-1" data-testid="ribbon-right-controls">
          {trailing ? <div className="flex min-w-0 shrink items-center overflow-hidden">{trailing}</div> : null}
          {trailingSlotId ? <div id={trailingSlotId} className="flex min-w-0 shrink items-center overflow-hidden" /> : null}
          {quick.length > 0 && (
            <div className="flex shrink-0 items-center gap-0.5" role="group" aria-label="Quick access" data-testid="ribbon-quick">
              {quick.map((c) => (
                <CommandButton key={c.id} command={c} compact />
              ))}
            </div>
          )}
          <CommandSearch compact={collapsed} tabs={tabs} quick={quick} open={searchOpen} onOpenChange={setSearchOpen} onTab={onValueChange} />
          <TooltipHint text={collapsed ? 'Show tool names and groups' : 'Fold the tools into one row'}>
            <Button variant="ghost" size="icon-sm" className="shrink-0" aria-label={collapsed ? 'Expand the ribbon' : 'Collapse the ribbon to one row'} aria-pressed={collapsed} onClick={() => setCollapsed((c) => !c)} data-testid="ribbon-collapse">
              {collapsed ? <ChevronDown /> : <ChevronUp />}
            </Button>
          </TooltipHint>
        </div>
      </div>
      {!collapsed && active && <div className="flex min-w-0 border-t px-2">{commands}</div>}
    </div>
  )
}

export function GroupControls({ group, compact, contextual }: { readonly group: RibbonGroup; readonly compact: boolean; readonly contextual?: boolean }) {
  const handOff = useKeyboardHandOff()
  const first = group.commands[0]
  if (!first) return null
  const inline = group.tool || contextual || group.commands.length === 1 || group.commands.some(c => c.split)
  const { visible, overflow } = inline ? splitGroup(group.commands) : { visible: [], overflow: group.commands }
  const Icon = inline ? MoreHorizontal : first.icon
  const label = inline ? moreToolsLabel(group.label) : group.label
  const more = overflow.length > 0 && (
    <DropdownMenu>
      <TooltipHint text={compact || inline ? label : undefined}>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size={compact ? 'icon-sm' : 'sm'} className={cn(!compact && TOOL, overflow.some(c => c.pressed) && PRESSED_TOOL)} aria-label={label}>
            <Icon />
            {!compact && (inline ? 'More' : group.label)}
            {!inline && !compact && <ChevronDown className="size-3.5 text-(--mutiny-muted)" />}
          </Button>
        </DropdownMenuTrigger>
      </TooltipHint>
      <DropdownMenuContent align="start" className={MENU} onCloseAutoFocus={handOff.onCloseAutoFocus}>
        <DropdownMenuGroup>
          {overflow.map(c => <MenuItemFor key={c.id} command={c} onChosen={handOff.chosen} />)}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
  if (group.tool) {
    const tool = group.tool
    return (
      <>
        <ToggleGroup type="single" size="sm" value={tool.value} onValueChange={(v) => v && tool.onValueChange(v)} aria-label={tool.ariaLabel}>
          {visible.filter((c) => !c.children).map((c) => {
            const Icon = c.icon
            return (
              <TooltipHint key={c.id} text={tooltipFor(c)}>
                <span>
                  <ToggleGroupItem className={cn(TOOL, 'data-[state=on]:bg-(--mutiny-accent) data-[state=on]:text-(--mutiny-accent-foreground)', compact && 'min-w-7 px-1')} value={c.id} aria-label={c.label} disabled={Boolean(c.disabledReason)} data-testid={c.testId}>
                    <Icon data-icon={compact ? undefined : 'inline-start'} />
                    {!compact && c.label}
                  </ToggleGroupItem>
                </span>
              </TooltipHint>
            )
          })}
        </ToggleGroup>
        {visible.filter((c) => c.children).map((c) => <ControlFor key={c.id} command={c} compact={compact} />)}
        {more}
      </>
    )
  }
  return (
    <>
      {visible.map((c) => (
        <ControlFor key={c.id} command={c} compact={compact} />
      ))}
      {more}
    </>
  )
}

function ControlFor({ command, compact }: { readonly command: RibbonCommand; readonly compact: boolean }) {
  if (command.children && command.split) return <SplitCommand command={command} compact={compact} />
  if (command.children) return <MenuCommand command={command} compact={compact} />
  return <CommandButton command={command} compact={compact} />
}

/**
 * A menu whose choice hands the keyboard to the drawing (a drawing tool) does
 * not put focus back on its arrow when it closes, and leaves nothing focused:
 * the drawing hears its keys at the window.
 */
function useKeyboardHandOff() {
  const handingOff = useRef(false)
  return {
    chosen: (c: RibbonCommand) => {
      handingOff.current = Boolean(c.handsOffKeyboard)
    },
    onCloseAutoFocus: (e: Event) => {
      if (!handingOff.current) return
      handingOff.current = false
      e.preventDefault()
      const active = document.activeElement
      if (active instanceof HTMLElement) active.blur()
    },
  }
}

/** The face runs the last choice (Detail line draws the last shape); the chevron opens the other choices. */
function SplitCommand({ command, compact }: { readonly command: RibbonCommand; readonly compact: boolean }) {
  const handOff = useKeyboardHandOff()
  return (
    <ButtonGroup aria-label={command.label}>
      <CommandButton command={command} compact={compact} />
      <DropdownMenu>
        <TooltipHint text={command.disabledReason ?? `Choose another kind of ${command.label.toLowerCase()}`}>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" className="w-6" aria-label={`${command.label}: choose another`} data-testid={command.testId ? `${command.testId}-menu` : undefined}>
              <ChevronDown />
            </Button>
          </DropdownMenuTrigger>
        </TooltipHint>
        <DropdownMenuContent align="start" className={MENU} onCloseAutoFocus={handOff.onCloseAutoFocus}>
          {command.disabledReason && <DropdownMenuLabel className="max-w-64 text-xs font-normal text-muted-foreground">{command.disabledReason}</DropdownMenuLabel>}
          <DropdownMenuGroup>
            {(command.children ?? []).map((c) => (
              <MenuItemFor key={c.id} command={c} onChosen={handOff.chosen} />
            ))}
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </ButtonGroup>
  )
}

export function CommandButton({ command, compact }: { readonly command: RibbonCommand; readonly compact: boolean }) {
  const Icon = command.icon
  const disabledReason = command.disabledReason
  return (
    <TooltipHint text={tooltipFor(command)}>
      <span
        className={disabledReason ? 'inline-flex cursor-not-allowed' : 'inline-flex'}
        onClick={() => {
          if (disabledReason) toast.info(disabledReason)
        }}
      >
        <Button
          variant="ghost"
          size={compact ? 'icon-sm' : 'sm'}
          className={cn(!compact && TOOL, command.pressed ? PRESSED_TOOL : undefined, disabledReason ? 'pointer-events-none' : undefined)}
          aria-label={command.ariaLabel ?? command.label}
          aria-pressed={command.pressed}
          disabled={Boolean(disabledReason)}
          onClick={(e) => {
            command.run?.()
            if (command.handsOffKeyboard) e.currentTarget.blur()
          }}
          data-testid={command.testId}
        >
          <Icon data-icon={compact ? undefined : 'inline-start'} />
          {!compact && command.label}
        </Button>
      </span>
    </TooltipHint>
  )
}

function MenuCommand({ command, compact }: { readonly command: RibbonCommand; readonly compact: boolean }) {
  const Icon = command.icon
  const handOff = useKeyboardHandOff()
  return (
    <DropdownMenu>
      <TooltipHint text={tooltipFor(command)}>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size={compact ? 'icon-sm' : 'sm'} className={cn(!compact && TOOL)} aria-label={command.label} data-testid={command.testId}>
            <Icon data-icon={compact ? undefined : 'inline-start'} />
            {!compact && command.label}
            {!compact && <ChevronDown data-icon="inline-end" />}
          </Button>
        </DropdownMenuTrigger>
      </TooltipHint>
      <DropdownMenuContent align="start" className={MENU} onCloseAutoFocus={handOff.onCloseAutoFocus}>
        {command.disabledReason && <DropdownMenuLabel className="max-w-64 text-xs font-normal text-muted-foreground">{command.disabledReason}</DropdownMenuLabel>}
        <DropdownMenuGroup>
          {(command.children ?? []).map((c) => (
            <MenuItemFor key={c.id} command={c} onChosen={handOff.chosen} />
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function MenuItemFor({ command, onChosen }: { readonly command: RibbonCommand; readonly onChosen?: (command: RibbonCommand) => void }) {
  const Icon = command.icon
  const container = usePortalContainer()
  const content = (
    <>
      <Icon />
      <span className="flex min-w-0 flex-1 flex-col">
        <span>{command.label}</span>
        {command.disabledReason && <span className="text-xs text-(--mutiny-muted)">{command.disabledReason}</span>}
      </span>
      {command.pressed && <Check aria-label="Active" />}
      {command.shortcut && <kbd className="ml-auto pl-3 text-[11px] text-(--mutiny-muted)">{command.shortcut}</kbd>}
    </>
  )
  // Commands that open their own menus must also work inside a group's overflow.
  if (command.children && !command.split) {
    return (
      <DropdownMenuSub>
        <DropdownMenuSubTrigger className="rounded-md py-2 text-[13px]" data-testid={command.testId}>{content}</DropdownMenuSubTrigger>
        <DropdownMenuPortal container={container}>
          <DropdownMenuSubContent className={MENU}>
            {command.children.map(child => <MenuItemFor key={child.id} command={child} onChosen={onChosen} />)}
          </DropdownMenuSubContent>
        </DropdownMenuPortal>
      </DropdownMenuSub>
    )
  }
  return (
    <>
      <DropdownMenuItem
        className="gap-2.5 rounded-md px-2.5 py-2 text-[13px] data-disabled:opacity-70"
        disabled={Boolean(command.disabledReason)}
        onSelect={() => {
          onChosen?.(command)
          command.run?.()
        }}
        title={command.disabledReason ?? command.description}
        data-testid={command.testId}
      >
        {content}
      </DropdownMenuItem>
      {command.split && command.children?.map(child => <MenuItemFor key={child.id} command={child} onChosen={onChosen} />)}
    </>
  )
}

export function CommandSearch({
  compact,
  tabs: ribbonTabs,
  quick,
  open,
  onOpenChange,
  onTab,
}: {
  readonly tabs: readonly RibbonTab[]
  readonly quick: readonly RibbonCommand[]
  readonly compact: boolean
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly onTab: (tabId: string) => void
}) {
  const handOff = useKeyboardHandOff()
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" className={cn('h-8 w-8 min-w-8 shrink justify-center gap-2 rounded-lg border-transparent bg-(--mutiny-panel) px-1 text-muted-foreground', !compact && 'lg:w-40 lg:justify-start lg:px-2')} title="Find a tool (/)" aria-label="Find a tool" data-testid="ribbon-search-trigger">
          <Search data-icon="inline-start" className="shrink-0" />
          {!compact && <span className="hidden min-w-0 truncate lg:inline">Find a tool</span>}
          {!compact && <kbd className="ml-auto hidden shrink-0 rounded border bg-(--mutiny-field) px-1.5 font-mono text-[11px] lg:inline">/</kbd>}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" onCloseAutoFocus={handOff.onCloseAutoFocus} className="w-[min(26rem,92vw)] overflow-hidden rounded-xl p-0 shadow-lg" data-testid="ribbon-search">
        <ToolSearchList onChosen={handOff.chosen} tabs={ribbonTabs} quick={quick} onOpenChange={onOpenChange} onTab={onTab} />
      </PopoverContent>
    </Popover>
  )
}
