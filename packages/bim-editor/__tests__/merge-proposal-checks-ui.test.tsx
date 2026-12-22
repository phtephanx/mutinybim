/** @jest-environment jsdom */
import '@testing-library/jest-dom'
import { render, screen } from '@testing-library/react'
import { DEFAULT_SETTINGS, planCommit, type Command, type ModelState } from '@permitzip/bim-kernel'
import { EditorHostProvider } from '../src/host'
import { createLocalEditorHost, jsonAnswer } from '../src/host/local'
import { ProposeMergeDialog } from '../src/editor/merge/ProposeMergeDialog'

/**
 * Propose merge › Automated checks: the clash, validation and Print Proof
 * findings over what the branch changed, shown before the parts. They inform
 * the review and leave the merge buttons as the approvals decide.
 */

const FT = 304.8
let seq = 0

function commit(model: ModelState, command: Command): { model: ModelState; ids: string[] } {
  seq += 1
  const d = planCommit(model, [], { idempotencyKey: `checks-ui-${seq}-key`, baseRevision: model.revision, actor: { id: 'u', name: 'U', kind: 'human' }, command })
  if (!d.ok) throw new Error(d.error.message)
  return { model: d.model, ids: [...d.changeset.elements.map((e) => e.id as string), ...(d.changeset.removedIds ?? []).map(String)] }
}

function branchModel(): { model: ModelState; changed: string[] } {
  let model: ModelState = { modelId: 'site', revision: 0 as ModelState['revision'], elements: {}, connections: [], settings: DEFAULT_SETTINGS }
  model = commit(model, { type: 'create_level', levelId: 'lvl-1', name: 'Level 1', elevationMm: 0 }).model
  const duct = (idPrefix: string, kind: 'supply_air' | 'return_air', pts: [number, number][]) => commit(model, {
    type: 'route_run', idPrefix, levelId: 'lvl-1', domain: 'duct', size: { shape: 'rect', width: 20 * 25.4, height: 12 * 25.4 }, elevationMm: 9 * FT,
    system: { id: `sys-${kind}`, kind, name: kind }, points: pts.map(([x, y]) => ({ x: x * FT, y: y * FT })),
  })
  let r = duct('sa1', 'supply_air', [[10, 10], [50, 10]])
  model = r.model
  const changed = [...r.ids]
  r = duct('ra1', 'return_air', [[30, 0], [30, 30]])
  model = r.model
  changed.push(...r.ids)
  r = commit(model, { type: 'create_sheet', sheetId: 'sheet-long', number: 'M-711', name: 'STUDY', fields: { client: 'Regional Data Center Operations, Mechanical Infrastructure and Facilities Planning Division' } })
  model = r.model
  changed.push(...r.ids)
  return { model, changed }
}

function open(model: ModelState, changed: readonly string[], mainHead = 1) {
  const local = createLocalEditorHost({ authorityUrl: 'ws://127.0.0.1:3095/sync' })
  const part = { discipline: 'mechanical', elementIds: changed, responsibilityIds: [], approvers: ['Rao'], lastChangedRevision: model.revision, deltaDigest: 'd'.repeat(64) }
  const preview = { branchId: 'b', branchName: 'Option', baseRevision: 1, branchHead: model.revision, mainHead, parts: [part], conflicts: [], alreadyOnMain: 0 }
  const host = { ...local, data: { ...local.data, responsibilities: { ...local.data.responsibilities!,
    merges: async () => jsonAnswer({ modelId: 'site', viewerId: 'u', powers: { canName: false, canApprove: true, canPropose: true }, proposals: [] }),
  } } }
  render(
    <EditorHostProvider host={host}>
      <ProposeMergeDialog open onOpenChange={jest.fn()} model={model} projectId="site" branchId="b" blockedReason={null}
        requestPreview={async () => preview as never} requestApply={jest.fn()} />
    </EditorHostProvider>,
  )
}

