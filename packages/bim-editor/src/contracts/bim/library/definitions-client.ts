import { z } from "zod"
import { materialRowProblems, visualAssetRowProblems, type MaterialDef, type VisualAssetDef } from "@permitzip/bim-kernel"
import { readAnswer } from "../../read-answer"

/**
 * Saving materials and 3D assets to the library server (`/api/library`).
 * Each call resolves only when the server confirms it (a save, with the ID the
 * server keeps the item under, which may be its own), and otherwise throws a
 * `LibrarySaveError` with words a person can act on.
 */

export class LibrarySaveError extends Error {
  constructor(
    message: string,
    /** The server read the request and said no, so sending the same thing again won't help. */
    readonly refused: boolean,
    readonly forbidden: boolean,
  ) {
    super(message)
    this.name = "LibrarySaveError"
  }
}

export interface UploadedLibraryFile {
  readonly url: string
  readonly sha256: string
}

const fileHash = z.string().regex(/^[0-9a-f]{64}$/i)

const uploadSchema = z
  .looseObject({
    // The kernel decides which addresses an asset may have.
    url: z.string().refine((uri) => visualAssetRowProblems([{ id: "upload", name: "upload", uri }]).length === 0),
    // The dev server puts the hash here, the hosted store in `blob`.
    sha256: fileHash.optional(),
    blob: z.looseObject({ sha256: fileHash }).optional(),
  })
  .refine(({ sha256, blob }) => !blob || !sha256 || blob.sha256.toLowerCase() === sha256.toLowerCase())
  .transform(({ url, sha256, blob }) => ({ url, sha256: sha256 ?? blob?.sha256 }))
  .pipe(z.object({ url: z.string(), sha256: fileHash.toLowerCase() }))

// The local and hosted endpoints share these definition envelopes. Keep extension
// fields and have the same kernel checks guard saved replies and later list reads.
const label = z.string().trim().min(1)
const materialRow: z.ZodType<MaterialDef> = z.looseObject({
  id: label, name: label, category: z.string().optional(), color: label,
  textures: z.looseObject({}).optional(),
}).refine((row) => materialRowProblems([row]).length === 0)
const assetRow: z.ZodType<VisualAssetDef> = z.looseObject({
  id: label, name: label, uri: label, category: z.string().optional(), domain: z.string().optional(),
  tags: z.array(z.string()).optional(), description: z.string().optional(), materialIds: z.array(z.string()).optional(),
  boundsMm: z.looseObject({ widthMm: z.number(), depthMm: z.number(), heightMm: z.number() }).optional(),
}).refine((row) => visualAssetRowProblems([row]).length === 0)
const materialsReply = z.looseObject({ materials: z.array(materialRow) })
const assetsReply = z.looseObject({ assets: z.array(assetRow) })

export function loadLibraryMaterials(base: string, signal: AbortSignal) {
  return readAnswer(fetch(`${base}/materials`, { signal }), materialsReply, "load materials")
}

export function loadLibraryAssets(base: string, signal: AbortSignal) {
  return readAnswer(fetch(`${base}/assets`, { signal }), assetsReply, "load visual assets")
}

/** Refusals that pass on their own or once the person signs in again. Every other 4xx is about the item itself. */
const TRY_LATER: ReadonlySet<number> = new Set([401, 408, 429])
/** The hosted store answers 409 while the same file is still being uploaded. */
const TRY_UPLOAD_LATER: ReadonlySet<number> = new Set([...TRY_LATER, 409])

async function post<T>(
  url: string,
  init: { readonly body: BodyInit; readonly headers: Readonly<Record<string, string>> },
  schema: z.ZodType<T>,
  what: string,
  tryLater = TRY_LATER,
): Promise<T> {
  let status = 0
  const answer = fetch(url, { method: "POST", ...init }).then((res) => {
    status = res.status
    return res
  })
  try {
    return await readAnswer(answer, schema, what)
  } catch (err) {
    // `readAnswer` says to reload after an unreadable answer. Here that would lose the item, and sending it again is safe.
    const words = status >= 200 && status < 300 ? `Couldn't ${what}: the server's answer didn't confirm it.`
      : err instanceof Error ? err.message : `Couldn't ${what}.`
    throw new LibrarySaveError(words, status >= 400 && status < 500 && !tryLater.has(status), status === 403)
  }
}

const postJson = <T>(url: string, body: object, schema: z.ZodType<T>, what: string) =>
  post(url, { body: JSON.stringify(body), headers: { "content-type": "application/json" } }, schema, what)

export async function saveLibraryMaterial(base: string, scope: string, material: MaterialDef & { readonly license?: string; readonly tags?: readonly string[] }): Promise<MaterialDef> {
  const saved = await postJson(`${base}/materials`, { scope, material }, z.looseObject({ material: materialRow.refine((row) => row.name === material.name) }), "save the material to the library")
  return saved.material
}

/** Files are stored by their hash, so sending the same one again adds nothing. */
export function uploadLibraryFile(base: string, bytes: Uint8Array, filename: string): Promise<UploadedLibraryFile> {
  // Headers hold only Latin-1: an unescaped "椅子.glb" would throw before anything is sent.
  const headers = { "content-type": "model/gltf-binary", "x-filename": encodeURIComponent(filename) }
  return post(`${base}/blobs`, { body: new Uint8Array(bytes), headers }, uploadSchema, "upload the .glb file", TRY_UPLOAD_LATER)
}

export async function saveLibraryAsset(base: string, scope: string, asset: VisualAssetDef, blobSha256: string): Promise<VisualAssetDef> {
  const saved = await postJson(`${base}/assets`, { scope, blobSha256, asset }, z.looseObject({ asset: assetRow.refine((row) => row.name === asset.name && row.uri === asset.uri) }), "save the asset to the library")
  return saved.asset
}
