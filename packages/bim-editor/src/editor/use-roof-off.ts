'use client'

import { useEffect, type RefObject } from 'react'
import { toast } from 'sonner'
import type { ModelViewer3D } from '@permitzip/bim-viewer-3d'

type RoofViewer = Pick<ModelViewer3D, 'workBox' | 'authoredBox' | 'setSectionBox' | 'frame'>

/**
 * Lift the roof off: cut just above the new ductwork (or one storey up) around the work area. When
 * that fails it says so and turns the button back off, so pressing it tries again.
 */
export function useRoofOff(session: RefObject<{ readonly viewer: RoofViewer | null } | null>, on: boolean, setOn: (on: boolean) => void) {
  useEffect(() => {
    const viewer = session.current?.viewer
    if (!viewer) return
    if (!on) {
      viewer.setSectionBox(null)
      return
    }
    let live = true
    const lift = async () => {
      const box = await viewer.workBox()
      if (!live) return
      const work = viewer.authoredBox()
      const cut = box.clone()
      cut.max.y = work.isEmpty() ? box.min.y + 3.6 : work.max.y + 0.9
      viewer.setSectionBox(cut)
      await viewer.frame(cut)
    }
    lift().catch((err: unknown) => {
      console.error('[useRoofOff] cutting the model failed', err)
      if (!live) return
      toast.error("Couldn't lift the roof off. Try again; if it keeps happening, reload the page.")
      setOn(false)
    })
    return () => {
      live = false
    }
  }, [session, on, setOn])
}
