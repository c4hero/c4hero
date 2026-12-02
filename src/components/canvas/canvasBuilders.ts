import type { Node, Edge } from '@xyflow/react'
import { isHighlighted, isHighlightedRel, highlightActive, type HighlightFilters } from '@/lib/highlight'
import { buildElementMap, buildRelationshipMap } from '@/store/workspace'
import {
  expandedGroupElementIds,
  groupSpansBoundaryClusters,
  type LayoutBoundaryCluster,
} from '@/lib/canvasLayout'
import { CENTER_SLOT, handleId, pickSlots, type Side } from './handleSlots'
import { buildDeploymentLayoutClusters, buildDeploymentBoundaryNodes } from './deploymentBuilders'
import { deploymentViewRelationships } from '@/lib/deployment'
import { wildcardImpliedRelationships } from '@/lib/dsl/wildcard'
import { laneLetter, type PlaybackVisuals } from '@/lib/flowPlayback'
import type { ModelElement, ElementStyle, RelationshipStyle, View, Workspace } from '@/types/model'

import { buildDiagramStyleIndex, getElementStyle } from '@/lib/elementStyles'
export { buildStyleIndex, getElementStyle } from '@/lib/elementStyles'

/** Get the best matching relationship style based on tags */
function getRelationshipStyle(
  tags: string[],
  styles: RelationshipStyle[],
): RelationshipStyle | undefined {
  let matched: RelationshipStyle | undefined
  for (const style of styles) {
    if (tags.includes(style.tag)) {
      matched = { ...matched, ...style }
    }
  }
  return matched
}

/** Get child count for drill-down hint. External systems are opaque and excluded. */
function getChildCount(element: ModelElement): number | undefined {
  if (element.type === 'softwareSystem') {
    if (element.location === 'External') return undefined
    return element.containers.length
  }
  if (element.type === 'container') return element.components.length
  return undefined
}

function centerPair(sourceSide: Side, targetSide: Side) {
  return {
    sourceHandle: handleId(sourceSide, CENTER_SLOT, 'source'),
    targetHandle: handleId(targetSide, CENTER_SLOT, 'target'),
  }
}

/** Pick the best source/target handle sides based on relative node positions.
 *  Uses the center slot; buildEdges spreads them apart afterwards when several
 *  edges share a side. Handle ID format: {side}-{slot}-{type} */
function computeHandlePair(
  srcPos: { x: number; y: number },
  dstPos: { x: number; y: number },
): { sourceHandle: string; targetHandle: string } {
  const dx = dstPos.x - srcPos.x
  const dy = dstPos.y - srcPos.y

  // Use the dominant axis to pick sides
  if (Math.abs(dx) > Math.abs(dy)) {
    return dx > 0 ? centerPair('right', 'left') : centerPair('left', 'right')
  }
  return dy > 0 ? centerPair('bottom', 'top') : centerPair('top', 'bottom')
}

/** Pre-compute the set of element IDs that can be drilled into (have a child view).
 *  O(V) once instead of O(N * (tree + V)) per element in buildNodes. */
export function buildDrillableSet(workspace: Workspace): Set<string> {
  const drillable = new Set<string>()
  for (const v of workspace.views.containerViews) {
    if (v.softwareSystemId) drillable.add(v.softwareSystemId)
  }
  for (const v of workspace.views.systemContextViews) {
    if (v.softwareSystemId) drillable.add(v.softwareSystemId)
  }
  for (const v of workspace.views.componentViews) {
    if (v.containerId) drillable.add(v.containerId)
  }
  return drillable
}

