import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Check,
  ChevronLeft,
  ChevronRight,
  CornerUpLeft,
  GitFork,
  Blocks,
  MoreHorizontal,
  Pause,
  Play,
  RotateCcw,
} from 'lucide-react'
import { useWorkspaceStore, getActiveView } from '@/store/workspace'
import {
  buildPlaybackFrames,
  FLOW_PLAYBACK_SPEEDS,
  laneLetter,
  type PlaybackFrame,
} from '@/lib/flowPlayback'
import { announce } from '@/lib/announce'
import { useBreakpoint } from '@/hooks/useBreakpoint'

const CURRENT_COLOR = 'var(--canvas-selection, var(--color-accent))'

const iconBtn = (size: number): React.CSSProperties => ({
  width: size,
  height: size,
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  flexShrink: 0,
  borderRadius: 'var(--radius-sm)',
  border: 'none',
  background: 'transparent',
  color: 'var(--color-text-primary)',
  cursor: 'pointer',
  transition: 'background 0.12s, color 0.12s, opacity 0.12s',
})

/** Speeds sorted slow → fast for the speed menu. */
const SPEED_OPTIONS = [...FLOW_PLAYBACK_SPEEDS].sort((a, b) => b.ms - a.ms)

/** Milliseconds left until the autoplay timer advances, refreshed a few times
 *  a second while playing. `null` when nothing is scheduled. */
function useCountdown(running: boolean, durationMs: number, resetKey: string): number | null {
  const [left, setLeft] = useState<number | null>(null)
  useEffect(() => {
    if (!running) return
    const start = Date.now()
    const tick = () => setLeft(Math.max(0, durationMs - (Date.now() - start)))
    const first = window.setTimeout(tick, 0)
    const timer = window.setInterval(tick, 200)
    return () => {
      window.clearTimeout(first)
      window.clearInterval(timer)
    }
  }, [running, durationMs, resetKey])
  return running ? left : null
}

/** Floating playback bar (a bottom sheet on phones) for a dynamic view's flow
 *  and a static view's animation build-up. Docked
 *  at bottom-center, replacing BottomHighlighterBar while active so the two
 *  never overlap, and tagged with `data-canvas-fit-chrome="bottom"` so
 *  Zoom-to-fit and the playback camera reserve room for it. */
