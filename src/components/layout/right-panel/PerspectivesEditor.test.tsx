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
    render(<PerspectivesEditor perspectives={items} onUpdate={() => {}} disabled />)
    expect(screen.queryByRole('button', { name: /add perspective/i })).toBeNull()
    expect(screen.queryByLabelText('Edit Security perspective')).toBeNull()
    fireEvent.click(screen.getByLabelText('View Security lens on canvas'))
    expect(useWorkspaceStore.getState().activePerspective).toBe('Security')
  })
})
