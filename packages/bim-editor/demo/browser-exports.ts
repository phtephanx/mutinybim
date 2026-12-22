import { createBrowserIfcExport } from '@permitzip/bim-editor/host/local'

/** Both open hosts serve the same module worker alongside their app entry. */
export function editorIfcExport(byName: string) {
  return createBrowserIfcExport({
    byName,
    createWorker: () => new Worker('/dist/file-worker.js', { type: 'module', name: 'IFC export' }),
  })
}
