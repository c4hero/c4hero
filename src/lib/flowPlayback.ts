import type { ModelElement, Relationship, View, Workspace } from '@/types/model'
import { buildBuildUpFrames, type BuildUpFrame } from '@/lib/buildUpPlayback'

export type { BuildUpFrame } from '@/lib/buildUpPlayback'

/** Default auto-advance cadence (ms) for Flow Playback. */
export const DEFAULT_FLOW_PLAYBACK_SPEED_MS = 2500

export const FLOW_PLAYBACK_SPEEDS = [
  { ms: 4000, label: '0.5×' },
  { ms: 2500, label: '1×' },
  { ms: 1500, label: '1.5×' },
  { ms: 1000, label: '2×' },
] as const

/** Display-only lane letter for the i-th branch of a parallel step ("a", "b", …). */
export function laneLetter(index: number): string {
  let n = index
  let out = ''
  do {
    out = String.fromCharCode(97 + (n % 26)) + out
    n = Math.floor(n / 26) - 1
  } while (n >= 0)
  return out
}

export type PlaybackElementState = 'active' | 'visited' | 'inactive'

export interface FlowStepInfo {
  /** Index inside `view.relationships`. */
  stepIndex: number
  /** Matches the React Flow edge ID produced by `buildEdges`. */
  edgeId: string
  relationshipId: string
  sourceId: string
  destinationId: string
  sourceName: string
  destinationName: string
  sourceType?: ModelElement['type']
  destinationType?: ModelElement['type']
  order: string
  description: string
  technology?: string
  interactionStyle?: Relationship['interactionStyle']
  response: boolean
}

export interface FlowFrame {
  kind: 'flow'
  /** 0-based playback frame index. */
  index: number
  /** Structurizr sequence order shared by all steps in this frame (e.g. "2"). */
  order: string
  /** Steps executing in this frame (length > 1 means parallel steps). */
  steps: FlowStepInfo[]
  isParallel: boolean
  activeEdgeIds: Set<string>
  activeNodeIds: Set<string>
}

export interface PlaybackVisuals {
  frameIndex: number
  frameCount: number
  frame: FlowFrame
  activeNodeIds: Set<string>
  visitedNodeIds: Set<string>
  activeEdgeIds: Set<string>
  visitedEdgeIds: Set<string>
  nodeState: (id: string) => PlaybackElementState
  edgeState: (edgeId: string) => PlaybackElementState
}

function buildElementIndex(workspace: Workspace): Map<string, ModelElement> {
  const map = new Map<string, ModelElement>()
  for (const p of workspace.model.people) map.set(p.id, p)
  for (const s of workspace.model.softwareSystems) {
    map.set(s.id, s)
    for (const c of s.containers) {
      map.set(c.id, c)
      for (const comp of c.components) map.set(comp.id, comp)
    }
  }
  return map
}

/** Natural comparison for Structurizr dynamic step orders ("1", "2", "10", "2a"). */
export function compareStepOrder(a: string, b: string): number {
  const matchA = /^(\d+)(.*)$/.exec(a.trim())
  const matchB = /^(\d+)(.*)$/.exec(b.trim())
  if (matchA && matchB) {
    const numDiff = Number(matchA[1]) - Number(matchB[1])
    if (numDiff !== 0) return numDiff
    return matchA[2].localeCompare(matchB[2])
  }
  return a.localeCompare(b, undefined, { numeric: true })
}

/** Group a dynamic view's steps into ordered playback frames. Steps sharing the
 *  same `order` label (Structurizr parallel sequences) execute together in one
 *  frame. Non-dynamic views return an empty array. */
export function buildFlowFrames(workspace: Workspace | null | undefined, view: View | undefined): FlowFrame[] {
  if (!workspace || !view || view.type !== 'dynamic' || view.relationships.length === 0) {
    return []
  }

  const elementById = buildElementIndex(workspace)
  const relById = new Map(workspace.model.relationships.map(r => [r.id, r]))
  const viewElementIds = new Set(view.elements.map(e => e.id))

  const byOrder = new Map<string, FlowStepInfo[]>()
  const firstSeenIndex = new Map<string, number>()

  view.relationships.forEach((step, stepIndex) => {
    const rel = relById.get(step.id)
    if (!rel) return
    const sourceId = step.sourceId ?? (step.response ? rel.destinationId : rel.sourceId)
    const destinationId = step.destinationId ?? (step.response ? rel.sourceId : rel.destinationId)
    if (!viewElementIds.has(sourceId) || !viewElementIds.has(destinationId)) return

    const order = step.order ?? String(stepIndex + 1)
    const edgeId = step.order !== undefined ? `${rel.id}#${stepIndex}` : rel.id
    const sourceEl = elementById.get(sourceId)
    const destEl = elementById.get(destinationId)

    const info: FlowStepInfo = {
      stepIndex,
      edgeId,
      relationshipId: rel.id,
      sourceId,
      destinationId,
      sourceName: sourceEl?.name ?? sourceId,
      destinationName: destEl?.name ?? destinationId,
      sourceType: sourceEl?.type,
      destinationType: destEl?.type,
      order,
      description: step.description ?? rel.description ?? '',
      technology: rel.technology,
      interactionStyle: rel.interactionStyle,
      response: Boolean(step.response),
    }

    if (!byOrder.has(order)) {
      byOrder.set(order, [])
      firstSeenIndex.set(order, stepIndex)
    }
    byOrder.get(order)!.push(info)
  })

  const sortedOrders = Array.from(byOrder.keys()).sort((a, b) => {
    const diff = compareStepOrder(a, b)
    if (diff !== 0) return diff
    return (firstSeenIndex.get(a) ?? 0) - (firstSeenIndex.get(b) ?? 0)
  })

  return sortedOrders.map((order, index) => {
    const steps = byOrder.get(order)!
    const activeEdgeIds = new Set(steps.map(s => s.edgeId))
    const activeNodeIds = new Set<string>()
    for (const s of steps) {
      activeNodeIds.add(s.sourceId)
      activeNodeIds.add(s.destinationId)
    }
    return {
      kind: 'flow' as const,
      index,
      order,
      steps,
      isParallel: steps.length > 1,
      activeEdgeIds,
      activeNodeIds,
    }
  })
}

