import { CircleAlert, RotateCw } from 'lucide-react'
import type { ReactNode } from 'react'
import { Alert, AlertDescription, AlertTitle } from '../../ui/alert'
import { Button } from '../../ui/button'
import { Spinner } from '../../ui/spinner'
import { libraryItemName, type UnsavedLibraryItem } from './added-library-items'

export interface UnsavedLibraryAlertProps {
  readonly items: ReadonlyMap<string, UnsavedLibraryItem>
  readonly saving: ReadonlyMap<string, unknown>
  readonly onRetry: (item: UnsavedLibraryItem) => void
  readonly onRemove: (key: string) => void
}

/** Says which materials and 3D assets the library server doesn't have. */
export function UnsavedLibraryAlert({ items, saving, onRetry, onRemove }: UnsavedLibraryAlertProps): ReactNode {
  if (items.size === 0) return null
  const available = [...items.values()].filter((item) => !item.forbidden).length
  return (
    <Alert variant="destructive" data-testid="asset-library-unsaved" className="shrink-0">
      <CircleAlert />
      <AlertTitle>Not saved to the library</AlertTitle>
      <AlertDescription className="flex flex-col gap-2">
        {available === items.size ? <span>You can use {items.size === 1 ? 'it' : 'them'} here until you reload or close this page.</span> : null}
        <ul className="flex max-h-40 flex-col gap-1.5 overflow-y-auto">
          {[...items].map(([key, item]) => {
            const name = libraryItemName(item)
            const busy = saving.has(key)
            return (
              <li key={key} data-testid={`asset-library-unsaved-${key}`} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <span className="min-w-0 break-words">
                  <strong className="font-medium">{name}:</strong> {item.reason}
                  {available !== items.size && !item.forbidden ? ' You can use it here until you reload or close this page.' : null}
                </span>
                <span className="flex shrink-0 gap-1.5 text-foreground">
                  {item.refused ? null : (
                    <Button type="button" size="xs" variant="outline" disabled={busy} aria-label={busy ? `Saving ${name}` : `Try again for ${name}`} onClick={() => onRetry(item)}>
                      {busy ? <Spinner data-icon="inline-start" /> : <RotateCw data-icon="inline-start" />}
                      {busy ? 'Saving…' : 'Try again'}
                    </Button>
                  )}
                  <Button type="button" size="xs" variant="ghost" disabled={busy} aria-label={`Remove ${name} from this list`} onClick={() => onRemove(key)}>
                    Remove
                  </Button>
                </span>
              </li>
            )
          })}
        </ul>
      </AlertDescription>
    </Alert>
  )
}
