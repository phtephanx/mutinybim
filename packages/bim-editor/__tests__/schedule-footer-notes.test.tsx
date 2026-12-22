/** @jest-environment jsdom */
import '@testing-library/jest-dom'
import { fireEvent, render, screen } from '@testing-library/react'
import { ScheduleFooterNotes } from '../src/editor/schedules/ScheduleFooterNotes'

const notes = ['By contractor', 'Verify on site']

function setup(initial = notes) {
  const submit = jest.fn((_command: unknown): string | null => null)
  const panel = (next: string[], blocked: string | null = null) => (
    <ScheduleFooterNotes viewId="schedule" submit={submit} notes={next} blocked={blocked} />
  )
  const { rerender } = render(panel(initial))
  return { submit, update: (next: string[], blocked: string | null = null) => rerender(panel(next, blocked)) }
}

const edit = (value: string) => {
  const field = screen.getByRole('textbox')
  fireEvent.change(field, { target: { value } })
  fireEvent.keyDown(field, { key: 'Enter' })
}

test('adds, edits and removes notes inline, sending only guarded kernel steps', () => {
  const { submit, update } = setup([])
  fireEvent.click(screen.getByRole('button', { name: 'Add note' }))
  edit(' First ')
  update(notes)
  fireEvent.click(screen.getByText(notes[0]!))
  expect(screen.getByRole('textbox')).toHaveFocus()
  fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape' })
  fireEvent.click(screen.getByText(notes[1]!))
  edit('Verify on delivery')
  fireEvent.click(screen.getByRole('button', { name: 'Remove footer note 1' }))
  const command = (step: unknown) => ({ type: 'edit_schedule', viewId: 'schedule', steps: [step] })
  expect(submit.mock.calls.map(call => call[0])).toEqual([
    command({ op: 'set_footer_notes', notes: ['First'], expectedNotes: [] }),
    command({ op: 'patch_footer_note', index: 1, replace: [{ old: notes[1], new: 'Verify on delivery' }], expectedNotes: notes }),
    command({ op: 'remove_footer_note', index: 0, expectedNotes: notes }),
  ])
})

test('keeps a refused draft and blocks a stale or revoked save', () => {
  const { submit, update } = setup()
  fireEvent.click(screen.getByText(notes[0]!))
  edit(' ')
  expect(screen.getByRole('alert')).toHaveTextContent('Enter a note')
  edit('a'.repeat(301))
  expect(screen.getByRole('alert')).toHaveTextContent('300')
  submit.mockReturnValueOnce('Locked by another editor')
  edit('My draft')
  expect(screen.getByRole('alert')).toHaveTextContent('Locked by another editor')
  expect(screen.getByRole('textbox')).toHaveValue('My draft')
  update(['Their edit'])
  expect(screen.getByText('Their edit')).toBeInTheDocument()
  expect(screen.getByRole('textbox')).toHaveValue('My draft')
  fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' })
  update(notes, 'View only')
  expect(screen.getByRole('textbox')).toHaveAttribute('readonly')
  fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' })
  fireEvent.click(screen.getByText('Cancel'))
  expect(screen.queryByRole('button')).toBeNull()
  expect(submit).toHaveBeenCalledTimes(1)
})
