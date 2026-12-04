import type { StateCreator } from 'zustand'
import type { Workspace } from '@/types/model'
import type { WorkspaceState } from '../workspace-types'
import { pushUndoSnapshot } from '../internals'
import { readString, writeString } from '@/lib/safeStorage'
import { findViewHelper } from '../workspace-helpers'
import { buildPlaybackFrames, DEFAULT_FLOW_PLAYBACK_SPEED_MS } from '@/lib/flowPlayback'

const WATCH_DISK_KEY = 'c4hero_watch_disk'

// Per-batch bookkeeping for setBatchApplying's no-op guard (single store instance).
let batchBaseWs: Workspace | null = null
let batchRedo: Workspace[] = []
let batchUndo: Workspace[] = []

/** Playback draws on the Diagram, not inside Zoom's cards: starting it on a
 *  view that has something to play leaves Zoom first. */
function leaveZoomToPlay(get: () => WorkspaceState) {
  const s = get()
  if (s.rendererMode !== 'zoom' || !s.workspace || !s.activeViewKey) return
  if (buildPlaybackFrames(s.workspace, findViewHelper(s.workspace, s.activeViewKey)).length > 0) s.setRendererMode('diagram')
}

/** Pure UI state: panel/dialog open flags, canvas-mode toggles, and the
 *  pending-delete confirmation. Holds no workspace data. */
export type UiSlice = Pick<WorkspaceState,
  | 'leftPanelOpen' | 'rightPanelOpen'
  | 'searchOpen' | 'commandPaletteOpen'
  | 'canvasSettingsOpen' | 'canvasGuideOpen' | 'addElementPanelOpen' | 'highlighterOpenFacet'
  | 'viewsPanelOpen' | 'createViewDialogOpen'
  | 'importDialogOpen' | 'setImportDialogOpen'
  | 'docsDialogOpen' | 'setDocsDialogOpen'
  | 'codePanelOpen' | 'setCodePanelOpen' | 'toggleCodePanel'
  | 'watchDisk' | 'setWatchDisk' | 'toggleWatchDisk'
  | 'diskConflict' | 'setDiskConflict' | 'diskFileMissing' | 'setDiskFileMissing'
  | 'codePaneDirty' | 'setCodePaneDirty'
  | 'impactTargetIds' | 'openImpactPanel' | 'closeImpactPanel'
  | 'pendingDelete' | 'confirmDelete' | 'cancelDelete'
  | 'presentationMode' | 'setPresentationMode'
  | 'minimapEnabled' | 'snapToGrid' | 'toggleMinimap' | 'toggleSnapToGrid'
  | 'multiSelectMode' | 'setMultiSelectMode'
  | 'toggleLeftPanel' | 'toggleRightPanel'
  | 'setLeftPanelOpen' | 'setRightPanelOpen'
  | 'setSearchOpen' | 'setCommandPaletteOpen'
  | 'setCanvasSettingsOpen' | 'setCanvasGuideOpen' | 'setAddElementPanelOpen' | 'setHighlighterOpenFacet'
  | 'setViewsPanelOpen' | 'toggleViewsPanel'
  | 'setCreateViewDialogOpen'
  | 'aiPanelOpen' | 'aiPanelFeature' | 'setAiPanelOpen' | 'clearAiPanelFeature' | 'aiSettingsOpen' | 'setAiSettingsOpen'
  | 'aiPanelBusy' | 'setAiPanelBusy' | 'batchApplying' | 'setBatchApplying'
  | 'flowPlaybackActive' | 'flowPlaybackFrameIndex' | 'flowPlaybackPlaying' | 'flowPlaybackSpeedMs'
  | 'startFlowPlayback' | 'stopFlowPlayback' | 'setFlowPlaybackFrame'
  | 'setFlowPlaybackPlaying' | 'toggleFlowPlaybackPlaying'
  | 'nextFlowPlaybackFrame' | 'prevFlowPlaybackFrame' | 'setFlowPlaybackSpeedMs'
  | 'flowPlaybackLoop' | 'setFlowPlaybackLoop'
