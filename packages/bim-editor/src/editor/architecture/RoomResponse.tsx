'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type ReactNode } from 'react'
import { payloadDigest } from '@permitzip/bim-kernel'
import {
  earlyTrace, MAX_WAVE_BYTES, samePositions, octaveDecay, previewImpulse, readMonoWave, roomResponse,
  checkReadingFile, compareDecay, readFieldSummary, reviewReading, type FieldReading,
  type MonoWave, type ResponsePreview,
} from '@permitzip/bim-pack-architecture'
import { Alert, AlertDescription, Button, Input, Label, NativeSelect } from '@permitzip/bim-ui'
import { ListeningMap, type SeatMapProps } from './ListeningMap'
import { listeningLoop, renderListeningClip, testSound } from './response-audio'

type Trace = ReturnType<typeof earlyTrace>
type Capture = { summary: FieldReading; checked: boolean; wave?: MonoWave }

function Unproven({ children }: { children: ReactNode }) {
  return <Alert><AlertDescription>Not proven · {children}</AlertDescription></Alert>
}

// Validate the compact UTF-8 payload that will be downloaded, including reopened records.
function captureSummary(json: string) {
  const summary = readFieldSummary(json)
  const compact = JSON.stringify(summary)
  if (compact !== json) readFieldSummary(compact)
  return summary
}

function Timeline({ trace, response, frames }: { trace: Trace; response: ResponsePreview; frames: number }) {
  const peak = Math.max(...trace.peaks.map((x) => x ?? 0))
  // The checked WAV has already been trimmed to the direct sample. Its last bin can be partial.
  const ms = Math.min(50, 1000 * frames / trace.rateHz)
  return <>
    <svg viewBox="0 0 400 76" className="w-full border-b" role="img" aria-label="Impulse peaks and modeled arrival markers">
      {trace.peaks.map((x, i) => x !== null && <path key={i} className="stroke-info-500" strokeWidth={2} d={`M${2 * i + 1},76 v-${70 * x / peak}`} />)}
      {response.arrivals.map((r) => r.delayMs < ms && <path key={r.panelId} className="stroke-warning-500" strokeWidth={2} strokeDasharray="5 4" d={`M${8 * r.delayMs},0v76`} />)}
    </svg>
    <div className="flex justify-between text-muted-foreground"><span>Direct · 0 ms</span><span>50 ms</span></div>
    <p>Blue · relative peaks through {Number(ms.toFixed(3))} ms. Gold · modeled returns. Coincident peaks cannot identify a surface.</p>
  </>
}

const simulate = (p: ResponsePreview) => {
  const samples = previewImpulse(p, 24000)
  return samples && { samples, rateHz: 24000 }
}
const message = (e: unknown) => e instanceof Error ? e.message : 'Unable to read or play this file.'

type Player = NonNullable<Awaited<ReturnType<typeof listeningLoop>>>

