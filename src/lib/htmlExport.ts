import type { Node, Edge } from '@xyflow/react'
import type {
  ElementStyle,
  ModelElement,
  Perspective,
  Relationship,
  View,
  Workspace,
} from '@/types/model'
import { applyAutoLayout, type LayoutBoundaryCluster } from '@/lib/canvasLayout'
import { THEMES } from '@/lib/themes'
import { normalizeSafeExternalUrl } from '@/lib/safeUrl'
import { elementStatusVocabulary, statusColor } from '@/lib/elementStatus'
import { wildcardImpliedRelationships } from '@/lib/dsl/wildcard'
import { buildFlowFrames } from '@/lib/flowPlayback'
import { buildBuildUpFrames } from '@/lib/buildUpPlayback'
import { techIconColor, type TechIconSlug } from '@/lib/techIcons/registry'
import { resolveNodeIcon } from '@/lib/nodeIcon'
import { relationshipCssOpacity, resolveRelationshipStyle } from '@/lib/relationshipStyles'
import type { TechIconCatalog } from '@/lib/techIcons/loader'
import type { TechIconData } from '@/lib/techIcons/catalog'

/**
 * Export a workspace as one self-contained `.html` file.
 *
 * The result is a read-only viewer: every view of the workspace, laid out and
 * rendered to inline SVG at export time, plus a small script for panning,
 * zooming, view switching, drill-through, search and element details. There is
 * no editor, no assistant, and — by construction — no network. Everything the
 * page needs is in the file, and its own `Content-Security-Policy` meta tag
 * forbids loading anything from anywhere else, so it renders identically on a
 * laptop with the wifi off, in a wiki, or from a build artifact five years from
 * now.
 *
 * Deterministic: the same workspace produces byte-identical output (no
 * timestamps, no ids from a counter), so exports diff cleanly in review.
 *
 * Exports system landscape, system context, container, component, and dynamic
 * views (including interactive Flow Playback controls on dynamic views).
 * Deployment views are skipped here rather than shown as blank pages.
 */

// ─── Geometry constants ──────────────────────────────────────────────

const NODE_W = 220
const NODE_PAD = 14
const TYPE_H = 13
const NAME_LH = 18
const META_LH = 14
const DESC_LH = 15
const MIN_NODE_H = 92

/** Rough monospace-free width estimates: enough to wrap text sensibly without
 *  a DOM to measure in. Overshooting a little is safer than clipping. */
const NAME_CHARS = 24
const DESC_CHARS = 31
const TECH_CHARS = 30
const NAME_MAX_LINES = 3
const DESC_MAX_LINES = 3
/** Technology logo, drawn in the node's top-right corner beside the type
 *  label, so it never collides with the wrapped name below (TEA-384). */
const ICON_SIZE = 18

const BOUNDARY_PAD = 30
const BOUNDARY_PAD_TOP = 54
const GROUP_PAD = 22
const GROUP_PAD_TOP = 46
const CANVAS_PAD = 48
/** Floor for the viewBox. The SVG scales to fit its container, which would
 *  blow a two-node view up to fill a 4K display; padding the viewBox out to a
 *  screen-ish size instead keeps small diagrams at a sane reading size. */
const MIN_STAGE_W = 1100
const MIN_STAGE_H = 680

/** Display label per element type. These double as Structurizr's implicit type
 *  tags (`Person`, `Software System`, ...), which is what the style cascade
 *  keys on. */
const TYPE_LABEL: Record<ModelElement['type'], string> = {
  person: 'Person',
  softwareSystem: 'Software System',
  container: 'Container',
  component: 'Component',
}

// ─── Public API ──────────────────────────────────────────────────────

export interface HtmlExportOptions {
  /** Base element styles — pass the active canvas theme so the export looks
   *  like what the user is looking at. Defaults to the Structurizr palette. */
  themeStyles?: ElementStyle[]
  /** Diagram surface color. Defaults to the dark canvas. */
  background?: string
  /** Page heading. Defaults to the workspace name. */
  title?: string
  /** Credited in the footer, e.g. `c4hero 0.3.0`. */
  generator?: string
  /** Technology logos (TEA-384): pass the loaded catalog
   *  (`await loadTechIconCatalog()`) to draw each element's logo, as on the
   *  canvas. Without it the export has no logos. Kept as an input rather than
   *  loaded here so the exporter stays synchronous and deterministic. */
  techIcons?: TechIconCatalog
}

interface RenderNode {
  id: string
  x: number
  y: number
  w: number
  h: number
  typeLabel: string
  nameLines: string[]
  technology?: string
  descLines: string[]
  background: string
  color: string
  stroke: string
  strokeWidth: number
  /** View key to open when this node is drilled into. */
  drillTo?: string
  /** Technology logo, drawn from a shared `<symbol>`. */
  icon?: { slug: TechIconSlug; title: string; fill: string }
  /** Tag style `icon` (an embedded image), drawn in the same slot instead. */
  styleIcon?: string
}

interface RenderEdge {
  id: string
  x1: number
  y1: number
  x2: number
  y2: number
  /** Optional quadratic control point for parallel/reverse edges between the same node pair. */
  cx?: number
  cy?: number
  label?: string
  order?: string
  dashed: boolean
  color?: string
  /** CSS opacity 0-1, from the resolved style (lifecycle fade included). */
  opacity: number
  /** Line thickness from the resolved style; unset draws the default. */
  thickness?: number
  /** Label font size (px) from the resolved style; unset draws the default. */
  fontSize?: number
  status?: string
  statusColor?: string
}

interface ViewerFlowStep {
  edgeIndex: number
  fromId: string
  toId: string
  fromName: string
  toName: string
  description: string
  response?: boolean
}

interface ViewerFlowFrame {
  order: string
  steps: ViewerFlowStep[]
}

/** One step of a static view's animation build-up (TEA-412): what is drawn
 *  by then, by node id and by edge and rect index, and what this step adds
 *  (`added` nodes and the `fresh` edges they complete). */
interface ViewerBuildFrame {
  kind: 'build'
  order: string
  caption: string
  shown: string[]
  added: string[]
  edges: number[]
  fresh: number[]
  rects: number[]
}

interface RenderRect {
  x: number
  y: number
  w: number
  h: number
  label: string
  sublabel?: string
  kind: 'boundary' | 'group'
  /** Element ids the rect wraps. */
  members: string[]
}

interface RenderView {
  key: string
  title: string
  type: View['type']
  description?: string
  width: number
  height: number
  nodes: RenderNode[]
  edges: RenderEdge[]
  rects: RenderRect[]
  flow?: ViewerFlowFrame[] | ViewerBuildFrame[]
}

/** Element detail shown in the viewer's side panel, keyed by element id. */
interface ViewerElement {
  name: string
  type: string
  technology?: string
  description?: string
  tags?: string[]
  owner?: string
  status?: string
  url?: string
  drillTo?: string
  perspectives?: Perspective[]
}

interface ViewerRelationship {
  source: string
  destination: string
  description?: string
  technology?: string
  status?: string
  tags?: string[]
  url?: string
  perspectives?: Perspective[]
}

export function exportWorkspaceAsHtml(workspace: Workspace, options: HtmlExportOptions = {}): string {
  const themeStyles = options.themeStyles ?? THEMES.structurizr
  const background = options.background ?? '#0a0f14'
  const title = options.title ?? workspace.name ?? 'Architecture'
  const drillTargets = buildDrillTargets(workspace)

  const exportedViews = exportableViews(workspace)
  const views = exportedViews.map((view) =>
    layoutView(workspace, view, themeStyles, drillTargets, options.techIcons),
  )

  const elements = buildElementDetails(workspace, drillTargets)
  const relationships = buildRelationshipDetails(workspace, exportedViews)
  const perspectiveNames = collectViewerPerspectives(elements, relationships)
  const statusNames = collectViewerStatuses(workspace, elements, relationships)
  const data = {
    title,
    views: views.map((view) => ({
      key: view.key,
      title: view.title,
      type: view.type,
      description: view.description,
      ...(view.flow && view.flow.length > 0 ? { flow: view.flow } : {}),
    })),
    elements,
    ...(Object.keys(relationships).length > 0 ? { relationships } : {}),
    ...(perspectiveNames.length > 0 ? { perspectives: perspectiveNames } : {}),
    ...(statusNames.length > 0 ? { statuses: statusNames } : {}),
  }

  return renderDocument({
    title,
    background,
    views,
    data,
    generator: options.generator,
    techIcons: options.techIcons,
    perspectives: perspectiveNames,
    statuses: statusNames,
  })
}

/** Suggested filename for a workspace export. */
export function htmlExportFilename(workspace: Workspace): string {
  return `${workspace.name?.trim() || 'workspace'}.html`
}

// ─── View selection & drill targets ──────────────────────────────────

function exportableViews(workspace: Workspace): View[] {
  return [
    ...workspace.views.systemLandscapeViews,
    ...workspace.views.systemContextViews,
    ...workspace.views.containerViews,
    ...workspace.views.componentViews,
    ...(workspace.views.dynamicViews ?? []),
  ]
}

/** element id -> the view key that drilling into it should open. Mirrors the
 *  canvas: a system opens its container view (or its context view), a container
 *  opens its component view. */
function buildDrillTargets(workspace: Workspace): Map<string, string> {
  const targets = new Map<string, string>()
  for (const view of workspace.views.systemContextViews) {
    if (view.softwareSystemId) targets.set(view.softwareSystemId, view.key)
  }
  for (const view of workspace.views.containerViews) {
    if (view.softwareSystemId) targets.set(view.softwareSystemId, view.key)
  }
  for (const view of workspace.views.componentViews) {
    if (view.containerId) targets.set(view.containerId, view.key)
  }
  return targets
}

function indexElements(workspace: Workspace): Map<string, ModelElement> {
  const index = new Map<string, ModelElement>()
  for (const person of workspace.model.people) index.set(person.id, person)
  for (const system of workspace.model.softwareSystems) {
    index.set(system.id, system)
    for (const container of system.containers) {
      index.set(container.id, container)
      for (const component of container.components) index.set(component.id, component)
    }
  }
  return index
}

