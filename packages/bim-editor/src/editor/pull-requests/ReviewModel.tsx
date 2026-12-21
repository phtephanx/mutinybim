import { useEffect, useRef, useState } from 'react'
import type { ModelState } from '@permitzip/bim-kernel'
import type { ModelViewer3D } from '@permitzip/bim-viewer-3d'
import { Button } from '../../ui/button'
import { snapshotSolids } from '../branches/diff-solids'

/** A read-only canvas owned by the review. Never replace the editor session's model. */
export function ReviewModel({ before, after, ids, focus }: {
  before: ModelState; after: ModelState; ids: readonly string[]; focus?: string
}) {
  const container = useRef<HTMLDivElement>(null)
  const [viewer, setViewer] = useState<ModelViewer3D>()
  const [side, setSide] = useState<'both' | 'before' | 'after'>('both')
  const [message, setMessage] = useState('Loading 3D…')
  useEffect(() => {
    let disposed = false
    let instance: ModelViewer3D | undefined
    void import('@permitzip/bim-viewer-3d').then(({ ModelViewer3D }) => {
      if (disposed || !container.current) return
      instance = new ModelViewer3D(container.current, { workerUrl: '/api/building-model/fragments-worker' })
      setViewer(instance)
    }).catch(() => { if (!disposed) setMessage('Unable to start 3D. Sheet comparisons are still available.') })
    return () => { disposed = true; instance?.dispose() }
  }, [])
  useEffect(() => {
    if (!viewer) return
    viewer.setAuthored(side === 'before' ? before : after)
    const solids = snapshotSolids(before, after, focus ? [focus] : ids)
    viewer.setRedlineComparison(solids)
    viewer.setRedlineComparisonSide(side)
    let active = true
    const frame = async () => {
      const proposed = solids.after.map(s => s.elementId)
      if (await viewer.frameRedlineComparison(proposed) || !active) return
      if (!await viewer.frameElements(focus ? [focus] : ids, false) && active) await viewer.frame(undefined, false)
    }
    setMessage(!solids.geometricCount ? 'No 3D geometry for this selection.' :
      solids.geometricCount < (focus ? 1 : ids.length) ? 'Showing selected geometry. Choose a record to inspect it.' : '')
    void frame().catch(() => { if (active) setMessage('Could not frame this selection.') })
    return () => { active = false }
  }, [viewer, before, after, side, ids, focus])
  return <div className="absolute inset-0 flex flex-col">
    <div className="flex flex-wrap items-center gap-2 border-b p-2 text-xs">
      {(['both', 'before', 'after'] as const).map(key =>
        <Button key={key} size="xs" variant={side === key ? 'secondary' : 'outline'} aria-pressed={side === key}
          onClick={() => setSide(key)}>{key === 'both' ? 'Overlay' : key === 'before' ? 'Before' : 'After'}</Button>)}
      {message && <span role="status">{message}</span>}
    </div>
    <div ref={container} className="relative min-h-0 flex-1 overflow-hidden" />
  </div>
}
