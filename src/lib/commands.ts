import { creatableTypes, editingView } from '@/lib/zoom/editing'
import { getActiveCamera } from '@/lib/activeCamera'
import type { LucideIcon } from 'lucide-react'
import {
  UserRound, Globe, Box, Puzzle, Layers, Blocks, Undo2, Redo2, Trash2,
  MousePointer, LayoutDashboard, Maximize2, ZoomIn, ZoomOut,
  LayoutGrid, Search, Save, Settings, Monitor,
  Presentation, FolderOpen, Image, FileCode, Copy, Plus,
  Highlighter, MousePointerClick, RotateCcw, CircleHelp, Sparkles, Radar, Eye, EyeOff, FileInput, FolderDown, BookOpen,
  Play, Pause, SkipForward, SkipBack, Square, FolderSearch,
} from 'lucide-react'
import { useWorkspaceStore, getActiveView, getAllViews, isFocalScopeElement } from '@/store/workspace'
import { computeCascadeImpact, orphanedLayoutViewKeys } from '@/store/workspace-helpers'
import { formatImpactSummary } from '@/lib/impactMessage'
import { serializeRoot } from '@/lib/includeWriteback'
import { saveDSLFile, writeSidecarToHandle } from '@/lib/fileIO'
import { downloadFile, downloadBlob, exportCanvasAsPNG, exportCanvasAsSVG } from '@/lib/exportUtils'
import { loadTechIconCatalog, settleTechIcons } from '@/lib/techIcons/loader'
import { extractSidecar, serializeSidecar } from '@/lib/sidecar'
import { fitContentNodesToViewport } from '@/lib/fitViewport'
import { announce } from '@/lib/announce'
import { useSettingsStore } from '@/store/settings'
import { THEMES, THEME_CANVAS_BACKGROUNDS } from '@/lib/themes'
import { workspacePerspectiveNames } from '@/lib/perspectives'
import { buildFlowFrames, buildPlaybackFrames } from '@/lib/flowPlayback'
import { starterAnimationSteps } from '@/lib/buildUpPlayback'
import { exportDynamicViewAsMermaid, exportDynamicViewAsPlantUml } from '@/lib/sequenceExport'
import type { ReactFlowInstance } from '@xyflow/react'

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)
const mod = isMac ? '⌘' : 'Ctrl+'

export interface Command {
  id: string
  label: string
  category: 'create' | 'edit' | 'view' | 'export' | 'navigation' | 'ai'
  icon: LucideIcon
  shortcut?: string
  keywords?: string[]
  when?: () => boolean
  execute: () => void | Promise<void>
}

