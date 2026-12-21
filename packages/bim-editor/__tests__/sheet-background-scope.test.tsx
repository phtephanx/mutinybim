/** @jest-environment jsdom */
import { act, renderHook, waitFor } from '@testing-library/react'
import { DEFAULT_SETTINGS, asRevision, executeCommand, modelLevels, type Command, type ModelState, type ViewElement } from '@permitzip/bim-kernel'
import { backgroundForFrom, clearViewBackgroundCache, pruneViewBackgroundCache, sheetBackgroundNotice, sheetPrintBackgrounds, useViewBackgroundsFrom } from '../src/editor/views-sheets/view-backgrounds'

function plan(cutHeightMm: number): ViewElement {
  return {
    kind: 'view', id: 'plan' as ViewElement['id'], version: 1, authoredRev: {},
    name: 'Plan', viewType: 'floor_plan', props: { level: 'Level 1', cutHeightMm },
    cropMin: { x: 0, y: 0 }, cropMax: { x: 10000, y: 10000 },
  }
}

afterEach(clearViewBackgroundCache)

it('keeps a previous cut through a view edit but never across projects or link revisions', async () => {
  const cut = jest.fn(async ({ projectId }: { projectId: string }) => ({
    ok: true, status: 200, text: async () => '',
    json: async () => ({ backgrounds: [{ label: projectId, plan: { id: projectId, layers: [{ id: 'walls', segments: [0, 0, 100, 100] }], labels: [], bounds: {} } }] }),
  }))
  const port = { cut }
  const initialProps = { project: 'east', revision: '1', views: [plan(1200)] }
  const { result, rerender } = renderHook(
    ({ project, revision, views }) => useViewBackgroundsFrom(port, project, views, [], { referenceRevision: revision }),
    { initialProps },
  )
  const ready = (project: string) => waitFor(() => expect(result.current.states.plan).toMatchObject({ state: 'ready', drawn: [project] }))
  await ready('east')
  const edited = { ...initialProps, views: [plan(1500)] }
  rerender(edited)
  expect(result.current.states.plan).toMatchObject({ state: 'updating', drawn: ['east'] })
  await ready('east')
  rerender({ ...edited, project: 'west' })
  expect(result.current.backgrounds.plan).toEqual([])
  await ready('west')
  rerender({ ...edited, project: 'west', revision: '2' })
  expect(result.current.backgrounds.plan).toEqual([])
  await ready('west')
  expect(cut).toHaveBeenCalledTimes(4)
})

function answer(label: string) {
  return {
    ok: true, status: 200, text: async () => '',
    json: async () => ({ backgrounds: [{ label, plan: { id: label, layers: [{ id: 'walls', segments: [0, 0, 100, 100] }], labels: [], bounds: {} } }] }),
  }
}

function pendingCut() {
  let release!: (response: ReturnType<typeof answer>) => void
  const pending = new Promise<ReturnType<typeof answer>>(resolve => { release = resolve })
  return { pending, release }
}

it('does not paint a late cut after switching projects or replacing the link', async () => {
  const east = pendingCut()
  const west = pendingCut()
  const cut = jest.fn().mockReturnValueOnce(east.pending).mockReturnValueOnce(west.pending).mockResolvedValue(answer('new'))
  const port = { cut }
  const views = [plan(1200)]
  const { result, rerender } = renderHook(
    ({ project, revision }) => useViewBackgroundsFrom(port, project, views, [], { referenceRevision: revision }),
    { initialProps: { project: 'east', revision: '1' } },
  )
  rerender({ project: 'west', revision: '1' })
  rerender({ project: 'west', revision: '2' })
  await waitFor(() => expect(result.current.states.plan).toMatchObject({ state: 'ready', drawn: ['new'] }))
  await act(async () => { east.release(answer('east')); west.release(answer('west')) })
  expect(result.current.states.plan).toMatchObject({ state: 'ready', drawn: ['new'] })
  expect(cut).toHaveBeenCalledTimes(3)
})

it('drops the previous host’s cut when the editor no longer has a linked-model port', async () => {
  const port = { cut: async () => answer('private') }
  const views = [plan(1200)]
  const { result, rerender } = renderHook(
    (enabled: boolean) => useViewBackgroundsFrom(enabled ? port : undefined, 'project', views), { initialProps: true },
  )
  await waitFor(() => expect(result.current.states.plan).toMatchObject({ state: 'ready', drawn: ['private'] }))
  rerender(false)
  expect(result.current.backgrounds.plan).toEqual([])
  await waitFor(() => expect(result.current.states.plan).toMatchObject({ state: 'ready', drawn: [] }))
})

