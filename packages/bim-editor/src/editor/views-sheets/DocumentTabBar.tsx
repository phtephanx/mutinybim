'use client'

import { TooltipHint } from '../../ui/tooltip'
import { useEffect, useLayoutEffect, useRef } from 'react'
import { ScrollStrip } from '@permitzip/bim-ui'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '../../ui/dropdown-menu'
import Box from 'lucide-react/icons/box'
import Check from 'lucide-react/icons/check'
import ChevronDown from 'lucide-react/icons/chevron-down'
import FileText from 'lucide-react/icons/file-text'
import LayoutDashboard from 'lucide-react/icons/layout-dashboard'
import PanelsTopLeft from 'lucide-react/icons/panels-top-left'
import Scan from 'lucide-react/icons/scan'
import X from 'lucide-react/icons/x'
import { Button } from '../../ui/button'
import { cn } from '../../ui/cn'
import { openItemKey, type DocumentTabText } from './document-tabs'
import { sameOpen, type OpenItem } from './types'

export interface DocumentTab extends DocumentTabText {
  readonly item: OpenItem
}

/**
 * The open sheets and views, in the order they were opened, on the band above
 * the drawing. Click one to show it. The last one stays.
 */
export function DocumentTabBar({
  tabs,
  active,
  onActivate,
  onClose,
}: {
  readonly tabs: readonly DocumentTab[]
  readonly active: OpenItem
  readonly onActivate: (item: OpenItem) => void
  readonly onClose: (item: OpenItem) => void
}) {
  const activeKey = openItemKey(active)
  const current = tabs.find(tab => sameOpen(tab.item, active))
  const activeRef = useRef<HTMLDivElement | null>(null)
  const activeButton = useRef<HTMLButtonElement | null>(null)
  const restoreFocus = useRef(false)
  // A keyboard close removes the focused button, even for a background document.
  // Wait for the parent to choose the remaining document before restoring focus.
  useLayoutEffect(() => {
    if (!restoreFocus.current) return
    restoreFocus.current = false
    activeButton.current?.focus()
  }, [tabs.length])
  useEffect(() => {
    const node = activeRef.current
    if (node && typeof node.scrollIntoView === 'function') node.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [activeKey])

  return (
    <>
      <ScrollStrip className="max-sm:hidden" label="open documents" role="group" aria-label="Open sheets and views" data-testid="document-tabs" rowClassName="gap-1 px-1.5">
        {tabs.map((tab) => {
          const key = openItemKey(tab.item)
          const Icon = tab.item.kind === 'hub' ? LayoutDashboard : tab.item.kind === 'sheet' ? FileText : tab.item.kind === 'view' ? PanelsTopLeft : tab.item.mode === '3d' ? Box : Scan
          const on = sameOpen(tab.item, active)
          return (
            <div
              key={key}
              ref={on ? activeRef : undefined}
              className={cn('flex h-9 max-w-52 shrink-0 items-center rounded-lg px-1', on && 'max-w-80 bg-(--mutiny-subtle)')}
              data-testid={`document-tab-${key}`}
              data-active={on ? 'true' : 'false'}
            >
              <TooltipHint text={tab.title}>
                <Button
                  type="button"
                  ref={on ? activeButton : undefined}
                  aria-current={on ? 'page' : undefined}
                  variant="ghost"
                  size="sm"
                  className={cn('h-7 min-w-0 flex-1 justify-start gap-2 px-2 text-xs', on ? 'font-semibold hover:bg-transparent' : 'text-muted-foreground')}
                  onClick={() => onActivate(tab.item)}
                >
                  <Icon aria-hidden className={cn("size-3.5", on && "text-(--mutiny-accent)")} />
                  <span className="sr-only">{tab.kindLabel}</span>
                  <span className={tab.item.kind === 'sheet' ? 'shrink-0' : 'truncate'}>{tab.label}</span>
                  {on && tab.item.kind === 'sheet' && <span aria-hidden className="hidden truncate text-[11px] font-normal text-muted-foreground lg:block">{tab.title.slice(tab.label.length).trim()}</span>}
                </Button>
              </TooltipHint>
              {tabs.length > 1 ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  className="mr-0.5 size-6 shrink-0"
                  aria-label={`Close ${tab.title}`}
                  onClick={(event) => {
                    restoreFocus.current = event.detail === 0
                    onClose(tab.item)
                  }}
                >
                  <X />
                </Button>
              ) : null}
            </div>
          )
        })}
      </ScrollStrip>
      {current && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="sm" className={cn("mr-1 h-7 gap-1 px-2 text-xs tabular-nums max-sm:mx-1 max-sm:h-9 max-sm:min-w-0 max-sm:flex-1 max-sm:bg-(--mutiny-subtle)", tabs.length < 2 && "sm:hidden")} aria-label={`Switch document: ${current.label}, ${tabs.length} open`} title="Switch document">
              <span className="truncate sm:hidden">{current.label}</span>
              <span className="max-sm:hidden">{tabs.length}</span>
              <ChevronDown className="size-3.5" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="max-h-[65vh] w-[min(24rem,90vw)]">
            <DropdownMenuLabel>Open documents</DropdownMenuLabel>
            {tabs.map(tab => (
              <DropdownMenuItem key={openItemKey(tab.item)} onSelect={() => onActivate(tab.item)} className="gap-2 py-2 text-xs">
                <span className="w-12 shrink-0 text-muted-foreground">{tab.kindLabel}</span>
                <span className="min-w-0 flex-1 break-words">{tab.title}</span>
                {sameOpen(tab.item, active) && <Check aria-label="Current" />}
              </DropdownMenuItem>
            ))}
            {tabs.length > 1 && (
              <DropdownMenuItem className="border-t text-xs sm:hidden" onSelect={() => onClose(current.item)}>
                <X />Close {current.label}
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </>
  )
}
