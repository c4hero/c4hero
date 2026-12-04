import { describe, it, expect, beforeEach } from 'vitest'
import { useWorkspaceStore } from '../workspace'
import type { Workspace } from '@/types/model'
import { parseDSL, serializeDSL } from '@/lib/dsl'

function makeWorkspace(): Workspace {
  return {
    name: 'Test',
    model: {
      people: [{ id: 'alice', type: 'person', name: 'Alice', tags: ['Element', 'Person'], properties: {} }],
      softwareSystems: [{ id: 'api', type: 'softwareSystem', name: 'API', tags: ['Element', 'Software System'], properties: {}, containers: [] }],
      relationships: [{ id: 'r1', sourceId: 'alice', destinationId: 'api', description: 'Uses', tags: ['Relationship', 'Async'], properties: {} }],
      groups: [],
      deploymentEnvironments: [],
    },
    views: {
      systemLandscapeViews: [],
      systemContextViews: [],
      containerViews: [],
      componentViews: [],
      dynamicViews: [],
      deploymentViews: [],
      configuration: { styles: { elements: [], relationships: [] } },
    },
  }
}

const store = () => useWorkspaceStore.getState()
const relationshipStyles = () => store().workspace!.views.configuration.styles.relationships

describe('updateRelationshipStyle', () => {
  beforeEach(() => store().loadWorkspace(makeWorkspace()))

  it('creates a style for a tag that has none', () => {
    store().updateRelationshipStyle({ tag: 'Async', color: '#ff0000' })
    expect(relationshipStyles()).toEqual([{ tag: 'Async', color: '#ff0000' }])
  })

  it('merges a patch into the existing style for the tag', () => {
    store().updateRelationshipStyle({ tag: 'Async', color: '#ff0000' })
    store().updateRelationshipStyle({ tag: 'Async', dashed: true, thickness: 3 })
    expect(relationshipStyles()).toEqual([{ tag: 'Async', color: '#ff0000', dashed: true, thickness: 3 }])
  })

  it('pushes one undo snapshot per change and none for a no-op', () => {
    const before = store().undoStack.length
    store().updateRelationshipStyle({ tag: 'Async', color: '#ff0000' })
    store().updateRelationshipStyle({ tag: 'Async', color: '#ff0000' })
    expect(store().undoStack).toHaveLength(before + 1)
    store().updateRelationshipStyle({ tag: 'Async', dashed: false })
    expect(store().undoStack).toHaveLength(before + 2)
  })

  it('undoes back to the previous style', () => {
    store().updateRelationshipStyle({ tag: 'Async', color: '#ff0000' })
    store().updateRelationshipStyle({ tag: 'Async', color: '#00ff00' })
    store().undo()
    expect(relationshipStyles()[0].color).toBe('#ff0000')
    store().undo()
    expect(relationshipStyles()).toEqual([])
  })
})

describe('relationship styles with duplicate blocks for one tag', () => {
  beforeEach(() => {
    const ws = makeWorkspace()
    ws.views.configuration.styles.relationships = [
      { tag: 'Async', color: '#ff0000', thickness: 2 },
      { tag: 'Relationship', dashed: false },
      { tag: 'Async', color: '#0000ff' },
    ]
    store().loadWorkspace(ws)
  })

  it('patches the last block, the one that wins the cascade', () => {
    store().updateRelationshipStyle({ tag: 'Async', color: '#00ff00' })
    expect(relationshipStyles()).toEqual([
      { tag: 'Async', color: '#ff0000', thickness: 2 },
      { tag: 'Relationship', dashed: false },
      { tag: 'Async', color: '#00ff00' },
    ])
  })

  it('treats a value the merged style already has as a no-op', () => {
    const before = store().undoStack.length
    store().updateRelationshipStyle({ tag: 'Async', color: '#0000ff', thickness: 2 })
    expect(store().undoStack).toHaveLength(before)
  })

  it('unsets a property in every block so an earlier value does not return', () => {
    store().updateRelationshipStyle({ tag: 'Async', color: undefined })
    expect(relationshipStyles().filter((s) => s.tag === 'Async').some((s) => s.color !== undefined)).toBe(false)
    expect(relationshipStyles()[0].thickness).toBe(2)
  })

  it('renames every block for the tag', () => {
    store().renameTag('Async', 'Queued')
    expect(relationshipStyles().map((s) => s.tag)).toEqual(['Queued', 'Relationship', 'Queued'])
    expect(store().workspace!.model.relationships[0].tags).toContain('Queued')
  })

  it('clears every block for the tag', () => {
    store().removeRelationshipStyle('Async')
    expect(relationshipStyles()).toEqual([{ tag: 'Relationship', dashed: false }])
  })
})

describe('removeRelationshipStyle', () => {
  beforeEach(() => store().loadWorkspace(makeWorkspace()))

  it('removes only the style for that tag and keeps the tag on relationships', () => {
    store().updateRelationshipStyle({ tag: 'Async', color: '#ff0000' })
    store().updateRelationshipStyle({ tag: 'Relationship', thickness: 2 })
    store().removeRelationshipStyle('Async')
    expect(relationshipStyles()).toEqual([{ tag: 'Relationship', thickness: 2 }])
    expect(store().workspace!.model.relationships[0].tags).toContain('Async')
  })

  it('is a no-op without an undo entry when the tag has no style', () => {
    const before = store().undoStack.length
    store().removeRelationshipStyle('Async')
    expect(store().undoStack).toHaveLength(before)
  })
})

describe('styles edited in the store round-trip through the DSL', () => {
  beforeEach(() => store().loadWorkspace(makeWorkspace()))

  it('serializes to Structurizr style blocks that parse back identically', () => {
    store().updateElementStyle({ tag: 'Software System', stroke: '#112233', strokeWidth: 4, border: 'Dashed', fontSize: 18, icon: 'data:image/png;base64,iVBORw0KGgo=' })
    store().updateRelationshipStyle({ tag: 'Async', color: '#ff0000', thickness: 3, dashed: true, fontSize: 14, opacity: 60 })
    store().updateRelationshipStyle({ tag: 'Relationship', dashed: false })

    const dsl = serializeDSL(store().workspace!)
    expect(dsl).toContain('relationship "Async" {')
    expect(dsl).toContain('dashed true')
    expect(dsl).toContain('strokeWidth 4')

    const { workspace } = parseDSL(dsl)
    const styles = workspace!.views.configuration.styles
    expect(styles.elements.find((s) => s.tag === 'Software System')).toEqual({
      tag: 'Software System', stroke: '#112233', strokeWidth: 4, border: 'Dashed', fontSize: 18, icon: 'data:image/png;base64,iVBORw0KGgo=',
    })
    expect(styles.relationships).toEqual([
      { tag: 'Async', color: '#ff0000', thickness: 3, dashed: true, fontSize: 14, opacity: 60 },
      { tag: 'Relationship', dashed: false },
    ])
  })
})