export function RoomResponse({ result, revision, active, seatMap, onSessionChange }: {
  seatMap: SeatMapProps | null
  active: boolean
  result: ReturnType<typeof roomResponse>
  revision: number
  onSessionChange: (hasData: boolean) => void
}) {
  const [dry, setDry] = useState(testSound)
  const [voice, setVoice] = useState('')
  const [pinned, pin] = useState<{ pair: ResponsePreview; map?: SeatMapProps['map'] }>()
  const [loop, setLoop] = useState<{ flip: boolean; blind: boolean; index: 0 | 1; playedBoth: boolean; player: Player }>()
  const [vote, setVote] = useState('')
  const [capture, setCapture] = useState<Capture>()
  const [pinnedDecay, setPinnedDecay] = useState<FieldReading>()
  const [controls, setControls] = useState('')
  const [panel, setPanel] = useState('')
  const [arrival, setArrival] = useState('')
  const [source, setSource] = useState('')
  const [air, setAir] = useState('')
  const [notes, setNotes] = useState('')
  const [direct, setDirect] = useState('')
  const [error, setError] = useState('')
  const [playing, setPlaying] = useState('')
  const [reading, setReading] = useState(false)
  const engine = useRef<AudioContext | null>(null)
  const ticket = useRef(0)
  const setup = result.status === 'Simulation' ? result.setup : ''
  const current = useMemo(() => result.status === 'Simulation' && simulate(result), [result])
  const baseline = useMemo(() => {
    if (result.status !== 'Simulation' || !pinned) return
    if (samePositions(pinned.pair, result)) return pinned.pair
    const { speakerId: a, listenerId: b } = result.positions
    const find = (map?: SeatMapProps['map']) => map?.status === 'Listening map'
      ? map.pairs.find((p) => (p.from === a && p.to === b) || (p.from === b && p.to === a))?.response : undefined
    const src = find(pinned.map), dst = find(seatMap?.map)
    if (src?.status === 'Simulation' && dst?.status === 'Simulation' && samePositions(src, dst)) return src
    return undefined
  }, [pinned, result, seatMap?.map])
  const previous = useMemo(() => baseline && simulate(baseline), [baseline])
  const sameImpulse = useMemo(() => !!(previous && current
    && previous.rateHz === current.rateHz
    && previous.samples.length === current.samples.length
    && previous.samples.every((value, i) => value === current.samples[i])), [previous, current])
  const stop = useCallback(() => {
    const previous = engine.current
    engine.current = null
    if (previous) void previous.close()
    setPlaying('')
    setLoop(undefined)
    setVote('')
  }, [])
  const endSession = useCallback(() => {
    ++ticket.current
    stop()
  }, [stop])
  useEffect(() => {
    setError('')
    setReading(false)
    setArrival('')
    setDirect('')
    setPanel('')
    return endSession
  }, [setup, endSession, active])
  const hasSession = !!(capture || pinned || pinnedDecay || voice || reading || controls || panel || arrival || source || air || notes || direct)
  useEffect(() => { onSessionChange(hasSession) }, [hasSession, onSessionChange])
  useEffect(() => {
    if (!loop?.blind || loop.playedBoth) return
    const timer = window.setInterval(() => {
      if (loop.player.playedBoth()) {
        setLoop((trial) => trial === loop ? { ...trial, playedBoth: true } : trial)
      }
    }, 100)
    return () => window.clearInterval(timer)
  }, [loop])
  const summary = capture?.summary
  const importedWave = capture?.wave
  const download = summary && <Button asChild size="sm" variant="outline">
    <a download="room-reading.json" href={'data:application/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(summary))}>Save original summary</a>
  </Button>
  if (result.status === 'Not proven') return <>
    <Unproven>{result.reason}</Unproven>
    {download}
  </>
  const response = result
  const review = summary && reviewReading(response, summary)
  const comparison = pinnedDecay && summary?.decay && compareDecay(pinnedDecay, summary)
  async function startLoop(blind: boolean) {
    if (!previous || !current) return
    stop()
    setError('')
    let context: AudioContext | undefined
    try {
      context = new AudioContext()
      engine.current = context
      setPlaying('preparing loop')
      const flip = blind && Math.random() < 0.5
      await context.resume()
      if (engine.current !== context) return
      const player = await listeningLoop(context, dry, previous, current, flip ? 1 : 0)
      if (!player || engine.current !== context) return
      setLoop({ player, flip, blind, index: 0, playedBoth: false })
      setPlaying(blind ? 'X' : 'A')
    } catch (e) { if (!context || engine.current === context) { stop(); setError(message(e)) } }
  }

  async function play(wave: MonoWave, label: string) {
    stop()
    setError('')
    let context: AudioContext | undefined
    try {
      context = new AudioContext()
      engine.current = context
      setPlaying(label)
      await context.resume()
      const buffer = await renderListeningClip(dry, wave)
      if (engine.current !== context) return
      const node = context.createBufferSource()
      node.buffer = buffer
      node.connect(context.destination)
      node.onended = () => { if (engine.current === context) stop() }
      node.start()
    } catch (e) { if (!context || engine.current === context) { stop(); setError(message(e)) } }
  }

  async function load(e: ChangeEvent<HTMLInputElement>, purpose: 'dry' | 'import' | 'summary' | 'check') {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    stop()
    setError('')
    const request = ++ticket.current
    setReading(true)
    try {
      const csv = purpose === 'check' ? !!summary?.decay : purpose === 'import' && /\.csv$/i.test(file.name)
      if (purpose === 'summary' && file.size > 65536) throw new Error('Choose a summary up to 64 KiB.')
      if (file.size > (csv ? 4096 : MAX_WAVE_BYTES)) throw new Error('Maximum size is 4 KiB for CSV or 16 MiB for WAV.')
      const buffer = await file.arrayBuffer()
      if (ticket.current !== request) return
      if (purpose === 'summary') {
        const reopened = captureSummary(new TextDecoder('utf-8', { fatal: true }).decode(buffer))
        setCapture({ summary: reopened, checked: false })
        return
      }
      if (purpose === 'check') {
        if (!summary) return
        const wave = checkReadingFile(summary, buffer)
        setCapture({ summary, checked: true, wave })
        return
      }
      if (purpose === 'dry') {
        setDry(readMonoWave(buffer))
        setVoice(file.name)
        return
      }
      const record = { version: 1, simulation: response, revision, source, air, notes, controls: controls.trim() || undefined, status: 'Unverified operator association', fileDigest: payloadDigest(new Uint8Array(buffer)) }
      if (csv) {
        const decay = octaveDecay(new TextDecoder().decode(buffer))
        setCapture({ summary: captureSummary(JSON.stringify({ ...record, decay })), checked: true })
      } else {
        const wave = readMonoWave(buffer)
        if (!/^\d+$/.test(direct)) throw new Error('Enter the direct sample from your analyzer first. The peak may come later.')
        const trace = earlyTrace(wave.samples, wave.rateHz, Number(direct))
        if ((panel || arrival) && (!panel || !/^\d+$/.test(arrival) || !wave.samples[Number(arrival)])) {
          throw new Error('Choose both a candidate and a nonzero return sample, or leave both blank.')
        }
        const mark = panel ? { panelId: panel, returnSample: Number(arrival), sampleCount: wave.samples.length } : undefined
        const saved = captureSummary(JSON.stringify({ ...record, trace, mark }))
        setCapture({ summary: saved, checked: true, wave: { ...wave, samples: wave.samples.subarray(trace.directSample) } })
      }
      setDirect('')
      setArrival('')
      setPanel('')
      setNotes('')
    } catch (e) { if (ticket.current === request) setError(message(e) + ' Previous files unchanged.') }
    finally { if (ticket.current === request) setReading(false) }
  }

  return <div hidden={!active} className="space-y-2 border-y py-2" data-testid="room-response">
    {pinned?.map && seatMap && <ListeningMap {...seatMap} baseline={pinned.map} speaker={response.positions.speakerId} listener={response.positions.listenerId} />}
    <strong>Simulation · selected panel returns</strong>
    <p className="text-muted-foreground">Only the selected panels reflect. The floor, ceiling, table and untreated walls are not included, and in a real room they can arrive first.</p>
    <p>Direct at {response.directMs.toFixed(2)} ms · assumed {response.speedMps} m/s</p>
    {response.arrivals.map((a) => <div key={a.panelId}>
      <div className="flex justify-between font-medium"><span>{a.mark || a.panelId} · {a.basis}</span><span>+{a.delayMs.toFixed(2)} ms</span></div>
      {a.gains && <div className="grid grid-cols-6 gap-1 text-center tabular-nums" aria-label="Pressure relative to direct">
        {a.gains.map((g, i) => <div key={i}><div className="text-muted-foreground">{response.bandsHz[i]}</div>{g?.toFixed(2) ?? '—'}</div>)}
      </div>}
    </div>)}
    <p className="text-muted-foreground">{response.arrivals.length ? 'Top row in Hz. Below, 1.00 equals direct pressure. Assumes mirror reflections with no late tail.' : 'Direct only. No selected panel returned a path.'}</p>
    {!current && <Unproven>check bands and timing. Preview needs all six coefficients in 0–1 and returns inside 100 ms.</Unproven>}
    <div className="flex flex-wrap gap-1">
      <Button size="sm" disabled={!current || reading} onClick={() => { if (current) void play(current, 'current') }}>Play current</Button>
      {previous && <Button size="sm" variant="outline" disabled={reading} onClick={() => void play(previous, 'A')}>Play A</Button>}
      <Button size="sm" variant="outline" disabled={!current || reading} onClick={() => { stop(); pin({ pair: response, map: seatMap?.map }) }}>{pinned ? 'Replace A' : 'Pin A'}</Button>
      {playing && <Button size="sm" variant="outline" onClick={stop}>Stop</Button>}
    </div>
    {current && previous && !loop && <div className="flex gap-1">
      <Button size="sm" disabled={reading} onClick={() => void startLoop(false)}>Loop A/B</Button>
      <Button size="sm" variant="outline" disabled={reading} onClick={() => void startLoop(true)}>Blind X/Y</Button>
    </div>}
    {loop && <>
      <div className="flex gap-1">{(loop.blind ? ['X', 'Y'] : ['A', 'B']).map((label, i) =>
        <Button size="sm" key={label} aria-pressed={loop.index === i} variant={loop.index === i ? 'default' : 'outline'} onClick={() => {
          const index = i === 0 ? 0 : 1
          loop.player.switchTo(loop.flip ? (index ? 0 : 1) : index)
          setLoop({ ...loop, index })
          setPlaying(label)
        }}>{label}</Button>)}</div>
      {loop.blind && !vote && <>
        <p>Which would you rather listen to? Let both play past any silence before revealing.</p>
        <div className="flex flex-wrap gap-1">{['Prefer X', 'Prefer Y', 'No difference'].map((v) =>
          <Button key={v} size="sm" disabled={!loop.playedBoth} variant="outline" onClick={() => setVote(v)}>{v}</Button>)}</div>
      </>}
      {vote && <p role="status">{vote} · X = {loop.flip ? 'current' : 'A'}, Y = {loop.flip ? 'A' : 'current'}. Personal preference only.</p>}
      {(!loop.blind || vote) && previous && current && <p>{sameImpulse
        ? 'A and B use identical simulated impulses for this seat pair.'
        : 'The simulated impulses differ for this seat pair. You may hear little or no change.'}</p>}
    </>}
    <p role="status" className="break-words">{playing ? 'Playing ' + playing : voice || 'Built-in test bursts'} · {pinned ? previous ? baseline?.setup === setup ? 'A pinned. Exchange panels below.' : 'A is pinned. B is current.' : 'No matching preview for A.' : 'Pin A before exchanging panels.'}</p>
    <Label className="flex flex-col items-stretch gap-1 text-xs">Optional dry voice · mono WAV
      <Input type="file" accept=".wav" className="h-7 text-xs" disabled={reading} onChange={(e) => void load(e, 'dry')} />
    </Label>
    <details className="space-y-2">
      <summary className="cursor-pointer font-medium">Import a room reading</summary>
      <p>Local session only. Load one reading per setup. Save its summary before replacing it or closing.</p>
      <Label className="flex flex-col items-stretch gap-1 text-xs">Reopen summary · JSON
        <Input type="file" accept=".json" className="h-7 text-xs" disabled={reading} onChange={(e) => void load(e, 'summary')} />
      </Label>
      <div className="grid grid-cols-2 gap-1">
        <NativeSelect aria-label="Test source" value={source} onChange={(e) => setSource(e.target.value)}>
          <option value="">Test source</option>{['Dodecahedron', 'Other', 'Synthetic'].map((s) => <option key={s}>{s}</option>)}
        </NativeSelect>
        <NativeSelect aria-label="Ventilation" value={air} onChange={(e) => setAir(e.target.value)}>
          <option value="">Ventilation</option>{['Air on', 'Air off', 'Unknown'].map((s) => <option key={s}>{s}</option>)}
        </NativeSelect>
      </div>
      <Input aria-label="Acquisition controls" placeholder="Control ID for matched decay runs" maxLength={120} value={controls} onChange={(e) => setControls(e.target.value)} />
      <p>Use the same control ID only for matching mic, gain, method, occupancy and air setting.</p>
      <Input aria-label="Setup notes" placeholder="Run, mic, gain and air setting" value={notes} maxLength={240} onChange={(e) => setNotes(e.target.value)} />
      <Label className="flex flex-col items-stretch gap-1 text-xs">WAV direct sample · count from 0
        <Input inputMode="numeric" placeholder="From analyzer, not peak" value={direct} onChange={(e) => setDirect(e.target.value)} />
      </Label>
      <div className="grid grid-cols-2 gap-1">
        <NativeSelect aria-label="Candidate return" value={panel} onChange={(e) => setPanel(e.target.value)}>
          <option value="">No marker</option>
          {response.arrivals.filter((a) => a.delayMs < 50).map((a) => <option key={a.panelId} value={a.panelId}>{a.mark || a.panelId}</option>)}
        </NativeSelect>
        <Input aria-label="Return sample" placeholder="Return index" inputMode="numeric" value={arrival} onChange={(e) => setArrival(e.target.value)} />
      </div>
      <p>Optional · mark a return in the first 50 ms. Both indices count from the start of the WAV.</p>
      <Label className="flex flex-col items-stretch gap-1 text-xs">Mono impulse WAV or octave CSV
        <Input type="file" accept=".wav,.csv" className="h-7 text-xs" disabled={reading || !source || !air} onChange={(e) => void load(e, 'import')} />
      </Label>
      <p>Use a deconvolved impulse. CSV header <code>band_hz,edt_s,t20_s,t30_s</code>. Blank cells mean unknown.</p>
      {summary && <>
        <strong>{summary.source} · {summary.air} · rev {summary.revision}</strong>
        {summary.notes && <p className="break-words">{summary.notes}</p>}
        {summary.controls && <p>Control ID · {summary.controls}</p>}
        {capture?.checked ? <p>Original file loaded</p> : <Label className="flex flex-col items-stretch gap-1 text-xs">Summary only · check original {summary.trace ? 'WAV' : 'CSV'}
          <Input type="file" accept={summary.trace ? '.wav' : '.csv'} className="h-7 text-xs" disabled={reading} onChange={(e) => void load(e, 'check')} />
        </Label>}
        {review && review.status !== 'Not proven' ? <>
          <p>Operator association · unverified. Calibrated level and isolation unknown.</p>
          {summary.air === 'Unknown' && <Unproven>ventilation setting missing.</Unproven>}
          {review.status === 'Timing only' && capture?.checked && <div className="space-y-1 rounded-md border p-2 tabular-nums" data-testid="return-residual">
            <strong>{response.arrivals.find((a) => a.panelId === review.panelId)?.mark || review.panelId} · timing only</strong>
            <p>Marked +{review.markedMs.toFixed(3)} ms · model +{review.predictedMs.toFixed(3)} ms</p>
            <p>Difference {review.differenceMs >= 0 ? '+' : ''}{review.differenceMs.toFixed(3)} ms · {review.sampleMs.toFixed(3)} ms per sample</p>
            {review.shared && <p>Multiple predicted arrivals within one sample.</p>}
            <p>The mark does not identify a surface.</p>
          </div>}
          {summary.trace && importedWave && <>
            <Timeline trace={summary.trace} response={response} frames={importedWave.samples.length} />
            <Button size="sm" variant="outline" disabled={reading} onClick={() => void play(importedWave, 'imported impulse')}>Play through import</Button>
          </>}
          {summary.decay && <table className="w-full text-right tabular-nums">
            <caption>Imported decay · seconds</caption>
            <thead><tr><th>Hz</th><th>EDT</th><th>T20</th><th>T30</th></tr></thead>
            <tbody>{summary.decay.map((r) => <tr key={r.bandHz}><td>{r.bandHz}</td><td>{r.edtSeconds ?? '—'}</td><td>{r.t20Seconds ?? '—'}</td><td>{r.t30Seconds ?? '—'}</td></tr>)}</tbody>
          </table>}
          {summary.decay && capture?.checked && <>
            <Button size="sm" variant="outline" onClick={() => setPinnedDecay(summary)}>{pinnedDecay ? 'Replace decay A' : 'Pin decay A'}</Button>
            {comparison?.status === 'Not proven' && <Unproven>{comparison.reason}</Unproven>}
            {comparison?.status === 'Reported B minus A' && <table className="w-full text-right tabular-nums">
              <caption>Reported B minus A · seconds</caption>
              <thead><tr><th>Hz</th><th>EDT</th><th>T20</th><th>T30</th></tr></thead>
              <tbody>{comparison.changes.map((r) => <tr key={r.bandHz}><td>{r.bandHz}</td>
                {[r.edtSeconds, r.t20Seconds, r.t30Seconds].map((v, i) => <td key={i}>{v?.toFixed(3) ?? '—'}</td>)}
              </tr>)}</tbody>
            </table>}
          </>}
        </> : <Unproven>{review?.reason}</Unproven>}
        {download}
      </>}
    </details>
    {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
  </div>
}
