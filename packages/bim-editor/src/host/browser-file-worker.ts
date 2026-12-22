import { meshFileBodies, meshFileDigestsOf, plainElements, projectModelForAudience, type MeshFileMesh, type ModelState } from '@permitzip/bim-kernel'
import { modelStatePackSet } from '@permitzip/bim-kernel/packs'

export interface FileSnapshot {
  readonly model: ModelState
  readonly packs: string
  readonly meshes: readonly { readonly digest: string; readonly mesh: MeshFileMesh }[]
}

/** Only the outside-audience snapshot and its available, referenced mesh assets.
 * postMessage copies the arrays. Transferring them would detach the live viewer's buffers. */
export function fileSnapshot(source: ModelState): FileSnapshot {
  const model = projectModelForAudience(source)
  const meshes = meshFileDigestsOf(model.elements).flatMap((digest) => {
    const mesh = meshFileBodies.exactMesh(digest)
    return mesh ? [{ digest, mesh }] : []
  })
  // The committed element store is a Proxy. Materialize only the public record
  // for postMessage, keeping pack lookup on the original projected model.
  return { model: { ...model, elements: plainElements(model.elements) }, meshes, packs: JSON.stringify(modelStatePackSet(model)?.pins() ?? []) }
}

/** A single-use module worker. No scheduler, queue or registry survives the job.
 * Termination also stops a synchronous writer that can't process a cancel message. */
export function runFileWorker(create: () => Worker, request: unknown, signal?: AbortSignal): Promise<unknown> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted()
    const worker = create()
    const finish = () => {
      clearTimeout(deadline)
      signal?.removeEventListener('abort', cancel)
      worker.terminate()
    }
    const fail = (error: unknown) => {
      finish()
      reject(error)
    }
    const cancel = () => fail(new DOMException('Export cancelled.', 'AbortError'))
    const deadline = setTimeout(() => fail(new Error('The file writer did not finish within five minutes.')), 300_000)
    signal?.addEventListener('abort', cancel, { once: true })
    worker.onmessage = (event: MessageEvent<unknown>) => {
      finish()
      resolve(event.data)
    }
    worker.onmessageerror = () => fail(new Error('The file writer returned an unreadable reply.'))
    worker.onerror = (event) => fail(new Error(event.message || 'The file writer could not start. Reload and try again.'))
    try {
      worker.postMessage(request)
    } catch (error) {
      fail(error)
    }
  })
}
