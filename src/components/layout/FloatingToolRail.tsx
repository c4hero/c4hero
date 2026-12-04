import { forwardRef, useEffect, useMemo, useRef, useState } from 'react'
import { useEscapeKey } from '@/hooks/useEscapeKey'
import { useReactFlow } from '@xyflow/react'
import { useWorkspaceStore, getActiveView } from '@/store/workspace'
import type { LayoutDirection, Workspace } from '@/types/model'
import {
  Plus,
  ArrowDown,
  ArrowUp,
  ArrowRight,
  ArrowLeft,
  LayoutDashboard,
  Maximize2,
  ScanSearch,
  Settings,
  MousePointerClick,
  Sparkles,
  Lock,
  LockOpen,
  Play,
  Blocks,
} from 'lucide-react'
import { buildPlaybackFrames } from '@/lib/flowPlayback'
import { buildUpElementNames, starterAnimationSteps } from '@/lib/buildUpPlayback'
import { isReadOnlySource } from '@/lib/includeWriteback'
import { useAiSettingsStore, isAiReady } from '@/store/ai-settings'
import { missingInfoGaps } from '@/lib/ai'
import { viewScopeIds } from '@/components/ai/sweepModel'
import { useArrowNav } from '@/hooks/useArrowNav'
import { useBreakpoint } from '@/hooks/useBreakpoint'
import { useFlyoutFocus } from '@/hooks/useFlyoutFocus'
import AddElementPanel from '@/components/layout/AddElementPanel'
import { fitContentNodesToViewport } from '@/lib/fitViewport'
import { getActiveCamera } from '@/lib/activeCamera'
import { editingView, supportsSemanticZoom } from '@/lib/zoom/editing'
import CanvasSettingsDialog from '@/components/settings/CanvasSettingsDialog'

const DIRECTION_ICONS: Record<LayoutDirection, React.ReactNode> = {
  TB: <ArrowDown size={14} />,
  BT: <ArrowUp size={14} />,
  LR: <ArrowRight size={14} />,
  RL: <ArrowLeft size={14} />,
}

const DIRECTION_LABELS: Record<LayoutDirection, string> = {
  TB: 'Top to bottom',
  BT: 'Bottom to top',
  LR: 'Left to right',
  RL: 'Right to left',
}

