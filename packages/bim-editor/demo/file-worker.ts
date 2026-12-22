// Shared by both standalone builds, loaded only when a file is requested.
import { encodeMeshFile, meshFileBodies } from '@permitzip/bim-kernel'
import { bindPinnedPacks } from '../src/contracts/building-model/installed-packs'
import { hasModeledParts, initPartGeometry } from '../src/contracts/bim/part-geometry'
import type { IfcFileJob } from '../src/host/ifc-worker-client'
import { writeIfc } from '../src/host/write-ifc'
import { registerOptInAddOns } from './opt-in-addons'

async function exportFile(job: IfcFileJob) {
  const { model, meshes, packs, project, startedAt, fileName } = job
  registerOptInAddOns()
  const set = bindPinnedPacks(model)
  if (JSON.stringify(set.pins()) !== packs) throw new Error('The writer cannot load the same add-ons as the open model.')
  for (const { digest, mesh } of meshes) {
    const problem = meshFileBodies.add(digest, encodeMeshFile(mesh.positions, mesh.indices))
    if (problem) throw new Error(`The writer could not verify an imported mesh: ${problem}`)
  }
  if (hasModeledParts(model)) await initPartGeometry()
  return writeIfc(model, project, startedAt, fileName)
}

// This worker has one private message channel and exits with its job. Returning
// the buffer transfers ownership without copying the entire file on the UI thread.
self.onmessage = (event: MessageEvent<IfcFileJob>) => {
  const job = event.data
  void exportFile(job).then((result) => {
    self.postMessage({ jobId: job.jobId, result }, { transfer: [result.bytes.buffer] })
  }).catch((error: unknown) => {
    self.postMessage({ jobId: job.jobId, result: { error: error instanceof Error ? error.message : 'IFC export failed.' } })
  })
}
