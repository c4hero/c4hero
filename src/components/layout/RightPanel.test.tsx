import { render, screen, fireEvent, act } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useWorkspaceStore } from '@/store/workspace'
import { parseDSL } from '@/lib/dsl'
import type { Workspace } from '@/types/model'
import RightPanel from './RightPanel'
import { loadWorkspaceDocument } from '@/lib/workspaceDocument'

vi.mock('lucide-react', () => ({
  X: () => null,
  Plus: () => null,
  ArrowRight: () => null,
  ExternalLink: () => null,
  Sparkles: () => null,
  Loader2: () => null,
  Eye: () => null,
  EyeOff: () => null,
  Layers: () => null,
  Trash2: () => null,
  Lock: () => null,
  LockOpen: () => null,
  Radar: () => null,
  RefreshCw: () => null,
  AlertTriangle: () => null,
  Settings: () => null,
  ChevronDown: () => null,
  CircleDashed: () => null,
  ChevronRight: () => null,
  ArrowUpRight: () => null,
  ArrowDownLeft: () => null,
  // PerspectivesEditor icons
  Pencil: () => null,
  Check: () => null,
  // DocsPane icons
  BookOpen: () => null,
  FilePlus2: () => null,
  Scale: () => null,
  ArrowLeft: () => null,
  // elementMeta icons
  UserRound: () => null,
  Globe: () => null,
  Box: () => null,
  Puzzle: () => null,
}))

function makeWs(): Workspace {
  return {
    name: 'Test',
    model: {
      people: [{ id: 'alice', type: 'person', name: 'Alice', tags: ['Element', 'Person'], properties: {} }],
      softwareSystems: [{ id: 'api', type: 'softwareSystem', name: 'API', tags: ['Element', 'Software System'], properties: {}, containers: [] }],
      relationships: [{ id: 'rel1', sourceId: 'alice', destinationId: 'api', description: 'uses', tags: ['Relationship'], properties: {} }],
      groups: [],
    },
    views: {
      systemLandscapeViews: [],
      systemContextViews: [],
      containerViews: [],
      componentViews: [],
      configuration: { styles: { elements: [], relationships: [] } },
    },
  }
}

beforeEach(() => {
  useWorkspaceStore.getState().closeWorkspace()
})

