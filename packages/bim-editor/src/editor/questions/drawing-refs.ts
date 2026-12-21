import { compareSheetNumbers, elementsOfKind, type ElementId, type ModelState, type Sheet } from '@permitzip/bim-kernel'
import { questionAt, type Question, type QuestionCommand, type QuestionDocumentRef } from '../../contracts/bim/questions/kernel'

/**
 * The sheets, views and details a question names (`anchor.documentRefs`, "see detail 4 on S-501"), in the words the
 * Questions panel shows, and the commands that change them. The model checks each reference when it is saved (that the
 * sheet or view exists and is what it says, that a detail has its mark); nothing here decides what is valid.
 */

/** The kinds this editor writes. A stored reference may carry a newer kind; it is shown and kept, never rewritten. */
export const DRAWING_REF_KINDS = ['sheet', 'view', 'detail'] as const
export type DrawingRefKind = (typeof DRAWING_REF_KINDS)[number]

export function isDrawingRefKind(kind: string): kind is DrawingRefKind {
  return (DRAWING_REF_KINDS as readonly string[]).includes(kind)
}

/** A drawing that can be named: a sheet, or a view that is drawn (not a schedule). */
export interface DrawingChoice {
  readonly id: ElementId
  readonly kind: 'sheet' | 'view'
  /** "S-501 Foundation details", or the view's name. */
  readonly label: string
}

/** Sheets by number, then views by name; removed ones are left out. */
export function drawingChoices(model: Pick<ModelState, 'elements'>): DrawingChoice[] {
  const sheets: Sheet[] = []
  const views: DrawingChoice[] = []
  for (const el of elementsOfKind(model.elements, 'sheet', 'view')) {
    if (el.kind === 'sheet' && !el.deleted) sheets.push(el)
    else if (el.kind === 'view' && !el.deleted && el.viewType !== 'schedule') views.push({ id: el.id, kind: 'view', label: el.name.trim() || el.id })
  }
  const byLabel = (a: DrawingChoice, b: DrawingChoice) => a.label.localeCompare(b.label, undefined, { numeric: true })
  const sheetChoices = sheets.sort(compareSheetNumbers).map((sheet): DrawingChoice => ({
    id: sheet.id, kind: 'sheet', label: [sheet.number, sheet.title].filter((w) => w && w.trim()).join(' ') || sheet.id,
  }))
  return [...sheetChoices, ...views.sort(byLabel)]
}

/** The drawings a reference of this kind may name: a sheet names a sheet, a view a view, a detail either. */
export function choicesFor(kind: DrawingRefKind, choices: readonly DrawingChoice[]): DrawingChoice[] {
  return choices.filter((c) => kind === 'detail' || c.kind === kind)
}

/** "Sheet S-501 Foundation details", "View Level 1 plan", "Detail 4 on S-501 Foundation details"; one that is gone says so. */
export function drawingRefLabel(model: Pick<ModelState, 'elements'>, ref: QuestionDocumentRef): string {
  const el = model.elements[ref.id]
  const live = el && (el.kind === 'sheet' || el.kind === 'view') && !el.deleted
  const name = !live ? `${ref.id} (no longer in the model)` : el.kind === 'sheet' ? [el.number, el.title].filter((w) => w && w.trim()).join(' ') || el.id : el.name.trim() || el.id
  if (ref.kind === 'detail') return `Detail ${ref.detail ?? '?'} on ${name}`
  if (ref.kind === 'sheet') return `Sheet ${name}`
  if (ref.kind === 'view') return `View ${name}`
  return `${ref.kind.replace(/_/g, ' ')} ${name}`
}

/** A reference as `add_question` / `edit_question` take it. */
export interface DrawingRefCommandInput {
  readonly kind: DrawingRefKind
  readonly id: string
  readonly detail?: string
}

/** References in the commands' shape. Only the kinds this editor writes; a list holding another is locked (`drawingRefsLocked`) and never sent. */
export function drawingRefCommandInputs(refs: readonly QuestionDocumentRef[]): DrawingRefCommandInput[] {
  return refs.flatMap((r) => (isDrawingRefKind(r.kind) ? [{ kind: r.kind, id: r.id, ...(r.kind === 'detail' && r.detail ? { detail: r.detail } : {}) }] : []))
}

/** The question with this id, or null. */
export function questionById(model: Pick<ModelState, 'elements'>, id: string): Question | null {
  return questionAt(model.elements, id) ?? null
}

/** The drawings a question names now, as stored. */
export function questionDrawingRefs(model: Pick<ModelState, 'elements'>, id: string): readonly QuestionDocumentRef[] {
  return questionById(model, id)?.anchor.documentRefs ?? []
}

/** A reference as the command takes it: kind, id, and a detail's mark (trimmed) only for a detail. */
export function drawingRefInput(kind: DrawingRefKind, id: string, detail: string): QuestionDocumentRef {
  const mark = detail.trim()
  return (kind === 'detail' ? { kind, id, detail: mark } : { kind, id }) as QuestionDocumentRef
}

/** Same reference: kind, drawing and mark. */
export function sameDrawingRef(a: QuestionDocumentRef, b: QuestionDocumentRef): boolean {
  return a.kind === b.kind && a.id === b.id && (a.detail ?? '') === (b.detail ?? '')
}

/**
 * Why this editor can't change a question's drawing references, or null. A reference of a kind a newer release wrote
 * can't be restated here, and an edit replaces the whole list, so editing would drop it: the list is shown, not edited.
 */
export function drawingRefsLocked(refs: readonly QuestionDocumentRef[]): string | null {
  const unknown = refs.find((r) => !isDrawingRefKind(r.kind))
  return unknown ? `It names a ${unknown.kind.replace(/_/g, ' ')} reference this editor can't write, so the list is kept as it is. Change it where it was added.` : null
}

/** What is missing before Add can be pressed, in words, or null. Whether the drawing exists is the model's to check. */
export function drawingRefMissing(kind: DrawingRefKind, id: string, detail: string): string | null {
  if (!id) return kind === 'sheet' ? 'Pick the sheet.' : kind === 'view' ? 'Pick the view.' : 'Pick the sheet or view the detail is on.'
  if (kind === 'detail' && !detail.trim()) return 'Type the detail’s mark, for example 4.'
  return null
}

/**
 * The edit that replaces a question's drawing references with `refs` (`[]` clears them). The model takes them as part
 * of the question's anchor, so the pin is restated as it is: its elements and point don't change.
 */
export function drawingRefsCommand(question: Pick<Question, 'id' | 'anchor'>, refs: readonly QuestionDocumentRef[]): Extract<QuestionCommand, { type: 'edit_question' }> {
  const { elementIds, point } = question.anchor
  return {
    type: 'edit_question',
    questionId: question.id,
    anchor: { elementIds: [...elementIds], ...(point ? { point: { levelId: point.levelId, position: { x: point.position.x, y: point.position.y } } } : {}), documentRefs: drawingRefCommandInputs(refs) },
  }
}