function buildElementDetails(
  workspace: Workspace,
  drillTargets: Map<string, string>,
): Record<string, ViewerElement> {
  const details: Record<string, ViewerElement> = {}
  for (const [id, element] of indexElements(workspace)) {
    const technology = 'technology' in element ? element.technology : undefined
    details[id] = {
      name: element.name,
      type: TYPE_LABEL[element.type],
      ...(technology ? { technology } : {}),
      ...(element.description ? { description: element.description } : {}),
      ...(element.tags.length > 0 ? { tags: element.tags } : {}),
      ...(element.owner ? { owner: element.owner } : {}),
      ...(element.status ? { status: element.status } : {}),
      ...(safeUrl(element.url) ? { url: safeUrl(element.url)! } : {}),
      ...(drillTargets.has(id) ? { drillTo: drillTargets.get(id) } : {}),
      ...(element.perspectives && element.perspectives.length > 0 ? { perspectives: element.perspectives } : {}),
    }
  }
  return details
}

function buildRelationshipDetails(
  workspace: Workspace,
  views: readonly View[],
): Record<string, ViewerRelationship> {
  const elements = indexElements(workspace)
  const details: Record<string, ViewerRelationship> = {}
  const record = (id: string, sourceId: string, destinationId: string, rel: Workspace['model']['relationships'][number]) => {
    const tags = rel.tags.filter((t) => t !== 'Relationship')
    details[id] = {
      source: elements.get(sourceId)?.name ?? sourceId,
      destination: elements.get(destinationId)?.name ?? destinationId,
      ...(rel.description ? { description: rel.description } : {}),
      ...(rel.technology ? { technology: rel.technology } : {}),
      ...(rel.status ? { status: rel.status } : {}),
      ...(tags.length > 0 ? { tags } : {}),
      ...(safeUrl(rel.url) ? { url: safeUrl(rel.url)! } : {}),
      ...(rel.perspectives && rel.perspectives.length > 0 ? { perspectives: rel.perspectives } : {}),
    }
  }
  for (const rel of workspace.model.relationships) {
    record(rel.id, rel.sourceId, rel.destinationId, rel)
  }
  for (const view of views) {
    for (const implied of wildcardImpliedRelationships(workspace.model, view)) {
      record(implied.id, implied.sourceId, implied.destinationId, implied.relationship)
    }
  }
  return details
}

function collectViewerPerspectives(
  elements: Record<string, ViewerElement>,
  relationships: Record<string, ViewerRelationship>,
): string[] {
  const byLower = new Map<string, string>()
  const collect = (perspectives?: readonly Perspective[]) => {
    for (const p of perspectives ?? []) {
      const name = p.name.trim()
      if (!name) continue
      const key = name.toLowerCase()
      if (!byLower.has(key)) byLower.set(key, name)
    }
  }
  for (const el of Object.values(elements)) collect(el.perspectives)
  for (const rel of Object.values(relationships)) collect(rel.perspectives)
  return Array.from(byLower.values()).sort((a, b) => a.localeCompare(b))
}

function collectViewerStatuses(
  workspace: Workspace,
  elements: Record<string, ViewerElement>,
  relationships: Record<string, ViewerRelationship>,
): string[] {
  const used = new Set<string>()
  for (const el of Object.values(elements)) if (el.status) used.add(el.status)
  for (const rel of Object.values(relationships)) if (rel.status) used.add(rel.status)
  if (used.size === 0) return []
  return elementStatusVocabulary([], workspace).filter((s) => used.has(s))
}

function safeUrl(raw: string | undefined): string | null {
  return raw ? normalizeSafeExternalUrl(raw) : null
}

// ─── Styling ─────────────────────────────────────────────────────────

/** Structurizr's style cascade (Element -> type tag -> custom tags in order),
 *  resolved against a flat tag index. The canvas does the same thing for DOM
 *  nodes in `canvasBuilders`; this is the SVG-side equivalent, kept here so the
 *  exporter stays a leaf module with no dependency on the canvas layer. */
function resolveStyle(element: ModelElement, index: Map<string, ElementStyle>): ElementStyle {
  const typeTag = TYPE_LABEL[element.type]
  let resolved: ElementStyle = { tag: typeTag }
  const base = index.get('Element')
  if (base) resolved = { ...resolved, ...base }
  const typeStyle = index.get(typeTag)
  if (typeStyle) resolved = { ...resolved, ...typeStyle }
  for (const tag of element.tags) {
    if (tag === 'Element' || tag === typeTag) continue
    const tagStyle = index.get(tag)
    if (tagStyle) resolved = { ...resolved, ...tagStyle }
  }
  return resolved
}

function buildStyleIndex(styles: ElementStyle[]): Map<string, ElementStyle> {
  const index = new Map<string, ElementStyle>()
  for (const style of styles) index.set(style.tag, { ...index.get(style.tag), ...style })
  return index
}

// ─── Text ────────────────────────────────────────────────────────────

/** Greedy word wrap with a hard break for words longer than the line, and an
 *  ellipsis when the text runs past `maxLines`. */
export function wrapText(text: string, maxChars: number, maxLines: number): string[] {
  const normalized = text.replace(/\s+/g, ' ').trim()
  if (!normalized) return []
  const lines: string[] = []
  let current = ''

  for (const word of normalized.split(' ')) {
    let pending = word
    while (pending.length > maxChars) {
      if (current) { lines.push(current); current = '' }
      lines.push(pending.slice(0, maxChars))
      pending = pending.slice(maxChars)
      if (lines.length >= maxLines) return ellipsize(lines, maxLines)
    }
    const candidate = current ? `${current} ${pending}` : pending
    if (candidate.length <= maxChars) {
      current = candidate
      continue
    }
    if (current) lines.push(current)
    current = pending
    if (lines.length >= maxLines) return ellipsize([...lines, current], maxLines)
  }
  if (current) lines.push(current)
  return lines.length > maxLines ? ellipsize(lines, maxLines) : lines
}

function ellipsize(lines: string[], maxLines: number): string[] {
  const kept = lines.slice(0, maxLines)
  const last = kept[maxLines - 1]
  kept[maxLines - 1] = `${last.replace(/[\s.]+$/, '').slice(0, Math.max(1, last.length - 1))}...`
  return kept
}

function truncate(text: string, maxChars: number): string {
  const normalized = text.replace(/\s+/g, ' ').trim()
  return normalized.length <= maxChars ? normalized : `${normalized.slice(0, maxChars - 3)}...`
}

// ─── Layout ──────────────────────────────────────────────────────────

interface NodeShape {
  nameLines: string[]
  descLines: string[]
  technology?: string
  height: number
}

function shapeOf(element: ModelElement): NodeShape {
  const nameLines = wrapText(element.name, NAME_CHARS, NAME_MAX_LINES)
  const descLines = element.description ? wrapText(element.description, DESC_CHARS, DESC_MAX_LINES) : []
  const rawTech = 'technology' in element ? element.technology : undefined
  const technology = rawTech?.trim() ? truncate(rawTech, TECH_CHARS) : undefined

  let height = NODE_PAD + TYPE_H + 6 + nameLines.length * NAME_LH + NODE_PAD
  if (technology) height += META_LH
  if (descLines.length > 0) height += 6 + descLines.length * DESC_LH
  return { nameLines, descLines, technology, height: Math.max(MIN_NODE_H, height) }
}

/** The boundaries the canvas would draw for this view: one per parent whose
 *  children appear on it. */
function boundariesFor(
  workspace: Workspace,
  view: View,
  present: Set<string>,
): Array<{ id: string; name: string; typeLabel: string; elementIds: string[] }> {
  const boundaries: Array<{ id: string; name: string; typeLabel: string; elementIds: string[] }> = []
  if (view.type === 'container') {
    for (const system of workspace.model.softwareSystems) {
      const elementIds = system.containers.map((c) => c.id).filter((id) => present.has(id))
      if (elementIds.length > 0) {
        boundaries.push({ id: system.id, name: system.name, typeLabel: 'Software System', elementIds })
      }
    }
  } else if (view.type === 'component') {
    for (const system of workspace.model.softwareSystems) {
      for (const container of system.containers) {
        const elementIds = container.components.map((c) => c.id).filter((id) => present.has(id))
        if (elementIds.length > 0) {
          boundaries.push({ id: container.id, name: container.name, typeLabel: 'Container', elementIds })
        }
      }
    }
  }
  return boundaries
}

function bboxOf(rects: Array<{ x: number; y: number; w: number; h: number }>) {
  return {
    minX: Math.min(...rects.map((r) => r.x)),
    minY: Math.min(...rects.map((r) => r.y)),
    maxX: Math.max(...rects.map((r) => r.x + r.w)),
    maxY: Math.max(...rects.map((r) => r.y + r.h)),
  }
}

/** Where the centre-to-centre line between two boxes crosses the source box's
 *  border — so arrows touch the edge of a node instead of vanishing under it. */
function borderPoint(
  from: { x: number; y: number; w: number; h: number },
  to: { x: number; y: number; w: number; h: number },
): { x: number; y: number } {
  const cx = from.x + from.w / 2
  const cy = from.y + from.h / 2
  const dx = (to.x + to.w / 2) - cx
  const dy = (to.y + to.h / 2) - cy
  if (dx === 0 && dy === 0) return { x: cx, y: cy }
  const halfW = from.w / 2
  const halfH = from.h / 2
  const scale = Math.min(
    dx === 0 ? Number.POSITIVE_INFINITY : halfW / Math.abs(dx),
    dy === 0 ? Number.POSITIVE_INFINITY : halfH / Math.abs(dy),
  )
  return { x: cx + dx * scale, y: cy + dy * scale }
}

