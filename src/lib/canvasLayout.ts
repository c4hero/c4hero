import dagre from '@dagrejs/dagre'
import type { Node, Edge } from '@xyflow/react'
import type { View, Group } from '@/types/model'

const DEFAULT_NODE_WIDTH = 200
const DEFAULT_NODE_HEIGHT = 100
const GROUP_PADDING = 24
const GROUP_PADDING_TOP = 52
export const BOUNDARY_PADDING = 32
export const BOUNDARY_PADDING_TOP = 64
const BOUNDARY_SPANNING_GROUP_PADDING = GROUP_PADDING + BOUNDARY_PADDING + 16
const BOUNDARY_SPANNING_GROUP_PADDING_TOP = GROUP_PADDING_TOP + BOUNDARY_PADDING_TOP + 16
const OVERLAY_CLUSTER_GAP = 72
/** Cards directly inside the same box only need the zoom layout's node
 *  spacing between them, so a grouped arrangement keeps its size. */
const SAME_BOX_CARD_GAP = 48
const MAX_CLUSTER_SEPARATION_PASSES = 24
/** Placement search: candidate spots lie on a lattice of this pitch around
 *  the preferred spot, out to PLACEMENT_RINGS steps in each direction. */
const PLACEMENT_STEP = 32
const PLACEMENT_RINGS = 48
/** Leaving the node's rank costs this many times more than sliding along it,
 *  so a new node prefers the next free slot in its row over the row below. */
const ACROSS_RANK_COST = 3

/** The elements a drawn boundary wraps. Boundaries may nest (deployment nodes
 *  inside deployment nodes): a boundary whose members are a subset of
 *  another's is laid out inside it. `padding`/`paddingTop` say how far the
 *  drawn box extends beyond its members when that differs from the default. */
export interface LayoutBoundaryCluster {
  id: string
  elementIds: string[]
  padding?: number
  paddingTop?: number
}

type LayoutRect = { x: number; y: number; w: number; h: number }
type Point = { x: number; y: number }
type Size = { width: number; height: number }

/** A drawn box (boundary or group) in the layout's cluster tree. */
type Cluster = {
  id: string
  kind: 'boundary' | 'group'
  memberIds: Set<string>
  padX: number
  padTop: number
  /** True when the padding is measured from the box's members alone (nested
   *  deployment boxes, groups spanning boundaries): inner boxes then sit
   *  inside it and add no padding.
   *  Otherwise the box wraps its inner boxes and pads around them. */
  padFromMembers: boolean
  index: number
  parent: Cluster | null
  children: Cluster[]
}

type ClusterTree = {
  clusters: Cluster[]
  /** The innermost cluster each node belongs to (null: top level). */
  ownerOf: Map<string, Cluster | null>
}

function numericSize(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? value : undefined
  if (typeof value === 'string') {
    const parsed = Number.parseFloat(value)
    return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined
  }
  return undefined
}

function layoutSize(node: Node): Size {
  return {
    width: numericSize(node.measured?.width) ?? numericSize(node.style?.width) ?? DEFAULT_NODE_WIDTH,
    height: numericSize(node.measured?.height) ?? numericSize(node.style?.height) ?? DEFAULT_NODE_HEIGHT,
  }
}

function makeBoundaryClusters(
  boundaryInternalIds: Set<string>,
  boundaryClusters: LayoutBoundaryCluster[],
  nodeIds: Set<string>,
): LayoutBoundaryCluster[] {
  const source = boundaryClusters.length > 0
    ? boundaryClusters
    : boundaryInternalIds.size > 0
      ? [{ id: 'scope', elementIds: [...boundaryInternalIds] }]
      : []

  return source
    .map((cluster) => ({
      ...cluster,
      elementIds: [...new Set(cluster.elementIds.filter((id) => nodeIds.has(id)))],
    }))
    .filter((cluster) => cluster.elementIds.length > 0)
}

