import { describe, it, expect } from 'vitest'
import { parseDSL } from '@/lib/dsl'
import { buildBuildUpFrames, buildUpRelationshipIds, starterAnimationSteps } from './buildUpPlayback'
import { buildPlaybackFrames, playbackCameraNodeIds } from './flowPlayback'
import type { View, Workspace } from '@/types/model'

const DSL = `
workspace "Shop" {
  model {
    customer = person "Customer"
    admin = person "Admin"
    shop = softwareSystem "Shop" {
      web = container "Web"
      api = container "API Application"
      db = container "Database"
      queue = container "Queue"
    }
    other = softwareSystem "Other"
    customer -> web "Uses"
    admin -> web "Administers"
    web -> api "Calls"
    api -> db "Reads"
    api -> queue "Publishes"
    api -> other "Calls other"
    live = deploymentEnvironment "Live" {
      server = deploymentNode "Server" {
        inner = deploymentNode "Inner" {
          webInst = containerInstance web
        }
        apiInst = containerInstance api
      }
    }
  }
  views {
    container shop "containers" "Containers" {
      include *
      animation {
        customer web
        api db
      }
    }
    container shop "complete" "Every element named" {
      include customer web api
      animation {
        customer
        web
        api
      }
    }
    container shop "single" "One step" {
      include *
      animation {
        customer web api db queue admin other
      }
    }
    container shop "plain" "No steps" {
      include *
    }
    deployment shop "Live" "deploy" "Deployment" {
      include *
      animation {
        apiInst
        webInst
      }
    }
    dynamic shop "flow" "Flow" {
      customer -> web "Uses"
      web -> api "Calls"
    }
  }
}
`

function load(): Workspace {
  const { workspace, errors } = parseDSL(DSL)
  expect(errors).toEqual([])
  return workspace
}

function viewOf(workspace: Workspace, key: string): View {
  const all = [
    ...workspace.views.containerViews,
    ...workspace.views.deploymentViews,
    ...(workspace.views.dynamicViews ?? []),
  ]
  const view = all.find((v) => v.key === key)
  if (!view) throw new Error(`no view ${key}`)
  return view
}

const names = (workspace: Workspace, ids: Iterable<string>) => {
  const byId = new Map<string, string>()
  for (const p of workspace.model.people) byId.set(p.id, p.name)
  for (const s of workspace.model.softwareSystems) {
    byId.set(s.id, s.name)
    for (const c of s.containers) byId.set(c.id, c.name)
  }
  return [...ids].map((id) => byId.get(id) ?? id).sort()
}

describe('buildBuildUpFrames (TEA-412)', () => {
  it('adds each step to the ones before it and shows a relationship once both ends are shown', () => {
    const ws = load()
    const frames = buildBuildUpFrames(ws, viewOf(ws, 'containers'))
    expect(frames.map((f) => f.order)).toEqual(['1', '2', '3'])
    expect(names(ws, frames[0].visibleIds)).toEqual(['Customer', 'Web'])
    expect(names(ws, frames[1].visibleIds)).toEqual(['API Application', 'Customer', 'Database', 'Web'])
    const relDescriptions = (ids: Set<string>) =>
      ws.model.relationships.filter((r) => ids.has(r.id)).map((r) => r.description).sort()
    expect(relDescriptions(buildUpRelationshipIds(ws, viewOf(ws, 'containers'), frames[0]))).toEqual(['Uses'])
    expect(relDescriptions(buildUpRelationshipIds(ws, viewOf(ws, 'containers'), frames[1]))).toEqual(['Calls', 'Reads', 'Uses'])
    expect(frames[1].caption).toBe('Adds API Application, Database')
    expect(names(ws, frames[1].addedIds)).toEqual(['API Application', 'Database'])
  })

  it('shows the elements no step names in one last step, which is the full diagram', () => {
    const ws = load()
    const view = viewOf(ws, 'containers')
    const frames = buildBuildUpFrames(ws, view)
    const last = frames[2]
    expect(last.implicit).toBe(true)
    expect(frames[1].implicit).toBe(false)
    expect(last.addedNames.sort()).toEqual(['Admin', 'Other', 'Queue'])
    expect([...last.visibleIds].sort()).toEqual(view.elements.map((e) => e.id).sort())
    expect(buildUpRelationshipIds(ws, view, last).size).toBe(6)
  })

  it('adds no extra step when every element is named', () => {
    const ws = load()
    const frames = buildBuildUpFrames(ws, viewOf(ws, 'complete'))
    expect(frames).toHaveLength(3)
    expect(frames.every((f) => !f.implicit)).toBe(true)
  })

  it('has nothing to play with fewer than two steps, or none, as in Structurizr', () => {
    const ws = load()
    expect(buildBuildUpFrames(ws, viewOf(ws, 'single'))).toEqual([])
    expect(buildBuildUpFrames(ws, viewOf(ws, 'plain'))).toEqual([])
    expect(buildBuildUpFrames(null, viewOf(ws, 'containers'))).toEqual([])
    expect(buildBuildUpFrames(ws, undefined)).toEqual([])
  })

  it('drops ids the view does not show and steps left empty', () => {
    const ws = load()
    const view = viewOf(ws, 'complete')
    const pruned = { ...view, animation: [['ghost'], ['customer', 'ghost'], ['web', 'customer'], ['api']] }
    const frames = buildBuildUpFrames(ws, pruned)
    expect(frames.map((f) => f.addedNames)).toEqual([['Customer'], ['Web'], ['API Application']])
  })

  it('names an element once when a step repeats it', () => {
    const ws = load()
    const view = viewOf(ws, 'complete')
    const frames = buildBuildUpFrames(ws, { ...view, animation: [['customer', 'customer'], ['web']] })
    expect(frames.map((f) => f.addedNames)).toEqual([['Customer'], ['Web'], ['API Application']])
  })

  it('shows a deployment node with the first element it holds', () => {
    const ws = load()
    const frames = buildBuildUpFrames(ws, viewOf(ws, 'deploy'))
    expect(frames).toHaveLength(2)
    expect([...frames[0].visibleIds].sort()).toEqual(['apiInst', 'server'])
    expect([...frames[1].visibleIds].sort()).toEqual(['apiInst', 'inner', 'server', 'webInst'])
    expect(frames[1].addedIds.sort()).toEqual(['inner', 'webInst'])
    expect(frames[1].caption).toBe('Adds Web')
    expect(buildUpRelationshipIds(ws, viewOf(ws, 'deploy'), frames[0]).size).toBe(0)
    expect(buildUpRelationshipIds(ws, viewOf(ws, 'deploy'), frames[1]).size).toBe(1)
  })

  it('shortens a long caption', () => {
    const ws = load()
    const view = viewOf(ws, 'single')
    const frames = buildBuildUpFrames(ws, { ...view, animation: [['customer'], ['web', 'api', 'db', 'queue', 'admin', 'other']] })
    expect(frames[1].caption).toBe('Adds Web, API Application, Database, Queue and 2 more')
  })
})

