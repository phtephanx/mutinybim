/** @jest-environment jsdom */
import { fireEvent, render, screen, within } from '@testing-library/react'
import { DEFAULT_SETTINGS, MAX_ELEMENT_IDS_PER_EDIT, applyChangeset, asElementId, asRevision, canonicalJson, commandSchema, elementTypeValue, planCommit, withUpgradePolicy, type BimElement, type Changeset, type ModelState, type ParamValue } from '@permitzip/bim-kernel'
import { PackSet, withPackSet } from '@permitzip/bim-kernel/packs'
import { executeCommand } from '@permitzip/bim-kernel/commands'
import { FIRST_PARTY_ADDONS } from '@permitzip/bim-first-party'
import { StructuralMemberDesignSettings } from '../src/editor/structural/StructuralMemberDesignSettings'
import { aggregateStructuralField, structuralMembersOf } from '../src/editor/structural/member-settings'
import type { SubmitCommand } from '../src/editor/views-sheets/types'

const ALL_PACKS = PackSet.create(FIRST_PARTY_ADDONS)
const inPacks = <T,>(fn: () => T): T => withPackSet(ALL_PACKS, fn)

beforeAll(() => {
  if (typeof globalThis.PointerEvent === 'undefined') {
    ;(globalThis as unknown as { PointerEvent: typeof MouseEvent }).PointerEvent = MouseEvent
  }
  Element.prototype.hasPointerCapture ??= () => false
  Element.prototype.setPointerCapture ??= () => undefined
  Element.prototype.releasePointerCapture ??= () => undefined
  Element.prototype.scrollIntoView ??= () => undefined
  if (typeof globalThis.ResizeObserver === 'undefined') {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  }
})

const SECTION_IDS = ['W8X31', 'W10X33', 'W12X26', 'W14X22', 'W16X26', 'W18X35', 'W21X44', 'W24X55'] as const

function modelOf(options: { readonly unitSystem?: 'imperial' | 'metric'; readonly count?: number; readonly allSteel?: boolean; readonly variedValues?: boolean; readonly overrides?: Readonly<Record<string, Readonly<Record<string, ParamValue>>>> } = {}): ModelState {
  const elements: Record<string, BimElement> = {}
  const steelTypeId = asElementId('type-steel-beam')
  const precastTypeId = asElementId('type-precast-beam')
  elements[steelTypeId] = {
    id: steelTypeId, kind: 'element_type', name: 'W16×26 type', classId: 'struct.beam_steel', forKinds: ['beam'],
    version: 1, authoredRev: {}, values: {
      'struct.section': 'W16X26',
      'struct.grade': 'A992',
      'struct.section_behavior': 'Non-composite',
      'struct.boundary_condition': 'Pinned–Pinned',
      'struct.unbraced_length': 3048,
      'struct.moment_gradient_factor': 1,
      'struct.serviceability.relative_deflection_limit': 360,
    },
  }
  elements[precastTypeId] = {
    id: precastTypeId, kind: 'element_type', name: '12DT34 type', classId: 'struct.beam_precast', forKinds: ['beam'],
    version: 1, authoredRev: {}, values: {
      'struct.section': '12DT34',
      'struct.section_behavior': 'Non-composite',
      'struct.boundary_condition': 'Pinned–Pinned',
    },
  }

  const count = options.count ?? 1
  for (let i = 0; i < count; i++) {
    const id = asElementId(`beam-${i + 1}`)
    const precast = !options.allSteel && count === 10 && i >= 8
    const defaultValues: Record<string, ParamValue> = i === 0 ? { 'struct.moment_gradient_factor': 1.25, 'struct.top_flange_continuously_restrained': true } : i === 1 ? { 'struct.top_flange_continuously_restrained': false } : {}
    const varied: Record<string, ParamValue> = options.variedValues ? {
      'struct.section': SECTION_IDS[i % SECTION_IDS.length]!,
      ...(i % 3 === 0 ? { 'struct.boundary_condition': 'Fixed–Pinned' } : i % 3 === 1 ? { 'struct.boundary_condition': 'Pinned–Fixed' } : {}),
      'struct.moment_gradient_factor': i % 2 === 0 ? 1.25 : 1.5,
    } : {}
    const values = { ...defaultValues, ...varied, ...options.overrides?.[id] }
    elements[id] = {
      id, kind: 'beam', classId: precast ? 'struct.beam_precast' : 'struct.beam_steel',
      typeId: precast ? precastTypeId : steelTypeId, sectionName: precast ? '12DT34' : options.variedValues ? SECTION_IDS[i % SECTION_IDS.length]! : 'W16X26',
      start: { x: 0, y: i * 3000 }, end: { x: 6000, y: i * 3000 }, widthMm: 200, depthMm: 400,
      version: 1, authoredRev: {}, values,
    }
  }
  return {
    modelId: 'structural-member-settings-test',
    revision: asRevision(1),
    settings: { ...DEFAULT_SETTINGS, unitSystem: options.unitSystem ?? 'imperial' },
    elements,
    connections: [],
  }
}