function unionRects(rects: LayoutRect[]): LayoutRect | null {
  if (rects.length === 0) return null
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const rect of rects) {
    minX = Math.min(minX, rect.x)
    minY = Math.min(minY, rect.y)
    maxX = Math.max(maxX, rect.x + rect.w)
    maxY = Math.max(maxY, rect.y + rect.h)
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY }
}

function expandRect(rect: LayoutRect, paddingX: number, paddingTop: number, paddingBottom = paddingX): LayoutRect {
  return {
    x: rect.x - paddingX,
    y: rect.y - paddingTop,
    w: rect.w + paddingX * 2,
    h: rect.h + paddingTop + paddingBottom,
  }
}

function isSubset(child: Set<string>, parent: Set<string>): boolean {
  for (const id of child) {
    if (!parent.has(id)) return false
  }
  return true
}

function setsOverlap(a: Set<string>, b: Set<string>): boolean {
  for (const id of a) {
    if (b.has(id)) return true
  }
  return false
}

function boundarySetsTouchedByGroup(
  groupElementIds: Iterable<string>,
  boundaryClusters: LayoutBoundaryCluster[],
  presentIds?: Set<string>,
): Set<string>[] {
  const groupIds = new Set([...groupElementIds].filter((id) => !presentIds || presentIds.has(id)))
  if (groupIds.size === 0) return []

  const touched = boundaryClusters
    .map((cluster) => new Set(cluster.elementIds.filter((id) => !presentIds || presentIds.has(id))))
    .filter((boundaryIds) => boundaryIds.size > 0 && setsOverlap(groupIds, boundaryIds))
  // A boundary nested in another touched boundary is the same place, not a
  // second one: only the outermost touched boundaries count.
  return touched.filter((ids, i) => !touched.some((other, j) => (
    j !== i && isSubset(ids, other) && (other.size > ids.size || j < i)
  )))
}

export function groupSpansBoundaryClusters(
  groupElementIds: Iterable<string>,
  boundaryClusters: LayoutBoundaryCluster[],
  presentIds?: Set<string>,
): boolean {
  return boundarySetsTouchedByGroup(groupElementIds, boundaryClusters, presentIds).length > 1
}

export function expandedGroupElementIds(
  groupElementIds: Iterable<string>,
  boundaryClusters: LayoutBoundaryCluster[],
  presentIds?: Set<string>,
): string[] {
  const expanded = new Set([...groupElementIds].filter((id) => !presentIds || presentIds.has(id)))
  const touchedBoundaries = boundarySetsTouchedByGroup(expanded, boundaryClusters, presentIds)
  if (touchedBoundaries.length > 1) {
    for (const boundaryIds of touchedBoundaries) {
      for (const id of boundaryIds) expanded.add(id)
    }
  }
  return [...expanded]
}

/** Every drawn box as a tree: a box sits inside the smallest box that holds
 *  all of its members (boundaries in boundaries, groups in boundaries,
 *  groups in groups, boundaries in a group that spans them). Boxes with the
 *  same members nest in declaration order. Each node belongs to the smallest
 *  box holding it. */
