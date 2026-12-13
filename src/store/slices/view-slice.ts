import { zoomLayoutOwner, zoomElements } from '@/lib/zoom/editing'
import type { StateCreator } from 'zustand'
import { current, original } from 'immer'
import type { WorkspaceState } from '../workspace-types'
import type { View } from '@/types/model'
import { nanoid, pushUndoSnapshot } from '../internals'
import {
  findViewHelper, VIEW_ARRAY_KEYS, appendScopedView, restoreViewElement, materializeAutoViews, orphanedLayoutViewKeys,
  idsEnteringView, idsLeavingView, makeRoomInWildcardView, noteHiddenFromView, noteShownInView, syncRuleViews,
  dropCoveringExclusions, freezeRules,
} from '../workspace-helpers'
import { viewExpressionsExclude } from '@/lib/dsl/wildcard'
import { addIncludeRule, canHaveRules, dropRules, hasViewRules, isExpression } from '@/lib/dsl/viewRules'
import { getFirstViewKey, getFocalScopeId } from '../workspace-selectors'
import { getActiveCamera } from '@/lib/activeCamera'
import { isReadOnlySource } from '@/lib/includeWriteback'
import { announce } from '@/lib/announce'
import { starterAnimationSteps } from '@/lib/buildUpPlayback'
import { defaultViewTitle, uniqueViewTitle } from '../workspace-helpers'

/** View management: create / delete / rename / duplicate views, plus the
 *  per-view body actions (toggle element membership, layout direction,
 *  reset+relayout, drag-position updates, auto-layout sync) and the
 *  layoutVersion epoch. */
export type ViewSlice = Pick<WorkspaceState,
  | 'addView' | 'deleteView' | 'pruneOrphanedViewLayout' | 'renameView' | 'duplicateView'
  | 'addViewRule' | 'removeViewRule' | 'freezeViewRules'
  | 'toggleElementInView' | 'removeElementsFromView' | 'removeRelationshipFromView' | 'restoreRelationshipToView' | 'setLayoutDirection' | 'resetAndRelayout'
  | 'updateNodePosition' | 'updateNodePositions' | 'syncAutoLayoutPositions'
  | 'setElementsLocked' | 'unlockAllInView' | 'setViewLocked' | 'addStarterAnimation'
  | 'layoutVersion'
>

/** Drop the saved positions a full re-layout is meant to discard, leaving
 *  locked elements exactly where the user put them. Exported so tests can
 *  exercise the real implementation instead of a hand-copied stand-in. */
export function clearUnlockedPositions(view: View): void {
  for (const el of view.elements) {
    if (el.locked) continue
    el.x = undefined
    el.y = undefined
    el.pinned = undefined
  }
}

/**
 * Move elements in the active view: a finished drag (one card, a
 * multi-selection, a group or the scope boundary), an align, or a Zoom-mode
 * move. Returns whether anything actually moved, so the caller records an
 * undo step only then: a click, or a drag back to the start, records nothing.
 * A locked view freezes every node, and locked nodes are the backstop for
 * any path that moves them without a drag handle.
 */
export function moveElementsInActiveView(s: WorkspaceState, updates: { id: string; x: number; y: number }[]): boolean {
  if (!s.workspace || !s.activeViewKey || updates.length === 0) return false
  const view = findViewHelper(s.workspace, s.activeViewKey)
  if (!view || view.locked) return false
  const byId = new Map(updates.map((u) => [u.id, u]))
  let moved = false
  for (const el of view.elements) {
    const u = byId.get(el.id)
    if (!u || el.locked || (el.x === u.x && el.y === u.y)) continue
    el.x = u.x
    el.y = u.y
    el.pinned = true
    moved = true
  }
  return moved
}

export const createViewSlice: StateCreator<
  WorkspaceState,
  [['zustand/immer', never]],
  [],
  ViewSlice
