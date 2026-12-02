import { describe, it, expect, beforeEach } from 'vitest'
import { useWorkspaceStore } from './workspace'
import { parseDSL, serializeDSL } from '@/lib/dsl'
import { eligibleStepElements } from '@/lib/dynamicSteps'

const DSL = `workspace {
  model {
    user = person "User"
    sys = softwareSystem "Sys" {
      web = container "Web"
      api = container "Api"
    }
    other = softwareSystem "Other"
    user -> web "Uses"
    web -> api "Calls"
    api -> other "Notifies"
  }
  views {
    container sys "Containers" { include * }
    dynamic sys "Flow" {
      user -> web "Opens app"
      web -> api "Calls"
    }
  }
}`

function load() {
  const { workspace: ws, errors } = parseDSL(DSL)
  expect(errors).toHaveLength(0)
  useWorkspaceStore.getState().loadWorkspace(ws)
  return useWorkspaceStore.getState().workspace!
}

function view() {
  return useWorkspaceStore.getState().workspace!.views.dynamicViews[0]
}

function idOf(name: string): string {
  const ws = useWorkspaceStore.getState().workspace!
  const all = [
    ...ws.model.people,
    ...ws.model.softwareSystems,
    ...ws.model.softwareSystems.flatMap(s => s.containers),
  ]
  return all.find(el => el.name === name)!.id
}