function buildClusterTree(nodeIds: string[], groups: Group[], boundaryClusters: LayoutBoundaryCluster[]): ClusterTree {
  const present = new Set(nodeIds)
  const clusters: Cluster[] = []
  for (const boundary of boundaryClusters) {
    const memberIds = new Set(boundary.elementIds.filter((id) => present.has(id)))
    if (memberIds.size === 0) continue
    clusters.push({
      id: `boundary:${boundary.id}`,
      kind: 'boundary',
      memberIds,
      padX: boundary.padding ?? BOUNDARY_PADDING,
      padTop: boundary.paddingTop ?? BOUNDARY_PADDING_TOP,
      padFromMembers: boundary.padding !== undefined || boundary.paddingTop !== undefined,
      index: clusters.length,
      parent: null,
      children: [],
    })
  }
  for (const group of groups) {
    // Matches the gate in buildGroupNodes: a group is drawn with ≥2 members.
    const memberIds = new Set(expandedGroupElementIds(group.elementIds, boundaryClusters, present))
    if (memberIds.size < 2) continue
    const spans = groupSpansBoundaryClusters(group.elementIds, boundaryClusters, present)
    clusters.push({
      id: `group:${group.id}`,
      kind: 'group',
      memberIds,
      padX: spans ? BOUNDARY_SPANNING_GROUP_PADDING : GROUP_PADDING,
      padTop: spans ? BOUNDARY_SPANNING_GROUP_PADDING_TOP : GROUP_PADDING_TOP,
      // The spanning padding already allows for the boundaries inside.
      padFromMembers: spans,
      index: clusters.length,
      parent: null,
      children: [],
    })
  }

  // Of two boxes with the same size, the later one is the inner one.
  const smaller = (a: Cluster, b: Cluster) => a.memberIds.size < b.memberIds.size
    || (a.memberIds.size === b.memberIds.size && a.index > b.index)

  for (const cluster of clusters) {
    let parent: Cluster | null = null
    for (const candidate of clusters) {
      if (candidate === cluster || !smaller(cluster, candidate)) continue
      if (!isSubset(cluster.memberIds, candidate.memberIds)) continue
      if (!parent || smaller(candidate, parent)) parent = candidate
    }
    cluster.parent = parent
    parent?.children.push(cluster)
  }

  const ownerOf = new Map<string, Cluster | null>()
  for (const id of nodeIds) {
    let owner: Cluster | null = null
    for (const cluster of clusters) {
      if (cluster.memberIds.has(id) && (!owner || smaller(cluster, owner))) owner = cluster
    }
    ownerOf.set(id, owner)
  }
  return { clusters, ownerOf }
}

function rectsOverlap(a: LayoutRect, b: LayoutRect, gap = 0): boolean {
  return a.x < b.x + b.w + gap
    && a.x + a.w + gap > b.x
    && a.y < b.y + b.h + gap
    && a.y + a.h + gap > b.y
}

/** The gap a box that grows must keep from `other`: the usual box gap, or
 *  the clearance it has now when that is already smaller. */
function growthGap(current: LayoutRect | null, other: LayoutRect): number {
  if (!current) return OVERLAY_CLUSTER_GAP
  const clearance = Math.max(
    other.x - (current.x + current.w), current.x - (other.x + other.w),
    other.y - (current.y + current.h), current.y - (other.y + other.h),
  )
  return Math.min(OVERLAY_CLUSTER_GAP, clearance)
}

function clusterCenter(rect: LayoutRect, axis: 'x' | 'y'): number {
  return axis === 'x' ? rect.x + rect.w / 2 : rect.y + rect.h / 2
}

function collisionShift(a: LayoutRect, b: LayoutRect, gap: number): { dx: number; dy: number } | null {
  const moveRight = (a.x + a.w + gap) - b.x
  const moveLeft = (a.x - gap) - (b.x + b.w)
  const dx = clusterCenter(b, 'x') >= clusterCenter(a, 'x') ? moveRight : moveLeft

  const moveDown = (a.y + a.h + gap) - b.y
  const moveUp = (a.y - gap) - (b.y + b.h)
  const dy = clusterCenter(b, 'y') >= clusterCenter(a, 'y') ? moveDown : moveUp

  if (dx === 0 && dy === 0) return null
  if (Math.abs(dx) <= Math.abs(dy)) {
    return { dx, dy: 0 }
  }

  return { dx: 0, dy }
}

/** A box's drawn rectangle: its placed members and inner boxes, padded.
 *  Null while none of its members has a position. */