export function getCommands(reactFlow: ReactFlowInstance | null): Command[] {
  const store = () => useWorkspaceStore.getState()
  // A dynamic view plays its flow; a static view builds up from its
  // animation steps.
  const activeKind = store().workspace && store().activeViewKey
    ? getActiveView(store().workspace!, store().activeViewKey!)?.type
    : undefined
  const playbackNoun = activeKind && activeKind !== 'dynamic' ? 'Build-up' : 'Flow'

  const commands: Command[] = [
    // ─── Create ──────────────────────────────────────────
    {
      id: 'import-foreign',
      label: 'Import PlantUML / Mermaid',
      category: 'create',
      icon: FileInput,
      keywords: ['import', 'plantuml', 'puml', 'mermaid', 'c4', 'convert'],
      when: () => !!store().workspace,
      execute: () => { store().setImportDialogOpen(true) },
    },
    {
      id: 'open-docs',
      label: 'Open documentation',
      category: 'view',
      icon: BookOpen,
      keywords: ['docs', 'documentation', 'adr', 'decision', 'record', 'markdown', 'okf'],
      when: () => !!store().workspace,
      execute: () => { store().setDocsDialogOpen(true) },
    },
    {
      id: 'add-person',
      label: 'Add Person',
      category: 'create',
      icon: UserRound,
      shortcut: '⇧P',
      keywords: ['new', 'person', 'user', 'actor'],
      when: () => {
        const s = store()
        return !!s.workspace && creatableTypes(s.workspace, s.activeViewKey, s.rendererMode, s.selectedElementIds).canCreatePerson
      },
      execute: () => { store().addPerson('New Person') },
    },
    {
      id: 'add-system',
      label: 'Add Software System',
      category: 'create',
      icon: Globe,
      shortcut: '⇧S',
      keywords: ['new', 'system', 'software'],
      when: () => {
        const s = store()
        return !!s.workspace && creatableTypes(s.workspace, s.activeViewKey, s.rendererMode, s.selectedElementIds).canCreateSystem
      },
      execute: () => { store().addSoftwareSystem('New System') },
    },
    {
      id: 'add-container',
      label: 'Add Container',
      category: 'create',
      icon: Box,
      shortcut: '⇧C',
      keywords: ['new', 'container', 'service', 'database'],
      when: () => {
        const s = store()
        return !!s.workspace && creatableTypes(s.workspace, s.activeViewKey, s.rendererMode, s.selectedElementIds).canCreateContainer !== null
      },
      execute: () => {
        const s = store()
        if (!s.workspace) return
        const ct = creatableTypes(s.workspace, s.activeViewKey, s.rendererMode, s.selectedElementIds)
        if (ct.canCreateContainer) s.addContainer(ct.canCreateContainer, 'New Container')
      },
    },
    {
      id: 'add-component',
      label: 'Add Component',
      category: 'create',
      icon: Puzzle,
      shortcut: '⇧O',
      keywords: ['new', 'component', 'module'],
      when: () => {
        const s = store()
        return !!s.workspace && creatableTypes(s.workspace, s.activeViewKey, s.rendererMode, s.selectedElementIds).canCreateComponent !== null
      },
      execute: () => {
        const s = store()
        if (!s.workspace) return
        const ct = creatableTypes(s.workspace, s.activeViewKey, s.rendererMode, s.selectedElementIds)
        if (ct.canCreateComponent) s.addComponent(ct.canCreateComponent, 'New Component')
      },
    },
    {
      id: 'group-selected',
      label: 'Group Selected Elements',
      category: 'create',
      icon: Layers,
      shortcut: '⇧G',
      keywords: ['group', 'combine'],
      when: () => store().selectedElementIds.length >= 2,
      execute: () => {
        const s = store()
        s.addGroup('New Group', s.selectedElementIds)
      },
    },

    // ─── Edit ────────────────────────────────────────────
    {
      id: 'undo',
      label: 'Undo',
      category: 'edit',
      icon: Undo2,
      shortcut: `${mod}Z`,
      when: () => store().canUndo(),
      execute: () => store().undo(),
    },
    {
      id: 'redo',
      label: 'Redo',
      category: 'edit',
      icon: Redo2,
      shortcut: `${mod}⇧Z`,
      when: () => store().canRedo(),
      execute: () => store().redo(),
    },
    {
      id: 'duplicate-selected',
      label: 'Duplicate Selected',
      category: 'edit',
      icon: Copy,
      shortcut: `${mod}D`,
      keywords: ['duplicate', 'copy', 'clone'],
      when: () => store().selectedElementIds.length > 0,
      execute: () => { store().duplicateElements(store().selectedElementIds) },
    },
    {
      id: 'delete-selected',
      label: 'Delete Selected from model',
      category: 'edit',
      icon: Trash2,
      shortcut: '⇧⌫',
      keywords: ['remove', 'delete'],
      when: () => store().selectedElementIds.length > 0 || store().selectedRelationshipId !== null,
      execute: () => {
        const s = store()
        if (s.selectedRelationshipId) {
          s.confirmDelete('Delete this relationship?', () => s.deleteRelationship(s.selectedRelationshipId!))
          return
        }
        if (!s.workspace || !s.activeViewKey) return
        const ids = s.selectedElementIds.filter(
          (id) => s.rendererMode === 'zoom' || !isFocalScopeElement(s.workspace!, s.activeViewKey!, id),
        )
        if (ids.length === 0) return
        const impact = computeCascadeImpact(s.workspace, ids)
        s.confirmDelete(
          { message: formatImpactSummary(impact), impact, targetIds: ids },
          () => s.deleteElements(ids),
        )
      },
    },
    {
      id: 'remove-selected-from-view',
      label: 'Remove selected from view',
      category: 'edit',
      icon: EyeOff,
      shortcut: '⌫',
      keywords: ['remove', 'hide', 'exclude', 'view'],
      when: () => {
        const s = store()
        if (s.selectedRelationshipId === null || s.activeViewKey === null || !s.workspace) return false
        const view = getActiveView(s.workspace, s.activeViewKey)
        // Only a relationship the view lists can be hidden from it: an arrow
        // an `include *` view draws as implied by it is not one (#230).
        return !!view && !['dynamic', 'deployment'].includes(view.type)
          && view.relationships.some((r) => r.id === s.selectedRelationshipId)
      },
      execute: () => {
        const s = store()
        if (s.activeViewKey && s.selectedRelationshipId) {
          s.removeRelationshipFromView(s.activeViewKey, s.selectedRelationshipId)
        }
      },
    },
    {
      id: 'impact-of-removal',
      label: 'What breaks if I remove this?',
      category: 'edit',
      icon: Radar,
      keywords: ['impact', 'blast', 'radius', 'remove', 'delete', 'dependents', 'risk', 'what if'],
      when: () => store().selectedElementIds.length > 0,
      execute: () => { store().openImpactPanel(store().selectedElementIds) },
    },
    {
      id: 'select-all',
      label: 'Select All',
      category: 'edit',
      icon: MousePointer,
      shortcut: `${mod}A`,
      keywords: ['select', 'all'],
      when: () => {
        const s = store()
        if (!s.workspace || !s.activeViewKey) return false
        const view = editingView(s.workspace, s.activeViewKey, s.rendererMode)
        return !!view && view.elements.length > 0
      },
      execute: () => {
        const s = store()
        if (s.rendererMode === 'zoom') { s.selectElements(getActiveCamera()?.getNodes?.().map(n => n.id) ?? []); return }
        if (!s.workspace || !s.activeViewKey) return
        const view = editingView(s.workspace, s.activeViewKey, s.rendererMode)
        if (view) s.selectElements(view.elements.map(e => e.id))
      },
    },

    // ─── View ────────────────────────────────────────────
    {
      id: 'zoom-to-fit',
      label: 'Zoom to Fit',
      category: 'view',
      icon: Maximize2,
      shortcut: '0',
      keywords: ['fit', 'zoom', 'reset'],
      execute: () => { if (getActiveCamera()) getActiveCamera()!.fit(); else fitContentNodesToViewport(reactFlow) },
    },
    {
      id: 'zoom-in',
      label: 'Zoom In',
      category: 'view',
      icon: ZoomIn,
      shortcut: '+',
      execute: () => { if (getActiveCamera()) getActiveCamera()!.zoomBy(1.25); else reactFlow?.zoomIn({ duration: 200 }) },
    },
    {
      id: 'zoom-out',
      label: 'Zoom Out',
      category: 'view',
      icon: ZoomOut,
      shortcut: '−',
      execute: () => { if (getActiveCamera()) getActiveCamera()!.zoomBy(1 / 1.25); else reactFlow?.zoomOut({ duration: 200 }) },
    },
    {
      id: 'auto-arrange',
      label: 'Auto-Arrange',
      category: 'view',
      icon: LayoutDashboard,
      keywords: ['layout', 'arrange', 'organize'],
      shortcut: `${mod}⇧L`,
      when: () => !!store().activeViewKey,
      execute: () => {
        const s = store()
        if (!s.activeViewKey) return
        s.resetAndRelayout(s.activeViewKey)
        setTimeout(() => fitContentNodesToViewport(reactFlow), 120)
      },
    },
    {
      id: 'toggle-highlighter',
      label: 'Toggle Highlighter',
      category: 'view',
      icon: Highlighter,
      shortcut: 'H',
      keywords: ['filter', 'highlight', 'tag', 'tech', 'team', 'status'],
      when: () => !!store().workspace,
      execute: () => {
        const s = store()
        s.setHighlighterOpenFacet(s.highlighterOpenFacet ? null : 'tags')
      },
    },
    {
      id: 'restore-cleared-highlight-filters',
      label: 'Restore Highlighter Filters from Previous View',
      category: 'view',
      icon: RotateCcw,
      keywords: ['restore', 'highlight', 'filter', 'previous', 'undo'],
      when: () => !!store().lastClearedHighlightFilters,
      execute: () => store().restoreHighlightFilters(),
    },
    {
      id: 'toggle-multi-select',
      label: 'Toggle Multi-Select Mode',
      category: 'edit',
      icon: MousePointerClick,
      shortcut: 'M',
      keywords: ['multi', 'select', 'tap', 'multiple'],
      when: () => !!store().workspace,
      execute: () => store().setMultiSelectMode(!store().multiSelectMode),
    },
    {
      id: 'toggle-views-panel',
      label: 'Toggle Views Panel',
      category: 'view',
      icon: LayoutGrid,
      keywords: ['views', 'panel', 'sidebar'],
      execute: () => store().toggleViewsPanel(),
    },
    {
      id: 'toggle-code-pane',
      label: 'Toggle DSL Code Pane',
      category: 'view',
      icon: FileCode,
      shortcut: `${mod}E`,
      keywords: ['dsl', 'code', 'editor', 'structurizr', 'text', 'source'],
      when: () => !!store().workspace,
      execute: () => store().toggleCodePanel(),
    },
    {
      id: 'toggle-watch-mode',
      label: 'Watch Mode',
      category: 'view',
      icon: store().watchDisk ? Eye : EyeOff,
      keywords: ['watch', 'disk', 'reload', 'file', 'sync', 'external', 'git'],
      when: () => !!store().workspace,
      execute: () => {
        const s = store()
        s.toggleWatchDisk()
        announce(store().watchDisk ? 'Watch mode on — reloads when the file changes on disk' : 'Watch mode off')
      },
    },
    {
      id: 'new-view',
      label: 'New View',
      category: 'view',
      icon: Plus,
      keywords: ['create', 'add', 'view', 'diagram', 'new'],
      when: () => !!store().workspace,
      execute: () => store().setCreateViewDialogOpen(true),
    },
    {
      id: 'duplicate-view',
      label: 'Duplicate Current View',
      category: 'view',
      icon: Copy,
      keywords: ['duplicate', 'clone', 'copy', 'view'],
      when: () => !!store().workspace && !!store().activeViewKey,
      execute: () => {
        const s = store()
        if (s.activeViewKey) s.duplicateView(s.activeViewKey)
      },
    },
    {
      id: 'clean-up-orphaned-layout',
      label: 'Clean Up Orphaned View Layout',
      category: 'view',
      icon: Trash2,
      keywords: ['cleanup', 'orphan', 'layout', 'sidecar', 'positions', 'prune'],
      when: () => {
        const workspace = store().workspace
        return !!workspace && orphanedLayoutViewKeys(workspace).length > 0
      },
      execute: () => {
        const s = store()
        if (!s.workspace) return
        const keys = orphanedLayoutViewKeys(s.workspace)
        if (keys.length === 0) return
        const noun = keys.length === 1 ? 'entry' : 'entries'
        s.confirmDelete(
          {
            message: `Permanently delete ${keys.length} orphaned layout ${noun}? These views are not currently in the DSL and will lose their saved positions if restored:`,
            details: keys,
          },
          () => {
            store().pruneOrphanedViewLayout()
            announce(`Deleted ${keys.length} orphaned layout ${noun}`)
          },
        )
      },
    },
    {
      id: 'toggle-minimap',
      label: 'Toggle Minimap',
      category: 'view',
      icon: Monitor,
      keywords: ['minimap', 'overview'],
      execute: () => store().toggleMinimap(),
    },
    {
      id: 'toggle-snap-to-grid',
      label: 'Toggle Snap to Grid',
      category: 'view',
      icon: LayoutDashboard,
      keywords: ['snap', 'grid', 'align'],
      execute: () => store().toggleSnapToGrid(),
    },
    {
      id: 'presentation-mode',
      label: 'Presentation Mode',
      category: 'view',
      icon: Presentation,
      shortcut: 'P',
      keywords: ['fullscreen', 'present', 'focus'],
      execute: () => {
        const s = store()
        s.setPresentationMode(!s.presentationMode)
      },
    },
    {
      id: 'play-flow',
      label: store().flowPlaybackPlaying ? `Pause ${playbackNoun}` : `Play ${playbackNoun}`,
      category: 'view',
      icon: store().flowPlaybackPlaying ? Pause : Play,
      shortcut: store().flowPlaybackActive ? 'Space' : undefined,
      keywords: ['play', 'flow', 'playback', 'dynamic', 'step', 'animate', 'animation', 'build', 'walkthrough', 'sequence'],
      when: () => {
        const s = store()
        if (!s.workspace || !s.activeViewKey) return false
        const view = getActiveView(s.workspace, s.activeViewKey)
        return buildPlaybackFrames(s.workspace, view).length > 0
      },
      execute: () => {
        const s = store()
        if (s.flowPlaybackActive) s.toggleFlowPlaybackPlaying()
        else s.startFlowPlayback(0, true)
      },
    },
    {
      id: 'add-starter-animation',
      label: 'Build Up View: Add Starter Steps',
      category: 'view',
      icon: Blocks,
      keywords: ['animation', 'build', 'build-up', 'steps', 'starter', 'animate', 'structurizr'],
      when: () => {
        const s = store()
        if (!s.workspace || !s.activeViewKey || s.flowPlaybackActive) return false
        const view = getActiveView(s.workspace, s.activeViewKey)
        if (!view || view.type === 'dynamic' || (view.animation?.length ?? 0) > 0) return false
        return starterAnimationSteps(s.workspace, view).length >= 2
      },
      execute: () => {
        const s = store()
        if (s.activeViewKey && s.addStarterAnimation(s.activeViewKey)) s.startFlowPlayback(0, false)
      },
    },
    {
      id: 'next-flow-step',
      label: `Next ${playbackNoun} Step`,
      category: 'view',
      icon: SkipForward,
      shortcut: store().flowPlaybackActive ? '→' : undefined,
      keywords: ['next', 'flow', 'step', 'playback', 'dynamic', 'forward', 'animation', 'build'],
      when: () => {
        const s = store()
        if (!s.workspace || !s.activeViewKey) return false
        const view = getActiveView(s.workspace, s.activeViewKey)
        return buildPlaybackFrames(s.workspace, view).length > 0
      },
      execute: () => store().nextFlowPlaybackFrame(),
    },
    {
      id: 'prev-flow-step',
      label: `Previous ${playbackNoun} Step`,
      category: 'view',
      icon: SkipBack,
      shortcut: '←',
      keywords: ['previous', 'prev', 'back', 'flow', 'step', 'playback', 'dynamic'],
      when: () => store().flowPlaybackActive,
      execute: () => store().prevFlowPlaybackFrame(),
    },
    {
      id: 'exit-flow-playback',
      label: `Exit ${playbackNoun} Playback`,
      category: 'view',
      icon: Square,
      shortcut: 'Esc',
      keywords: ['exit', 'stop', 'close', 'reset', 'flow', 'playback', 'show all'],
      when: () => store().flowPlaybackActive,
      execute: () => store().stopFlowPlayback(),
    },
    {
      id: 'canvas-settings',
      label: 'Canvas Settings',
      category: 'view',
      icon: Settings,
      keywords: ['settings', 'preferences', 'config'],
      execute: () => { store().setCanvasSettingsOpen(true) },
    },
    {
      id: 'canvas-guide',
      label: 'Canvas Guide',
      category: 'view',
      icon: CircleHelp,
      keywords: ['help', 'tutorial', 'walkthrough', 'how to', 'getting started'],
      when: () => !!store().workspace,
      execute: () => { store().setCanvasGuideOpen(true) },
    },

    // ─── Navigation ──────────────────────────────────────
    {
      id: 'open-search',
      label: 'Search Elements & Views',
      category: 'navigation',
      icon: Search,
      shortcut: `${mod}F`,
      keywords: ['search', 'find', 'filter'],
      execute: () => store().setSearchOpen(true),
    },
    {
      id: 'navigate-back',
      label: 'Navigate Back',
      category: 'navigation',
      icon: FolderOpen,
      keywords: ['back', 'previous', 'parent'],
      when: () => store().viewHistory.length > 0,
      execute: () => store().navigateBack(),
    },
    {
      id: 'close-workspace',
      label: 'Close Workspace',
      category: 'navigation',
      icon: FolderOpen,
      keywords: ['close', 'home', 'welcome'],
      execute: () => store().closeWorkspace(),
    },

    // ─── Export ──────────────────────────────────────────
    {
      id: 'save',
      label: 'Save',
      category: 'export',
      icon: Save,
      shortcut: `${mod}S`,
      keywords: ['save', 'write'],
      execute: async () => {
        // The object that is written, not the workspace as it is when the write
        // ends: an edit made while the write was in flight is still unsaved (TEA-362).
        const written = store().workspace
        if (!written) return
        try {
          const dsl = serializeRoot(written)
          if (!await saveDSLFile(dsl, `${written.name ?? 'workspace'}.dsl`)) return
          const sidecar = extractSidecar(written) ?? { version: 1 as const, views: {} }
          await writeSidecarToHandle(serializeSidecar(sidecar))
          store().markWorkspaceSaved(written)
        } catch (error) {
          announce(error instanceof Error ? error.message : 'Save failed')
        }
      },
    },
    {
      id: 'export-dsl',
      label: 'Export as Structurizr DSL',
      category: 'export',
      icon: FileCode,
      keywords: ['export', 'dsl', 'structurizr'],
      execute: async () => {
        const s = store()
        if (!s.workspace) return
        try {
          await saveDSLFile(serializeRoot(s.workspace), `${s.workspace.name ?? 'workspace'}.dsl`)
        } catch (error) {
          announce(error instanceof Error ? error.message : 'Export failed')
        }
      },
    },
    {
      id: 'export-html',
      label: 'Export as interactive HTML',
      category: 'export',
      icon: FileCode,
      keywords: ['export', 'html', 'share', 'standalone', 'offline', 'wiki', 'interactive'],
      when: () => !!store().workspace,
      execute: async () => {
        const s = store()
        if (!s.workspace) return
        try {
          // Loaded on demand — the standalone viewer pulls in the layout engine.
          const { exportWorkspaceAsHtml, htmlExportFilename } = await import('@/lib/htmlExport')
          const theme = useSettingsStore.getState().colorTheme
          const techIcons = (await loadTechIconCatalog()) ?? undefined
          const html = exportWorkspaceAsHtml(s.workspace, {
            techIcons,
            themeStyles: THEMES[theme],
            background: THEME_CANVAS_BACKGROUNDS[theme] ?? undefined,
            generator: `c4hero ${__APP_VERSION__}`,
          })
          downloadFile(html, htmlExportFilename(s.workspace), 'text/html')
          announce('Exported interactive HTML')
        } catch (error) {
          announce(error instanceof Error ? error.message : 'Export failed')
        }
      },
    },
    {
      id: 'export-okf',
      label: 'Export as OKF knowledge bundle',
      category: 'export',
      icon: FolderDown,
      keywords: ['export', 'okf', 'knowledge', 'bundle', 'markdown', 'docs', 'agent', 'llm'],
      when: () => !!store().workspace,
      execute: async () => {
        const s = store()
        if (!s.workspace) return
        try {
          const { runOkfExport } = await import('@/lib/okfExportFlow')
          // Folder where the picker exists (Chromium), zip download elsewhere.
          const message = await runOkfExport(s.workspace, 'folder', `c4hero ${__APP_VERSION__}`)
          if (message) announce(message)
        } catch (error) {
          announce(error instanceof Error ? error.message : 'Export failed')
        }
      },
    },
    {
      id: 'export-png',
      label: 'Export as PNG',
      category: 'export',
      icon: Image,
      keywords: ['export', 'png', 'image', 'screenshot'],
      execute: async () => {
        const s = store()
        if (!s.workspace) return
        const blob = await exportCanvasAsPNG()
        if (blob) downloadBlob(blob, `${s.workspace.name ?? 'workspace'}.png`)
      },
    },
    {
      id: 'export-svg',
      label: 'Export as SVG',
      category: 'export',
      icon: Image,
      keywords: ['export', 'svg', 'vector'],
      execute: async () => {
        const s = store()
        if (!s.workspace) return
        await settleTechIcons()
        const svg = exportCanvasAsSVG()
        if (svg) downloadFile(svg, `${s.workspace.name ?? 'workspace'}.svg`, 'image/svg+xml')
      },
    },
    {
      id: 'copy-sequence-mermaid',
      label: 'Copy Sequence Diagram (Mermaid)',
      category: 'export',
      icon: Copy,
      keywords: ['copy', 'export', 'mermaid', 'sequence', 'dynamic', 'diagram', 'steps'],
      when: () => {
        const s = store()
        if (!s.workspace || !s.activeViewKey) return false
        const view = getActiveView(s.workspace, s.activeViewKey)
        return buildFlowFrames(s.workspace, view).length > 0
      },
      execute: async () => {
        const s = store()
        if (!s.workspace || !s.activeViewKey) return
        const view = getActiveView(s.workspace, s.activeViewKey)
        if (!view) return
        const mermaid = exportDynamicViewAsMermaid(s.workspace, view)
        try {
          await navigator.clipboard.writeText(mermaid)
          announce('Copied Mermaid sequence diagram to clipboard')
        } catch {
          downloadFile(mermaid, `${view.key || 'sequence'}.mmd`, 'text/plain')
          announce('Downloaded Mermaid sequence diagram')
        }
      },
    },
    {
      id: 'copy-sequence-plantuml',
      label: 'Copy Sequence Diagram (PlantUML)',
      category: 'export',
      icon: Copy,
      keywords: ['copy', 'export', 'plantuml', 'puml', 'sequence', 'dynamic', 'diagram', 'steps'],
      when: () => {
        const s = store()
        if (!s.workspace || !s.activeViewKey) return false
        const view = getActiveView(s.workspace, s.activeViewKey)
        return buildFlowFrames(s.workspace, view).length > 0
      },
      execute: async () => {
        const s = store()
        if (!s.workspace || !s.activeViewKey) return
        const view = getActiveView(s.workspace, s.activeViewKey)
        if (!view) return
        const puml = exportDynamicViewAsPlantUml(s.workspace, view)
        try {
          await navigator.clipboard.writeText(puml)
          announce('Copied PlantUML sequence diagram to clipboard')
        } catch {
          downloadFile(puml, `${view.key || 'sequence'}.puml`, 'text/plain')
          announce('Downloaded PlantUML sequence diagram')
        }
      },
    },
  ]

  // ─── AI assistant (BYOK) ───────────────────────────────
  commands.push(
    {
      id: 'ai-compose',
      label: 'AI: Describe — build or change the model…',
      category: 'ai',
      icon: Sparkles,
      keywords: ['ai', 'describe', 'generate', 'create', 'edit', 'change', 'modify', 'prompt'],
      execute: () => store().setAiPanelOpen(true, 'compose'),
    },
    {
      id: 'ai-interview',
      label: 'AI: Interview me about this view…',
      category: 'ai',
      icon: Sparkles,
      keywords: ['ai', 'interview', 'questions', 'voice', 'fill', 'gather'],
      when: () => !!store().workspace,
      execute: () => store().setAiPanelOpen(true, 'interview'),
    },
    {
      id: 'ai-review',
      label: 'AI: Review & tidy up the model…',
      category: 'ai',
      icon: Sparkles,
      keywords: ['ai', 'review', 'critique', 'feedback', 'audit', 'describe', 'tidy', 'fix'],
      when: () => !!store().workspace,
      execute: () => store().setAiPanelOpen(true, 'review'),
    },
    {
      id: 'ai-scan',
      label: 'From your code: propose containers from a repository…',
      category: 'ai',
      icon: FolderSearch,
      keywords: ['ai', 'scan', 'repository', 'repo', 'code', 'import', 'manifest', 'package.json', 'docker', 'compose', 'containers'],
      when: () => !!store().workspace,
      execute: () => store().setAiPanelOpen(true, 'scan'),
    },
    {
      id: 'ai-adr',
      label: 'AI: Draft ADR…',
      category: 'ai',
      icon: Sparkles,
      keywords: ['ai', 'adr', 'decision', 'record', 'document'],
      execute: () => store().setAiPanelOpen(true, 'adr'),
    },
    {
      id: 'ai-settings',
      label: 'AI: Settings…',
      category: 'ai',
      icon: Settings,
      keywords: ['ai', 'settings', 'api key', 'byok', 'anthropic', 'model'],
      execute: () => store().setAiSettingsOpen(true),
    },
  )

  // ─── Dynamic view navigation & perspective lens commands ─
  const s = store()
  if (s.workspace) {
    commands.push({
      id: 'open-perspective-lens',
      label: 'Perspective Lens…',
      category: 'view',
      icon: Eye,
      keywords: ['perspective', 'lens', 'security', 'cost', 'performance', 'highlight', 'filter'],
      execute: () => {
        const cur = store().highlighterOpenFacet
        store().setHighlighterOpenFacet(cur === 'perspectives' ? null : 'perspectives')
      },
    })
    if (s.activePerspective) {
      commands.push({
        id: 'clear-perspective-lens',
        label: `Clear Perspective Lens (${s.activePerspective})`,
        category: 'view',
        icon: EyeOff,
        keywords: ['perspective', 'lens', 'clear', 'off', 'reset'],
        execute: () => store().setActivePerspective(null),
      })
    }
    for (const name of workspacePerspectiveNames(s.workspace)) {
      const isActive = s.activePerspective?.toLowerCase() === name.toLowerCase()
      commands.push({
        id: `perspective-${name.toLowerCase()}`,
        label: isActive ? `Turn off lens: ${name}` : `Perspective lens: ${name}`,
        category: 'view',
        icon: isActive ? EyeOff : Eye,
        keywords: ['perspective', 'lens', 'highlight', name.toLowerCase()],
        execute: () => store().toggleActivePerspective(name),
      })
    }
    for (const view of getAllViews(s.workspace)) {
      commands.push({
        id: `view-${view.key}`,
        label: `Go to: ${view.title ?? view.key}`,
        category: 'navigation',
        icon: LayoutGrid,
        keywords: ['view', 'navigate', 'switch', view.type],
        when: () => store().activeViewKey !== view.key,
        execute: () => store().setActiveView(view.key),
      })
    }
  }

  return commands
}

const CATEGORY_ORDER: Command['category'][] = ['ai', 'create', 'edit', 'view', 'navigation', 'export']
const CATEGORY_LABELS: Record<Command['category'], string> = {
  ai: 'AI',
  create: 'Create',
  edit: 'Edit',
  view: 'View',
  navigation: 'Navigation',
  export: 'Export',
}

export { CATEGORY_ORDER, CATEGORY_LABELS }