it('does not let an evicted request overwrite the replacement in the shared cache', async () => {
  const old = pendingCut()
  const cut = jest.fn().mockReturnValueOnce(old.pending).mockResolvedValue(answer('new'))
  const port = { cut }
  const views = [plan(1200)]
  const usePlanBackground = () => useViewBackgroundsFrom(port, 'project', views)
  const first = renderHook(usePlanBackground)
  first.unmount()
  expect(pruneViewBackgroundCache()).toBe(1)
  const replacement = renderHook(usePlanBackground)
  await waitFor(() => expect(replacement.result.current.states.plan).toMatchObject({ state: 'ready', drawn: ['new'] }))
  replacement.unmount()
  await act(async () => { old.release(answer('old')) })
  const reopened = renderHook(usePlanBackground)
  expect(reopened.result.current.states.plan).toMatchObject({ state: 'ready', drawn: ['new'] })
  expect(cut).toHaveBeenCalledTimes(2)
})

it('does not let an evicted failure remove a newer in-flight request', async () => {
  const old = pendingCut()
  const cut = jest.fn().mockReturnValueOnce(old.pending).mockResolvedValue(answer('new'))
  const port = { cut }
  const req = { kind: 'plan', level: 'L1', cutHeightMm: 1200 } as const
  const initial = backgroundForFrom(port, 'project', req)
  pruneViewBackgroundCache()
  const current = backgroundForFrom(port, 'project', req)
  old.release({ ...answer('old'), ok: false, status: 503 })
  await expect(initial).rejects.toThrow('HTTP 503')
  expect(backgroundForFrom(port, 'project', req)).toBe(current)
})

function printablePlan(hidden = false) {
  let model: ModelState = { modelId: 'sample', revision: asRevision(0), settings: DEFAULT_SETTINGS, connections: [], elements: {} }
  const commands: Command[] = [
    { type: 'create_level', levelId: 'level', name: 'Level 1', elevationMm: 0 },
    {
      type: 'create_view', viewId: 'plan', name: 'Plan', viewType: 'floor_plan',
      crop: { min: { x: 0, y: 0 }, max: { x: 5000, y: 5000 } },
      props: { level: 'Level 1', scale: 100, cutHeightMm: 1200, ...(hidden ? { references: { arch: { visible: false, halftone: true } } } : {}) },
    },
    { type: 'create_sheet', sheetId: 'sheet', number: 'E-101', name: 'Power' },
    { type: 'place_viewport', viewportId: 'vp', sheetId: 'sheet', viewId: 'plan', center: { x: 300, y: 250 } },
  ]
  for (const cmd of commands) {
    const result = executeCommand(model, cmd)
    if (!result.ok) throw new Error(result.error.message)
    model = { ...result.model, revision: asRevision(model.revision + 1) }
  }
  const { sheet, plan: view } = model.elements
  if (sheet?.kind !== 'sheet' || view?.kind !== 'view') throw new Error('Missing plan sheet')
  return { model, sheet, view }
}

it('waits for the on-screen cut before printing and resolves the saved cut independently of later display edits', async () => {
  const { model, sheet, view } = printablePlan()
  const initial = pendingCut()
  const later = answer('arch')
  const cut = jest.fn().mockReturnValueOnce(initial.pending).mockResolvedValue({
    ...later, json: async () => ({ backgrounds: (await later.json()).backgrounds.map(b => ({ ...b, label: 'new' })) }),
  })
  const port = { cut }
  const context = { projectReferenceIds: ['arch'], referenceRevision: '1' }
  const views = [view]
  const levels = modelLevels(model)
  const { result, rerender } = renderHook(
    (open: ViewElement[]) => useViewBackgroundsFrom(port, model.modelId, open, levels, context),
    { initialProps: views },
  )
  expect(result.current.backgrounds.plan).toEqual([])
  const printing = sheetPrintBackgrounds(port, model.modelId, model, sheet, context)
  await act(async () => { initial.release(answer('arch')) })
  expect((await printing).plan?.[0]?.plan.id).toBe('arch')
  expect(cut).toHaveBeenCalledTimes(1)
  rerender([plan(1500)])
  await waitFor(() => expect(result.current.states.plan).toMatchObject({ state: 'ready', drawn: ['new'] }))
  expect((await sheetPrintBackgrounds(port, model.modelId, model, sheet, context)).plan).toBe((await printing).plan)
  expect(cut).toHaveBeenCalledTimes(2)
})

