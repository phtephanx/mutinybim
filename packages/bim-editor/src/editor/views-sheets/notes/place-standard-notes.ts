import { toast } from 'sonner'
import { newId, type SubmitCommand } from '../types'

/** Put a set of standard notes on the open sheet or detail, and say how it went. */
export async function placeStandardNoteSet(setId: string, owner: { readonly id: string; readonly isSheet: boolean }, submit: SubmitCommand): Promise<void> {
  const loaded = await loadNoteSet(setId).catch((err: unknown) => {
    console.error('[placeStandardNoteSet] loading the standard notes failed', { setId, err })
    toast.error("The standard notes didn't load, so none were placed. Check your connection and try again; if it keeps happening, reload the page.")
    return null
  })
  if (!loaded?.set) return
  const { set, paragraphs } = loaded
  const refusal = submit(
    {
      type: 'create_text_note',
      itemId: newId('note'),
      ownerId: owner.id,
      at: owner.isSheet ? { x: 45, y: 55 } : { x: 0, y: 0 },
      width: owner.isSheet ? 170 : 120,
      paragraphs,
    },
    `place ${set.title.toLowerCase()}`,
  )
  if (refusal) toast.error(refusal)
  else toast(`Placed ${set.title} (${set.notes.length} notes) — drag it into position.`)
}

/** Dynamic import keeps @permitzip/bim-library (~252 KB) off the editor's first chunk. */
async function loadNoteSet(setId: string) {
  const { getStandardNoteSet, standardNoteParagraphs } = await import('@permitzip/bim-library')
  return { set: getStandardNoteSet(setId), paragraphs: standardNoteParagraphs(setId) }
}
