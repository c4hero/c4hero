import type { ElementStyle, ModelElement, View, Workspace } from '@/types/model'
import { buildElementMap, getFocalScopeId } from '@/store/workspace-selectors'
import { wildcardImpliedRelationships } from '@/lib/dsl/wildcard'
import { buildStyleIndex, getElementStyle } from '@/lib/elementStyles'
import {
  buildDeploymentBoundarySpecs,
  buildDeploymentContentNodes,
  deploymentEnvironmentOf,
  deploymentViewRelationships,
} from '@/lib/deployment'

/** One step of a static view's Structurizr `animation`: the diagram as it
 *  stands after that step. Steps add up, so every frame holds what the
 *  earlier ones showed too (TEA-412). */
export interface BuildUpFrame {
  kind: 'build'
  /** 0-based playback frame index. */
  index: number
  /** 1-based step number shown in the bar. */
  order: string
  /** Every element drawn at this step: the ones the steps so far name, plus
   *  the deployment nodes that hold them (as Structurizr's export lists). */
  visibleIds: Set<string>
  /** Elements this step adds, the ones the bar names and the canvas marks. */
  addedIds: string[]
  addedNames: string[]
  /** The last frame that shows the elements no step names. */
  implicit: boolean
  /** "Adds API Application, Database". */
  caption: string
}

interface DrawnRelationship {
  id: string
  sourceId: string
  destinationId: string
}

/** The relationships a static or deployment view draws, with their ends. */
function drawnRelationships(workspace: Workspace, view: View): DrawnRelationship[] {
  if (view.type === 'deployment') {
    return deploymentViewRelationships(workspace.model, view)
      .map(r => ({ id: r.id, sourceId: r.sourceId, destinationId: r.destinationId }))
  }
  const inView = new Set(view.elements.map(e => e.id))
  const relById = new Map(workspace.model.relationships.map(r => [r.id, r]))
  const out: DrawnRelationship[] = []
  for (const viewRel of view.relationships) {
    const rel = relById.get(viewRel.id)
    if (!rel || !inView.has(rel.sourceId) || !inView.has(rel.destinationId)) continue
    out.push({ id: rel.id, sourceId: rel.sourceId, destinationId: rel.destinationId })
  }
  for (const implied of wildcardImpliedRelationships(workspace.model, view)) {
    out.push({ id: implied.id, sourceId: implied.sourceId, destinationId: implied.destinationId })
  }
  return out
}

const CAPTION_NAMES = 5

function captionFor(names: string[]): string {
  if (names.length === 0) return 'Adds nothing new'
  if (names.length <= CAPTION_NAMES) return `Adds ${names.join(', ')}`
  const shown = names.slice(0, CAPTION_NAMES - 1)
  return `Adds ${shown.join(', ')} and ${names.length - shown.length} more`
}

/** The elements a static or deployment view draws as boxes, by id, with
 *  their names: model elements, or on a deployment view its instances and
 *  infrastructure nodes. */
export function buildUpElementNames(workspace: Workspace, view: View): Map<string, string> {
  const names = new Map<string, string>()
  const env = view.type === 'deployment' ? deploymentEnvironmentOf(workspace.model, view) : undefined
  if (env) {
    for (const [id, spec] of buildDeploymentContentNodes(workspace.model, env)) {
      names.set(id, spec.element?.name ?? spec.infra?.name ?? id)
    }
  } else if (view.type !== 'deployment') {
    for (const [id, el] of buildElementMap(workspace)) names.set(id, el.name)
  }
  return names
}

/** Build-up frames for a static or deployment view's `animation` steps.
 *
 *  Matches Structurizr: each step shows the elements it names on top of the
 *  earlier steps', and a relationship appears once both its ends are shown.
 *  On a deployment view a deployment node appears with the first element it
 *  holds. Structurizr's viewer plays only views with two or more steps; it
 *  hides elements no step names until playback ends, so they arrive here in
 *  one last frame, which is the full diagram. Returns [] when there is
 *  nothing to play. */
