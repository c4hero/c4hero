// The `c4hero.path` code-location property behind updateElement({ codePath }).

import { describe, it, expect, beforeEach } from 'vitest'
import { useWorkspaceStore } from './workspace'
import { makeWorkspace } from '@/lib/ai/testFixture'
import { CODE_PATH_PROPERTY } from '@/lib/repoScan/codePath'

const props = () => useWorkspaceStore.getState().workspace!.model.softwareSystems[0].containers[0].properties

describe('updateElement codePath', () => {
  beforeEach(() => {
    useWorkspaceStore.getState().loadWorkspace(makeWorkspace())
    useWorkspaceStore.setState({ undoStack: [], redoStack: [] })
  })

  it('sets, keeps and clears the property, with an undo entry only on change', () => {
    const s = useWorkspaceStore.getState()
    s.updateElement('web', { codePath: 'apps/web' })
    expect(props()[CODE_PATH_PROPERTY]).toBe('apps/web')
    expect(useWorkspaceStore.getState().undoStack).toHaveLength(1)
    s.updateElement('web', { codePath: 'apps/web' })
    expect(useWorkspaceStore.getState().undoStack).toHaveLength(1)
    s.updateElement('web', { codePath: '' })
    expect(props()[CODE_PATH_PROPERTY]).toBeUndefined()
    expect(useWorkspaceStore.getState().undoStack).toHaveLength(2)
    s.updateElement('web', { codePath: undefined })
    expect(useWorkspaceStore.getState().undoStack).toHaveLength(2)
  })
})
