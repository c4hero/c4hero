import type {
  Workspace, ModelElement, Relationship, Group,
  ViewType, ElementStatus, ZoomLayout, Perspective,
} from '@/types/model'
import type { ScopeViolation } from '@/lib/scopeValidation'
import type { AiFeatureId } from '@/lib/ai/types'
import type { ParseError } from '@/lib/dsl'
export interface CascadeImpact {
  /** Top-level elements explicitly selected for deletion. */
  elementCount: number
  /** Names of those top-level elements (for the dialog body). */
  elementNames: string[]
  /** Containers that get deleted because their parent system is being removed. */
  descendantContainers: number
  /** Components that get deleted because their container (or its parent system) is being removed. */
  descendantComponents: number
  /** Relationships that lose at least one endpoint and get pruned. */
  relationships: number
  /** Scoped views (systemContext / container / component) that get removed because their scope element is gone. */
  scopedViews: number
}

export interface PendingDelete {
  message: string
  /** Optional concrete items affected by a non-model cleanup. */
  details?: string[]
  impact?: CascadeImpact
  /** Element ids being deleted — when set, the confirmation dialog renders the
   *  full removal-impact report (what breaks, orphans, affected views) inline. */
  targetIds?: string[]
  onConfirm: () => void
}

// ─── Undo History ────────────────────────────────────────────────────

/** How many undo steps are kept. An ordinary step (a move, an edit) shares
 *  everything it did not touch with its neighbours and costs 1 to 2 KB even on
 *  a workspace of 9,000 elements, so moves cannot crowd edits out in a normal
 *  session. The limit is there for the code pane: each text apply re-parses
 *  the whole workspace and keeps a full copy (about 1.4 MB at 2,300 elements),
 *  so the worst case is this many whole workspaces (TEA-362). */
export const MAX_UNDO = 100

export interface UndoState {
  undoStack: Workspace[]
  redoStack: Workspace[]
  /** Save the positions of cards nested inside others in Zoom. `roots` are
   *  top-level cards the same gesture moved: one gesture, one undo step. */
  updateZoomLayout: (layout: ZoomLayout, roots?: { id: string; x: number; y: number }[]) => void
}

// ─── Highlighter ─────────────────────────────────────────────────────

export type HighlighterFacet = 'tags' | 'status' | 'tech' | 'teams' | 'perspectives'

// ─── Disk watch ──────────────────────────────────────────────────────

/** Why an external file change was not applied automatically. */
export interface DiskConflict {
  /** Display name of the changed file (e.g. 'payments.dsl'). */
  filename: string
  /** What's on disk now, so "Reload" doesn't need another read. */
  snapshot: { content: string; sidecarJson?: string }
  /** Content hashes of that snapshot, for "Keep mine" suppression. */
  hashes: { dsl: string; sidecar: string }
  /** 'dirty': there are unsaved local edits. 'unparseable': the new text has
   *  parse errors or parses to an empty model; the canvas is kept as-is. */
  reason: 'dirty' | 'unparseable'
  /** Human-readable detail for the 'unparseable' case. */
  detail?: string
}

// ─── State Interface ─────────────────────────────────────────────────

export interface WorkspaceState extends UndoState {
  workspace: Workspace | null

  // Renderer mode is transient UI state, never workspace data or undo history.
  rendererMode: 'diagram' | 'zoom'
  setRendererMode: (mode: 'diagram' | 'zoom') => void

  // Navigation
  activeViewKey: string | null
  viewHistory: string[]

  // Selection
  selectedElementIds: string[]
  selectedRelationshipId: string | null
  selectedGroupId: string | null

