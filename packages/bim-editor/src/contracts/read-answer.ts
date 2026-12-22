import { safeParse, type $ZodType } from "zod/v4/core"
import type { EditorDataAnswer } from "@permitzip/bim-editor-host"

function refusalWords(body: unknown): string | null {
  if (typeof body !== "object" || body === null) return null
  const said: unknown = Reflect.get(body, "error")
  return typeof said === "string" && said !== "" ? said : null
}

function isAbort(err: unknown): boolean {
  return err instanceof DOMException && err.name === "AbortError"
}

/**
 * Read a host's or server's answer and check it before anything uses it.
 * `what` finishes "Couldn't …" ("load the approvals"). Every failure throws
 * words a person can act on; the console gets the fields that were wrong.
 *
 * Write the schema with `z.looseObject`, so fields a newer server adds are
 * kept. For a whole model, check the envelope and not each element.
 *
 * `refusal` reads a refusal that is an answer in itself (a wrong code).
 */
export async function readAnswer<T>(
  answer: EditorDataAnswer | Promise<EditorDataAnswer>,
  schema: $ZodType<T>,
  what: string,
  { refusal }: { readonly refusal?: $ZodType<T> } = {},
): Promise<T> {
  let res: EditorDataAnswer
  try {
    res = await answer
  } catch (err) {
    if (isAbort(err)) throw err
    console.error(`[read-answer] ${what}: no answer`, err)
    throw new Error(`Couldn't reach the app to ${what}. Check your connection and try again.`)
  }
  const body: unknown = await res.json().catch((err: unknown) => {
    if (isAbort(err)) throw err
    console.error(`[read-answer] ${what}: the answer wasn't JSON`, { status: res.status, err })
    return undefined
  })
  if (!res.ok) {
    const refused = refusal && safeParse(refusal, body)
    if (refused?.success) return refused.data
    const words = refusalWords(body)
    console.error(`[read-answer] ${what}: refused`, { status: res.status, words })
    throw new Error(words ?? `Couldn't ${what} (error ${res.status}).`)
  }
  const read = safeParse(schema, body)
  if (read.success) return read.data
  console.error(`[read-answer] ${what}: unexpected answer`, read.error.issues.slice(0, 3))
  // The server may already have done the work, so don't just say "try again".
  throw new Error(`Couldn't ${what}: this page can't read the app's answer. Reload the page and check before you try again.`)
}
