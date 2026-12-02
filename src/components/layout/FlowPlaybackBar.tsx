import { useEffect, useMemo } from 'react'
import {
  ChevronLeft,
  ChevronRight,
  CornerUpLeft,
  GitFork,
  Pause,
  Play,
  RotateCcw,
  X,
} from 'lucide-react'
import { useWorkspaceStore, getActiveView } from '@/store/workspace'
import {
  buildFlowFrames,
  nextPlaybackSpeedMs,
  playbackSpeedLabel,
} from '@/lib/flowPlayback'
import { announce } from '@/lib/announce'
import { useBreakpoint } from '@/hooks/useBreakpoint'

const ctrlBtnStyle: React.CSSProperties = {
  width: 30,
  height: 30,
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  borderRadius: 'var(--radius-sm)',
  border: 'none',
  background: 'transparent',
  color: 'var(--color-text-secondary)',
  cursor: 'pointer',
  transition: 'background 0.12s, color 0.12s',
}

/** Floating bottom playback bar for dynamic views. Docked at bottom-center
 *  (replacing BottomHighlighterBar while active so the two never overlap) and
 *  tagged with `data-canvas-fit-chrome="bottom"` so Zoom-to-fit reserves room. */
export default function FlowPlaybackBar() {
  const workspace = useWorkspaceStore((s) => s.workspace)
  const activeViewKey = useWorkspaceStore((s) => s.activeViewKey)
  const active = useWorkspaceStore((s) => s.flowPlaybackActive)
  const frameIndex = useWorkspaceStore((s) => s.flowPlaybackFrameIndex)
  const playing = useWorkspaceStore((s) => s.flowPlaybackPlaying)
  const speedMs = useWorkspaceStore((s) => s.flowPlaybackSpeedMs)

  const setFrame = useWorkspaceStore((s) => s.setFlowPlaybackFrame)
  const togglePlaying = useWorkspaceStore((s) => s.toggleFlowPlaybackPlaying)
  const nextFrame = useWorkspaceStore((s) => s.nextFlowPlaybackFrame)
  const prevFrame = useWorkspaceStore((s) => s.prevFlowPlaybackFrame)
  const stopPlayback = useWorkspaceStore((s) => s.stopFlowPlayback)
  const setSpeedMs = useWorkspaceStore((s) => s.setFlowPlaybackSpeedMs)

  const view = workspace && activeViewKey ? getActiveView(workspace, activeViewKey) : undefined
  const frames = useMemo(() => buildFlowFrames(workspace, view), [workspace, view])

  const clampedIndex = frames.length > 0 ? Math.max(0, Math.min(frameIndex, frames.length - 1)) : 0
  const frame = frames[clampedIndex]

  // Auto-advance timer while playing.
  useEffect(() => {
    if (!active || !playing || frames.length <= 1) return
    if (clampedIndex >= frames.length - 1) return
    const timer = window.setTimeout(() => {
      useWorkspaceStore.getState().nextFlowPlaybackFrame(true)
    }, speedMs)
    return () => window.clearTimeout(timer)
  }, [active, playing, clampedIndex, frames.length, speedMs])

  // Announce manual step transitions for screen readers.
  useEffect(() => {
    if (!active || playing || !frame) return
    const summary = frame.steps
      .map((s) => `${s.sourceName} to ${s.destinationName}${s.description ? `: ${s.description}` : ''}`)
      .join('; ')
    announce(`Step ${frame.order}${frame.isParallel ? ` (${frame.steps.length} parallel)` : ''}: ${summary}`)
  }, [active, playing, frame])

  const isMobile = useBreakpoint() === 'mobile'

  if (!active || !frame) return null

  const atStart = clampedIndex === 0
  const atEnd = clampedIndex >= frames.length - 1

  return (
    <div
      data-canvas-chrome="flow-playback"
      data-canvas-fit-chrome="bottom"
      role="region"
      aria-label="Flow playback"
      style={{
        position: 'fixed',
        left: '50%',
        bottom: isMobile ? 74 : 14,
        transform: 'translateX(-50%)',
        zIndex: 55,
        width: isMobile ? 'calc(100vw - 24px)' : 'min(620px, calc(100vw - 140px))',
        maxWidth: 620,
        minWidth: isMobile ? 0 : 300,
        background: 'var(--glass-bg)',
        backdropFilter: 'blur(var(--glass-blur))',
        WebkitBackdropFilter: 'blur(var(--glass-blur))',
        border: '1px solid var(--color-border)',
        borderRadius: 'var(--radius-lg)',
        boxShadow: '0 8px 24px rgba(0, 0, 0, 0.4)',
        overflow: 'hidden',
        pointerEvents: 'auto',
      }}
    >
      {/* Active step caption(s) */}
      <div
        style={{
          padding: '8px 12px',
          borderBottom: '1px solid var(--color-border)',
          display: 'flex',
          flexDirection: 'column',
          gap: 5,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span
            data-testid="flow-playback-step-badge"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              height: 20,
              padding: '0 8px',
              borderRadius: 999,
              background: 'var(--color-accent)',
              color: 'var(--color-bg-primary)',
              fontSize: 11,
              fontWeight: 700,
              flexShrink: 0,
            }}
          >
            Step {frame.order}
          </span>
          {frame.isParallel && (
            <span
              data-testid="flow-playback-parallel-badge"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                height: 20,
                padding: '0 7px',
                borderRadius: 999,
                background: 'var(--color-accent-active)',
                color: 'var(--color-accent)',
                fontSize: 10,
                fontWeight: 700,
                letterSpacing: '0.02em',
                flexShrink: 0,
              }}
            >
              <GitFork size={11} aria-hidden="true" />
              Parallel ({frame.steps.length})
            </span>
          )}
          <span
            data-testid="flow-playback-counter"
            style={{
              marginLeft: 'auto',
              fontSize: 11,
              fontWeight: 600,
              color: 'var(--color-text-muted)',
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            {clampedIndex + 1} / {frames.length}
          </span>
        </div>

        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 3,
            maxHeight: 88,
            overflowY: 'auto',
          }}
        >
          {frame.steps.map((step) => (
            <div
              key={step.edgeId}
              data-playback-caption-step={step.stepIndex}
              style={{
                display: 'flex',
                alignItems: 'baseline',
                gap: 6,
                fontSize: 12,
                lineHeight: 1.35,
                minWidth: 0,
              }}
            >
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 3,
                  fontWeight: 600,
                  color: 'var(--color-text-primary)',
                  flexShrink: 0,
                }}
              >
                {step.response && (
                  <CornerUpLeft
                    size={11}
                    aria-label="Response"
                    style={{ color: 'var(--color-accent)', flexShrink: 0 }}
                  />
                )}
                {step.sourceName} → {step.destinationName}
              </span>
              {step.description && (
                <span
                  style={{
                    color: 'var(--color-text-secondary)',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                    minWidth: 0,
                  }}
                  title={step.description}
                >
                  {step.description}
                </span>
              )}
              {step.technology && (
                <span
                  style={{
                    fontSize: 10,
                    fontWeight: 600,
                    padding: '1px 5px',
                    borderRadius: 4,
                    background: 'var(--color-surface-3)',
                    color: 'var(--color-text-muted)',
                    flexShrink: 0,
                    marginLeft: 'auto',
                  }}
                >
                  {step.technology}
                </span>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Transport controls + step scrubber */}
      <div
        role="toolbar"
        aria-label="Flow playback controls"
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 4,
          padding: '6px 8px',
        }}
      >
        <button
          type="button"
          className="hover-subtle"
          onClick={() => setFrame(0)}
          disabled={atStart && !playing}
          title="Restart from first step"
          aria-label="Restart flow"
          style={{ ...ctrlBtnStyle, opacity: atStart && !playing ? 0.35 : 1 }}
        >
          <RotateCcw size={14} />
        </button>
        <button
          type="button"
          className="hover-subtle"
          onClick={() => prevFrame()}
          disabled={atStart}
          title="Previous step (←)"
          aria-label="Previous flow step"
          style={{ ...ctrlBtnStyle, opacity: atStart ? 0.35 : 1 }}
        >
          <ChevronLeft size={16} />
        </button>
        <button
          type="button"
          onClick={() => togglePlaying()}
          disabled={frames.length <= 1}
          title={playing ? 'Pause (Space)' : atEnd ? 'Replay from start (Space)' : 'Play (Space)'}
          aria-label={playing ? 'Pause flow' : 'Play flow'}
          aria-pressed={playing}
          style={{
            ...ctrlBtnStyle,
            width: 32,
            height: 30,
            background: 'var(--color-accent)',
            color: 'var(--color-bg-primary)',
            opacity: frames.length <= 1 ? 0.45 : 1,
          }}
        >
          {playing ? <Pause size={14} /> : <Play size={14} />}
        </button>
        <button
          type="button"
          className="hover-subtle"
          onClick={() => nextFrame(false)}
          disabled={atEnd}
          title="Next step (→)"
          aria-label="Next flow step"
          style={{ ...ctrlBtnStyle, opacity: atEnd ? 0.35 : 1 }}
        >
          <ChevronRight size={16} />
        </button>

        <div style={{ width: 1, height: 18, background: 'var(--color-border)', margin: '0 4px', flexShrink: 0 }} />

        {/* Step scrubber */}
        {frames.length <= 12 ? (
          <div
            style={{
              flex: 1,
              display: 'flex',
              alignItems: 'center',
              gap: 3,
              overflowX: 'auto',
              minWidth: 0,
            }}
          >
            {frames.map((f) => {
              const isCurrent = f.index === clampedIndex
              const isVisited = f.index < clampedIndex
              return (
                <button
                  key={`${f.order}-${f.index}`}
                  type="button"
                  onClick={() => setFrame(f.index)}
                  aria-label={`Go to step ${f.order}${f.isParallel ? ` (${f.steps.length} parallel)` : ''}`}
                  aria-current={isCurrent ? 'step' : undefined}
                  title={`Step ${f.order}${f.isParallel ? ` (${f.steps.length} parallel)` : ''}`}
                  style={{
                    minWidth: 24,
                    height: 22,
                    padding: '0 6px',
                    borderRadius: 999,
                    border: isCurrent
                      ? '1px solid var(--color-accent)'
                      : '1px solid var(--color-border)',
                    background: isCurrent
                      ? 'var(--color-accent-active)'
                      : isVisited
                        ? 'var(--color-surface-3)'
                        : 'transparent',
                    color: isCurrent
                      ? 'var(--color-accent)'
                      : isVisited
                        ? 'var(--color-text-primary)'
                        : 'var(--color-text-muted)',
                    fontSize: 10,
                    fontWeight: 700,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 2,
                    flexShrink: 0,
                    transition: 'background 0.12s, color 0.12s, border-color 0.12s',
                  }}
                >
                  <span>{f.order}</span>
                  {f.isParallel && (
                    <span
                      aria-hidden="true"
                      style={{
                        width: 4,
                        height: 4,
                        borderRadius: '50%',
                        background: isCurrent ? 'var(--color-accent)' : 'var(--color-text-muted)',
                      }}
                    />
                  )}
                </button>
              )
            })}
          </div>
        ) : (
          <input
            type="range"
            min={0}
            max={frames.length - 1}
            step={1}
            value={clampedIndex}
            aria-label="Flow step scrubber"
            onChange={(e) => setFrame(Number(e.target.value))}
            style={{ flex: 1, minWidth: 60, accentColor: 'var(--color-accent)' }}
          />
        )}

        <div style={{ width: 1, height: 18, background: 'var(--color-border)', margin: '0 4px', flexShrink: 0 }} />

        <button
          type="button"
          className="hover-subtle"
          onClick={() => setSpeedMs(nextPlaybackSpeedMs(speedMs))}
          title="Change playback speed"
          aria-label={`Playback speed ${playbackSpeedLabel(speedMs)}`}
          style={{
            ...ctrlBtnStyle,
            width: 'auto',
            padding: '0 7px',
            fontSize: 11,
            fontWeight: 700,
            fontVariantNumeric: 'tabular-nums',
            color: 'var(--color-text-muted)',
          }}
        >
          {playbackSpeedLabel(speedMs)}
        </button>

        <button
          type="button"
          className="hover-subtle"
          onClick={() => stopPlayback()}
          title="Show all steps (Esc)"
          aria-label="Exit flow playback"
          style={{
            ...ctrlBtnStyle,
            width: isMobile ? 30 : 'auto',
            padding: isMobile ? 0 : '0 8px',
            gap: 4,
            fontSize: 11,
            fontWeight: 600,
            whiteSpace: 'nowrap',
            flexShrink: 0,
          }}
        >
          <X size={13} />
          {!isMobile && <span>Show all</span>}
        </button>
      </div>
    </div>
  )
}
