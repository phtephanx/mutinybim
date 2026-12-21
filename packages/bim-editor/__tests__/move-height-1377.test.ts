import type { ModelState } from '@permitzip/bim-kernel'
import { moveCommandFor } from '../src/editor/model-session'

// Fixed unit → riser → elbow → level run → terminal. Only the connectivity
// and direction of the pieces matter when building the editor command.
const link = (elementId: string, port: string) => ({ elementId, port })
const elements = {
  unit: { id: 'unit', kind: 'part', links: { top: link('riser', 'start') } },
  riser: {
    id: 'riser', kind: 'run_segment', start: { x: 0, y: 0, z: 508 }, end: { x: 0, y: 0, z: 3048 },
    branches: [], links: { start: link('unit', 'top'), end: link('bend', 'a') },
  },
  bend: {
    id: 'bend', kind: 'run_fitting',
    ports: [{ id: 'a', link: link('riser', 'end') }, { id: 'b', link: link('run', 'start') }],
  },
  run: {
    id: 'run', kind: 'run_segment', start: { x: 0, y: 0, z: 3048 }, end: { x: 3700, y: 0, z: 3048 },
    branches: [], links: { start: link('bend', 'b'), end: link('terminal', 'in') },
  },
  terminal: { id: 'terminal', kind: 'part', links: { in: link('run', 'end') } },
  wall: { id: 'wall', kind: 'wall' },
} as unknown as ModelState['elements']
const delta = { x: 0, y: 0 }

it('builds one vertical move for either a box or the whole run and leaves the riser free to stretch', () => {
  for (const ids of [['riser', 'run'], ['run', 'bend', 'riser'], ['run', 'bend', 'terminal']]) {
    expect(moveCommandFor({ elements }, ids, delta, -250)).toEqual({
      type: 'move_elements', ids: ['run', 'bend', 'terminal'], delta, dzMm: -250,
    })
  }
  expect(moveCommandFor({ elements }, ['riser'], delta, 250)).toMatch(/select the level run/i)
})

it('keeps other kinds selected, preserves plan moves and checks the expanded piece count', () => {
  const ids = ['run', 'wall']
  expect(moveCommandFor({ elements }, ids, delta, 250)).toMatchObject({ ids: ['run', 'bend', 'terminal', 'wall'] })
  expect(moveCommandFor({ elements }, ids, { x: 100, y: 0 })).toMatchObject({ ids })
  expect(moveCommandFor({ elements }, ids, { x: 100, y: 0 }, 250)).toMatchObject({ ids })
  const walls = Array.from({ length: 498 }, (_, i) => 'wall-' + i)
  const view = { elements: { ...elements, ...Object.fromEntries(walls.map((id) => [id, elements.wall!])) } }
  expect(moveCommandFor(view, ['run', ...walls], delta, 250)).toMatch(/501 pieces/)
})

it('keeps openings in the move so the kernel can check the full holes and carry doors with their host', () => {
  const view = { elements: {
    ...elements,
    door: { id: 'door', kind: 'opening', hostId: 'wall' },
    window: { id: 'window', kind: 'opening', hostId: 'wall' },
  } as unknown as ModelState['elements'] }
  const delta = { x: 500, y: 0 }
  for (const ids of [['door'], ['door', 'window'], ['wall', 'door'], ['door', 'terminal']]) {
    expect(moveCommandFor(view, ids, delta)).toEqual({ type: 'move_elements', ids, delta })
  }
})