  // UI
  leftPanelOpen: boolean
  rightPanelOpen: boolean
  searchOpen: boolean
  commandPaletteOpen: boolean
  pendingDelete: PendingDelete | null
  confirmDelete: (
    payload: string | { message: string; details?: string[]; impact?: CascadeImpact; targetIds?: string[] },
    onConfirm: () => void,
  ) => void
  cancelDelete: () => void
  /** Active zoom-in confirm prompt: shown when the user clicks zoom on an element
   *  that has children but no corresponding child view. */
  pendingZoomConfirm: { elementId: string; elementName: string; targetType: 'container' | 'component' } | null
  /** Optional defaults to pre-populate CreateViewDialog with, used by the zoom "Customize…" flow. */
  createViewDefaults: { type: ViewType; scopeId?: string } | null
  presentationMode: boolean

  // Focus request — set to an element ID to center the canvas on it, then cleared.
  focusElementId: string | null
  clearFocusElement: () => void

  // Canvas settings
  activeTagFilter: string[]
  activeStatusFilter: ElementStatus[]
  /** Multi-select tech filter — element matches if any of its technology tokens is in this set. */
  activeTechFilter: string[]
  activeTeamFilter: string[]
  /** Active Perspective Lens (case-insensitive perspective name), or null when off. */
  activePerspective: string | null
  /** Snapshot of filters that were active before a view-switch cleared them.
   *  Lets the UI offer a one-click restore. Null when there's nothing to restore. */
  lastClearedHighlightFilters: {
    activeTagFilter: string[]
    activeStatusFilter: ElementStatus[]
    activeTechFilter: string[]
    activeTeamFilter: string[]
  } | null
  minimapEnabled: boolean
  snapToGrid: boolean
  multiSelectMode: boolean
  setMultiSelectMode: (on: boolean) => void

  // Active filename for folder-based workspaces (e.g. 'bigbank.dsl')
  activeWorkspaceFilename: string | null
  setActiveWorkspaceFilename: (name: string | null) => void

  // Disk watch (TEA-323): reload the workspace when the .dsl changes on disk.
  /** User preference, persisted. Default on; only effective when a file/folder handle exists. */
  watchDisk: boolean
  setWatchDisk: (on: boolean) => void
  toggleWatchDisk: () => void
  /** An external change that could not be applied silently — see DiskConflict. */
  diskConflict: DiskConflict | null
  setDiskConflict: (conflict: DiskConflict | null) => void
  /** The watched file disappeared from disk; the in-memory model is kept. */
  diskFileMissing: boolean
  setDiskFileMissing: (missing: boolean) => void
  /** True while the DSL code pane holds text not yet applied (or failing to
   *  apply) — a disk reload must never hot-swap text under the user's cursor. */
  codePaneDirty: boolean
  setCodePaneDirty: (dirty: boolean) => void

  // Scope validation
  scopeViolations: ScopeViolation[]
  revalidateScope: () => void

  // Workspace lifecycle
  /** The workspace object most recently set by loadWorkspace or
   *  reloadWorkspaceFromDisk. While `workspace` is still this exact reference
   *  nothing has edited it, so autosave must not rewrite the DSL file (TEA-355). */
  loadedWorkspaceRef: Workspace | null
  /** The workspace object that was last written to a file, or the one that was
   *  opened if nothing has been written since. `workspace` not being this exact
   *  object is the unsaved-changes signal: read it through `hasUnsavedChanges`.
   *  Every edit swaps the reference and undo hands the old one back, so the
   *  signal does not depend on how long the undo history is (TEA-362). */
  savedWorkspaceRef: Workspace | null
  /** Record a finished write. `written` is the object that was serialized,
   *  captured before the write started, never the workspace at completion. */
  markWorkspaceSaved: (written: Workspace) => void
  /** `fromDisk` marks a workspace just parsed from the file it is linked to:
   *  only then is it "untouched", so autosave leaves the files alone. Every
   *  other source (templates, AI output, crash recovery, imports) is not on
   *  disk yet and keeps being written (TEA-355). */
  loadWorkspace: (workspace: Workspace, options?: { fromDisk?: boolean }) => void
  /** Swap in a workspace re-read from disk (watch mode). Unlike loadWorkspace
   *  this keeps the active view when its key survives (else the nearest view
   *  of the same type, else the first), prunes view history, re-selects the
   *  surviving selection, and leaves canvas filters alone. Undo history is
   *  cleared: disk is the source of truth and the workspace was clean. */
  reloadWorkspaceFromDisk: (workspace: Workspace) => void
  closeWorkspace: () => void
  updateWorkspaceMeta: (patch: { name?: string; description?: string }) => void
  /** Replace the whole workspace from DSL text (the code pane's apply path).
   *  Strict: any parse error or integrity violation leaves the store untouched.
   *  A successful apply is ONE undo entry and carries per-view element layout
   *  (x/y/pinned/locked + view locks) over from the current workspace for every
   *  view key + element id that survives the edit. */
  replaceWorkspaceFromDSL: (text: string) => { ok: boolean; errors: ParseError[]; warnings?: ParseError[] }