describe('buildPlaybackFrames', () => {
  it('plays a dynamic view as a flow and a static view as a build-up', () => {
    const ws = load()
    const flow = buildPlaybackFrames(ws, viewOf(ws, 'flow'))
    expect(flow.map((f) => f.kind)).toEqual(['flow', 'flow'])
    const build = buildPlaybackFrames(ws, viewOf(ws, 'containers'))
    expect(build.map((f) => f.kind)).toEqual(['build', 'build', 'build'])
    expect(buildPlaybackFrames(ws, viewOf(ws, 'plain'))).toEqual([])
    expect(buildPlaybackFrames(ws, undefined)).toEqual([])
  })

  it('keeps a flow step\'s ends, or everything built so far, in the camera', () => {
    const ws = load()
    const [flowFrame] = buildPlaybackFrames(ws, viewOf(ws, 'flow'))
    expect([...playbackCameraNodeIds(flowFrame)].sort()).toEqual(['customer', 'web'])
    const build = buildPlaybackFrames(ws, viewOf(ws, 'containers'))
    expect([...playbackCameraNodeIds(build[1])].sort()).toEqual(['api', 'customer', 'db', 'web'])
  })
})

describe('starter animation steps (TEA-412)', () => {
  const STARTER_DSL = `
workspace "Bank" {
  model {
    customer = person "Customer"
    bank = softwareSystem "Bank" {
      spa = container "SPA"
      api = container "API"
      db = container "Database" "" "" "Database"
      events = container "Events" "" "" "Stream"
    }
    mail = softwareSystem "Mail" {
      tags "External"
    }
    vendor = softwareSystem "Vendor"
    customer -> spa "Uses"
    spa -> api "Calls"
    api -> db "Reads"
    api -> events "Publishes"
    api -> mail "Sends"
    api -> vendor "Calls"
  }
  views {
    systemLandscape "Landscape" {
      include *
    }
    systemContext bank "Context" {
      include *
    }
    container bank "Containers" {
      include *
    }
    systemLandscape "Systems" {
      include bank vendor
    }
    systemLandscape "Lonely" {
      include bank
    }
    styles {
      element "Stream" {
        shape Pipe
      }
    }
  }
}`
  const { workspace, errors } = parseDSL(STARTER_DSL)
  const view = (key: string): View => [
    ...workspace.views.systemLandscapeViews,
    ...workspace.views.systemContextViews,
    ...workspace.views.containerViews,
  ].find(v => v.key === key)!

  it('builds a container view up from people, through its containers and data stores, to the rest', () => {
    expect(errors).toEqual([])
    expect(starterAnimationSteps(workspace, view('Containers'))).toEqual([
      ['customer'],
      ['spa', 'api'],
      // A Database tag or a store shape (Pipe here) marks a data store.
      ['db', 'events'],
      ['mail', 'vendor'],
    ])
  })

  it('puts the system first on a context view, and external systems last on a landscape', () => {
    expect(starterAnimationSteps(workspace, view('Context'))).toEqual([['customer'], ['bank'], ['mail', 'vendor']])
    expect(starterAnimationSteps(workspace, view('Landscape'))).toEqual([['customer'], ['bank', 'vendor'], ['mail']])
  })

  it('gives each element its own step when they all land in one tier', () => {
    expect(starterAnimationSteps(workspace, view('Systems'))).toEqual([['bank'], ['vendor']])
  })

  it('has nothing to offer for a view with one element, or a dynamic view', () => {
    expect(starterAnimationSteps(workspace, view('Lonely'))).toEqual([])
    expect(starterAnimationSteps(workspace, { ...view('Containers'), type: 'dynamic' } as View)).toEqual([])
  })

  it('plays as a build-up once written to the view', () => {
    const containers = view('Containers')
    const frames = buildBuildUpFrames(workspace, { ...containers, animation: starterAnimationSteps(workspace, containers) })
    expect(frames.map(f => f.caption)).toEqual(['Adds Customer', 'Adds SPA, API', 'Adds Database, Events', 'Adds Mail, Vendor'])
  })
})
