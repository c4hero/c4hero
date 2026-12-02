import type { StateCreator } from 'zustand'
import type { WorkspaceState } from '../workspace-types'
import type { Relationship, View, Workspace } from '@/types/model'
import { nanoid, pushUndoSnapshot } from '../internals'
import {
  allViewsOf, elementExists, findViewHelper, restoreViewElement, showWildcardArrivals, excludePair, viewExcludesPair,
} from '../workspace-helpers'

/** Recompute view element membership as the exact projection of step endpoints
 *  (steps are all that serializes for a dynamic view). */
function syncDynamicViewElements(ws: Workspace, view: View): void {
  const endpoints = new Set<string>()
  for (const step of view.relationships) {
    const rel = ws.model.relationships.find(r => r.id === step.id)
    const sourceId = step.sourceId ?? rel?.sourceId
    const destId = step.destinationId ?? rel?.destinationId
    if (sourceId) endpoints.add(sourceId)
    if (destId) endpoints.add(destId)
  }
  view.elements = view.elements.filter(e => endpoints.has(e.id))
}

/** True when every step carries a positive integer order in non-decreasing
 *  sequence (e.g. `1, 2, 2, 3`). Multi-step parallel branches parsed from DSL
 *  like `1, 2, 3, 2, 3` have a step-down and return false. */
function isMonotonicNumericSequence(view: View): boolean {
  let prev = 0
  for (const step of view.relationships) {
    const n = Number(step.order)
    if (!Number.isInteger(n) || n < 1 || n < prev) return false
    prev = n
  }
  return true
}

/** Assign compact 1-based orders from per-index parallel links (`parallelWithPrev[i]`
 *  means step `i` shares its predecessor's sequence number). Guaranteed to
 *  produce a sequence that `parallelTreeFor` serializes faithfully into
 *  Structurizr `{ ... }` blocks. */
function renumberFromParallelLinks(view: View, parallelWithPrev: boolean[]): void {
  let current = 0
  view.relationships.forEach((step, i) => {
    if (i === 0 || !parallelWithPrev[i]) current += 1
    step.order = String(current)
  })
}

/** Capture which adjacent pairs share the same sequence number. */
function parallelLinksOf(view: View): boolean[] {
  return view.relationships.map(
    (step, i) => i > 0 && step.order !== undefined && step.order === view.relationships[i - 1].order,
  )
}

export type DynamicStepSlice = Pick<WorkspaceState,
  | 'addDynamicStep' | 'updateDynamicStepDescription'
  | 'moveDynamicStep' | 'toggleDynamicStepParallel' | 'ungroupDynamicStepGroup' | 'deleteDynamicStep'
>

export const createDynamicStepSlice: StateCreator<
  WorkspaceState,
  [['zustand/immer', never]],
  [],
  DynamicStepSlice
