import '@testing-library/jest-dom'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { Button } from '../src/ui/button'
import { Item, ItemGroup } from '../src/ui/item'
import { Popover, PopoverContent, PopoverTrigger } from '../src/ui/popover'

describe('item lists', () => {
  test('every entry is a list item, and a clickable entry is still a button', () => {
    render(
      <ItemGroup aria-label="Parts">
        <Item>Wall<Item>Nested detail</Item></Item>
        <Item asChild><button type="button">Door</button></Item>
      </ItemGroup>,
    )
    const entries = within(screen.getByRole('list', { name: 'Parts' })).getAllByRole('listitem')
    expect(entries).toHaveLength(2)
    expect(within(entries[1]!).getByRole('button', { name: 'Door' })).toBeInTheDocument()
  })

  test('items outside a list, or in a list box, are not list items', () => {
    render(
      <>
        <Item>Alone</Item>
        <ItemGroup role="listbox" aria-label="Drawings"><Item role="option" aria-selected={false}>A-101</Item></ItemGroup>
      </>,
    )
    expect(screen.queryByRole('listitem')).not.toBeInTheDocument()
    expect(screen.getByRole('option', { name: 'A-101' })).toBeInTheDocument()
  })
})

test('a popover takes its trigger\'s name unless it has its own', () => {
  render(
    <>
      <Popover><PopoverTrigger asChild><Button aria-label="Appearance" /></PopoverTrigger><PopoverContent>Theme</PopoverContent></Popover>
      <Popover><PopoverTrigger>Handle</PopoverTrigger><PopoverContent aria-label="Edit width">Width</PopoverContent></Popover>
    </>,
  )
  fireEvent.click(screen.getByRole('button', { name: 'Appearance' }))
  expect(screen.getByRole('dialog', { name: 'Appearance' })).toBeInTheDocument()
  fireEvent.click(screen.getByText('Handle'))
  expect(screen.getByRole('dialog', { name: 'Edit width' })).toBeInTheDocument()
})

test('a popover names a date picker from the existing id of its slotted button', () => {
  render(
    <Popover>
      <PopoverTrigger asChild><Button id="issue-date" aria-label="Issue date">Pick a date</Button></PopoverTrigger>
      <PopoverContent>Calendar</PopoverContent>
    </Popover>,
  )
  const button = screen.getByRole('button', { name: 'Issue date' })
  fireEvent.click(button)
  expect(button).toHaveAttribute('id', 'issue-date')
  expect(screen.getByRole('dialog', { name: 'Issue date' })).toHaveAttribute('aria-labelledby', button.id)
})

test('a popover keeps an explicit trigger id and respects an explicit content label', () => {
  render(
    <>
      <span id="title">Widths</span>
      <Popover>
        <PopoverTrigger id="resize">Resize</PopoverTrigger>
        <PopoverContent aria-labelledby="title">Width</PopoverContent>
      </Popover>
    </>,
  )
  fireEvent.click(screen.getByText('Resize'))
  expect(screen.getByRole('dialog', { name: 'Widths' })).toHaveAttribute('aria-labelledby', 'title')
})