function layoutView(
  workspace: Workspace,
  view: View,
  themeStyles: ElementStyle[],
  drillTargets: Map<string, string>,
  techIcons?: TechIconCatalog,
): RenderView {
  const elementIndex = indexElements(workspace)
  const styleIndex = buildStyleIndex([...themeStyles, ...workspace.views.configuration.styles.elements])

  const members = view.elements
    .map((viewElement) => ({ viewElement, element: elementIndex.get(viewElement.id) }))
    .filter((entry): entry is { viewElement: View['elements'][number]; element: ModelElement } => !!entry.element)

  const shapes = new Map(members.map(({ element }) => [element.id, shapeOf(element)]))
  const present = new Set(members.map(({ element }) => element.id))

  // Reuse the canvas layout engine: nodes with saved positions stay put, the
  // rest get a dagre placement, boundaries and groups cluster their members.
  const layoutNodes: Node[] = members.map(({ viewElement, element }) => ({
    id: element.id,
    position: { x: viewElement.x ?? 0, y: viewElement.y ?? 0 },
    measured: { width: NODE_W, height: shapes.get(element.id)!.height },
    data: {},
  }))

  const relationships = new Map(workspace.model.relationships.map((rel) => [rel.id, rel]))
  interface DrawnViewRel {
    /** The id the viewer's details panel knows this arrow by: the model
     *  relationship's, or the implied relationship's on `include *` views. */
    id: string
    rel: Relationship
    sourceId: string
    destinationId: string
    description?: string
    order?: string
    stepIndex?: number
  }
  const viewRelationships: DrawnViewRel[] = []
  view.relationships.forEach((viewRel, stepIndex) => {
    const rel = relationships.get(viewRel.id)
    if (!rel) return
    const sourceId = viewRel.sourceId ?? (viewRel.response ? rel.destinationId : rel.sourceId)
    const destinationId = viewRel.destinationId ?? (viewRel.response ? rel.sourceId : rel.destinationId)
    if (!present.has(sourceId) || !present.has(destinationId)) return
    viewRelationships.push({
      id: rel.id,
      rel,
      sourceId,
      destinationId,
      description: viewRel.description ?? rel.description,
      order: viewRel.order,
      stepIndex: view.type === 'dynamic' ? stepIndex : undefined,
    })
  })
  // An `include *` view also draws the relationships Structurizr implies
  // between the elements it shows, as the canvas does (#230).
  for (const implied of wildcardImpliedRelationships(workspace.model, view)) {
    viewRelationships.push({
      id: implied.id,
      rel: implied.relationship,
      sourceId: implied.sourceId,
      destinationId: implied.destinationId,
      description: implied.relationship.description,
    })
  }
  const layoutEdges: Edge[] = viewRelationships.map((entry, idx) => ({
    id: `${entry.rel.id}#${idx}`, source: entry.sourceId, target: entry.destinationId,
  }))

  const boundaries = boundariesFor(workspace, view, present)
  const clusters: LayoutBoundaryCluster[] = boundaries.map((b) => ({ id: b.id, elementIds: b.elementIds }))
  const focalId = view.type === 'container' ? view.softwareSystemId : view.type === 'component' ? view.containerId : undefined
  const focalIds = new Set(boundaries.find((b) => b.id === focalId)?.elementIds ?? [])

  const positioned = applyAutoLayout(
    layoutNodes,
    layoutEdges,
    view,
    workspace.model.groups,
    view.autoLayout?.direction ?? 'TB',
    focalIds,
    clusters,
  )

  const boxes = new Map(
    positioned.map((node) => [
      node.id,
      { x: node.position.x, y: node.position.y, w: NODE_W, h: shapes.get(node.id)!.height },
    ]),
  )

  // Overlay rectangles, computed from the final member positions.
  const rects: RenderRect[] = []
  for (const boundary of boundaries) {
    const memberBoxes = boundary.elementIds.map((id) => boxes.get(id)).filter((box) => box !== undefined)
    if (memberBoxes.length === 0) continue
    const box = bboxOf(memberBoxes)
    rects.push({
      kind: 'boundary',
      x: box.minX - BOUNDARY_PAD,
      y: box.minY - BOUNDARY_PAD_TOP,
      w: (box.maxX - box.minX) + BOUNDARY_PAD * 2,
      h: (box.maxY - box.minY) + BOUNDARY_PAD_TOP + BOUNDARY_PAD,
      label: boundary.name,
      sublabel: boundary.typeLabel,
      members: boundary.elementIds,
    })
  }
  for (const group of workspace.model.groups) {
    const memberBoxes = group.elementIds.map((id) => boxes.get(id)).filter((box) => box !== undefined)
    if (memberBoxes.length < 2) continue
    const box = bboxOf(memberBoxes)
    rects.push({
      kind: 'group',
      x: box.minX - GROUP_PAD,
      y: box.minY - GROUP_PAD_TOP,
      w: (box.maxX - box.minX) + GROUP_PAD * 2,
      h: (box.maxY - box.minY) + GROUP_PAD_TOP + GROUP_PAD,
      label: group.name,
      members: group.elementIds,
    })
  }

  // Normalize so the diagram starts at the origin with a margin, keeping the
  // viewBox tight regardless of where the saved coordinates happened to live.
  const all = [...boxes.values(), ...rects]
  const bounds = all.length > 0 ? bboxOf(all) : { minX: 0, minY: 0, maxX: 400, maxY: 200 }
  const contentW = (bounds.maxX - bounds.minX) + CANVAS_PAD * 2
  const contentH = (bounds.maxY - bounds.minY) + CANVAS_PAD * 2
  const stageW = Math.max(contentW, MIN_STAGE_W)
  const stageH = Math.max(contentH, MIN_STAGE_H)
  // Any slack from the minimum stage size goes evenly on both sides, so a
  // small diagram sits centred rather than pinned to the top-left.
  const offsetX = CANVAS_PAD + (stageW - contentW) / 2 - bounds.minX
  const offsetY = CANVAS_PAD + (stageH - contentH) / 2 - bounds.minY

  const relationshipStyles = workspace.views.configuration.styles.relationships
  // Count how many edges connect each unordered node pair so repeated or
  // bidirectional dynamic steps bend slightly apart instead of overlapping.
  const pairKeyOf = (a: string, b: string) => (a < b ? `${a}\0${b}` : `${b}\0${a}`)
  const pairTotals = new Map<string, number>()
  for (const entry of viewRelationships) {
    const pk = pairKeyOf(entry.sourceId, entry.destinationId)
    pairTotals.set(pk, (pairTotals.get(pk) ?? 0) + 1)
  }
  const pairSeen = new Map<string, number>()
  const edgeIndexByStepIndex = new Map<number, number>()
  const edges: RenderEdge[] = []
  const edgeEnds: [string, string][] = []
  for (const entry of viewRelationships) {
    const { rel, sourceId, destinationId } = entry
    const from = boxes.get(sourceId)
    const to = boxes.get(destinationId)
    if (!from || !to) continue
    const shifted = (box: typeof from) => ({ ...box, x: box.x + offsetX, y: box.y + offsetY })
    const source = shifted(from)
    const target = shifted(to)
    const start = borderPoint(source, target)
    const end = borderPoint(target, source)
    // Same cascade as the canvas, lifecycle and interaction defaults included.
    const style = resolveRelationshipStyle(rel, relationshipStyles)
    const label = [entry.description?.trim(), rel.technology?.trim() ? `[${rel.technology.trim()}]` : '']
      .filter(Boolean)
      .join(' ')

    const pk = pairKeyOf(sourceId, destinationId)
    const totalForPair = pairTotals.get(pk) ?? 1
    const idxInPair = pairSeen.get(pk) ?? 0
    pairSeen.set(pk, idxInPair + 1)

    let cx: number | undefined
    let cy: number | undefined
    if (totalForPair > 1) {
      const dx = end.x - start.x
      const dy = end.y - start.y
      const len = Math.hypot(dx, dy) || 1
      // Canonical normal based on unordered pair so opposite-direction edges
      // curve away from each other rather than onto the same side.
      const sign = sourceId < destinationId ? 1 : -1
      const nx = (-dy / len) * sign
      const ny = (dx / len) * sign
      const offset = (idxInPair - (totalForPair - 1) / 2) * 34
      if (Math.abs(offset) > 0.5) {
        cx = round((start.x + end.x) / 2 + nx * offset)
        cy = round((start.y + end.y) / 2 + ny * offset)
      }
    }

    if (entry.stepIndex !== undefined) {
      edgeIndexByStepIndex.set(entry.stepIndex, edges.length)
    }
    edgeEnds.push([sourceId, destinationId])
    edges.push({
      id: entry.id,
      x1: round(start.x), y1: round(start.y), x2: round(end.x), y2: round(end.y),
      ...(cx !== undefined && cy !== undefined ? { cx, cy } : {}),
      label: label ? truncate(label, 44) : undefined,
      order: entry.order,
      dashed: style?.dashed === true,
      color: style?.color,
      opacity: relationshipCssOpacity(style),
      ...(isPositiveNumber(style?.thickness) ? { thickness: style.thickness } : {}),
      ...(isPositiveNumber(style?.fontSize) ? { fontSize: style.fontSize } : {}),
      ...(rel.status ? { status: rel.status, statusColor: statusColor(rel.status) } : {}),
    })
  }

  const flowFrames: ViewerFlowFrame[] | undefined = view.type === 'dynamic'
    ? buildFlowFrames(workspace, view).map((frame) => ({
        order: frame.order,
        steps: frame.steps
          .filter((s) => edgeIndexByStepIndex.has(s.stepIndex))
          .map((s) => ({
            edgeIndex: edgeIndexByStepIndex.get(s.stepIndex)!,
            fromId: s.sourceId,
            toId: s.destinationId,
            fromName: s.sourceName,
            toName: s.destinationName,
            description: s.description,
            ...(s.response ? { response: true } : {}),
          })),
      })).filter((f) => f.steps.length > 0)
    : undefined
  // A boundary shows with its first member and a group with its second, as
  // they are drawn; an edge once both its ends show.
  const buildFrames: ViewerBuildFrame[] = buildBuildUpFrames(workspace, view).map((frame) => {
    const added = new Set(frame.addedIds)
    const shownEdges = edgeEnds.flatMap(([from, to], i) => (frame.visibleIds.has(from) && frame.visibleIds.has(to) ? [i] : []))
    return {
      kind: 'build',
      order: frame.order,
      caption: frame.caption,
      shown: [...frame.visibleIds].filter((id) => boxes.has(id)),
      added: frame.addedIds.filter((id) => boxes.has(id)),
      edges: shownEdges,
      // Each element arrives in one step, so an edge is new when an end is.
      fresh: shownEdges.filter((i) => added.has(edgeEnds[i][0]) || added.has(edgeEnds[i][1])),
      rects: rects.flatMap((rect, i) =>
        rect.members.filter((id) => frame.visibleIds.has(id)).length >= (rect.kind === 'group' ? 2 : 1) ? [i] : []),
    }
  })

  const nodes: RenderNode[] = members.map(({ element }) => {
    const box = boxes.get(element.id)!
    const shape = shapes.get(element.id)!
    const style = resolveStyle(element, styleIndex)
    const background = style.background ?? '#1f2937'
    const color = style.color ?? '#e5e7eb'
    // Same rule as the canvas (lib/nodeIcon): pinned `c4hero.icon` or `none`,
    // then the tag style icon, then auto-detect; brand colour unless it
    // vanishes against the node's own fill.
    const nodeIcon = resolveNodeIcon({
      properties: element.properties,
      technology: 'technology' in element ? element.technology : undefined,
      styleIcon: style.icon,
    })
    const slug = techIcons && nodeIcon.kind === 'tech' ? nodeIcon.slug : undefined
    const iconData = slug ? techIcons![slug] : undefined
    return {
      id: element.id,
      x: round(box.x + offsetX),
      y: round(box.y + offsetY),
      w: box.w,
      h: box.h,
      typeLabel: TYPE_LABEL[element.type],
      nameLines: shape.nameLines,
      technology: shape.technology,
      descLines: shape.descLines,
      background,
      color,
      stroke: style.stroke ?? style.color ?? '#64748b',
      // Coerced rather than trusted: unlike the colors, this lands in an SVG
      // attribute as a bare number, and a workspace can reach us from
      // localStorage or an imported JSON that never went through the DSL
      // parser's numeric guard.
      strokeWidth: finiteOr(style.strokeWidth, 1.5),
      drillTo: drillTargets.get(element.id) === view.key ? undefined : drillTargets.get(element.id),
      ...(slug && iconData ? { icon: { slug, title: iconData.title, fill: techIconColor(iconData.hex, background, color) } } : {}),
      ...(nodeIcon.kind === 'style' ? { styleIcon: nodeIcon.src } : {}),
    }
  })

  for (const rect of rects) {
    rect.x = round(rect.x + offsetX)
    rect.y = round(rect.y + offsetY)
    rect.w = round(rect.w)
    rect.h = round(rect.h)
  }

  return {
    key: view.key,
    title: view.title?.trim() || view.key,
    type: view.type,
    description: view.description?.trim() || undefined,
    width: round(stageW),
    height: round(stageH),
    nodes,
    edges,
    rects,
    ...(flowFrames && flowFrames.length > 0 ? { flow: flowFrames } : {}),
    ...(buildFrames.length > 0 ? { flow: buildFrames } : {}),
  }
}

