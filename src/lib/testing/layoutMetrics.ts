/**
 * Test support for layout-quality checks (TEA-66): runs the canvas layout
 * pipeline outside React and measures what a reader of the diagram sees —
 * boundaries that overlap, nodes inside a boundary they do not belong to,
 * and how far already-placed nodes move when the model changes.
 */
import type { Edge, Node } from '@xyflow/react'
import type { ModelElement, View, Workspace } from '@/types/model'
import type { HighlightFilters } from '@/lib/highlight'
import { applyAutoLayout, expandedGroupElementIds } from '@/lib/canvasLayout'
import {
  buildBoundaryLayoutClusters,
  buildBoundaryNodes,
  buildGroupNodes,
  buildNodes,
} from '@/components/canvas/canvasBuilders'
import { buildDeploymentNodes, deploymentBoundaryMemberIds } from '@/components/canvas/deploymentBuilders'
import { buildRelationshipMap } from '@/store/workspace'
import { deploymentViewRelationships } from '@/lib/deployment'
import { wildcardImpliedRelationships } from '@/lib/dsl/wildcard'
import { invalidateElementIndex } from '@/store/workspace-helpers'

export type Rect = { x: number; y: number; w: number; h: number }
export type Overlay = { id: string; rect: Rect; memberIds: Set<string> }
export type LaidOutView = { nodes: Node[]; overlays: Overlay[] }

const NO_FILTERS: HighlightFilters = { tags: [], statuses: [], techs: [], teams: [] }

function hash(id: string): number {
  let h = 7
  for (let i = 0; i < id.length; i++) h = (Math.imul(h, 31) + id.charCodeAt(i)) | 0
  return Math.abs(h)
}

/** Cards are sized to their content on the canvas; vary sizes the same way,
 *  deterministically, so the checks are not tuned to one uniform card. */
export function cardSize(id: string): { width: number; height: number } {
  const h = hash(id)
  return { width: 220 + (h % 5) * 30, height: 110 + (h % 3) * 24 }
}

function rectOf(node: Node): Rect {
  return {
    x: node.position.x,
    y: node.position.y,
    w: Number(node.measured?.width ?? node.style?.width ?? 200),
    h: Number(node.measured?.height ?? node.style?.height ?? 100),
  }
}

/** The edges the canvas hands to the layout for this view. */
export function layoutEdges(workspace: Workspace, view: View): Edge[] {
  const edges: Edge[] = []
  if (view.type === 'deployment') {
    for (const rel of deploymentViewRelationships(workspace.model, view)) {
      edges.push({ id: rel.id, source: rel.sourceId, target: rel.destinationId })
    }
    return edges
  }
  const relationships = buildRelationshipMap(workspace)
  const ids = new Set(view.elements.map((e) => e.id))
  for (const vr of view.relationships) {
    const rel = relationships.get(vr.id)
    if (!rel || !ids.has(rel.sourceId) || !ids.has(rel.destinationId)) continue
    edges.push({ id: rel.id, source: rel.sourceId, target: rel.destinationId })
  }
  for (const implied of wildcardImpliedRelationships(workspace.model, view)) {
    edges.push({ id: implied.id, source: implied.sourceId, target: implied.destinationId })
  }
  return edges
}