/** Return the same boundary memberships buildBoundaryNodes will draw. */
export function buildBoundaryLayoutClusters(workspace: Workspace, view: View): LayoutBoundaryCluster[] {
  if (view.type === 'deployment') return buildDeploymentLayoutClusters(workspace, view)

  const viewElementIds = new Set(view.elements.map((element) => element.id))
  const clusters: LayoutBoundaryCluster[] = []

  if (view.type === 'container') {
    for (const sys of workspace.model.softwareSystems) {
      const elementIds = sys.containers
        .map((container) => container.id)
        .filter((id) => viewElementIds.has(id))
      if (elementIds.length > 0) clusters.push({ id: sys.id, elementIds })
    }
  } else if (view.type === 'component') {
    for (const sys of workspace.model.softwareSystems) {
      for (const container of sys.containers) {
        const elementIds = container.components
          .map((component) => component.id)
          .filter((id) => viewElementIds.has(id))
        if (elementIds.length > 0) clusters.push({ id: container.id, elementIds })
      }
    }
  }

  return clusters
}

/** Build React Flow nodes from workspace view (no edges yet — those need final positions). */
export function buildNodes(
  workspace: Workspace,
  view: View,
  onDrillIn: (elementId: string) => void,
  filters: HighlightFilters,
  viewCountMap: Map<string, number>,
  drillableIds: Set<string>,
  themeStyles: ElementStyle[],
  playback?: PlaybackVisuals | null,
): Node[] {
  const elementMap = buildElementMap(workspace)
  // Theme styles form the base layer. Truly custom workspace styles still
  // override them, but colors copied from our bundled palettes stay
  // theme-managed so switching themes updates node fills consistently.
  const styleIndex = buildDiagramStyleIndex(workspace, themeStyles)

  const active = !playback && highlightActive(filters)
  const nodes: Node[] = []

  for (const viewEl of view.elements) {
    const element = elementMap.get(viewEl.id)
    if (!element) continue

    const style = getElementStyle(element, styleIndex)
    const highlighted = active && isHighlighted(element, filters)
    const playbackState = playback ? playback.nodeState(element.id) : undefined
    const pos = { x: viewEl.x ?? 0, y: viewEl.y ?? 0 }

    let className: string | undefined
    if (playbackState) {
      className = `c4-playback-node-${playbackState}`
    } else if (active) {
      className = highlighted ? 'c4-node-highlighted' : 'c4-node-faded'
    }

    nodes.push({
      id: element.id,
      type: element.type,
      position: pos,
      data: {
        element,
        style,
        childCount: getChildCount(element),
        canDrill: drillableIds.has(element.id),
        onDrillIn,
        highlighted,
        playbackState,
        viewCount: viewCountMap.get(element.id) ?? 1,
        locked: viewEl.locked === true,
      },
      // A locked node holds its place against Auto-arrange, so it should hold it
      // against a stray drag too. A locked VIEW freezes every node the same way.
      draggable: (view.locked === true || viewEl.locked === true) ? false : undefined,
      // Flow Playback takes visual focus when active; otherwise highlighter
      // focus mode gives matched nodes the highlight ring and fades the rest.
      className,
    })
  }

  return nodes
}

type OverlayRect = { x: number; y: number; w: number; h: number }
type ModelGroup = Workspace['model']['groups'][number]

// Group nodes sit below element nodes (which default to z 0) and above scope
// boundaries (BOUNDARY_Z). Nesting depth is added on top of GROUP_BASE_Z so a
// group fully contained by another gets a higher (less negative) z-index than
// its container, keeping plenty of headroom before either neighbor.
const GROUP_BASE_Z = -50
const BOUNDARY_Z = -100

function nodeRect(node: Node): OverlayRect {
  return {
    x: node.position.x,
    y: node.position.y,
    w: node.measured?.width ?? (Number(node.style?.width) || 200),
    h: node.measured?.height ?? (Number(node.style?.height) || 100),
  }
}

function groupIsNestedInside(
  child: ModelGroup,
  parent: ModelGroup,
): boolean {
  if (child.id === parent.id) return false
  // Parsed Structurizr DSL can contain a parent whose only contents are one
  // nested group, so both aggregate member sets are equal. Retain that
  // explicit hierarchy; strict subset inference remains the back-compat path
  // for older c4hero workspaces without parentId.
  if (child.parentId === parent.id) return true
  if (child.elementIds.length >= parent.elementIds.length) return false
  const parentIds = new Set(parent.elementIds)
  return child.elementIds.every((id) => parentIds.has(id))
}

