import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, act, cleanup } from '@testing-library/react'
import { useEffect } from 'react'
import { useWorkspaceStore } from '@/store/workspace'
import { MAX_UNDO } from '@/store/workspace-types'
import { parseDSL } from '@/lib/dsl'
import type { AiProvider } from '@/lib/ai/types'
import { ChatBody } from './ChatBody'
import { clearAiSession, usePersistentState } from './sessionCache'

const GENERATED = 'workspace "Generated" { model { p = person "P" } views { systemLandscape "L" { include * } } }'

/** Put a finished "generate a new model" reply, with its replace prompt
 *  open, into the chat's session state. */
function SeedChat() {
  const [, setMsgs] = usePersistentState<unknown[]>('chat.msgs', [])
  useEffect(() => {
    setMsgs([
      { kind: 'user', text: 'Generate a new model' },
      { kind: 'gen', stream: '', dsl: GENERATED, done: true, loaded: false, confirmReplace: true },
    ])
  }, [setMsgs])
  return null
}

const store = () => useWorkspaceStore.getState()

function renderChat() {
  render(<SeedChat />)
  cleanup()
  render(<ChatBody provider={{} as AiProvider} workspace={store().workspace} onClose={vi.fn()} />)
}

beforeEach(() => {
  clearAiSession()
  store().closeWorkspace()
  store().loadWorkspace(parseDSL('workspace "Open" { model { u = person "U" } views { systemLandscape "L" { include * } } }').workspace)
})

describe('ChatBody replace prompt', () => {
  it('does not mention unsaved changes for an untouched workspace', () => {
    renderChat()
    expect(screen.getByText(/Loading the new model replaces your current diagram/)).toBeTruthy()
  })

  it('warns about an edit made after a save, even with a full undo history (TEA-362)', () => {
    act(() => {
      for (let i = 0; i < MAX_UNDO + 3; i++) store().updateWorkspaceMeta({ name: `Edit ${i}` })
      store().markWorkspaceSaved(store().workspace!)
    })
    act(() => { store().updateWorkspaceMeta({ name: 'One more' }) })
    expect(store().undoStack).toHaveLength(MAX_UNDO)
    renderChat()
    expect(screen.getByText(/It has unsaved changes/)).toBeTruthy()
  })
})