function round(value: number): number {
  return Math.round(value * 100) / 100
}

function finiteOr(value: unknown, fallback: number): number {
  const parsed = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback
}

// ─── Serialization ───────────────────────────────────────────────────

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/** JSON safe to sit inside a `<script>` element: the only sequence that can end
 *  the element early is `</`, and escaping `<` removes it. */
function embedJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c')
}

function renderNode(node: RenderNode): string {
  const lines: string[] = []
  let cursor = node.y + NODE_PAD + TYPE_H
  lines.push(
    `<text class="n-type" x="${node.x + NODE_PAD}" y="${round(cursor)}" fill="${escapeHtml(node.color)}">${escapeHtml(node.typeLabel.toUpperCase())}</text>`,
  )
  cursor += 6
  for (const line of node.nameLines) {
    cursor += NAME_LH
    lines.push(`<text class="n-name" x="${node.x + NODE_PAD}" y="${round(cursor)}" fill="${escapeHtml(node.color)}">${escapeHtml(line)}</text>`)
  }
  if (node.technology) {
    cursor += META_LH
    lines.push(`<text class="n-tech" x="${node.x + NODE_PAD}" y="${round(cursor)}" fill="${escapeHtml(node.color)}">${escapeHtml(`[${node.technology}]`)}</text>`)
  }
  if (node.descLines.length > 0) {
    cursor += 6
    for (const line of node.descLines) {
      cursor += DESC_LH
      lines.push(`<text class="n-desc" x="${node.x + NODE_PAD}" y="${round(cursor)}" fill="${escapeHtml(node.color)}">${escapeHtml(line)}</text>`)
    }
  }

  if (node.icon) {
    const x = node.x + node.w - NODE_PAD - ICON_SIZE
    const y = node.y + NODE_PAD - 3
    lines.push(
      `<svg class="n-icon" x="${round(x)}" y="${round(y)}" width="${ICON_SIZE}" height="${ICON_SIZE}" viewBox="0 0 24 24">` +
      `<title>${escapeHtml(node.icon.title)}</title>` +
      `<use href="#${iconSymbolId(node.icon.slug)}" fill="${escapeHtml(node.icon.fill)}" color="${escapeHtml(node.icon.fill)}"/></svg>`,
    )
  } else if (node.styleIcon) {
    const x = node.x + node.w - NODE_PAD - ICON_SIZE
    const y = node.y + NODE_PAD - 3
    lines.push(`<image class="n-icon" x="${round(x)}" y="${round(y)}" width="${ICON_SIZE}" height="${ICON_SIZE}" href="${escapeHtml(node.styleIcon)}" preserveAspectRatio="xMidYMid meet"/>`)
  }

  const label = [node.typeLabel, node.nameLines.join(' ')].join(': ')
  const drill = node.drillTo ? ` data-drill="${escapeHtml(node.drillTo)}"` : ''
  return [
    `<g class="node" data-id="${escapeHtml(node.id)}"${drill} tabindex="0" role="button" aria-label="${escapeHtml(label)}">`,
    `<rect x="${node.x}" y="${node.y}" width="${node.w}" height="${node.h}" rx="8"`,
    ` fill="${escapeHtml(node.background)}" stroke="${escapeHtml(node.stroke)}" stroke-width="${node.strokeWidth}"/>`,
    ...lines,
    '</g>',
  ].join('')
}

function isPositiveNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

/** Label colour and size travel as CSS variables, so the playback and search
 *  rules can still override them. Only a hex colour and a number get into the
 *  style attribute: anything else could carry CSS of its own. */