function clusterRect(
  cluster: Cluster,
  positions: Map<string, Point>,
  sizeById: Map<string, Size>,
): LayoutRect | null {
  const rects: LayoutRect[] = []
  for (const id of cluster.memberIds) {
    const position = positions.get(id)
    if (!position) continue
    const size = sizeById.get(id) ?? { width: DEFAULT_NODE_WIDTH, height: DEFAULT_NODE_HEIGHT }
    rects.push({ x: position.x, y: position.y, w: size.width, h: size.height })
  }
  if (rects.length === 0) return null
  const childRects: LayoutRect[] = []
  for (const child of cluster.children) {
    const rect = clusterRect(child, positions, sizeById)
    if (rect) childRects.push(rect)
  }
  return paddedClusterRect(cluster, unionRects(rects)!, childRects)
}

/** A box's drawn rectangle from the union of its member cards and the drawn
 *  rectangles of its inner boxes. */
function paddedClusterRect(cluster: Cluster, members: LayoutRect, childRects: LayoutRect[]): LayoutRect {
  if (cluster.padFromMembers) {
    return unionRects([expandRect(members, cluster.padX, cluster.padTop), ...childRects])!
  }
  return expandRect(unionRects([members, ...childRects])!, cluster.padX, cluster.padTop)
}

/** Push apart whatever overlaps, level by level up the cluster tree: the
 *  nodes and boxes directly inside one box are kept apart from each other,
 *  then that box moves as a unit against its own siblings. A sibling holding
 *  a frozen node never moves. */
function separateClusters(
  nodes: Node[],
  sizeById: Map<string, Size>,
  frozenIds: Set<string>,
  tree: ClusterTree,
): Node[] {
  // With no boxes and no frozen nodes, dagre's own spacing is already
  // collision-free. Frozen nodes change that: placed nodes can land next to
  // one, so the loose-node separation below runs even then.
  if (tree.clusters.length === 0 && frozenIds.size === 0) return nodes

  type Item = { id: string; memberIds: Set<string>; cluster: Cluster | null }
  const siblingsByParent = new Map<Cluster | null, Item[]>()
  const addItem = (parent: Cluster | null, item: Item) => {
    const siblings = siblingsByParent.get(parent) ?? []
    siblings.push(item)
    siblingsByParent.set(parent, siblings)
  }
  for (const cluster of tree.clusters) addItem(cluster.parent, { id: cluster.id, memberIds: cluster.memberIds, cluster })
  for (const node of nodes) addItem(tree.ownerOf.get(node.id) ?? null, { id: `node:${node.id}`, memberIds: new Set([node.id]), cluster: null })

  const positions = new Map(nodes.map((node) => [node.id, { ...node.position }]))
  let changed = false

  const itemRect = (item: Item): LayoutRect | null => {
    if (item.cluster) return clusterRect(item.cluster, positions, sizeById)
    const [id] = item.memberIds
    const position = positions.get(id)
    if (!position) return null
    const size = sizeById.get(id) ?? { width: DEFAULT_NODE_WIDTH, height: DEFAULT_NODE_HEIGHT }
    return { x: position.x, y: position.y, w: size.width, h: size.height }
  }

  const isMovable = (item: Item) => {
    for (const id of item.memberIds) {
      if (frozenIds.has(id)) return false
    }
    return true
  }

  const moveItem = (item: Item, dx: number, dy: number) => {
    if (dx === 0 && dy === 0) return
    for (const id of item.memberIds) {
      const position = positions.get(id)
      if (!position) continue
      positions.set(id, { x: position.x + dx, y: position.y + dy })
    }
    changed = true
  }

  const orderedSiblings = (siblings: Item[]) => {
    const rects = new Map(siblings.map((item) => [item, itemRect(item)]))
    return [...siblings].sort((a, b) => {
      const aRect = rects.get(a)
      const bRect = rects.get(b)
      if (!aRect || !bRect) return a.id.localeCompare(b.id)
      const dy = clusterCenter(aRect, 'y') - clusterCenter(bRect, 'y')
      if (Math.abs(dy) > 0.5) return dy
      const dx = clusterCenter(aRect, 'x') - clusterCenter(bRect, 'x')
      return Math.abs(dx) > 0.5 ? dx : a.id.localeCompare(b.id)
    })
  }

  const separateSiblings = (siblings: Item[], parent: Cluster | null) => {
    if (siblings.length < 2) return
    for (let pass = 0; pass < MAX_CLUSTER_SEPARATION_PASSES; pass++) {
      let movedThisPass = false
      const ordered = orderedSiblings(siblings)
      for (let i = 0; i < ordered.length; i++) {
        for (let j = i + 1; j < ordered.length; j++) {
          const a = ordered[i]
          const b = ordered[j]
          // A box that only partly overlaps another must cross its edge.
          if (setsOverlap(a.memberIds, b.memberIds)) continue

          // Two cards of the same box sit closer than anything involving a
          // box edge or cards of different boxes.
          const gap = parent && !a.cluster && !b.cluster ? SAME_BOX_CARD_GAP : OVERLAY_CLUSTER_GAP
          const aRect = itemRect(a)
          const bRect = itemRect(b)
          if (!aRect || !bRect || !rectsOverlap(aRect, bRect, gap)) continue

          const shift = collisionShift(aRect, bRect, gap)
          if (!shift) continue

          if (isMovable(b)) {
            moveItem(b, shift.dx, shift.dy)
            movedThisPass = true
          } else if (isMovable(a)) {
            moveItem(a, -shift.dx, -shift.dy)
            movedThisPass = true
          }
        }
      }
      if (!movedThisPass) break
    }
  }

  // Innermost boxes first, so a box is tidy before it moves as a unit.
  const resolve = (parent: Cluster | null) => {
    for (const item of siblingsByParent.get(parent) ?? []) {
      if (item.cluster) resolve(item.cluster)
    }
    separateSiblings(siblingsByParent.get(parent) ?? [], parent)
  }
  resolve(null)

  if (!changed) return nodes
  return nodes.map((node) => {
    const position = positions.get(node.id)
    return position ? { ...node, position } : node
  })
}

