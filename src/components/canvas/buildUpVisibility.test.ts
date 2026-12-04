import { describe, it, expect } from 'vitest'
import type { Edge, Node } from '@xyflow/react'
import { parseDSL } from '@/lib/dsl'
import { buildBuildUpFrames } from '@/lib/buildUpPlayback'
import { buildBoundaryNodes, buildGroupNodes, buildBoundaryLayoutClusters } from './canvasBuilders'
import { hideEdgesOfHiddenNodes, markBuildUpEdges, showBuildUpNodes, showDrawnOverlays } from './buildUpVisibility'

const { workspace } = parseDSL(`
workspace "W" {
  model {
    customer = person "Customer"
    shop = softwareSystem "Shop" {
      group "Back end" {
        api = container "API"
        db = container "DB"
      }
      web = container "Web"
    }
    customer -> web "Uses"
    web -> api "Calls"
    api -> db "Reads"
  }
  views {
    container shop "c" {
      include *
      animation {
        customer
        web api
        db
      }
    }
  }
}`)
const view = workspace.views.containerViews[0]
const frames = buildBuildUpFrames(workspace, view)

function contentNodes(): Node[] {
  return view.elements.map((e, i) => ({
    id: e.id,
    position: { x: i * 300, y: 0 },
    measured: { width: 200, height: 100 },
    data: {},
  }))
}

function withOverlays(content: Node[]): Node[] {
  const groups = buildGroupNodes(workspace, workspace.model.groups, content, buildBoundaryLayoutClusters(workspace, view))
  return [...buildBoundaryNodes(workspace, view, content, groups), ...groups, ...content]
}

const edges: Edge[] = [
  { id: 'e1', source: 'customer', target: 'web' },
  { id: 'e2', source: 'web', target: 'api' },
  { id: 'e3', source: 'api', target: 'db' },
]

describe('build-up visibility on the canvas (TEA-412)', () => {
  it('hides what a step does not show yet, in place, and marks what it adds', () => {
    const nodes = showBuildUpNodes(contentNodes(), frames[1])
    const byId = new Map(nodes.map((n) => [n.id, n]))
    expect(byId.get('db')!.hidden).toBe(true)
    expect(byId.get('customer')!.hidden).toBe(false)
    expect(byId.get('customer')!.className).toBeUndefined()
    expect(byId.get('web')!.className).toBe('c4-buildup-node-new')
    expect(byId.get('db')!.position).toEqual(contentNodes().find((n) => n.id === 'db')!.position)
  })

  it('hides an element whose identifier starts like a group overlay\'s id', () => {
    const chat: Node = { id: 'group-chat', type: 'container', position: { x: 0, y: 0 }, data: {} }
    expect(showBuildUpNodes([chat], frames[0])[0].hidden).toBe(true)
  })

  it('shows a relationship once both of its ends show', () => {
    const nodes = showBuildUpNodes(contentNodes(), frames[1])
    expect(hideEdgesOfHiddenNodes(edges, nodes).map((e) => !!e.hidden)).toEqual([false, false, true])
    expect(hideEdgesOfHiddenNodes(edges, contentNodes())).toBe(edges)
  })

  it('marks the arrows a step completes, and only those', () => {
    const nodes = showBuildUpNodes(contentNodes(), frames[1])
    const marked = markBuildUpEdges(hideEdgesOfHiddenNodes([{ ...edges[0], className: 'keep' }, ...edges.slice(1)], nodes), frames[1])
    // Step 2 adds web and api: customer -> web and web -> api are new; api -> db is still hidden.
    expect(marked.map((e) => e.className)).toEqual(['keep c4-buildup-edge-new', 'c4-buildup-edge-new', undefined])
    expect(marked.map((e) => !!(e.data as { buildUpNew?: boolean } | undefined)?.buildUpNew)).toEqual([true, true, false])

    // Step 3 adds db: only api -> db is new.
    const step3 = markBuildUpEdges(hideEdgesOfHiddenNodes(edges, showBuildUpNodes(contentNodes(), frames[2])), frames[2])
    expect(step3.map((e) => e.className)).toEqual([undefined, undefined, 'c4-buildup-edge-new'])
  })

  it('shows a boundary with its first member and a group with its second, at full size', () => {
    const full = withOverlays(contentNodes())
    const boundary = full.find((n) => n.id.startsWith('__scope_boundary__'))!
    const group = full.find((n) => n.id.startsWith('group-'))!
    const overlay = (nodes: Node[], id: string) => nodes.find((n) => n.id === id)!

    const step1 = showDrawnOverlays(workspace, view, showBuildUpNodes(full, frames[0]))
    expect(overlay(step1, boundary.id).hidden).toBe(true)
    expect(overlay(step1, group.id).hidden).toBe(true)

    const step2 = showDrawnOverlays(workspace, view, showBuildUpNodes(full, frames[1]))
    expect(overlay(step2, boundary.id).hidden).toBeFalsy()
    expect(overlay(step2, boundary.id).style).toEqual(boundary.style)
    expect(overlay(step2, group.id).hidden).toBe(true)

    const step3 = showDrawnOverlays(workspace, view, showBuildUpNodes(full, frames[2]))
    expect(overlay(step3, group.id).hidden).toBeFalsy()

    // Leaving playback shows every overlay again.
    const after = showDrawnOverlays(workspace, view, step1.map((n) => (n.id.startsWith('__') || n.id.startsWith('group-') ? n : { ...n, hidden: undefined })))
    expect(after.every((n) => !n.hidden)).toBe(true)
  })
})
