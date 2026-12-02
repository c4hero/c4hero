import { describe, it, expect, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import PerspectivesEditor from './PerspectivesEditor'
import { useWorkspaceStore } from '@/store/workspace'
import { createBigBankSample } from '@/lib/templates/bigBank'

describe('PerspectivesEditor', () => {
  beforeEach(() => {
    useWorkspaceStore.getState().loadWorkspace(createBigBankSample())
  })

  it('adds, edits, removes perspectives and toggles the canvas lens', () => {
    let current = [{ name: 'Security', description: 'OAuth2', value: 'High' }]
    const onUpdate = (next: typeof current | undefined) => {
      current = next ?? []
    }

    const { rerender } = render(<PerspectivesEditor perspectives={current} onUpdate={onUpdate} />)

    expect(screen.getByText('Security')).toBeTruthy()
    expect(screen.getByText('OAuth2')).toBeTruthy()
    expect(screen.getByText('High')).toBeTruthy()

    // Toggle Perspective Lens
    fireEvent.click(screen.getByLabelText('View Security lens on canvas'))
    expect(useWorkspaceStore.getState().activePerspective).toBe('Security')
    fireEvent.click(screen.getByLabelText('Turn off Security lens'))
    expect(useWorkspaceStore.getState().activePerspective).toBeNull()

    // Add a new perspective
    fireEvent.click(screen.getByRole('button', { name: /add perspective/i }))
    fireEvent.change(screen.getByLabelText('Perspective name'), { target: { value: 'Cost' } })
    fireEvent.change(screen.getByLabelText('Perspective description'), { target: { value: 'Cluster spend' } })
    fireEvent.change(screen.getByLabelText('Perspective value'), { target: { value: '$1.2k/mo' } })
    fireEvent.click(screen.getByLabelText('Add perspective'))

    expect(current).toEqual([
      { name: 'Security', description: 'OAuth2', value: 'High' },
      { name: 'Cost', description: 'Cluster spend', value: '$1.2k/mo' },
    ])

    // Rerender with updated list and edit Cost
    rerender(<PerspectivesEditor perspectives={current} onUpdate={onUpdate} />)
    fireEvent.click(screen.getByLabelText('Edit Cost perspective'))
    fireEvent.change(screen.getByLabelText('Edit perspective value'), { target: { value: '$900/mo' } })
    fireEvent.click(screen.getByLabelText('Save perspective'))

    expect(current).toEqual([
      { name: 'Security', description: 'OAuth2', value: 'High' },
      { name: 'Cost', description: 'Cluster spend', value: '$900/mo' },
    ])

    // Remove Security
    rerender(<PerspectivesEditor perspectives={current} onUpdate={onUpdate} />)
    fireEvent.click(screen.getByLabelText('Remove Security perspective'))
    expect(current).toEqual([{ name: 'Cost', description: 'Cluster spend', value: '$900/mo' }])
  })

  it('hides edit and add controls when disabled but still allows toggling lens', () => {
    const items = [{ name: 'Security', description: 'mTLS' }]
    render(<PerspectivesEditor targetKey="el-1" perspectives={items} onUpdate={() => {}} disabled />)
    expect(screen.queryByRole('button', { name: /add perspective/i })).toBeNull()
    expect(screen.queryByLabelText('Edit Security perspective')).toBeNull()
    fireEvent.click(screen.getByLabelText('View Security lens on canvas'))
    expect(useWorkspaceStore.getState().activePerspective).toBe('Security')
  })

  it('discards an open edit draft when the selected target changes', () => {
    const trackingPerspectives = [{ name: 'Reliability', description: '99.95% SLA', value: 'High' }]
    let webAppPerspectives = [{ name: 'Performance', description: 'TTFB < 100ms', value: '100ms' }]

    const { rerender } = render(
      <PerspectivesEditor
        targetKey="tracking-api"
        perspectives={trackingPerspectives}
        onUpdate={() => {}}
      />,
    )

    // Begin editing Tracking API's perspective
    fireEvent.click(screen.getByLabelText('Edit Reliability perspective'))
    expect(screen.getByLabelText('Edit perspective name')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Edit perspective description'), { target: { value: 'Unsaved draft' } })

    // Switch selection to Web App while edit is still open
    rerender(
      <PerspectivesEditor
        targetKey="web-app"
        perspectives={webAppPerspectives}
        onUpdate={(next) => { webAppPerspectives = next ?? [] }}
      />,
    )

    // Edit form must be closed and Web App's perspective intact
    expect(screen.queryByLabelText('Save perspective')).toBeNull()
    expect(screen.getByText('Performance')).toBeTruthy()
    expect(screen.queryByText('Reliability')).toBeNull()
    expect(webAppPerspectives).toEqual([{ name: 'Performance', description: 'TTFB < 100ms', value: '100ms' }])
  })

  it('requires a non-empty description even when value is provided', () => {
    let saved = false
    render(
      <PerspectivesEditor
        targetKey="el-1"
        perspectives={[{ name: 'Latency', description: 'p99 under 80ms', value: '80ms' }]}
        onUpdate={() => { saved = true }}
      />,
    )

    // Add form: value alone cannot save
    fireEvent.click(screen.getByRole('button', { name: /add perspective/i }))
    fireEvent.change(screen.getByLabelText('Perspective name'), { target: { value: 'Cost' } })
    fireEvent.change(screen.getByLabelText('Perspective value'), { target: { value: '$500/mo' } })
    const addBtn = screen.getByLabelText('Add perspective') as HTMLButtonElement
    expect(addBtn.disabled).toBe(true)
    fireEvent.click(addBtn)
    expect(saved).toBe(false)

    // Edit form: clearing description disables Save even when value remains
    fireEvent.click(screen.getByLabelText('Edit Latency perspective'))
    fireEvent.change(screen.getByLabelText('Edit perspective description'), { target: { value: '   ' } })
    const saveBtn = screen.getByLabelText('Save perspective') as HTMLButtonElement
    expect(saveBtn.disabled).toBe(true)
    fireEvent.click(saveBtn)
    expect(saved).toBe(false)
  })

  it('keeps an edited perspective in its place', () => {
    let current = [
      { name: 'Security', description: 'OAuth2', value: 'High' },
      { name: 'Performance', description: 'p99 under 120 ms' },
      { name: 'Reliability', description: 'Multi-AZ' },
    ]
    render(<PerspectivesEditor targetKey="el-1" perspectives={current} onUpdate={(next) => { current = next ?? [] }} />)

    fireEvent.click(screen.getByLabelText('Edit Security perspective'))
    fireEvent.change(screen.getByLabelText('Edit perspective description'), { target: { value: 'OIDC' } })
    fireEvent.click(screen.getByLabelText('Save perspective'))

    expect(current.map((p) => p.name)).toEqual(['Security', 'Performance', 'Reliability'])
    expect(current[0]).toEqual({ name: 'Security', description: 'OIDC', value: 'High' })
  })

  it('renames a perspective in place and drops a cleared value', () => {
    let current = [
      { name: 'Security', description: 'OAuth2', value: 'High' },
      { name: 'Cost', description: 'Cluster spend' },
    ]
    render(<PerspectivesEditor targetKey="el-1" perspectives={current} onUpdate={(next) => { current = next ?? [] }} />)

    fireEvent.click(screen.getByLabelText('Edit Security perspective'))
    fireEvent.change(screen.getByLabelText('Edit perspective name'), { target: { value: 'Compliance' } })
    fireEvent.change(screen.getByLabelText('Edit perspective value'), { target: { value: '  ' } })
    fireEvent.click(screen.getByLabelText('Save perspective'))

    expect(current).toEqual([
      { name: 'Compliance', description: 'OAuth2' },
      { name: 'Cost', description: 'Cluster spend' },
    ])
  })

  it('refuses to rename a perspective to a name another one already has', () => {
    const items = [
      { name: 'Security', description: 'OAuth2' },
      { name: 'Cost', description: 'Cluster spend' },
    ]
    const updates: unknown[] = []
    render(<PerspectivesEditor targetKey="el-1" perspectives={items} onUpdate={(next) => updates.push(next)} />)

    fireEvent.click(screen.getByLabelText('Edit Cost perspective'))
    const nameInput = screen.getByLabelText('Edit perspective name')
    fireEvent.change(nameInput, { target: { value: ' security ' } })

    expect(screen.getByRole('alert').textContent).toContain('already a Security perspective')
    expect((screen.getByLabelText('Save perspective') as HTMLButtonElement).disabled).toBe(true)
    fireEvent.keyDown(nameInput, { key: 'Enter' })
    expect(updates).toEqual([])

    // Its own name in another case is not a clash.
    fireEvent.change(nameInput, { target: { value: 'COST' } })
    expect(screen.queryByRole('alert')).toBeNull()
    fireEvent.click(screen.getByLabelText('Save perspective'))
    expect(updates).toEqual([[
      { name: 'Security', description: 'OAuth2' },
      { name: 'COST', description: 'Cluster spend' },
    ]])
  })

  it('refuses to add a perspective whose name is already used', () => {
    const items = [{ name: 'Security', description: 'OAuth2', value: 'High' }]
    const updates: unknown[] = []
    render(<PerspectivesEditor targetKey="el-1" perspectives={items} onUpdate={(next) => updates.push(next)} />)

    fireEvent.click(screen.getByRole('button', { name: /add perspective/i }))
    const nameInput = screen.getByLabelText('Perspective name')
    fireEvent.change(nameInput, { target: { value: 'security' } })
    fireEvent.change(screen.getByLabelText('Perspective description'), { target: { value: 'Replaces the old text' } })

    expect(screen.getByRole('alert').textContent).toContain('already a Security perspective')
    expect((screen.getByLabelText('Add perspective') as HTMLButtonElement).disabled).toBe(true)
    fireEvent.keyDown(nameInput, { key: 'Enter' })
    expect(updates).toEqual([])
  })
})
