/**
 * Layout quality (TEA-66), measured on the sample templates plus synthetic
 * fixtures (nested deployment nodes, groups inside and across system
 * boundaries, an unstructured graph, a large real-world landscape).
 *
 * 1. Stable incremental layout: when the model gains an element, nodes that
 *    were already placed do not move, and the new one lands where a fresh
 *    layout would put it next to its neighbour unless that spot is taken.
 * 2. Boundary-aware layout: boundaries and groups never overlap, and no
 *    node is drawn inside a box it does not belong to — after a full
 *    arrange, after an incremental add, and around locked nodes.
 * 3. Deterministic, and no slower than the dagre run it is built on.
 */
import { describe, it, expect } from 'vitest'
import type { Node } from '@xyflow/react'
import type { View, Workspace } from '@/types/model'
import { allViewsOf, findViewHelper } from '@/store/workspace-helpers'
import { parseDSL } from '@/lib/dsl'
import { LAYOUT_FIXTURES, bigContainerDsl } from '@/lib/testing/layoutFixtures'
import {
  addLeaf,
  boundaryReport,
  clearPositions,
  hubOf,
  layoutView,
  savePositions,
  totalDisplacement,
  type BoundaryReport,
} from '@/lib/testing/layoutMetrics'

type Case = { name: string; make: () => { workspace: Workspace; view: View } }

const CASES: Case[] = LAYOUT_FIXTURES.flatMap((fixture) => {
  const views = allViewsOf(fixture.make())
  return views
    .filter((view) => view.elements.length > 0)
    .map((view) => ({
      name: `${fixture.name}/${view.key}`,
      make: () => {
        const workspace = fixture.make()
        return { workspace, view: findViewHelper(workspace, view.key)! }
      },
    }))
})

function problems(report: BoundaryReport): string[] {
  return [...report.overlayOverlaps, ...report.foreignNodes, ...report.nodeOverlaps]
}

function positionsOf(nodes: Node[]): Record<string, { x: number; y: number }> {
  return Object.fromEntries(nodes.map((node) => [node.id, node.position]))
}

function relative(nodes: Node[], from: string, to: string) {
  const a = nodes.find((n) => n.id === from)!.position
  const b = nodes.find((n) => n.id === to)!.position
  return { x: b.x - a.x, y: b.y - a.y }
}

describe('layout quality fixtures', () => {
  it('cover container, component, deployment, grouped and plain views', () => {
    const types = new Set(CASES.map((c) => c.make().view.type))
    expect([...types].sort()).toEqual(['component', 'container', 'deployment', 'dynamic', 'systemContext', 'systemLandscape'])
    expect(CASES.length).toBeGreaterThan(50)
  })
})