describe('dynamic step editing', () => {
  beforeEach(() => {
    load()
  })

  it('adds a step over an existing forward relationship without creating a duplicate', () => {
    const relCount = useWorkspaceStore.getState().workspace!.model.relationships.length
    useWorkspaceStore.getState().addDynamicStep('Flow', idOf('Web'), idOf('Api'), 'Retries')
    const v = view()
    expect(v.relationships).toHaveLength(3)
    expect(v.relationships[2].order).toBe('3')
    expect(v.relationships[2].description).toBe('Retries')
    expect(v.relationships[2].response).toBeUndefined()
    // Reused the existing web -> api relationship
    expect(useWorkspaceStore.getState().workspace!.model.relationships).toHaveLength(relCount)
    expect(v.relationships[2].id).toBe(v.relationships[1].id)
  })

  it('adds a response step when only the reverse relationship exists', () => {
    useWorkspaceStore.getState().addDynamicStep('Flow', idOf('Api'), idOf('Web'), 'Returns data')
    const v = view()
    const step = v.relationships[2]
    expect(step.response).toBe(true)
    expect(step.sourceId).toBe(idOf('Api'))
    expect(step.destinationId).toBe(idOf('Web'))
    // Backed by the existing forward relationship
    expect(step.id).toBe(v.relationships[1].id)
  })

  it('creates the model relationship when none exists, and syncs it into non-dynamic views', () => {
    const before = useWorkspaceStore.getState().workspace!.model.relationships.length
    useWorkspaceStore.getState().addDynamicStep('Flow', idOf('Web'), idOf('Other'), 'Streams events')
    const ws = useWorkspaceStore.getState().workspace!
    expect(ws.model.relationships).toHaveLength(before + 1)
    const created = ws.model.relationships[ws.model.relationships.length - 1]
    expect(created.description).toBe('Streams events')
    // The container view holds both endpoints, so it picks the relationship up…
    const containerView = ws.views.containerViews[0]
    expect(containerView.relationships.some(r => r.id === created.id)).toBe(true)
    // …and the step does NOT duplicate the description as an override.
    expect(view().relationships[2].description).toBeUndefined()
    // The new endpoint joins the dynamic view's membership.
    expect(view().elements.some(e => e.id === idOf('Other'))).toBe(true)
  })

  it('reorders steps and renumbers sequentially', () => {
    useWorkspaceStore.getState().moveDynamicStep('Flow', 1, 'up')
    const v = view()
    expect(v.relationships.map(r => r.order)).toEqual(['1', '2'])
    expect(v.relationships[0].description).toBe('Calls')
    expect(v.relationships[1].description).toBe('Opens app')
    // No-ops at the boundaries
    useWorkspaceStore.getState().moveDynamicStep('Flow', 0, 'up')
    expect(view().relationships[0].description).toBe('Calls')
  })

  it('deletes a step, renumbers, and drops elements with no surviving steps', () => {
    useWorkspaceStore.getState().deleteDynamicStep('Flow', 0)
    const v = view()
    expect(v.relationships).toHaveLength(1)
    expect(v.relationships[0].order).toBe('1')
    expect(v.relationships[0].description).toBe('Calls')
    // 'User' only appeared in the deleted step
    expect(v.elements.some(e => e.id === idOf('User'))).toBe(false)
    expect(v.elements.some(e => e.id === idOf('Web'))).toBe(true)
  })

  it('updates and clears a step description override', () => {
    useWorkspaceStore.getState().updateDynamicStepDescription('Flow', 1, 'Calls with retry')
    expect(view().relationships[1].description).toBe('Calls with retry')
    // Setting it back to the relationship's own description clears the override
    useWorkspaceStore.getState().updateDynamicStepDescription('Flow', 1, 'Calls')
    expect(view().relationships[1].description).toBeUndefined()
  })

  it('step edits are undoable', () => {
    useWorkspaceStore.getState().deleteDynamicStep('Flow', 0)
    expect(view().relationships).toHaveLength(1)
    useWorkspaceStore.getState().undo()
    const v = view()
    expect(v.relationships).toHaveLength(2)
    expect(v.relationships[0].description).toBe('Opens app')
  })

  it('an edited view serializes to DSL that re-parses to the same steps', () => {
    useWorkspaceStore.getState().addDynamicStep('Flow', idOf('Api'), idOf('Web'), 'Returns data')
    useWorkspaceStore.getState().moveDynamicStep('Flow', 2, 'up')
    const ws = useWorkspaceStore.getState().workspace!
    const { workspace: reparsed, errors } = parseDSL(serializeDSL(ws))
    expect(errors).toHaveLength(0)
    const original = ws.views.dynamicViews[0]
    const roundTripped = reparsed.views.dynamicViews[0]
    expect(roundTripped.relationships.map(r => r.order)).toEqual(original.relationships.map(r => r.order))
    expect(roundTripped.relationships[1].response).toBe(true)
  })

  it('ignores invalid input: self-steps, unknown elements, non-dynamic views', () => {
    const before = view().relationships.length
    useWorkspaceStore.getState().addDynamicStep('Flow', idOf('Web'), idOf('Web'))
    useWorkspaceStore.getState().addDynamicStep('Flow', 'nope', idOf('Web'))
    useWorkspaceStore.getState().addDynamicStep('Containers', idOf('Web'), idOf('Api'))
    expect(view().relationships).toHaveLength(before)
    expect(useWorkspaceStore.getState().workspace!.views.containerViews[0].relationships).toHaveLength(3)
  })

  it('eligibleStepElements follows the oracle-verified scope rules', () => {
    const ws = useWorkspaceStore.getState().workspace!
    const dynamicView = ws.views.dynamicViews[0] // scoped to sys
    const names = eligibleStepElements(ws, dynamicView).map(e => e.name)
    expect(names).toContain('User')
    expect(names).toContain('Other')
    expect(names).toContain('Web')
    // Unscoped: people + systems only
    const unscoped = { ...dynamicView, softwareSystemId: undefined, containerId: undefined }
    const unscopedNames = eligibleStepElements(ws, unscoped).map(e => e.name)
    expect(unscopedNames).toContain('User')
    expect(unscopedNames).not.toContain('Web')
  })

  it('toggles parallel grouping on adjacent steps and round-trips through DSL', () => {
    useWorkspaceStore.getState().addDynamicStep('Flow', idOf('Api'), idOf('Other'), 'Notifies other')
    useWorkspaceStore.getState().addDynamicStep('Flow', idOf('Api'), idOf('Web'), 'Responds')
    expect(view().relationships.map(r => r.order)).toEqual(['1', '2', '3', '4'])

    // Group step index 2 (was 3) in parallel with step index 1 (2)
    useWorkspaceStore.getState().toggleDynamicStepParallel('Flow', 2)
    expect(view().relationships.map(r => r.order)).toEqual(['1', '2', '2', '3'])

    // Round-trips faithfully through DSL with `{ ... }` parallel block
    const dsl = serializeDSL(useWorkspaceStore.getState().workspace!)
    expect(dsl).toContain('{')
    const { workspace: reparsed, errors } = parseDSL(dsl)
    expect(errors).toEqual([])
    expect(reparsed.views.dynamicViews[0].relationships.map(r => r.order)).toEqual(['1', '2', '2', '3'])

    // Toggling off restores sequential numbering, and undo brings parallel back
    useWorkspaceStore.getState().toggleDynamicStepParallel('Flow', 2)
    expect(view().relationships.map(r => r.order)).toEqual(['1', '2', '3', '4'])
    useWorkspaceStore.getState().undo()
    expect(view().relationships.map(r => r.order)).toEqual(['1', '2', '2', '3'])
  })

  it('supports adding a step in parallel and preserves parallel groups on subsequent adds and deletes', () => {
    useWorkspaceStore.getState().addDynamicStep('Flow', idOf('Api'), idOf('Other'), 'Fanout', { parallel: true })
    expect(view().relationships.map(r => r.order)).toEqual(['1', '2', '2'])

    // Adding a sequential step after a parallel group preserves the parallel group
    useWorkspaceStore.getState().addDynamicStep('Flow', idOf('Api'), idOf('Web'), 'Responds')
    expect(view().relationships.map(r => r.order)).toEqual(['1', '2', '2', '3'])

    // Deleting step 1 compacts to 1, 1, 2 while keeping the parallel pair grouped
    useWorkspaceStore.getState().deleteDynamicStep('Flow', 0)
    expect(view().relationships.map(r => r.order)).toEqual(['1', '1', '2'])
  })

  it('adds a branch to a parallel step in the middle of the flow', () => {
    useWorkspaceStore.getState().addDynamicStep('Flow', idOf('Api'), idOf('Other'), 'Fanout', { parallel: true })
    useWorkspaceStore.getState().addDynamicStep('Flow', idOf('Api'), idOf('Web'), 'Responds')
    expect(view().relationships.map(r => r.order)).toEqual(['1', '2', '2', '3'])

    // Branch into step 2 (indexes 1..2): lands after its last branch, keeps 3 last.
    useWorkspaceStore.getState().addDynamicStep('Flow', idOf('Web'), idOf('User'), 'Shows spinner', { parallelWithIndex: 1 })
    expect(view().relationships.map(r => r.order)).toEqual(['1', '2', '2', '2', '3'])
    expect(view().relationships[3].description).toBe('Shows spinner')
    expect(view().relationships[4].description).toBe('Responds')
  })

  it('ungroups a whole parallel step in one undoable edit', () => {
    useWorkspaceStore.getState().addDynamicStep('Flow', idOf('Api'), idOf('Other'), 'Fanout', { parallel: true })
    useWorkspaceStore.getState().addDynamicStep('Flow', idOf('Web'), idOf('User'), 'Shows spinner', { parallel: true })
    useWorkspaceStore.getState().addDynamicStep('Flow', idOf('Api'), idOf('Web'), 'Responds')
    expect(view().relationships.map(r => r.order)).toEqual(['1', '2', '2', '2', '3'])

    useWorkspaceStore.getState().ungroupDynamicStepGroup('Flow', 2)
    expect(view().relationships.map(r => r.order)).toEqual(['1', '2', '3', '4', '5'])
    useWorkspaceStore.getState().undo()
    expect(view().relationships.map(r => r.order)).toEqual(['1', '2', '2', '2', '3'])

    // A step outside any group is left alone.
    useWorkspaceStore.getState().ungroupDynamicStepGroup('Flow', 0)
    expect(view().relationships.map(r => r.order)).toEqual(['1', '2', '2', '2', '3'])
  })
})

