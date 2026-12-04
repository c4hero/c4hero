import { describe, it, expect, beforeEach } from 'vitest'
import { useWorkspaceStore } from './workspace'
import { parseDSL, serializeDSL } from '@/lib/dsl'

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

  it('never keeps an element or relationship the build-up hides selected', () => {
    const store = useWorkspaceStore.getState
    const calls = store().workspace!.model.relationships.find((r) => r.description === 'Calls')!.id
    store().selectElements(['web', 'api'])
    store().startFlowPlayback(0, false)
    // Step 1 shows only the user: a selection made before playback goes.
    expect(store().selectedElementIds).toEqual([])

    store().nextFlowPlaybackFrame()
    store().selectElements(['user', 'web', 'api'])
    expect(store().selectedElementIds).toEqual(['user', 'web'])
    // Delete acts on what is left, so the hidden API stays in the view.
    store().removeElementsFromView('Containers', store().selectedElementIds)
    expect(store().workspace!.views.containerViews[0].elements.map((e) => e.id)).toContain('api')

    store().undo()
    store().startFlowPlayback(2, false)
    store().selectRelationship(calls)
    expect(store().selectedRelationshipId).toBe(calls)
    store().prevFlowPlaybackFrame()
    expect(store().selectedRelationshipId).toBeNull()

    store().stopFlowPlayback()
    store().selectElements(['user', 'web', 'api'])
    expect(store().selectedElementIds).toEqual(['user', 'web', 'api'])
  })

  it('gives a view without steps starter steps as one undo step, and leaves a view with steps alone', () => {
    const store = useWorkspaceStore.getState
    const context = () => store().workspace!.views.systemContextViews[0]
    const containers = () => store().workspace!.views.containerViews[0]
    const undoDepth = store().undoStack.length

    expect(store().addStarterAnimation('Containers')).toBe(false)
    expect(containers().animation).toEqual([['user'], ['web'], ['api']])
    expect(store().undoStack.length).toBe(undoDepth)

    store().setActiveView('Context')
    expect(store().addStarterAnimation('Context')).toBe(true)
    expect(context().animation).toEqual([['user'], ['sys']])
    expect(store().undoStack.length).toBe(undoDepth + 1)
    // Saved as an animation block the code pane shows and Structurizr reads.
    expect(serializeDSL(store().workspace!)).toMatch(/systemContext sys "Context" \{[\s\S]*?animation \{\s+user\s+sys\s+\}/)

    store().startFlowPlayback(0, false)
    expect(store().flowPlaybackActive).toBe(true)

    store().undo()
    expect(context().animation).toBeUndefined()
    expect(store().flowPlaybackActive).toBe(false)
  })
})