describe('boundary-aware layout (TEA-66)', () => {
  it.each(CASES)('$name: a full arrange keeps boxes apart and outsiders out', ({ make }) => {
    const { workspace, view } = make()
    expect(problems(boundaryReport(layoutView(workspace, view)))).toEqual([])
  })

  it.each(CASES)('$name: arranging around locked nodes keeps boxes apart and outsiders out', ({ make }) => {
    const { workspace, view } = make()
    const first = layoutView(workspace, view)
    savePositions(view, first.nodes)
    // Lock the busiest node and the last one somewhere new, then re-arrange.
    const lockIds = new Set([hubOf(workspace, view, first.nodes), first.nodes[first.nodes.length - 1].id])
    for (const el of view.elements) {
      if (!lockIds.has(el.id)) continue
      el.locked = true
      el.x = el.x! + 400
      el.y = el.y! + 200
    }
    const locked = Object.fromEntries(view.elements.filter((el) => el.locked).map((el) => [el.id, { x: el.x, y: el.y }]))
    clearPositions(view)

    const result = layoutView(workspace, view)

    expect(problems(boundaryReport(result))).toEqual([])
    for (const [id, at] of Object.entries(locked)) {
      expect(result.nodes.find((n) => n.id === id)!.position).toEqual(at)
    }
  })

  it('lays nested deployment nodes out inside their parents', () => {
    const { workspace, view } = CASES.find((c) => c.name === 'deployment/LiveDeployment')!.make()
    const { overlays } = layoutView(workspace, view)
    const box = (name: string) => {
      const node = workspace.model.deploymentEnvironments.flatMap((env) => {
        const all = [...env.deploymentNodes]
        for (let i = 0; i < all.length; i++) all.push(...all[i].children)
        return all
      }).find((n) => n.name === name)!
      return overlays.find((o) => o.id === `__scope_boundary__${node.id}`)!.rect
    }
    const inside = (inner: ReturnType<typeof box>, outer: ReturnType<typeof box>) =>
      inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h
    expect(inside(box('EKS'), box('App tier'))).toBe(true)
    expect(inside(box('App tier'), box('us-east-1'))).toBe(true)
    expect(inside(box('RDS'), box('Data tier'))).toBe(true)
    expect(inside(box('us-west-2'), box('AWS'))).toBe(true)
  })

  it('spaces boxes by the padding they are drawn with, not one stacked per nesting level', () => {
    const { workspace, view } = CASES.find((c) => c.name === 'deployment/LiveDeployment')!.make()
    const { overlays } = layoutView(workspace, view)
    const box = (name: string) => {
      const node = workspace.model.deploymentEnvironments[0].deploymentNodes.find((n) => n.name === name)!
      return overlays.find((o) => o.id === `__scope_boundary__${node.id}`)!.rect
    }
    // AWS nests three levels deep. Stacking each level's padding made the
    // layout treat it as far larger than drawn and pushed its sibling 196px
    // away; with the drawn padding the two sit within two box gaps (72px each).
    const aws = box('AWS')
    const gap = box('Payments provider').y - (aws.y + aws.h)
    expect(gap).toBeGreaterThan(0)
    expect(gap).toBeLessThan(144)
  })
})

describe('stable incremental layout (TEA-66)', () => {
  it.each(CASES)('$name: adding a leaf to the busiest node moves nothing already placed', ({ make }) => {
    const { workspace, view } = make()
    const before = layoutView(workspace, view)
    savePositions(view, before.nodes)
    const anchor = hubOf(workspace, view, before.nodes)
    const newId = addLeaf(workspace, view, anchor)

    const after = layoutView(workspace, view)

    const existing = after.nodes.filter((n) => n.id !== newId)
    expect(positionsOf(existing)).toEqual(positionsOf(before.nodes))
    expect(problems(boundaryReport(after))).toEqual([])
  })

  it('places the new leaf where a fresh layout would, relative to its neighbour, when that spot is free', { timeout: 60_000 }, () => {
    // Across every fixture: the new node's offset from the element it was
    // attached to matches a fresh layout's in most views, and is never far off.
    let exact = 0
    let worst = 0
    let reArrangeMovement = 0
    for (const { make } of CASES) {
      const { workspace, view } = make()
      const before = layoutView(workspace, view)
      savePositions(view, before.nodes)
      const anchor = hubOf(workspace, view, before.nodes)
      const newId = addLeaf(workspace, view, anchor)
      const incremental = layoutView(workspace, view)
      clearPositions(view)
      const fresh = layoutView(workspace, view)
      reArrangeMovement += totalDisplacement(before.nodes, fresh.nodes.filter((n) => n.id !== newId))

      const a = relative(incremental.nodes, anchor, newId)
      const b = relative(fresh.nodes, anchor, newId)
      const deviation = Math.hypot(a.x - b.x, a.y - b.y)
      if (deviation === 0) exact++
      worst = Math.max(worst, deviation)
    }
    expect(exact / CASES.length).toBeGreaterThan(0.7)
    expect(worst).toBeLessThan(1500)
    // A full re-arrange of the same change moves existing nodes a lot; the
    // incremental placement above moved them by 0.
    expect(reArrangeMovement).toBeGreaterThan(10_000)
  })

  it('places several new elements at once without moving placed or locked ones', () => {
    // What a view-membership rule does: elements arrive with no position.
    const { workspace, view } = CASES.find((c) => c.name === 'groups/Alpha')!.make()
    const before = layoutView(workspace, view)
    savePositions(view, before.nodes)
    view.elements.find((el) => el.id === before.nodes[0].id)!.locked = true
    const added = [addLeaf(workspace, view, 'a3', 'n1'), addLeaf(workspace, view, 'b1', 'n2'), addLeaf(workspace, view, 'user', 'n3')]

    const after = layoutView(workspace, view)

    expect(positionsOf(after.nodes.filter((n) => !added.includes(n.id)))).toEqual(positionsOf(before.nodes))
    expect(problems(boundaryReport(after))).toEqual([])
  })

  it('removing an element and its relationship moves nothing else', () => {
    const { workspace, view } = CASES.find((c) => c.name === 'bigBank/Containers')!.make()
    const before = layoutView(workspace, view)
    savePositions(view, before.nodes)
    const removed = view.elements[1].id
    view.elements = view.elements.filter((el) => el.id !== removed)

    const after = layoutView(workspace, view)

    expect(positionsOf(after.nodes)).toEqual(positionsOf(before.nodes.filter((n) => n.id !== removed)))
  })
})

