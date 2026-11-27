import ConnectionPreview from './edges/ConnectionPreview'
import { useSemanticZoom } from './useSemanticZoom'
import { useCanvasTouchPinch } from './useCanvasTouchPinch'
import { useCanvasRightDragPan } from './useCanvasRightDragPan'
import CanvasContextMenu from './CanvasContextMenu'
import { canvasMenuSections, menuTargetFor, selectForMenu, type CanvasMenuItem } from './canvasMenuModel'
import { getCommands } from '@/lib/commands'
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useDocsLoader } from '@/hooks/useDocsLoader'
import { useCanvasTheme } from '@/hooks/useCanvasTheme'
import {
  ReactFlow,
  Background,
  MiniMap,
  useNodesState,
  useEdgesState,
  useReactFlow,
  useViewportStore,
  NodeChangeset,
  type Node,
  type Edge,
  type OnSelectionChangeParams,
  type Connection,
  type Viewport,
  BackgroundVariant,
  reconnectEdge,
} from '@xyflow/react'
import { applyAutoLayout } from '@/lib/canvasLayout'
import { registerActiveCamera } from '@/lib/activeCamera'
import { fitContentNodesToViewport, fitNodesToViewport, isContentFitNode } from '@/lib/fitViewport'
import { saveViewport, loadViewport } from '@/lib/viewportStorage'
import type { HighlightFilters } from '@/lib/highlight'
import type { View, Workspace } from '@/types/model'
import { useWorkspaceStore, getActiveView, allViewsOf, buildRelationshipMap, getZoomTarget } from '@/store/workspace'
import { useSettingsStore } from '@/store/settings'
import {
  THEMES,
  isLightCanvasTheme,
} from '@/lib/themes'
import { nodeTypes } from './nodes'
import type { EdgeTypes } from '@xyflow/react'
import RelationshipEdge from './edges/RelationshipEdge'
import {
  buildNodes,
  buildEdges,
  buildGroupNodes,
  buildBoundaryNodes,
  buildDrillableSet,
  buildBoundaryLayoutClusters,
} from './canvasBuilders'
import { buildDeploymentNodes, deploymentBoundaryMemberIds } from './deploymentBuilders'
import { deploymentViewRelationships } from '@/lib/deployment'
import { wildcardImpliedRelationships } from '@/lib/dsl/wildcard'
import { buildPlaybackFrames, computePlaybackVisuals, playbackCameraNodeIds, type FlowFrame } from '@/lib/flowPlayback'
import { hideEdgesOfHiddenNodes, markBuildUpEdges, showBuildUpNodes, showDrawnOverlays } from './buildUpVisibility'
import CanvasGuide from './CanvasGuide'

const edgeTypes: EdgeTypes = {
  relationship: RelationshipEdge,
}

const KBD_STYLE: React.CSSProperties = {
  padding: '2px 7px', borderRadius: 6,
  background: 'var(--glass-overlay-sm)', border: '1px solid var(--glass-overlay-md)',
  fontSize: 12, fontFamily: 'monospace', fontWeight: 700, lineHeight: '18px',
}

// Stable ReactFlow prop objects — defined outside the component to avoid re-creating
// them on every render (ReactFlow uses shallow equality to decide when to re-render).
const RF_PRO_OPTIONS = { hideAttribution: true }
const RF_SNAP_GRID: [number, number] = [32, 32]
const RF_DEFAULT_EDGE_OPTIONS = { type: 'relationship', reconnectable: true }
const RF_PAN_ON_DRAG_DEFAULT = [0]
// Right-drag pans everywhere through useCanvasRightDragPan, so React Flow
// never gets button 2; giving it too would pan twice over the empty pane.
const RF_PAN_ON_DRAG_SPACE = [0, 1]
const SCOPE_BOUNDARY_PREFIX = '__scope_boundary__'

function isScopeBoundaryNode(node: Pick<Node, 'id'>): boolean {
  return node.id.startsWith(SCOPE_BOUNDARY_PREFIX)
}

function getViewportFitNodes(nodes: Node[]): Node[] {
  const contentNodes = nodes.filter(isContentFitNode)
  return contentNodes.length > 0 ? contentNodes : nodes.filter(isScopeBoundaryNode)
}

function getBoundaryMemberIds(workspace: Workspace | null | undefined, view: View | undefined, boundaryNodeId: string): Set<string> {
  const parentId = boundaryNodeId.startsWith(SCOPE_BOUNDARY_PREFIX)
    ? boundaryNodeId.slice(SCOPE_BOUNDARY_PREFIX.length)
    : null
  const memberIds = new Set<string>()
  if (!workspace || !view || !parentId) return memberIds

  if (view.type === 'container') {
    const system = workspace.model.softwareSystems.find((item) => item.id === parentId)
    for (const container of system?.containers ?? []) memberIds.add(container.id)
  } else if (view.type === 'component') {
    const container = workspace.model.softwareSystems
      .flatMap((system) => system.containers)
      .find((item) => item.id === parentId)
    for (const component of container?.components ?? []) memberIds.add(component.id)
  } else if (view.type === 'deployment') {
    return deploymentBoundaryMemberIds(workspace, view, parentId)
  }

  return memberIds
}

function getNestedGroupNodeIds(workspace: Workspace | null | undefined, memberIds: Set<string>, draggedNodeId: string): Set<string> {
  const nestedGroupIds = new Set<string>()
  if (!workspace || memberIds.size === 0) return nestedGroupIds

  for (const group of workspace.model.groups) {
    const groupNodeId = `group-${group.id}`
    if (groupNodeId === draggedNodeId || group.elementIds.length === 0) continue
    if (group.elementIds.every((id) => memberIds.has(id))) nestedGroupIds.add(groupNodeId)
  }

  return nestedGroupIds
}

function isOverlayNode(node: Pick<Node, 'id' | 'type'>): boolean {
  return node.type === 'group' || node.type === 'boundary' || node.id.startsWith('group-') || isScopeBoundaryNode(node)
}

function nodeNumberStyle(node: Node, key: 'width' | 'height'): number | undefined {
  const value = node.style?.[key]
  if (typeof value === 'number') return value
  if (typeof value === 'string') {
    const parsed = Number.parseFloat(value)
    return Number.isFinite(parsed) ? parsed : undefined
  }
  return undefined
}

function sameOverlayGeometry(a: Node, b: Node): boolean {
  const samePosition = a.position.x === b.position.x && a.position.y === b.position.y
  const sameSize = nodeNumberStyle(a, 'width') === nodeNumberStyle(b, 'width')
    && nodeNumberStyle(a, 'height') === nodeNumberStyle(b, 'height')
  const sameState = a.type === b.type
    && a.zIndex === b.zIndex
    && a.selectable === b.selectable
    && a.draggable === b.draggable
    && a.focusable === b.focusable
  const sameData = JSON.stringify(a.data ?? {}) === JSON.stringify(b.data ?? {})
  return samePosition && sameSize && sameState && sameData
}

function rebuildNodesWithOverlays(workspace: Workspace, view: View | undefined, nodes: Node[]): Node[] {
  const contentOnly = nodes.filter((n) => !isOverlayNode(n))
  const previousOverlays = new Map(nodes.filter(isOverlayNode).map((n) => [n.id, n]))
  const boundaryClusters = view ? buildBoundaryLayoutClusters(workspace, view) : []
  const updatedGroups = buildGroupNodes(workspace, workspace.model.groups, contentOnly, boundaryClusters, { draggable: view?.locked !== true })
  const updatedBoundaries = view ? buildBoundaryNodes(workspace, view, contentOnly, updatedGroups) : []
  const overlays = [...updatedBoundaries, ...updatedGroups].map((overlay) => {
    const previous = previousOverlays.get(overlay.id)
    return previous && sameOverlayGeometry(previous, overlay) ? previous : overlay
  })
  return showDrawnOverlays(workspace, view, [...overlays, ...contentOnly])
}

/** Zoom draws its own cards, scaled to fit inside their parents. Their
 * measurements say nothing about the size of the same card in a Diagram. */
function measuredAsDiagram(node: Node): boolean {
  return !!(node.measured?.width && node.measured?.height) && !(node.data as { semantic?: unknown } | undefined)?.semantic
}

function carryForwardMeasurements(nodes: Node[], measuredNodes: Node[]): Node[] {
  const measuredById = new Map<string, { width?: number; height?: number }>()
  for (const node of measuredNodes) {
    if (measuredAsDiagram(node)) measuredById.set(node.id, node.measured!)
  }
  if (measuredById.size === 0) return nodes
  return nodes.map((node) => {
    const measured = measuredById.get(node.id)
    return measured ? { ...node, measured } : node
  })
}


const NO_HIGHLIGHT: HighlightFilters = { tags: [], statuses: [], techs: [], teams: [] }