export function spaceOverlayClusters(
  nodes: Node[],
  groups: Group[],
  boundaryClusters: LayoutBoundaryCluster[] = [],
  frozenIds: Set<string> = new Set(),
): Node[] {
  const sizeById = new Map(nodes.map((node) => [node.id, layoutSize(node)]))
  const tree = buildClusterTree(nodes.map((node) => node.id), groups, boundaryClusters)
  return separateClusters(nodes, sizeById, frozenIds, tree)
}

const offsetCache = new Map<string, Point[]>()

/** Candidate shifts from the preferred spot, cheapest first. */
function candidateOffsets(direction: string): Point[] {
  const alongX = direction === 'TB' || direction === 'BT'
  const key = alongX ? 'x' : 'y'
  const cached = offsetCache.get(key)
  if (cached) return cached
  const offsets: Point[] = []
  for (let i = -PLACEMENT_RINGS; i <= PLACEMENT_RINGS; i++) {
    for (let j = -PLACEMENT_RINGS; j <= PLACEMENT_RINGS; j++) {
      offsets.push({ x: i * PLACEMENT_STEP, y: j * PLACEMENT_STEP })
    }
  }
  const cost = (p: Point) => alongX
    ? Math.abs(p.x) + ACROSS_RANK_COST * Math.abs(p.y)
    : Math.abs(p.y) + ACROSS_RANK_COST * Math.abs(p.x)
  offsets.sort((a, b) => cost(a) - cost(b) || a.x - b.x || a.y - b.y)
  offsetCache.set(key, offsets)
  return offsets
}

/** Place every node that has no position yet, keeping placed ones fixed.
 *
 *  The rule: a node goes where a fresh layout (`proposed`) puts it relative
 *  to its anchor — its nearest placed neighbour in that fresh layout, or its
 *  nearest placed node when no neighbour is placed — and, if that spot is
 *  taken, to the closest free spot (sliding along its rank before leaving
 *  it). A spot is free when the card keeps clear of every other card and
 *  every box it is not a member of, and the boxes it is a member of, grown to
 *  take it in, keep clear of every other box and card. Nodes are placed
 *  nearest-first, so each one can anchor the next. */
