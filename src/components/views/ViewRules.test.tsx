import { render, screen, fireEvent, within } from '@testing-library/react'
import { useWorkspaceStore } from '@/store/workspace'
import { parseDSL } from '@/lib/dsl'
import { ViewSwitcherPanel } from '@/components/layout/ViewSwitcher'

const DSL = `workspace {
    model {
        u = person "User"
        shop = softwareSystem "Shop" {
            web = container "Web" "" "React"
            db = container "DB" "" "PostgreSQL" {
                tags "Database"
            }
        }
        u -> web "Uses"
    }
    views {
        container shop "databases" "Databases" {
            include element.tag==Database
            include relationship==*
        }
        container shop "plain" "Plain" {
            include web
        }
    }
}
`

const noop = () => {}
const store = () => useWorkspaceStore.getState()
const rules = () => screen.getByRole('region', { name: 'View rules' })

beforeEach(() => {
  localStorage.clear()
  store().loadWorkspace(parseDSL(DSL).workspace)
  store().setActiveView('databases')
})

describe('view rules in the view switcher (TEA-326)', () => {
  it('marks smart views and lists the active view\'s rules with a live count', () => {
    render(<ViewSwitcherPanel onClose={noop} onShowCreateView={noop} />)
    expect(screen.getAllByLabelText('Smart view')).toHaveLength(1)
    const tag = within(rules()).getByText('include element.tag==Database').closest('li')!
    expect(within(tag).getByText('1')).toBeTruthy()
    // A rule c4hero cannot evaluate is shown, not dropped.
    const relationships = within(rules()).getByText('include relationship==*').closest('li')!
    expect(within(relationships).getByText('?')).toBeTruthy()
  })

  it('adds a rule, which brings in what it selects', () => {
    render(<ViewSwitcherPanel onClose={noop} onShowCreateView={noop} />)
    fireEvent.click(screen.getByRole('button', { name: 'Add a rule' }))
    fireEvent.change(screen.getByLabelText('New rule'), { target: { value: 'element.technology==React' } })
    expect(screen.getByRole('status').textContent).toContain('Selects 1 element')
    fireEvent.click(screen.getByRole('button', { name: 'Add rule' }))
    expect(store().workspace!.views.containerViews[0].includeRules).toContain('element.technology==React')
    expect(store().workspace!.views.containerViews[0].elements.map(e => e.id)).toContain('web')
  })

  it('refuses a word that is not an expression', () => {
    render(<ViewSwitcherPanel onClose={noop} onShowCreateView={noop} />)
    fireEvent.click(screen.getByRole('button', { name: 'Add a rule' }))
    fireEvent.change(screen.getByLabelText('New rule'), { target: { value: 'web' } })
    expect(screen.getByRole('status').textContent).toContain('Not an expression')
    expect((screen.getByRole('button', { name: 'Add rule' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('removes a rule and freezes the view', () => {
    render(<ViewSwitcherPanel onClose={noop} onShowCreateView={noop} />)
    fireEvent.click(screen.getByRole('button', { name: 'Remove rule include relationship==*' }))
    expect(store().workspace!.views.containerViews[0].includeRules).toEqual(['element.tag==Database'])
    fireEvent.click(screen.getByRole('button', { name: 'Freeze rules' }))
    expect(store().workspace!.views.containerViews[0].includeRules).toBeUndefined()
    expect(screen.queryByLabelText('Smart view')).toBeNull()
    // A view without rules shows no rules section until asked for one.
    expect(screen.queryByRole('region', { name: 'View rules' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Add a rule to view Databases' }))
    expect(within(rules()).getByText(/fixed list/)).toBeTruthy()
    expect(document.activeElement).toBe(screen.getByLabelText('New rule'))
  })
})
