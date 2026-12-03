import type { View, Workspace } from '@/types/model'
import { buildElementMap } from '@/store/workspace-selectors'
import { wildcardImpliedRelationships } from '@/lib/dsl/wildcard'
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
  /** Drawn relationships with both ends shown by now. */
  relationshipIds: Set<string>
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

  // The elements the canvas draws as boxes, and their names.
  const names = new Map<string, string>()
  if (env) {
    for (const [id, spec] of buildDeploymentContentNodes(workspace.model, env)) {
      names.set(id, spec.element?.name ?? spec.infra?.name ?? id)
    }
  } else {
    for (const [id, el] of buildElementMap(workspace)) names.set(id, el.name)
  }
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
  const relationships = drawnRelationships(workspace, view)

  const frames: BuildUpFrame[] = []
  const shownContent = new Set<string>()
  let shownBefore = new Set<string>()
  stepsToPlay.forEach((ids, index) => {
    for (const id of ids) shownContent.add(id)
    const visibleIds = new Set(shownContent)
    if (env) {
      for (const spec of buildDeploymentBoundarySpecs(env, shownContent)) visibleIds.add(spec.id)
    }
    const relationshipIds = new Set(
      relationships
        .filter(r => visibleIds.has(r.sourceId) && visibleIds.has(r.destinationId))
        .map(r => r.id),
    )
    const addedNames = ids.map(id => names.get(id) ?? id)
    frames.push({
      kind: 'build',
      index,
      order: String(index + 1),
      visibleIds,
      addedIds: [...visibleIds].filter(id => !shownBefore.has(id)),
      addedNames,
      relationshipIds,
      implicit: index >= steps.length,
      caption: captionFor(addedNames),
    })
    shownBefore = visibleIds
  })
  return frames
}
