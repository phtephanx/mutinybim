import type { OpenItem } from './types'

/**
 * Persist the user's last-open view or sheet per project / model in
 * `localStorage` so reopening or refreshing the Building Model lands right
 * back where they were working.
 */

const STORAGE_PREFIX = 'mutinybim:last-open-view:v1:'

export interface LastOpenScope {
  readonly projectId: string
  readonly modelId?: string | null
  readonly userId?: string
}

export function lastOpenStorageKey(scope: LastOpenScope): string {
  const proj = scope.projectId.trim() || 'default'
  const model = scope.modelId?.trim() || 'default'
  const user = scope.userId?.trim() || 'default'
  return `${STORAGE_PREFIX}${proj}:${model}:${user}`
}

const HUB_SECTIONS = new Set(['storybook', 'schedule', 'pricing', 'coordination', 'change-orders', 'governance', 'versions', 'pull-requests'])

function isOpenItem(value: unknown): value is OpenItem {
  if (typeof value !== 'object' || value === null || !('kind' in value)) return false
  const rec = value as Record<string, unknown>
  if (rec.kind === 'model') return rec.mode === '3d' || rec.mode === 'plan'
  if (rec.kind === 'view' || rec.kind === 'sheet') return typeof rec.id === 'string' && rec.id.trim().length > 0 && rec.id.length <= 200
  if (rec.kind === 'hub') return typeof rec.section === 'string' && HUB_SECTIONS.has(rec.section)
  return false
}

export function readLastOpenItem(scope: LastOpenScope): OpenItem | null {
  try {
    const raw = localStorage.getItem(lastOpenStorageKey(scope))
    if (!raw) return null
    const parsed: unknown = JSON.parse(raw)
    return isOpenItem(parsed) ? parsed : null
  } catch {
    return null
  }
}

export function writeLastOpenItem(scope: LastOpenScope, item: OpenItem): void {
  if (!isOpenItem(item)) return
  try {
    localStorage.setItem(lastOpenStorageKey(scope), JSON.stringify(item))
  } catch {
    // Private browsing or quota errors: degrade cleanly without throwing.
  }
}

export function clearLastOpenItem(scope: LastOpenScope): void {
  try {
    localStorage.removeItem(lastOpenStorageKey(scope))
  } catch {
    // Ignore storage unavailability.
  }
}

/** Open sheets and views for this project, kept beside the last-open item. At most a screenful. */
const TABS_PREFIX = 'mutinybim:open-tabs:v1:'
const MAX_OPEN_TABS = 24

export function openTabsStorageKey(scope: LastOpenScope): string {
  const proj = scope.projectId.trim() || 'default'
  const model = scope.modelId?.trim() || 'default'
  const user = scope.userId?.trim() || 'default'
  return `${TABS_PREFIX}${proj}:${model}:${user}`
}

function isOpenItemList(value: unknown): value is OpenItem[] {
  return Array.isArray(value) && value.length > 0 && value.length <= MAX_OPEN_TABS && value.every(isOpenItem)
}

export function readOpenTabs(scope: LastOpenScope): OpenItem[] | null {
  try {
    const raw = localStorage.getItem(openTabsStorageKey(scope))
    if (!raw) return null
    const parsed: unknown = JSON.parse(raw)
    return isOpenItemList(parsed) ? parsed : null
  } catch {
    return null
  }
}

export function writeOpenTabs(scope: LastOpenScope, tabs: readonly OpenItem[]): void {
  const clean = tabs.filter(isOpenItem).slice(-MAX_OPEN_TABS)
  if (clean.length === 0) return
  try {
    localStorage.setItem(openTabsStorageKey(scope), JSON.stringify(clean))
  } catch {
    // Private browsing or quota errors: degrade cleanly without throwing.
  }
}