test('shows the clash and the title block error the branch makes, by severity, without blocking the proposal', async () => {
  const { model, changed } = branchModel()
  open(model, changed)
  const panel = await screen.findByTestId('propose-merge-checks')
  expect(await screen.findByTestId('propose-merge-checks-words')).toHaveTextContent(/clash/)
  expect(panel).toHaveTextContent(/\d+ errors?/)
  expect(screen.getByTestId('propose-merge-check-sheet')).toHaveTextContent('M-711')
  const findings = screen.getAllByTestId('propose-merge-check-finding').map((li) => li.textContent ?? '')
  expect(findings.some((t) => /Clashes/.test(t))).toBe(true)
  expect(findings.some((t) => /Print Proof M-711/.test(t))).toBe(true)
  expect(panel).toHaveTextContent('Checks don’t prevent a proposal. If the target branch requires checks, fix errors and refresh the proposal before merging.')
  // Required checks can block a merge while leaving the proposal available.
  expect(screen.getByTestId('propose-merge-propose')).toBeEnabled()
})

test('a branch with nothing to flag says so', async () => {
  const { model } = branchModel()
  open(model, ['lvl-1'], 7)
  expect(await screen.findByTestId('propose-merge-checks-clean')).toHaveTextContent('No findings')
  const panel = screen.getByTestId('propose-merge-checks')
  expect(panel).toHaveTextContent('Source branch r' + model.revision + ' only')
  expect(panel).toHaveTextContent('target r7')
  expect(panel).toHaveTextContent('Rebase')
})

test('a removal alone needs manual review and has no clean result for any check', async () => {
  const { model } = branchModel()
  open(model, ['removed-wall'])
  await screen.findByTestId('propose-merge-checks-words')
  const panel = screen.getByTestId('propose-merge-checks')
  expect(panel).toHaveTextContent('Review removals')
  expect(screen.queryByTestId('propose-merge-checks-clean')).toBeNull()
  expect(screen.queryByRole('list', { name: 'Checks' })).toBeNull()
  expect(screen.getByTestId('propose-merge-propose')).toBeEnabled()
})

test('a removal alongside checked work keeps the actual findings visible', async () => {
  const { model, changed } = branchModel()
  open(model, [...changed, 'removed-wall'])
  await screen.findByTestId('propose-merge-checks-words')
  const panel = screen.getByTestId('propose-merge-checks')
  expect(panel).toHaveTextContent('Review removals')
  expect(panel).toHaveTextContent(/\d+ errors?/)
  expect(screen.getByTestId('propose-merge-check-sheet')).toHaveTextContent('M-711')
})

test('reports incomplete checks when Print Proof fails without blocking proposal review', async () => {
  const { model } = branchModel()
  const broken = { ...model, elements: { ...model.elements, 'sheet-long': { ...model.elements['sheet-long'], viewIds: null } } } as unknown as ModelState
  open(broken, ['lvl-1'])
  await screen.findByTestId('propose-merge-checks-words')
  expect(screen.queryByTestId('propose-merge-checks-clean')).toBeNull()
  expect(screen.getByTestId('propose-merge-checks')).toHaveTextContent(/incomplete/i)
  expect(screen.getByTestId('propose-merge-propose')).toBeEnabled()
})

test('checks the final title block after eight other sheets', async () => {
  let { model } = branchModel()
  const ids = ['sheet-long']
  for (let i = 0; i < 8; i++) {
    const sheetId = 'earlier-' + i
    model = commit(model, { type: 'create_sheet', sheetId, number: 'G-' + (100 + i), name: 'PLAN' }).model
    ids.push(sheetId)
  }
  open(model, ids)
  const words = await screen.findByTestId('propose-merge-checks-words')
  expect(words).toHaveTextContent('9 sheets')
  expect(screen.getByTestId('propose-merge-check-sheet')).toHaveTextContent('M-711')
  expect(screen.getByTestId('propose-merge-checks')).not.toHaveTextContent('Incomplete')
})