function placeUnpositioned(
  nodes: Node[],
  edges: Edge[],
  proposed: (id: string) => Point,
  placed: Map<string, Point>,
  sizeById: Map<string, Size>,
  tree: ClusterTree,
  direction: string,
): Map<string, Point> {
  const positions = new Map(placed)
  const size = (id: string) => sizeById.get(id) ?? { width: DEFAULT_NODE_WIDTH, height: DEFAULT_NODE_HEIGHT }
  const nodeRect = (id: string, at: Point): LayoutRect => ({ x: at.x, y: at.y, w: size(id).width, h: size(id).height })
  const center = (id: string) => {
    const p = proposed(id)
    return { x: p.x + size(id).width / 2, y: p.y + size(id).height / 2 }
  }

  const neighbours = new Map<string, Set<string>>()
  for (const edge of edges) {
    if (edge.source === edge.target) continue
    for (const [a, b] of [[edge.source, edge.target], [edge.target, edge.source]]) {
      const set = neighbours.get(a) ?? new Set<string>()
      set.add(b)
      neighbours.set(a, set)
    }
  }

  // Drawn box geometry for the placed nodes: raw = the union of the box's
  // placed member cards, before padding. Kept up to date as nodes are placed.
  const raw = new Map<Cluster, LayoutRect | null>()
  const drawnCache = new Map<Cluster, LayoutRect | null>()
  const rectOf = (cluster: Cluster): LayoutRect | null => {
    const cached = drawnCache.get(cluster)
    if (cached !== undefined) return cached
    const r = raw.get(cluster)
    let rect: LayoutRect | null = null
    if (r) {
      const childRects: LayoutRect[] = []
      for (const child of cluster.children) {
        const childRect = rectOf(child)
        if (childRect) childRects.push(childRect)
      }
      rect = paddedClusterRect(cluster, r, childRects)
    }
    drawnCache.set(cluster, rect)
    return rect
  }
  const bySizeAscending = [...tree.clusters].sort((a, b) => a.memberIds.size - b.memberIds.size || b.index - a.index)
  for (const cluster of bySizeAscending) {
    const rects: LayoutRect[] = []
    for (const id of cluster.memberIds) {
      const p = positions.get(id)
      if (p) rects.push(nodeRect(id, p))
    }
    raw.set(cluster, unionRects(rects))
  }
  const containing = new Map<string, Cluster[]>()
  for (const node of nodes) {
    containing.set(node.id, bySizeAscending.filter((cluster) => cluster.memberIds.has(node.id)))
  }

  /** The raw and drawn rect of each box holding `id` once the card sits at
   *  `r`, innermost box first. */
  const grownRects = (id: string, r: LayoutRect): Map<Cluster, { raw: LayoutRect; drawn: LayoutRect }> => {
    const grown = new Map<Cluster, { raw: LayoutRect; drawn: LayoutRect }>()
    for (const cluster of containing.get(id) ?? []) {
      const current = raw.get(cluster)
      const grownRaw = current ? unionRects([r, current])! : r
      const childRects: LayoutRect[] = []
      for (const child of cluster.children) {
        const rect = grown.get(child)?.drawn ?? rectOf(child)
        if (rect) childRects.push(rect)
      }
      grown.set(cluster, { raw: grownRaw, drawn: paddedClusterRect(cluster, grownRaw, childRects) })
    }
    return grown
  }

  const isFree = (id: string, r: LayoutRect, cardsOnly: boolean): boolean => {
    for (const [otherId, p] of positions) {
      if (rectsOverlap(r, nodeRect(otherId, p), OVERLAY_CLUSTER_GAP)) return false
    }
    if (cardsOnly) return true
    for (const cluster of tree.clusters) {
      if (cluster.memberIds.has(id)) continue
      const rect = rectOf(cluster)
      if (rect && rectsOverlap(r, rect, OVERLAY_CLUSTER_GAP)) return false
    }
    for (const [cluster, { drawn: grown }] of grownRects(id, r)) {
      // Growing must not squeeze a box closer to a neighbour than it already
      // is: a neighbour already nearer than the gap (arranged by hand) only
      // rules out spots that would make it worse, not every spot.
      const current = rectOf(cluster)
      for (const [otherId, p] of positions) {
        if (cluster.memberIds.has(otherId)) continue
        const other = nodeRect(otherId, p)
        if (rectsOverlap(grown, other, growthGap(current, other))) return false
      }
      for (const other of tree.clusters) {
        if (setsOverlap(other.memberIds, cluster.memberIds)) continue
        const rect = rectOf(other)
        if (rect && rectsOverlap(grown, rect, growthGap(current, rect))) return false
      }
    }
    return true
  }

  // Anchor bookkeeping: rank 0 = anchored on a placed neighbour, 1 = on the
  // nearest placed node. Updated incrementally as nodes are placed.
  type Anchor = { id: string; rank: 0 | 1; distance: number }
  const order = new Map(nodes.map((node, i) => [node.id, i]))
  const pending = nodes.map((node) => node.id).filter((id) => !positions.has(id))
  const anchorOf = new Map<string, Anchor>()
  const offer = (id: string, anchorId: string) => {
    const rank: 0 | 1 = neighbours.get(id)?.has(anchorId) ? 0 : 1
    const a = center(id)
    const b = center(anchorId)
    const distance = Math.hypot(a.x - b.x, a.y - b.y)
    const current = anchorOf.get(id)
    if (!current || rank < current.rank || (rank === current.rank && distance < current.distance)) {
      anchorOf.set(id, { id: anchorId, rank, distance })
    }
  }
  for (const id of pending) {
    for (const placedId of positions.keys()) offer(id, placedId)
  }

  const offsets = candidateOffsets(direction)
  const remaining = new Set(pending)
  while (remaining.size > 0) {
    let next: string | null = null
    for (const id of remaining) {
      if (next === null) { next = id; continue }
      const a = anchorOf.get(id)!
      const b = anchorOf.get(next)!
      if (a.rank < b.rank || (a.rank === b.rank && (a.distance < b.distance
        || (a.distance === b.distance && order.get(id)! < order.get(next)!)))) next = id
    }
    const id = next!
    remaining.delete(id)

    const anchor = anchorOf.get(id)!
    const anchorAt = positions.get(anchor.id)!
    const anchorProposed = proposed(anchor.id)
    const own = proposed(id)
    const preferred = { x: own.x + anchorAt.x - anchorProposed.x, y: own.y + anchorAt.y - anchorProposed.y }

    let spot: Point | null = null
    for (const cardsOnly of [false, true]) {
      for (const offset of offsets) {
        const candidate = { x: preferred.x + offset.x, y: preferred.y + offset.y }
        if (isFree(id, nodeRect(id, candidate), cardsOnly)) { spot = candidate; break }
      }
      if (spot) break
    }
    spot ??= preferred

    for (const [cluster, grown] of grownRects(id, nodeRect(id, spot))) raw.set(cluster, grown.raw)
    drawnCache.clear()
    positions.set(id, spot)
    for (const other of remaining) offer(other, id)
  }
  return positions
}