/** Number of other groups that fully contain `group` — used so a group nested
 *  inside another renders (and hit-tests) above its container instead of the
 *  reverse. Without this, overlapping groups tied on the same z-index and the
 *  one later in array order silently won every click within the overlap. */
function groupNestingDepth(group: ModelGroup, groups: ModelGroup[]): number {
  return groups.filter((candidate) => groupIsNestedInside(group, candidate)).length
}

/** Build group background nodes using post-layout element positions. */
export function buildGroupNodes(
  workspace: Workspace,
  groups: typeof workspace.model.groups,
  laidOutNodes: Node[],
  boundaryClusters: LayoutBoundaryCluster[] = [],
  options: { draggable?: boolean } = {},
): Node[] {
  const PADDING = 24
  const PADDING_TOP = 52 // extra room for the group label
  const BOUNDARY_SPANNING_PADDING = 72
  const BOUNDARY_SPANNING_PADDING_TOP = 132

  // Build position+size map from the already-laid-out element nodes
  const nodeMap = new Map<string, OverlayRect>()
  for (const n of laidOutNodes) {
    if (!n.id.startsWith('group-') && !n.id.startsWith('__scope_boundary__')) {
      nodeMap.set(n.id, nodeRect(n))
    }
  }

  const groupRectCache = new Map<string, OverlayRect | null>()
  const visiting = new Set<string>()

  const getGroupRect = (group: ModelGroup): OverlayRect | null => {
    if (groupRectCache.has(group.id)) return groupRectCache.get(group.id) ?? null
    if (visiting.has(group.id)) return null
    visiting.add(group.id)

    const presentIds = new Set(nodeMap.keys())
    const spansBoundaries = groupSpansBoundaryClusters(group.elementIds, boundaryClusters, presentIds)
    const visualElementIds = expandedGroupElementIds(group.elementIds, boundaryClusters, presentIds)
    const memberNodes = visualElementIds
      .map((id) => nodeMap.get(id))
      .filter((p): p is OverlayRect => p !== undefined)

    if (memberNodes.length < 2) {
      groupRectCache.set(group.id, null)
      visiting.delete(group.id)
      return null
    }

    const nestedGroups = groups
      .filter((candidate) => groupIsNestedInside(candidate, group))
      .map((candidate) => getGroupRect(candidate))
      .filter((p): p is OverlayRect => p !== null)

    const memberRects = [...memberNodes, ...nestedGroups]
    const minX = Math.min(...memberRects.map((p) => p.x))
    const minY = Math.min(...memberRects.map((p) => p.y))
    const maxX = Math.max(...memberRects.map((p) => p.x + p.w))
    const maxY = Math.max(...memberRects.map((p) => p.y + p.h))
    const padding = spansBoundaries ? BOUNDARY_SPANNING_PADDING : PADDING
    const paddingTop = spansBoundaries ? BOUNDARY_SPANNING_PADDING_TOP : PADDING_TOP
    const rect = {
      x: minX - padding,
      y: minY - paddingTop,
      w: (maxX - minX) + padding * 2,
      h: (maxY - minY) + paddingTop + padding,
    }

    groupRectCache.set(group.id, rect)
    visiting.delete(group.id)
    return rect
  }

  const groupNodes: Node[] = []
  for (const group of groups) {
    const rect = getGroupRect(group)
    if (!rect) continue

    groupNodes.push({
      id: `group-${group.id}`,
      type: 'group',
      position: { x: rect.x, y: rect.y },
      measured: { width: rect.w, height: rect.h },
      style: { width: rect.w, height: rect.h, backgroundColor: 'transparent', pointerEvents: 'auto' },
      data: { label: group.name, elementCount: group.elementIds.length },
      zIndex: GROUP_BASE_Z + groupNestingDepth(group, groups),
      selectable: true,
      // Drag handler: Canvas's onNodeDragStart/onNodeDrag/onNodeDragStop
      // detect group drags (id starts with `group-`) and translate every
      // member by the same delta. The group's own position is then re-
      // derived from the updated members on the next overlay rebuild.
      // A locked view pins the overlays too (options.draggable === false).
      draggable: options.draggable ?? true,
    })
  }
  return groupNodes
}

