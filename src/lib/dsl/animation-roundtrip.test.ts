import { describe, it, expect } from 'vitest'
import { parseDSL, serializeDSL } from './index'
import { cascadeDeleteElements, noteHiddenFromView } from '@/store/workspace-helpers'
import type { View, Workspace } from '@/types/model'

// TEA-411: `animation` steps on static and deployment views survive a save.
const DSL = `
workspace "Shop" {
    model {
        customer = person "Customer"
        shop = softwareSystem "Shop" {
            web = container "Web"
            api = container "API" {
                auth = component "Auth"
                orders = component "Orders"
            }
            db = container "DB"
            queue = container "Queue"
        }
        customer -> web "Uses"
        web -> api "Calls"
        api -> db "Reads"
        api -> queue "Publishes"
        live = deploymentEnvironment "Live" {
            node = deploymentNode "Server" {
                webInst = containerInstance web
                apiInst = containerInstance api
            }
        }
    }
    views {
        systemLandscape "landscape" {
            include *
            animation {
                customer
                shop
            }
        }
        systemContext shop "context" {
            include *
            animation {
                customer
                shop
            }
        }
        container shop "containers" {
            include *
            animation {
                customer web
                api
                db queue
            }
        }
        component api "components" {
            include *
            animation {
                auth
                orders
            }
        }
        deployment shop "Live" "deploy" {
            include *
            animation {
                node webInst
                apiInst
            }
        }
    }
}
`

function allViews(ws: Workspace): View[] {
  return [
    ...ws.views.systemLandscapeViews, ...ws.views.systemContextViews, ...ws.views.containerViews,
    ...ws.views.componentViews, ...(ws.views.deploymentViews ?? []),
  ]
}
const stepsOf = (ws: Workspace, key: string) => allViews(ws).find(v => v.key === key)?.animation

describe('animation blocks', () => {
  it('parses steps in order', () => {
    const { workspace: ws } = parseDSL(DSL)
    expect(stepsOf(ws, 'containers')).toEqual([['customer', 'web'], ['api'], ['db', 'queue']])
    expect(stepsOf(ws, 'deploy')?.length).toBe(2)
  })

  it('reports a step naming an unknown element and leaves the name out', () => {
    const typo = DSL.replace('customer web\n                api\n', 'customer wbe\n                api\n')
    expect(typo).not.toBe(DSL)
    const { workspace: ws, errors } = parseDSL(typo)
    expect(errors.map((e) => e.message)).toEqual(["Unresolved reference in animation: 'wbe'"])
    expect(stepsOf(ws, 'containers')).toEqual([['customer'], ['api'], ['db', 'queue']])
  })

  it('round-trips on every static view type', () => {
    const first = parseDSL(DSL).workspace
    const saved = serializeDSL(first)
    const second = parseDSL(saved)
    expect(second.errors ?? []).toEqual([])
    for (const v of allViews(first)) expect(stepsOf(second.workspace, v.key)).toEqual(v.animation)
    expect(serializeDSL(second.workspace)).toBe(saved)
    expect(saved).toMatch(/animation \{\n\s+customer web\n\s+api\n\s+db queue\n\s+\}/)
  })

  it('drops deleted elements and empty steps', () => {
    const ws = parseDSL(DSL).workspace
    cascadeDeleteElements(ws, ['api'])
    expect(stepsOf(ws, 'containers')).toEqual([['customer', 'web'], ['db', 'queue']])
    cascadeDeleteElements(ws, ['db', 'queue'])
    expect(stepsOf(ws, 'containers')).toEqual([['customer', 'web']])
    const saved = serializeDSL(ws)
    expect(parseDSL(saved).workspace.views.containerViews[0].animation).toEqual([['customer', 'web']])
  })

  it('leaves out an element removed from the view, and a step that empties', () => {
    const ws = parseDSL(DSL).workspace
    const v = ws.views.containerViews[0]
    v.includeAll = undefined
    v.elements = v.elements.filter(e => e.id !== '*' && e.id !== 'api' && e.id !== 'db' && e.id !== 'queue')
    const saved = serializeDSL(ws)
    expect(parseDSL(saved).workspace.views.containerViews[0].animation).toEqual([['customer', 'web']])
  })

  it('drops a deployment step left with only a deployment node', () => {
    const ws = parseDSL(DSL).workspace
    cascadeDeleteElements(ws, ['webInst'])
    // The model drops it too, so the view does not count as having steps.
    expect(stepsOf(ws, 'deploy')).toEqual([['apiInst']])
    const saved = serializeDSL(ws)
    expect(parseDSL(saved).workspace.views.deploymentViews?.[0].animation).toEqual([['apiInst']])
  })

  it('drops a deployment step left with only a deployment node when its instance is hidden', () => {
    const ws = parseDSL(DSL).workspace
    noteHiddenFromView(ws, ws.views.deploymentViews![0], ['webInst'])
    expect(stepsOf(ws, 'deploy')).toEqual([['apiInst']])
  })

  it('keeps a node for a later step when an earlier node-only step is dropped', () => {
    const ws = parseDSL(DSL).workspace
    ws.views.deploymentViews![0].animation = [['node'], ['node', 'webInst'], ['apiInst']]
    const saved = serializeDSL(ws)
    expect(parseDSL(saved).workspace.views.deploymentViews?.[0].animation).toEqual([['node', 'webInst'], ['apiInst']])
  })

  it('prunes steps when an element is hidden from the view', () => {
    const ws = parseDSL(DSL).workspace
    const v = ws.views.containerViews[0]
    noteHiddenFromView(ws, v, ['db', 'queue'])
    expect(v.animation).toEqual([['customer', 'web'], ['api']])
  })
})