  // Navigation
  setActiveView: (key: string) => void
  drillInto: (elementId: string) => void
  /** Zoom into a drillable element. If a child view exists, navigate to it (like drillInto).
   *  Otherwise, set pendingZoomConfirm so the UI can prompt the user to create one. */
  zoomInto: (elementId: string) => void
  /** Accept the pending zoom confirm: create the target view and navigate to it. */
  confirmZoomCreate: () => void
  /** Dismiss the pending zoom confirm without creating a view. */
  cancelZoomConfirm: () => void
  /** Convert the pending zoom confirm into CreateViewDialog defaults + open the dialog
   *  (the "Customize…" escape hatch on the zoom confirm prompt). */
  openCreateViewFromZoom: () => void
  setCreateViewDefaults: (defaults: { type: ViewType; scopeId?: string } | null) => void
  navigateBack: () => void
  focusViewForElements: (ids: string[]) => void

  // Selection
  selectElements: (ids: string[]) => void
  selectRelationship: (id: string) => void
  selectGroup: (id: string | null) => void
  clearSelection: () => void

  // Element CRUD
  addPerson: (name: string, position?: { x: number; y: number }, location?: 'Internal' | 'External') => string
  addSoftwareSystem: (name: string, position?: { x: number; y: number }, location?: 'Internal' | 'External') => string
  addContainer: (systemId: string, name: string, position?: { x: number; y: number }, extraTag?: string) => string
  addComponent: (containerId: string, name: string, position?: { x: number; y: number }) => string
  updateElement: (id: string, patch: Partial<Pick<ModelElement, 'name' | 'description' | 'tags' | 'status' | 'owner' | 'url' | 'perspectives'>> & { location?: 'Internal' | 'External' | 'Unspecified'; icon?: string; codePath?: string }) => void
  /** Same as updateElement but does NOT push an undo entry — for live typing previews */
  updateElementLive: (id: string, patch: Partial<Pick<ModelElement, 'name' | 'description' | 'tags' | 'status' | 'owner' | 'url'>> & { location?: 'Internal' | 'External' | 'Unspecified', technology?: string }) => void
  updateElementTechnology: (id: string, technology: string) => void
  /** Append a `!` directive line (`!docs docs/api`) inside an element's block.
   *  No-op when the element already carries that exact line. Undoable. */
  addElementDirective: (id: string, raw: string) => void
  /** Append a workspace-scope `!` directive line (`!adrs decisions`).
   *  No-op when present. Undoable. */
  addWorkspaceDirective: (raw: string) => void
  /** Rename an element's ID (its DSL identifier), rewriting every reference.
   *  Pins the ID — later renames stop re-deriving it. Returns a validation
   *  error message, or null on success (a same-ID commit is a silent no-op). */
  updateElementId: (id: string, newId: string) => string | null
  /** Re-derive the ID from the current name and mark it auto again (renames
   *  resume re-deriving it) — the "sync from name" affordance. */
  resyncElementId: (id: string) => void
  deleteElement: (id: string) => void
  deleteElements: (ids: string[]) => void
  duplicateElements: (ids: string[]) => string[]

