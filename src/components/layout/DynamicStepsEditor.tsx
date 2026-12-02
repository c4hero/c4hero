import { useEffect, useMemo, useRef, useState } from 'react'
import { useWorkspaceStore } from '@/store/workspace'
import type { View } from '@/types/model'
import { eligibleStepElements } from '@/lib/dynamicSteps'
import { buildFlowFrames, laneLetter } from '@/lib/flowPlayback'
import { exportDynamicViewAsMermaid, exportDynamicViewAsPlantUml } from '@/lib/sequenceExport'
import { downloadFile } from '@/lib/exportUtils'
import { announce } from '@/lib/announce'
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  Copy,
  CornerUpLeft,
  GitFork,
  Play,
  Plus,
  Square,
  Trash2,
  X,
} from 'lucide-react'

const iconButtonStyle: React.CSSProperties = {
  width: 26,
  height: 26,
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: 0,
  background: 'none',
  border: 'none',
  borderRadius: 'var(--radius-sm)',
  color: 'var(--color-text-secondary)',
  cursor: 'pointer',
}

const fieldStyle: React.CSSProperties = {
  flex: 1,
  minWidth: 0,
  height: 32,
  boxSizing: 'border-box',
  fontSize: 12,
  padding: '0 8px',
  borderRadius: 'var(--radius-sm)',
  border: '1px solid var(--color-border)',
  background: 'var(--color-surface-2)',
  color: 'var(--color-text-primary)',
  fontFamily: 'inherit',
}

const chipButtonStyle: React.CSSProperties = {
  height: 28,
  display: 'inline-flex',
  alignItems: 'center',
  gap: 5,
  padding: '0 9px',
  fontSize: 12,
  fontWeight: 600,
  fontFamily: 'inherit',
  borderRadius: 'var(--radius-sm)',
  border: '1px solid var(--color-border)',
  background: 'transparent',
  color: 'var(--color-text-primary)',
  cursor: 'pointer',
  flexShrink: 0,
}

const badgeStyle = (tone: 'plain' | 'parallel'): React.CSSProperties => ({
  minWidth: 22,
  height: 22,
  padding: '0 5px',
  boxSizing: 'border-box',
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  borderRadius: 999,
  fontSize: 11,
  fontWeight: 700,
  flexShrink: 0,
  background: tone === 'parallel' ? 'var(--color-accent-active)' : 'var(--color-surface-3)',
  color: tone === 'parallel' ? 'var(--color-accent-hover, var(--color-accent))' : 'var(--color-text-secondary)',
})

interface StepRowInfo {
  index: number
  order: string | undefined
  label: string
  description: string | undefined
  response: boolean
  parallelWithPrev: boolean
  inGroup: boolean
  lane: number
}

interface StepGroup {
  order: string | undefined
  rows: StepRowInfo[]
}

/** Ordered interaction-step editor for the active dynamic view. Rendered
 *  inside the Add Element flyout shell. Parallel steps (steps sharing an
 *  order) are shown as one grouped box; per-row actions appear on hover or
 *  keyboard focus so the list stays readable. */