/** Auto-layout nodes that don't yet have a saved position.
 *
 *  Any node with saved x/y is treated as **frozen** — already placed by a prior
 *  layout (or by the user) and left untouched. Only nodes whose positions are
 *  undefined get placed. This is what makes adding an element feel local: the
 *  rest of the graph doesn't shift. It is also the whole API for placing new
 *  elements: give them no position and every placed node stays put.
 *
 *  `locked=true` is a separate concept — it means "survive a full re-layout".
 *  It needs nothing here: `resetAndRelayout` and `setLayoutDirection` clear x/y
 *  on every *unlocked* element, so a locked one still holds a saved position
 *  when this runs and is frozen by the rule above, while everything else flows
 *  back into a fresh layout.
 *
 *  (`pinned` is a third thing again, and not a layout concept at all — it marks
 *  a position as hand-authored so the sidecar knows to persist it.)
 *
 *  Boundaries (the scope system or container, foreign systems' boundaries,
 *  nested deployment nodes) and groups form one tree of boxes. Dagre gets that
 *  tree as compound parents, so each box's members are laid out together.
 *  Dagre does not know how far a drawn box extends past its members, so a
 *  final pass pushes apart whatever still overlaps, one level of the tree at
 *  a time, moving boxes as units.
 *
 *  With nothing placed yet, the dagre layout is the result. Otherwise dagre's
 *  layout is a proposal and `placeUnpositioned` fits each new node into the
 *  existing picture next to its nearest placed neighbour (see there). */