  // Group CRUD
  addGroup: (name: string, elementIds?: string[]) => string
  updateGroup: (id: string, patch: Partial<Pick<Group, 'name' | 'elementIds'>>) => void
  deleteGroup: (id: string) => void

  // Relationship CRUD
  addRelationship: (sourceId: string, destinationId: string, description?: string, technology?: string) => string
  updateRelationship: (id: string, patch: Partial<Pick<Relationship, 'description' | 'technology' | 'interactionStyle' | 'lineStyle' | 'url' | 'status' | 'tags' | 'perspectives'>>) => void
  reconnectRelationship: (id: string, newSourceId: string, newTargetId: string) => void
  deleteRelationship: (id: string) => void

  // Dynamic view steps. Edits preserve parallel-sequence groups (steps sharing
  // the same order) and recompute the view's derived element membership.
  addDynamicStep: (
    viewKey: string,
    sourceId: string,
    destinationId: string,
    description?: string,
    options?: {
      /** Run in parallel with the last step. */
      parallel?: boolean
      /** Insert as a new branch of the parallel step that contains this step index. */
      parallelWithIndex?: number
    },
  ) => void
  updateDynamicStepDescription: (viewKey: string, stepIndex: number, description: string) => void
  moveDynamicStep: (viewKey: string, stepIndex: number, direction: 'up' | 'down') => void
  toggleDynamicStepParallel: (viewKey: string, stepIndex: number) => void
  /** Make every branch of the parallel step containing `stepIndex` sequential (one undo entry). */
  ungroupDynamicStepGroup: (viewKey: string, stepIndex: number) => void
  deleteDynamicStep: (viewKey: string, stepIndex: number) => void

  // Deployment topology authoring. Views of the environment recompute their
  // membership (same expansion `include *` parses to), keeping positions of
  // surviving elements; all return the new element's id, or '' on no-op.
  /** Create an empty deployment environment (topology is authored afterwards
   *  in the deployment view's editor). An existing name is a no-op success —
   *  environments are identified by name. Returns false only for a blank name
   *  or no workspace. */
  addDeploymentEnvironment: (name: string) => boolean
  addDeploymentNode: (environment: string, parentNodeId: string | null) => string
  addInfrastructureNode: (environment: string, hostNodeId: string) => string
  addContainerInstance: (environment: string, hostNodeId: string, containerId: string) => string
  addSoftwareSystemInstance: (environment: string, hostNodeId: string, softwareSystemId: string) => string
  renameDeploymentElement: (environment: string, id: string, name: string) => void
  /** Patch a deployment node's / infrastructure node's editable fields from the
   *  inspector. A blank name is ignored (deployment elements must stay named);
   *  blank technology/description clear the field. */
  /** `icon`: pinned technology logo slug, `none`, or undefined for auto-detect
   *  (the `c4hero.icon` property, TEA-383). */
  updateDeploymentElement: (environment: string, id: string, patch: { name?: string; technology?: string; description?: string; icon?: string; perspectives?: Perspective[] }) => void

  // View management
  addView: (type: ViewType, scopeId?: string, title?: string, options?: { environment?: string }) => string
  deleteView: (key: string) => void
  /** Permanently remove saved layout for views not currently present. This is
   * explicit because absence during a DSL reparse may only be temporary. */
  pruneOrphanedViewLayout: () => void
  renameView: (key: string, title: string) => void
  duplicateView: (key: string) => string
  updateNodePosition: (nodeId: string, x: number, y: number) => void
  updateNodePositions: (updates: { id: string; x: number; y: number }[]) => void
  /** Fill in saved x/y for view elements that don't yet have positions. Used
   *  by Canvas to canonicalize the initial dagre layout so subsequent adds
   *  see existing nodes as "frozen" and don't trigger a full re-layout.
   *  Does NOT pin, push undo, or bump layoutVersion — purely a derivation. */
  syncAutoLayoutPositions: (viewKey: string, updates: Map<string, { x: number; y: number }>) => void

