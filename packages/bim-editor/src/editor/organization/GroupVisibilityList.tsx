'use client'

import Contrast from 'lucide-react/icons/contrast'
import Eye from 'lucide-react/icons/eye'
import EyeOff from 'lucide-react/icons/eye-off'
import Lock from 'lucide-react/icons/lock'
import { GROUP_VISIBILITIES, organizationOf, type GroupVisibility, type ModelState } from '@permitzip/bim-kernel'
import { Field, FieldContent, FieldDescription, FieldLabel } from '../../ui/field'
import { ToggleGroup, ToggleGroupItem } from '../../ui/toggle-group'
import { Tooltip, TooltipContent, TooltipHint, TooltipTrigger } from '../../ui/tooltip'
import { GROUP_VISIBILITY_LABEL } from './labels'

const ICON = { show: Eye, halftone: Contrast, hide: EyeOff } as const

interface Props {
  readonly model: ModelState
  /** Per group: what the open view (or the free 3D model) uses. */
  readonly visibility: (groupId: string) => GroupVisibility
  /** Null when saved; otherwise the plain reason it wasn't. */
  readonly onChange: (groupId: string, visibility: GroupVisibility) => string | null
  /** Why the toggles are read-only (a saved view you can't edit), or null. */
  readonly blockedReason: string | null
  /** "this view" or "the 3D model". */
  readonly scope: string
}

/** The model's groups with show / halftone / hide for what is open. */
export function GroupVisibilityList({ model, visibility, onChange, blockedReason, scope }: Props) {
  const org = organizationOf(model)
  return (
    <div className="@container flex min-w-0 flex-col gap-1" data-testid="group-visibility">
      {org.groups.map((g) => {
        const value = visibility(g.id)
        return (
          <Field key={g.id} orientation="horizontal" className="min-w-0 flex-col justify-between gap-1 @[220px]:flex-row" data-testid={`group-visibility-${g.id}`}>
            <FieldContent className="min-w-0 self-stretch justify-center">
              <FieldLabel className="w-full min-w-0 text-xs font-normal">
                <span aria-hidden className="size-2.5 shrink-0 rounded-full border" style={{ backgroundColor: g.entry.color }} />
                <TooltipHint text={g.entry.name}><span className="truncate">{g.entry.name}</span></TooltipHint>
                {g.entry.locked && (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Lock className="size-3 shrink-0 text-muted-foreground" aria-label="Locked" />
                    </TooltipTrigger>
                    <TooltipContent>Locked: its elements can&apos;t be changed until someone unlocks it</TooltipContent>
                  </Tooltip>
                )}
              </FieldLabel>
            </FieldContent>
            <ToggleGroup
              type="single"
              size="sm"
              className="shrink-0 gap-0.5"
              value={value}
              disabled={blockedReason !== null}
              aria-label={`How ${g.entry.name} shows in ${scope}`}
              onValueChange={(v) => {
                const next = GROUP_VISIBILITIES.find((x) => x === v)
                if (next && next !== value) onChange(g.id, next)
              }}
            >
              {GROUP_VISIBILITIES.map((v) => {
                const Icon = ICON[v]
                return (
                  <Tooltip key={v}>
                    <TooltipTrigger asChild>
                      <ToggleGroupItem
                        value={v}
                        data-selected={value === v}
                        className="size-7 min-w-7 px-1 text-muted-foreground data-[selected=true]:bg-(--mutiny-accent-subtle) data-[selected=true]:text-(--mutiny-text) data-[selected=true]:shadow-[inset_0_0_0_1px_var(--mutiny-selection)]"
                        aria-label={`${GROUP_VISIBILITY_LABEL[v]} ${g.entry.name}`}
                        data-testid={`group-${g.id}-${v}`}
                      >
                        <Icon />
                      </ToggleGroupItem>
                    </TooltipTrigger>
                    <TooltipContent>{blockedReason ?? `${GROUP_VISIBILITY_LABEL[v]} ${g.entry.name} in ${scope}`}</TooltipContent>
                  </Tooltip>
                )
              })}
            </ToggleGroup>
          </Field>
        )
      })}
      {blockedReason && <FieldDescription>{blockedReason}</FieldDescription>}
    </div>
  )
}