>

export const createUiSlice: StateCreator<
  WorkspaceState,
  [['zustand/immer', never]],
  [],
  UiSlice
> = (set, get) => ({
  leftPanelOpen: true,
  rightPanelOpen: true,
  searchOpen: false,
  commandPaletteOpen: false,
  canvasSettingsOpen: false,
  aiPanelOpen: false,
  aiPanelFeature: null,
  aiSettingsOpen: false,
  // True while the assistant is mid-flow (interview/wizard/etc.) — selecting a
  // canvas node then must NOT close the panel and discard in-progress work.
  aiPanelBusy: false,
  // True only during an AI batch apply, so per-element view auto-switching is
  // suppressed (the panel navigates once afterwards instead of jumping per op).
  batchApplying: false,
  canvasGuideOpen: false,
  addElementPanelOpen: false,
  highlighterOpenFacet: null,
  viewsPanelOpen: false,
  createViewDialogOpen: false,
  importDialogOpen: false,
  docsDialogOpen: false,
  codePanelOpen: false,
  watchDisk: readString(WATCH_DISK_KEY) !== '0',
  diskConflict: null,
  diskFileMissing: false,
  codePaneDirty: false,
  impactTargetIds: null,
  pendingDelete: null,
  presentationMode: false,
  minimapEnabled: true,
  snapToGrid: false,
  multiSelectMode: false,
  flowPlaybackActive: false,
  flowPlaybackFrameIndex: 0,
  flowPlaybackPlaying: false,
  flowPlaybackSpeedMs: DEFAULT_FLOW_PLAYBACK_SPEED_MS,
  flowPlaybackLoop: false,

  toggleLeftPanel: () => set((s) => { s.leftPanelOpen = !s.leftPanelOpen }),
  toggleRightPanel: () => set((s) => { s.rightPanelOpen = !s.rightPanelOpen }),
  setLeftPanelOpen: (open) => set({ leftPanelOpen: open }),
  setRightPanelOpen: (open) => set({ rightPanelOpen: open }),
  // Mutually-exclusive panels: opening any non-Search/CommandPalette panel
  // closes the command palette so they don't stack.
  setSearchOpen: (open) => set({ searchOpen: open, commandPaletteOpen: false }),
  setCommandPaletteOpen: (open) => set({ commandPaletteOpen: open, searchOpen: false }),
  setCanvasSettingsOpen: (open) => set({ canvasSettingsOpen: open, commandPaletteOpen: false }),
  // The assistant lives in the bottom-left dock now, so opening it no longer
  // clears the selection / closes the inspector (they sit in different corners).
  setAiPanelOpen: (open, feature) => set((s) => {
    s.aiPanelOpen = open
    s.aiPanelFeature = open ? (feature ?? null) : null
    s.commandPaletteOpen = false
  }),
  setAiSettingsOpen: (open) => set((s) => {
    s.aiSettingsOpen = open
    s.commandPaletteOpen = false
    if (open) {
      s.aiPanelOpen = true
      s.aiPanelFeature = null
    }
  }),
  // Consume the one-shot deep-link feature (after the panel routes to it)
  // without closing the panel, so a stale feature can't fire again later.
  clearAiPanelFeature: () => set({ aiPanelFeature: null }),
  setAiPanelBusy: (busy) => set({ aiPanelBusy: busy }),
  setBatchApplying: (on) => {
    // Compare FINALIZED workspace refs across the batch (captured via get(), not
    // immer drafts — those are revoked between produce calls).
    if (on && !get().batchApplying) {
      // Snapshot the pre-apply state once when the batch begins; per-op snapshots
      // are then skipped, making the whole AI apply a single, reversible undo entry.
      // Capture BOTH stacks so a no-op batch restores exactly — popping the pushed
      // snapshot isn't enough, because at MAX_UNDO the up-front push also trims the
      // oldest entry, and that trimmed step would be lost.
      batchBaseWs = get().workspace ?? null
      batchRedo = get().redoStack.slice()
      batchUndo = get().undoStack.slice()
      set((s) => { pushUndoSnapshot(s); s.batchApplying = true })
    } else if (!on && get().batchApplying) {
      // If the batch changed nothing (all ops were no-ops/invalid), restore the
      // pre-batch undo/redo stacks — otherwise an AI apply or revert that did
      // nothing leaves a phantom undo entry (and may have trimmed a real one).
      const unchanged = get().workspace === batchBaseWs
      set((s) => {
        if (unchanged) { s.undoStack = batchUndo; s.redoStack = batchRedo }
        s.batchApplying = false
      })
      batchBaseWs = null; batchRedo = []; batchUndo = []
    } else {
      set((s) => { s.batchApplying = on })
    }
  },
  setCanvasGuideOpen: (open) => set({ canvasGuideOpen: open, commandPaletteOpen: false }),
  setAddElementPanelOpen: (open) => set({ addElementPanelOpen: open, commandPaletteOpen: false }),
  setHighlighterOpenFacet: (facet) => set({ highlighterOpenFacet: facet, commandPaletteOpen: false }),
  setViewsPanelOpen: (open) => set({ viewsPanelOpen: open }),
  toggleViewsPanel: () => set((s) => { s.viewsPanelOpen = !s.viewsPanelOpen }),
  setCodePanelOpen: (open) => set({ codePanelOpen: open, commandPaletteOpen: false }),
  toggleCodePanel: () => set((s) => {
    s.codePanelOpen = !s.codePanelOpen
    if (s.codePanelOpen) s.commandPaletteOpen = false
  }),
  setCreateViewDialogOpen: (open) => set({ createViewDialogOpen: open, commandPaletteOpen: false }),
  setImportDialogOpen: (open) => set({ importDialogOpen: open, commandPaletteOpen: false }),
  setDocsDialogOpen: (open) => set({ docsDialogOpen: open, commandPaletteOpen: false }),

  setWatchDisk: (on) => {
    writeString(WATCH_DISK_KEY, on ? '1' : '0')
    // Turning the watch off also drops any prompt it raised.
    set(on ? { watchDisk: true } : { watchDisk: false, diskConflict: null, diskFileMissing: false })
  },
  toggleWatchDisk: () => get().setWatchDisk(!get().watchDisk),
  setDiskConflict: (conflict) => set({ diskConflict: conflict }),
  setDiskFileMissing: (missing) => set({ diskFileMissing: missing }),
  setCodePaneDirty: (dirty) => set((s) => { if (s.codePaneDirty !== dirty) s.codePaneDirty = dirty }),

  // The targets are snapshotted when the panel opens: the analysis answers a
  // question about a specific set of elements, and changing the canvas
  // selection underneath it would silently rewrite the question.
  openImpactPanel: (ids) => set({ impactTargetIds: [...ids], commandPaletteOpen: false }),
  closeImpactPanel: () => set({ impactTargetIds: null }),

  toggleMinimap: () => set((s) => { s.minimapEnabled = !s.minimapEnabled }),
  toggleSnapToGrid: () => set((s) => { s.snapToGrid = !s.snapToGrid }),
  setMultiSelectMode: (on) => set({ multiSelectMode: on }),
  setPresentationMode: (on) => set({ presentationMode: on }),

  confirmDelete: (payload, onConfirm) => set({
    pendingDelete: typeof payload === 'string'
      ? { message: payload, onConfirm }
      : { message: payload.message, details: payload.details, impact: payload.impact, targetIds: payload.targetIds, onConfirm },
  }),
  cancelDelete: () => set({ pendingDelete: null }),

  startFlowPlayback: (frameIndex = 0, autoPlay = false) => { leaveZoomToPlay(get); set((s) => {
    if (!s.workspace || !s.activeViewKey) return
    const view = findViewHelper(s.workspace, s.activeViewKey)
    const frames = buildPlaybackFrames(s.workspace, view)
    if (frames.length === 0) return
    const clamped = Math.max(0, Math.min(frameIndex, frames.length - 1))
    s.flowPlaybackActive = true
    s.flowPlaybackFrameIndex = clamped
    s.flowPlaybackPlaying = autoPlay && frames.length > 1
    s.highlighterOpenFacet = null
    s.commandPaletteOpen = false
  }) },
  stopFlowPlayback: () => set((s) => {
    s.flowPlaybackActive = false
    s.flowPlaybackPlaying = false
    s.flowPlaybackFrameIndex = 0
  }),
  setFlowPlaybackFrame: (frameIndex) => set((s) => {
    if (!s.workspace || !s.activeViewKey) return
    const view = findViewHelper(s.workspace, s.activeViewKey)
    const frames = buildPlaybackFrames(s.workspace, view)
    if (frames.length === 0) return
    s.flowPlaybackActive = true
    s.flowPlaybackFrameIndex = Math.max(0, Math.min(frameIndex, frames.length - 1))
    s.flowPlaybackPlaying = false
  }),
  setFlowPlaybackPlaying: (playing) => set((s) => {
    if (!s.flowPlaybackActive) return
    s.flowPlaybackPlaying = playing
  }),
  toggleFlowPlaybackPlaying: () => { if (!get().flowPlaybackActive) leaveZoomToPlay(get); set((s) => {
    if (!s.workspace || !s.activeViewKey) return
    const view = findViewHelper(s.workspace, s.activeViewKey)
    const frames = buildPlaybackFrames(s.workspace, view)
    if (frames.length === 0) return
    if (!s.flowPlaybackActive) {
      s.flowPlaybackActive = true
      s.flowPlaybackFrameIndex = 0
      s.flowPlaybackPlaying = frames.length > 1
      s.highlighterOpenFacet = null
      s.commandPaletteOpen = false
      return
    }
    if (s.flowPlaybackPlaying) {
      s.flowPlaybackPlaying = false
    } else {
      // Restart from step 1 when pressing Play at the end of the flow.
      if (s.flowPlaybackFrameIndex >= frames.length - 1) {
        s.flowPlaybackFrameIndex = 0
      }
      s.flowPlaybackPlaying = frames.length > 1
    }
  }) },
  nextFlowPlaybackFrame: (fromTimer = false) => { if (!get().flowPlaybackActive) leaveZoomToPlay(get); set((s) => {
    if (!s.workspace || !s.activeViewKey) return
    const view = findViewHelper(s.workspace, s.activeViewKey)
    const frames = buildPlaybackFrames(s.workspace, view)
    if (frames.length === 0) return
    if (!s.flowPlaybackActive) {
      s.flowPlaybackActive = true
      s.flowPlaybackFrameIndex = 0
      s.flowPlaybackPlaying = false
      s.highlighterOpenFacet = null
      return
    }
    if (s.flowPlaybackFrameIndex < frames.length - 1) {
      s.flowPlaybackFrameIndex += 1
      if (!fromTimer) s.flowPlaybackPlaying = false
      else if (s.flowPlaybackFrameIndex >= frames.length - 1 && !s.flowPlaybackLoop) s.flowPlaybackPlaying = false
    } else {
      s.flowPlaybackPlaying = false
    }
  }) },
  prevFlowPlaybackFrame: () => set((s) => {
    if (!s.flowPlaybackActive) return
    s.flowPlaybackPlaying = false
    if (s.flowPlaybackFrameIndex > 0) {
      s.flowPlaybackFrameIndex -= 1
    }
  }),
  setFlowPlaybackSpeedMs: (ms) => set({ flowPlaybackSpeedMs: ms }),
  setFlowPlaybackLoop: (loop) => set({ flowPlaybackLoop: loop }),
})
