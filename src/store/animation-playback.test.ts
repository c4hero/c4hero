import { describe, it, expect, beforeEach } from 'vitest'
import { useWorkspaceStore } from './workspace'
import { parseDSL } from '@/lib/dsl'

// Playback state for a static view's animation build-up (TEA-412) is the
// same state Flow Playback uses; these cover what is new for static views.
const DSL = `
workspace "W" {
  model {
    user = person "User"
    sys = softwareSystem "Sys" {
      web = container "Web"
      api = container "API"
    }
    user -> web "Uses"
    web -> api "Calls"
  }
  views {
    systemContext sys "Context" {
      include *
    }
    container sys "Containers" {
      include *
      animation {
        user
        web
        api
      }
    }
  }
}`

beforeEach(() => {
  const { workspace, errors } = parseDSL(DSL)
  expect(errors).toEqual([])
  useWorkspaceStore.getState().loadWorkspace(workspace)
  useWorkspaceStore.getState().setActiveView('Containers')
})

describe('animation playback state', () => {
  it('steps through a static view\'s animation and resets when the view changes', () => {
    const store = useWorkspaceStore.getState()
    store.startFlowPlayback(0, false)
    store.nextFlowPlaybackFrame()
    store.nextFlowPlaybackFrame()
    expect(useWorkspaceStore.getState().flowPlaybackFrameIndex).toBe(2)
    store.nextFlowPlaybackFrame()
    expect(useWorkspaceStore.getState().flowPlaybackFrameIndex).toBe(2)

    useWorkspaceStore.getState().setActiveView('Context')
    expect(useWorkspaceStore.getState().flowPlaybackActive).toBe(false)
    useWorkspaceStore.getState().startFlowPlayback(0, false)
    expect(useWorkspaceStore.getState().flowPlaybackActive).toBe(false)
  })

  it('leaves Zoom to play, and stops when Zoom is switched on', () => {
    useWorkspaceStore.getState().setRendererMode('zoom')
    expect(useWorkspaceStore.getState().rendererMode).toBe('zoom')
    useWorkspaceStore.getState().startFlowPlayback(0, false)
    expect(useWorkspaceStore.getState().rendererMode).toBe('diagram')
    expect(useWorkspaceStore.getState().flowPlaybackActive).toBe(true)

    useWorkspaceStore.getState().setRendererMode('zoom')
    expect(useWorkspaceStore.getState().flowPlaybackActive).toBe(false)
  })
})
