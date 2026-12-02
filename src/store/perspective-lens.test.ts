import { describe, it, expect, beforeEach } from 'vitest'
import { useWorkspaceStore } from './workspace'
import { parseDSL } from '@/lib/dsl'

const DSL = `workspace "Lens" {
    model {
        u = person "User"
        s = softwareSystem "Shop" {
            perspectives {
                Security "OAuth2" "High"
                Cost "Run cost" "$1k"
            }
        }
        b = softwareSystem "Billing" {
            perspectives {
                Cost "Run cost" "$2k"
            }
        }
        u -> s "Uses"
    }
    views {
        systemLandscape "Land" { include * }
    }
}`

function store() { return useWorkspaceStore.getState() }

describe('Perspective Lens follows the workspace', () => {
  beforeEach(() => {
    store().loadWorkspace(parseDSL(DSL).workspace)
  })

  it('turns off when the last perspective with that name is removed', () => {
    store().setActivePerspective('security')
    store().updateElement('s', { perspectives: [{ name: 'Cost', description: 'Run cost', value: '$1k' }] })
    expect(store().activePerspective).toBeNull()
  })

  it('stays on while another element or relationship still has the perspective', () => {
    store().setActivePerspective('Cost')
    store().updateElement('s', { perspectives: undefined })
    expect(store().activePerspective).toBe('Cost')
    store().updateElement('b', { perspectives: undefined })
    expect(store().activePerspective).toBeNull()
  })

  it('turns off when undo takes the perspective away', () => {
    const rel = store().workspace!.model.relationships[0]
    store().updateRelationship(rel.id, { perspectives: [{ name: 'Latency', description: 'p99 under 120 ms' }] })
    store().setActivePerspective('Latency')
    store().undo()
    expect(store().workspace!.model.relationships[0].perspectives).toBeUndefined()
    expect(store().activePerspective).toBeNull()
  })

  it('turns off when its only element is deleted', () => {
    store().setActivePerspective('Security')
    store().deleteElements(['s'])
    expect(store().activePerspective).toBeNull()
  })

  it('leaves the lens alone on edits that keep the perspective', () => {
    store().setActivePerspective('Security')
    store().updateElement('u', { description: 'A shopper' })
    store().updateElement('s', { perspectives: [{ name: 'Security', description: 'OIDC' }] })
    expect(store().activePerspective).toBe('Security')
  })
})
