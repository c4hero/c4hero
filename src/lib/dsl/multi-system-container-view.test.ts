import { describe, it, expect } from 'vitest'
import { parseDSL, serializeDSL } from './index'

/**
 * Verifies the Structurizr cookbook recipe for "Container View for Multiple
 * Software Systems" — https://docs.structurizr.com/dsl/cookbook/container-view-multiple-software-systems/
 *
 * The recipe uses `include c1 c2` (multiple element refs) on a container view
 * scoped to s1, so containers from BOTH s1 and s2 appear in one diagram.
 */

const RECIPE_DSL = `
workspace {
    model {
        s1 = softwareSystem "Software System 1" {
            c1 = container "Container 1"
        }
        s2 = softwareSystem "Software System 2" {
            c2 = container "Container 2"
        }
        c1 -> c2
    }
    views {
        container s1 {
            include c1 c2
            autoLayout lr
        }
    }
}
`.trim()

describe('Multi-system container view (Structurizr cookbook recipe)', () => {
  it('parses both containers (across system boundaries) into the view', () => {
    const { workspace, errors } = parseDSL(RECIPE_DSL)
    expect(errors).toEqual([])

    const view = workspace.views.containerViews[0]
    expect(view).toBeDefined()
    expect(view.softwareSystemId).toBeDefined()

    // Resolve element refs in the view back to names so the assertion is readable
    const elementsByName = view.elements
      .map(e => {
        for (const sys of workspace.model.softwareSystems) {
          for (const c of sys.containers) {
            if (c.id === e.id) return c.name
          }
        }
        return e.id
      })
      .sort()

    expect(elementsByName).toEqual(['Container 1', 'Container 2'])
  })

  it('round-trips through serialize/parse without losing the foreign container', () => {
    const parsed = parseDSL(RECIPE_DSL)
    const dsl2 = serializeDSL(parsed.workspace)
    const reparsed = parseDSL(dsl2)
    expect(reparsed.errors).toEqual([])

    const view = reparsed.workspace.views.containerViews[0]
    expect(view.elements).toHaveLength(2)

    // The cross-system relationship must also survive
    expect(reparsed.workspace.model.relationships).toHaveLength(1)
  })
})