> = (set) => ({
  addDynamicStep: (viewKey, sourceId, destinationId, description, options) => set((s) => {
    if (!s.workspace) return
    const ws = s.workspace
    const view = findViewHelper(ws, viewKey)
    if (!view || view.type !== 'dynamic') return
    if (sourceId === destinationId) return
    if (!elementExists(ws, sourceId) || !elementExists(ws, destinationId)) return

    pushUndoSnapshot(s)

    // Resolve the backing relationship the way the DSL parser does, minus
    // the hierarchy-implied tiers (the picker offers concrete elements):
    // exact forward, then exact reverse (a response step travelling back
    // over an existing relationship), else create the relationship.
    let rel = ws.model.relationships.find(
      r => r.sourceId === sourceId && r.destinationId === destinationId,
    )
    let response = false
    if (!rel) {
      const reverse = ws.model.relationships.find(
        r => r.sourceId === destinationId && r.destinationId === sourceId,
      )
      if (reverse) {
        rel = reverse
        response = true
      }
    }
    if (!rel) {
      const created: Relationship = {
        id: nanoid(8),
        sourceId,
        destinationId,
        description,
        tags: ['Relationship'],
        properties: {},
      }
      ws.model.relationships.push(created)
      rel = created
      // Non-dynamic views that show both endpoints pick up the new
      // relationship, same as addRelationship. Dynamic views stay authored;
      // deployment views derive their edges from the topology.
      for (const v of allViewsOf(ws)) {
        if (v.type === 'dynamic' || v.type === 'deployment') continue
        // A view that hides the pair, by an `exclude` line or on the canvas,
        // keeps it hidden, as addRelationship does (#230).
        if (viewExcludesPair(ws, v, sourceId, destinationId)) {
          excludePair(ws, v, sourceId, destinationId)
          continue
        }
        const ids = new Set(v.elements.map(e => e.id))
        if (ids.has(sourceId) && ids.has(destinationId) && !v.relationships.some(r => r.id === rel!.id)) {
          v.relationships.push({ id: rel.id })
        }
      }
      // An `include *` view also shows what the relationship makes
      // eligible, as Structurizr will (#230).
      showWildcardArrivals(ws)
    }

    const prev = view.relationships[view.relationships.length - 1]
    const prevOrderNum = prev ? Number(prev.order) : 0
    const hasValidPrevOrder = Number.isInteger(prevOrderNum) && prevOrderNum >= 1
    let nextOrder: string
    if (options?.parallel && prev) {
      nextOrder = prev.order ?? String(view.relationships.length)
    } else if (hasValidPrevOrder) {
      nextOrder = String(prevOrderNum + 1)
    } else {
      nextOrder = String(view.relationships.length + 1)
    }

    // A new branch of an existing parallel step goes right after that step's
    // last branch and shares its order; anything else appends.
    let insertAt = view.relationships.length
    const branchOf = options?.parallelWithIndex
    if (branchOf !== undefined && branchOf >= 0 && branchOf < view.relationships.length) {
      const groupOrder = view.relationships[branchOf].order
      let last = branchOf
      while (
        groupOrder !== undefined &&
        last + 1 < view.relationships.length &&
        view.relationships[last + 1].order === groupOrder
      ) last += 1
      insertAt = last + 1
      nextOrder = groupOrder ?? String(branchOf + 1)
    }

    view.relationships.splice(insertAt, 0, {
      id: rel.id,
      sourceId,
      destinationId,
      response: response ? true : undefined,
      order: nextOrder,
      // A description matching the relationship's own is not an override.
      description: description && description !== rel.description ? description : undefined,
    })
    for (const id of [sourceId, destinationId]) {
      if (!view.elements.some(e => e.id === id)) view.elements.push(restoreViewElement(ws, viewKey, id))
    }
    if (isMonotonicNumericSequence(view)) {
      renumberFromParallelLinks(view, parallelLinksOf(view))
    }
    syncDynamicViewElements(ws, view)
    s.layoutVersion += 1
  }),

  updateDynamicStepDescription: (viewKey, stepIndex, description) => set((s) => {
    if (!s.workspace) return
    const view = findViewHelper(s.workspace, viewKey)
    if (!view || view.type !== 'dynamic') return
    const step = view.relationships[stepIndex]
    if (!step) return
    const rel = s.workspace.model.relationships.find(r => r.id === step.id)
    const trimmed = description.trim()
    // Clearing the override falls back to the relationship's description.
    const next = trimmed && trimmed !== rel?.description ? trimmed : undefined
    if (step.description === next) return
    pushUndoSnapshot(s)
    step.description = next
  }),

  moveDynamicStep: (viewKey, stepIndex, direction) => set((s) => {
    if (!s.workspace) return
    const view = findViewHelper(s.workspace, viewKey)
    if (!view || view.type !== 'dynamic') return
    const target = direction === 'up' ? stepIndex - 1 : stepIndex + 1
    if (stepIndex < 0 || stepIndex >= view.relationships.length) return
    if (target < 0 || target >= view.relationships.length) return
    pushUndoSnapshot(s)
    const links = parallelLinksOf(view)
    const steps = view.relationships
    ;[steps[stepIndex], steps[target]] = [steps[target], steps[stepIndex]]
    renumberFromParallelLinks(view, links)
    syncDynamicViewElements(s.workspace, view)
  }),

  toggleDynamicStepParallel: (viewKey, stepIndex) => set((s) => {
    if (!s.workspace) return
    const view = findViewHelper(s.workspace, viewKey)
    if (!view || view.type !== 'dynamic') return
    if (stepIndex <= 0 || stepIndex >= view.relationships.length) return
    pushUndoSnapshot(s)
    const links = parallelLinksOf(view)
    links[stepIndex] = !links[stepIndex]
    renumberFromParallelLinks(view, links)
  }),

  ungroupDynamicStepGroup: (viewKey, stepIndex) => set((s) => {
    if (!s.workspace) return
    const view = findViewHelper(s.workspace, viewKey)
    if (!view || view.type !== 'dynamic') return
    if (stepIndex < 0 || stepIndex >= view.relationships.length) return
    const links = parallelLinksOf(view)
    let first = stepIndex
    while (first > 0 && links[first]) first -= 1
    let last = stepIndex
    while (last + 1 < links.length && links[last + 1]) last += 1
    if (first === last) return
    pushUndoSnapshot(s)
    for (let i = first + 1; i <= last; i++) links[i] = false
    renumberFromParallelLinks(view, links)
  }),

  deleteDynamicStep: (viewKey, stepIndex) => set((s) => {
    if (!s.workspace) return
    const view = findViewHelper(s.workspace, viewKey)
    if (!view || view.type !== 'dynamic') return
    if (stepIndex < 0 || stepIndex >= view.relationships.length) return
    pushUndoSnapshot(s)
    view.relationships.splice(stepIndex, 1)
    renumberFromParallelLinks(view, parallelLinksOf(view))
    syncDynamicViewElements(s.workspace, view)
    s.layoutVersion += 1
  }),
})