/** Build the implicit scope boundary node for container/component views using post-layout positions. */
/**
 * Build the C4 boundary boxes that wrap members of a parent (system or
 * container) on the active view. On a Container view we draw one boundary
 * per software system whose containers appear in the view (the focal system
 * AND any foreign systems whose containers were added via picker or via the
 * Structurizr `include element.parent==X` recipe). On a Component view we
 * do the same per container. Each boundary becomes a draggable overlay node
 * with id `__scope_boundary__<parentId>` and is rendered at z-index -2 so
 * its members sit on top. Boundaries are intentionally pointer-transparent so
 * canvas gestures and member-node drags work over the full boundary body.
 *
 * Foreign-system boundaries are essential for the multi-system container
 * view recipe — without them, foreign containers float in the view with no
 * visual indication of which system they belong to.
 */
export function buildBoundaryNodes(
  workspace: Workspace,
  view: View,
  laidOutNodes: Node[],
  groupNodes: Node[] = [],
): Node[] {
  if (view.type === 'deployment') return buildDeploymentBoundaryNodes(workspace, view, laidOutNodes)

  const BOUNDARY_PADDING = 32
  // Header has 2 lines (name + type label) + internal padding; needs more
  // headroom than the side/bottom padding so the subtitle isn't covered by the
  // topmost member node.
  const BOUNDARY_PADDING_TOP = 64

  // Build position+size map from laid-out element nodes only
  const nodeMap = new Map<string, OverlayRect>()
  for (const n of laidOutNodes) {
    if (!n.id.startsWith('group-') && !n.id.startsWith('__scope_boundary__')) {
      nodeMap.set(n.id, nodeRect(n))
    }
  }

  const groupRectMap = new Map<string, OverlayRect>()
  for (const groupNode of groupNodes) {
    if (groupNode.id.startsWith('group-')) groupRectMap.set(groupNode.id.slice(6), nodeRect(groupNode))
  }

  // Empty-boundary defaults: when the focal scope has no members in the view
  // (a fresh L2/L3 the user just created), still draw a labeled boundary so
  // the user sees what the view is about. The first node added will land
  // inside the boundary and trigger an auto-resize on the next rebuild.
  const EMPTY_BOUNDARY_W = 400
  const EMPTY_BOUNDARY_H = 200

  function groupRectsInside(memberIds: Set<string>): OverlayRect[] {
    return workspace.model.groups
      .filter((group) => group.elementIds.length > 0 && group.elementIds.every((id) => memberIds.has(id)))
      .map((group) => groupRectMap.get(group.id))
      .filter((rect): rect is OverlayRect => rect !== undefined)
  }

  function makeBoundary(parentId: string, name: string, typeLabel: string, members: OverlayRect[]): Node {
    if (members.length === 0) {
      return {
        id: `__scope_boundary__${parentId}`,
        type: 'boundary',
        position: { x: 0, y: 0 },
        measured: { width: EMPTY_BOUNDARY_W, height: EMPTY_BOUNDARY_H },
        style: { width: EMPTY_BOUNDARY_W, height: EMPTY_BOUNDARY_H, pointerEvents: 'none' },
        data: { name, typeLabel, empty: true },
        zIndex: BOUNDARY_Z,
        selectable: false,
        draggable: false,
        focusable: false,
      }
    }
    const minX = Math.min(...members.map(p => p.x))
    const minY = Math.min(...members.map(p => p.y))
    const maxX = Math.max(...members.map(p => p.x + p.w))
    const maxY = Math.max(...members.map(p => p.y + p.h))
    return {
      id: `__scope_boundary__${parentId}`,
      type: 'boundary',
      position: { x: minX - BOUNDARY_PADDING, y: minY - BOUNDARY_PADDING_TOP },
      measured: {
        width: (maxX - minX) + BOUNDARY_PADDING * 2,
        height: (maxY - minY) + BOUNDARY_PADDING_TOP + BOUNDARY_PADDING,
      },
      style: {
        width: (maxX - minX) + BOUNDARY_PADDING * 2,
        height: (maxY - minY) + BOUNDARY_PADDING_TOP + BOUNDARY_PADDING,
        pointerEvents: 'none',
      },
      data: { name, typeLabel },
      zIndex: BOUNDARY_Z,
      selectable: false,
      // Dragged by its label (the body stays click-through): Canvas's overlay
      // drag moves every member, and nested groups, by the same delta.
      // A locked view pins it with the rest of the layout.
      draggable: view.locked !== true,
      focusable: false,
    }
  }

  const boundaries: Node[] = []

  if (view.type === 'container') {
    // Track which systems already got a boundary (because they have members)
    // so we don't double-emit when the focal system is also in the loop.
    const drawnSystemIds = new Set<string>()
    for (const sys of workspace.model.softwareSystems) {
      const members: OverlayRect[] = []
      const memberIds = new Set<string>()
      for (const c of sys.containers) {
        const pos = nodeMap.get(c.id)
        if (pos) {
          members.push(pos)
          memberIds.add(c.id)
        }
      }
      if (members.length > 0) {
        boundaries.push(makeBoundary(sys.id, sys.name, 'Software System', [...members, ...groupRectsInside(memberIds)]))
        drawnSystemIds.add(sys.id)
      }
    }
    // Always show the focal-system boundary, even when empty — the user just
    // created this Container view and needs to see what scope they're filling.
    if (view.softwareSystemId && !drawnSystemIds.has(view.softwareSystemId)) {
      const focal = workspace.model.softwareSystems.find(s => s.id === view.softwareSystemId)
      if (focal) {
        boundaries.push(makeBoundary(focal.id, focal.name, 'Software System', []))
      }
    }
  } else if (view.type === 'component') {
    const drawnContainerIds = new Set<string>()
    for (const sys of workspace.model.softwareSystems) {
      for (const c of sys.containers) {
        const members: OverlayRect[] = []
        const memberIds = new Set<string>()
        for (const comp of c.components) {
          const pos = nodeMap.get(comp.id)
          if (pos) {
            members.push(pos)
            memberIds.add(comp.id)
          }
        }
        if (members.length > 0) {
          boundaries.push(makeBoundary(c.id, c.name, 'Container', [...members, ...groupRectsInside(memberIds)]))
          drawnContainerIds.add(c.id)
        }
      }
    }
    if (view.containerId && !drawnContainerIds.has(view.containerId)) {
      const focal = workspace.model.softwareSystems
        .flatMap(s => s.containers)
        .find(c => c.id === view.containerId)
      if (focal) {
        boundaries.push(makeBoundary(focal.id, focal.name, 'Container', []))
      }
    }
  }

  return boundaries
}

