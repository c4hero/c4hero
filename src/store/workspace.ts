import { create } from 'zustand'
import { immer } from 'zustand/middleware/immer'
import type { WorkspaceState } from './workspace-types'
import { createFilterSlice } from './slices/filter-slice'
import { createUiSlice } from './slices/ui-slice'
import { createSelectionSlice } from './slices/selection-slice'
import { createNavigationSlice } from './slices/navigation-slice'
import { createElementSlice } from './slices/element-slice'
import { createGroupSlice } from './slices/group-slice'
import { createRelationshipSlice } from './slices/relationship-slice'
import { createViewSlice } from './slices/view-slice'
import { createTagStyleSlice } from './slices/tag-style-slice'
import { createUndoSlice } from './slices/undo-slice'
import { createLifecycleSlice } from './slices/lifecycle-slice'
import { createDynamicStepSlice } from './slices/dynamic-step-slice'
import { createDeploymentSlice } from './slices/deployment-slice'
import { findViewHelper } from './workspace-helpers'
import { supportsSemanticZoom } from '@/lib/zoom/editing'
import { workspacePerspectiveNames } from '@/lib/perspectives'
import { buildPlaybackFrames } from '@/lib/flowPlayback'
import { buildUpHidesRelationship } from '@/lib/buildUpPlayback'

export type { WorkspaceState, UndoState } from './workspace-types'
export { BUILTIN_TAGS } from './builtin-tags'
export { allViewsOf } from './workspace-helpers'
export {
  getAllViews,
  getActiveView,
  buildElementMap,
  buildRelationshipMap,
  getSelectedElement,
  getSelectedDeploymentElement,
  getRelationshipById,
  canDrillInto,
  getZoomTarget,
  getBreadcrumb,
  getCreatableTypes,
  isFocalScopeElement,
  getFocalScopeId,
  hasUnsavedChanges,
} from './workspace-selectors'

/**
 * Workspace store — composed of per-domain slices in ./slices/. Each slice
 * is a self-contained {state + actions} module that operates on the shared
 * WorkspaceState; cross-slice action calls go through get() / set().
 *
 * State shape: see workspace-types.ts.
 * Undo helpers (used by every workspace-mutating slice): see internals.ts.
 */
export const useWorkspaceStore = create<WorkspaceState>()(
  immer((...a) => ({
    ...createFilterSlice(...a),
    ...createUiSlice(...a),
    ...createSelectionSlice(...a),
    ...createNavigationSlice(...a),
    ...createLifecycleSlice(...a),
    ...createElementSlice(...a),
    ...createGroupSlice(...a),
    ...createRelationshipSlice(...a),
    ...createViewSlice(...a),
    ...createDynamicStepSlice(...a),
    ...createDeploymentSlice(...a),
    ...createTagStyleSlice(...a),
    ...createUndoSlice(...a),
  })),
)

// Zoom runs on static C4 views only. Many actions change the active view (a
// new view, a delete, undo, a reload from disk), so no single action is the
// place to remember that. Whatever update leaves Zoom on a view that cannot
// use it, turn Zoom off.
useWorkspaceStore.subscribe((s) => {
  if (s.rendererMode !== 'zoom') return
  const view = s.workspace && s.activeViewKey ? findViewHelper(s.workspace, s.activeViewKey) : undefined
  if (!supportsSemanticZoom(view)) useWorkspaceStore.setState({ rendererMode: 'diagram' })
})

// A Perspective Lens names a perspective. Many actions can remove the last
// perspective with that name (the inspector, undo, a DSL edit, deleting its
// element), so no single action is the place to remember that. Whatever
// update leaves the lens naming a perspective the workspace no longer has,
// turn the lens off: nothing would match, so the whole canvas would fade, and
// the Lens list would have no row left to switch it off with.
useWorkspaceStore.subscribe((s, prev) => {
  if (!s.activePerspective || s.workspace === prev.workspace) return
  const lens = s.activePerspective.trim().toLowerCase()
  const stillUsed = workspacePerspectiveNames(s.workspace).some((name) => name.toLowerCase() === lens)
  if (!stillUsed) useWorkspaceStore.setState({ activePerspective: null })
})

// Playback runs on dynamic views with at least one step and on static views
// with animation steps. Switching views or to Zoom, closing the workspace,
// undoing, or deleting all steps resets playback cleanly; deleting some steps
// clamps the active frame index in range; a build-up drops what it hides from
// the selection.
useWorkspaceStore.subscribe((s, prev) => {
  if (!s.flowPlaybackActive) return
  const leftView = s.activeViewKey !== prev.activeViewKey || s.rendererMode !== 'diagram'
  if (leftView || !s.workspace || !s.activeViewKey) {
    useWorkspaceStore.setState({
      flowPlaybackActive: false,
      flowPlaybackPlaying: false,
      flowPlaybackFrameIndex: 0,
    })
    return
  }
  const view = findViewHelper(s.workspace, s.activeViewKey)
  const frames = buildPlaybackFrames(s.workspace, view)
  if (frames.length === 0) {
    useWorkspaceStore.setState({
      flowPlaybackActive: false,
      flowPlaybackPlaying: false,
      flowPlaybackFrameIndex: 0,
    })
    return
  }
  if (s.flowPlaybackFrameIndex >= frames.length) {
    // The update this triggers runs the selection check below.
    useWorkspaceStore.setState({
      flowPlaybackFrameIndex: frames.length - 1,
      flowPlaybackPlaying: false,
    })
    return
  }

  // A build-up hides the elements its steps have not reached. None of them
  // may stay selected, or Delete, Duplicate and Group would act on boxes
  // nobody can see. Select All, a selection made before playback started,
  // and a step back can each leave one selected, so the check runs here
  // rather than in each of those actions.
  const frame = frames[s.flowPlaybackFrameIndex]
  if (frame.kind !== 'build') return
  const selected = s.selectedElementIds.filter((id) => frame.visibleIds.has(id))
  const relationshipChanged = !prev.flowPlaybackActive
    || s.selectedRelationshipId !== prev.selectedRelationshipId
    || s.flowPlaybackFrameIndex !== prev.flowPlaybackFrameIndex
    || s.workspace !== prev.workspace
  const hideRelationship = relationshipChanged && !!s.selectedRelationshipId && !!view
    && buildUpHidesRelationship(s.workspace, view, frame, s.selectedRelationshipId)
  if (selected.length === s.selectedElementIds.length && !hideRelationship) return
  useWorkspaceStore.setState({
    ...(selected.length !== s.selectedElementIds.length ? { selectedElementIds: selected } : {}),
    ...(hideRelationship ? { selectedRelationshipId: null } : {}),
  })
})