// The ordinary canvas range. Only Zoom widens it, to however deep the model goes.
const DIAGRAM_ZOOM_RANGE = { min: 0.1, max: 2 }

export default function Canvas() {
  const active = useWorkspaceStore(s => s.rendererMode === 'diagram')
  const host = useRef<HTMLDivElement>(null)
  const touchPinching = useRef(false)
  useDocsLoader()
  const workspace = useWorkspaceStore((s) => s.workspace)
  const activeViewKey = useWorkspaceStore((s) => s.activeViewKey)
  const selectElements = useWorkspaceStore((s) => s.selectElements)
  const multiSelectMode = useWorkspaceStore((s) => s.multiSelectMode)
  const selectRelationship = useWorkspaceStore((s) => s.selectRelationship)
  const selectGroup = useWorkspaceStore((s) => s.selectGroup)
  const clearSelection = useWorkspaceStore((s) => s.clearSelection)
  const storeSelectedElementIds = useWorkspaceStore((s) => s.selectedElementIds)
  const storeSelectedRelationshipId = useWorkspaceStore((s) => s.selectedRelationshipId)
  const storeSelectedGroupId = useWorkspaceStore((s) => s.selectedGroupId)
  const updateNodePositions = useWorkspaceStore((s) => s.updateNodePositions)
  const syncAutoLayoutPositions = useWorkspaceStore((s) => s.syncAutoLayoutPositions)
  const addRelationship = useWorkspaceStore((s) => s.addRelationship)
  const reconnectRelationship = useWorkspaceStore((s) => s.reconnectRelationship)
  const activeTagFilter = useWorkspaceStore((s) => s.activeTagFilter)
  const activeStatusFilter = useWorkspaceStore((s) => s.activeStatusFilter)
  const activeTechFilter = useWorkspaceStore((s) => s.activeTechFilter)
  const activeTeamFilter = useWorkspaceStore((s) => s.activeTeamFilter)
  const activePerspective = useWorkspaceStore((s) => s.activePerspective)
  const tagFilterMode = useWorkspaceStore((s) => s.tagFilterMode)
  const statusFilterMode = useWorkspaceStore((s) => s.statusFilterMode)
  const techFilterMode = useWorkspaceStore((s) => s.techFilterMode)
  const teamFilterMode = useWorkspaceStore((s) => s.teamFilterMode)
  const layoutVersion = useWorkspaceStore((s) => s.layoutVersion)
  const canvasGuideOpen = useWorkspaceStore((s) => s.canvasGuideOpen)
  const setCanvasGuideOpen = useWorkspaceStore((s) => s.setCanvasGuideOpen)
  const flowPlaybackActive = useWorkspaceStore((s) => s.flowPlaybackActive)
  const flowPlaybackFrameIndex = useWorkspaceStore((s) => s.flowPlaybackFrameIndex)

  const highlightFilters = useMemo<HighlightFilters>(() => ({
    tags: activeTagFilter,
    statuses: activeStatusFilter,
    techs: activeTechFilter,
    teams: activeTeamFilter,
    perspective: activePerspective,
    tagsMode: tagFilterMode,
    statusesMode: statusFilterMode,
    techsMode: techFilterMode,
    teamsMode: teamFilterMode,
  }), [activeTagFilter, activeStatusFilter, activeTechFilter, activeTeamFilter, activePerspective, tagFilterMode, statusFilterMode, techFilterMode, teamFilterMode])

  const minimapMode = useSettingsStore((s) => s.minimapMode)
  const snapToGrid = useSettingsStore((s) => s.snapToGrid)
  const colorTheme = useSettingsStore((s) => s.colorTheme)
  const canvasGuideDismissed = useSettingsStore((s) => s.canvasGuideDismissed)
  const updateSettings = useSettingsStore((s) => s.update)
  const themeStyles = THEMES[colorTheme]
  const isLightCanvas = isLightCanvasTheme(colorTheme)
  const reactFlowInstance = useReactFlow()
  useLayoutEffect(() => {
    if (!active) return
    return registerActiveCamera({
      getViewport: () => reactFlowInstance.getViewport(),
      getNodes: () => reactFlowInstance.getNodes().map(n => ({ ...n, position: reactFlowInstance.getInternalNode(n.id)?.internals.positionAbsolute ?? n.position })),
      zoomBy: factor => { void reactFlowInstance.zoomTo(reactFlowInstance.getZoom() * factor, { duration: 200 }) },
      fit: () => { fitContentNodesToViewport(reactFlowInstance) },
      focus: id => useWorkspaceStore.setState({ focusElementId: id }),
      pan: (dx, dy) => { const vp = reactFlowInstance.getViewport(); void reactFlowInstance.setViewport({ ...vp, x: vp.x + dx, y: vp.y + dy }) },
      escape: () => useWorkspaceStore.getState().clearSelection(),
    })
  }, [active, reactFlowInstance])
  const guideAutoOpened = useRef(false)

  useEffect(() => {
    if (!workspace || !activeViewKey || canvasGuideDismissed || guideAutoOpened.current) return
    guideAutoOpened.current = true
    setCanvasGuideOpen(true)
  }, [workspace, activeViewKey, canvasGuideDismissed, setCanvasGuideOpen])

  const closeCanvasGuide = useCallback(() => {
    setCanvasGuideOpen(false)
    updateSettings({ canvasGuideDismissed: true })
  }, [setCanvasGuideOpen, updateSettings])

  useCanvasTheme()
  // Stable callback refs — avoid new function references every render which would
  // invalidate expensive useMemos that depend on them.
  // Uses zoomInto (not drillInto) so that clicking the zoom button on a system
  // with no container view prompts the user to create one instead of silently doing nothing.
  const stableDrillInto = useCallback((elementId: string) => {
    useWorkspaceStore.getState().zoomInto(elementId)
  }, [])


  // Space-to-pan (yields to Flow Playback Play/Pause when playback is active)
  const [spaceHeld, setSpaceHeld] = useState(false)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (useWorkspaceStore.getState().flowPlaybackActive) return
      if (e.code === 'Space' && !(e.target as HTMLElement).matches('input, textarea, select, [contenteditable]')) {
        setSpaceHeld(true)
      }
    }
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpaceHeld(false)
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
    }
  }, [])

  const view = workspace && activeViewKey ? getActiveView(workspace, activeViewKey) : undefined
  // The frame playback is on: a flow step styles the builders' nodes and
  // edges; a build-up step hides what it does not show yet.
  const playback = useMemo(() => {
    if (!flowPlaybackActive || !workspace || !view) return null
    const frames = buildPlaybackFrames(workspace, view)
    if (frames.length === 0) return null
    const frame = frames[Math.max(0, Math.min(flowPlaybackFrameIndex, frames.length - 1))]
    const flowFrames = frames.filter((f): f is FlowFrame => f.kind === 'flow')
    return { frame, visuals: frame.kind === 'flow' ? computePlaybackVisuals(flowFrames, flowPlaybackFrameIndex) : null }
  }, [flowPlaybackActive, flowPlaybackFrameIndex, workspace, view])
  const playbackVisuals = playback?.visuals ?? null
  const buildUpFrame = playback?.frame.kind === 'build' ? playback.frame : null

  // Compute a stable numeric fingerprint of the view structure so that
  // viewCountMap only recomputes when views are actually added/removed or
  // their element membership changes — not on every workspace clone
  // (e.g. element rename, tag change). Uses a 32-bit rolling hash instead
  // of building a giant string per store update; for typical workspaces this
  // is ~10-100x cheaper allocation-wise.
  const viewStructureKey = useWorkspaceStore((s) => {
    if (!s.workspace) return 0
    let h = 17
    for (const view of allViewsOf(s.workspace)) {
      // Mix in the key length and element count first so views with no
      // elements still differ when they're added/removed.
      h = (Math.imul(h, 31) + view.key.length) | 0
      h = (Math.imul(h, 31) + view.elements.length) | 0
      for (const el of view.elements) {
        // Hash one char from each id — cheap and order-sensitive.
        h = (Math.imul(h, 31) + el.id.charCodeAt(0)) | 0
      }
    }
    return h
  })
  const viewCountMap = useMemo(() => {
    if (!viewStructureKey) return new Map<string, number>()
    const ws = useWorkspaceStore.getState().workspace
    if (!ws) return new Map<string, number>()
    const map = new Map<string, number>()
    for (const v of allViewsOf(ws)) {
      for (const ve of v.elements) {
        map.set(ve.id, (map.get(ve.id) ?? 0) + 1)
      }
    }
    return map
  }, [viewStructureKey])

  // A view's first layout runs before its cards are measured, so it spaces
  // every card as if it had the default size; cards are sized to their content,
  // and wider ones would end up touching. Bumped once they are measured, to lay
  // the view out again with real sizes before its positions are saved.
  const [measureTick, setMeasureTick] = useState(0)
  // Views whose cards never reported a size: save their estimated layout.
  const unmeasurable = useRef(new Set<string>())
  const { initialNodes, initialEdges, estimatedIds } = useMemo(() => {
    if (!workspace || !view) return { initialNodes: [], initialEdges: [], estimatedIds: [] }
    const direction = view.autoLayout?.direction ?? 'TB'

    // 1. Build nodes with raw positions from view. Deployment views resolve
    //    their instance / infrastructure nodes through a dedicated builder
    //    (deployment elements live outside the C4 element tree).
    const drillableIds = buildDrillableSet(workspace)
    // Playback takes the visual focus from the highlighter.
    const filters = buildUpFrame ? NO_HIGHLIGHT : highlightFilters
    const rawNodes = view.type === 'deployment'
      ? buildDeploymentNodes(workspace, view, filters, themeStyles)
      : buildNodes(workspace, view, stableDrillInto, filters, viewCountMap, drillableIds, themeStyles, playbackVisuals)
    const layoutNodes = carryForwardMeasurements(rawNodes, reactFlowInstance.getNodes())
    const placed = new Set(view.elements.filter(e => e.x !== undefined && e.y !== undefined).map(e => e.id))
    const estimatedIds = unmeasurable.current.has(view.key) ? [] : layoutNodes
      .filter(n => !placed.has(n.id) && !(n.measured?.width && n.measured?.height))
      .map(n => n.id)

    // 2. Build temporary edges (just source/target, no handles yet) for dagre.
    //    Deployment views take theirs from the same explicit + derived set the
    //    edge builder renders — derived instance relationships live in no
    //    view.relationships list.
    const relationshipMap = buildRelationshipMap(workspace)
    const viewElementIds = new Set(view.elements.map(e => e.id))
    const tempEdges: Edge[] = []
    if (view.type === 'deployment') {
      for (const rel of deploymentViewRelationships(workspace.model, view)) {
        tempEdges.push({ id: rel.id, source: rel.sourceId, target: rel.destinationId })
      }
    } else {
      for (const vr of view.relationships) {
        const rel = relationshipMap.get(vr.id)
        if (!rel) continue
        if (!viewElementIds.has(rel.sourceId) || !viewElementIds.has(rel.destinationId)) continue
        tempEdges.push({ id: rel.id, source: rel.sourceId, target: rel.destinationId })
      }
      // The implied relationships an `include *` view draws shape its layout
      // too, as they do in Structurizr's (#230).
      for (const implied of wildcardImpliedRelationships(workspace.model, view)) {
        tempEdges.push({ id: implied.id, source: implied.sourceId, target: implied.destinationId })
      }
    }

    // 3. Auto-layout: position unpinned nodes, keep pinned ones.
    //    Pass every drawn boundary so dagre clusters members together and the
    //    post-layout spacing pass can keep rendered boundary boxes apart.
    const boundaryClusters = buildBoundaryLayoutClusters(workspace, view)
    const focalBoundaryId = view.type === 'container' ? view.softwareSystemId : view.type === 'component' ? view.containerId : undefined
    const boundaryInternalIds = new Set(boundaryClusters.find((cluster) => cluster.id === focalBoundaryId)?.elementIds ?? [])
    const fullLayout = applyAutoLayout(layoutNodes, tempEdges, view, workspace.model.groups, direction, boundaryInternalIds, boundaryClusters)
    const laidOut = buildUpFrame ? showBuildUpNodes(fullLayout, buildUpFrame) : fullLayout

    // 4. Build group background nodes and scope boundary using post-layout positions
    const groupNodes = buildGroupNodes(workspace, workspace.model.groups, laidOut, boundaryClusters, { draggable: view.locked !== true })
    const boundaryNodes = buildBoundaryNodes(workspace, view, laidOut, groupNodes)
    const overlayNodes = [...boundaryNodes, ...groupNodes]
    const allNodes = showDrawnOverlays(workspace, view, [...overlayNodes, ...laidOut])

    // 5. Build final edges using post-layout positions for handle routing
    const shownEdges = hideEdgesOfHiddenNodes(buildEdges(workspace, view, allNodes, filters, playbackVisuals), allNodes)
    const edges = buildUpFrame ? markBuildUpEdges(shownEdges, buildUpFrame) : shownEdges

    return { initialNodes: allNodes, initialEdges: edges, estimatedIds }
    // measureTick only re-reads the measured sizes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspace, view, stableDrillInto, highlightFilters, viewCountMap, themeStyles, playbackVisuals, buildUpFrame, reactFlowInstance, measureTick])
  const estimated = estimatedIds.length > 0

  // Canonicalize the initial dagre layout: write computed positions back to
  // view.elements for any element that doesn't already have a saved x/y.
  // Without this, view.elements positions stay undefined after initial layout,
  // so a subsequent add (e.g. a new Person with no edges) sees no "frozen"
  // siblings — applyAutoLayout falls back to a full dagre run and everything
  // moves. Persisting the initial layout makes those siblings frozen, so
  // applyAutoLayout places only the new node, next to existing content.
  // A fit scheduled for a view whose layout was still estimated; it is fitted
  // again once the measured layout is saved.
  const refitAfterMeasure = useRef<string | null>(null)
  useEffect(() => {
    // While Zoom draws the view, its own cards are never mounted or measured:
    // leave its positions unsaved until it is shown as a Diagram.
    if (!view || estimated || !active) return
    const updates = new Map<string, { x: number; y: number }>()
    for (const ve of view.elements) {
      if (ve.x !== undefined && ve.y !== undefined) continue
      const node = initialNodes.find(n => n.id === ve.id)
      if (node && node.position) {
        updates.set(ve.id, { x: node.position.x, y: node.position.y })
      }
    }
    if (updates.size > 0) syncAutoLayoutPositions(view.key, updates)
    if (refitAfterMeasure.current === view.key) {
      refitAfterMeasure.current = null
      // The saved positions reach the mounted nodes on the next commit.
      fitPending.current = true
      fitAttempts.current = 0
      expectedFitIds.current = null
      requestAnimationFrame(() => requestAnimationFrame(fitContentNodes))
    }
  // fitContentNodes is declared below; it is stable and only called later.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialNodes, view, syncAutoLayoutPositions, estimated, active])

  const [nodes, setNodes, onNodesChange] = useNodesState(initialNodes)
  const [edges, setEdges, onEdgesChange] = useEdgesState(initialEdges)
  const semantic = useSemanticZoom(!active, host, reactFlowInstance, workspace, view, nodes, edges, highlightFilters, themeStyles, viewCountMap)
  // Zoom's range follows how deep the model goes. Either range is stretched to
  // the current zoom, so switching Zoom on or off never snaps the camera.
  const currentZoom = reactFlowInstance.getZoom()
  const zoomRange = semantic.bounds ?? DIAGRAM_ZOOM_RANGE
  const zoomRangeMin = Math.min(zoomRange.min, currentZoom), zoomRangeMax = Math.max(zoomRange.max, currentZoom)

  // Fit view — poll until all content nodes are measured, then call fitView.
  // Overlay nodes (boundary, groups) are excluded from the fit bounds since
  // they're larger than the content and would shift the center into empty space.
  const fitPending = useRef(false)
  // Store the RF instance from onInit — setViewport/fitView only work reliably
  // after onInit fires (panZoom is initialized). useReactFlow() returns a proxy
  // that may not have panZoom attached yet when called programmatically.
  const rfInitInstance = useRef<typeof reactFlowInstance | null>(null)
  // Keep stable refs so fitContentNodes (useCallback) always sees current values
  const workspaceRef = useRef(workspace)
  const viewRef = useRef(view)
  useEffect(() => { workspaceRef.current = workspace }, [workspace])
  useEffect(() => { viewRef.current = view }, [view])

  // Rebuild group + boundary overlays using real measured node sizes. Polls
  // until React Flow has finished measuring; safe to call after any change
  // that mutates the group set or node sizes.
  //
  // Two sources of truth diverge here and we need to stitch them: positions
  // live in React state (`prev` inside the functional setNodes), measured
  // dimensions live in React Flow's internal store (rf.getNodes()). Reading
  // positions from rf produces a group rectangle that lags one render behind
  // the layout; reading measurements from prev gives undefined sizes (the
  // rebuild collapses to default 200x100).
  // Bound rAF polling so a measurement regression can't busy-loop forever.
  const rebuildAttempts = useRef(0)
  const MAX_MEASURE_ATTEMPTS = 60
  const rebuildOverlays = useCallback(() => {
    const rf = rfInitInstance.current ?? reactFlowInstance
    const contentNodes = rf.getNodes().filter(isContentFitNode)
    if (contentNodes.length === 0 || !contentNodes.every(n => n.measured?.width && n.measured?.height)) {
      if (rebuildAttempts.current++ < MAX_MEASURE_ATTEMPTS) {
        requestAnimationFrame(rebuildOverlays)
      }
      return
    }
    rebuildAttempts.current = 0
    const ws = workspaceRef.current
    const v = viewRef.current
    if (!ws) return
    const measuredById = new Map<string, { width?: number; height?: number }>()
    for (const n of rf.getNodes()) {
      if (n.measured?.width && n.measured?.height) measuredById.set(n.id, n.measured)
    }
    setNodes((prev) => {
      const contentOnly = prev
        .filter(n => !n.id.startsWith('group-') && !n.id.startsWith('__scope_boundary__'))
        .map(n => ({ ...n, measured: measuredById.get(n.id) ?? n.measured }))
      return rebuildNodesWithOverlays(ws, v, contentOnly)
    })
  }, [reactFlowInstance, setNodes])

  const fitAttempts = useRef(0)
  // The IDs we're expecting to fit to. Set by the sync effect on a structural
  // change. Prevents a race where the rAF fires before React has committed
  // setNodes, so rf.getNodes() still returns the previous view's nodes.
  const expectedFitIds = useRef<Set<string> | null>(null)
  const fitContentNodes = useCallback(() => {
    if (!fitPending.current) return

    const tryAgain = () => {
      if (fitAttempts.current++ < MAX_MEASURE_ATTEMPTS) requestAnimationFrame(fitContentNodes)
      else { fitPending.current = false; fitAttempts.current = 0; expectedFitIds.current = null }
    }

    // React Flow's useReactFlow() returns a proxy that silently no-ops
    // setViewport/fitView until onInit fires (panZoom is initialized). If we
    // race ahead of onInit on a view switch, the fit appears to succeed but
    // the viewport never moves. Wait for the real instance before proceeding.
    const rf = rfInitInstance.current
    if (!rf) { tryAgain(); return }

    // Check: canvas DOM must be full-size
    const el = document.querySelector('.react-flow') as HTMLElement | null
    if (!el) { tryAgain(); return }
    const { width, height } = el.getBoundingClientRect()
    if (width < 200 || height < 200) { tryAgain(); return }

    // Check: React Flow's current node set matches what we scheduled the fit
    // for. Without this, a rAF fired right after setNodes can see the PREVIOUS
    // view's nodes (already measured) and fit to the wrong bounds.
    const fitNodes = getViewportFitNodes(rf.getNodes())
    const expected = expectedFitIds.current
    if (expected) {
      const seen = new Set(fitNodes.map(n => n.id))
      if (seen.size !== expected.size) { tryAgain(); return }
      for (const id of expected) {
        if (!seen.has(id)) { tryAgain(); return }
      }
    }

    // Check: all fit target nodes must be measured. Empty scoped views fit to
    // their boundary so the user sees the scope they are about to fill.
    if (fitNodes.length === 0 || !fitNodes.every(n => n.measured?.width && n.measured?.height)) {
      tryAgain()
      return
    }
    fitAttempts.current = 0
    expectedFitIds.current = null

    fitPending.current = false
    // Rebuild overlays first so the bbox is correct before refitting.
    rebuildOverlays()

    fitNodesToViewport(rf, fitNodes)
  }, [rebuildOverlays])

  // Sync nodes/edges when workspace changes.
  //
  // Fit-on-load policy: only fit the viewport the FIRST time a view is shown
  // in this session, or when a structural change to that view has happened
  // since its last fit (elementCount or layoutVersion changed, e.g. via add
  // element / reset & relayout). Returning to a view you've already visited
  // at the same element count and layout version preserves the current
  // viewport — the user's pan/zoom from the previous view is kept.
  //
  // Drag-stop position saves must NOT cause refit. Non-structural changes
  // (rename, relationship add, style edit) only update edges and node data.
  const lastStructuralSignal = useRef<string>('')
  const fittedSignaturesByView = useRef<Map<string, string>>(new Map())
  // Pending viewport restore (set when entering a view that has a saved
  // viewport). Polled via rAF until the RF instance is ready, since onInit
  // may not have fired on the first frame after a view switch.
  const restorePending = useRef<{ viewport: { x: number; y: number; zoom: number } } | null>(null)
  const restoreAttempts = useRef(0)
  const tryRestoreViewport = useCallback(() => {
    const pending = restorePending.current
    if (!pending) return
    const rf = rfInitInstance.current
    if (!rf) {
      if (restoreAttempts.current++ < MAX_MEASURE_ATTEMPTS) requestAnimationFrame(tryRestoreViewport)
      else { restorePending.current = null; restoreAttempts.current = 0 }
      return
    }
    rf.setViewport(pending.viewport, { duration: 0 })
    restorePending.current = null
    restoreAttempts.current = 0
  }, [])

  useEffect(() => {
    const signal = `${activeViewKey}:${view?.elements.length ?? 0}:${layoutVersion}`
    if (signal !== lastStructuralSignal.current) {
      const prevSignal = lastStructuralSignal.current
      lastStructuralSignal.current = signal

      // Structural change for the current view — swap nodes and edges.
      setNodes(initialNodes)
      setEdges(initialEdges)
      // Decide whether to refit. Fit only when THIS view hasn't been fitted
      // yet in this session, or when its content has changed (element count
      // or layout version) since the last fit.
      const viewKey = activeViewKey ?? ''
      const viewSig = `${view?.elements.length ?? 0}:${layoutVersion}`
      const lastFitSig = fittedSignaturesByView.current.get(viewKey)

      // View-switch detection: the viewKey portion of the signal changed.
      // On view-switch, prefer a saved viewport over a fit-on-load so the user
      // returns to the pan/zoom they had on this view previously. Within-view
      // structural changes (layoutVersion bump, element add/remove) still fit.
      const prevViewKey = prevSignal ? prevSignal.split(':')[0] : ''
      const isViewSwitch = viewKey !== '' && prevViewKey !== viewKey
      let refit = false
      if (isViewSwitch) {
        const saved = loadViewport(workspaceRef.current?.name, viewKey)
        // A viewport saved deep inside Zoom lies outside the ordinary range.
        // With Zoom off, fit the view instead of restoring a close-up whose
        // contents are not shown.
        refit = !!saved && useWorkspaceStore.getState().rendererMode === 'diagram'
          && (saved.zoom < DIAGRAM_ZOOM_RANGE.min || saved.zoom > DIAGRAM_ZOOM_RANGE.max)
        if (saved && !refit) {
          // Mark this view as "fitted at this signature" so any subsequent
          // re-render of this effect within the same view doesn't kick off
          // a fit and override the restored viewport.
          fittedSignaturesByView.current.set(viewKey, viewSig)
          fitPending.current = false
          restorePending.current = { viewport: saved }
          restoreAttempts.current = 0
          requestAnimationFrame(tryRestoreViewport)
          requestAnimationFrame(rebuildOverlays)
          return
        }
      }

      refitAfterMeasure.current = null
      if (viewKey && (refit || lastFitSig !== viewSig)) {
        fittedSignaturesByView.current.set(viewKey, viewSig)
        if (estimated) refitAfterMeasure.current = viewKey
        expectedFitIds.current = new Set(getViewportFitNodes(initialNodes).map((n) => n.id))
        fitPending.current = true
        fitAttempts.current = 0
        requestAnimationFrame(fitContentNodes)
      } else {
        // Already fitted this view at this signature — just refresh overlays
        // against the new node positions without touching the viewport.
        requestAnimationFrame(rebuildOverlays)
      }
    } else {
      // Non-structural change (e.g. new relationship, style update, rename,
      // lock toggle). Only update edges and refresh node data without
      // replacing positions.
      setEdges(initialEdges)
      setNodes((prev) => {
        const byId = new Map(initialNodes.map(n => [n.id, n]))
        // An element ID edit (updateElementId, or a name commit re-deriving an
        // auto ID) changes node ids without changing the structural signal.
        // The per-node merge below keys on id, so the mounted nodes would keep
        // their stale ids — and React Flow drops every edge whose endpoint id
        // no longer matches a node. Remount from initialNodes instead; the
        // positions are already carried in them, so the viewport stays put.
        if (prev.some(n => !byId.has(n.id))) return initialNodes
        return prev.map(n => {
          const next = byId.get(n.id)
          // draggable must be carried over here too: locking a node changes
          // its computed draggable flag (canvasBuilders.ts) but not the
          // structural signal above, so this is the only branch that ever
          // applies it to an already-mounted node.
          const authored = view?.elements.find(e => e.id === n.id)
          const position = !isDragging.current && authored?.x !== undefined && authored.y !== undefined
            ? { x: authored.x, y: authored.y } : n.position
          return next ? { ...n, position, data: next.data, className: next.className, draggable: next.draggable, hidden: next.hidden } : n
        })
      })
      requestAnimationFrame(rebuildOverlays)
    }
  }, [initialNodes, initialEdges, setNodes, setEdges, fitContentNodes, rebuildOverlays, activeViewKey, view, layoutVersion, tryRestoreViewport, estimated])

  // Keep the playback step in view (a flow step's ends, or everything a
  // build-up has shown so far): when any of those nodes is clipped (by the
  // window edge or the playback bar), pan to centre them and, if they still
  // don't fit, zoom out just enough to fit them. A flow only zooms in when
  // the cards are too small to read (typically a phone showing the whole
  // diagram), so a zoom level the user chose is otherwise kept.
  const framingBeforeBuildUp = useRef<{ viewKey: string; viewport: Viewport } | null>(null)
  useEffect(() => {
    if (!playback || !active) return
    const rf = rfInitInstance.current ?? reactFlowInstance
    const canvasEl = host.current?.querySelector('.react-flow') as HTMLElement | null
    if (!canvasEl) return
    const rect = canvasEl.getBoundingClientRect()
    if (rect.width < 100 || rect.height < 100) return
    const focus = playbackCameraNodeIds(playback.frame)
    const activeNodes = rf.getNodes().filter((n) => focus.has(n.id))
    if (activeNodes.length === 0) return

    const vp = rf.getViewport()
    const bar = document.querySelector('[data-canvas-chrome="flow-playback"]') as HTMLElement | null
    const barRect = bar?.getBoundingClientRect()
    const padX = rect.width < 600 ? 16 : 80
    const padTop = rect.width < 600 ? 72 : 80
    const padBottom = barRect && barRect.height > 0
      ? Math.max(40, rect.bottom - barRect.top + 16)
      : 140
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    let anyClipped = false

    for (const n of activeNodes) {
      const w = n.measured?.width ?? 220
      const h = n.measured?.height ?? 110
      const sx1 = n.position.x * vp.zoom + vp.x
      const sy1 = n.position.y * vp.zoom + vp.y
      const sx2 = (n.position.x + w) * vp.zoom + vp.x
      const sy2 = (n.position.y + h) * vp.zoom + vp.y
      if (sx1 < padX || sy1 < padTop || sx2 > rect.width - padX || sy2 > rect.height - padBottom) {
        anyClipped = true
      }
      minX = Math.min(minX, n.position.x)
      minY = Math.min(minY, n.position.y)
      maxX = Math.max(maxX, n.position.x + w)
      maxY = Math.max(maxY, n.position.y + h)
    }

    const availW = Math.max(40, rect.width - padX * 2)
    const availH = Math.max(40, rect.height - padTop - padBottom)
    const fitZoom = Math.min(availW / Math.max(1, maxX - minX), availH / Math.max(1, maxY - minY))
    // A whole-diagram fit on a phone leaves cards too small to read, so zoom
    // in towards a readable level when the step has room for it. A build-up
    // never zooms in: the diagram grows into a steady frame, and leaving
    // playback finds the view framed as it was.
    const buildUp = playback.frame.kind === 'build'
    const readableZoom = rect.width < 600 ? 0.9 : 0.6
    const tooSmall = !buildUp && vp.zoom < readableZoom && fitZoom > vp.zoom * 1.15
    if (!anyClipped && !tooSmall) return
    const zoom = Math.max(0.1, Math.min(fitZoom, buildUp ? vp.zoom : Math.max(vp.zoom, readableZoom)))
    const cx = (minX + maxX) / 2
    const cy = (minY + maxY) / 2
    const targetX = padX + availW / 2 - cx * zoom
    const targetY = padTop + availH / 2 - cy * zoom
    const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    if (buildUp && !framingBeforeBuildUp.current && activeViewKey) framingBeforeBuildUp.current = { viewKey: activeViewKey, viewport: vp }
    void rf.setViewport({ x: targetX, y: targetY, zoom }, { duration: reduced ? 0 : 280 })
  }, [playback, active, reactFlowInstance, activeViewKey])

  // A build-up ends on the whole diagram, framed as it was before the camera
  // first moved for it (unless playback ended by leaving the view).
  useEffect(() => {
    if (flowPlaybackActive) return
    const before = framingBeforeBuildUp.current
    framingBeforeBuildUp.current = null
    if (!before || before.viewKey !== activeViewKey || !active) return
    const rf = rfInitInstance.current ?? reactFlowInstance
    const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    void rf.setViewport(before.viewport, { duration: reduced ? 0 : 280 })
  }, [flowPlaybackActive, activeViewKey, active, reactFlowInstance])

  // Wait for the cards of an estimated layout to be measured, then lay the view
  // out again with their real sizes. If they never are, keep the estimate.
  useEffect(() => {
    if (!view || !estimatedIds.length || !active) return
    const key = view.key, ids = new Set(estimatedIds)
    let raf = 0, attempts = 0
    const poll = () => {
      const measured = (rfInitInstance.current ?? reactFlowInstance).getNodes().filter(n => ids.has(n.id) && measuredAsDiagram(n))
      if (measured.length === ids.size) { setMeasureTick(t => t + 1); return }
      if (attempts++ < MAX_MEASURE_ATTEMPTS) { raf = requestAnimationFrame(poll); return }
      unmeasurable.current.add(key)
      setMeasureTick(t => t + 1)
    }
    raf = requestAnimationFrame(poll)
    return () => cancelAnimationFrame(raf)
  }, [view, estimatedIds, reactFlowInstance, active])

  // Reconcile RF's internal `selected` flag with the store. Without this, an
  // outside-click that clears the store selection (e.g. clicking a filter chip
  // in the bottom strip dismisses the inspector via FloatingInspector's outside
  // listener) leaves the node still marked `selected: true` inside RF — so the
  // next click on that node is a no-op (RF sees no change → no onSelectionChange
  // → inspector never reopens).
  useEffect(() => {
    const elIds = new Set(storeSelectedElementIds)
    setNodes((prev) => {
      let changed = false
      const next = prev.map((n) => {
        const shouldBeSelected = n.id.startsWith('group-')
          ? storeSelectedGroupId === n.id.slice(6)
          : isScopeBoundaryNode(n)
            ? false
            : elIds.has(n.id)
        if (!!n.selected === shouldBeSelected) return n
        changed = true
        return { ...n, selected: shouldBeSelected }
      })
      return changed ? next : prev
    })
    setEdges((prev) => {
      let changed = false
      const next = prev.map((e) => {
        // Match on the backing relationship, not the edge id: dynamic step
        // edges carry step-scoped ids (`relId#index`), and every step of the
        // selected relationship should show the emphasis.
        const relId = (e.data as { relationship?: { id: string } } | undefined)?.relationship?.id ?? e.id
        const shouldBeSelected = relId === storeSelectedRelationshipId
        if (!!e.selected === shouldBeSelected) return e
        changed = true
        return { ...e, selected: shouldBeSelected }
      })
      return changed ? next : prev
    })
  }, [storeSelectedElementIds, storeSelectedRelationshipId, storeSelectedGroupId, setNodes, setEdges])

  const handleNodesChange = useCallback((changes: Parameters<typeof onNodesChange>[0]) => {
    // Cancelling the native drag during pinch takeover emits a final position
    // update. Do not let it overwrite the restored pre-drag coordinates.
    const all = changes.toArray()
    const accepted = semantic.handleChanges(touchPinching.current ? all.filter(c => c.type !== 'position') : all)
    // Hand React Flow's own changeset through untouched unless something was dropped.
    onNodesChange(accepted.length === all.length ? changes : new NodeChangeset(accepted))
    if (fitPending.current) {
      requestAnimationFrame(fitContentNodes)
    }
    // When content nodes get measured/resized, rebuild group/boundary overlays
    // so they wrap the actual rendered sizes, not the 200×100 dagre defaults.
    if (changes.getByType('dimensions').some(c => !c.id.startsWith('group-') && !c.id.startsWith('__scope_boundary__'))) {
      requestAnimationFrame(rebuildOverlays)
    }
  }, [onNodesChange, fitContentNodes, rebuildOverlays, semantic])

  // Center view on newly created element (e.g. focused from the interview).
  const focusElementId = useWorkspaceStore((s) => s.focusElementId)
  const clearFocusElement = useWorkspaceStore((s) => s.clearFocusElement)
  useEffect(() => {
    if (!focusElementId) return
    if (!active) { semantic.controller.current?.focus(focusElementId); clearFocusElement(); return }
    const targetId = focusElementId
    // A focus often switches the active view first, which remounts the canvas
    // nodes — so the target may not exist for several frames. Poll a bounded
    // number of frames instead of giving up after one, or the view changes but
    // the canvas never frames the element (left off-screen). Clear the one-shot
    // focus only once we've acted (or exhausted attempts), not up front.
    let raf = 0
    let attempts = 0
    const run = () => {
      const node = reactFlowInstance.getNode(targetId)
      if (!node) {
        if (attempts++ < 60) { raf = requestAnimationFrame(run); return }
        clearFocusElement()
        return
      }
      // Center on the element but keep the current zoom level.
      reactFlowInstance.setCenter(
        node.position.x + (node.measured?.width ?? 200) / 2,
        node.position.y + (node.measured?.height ?? 100) / 2,
        { duration: 300, zoom: reactFlowInstance.getZoom() },
      )
      clearFocusElement()
    }
    raf = requestAnimationFrame(run)
    return () => cancelAnimationFrame(raf)
  }, [active, focusElementId, clearFocusElement, reactFlowInstance, semantic.controller])

  // Suppress inspector opening during drag (works on touch too).
  // onSelectionChange fires at touch-start before any movement, so we schedule
  // the selectElements call and cancel it if onNodeDrag fires first.
  const isDragging = useRef(false)
  const inspectorTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const selectionGestureActive = useRef(false)
  const pendingSelectionIds = useRef<string[] | null>(null)
  const shiftKeyDown = useRef(false)
  const dragStartPositions = useRef<Map<string, { x: number; y: number }> | null>(null)

  // The canvas's own right-click menu (TEA-393). Double-click's zoom-in is one
  // of its items, so both share this.
  const zoomIntoNode = useCallback((id: string) => {
    if (useWorkspaceStore.getState().rendererMode === 'zoom') semantic.controller.current?.focus(id)
    else useWorkspaceStore.getState().zoomInto(id)
  }, [semantic.controller])
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; keyboard: boolean; sections: CanvasMenuItem[][] } | null>(null)
  const closeContextMenu = useCallback(() => setContextMenu(null), [])
  const openContextMenu = useCallback((target: Element, point: { x: number; y: number }, keyboard: boolean) => {
    const rf = rfInitInstance.current ?? reactFlowInstance
    const menuTarget = menuTargetFor(target, {
      isElement: (id) => { const node = rf.getNode(id); return !!node?.data?.element && !isOverlayNode(node) },
      relationshipOf: (id) => (rf.getEdge(id)?.data as { relationship?: { id: string } } | undefined)?.relationship?.id,
    })
    if (inspectorTimer.current) { clearTimeout(inspectorTimer.current); inspectorTimer.current = null }
    selectForMenu(menuTarget)
    const sections = canvasMenuSections(menuTarget, {
      commands: getCommands(rf),
      zoomInto: zoomIntoNode,
      canZoomInto: (id) => {
        const s = useWorkspaceStore.getState()
        if (s.rendererMode === 'zoom') return !!semantic.controller.current?.layoutState.byId.get(id)?.children.length
        return !!s.workspace && !!getZoomTarget(s.workspace, id)
      },
    })
    setContextMenu(sections.length ? { ...point, keyboard, sections } : null)
  }, [reactFlowInstance, semantic.controller, zoomIntoNode])
  // A menu belongs to the view it opened on.
  useEffect(() => { setContextMenu(null) }, [activeViewKey, active])

  // Right-drag pans in both renderers. Feeding the semantic camera the real
  // pointer events gives Zoom mode the same glide on release as a left pan.
  useCanvasRightDragPan(host, {
    getViewport: () => (rfInitInstance.current ?? reactFlowInstance).getViewport(),
    setViewport: (viewport) => { void (rfInitInstance.current ?? reactFlowInstance).setViewport(viewport) },
    onPan: (event, viewport) => {
      semantic.controller.current?.onMove(event, viewport)
      document.documentElement.setAttribute('data-canvas-panning', '')
    },
    onPanEnd: (event) => {
      document.documentElement.removeAttribute('data-canvas-panning')
      if (event) semantic.controller.current?.onMoveEnd(event)
    },
    onMenu: openContextMenu,
  })

  useCanvasTouchPinch(host, () => {
    touchPinching.current = true
    if (inspectorTimer.current) { clearTimeout(inspectorTimer.current); inspectorTimer.current = null }
    isDragging.current = true
    semantic.controller.current?.interrupt()
    const positions = dragStartPositions.current
    const selected = new Set(useWorkspaceStore.getState().selectedElementIds)
    // A first finger may have started moving/selecting a card before the second
    // lands. Restore authored selection and cancel that tentative layout edit.
    setNodes(previous => previous.map(n => ({ ...n,
      position: positions?.get(n.id) ?? n.position, dragging: false,
      selected: isOverlayNode(n) ? n.selected : selected.has(n.id),
    })))
    dragStartPositions.current = null
  }, () => { touchPinching.current = false; isDragging.current = false })

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Shift') shiftKeyDown.current = true
    }
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key === 'Shift') shiftKeyDown.current = false
    }
    const reset = () => { shiftKeyDown.current = false }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', reset)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', reset)
    }
  }, [])

  // Per-drag context for moving a group/boundary as a unit. These overlay
  // shapes are derived from their members, so dragging them translates the
  // member nodes and persists those positions.
  const overlayDragRef = useRef<{
    nodeId: string
    nodeStart: { x: number; y: number }
    memberStart: Map<string, { x: number; y: number }>
    persistedMemberIds: Set<string>
  } | null>(null)

  const onNodeDragStart = useCallback((_event: MouseEvent | TouchEvent, node: Node) => {
    dragStartPositions.current = new Map(reactFlowInstance.getNodes().map(n => [n.id, { ...n.position }]))
    isDragging.current = false
    let memberSet: Set<string> | null = null

    if (node.id.startsWith('group-')) {
      const groupId = node.id.slice(6)
      const ws = workspaceRef.current
      const group = ws?.model.groups.find((g) => g.id === groupId)
      if (!group) { overlayDragRef.current = null; return }
      memberSet = new Set(group.elementIds)
    } else if (isScopeBoundaryNode(node)) {
      memberSet = getBoundaryMemberIds(workspaceRef.current, viewRef.current, node.id)
    } else {
      overlayDragRef.current = null
      return
    }

    const persistedMemberIds = new Set(memberSet)
    const dragMemberIds = new Set(memberSet)
    for (const groupNodeId of getNestedGroupNodeIds(workspaceRef.current, memberSet, node.id)) {
      dragMemberIds.add(groupNodeId)
    }

    // A locked view freezes everything — the overlay itself is undraggable,
    // but bail before capturing members in case a drag start races a lock.
    if (viewRef.current?.locked) {
      overlayDragRef.current = null
      return
    }

    // Locked members hold their position through a group/boundary drag same
    // as they do through Auto-arrange: leave them out of memberStart so
    // onNodeDrag's translation never touches them.
    const lockedIds = new Set(
      (viewRef.current?.elements ?? []).filter((el) => el.locked).map((el) => el.id),
    )

    const memberStart = new Map<string, { x: number; y: number }>()
    for (const n of reactFlowInstance.getNodes()) {
      if (dragMemberIds.has(n.id) && !lockedIds.has(n.id)) memberStart.set(n.id, { x: n.position.x, y: n.position.y })
    }
    overlayDragRef.current = {
      nodeId: node.id,
      nodeStart: { x: node.position.x, y: node.position.y },
      memberStart,
      persistedMemberIds,
    }
  }, [reactFlowInstance])

  const onNodeDrag = useCallback((_event: MouseEvent | TouchEvent, node: Node) => {
    isDragging.current = true
    if (inspectorTimer.current) {
      clearTimeout(inspectorTimer.current)
      inspectorTimer.current = null
    }
    const ctx = overlayDragRef.current
    if (ctx && node.id === ctx.nodeId) {
      // Translate every member by the same delta the overlay has been dragged.
      // Reading from the captured member-start map keeps the deltas exact
      // even if RF batches multiple drag frames before flushing.
      const dx = node.position.x - ctx.nodeStart.x
      const dy = node.position.y - ctx.nodeStart.y
      setNodes((prev) => {
        const moved = prev.map((n) => {
          const start = ctx.memberStart.get(n.id)
          if (!start) return n
          return { ...n, position: { x: start.x + dx, y: start.y + dy } }
        })
        const ws = workspaceRef.current
        if (!ws || ctx.memberStart.size === 0) return moved
        return rebuildNodesWithOverlays(ws, viewRef.current, moved)
      })
      return
    }

    const ws = workspaceRef.current
    if (!ws || isOverlayNode(node)) return
    setNodes((prev) => {
      const moved = prev.map((n) => n.id === node.id ? { ...n, position: node.position } : n)
      return rebuildNodesWithOverlays(ws, viewRef.current, moved)
    })
  }, [setNodes])

  useEffect(() => {
    if (inspectorTimer.current) {
      clearTimeout(inspectorTimer.current)
      inspectorTimer.current = null
    }
    isDragging.current = false
    // Also clear on unmount — without this, a group/element selection made
    // just before the workspace changes or the canvas otherwise unmounts
    // leaves this timer pending. It still fires later against whatever is
    // NOW mounted (selectGroup/selectElements are stable store actions,
    // unscoped to any one Canvas instance), silently selecting the wrong
    // group/element in an unrelated view.
    return () => {
      if (inspectorTimer.current) {
        clearTimeout(inspectorTimer.current)
        inspectorTimer.current = null
      }
    }
  }, [activeViewKey])

  const onSelectionChange = useCallback(
    ({ nodes: selectedNodes, edges: selectedEdges }: OnSelectionChangeParams) => {
      // In multi-select mode, onNodeClick handles selection manually — ignore RF's selection events
      if (multiSelectModeRef.current) return

      const groupNodes = selectedNodes.filter(n => n.id.startsWith('group-'))
      const elementNodes = selectedNodes.filter(n => !n.id.startsWith('group-') && !isScopeBoundaryNode(n))
      const selectElementNodes = (ids: string[]) => {
        const nextIds = [...ids]
        const selectedSet = new Set(nextIds)
        setNodes((prev) => {
          let changed = false
          const next = prev.map((n) => {
            const shouldBeSelected = !isOverlayNode(n) && selectedSet.has(n.id)
            if (!!n.selected === shouldBeSelected) return n
            changed = true
            return { ...n, selected: shouldBeSelected }
          })
          return changed ? next : prev
        })
        selectElements(nextIds)
      }

      if (groupNodes.length > 0 && elementNodes.length > 0) {
        const ids = elementNodes.map((n) => n.id)
        if (selectionGestureActive.current) {
          pendingSelectionIds.current = ids
          return
        }
        if (inspectorTimer.current) { clearTimeout(inspectorTimer.current); inspectorTimer.current = null }
        selectElementNodes(ids)
        return
      }

      if (groupNodes.length > 0 && shiftKeyDown.current && useWorkspaceStore.getState().selectedElementIds.length > 0) {
        if (inspectorTimer.current) { clearTimeout(inspectorTimer.current); inspectorTimer.current = null }
        selectElementNodes(useWorkspaceStore.getState().selectedElementIds)
        return
      }

      if (groupNodes.length > 0) {
        // Defer group selection on the same 120ms / isDragging-cancel pattern
        // we use for elements. Without this, pressing a group on a phone
        // immediately pops the inspector — a tap-and-drag (long-press to move
        // the cluster) selects-then-drags, leaving the inspector flashing
        // open before the drag suppresses it.
        const groupId = groupNodes[0].id.slice(6) // strip 'group-' prefix
        if (inspectorTimer.current) clearTimeout(inspectorTimer.current)
        inspectorTimer.current = setTimeout(() => {
          inspectorTimer.current = null
          if (!isDragging.current) selectGroup(groupId)
        }, 120)
      } else if (elementNodes.length > 0) {
        const ids = elementNodes.map((n) => n.id)
        if (selectionGestureActive.current) {
          pendingSelectionIds.current = ids
          return
        }
        // If multiple nodes selected (shift+click or rubber-band), apply immediately — no delay
        if (ids.length > 1) {
          if (inspectorTimer.current) { clearTimeout(inspectorTimer.current); inspectorTimer.current = null }
          selectElementNodes(ids)
          return
        }
        // Single node: defer opening the inspector — cancel if a drag starts within 120ms
        if (inspectorTimer.current) clearTimeout(inspectorTimer.current)
        inspectorTimer.current = setTimeout(() => {
          inspectorTimer.current = null
          if (!isDragging.current) selectElements(ids)
        }, 120)
      } else if (selectedEdges.length > 0) {
        const edgeData = selectedEdges[0].data as { relationship?: { id: string } } | undefined
        if (edgeData?.relationship) selectRelationship(edgeData.relationship.id)
      }
      // Do NOT clear selection here — clicking inspector inputs causes React Flow
      // to report empty selection. Clearing is handled by onPaneClick instead.
    },
    [selectElements, selectRelationship, selectGroup, setNodes],
  )

  const onSelectionStart = useCallback(() => {
    selectionGestureActive.current = true
    pendingSelectionIds.current = null
    if (inspectorTimer.current) {
      clearTimeout(inspectorTimer.current)
      inspectorTimer.current = null
    }
  }, [])

  const onSelectionEnd = useCallback(() => {
    selectionGestureActive.current = false
    requestAnimationFrame(() => {
      const ids = reactFlowInstance.getNodes()
        .filter((node) => node.selected && !isOverlayNode(node))
        .map((node) => node.id)
      const finalIds = ids.length > 0 ? ids : pendingSelectionIds.current
      pendingSelectionIds.current = null
      if (finalIds && finalIds.length > 0) selectElements(finalIds)
    })
  }, [reactFlowInstance, selectElements])

  // Show minimap only while panning/zooming
  const [minimapVisible, setMinimapVisible] = useState(false)
  const hideTimer = useRef<ReturnType<typeof setTimeout>>(null)

  const minimapStyle = useMemo<React.CSSProperties>(() => ({
    backgroundColor: 'var(--color-surface-1)',
    opacity: minimapMode === 'always' || minimapVisible ? 1 : 0,
    transition: 'opacity 300ms ease',
    pointerEvents: minimapMode === 'always' || minimapVisible ? 'auto' : 'none',
  }), [minimapMode, minimapVisible])

  // Fade the floating chrome only while the user actually *moves* the pane.
  // `paneDragging` is true the moment a pointer goes down on the pane (even for a
  // plain click), so we additionally require an onMove to fire — that excludes
  // clicks (no movement), and resizes/zoom/programmatic moves aren't pane-drags.
  const paneDragging = useViewportStore((s) => s.paneDragging)
  const draggingRef = useRef(false)
  useEffect(() => {
    draggingRef.current = paneDragging
    if (!paneDragging) document.documentElement.removeAttribute('data-canvas-panning')
  }, [paneDragging])

  const onMove = useCallback((event: MouseEvent | TouchEvent | null, viewport: Viewport) => {
    semantic.controller.current?.onMove(event, viewport)
    if (draggingRef.current) document.documentElement.setAttribute('data-canvas-panning', '')
  }, [semantic.controller])

  const onMoveStart = useCallback(() => {
    setMinimapVisible(true)
    if (hideTimer.current) clearTimeout(hideTimer.current)
  }, [])

  const onMoveEnd = useCallback((event: MouseEvent | TouchEvent | null) => {
    semantic.controller.current?.onMoveEnd(event)
    // React Flow 13 no longer fires onMoveStart for programmatic moves (no
    // source event), so reveal here too; user pans already revealed on start.
    setMinimapVisible(true)
    if (hideTimer.current) clearTimeout(hideTimer.current)
    hideTimer.current = setTimeout(() => setMinimapVisible(false), 1500)
    // Persist current viewport per-view so re-entering this view restores
    // the user's last pan/zoom instead of inheriting the prior view's state.
    const rf = rfInitInstance.current
    if (rf && activeViewKey) {
      saveViewport(workspaceRef.current?.name, activeViewKey, rf.getViewport())
    }
  }, [activeViewKey, semantic.controller])

  // Persist the same viewport on route/presentation teardown in either mode.
  useEffect(() => () => {
    const rf = rfInitInstance.current
    const key = viewRef.current?.key
    if (rf && key) saveViewport(workspaceRef.current?.name, key, rf.getViewport())
  }, [])

  // Safety: never leave the chrome faded if we unmount mid-drag.
  useEffect(() => () => document.documentElement.removeAttribute('data-canvas-panning'), [])

  // Same for the minimap's hide timer: unmounting between a pan ending and the
  // 1500ms fade leaves it queued, and it then calls setState on a torn-down
  // tree — which in a test environment is a hard error, not just a warning.
  useEffect(() => () => { if (hideTimer.current) clearTimeout(hideTimer.current) }, [])

  const multiSelectModeRef = useRef(multiSelectMode)
  useEffect(() => { multiSelectModeRef.current = multiSelectMode }, [multiSelectMode])

  const onNodeClick = useCallback(
    (event: React.MouseEvent, node: Node) => {
      // Let shift+click go through onSelectionChange (RF handles multi-select natively)
      if (event.shiftKey) return
      if (!multiSelectModeRef.current) return
      if (node.id.startsWith('group-') || node.id.startsWith('__scope_boundary__')) return
      event.stopPropagation()
      // Toggle this node in both RF state and store
      setNodes((prev) =>
        prev.map((n) =>
          n.id === node.id ? { ...n, selected: !n.selected } : n
        )
      )
      const current = useWorkspaceStore.getState().selectedElementIds
      const isSelected = current.includes(node.id)
      const next = isSelected ? current.filter((id) => id !== node.id) : [...current, node.id]
      useWorkspaceStore.setState({ selectedElementIds: next, selectedRelationshipId: null, selectedGroupId: null })
    },
    [setNodes],
  )

  const onNodeDoubleClick = useCallback(
    (_event: React.MouseEvent, node: Node) => {
      if (node.id.startsWith('group-') || isScopeBoundaryNode(node)) return
      if (inspectorTimer.current) {
        clearTimeout(inspectorTimer.current)
        inspectorTimer.current = null
      }
      // zoomInto handles both cases: navigate to existing child view, or prompt
      // to create one if none exists. Internally no-ops if the element has no
      // children (person/component/etc.).
      zoomIntoNode(node.id)
    },
    [zoomIntoNode],
  )

  const onNodeDragStop = useCallback(
    (_event: MouseEvent | TouchEvent, node: Node, draggedNodes: Node[]) => {
      dragStartPositions.current = null
      if (touchPinching.current) { overlayDragRef.current = null; return }
      if (semantic.controller.current?.layoutState.byId.get(node.id)?.parent) {
        semantic.controller.current.moveNodes([{ id: node.id, ...node.position }])
        setTimeout(() => { isDragging.current = false }, 50)
        return
      }
      let shouldRebuildOverlays = true
      const ctx = overlayDragRef.current
      if (ctx && node.id === ctx.nodeId) {
        // Persist every member at its final dragged position, then drop the
        // drag context. Reading positions from the live RF state guarantees
        // we capture whatever the last onNodeDrag wrote.
        const dx = node.position.x - ctx.nodeStart.x
        const dy = node.position.y - ctx.nodeStart.y
        const updates: { id: string; x: number; y: number }[] = []
        for (const [id, start] of ctx.memberStart) {
          if (!ctx.persistedMemberIds.has(id)) continue
          updates.push({ id, x: start.x + dx, y: start.y + dy })
        }
        if (updates.length > 0) updateNodePositions(updates)
        shouldRebuildOverlays = updates.length > 0
        overlayDragRef.current = null
      } else if (isScopeBoundaryNode(node)) {
        shouldRebuildOverlays = false
      } else {
        // A multi-selection drag moves every selected card, not just the one
        // under the pointer: persist them all, in one call, so the whole drag
        // is saved and undoes as a single step.
        const moved = (draggedNodes.length > 0 ? draggedNodes : [node]).filter((n) => !isOverlayNode(n))
        updateNodePositions(moved.map((n) => ({ id: n.id, x: n.position.x, y: n.position.y })))
      }
      // Rebuild overlays immediately so group and scope bounds do not disappear
      // for a frame between the drag stop and the store-driven refresh.
      const ws = workspaceRef.current
      const v = viewRef.current
      if (ws && shouldRebuildOverlays) {
        setNodes(prev => {
          return rebuildNodesWithOverlays(ws, v, prev)
        })
      }
      // Reset drag flag slightly after stop so any trailing onSelectionChange is still suppressed
      setTimeout(() => { isDragging.current = false }, 50)
    },
    [updateNodePositions, setNodes, semantic.controller],
  )


  // Track recent connections to prevent duplicates from multiple handle matches.
  // ReactFlow can fire onConnect several times for the same drag when a node has
  // multiple handles — dedup only on the exact same direction (source→target).
  // We intentionally allow B→A right after A→B so bidirectional relationships work.
  const recentConnect = useRef<Set<string>>(new Set())
  const onConnect = useCallback(
    (connection: Connection) => {
      if (connection.source && connection.target && connection.source !== connection.target) {
        const key = `${connection.source}->${connection.target}`
        if (recentConnect.current.has(key)) return
        recentConnect.current.add(key)
        setTimeout(() => { recentConnect.current.delete(key) }, 300)
        addRelationship(connection.source, connection.target)
      }
    },
    [addRelationship],
  )

  const onReconnect = useCallback(
    (oldEdge: Edge, newConnection: Connection) => {
      if (newConnection.source && newConnection.target) {
        reconnectRelationship(oldEdge.id, newConnection.source, newConnection.target)
        setEdges((eds) => reconnectEdge(oldEdge, newConnection, eds))
      }
    },
    [reconnectRelationship, setEdges],
  )

  const onPaneClick = useCallback(() => {
    if (inspectorTimer.current) { clearTimeout(inspectorTimer.current); inspectorTimer.current = null }
    clearSelection()
  }, [clearSelection])

  const onInit = useCallback((instance: typeof reactFlowInstance) => {
    rfInitInstance.current = instance
    if (fitPending.current) requestAnimationFrame(fitContentNodes)
  }, [fitContentNodes])

  // Empty state — no content nodes in this view
  const hasContentNodes = nodes.some(n => n.type !== 'group' && n.type !== 'boundary')
  const hasScopeBoundary = nodes.some(n => n.type === 'boundary')

  return (
    <div ref={host} className="h-full w-full" data-semantic-zoom={!active ? 'true' : 'false'}>
      {!hasContentNodes && !hasScopeBoundary && (
        <div
          style={{
            position: 'absolute', inset: 0, zIndex: 10,
            display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
            pointerEvents: 'none', userSelect: 'none',
          }}
        >
          {/* Icon */}
          <svg width="48" height="40" viewBox="0 0 48 40" fill="none" style={{ opacity: 0.18, marginBottom: 16 }}>
            <rect x="1" y="1" width="20" height="14" rx="3" stroke="currentColor" strokeWidth="2"/>
            <rect x="27" y="1" width="20" height="14" rx="3" stroke="currentColor" strokeWidth="2"/>
            <rect x="1" y="25" width="20" height="14" rx="3" stroke="currentColor" strokeWidth="2"/>
            <rect x="27" y="25" width="20" height="14" rx="3" stroke="currentColor" strokeWidth="2"/>
            <line x1="21" y1="8" x2="27" y2="8" stroke="currentColor" strokeWidth="2"/>
            <line x1="21" y1="32" x2="27" y2="32" stroke="currentColor" strokeWidth="2"/>
            <line x1="24" y1="15" x2="24" y2="25" stroke="currentColor" strokeWidth="2"/>
          </svg>
          <span style={{ fontSize: 17, fontWeight: 600, color: 'var(--color-text-primary)', opacity: 0.55, marginBottom: 10 }}>
            Start building your diagram
          </span>
          <span style={{ fontSize: 13, color: 'var(--color-text-muted)', opacity: 0.7, display: 'flex', alignItems: 'center', gap: 6 }}>
            Press
            <kbd style={KBD_STYLE}>A</kbd>
            to add an element
            <span style={{ opacity: 0.5 }}>·</span>
            <kbd style={KBD_STYLE}>?</kbd>
            for shortcuts
          </span>
        </div>
      )}
      <ReactFlow
        nodes={semantic.nodes}
        edges={semantic.edges}
        zoomOnScroll={active}
        zoomOnDoubleClick={active}
        elevateNodesOnSelect={active}
        // Space is already handled by spaceHeld below. React Flow's built-in
        // activation also enables scroll panning and delays gesture-end 150ms,
        // which would leave a pause before the semantic camera starts gliding.
        panActivationKeyCode={active ? 'Space' : null}
        onInit={onInit}
        onNodesChange={handleNodesChange}
        onEdgesChange={onEdgesChange}
        onSelectionChange={onSelectionChange}
        onSelectionStart={onSelectionStart}
        onSelectionEnd={onSelectionEnd}
        onNodeClick={onNodeClick}
        onNodeDoubleClick={onNodeDoubleClick}
        onMoveStart={onMoveStart}
        onMove={onMove}
        onMoveEnd={onMoveEnd}
        onNodeDragStart={onNodeDragStart}
        onNodeDrag={onNodeDrag}
        onNodeDragStop={onNodeDragStop}
        connectionLineComponent={ConnectionPreview}
        connectionLineContainerStyle={{ zIndex: 1001, pointerEvents: 'none' }}
        onConnect={onConnect}
        onReconnect={onReconnect}
        onPaneClick={onPaneClick}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        proOptions={RF_PRO_OPTIONS}
        minZoom={zoomRangeMin}
        maxZoom={zoomRangeMax}
        snapToGrid={snapToGrid}
        snapGrid={RF_SNAP_GRID}
        connectionRadius={40}
        deleteKeyCode={null}
        // v13 changed these defaults; pin the v12 behavior (light class, no edge elevation on select).
        forceColorMode="light"
        elevateEdgesOnSelect={false}
        panOnDrag={spaceHeld ? RF_PAN_ON_DRAG_SPACE : RF_PAN_ON_DRAG_DEFAULT}
        defaultEdgeOptions={RF_DEFAULT_EDGE_OPTIONS}
      >
        <Background
          variant={BackgroundVariant.Dots}
          gap={32}
          size={1.5}
          color={isLightCanvas ? 'rgba(0,0,0,0.32)' : '#3a5274'}
        />
        {minimapMode !== 'never' && (
          <MiniMap
            nodeStrokeWidth={3}
            zoomable
            pannable
            style={minimapStyle}
          />
        )}
      </ReactFlow>
      {canvasGuideOpen && <CanvasGuide onClose={closeCanvasGuide} />}
      {contextMenu && (
        <CanvasContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          keyboard={contextMenu.keyboard}
          sections={contextMenu.sections}
          onClose={closeContextMenu}
        />
      )}
    </div>
  )
}