export default function FloatingToolRail() {
  const rendererMode = useWorkspaceStore(s => s.rendererMode)
  const workspace = useWorkspaceStore((s) => s.workspace)
  const activeViewKey = useWorkspaceStore((s) => s.activeViewKey)
  const resetAndRelayout = useWorkspaceStore((s) => s.resetAndRelayout)
  const unlockAllInView = useWorkspaceStore((s) => s.unlockAllInView)
  const setViewLocked = useWorkspaceStore((s) => s.setViewLocked)

  const setAiPanelOpen = useWorkspaceStore((s) => s.setAiPanelOpen)
  const setAiSettingsOpen = useWorkspaceStore((s) => s.setAiSettingsOpen)
  // The assistant renders on aiPanelOpen OR aiSettingsOpen, so the button must
  // reflect/toggle either — otherwise it can't dismiss a settings-opened panel.
  const aiOpen = useWorkspaceStore((s) => s.aiPanelOpen || s.aiSettingsOpen)
  const aiReady = useAiSettingsStore(isAiReady)
  // Launcher visibility. When off, the assistant is still reachable from the
  // command palette (I) and the app menu — hiding the button doesn't disable AI.
  const showLauncher = useAiSettingsStore((s) => s.enabled)
  const [aiHover, setAiHover] = useState(false)
  // Pending quick-fixes the assistant can resolve — surfaced as a count badge on
  // the AI button so the work waiting inside is visible without opening it.
  // Scoped to the *current view* (matching the assistant's default "this view"
  // scope), not the whole model.
  const pendingCount = useMemo(() => {
    if (!aiReady || !workspace) return 0
    const v = activeViewKey ? getActiveView(workspace, activeViewKey) : undefined
    return missingInfoGaps(workspace, viewScopeIds(v)).length
  }, [aiReady, workspace, activeViewKey])

  const reactFlow = useReactFlow()
  const breakpoint = useBreakpoint()
  // The tool rail is a vertical column on the left at desktop sizes and a
  // horizontal row near the bottom on phones. The Zoom-to-fit math needs
  // this signal so it reserves space on the correct edge — without it,
  // mobile fits leave the diagram squeezed into the bottom-right.
  const fitChromeSide = breakpoint === 'mobile' ? 'bottom' : 'left'
  const multiSelectMode = useWorkspaceStore((s) => s.multiSelectMode)
  const setMultiSelectMode = useWorkspaceStore((s) => s.setMultiSelectMode)
  const addPanelOpen = useWorkspaceStore((s) => s.addElementPanelOpen)
  const setAddPanelOpen = useWorkspaceStore((s) => s.setAddElementPanelOpen)
  const [arrangePanelOpen, setArrangePanelOpen] = useState(false)

  const canvasSettingsOpen = useWorkspaceStore((s) => s.canvasSettingsOpen)
  const setCanvasSettingsOpen = useWorkspaceStore((s) => s.setCanvasSettingsOpen)
  const flowPlaybackActive = useWorkspaceStore((s) => s.flowPlaybackActive)
  const startFlowPlayback = useWorkspaceStore((s) => s.startFlowPlayback)
  const stopFlowPlayback = useWorkspaceStore((s) => s.stopFlowPlayback)
  const addStarterAnimation = useWorkspaceStore((s) => s.addStarterAnimation)
  const buildUp = useMemo(() => buildUpState(workspace, activeViewKey), [workspace, activeViewKey])
  // A static view with no animation steps opens this instead of playing. It
  // belongs to the view it was opened on and lasts only while that view can
  // take starter steps: switching views, or the view gaining steps or losing
  // elements, closes it for good rather than hiding it until it comes back.
  const [buildUpPanelView, setBuildUpPanelView] = useState<string | null>(null)
  const buildUpPanelOpen = buildUpPanelView !== null && buildUpPanelView === activeViewKey && buildUp.canAddStarter
  if (buildUpPanelView !== null && !buildUpPanelOpen) setBuildUpPanelView(null)
  const buildUpFlyoutRef = useRef<HTMLDivElement>(null)
  const buildUpBtnRef = useRef<HTMLButtonElement>(null)

  const arrangeFlyoutRef = useRef<HTMLDivElement>(null)

  const addElementFlyoutRef = useRef<HTMLDivElement>(null)
  const addBtnRef = useRef<HTMLButtonElement>(null)
  const arrangeBtnRef = useRef<HTMLButtonElement>(null)
  useArrowNav(arrangeFlyoutRef)

  // Track which trigger to return focus to on close
  const lastOpenPanel = useRef<'add' | 'arrange' | 'align' | 'build-up' | null>(null)

  // Escape key closes any open flyout (active only while one is open), and
  // only that: the window-level Escape shortcut would otherwise go on to
  // clear the selection or go back to the previous view.
  useEscapeKey(addPanelOpen || arrangePanelOpen || buildUpPanelOpen, (e) => {
    e.stopPropagation()
    setAddPanelOpen(false)
    setArrangePanelOpen(false)
    setBuildUpPanelView(null)
  })

  // Outside-click closes any open flyout. Document-level listener works across
  // stacking contexts (the tool rail is z:50 like other floating UI, so a fixed
  // overlay inside it cannot catch clicks on sibling panels).
  useEffect(() => {
    if (!addPanelOpen && !arrangePanelOpen && !buildUpPanelOpen) return
    function handlePointerDown(e: PointerEvent) {
      const target = e.target as Node
      if (addPanelOpen) {
        const inFlyout = addElementFlyoutRef.current?.contains(target)
        const onTrigger = addBtnRef.current?.contains(target)
        if (!inFlyout && !onTrigger) setAddPanelOpen(false)
      }
      if (arrangePanelOpen) {
        const inFlyout = arrangeFlyoutRef.current?.contains(target)
        const onTrigger = arrangeBtnRef.current?.contains(target)
        if (!inFlyout && !onTrigger) setArrangePanelOpen(false)
      }
      if (buildUpPanelOpen) {
        const inFlyout = buildUpFlyoutRef.current?.contains(target)
        const onTrigger = buildUpBtnRef.current?.contains(target)
        if (!inFlyout && !onTrigger) setBuildUpPanelView(null)
      }
    }
    // Use pointerdown in the capture phase so nothing else can stop propagation
    // before we see the event.
    document.addEventListener('pointerdown', handlePointerDown, true)
    return () => document.removeEventListener('pointerdown', handlePointerDown, true)
  }, [addPanelOpen, arrangePanelOpen, buildUpPanelOpen, setAddPanelOpen, setArrangePanelOpen])

  // Focus management: move focus into flyout when opened, return to trigger when closed
  useFlyoutFocus(addPanelOpen, addElementFlyoutRef, addBtnRef, lastOpenPanel, 'add')
  useFlyoutFocus(arrangePanelOpen, arrangeFlyoutRef, arrangeBtnRef, lastOpenPanel, 'arrange')
  useFlyoutFocus(buildUpPanelOpen, buildUpFlyoutRef, buildUpBtnRef, lastOpenPanel, 'build-up')


  if (!workspace) return null
  // On phones the rail sits on the bottom edge, where the Flow Playback sheet
  // goes. Playback has its own controls (and its own exit), so step aside.
  if (breakpoint === 'mobile' && flowPlaybackActive) return null

  const view = editingView(workspace, activeViewKey, rendererMode)
  const currentDirection = view?.autoLayout?.direction ?? 'TB'
  const lockedCount = view?.elements.filter((el) => el.locked).length ?? 0
  const viewLocked = view?.locked === true
  const isDynamicView = view?.type === 'dynamic'
  const hasFlowSteps = isDynamicView && buildPlaybackFrames(workspace, view).length > 0
  const { activeView, isStaticView, hasAnimationSteps, hasOwnSteps, viewReadOnly, starterSteps, canAddStarter } = buildUp
  const buildUpTitle = flowPlaybackActive ? 'Exit build-up (Esc)'
    : hasAnimationSteps ? "Build up view: add this view's elements one animation step at a time"
    : canAddStarter ? 'Build up view: this view has no animation steps yet'
    : hasOwnSteps ? 'Build up view: add a second animation step to play this view'
    : viewReadOnly ? 'Build up view: this view is defined in a read-only file'
    : 'Build up view: needs at least two elements in the view'

  function handleAutoArrange(direction?: LayoutDirection) {
    if (!activeViewKey) return
    resetAndRelayout(activeViewKey, direction)
    setArrangePanelOpen(false)
    // Wait for the new layout to be applied (positions recomputed + nodes
    // re-measured) before fitting the viewport to the freshly arranged graph.
    setTimeout(() => { if (getActiveCamera()) getActiveCamera()!.fit(); else fitContentNodesToViewport(reactFlow) }, 120)
  }

  return (
    <>
    <div
      data-canvas-chrome="tool-rail-wrap"
      style={{
        position: 'fixed',
        left: 14,
        top: '50%',
        transform: 'translateY(-50%)',
        zIndex: 50,
        display: 'flex',
        flexDirection: 'column',
        // Stretch so the AI button matches the tool rail's width.
        alignItems: 'stretch',
        gap: 10,
      }}
    >
      {/* AI assistant — its own button above the tool rail, shown only when the
          launcher is enabled (Show AI assistant). Two states: a filled accent
          background while the dialog is open, and a status dot (green = key set,
          grey = needs setup). Hidden entirely when the launcher is turned off. */}
      {showLauncher && (
      <button
        type="button"
        className="glass-panel"
        title={aiOpen ? 'Hide AI assistant (I)' : aiReady ? 'AI assistant (I)' : 'AI assistant — set up your key (I)'}
        aria-label={pendingCount > 0 ? `AI assistant — ${pendingCount} pending` : 'AI assistant'}
        aria-pressed={aiOpen}
        data-active={aiOpen ? 'true' : undefined}
        onClick={() => {
          const s = useWorkspaceStore.getState()
          if (s.aiPanelOpen || s.aiSettingsOpen) { setAiPanelOpen(false); setAiSettingsOpen(false) }
          else setAiPanelOpen(true)
        }}
        onPointerEnter={() => setAiHover(true)}
        onPointerLeave={() => setAiHover(false)}
        style={{
          position: 'relative',
          minWidth: 44,
          height: 44,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          borderRadius: 'var(--radius-lg)',
          cursor: 'pointer',
          // Self-contained hover so it reads consistently: keep the glass fill
          // and brighten on hover. The shared hover-lift class instead *replaces*
          // the background, which made this standalone glass button flicker.
          transition: 'filter 0.12s ease, color 0.12s ease, background 0.12s ease',
          filter: aiHover ? 'brightness(1.18)' : undefined,
          // Open = solid accent fill with a dark icon (clearly "on"); closed =
          // accent icon when ready, muted when off.
          color: aiOpen ? 'var(--color-bg-primary)' : aiReady ? 'var(--color-accent)' : 'var(--color-text-muted)',
          background: aiOpen ? 'var(--color-accent)' : undefined,
          borderColor: aiOpen ? 'var(--color-accent)' : undefined,
        }}
      >
        <Sparkles size={18} style={{ pointerEvents: 'none' }} />
        {aiReady && pendingCount > 0 && !aiOpen ? (
          <span style={{ pointerEvents: 'none', position: 'absolute', top: -5, right: -5, minWidth: 18, height: 18, padding: '0 4px', borderRadius: 9, display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#22c55e', color: '#05300f', fontSize: 11, fontWeight: 800, lineHeight: 1, border: '2px solid var(--color-bg-primary)' }}>
            {pendingCount > 9 ? '9+' : pendingCount}
          </span>
        ) : (
          <span style={{ pointerEvents: 'none', position: 'absolute', top: 7, right: 7, width: 7, height: 7, borderRadius: '50%', background: aiReady ? '#22c55e' : 'var(--color-text-muted)', border: `2px solid ${aiOpen ? 'var(--color-accent)' : 'var(--glass-bg-heavy)'}` }} />
        )}
      </button>
      )}

    <div
      className="glass-panel"
      role="toolbar"
      aria-label="Canvas tools"
      data-canvas-fit-chrome={fitChromeSide}
      data-canvas-chrome="tool-rail"
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        padding: '8px 0',
        borderRadius: 'var(--radius-xl)',
      }}
    >
      {/* Add element */}
      <div style={{ position: 'relative' }}>
        <RailBtn
          ref={addBtnRef}
          icon={<Plus size={16} />}
          label="Add element"
          active={addPanelOpen}
          expanded={addPanelOpen}
          onClick={() => { setAddPanelOpen(!addPanelOpen); setArrangePanelOpen(false); setBuildUpPanelView(null) }}
        />
        {addPanelOpen && breakpoint !== 'mobile' && (
          <div ref={addElementFlyoutRef}>
            <AddElementPanel onClose={() => setAddPanelOpen(false)} />
          </div>
        )}
      </div>

      <RailSep />
      {isDynamicView ? (
        <RailBtn
          icon={<Play size={16} />}
          label={flowPlaybackActive ? 'Exit flow playback' : 'Play flow'}
          disabled={!hasFlowSteps}
          title={hasFlowSteps ? (flowPlaybackActive ? 'Exit flow playback (Esc)' : 'Step through dynamic view interactions') : 'Add steps to play this flow'}
          active={flowPlaybackActive}
          onClick={() => {
            if (flowPlaybackActive) stopFlowPlayback()
            else startFlowPlayback(0, false)
          }}
        />
      ) : (
        <RailBtn
          icon={<ScanSearch size={16} />}
          label="Zoom"
          disabled={!supportsSemanticZoom(activeViewKey ? getActiveView(workspace, activeViewKey) : undefined)}
          title="Zoom inside systems and containers (static C4 views)"
          active={rendererMode === 'zoom'}
          onClick={() => useWorkspaceStore.getState().setRendererMode(rendererMode === 'zoom' ? 'diagram' : 'zoom')}
        />
      )}
      {isStaticView && (
        <div style={{ position: 'relative' }}>
          <RailBtn
            ref={buildUpBtnRef}
            icon={<Blocks size={16} />}
            label={flowPlaybackActive ? 'Exit build-up' : 'Build up view'}
            title={buildUpTitle}
            disabled={!flowPlaybackActive && !hasAnimationSteps && !canAddStarter}
            active={flowPlaybackActive || buildUpPanelOpen}
            expanded={hasAnimationSteps ? undefined : buildUpPanelOpen}
            onClick={() => {
              if (flowPlaybackActive) stopFlowPlayback()
              else if (hasAnimationSteps) startFlowPlayback(0, false)
              else { setBuildUpPanelView(buildUpPanelOpen ? null : activeViewKey); setAddPanelOpen(false); setArrangePanelOpen(false) }
            }}
          />
          {buildUpPanelOpen && canAddStarter && activeView && (
            <BuildUpStarterFlyout
              ref={buildUpFlyoutRef}
              stepNames={starterStepNames(starterSteps, buildUpElementNames(workspace, activeView))}
              onAdd={() => {
                if (!activeViewKey || !addStarterAnimation(activeViewKey)) return
                setBuildUpPanelView(null)
                startFlowPlayback(0, false)
              }}
              onCancel={() => setBuildUpPanelView(null)}
            />
          )}
        </div>
      )}

      {/* Auto-arrange */}
      <RailSep />
      <div style={{ position: 'relative' }}>
        <RailBtn
          ref={arrangeBtnRef}
          icon={<LayoutDashboard size={16} />}
          label={viewLocked ? 'Auto-arrange (view layout locked)' : 'Auto-arrange'}
          active={arrangePanelOpen}
          expanded={arrangePanelOpen}
          onClick={() => { setArrangePanelOpen((o) => !o); setAddPanelOpen(false); setBuildUpPanelView(null) }}
        />
        {/* Locked-view badge: the lock must be visible without opening the
            menu — invisible lock state reads as "Auto-arrange is broken". */}
        {viewLocked && (
          <span aria-hidden="true" style={{ pointerEvents: 'none', position: 'absolute', top: 2, right: 2, display: 'flex', color: 'var(--color-accent)' }}>
            <Lock size={10} />
          </span>
        )}
        {arrangePanelOpen && (
          <>
            <div
              ref={arrangeFlyoutRef}
              role="menu"
              data-flyout="arrange"
              className="glass-flyout"
              style={{
                position: 'absolute',
                left: 56,
                top: 0,
                zIndex: 50,
                padding: 4,
                display: 'flex',
                flexDirection: 'column',
                gap: 1,
                minWidth: 160,
              }}
            >
              <div className="flyout-label">
                Auto-arrange
              </div>
              {(['TB', 'LR', 'BT', 'RL'] as LayoutDirection[]).map((dir) => (
                <button
                  key={dir}
                  className="flyout-item"
                  data-active={currentDirection === dir}
                  disabled={viewLocked}
                  title={viewLocked ? 'View layout is locked' : undefined}
                  onClick={() => handleAutoArrange(dir)}
                >
                  <span style={{ color: currentDirection === dir ? 'var(--color-accent)' : 'var(--color-text-muted)', display: 'flex' }}>
                    {DIRECTION_ICONS[dir]}
                  </span>
                  {DIRECTION_LABELS[dir]}
                  {currentDirection === dir && (
                    <span style={{ marginLeft: 'auto', fontSize: 'var(--text-xs)', color: 'var(--color-accent)' }}>
                      current
                    </span>
                  )}
                </button>
              ))}
              {/* Escape hatch, right where the confusion lands: Auto-arrange
                  skipping nodes is what sends someone looking here. */}
              <div style={{ height: 1, background: 'var(--color-border)', margin: '3px 6px' }} />
              {/* View-level lock: freezes the whole diagram — Auto-arrange,
                  direction changes, and every drag — in one switch. */}
              <button
                className="flyout-item"
                aria-pressed={viewLocked}
                aria-label={viewLocked ? 'Unlock view layout' : 'Lock view layout'}
                onClick={() => {
                  if (!activeViewKey) return
                  setViewLocked(activeViewKey, !viewLocked)
                }}
              >
                <span aria-hidden="true" style={{ color: viewLocked ? 'var(--color-accent)' : 'var(--color-text-muted)', display: 'flex' }}>
                  {viewLocked ? <Lock size={14} /> : <LockOpen size={14} />}
                </span>
                <span aria-hidden="true">{viewLocked ? 'Unlock view layout' : 'Lock view layout'}</span>
              </button>
              {lockedCount > 0 && !viewLocked && (
                <>
                  <button
                    className="flyout-item"
                    aria-label={`Unlock all, ${lockedCount} locked`}
                    onClick={() => {
                      if (!activeViewKey) return
                      unlockAllInView(activeViewKey)
                      setArrangePanelOpen(false)
                    }}
                  >
                    <span aria-hidden="true" style={{ color: 'var(--color-text-muted)', display: 'flex' }}>
                      <LockOpen size={14} />
                    </span>
                    <span aria-hidden="true">Unlock all</span>
                    <span aria-hidden="true" style={{ marginLeft: 'auto', fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)' }}>
                      {lockedCount}
                    </span>
                  </button>
                </>
              )}
            </div>
          </>
        )}
      </div>

      {/* Multi-select actions now live in the contextual MultiSelectBar */}

      {/* Multi-select mode toggle */}
      <RailSep />
      <RailBtn
        icon={<MousePointerClick size={16} />}
        label={multiSelectMode ? 'Multi-select: ON (tap to turn off)' : 'Multi-select (tap multiple nodes)'}
        active={multiSelectMode}
        onClick={() => setMultiSelectMode(!multiSelectMode)}
      />

      {/* Zoom to fit */}
      <RailSep />
      <RailBtn
        icon={<Maximize2 size={16} />}
        label="Zoom to fit"
        onClick={() => { if (getActiveCamera()) getActiveCamera()!.fit(); else fitContentNodesToViewport(reactFlow) }}
      />
      <RailSep />
      <RailBtn
        icon={<Settings size={16} />}
        label="Canvas settings"
        onClick={() => setCanvasSettingsOpen(true)}
      />
    </div>
    </div>
    {addPanelOpen && breakpoint === 'mobile' && (
      <div ref={addElementFlyoutRef} data-mobile-add-flyout>
        <AddElementPanel onClose={() => setAddPanelOpen(false)} />
      </div>
    )}
    {canvasSettingsOpen && <CanvasSettingsDialog onClose={() => setCanvasSettingsOpen(false)} />}
    </>
  )
}

// ─── Rail primitives ──────────────────────────────────────────────────

function RailSep() {
  // Inline dimensions are for the default (vertical / column) orientation.
  // On narrow viewports the rail flips to a horizontal row near the bottom
  // edge — the mobile media query in index.css swaps these dimensions so
  // the separator becomes a thin vertical line between row buttons.
  return (
    <div
      className="rail-sep"
      style={{
        width: 28,
        height: 1,
        background: 'var(--color-border)',
        margin: '4px 8px',
      }}
    />
  )
}

/** What Build up view can do on the active view. A static view with
 *  Structurizr animation steps plays them as a build-up. Zoom draws a
 *  different view, so the steps are read off the active one. Every static
 *  view shows the button: one without steps offers starter steps. */
function buildUpState(workspace: Workspace | null, activeViewKey: string | null) {
  const activeView = workspace && activeViewKey ? getActiveView(workspace, activeViewKey) : undefined
  const isStaticView = !!activeView && activeView.type !== 'dynamic'
  const hasAnimationSteps = isStaticView && buildPlaybackFrames(workspace, activeView).length > 0
  const hasOwnSteps = (activeView?.animation?.length ?? 0) > 0
  const viewReadOnly = !!workspace && isReadOnlySource(workspace, activeView?.sourcePath)
  const starterSteps = isStaticView && !hasAnimationSteps && !hasOwnSteps && !viewReadOnly
    ? starterAnimationSteps(workspace, activeView)
    : []
  return { activeView, isStaticView, hasAnimationSteps, hasOwnSteps, viewReadOnly, starterSteps, canAddStarter: starterSteps.length >= 2 }
}

function starterStepNames(steps: string[][], names: Map<string, string>): string[][] {
  return steps.map((step) => step.map((id) => names.get(id) ?? id))
}

/** Offered by Build up view on a static view without `animation` steps: the
 *  starter steps it would write, and a button to write them and play. */
const BuildUpStarterFlyout = forwardRef<HTMLDivElement, {
  stepNames: string[][]
  onAdd: () => void
  onCancel: () => void
}>(function BuildUpStarterFlyout({ stepNames, onAdd, onCancel }, ref) {
  return (
    <div
      ref={ref}
      role="dialog"
      aria-label="Build up view"
      data-flyout="build-up"
      className="glass-flyout"
      style={{
        position: 'absolute',
        left: 56,
        top: 0,
        zIndex: 50,
        padding: '8px 10px 10px',
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        width: 'min(300px, calc(100vw - 24px))',
        fontSize: 'var(--text-sm)',
        color: 'var(--color-text-primary)',
      }}
    >
      <div className="flyout-label" style={{ padding: 0 }}>Build up view</div>
      <p style={{ margin: 0, color: 'var(--color-text-muted)', lineHeight: 1.4 }}>
        This view has no animation steps yet. Starter steps add it in this order:
      </p>
      <ol data-testid="build-up-starter-steps" style={{ margin: 0, padding: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: 3 }}>
        {stepNames.map((names, i) => (
          <li key={i} title={names.join(', ')} style={{ display: 'flex', gap: 8, minWidth: 0 }}>
            <span aria-hidden="true" style={{ flex: 'none', width: 14, textAlign: 'right', color: 'var(--color-text-muted)', fontVariantNumeric: 'tabular-nums' }}>{i + 1}</span>
            <span data-step-names style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{names.join(', ')}</span>
          </li>
        ))}
      </ol>
      <p style={{ margin: 0, color: 'var(--color-text-muted)', fontSize: 'var(--text-xs)', lineHeight: 1.4 }}>
        They're saved in the view's DSL as an <code>animation</code> block, so you can change them in the code pane.
      </p>
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
        <button type="button" className="rounded-lg px-3 py-1.5 text-sm transition-colors" style={{ color: 'var(--color-text-muted)' }} onClick={onCancel}>Cancel</button>
        <button
          type="button"
          className="rounded-lg px-3 py-1.5 text-sm font-medium transition-colors"
          style={{ background: 'var(--color-accent)', color: 'var(--color-bg-primary)' }}
          onClick={onAdd}
        >
          Add starter steps
        </button>
      </div>
    </div>
  )
})

const RailBtn = forwardRef<HTMLButtonElement, {
  icon: React.ReactNode
  label: string
  color?: string
  active?: boolean
  expanded?: boolean
  disabled?: boolean
  title?: string
  onClick?: () => void
}>(function RailBtn({ icon, label, color, active, expanded, disabled, title, onClick }, ref) {
  return (
    <button
      ref={ref}
      title={title ?? label}
      disabled={disabled}
      aria-label={label}
      aria-pressed={expanded === undefined && active !== undefined ? active : undefined}
      aria-expanded={expanded}
      aria-haspopup={expanded !== undefined ? 'true' : undefined}
      onClick={onClick}
      className="hover-lift-inactive"
      data-active={active ? 'true' : undefined}
      style={{
        width: 44,
        height: 44,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 10,
        // No horizontal margin: keeps the rail the same width as the 44px AI
        // button above it. The stretch wrapper then matches them exactly.
        margin: '1px 0',
        ...(active ? { background: 'var(--color-accent-active)' } : {}),
        color: active ? 'var(--color-accent)' : color ?? 'var(--color-text-muted)',
        opacity: disabled ? 0.4 : undefined,
        cursor: disabled ? 'default' : onClick ? 'pointer' : 'default',
        transition: 'background 0.12s, color 0.12s',
        border: 'none',
      }}
    >
      {icon}
    </button>
  )
})