  // Undo/Redo
  undo: () => void
  redo: () => void
  canUndo: () => boolean
  canRedo: () => boolean
  /** Replace the whole workspace in place WITHOUT pushing an undo snapshot, fixing
   *  up active view / selection / scope. For batched rebuilds (e.g. the AI sweep's
   *  replay-from-baseline revert) where the surrounding batch owns the single undo
   *  entry. Not for general use — prefer mutators that record undo. */
  resetWorkspaceTo: (workspace: Workspace) => void

  // View element management
  /** Add an include rule (`*` or a Structurizr expression, as it will be
   *  written) to a static view; what it selects joins the view (TEA-326). */
  addViewRule: (viewKey: string, rule: string) => void
  /** Drop one of a view's include rules (`*` for `include *`), or with
   *  `kind` 'exclude' one of its exclude rules; what only an include rule
   *  selected leaves the view. */
  removeViewRule: (viewKey: string, rule: string, kind?: 'include' | 'exclude') => void
  /** Freeze: turn a view's rules into the list of elements they select now. */
  freezeViewRules: (viewKey: string) => void
  toggleElementInView: (viewKey: string, elementId: string) => void
  removeElementsFromView: (viewKey: string, ids: string[]) => void
  removeRelationshipFromView: (viewKey: string, relationshipId: string) => void
  restoreRelationshipToView: (viewKey: string, relationshipId: string) => void
  setLayoutDirection: (viewKey: string, direction: 'TB' | 'BT' | 'LR' | 'RL') => void
  /** Reset all node positions and optionally change layout direction in a single undo step */
  resetAndRelayout: (viewKey: string, direction?: 'TB' | 'BT' | 'LR' | 'RL') => void
  /** Lock or unlock elements in a view: locked nodes hold their position
   *  through Auto-arrange and can't be dragged. */
  setElementsLocked: (viewKey: string, ids: string[], locked: boolean) => void
  unlockAllInView: (viewKey: string) => void
  /** Lock or unlock a whole view's layout: Auto-arrange and direction changes
   *  become no-ops and nothing can be dragged. Element locks are unaffected. */
  setViewLocked: (viewKey: string, locked: boolean) => void
  /** Give a static or deployment view without `animation` steps a starter
   *  set (people, the view's subject, its data stores, the rest), so it can
   *  be built up. One undo step. Returns false when nothing was added: the
   *  view already has steps, is read-only, or has too few elements (TEA-412). */
  addStarterAnimation: (viewKey: string) => boolean

  // Layout epoch — increments on explicit relayout/direction change so Canvas can refit
  layoutVersion: number

  // Canvas settings
  setActiveTagFilter: (tags: string[]) => void
  toggleActiveTagFilter: (tag: string) => void
  setActiveStatusFilter: (statuses: ElementStatus[]) => void
  toggleActiveStatusFilter: (status: ElementStatus) => void
  setActiveTechFilter: (techs: string[]) => void
  toggleActiveTechFilter: (tech: string) => void
  setActiveTeamFilter: (teams: string[]) => void
  toggleActiveTeamFilter: (team: string) => void
  setActivePerspective: (name: string | null) => void
  toggleActivePerspective: (name: string) => void
  clearAllHighlightFilters: () => void
  /** Re-apply filters from `lastClearedHighlightFilters` and clear the stash. No-op if stash is null. */
  restoreHighlightFilters: () => void
  /** Drop the cleared-filters stash without restoring (user dismisses the affordance). */
  dismissClearedHighlightFiltersHint: () => void
  updateElementStyle: (style: import('@/types/model').ElementStyle) => void
  removeElementStyle: (tag: string) => void
  /** Find-or-create the relationship style for `style.tag` and merge in the patch. */
  updateRelationshipStyle: (style: import('@/types/model').RelationshipStyle) => void
  removeRelationshipStyle: (tag: string) => void
  renameTag: (oldTag: string, newTag: string) => void
  removeTagGlobal: (tag: string) => void
  toggleMinimap: () => void
  toggleSnapToGrid: () => void

