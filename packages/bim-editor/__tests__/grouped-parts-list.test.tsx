import '@testing-library/jest-dom'
import { render, screen } from '@testing-library/react'
import { builtinPartTypes, partGroupName } from '@permitzip/bim-kernel'
import type { CatalogEntry } from '../src/editor/model-session'
import { groupPreferredParts } from '../src/editor/parts-list/group-parts'
import { GroupedPartsList } from '../src/editor/parts-list/GroupedPartsList'

jest.mock('../src/editor/parts-list/PartPreview', () => ({ PartPreview: () => null }))

function catalogEntries(): readonly CatalogEntry[] {
  return builtinPartTypes().map((entry) => ({
    typeId: entry.id,
    definition: entry.definition,
    categoryLabel: entry.definition.category,
    inModel: false,
  }))
}

function idsIn(groups: ReturnType<typeof groupPreferredParts>): string[] {
  return groups.flatMap((g) => g.families.flatMap((f) => f.types.map((t) => t.typeId)))
}

describe('GroupedPartsList starter search fallback', () => {
  const entries = catalogEntries()

  test('normal browsing and general searches keep sourced products over replaced starters', () => {
    const browsed = new Set(idsIn(groupPreferredParts(entries, '')))
    expect(browsed.has('builtin:rtu-5-ton@3')).toBe(false)
    expect(browsed.has('builtin:supply-diffuser-24@1')).toBe(false)
    expect(browsed.has('builtin:water-closet-floor@1')).toBe(false)
    expect(browsed.has('builtin:panelboard-225@1')).toBe(false)

    const general = new Set(idsIn(groupPreferredParts(entries, 'rooftop')))
    expect(general.size).toBeGreaterThan(0)
    expect(general.has('builtin:rtu-5-ton@3')).toBe(false)
  })

  test.each([
    'builtin:rtu-5-ton@3',
    'builtin:supply-diffuser-24@1',
    'builtin:water-closet-floor@1',
    'builtin:lavatory-wall@1',
    'builtin:panelboard-225@1',
    'builtin:makeup-air-unit-480@2',
    'builtin:duplex-receptacle@1',
  ])('explicit search by starter name reaches %s across trades', (typeId) => {
    const entry = entries.find((e) => e.typeId === typeId)
    expect(entry).toBeDefined()
    const query = `${partGroupName(entry!.definition)} ${entry!.definition.typeName}`
    const matched = idsIn(groupPreferredParts(entries, query))
    expect(matched).toContain(typeId)

    const { unmount } = render(
      <GroupedPartsList
        entries={entries}
        filter={query}
        onClearFilter={jest.fn()}
        selectedTypeId={null}
        onSelectType={jest.fn()}
      />,
    )
    expect(screen.getByTestId(`part-type-${typeId}`)).toBeInTheDocument()
    unmount()
  })
})
