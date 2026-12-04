/**
 * TEA-355: opening or reloading a workspace must not write its DSL file.
 *
 * Nothing is mocked between the hook and the file handles: the real store,
 * the real `writeLinkedWorkspace`, and a directory double that counts how
 * many times each file was opened for writing. Counting opens (not comparing
 * bytes) is what proves no write happened at all, the in-test equivalent of
 * an unchanged mtime.
 */
import { useEffect, useRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import { setDirHandle } from '@/lib/folderIO'
import { resetSaveCoordinator } from '@/lib/saveCoordinator'
import { makeCountingDirHandle } from '@/lib/testing/countingDirHandle'
import { useWorkspaceStore } from '@/store/workspace'
import { parseDSL } from '@/lib/dsl'
import { useAutoSave } from './useAutoSave'

// Deliberately NOT in c4hero's canonical form (odd spacing, 4-space indent,
// comment): a serialise-and-compare backstop cannot make this a no-op.
const NON_CANONICAL = `workspace   "Shop"   {
    // hand written, kept as is
    model {
        u = person "Customer"
        s = softwareSystem "Shop"
        u -> s "buys from"
    }
    views {
        systemContext s "Ctx" { include * }
    }
}
`

let rig: ReturnType<typeof makeCountingDirHandle>

function Harness() { useAutoSave(); return null }

/** Stands in for the canvas: saves the opened view's computed layout from a
 *  child effect, which React runs before the autosave hook's own effect in
 *  the same commit as the load. */
function LayoutSyncOnOpen() {
  const workspace = useWorkspaceStore((s) => s.workspace)
  const synced = useRef(false)
  useEffect(() => {
    if (!workspace || synced.current) return
    synced.current = true
    const view = workspace.views.systemContextViews[0]
    const updates = new Map(view.elements.map((e, i) => [e.id, { x: i * 100, y: 0 }]))
    useWorkspaceStore.getState().syncAutoLayoutPositions(view.key, updates)
  }, [workspace])
  return null
}

function HarnessWithCanvas() { useAutoSave(); return <LayoutSyncOnOpen /> }

async function advance(ms: number) {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms) })
}

/** The debounce (1s) plus the idle callback and the write's promises. */
const settle = () => advance(1500)

function open(text = NON_CANONICAL, fromDisk = true) {
  act(() => {
    useWorkspaceStore.getState().loadWorkspace(parseDSL(text).workspace, { fromDisk })
    useWorkspaceStore.getState().setActiveWorkspaceFilename('shop.dsl')
  })
}

function firstNodeId(): string {
  return useWorkspaceStore.getState().workspace!.views.systemContextViews[0].elements[0].id
}

