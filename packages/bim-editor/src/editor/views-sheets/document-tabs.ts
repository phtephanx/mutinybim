import { sameOpen, type OpenItem } from './types'

/** Stable key for one open sheet, view, hub, or model mode. */
export function openItemKey(item: OpenItem): string {
  if (item.kind === 'model') return `model:${item.mode}`
  if (item.kind === 'hub') return `hub:${item.section}`
  return `${item.kind}:${item.id}`
}

/** A view or sheet still in the model. Model modes and the Project Hub always are. Unknown while the index is still loading. */
export function tabStillThere(
  item: OpenItem,
  index: { readonly views: readonly { readonly id: string }[]; readonly sheets: readonly { readonly id: string }[] } | null,
): boolean {
  if (item.kind === 'model' || item.kind === 'hub' || index === null) return true
  if (item.kind === 'view') return index.views.some((view) => view.id === item.id)
  return index.sheets.some((sheet) => sheet.id === item.id)
}

/** Opening `item` keeps its place when it is already open, and otherwise adds it at the end. */
export function withOpenedTab(tabs: readonly OpenItem[], item: OpenItem): readonly OpenItem[] {
  if (tabs.some((tab) => sameOpen(tab, item))) return tabs
  return [...tabs, item]
}

export interface ClosedTabs {
  readonly tabs: readonly OpenItem[]
  readonly active: OpenItem
  /** False when `item` was missing or was the only tab, so nothing closed. */
  readonly closed: boolean
}

/**
 * Close `item`. The last tab stays. Closing the one on screen shows the tab
 * beside it: the one to the right, or the one to the left when it was last.
 */
export function closeOpenTab(tabs: readonly OpenItem[], item: OpenItem, active: OpenItem): ClosedTabs {
  if (tabs.length <= 1) return { tabs, active, closed: false }
  const index = tabs.findIndex((tab) => sameOpen(tab, item))
  if (index < 0) return { tabs, active, closed: false }
  const next = tabs.filter((_, i) => i !== index)
  if (!sameOpen(active, item)) return { tabs: next, active, closed: true }
  const neighbor = next[Math.min(index, next.length - 1)] ?? active
  return { tabs: next, active: neighbor, closed: true }
}

/** Drop tabs whose view or sheet is gone. Keep `active` on the list, and fall back to it when nothing remains. */
export function retainOpenTabs(tabs: readonly OpenItem[], index: Parameters<typeof tabStillThere>[1], active: OpenItem): readonly OpenItem[] {
  let dropped = false
  const kept: OpenItem[] = []
  for (const item of tabs) {
    if (tabStillThere(item, index)) kept.push(item)
    else dropped = true
  }
  if (kept.length === 0) return [active]
  if (!kept.some((item) => sameOpen(item, active))) return [...kept, active]
  if (!dropped) return tabs
  return kept
}

export function sameTabList(a: readonly OpenItem[], b: readonly OpenItem[]): boolean {
  return a.length === b.length && a.every((item, i) => sameOpen(item, b[i]!))
}

const PLAN_TAB: OpenItem = { kind: 'model', mode: 'plan' }

/**
 * What to put back when the model opens. A plan opening keeps the plan on
 * screen and brings a saved strip back around it. Any other opening returns
 * to the last-open item, or to the last saved tab when that item is gone.
 */
export function restoredTabSession(
  savedTabs: readonly OpenItem[],
  lastOpen: OpenItem | null,
  preferPlan: boolean,
): { readonly tabs: readonly OpenItem[]; readonly active: OpenItem } | null {
  if (preferPlan) {
    if (savedTabs.length === 0) return null
    const tabs = savedTabs.some((item) => sameOpen(item, PLAN_TAB)) ? savedTabs : [...savedTabs, PLAN_TAB]
    return { tabs, active: PLAN_TAB }
  }
  if (savedTabs.length === 0) {
    if (lastOpen === null) return null
    return { tabs: [lastOpen], active: lastOpen }
  }
  const active = lastOpen !== null && savedTabs.some((item) => sameOpen(item, lastOpen)) ? lastOpen : savedTabs[savedTabs.length - 1]!
  return { tabs: savedTabs, active }
}

export interface DocumentTabText {
  readonly kindLabel: string
  readonly label: string
  readonly title: string
}

/** Words on a tab: a short kind, the name that fits the tab, and the full name for a tooltip. */
export function documentTabText(
  item: OpenItem,
  index: {
    readonly views: readonly { readonly id: string; readonly name: string }[]
    readonly sheets: readonly { readonly id: string; readonly number: string; readonly title: string }[]
  } | null,
): DocumentTabText {
  if (item.kind === 'model') {
    const label = item.mode === 'plan' ? 'Top-down plan' : '3D model'
    return { kindLabel: 'Model', label, title: label }
  }
  if (item.kind === 'hub') {
    const HUB_LABELS = {
      storybook: 'Storybook & Decisions',
      schedule: '4D Schedule & Gantt',
      pricing: '5D Pricing & Bids',
      coordination: 'RFIs & Submittals',
      'change-orders': 'Change Orders',
      governance: 'Codes & Sign-off',
      versions: 'Versions & Groups',
      'pull-requests': 'Pull requests',
    } as const
    const label = HUB_LABELS[item.section]
    return { kindLabel: 'Hub', label, title: `Project Hub — ${label}` }
  }
  if (item.kind === 'view') {
    const view = index?.views.find((candidate) => candidate.id === item.id)
    const label = view?.name ?? 'View'
    return { kindLabel: 'View', label, title: label }
  }
  const sheet = index?.sheets.find((candidate) => candidate.id === item.id)
  if (!sheet) return { kindLabel: 'Sheet', label: 'Sheet', title: 'Sheet' }
  const title = `${sheet.number} ${sheet.title}`.trim()
  return { kindLabel: 'Sheet', label: sheet.number, title }
}