export default function DynamicStepsEditor({ view }: { view: View }) {
  const workspace = useWorkspaceStore((s) => s.workspace)
  const selectRelationship = useWorkspaceStore((s) => s.selectRelationship)
  const flowPlaybackActive = useWorkspaceStore((s) => s.flowPlaybackActive)
  const flowPlaybackFrameIndex = useWorkspaceStore((s) => s.flowPlaybackFrameIndex)
  const startFlowPlayback = useWorkspaceStore((s) => s.startFlowPlayback)
  const stopFlowPlayback = useWorkspaceStore((s) => s.stopFlowPlayback)
  const setFlowPlaybackFrame = useWorkspaceStore((s) => s.setFlowPlaybackFrame)

  const [sourceId, setSourceId] = useState('')
  const [destinationId, setDestinationId] = useState('')
  const [description, setDescription] = useState('')
  const [when, setWhen] = useState<'after' | 'with'>('after')
  /** Step index whose parallel step a new branch joins (null = the last step). */
  const [branchTarget, setBranchTarget] = useState<number | null>(null)
  const [editingIndex, setEditingIndex] = useState<number | null>(null)
  const [editText, setEditText] = useState('')
  const [copiedFormat, setCopiedFormat] = useState<'mermaid' | 'plantuml' | null>(null)
  const [copyMenuOpen, setCopyMenuOpen] = useState(false)
  const copyMenuRef = useRef<HTMLDivElement>(null)
  const sourceRef = useRef<HTMLSelectElement>(null)

  useEffect(() => {
    if (!copyMenuOpen) return
    const onDown = (e: PointerEvent) => {
      if (!copyMenuRef.current?.contains(e.target as Node)) setCopyMenuOpen(false)
    }
    window.addEventListener('pointerdown', onDown)
    return () => window.removeEventListener('pointerdown', onDown)
  }, [copyMenuOpen])

  const elements = useMemo(
    () => (workspace ? eligibleStepElements(workspace, view) : []),
    [workspace, view],
  )
  const nameOf = useMemo(() => {
    const map = new Map<string, string>()
    for (const el of elements) map.set(el.id, el.name)
    return map
  }, [elements])

  const frames = useMemo(() => buildFlowFrames(workspace, view), [workspace, view])
  const frameIndexByStepIndex = useMemo(() => {
    const map = new Map<number, number>()
    for (const f of frames) {
      for (const s of f.steps) map.set(s.stepIndex, f.index)
    }
    return map
  }, [frames])

  if (!workspace) return null
  const relById = new Map(workspace.model.relationships.map(r => [r.id, r]))
  const steps = view.relationships
  const hasSteps = steps.length > 0
  const lastIndex = steps.length - 1

  // Rows, grouped into runs of adjacent steps that share an order.
  const groups: StepGroup[] = []
  steps.forEach((step, index) => {
    const rel = relById.get(step.id)
    const from = step.sourceId ?? (step.response ? rel?.destinationId : rel?.sourceId)
    const to = step.destinationId ?? (step.response ? rel?.sourceId : rel?.destinationId)
    const parallelWithPrev = index > 0 && step.order !== undefined && step.order === steps[index - 1]?.order
    const parallelWithNext = index < lastIndex && step.order !== undefined && step.order === steps[index + 1]?.order
    const row: StepRowInfo = {
      index,
      order: step.order,
      label: `${nameOf.get(from ?? '') ?? from ?? '?'} → ${nameOf.get(to ?? '') ?? to ?? '?'}`,
      description: step.description ?? rel?.description,
      response: Boolean(step.response),
      parallelWithPrev,
      inGroup: parallelWithPrev || parallelWithNext,
      lane: 0,
    }
    const prevGroup = groups[groups.length - 1]
    if (parallelWithPrev && prevGroup) {
      row.lane = prevGroup.rows.length
      prevGroup.rows.push(row)
    } else {
      groups.push({ order: step.order, rows: [row] })
    }
  })

  const interactionCount = steps.length
  const playbackFrameSteps = flowPlaybackActive ? frames[flowPlaybackFrameIndex]?.steps.map(s => s.stepIndex) : undefined
  const currentFrameSteps = new Set(playbackFrameSteps ?? [])

  const withTarget = branchTarget ?? lastIndex
  const withOrder = steps[withTarget]?.order ?? String(withTarget + 1)
  const lastOrder = steps[lastIndex]?.order ?? String(steps.length)

  // What the picked pair will do: reuse, answer, or create a relationship.
  const forward = sourceId && destinationId
    ? workspace.model.relationships.find(r => r.sourceId === sourceId && r.destinationId === destinationId)
    : undefined
  const reverse = sourceId && destinationId && !forward
    ? workspace.model.relationships.find(r => r.sourceId === destinationId && r.destinationId === sourceId)
    : undefined
  const pairHint = !sourceId || !destinationId
    ? 'Picking the reverse of an existing relationship adds a response step.'
    : sourceId === destinationId
      ? 'Pick two different elements.'
      : forward
        ? `Uses '${forward.description || 'existing relationship'}'${forward.technology ? ` (${forward.technology})` : ''}.`
        : reverse
          ? `Adds a response to '${reverse.description || 'existing relationship'}'.`
          : 'No relationship yet: adding the step creates one.'

  const canAdd = Boolean(sourceId && destinationId && sourceId !== destinationId)

  const addStep = () => {
    if (!canAdd) return
    const parallel = when === 'with' && hasSteps
    useWorkspaceStore.getState().addDynamicStep(
      view.key,
      sourceId,
      destinationId,
      description.trim() || undefined,
      parallel
        ? (branchTarget !== null && branchTarget !== lastIndex ? { parallelWithIndex: branchTarget } : { parallel: true })
        : undefined,
    )
    setDescription('')
    setWhen('after')
    setBranchTarget(null)
  }

  const startBranch = (index: number) => {
    setBranchTarget(index)
    setWhen('with')
    sourceRef.current?.focus()
  }

  const commitEdit = (index: number) => {
    useWorkspaceStore.getState().updateDynamicStepDescription(view.key, index, editText)
    setEditingIndex(null)
  }

  const copySequence = async (format: 'mermaid' | 'plantuml') => {
    setCopyMenuOpen(false)
    const text = format === 'mermaid'
      ? exportDynamicViewAsMermaid(workspace, view)
      : exportDynamicViewAsPlantUml(workspace, view)
    try {
      await navigator.clipboard.writeText(text)
      announce(`Copied ${format === 'mermaid' ? 'Mermaid' : 'PlantUML'} sequence diagram`)
    } catch {
      downloadFile(text, `${view.key || 'sequence'}.${format === 'mermaid' ? 'mmd' : 'puml'}`, 'text/plain')
      announce(`Downloaded ${format === 'mermaid' ? 'Mermaid' : 'PlantUML'} sequence diagram`)
    }
    setCopiedFormat(format)
    window.setTimeout(() => setCopiedFormat((cur) => (cur === format ? null : cur)), 1500)
  }

  const renderRow = (row: StepRowInfo) => {
    const { index } = row
    const isCurrent = currentFrameSteps.has(index)
    return (
      <div
        key={`${steps[index].id}-${index}`}
        data-step-row
        data-parallel-step={row.inGroup ? 'true' : undefined}
        className="c4-step-row"
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '5px 4px 5px 6px',
          borderRadius: 'var(--radius-sm)',
          background: isCurrent ? 'color-mix(in srgb, var(--canvas-selection, var(--color-accent)) 10%, transparent)' : undefined,
        }}
      >
        {row.inGroup ? (
          <span
            aria-label={`Step ${row.order}`}
            style={{ width: 14, textAlign: 'center', fontSize: 11, fontWeight: 700, color: 'var(--color-accent-hover, var(--color-accent))', flexShrink: 0 }}
          >
            {laneLetter(row.lane)}
          </span>
        ) : (
          <span aria-label={`Step ${row.order}`} style={badgeStyle('plain')}>{row.order}</span>
        )}
        <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 1 }}>
          {editingIndex === index ? (
            <input
              autoFocus
              value={editText}
              aria-label={`Step ${row.order} description`}
              onChange={(e) => setEditText(e.target.value)}
              onBlur={() => commitEdit(index)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitEdit(index)
                if (e.key === 'Escape') { e.stopPropagation(); setEditingIndex(null) }
              }}
              style={{ ...fieldStyle, height: 26 }}
            />
          ) : (
            <button
              type="button"
              onClick={() => { setEditingIndex(index); setEditText(row.description ?? '') }}
              title="Edit description"
              aria-label={`Edit step ${row.order} description: ${row.description || 'none'}`}
              style={{
                padding: 0,
                border: 'none',
                background: 'none',
                textAlign: 'left',
                cursor: 'text',
                fontSize: 13,
                fontFamily: 'inherit',
                color: row.description ? 'var(--color-text-primary)' : 'var(--color-text-muted)',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {row.description || 'Add a description'}
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              selectRelationship(steps[index].id)
              const fIdx = frameIndexByStepIndex.get(index)
              if (flowPlaybackActive && fIdx !== undefined) setFlowPlaybackFrame(fIdx)
            }}
            title={`Select ${row.label}`}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 4,
              padding: 0,
              border: 'none',
              background: 'none',
              textAlign: 'left',
              cursor: 'pointer',
              fontSize: 11,
              fontFamily: 'inherit',
              color: 'var(--color-text-secondary)',
              minWidth: 0,
            }}
          >
            {row.response && <CornerUpLeft size={11} style={{ flexShrink: 0 }} aria-label="Response" />}
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{row.label}</span>
          </button>
        </div>
        <span className="c4-step-actions" style={{ display: 'flex', flexShrink: 0, alignItems: 'center' }}>
          <button
            type="button"
            className="hover-subtle"
            aria-label={`Play from step ${row.order}`}
            title="Play from this step"
            onClick={() => startFlowPlayback(frameIndexByStepIndex.get(index) ?? 0, false)}
            style={iconButtonStyle}
          >
            <Play size={12} />
          </button>
          {index > 0 && (
            <button
              type="button"
              className="hover-subtle"
              aria-label={row.parallelWithPrev ? `Make step ${index + 1} sequential` : `Run step ${index + 1} in parallel with previous`}
              aria-pressed={row.parallelWithPrev}
              title={row.parallelWithPrev ? 'Make sequential' : 'Run in parallel with the step above'}
              onClick={() => useWorkspaceStore.getState().toggleDynamicStepParallel(view.key, index)}
              style={{
                ...iconButtonStyle,
                color: row.parallelWithPrev ? 'var(--color-accent)' : 'var(--color-text-secondary)',
              }}
            >
              <GitFork size={12} />
            </button>
          )}
          <button
            type="button"
            className="hover-subtle"
            aria-label={`Move step ${row.order} up`}
            disabled={index === 0}
            onClick={() => useWorkspaceStore.getState().moveDynamicStep(view.key, index, 'up')}
            style={{ ...iconButtonStyle, opacity: index === 0 ? 0.3 : 1, cursor: index === 0 ? 'default' : 'pointer' }}
          >
            <ArrowUp size={12} />
          </button>
          <button
            type="button"
            className="hover-subtle"
            aria-label={`Move step ${row.order} down`}
            disabled={index === lastIndex}
            onClick={() => useWorkspaceStore.getState().moveDynamicStep(view.key, index, 'down')}
            style={{ ...iconButtonStyle, opacity: index === lastIndex ? 0.3 : 1, cursor: index === lastIndex ? 'default' : 'pointer' }}
          >
            <ArrowDown size={12} />
          </button>
          <button
            type="button"
            className="hover-subtle c4-step-delete"
            aria-label={`Delete step ${row.order}`}
            onClick={() => useWorkspaceStore.getState().deleteDynamicStep(view.key, index)}
            style={iconButtonStyle}
          >
            <Trash2 size={12} />
          </button>
        </span>
      </div>
    )
  }

  return (
    // The flyout hangs from the top of the vertically centred tool rail, so
    // it has about half the window plus half the rail to work with; the step
    // list takes whatever the header and the add form leave.
    <div style={{ display: 'flex', flexDirection: 'column', overflow: 'hidden', maxHeight: 'calc(50vh + 110px)' }}>
      <div
        style={{
          flexShrink: 0,
          padding: '10px 10px 8px 12px',
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          borderBottom: hasSteps ? '1px solid var(--color-border)' : undefined,
        }}
      >
        <div style={{ flex: 1, minWidth: 0 }}>
          <span className="flyout-label" style={{ margin: 0, whiteSpace: 'nowrap' }}>Interaction steps</span>
          {hasSteps && (
            <div style={{ fontSize: 11, color: 'var(--color-text-secondary)', marginTop: 2 }}>
              {frames.length} {frames.length === 1 ? 'step' : 'steps'}
              {interactionCount !== frames.length ? ` · ${interactionCount} interactions` : ''}
            </div>
          )}
        </div>
        {hasSteps && (
          <div ref={copyMenuRef} style={{ position: 'relative' }}>
            <button
              type="button"
              className="hover-subtle"
              aria-haspopup="menu"
              aria-expanded={copyMenuOpen}
              onClick={() => setCopyMenuOpen((o) => !o)}
              title="Copy as a sequence diagram"
              style={chipButtonStyle}
            >
              {copiedFormat ? <Check size={12} /> : <Copy size={12} />}
              {copiedFormat ? 'Copied' : 'Copy as'}
              <ChevronDown size={12} />
            </button>
            {copyMenuOpen && (
              <div
                role="menu"
                aria-label="Copy sequence diagram"
                onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setCopyMenuOpen(false) } }}
                style={{
                  position: 'absolute',
                  right: 0,
                  top: 'calc(100% + 4px)',
                  minWidth: 170,
                  padding: 4,
                  zIndex: 3,
                  display: 'flex',
                  flexDirection: 'column',
                  background: 'var(--glass-bg-heavy)',
                  border: '1px solid var(--color-border-hover)',
                  borderRadius: 'var(--radius-md)',
                  boxShadow: 'var(--glass-shadow)',
                }}
              >
                {(['mermaid', 'plantuml'] as const).map((format) => (
                  <button
                    key={format}
                    type="button"
                    role="menuitem"
                    className="hover-subtle"
                    aria-label={`Copy ${format === 'mermaid' ? 'Mermaid' : 'PlantUML'} sequence diagram`}
                    onClick={() => void copySequence(format)}
                    style={{
                      padding: '7px 10px',
                      border: 'none',
                      borderRadius: 'var(--radius-sm)',
                      background: 'none',
                      color: 'var(--color-text-primary)',
                      fontSize: 12,
                      fontFamily: 'inherit',
                      textAlign: 'left',
                      cursor: 'pointer',
                    }}
                  >
                    {format === 'mermaid' ? 'Mermaid sequence' : 'PlantUML sequence'}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
        {hasSteps && (
          <button
            type="button"
            aria-label={flowPlaybackActive ? 'Stop flow playback' : 'Play flow'}
            onClick={() => {
              if (flowPlaybackActive) stopFlowPlayback()
              else startFlowPlayback(0, false)
            }}
            style={{
              ...chipButtonStyle,
              border: '1px solid var(--color-accent)',
              background: flowPlaybackActive ? 'var(--color-accent-active)' : 'var(--color-accent)',
              color: flowPlaybackActive ? 'var(--color-accent)' : 'var(--color-bg-primary)',
            }}
          >
            {flowPlaybackActive ? <Square size={11} /> : <Play size={11} fill="currentColor" strokeWidth={0} />}
            {flowPlaybackActive ? 'Exit' : 'Play'}
          </button>
        )}
      </div>

      <div style={{ flex: '1 1 auto', minHeight: 72, overflowY: 'auto', padding: 6, display: 'flex', flexDirection: 'column', gap: 3 }}>
        {!hasSteps && (
          <div style={{ padding: '6px 8px', fontSize: 12, color: 'var(--color-text-muted)' }}>
            No steps yet. Add the first interaction below.
          </div>
        )}
        {groups.map((group) => {
          if (group.rows.length === 1) return renderRow(group.rows[0])
          const first = group.rows[0].index
          const last = group.rows[group.rows.length - 1].index
          return (
            <div
              key={`group-${first}`}
              role="group"
              aria-label={`Step ${group.order}: ${group.rows.length} in parallel`}
              style={{
                border: '1px solid var(--color-border-hover)',
                background: 'var(--color-accent-subtle)',
                borderRadius: 'var(--radius-md)',
                padding: '4px 2px 4px 4px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '2px 4px 2px 2px' }}>
                <span style={badgeStyle('parallel')}>{group.order}</span>
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                    fontSize: 11,
                    fontWeight: 600,
                    color: 'var(--color-accent-hover, var(--color-accent))',
                  }}
                >
                  <GitFork size={12} aria-hidden="true" />
                  In parallel
                </span>
                <span style={{ flex: 1 }} />
                <button
                  type="button"
                  className="hover-subtle"
                  aria-label={`Ungroup step ${group.order}`}
                  title="Make every branch a step of its own"
                  onClick={() => useWorkspaceStore.getState().ungroupDynamicStepGroup(view.key, first)}
                  style={{ ...chipButtonStyle, height: 24, border: 'none', fontWeight: 500, color: 'var(--color-text-secondary)', fontSize: 11 }}
                >
                  Ungroup
                </button>
              </div>
              <div style={{ marginLeft: 12, paddingLeft: 4, borderLeft: '1.5px solid var(--color-border-hover)' }}>
                {group.rows.map(renderRow)}
              </div>
              <button
                type="button"
                className="hover-subtle"
                onClick={() => startBranch(last)}
                aria-label={`Add a parallel branch to step ${group.order}`}
                style={{
                  ...chipButtonStyle,
                  height: 26,
                  margin: '2px 0 0 14px',
                  border: 'none',
                  fontWeight: 500,
                  color: 'var(--color-accent-hover, var(--color-accent))',
                }}
              >
                <Plus size={12} /> Add parallel branch
              </button>
            </div>
          )
        })}
      </div>

      <div style={{ flexShrink: 0, borderTop: '1px solid var(--color-border)', padding: '10px 12px 12px', display: 'flex', flexDirection: 'column', gap: 8 }}>
        <span className="flyout-label" style={{ margin: 0 }}>Add step</span>
        <div style={{ display: 'flex', gap: 6 }}>
          <select ref={sourceRef} aria-label="Step source" value={sourceId} onChange={(e) => setSourceId(e.target.value)} style={fieldStyle}>
            <option value="">From…</option>
            {elements.map(el => <option key={el.id} value={el.id}>{el.name}</option>)}
          </select>
          <select aria-label="Step destination" value={destinationId} onChange={(e) => setDestinationId(e.target.value)} style={fieldStyle}>
            <option value="">To…</option>
            {elements.map(el => <option key={el.id} value={el.id}>{el.name}</option>)}
          </select>
        </div>
        {hasSteps && (
          <div
            role="radiogroup"
            aria-label="When this step runs"
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
              gap: 3,
              padding: 3,
              borderRadius: 'var(--radius-md)',
              background: 'var(--color-surface-1)',
              border: '1px solid var(--color-border)',
            }}
          >
            {(['after', 'with'] as const).map((option) => {
              const checked = when === option
              return (
                <button
                  key={option}
                  type="button"
                  role="radio"
                  aria-checked={checked}
                  onClick={() => { setWhen(option); if (option === 'after') setBranchTarget(null) }}
                  style={{
                    height: 28,
                    border: 'none',
                    borderRadius: 'var(--radius-sm)',
                    background: checked ? 'var(--color-surface-3)' : 'transparent',
                    color: checked ? 'var(--color-text-primary)' : 'var(--color-text-secondary)',
                    fontSize: 12,
                    fontWeight: checked ? 600 : 500,
                    fontFamily: 'inherit',
                    cursor: 'pointer',
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                >
                  {option === 'after' ? `After step ${lastOrder}` : `With step ${withOrder}`}
                </button>
              )
            })}
          </div>
        )}
        {branchTarget !== null && when === 'with' && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: 'var(--color-accent-hover, var(--color-accent))' }}>
            <GitFork size={11} aria-hidden="true" />
            <span style={{ flex: 1 }}>New branch of step {withOrder}</span>
            <button
              type="button"
              aria-label="Cancel adding a branch"
              onClick={() => { setBranchTarget(null); setWhen('after') }}
              style={{ ...iconButtonStyle, width: 20, height: 20 }}
            >
              <X size={11} />
            </button>
          </div>
        )}
        <div style={{ display: 'flex', gap: 6 }}>
          <input
            aria-label="Step description"
            placeholder="What happens? (optional)"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') addStep() }}
            style={fieldStyle}
          />
          <button
            type="button"
            aria-label="Add step"
            disabled={!canAdd}
            onClick={addStep}
            style={{
              ...chipButtonStyle,
              height: 32,
              padding: '0 12px',
              border: 'none',
              background: 'var(--color-accent)',
              color: 'var(--color-bg-primary)',
              cursor: canAdd ? 'pointer' : 'not-allowed',
              opacity: canAdd ? 1 : 0.45,
            }}
          >
            <Plus size={12} /> Add
          </button>
        </div>
        <span style={{ fontSize: 11, color: 'var(--color-text-secondary)', lineHeight: 1.45 }}>{pairHint}</span>
      </div>
    </div>
  )
}
