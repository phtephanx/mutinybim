import { z } from 'zod'
import { ifcExportSkippedSchema } from '../contracts/building-model/ifc-export-contract'
import { runFileWorker, type FileSnapshot } from './browser-file-worker'

export interface IfcFileJob extends FileSnapshot {
  readonly jobId: string
  readonly project: { readonly id: string; readonly name: string; readonly number?: string }
  readonly startedAt: string
  readonly fileName: string
}

const result = z.union([
  z.object({ error: z.string() }),
  z.object({
    schema: z.string(), bytes: z.instanceof(Uint8Array),
    row: z.object({
      modelId: z.string(), revision: z.number(), fileName: z.string(), byteLength: z.number(), mediaType: z.string(),
      counts: z.record(z.string(), z.number()), warnings: z.array(z.string()), skipped: z.array(ifcExportSkippedSchema).optional(),
    }),
  }),
])

export async function writeIfcInWorker(create: () => Worker, job: IfcFileJob, signal?: AbortSignal) {
  const reply = await runFileWorker(create, job, signal)
  const envelope = z.object({ jobId: z.literal(job.jobId), result }).safeParse(reply)
  if (!envelope.success) throw new Error('The IFC writer returned an unexpected reply.')
  const output = envelope.data.result
  if ('error' in output) throw new Error(output.error)
  const { row, bytes } = output
  if (row.modelId !== job.model.modelId || row.revision !== job.model.revision || row.fileName !== job.fileName ||
      row.mediaType !== 'application/x-step' || !bytes.length || bytes.length !== row.byteLength) {
    throw new Error('The IFC file does not match the requested saved model.')
  }
  return output
}