export default function FlowPlaybackBar() {
  const workspace = useWorkspaceStore((s) => s.workspace)
  const activeViewKey = useWorkspaceStore((s) => s.activeViewKey)
  const active = useWorkspaceStore((s) => s.flowPlaybackActive)
  const frameIndex = useWorkspaceStore((s) => s.flowPlaybackFrameIndex)
  const playing = useWorkspaceStore((s) => s.flowPlaybackPlaying)
  const speedMs = useWorkspaceStore((s) => s.flowPlaybackSpeedMs)
  const loop = useWorkspaceStore((s) => s.flowPlaybackLoop)

  const setFrame = useWorkspaceStore((s) => s.setFlowPlaybackFrame)
  const togglePlaying = useWorkspaceStore((s) => s.toggleFlowPlaybackPlaying)
  const nextFrame = useWorkspaceStore((s) => s.nextFlowPlaybackFrame)
  const prevFrame = useWorkspaceStore((s) => s.prevFlowPlaybackFrame)
  const stopPlayback = useWorkspaceStore((s) => s.stopFlowPlayback)
  const setSpeedMs = useWorkspaceStore((s) => s.setFlowPlaybackSpeedMs)
  const setLoop = useWorkspaceStore((s) => s.setFlowPlaybackLoop)

  const view = workspace && activeViewKey ? getActiveView(workspace, activeViewKey) : undefined
  const frames = useMemo(() => (active ? buildPlaybackFrames(workspace, view) : []), [active, workspace, view])

  const clampedIndex = frames.length > 0 ? Math.max(0, Math.min(frameIndex, frames.length - 1)) : 0
  const frame = frames[clampedIndex]
  const atStart = clampedIndex === 0
  const atEnd = clampedIndex >= frames.length - 1
  const willAdvance = active && playing && frames.length > 1 && (!atEnd || loop)

  // Auto-advance timer while playing; wraps to the first step when looping.
  useEffect(() => {
    if (!willAdvance) return
    const timer = window.setTimeout(() => {
      const state = useWorkspaceStore.getState()
      if (atEnd) useWorkspaceStore.setState({ flowPlaybackFrameIndex: 0 })
      else state.nextFlowPlaybackFrame(true)
    }, speedMs)
    return () => window.clearTimeout(timer)
  }, [willAdvance, atEnd, clampedIndex, speedMs])

  const countdown = useCountdown(willAdvance, speedMs, `${clampedIndex}`)

  // Announce manual step transitions for screen readers.
  useEffect(() => {
    if (!active || playing || !frame) return
    if (frame.kind === 'build') {
      announce(`Step ${frame.order}: ${frame.caption}`)
      return
    }
    const summary = frame.steps
      .map((s) => `${s.sourceName} to ${s.destinationName}${s.description ? `: ${s.description}` : ''}`)
      .join('; ')
    announce(`Step ${frame.order}${frame.isParallel ? ` (${frame.steps.length} at once)` : ''}: ${summary}`)
  }, [active, playing, frame])

  const isMobile = useBreakpoint() === 'mobile'
  const [menuOpen, setMenuOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  const swipeStart = useRef<{ x: number; y: number } | null>(null)

  useEffect(() => {
    if (!menuOpen) return
    const onDown = (e: PointerEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false)
    }
    window.addEventListener('pointerdown', onDown)
    return () => window.removeEventListener('pointerdown', onDown)
  }, [menuOpen])

  // Close the options menu whenever playback ends (adjusting state during
  // render, React's pattern for resetting state when a prop changes).
  const [wasActive, setWasActive] = useState(active)
  if (wasActive !== active) {
    setWasActive(active)
    if (!active) setMenuOpen(false)
  }

  if (!active || !frame) return null

  // A dynamic view plays its flow; a static view builds up from its
  // animation steps.
  const noun = frame.kind === 'build' ? 'build-up' : 'flow'
  const Noun = frame.kind === 'build' ? 'Build-up' : 'Flow'
  const statusText = willAdvance && countdown !== null
    ? `${atEnd ? 'Restarting' : 'Next step'} in ${(countdown / 1000).toFixed(1)}s`
    : atEnd && !playing ? `End of ${noun}` : playing ? '' : 'Paused'

  const onSwipeStart = (e: React.PointerEvent) => {
    if (!isMobile) return
    swipeStart.current = { x: e.clientX, y: e.clientY }
  }
  const onSwipeEnd = (e: React.PointerEvent) => {
    const start = swipeStart.current
    swipeStart.current = null
    if (!start) return
    const dx = e.clientX - start.x
    const dy = e.clientY - start.y
    if (Math.abs(dx) < 48 || Math.abs(dx) < Math.abs(dy) * 1.5) return
    if (dx < 0 && !atEnd) nextFrame(false)
    if (dx > 0 && !atStart) prevFrame()
  }

  const transportSize = isMobile ? 48 : 40
  const playSize = isMobile ? 56 : 44

  return (
    <div
      data-canvas-chrome="flow-playback"
      data-canvas-fit-chrome="bottom"
      role="region"
      aria-label={`${Noun} playback`}
      onPointerDown={onSwipeStart}
      onPointerUp={onSwipeEnd}
      onPointerCancel={() => { swipeStart.current = null }}
      style={{
        position: 'fixed',
        zIndex: 55,
        pointerEvents: 'auto',
        background: 'var(--glass-bg)',
        backdropFilter: 'blur(var(--glass-blur))',
        WebkitBackdropFilter: 'blur(var(--glass-blur))',
        border: '1px solid var(--color-border)',
        boxShadow: '0 8px 32px rgba(0, 0, 0, 0.45)',
        ...(isMobile
          ? {
              left: 0,
              right: 0,
              bottom: 0,
              borderBottom: 'none',
              borderRadius: '18px 18px 0 0',
              padding: '8px 16px calc(16px + env(safe-area-inset-bottom, 0px))',
              touchAction: 'pan-y',
            }
          : {
              left: '50%',
              bottom: 14,
              transform: 'translateX(-50%)',
              width: 'min(660px, calc(100vw - 140px))',
              minWidth: 320,
              borderRadius: 'var(--radius-lg)',
              padding: '12px 0 0',
            }),
      }}
    >
      {isMobile && (
        <div
          aria-hidden="true"
          style={{ width: 40, height: 4, borderRadius: 999, background: 'var(--color-text-subtle)', margin: '0 auto 12px' }}
        />
      )}

      {/* Heading: which step, how many at once, more options. A build-up
          says so up front, in the colour that rings what each step adds. */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: isMobile ? 0 : '0 12px 0 16px' }}>
        {frame.kind === 'build' && (
          <span
            data-testid="flow-playback-mode"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
              height: 22,
              padding: '0 8px',
              borderRadius: 999,
              background: `color-mix(in srgb, ${CURRENT_COLOR} 16%, transparent)`,
              color: CURRENT_COLOR,
              fontSize: 11,
              fontWeight: 650,
              flexShrink: 0,
            }}
          >
            <Blocks size={12} aria-hidden="true" />
            Build-up
          </span>
        )}
        <span style={{ fontSize: isMobile ? 13 : 12, fontWeight: 700, color: 'var(--color-text-primary)', whiteSpace: 'nowrap' }}>
          <span data-testid="flow-playback-step-badge">Step {frame.order}</span>
          <span data-testid="flow-playback-counter" style={{ color: 'var(--color-text-secondary)', fontWeight: 500 }}>
            {' '}of {frames.length}
          </span>
        </span>
        {frame.kind === 'flow' && frame.isParallel && (
          <span
            data-testid="flow-playback-parallel-badge"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
              height: 22,
              padding: '0 8px',
              borderRadius: 999,
              background: 'var(--color-accent-active)',
              color: 'var(--color-accent-hover, var(--color-accent))',
              fontSize: 11,
              fontWeight: 600,
              flexShrink: 0,
            }}
          >
            <GitFork size={12} aria-hidden="true" />
            {frame.steps.length} at once
          </span>
        )}
        <span style={{ flex: 1 }} />
        <div ref={menuRef} style={{ position: 'relative' }}>
          <button
            type="button"
            className="hover-subtle"
            onClick={() => setMenuOpen((o) => !o)}
            aria-label="More playback options"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            title="More playback options"
            style={{ ...iconBtn(32), background: menuOpen ? 'var(--glass-overlay-sm)' : 'transparent' }}
          >
            <MoreHorizontal size={16} />
          </button>
          {menuOpen && (
            <div
              role="menu"
              aria-label="More playback options"
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.stopPropagation()
                  setMenuOpen(false)
                }
              }}
              style={{
                position: 'absolute',
                right: 0,
                bottom: 'calc(100% + 8px)',
                width: 248,
                padding: 6,
                display: 'flex',
                flexDirection: 'column',
                gap: 2,
                background: 'var(--glass-bg-heavy)',
                border: '1px solid var(--color-border-hover)',
                borderRadius: 'var(--radius-md)',
                boxShadow: 'var(--glass-shadow)',
                zIndex: 2,
              }}
            >
              <button
                type="button"
                role="menuitem"
                className="hover-subtle"
                onClick={() => { setFrame(0); setMenuOpen(false) }}
                style={menuItemStyle}
              >
                <RotateCcw size={15} aria-hidden="true" />
                <span style={{ flex: 1 }}>Restart from step 1</span>
              </button>
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={loop}
                className="hover-subtle"
                onClick={() => setLoop(!loop)}
                style={menuItemStyle}
              >
                <span
                  aria-hidden="true"
                  style={{
                    width: 15,
                    height: 15,
                    boxSizing: 'border-box',
                    borderRadius: 4,
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    border: loop ? 'none' : '1.5px solid var(--color-text-muted)',
                    background: loop ? 'var(--color-accent)' : 'transparent',
                    color: 'var(--color-bg-primary)',
                  }}
                >
                  {loop && <Check size={11} strokeWidth={3} />}
                </span>
                <span style={{ flex: 1 }}>Loop when finished</span>
              </button>
              <div style={{ height: 1, background: 'var(--color-border)', margin: '4px 6px' }} />
              <div style={{ padding: '6px 10px 4px', fontSize: 11, color: 'var(--color-text-secondary)', lineHeight: 1.6 }}>
                Space play/pause · ← → step · Esc exit
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Caption: the description is the story; who talks to whom is the detail.
          A build-up step says what it adds. */}
      <ol
        aria-live="off"
        style={{
          listStyle: 'none',
          margin: 0,
          padding: isMobile ? '10px 0 12px' : '8px 16px 12px',
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
          maxHeight: isMobile ? 168 : 150,
          overflowY: 'auto',
        }}
      >
        {frame.kind === 'build' && (
          <li data-playback-caption-build={frame.order} style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
            <span style={{ fontSize: isMobile ? 15 : 14, fontWeight: 600, color: 'var(--color-text-primary)', lineHeight: 1.3, overflowWrap: 'anywhere' }}>
              {frame.caption}
            </span>
            {frame.implicit && (
              <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>Elements no animation step names</span>
            )}
          </li>
        )}
        {frame.kind === 'flow' && frame.steps.map((step, i) => {
          const route = `${step.sourceName} → ${step.destinationName}`
          return (
            <li
              key={step.edgeId}
              data-playback-caption-step={step.stepIndex}
              style={{ display: 'flex', gap: 10, alignItems: 'flex-start', minWidth: 0 }}
            >
              {frame.isParallel && (
                <span
                  aria-label={`Branch ${laneLetter(i)}`}
                  style={{
                    width: 18,
                    height: 18,
                    marginTop: 1,
                    borderRadius: 5,
                    flexShrink: 0,
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: 10,
                    fontWeight: 700,
                    background: `color-mix(in srgb, ${CURRENT_COLOR} 16%, transparent)`,
                    color: CURRENT_COLOR,
                  }}
                >
                  {laneLetter(i)}
                </span>
              )}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 5,
                    fontSize: isMobile ? 15 : 14,
                    fontWeight: 600,
                    color: 'var(--color-text-primary)',
                    lineHeight: 1.3,
                    overflowWrap: 'anywhere',
                  }}
                >
                  {step.response && (
                    <CornerUpLeft size={12} aria-label="Response" style={{ color: 'var(--color-text-secondary)', flexShrink: 0 }} />
                  )}
                  {step.description || route}
                </span>
                <span style={{ fontSize: 12, color: 'var(--color-text-secondary)', overflowWrap: 'anywhere' }}>
                  {step.description ? route : step.response ? 'Response' : ''}
                  {step.technology ? `${step.description || step.response ? ' · ' : ''}${step.technology}` : ''}
                </span>
              </div>
            </li>
          )
        })}
      </ol>

      {/* Timed step track: one segment per step, parallel steps as stacked lanes */}
      <StepTrack
        frames={frames}
        current={clampedIndex}
        playing={willAdvance}
        speedMs={speedMs}
        onPick={setFrame}
        padding={isMobile ? '0' : '0 16px'}
      />

      {/* Transport */}
      <div
        role="toolbar"
        aria-label={`${Noun} playback controls`}
        style={{ display: 'flex', alignItems: 'center', gap: isMobile ? 8 : 6, padding: isMobile ? '10px 0 0' : '8px 12px 12px' }}
      >
        <button
          type="button"
          className="hover-subtle"
          onClick={() => prevFrame()}
          disabled={atStart}
          title="Previous step (←)"
          aria-label={`Previous ${noun} step`}
          style={{
            ...iconBtn(transportSize),
            borderRadius: isMobile ? 12 : 8,
            background: isMobile ? 'var(--glass-overlay-xs)' : 'transparent',
            opacity: atStart ? 0.35 : 1,
            cursor: atStart ? 'default' : 'pointer',
          }}
        >
          <ChevronLeft size={isMobile ? 20 : 18} />
        </button>
        <button
          type="button"
          onClick={() => togglePlaying()}
          disabled={frames.length <= 1}
          title={playing ? 'Pause (Space)' : atEnd ? 'Replay from start (Space)' : 'Play (Space)'}
          aria-label={playing ? `Pause ${noun}` : atEnd ? `Replay ${noun}` : `Play ${noun}`}
          aria-pressed={playing}
          style={{
            ...iconBtn(playSize),
            borderRadius: 999,
            background: 'var(--color-accent)',
            color: 'var(--color-bg-primary)',
            opacity: frames.length <= 1 ? 0.45 : 1,
          }}
        >
          {playing ? <Pause size={18} fill="currentColor" strokeWidth={0} /> : atEnd ? <RotateCcw size={18} /> : <Play size={18} fill="currentColor" strokeWidth={0} />}
        </button>
        <button
          type="button"
          className="hover-subtle"
          onClick={() => nextFrame(false)}
          disabled={atEnd}
          title="Next step (→)"
          aria-label={`Next ${noun} step`}
          style={{
            ...iconBtn(transportSize),
            borderRadius: isMobile ? 12 : 8,
            background: isMobile ? 'var(--glass-overlay-xs)' : 'transparent',
            opacity: atEnd ? 0.35 : 1,
            cursor: atEnd ? 'default' : 'pointer',
          }}
        >
          <ChevronRight size={isMobile ? 20 : 18} />
        </button>

        {!isMobile && (
          <span
            aria-hidden="true"
            data-testid="flow-playback-status"
            style={{ fontSize: 12, color: 'var(--color-text-secondary)', marginLeft: 6, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}
          >
            {statusText}
          </span>
        )}
        <span style={{ flex: 1 }} />

        <label
          style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--color-text-secondary)' }}
        >
          {!isMobile && 'Speed'}
          <select
            aria-label="Playback speed"
            value={speedMs}
            onChange={(e) => setSpeedMs(Number(e.target.value))}
            style={{
              height: isMobile ? 44 : 32,
              padding: '0 8px',
              borderRadius: 'var(--radius-sm)',
              border: '1px solid var(--color-border)',
              background: 'var(--color-surface-2)',
              color: 'var(--color-text-primary)',
              fontSize: isMobile ? 13 : 12,
              fontFamily: 'inherit',
              cursor: 'pointer',
            }}
          >
            {SPEED_OPTIONS.map((s) => (
              <option key={s.ms} value={s.ms}>{s.label}</option>
            ))}
          </select>
        </label>

        <button
          type="button"
          className="hover-subtle"
          onClick={() => stopPlayback()}
          title="Exit playback (Esc)"
          aria-label={`Exit ${noun} playback`}
          style={{
            height: isMobile ? 44 : 32,
            padding: '0 14px',
            borderRadius: isMobile ? 10 : 'var(--radius-sm)',
            border: '1px solid var(--color-border-hover)',
            background: 'transparent',
            color: 'var(--color-text-primary)',
            fontSize: isMobile ? 13 : 12,
            fontWeight: 600,
            cursor: 'pointer',
            flexShrink: 0,
          }}
        >
          Done
        </button>
      </div>
      {isMobile && (
        <div style={{ marginTop: 10, textAlign: 'center', fontSize: 11, color: 'var(--color-text-muted)' }}>
          {statusText ? `${statusText} · ` : ''}Swipe left or right to change step
        </div>
      )}
    </div>
  )
}

const menuItemStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 10,
  padding: '8px 10px',
  border: 'none',
  borderRadius: 'var(--radius-sm)',
  background: 'none',
  color: 'var(--color-text-primary)',
  fontSize: 13,
  fontFamily: 'inherit',
  textAlign: 'left',
  cursor: 'pointer',
}

function StepTrack({
  frames,
  current,
  playing,
  speedMs,
  onPick,
  padding,
}: {
  frames: PlaybackFrame[]
  current: number
  playing: boolean
  speedMs: number
  onPick: (index: number) => void
  padding: string
}) {
  return (
    <div
      role="group"
      aria-label={frames[0]?.kind === 'build' ? 'Build-up steps' : 'Flow steps'}
      style={{
        padding,
        display: 'grid',
        gridTemplateColumns: `repeat(${frames.length}, minmax(0, 1fr))`,
        gap: frames.length > 24 ? 2 : 4,
      }}
    >
      {frames.map((f) => {
        const isCurrent = f.index === current
        const isVisited = f.index < current
        const lanes = f.kind === 'flow' ? Math.min(f.steps.length, 3) : 1
        const label = `Go to step ${f.order}${f.kind === 'flow' && f.isParallel ? ` (${f.steps.length} at once)` : ''}`
        const detail = f.kind === 'build'
          ? `: ${f.caption}`
          : f.steps[0]?.description ? `: ${f.steps.map((s) => s.description).filter(Boolean).join(' / ')}` : ''
        return (
          <button
            key={`${f.order}-${f.index}`}
            type="button"
            onClick={() => onPick(f.index)}
            aria-label={label}
            aria-current={isCurrent ? 'step' : undefined}
            title={`Step ${f.order}${detail}`}
            style={{
              height: 18,
              padding: 0,
              border: 'none',
              background: 'none',
              cursor: 'pointer',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'center',
              gap: 2,
              minWidth: 0,
            }}
          >
            {Array.from({ length: lanes }, (_, lane) => (
              <span
                key={lane}
                aria-hidden="true"
                style={{
                  position: 'relative',
                  display: 'block',
                  width: '100%',
                  height: lanes > 1 ? 2 : 4,
                  borderRadius: 2,
                  overflow: 'hidden',
                  background: isVisited ? 'var(--color-accent)' : 'var(--glass-overlay-md)',
                }}
              >
                {isCurrent && (
                  <span
                    key={`${current}-${playing}`}
                    className={playing ? 'c4-flow-progress' : undefined}
                    style={{
                      position: 'absolute',
                      inset: 0,
                      background: CURRENT_COLOR,
                      transformOrigin: 'left center',
                      animationDuration: `${speedMs}ms`,
                    }}
                  />
                )}
              </span>
            ))}
          </button>
        )
      })}
    </div>
  )
}