/** Build edges using final node positions for optimal handle routing. */
export function buildEdges(
  workspace: Workspace,
  view: View,
  nodes: Node[],
  filters: HighlightFilters,
  playback?: PlaybackVisuals | null,
): Edge[] {
  const relationshipMap = buildRelationshipMap(workspace)
  const relationshipStyles = workspace.views.configuration.styles.relationships

  // Position lookup from laid-out nodes
  const posMap = new Map<string, { x: number; y: number }>()
  for (const n of nodes) posMap.set(n.id, n.position)

  const viewElementIds = new Set(view.elements.map(e => e.id))

  // First pass: compute base side pairs for all edges
  interface EdgeInfo {
    /** React Flow edge id. Dynamic steps suffix the step order — the same
     *  relationship may legally appear as several steps, and RF keys by id,
     *  so a bare relationship id would silently drop all but one step. */
    edgeId: string
    sourceId: string
    targetId: string
    sourceSide: string
    targetSide: string
    relStyle: ReturnType<typeof getRelationshipStyle>
    rel: NonNullable<ReturnType<typeof relationshipMap.get>>
    order?: string
    stepDescription?: string
    /** Dynamic views: a response step travelling back over a relationship. */
    response?: boolean
    /** Dynamic views: display-only branch letter ("a", "b"…) when several
     *  steps share this step's order (a parallel step). */
    lane?: string
    implied?: boolean
  }

  // The relationships this view draws, each with the endpoints the arrow
  // travels between. Dynamic steps carry their own endpoints (response steps
  // run against the relationship's direction; hierarchy-implied steps connect
  // coarser elements). Deployment views add derived instance relationships,
  // which exist in no view.relationships list, and `include *` static views
  // add Structurizr's implied relationships between the boxes they show
  // (#230): drawn with the relationship they come from, between that pair.
  type DrawnRel = {
    rel: NonNullable<ReturnType<typeof relationshipMap.get>>
    edgeId: string
    sourceId: string
    targetId: string
    order?: string
    stepDescription?: string
    response?: boolean
    lane?: string
    implied?: boolean
  }
  const drawn: DrawnRel[] = []
  if (view.type === 'deployment') {
    for (const rel of deploymentViewRelationships(workspace.model, view)) {
      drawn.push({ rel, edgeId: rel.id, sourceId: rel.sourceId, targetId: rel.destinationId })
    }
  } else {
    // Parallel steps share an order: letter each branch in step order.
    const branchesByOrder = new Map<string, number>()
    const laneByStep = new Map<number, number>()
    if (view.type === 'dynamic') {
      view.relationships.forEach((viewRel, stepIndex) => {
        if (viewRel.order === undefined) return
        const n = branchesByOrder.get(viewRel.order) ?? 0
        laneByStep.set(stepIndex, n)
        branchesByOrder.set(viewRel.order, n + 1)
      })
    }
    view.relationships.forEach((viewRel, stepIndex) => {
      const rel = relationshipMap.get(viewRel.id)
      if (!rel) return
      const sourceId = viewRel.sourceId ?? rel.sourceId
      const targetId = viewRel.destinationId ?? rel.destinationId
      if (!viewElementIds.has(sourceId) || !viewElementIds.has(targetId)) return
      drawn.push({
        rel,
        // Step-scoped by INDEX, not order: parallel-sequence branches can
        // legally repeat both the relationship and the order number.
        edgeId: viewRel.order !== undefined ? `${rel.id}#${stepIndex}` : rel.id,
        sourceId,
        targetId,
        order: viewRel.order,
        stepDescription: viewRel.description,
        response: viewRel.response ? true : undefined,
        lane: viewRel.order !== undefined && (branchesByOrder.get(viewRel.order) ?? 0) > 1
          ? laneLetter(laneByStep.get(stepIndex) ?? 0)
          : undefined,
      })
    })
    for (const implied of wildcardImpliedRelationships(workspace.model, view)) {
      drawn.push({
        rel: implied.relationship,
        edgeId: implied.id,
        sourceId: implied.sourceId,
        targetId: implied.destinationId,
        implied: true,
      })
    }
  }

  const edgeInfos: EdgeInfo[] = []
  for (const d of drawn) {
    const relStyle = getRelationshipStyle(d.rel.tags, relationshipStyles)
    const srcPos = posMap.get(d.sourceId)
    const dstPos = posMap.get(d.targetId)
    const handles = srcPos && dstPos
      ? computeHandlePair(srcPos, dstPos)
      : centerPair('bottom', 'top')

    // Extract side name (e.g. "right" from "right-b-source")
    const sourceSide = handles.sourceHandle.split('-')[0]
    const targetSide = handles.targetHandle.split('-')[0]

    edgeInfos.push({
      edgeId: d.edgeId,
      sourceId: d.sourceId,
      targetId: d.targetId,
      sourceSide,
      targetSide,
      relStyle,
      rel: d.rel,
      // Dynamic views: the ordered interaction label and per-step description.
      order: d.order,
      stepDescription: d.stepDescription,
      response: d.response,
      lane: d.lane,
      implied: d.implied,
    })
  }

  // Second pass: count ALL edges per node+side (regardless of source/target direction),
  // then assign slots so edges sharing a side never overlap.
  const sideGroups = new Map<string, { edgeIndex: number; role: 'source' | 'target' }[]>()
  for (let i = 0; i < edgeInfos.length; i++) {
    const e = edgeInfos[i]
    const srcKey = `${e.sourceId}:${e.sourceSide}`
    const tgtKey = `${e.targetId}:${e.targetSide}`
    if (!sideGroups.has(srcKey)) sideGroups.set(srcKey, [])
    sideGroups.get(srcKey)!.push({ edgeIndex: i, role: 'source' })
    if (!sideGroups.has(tgtKey)) sideGroups.set(tgtKey, [])
    sideGroups.get(tgtKey)!.push({ edgeIndex: i, role: 'target' })
  }

  const sourceSlots = new Map<number, string>()
  const targetSlots = new Map<number, string>()

  for (const [key, entries] of sideGroups) {
    const side = key.split(':')[1]

    const sorted = [...entries].sort((a, b) => {
      const isHorizontalSide = side === 'top' || side === 'bottom'
      const nodeIdA = a.role === 'source' ? edgeInfos[a.edgeIndex].targetId : edgeInfos[a.edgeIndex].sourceId
      const nodeIdB = b.role === 'source' ? edgeInfos[b.edgeIndex].targetId : edgeInfos[b.edgeIndex].sourceId
      const posA = posMap.get(nodeIdA)
      const posB = posMap.get(nodeIdB)
      if (!posA || !posB) return 0
      return isHorizontalSide ? posA.x - posB.x : posA.y - posB.y
    })

    const chosen = pickSlots(sorted.length)
    for (let j = 0; j < sorted.length; j++) {
      const { edgeIndex, role } = sorted[j]
      const slotMap = role === 'source' ? sourceSlots : targetSlots
      slotMap.set(edgeIndex, chosen[j])
    }
  }

  // Build final edges with slot-assigned handles.
  // Highlight rules:
  //   - Tech / Status / Perspective filter active: edges that match get the bright ring.
  //   - Any facet active: edges whose source or target is faded also fade so
  //     focus stays on the highlighted subgraph.
  const active = !playback && highlightActive(filters)
  const relFilterActive = !playback && (filters.techs.length > 0 || filters.statuses.length > 0 || !!filters.perspective)
  const highlightedNodeIds = new Set(nodes.filter((n) => (n.data as { highlighted?: boolean })?.highlighted).map((n) => n.id))
  const edges: Edge[] = []
  for (let i = 0; i < edgeInfos.length; i++) {
    const e = edgeInfos[i]
    const srcSlot = sourceSlots.get(i) ?? CENTER_SLOT
    const tgtSlot = targetSlots.get(i) ?? CENTER_SLOT

    const playbackState = playback ? playback.edgeState(e.edgeId) : undefined
    const directRelHighlighted = relFilterActive && isHighlightedRel(e.rel, filters)
    const endpointsHighlighted = highlightedNodeIds.has(e.sourceId) && highlightedNodeIds.has(e.targetId)
    const highlighted = !playbackState && (directRelHighlighted || (active && endpointsHighlighted))
    const faded = !playbackState && active && !highlighted

    let className: string | undefined
    if (playbackState) className = `c4-playback-edge-${playbackState}`
    else if (highlighted) className = 'c4-edge-highlighted'
    else if (faded) className = 'c4-edge-faded'

    edges.push({
      id: e.edgeId,
      source: e.sourceId,
      target: e.targetId,
      sourceHandle: handleId(e.sourceSide, srcSlot, 'source'),
      targetHandle: handleId(e.targetSide, tgtSlot, 'target'),
      type: 'relationship',
      data: {
        relationship: e.rel,
        relationshipStyle: e.relStyle,
        highlighted,
        playbackState,
        order: e.order,
        stepDescription: e.stepDescription,
        response: e.response,
        lane: e.lane,
        implied: e.implied,
      },
      className,
      zIndex: playbackState === 'active' ? 10 : undefined,
      // An implied edge stands for a relationship between other elements:
      // dragging its end would move that relationship instead (#230).
      ...(e.implied ? { reconnectable: false } : {}),
    })
  }

  return edges
}