/** Steps 1-4 of Canvas's layout memo, with measured card sizes. */
export function layoutView(workspace: Workspace, view: View): LaidOutView {
  const raw = view.type === 'deployment'
    ? buildDeploymentNodes(workspace, view, NO_FILTERS, [])
    : buildNodes(workspace, view, () => {}, NO_FILTERS, new Map(), new Set(), [])
  const nodes = raw.map((node) => ({ ...node, measured: cardSize(node.id) }))
  const edges = layoutEdges(workspace, view)
  const clusters = buildBoundaryLayoutClusters(workspace, view)
  const focalId = view.type === 'container' ? view.softwareSystemId : view.type === 'component' ? view.containerId : undefined
  const focalIds = new Set(clusters.find((c) => c.id === focalId)?.elementIds ?? [])
  const laidOut = applyAutoLayout(nodes, edges, view, workspace.model.groups, view.autoLayout?.direction ?? 'TB', focalIds, clusters)

  const groupNodes = buildGroupNodes(workspace, workspace.model.groups, laidOut, clusters)
  const boundaryNodes = buildBoundaryNodes(workspace, view, laidOut, groupNodes)
  const present = new Set(laidOut.map((n) => n.id))
  const clusterById = new Map(clusters.map((c) => [c.id, c]))
  const overlays: Overlay[] = []
  for (const node of boundaryNodes) {
    if ((node.data as { empty?: boolean }).empty) continue
    const scopeId = node.id.slice('__scope_boundary__'.length)
    const memberIds = view.type === 'deployment'
      ? deploymentBoundaryMemberIds(workspace, view, scopeId)
      : new Set(clusterById.get(scopeId)?.elementIds ?? [])
    overlays.push({ id: node.id, rect: rectOf(node), memberIds: new Set([...memberIds].filter((id) => present.has(id))) })
  }
  for (const node of groupNodes) {
    const group = workspace.model.groups.find((g) => `group-${g.id}` === node.id)!
    overlays.push({ id: node.id, rect: rectOf(node), memberIds: new Set(expandedGroupElementIds(group.elementIds, clusters, present)) })
  }
  return { nodes: laidOut, overlays }
}

function intersects(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y
}

function contains(outer: Rect, inner: Rect): boolean {
  return inner.x >= outer.x && inner.y >= outer.y
    && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h
}

function relation(a: Set<string>, b: Set<string>): 'disjoint' | 'aInB' | 'bInA' | 'partial' {
  let shared = 0
  for (const id of a) if (b.has(id)) shared++
  if (shared === 0) return 'disjoint'
  if (shared === a.size && a.size <= b.size) return 'aInB'
  if (shared === b.size) return 'bInA'
  return 'partial'
}

export interface BoundaryReport {
  /** Two boundaries/groups with no shared member whose boxes overlap, or a
   *  nested one sticking out of its parent. */
  overlayOverlaps: string[]
  /** A node drawn inside a boundary/group it is not a member of. */
  foreignNodes: string[]
  /** Two cards on top of each other. */
  nodeOverlaps: string[]
}

export function boundaryReport({ nodes, overlays }: LaidOutView): BoundaryReport {
  const report: BoundaryReport = { overlayOverlaps: [], foreignNodes: [], nodeOverlaps: [] }
  for (let i = 0; i < overlays.length; i++) {
    for (let j = i + 1; j < overlays.length; j++) {
      const a = overlays[i]
      const b = overlays[j]
      const rel = relation(a.memberIds, b.memberIds)
      if (rel === 'partial') continue // a group that only partly covers a boundary must cross its edge
      if (rel === 'disjoint' && intersects(a.rect, b.rect)) report.overlayOverlaps.push(`${a.id} x ${b.id}`)
      if (rel === 'aInB' && a.memberIds.size < b.memberIds.size && !contains(b.rect, a.rect)) report.overlayOverlaps.push(`${a.id} out of ${b.id}`)
      if (rel === 'bInA' && b.memberIds.size < a.memberIds.size && !contains(a.rect, b.rect)) report.overlayOverlaps.push(`${b.id} out of ${a.id}`)
    }
  }
  for (const overlay of overlays) {
    for (const node of nodes) {
      if (overlay.memberIds.has(node.id)) continue
      if (intersects(overlay.rect, rectOf(node))) report.foreignNodes.push(`${node.id} in ${overlay.id}`)
    }
  }
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      if (intersects(rectOf(nodes[i]), rectOf(nodes[j]))) report.nodeOverlaps.push(`${nodes[i].id} x ${nodes[j].id}`)
    }
  }
  return report
}

/** Write laid-out positions back to the view, as syncAutoLayoutPositions does. */
export function savePositions(view: View, nodes: Node[]): void {
  const byId = new Map(nodes.map((n) => [n.id, n.position]))
  for (const el of view.elements) {
    const p = byId.get(el.id)
    if (p && (el.x === undefined || el.y === undefined)) { el.x = p.x; el.y = p.y }
  }
}

