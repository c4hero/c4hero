/** @vitest-environment jsdom */
import { act, renderHook } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { useKeyboardShortcuts } from './useKeyboardShortcuts'
import { useWorkspaceStore, hasUnsavedChanges } from '@/store/workspace'
import { parseDSL } from '@/lib/dsl'
import { saveDSLFile, writeSidecarToHandle } from '@/lib/fileIO'
import { isWorkspaceLinked, writeLinkedWorkspace } from '@/lib/workspaceSave'

vi.mock('@xyflow/react', () => ({ useReactFlow: () => { throw new Error('not in flow') } }))
vi.mock('@/lib/fileIO', () => ({
  saveDSLFile: vi.fn(), writeSidecarToHandle: vi.fn().mockResolvedValue(true), openDSLFile: vi.fn(),
}))
vi.mock('@/lib/workspaceSave', () => ({ isWorkspaceLinked: vi.fn(() => false), writeLinkedWorkspace: vi.fn() }))

const store = () => useWorkspaceStore.getState()
const unsaved = () => hasUnsavedChanges(store())
async function pressSave() {
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true }))
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(isWorkspaceLinked).mockReturnValue(false)
  useWorkspaceStore.getState().loadWorkspace(parseDSL('workspace {\n model {\n s = softwareSystem "System"\n }\n}').workspace)
})

it.each([true, false])('waits for the DSL save result before writing layout (success: %s)', async success => {
  let finish!: (result: boolean) => void
  vi.mocked(saveDSLFile).mockReturnValue(new Promise(resolve => { finish = resolve }))
  renderHook(() => useKeyboardShortcuts())
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true }))
  })
  expect(saveDSLFile).toHaveBeenCalledOnce()
  expect(writeSidecarToHandle).not.toHaveBeenCalled()
  await act(async () => { finish(success) })
  expect(writeSidecarToHandle).toHaveBeenCalledTimes(success ? 1 : 0)
  if (success) expect(JSON.parse(vi.mocked(writeSidecarToHandle).mock.calls[0][0])).toEqual({ version: 1, views: {} })
})

// TEA-362: every save path tells the store which object it wrote, so the save
// dot, the disk watcher and the replace warnings agree after Ctrl/Cmd+S.
it.each([
  ['an unlinked workspace, saved through the picker', false],
  ['a linked workspace, written in place', true],
])('marks the workspace saved after writing %s', async (_name, linked) => {
  vi.mocked(isWorkspaceLinked).mockReturnValue(linked)
  vi.mocked(saveDSLFile).mockResolvedValue(true)
  vi.mocked(writeLinkedWorkspace).mockResolvedValue(true)
  renderHook(() => useKeyboardShortcuts())
  act(() => store().updateElement('s', { name: 'Renamed' }))
  expect(unsaved()).toBe(true)

  await pressSave()

  expect(linked ? writeLinkedWorkspace : saveDSLFile).toHaveBeenCalledOnce()
  expect(unsaved()).toBe(false)
})

it.each([
  ['the picker is cancelled', false],
  ['the write in place fails', true],
])('leaves the workspace unsaved when %s', async (_name, linked) => {
  vi.mocked(isWorkspaceLinked).mockReturnValue(linked)
  vi.mocked(saveDSLFile).mockResolvedValue(false)
  vi.mocked(writeLinkedWorkspace).mockResolvedValue(false)
  renderHook(() => useKeyboardShortcuts())
  act(() => store().updateElement('s', { name: 'Renamed' }))

  await pressSave()

  expect(unsaved()).toBe(true)
})

it('keeps an edit made while the write is in flight unsaved', async () => {
  let finish!: (result: boolean) => void
  vi.mocked(saveDSLFile).mockReturnValue(new Promise(resolve => { finish = resolve }))
  renderHook(() => useKeyboardShortcuts())
  act(() => store().updateElement('s', { name: 'Renamed' }))
  await pressSave()
  act(() => store().updateElement('s', { name: 'Renamed again' }))

  await act(async () => { finish(true) })

  expect(unsaved()).toBe(true)
  act(() => store().undo())
  expect(unsaved()).toBe(false)
})