/** One frame of a playback: a dynamic view's interaction step, or one step
 *  of a static view's `animation` build-up. Both play through the same bar,
 *  shortcuts, camera and HTML export. */
export type PlaybackFrame = FlowFrame | BuildUpFrame

/** The frames the active view plays: its flow steps on a dynamic view, its
 *  animation steps on a static or deployment view. Empty when there is
 *  nothing to play, which hides the Play button. */
export function buildPlaybackFrames(workspace: Workspace | null | undefined, view: View | undefined): PlaybackFrame[] {
  if (!view) return []
  const cached = framesCache.get(view)
  if (cached && cached.workspace === workspace) return cached.frames
  const frames = view.type === 'dynamic' ? buildFlowFrames(workspace, view) : buildBuildUpFrames(workspace, view)
  framesCache.set(view, { workspace, frames })
  return frames
}

// The rail, the bar, the palette and the store's playback guards all ask for
// the active view's frames, some on every render or store update. Frames
// depend only on the workspace and the view, and both are replaced rather
// than changed, so the last answer per view object stays good while its
// workspace does.
const framesCache = new WeakMap<View, { workspace: Workspace | null | undefined; frames: PlaybackFrame[] }>()

/** Nodes the playback camera keeps in view: the active step's ends on a flow,
 *  everything shown so far on a build-up. */
export function playbackCameraNodeIds(frame: PlaybackFrame): ReadonlySet<string> {
  return frame.kind === 'flow' ? frame.activeNodeIds : frame.visibleIds
}

/** Compute per-node and per-edge visual playback states for the active frame. */
export function computePlaybackVisuals(
  frames: readonly FlowFrame[],
  frameIndex: number,
): PlaybackVisuals | null {
  if (frames.length === 0) return null
  const clamped = Math.max(0, Math.min(frameIndex, frames.length - 1))
  const frame = frames[clamped]

  const activeNodeIds = new Set(frame.activeNodeIds)
  const activeEdgeIds = new Set(frame.activeEdgeIds)
  const visitedNodeIds = new Set<string>()
  const visitedEdgeIds = new Set<string>()

  for (let i = 0; i < clamped; i++) {
    for (const id of frames[i].activeNodeIds) {
      if (!activeNodeIds.has(id)) visitedNodeIds.add(id)
    }
    for (const edgeId of frames[i].activeEdgeIds) {
      if (!activeEdgeIds.has(edgeId)) visitedEdgeIds.add(edgeId)
    }
  }

  return {
    frameIndex: clamped,
    frameCount: frames.length,
    frame,
    activeNodeIds,
    visitedNodeIds,
    activeEdgeIds,
    visitedEdgeIds,
    nodeState: (id: string) =>
      activeNodeIds.has(id) ? 'active' : visitedNodeIds.has(id) ? 'visited' : 'inactive',
    edgeState: (edgeId: string) =>
      activeEdgeIds.has(edgeId) ? 'active' : visitedEdgeIds.has(edgeId) ? 'visited' : 'inactive',
  }
}

/** Return the next speed option in the playback speed cycle. */
export function nextPlaybackSpeedMs(currentMs: number): number {
  const idx = FLOW_PLAYBACK_SPEEDS.findIndex(s => s.ms === currentMs)
  if (idx === -1) return DEFAULT_FLOW_PLAYBACK_SPEED_MS
  return FLOW_PLAYBACK_SPEEDS[(idx + 1) % FLOW_PLAYBACK_SPEEDS.length].ms
}

/** Human-readable multiplier label for a playback cadence in ms. */
export function playbackSpeedLabel(ms: number): string {
  return FLOW_PLAYBACK_SPEEDS.find(s => s.ms === ms)?.label ?? '1×'
}
