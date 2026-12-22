import type { ModelState } from '@permitzip/bim-kernel'
import type { SyncClient } from '@permitzip/bim-sync'
import { confirmedExportSource } from '../export-3d/saved-export-source'

type Source = Pick<SyncClient, 'scheduleReady' | 'currentInterest' | 'confirmedModel' | 'pendingCount'>

/** No proof from an optimistic, area-only, disconnected or switched snapshot. */
export function savedSliderSource(view: ModelState | null, channel: Source | null, saved: boolean): ModelState | null {
  if (!saved || !view || !channel || channel.pendingCount() !== 0) return null
  const confirmed = confirmedExportSource(channel, view.modelId, view.modelId)
  return confirmed && confirmed.revision === view.revision && confirmed.elements === view.elements &&
    confirmed.connections === view.connections && confirmed.settings === view.settings ? confirmed : null
}