describe('RightPanel', () => {
  it('returns null when no workspace', () => {
    const { container } = render(<RightPanel />)
    expect(container.firstChild).toBeNull()
  })

  it('returns outer div but empty when nothing selected', () => {
    useWorkspaceStore.getState().loadWorkspace(makeWs())
    useWorkspaceStore.getState().clearSelection()
    const { container } = render(<RightPanel />)
    // Component renders a wrapper div but no inner content when nothing is selected
    const wrapper = container.firstChild as HTMLElement
    expect(wrapper).not.toBeNull()
    // No text content meaningful — the inner children should be null
    expect(wrapper.textContent).toBe('')
  })

  it('shows element name when element is selected', () => {
    useWorkspaceStore.getState().loadWorkspace(makeWs())
    useWorkspaceStore.getState().selectElements(['alice'])
    render(<RightPanel />)
    expect(screen.getByText('Alice')).toBeTruthy()
  })

  it('shows correct element type label', () => {
    useWorkspaceStore.getState().loadWorkspace(makeWs())
    useWorkspaceStore.getState().selectElements(['alice'])
    render(<RightPanel />)
    expect(screen.getByText('Person')).toBeTruthy()
  })

  it('has no standalone impact button — the delete confirmation carries the report', () => {
    useWorkspaceStore.getState().loadWorkspace(makeWs())
    useWorkspaceStore.getState().selectElements(['alice'])
    render(<RightPanel />)

    // Exploratory impact stays reachable via the command palette only; the
    // inspector's delete flow surfaces the full report in its confirmation.
    expect(screen.queryByRole('button', { name: 'What breaks if this is removed' })).toBeNull()
  })

  it('offers a Docs tab that explains docs need a folder-backed workspace', () => {
    useWorkspaceStore.getState().loadWorkspace(makeWs())
    useWorkspaceStore.getState().selectElements(['alice'])
    render(<RightPanel />)
    fireEvent.click(screen.getByRole('tab', { name: 'Docs' }))
    expect(screen.getByRole('tab', { name: 'Docs' }).getAttribute('aria-selected')).toBe('true')
    // No folder is open in tests, so the pane says how to get docs.
    expect(screen.getByText(/Open this workspace from a folder/)).toBeTruthy()
  })

  it('tucks the element ID behind a collapsed Advanced section', async () => {
    useWorkspaceStore.getState().loadWorkspace(makeWs())
    useWorkspaceStore.getState().selectElements(['alice'])
    render(<RightPanel />)

    // Collapsed by default — the ID field is not in the document.
    expect(screen.queryByLabelText('Element ID')).toBeNull()

    const disclosure = screen.getByRole('button', { name: /advanced/i })
    expect(disclosure.getAttribute('aria-expanded')).toBe('false')
    await userEvent.click(disclosure)
    expect(disclosure.getAttribute('aria-expanded')).toBe('true')

    // Expanded: the ID is editable and commits through updateElementId.
    const idField = screen.getByLabelText('Element ID') as HTMLInputElement
    expect(idField.value).toBe('alice')
    await userEvent.clear(idField)
    await userEvent.type(idField, 'customer')
    fireEvent.blur(idField)
    expect(useWorkspaceStore.getState().workspace!.model.people[0].id).toBe('customer')
  })

  it('shows relationship description when relationship selected', () => {
    useWorkspaceStore.getState().loadWorkspace(makeWs())
    useWorkspaceStore.getState().selectRelationship('rel1')
    render(<RightPanel />)
    // Description appears in an input field
    expect(screen.getByDisplayValue('uses')).toBeTruthy()
  })

  it('keeps relationship defaults neutral until explicitly set and allows clearing them', async () => {
    const user = userEvent.setup()
    useWorkspaceStore.getState().loadWorkspace(makeWs())
    useWorkspaceStore.getState().selectRelationship('rel1')
    render(<RightPanel />)

    const defaultInteraction = screen.getByRole('button', { name: 'Interaction style: Default' })
    const syncInteraction = screen.getByRole('button', { name: 'Interaction style: Synchronous' })
    const defaultLineStyle = screen.getByRole('button', { name: 'Line style: Default' })
    const straightLineStyle = screen.getByRole('button', { name: 'Line style: Straight' })

    expect(defaultInteraction.getAttribute('aria-pressed')).toBe('true')
    expect(syncInteraction.getAttribute('aria-pressed')).toBe('false')
    expect(defaultLineStyle.getAttribute('aria-pressed')).toBe('true')
    expect(straightLineStyle.getAttribute('aria-pressed')).toBe('false')

    await user.click(screen.getByRole('button', { name: 'Interaction style: Asynchronous' }))
    await user.click(straightLineStyle)

    let relationship = useWorkspaceStore.getState().workspace?.model.relationships.find((item) => item.id === 'rel1')
    expect(relationship?.interactionStyle).toBe('Asynchronous')
    expect(relationship?.lineStyle).toBe('Straight')

    await user.click(defaultInteraction)
    await user.click(defaultLineStyle)

    relationship = useWorkspaceStore.getState().workspace?.model.relationships.find((item) => item.id === 'rel1')
    expect(relationship?.interactionStyle).toBeUndefined()
    expect(relationship?.lineStyle).toBeUndefined()
  })

  it('commits relationship technology before subsequent relationship button edits', async () => {
    const user = userEvent.setup()
    useWorkspaceStore.getState().loadWorkspace(makeWs())
    useWorkspaceStore.getState().selectRelationship('rel1')
    render(<RightPanel />)

    const techRoot = screen.getByLabelText('Technology')
    const techInput = techRoot.querySelector('input')
    expect(techInput).not.toBeNull()

    await user.click(techInput!)
    await user.keyboard('gRPC')
    await user.tab()
    await user.click(screen.getByRole('button', { name: 'Line style: Orthogonal' }))

    const relationship = useWorkspaceStore.getState().workspace?.model.relationships.find((item) => item.id === 'rel1')
    expect(relationship).toMatchObject({
      technology: 'gRPC',
      lineStyle: 'Orthogonal',
    })
  })

  it('deduplicates relationship technology tokens while preserving first casing', async () => {
    const user = userEvent.setup()
    useWorkspaceStore.getState().loadWorkspace(makeWs())
    useWorkspaceStore.getState().selectRelationship('rel1')
    render(<RightPanel />)

    const techRoot = screen.getByLabelText('Technology')
    const techInput = techRoot.querySelector('input')
    expect(techInput).not.toBeNull()

    await user.click(techInput!)
    await user.keyboard('gRPC, REST, grpc, ')

    const relationship = useWorkspaceStore.getState().workspace?.model.relationships.find((item) => item.id === 'rel1')
    expect(relationship?.technology).toBe('gRPC, REST')
  })

  it('shows group name when group selected', () => {
    useWorkspaceStore.getState().loadWorkspace(makeWs())
    const groupId = useWorkspaceStore.getState().addGroup('My Team', ['alice'])
    useWorkspaceStore.getState().selectGroup(groupId)
    render(<RightPanel />)
    // Group name appears in an input field
    expect(screen.getByDisplayValue('My Team')).toBeTruthy()
  })

  it('shows static hint instead of Delete button when selected element is the focal scope of the active view', () => {
    // Use a custom workspace: 'api' system has a container, plus a container view scoped to 'api'.
    // When 'api' is selected on its own container view, the trash button must be replaced
    // with the "scopes the current view" hint.
    const ws: Workspace = {
      name: 'T',
      model: {
        people: [],
        softwareSystems: [{
          id: 'api', type: 'softwareSystem', name: 'API', tags: ['Element', 'Software System'], properties: {},
          containers: [{ id: 'web', type: 'container', name: 'Web', tags: ['Element', 'Container'], properties: {}, components: [] }],
        }],
        relationships: [], groups: [],
      },
      views: {
        systemLandscapeViews: [], systemContextViews: [], componentViews: [],
        containerViews: [{
          type: 'container', key: 'cont', softwareSystemId: 'api',
          elements: [{ id: 'web' }], relationships: [],
        }],
        configuration: { styles: { elements: [], relationships: [] } },
      },
    }
    useWorkspaceStore.getState().loadWorkspace(ws)
    useWorkspaceStore.getState().setActiveView('cont')
    useWorkspaceStore.getState().selectElements(['api'])
    render(<RightPanel />)

    const btn = screen.getByLabelText(/delete from model.*focal scope/i)
    expect((btn as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByText(/scopes the current view/i)).toBeTruthy()
  })

  it('routes Delete from model through impact-aware confirmDelete', () => {
    // Load a system w/ containers and select on landscape view (where the system is NOT focal).
    const ws: Workspace = {
      name: 'T',
      model: {
        people: [],
        softwareSystems: [{
          id: 'api', type: 'softwareSystem', name: 'API', tags: ['Element', 'Software System'], properties: {},
          containers: [
            { id: 'web', type: 'container', name: 'Web', tags: [], properties: {}, components: [] },
            { id: 'db',  type: 'container', name: 'DB',  tags: [], properties: {}, components: [] },
          ],
        }],
        relationships: [], groups: [],
      },
      views: {
        systemLandscapeViews: [{ type: 'systemLandscape', key: 'land', elements: [{ id: 'api' }], relationships: [] }],
        systemContextViews: [], containerViews: [], componentViews: [],
        configuration: { styles: { elements: [], relationships: [] } },
      },
    }
    useWorkspaceStore.getState().loadWorkspace(ws)
    useWorkspaceStore.getState().setActiveView('land')
    useWorkspaceStore.getState().selectElements(['api'])
    render(<RightPanel />)

    fireEvent.click(screen.getByLabelText(/delete from model/i))
    const pd = useWorkspaceStore.getState().pendingDelete
    expect(pd?.impact?.descendantContainers).toBe(2)
    expect(pd?.message).toMatch(/Delete "API" from the model/)
  })

  it('close button clears selection', async () => {
    useWorkspaceStore.getState().loadWorkspace(makeWs())
    useWorkspaceStore.getState().selectElements(['alice'])
    render(<RightPanel />)

    // The X button is mocked to return null, but onClose is passed to button onClick
    // We need to find the close button — since X icon is mocked to null, look by aria-label
    const buttons = screen.getAllByRole('button')
    // We'll click all btn-icon buttons to find the one that clears selection
    await act(async () => {
      // Tab buttons also exist; the close button is the one that calls clearSelection
      // The close button is positioned after MoreHorizontal in the header
      // With mocked icons both null, buttons are still rendered with their onClick
      // Find buttons and click the one that clears selection
      for (const btn of buttons) {
        if (btn.className.includes('btn-icon')) {
          // Try clicking — the clearSelection one will clear selectedElementIds
          const before = useWorkspaceStore.getState().selectedElementIds
          if (before.length > 0) {
            fireEvent.click(btn)
            const after = useWorkspaceStore.getState().selectedElementIds
            if (after.length === 0) break
            // If still not cleared, restore and try next
            useWorkspaceStore.getState().selectElements(['alice'])
          }
        }
      }
    })
    expect(useWorkspaceStore.getState().selectedElementIds).toHaveLength(0)
  })
})

describe('RightPanel — Remove from view button (touch parity)', () => {
  function makeWsWithLandscape(): Workspace {
    return {
      name: 'T',
      model: {
        people: [],
        softwareSystems: [
          { id: 'a', type: 'softwareSystem', name: 'A', tags: [], properties: {}, containers: [] },
          { id: 'b', type: 'softwareSystem', name: 'B', tags: [], properties: {}, containers: [] },
        ],
        relationships: [], groups: [],
      },
      views: {
        systemLandscapeViews: [{
          type: 'systemLandscape', key: 'land',
          elements: [{ id: 'a' }, { id: 'b' }], relationships: [],
        }],
        systemContextViews: [], containerViews: [], componentViews: [],
        configuration: { styles: { elements: [], relationships: [] } },
      },
    }
  }

  it('removes the element from the active view without touching the model', () => {
    useWorkspaceStore.getState().loadWorkspace(makeWsWithLandscape())
    useWorkspaceStore.getState().setActiveView('land')
    useWorkspaceStore.getState().selectElements(['a'])
    render(<RightPanel />)

    fireEvent.click(screen.getByLabelText(/remove from view/i))

    const w = useWorkspaceStore.getState().workspace!
    // View shrunk to just b
    expect(w.views.systemLandscapeViews[0].elements.map(e => e.id)).toEqual(['b'])
    // Model still has both
    expect(w.model.softwareSystems.map(s => s.id).sort()).toEqual(['a', 'b'])
    // No confirm dialog
    expect(useWorkspaceStore.getState().pendingDelete).toBeNull()
  })

  it('does not render the button when the selected element is the focal scope', () => {
    const ws: Workspace = {
      name: 'T',
      model: {
        people: [],
        softwareSystems: [{
          id: 'sys', type: 'softwareSystem', name: 'Sys', tags: [], properties: {},
          containers: [{ id: 'c1', type: 'container', name: 'C1', tags: [], properties: {}, components: [] }],
        }],
        relationships: [], groups: [],
      },
      views: {
        systemLandscapeViews: [], systemContextViews: [], componentViews: [],
        containerViews: [{
          type: 'container', key: 'cont', softwareSystemId: 'sys',
          elements: [{ id: 'c1' }], relationships: [],
        }],
        configuration: { styles: { elements: [], relationships: [] } },
      },
    }
    useWorkspaceStore.getState().loadWorkspace(ws)
    useWorkspaceStore.getState().setActiveView('cont')
    useWorkspaceStore.getState().selectElements(['sys'])
    render(<RightPanel />)

    expect(screen.queryByLabelText(/remove from view/i)).toBeNull()
  })

  it('does not render the button when the element is not in the active view', () => {
    // Element exists in the model and is selected, but the active view doesn't
    // include it (rare cross-view selection state). Nothing to remove from this
    // view, so the button should be hidden.
    const ws: Workspace = {
      name: 'T',
      model: {
        people: [],
        softwareSystems: [
          { id: 'a', type: 'softwareSystem', name: 'A', tags: [], properties: {}, containers: [] },
          { id: 'b', type: 'softwareSystem', name: 'B', tags: [], properties: {}, containers: [] },
        ],
        relationships: [], groups: [],
      },
      views: {
        systemLandscapeViews: [{
          type: 'systemLandscape', key: 'land',
          elements: [{ id: 'a' }],  // b is NOT here
          relationships: [],
        }],
        systemContextViews: [], containerViews: [], componentViews: [],
        configuration: { styles: { elements: [], relationships: [] } },
      },
    }
    useWorkspaceStore.getState().loadWorkspace(ws)
    useWorkspaceStore.getState().setActiveView('land')
    useWorkspaceStore.getState().selectElements(['b'])
    render(<RightPanel />)

    expect(screen.queryByLabelText(/remove from view/i)).toBeNull()
  })
})

describe('RightPanel — relationships in an include * view (#230)', () => {
  // The container view from #230: `user -> ctrl` and `web -> api` sit below
  // the level the view shows, so it draws them as the implied User -> Web
  // and Web -> System B.
  function issueWorkspace(): Workspace {
    return parseDSL(`workspace {
      model {
        user = person "User"
        a = softwareSystem "System A" {
          web = container "Web" {
            ctrl = component "Controller"
          }
          db = container "Database"
        }
        b = softwareSystem "System B" {
          api = container "B API"
        }
        user -> ctrl "Uses"
        web -> db "Reads from"
        web -> api "Calls"
      }
      views {
        container a "ContainersA" {
          include *
        }
      }
    }`).workspace
  }

  function select(description: string) {
    useWorkspaceStore.getState().loadWorkspace(issueWorkspace())
    useWorkspaceStore.getState().setActiveView('ContainersA')
    const rel = useWorkspaceStore.getState().workspace!.model.relationships.find((r) => r.description === description)!
    useWorkspaceStore.getState().selectRelationship(rel.id)
    render(<RightPanel />)
    return rel
  }

  it('hides a relationship the view lists', () => {
    const rel = select('Reads from')
    expect(screen.queryByTestId('implied-relationship-note')).toBeNull()

    fireEvent.click(screen.getByLabelText('Remove relationship from view'))

    const view = useWorkspaceStore.getState().workspace!.views.containerViews[0]
    expect(view.relationships.map((r) => r.id)).not.toContain(rel.id)
    expect(view.excludedRelationshipIds).toEqual([rel.id])
  })

  it('says where an implied arrow comes from instead of offering to hide it', () => {
    // Hiding it would need `exclude "user -> web"`, which the view cannot
    // keep, and removing `user -> ctrl` from the view would change nothing.
    select('Uses')
    expect(screen.queryByLabelText('Remove relationship from view')).toBeNull()
    expect(screen.getByTestId('implied-relationship-note').textContent).toContain('Shown in this view as User → Web')
  })
})

describe('RightPanel — perspectives from a read-only included file (TEA-406)', () => {
  const ROOT = `workspace "Org" {
    model {
        !include ro.dsl
        u = person "User"
        u -> a "Uses" {
            perspectives {
                Security "TLS 1.3"
            }
        }
    }
    views {
        systemLandscape "Land" { include * }
    }
}`
  // Has its own directive, so c4hero cannot write it back: read-only.
  const RO = `!const X "1"
a = softwareSystem "A"
b = softwareSystem "B"
a -> b "Calls" {
    perspectives {
        Security "mTLS"
    }
}
deploymentEnvironment "Prod" {
    n = deploymentNode "Node" {
        perspectives {
            Cost "Reserved instances"
        }
    }
}
`
  const read = async (path: string) => (path === 'ro.dsl' ? RO : null)

  async function load() {
    const { workspace } = await loadWorkspaceDocument({ content: ROOT, readInclude: read })
    useWorkspaceStore.getState().loadWorkspace(workspace)
    return workspace
  }

  it('offers no add or edit on a relationship the file owns', async () => {
    const ws = await load()
    const rel = ws.model.relationships.find((r) => r.description === 'Calls')!
    expect(rel.sourcePath).toBe('ro.dsl')
    useWorkspaceStore.getState().selectRelationship(rel.id)
    render(<RightPanel />)
    expect(screen.getByText('mTLS')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /add perspective/i })).toBeNull()
    expect(screen.queryByLabelText('Edit Security perspective')).toBeNull()
    const statusGroup = screen.getByTestId('relationship-status')
    const liveBtn = statusGroup.querySelector('button[aria-label="Status: Live"]') as HTMLButtonElement
    expect(liveBtn.disabled).toBe(true)
  })

  it('still offers them on a relationship in the root file', async () => {
    const ws = await load()
    const rel = ws.model.relationships.find((r) => r.description === 'Uses')!
    useWorkspaceStore.getState().selectRelationship(rel.id)
    render(<RightPanel />)
    expect(screen.getByText('TLS 1.3')).toBeTruthy()
    expect(screen.getByRole('button', { name: /add perspective/i })).toBeTruthy()
    const statusGroup = screen.getByTestId('relationship-status')
    const deprecatedBtn = statusGroup.querySelector('button[aria-label="Status: Deprecated"]') as HTMLButtonElement
    expect(deprecatedBtn.disabled).toBe(false)
  })

  it('sets, discovers workspace-only, and clears lifecycle status on a relationship', async () => {
    const user = userEvent.setup()
    const ws = makeWs()
    ws.model.relationships[0].status = 'Proposed'
    useWorkspaceStore.getState().loadWorkspace(ws)
    useWorkspaceStore.getState().selectRelationship('rel1')
    render(<RightPanel />)

    const statusGroup = screen.getByTestId('relationship-status')
    expect(statusGroup.querySelector('button[aria-label="Status: Proposed"]')?.getAttribute('aria-pressed')).toBe('true')

    await user.click(screen.getByRole('button', { name: 'Status: Deprecated' }))
    expect(useWorkspaceStore.getState().workspace?.model.relationships[0].status).toBe('Deprecated')

    await user.click(screen.getByRole('button', { name: 'Status: Not set' }))
    expect(useWorkspaceStore.getState().workspace?.model.relationships[0].status).toBeUndefined()
  })

  it('offers no add or edit on a deployment node the file owns', async () => {
    const ws = await load()
    expect(ws.model.deploymentEnvironments?.[0].sourcePath).toBe('ro.dsl')
    useWorkspaceStore.getState().selectElements(['n'])
    render(<RightPanel />)
    expect(screen.getByText('Reserved instances')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /add perspective/i })).toBeNull()
    expect(screen.queryByLabelText('Edit Cost perspective')).toBeNull()
  })
})