describe('determinism and cost (TEA-66)', () => {
  it.each(CASES.filter((c) => /deployment|groups|random|bigBank/.test(c.name)))(
    '$name: the same input gives the same layout, full and incremental',
    ({ make }) => {
      const run = () => {
        const { workspace, view } = make()
        const full = layoutView(workspace, view)
        savePositions(view, full.nodes)
        addLeaf(workspace, view, hubOf(workspace, view, full.nodes))
        return [positionsOf(full.nodes), positionsOf(layoutView(workspace, view).nodes)]
      }
      expect(run()).toEqual(run())
    },
  )

  it('lays out and extends a 200-node view with boundaries and groups quickly', { timeout: 30_000 }, () => {
    const { workspace } = parseDSL(bigContainerDsl(10, 20))
    const view = allViewsOf(workspace)[0]
    const t0 = performance.now()
    const full = layoutView(workspace, view)
    const fullMs = performance.now() - t0
    expect(full.nodes).toHaveLength(200)
    expect(problems(boundaryReport(full))).toEqual([])

    savePositions(view, full.nodes)
    addLeaf(workspace, view, hubOf(workspace, view, full.nodes))
    const t1 = performance.now()
    const incremental = layoutView(workspace, view)
    const incrementalMs = performance.now() - t1
    expect(problems(boundaryReport(incremental))).toEqual([])

    // Dagre itself takes ~200ms here on a laptop; placement adds little.
    // Loose bounds: this guards against a pathological search, not jitter.
    expect(fullMs).toBeLessThan(10_000)
    expect(incrementalMs).toBeLessThan(10_000)
  })

  it('relayouts a 200-node view around one locked element quickly', { timeout: 30_000 }, () => {
    const { workspace } = parseDSL(bigContainerDsl(10, 20))
    const view = allViewsOf(workspace)[0]
    const full = layoutView(workspace, view)
    savePositions(view, full.nodes)
    const lockedId = hubOf(workspace, view, full.nodes)
    const locked = view.elements.find((el) => el.id === lockedId)!
    locked.locked = true
    clearPositions(view)

    const t1 = performance.now()
    const relaid = layoutView(workspace, view)
    const relayoutMs = performance.now() - t1

    expect(relaid.nodes).toHaveLength(200)
    expect(relaid.nodes.find((n) => n.id === lockedId)!.position).toEqual({ x: locked.x, y: locked.y })
    expect(problems(boundaryReport(relaid))).toEqual([])
    // Every other node goes through the free-spot search here. Measured: the
    // search takes ~55ms of a ~400-700ms relayout (dagre is the rest), each
    // node taking its first candidate. Loose bound, as above: it guards
    // against a pathological search, not jitter.
    expect(relayoutMs).toBeLessThan(10_000)
  })
})
