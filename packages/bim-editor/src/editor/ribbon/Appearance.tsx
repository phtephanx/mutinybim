'use client'

import { STUDIO_PRESETS, ThemeToggle, useStudioAppearance, type StudioPreset } from '@permitzip/bim-ui'
import Check from 'lucide-react/icons/check'
import Palette from 'lucide-react/icons/palette'
import { Button } from '../../ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '../../ui/popover'

export function Appearance() {
  const studio = useStudioAppearance()
  if (!studio?.allowPaletteSwitch) return null
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" title="Appearance" aria-label="Appearance"><Palette /></Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-60 p-3">
        <div className="mb-2 flex items-center justify-between border-b pb-3">
          <span className="text-sm font-semibold">Theme</span>
          <ThemeToggle />
        </div>
        <div className="px-2 py-1 text-xs text-muted-foreground">Workspace palette</div>
        {(Object.keys(STUDIO_PRESETS) as StudioPreset[]).map(id => (
          <Button key={id} variant="ghost" className="w-full justify-start gap-2" aria-pressed={id === studio.preset} onClick={() => studio.choose(id)}>
            <svg viewBox="0 0 16 16" className="size-4" aria-hidden><circle cx="8" cy="8" r="7" fill={STUDIO_PRESETS[id][studio.resolved]} /></svg>
            {STUDIO_PRESETS[id].label}
            {id === studio.preset && <Check className="ml-auto" />}
          </Button>
        ))}
        <p className="mt-2 border-t px-2 pt-2 text-xs text-muted-foreground">Palette applies to this window.</p>
      </PopoverContent>
    </Popover>
  )
}
