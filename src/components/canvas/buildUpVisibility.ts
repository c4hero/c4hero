import type { Edge, Node } from '@xyflow/react'
import type { View, Workspace } from '@/types/model'
import type { BuildUpFrame } from '@/lib/buildUpPlayback'
import { buildBoundaryLayoutClusters, buildBoundaryNodes, buildGroupNodes } from './canvasBuilders'

// Build-up playback (TEA-412) draws a static view's animation step by hiding
// what is not shown yet. Nothing is laid out again: every box keeps the place
// it has in the full diagram, so the diagram grows without moving. What a
// step adds is marked so it pops in with a ring (`c4-buildup-*` in index.css).

export const BUILD_UP_NEW_NODE_CLASS = 'c4-buildup-node-new'
export const BUILD_UP_NEW_EDGE_CLASS = 'c4-buildup-edge-new'

// By node type, not an id prefix: an element's id is its DSL identifier, and
// `group-chat` is a valid one. Deployment nodes are boundaries too, but they
// are content here, shown with their first instance like any element.
function isOverlay(node: Node): boolean {
  return node.type === 'group' || node.id.startsWith('__scope_boundary__')
}

/** Hide the content nodes this frame does not show yet and mark the ones its
 *  step adds. Overlays are left to `showDrawnOverlays`. */
export function showBuildUpNodes(nodes: Node[], frame: BuildUpFrame): Node[] {
  const added = new Set(frame.addedIds)
  return nodes.map((node) => {
    if (isOverlay(node)) return node
    if (!frame.visibleIds.has(node.id)) return { ...node, hidden: true, className: undefined }
    return { ...node, hidden: false, className: added.has(node.id) ? BUILD_UP_NEW_NODE_CLASS : undefined }
  })
}

/** Show the boundaries and groups the shown content nodes would draw on their
 *  own (a boundary with its first member, a group with its second, as in the
 *  full diagram), at their full-diagram size; hide the rest. With nothing
 *  hidden every overlay shows. */
export function showDrawnOverlays(workspace: Workspace, view: View | undefined, nodes: Node[]): Node[] {
  const content = nodes.filter((n) => !isOverlay(n))
  const shown = content.filter((n) => !n.hidden)
  let drawn: Set<string> | null = null
  if (view && shown.length < content.length) {
    const groups = buildGroupNodes(workspace, workspace.model.groups, shown, buildBoundaryLayoutClusters(workspace, view))
    const boundaries = buildBoundaryNodes(workspace, view, shown, groups)
    drawn = new Set(
      [...boundaries, ...groups]
        .filter((n) => !(n.data as { empty?: boolean } | undefined)?.empty)
        .map((n) => n.id),
    )
  }
  return nodes.map((node) => {
    if (!isOverlay(node)) return node
    const hidden = drawn !== null && !drawn.has(node.id)
    return (node.hidden ?? false) === hidden ? node : { ...node, hidden }
  })
}

/** Hide every edge with a hidden end: a relationship shows once both of its
 *  ends do, as in Structurizr. */
export function hideEdgesOfHiddenNodes(edges: Edge[], nodes: Node[]): Edge[] {
  const hidden = new Set(nodes.filter((n) => n.hidden).map((n) => n.id))
  if (hidden.size === 0) return edges
  return edges.map((edge) => (hidden.has(edge.source) || hidden.has(edge.target) ? { ...edge, hidden: true } : edge))
}

/** Mark the shown relationships this frame's step completes: those with an
 *  end it adds. Each element arrives in one step, so these are exactly the
 *  arrows that were not drawn at the step before. */
export function markBuildUpEdges(edges: Edge[], frame: BuildUpFrame): Edge[] {
  const added = new Set(frame.addedIds)
  return edges.map((edge) => {
    if (edge.hidden || !(added.has(edge.source) || added.has(edge.target))) return edge
    return {
      ...edge,
      className: edge.className ? `${edge.className} ${BUILD_UP_NEW_EDGE_CLASS}` : BUILD_UP_NEW_EDGE_CLASS,
      data: { ...edge.data, buildUpNew: true },
    }
  })
}
