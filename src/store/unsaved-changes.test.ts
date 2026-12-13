import { describe, it, expect, beforeEach } from 'vitest'
import { useWorkspaceStore, hasUnsavedChanges } from './workspace'
import { MAX_UNDO } from './workspace-types'
import { parseDSL } from '@/lib/dsl'

/** The unsaved-changes signal (TEA-362). It used to compare the undo
 *  history's length with its length at the last save, which stops telling
 *  edits apart once the history is full, or once undo and a new edit bring
 *  the length back to the saved value. */
const DSL = `workspace "W" {
  model {
    u = person "User"
    sys = softwareSystem "Sys"
    u -> sys "Uses"
  }
  views {
    systemLandscape "Land" { include * }
  }
}`

const store = () => useWorkspaceStore.getState()
const unsaved = () => hasUnsavedChanges(store())
const edit = (name: string) => store().updateWorkspaceMeta({ name })
/** What a finished write does: mark the object that was written as saved. */
const save = () => store().markWorkspaceSaved(store().workspace!)

beforeEach(() => {
  store().closeWorkspace()
  store().loadWorkspace(parseDSL(DSL).workspace)
})

describe('hasUnsavedChanges', () => {
  it('is false with no workspace, and for a workspace that was just opened', () => {
    expect(unsaved()).toBe(false)
    store().closeWorkspace()
    expect(unsaved()).toBe(false)
  })

  it('an edit is unsaved until it is written', () => {
    edit('One')
    expect(unsaved()).toBe(true)
    save()
    expect(unsaved()).toBe(false)
  })

  it('reads an edit after a save as unsaved when the undo history is already full', () => {
    for (let i = 0; i < MAX_UNDO + 3; i++) edit(`Edit ${i}`)
    expect(store().undoStack).toHaveLength(MAX_UNDO)
    save()
    expect(unsaved()).toBe(false)

    edit('One more')
    // The history is still full, so its length says nothing.
    expect(store().undoStack).toHaveLength(MAX_UNDO)
    expect(unsaved()).toBe(true)
  })

  it('reads a save made while the undo history is full as saved', () => {
    for (let i = 0; i < MAX_UNDO * 2; i++) edit(`Edit ${i}`)
    save()
    expect(unsaved()).toBe(false)
  })

  it('undo then a different edit is unsaved, though the history is as long as when it was saved', () => {
    edit('Saved name')
    save()
    store().undo()
    edit('Another name')
    expect(store().undoStack).toHaveLength(1)
    expect(unsaved()).toBe(true)
  })

  it('undo after a save is unsaved; redo back to the saved state is saved again', () => {
    edit('Saved name')
    save()
    store().undo()
    expect(unsaved()).toBe(true)
    store().redo()
    expect(unsaved()).toBe(false)
  })

  it('undo back to the state that was saved is saved again; redo after that save is unsaved', () => {
    save()
    edit('Not written')
    expect(unsaved()).toBe(true)
    store().undo()
    expect(unsaved()).toBe(false)
    store().redo()
    expect(unsaved()).toBe(true)
  })

  it('sees a field while it is being typed, which is not an undo step of its own', () => {
    save()
    store().updateElementLive('u', { name: 'Us' })
    expect(store().undoStack).toHaveLength(0)
    expect(unsaved()).toBe(true)
  })

  it('a write that finishes after a further edit leaves that edit unsaved', () => {
    edit('Written')
    const written = store().workspace!
    edit('Typed during the write')
    store().markWorkspaceSaved(written)
    expect(unsaved()).toBe(true)
    // Undo returns to exactly what the write put in the file.
    store().undo()
    expect(unsaved()).toBe(false)
  })

  it('a reload from disk reads as saved, whatever was unsaved before', () => {
    for (let i = 0; i < MAX_UNDO + 3; i++) edit(`Edit ${i}`)
    expect(unsaved()).toBe(true)
    store().reloadWorkspaceFromDisk(parseDSL(DSL.replace('"User"', '"Customer"')).workspace)
    expect(unsaved()).toBe(false)
    edit('After the reload')
    expect(unsaved()).toBe(true)
  })

  it('opening another workspace reads as saved; an edit to it is unsaved', () => {
    edit('Unsaved in the first one')
    store().loadWorkspace(parseDSL(DSL).workspace)
    expect(unsaved()).toBe(false)
    edit('Changed')
    expect(unsaved()).toBe(true)
  })

  it('ignores a write that finishes after its workspace was replaced', () => {
    edit('Written')
    const written = store().workspace!
    // The write is still in flight when the file is reloaded, or another opened.
    store().reloadWorkspaceFromDisk(parseDSL(DSL).workspace)
    store().markWorkspaceSaved(written)
    expect(unsaved()).toBe(false)

    store().loadWorkspace(parseDSL(DSL).workspace)
    store().markWorkspaceSaved(written)
    expect(unsaved()).toBe(false)
  })

  it('positions computed by the canvas on open are not an unsaved change', () => {
    const before = store().workspace
    store().syncAutoLayoutPositions('Land', new Map([['u', { x: 10, y: 20 }], ['sys', { x: 300, y: 20 }]]))
    expect(store().workspace).not.toBe(before)
    expect(unsaved()).toBe(false)
  })

  it('computed positions leave an unsaved workspace unsaved', () => {
    edit('Unsaved')
    store().syncAutoLayoutPositions('Land', new Map([['u', { x: 10, y: 20 }]]))
    expect(unsaved()).toBe(true)
  })

  it('a finished move is an unsaved change', () => {
    store().syncAutoLayoutPositions('Land', new Map([['u', { x: 10, y: 20 }], ['sys', { x: 300, y: 20 }]]))
    save()
    store().updateNodePositions([{ id: 'u', x: 50, y: 60 }])
    expect(unsaved()).toBe(true)
  })

  it('an AI batch that changes nothing leaves a saved workspace saved', () => {
    save()
    store().setBatchApplying(true)
    store().setBatchApplying(false)
    expect(unsaved()).toBe(false)
  })
})