function edgeLabelVars(edge: RenderEdge): string {
  const vars: string[] = []
  if (edge.color && /^#[0-9a-f]{3,8}$/i.test(edge.color)) vars.push(`--e-label:${edge.color}`)
  if (edge.fontSize !== undefined) vars.push(`--e-label-size:${round(edge.fontSize)}px`)
  return vars.length > 0 ? ` style="${vars.join(';')}"` : ''
}

function renderEdge(edge: RenderEdge, index: number): string {
  const color = edge.color ? escapeHtml(edge.color) : 'var(--edge)'
  const dash = edge.dashed ? ' stroke-dasharray="7 5"' : ''
  const lineOpacity = edge.opacity < 1 ? ` opacity="${round(edge.opacity)}"` : ''
  const hasCurve = edge.cx !== undefined && edge.cy !== undefined
  const midX = hasCurve
    ? round(0.25 * edge.x1 + 0.5 * edge.cx! + 0.25 * edge.x2)
    : round((edge.x1 + edge.x2) / 2)
  const midY = hasCurve
    ? round(0.25 * edge.y1 + 0.5 * edge.cy! + 0.25 * edge.y2)
    : round((edge.y1 + edge.y2) / 2)
  const geometry = hasCurve
    ? `d="M ${edge.x1} ${edge.y1} Q ${edge.cx} ${edge.cy} ${edge.x2} ${edge.y2}" fill="none"`
    : `x1="${edge.x1}" y1="${edge.y1}" x2="${edge.x2}" y2="${edge.y2}"`
  const shape = hasCurve ? 'path' : 'line'
  const hitGeom = `<${shape} class="e-hit" ${geometry} stroke="transparent" stroke-width="14"/>`
  const strokeGeom = `<${shape} class="e-line" ${geometry} stroke="${color}" stroke-width="${edge.thickness ?? 1.6}"${dash}${lineOpacity} marker-end="url(#c4-arrow)"/>`
  const badge = edge.order
    ? `<g class="e-badge"><circle class="e-badge-bg" cx="${midX}" cy="${round(midY - 19)}" r="10"/><text class="e-badge-text" x="${midX}" y="${round(midY - 15)}" text-anchor="middle">${escapeHtml(edge.order)}</text></g>`
    : ''
  const labelStyle = edge.status === 'Removed' ? ' text-decoration="line-through"' : ''
  const label = edge.label
    ? `<text class="e-label" x="${midX}" y="${round(midY - 3)}" text-anchor="middle"${labelStyle}${edgeLabelVars(edge)}>${escapeHtml(edge.label)}</text>`
    : ''
  // The status dot sits just before the label text; with no label it sits at
  // the midpoint, or beside the step badge so the two never overlap.
  const dotX = edge.label ? round(midX - edge.label.length * 3 - 7) : edge.order ? round(midX + 15) : midX
  const dotY = edge.label ? round(midY - 6.5) : edge.order ? round(midY - 19) : round(midY - 7)
  const dot = edge.status
    ? `<circle class="e-status" cx="${dotX}" cy="${dotY}" r="3.5" fill="${escapeHtml(edge.statusColor ?? 'var(--edge)')}"><title>Status: ${escapeHtml(edge.status)}</title></circle>`
    : ''
  const orderAttr = edge.order ? ` data-step-order="${escapeHtml(edge.order)}"` : ''
  const statusAttr = edge.status ? ` data-status="${escapeHtml(edge.status)}"` : ''
  const ariaLabel = ['Relationship', edge.label, edge.status ? `Status: ${edge.status}` : ''].filter(Boolean).join(' — ')
  return (
    `<g class="edge" data-edge="${index}" data-rel-id="${escapeHtml(edge.id)}"${orderAttr}${statusAttr} tabindex="0" role="button" aria-label="${escapeHtml(ariaLabel)}">` +
    hitGeom +
    strokeGeom +
    badge +
    dot +
    label +
    '</g>'
  )
}

function renderRect(rect: RenderRect, index: number): string {
  const sub = rect.sublabel
    ? `<text class="r-sub" x="${rect.x + 16}" y="${rect.y + 42}">${escapeHtml(rect.sublabel)}</text>`
    : ''
  return (
    `<g class="rect ${rect.kind}" data-rect="${index}">` +
    `<rect x="${rect.x}" y="${rect.y}" width="${rect.w}" height="${rect.h}" rx="10"/>` +
    `<text class="r-label" x="${rect.x + 16}" y="${rect.y + 26}">${escapeHtml(rect.label)}</text>` +
    sub +
    '</g>'
  )
}

function renderViewSvg(view: RenderView, active: boolean): string {
  // Overlay rectangles first so nodes and edges paint on top of them.
  const body = [
    ...view.rects.map(renderRect),
    ...view.edges.map(renderEdge),
    ...view.nodes.map(renderNode),
  ].join('')
  return (
    `<div class="stage" data-view="${escapeHtml(view.key)}"${active ? '' : ' hidden'}>` +
    `<svg viewBox="0 0 ${view.width} ${view.height}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="${escapeHtml(view.title)}">` +
    '<defs>' +
    '<marker id="c4-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">' +
    '<path d="M 0 0 L 10 5 L 0 10 z" fill="var(--edge)"/></marker>' +
    '<marker id="c4-arrow-accent" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">' +
    '<path d="M 0 0 L 10 5 L 0 10 z" fill="var(--accent)"/></marker>' +
    '</defs>' +
    '<g class="viewport">' + body + '</g>' +
    '</svg></div>'
  )
}

interface DocumentInput {
  title: string
  background: string
  views: RenderView[]
  data: unknown
  generator?: string
  techIcons?: TechIconCatalog
  perspectives?: string[]
  statuses?: string[]
}

function iconSymbolId(slug: TechIconSlug): string {
  return `ti-${slug}`
}

/** One hidden `<svg>` holding a `<symbol>` per logo the export actually uses,
 *  so a logo drawn on fifty nodes is stored once. Same-document `<use>`
 *  references, so the no-network CSP is untouched. Sorted for determinism. */
function renderIconSymbols(views: RenderView[], techIcons: TechIconCatalog | undefined): string {
  if (!techIcons) return ''
  const used = [...new Set(views.flatMap((view) => view.nodes.flatMap((node) => (node.icon ? [node.icon.slug] : []))))].sort()
  if (used.length === 0) return ''
  const symbols = used
    .map((slug) => `<symbol id="${iconSymbolId(slug)}" viewBox="0 0 24 24">${iconBody(techIcons[slug])}</symbol>`)
    .join('')
  return `<svg class="icon-defs" width="0" height="0" aria-hidden="true" focusable="false"><defs>${symbols}</defs></svg>`
}

/** A brand mark is one path that takes the `<use>` element's fill. A category
 *  glyph (TEA-386) is Lucide strokes in `currentColor`, which takes its `color`. */
function iconBody(icon: TechIconData): string {
  if (!icon.glyph) return `<path d="${escapeHtml(icon.path)}"/>`
  const shapes = icon.glyph
    .map(([tag, attrs]) => `<${tag}${Object.entries(attrs).map(([k, v]) => ` ${k}="${escapeHtml(v)}"`).join('')}/>`)
    .join('')
  return `<g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${shapes}</g>`
}

function renderDocument({ title, background, views, data, generator, techIcons, perspectives = [], statuses = [] }: DocumentInput): string {
  const tabs = views
    .map(
      (view, index) =>
        `<button type="button" class="tab" data-view="${escapeHtml(view.key)}"${index === 0 ? ' aria-current="page"' : ''}>` +
        `${escapeHtml(view.title)}<span class="tab-type">${escapeHtml(view.type)}</span></button>`,
    )
    .join('')

  // The first view renders visible: a reader whose browser blocks scripts still
  // gets a diagram instead of a blank page.
  const stages = views.map((view, index) => renderViewSvg(view, index === 0)).join('')
  const empty = views.length === 0
    ? '<p class="empty">This workspace has no views to render.</p>'
    : ''
  const statusPicker = statuses.length > 0
    ? `<select id="status-filter" aria-label="Status filter"><option value="">Status: All</option>${statuses.map((s) => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join('')}</select>`
    : ''
  const lensPicker = perspectives.length > 0
    ? `<select id="lens" aria-label="Perspective lens"><option value="">Lens: All</option>${perspectives.map((p) => `<option value="${escapeHtml(p)}">${escapeHtml(p)}</option>`).join('')}</select>`
    : ''
  const hasFlow = views.some((v) => v.flow && v.flow.length > 0)
  // Mirrors the in-app Flow Playback bar: step heading, description-first
  // captions, a step track, icon transport and a Done button.
  const flowIcon = (path: string) =>
    `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`
  const flowBar = hasFlow
    ? '<div id="flow-bar" class="flow-bar" hidden role="region" aria-label="Flow playback">' +
      '<div class="flow-head"><span id="flow-mode" class="flow-mode" hidden>Build-up</span><span><span id="flow-badge" class="flow-badge"></span><span id="flow-counter" class="flow-counter"></span></span><span id="flow-parallel" class="flow-parallel" hidden></span></div>' +
      '<ol id="flow-caption" class="flow-caption"></ol>' +
      '<div id="flow-track" class="flow-track" role="group" aria-label="Flow steps"></div>' +
      '<div class="flow-controls">' +
      `<button type="button" id="flow-prev" class="flow-icon" aria-label="Previous step" title="Previous step">${flowIcon('<path d="m15 18-6-6 6-6"/>')}</button>` +
      `<button type="button" id="flow-play" class="flow-primary" aria-label="Play flow" title="Play"><span id="flow-play-icon">${flowIcon('<polygon points="6 3 20 12 6 21 6 3" fill="currentColor" stroke="none"/>')}</span><span id="flow-pause-icon" hidden>${flowIcon('<rect x="6" y="4" width="4" height="16" rx="1" fill="currentColor" stroke="none"/><rect x="14" y="4" width="4" height="16" rx="1" fill="currentColor" stroke="none"/>')}</span></button>` +
      `<button type="button" id="flow-next" class="flow-icon" aria-label="Next step" title="Next step">${flowIcon('<path d="m9 18 6-6-6-6"/>')}</button>` +
      '<span class="flow-spacer"></span>' +
      '<button type="button" id="flow-reset" class="flow-done" aria-label="Exit flow playback" title="Exit playback (Esc)">Done</button>' +
      '</div></div>'
    : ''

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'">
<title>${escapeHtml(title)}</title>
<style>${VIEWER_CSS.replace('__BACKGROUND__', escapeHtml(background))}</style>
</head>
<body>
<header class="bar">
<h1>${escapeHtml(title)}</h1>
<div class="tabs" role="tablist">${tabs}</div>
<div class="tools">
${statusPicker}${lensPicker}<input id="q" type="search" placeholder="Search" aria-label="Search elements" autocomplete="off">
<button type="button" id="back" hidden>Back</button>
<button type="button" id="fit">Fit</button>
</div>
</header>
<main class="canvas">${renderIconSymbols(views, techIcons)}${stages}${empty}${flowBar}</main>
<aside id="details" class="details" hidden aria-label="Element details"></aside>
<footer class="foot"><span id="view-desc"></span><span class="grow"></span><span>${escapeHtml(generator ?? 'c4hero')} &middot; static export</span></footer>
<script type="application/json" id="c4-data">${embedJson(data)}</script>
<script>${VIEWER_SCRIPT}</script>
</body>
</html>
`
}

// ─── Viewer assets ───────────────────────────────────────────────────

const VIEWER_CSS = `
:root {
  --bg: __BACKGROUND__;
  --panel: #111820;
  --border: #253040;
  --text: #e6edf3;
  --muted: #93a4b8;
  --edge: #7d8ea3;
  --accent: #4c9aff;
  --color-status-live: #22c55e;
  --color-status-planned: #60a5fa;
  --color-status-deprecated: #f97316;
  --color-status-removed: #ef4444;
}
/* The diagram keeps the palette it was exported with; only the surrounding
   chrome follows the reader's system theme. */
@media (prefers-color-scheme: light) {
  :root {
    --panel: #ffffff;
    --border: #d5dde7;
    --text: #10171f;
    --muted: #566173;
    --edge: #64748b;
  }
}
* { box-sizing: border-box; }
html, body { height: 100%; margin: 0; }
body {
  display: flex; flex-direction: column;
  background: var(--bg); color: var(--text);
  font: 13px/1.45 ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
}
.bar {
  display: flex; align-items: center; gap: 14px; flex-wrap: wrap;
  padding: 10px 14px; background: var(--panel); border-bottom: 1px solid var(--border);
}
.bar h1 { font-size: 14px; margin: 0; font-weight: 650; }
.tabs { display: flex; gap: 6px; flex-wrap: wrap; }
.tab {
  display: flex; align-items: baseline; gap: 6px;
  padding: 4px 10px; border-radius: 999px; cursor: pointer;
  border: 1px solid var(--border); background: transparent; color: var(--muted);
  font: inherit; font-size: 12px;
}
.tab[aria-current] { color: var(--text); border-color: var(--accent); }
.tab-type { font-size: 10px; opacity: 0.6; }
.tools { margin-left: auto; display: flex; gap: 6px; }
.tools input, .tools select, .tools button {
  font: inherit; font-size: 12px; padding: 4px 9px; border-radius: 6px;
  border: 1px solid var(--border); background: var(--panel); color: var(--text);
}
.tools button, .tools select { cursor: pointer; }
.canvas { position: relative; flex: 1; min-height: 0; overflow: hidden; }
.stage { position: absolute; inset: 0; }
.stage[hidden] { display: none; }
.stage svg { width: 100%; height: 100%; touch-action: none; cursor: grab; }
.stage svg.grabbing { cursor: grabbing; }
.node { cursor: pointer; }
.node text { pointer-events: none; }
.n-type { font-size: 9px; font-weight: 700; letter-spacing: 0.09em; opacity: 0.72; }
.n-name { font-size: 14px; font-weight: 650; }
.n-tech { font-size: 11px; font-style: italic; opacity: 0.8; }
.n-desc { font-size: 11.5px; opacity: 0.85; }
.icon-defs { position: absolute; width: 0; height: 0; overflow: hidden; }
.node.dim { opacity: 0.18; }
.node.hit rect { stroke-width: 3; }
.node.selected rect { stroke: var(--accent); stroke-width: 3; }
.node:focus-visible rect { stroke: var(--accent); stroke-width: 3; }
.node:focus { outline: none; }
.rect rect { fill: none; stroke: var(--border); stroke-width: 1.4; }
.rect.boundary rect { stroke-dasharray: 6 5; }
.rect.group rect { stroke-dasharray: 2 6; }
.r-label { font-size: 12px; font-weight: 600; fill: var(--muted); }
.r-sub { font-size: 10px; letter-spacing: 0.08em; fill: var(--muted); opacity: 0.75; }
.e-label {
  font-size: var(--e-label-size, 10.5px); fill: var(--e-label, var(--muted));
  paint-order: stroke; stroke: var(--bg); stroke-width: 4px; stroke-linejoin: round;
}
.edge { cursor: pointer; }
.edge.dim { opacity: 0.18; }
.edge.hit .e-line, .edge.selected .e-line, .edge:focus-visible .e-line { stroke: var(--accent); stroke-width: 2.4; }
.edge:focus { outline: none; }
.e-status { stroke: rgba(255, 255, 255, 0.25); stroke-width: 0.8; }
.e-badge-bg { fill: var(--edge); }
.e-badge-text { font-size: 10px; font-weight: 700; fill: var(--bg); pointer-events: none; }
.node.flow-active rect { stroke: var(--accent); stroke-width: 3; }
.node.flow-visited { opacity: 0.72; }
.node.flow-dim { opacity: 0.2; }
.edge.flow-active .e-line { stroke: var(--accent); stroke-width: 2.6; }
.edge.flow-active .e-badge-bg { fill: var(--accent); }
.edge.flow-active .e-label { fill: var(--text); font-weight: 600; }
.edge.flow-visited { opacity: 0.58; }
.edge.flow-dim { opacity: 0.14; }
.node.flow-hidden, .edge.flow-hidden, .rect.flow-hidden { display: none; }
.node.build-new rect { stroke: var(--accent); stroke-width: 3.5; }
.node.build-new { filter: drop-shadow(0 0 8px color-mix(in srgb, var(--accent) 55%, transparent)); }
.flow-bar {
  position: absolute; left: 50%; bottom: 14px; transform: translateX(-50%);
  width: min(620px, calc(100% - 28px)); padding: 12px 0 0; border-radius: 12px;
  background: var(--panel); border: 1px solid var(--border);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
  display: flex; flex-direction: column; gap: 8px;
}
.flow-bar[hidden] { display: none; }
.flow-head { display: flex; align-items: center; gap: 8px; padding: 0 16px; font-size: 12px; }
.flow-badge { font-weight: 700; color: var(--text); }
.flow-counter { color: var(--muted); font-variant-numeric: tabular-nums; }
.flow-parallel {
  display: inline-flex; align-items: center; height: 20px; padding: 0 8px; border-radius: 999px;
  background: color-mix(in srgb, var(--accent) 14%, transparent); color: var(--accent); font-weight: 650; font-size: 11px;
}
.flow-parallel[hidden] { display: none; }
.flow-mode {
  display: inline-flex; align-items: center; height: 20px; padding: 0 8px; border-radius: 999px;
  background: color-mix(in srgb, var(--accent) 16%, transparent); color: var(--accent); font-weight: 650; font-size: 11px;
}
.flow-mode[hidden] { display: none; }
.flow-caption { list-style: none; margin: 0; padding: 0 16px; display: flex; flex-direction: column; gap: 7px; max-height: 132px; overflow: auto; }
.flow-caption li { display: flex; gap: 10px; align-items: flex-start; }
.flow-lane {
  width: 18px; height: 18px; flex-shrink: 0; border-radius: 5px; display: inline-flex; align-items: center; justify-content: center;
  font-size: 10px; font-weight: 700; background: color-mix(in srgb, var(--accent) 16%, transparent); color: var(--accent);
}
.flow-desc { display: block; font-size: 14px; font-weight: 600; color: var(--text); }
.flow-route { display: block; font-size: 12px; color: var(--muted); }
.flow-caption-muted { color: var(--muted); font-size: 12px; }
.flow-track { display: grid; gap: 4px; padding: 0 16px; }
.flow-track[hidden] { display: none; }
.flow-seg { height: 16px; padding: 0; border: 0; background: none; cursor: pointer; display: flex; align-items: center; }
.flow-seg span { display: block; width: 100%; height: 4px; border-radius: 2px; background: color-mix(in srgb, var(--muted) 30%, transparent); }
.flow-seg.visited span { background: var(--accent); opacity: 0.6; }
.flow-seg.current span { background: var(--accent); }
.flow-controls { display: flex; align-items: center; gap: 6px; padding: 0 12px 12px; }
.flow-controls button {
  font: inherit; font-size: 12px; border-radius: 8px; border: 1px solid transparent;
  background: transparent; color: var(--text); cursor: pointer;
  display: inline-flex; align-items: center; justify-content: center;
}
.flow-controls .flow-icon { width: 40px; height: 40px; }
.flow-controls .flow-icon:hover { background: color-mix(in srgb, var(--muted) 14%, transparent); }
.flow-controls button.flow-primary { width: 44px; height: 44px; border-radius: 999px; background: var(--accent); color: #0a0f14; }
.flow-controls .flow-done { height: 32px; padding: 0 14px; border-color: var(--border); font-weight: 600; }
.flow-spacer { flex: 1; }
.flow-controls button:disabled { opacity: 0.35; cursor: default; }
.details {
  position: absolute; top: 62px; right: 14px; width: min(300px, 42vw); max-height: 70%;
  overflow: auto; padding: 12px 14px; border-radius: 10px;
  background: var(--panel); border: 1px solid var(--border);
}
.details h2 { margin: 0 0 2px; font-size: 14px; }
.details dl { margin: 10px 0 0; display: grid; grid-template-columns: auto 1fr; gap: 4px 10px; }
.details dt { color: var(--muted); font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; }
.details dd { margin: 0; overflow-wrap: anywhere; }
.details .kind { color: var(--muted); font-size: 11px; text-transform: uppercase; letter-spacing: 0.06em; }
.details .persp-head { margin: 12px 0 6px; color: var(--muted); font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; }
.details .persp-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.details .persp-item { padding: 6px 8px; border-radius: 6px; border: 1px solid var(--border); font-size: 12px; }
.details .persp-item.active { border-color: var(--accent); }
.details .persp-name { font-weight: 650; }
.details .persp-val { margin-left: 6px; font-size: 11px; color: var(--accent); font-weight: 600; }
.details .persp-desc { margin-top: 2px; color: var(--muted); }
.details button, .details a {
  display: inline-block; margin-top: 10px; margin-right: 8px; padding: 4px 9px;
  border-radius: 6px; border: 1px solid var(--border); background: transparent;
  color: var(--text); font: inherit; font-size: 12px; cursor: pointer; text-decoration: none;
}
.foot {
  display: flex; gap: 10px; padding: 6px 14px; font-size: 11px; color: var(--muted);
  background: var(--panel); border-top: 1px solid var(--border);
}
.grow { flex: 1; }
.empty { padding: 32px; text-align: center; color: var(--muted); }
@keyframes flow-dash { from { stroke-dashoffset: 24; } to { stroke-dashoffset: 0; } }
@keyframes build-pop { from { opacity: 0; scale: 0.82; } 60% { opacity: 1; scale: 1.04; } to { opacity: 1; scale: 1; } }
@keyframes build-fade { from { opacity: 0; } }
@media (prefers-reduced-motion: no-preference) {
  .node.dim, .node.selected rect, .node.flow-visited, .node.flow-dim, .edge.flow-visited, .edge.flow-dim { transition: opacity 140ms ease, stroke 140ms ease; }
  .edge.flow-active .e-line { stroke-dasharray: 7 5; animation: flow-dash 0.85s linear infinite; }
  .node.build-new { transform-box: fill-box; transform-origin: center; animation: build-pop 460ms cubic-bezier(0.2, 0.8, 0.2, 1); }
  .edge.build-new { animation: build-fade 420ms ease-out 160ms backwards; }
}
`.trim()

/** The viewer runtime. Plain ES5-compatible DOM code, no build step, no
 *  dependencies — it has to run from a `file://` URL forever. */
const VIEWER_SCRIPT = `
(function () {
  var data = JSON.parse(document.getElementById('c4-data').textContent || '{}');
  var stages = Array.prototype.slice.call(document.querySelectorAll('.stage'));
  var tabs = Array.prototype.slice.call(document.querySelectorAll('.tab'));
  var details = document.getElementById('details');
  var viewDesc = document.getElementById('view-desc');
  var backBtn = document.getElementById('back');
  var search = document.getElementById('q');
  var lens = document.getElementById('lens');
  var statusFilter = document.getElementById('status-filter');
  var flowBar = document.getElementById('flow-bar');
  var flowBadge = document.getElementById('flow-badge');
  var flowMode = document.getElementById('flow-mode');
  var flowParallel = document.getElementById('flow-parallel');
  var flowCounter = document.getElementById('flow-counter');
  var flowCaption = document.getElementById('flow-caption');
  var flowPrev = document.getElementById('flow-prev');
  var flowPlay = document.getElementById('flow-play');
  var flowNext = document.getElementById('flow-next');
  var flowReset = document.getElementById('flow-reset');
  var flowTrack = document.getElementById('flow-track');
  var flowPlayIcon = document.getElementById('flow-play-icon');
  var flowPauseIcon = document.getElementById('flow-pause-icon');
  var history = [];
  var current = null;
  var pan = {};
  var flow = { active: false, index: 0, playing: false, timer: null };

  function stageFor(key) {
    for (var i = 0; i < stages.length; i++) {
      if (stages[i].getAttribute('data-view') === key) return stages[i];
    }
    return null;
  }

  function viewMeta(key) {
    var views = data.views || [];
    for (var i = 0; i < views.length; i++) if (views[i].key === key) return views[i];
    return null;
  }

  function applyTransform(key) {
    var stage = stageFor(key);
    if (!stage) return;
    var state = pan[key] || (pan[key] = { x: 0, y: 0, k: 1 });
    var group = stage.querySelector('.viewport');
    group.setAttribute('transform', 'translate(' + state.x + ',' + state.y + ') scale(' + state.k + ')');
  }

  function show(key, record) {
    if (!stageFor(key)) return;
    if (record && current && current !== key) history.push(current);
    current = key;
    for (var i = 0; i < stages.length; i++) {
      stages[i].hidden = stages[i].getAttribute('data-view') !== key;
    }
    for (var t = 0; t < tabs.length; t++) {
      if (tabs[t].getAttribute('data-view') === key) tabs[t].setAttribute('aria-current', 'page');
      else tabs[t].removeAttribute('aria-current');
    }
    var meta = viewMeta(key);
    viewDesc.textContent = meta ? (meta.description || meta.title) : '';
    backBtn.hidden = history.length === 0;
    clearSelection();
    stopFlowTimer();
    flow.active = false;
    flow.index = 0;
    flow.playing = false;
    applyTransform(key);
    applyFilter();
    renderFlow();
  }

  function currentFlowFrames() {
    var meta = viewMeta(current);
    return meta && meta.flow ? meta.flow : [];
  }

  function stopFlowTimer() {
    if (flow.timer) {
      window.clearTimeout(flow.timer);
      flow.timer = null;
    }
  }

  function scheduleFlowTick() {
    stopFlowTimer();
    if (!flow.active || !flow.playing) return;
    var frames = currentFlowFrames();
    if (flow.index >= frames.length - 1) {
      flow.playing = false;
      renderFlow();
      return;
    }
    flow.timer = window.setTimeout(function () {
      flow.index += 1;
      if (flow.index >= frames.length - 1) flow.playing = false;
      renderFlow();
      if (flow.playing) scheduleFlowTick();
    }, 2500);
  }

  function clearFlowClasses(stage) {
    if (!stage) return;
    var nodes = stage.querySelectorAll('.node');
    for (var i = 0; i < nodes.length; i++) {
      nodes[i].classList.remove('flow-active', 'flow-visited', 'flow-dim', 'flow-hidden', 'build-new');
    }
    var edges = stage.querySelectorAll('.edge');
    for (var j = 0; j < edges.length; j++) {
      edges[j].classList.remove('flow-active', 'flow-visited', 'flow-dim', 'flow-hidden', 'build-new');
      var line = edges[j].querySelector('.e-line');
      if (line) line.setAttribute('marker-end', 'url(#c4-arrow)');
    }
    var rects = stage.querySelectorAll('.rect');
    for (var r = 0; r < rects.length; r++) rects[r].classList.remove('flow-hidden');
  }

  // A static view's animation: hide what this step does not show yet, and
  // mark what it adds so it pops in with a ring and its arrows fade in.
  function renderBuild(stage, frame) {
    var shown = {};
    var added = {};
    var i;
    for (i = 0; i < frame.shown.length; i++) shown[frame.shown[i]] = true;
    for (i = 0; i < frame.added.length; i++) added[frame.added[i]] = true;
    var nodes = stage.querySelectorAll('.node');
    for (i = 0; i < nodes.length; i++) {
      var nid = nodes[i].getAttribute('data-id');
      if (!shown[nid]) nodes[i].classList.add('flow-hidden');
      else if (added[nid]) nodes[i].classList.add('build-new');
    }
    var edgeShown = {};
    var edgeFresh = {};
    for (i = 0; i < frame.edges.length; i++) edgeShown[String(frame.edges[i])] = true;
    for (i = 0; i < frame.fresh.length; i++) edgeFresh[String(frame.fresh[i])] = true;
    var edges = stage.querySelectorAll('.edge');
    for (i = 0; i < edges.length; i++) {
      var ek = edges[i].getAttribute('data-edge');
      if (!edgeShown[ek]) edges[i].classList.add('flow-hidden');
      else if (edgeFresh[ek]) edges[i].classList.add('build-new');
    }
    var rectShown = {};
    for (i = 0; i < frame.rects.length; i++) rectShown[String(frame.rects[i])] = true;
    var rects = stage.querySelectorAll('.rect');
    for (i = 0; i < rects.length; i++) {
      if (!rectShown[rects[i].getAttribute('data-rect')]) rects[i].classList.add('flow-hidden');
    }
  }

  function setPlayIcon(playing, noun) {
    flowPlayIcon.hidden = playing;
    flowPauseIcon.hidden = !playing;
    flowPlay.setAttribute('aria-label', (playing ? 'Pause ' : 'Play ') + noun);
    flowPlay.title = playing ? 'Pause' : 'Play';
  }

  function renderFlow() {
    if (!flowBar) return;
    var frames = currentFlowFrames();
    var stage = stageFor(current);
    clearFlowClasses(stage);
    if (!frames.length) {
      flowBar.hidden = true;
      return;
    }
    flowBar.hidden = false;
    // A static view builds up from its animation steps; say so, so it does
    // not pass for a dynamic view's flow.
    var isBuild = frames[0].kind === 'build';
    var noun = isBuild ? 'build-up' : 'flow';
    flowMode.hidden = !isBuild;
    flowBar.setAttribute('aria-label', isBuild ? 'Build-up playback' : 'Flow playback');
    flowTrack.setAttribute('aria-label', isBuild ? 'Build-up steps' : 'Flow steps');
    flowReset.setAttribute('aria-label', 'Exit ' + noun + ' playback');
    if (!flow.active) {
      flowBadge.textContent = '';
      flowParallel.hidden = true;
      flowCounter.textContent = frames.length + (frames.length === 1 ? ' step' : ' steps');
      flowCaption.textContent = '';
      var hint = document.createElement('li');
      hint.className = 'flow-caption-muted';
      hint.textContent = frames[0].kind === 'build'
        ? 'Build the diagram up step by step, or press Play.'
        : 'Step through the interactions, or press Play.';
      flowCaption.appendChild(hint);
      flowTrack.hidden = true;
      flowPrev.disabled = true;
      flowNext.disabled = false;
      setPlayIcon(false, noun);
      flowPlay.disabled = frames.length === 0;
      flowReset.disabled = true;
      return;
    }
    var idx = Math.max(0, Math.min(flow.index, frames.length - 1));
    flow.index = idx;
    var frame = frames[idx];
    flowBadge.textContent = 'Step ' + frame.order;
    var steps = frame.steps || [];
    if (steps.length > 1) {
      flowParallel.textContent = frame.steps.length + ' at once';
      flowParallel.hidden = false;
    } else {
      flowParallel.hidden = true;
    }
    flowCounter.textContent = ' of ' + frames.length;
    flowCaption.textContent = '';
    if (frame.kind === 'build') {
      var buildItem = document.createElement('li');
      var buildDesc = document.createElement('span');
      buildDesc.className = 'flow-desc';
      buildDesc.textContent = frame.caption;
      buildItem.appendChild(buildDesc);
      flowCaption.appendChild(buildItem);
    }
    for (var s = 0; s < steps.length; s++) {
      var st = frame.steps[s];
      var item = document.createElement('li');
      if (frame.steps.length > 1) {
        var laneEl = document.createElement('span');
        laneEl.className = 'flow-lane';
        laneEl.textContent = String.fromCharCode(97 + (s % 26));
        item.appendChild(laneEl);
      }
      var body = document.createElement('div');
      var route = (st.response ? '\\u21a9 ' : '') + st.fromName + ' \\u2192 ' + st.toName;
      var descEl = document.createElement('span');
      descEl.className = 'flow-desc';
      descEl.textContent = st.description || route;
      body.appendChild(descEl);
      if (st.description) {
        var routeEl = document.createElement('span');
        routeEl.className = 'flow-route';
        routeEl.textContent = route;
        body.appendChild(routeEl);
      }
      item.appendChild(body);
      flowCaption.appendChild(item);
    }
    flowTrack.hidden = false;
    flowTrack.style.gridTemplateColumns = 'repeat(' + frames.length + ', minmax(0, 1fr))';
    flowTrack.textContent = '';
    for (var t = 0; t < frames.length; t++) {
      var seg = document.createElement('button');
      seg.type = 'button';
      seg.className = 'flow-seg' + (t === idx ? ' current' : t < idx ? ' visited' : '');
      seg.setAttribute('data-frame', String(t));
      seg.setAttribute('aria-label', 'Go to step ' + frames[t].order);
      if (t === idx) seg.setAttribute('aria-current', 'step');
      seg.appendChild(document.createElement('span'));
      flowTrack.appendChild(seg);
    }
    flowPrev.disabled = idx === 0;
    flowNext.disabled = idx >= frames.length - 1;
    setPlayIcon(flow.playing, noun);
    flowPlay.disabled = frames.length <= 1;
    flowReset.disabled = false;

    if (!stage) return;
    if (frame.kind === 'build') {
      renderBuild(stage, frame);
      return;
    }
    var activeNodes = {};
    var visitedNodes = {};
    var activeEdges = {};
    var visitedEdges = {};
    for (var a = 0; a < frame.steps.length; a++) {
      activeNodes[frame.steps[a].fromId] = true;
      activeNodes[frame.steps[a].toId] = true;
      activeEdges[String(frame.steps[a].edgeIndex)] = true;
    }
    for (var prev = 0; prev < idx; prev++) {
      var pSteps = frames[prev].steps;
      for (var ps = 0; ps < pSteps.length; ps++) {
        if (!activeNodes[pSteps[ps].fromId]) visitedNodes[pSteps[ps].fromId] = true;
        if (!activeNodes[pSteps[ps].toId]) visitedNodes[pSteps[ps].toId] = true;
        var ek = String(pSteps[ps].edgeIndex);
        if (!activeEdges[ek]) visitedEdges[ek] = true;
      }
    }
    var nodes = stage.querySelectorAll('.node');
    for (var n = 0; n < nodes.length; n++) {
      var nid = nodes[n].getAttribute('data-id');
      if (activeNodes[nid]) nodes[n].classList.add('flow-active');
      else if (visitedNodes[nid]) nodes[n].classList.add('flow-visited');
      else nodes[n].classList.add('flow-dim');
    }
    var edges = stage.querySelectorAll('.edge');
    for (var e = 0; e < edges.length; e++) {
      var eid = edges[e].getAttribute('data-edge');
      var ln = edges[e].querySelector('.e-line');
      if (activeEdges[eid]) {
        edges[e].classList.add('flow-active');
        if (ln) ln.setAttribute('marker-end', 'url(#c4-arrow-accent)');
      } else if (visitedEdges[eid]) {
        edges[e].classList.add('flow-visited');
      } else {
        edges[e].classList.add('flow-dim');
      }
    }
  }

  function clearSelection() {
    var selected = document.querySelectorAll('.node.selected, .edge.selected');
    for (var i = 0; i < selected.length; i++) selected[i].classList.remove('selected');
    details.hidden = true;
    details.textContent = '';
  }

  function appendPerspectives(perspectives) {
    if (!perspectives || !perspectives.length) return;
    var activeLens = lens ? (lens.value || '').toLowerCase() : '';
    var pHead = document.createElement('div');
    pHead.className = 'persp-head';
    pHead.textContent = 'Perspectives';
    details.appendChild(pHead);
    var pList = document.createElement('ul');
    pList.className = 'persp-list';
    for (var p = 0; p < perspectives.length; p++) {
      var item = perspectives[p];
      var li = document.createElement('li');
      li.className = 'persp-item' + (activeLens && item.name.toLowerCase() === activeLens ? ' active' : '');
      var nm = document.createElement('span');
      nm.className = 'persp-name';
      nm.textContent = item.name;
      li.appendChild(nm);
      if (item.value) {
        var val = document.createElement('span');
        val.className = 'persp-val';
        val.textContent = item.value;
        li.appendChild(val);
      }
      if (item.description) {
        var pd = document.createElement('div');
        pd.className = 'persp-desc';
        pd.textContent = item.description;
        li.appendChild(pd);
      }
      pList.appendChild(li);
    }
    details.appendChild(pList);
  }

  function row(list, label, value) {
    if (!value) return;
    var dt = document.createElement('dt');
    dt.textContent = label;
    var dd = document.createElement('dd');
    dd.textContent = value;
    list.appendChild(dt);
    list.appendChild(dd);
  }

  function select(node) {
    var id = node.getAttribute('data-id');
    var element = (data.elements || {})[id];
    if (!element) return;
    clearSelection();
    node.classList.add('selected');

    var kind = document.createElement('div');
    kind.className = 'kind';
    kind.textContent = element.type;
    var title = document.createElement('h2');
    title.textContent = element.name;
    details.appendChild(kind);
    details.appendChild(title);
    if (element.description) {
      var desc = document.createElement('p');
      desc.textContent = element.description;
      details.appendChild(desc);
    }
    var list = document.createElement('dl');
    row(list, 'Technology', element.technology);
    row(list, 'Owner', element.owner);
    row(list, 'Status', element.status);
    row(list, 'Tags', element.tags ? element.tags.join(', ') : '');
    if (list.childNodes.length) details.appendChild(list);
    appendPerspectives(element.perspectives);
    if (element.url) {
      var link = document.createElement('a');
      link.href = element.url;
      link.target = '_blank';
      link.rel = 'noreferrer noopener';
      link.textContent = 'Open link';
      details.appendChild(link);
    }
    if (element.drillTo && element.drillTo !== current) {
      var drill = document.createElement('button');
      drill.type = 'button';
      drill.textContent = 'Zoom in';
      drill.addEventListener('click', function () { show(element.drillTo, true); });
      details.appendChild(drill);
    }
    details.hidden = false;
  }

  function selectEdge(edgeEl) {
    var id = edgeEl.getAttribute('data-rel-id');
    var rel = (data.relationships || {})[id];
    if (!rel) return;
    clearSelection();
    edgeEl.classList.add('selected');

    var kind = document.createElement('div');
    kind.className = 'kind';
    kind.textContent = 'Relationship';
    var title = document.createElement('h2');
    title.textContent = rel.source + ' \u2192 ' + rel.destination;
    details.appendChild(kind);
    details.appendChild(title);
    if (rel.description) {
      var desc = document.createElement('p');
      desc.textContent = rel.description;
      details.appendChild(desc);
    }
    var list = document.createElement('dl');
    row(list, 'Technology', rel.technology);
    row(list, 'Status', rel.status);
    row(list, 'Tags', rel.tags ? rel.tags.join(', ') : '');
    if (list.childNodes.length) details.appendChild(list);
    appendPerspectives(rel.perspectives);
    if (rel.url) {
      var link = document.createElement('a');
      link.href = rel.url;
      link.target = '_blank';
      link.rel = 'noreferrer noopener';
      link.textContent = 'Open link';
      details.appendChild(link);
    }
    details.hidden = false;
  }

  function hasPerspective(item, nameLower) {
    var list = item.perspectives || [];
    for (var i = 0; i < list.length; i++) {
      if ((list[i].name || '').toLowerCase() === nameLower) return true;
    }
    return false;
  }

  function applyFilter() {
    var query = (search.value || '').trim().toLowerCase();
    var activeLens = lens ? (lens.value || '').trim().toLowerCase() : '';
    var activeStatus = statusFilter ? (statusFilter.value || '').trim() : '';
    var filtering = query !== '' || activeLens !== '' || activeStatus !== '';
    var stage = stageFor(current);
    if (!stage) return;
    var nodes = stage.querySelectorAll('.node');
    for (var i = 0; i < nodes.length; i++) {
      var element = (data.elements || {})[nodes[i].getAttribute('data-id')] || {};
      var perspText = (element.perspectives || []).map(function (p) { return (p.name || '') + ' ' + (p.description || '') + ' ' + (p.value || ''); }).join(' ');
      var haystack = (element.name + ' ' + (element.description || '') + ' ' + (element.technology || '') + ' ' + (element.status || '') + ' ' + ((element.tags || []).join(' ')) + ' ' + perspText).toLowerCase();
      var queryOk = query === '' || haystack.indexOf(query) !== -1;
      var lensOk = activeLens === '' || hasPerspective(element, activeLens);
      var statusOk = activeStatus === '' || element.status === activeStatus;
      var hit = filtering && queryOk && lensOk && statusOk;
      nodes[i].classList.toggle('dim', filtering && !hit);
      nodes[i].classList.toggle('hit', hit);
    }
    var edges = stage.querySelectorAll('.edge');
    for (var e = 0; e < edges.length; e++) {
      var rel = (data.relationships || {})[edges[e].getAttribute('data-rel-id')] || {};
      var rPerspText = (rel.perspectives || []).map(function (p) { return (p.name || '') + ' ' + (p.description || '') + ' ' + (p.value || ''); }).join(' ');
      var rHaystack = ((rel.source || '') + ' ' + (rel.destination || '') + ' ' + (rel.description || '') + ' ' + (rel.technology || '') + ' ' + (rel.status || '') + ' ' + ((rel.tags || []).join(' ')) + ' ' + rPerspText).toLowerCase();
      var rQueryOk = query === '' || rHaystack.indexOf(query) !== -1;
      var rLensOk = activeLens === '' || hasPerspective(rel, activeLens);
      var rStatusOk = activeStatus === '' || rel.status === activeStatus;
      var rHit = filtering && rQueryOk && rLensOk && rStatusOk;
      edges[e].classList.toggle('dim', filtering && !rHit);
      edges[e].classList.toggle('hit', rHit);
    }
  }

  function bindStage(stage) {
    var key = stage.getAttribute('data-view');
    var svg = stage.querySelector('svg');
    var dragging = false;
    var origin = null;

    svg.addEventListener('pointerdown', function (event) {
      if (event.target.closest && event.target.closest('.node, .edge')) return;
      dragging = true;
      origin = { x: event.clientX, y: event.clientY, state: { x: pan[key].x, y: pan[key].y } };
      svg.classList.add('grabbing');
      if (svg.setPointerCapture) svg.setPointerCapture(event.pointerId);
    });
    svg.addEventListener('pointermove', function (event) {
      if (!dragging || !origin) return;
      pan[key].x = origin.state.x + (event.clientX - origin.x);
      pan[key].y = origin.state.y + (event.clientY - origin.y);
      applyTransform(key);
    });
    function endDrag() { dragging = false; svg.classList.remove('grabbing'); }
    svg.addEventListener('pointerup', endDrag);
    svg.addEventListener('pointercancel', endDrag);
    svg.addEventListener('pointerleave', endDrag);

    svg.addEventListener('wheel', function (event) {
      event.preventDefault();
      var state = pan[key];
      var factor = event.deltaY < 0 ? 1.12 : 1 / 1.12;
      var next = Math.min(4, Math.max(0.2, state.k * factor));
      var rect = svg.getBoundingClientRect();
      var px = event.clientX - rect.left;
      var py = event.clientY - rect.top;
      state.x = px - (px - state.x) * (next / state.k);
      state.y = py - (py - state.y) * (next / state.k);
      state.k = next;
      applyTransform(key);
    }, { passive: false });

    stage.addEventListener('click', function (event) {
      var node = event.target.closest ? event.target.closest('.node') : null;
      if (node) { select(node); return; }
      var edge = event.target.closest ? event.target.closest('.edge') : null;
      if (edge) selectEdge(edge);
      else clearSelection();
    });
    stage.addEventListener('dblclick', function (event) {
      var node = event.target.closest ? event.target.closest('.node') : null;
      if (node && node.getAttribute('data-drill')) show(node.getAttribute('data-drill'), true);
    });
    stage.addEventListener('keydown', function (event) {
      var node = event.target.closest ? event.target.closest('.node') : null;
      if (node && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); select(node); return; }
      var edge = event.target.closest ? event.target.closest('.edge') : null;
      if (edge && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); selectEdge(edge); }
    });
  }

  for (var s = 0; s < stages.length; s++) {
    pan[stages[s].getAttribute('data-view')] = { x: 0, y: 0, k: 1 };
    bindStage(stages[s]);
  }
  for (var t = 0; t < tabs.length; t++) {
    (function (tab) {
      tab.addEventListener('click', function () { history = []; show(tab.getAttribute('data-view'), false); });
    })(tabs[t]);
  }

  backBtn.addEventListener('click', function () {
    var previous = history.pop();
    if (previous) show(previous, false);
    backBtn.hidden = history.length === 0;
  });
  document.getElementById('fit').addEventListener('click', function () {
    pan[current] = { x: 0, y: 0, k: 1 };
    applyTransform(current);
  });
  search.addEventListener('input', applyFilter);
  if (lens) lens.addEventListener('change', applyFilter);
  if (statusFilter) statusFilter.addEventListener('change', applyFilter);
  if (flowBar) {
    flowPrev.addEventListener('click', function () {
      if (!flow.active || flow.index <= 0) return;
      stopFlowTimer();
      flow.playing = false;
      flow.index -= 1;
      renderFlow();
    });
    flowNext.addEventListener('click', function () {
      var frames = currentFlowFrames();
      if (!frames.length) return;
      stopFlowTimer();
      flow.playing = false;
      if (!flow.active) { flow.active = true; flow.index = 0; }
      else if (flow.index < frames.length - 1) flow.index += 1;
      renderFlow();
    });
    flowPlay.addEventListener('click', function () {
      var frames = currentFlowFrames();
      if (!frames.length) return;
      if (!flow.active) {
        flow.active = true;
        flow.index = 0;
        flow.playing = frames.length > 1;
      } else if (flow.playing) {
        flow.playing = false;
        stopFlowTimer();
      } else {
        if (flow.index >= frames.length - 1) flow.index = 0;
        flow.playing = frames.length > 1;
      }
      renderFlow();
      if (flow.playing) scheduleFlowTick();
    });
    flowTrack.addEventListener('click', function (event) {
      var seg = event.target && event.target.closest ? event.target.closest('[data-frame]') : null;
      if (!seg) return;
      stopFlowTimer();
      flow.playing = false;
      flow.active = true;
      flow.index = Number(seg.getAttribute('data-frame')) || 0;
      renderFlow();
    });
    flowReset.addEventListener('click', function () {
      stopFlowTimer();
      flow.active = false;
      flow.playing = false;
      flow.index = 0;
      renderFlow();
    });
  }
  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape') {
      if (flow.active) {
        stopFlowTimer();
        flow.active = false;
        flow.playing = false;
        flow.index = 0;
        renderFlow();
        return;
      }
      if (search.value || (lens && lens.value) || (statusFilter && statusFilter.value)) {
        search.value = '';
        if (lens) lens.value = '';
        if (statusFilter) statusFilter.value = '';
        applyFilter();
      }
      else clearSelection();
      return;
    }
    if (!flow.active) return;
    var tag = event.target && event.target.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
    if (event.key === 'ArrowRight') {
      var frames = currentFlowFrames();
      if (flow.index < frames.length - 1) {
        event.preventDefault();
        stopFlowTimer();
        flow.playing = false;
        flow.index += 1;
        renderFlow();
      }
    } else if (event.key === 'ArrowLeft') {
      if (flow.index > 0) {
        event.preventDefault();
        stopFlowTimer();
        flow.playing = false;
        flow.index -= 1;
        renderFlow();
      }
    }
  });

  if (stages.length) show(stages[0].getAttribute('data-view'), false);
})();
`.trim()
