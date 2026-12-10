import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'
import ImportDialog from './ImportDialog'
import { useWorkspaceStore } from '@/store/workspace'
import { MAX_UNDO } from '@/store/workspace-types'
import { parseDSL } from '@/lib/dsl'

function renderDialog(position: 'center' | 'shade') {
  render(<ImportDialog position={position} onClose={vi.fn()} onImport={vi.fn()} />)
  return screen.getByRole('dialog', { name: 'Import PlantUML or Mermaid' })
}

describe('ImportDialog', () => {
  // Regression (TEA-332): DialogShell ships no default surface, so the centred variant
  // rendered transparent over the welcome screen — the page text showed
  // straight through the dialog body.
  it('gives the centred panel its own opaque surface', () => {
    const dialog = renderDialog('center')
    const style = dialog.getAttribute('style') ?? ''
    expect(style).toContain('background')
    expect(style).toContain('--color-bg-panel')
    expect(style).toContain('border')
  })

  it('leaves the shade variant to the .shade-panel class background', () => {
    const dialog = renderDialog('shade')
    expect(dialog.className).toContain('shade-panel')
    expect(dialog.getAttribute('style') ?? '').not.toContain('--color-bg-panel')
  })
})

describe('ImportDialog replace warning', () => {
  const PUML = '@startuml\nPerson(user, "User")\nSystem(sys, "System")\nRel(user, sys, "Uses")\n@enduml'
  const store = () => useWorkspaceStore.getState()

  /** Paste a diagram and ask to import it over the open workspace. */
  function askToReplace() {
    const dialog = renderDialog('center')
    fireEvent.change(dialog.querySelector('[data-import-source]')!, { target: { value: PUML } })
    fireEvent.click(dialog.querySelector('[data-import-confirm]')!)
    return dialog.querySelector('[data-import-replace]')!.textContent
  }

  beforeEach(() => {
    store().closeWorkspace()
    store().loadWorkspace(parseDSL('workspace "Open" { model { u = person "U" } }').workspace)
  })

  it('says nothing about unsaved changes for an untouched workspace', () => {
    expect(askToReplace()).toContain('Importing replaces the open diagram')
  })

  it('warns that an edit made after a save is lost, even with a full undo history (TEA-362)', () => {
    act(() => {
      for (let i = 0; i < MAX_UNDO + 3; i++) store().updateWorkspaceMeta({ name: `Edit ${i}` })
      store().markWorkspaceSaved(store().workspace!)
    })
    act(() => { store().updateWorkspaceMeta({ name: 'One more' }) })
    expect(store().undoStack).toHaveLength(MAX_UNDO)
    expect(askToReplace()).toContain('It has unsaved changes')
  })
})