export function buildBuildUpFrames(workspace: Workspace | null | undefined, view: View | undefined): BuildUpFrame[] {
  if (!workspace || !view || view.type === 'dynamic' || !view.animation) return []

  const isDeployment = view.type === 'deployment'
  const env = isDeployment ? deploymentEnvironmentOf(workspace.model, view) : undefined
  if (isDeployment && !env) return []

  const names = buildUpElementNames(workspace, view)
  const content = view.elements.map(e => e.id).filter(id => names.has(id))
  const contentSet = new Set(content)

  // Steps as the view shows them: unknown or repeated ids dropped, and a step
  // left empty dropped with them.
  const seen = new Set<string>()
  const steps: string[][] = []
  for (const step of view.animation) {
    // `animation { a a }` parses as written; show an element once per step.
    const ids = step.filter(id => {
      if (!contentSet.has(id) || seen.has(id)) return false
      seen.add(id)
      return true
    })
    if (ids.length > 0) steps.push(ids)
  }
  if (steps.length < 2) return []

  const unnamed = content.filter(id => !seen.has(id))
  const stepsToPlay = unnamed.length > 0 ? [...steps, unnamed] : steps

  const frames: BuildUpFrame[] = []
  const shownContent = new Set<string>()
  let shownBefore = new Set<string>()
  stepsToPlay.forEach((ids, index) => {
    for (const id of ids) shownContent.add(id)
    const visibleIds = new Set(shownContent)
    if (env) {
      for (const spec of buildDeploymentBoundarySpecs(env, shownContent)) visibleIds.add(spec.id)
    }
    const addedNames = ids.map(id => names.get(id) ?? id)
    frames.push({
      kind: 'build',
      index,
      order: String(index + 1),
      visibleIds,
      addedIds: [...visibleIds].filter(id => !shownBefore.has(id)),
      addedNames,
      implicit: index >= steps.length,
      caption: captionFor(addedNames),
    })
    shownBefore = visibleIds
  })
  return frames
}

function drawnAt(frame: BuildUpFrame, r: DrawnRelationship): boolean {
  return frame.visibleIds.has(r.sourceId) && frame.visibleIds.has(r.destinationId)
}

/** The relationships a build-up frame draws: the view's, once both ends are
 *  shown. Worked out on demand rather than per frame, because the canvas
 *  hides an arrow with a hidden end by itself. */
export function buildUpRelationshipIds(workspace: Workspace, view: View, frame: BuildUpFrame): Set<string> {
  return new Set(drawnRelationships(workspace, view).filter(r => drawnAt(frame, r)).map(r => r.id))
}

/** True when the view draws this relationship but the frame does not yet,
 *  because one of its ends is still hidden. */
export function buildUpHidesRelationship(workspace: Workspace, view: View, frame: BuildUpFrame, id: string): boolean {
  const relationship = drawnRelationships(workspace, view).find(r => r.id === id)
  return relationship !== undefined && !drawnAt(frame, relationship)
}

const STORE_TAGS = new Set(['Database', 'Queue'])
const STORE_SHAPES = new Set(['Cylinder', 'Pipe'])

function isDataStore(element: ModelElement, styles: Map<string, ElementStyle>): boolean {
  if (element.tags.some(tag => STORE_TAGS.has(tag))) return true
  const shape = getElementStyle(element, styles)?.shape
  return shape !== undefined && STORE_SHAPES.has(shape)
}

/** The elements a view is about: the system on a context view, the system's
 *  containers on a container view, the container's components on a component
 *  view. Other views have no single subject. */
function subjectIds(workspace: Workspace, view: View): Set<string> | undefined {
  const scope = getFocalScopeId(view)
  if (!scope) return undefined
  if (view.type === 'systemContext') return new Set([scope])
  for (const system of workspace.model.softwareSystems) {
    if (view.type === 'container' && system.id === scope) return new Set(system.containers.map(c => c.id))
    for (const container of system.containers) {
      if (view.type === 'component' && container.id === scope) return new Set(container.components.map(c => c.id))
    }
  }
  return new Set()
}

/** Starter `animation` steps for a static or deployment view that has none:
 *  people first, then what the view is about, then its data stores and
 *  queues, then everything else (external systems, other systems'
 *  containers, infrastructure). Empty tiers are skipped; when that leaves one
 *  tier, each element gets a step of its own. Returns [] when the view has
 *  fewer than two elements to build up. */
export function starterAnimationSteps(workspace: Workspace | null | undefined, view: View | undefined): string[][] {
  if (!workspace || !view || view.type === 'dynamic') return []

  const env = view.type === 'deployment' ? deploymentEnvironmentOf(workspace.model, view) : undefined
  if (view.type === 'deployment' && !env) return []
  // Infrastructure nodes map to undefined: they have no model element.
  const elements = new Map<string, ModelElement | undefined>()
  if (env) {
    for (const [id, spec] of buildDeploymentContentNodes(workspace.model, env)) elements.set(id, spec.element)
  } else {
    for (const [id, el] of buildElementMap(workspace)) elements.set(id, el)
  }
  const content = [...new Set(view.elements.map(e => e.id))].filter(id => elements.has(id))
  if (content.length < 2) return []

  const subject = subjectIds(workspace, view)
  const styles = buildStyleIndex(workspace.views.configuration.styles.elements)
  const tiers: string[][] = [[], [], [], []]
  for (const id of content) {
    const el = elements.get(id)
    let tier = 3
    if (el?.type === 'person') tier = 0
    else if (el) {
      const location = 'location' in el ? el.location : undefined
      const isSubject = subject ? subject.has(id) : location !== 'External'
      if (isSubject) tier = isDataStore(el, styles) ? 2 : 1
    }
    tiers[tier].push(id)
  }
  const steps = tiers.filter(tier => tier.length > 0)
  return steps.length >= 2 ? steps : content.map(id => [id])
}
