import '@testing-library/jest-dom'
import { useState } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { asElementId, builtinPartTypes, partGroupName, type Level } from '@permitzip/bim-kernel'
import type { CatalogEntry } from '../src/editor/model-session'
import { PartsPanel } from '../src/editor/PartsPanel'

jest.mock('../src/editor/parts-list/PartPreview', () => ({ PartPreview: () => null }))

const LEVELS: readonly Level[] = [
  { id: asElementId('lvl-1'), kind: 'level', version: 1, authoredRev: {}, name: 'Level 1', elevationMm: 0 },
]

function catalogEntries(): readonly CatalogEntry[] {
  return builtinPartTypes().map((entry) => ({
    typeId: entry.id,
    definition: entry.definition,
    categoryLabel: entry.definition.category,
    inModel: false,
  }))
}

function StatefulPartsPanel({ entries, onEditPart }: { entries: readonly CatalogEntry[]; onEditPart?: (entry: CatalogEntry) => void }) {
  const [selected, setSelected] = useState<CatalogEntry | null>(null)
  return (
    <PartsPanel
      catalog={entries}
      levels={LEVELS}
      selectedTypeId={selected?.typeId ?? null}
      selectedPart={selected}
      onSelectType={setSelected}
      levelId="lvl-1"
      onLevel={jest.fn()}
      heightFt="9"
      onHeight={jest.fn()}
      onAddLevel={jest.fn(() => null)}
      onStop={jest.fn()}
      onEditPart={onEditPart}
    />
  )
}

describe('PartsPanel stable selection slot', () => {
  const entries = catalogEntries()

  function findRow(typeId: string) {
    const entry = entries.find((e) => e.typeId === typeId)
    if (!entry) throw new Error(`Missing starter part ${typeId}`)
    const query = `${partGroupName(entry.definition)} ${entry.definition.typeName}`
    fireEvent.change(screen.getByRole('textbox', { name: 'Search parts' }), { target: { value: query } })
    return screen.getByTestId(`part-type-${typeId}`)
  }

  test('with no edit permission, the panel explains why the editor is unavailable', () => {
    render(<StatefulPartsPanel entries={entries} />)
    expect(screen.getByTestId('placing-part-slot')).not.toHaveTextContent(/double-click to edit/i)
    const typeId = 'builtin:supply-diffuser-24@1'
    const row = findRow(typeId)
    expect(screen.queryByTestId(`edit-part-${typeId}`)).toBeNull()
    expect(row.title).not.toMatch(/open in the part editor/i)
    fireEvent.doubleClick(row)
    expect(screen.getByTestId('part-edit-notice')).toHaveTextContent("You can't change parts in this model")
  })

  test.each([
    'builtin:supply-diffuser-24@1',
    'builtin:water-closet-floor@1',
  ])('selecting and double-clicking %s keeps the slot height fixed and opens the editor', (typeId) => {
    const onEditPart = jest.fn()
    render(<StatefulPartsPanel entries={entries} onEditPart={onEditPart} />)

    const slotBefore = screen.getByTestId('placing-part-slot')
    expect(slotBefore).toHaveClass('h-16', 'shrink-0')
    expect(screen.queryByTestId('placing-part')).toBeNull()

    const row = findRow(typeId)
    fireEvent.click(row)
    expect(row).toHaveAttribute('aria-pressed', 'true')
    expect(onEditPart).not.toHaveBeenCalled()
    expect(screen.getByTestId('placing-part-slot')).toBe(slotBefore)
    expect(screen.getByTestId('placing-part')).toBeInTheDocument()

    fireEvent.doubleClick(row)
    expect(onEditPart).toHaveBeenCalledTimes(1)
    expect(onEditPart.mock.calls[0]?.[0]?.typeId).toBe(typeId)
  })
})