function renderSettings(model: ModelState, selectedIds: readonly string[], submit: SubmitCommand = jest.fn(() => null)) {
  return inPacks(() => render(<StructuralMemberDesignSettings model={model} selectedIds={selectedIds} canEdit onSubmit={submit} />))
}

function commandSession(start: ModelState) {
  let head = start
  const history: Changeset[] = []
  let sequence = 0
  const actor = { id: 'issue78-test', name: 'Issue 78 test', kind: 'human' as const }
  const now = () => '2026-01-01T00:00:00.000Z'
  const submit: SubmitCommand = (raw) => {
    const parsed = commandSchema.safeParse(raw)
    if (!parsed.success) return parsed.error.issues[0]?.message ?? 'Invalid command.'
    const decision = inPacks(() => withUpgradePolicy(() => true, () => planCommit(head, history, {
      idempotencyKey: `issue78-${++sequence}`,
      baseRevision: head.revision,
      actor,
      command: parsed.data,
    }, now, history)))
    if (!decision.ok) return decision.error.message
    expect(canonicalJson(applyChangeset(head, decision.changeset))).toBe(canonicalJson(decision.model))
    head = decision.model
    history.push(decision.changeset)
    return null
  }
  return { submit, head: () => head, lastRevision: () => history.at(-1)?.revision }
}

