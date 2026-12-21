/**
 * @jest-environment jsdom
 */
import { render, screen } from '@testing-library/react'
import { MutinyThemeProvider, type MutinyThemeAdapter } from '@permitzip/bim-ui'
import { ProjectBar, ToolDock } from '../src/editor/ribbon/Studio'
import type { RibbonTab } from '../src/editor/ribbon/types'

const TABS: readonly RibbonTab[] = [
  { id: 'model', label: 'Model', groups: [] },
  { id: 'views', label: 'Views', groups: [] },
]

const hostTheme: MutinyThemeAdapter = () => ({
  id: 'host-custom',
  colors: {
    surface: '#111622',
    panel: '#161d2c',
    border: '#253047',
    text: '#f1f5f9',
    muted: '#94a3b8',
    accent: '#e11d48',
    accentForeground: '#ffffff',
  },
})

describe('Studio chrome host theming', () => {
  it('inherits host theme tokens, omits forced dark class, hides palette switcher, and uses theme-aware vector icon when embedded', () => {
    const { container } = render(
      <MutinyThemeProvider presentation="embedded" initialStudioPreset="mutiny" adapter={hostTheme} colorScheme="light">
        <ProjectBar status={null}>
          <span>Project</span>
        </ProjectBar>
        <ToolDock tabs={TABS} value="model" onValueChange={() => {}} quick={[]} openLibrary={() => {}} />
      </MutinyThemeProvider>,
    )

    const root = container.querySelector<HTMLElement>('[data-mutiny-root]')!
    const nav = screen.getByRole('navigation', { name: 'Tool groups' })
    const bar = screen.getByText('Project').closest('div')?.parentElement as HTMLElement

    expect(root.style.getPropertyValue('--mutiny-accent')).toBe('#e11d48')
    expect(nav).not.toHaveClass('dark')
    expect(bar).not.toHaveClass('dark')
    expect(nav.style.getPropertyValue('--mutiny-accent')).toBe('')
    expect(bar.style.getPropertyValue('--mutiny-panel')).toBe('')
    expect(screen.queryByRole('button', { name: 'Appearance' })).toBeNull()
    // Theme-aware vector crate uses var(--mutiny-accent) rather than a static yellow raster/SVG URL.
    expect(screen.getByRole('button', { name: 'About MutinyBIM' }).querySelector('svg')).not.toBeNull()
    expect(screen.getByRole('button', { name: 'About MutinyBIM' }).querySelector('img')).toBeNull()
  })

  it('keeps standalone dark Studio chrome and the workspace palette switcher', () => {
    render(
      <MutinyThemeProvider presentation="standalone" initialStudioPreset="mutiny" colorScheme="light">
        <ProjectBar status={null}>
          <span>Project</span>
        </ProjectBar>
        <ToolDock tabs={TABS} value="model" onValueChange={() => {}} quick={[]} openLibrary={() => {}} />
      </MutinyThemeProvider>,
    )

    const nav = screen.getByRole('navigation', { name: 'Tool groups' })
    const bar = screen.getByText('Project').closest('div')?.parentElement as HTMLElement

    expect(nav).toHaveClass('dark')
    expect(bar).toHaveClass('dark')
    expect(nav.style.getPropertyValue('--mutiny-accent')).toBe('#D7E620')
    expect(bar.style.getPropertyValue('--mutiny-panel')).toBe('#171B1C')
    expect(screen.getByRole('button', { name: 'Appearance' })).toBeInTheDocument()
  })
})
