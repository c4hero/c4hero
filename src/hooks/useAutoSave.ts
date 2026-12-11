import { useEffect, useRef } from 'react'
import { useWorkspaceStore } from '@/store/workspace'
import { saveToLocalStorage } from '@/lib/fileIO'
import { isWorkspaceLinked, writeLinkedWorkspace } from '@/lib/workspaceSave'
import { createLogger } from '@/lib/logger'

const log = createLogger('useAutoSave')

const scheduleIdle = typeof requestIdleCallback === 'function'
  ? (cb: () => void) => requestIdleCallback(cb, { timeout: 1000 })
  : (cb: () => void) => setTimeout(cb, 50)

const cancelIdle = typeof cancelIdleCallback === 'function'
  ? cancelIdleCallback
  : clearTimeout

/** Auto-save workspace to localStorage on changes (debounced).
 *  Also writes to the current .dsl file handle and .c4hero.json sidecar if open. */
export function useAutoSave() {
  const workspace = useWorkspaceStore((s) => s.workspace)
  const timer = useRef<ReturnType<typeof setTimeout>>(null)
  const idleHandle = useRef<number>(0)

  useEffect(() => {
    if (!workspace) return

    // The first change of reference ends the "untouched since load" state for
    // good. Undo can later hand back the very object that was loaded, while the
    // DSL on disk already holds the edit, so identity alone would then wrongly
    // skip the write that reverts it (TEA-355).
    // Compare against the store's current workspace, not this render's closure:
    // a child effect (the canvas layout sync) can run first in the same commit
    // and move both the workspace and the loaded reference to a new object,
    // which a stale `workspace` would wrongly read as an edit.
    const latest = useWorkspaceStore.getState()
    if (latest.loadedWorkspaceRef && latest.loadedWorkspaceRef !== latest.workspace) {
      useWorkspaceStore.setState({ loadedWorkspaceRef: null })
    }

    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      // Re-read state at fire time — the workspace may have been closed
      // (e.g. during a delete) between the timer being set and it firing.
      const currentWs = useWorkspaceStore.getState().workspace
      if (!currentWs) return

      // Capture workspace identity so the idle callback can verify it hasn't changed.
      // If the user switches workspaces between debounce fire and idle fire, we skip
      // file I/O — the localStorage save below already captured the correct state.
      const savedName = currentWs.name

      // Always save to localStorage for crash recovery (fast, synchronous)
      saveToLocalStorage(currentWs)

      // Prefer idle time, but bound the delay: a busy canvas can otherwise
      // leave a valid edit in crash recovery without ever saving it to disk.
      cancelIdle(idleHandle.current)
      idleHandle.current = scheduleIdle(() => {
        // Re-check at idle fire time too — closeWorkspace may have run
        // after the debounce but before this idle callback.
        const state = useWorkspaceStore.getState()
        if (!state.workspace || state.workspace.name !== savedName) return

        // The same write the Save button and Ctrl+S perform. Only a linked
        // workspace is ever marked saved: an unlinked one must stay dirty so
        // the disk watcher still treats local edits as unsaved.
        if (!isWorkspaceLinked(state.activeWorkspaceFilename)) return
        // Still the exact object loadWorkspace / reloadWorkspaceFromDisk put in
        // the store: nothing has changed it, so disk already is the truth and
        // nothing is written, DSL or sidecar (TEA-355). Identity, not a flag or
        // an undo-stack gate: typing in a field pushes no undo entry, and any
        // edit swaps the reference, so it can never be swallowed.
        if (state.workspace === state.loadedWorkspaceRef) return
        // What is marked saved is the object handed to the write, so an edit
        // made while the write is in flight still reads as unsaved (TEA-362).
        const written = state.workspace
        writeLinkedWorkspace(written, state.activeWorkspaceFilename).then(
          (ok) => { if (ok) useWorkspaceStore.getState().markWorkspaceSaved(written) },
          // Manual save/export surfaces the same actionable message. Avoid
          // turning an invalid legacy overlap into an unhandled idle-task
          // exception while still leaving the workspace marked unsaved.
          (error) => log.warn('Automatic DSL save blocked', error),
        )
      }) as unknown as number
    }, 1000)

    return () => {
      if (timer.current) clearTimeout(timer.current)
      cancelIdle(idleHandle.current)
    }
  }, [workspace])
}