describe('StructuralMemberDesignSettings', () => {
  it('shows one member’s inherited values, member overrides and source, then exposes only structural fields in the existing type editor', () => {
    const model = modelOf()
    const submit = jest.fn<ReturnType<SubmitCommand>, Parameters<SubmitCommand>>(() => null)
    renderSettings(model, ['beam-1'], submit)
    expect(screen.getByTestId('structural-member-design-settings')).toHaveTextContent('1 selected · 1 structural beam/column included')
    expect(screen.getByTestId('structural-setting-struct-section')).toHaveAttribute('data-state', 'common')
    expect(screen.getByTestId('structural-setting-struct-section-source')).toHaveTextContent('1 inherited from type')
    expect(screen.getByRole('combobox', { name: 'Boundary condition' })).toHaveTextContent('Pinned–Pinned')
    expect(screen.getByTestId('structural-setting-struct-boundary-condition-source')).toHaveTextContent('1 inherited from type')
    expect(screen.getByTestId('structural-setting-struct-moment-gradient-factor')).toHaveAttribute('data-state', 'common')
    expect(screen.getByTestId('structural-setting-struct-moment-gradient-factor-source')).toHaveTextContent('1 member value (1 override)')
    expect(screen.getByLabelText('Unbraced length (Lb) (ft)')).toHaveValue('10')

    inPacks(() => fireEvent.click(screen.getByRole('button', { name: 'Edit W16×26 type defaults' })))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(within(screen.getByRole('dialog')).getByLabelText('Section')).toBeInTheDocument()
    expect(within(screen.getByRole('dialog')).queryByLabelText(/Elastic modulus/)).toBeNull()
    expect(within(screen.getByRole('dialog')).getByTestId('edit-type-used-by')).toHaveTextContent('Used by 1 beam')
    inPacks(() => fireEvent.change(within(screen.getByRole('dialog')).getByLabelText('Unbraced length (Lb) (mm)'), { target: { value: '6000' } }))
    inPacks(() => fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Save' })))
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({
      type: 'set_element_values', elementIds: ['type-steel-beam'], values: { 'struct.unbraced_length': 6000 },
    }), 'Edit the type W16×26 type')
  })

  it('can explicitly set and clear a previously unknown type restraint', () => {
    const editor = commandSession(modelOf())
    const view = renderSettings(editor.head(), ['beam-1'], editor.submit)
    const key = 'struct.bottom_flange_continuously_restrained'
    const update = (before: string, after: string) => {
      inPacks(() => {
        fireEvent.click(screen.getByRole('button', { name: 'Edit W16×26 type defaults' }))
        const dialog = within(screen.getByRole('dialog'))
        const field = dialog.getByLabelText('Bottom flange continuously restrained')
        expect(field).toHaveTextContent(before)
        fireEvent.keyDown(field, { key: 'Enter' })
        fireEvent.keyDown(screen.getByRole('option', { name: after }), { key: 'Enter' })
        fireEvent.click(dialog.getByRole('button', { name: 'Save' }))
        view.rerender(<StructuralMemberDesignSettings model={editor.head()} selectedIds={['beam-1']} canEdit onSubmit={editor.submit} />)
      })
      const beam = editor.head().elements['beam-1']
      if (!beam) throw new Error('Missing beam')
      return elementTypeValue(editor.head().elements, beam, key)
    }
    expect(update('Not set', 'No')).toBe(false)
    expect(update('No', 'Not set')).toBeUndefined()
  })

  it('does not reinterpret an unfinished length in a new unit system', () => {
    const view = renderSettings(modelOf(), ['beam-1'])
    inPacks(() => {
      fireEvent.change(screen.getByLabelText('Unbraced length (Lb) (ft)'), { target: { value: '16' } })
      view.rerender(<StructuralMemberDesignSettings model={modelOf({ unitSystem: 'metric' })} selectedIds={['beam-1']} canEdit onSubmit={jest.fn(() => null)} />)
    })
    expect(screen.getByLabelText('Unbraced length (Lb) (mm)')).toHaveValue('3048')
  })

  it('edits more than one command limit of beams as a single undoable batch', () => {
    const count = MAX_ELEMENT_IDS_PER_EDIT + 1
    const model = modelOf({ count })
    const ids = Array.from({ length: count }, (_, i) => `beam-${i + 1}`)
    const editor = commandSession(model)
    renderSettings(model, ids, editor.submit)
    inPacks(() => {
      fireEvent.change(screen.getByLabelText('Moment gradient factor (Cb)'), { target: { value: '1.4' } })
      fireEvent.click(within(screen.getByTestId('structural-setting-struct-moment-gradient-factor')).getByRole('button', { name: `Apply to ${count} members` }))
    })
    expect(editor.head().revision).toBe(model.revision + 1)
    for (const id of ids) {
      const beam = editor.head().elements[id]
      if (beam?.kind !== 'beam') throw new Error('Missing beam')
      expect(beam.values?.['struct.moment_gradient_factor']).toBe(1.4)
    }
  })

  it('shows Unset for an absent choice value and separates common effective values from mixed sources', () => {
    const initial = modelOf({ count: 2, overrides: { 'beam-1': { 'struct.boundary_condition': 'Pinned–Pinned' } } })
    const view = renderSettings(initial, ['beam-1', 'beam-2'])
    expect(screen.getByRole('combobox', { name: 'Boundary condition' })).toHaveTextContent('Pinned–Pinned')
    expect(screen.getByTestId('structural-setting-struct-boundary-condition')).toHaveAttribute('data-state', 'common')
    expect(screen.getByTestId('structural-setting-struct-boundary-condition-source')).toHaveTextContent('Sources vary:')

    const steelType = initial.elements['type-steel-beam']
    if (steelType?.kind !== 'element_type') throw new Error('Test fixture type missing')
    const { ['struct.boundary_condition']: _removed, ...typeValues } = steelType.values ?? {}
    const elements = { ...initial.elements, [steelType.id]: { ...steelType, values: typeValues } }
    for (const id of ['beam-1', 'beam-2']) {
      const element = elements[id]
      if (element?.kind !== 'beam') throw new Error('Test fixture beam missing')
      const { ['struct.boundary_condition']: _memberValue, ...values } = element.values ?? {}
      elements[id] = { ...element, values }
    }
    const unsetModel: ModelState = { ...initial, elements }
    inPacks(() => view.rerender(<StructuralMemberDesignSettings model={unsetModel} selectedIds={['beam-1', 'beam-2']} canEdit onSubmit={jest.fn(() => null)} />))
    expect(screen.getByRole('combobox', { name: 'Boundary condition' })).toHaveTextContent('Unset')
    expect(screen.getByTestId('structural-setting-struct-boundary-condition')).toHaveAttribute('data-state', 'unset')
  })

  it('shows common, mixed, unset and not-applicable states for a ten-member selection and bulk edits only applicable selected members', () => {
    const model = modelOf({ count: 10 })
    const selectedIds = Array.from({ length: 10 }, (_, i) => `beam-${i + 1}`)
    const submit = jest.fn<ReturnType<SubmitCommand>, Parameters<SubmitCommand>>(() => null)
    renderSettings(model, selectedIds, submit)

    expect(screen.getByTestId('structural-member-design-settings')).toHaveTextContent('10 selected · 10 structural beam/columns included')
    expect(screen.getByTestId('structural-setting-struct-section-behavior')).toHaveAttribute('data-state', 'common')
    expect(screen.getByTestId('structural-setting-struct-section')).toHaveAttribute('data-state', 'mixed')
    expect(screen.getByLabelText('Section')).toHaveAttribute('placeholder', 'Mixed')
    expect(screen.getByRole('combobox', { name: 'Steel grade' })).toHaveTextContent('A992')
    expect(screen.getByTestId('structural-setting-struct-serviceability-absolute-deflection-limit')).toHaveAttribute('data-state', 'unset')
    expect(screen.getByTestId('structural-setting-struct-top-flange-continuously-restrained')).toHaveAttribute('data-state', 'mixed')
    expect(screen.getByTestId('structural-setting-struct-top-flange-continuously-restrained-applicability')).toHaveTextContent('Applicable to 8 of 10 selected structural members')
    expect(screen.getByTestId('structural-setting-struct-top-flange-continuously-restrained-excluded-members')).toHaveTextContent('beam-9: class struct.beam_precast does not define Top flange continuously restrained')

    const cb = screen.getByLabelText('Moment gradient factor (Cb)')
    expect(cb).toHaveValue('')
    inPacks(() => fireEvent.change(cb, { target: { value: '1.1' } }))
    inPacks(() => fireEvent.click(within(screen.getByTestId('structural-setting-struct-moment-gradient-factor')).getByRole('button', { name: 'Apply to 8 members' })))

    expect(submit).toHaveBeenCalledWith(expect.objectContaining({
      type: 'set_element_values',
      elementIds: selectedIds.slice(0, 8),
      values: { 'struct.moment_gradient_factor': 1.1 },
    }), expect.stringContaining('Moment gradient factor'))

    const summary = inPacks(() => structuralMembersOf(model, selectedIds))
    const aggregate = inPacks(() => aggregateStructuralField(model, summary.members, selectedIds.length, 'struct.moment_gradient_factor'))
    expect(aggregate).toMatchObject({ state: 'mixed', applicableCount: 8, notApplicableCount: 2, inheritedCount: 7, overrideCount: 1 })
  })

  it('converts displayed metric length into the field’s stored millimetres and rejects nonpositive numeric values', () => {
    const model = modelOf({ unitSystem: 'metric' })
    const submit = jest.fn<ReturnType<SubmitCommand>, Parameters<SubmitCommand>>(() => null)
    renderSettings(model, ['beam-1'], submit)
    const input = screen.getByLabelText('Unbraced length (Lb) (mm)')
    expect(input).toHaveValue('3048')
    inPacks(() => fireEvent.change(input, { target: { value: '6000' } }))
    inPacks(() => fireEvent.click(within(screen.getByTestId('structural-setting-struct-unbraced-length')).getByRole('button', { name: 'Apply to 1 member' })))
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({ values: { 'struct.unbraced_length': 6000 } }), expect.any(String))

    inPacks(() => fireEvent.change(input, { target: { value: '0' } }))
    inPacks(() => fireEvent.click(within(screen.getByTestId('structural-setting-struct-unbraced-length')).getByRole('button', { name: 'Apply to 1 member' })))
    expect(screen.getByRole('alert')).toHaveTextContent('must be a finite positive value')
    expect(submit).toHaveBeenCalledTimes(1)
  })

  it('keeps unselected structural members and all nonstructural selection entries out of a bulk write', () => {
    const model = modelOf({ count: 10 })
    const selectedIds = Array.from({ length: 10 }, (_, i) => `beam-${i + 1}`)
    const submit = jest.fn<ReturnType<SubmitCommand>, Parameters<SubmitCommand>>(() => null)
    renderSettings(model, [...selectedIds, 'not-in-model'], submit)
    expect(screen.getByTestId('structural-member-design-settings')).toHaveTextContent('11 selected · 10 structural beam/columns included')
    const boundary = screen.getByLabelText('Boundary condition')
    inPacks(() => {
      fireEvent.keyDown(boundary, { key: 'Enter' })
      fireEvent.keyDown(screen.getByRole('option', { name: 'Cantilever' }), { key: 'Enter' })
      fireEvent.click(within(screen.getByTestId('structural-setting-struct-boundary-condition')).getByRole('button', { name: 'Apply to 10 members' }))
    })
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({ elementIds: selectedIds, values: { 'struct.boundary_condition': 'Cantilever' } }), expect.any(String))
    expect(screen.getByTestId('structural-selection-exclusions')).toHaveTextContent('not-in-model: this selected identifier is not present in the current model')
  })

  it('explains when no member in the selection supports a beam-only setting', () => {
    const model = modelOf({ count: 10 })
    renderSettings(model, ['beam-9', 'beam-10'])
    const lb = screen.getByTestId('structural-setting-struct-unbraced-length')
    expect(lb).toHaveTextContent('No selected structural members support Unbraced length (Lb)')
    expect(lb).toHaveTextContent('beam-9: class struct.beam_precast does not define Unbraced length (Lb)')
    expect(within(lb).getByRole('button', { name: 'Apply to 0 members' })).toBeDisabled()
    expect(within(lb).getByRole('button', { name: 'Use type default' })).toBeDisabled()
  })

  it('keeps non-structural selections out of this panel and explains unsupported structural elements', () => {
    const model = modelOf()
    expect(renderSettings(model, ['missing-id']).container.firstChild).toBeNull()

    const footingId = asElementId('footing-1')
    const withFooting: ModelState = {
      ...model,
      elements: {
        ...model.elements,
        [footingId]: {
          id: footingId, kind: 'component', category: 'footing', typeName: 'Pad footing',
          position: { x: 0, y: 0 }, size: { x: 1200, y: 1200 }, rotationDeg: 0,
          classId: 'struct.footing_pad', version: 1, authoredRev: {},
        },
      },
    }
    renderSettings(withFooting, [footingId])
    expect(screen.getByTestId('structural-member-design-settings')).toHaveTextContent('No selected structural beam or column supports these settings')
    expect(screen.getByTestId('structural-selection-exclusions')).toHaveTextContent('footing-1: component is not a supported beam or column member kind')
  })

  it('uses the existing kernel type inheritance contract when a member override is cleared', () => {
    const model = modelOf()
    const initial = elementTypeValue(model.elements, model.elements['beam-1']!, 'struct.moment_gradient_factor')
    expect(initial).toBe(1.25)
    const beam = model.elements['beam-1']!
    const type = model.elements['type-steel-beam']!
    expect(beam.kind).toBe('beam')
    expect(type.kind).toBe('element_type')
    if (beam.kind !== 'beam' || type.kind !== 'element_type') throw new Error('Test fixture invalid')
    const next = inPacks(() => withUpgradePolicy(() => true, () => executeCommand(model, {
      type: 'set_element_values', elementIds: ['beam-1'], values: { 'struct.moment_gradient_factor': null },
    })))
    expect(next.ok).toBe(true)
    if (!next.ok) throw new Error(next.error.message)
    expect(elementTypeValue(next.model.elements, next.model.elements[beam.id]!, 'struct.moment_gradient_factor')).toBe(1)
  })

  it('applies Pinned–Pinned to ten beams without replacing other mixed settings, and supports undo and redo', () => {
    const initial = modelOf({ count: 10, allSteel: true, variedValues: true })
    const selectedIds = Array.from({ length: 10 }, (_, i) => `beam-${i + 1}`)
    const originalType = initial.elements['type-steel-beam']
    const original = Object.fromEntries(selectedIds.map((id) => {
      const element = initial.elements[id]!
      return [id, {
        sectionName: element.kind === 'beam' ? element.sectionName : undefined,
        section: elementTypeValue(initial.elements, element, 'struct.section'),
        grade: elementTypeValue(initial.elements, element, 'struct.grade'),
        sectionBehavior: elementTypeValue(initial.elements, element, 'struct.section_behavior'),
        momentGradient: elementTypeValue(initial.elements, element, 'struct.moment_gradient_factor'),
        unbracedLength: elementTypeValue(initial.elements, element, 'struct.unbraced_length'),
        relativeDeflectionLimit: elementTypeValue(initial.elements, element, 'struct.serviceability.relative_deflection_limit'),
        absoluteDeflectionLimit: elementTypeValue(initial.elements, element, 'struct.serviceability.absolute_deflection_limit'),
        topFlange: elementTypeValue(initial.elements, element, 'struct.top_flange_continuously_restrained'),
        bottomFlange: elementTypeValue(initial.elements, element, 'struct.bottom_flange_continuously_restrained'),
        boundary: elementTypeValue(initial.elements, element, 'struct.boundary_condition'),
      }]
    }))
    const editor = commandSession(initial)
    const view = renderSettings(editor.head(), selectedIds, editor.submit)

    expect(screen.getByLabelText('Section')).toHaveAttribute('placeholder', 'Mixed')
    expect(screen.getByRole('combobox', { name: 'Steel grade' })).toHaveTextContent('A992')
    expect(screen.getByRole('combobox', { name: 'Section behavior' })).toHaveTextContent('Non-composite')
    expect(screen.getByRole('combobox', { name: 'Boundary condition' })).toHaveTextContent('Mixed')
    expect(screen.getByTestId('structural-setting-struct-boundary-condition-source')).toHaveTextContent('Sources vary:')
    expect(screen.getByTestId('structural-setting-struct-boundary-condition-applicability')).toHaveTextContent('Applicable to 10 of 10 selected structural members')
    expect(screen.getByTestId('structural-setting-struct-moment-gradient-factor')).toHaveAttribute('data-state', 'mixed')

    const boundary = screen.getByRole('combobox', { name: 'Boundary condition' })
    inPacks(() => {
      fireEvent.keyDown(boundary, { key: 'Enter' })
      fireEvent.keyDown(screen.getByRole('option', { name: 'Pinned–Pinned' }), { key: 'Enter' })
      fireEvent.click(within(screen.getByTestId('structural-setting-struct-boundary-condition')).getByRole('button', { name: 'Apply to 10 members' }))
    })

    const edited = editor.head()
    for (const id of selectedIds) {
      const before = original[id]!
      const afterElement = edited.elements[id]!
      expect(elementTypeValue(edited.elements, afterElement, 'struct.boundary_condition')).toBe('Pinned–Pinned')
      expect(elementTypeValue(edited.elements, afterElement, 'struct.section')).toBe(before.section)
      expect(elementTypeValue(edited.elements, afterElement, 'struct.grade')).toBe(before.grade)
      expect(elementTypeValue(edited.elements, afterElement, 'struct.section_behavior')).toBe(before.sectionBehavior)
      expect(elementTypeValue(edited.elements, afterElement, 'struct.moment_gradient_factor')).toBe(before.momentGradient)
      expect(elementTypeValue(edited.elements, afterElement, 'struct.unbraced_length')).toBe(before.unbracedLength)
      expect(elementTypeValue(edited.elements, afterElement, 'struct.serviceability.relative_deflection_limit')).toBe(before.relativeDeflectionLimit)
      expect(elementTypeValue(edited.elements, afterElement, 'struct.serviceability.absolute_deflection_limit')).toBe(before.absoluteDeflectionLimit)
      expect(elementTypeValue(edited.elements, afterElement, 'struct.top_flange_continuously_restrained')).toBe(before.topFlange)
      expect(elementTypeValue(edited.elements, afterElement, 'struct.bottom_flange_continuously_restrained')).toBe(before.bottomFlange)
      expect(afterElement.kind === 'beam' ? afterElement.sectionName : undefined).toBe(before.sectionName)
    }
    expect(edited.elements['type-steel-beam']).toEqual(originalType)
    expect(editor.lastRevision()).toBeDefined()

    inPacks(() => view.rerender(<StructuralMemberDesignSettings model={edited} selectedIds={selectedIds} canEdit onSubmit={editor.submit} />))
    expect(screen.getByTestId('structural-setting-struct-boundary-condition')).toHaveAttribute('data-state', 'common')
    expect(screen.getByRole('combobox', { name: 'Boundary condition' })).toHaveTextContent('Pinned–Pinned')
    expect(screen.getByTestId('structural-setting-struct-section')).toHaveAttribute('data-state', 'mixed')
    expect(screen.getByTestId('structural-setting-struct-moment-gradient-factor')).toHaveAttribute('data-state', 'mixed')

    const editRevision = editor.lastRevision()!
    expect(editor.submit({ type: 'undo', revision: editRevision })).toBeNull()
    const undone = editor.head()
    for (const id of selectedIds) expect(elementTypeValue(undone.elements, undone.elements[id]!, 'struct.boundary_condition')).toBe(original[id]!.boundary)

    const undoRevision = editor.lastRevision()!
    expect(editor.submit({ type: 'undo', revision: undoRevision })).toBeNull()
    const redone = editor.head()
    for (const id of selectedIds) expect(elementTypeValue(redone.elements, redone.elements[id]!, 'struct.boundary_condition')).toBe('Pinned–Pinned')
  })

  it('does not leave a partial ten-member edit when a selected target is missing', () => {
    const initial = modelOf({ count: 10, allSteel: true, variedValues: true })
    const selectedIds = Array.from({ length: 10 }, (_, i) => `beam-${i + 1}`)
    const editor = commandSession(initial)
    const before = canonicalJson(editor.head())
    const refusal = editor.submit({
      type: 'set_element_values',
      elementIds: [...selectedIds, 'missing-beam'],
      values: { 'struct.boundary_condition': 'Pinned–Pinned' },
    })
    expect(refusal).toMatch(/missing-beam/)
    expect(canonicalJson(editor.head())).toBe(before)
    for (const id of selectedIds) expect(elementTypeValue(editor.head().elements, editor.head().elements[id]!, 'struct.boundary_condition')).toBeDefined()
  })
})