beforeEach(async () => {
  vi.useFakeTimers()
  resetSaveCoordinator()
  useWorkspaceStore.getState().closeWorkspace()
  rig = makeCountingDirHandle({ 'shop.dsl': NON_CANONICAL, 'shop.c4hero.json': '{"version":1,"views":{}}\n' })
  await setDirHandle(rig.dir)
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('loading a workspace', () => {
  it('leaves a non-canonical DSL file unopened for writing', async () => {
    render(<Harness />)
    open()
    await settle()
    expect(rig.opened['shop.dsl']).toBeUndefined()
    expect(rig.content['shop.dsl']).toBe(NON_CANONICAL)
  })

  it('still updates crash recovery in localStorage', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem')
    render(<Harness />)
    open()
    await settle()
    expect(setItem.mock.calls.some(([key]) => String(key).toLowerCase().includes('c4hero'))).toBe(true)
    setItem.mockRestore()
  })

  it('leaves the DSL alone on a disk reload too', async () => {
    render(<Harness />)
    open()
    await settle()
    act(() => { useWorkspaceStore.getState().reloadWorkspaceFromDisk(parseDSL(NON_CANONICAL).workspace) })
    await settle()
    expect(rig.opened['shop.dsl']).toBeUndefined()
    expect(rig.content['shop.dsl']).toBe(NON_CANONICAL)
  })

  it('writes the DSL for an edit made after a load', async () => {
    render(<Harness />)
    open()
    await settle()
    act(() => { useWorkspaceStore.getState().updateWorkspaceMeta({ name: 'Renamed' }) })
    await settle()
    expect(rig.opened['shop.dsl']).toBe(1)
    expect(rig.content['shop.dsl']).toContain('Renamed')
  })
})

describe('a workspace that did not come from the linked file', () => {
  it('is still written when loaded without fromDisk (AI replace, crash recovery, template)', async () => {
    render(<Harness />)
    open(NON_CANONICAL, false)
    await settle()
    expect(rig.opened['shop.dsl']).toBe(1)
  })

  it('is written again when an AI-style replace follows a pristine disk load', async () => {
    render(<Harness />)
    open()
    await settle()
    expect(rig.opened['shop.dsl']).toBeUndefined()
    open(NON_CANONICAL.replace('Customer', 'Client'), false)
    await settle()
    expect(rig.content['shop.dsl']).toContain('Client')
  })
})

describe('an edit right after loading is never swallowed', () => {
  it('persists a node drag inside the debounce window (no undo entry is recorded)', async () => {
    render(<Harness />)
    open()
    await advance(300)
    act(() => { useWorkspaceStore.getState().updateNodePosition(firstNodeId(), 1234, 5678) })
    expect(useWorkspaceStore.getState().undoStack).toHaveLength(0)
    await settle()
    expect(rig.content['shop.c4hero.json']).toContain('1234')
    expect(rig.content['shop.c4hero.json']).toContain('5678')
  })

  it('persists a model edit inside the debounce window', async () => {
    render(<Harness />)
    open()
    await advance(300)
    act(() => { useWorkspaceStore.getState().updateWorkspaceMeta({ name: 'Quick edit' }) })
    await settle()
    expect(rig.content['shop.dsl']).toContain('Quick edit')
  })

  it('persists a drag made right after a disk reload', async () => {
    render(<Harness />)
    open()
    await settle()
    act(() => { useWorkspaceStore.getState().reloadWorkspaceFromDisk(parseDSL(NON_CANONICAL).workspace) })
    await advance(300)
    act(() => { useWorkspaceStore.getState().updateNodePosition(firstNodeId(), 77, 88) })
    await settle()
    expect(rig.content['shop.c4hero.json']).toContain('77')
  })

  it('writes the DSL back when an undo returns to the very object that was loaded', async () => {
    render(<Harness />)
    open()
    await settle()
    act(() => { useWorkspaceStore.getState().updateWorkspaceMeta({ name: 'Renamed' }) })
    await settle()
    expect(rig.content['shop.dsl']).toContain('Renamed')
    act(() => { useWorkspaceStore.getState().undo() })
    await settle()
    expect(rig.content['shop.dsl']).toContain('Shop')
    expect(rig.content['shop.dsl']).not.toContain('Renamed')
  })
})

describe('a workspace with no sidecar', () => {
  it('writes nothing on open, neither the DSL nor a new sidecar', async () => {
    rig = makeCountingDirHandle({ 'shop.dsl': NON_CANONICAL })
    await setDirHandle(rig.dir)
    render(<Harness />)
    open()
    await settle()
    expect(rig.opened['shop.dsl']).toBeUndefined()
    expect(rig.opened['shop.c4hero.json']).toBeUndefined()
    expect(rig.content['shop.dsl']).toBe(NON_CANONICAL)
  })

  it('creates the sidecar on the first edit', async () => {
    rig = makeCountingDirHandle({ 'shop.dsl': NON_CANONICAL })
    await setDirHandle(rig.dir)
    render(<Harness />)
    open()
    await settle()
    act(() => { useWorkspaceStore.getState().updateNodePosition(firstNodeId(), 10, 20) })
    await settle()
    expect(rig.opened['shop.c4hero.json']).toBe(1)
    expect(rig.content['shop.c4hero.json']).toContain('"x": 10')
  })

  it('does not count the layout computed on open as an edit', async () => {
    rig = makeCountingDirHandle({ 'shop.dsl': NON_CANONICAL })
    await setDirHandle(rig.dir)
    render(<Harness />)
    open()
    act(() => {
      const view = useWorkspaceStore.getState().workspace!.views.systemContextViews[0]
      const updates = new Map(view.elements.map((e, i) => [e.id, { x: i * 100, y: 0 }]))
      useWorkspaceStore.getState().syncAutoLayoutPositions(view.key, updates)
    })
    expect(useWorkspaceStore.getState().workspace!.views.systemContextViews[0].elements[0].x).toBe(0)
    await settle()
    expect(rig.opened['shop.dsl']).toBeUndefined()
    expect(rig.opened['shop.c4hero.json']).toBeUndefined()
    // ...and the next real edit is saved as usual.
    act(() => { useWorkspaceStore.getState().updateWorkspaceMeta({ name: 'Renamed' }) })
    await settle()
    expect(rig.opened['shop.dsl']).toBe(1)
    expect(rig.opened['shop.c4hero.json']).toBe(1)
    // The sidecar holds hand-placed (pinned/locked) elements only; positions
    // the auto-layout computed are not persisted, by design, and are derived
    // again on every open. So the first edit adds no layout entries here.
    expect(JSON.parse(rig.content['shop.c4hero.json'])).toEqual({ version: 1, views: {} })
  })

  it('does not count a layout the canvas saves in the same commit as the load', async () => {
    rig = makeCountingDirHandle({ 'shop.dsl': NON_CANONICAL })
    await setDirHandle(rig.dir)
    render(<HarnessWithCanvas />)
    open()
    expect(useWorkspaceStore.getState().workspace!.views.systemContextViews[0].elements[1].x).toBe(100)
    await settle()
    expect(rig.opened['shop.dsl']).toBeUndefined()
    expect(rig.opened['shop.c4hero.json']).toBeUndefined()
  })
})
