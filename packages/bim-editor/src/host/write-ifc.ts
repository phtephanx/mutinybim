import { IFC_SCHEMA } from '@permitzip/bim-ifc'
import type { ModelState } from '@permitzip/bim-kernel'
import { exportTo, type ExportArtifactRow } from '@permitzip/bim-kernel/formats'

/**
 * The IFC writer as a script's `documents.exportModel(ctx, { format: "ifc" })` runs it: the whole saved model,
 * as an outside reader may see it (no private notes), through the kernel's export point inside the model's own
 * pack set. Loaded only when someone exports, so the writer stays out of the editor's first bundle.
 */
export function writeIfc(model: ModelState, project: { readonly id: string; readonly name: string; readonly number?: string }, timeStamp: string, fileName: string): { readonly bytes: Uint8Array; readonly row: ExportArtifactRow; readonly schema: string } {
  const { bytes, row } = exportTo('ifc', {
    // exportTo applies the shared outside-audience projection before the writer runs.
    model,
    project: { id: project.id, name: project.name, ...(project.number ? { number: project.number } : {}) },
    timeStamp,
    scope: { kind: 'model' },
    fileName,
  })
  return { bytes, row, schema: IFC_SCHEMA }
}