it('reports a failed or skipped linked plan instead of printing a partial sheet and permits retry', async () => {
  const { model, sheet } = printablePlan()
  const cut = jest.fn().mockRejectedValueOnce(new Error('Cut timed out')).mockResolvedValueOnce({
    ...answer('arch'), json: async () => ({ backgrounds: [], skipped: [{ referenceId: 'arch', label: 'Architect', reason: 'Pick a storey' }] }),
  })
  const port = { cut }
  const print = () => sheetPrintBackgrounds(port, model.modelId, model, sheet, {})
  await expect(print()).rejects.toThrow(/Plan.*Cut timed out/)
  await expect(print()).rejects.toThrow(/Plan.*Architect.*Pick a storey/)
})

it('does not request links intentionally hidden on a saved plan', async () => {
  const { model, sheet } = printablePlan(true)
  const cut = jest.fn()
  await expect(sheetPrintBackgrounds({ cut }, model.modelId, model, sheet, { projectReferenceIds: ['arch'] })).resolves.toEqual({})
  expect(cut).not.toHaveBeenCalled()
})

it('names a failed, skipped or newly empty cut on the sheet and clears the notice after recovery', () => {
  const views = [plan(1200)]
  const ready = { state: 'ready', drawn: ['Arch'], notes: [], leftNothing: false } as const
  expect(sheetBackgroundNotice(views, { plan: { state: 'error', message: 'Timeout' } })).toMatch(/Plan.*Timeout/)
  expect(sheetBackgroundNotice(views, { plan: { ...ready, notes: [{ referenceId: 'arch', label: 'Arch', reason: 'Pick a storey' }] } })).toMatch(/Arch.*Pick a storey/)
  expect(sheetBackgroundNotice(views, { plan: { ...ready, leftNothing: true } })).toContain('No linked lines')
  expect(sheetBackgroundNotice(views, { plan: ready })).toBeUndefined()
  expect(sheetBackgroundNotice(views, {})).toBeUndefined()
})

it('reports absent visible links on the sheet and print path, even without a cut service, while accepting an empty plan', async () => {
  const { model, sheet, view } = printablePlan()
  const context = { projectReferenceIds: ['arch'] }
  const views = [view]
  const port = { cut: async () => ({ ...answer('arch'), json: async () => ({ backgrounds: [], skipped: [] }) }) }
  const { result } = renderHook(() => useViewBackgroundsFrom(port, model.modelId, views, [], context))
  await waitFor(() => expect(sheetBackgroundNotice(views, result.current.states)).toContain('did not return a plan'))
  for (const source of [undefined, port]) {
    await expect(sheetPrintBackgrounds(source, model.modelId, model, sheet, context)).rejects.toThrow(/Plan.*did not return a plan/)
  }
  const empty = { cut: async () => ({ ...answer('arch'), json: async () => ({
    backgrounds: [{ label: 'Arch', plan: { id: 'arch', layers: [], labels: [], bounds: {} } }],
  }) }) }
  expect((await sheetPrintBackgrounds(empty, model.modelId, model, sheet, context)).plan).toHaveLength(1)
})

it.each(['missing', 'skipped'])('retries a %s plan on print and clears the open sheet warning after recovery', async (kind) => {
  const { model, sheet, view } = printablePlan()
  const skipped = kind === 'skipped' ? [{ referenceId: 'arch', label: 'Architect', reason: 'Unavailable' }] : []
  const cut = jest.fn().mockResolvedValueOnce({
    ...answer('arch'), json: async () => ({ backgrounds: [], skipped }),
  }).mockResolvedValue(answer('arch'))
  const port = { cut }
  const context = { projectReferenceIds: ['arch'], referenceRevision: '1' }
  const views = [view]
  const levels = modelLevels(model)
  const { result } = renderHook(() => useViewBackgroundsFrom(port, model.modelId, views, levels, context))
  const notice = () => sheetBackgroundNotice(views, result.current.states)
  await waitFor(() => expect(notice()).toMatch(/Plan.*(did not return|Unavailable)/))
  await act(async () => {
    const printed = await sheetPrintBackgrounds(port, model.modelId, model, sheet, context)
    expect(printed.plan?.[0]?.plan.id).toBe('arch')
  })
  expect(notice()).toBeUndefined()
  expect(result.current.backgrounds.plan?.[0]?.plan.id).toBe('arch')
  await sheetPrintBackgrounds(port, model.modelId, model, sheet, context)
  expect(cut).toHaveBeenCalledTimes(2)
})
