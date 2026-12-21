/** @jest-environment jsdom */
import { fireEvent, render, screen } from '@testing-library/react'
import { withUpgradePolicy, type ModelState, type Primitive, type ViewElement } from '@permitzip/bim-kernel'
import { PackSet, withPackSet } from '@permitzip/bim-kernel/packs'
import { executeCommand } from '@permitzip/bim-kernel/commands'
import { FIRST_PARTY_ADDONS } from '@permitzip/bim-first-party'
import { STRUCTURAL_ANNOTATION_VIEW_GRAPHICS } from '../../bim-pack-structural/src/annotation-view-graphics'
import { structuralAnnotationOf } from '../../bim-pack-structural/src/annotation-model'
import { twoBayFrame } from '../../bim-pack-structural/__tests__/two-bay-frame'
import { StructuralAnnotationFields } from '../src/editor/views-sheets/StructuralAnnotationFields'

const PACKS = PackSet.create(FIRST_PARTY_ADDONS)
const inPacks = <T,>(fn: () => T): T => withPackSet(PACKS, fn)

beforeAll(() => {
  if (typeof globalThis.PointerEvent === 'undefined') (globalThis as unknown as { PointerEvent: typeof MouseEvent }).PointerEvent = MouseEvent
  Element.prototype.hasPointerCapture ??= () => false
  Element.prototype.scrollIntoView ??= () => undefined
  if (typeof globalThis.ResizeObserver === 'undefined') globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }
})

function mount() {
  let model = inPacks(() => twoBayFrame()) as ModelState
  const run = (command: unknown) => {
    const res = inPacks(() => withUpgradePolicy(() => true, () => executeCommand(model, command as never)))
    if (!res.ok) throw new Error(res.error.message)
    model = res.model
  }
  run({ type: 'create_view', viewId: 'v-roof', name: 'Roof framing', viewType: 'floor_plan', props: { level: 'Roof', scale: 96, discipline: 'structure' } })
  const refused: string[] = []
  const view = () => model.elements['v-roof'] as ViewElement
  const ui = () => (
    <StructuralAnnotationFields
      view={view()}
      elements={model.elements}
      units="imperial"
      hostLevelId="level-roof"
      canEdit
      set={(patch, label) => {
        try {
          run({ type: 'set_view_properties', viewId: 'v-roof', props: patch })
        } catch (e) {
          refused.push(`${label}: ${(e as Error).message}`)
        }
      }}
    />
  )
  const r = render(ui())
  return { get model() { return model }, view, refused, rerender: () => r.rerender(ui()) }
}

describe('structural annotation view settings', () => {
  it('starts with nothing: no reference, no offsets promised', () => {
    mount()
    expect(screen.getByText(/No reference yet/)).toBeTruthy()
  })

  it('adds a reference on the plan, saved on the view in one edit, and draws its marker', () => {
    const s = mount()
    fireEvent.click(screen.getByText('Add a reference TOS')); s.rerender()
    const rec = structuralAnnotationOf((s.view().props as Record<string, unknown>).structuralAnnotation)
    expect(rec?.notation).toBe('compact')
    expect(rec?.references).toHaveLength(1)
    expect(rec?.references?.[0]).toMatchObject({ id: 'tos-1', levelId: 'level-roof', offsetMm: 0 })
    expect(screen.getByText(/TOS EL 15'-0"/)).toBeTruthy()
    const prims: Primitive[] = []
    STRUCTURAL_ANNOTATION_VIEW_GRAPHICS.draw({ model: s.model, toPaper: (p: { x: number; y: number }) => p, prims } as never, (s.view().props as Record<string, unknown>).structuralAnnotation)
    expect(prims.filter((p) => p.kind === 'text').map((p) => (p as { text: string }).text)).toEqual(['TOS EL', `15'-0"`])
  })

  it('editing the offset moves the printed elevation; a stated elevation replaces the datum; remove deletes it', () => {
    const s = mount()
    fireEvent.click(screen.getByText('Add a reference TOS')); s.rerender()
    const off = screen.getByLabelText(/Offset from the level/)
    fireEvent.change(off, { target: { value: '-6' } }); fireEvent.blur(off); s.rerender()
    expect(structuralAnnotationOf((s.view().props as Record<string, unknown>).structuralAnnotation)?.references?.[0]?.offsetMm).toBeCloseTo(-152.4, 3)
    expect(screen.getByText(/TOS EL 14'-6"/)).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Datum'), { target: { value: '__stated__' } }); s.rerender()
    const ref = structuralAnnotationOf((s.view().props as Record<string, unknown>).structuralAnnotation)?.references?.[0]
    expect(ref?.levelId).toBeUndefined()
    expect(ref?.elevationMm).toBeCloseTo(4572 - 152.4, 3)
    fireEvent.click(screen.getByText('Remove')); s.rerender()
    expect(structuralAnnotationOf((s.view().props as Record<string, unknown>).structuralAnnotation)?.references).toEqual([])
    expect(s.refused).toEqual([])
  })

  it('a region needs a positive size, and the toggle gives one that does', () => {
    const s = mount()
    fireEvent.click(screen.getByText('Add a reference TOS')); s.rerender()
    fireEvent.click(screen.getByLabelText('Governs one region only')); s.rerender()
    const region = structuralAnnotationOf((s.view().props as Record<string, unknown>).structuralAnnotation)?.references?.[0]?.region
    expect(region && region.maxX > region.minX && region.maxY > region.minY).toBe(true)
    expect(s.refused).toEqual([])
  })

  it('switching to the older label keeps the references', () => {
    const s = mount()
    fireEvent.click(screen.getByText('Add a reference TOS')); s.rerender()
    fireEvent.click(screen.getByRole('radio', { name: 'As before' })); s.rerender()
    const rec = structuralAnnotationOf((s.view().props as Record<string, unknown>).structuralAnnotation)
    expect(rec?.notation).toBe('legacy')
    expect(rec?.references).toHaveLength(1)
  })
})