describe('flow playback state', () => {
  beforeEach(() => {
    load()
    useWorkspaceStore.getState().setActiveView('Flow')
  })

  it('steps through frames, toggles play/pause, replays from end, and exits cleanly', () => {
    const store = useWorkspaceStore.getState()
    expect(store.flowPlaybackActive).toBe(false)

    store.startFlowPlayback(0, false)
    expect(useWorkspaceStore.getState().flowPlaybackActive).toBe(true)
    expect(useWorkspaceStore.getState().flowPlaybackFrameIndex).toBe(0)
    expect(useWorkspaceStore.getState().flowPlaybackPlaying).toBe(false)

    useWorkspaceStore.getState().nextFlowPlaybackFrame()
    expect(useWorkspaceStore.getState().flowPlaybackFrameIndex).toBe(1)

    // At the last frame, toggling play restarts from frame 0
    useWorkspaceStore.getState().toggleFlowPlaybackPlaying()
    expect(useWorkspaceStore.getState().flowPlaybackFrameIndex).toBe(0)
    expect(useWorkspaceStore.getState().flowPlaybackPlaying).toBe(true)

    // Timer tick advances and stops cleanly at the last frame
    useWorkspaceStore.getState().nextFlowPlaybackFrame(true)
    expect(useWorkspaceStore.getState().flowPlaybackFrameIndex).toBe(1)
    expect(useWorkspaceStore.getState().flowPlaybackPlaying).toBe(false)

    useWorkspaceStore.getState().prevFlowPlaybackFrame()
    expect(useWorkspaceStore.getState().flowPlaybackFrameIndex).toBe(0)

    useWorkspaceStore.getState().stopFlowPlayback()
    expect(useWorkspaceStore.getState().flowPlaybackActive).toBe(false)
  })

  it('resets playback when switching views or deleting all steps, and clamps when steps shrink', () => {
    useWorkspaceStore.getState().addDynamicStep('Flow', idOf('Api'), idOf('Other'), 'Step 3')
    useWorkspaceStore.getState().startFlowPlayback(2, false)
    expect(useWorkspaceStore.getState().flowPlaybackFrameIndex).toBe(2)

    // Deleting the last step clamps frame index to 1
    useWorkspaceStore.getState().deleteDynamicStep('Flow', 2)
    expect(useWorkspaceStore.getState().flowPlaybackActive).toBe(true)
    expect(useWorkspaceStore.getState().flowPlaybackFrameIndex).toBe(1)

    // Switching to a non-dynamic view turns playback off
    useWorkspaceStore.getState().setActiveView('Containers')
    expect(useWorkspaceStore.getState().flowPlaybackActive).toBe(false)

    // Starting playback on a non-dynamic view is a no-op
    useWorkspaceStore.getState().startFlowPlayback(0, true)
    expect(useWorkspaceStore.getState().flowPlaybackActive).toBe(false)

    // Deleting all steps on a dynamic view exits playback
    useWorkspaceStore.getState().setActiveView('Flow')
    useWorkspaceStore.getState().startFlowPlayback(0, false)
    useWorkspaceStore.getState().deleteDynamicStep('Flow', 0)
    useWorkspaceStore.getState().deleteDynamicStep('Flow', 0)
    expect(useWorkspaceStore.getState().flowPlaybackActive).toBe(false)
  })
})
