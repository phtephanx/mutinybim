'use client'

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import PanelsTopLeft from 'lucide-react/icons/panels-top-left'
import Fullscreen from 'lucide-react/icons/fullscreen'
import { ScrollStrip } from '@permitzip/bim-ui'
import { Button } from '../../ui/button'
import { TooltipHint } from '../../ui/tooltip'

interface Workspace {
  focused: boolean
  browser: HTMLDivElement | null
  setBrowser: (node: HTMLDivElement | null) => void
  inspector: HTMLDivElement | null
  setInspector: (node: HTMLDivElement | null) => void
  settings: boolean
  toggleSettings: () => void
  toggle: () => void
  tools: HTMLDivElement | null
  dock: (node: HTMLDivElement | null) => void
}

const Context = createContext<Workspace | null>(null)
export const useWorkspace = () => useContext(Context)

/** Focus is temporary. Keep the real rail preferences, selected tool and open tabs intact. */
export function WorkspaceProvider({ children, enabled = true }: { children: ReactNode; enabled?: boolean }) {
  const [browser, setBrowser] = useState<HTMLDivElement | null>(null)
  const [inspector, setInspector] = useState<HTMLDivElement | null>(null)
  const [settings, setSettings] = useState(false)
  const toggleSettings = useCallback(() => setSettings(was => !was), [])
  const [focused, setFocused] = useState(false)
  const [tools, dock] = useState<HTMLDivElement | null>(null)
  const toggle = useCallback(() => setFocused(was => !was), [])
  useEffect(() => {
    if (!enabled) return
    function onKey(event: KeyboardEvent) {
      if (event.defaultPrevented || event.key !== 'F9' || event.repeat || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
      if (event.target instanceof HTMLElement && (event.target.isContentEditable || event.target.closest('input, textarea, select, [role=dialog], [contenteditable=true]'))) return
      event.preventDefault()
      toggle()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [toggle, enabled])
  const value = useMemo(() => ({ focused, toggle, tools, dock, settings, toggleSettings, inspector, setInspector, browser, setBrowser }), [focused, toggle, tools, settings, toggleSettings, inspector, browser])
  return <Context.Provider value={enabled ? value : null}>{children}</Context.Provider>
}

export function WorkspaceBand({ children, settings }: { children: ReactNode; settings?: boolean }) {
  const workspace = useWorkspace()
  return <div className={workspace && (workspace.focused || (settings && !workspace.settings)) ? 'hidden' : 'contents'}>{children}</div>
}

export function FocusButton() {
  const workspace = useWorkspace()
  if (!workspace) return null
  const label = workspace.focused ? 'Exit focus' : 'Focus'
  const Icon = workspace.focused ? PanelsTopLeft : Fullscreen
  return (
    <TooltipHint text={workspace.focused ? 'Restore panels and tools (F9)' : 'Focus on the drawing (F9)'}>
      <Button variant="ghost" size="sm" className="gap-1.5 px-2 text-xs" aria-label={label} aria-keyshortcuts="F9" aria-pressed={workspace.focused} onClick={workspace.toggle}>
        <Icon className="size-4" />
        <span className={workspace.focused ? '' : 'hidden xl:inline'}>{label}</span>
      </Button>
    </TooltipHint>
  )
}

/** Use the free end of the command row. Without a ribbon, keep the local controls. */
export function DrawingTools({ children }: { children: ReactNode }) {
  const target = useWorkspace()?.tools
  const controls = <ScrollStrip label="drawing controls" rowClassName="justify-end gap-2 px-1 py-1">{children}</ScrollStrip>
  return target ? createPortal(controls, target) : <div className="flex shrink-0 border-b bg-background">{controls}</div>
}
