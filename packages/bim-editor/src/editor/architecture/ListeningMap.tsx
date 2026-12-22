import { useMemo } from 'react'
import { Alert, AlertDescription, Button } from '@permitzip/bim-ui'
import { compareListeningMaps, type ListeningMap as MapData } from '@permitzip/bim-pack-architecture'

export type SeatMapProps = {
  seats: { id: string; label: string }[]
  map: MapData
  select: (speaker: string, listener: string) => void
}

export function ListeningMap({ seats, map, select, baseline, speaker, listener }: SeatMapProps & {
  baseline: MapData
  speaker: string
  listener: string
}) {
  const result = useMemo(() => compareListeningMaps(baseline, map), [baseline, map])
  if (result.status === 'Not proven') return <Alert><AlertDescription>Not proven · {result.reason}</AlertDescription></Alert>
  const { directions: counts } = result
  const symbol = { Changed: 'Δ', Same: '=', 'Not proven': '?', 'Seat changed': '↔' }
  return <details className="space-y-1" data-testid="listening-map">
    <summary className="cursor-pointer font-medium">Seat map · {counts.changed} changed / {2 * result.pairs.length}</summary>
    <p>Pick a direction. Row speaks, column listens.</p>
    <table className="w-full table-fixed text-center tabular-nums">
      <thead><tr><th scope="col">→</th>{seats.map((b) => <th scope="col" className="truncate" title={b.label} key={b.id}>{b.label}</th>)}</tr></thead>
      <tbody>{seats.map((a) => <tr key={a.id}>
        <th scope="row" className="truncate" title={a.label}>{a.label}</th>
        {seats.map((b) => {
          if (a.id === b.id) return <td key={b.id}>·</td>
          const pair = result.pairs.find((p) => (p.from === a.id && p.to === b.id) || (p.from === b.id && p.to === a.id))
          const change = pair?.change ?? 'Not proven'
          const selected = speaker === a.id && listener === b.id
          const name = a.label + ' to ' + b.label + ' · ' + change
          return <td key={b.id}>
            <Button size="sm" className="w-full px-0" aria-label={name} title={name} aria-pressed={selected}
              variant={selected ? 'default' : change === 'Changed' ? 'outline' : 'ghost'}
              onClick={() => select(a.id, b.id)}>{symbol[change]}</Button>
          </td>
        })}
      </tr>)}</tbody>
    </table>
    <p>Δ {counts.changed} changed · = {counts.same} same · ? {counts.unknown} Not proven · ↔ {counts.seatChanged} seat changed</p>
    <p className="text-muted-foreground">Compares simulated impulses at 24 kHz. Counts include both directions.</p>
  </details>
}
