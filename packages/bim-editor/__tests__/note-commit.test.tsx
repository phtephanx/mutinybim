import { fireEvent, render, screen } from '@testing-library/react'
import { NoteEditor } from '../src/editor/views-sheets/notes/NoteEditor'
import { TooltipProvider } from '../src/ui/tooltip'

const styled = [{ align: 'right' as const, runs: [{ text: 'Level 1', bold: true, size: 3 }] }]

test.each([
  { keys: { key: 'Escape' }, initial: styled },
  { keys: { key: 'Enter', ctrlKey: true }, initial: styled },
  { keys: { key: 'Enter', metaKey: true }, initial: styled },
  { keys: { key: 'Escape' }, initial: [{ runs: [] }] },
])(
  'keyboard commit preserves note contents for %j',
  async ({ keys, initial }) => {
    const onCommit = jest.fn()
    render(<TooltipProvider>
      <NoteEditor origin={{ x: 0, y: 0 }} rotation={0} width={100} height={null}
        paper={{ x: 420, y: 297 }} pxPerMm={2} size={2} lineSpacing={1}
        initial={initial} overflow={false} onDraft={jest.fn()} onCommit={onCommit} onDiscard={jest.fn()} />
    </TooltipProvider>)
    const input = await screen.findByTestId('note-editor')
    fireEvent.keyDown(input, keys)
    expect(onCommit).toHaveBeenCalledTimes(1)
    expect(onCommit).toHaveBeenCalledWith(initial)
  },
)