export function applyAutoLayout(
  nodes: Node[],
  edges: Edge[],
  view: View,
  groups: Group[],
  direction: string = 'TB',
  boundaryInternalIds: Set<string> = new Set(),
  boundaryClusters: LayoutBoundaryCluster[] = [],
  spacing = { ranksep: 300, nodesep: 250 },
): Node[] {
  const frozenIds = new Set(
    view.elements.filter(e => e.x !== undefined && e.y !== undefined).map(e => e.id),
  )
  const hasUnfrozen = nodes.some(n => !frozenIds.has(n.id))
  if (!hasUnfrozen) return nodes

  const g = new dagre.graphlib.Graph({ compound: true })
  g.setDefaultEdgeLabel(() => ({}))
  g.setGraph({ rankdir: direction, ...spacing })

  const sizeById = new Map(nodes.map((node) => [node.id, layoutSize(node)]))
  const nodeIds = new Set(nodes.map(n => n.id))
  const activeBoundaryClusters = makeBoundaryClusters(boundaryInternalIds, boundaryClusters, nodeIds)
  const tree = buildClusterTree(nodes.map((node) => node.id), groups, activeBoundaryClusters)

  // One compound parent per drawn box, nested as the boxes nest, so members
  // are not interleaved with outsiders before the final collision pass.
  const compoundId = (cluster: Cluster) => cluster.kind === 'boundary'
    ? `__boundary_${cluster.id.slice('boundary:'.length)}`
    : `__group_${cluster.id.slice('group:'.length)}`
  for (const cluster of tree.clusters) g.setNode(compoundId(cluster), {})
  for (const cluster of tree.clusters) {
    if (cluster.parent) g.setParent(compoundId(cluster), compoundId(cluster.parent))
  }
  for (const node of nodes) {
    g.setNode(node.id, sizeById.get(node.id))
    const owner = tree.ownerOf.get(node.id)
    if (owner) g.setParent(node.id, compoundId(owner))
  }
  const layoutEdges = edges.filter((edge) => nodeIds.has(edge.source) && nodeIds.has(edge.target))
  for (const edge of layoutEdges) {
    g.setEdge(edge.source, edge.target)
  }

  dagre.layout(g)

  const proposed = (id: string): Point => {
    const pos = g.node(id)
    const size = sizeById.get(id)!
    return { x: pos.x - size.width / 2, y: pos.y - size.height / 2 }
  }

  const placed = new Map<string, Point>()
  for (const node of nodes) {
    if (frozenIds.has(node.id)) placed.set(node.id, node.position)
  }
  if (placed.size === 0) {
    const laidOut = nodes.map((node) => ({ ...node, position: proposed(node.id) }))
    return separateClusters(laidOut, sizeById, frozenIds, tree)
  }

  const positions = placeUnpositioned(nodes, layoutEdges, proposed, placed, sizeById, tree, direction)
  const laidOut = nodes.map((node) => (
    frozenIds.has(node.id) ? node : { ...node, position: positions.get(node.id)! }
  ))
  return separateClusters(laidOut, sizeById, frozenIds, tree)
}