export function clearPositions(view: View): void {
  for (const el of view.elements) {
    if (el.locked) continue
    delete el.x
    delete el.y
    delete el.pinned
  }
}

export function totalDisplacement(before: Node[], after: Node[]): number {
  const was = new Map(before.map((n) => [n.id, n.position]))
  let sum = 0
  for (const node of after) {
    const p = was.get(node.id)
    if (p) sum += Math.hypot(node.position.x - p.x, node.position.y - p.y)
  }
  return Math.round(sum)
}

function findDeploymentParent(workspace: Workspace, leafId: string) {
  for (const env of workspace.model.deploymentEnvironments ?? []) {
    const stack = [...env.deploymentNodes]
    while (stack.length > 0) {
      const node = stack.pop()!
      if (node.infrastructureNodes.some((n) => n.id === leafId)
        || node.containerInstances.some((n) => n.id === leafId)
        || node.softwareSystemInstances.some((n) => n.id === leafId)) return node
      stack.push(...node.children)
    }
  }
  return undefined
}

function findModelElement(workspace: Workspace, id: string): { element: ModelElement; parent?: ModelElement } | undefined {
  for (const person of workspace.model.people) if (person.id === id) return { element: person }
  for (const sys of workspace.model.softwareSystems) {
    if (sys.id === id) return { element: sys }
    for (const c of sys.containers) {
      if (c.id === id) return { element: c, parent: sys }
      for (const comp of c.components) if (comp.id === id) return { element: comp, parent: c }
    }
  }
  return undefined
}

/** Add one new element next to `anchorId` and one relationship from the
 *  anchor to it, the way an edit in the app would: a container joins the
 *  anchor's system, a component its container, an infrastructure node its
 *  deployment node; anything else becomes a new software system. */
export function addLeaf(workspace: Workspace, view: View, anchorId: string, newId = 'tea66_new'): string {
  const base = { id: newId, name: 'New element', tags: [] as string[], properties: {} }
  if (view.type === 'deployment') {
    const host = findDeploymentParent(workspace, anchorId)
    if (!host) throw new Error(`no deployment node hosts ${anchorId}`)
    host.infrastructureNodes.push({ ...base, type: 'infrastructureNode' })
  } else {
    const found = findModelElement(workspace, anchorId)
    if (found?.element.type === 'container' && found.parent?.type === 'softwareSystem') {
      found.parent.containers.push({ ...base, type: 'container', components: [] })
    } else if (found?.element.type === 'component' && found.parent?.type === 'container') {
      found.parent.components.push({ ...base, type: 'component' })
    } else {
      workspace.model.softwareSystems.push({ ...base, type: 'softwareSystem', containers: [] })
    }
  }
  const relId = `${newId}_rel`
  workspace.model.relationships.push({ id: relId, sourceId: anchorId, destinationId: newId, tags: [], properties: {} })
  view.elements.push({ id: newId })
  if (view.type !== 'deployment') view.relationships.push({ id: relId })
  invalidateElementIndex(workspace)
  return newId
}

/** The node with the most edges in the view (first in view order on a tie). */
export function hubOf(workspace: Workspace, view: View, nodes: Node[]): string {
  const degree = new Map<string, number>()
  for (const edge of layoutEdges(workspace, view)) {
    degree.set(edge.source, (degree.get(edge.source) ?? 0) + 1)
    degree.set(edge.target, (degree.get(edge.target) ?? 0) + 1)
  }
  const ids = nodes.map((n) => n.id)
  let best = ids[0]
  for (const id of ids) if ((degree.get(id) ?? 0) > (degree.get(best) ?? 0)) best = id
  return best
}

export function centerDistance(nodes: Node[], a: string, b: string): number {
  const na = nodes.find((n) => n.id === a)!
  const nb = nodes.find((n) => n.id === b)!
  const ra = rectOf(na)
  const rb = rectOf(nb)
  return Math.round(Math.hypot((ra.x + ra.w / 2) - (rb.x + rb.w / 2), (ra.y + ra.h / 2) - (rb.y + rb.h / 2)))
}
