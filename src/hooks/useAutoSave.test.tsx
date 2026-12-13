import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render } from '@testing-library/react'

vi.mock('@/lib/workspaceSave', () => ({
  isWorkspaceLinked: vi.fn(() => false),
  writeLinkedWorkspace: vi.fn(async () => true),
}))
vi.mock('@/lib/fileIO', () => ({ saveToLocalStorage: vi.fn() }))

import { isWorkspaceLinked, writeLinkedWorkspace } from '@/lib/workspaceSave'
import { useWorkspaceStore, hasUnsavedChanges } from '@/store/workspace'
import { parseDSL } from '@/lib/dsl'
import { useAutoSave } from './useAutoSave'

function Harness() { useAutoSave(); return null }

async function settle() {
  // debounce (1s) then the idle callback (setTimeout fallback, 50ms), then the write's promise
  await act(async () => { vi.advanceTimersByTime(1100); await Promise.resolve(); await Promise.resolve() })
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  vi.mocked(isWorkspaceLinked).mockReturnValue(false)
  vi.mocked(writeLinkedWorkspace).mockResolvedValue(true)
  useWorkspaceStore.getState().closeWorkspace()
})

afterEach(() => vi.useRealTimers())

describe('useAutoSave', () => {
  it('leaves an unlinked workspace marked unsaved (the disk watcher relies on it — TEA-339)', async () => {
    render(<Harness />)
    act(() => { useWorkspaceStore.getState().loadWorkspace(parseDSL('workspace "W" { model { u = person "U" } }').workspace) })
    act(() => { useWorkspaceStore.getState().updateWorkspaceMeta({ name: 'Renamed' }) })
    await settle()
    expect(writeLinkedWorkspace).not.toHaveBeenCalled()
    expect(hasUnsavedChanges(useWorkspaceStore.getState())).toBe(true)
  })

  it('writes a linked workspace and marks it saved only once the write succeeds', async () => {
    vi.mocked(isWorkspaceLinked).mockReturnValue(true)
    render(<Harness />)
    act(() => { useWorkspaceStore.getState().loadWorkspace(parseDSL('workspace "W" { model { u = person "U" } }').workspace) })
    act(() => { useWorkspaceStore.getState().setActiveWorkspaceFilename('w.dsl') })
    act(() => { useWorkspaceStore.getState().updateWorkspaceMeta({ name: 'Renamed' }) })
    await settle()
    expect(writeLinkedWorkspace).toHaveBeenCalled()
    expect(vi.mocked(writeLinkedWorkspace).mock.calls.at(-1)![1]).toBe('w.dsl')
    expect(useWorkspaceStore.getState().savedWorkspaceRef).toBe(useWorkspaceStore.getState().workspace)
    expect(hasUnsavedChanges(useWorkspaceStore.getState())).toBe(false)
  })

  it('keeps the workspace dirty when the linked write fails', async () => {
    vi.mocked(isWorkspaceLinked).mockReturnValue(true)
    vi.mocked(writeLinkedWorkspace).mockResolvedValue(false)
    render(<Harness />)
    act(() => { useWorkspaceStore.getState().loadWorkspace(parseDSL('workspace "W" { model { u = person "U" } }').workspace) })
    act(() => { useWorkspaceStore.getState().updateWorkspaceMeta({ name: 'Renamed' }) })
    await settle()
    expect(writeLinkedWorkspace).toHaveBeenCalled()
    expect(hasUnsavedChanges(useWorkspaceStore.getState())).toBe(true)
  })

  it('keeps an edit made while the write is in flight unsaved, then saves it (TEA-362)', async () => {
    vi.mocked(isWorkspaceLinked).mockReturnValue(true)
    let complete!: (ok: boolean) => void
    vi.mocked(writeLinkedWorkspace).mockImplementationOnce(() => new Promise<boolean>((resolve) => { complete = resolve }))
    render(<Harness />)
    act(() => { useWorkspaceStore.getState().loadWorkspace(parseDSL('workspace "W" { model { u = person "U" } }').workspace) })
    act(() => { useWorkspaceStore.getState().setActiveWorkspaceFilename('w.dsl') })
    act(() => { useWorkspaceStore.getState().updateWorkspaceMeta({ name: 'First' }) })
    await settle()
    expect(writeLinkedWorkspace).toHaveBeenCalledOnce()
    const written = vi.mocked(writeLinkedWorkspace).mock.calls[0][0]

    act(() => { useWorkspaceStore.getState().updateWorkspaceMeta({ name: 'Second' }) })
    await act(async () => { complete(true); await Promise.resolve() })
    // The finished write covered 'First' only.
    expect(useWorkspaceStore.getState().savedWorkspaceRef).toBe(written)
    expect(hasUnsavedChanges(useWorkspaceStore.getState())).toBe(true)

    await settle()
    expect(writeLinkedWorkspace).toHaveBeenCalledTimes(2)
    expect(hasUnsavedChanges(useWorkspaceStore.getState())).toBe(false)
  })

  it('writes the undone state back and reads as saved again after an undo (TEA-362)', async () => {
    vi.mocked(isWorkspaceLinked).mockReturnValue(true)
    render(<Harness />)
    act(() => { useWorkspaceStore.getState().loadWorkspace(parseDSL('workspace "W" { model { u = person "U" } }').workspace) })
    act(() => { useWorkspaceStore.getState().setActiveWorkspaceFilename('w.dsl') })
    act(() => { useWorkspaceStore.getState().updateWorkspaceMeta({ name: 'Renamed' }) })
    await settle()
    expect(hasUnsavedChanges(useWorkspaceStore.getState())).toBe(false)

    // The file now says 'Renamed'; undo puts 'W' back in memory only.
    act(() => { useWorkspaceStore.getState().undo() })
    expect(hasUnsavedChanges(useWorkspaceStore.getState())).toBe(true)
    await settle()
    expect(vi.mocked(writeLinkedWorkspace).mock.calls.at(-1)![0].name).toBe('W')
    expect(hasUnsavedChanges(useWorkspaceStore.getState())).toBe(false)

    // Redo after that save is an unsaved change again.
    act(() => { useWorkspaceStore.getState().redo() })
    expect(hasUnsavedChanges(useWorkspaceStore.getState())).toBe(true)
  })
})