> = (set) => ({
  layoutVersion: 0,

  addView: (type, scopeId, title, options) => {
    const key = nanoid(8)
    set((s) => {
      if (!s.workspace) return
      pushUndoSnapshot(s)
      // The new view is authored, so the generated set has to become authored
      // with it or the next parse of the serialized DSL would drop it.
      materializeAutoViews(s.workspace)
      appendScopedView(s.workspace, type, scopeId, title ?? defaultViewTitle(s.workspace, type, scopeId, options?.environment), key, options)
      s.activeViewKey = key
      s.selectedElementIds = []
      s.selectedRelationshipId = null
      s.selectedGroupId = null
    })
    return key
  },

  deleteView: (key) => set((s) => {
    if (!s.workspace) return
    const ws = s.workspace
    let found = false
    for (const arrKey of VIEW_ARRAY_KEYS) {
      const idx = (ws.views[arrKey] ?? []).findIndex(v => v.key === key)
      if (idx !== -1) {
        pushUndoSnapshot(s)
        ws.views[arrKey].splice(idx, 1)
        found = true
        break
      }
    }
    if (!found) return
    if (ws.savedLayout) delete ws.savedLayout[key]
    const switchingViews = s.activeViewKey === key
    if (switchingViews) {
      s.activeViewKey = getFirstViewKey(ws)
      s.selectedElementIds = []
      s.selectedRelationshipId = null
      s.selectedGroupId = null
    }
    s.viewHistory = s.viewHistory.filter(k => k !== key)
  }),

  pruneOrphanedViewLayout: () => set((s) => {
    if (!s.workspace?.savedLayout) return
    const keys = orphanedLayoutViewKeys(s.workspace)
    if (keys.length === 0) return
    pushUndoSnapshot(s)
    for (const key of keys) delete s.workspace.savedLayout[key]
    // Keep the empty record: extractSidecar must write `views: {}` so an old
    // on-disk sidecar cannot resurrect the entries on the next reopen.
  }),

  renameView: (key, title) => set((s) => {
    if (!s.workspace) return
    const ws = s.workspace
    for (const arrKey of VIEW_ARRAY_KEYS) {
      const v = (ws.views[arrKey] ?? []).find(v => v.key === key)
      if (v) {
        // Unchanged text is a no-op, so confirming the label of a view that is
        // labelled by its header description keeps it a description. The
        // rename field trims what it sends, so outer whitespace is no change.
        if (v.title === title) return // no-op: title unchanged
        if (v.autoTitle && v.title?.trim() === title.trim()) return
        pushUndoSnapshot(s)
        v.title = title
        // A name the user typed is authored: it is saved as `title` (#233).
        v.autoTitle = undefined
        return
      }
    }
  }),

  duplicateView: (key) => {
    const newKey = nanoid(8)
    set((s) => {
      if (!s.workspace) return
      const ws = s.workspace
      for (const arrKey of VIEW_ARRAY_KEYS) {
        const src = (ws.views[arrKey] ?? []).find(v => v.key === key)
        if (!src) continue
        pushUndoSnapshot(s)
        // The copy is authored (it drops `autoView` below), so the generated
        // set has to become authored with it — see materializeAutoViews.
        materializeAutoViews(ws)
        // Deep-copy via current() unwrap so the clone is fully detached from
        // any existing view's draft sub-objects.
        const detached = current(src) as View
        const copy: View = {
          ...structuredClone(detached),
          key: newKey,
          autoView: undefined,
          autoKey: undefined,
          originalKey: undefined,
          // The new name is authored, so it is saved even when the source's
          // title was only derived from its description (#233).
          title: `${src.title ?? 'View'} copy`,
          autoTitle: undefined,
        }
        // Duplicating a view twice must not leave two views with one label.
        copy.title = uniqueViewTitle(copy.title ?? 'View copy', ws)
        ws.views[arrKey].push(copy)
        s.activeViewKey = newKey
        s.selectedElementIds = []
        s.selectedRelationshipId = null
        s.selectedGroupId = null
        return
      }
    })
    return newKey
  },

  // Both run once per finished gesture, with every element it moved, so the
  // gesture is exactly one undo step (TEA-394).
  updateNodePosition: (nodeId, x, y) => set((s) => {
    if (moveElementsInActiveView(s, [{ id: nodeId, x, y }])) pushUndoSnapshot(s)
  }),

  updateNodePositions: (updates) => set((s) => {
    if (moveElementsInActiveView(s, updates)) pushUndoSnapshot(s)
  }),

  syncAutoLayoutPositions: (viewKey, updates) => set((s) => {
    if (!s.workspace || updates.size === 0) return
    // Positions computed on open are derived, not an edit: they are recomputed
    // identically next open, so an untouched workspace stays untouched and the
    // loaded reference follows it (TEA-355).
    const pristine = !!s.loadedWorkspaceRef && original(s.workspace) === original(s.loadedWorkspaceRef)
    // For the same reason they are not an unsaved change either: a workspace
    // that read as saved before still does (TEA-362).
    const saved = !!s.savedWorkspaceRef && original(s.workspace) === original(s.savedWorkspaceRef)
    for (const key of VIEW_ARRAY_KEYS) {
      const view = (s.workspace.views[key] ?? []).find(v => v.key === viewKey)
      if (!view) continue
      if (pristine) s.loadedWorkspaceRef = s.workspace
      if (saved) s.savedWorkspaceRef = s.workspace
      for (const el of view.elements) {
        // Only fill in missing positions; never override saved ones (those
        // came from a drag, a load, or a prior sync).
        if (el.x !== undefined && el.y !== undefined) continue
        const u = updates.get(el.id)
        if (!u) continue
        el.x = u.x
        el.y = u.y
      }
      return
    }
  }),

  removeElementsFromView: (viewKey, ids) => set((s) => {
    if (s.workspace && s.rendererMode === 'zoom') {
      pushUndoSnapshot(s)
      const layout = zoomLayoutOwner(s.workspace, s.activeViewKey).zoomLayout ??= {}
      layout.hiddenIds = [...new Set([...(layout.hiddenIds ?? []), ...ids])]
      s.selectedElementIds = []
      return
    }
    if (!s.workspace) return
    if (ids.length === 0) return
    const ws = s.workspace
    const view = findViewHelper(ws, viewKey)
    if (!view) return

    // Defense in depth: never remove the focal scope element from its own view.
    // The keymap layer should already filter these out, but the helper guards
    // again so future callers can't accidentally bypass the rule.
    const focalId = getFocalScopeId(view)
    const requested = new Set(ids.filter((id) => id !== focalId))
    if (requested.size === 0) return

    pushUndoSnapshot(s)
    // An `include *` view keeps the hide, so a save writes it as `exclude` (#230).
    noteHiddenFromView(ws, view, view.elements.map((e) => e.id).filter((id) => requested.has(id)))
    const removable = idsLeavingView(ws, view, requested)
    for (const id of removable) {
      if (ws.savedLayout?.[viewKey]?.elements) delete ws.savedLayout[viewKey].elements[id]
    }
    view.elements = view.elements.filter((e) => !removable.has(e.id))
    view.relationships = view.relationships.filter((r) => {
      const rel = ws.model.relationships.find((mr) => mr.id === r.id)
      if (!rel) return false
      return !removable.has(rel.sourceId) && !removable.has(rel.destinationId)
    })
    // An `include *` view shows what a hidden element was keeping out of it.
    syncRuleViews(ws, [view])
  }),

  removeRelationshipFromView: (viewKey, relationshipId) => set((s) => {
    if (!s.workspace) return
    const view = findViewHelper(s.workspace, viewKey)
    // Dynamic relationships are ordered steps; deployment relationships are
    // derived from instances at render time. Neither uses the persisted static
    // view relationship set this operation edits.
    if (!view || view.type === 'dynamic' || view.type === 'deployment') return
    if (!view.relationships.some((r) => r.id === relationshipId)) return
    const selected = s.workspace.model.relationships.find((r) => r.id === relationshipId)
    if (!selected) return
    // Structurizr's portable `source -> destination` exclusion addresses the
    // whole directed pair. Keep the in-memory view aligned with what reload
    // will produce when parallel relationships share those endpoints.
    const pairIds = new Set(s.workspace.model.relationships
      .filter((r) => r.sourceId === selected.sourceId && r.destinationId === selected.destinationId)
      .map((r) => r.id))
    pushUndoSnapshot(s)
    view.relationships = view.relationships.filter((r) => !pairIds.has(r.id))
    const exclusions = (view.excludedRelationshipIds ??= [])
    for (const id of pairIds) {
      if (!exclusions.includes(id)) exclusions.push(id)
    }
    if (s.selectedRelationshipId && pairIds.has(s.selectedRelationshipId)) s.selectedRelationshipId = null
  }),

  restoreRelationshipToView: (viewKey, relationshipId) => set((s) => {
    if (!s.workspace) return
    const view = findViewHelper(s.workspace, viewKey)
    if (!view || view.type === 'dynamic' || view.type === 'deployment') return
    const rel = s.workspace.model.relationships.find((r) => r.id === relationshipId)
    if (!rel) return
    const elementIds = new Set(view.elements.map((e) => e.id))
    if (!elementIds.has(rel.sourceId) || !elementIds.has(rel.destinationId)) return
    const pairIds = new Set(s.workspace.model.relationships
      .filter((r) => r.sourceId === rel.sourceId && r.destinationId === rel.destinationId)
      .map((r) => r.id))
    const wasExcluded = view.excludedRelationshipIds?.some((id) => pairIds.has(id)) ?? false
    const wasMissing = [...pairIds].some((id) => !view.relationships.some((r) => r.id === id))
    // An `exclude "a -> b"` line of the view's own that hides the pair would
    // hide it again on reload, so it goes too (#230).
    const lineHides = viewExpressionsExclude(view, rel.sourceId, rel.destinationId)
    if (!wasExcluded && !wasMissing && !lineHides) return
    pushUndoSnapshot(s)
    if (wasMissing) {
      const presentIds = new Set(view.relationships.map((r) => r.id))
      for (const id of pairIds) if (!presentIds.has(id)) view.relationships.push({ id })
    }
    if (wasExcluded) {
      view.excludedRelationshipIds = view.excludedRelationshipIds!.filter((id) => !pairIds.has(id))
      if (view.excludedRelationshipIds.length === 0) delete view.excludedRelationshipIds
    }
    if (lineHides) dropCoveringExclusions(s.workspace, view, rel.sourceId, rel.destinationId)
  }),

  addViewRule: (viewKey, rule) => set((s) => {
    if (!s.workspace) return
    const view = findViewHelper(s.workspace, viewKey)
    if (!canHaveRules(view)) return
    const raw = rule.trim()
    if (raw === '*') {
      if (view.includeAll) return
      pushUndoSnapshot(s)
      view.includeAll = true
    } else {
      // Written as one word of an `include` line: quoted when it has spaces.
      const text = raw.startsWith('"') && raw.endsWith('"') && raw.length >= 2 ? raw.slice(1, -1) : raw
      if (!isExpression(text) || text.includes('"')) return
      const written = /\s/.test(text) ? `"${text}"` : text
      if (view.includeRules?.includes(written)) return
      pushUndoSnapshot(s)
      addIncludeRule(view, written)
    }
    // A generated view becomes authored, or the save would leave it out.
    materializeAutoViews(s.workspace)
    syncRuleViews(s.workspace, [view])
  }),

  removeViewRule: (viewKey, rule, kind = 'include') => set((s) => {
    if (!s.workspace) return
    const view = findViewHelper(s.workspace, viewKey)
    if (!canHaveRules(view)) return
    const isWildcard = rule === '*' && kind === 'include'
    const list = kind === 'include' ? view.includeRules : view.excludeRules
    if (isWildcard ? !view.includeAll : !list?.includes(rule)) return
    pushUndoSnapshot(s)
    if (isWildcard) dropRules(view, 'all')
    else dropRules(view, (raw, k) => k === kind && raw === rule)
    syncRuleViews(s.workspace, [view])
    // Without rules the view is a plain list: nothing is added to it or
    // hidden from it any more.
    if (!hasViewRules(view)) freezeRules(view)
  }),

  freezeViewRules: (viewKey) => set((s) => {
    if (!s.workspace) return
    const view = findViewHelper(s.workspace, viewKey)
    if (!canHaveRules(view) || !hasViewRules(view)) return
    pushUndoSnapshot(s)
    materializeAutoViews(s.workspace)
    freezeRules(view)
  }),

  toggleElementInView: (viewKey, elementId) => set((s) => {
    if (s.workspace && s.rendererMode === 'zoom' && zoomElements(s.workspace, findViewHelper(s.workspace, viewKey)).some(e => e.id === elementId)) {
      pushUndoSnapshot(s)
      const layout = zoomLayoutOwner(s.workspace, s.activeViewKey).zoomLayout ??= {}
      const hidden = layout.hiddenIds ?? []
      layout.hiddenIds = hidden.includes(elementId) ? hidden.filter(id => id !== elementId) : [...hidden, elementId]
      return
    }
    if (!s.workspace) return
    const ws = s.workspace
    const view = findViewHelper(ws, viewKey)
    if (!view) return
    const idx = view.elements.findIndex(e => e.id === elementId)
    pushUndoSnapshot(s)
    if (idx >= 0) {
      // An `include *` view keeps the hide, so a save writes it as `exclude` (#230).
      noteHiddenFromView(ws, view, [elementId])
      const leaving = idsLeavingView(ws, view, [elementId])
      for (const id of leaving) {
        if (ws.savedLayout?.[viewKey]?.elements) delete ws.savedLayout[viewKey].elements[id]
      }
      view.elements = view.elements.filter(e => !leaving.has(e.id))
      // Also remove relationships that reference this element
      view.relationships = view.relationships.filter(r => {
        const rel = ws.model.relationships.find(mr => mr.id === r.id)
        if (!rel) return false
        return !leaving.has(rel.sourceId) && !leaving.has(rel.destinationId)
      })
      syncRuleViews(ws, [view])
    } else {
      // In an `include *` view, the element replaces its shown parent or
      // child: Structurizr never shows both (#230).
      makeRoomInWildcardView(ws, view, elementId)
      // Capture IDs already in the view BEFORE adding the new element
      const existingElementIds = new Set(view.elements.map(e => e.id))
      noteShownInView(view, elementId)
      // Absence caused by a DSL edit is not a reset. Restore the retained
      // position when the user brings the element back; explicit removal
      // above already discards its retained entry. In an `include *`
      // deployment view a node comes back with what runs on it, as in
      // Structurizr once its `exclude` line is gone (#230).
      const entering = idsEnteringView(ws, view, elementId)
      for (const id of entering) view.elements.push(restoreViewElement(ws, viewKey, id))
      // Auto-add any model relationships that connect the new elements to elements
      // already present in the view (avoids forcing the user to re-draw connections)
      const enteringIds = new Set(entering)
      const existingRelIds = new Set(view.relationships.map(r => r.id))
      const links = (from: string, to: string) =>
        enteringIds.has(from) && (existingElementIds.has(to) || (enteringIds.has(to) && to !== from))
      for (const rel of ws.model.relationships) {
        if (existingRelIds.has(rel.id)) continue
        const linksNewEl = links(rel.sourceId, rel.destinationId) || links(rel.destinationId, rel.sourceId)
        if (linksNewEl && !view.excludedRelationshipIds?.includes(rel.id)) {
          view.relationships.push({ id: rel.id })
          existingRelIds.add(rel.id)
        }
      }
    }
  }),

  setLayoutDirection: (viewKey, direction) => set((s) => {
    if (!s.workspace) return
    const view = findViewHelper(s.workspace, viewKey)
    if (!view) return
    // A locked view's layout is frozen wholesale — the UI disables these
    // controls, this is the backstop for the command palette / shortcuts.
    if (view.locked) return
    pushUndoSnapshot(s)
    view.autoLayout = { ...view.autoLayout, direction }
    clearUnlockedPositions(view)
    s.layoutVersion += 1
  }),

  resetAndRelayout: (viewKey, direction) => set((s) => {
    if (!s.workspace) return
    if (s.rendererMode === 'zoom') {
      if (findViewHelper(s.workspace, viewKey)?.locked || zoomLayoutOwner(s.workspace, s.activeViewKey).zoomLayout?.locked) return
      const layout = zoomLayoutOwner(s.workspace, s.activeViewKey).zoomLayout ?? {}
      pushUndoSnapshot(s)
      zoomLayoutOwner(s.workspace, s.activeViewKey).zoomLayout = { ...layout, direction: direction ?? layout.direction,
        elements: Object.fromEntries(Object.entries(layout.elements ?? {}).filter(([, e]) => e.locked)) }
      const authored = findViewHelper(s.workspace, viewKey)
      if (authored && !authored.locked) {
        clearUnlockedPositions(authored)
        if (direction) authored.autoLayout = { ...authored.autoLayout, direction }
      }
      s.layoutVersion += 1
      return
    }
    const view = findViewHelper(s.workspace, viewKey)
    if (!view) return
    if (view.locked) return
    pushUndoSnapshot(s)
    clearUnlockedPositions(view)
    if (direction) {
      view.autoLayout = { ...view.autoLayout, direction }
    }
    s.layoutVersion += 1
  }),

  setElementsLocked: (viewKey, ids, locked) => set((s) => {
    if (!s.workspace || ids.length === 0) return
    if (s.rendererMode === 'zoom') {
      const layout = getActiveCamera()?.layout?.(ids) ?? zoomLayoutOwner(s.workspace, s.activeViewKey).zoomLayout ?? {}
      pushUndoSnapshot(s)
      layout.elements ??= {}
      const authored = findViewHelper(s.workspace, viewKey)
      for (const id of ids) {
        const root = authored?.elements.find(e => e.id === id)
        if (root) root.locked = locked || undefined
        layout.elements[id] = { ...layout.elements[id], locked }
      }
      zoomLayoutOwner(s.workspace, s.activeViewKey).zoomLayout = layout
      return
    }
    const view = findViewHelper(s.workspace, viewKey)
    if (!view) return
    const targets = new Set(ids)
    const changed = view.elements.filter(
      (el) => targets.has(el.id) && (el.locked ?? false) !== locked,
    )
    if (changed.length === 0) return
    pushUndoSnapshot(s)
    for (const el of changed) {
      el.locked = locked || undefined
      if (view.zoomLayout?.elements?.[el.id]) view.zoomLayout.elements[el.id].locked = locked || undefined
      // Adopt the current position as hand-authored. Without this, a
      // locked-but-never-dragged node is persisted only via `locked`, and
      // unlocking it later would silently drop the position it had been
      // holding across re-layouts and reloads.
      if (el.x !== undefined && el.y !== undefined) el.pinned = true
    }
  }),

  setViewLocked: (viewKey, locked) => set((s) => {
    if (!s.workspace) return
    if (s.rendererMode === 'zoom') {
      pushUndoSnapshot(s)
      // Locking the view stops cards moving; it does not pin where they are.
      zoomLayoutOwner(s.workspace, s.activeViewKey).zoomLayout = { ...zoomLayoutOwner(s.workspace, s.activeViewKey).zoomLayout, locked }
      const authored = findViewHelper(s.workspace, viewKey)
      if (authored) authored.locked = locked || undefined
      return
    }
    const view = findViewHelper(s.workspace, viewKey)
    if (!view) return
    if ((view.locked ?? false) === locked) return
    pushUndoSnapshot(s)
    view.locked = locked || undefined
    if (view.zoomLayout) view.zoomLayout.locked = locked || undefined
  }),

  addStarterAnimation: (viewKey) => {
    let added = false
    set((s) => {
      if (!s.workspace) return
      const view = findViewHelper(s.workspace, viewKey)
      if (!view || view.type === 'dynamic' || (view.animation?.length ?? 0) > 0) return
      if (isReadOnlySource(s.workspace, view.sourcePath)) { announce(`${view.title ?? view.key} is defined in a read-only file`); return }
      const steps = starterAnimationSteps(s.workspace, view)
      if (steps.length < 2) return
      pushUndoSnapshot(s)
      view.animation = steps
      added = true
    })
    return added
  },

  unlockAllInView: (viewKey) => set((s) => {
    if (!s.workspace) return
    if (s.rendererMode === 'zoom') {
      pushUndoSnapshot(s)
      const layout = zoomLayoutOwner(s.workspace, s.activeViewKey).zoomLayout ??= {}
      for (const el of Object.values(layout.elements ?? {})) el.locked = false
      const authored = findViewHelper(s.workspace, viewKey)
      for (const el of authored?.elements ?? []) el.locked = false
      return
    }
    const view = findViewHelper(s.workspace, viewKey)
    if (!view) return
    const locked = view.elements.filter((el) => el.locked)
    if (locked.length === 0) return
    pushUndoSnapshot(s)
    for (const el of locked) {
      el.locked = undefined
      if (view.zoomLayout?.elements?.[el.id]) view.zoomLayout.elements[el.id].locked = undefined
      // Same as setElementsLocked: unlocking releases the node, it doesn't
      // forfeit the position the lock was holding.
      if (el.x !== undefined && el.y !== undefined) el.pinned = true
    }
  }),
})