  // Views panel (floating)
  viewsPanelOpen: boolean
  setViewsPanelOpen: (open: boolean) => void
  toggleViewsPanel: () => void

  // DSL code pane (floating right dock)
  codePanelOpen: boolean
  setCodePanelOpen: (open: boolean) => void
  toggleCodePanel: () => void

  // UI toggles
  toggleLeftPanel: () => void
  toggleRightPanel: () => void
  setLeftPanelOpen: (open: boolean) => void
  setRightPanelOpen: (open: boolean) => void
  setSearchOpen: (open: boolean) => void
  setCommandPaletteOpen: (open: boolean) => void
  canvasSettingsOpen: boolean
  setCanvasSettingsOpen: (open: boolean) => void
  /** BYOK AI assistant panel. `aiPanelFeature` selects which feature tab opens. */
  aiPanelOpen: boolean
  aiPanelFeature: AiFeatureId | null
  setAiPanelOpen: (open: boolean, feature?: AiFeatureId | null) => void
  clearAiPanelFeature: () => void
  aiPanelBusy: boolean
  setAiPanelBusy: (busy: boolean) => void
  batchApplying: boolean
  setBatchApplying: (on: boolean) => void
  aiSettingsOpen: boolean
  setAiSettingsOpen: (open: boolean) => void
  canvasGuideOpen: boolean
  setCanvasGuideOpen: (open: boolean) => void
  addElementPanelOpen: boolean
  setAddElementPanelOpen: (open: boolean) => void
  /** Which Highlighter facet's flyout is currently open above the bottom bar.
   *  Null when no flyout is showing (bar still visible at minimal size). */
  highlighterOpenFacet: HighlighterFacet | null
  setHighlighterOpenFacet: (facet: HighlighterFacet | null) => void
  tagFilterMode: 'any' | 'all'
  statusFilterMode: 'any' | 'all'
  techFilterMode: 'any' | 'all'
  teamFilterMode: 'any' | 'all'
  setTagFilterMode: (mode: 'any' | 'all') => void
  setStatusFilterMode: (mode: 'any' | 'all') => void
  setTechFilterMode: (mode: 'any' | 'all') => void
  setTeamFilterMode: (mode: 'any' | 'all') => void
  createViewDialogOpen: boolean
  /** Import PlantUML / Mermaid dialog (TEA-255), opened from the menu or palette. */
  importDialogOpen: boolean
  setImportDialogOpen: (open: boolean) => void
  /** Workspace documentation dialog (TEA-336): the `!docs` / `!adrs` bundles. */
  docsDialogOpen: boolean
  setDocsDialogOpen: (open: boolean) => void
  setCreateViewDialogOpen: (open: boolean) => void
  /** Elements the impact panel is analysing, snapshotted when it opened.
   *  Null when the panel is closed. */
  impactTargetIds: string[] | null
  openImpactPanel: (ids: string[]) => void
  closeImpactPanel: () => void
  setPresentationMode: (on: boolean) => void

  // Dynamic view Flow Playback (transient UI state — never persisted or in undo)
  flowPlaybackActive: boolean
  flowPlaybackFrameIndex: number
  flowPlaybackPlaying: boolean
  flowPlaybackSpeedMs: number
  /** Restart from the first step when autoplay reaches the end. */
  flowPlaybackLoop: boolean
  startFlowPlayback: (frameIndex?: number, autoPlay?: boolean) => void
  stopFlowPlayback: () => void
  setFlowPlaybackFrame: (frameIndex: number) => void
  setFlowPlaybackPlaying: (playing: boolean) => void
  toggleFlowPlaybackPlaying: () => void
  nextFlowPlaybackFrame: (fromTimer?: boolean) => void
  prevFlowPlaybackFrame: () => void
  setFlowPlaybackSpeedMs: (ms: number) => void
  setFlowPlaybackLoop: (loop: boolean) => void
}
